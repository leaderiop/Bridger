// How a child comes and goes (BEH-BR-121), without a host: the plugins are plain data, and nothing is built.
import { expect } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber, identity, Scope } from "effect"
import type { PluginHandle, PluginId } from "../src/index.js"
import { CurrentOrigin } from "../src/Attribution.js"
import { makeChildren } from "../src/Children.js"
import { leasing } from "../src/Lease.js"
import { HostLink } from "../src/HostLink.js"
import { makeInstalling } from "../src/Installing.js"
import { keyOf } from "../src/Realm.js"
import { nameOf, runOf, type Registration } from "../src/Registration.js"
import { isInstalled } from "../src/Resolver.js"
import { atOnce } from "../src/Scheduler.js"
import { A, B, ann, fork, pass, service, settle, the } from "./support.js"
import { it } from "./watched.js"
import { wired } from "./wired.js"
import { drive, flight, origin, unlimited, world } from "./world.js"

const made = Effect.gen(function* () {
  /** The record that each change followed from. */
  const causes: Array<string | undefined> = []
  const { add, log, plugins, registry, revisions, stops, transitions } = yield* wired({ complete: () => Effect.map(CurrentOrigin, ({ recordId }) => { causes.push(recordId) }) })
  const installing = makeInstalling({
    access: undefined, refusalList: undefined, link: HostLink.none, registry, revisions, transitions,
    configurations: { fits: () => Effect.void, ofInstall: () => Effect.succeed({}) },
    // It is up at once.
    builds: { firstStatus: () => world().add("kid", B).status }
  })
  const { mount } = makeChildren({
    installing, registry, revisions, scheduler: atOnce, transitions, stops, nextId: Effect.succeed("x"), nextRecordId: Effect.succeed("record"),
    // No build has a place to lend.
    builds: { lend: () => identity, leave: () => identity },
    handleOf: (r): PluginHandle => ({ ...nameOf(r), state: Effect.succeed("active"), requireActive: () => Effect.void, remove: () => Effect.void, replace: () => Effect.die("not asked"), reconfigure: () => Effect.void, restart: () => Effect.void, disable: () => Effect.void, enable: () => Effect.void, retry: () => Effect.void, abort: () => Effect.void, retryCleanup: () => Effect.void, inspect: Effect.die("not asked") })
  })
  const parent = add("app", A), scope = yield* Scope.make(), mounted = Scope.provide(mount({ registration: parent, running: the(runOf(parent)) }, origin)(service("kid", B, [])), scope)
  /** Without the news of the mount in the log. */
  const install = Effect.tap(mounted, () => Effect.andThen(settle, Effect.sync(() => { log.length = 0 })))
  /** Mounts what no realm would take, in one that there is not. */
  const wrong = Scope.provide(mount({ registration: parent, running: the(runOf(parent)) }, origin)(service("", B, []), { realm: "nowhere" }), scope)
  return { causes, install, wrong, kidOf: (plugin: PluginId) => the(plugins.get(keyOf(plugin))), log, parent, registry, revisions, scope, stops }
})

it.effect("BEH-BR-121: an unmount that finds its parent stopping waits, and begins again once that stop is taken back", () => Effect.gen(function* () {
  const { install, kidOf, log, parent, registry, revisions, stops } = yield* made, gate = yield* Deferred.make<void>()
  const handle = yield* install, kid = kidOf(handle)
  yield* Effect.forkScoped(leasing(() => ({ on: new Map([[the(runOf(kid)), { of: { kind: "service" as const, id: "s" } }]]), use: (run) => run(Deferred.await(gate), Fiber.await) })))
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

it.effect("BEH-BR-199: what completes the change that an unmount makes follows from the record of that", () => Effect.gen(function* () {
  const { causes, install } = yield* made, handle = yield* install
  causes.length = 0
  yield* handle.unmount({ context: { actor: ann } })
  // It begins to stop, and has gone.
  expect(causes).toEqual(["record", "record"])
}).pipe(Effect.scoped))

it.effect("BEH-BR-121: the end of the scope that a child was mounted in removes it, and its parent goes on", () => Effect.gen(function* () {
  const { install, kidOf, log, parent, registry, scope } = yield* made, handle = yield* install, kid = kidOf(handle)
  expect(handle.id).toBe("app/kid")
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
  registry.life = { state: "closing", origin, limits: unlimited, wanted: new Set() }
  expect(yield* Effect.flip(install)).toMatchObject({ _tag: "HostClosed" })
  expect([...registry.plugins.values()]).toEqual([parent])
}).pipe(Effect.scoped))

it.effect("BEH-BR-121: a mount with several things wrong is refused for the host first, then for its parent, its realm and its definition", () => Effect.gen(function* () {
  const { parent, registry, revisions, stops, wrong } = yield* made, { status } = parent
  if (status.state !== "active") throw new Error("the parent does not run")
  expect(yield* Effect.flip(wrong)).toMatchObject({ _tag: "UnknownRealm", id: "nowhere" })
  yield* revisions.commit((w) => Effect.sync(() => { stops.beginStop(w, parent, status, flight(parent, { operation: "disable" }, drive()), false, { trigger: "operator" }) }))
  expect(yield* Effect.flip(wrong)).toMatchObject({ _tag: "Conflict", pending: "disable" })
  registry.life = { state: "closing", origin, limits: unlimited, wanted: new Set() }
  expect(yield* Effect.flip(wrong)).toMatchObject({ _tag: "HostClosed" })
}).pipe(Effect.scoped))

it.effect("BEH-BR-121, 050: a child may not provide what its parent would need if it were put back", () => Effect.gen(function* () {
  const { install, parent } = yield* made
  parent.wayBack = { asked: { by: "rollback", def: service("app", A, [B]) }, override: undefined }
  expect(yield* Effect.flip(install)).toMatchObject({ _tag: "DependencyCycle", path: [{ id: "app/kid" }, { id: "app" }] })
}).pipe(Effect.scoped))
