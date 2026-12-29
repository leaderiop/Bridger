// How a child comes and goes (BEH-BR-121), without a host: the plugins are plain data, and nothing is built.
import { expect } from "@effect/vitest"
import { Deferred, Duration, Effect, Exit, Fiber, identity, Scope } from "effect"
import type { HostEvent, HostSnapshot, PluginHandle } from "../src/index.js"
import { makeChildren } from "../src/Children.js"
import { leasing } from "../src/Lease.js"
import { keyOf } from "../src/Realm.js"
import { nameOf, runOf, type Registration } from "../src/Registration.js"
import { isInstalled } from "../src/Resolver.js"
import { makeRevisions } from "../src/Revisions.js"
import { makeStops } from "../src/Stops.js"
import { makeTransitions } from "../src/Transitions.js"
import { A, B, ann, brief, fork, pass, service, settle, the } from "./support.js"
import { it } from "./watched.js"
import { drive, flight, origin, world } from "./world.js"

const made = Effect.gen(function* () {
  const { add, plugins, registry } = world(), log: Array<string> = []
  const revisions = yield* makeRevisions({
    hostId: "h", eventBuffer: 16, audit: undefined, complete: () => Effect.void,
    snapshotAt: (revision): HostSnapshot => ({ hostId: "h", revision, plugins: [], availableServiceIds: [], realms: [], audit: { state: "unwired" } }),
    observe: (event: HostEvent) => Effect.sync(() => { log.push(brief(event)) })
  })
  const transitions = makeTransitions({ registry, plugins, revision: revisions.current, redacted: (_tag, message) => ({ _tag, message }), follows: () => {} })
  const stops = makeStops({
    registry, revisions, transitions, telemetry: { time: () => () => {} }, closeBegun: Effect.never, nextRecordId: Effect.undefined, drainTimeout: Duration.seconds(30), closeTimeout: Duration.seconds(30),
    fulfil: () => Exit.void
  })
  const { mount } = makeChildren({
    registry, revisions, transitions, stops, nextId: Effect.succeed("x"), nextRecordId: Effect.undefined,
    // It is up at once, and no build has a place to lend.
    builds: { firstStatus: () => world().add("kid", B).status, lend: () => identity, leave: () => identity },
    register: (_w, r): PluginHandle => {
      plugins.set(keyOf(nameOf(r)), r)
      return { plugin: nameOf(r), state: Effect.succeed("active"), awaitActive: () => Effect.void, remove: () => Effect.void, restart: () => Effect.void }
    }
  })
  const parent = add("app", A), scope = yield* Scope.make(), install = Scope.provide(mount({ registration: parent, running: the(runOf(parent)) }, origin)(service("kid", B, [])), scope)
  return { install, kidOf: ({ plugin }: PluginHandle) => the(plugins.get(keyOf(plugin))), log, parent, registry, revisions, scope, stops }
})

it.effect("BEH-BR-121: an unmount that finds its parent stopping waits, and begins again once that stop is taken back", () => Effect.gen(function* () {
  const { install, kidOf, log, parent, registry, revisions, stops } = yield* made, gate = yield* Deferred.make<void>()
  const handle = yield* install, kid = kidOf(handle)
  yield* Effect.forkScoped(leasing(() => ({ on: new Map([[the(runOf(kid)), { serviceId: "s" }]]), use: (run) => run(Deferred.await(gate), Fiber.await) })))
  yield* settle

  const { status } = parent
  if (status.state !== "active") throw new Error("the parent does not run")
  yield* revisions.commit((w) => Effect.sync(() => { stops.beginStop(w, parent, status, flight(parent, { operation: "disable" }, { ...drive(), expiry: Effect.sleep("1 second") }), false, { trigger: "operator" }) }))
  yield* pass("1 second")
  const unmounting = yield* fork(handle.unmount({ context: { actor: ann } }))
  expect([kid.parent?.bond.state, unmounting.pollUnsafe()]).toEqual(["kept", undefined])

  const parked = (r: Registration) => { if (r.status.state !== "stopping") throw new Error("it does not stop"); return r.status }
  yield* revisions.commit((w) => Effect.sync(() => { stops.undo(w, new Map([[parent, parked(parent)], [kid, parked(kid)]]), origin) }))
  yield* settle
  expect([kid.parent?.bond.state, kid.status.state, unmounting.pollUnsafe()]).toEqual(["leaving", "stopping", undefined])
  yield* Deferred.succeed(gate, undefined)
  expect(yield* Fiber.join(unmounting)).toEqual(Exit.void)
  expect([isInstalled(registry, kid), parent.status.state]).toEqual([false, "active"])
  // Whoever waits for a snapshot goes on before its events are told.
  yield* settle
  expect(log).toEqual([
    "active>stopping app operator", "active>stopping app/kid dependency-loss", "drain-timeout app/kid 1 for app", "stop-parked app 0", "stop-parked app/kid 1 for app",
    "stop-aborted app ends disable", "stopping>active app operator", "stop-aborted app/kid", "stopping>active app/kid operator",
    "active>stopping app/kid system", "plugin-removed app/kid"
  ])
}).pipe(Effect.scoped))

it.effect("BEH-BR-121: the end of the scope that a child was mounted in removes it, and its parent goes on", () => Effect.gen(function* () {
  const { install, kidOf, log, parent, registry, scope } = yield* made, handle = yield* install, kid = kidOf(handle)
  expect(handle.plugin.id).toBe("app/kid")
  yield* Scope.close(scope, Exit.void)
  yield* settle
  expect([isInstalled(registry, kid), parent.status.state]).toEqual([false, "active"])
  expect(log).toEqual(["active>stopping app/kid system", "plugin-removed app/kid"])
  // Somebody else has removed it.
  expect(yield* Effect.flip(handle.unmount({ context: { actor: ann } }))).toMatchObject({ _tag: "UnknownPlugin" })
}).pipe(Effect.scoped))

it.effect("BEH-BR-121: a run that stops mounts nothing any more, and nor does a host that closes", () => Effect.gen(function* () {
  const { install, parent, registry, revisions, stops } = yield* made, { status } = parent
  if (status.state !== "active") throw new Error("the parent does not run")
  yield* revisions.commit((w) => Effect.sync(() => { stops.beginStop(w, parent, status, flight(parent, { operation: "disable" }, drive()), false, { trigger: "operator" }) }))
  expect(yield* Effect.flip(install)).toMatchObject({ _tag: "Conflict", id: "app", pending: "disable" })
  registry.life = { state: "closing", origin }
  expect(yield* Effect.flip(install)).toMatchObject({ _tag: "HostClosed" })
  expect([...registry.plugins.values()]).toEqual([parent])
}).pipe(Effect.scoped))
