// How a plugin starts, and what becomes of a build that nobody wants any more (BEH-BR-034, 039), without a host: what an operation wants is only noted.
import { expect } from "@effect/vitest"
import { Cause, Context, Deferred, Duration, Effect, Exit, Layer, Option } from "effect"
import { Plugin } from "../src/index.js"
import { makeCaptures } from "../src/Captures.js"
import { CurrentCorrelation, CurrentOrigin } from "../src/Attribution.js"
import { makeBuilds, type Builds } from "../src/Builds.js"
import { HostLink } from "../src/HostLink.js"
import type { Fail } from "../src/PluginRuntime.js"
import { UNBOUND } from "../src/Policy.js"
import { defaultRealm, keyOf } from "../src/Realm.js"
import { nothingInjected } from "../src/Injection.js"
import { awaitBuild, isUnderway, nameOf, OFF, type Registration } from "../src/Registration.js"
import { atOnce } from "../src/Scheduler.js"
import { A, B, C, service, settle, the } from "./support.js"
import { it } from "./watched.js"
import { toPlugin } from "../src/Wrapping.js"
import { limits, wired } from "./wired.js"
import { drive, flight } from "./world.js"

const made = (concurrency = Infinity) => Effect.gen(function* () {
  const failOf = new Map<string, Fail>(), causes: Array<string | undefined> = []
  const { handoffs, log, plugins, registry, revisions, stops, transitions }: Effect.Success<ReturnType<typeof wired>> = yield* wired({
    complete: (w) => Effect.andThen(Effect.map(CurrentOrigin, ({ recordId }) => { causes.push(recordId) }), builds.startReady(w)), follows: (w, r, status) => { builds.follows(w, r, status) },
    fulfil: ({ move }, log, w, r, { kind }) => {
      log.push(`${r.def.id} ${kind}`)
      if (kind === "disables") move(w, r, OFF, { trigger: "operator" })
      else builds.land(w, r, "operator")
      return Exit.void
    }
  })
  const { deliveryTo } = makeCaptures({ policy: undefined, log: undefined, resolutionTimeout: Duration.seconds(5), nextId: Effect.succeed("id"), tell: () => Effect.void })
  const builds: Builds = makeBuilds({
    deliveryTo: (owner) => deliveryTo(toPlugin(registry, owner)),
    registry, revisions, scheduler: atOnce, transitions, stops, handoffs, activationScopes: yield* Effect.scope, concurrency, ...limits, config: () => Effect.undefined, injection: nothingInjected,
    staleFailureLimit: 5, refusalList: undefined, nextId: Effect.succeed("id"), nextRecordId: Effect.succeed("record"),
    runtimeOf: ({ registration, running }, _cause, { fail }) => {
      failOf.set(registration.def.id, fail)
      return Context.make(Plugin.Runtime, { plugin: { id: registration.def.id, realm: "default" }, mount: () => Effect.never, acquire: (_, acquire, release) => Effect.acquireRelease(acquire, release), reportFailure: () => Effect.void, background: () => Effect.void, checkHealth: () => Effect.void, start: () => Effect.void, whenAvailable: () => Effect.void, principal: running.principal, asSelf: (effect) => effect, afterPublish: () => Effect.void, superseded: Effect.succeed(false), whenSuperseded: Effect.never })
    }
  })
  const add = (def: Plugin.Any) => Effect.andThen(revisions.commit(() => Effect.sync(() => {
    const r: Registration = { def, realm: defaultRealm, interceptions: { source: "install", list: [] }, policy: UNBOUND, link: HostLink.none, discardedFailures: 0, registeredAt: 0, status: builds.firstStatus(defaultRealm, def, false) }
    plugins.set(keyOf(nameOf(r)), r)
    return r
  })), (r) => Effect.as(settle, r))
  /** Has an operation wait for the build of `r`. */
  const ask = (r: Registration, operation: "disable" | "restart") => Effect.suspend(() => {
    const { status } = r, own = flight(r, { operation }, drive())
    return Effect.as(revisions.locked((lock) => Effect.sync(() => {
      if (!isUnderway(status) || status.phase === "importing") throw new Error("it does not build")
      awaitBuild(lock, status, own)
    })), own)
  })
  /** The code of its latest run reports it broken. */
  const report = (name: string, message: string) => Effect.andThen(Effect.suspend(() => the(failOf.get(name))(message, Cause.empty)), settle)
  return { add, ask, /** The record that each change followed from. */ causes, log, report }
})
/** Provides `A`, once `gate` opens. */
const slow = (name: string, gate: Deferred.Deferred<void>): Plugin.Any =>
  Plugin.fromLayer({ id: name, requires: [], provides: [A] }, () => Layer.effect(A, Effect.as(Deferred.await(gate), name)))

it.effect("BEH-BR-034: a plugin starts once its provider is active, and with one place the builds follow each other", () => Effect.gen(function* () {
  const { add, log } = yield* made(1), gate = yield* Deferred.make<void>()
  const b = yield* add(service("b", B, [A])), a = yield* add(slow("a", gate)), c = yield* add(service("c", C, []))
  expect([a, b, c].map(({ status }) => status)).toMatchObject([{ phase: "building" }, { state: "waiting" }, { phase: "queued" }])
  yield* Deferred.succeed(gate, undefined)
  yield* settle
  expect([a, b, c].map(({ status }) => status.state)).toEqual(["active", "active", "active"])
  expect(log).toEqual([
    "build-started a", "build-finished a success", "starting>active a system", "waiting>starting b provider-return", "build-started c",
    "build-finished c success", "starting>active c system", "build-started b", "build-finished b success", "starting>active b system"
  ])
}).pipe(Effect.scoped))

it.effect("BEH-BR-039: a build that an operation has overtaken is discarded, and the operation carried out", () => Effect.gen(function* () {
  const { add, ask, log } = yield* made(), gate = yield* Deferred.make<void>(), a = yield* add(slow("a", gate)), disabling = yield* ask(a, "disable")
  yield* Deferred.succeed(gate, undefined)
  yield* settle
  expect([a.status.state, yield* Deferred.isDone(disabling.outcome)]).toEqual(["disabled", true])
  // It was never active.
  expect(log).toEqual(["build-started a", "build-finished a success stale", "starting>stopping a operator", "a disables", "stopping>disabled a operator"])
}).pipe(Effect.scoped))

it.effect("BEH-BR-039: what a stop leads back to is a build of its own", () => Effect.gen(function* () {
  const { add, ask } = yield* made(), gate = yield* Deferred.make<void>(), a = yield* add(slow("a", gate))
  yield* ask(a, "restart")
  yield* Deferred.succeed(gate, undefined)
  yield* settle
  expect(a.status).toMatchObject({ state: "active", running: { number: 2 } })
}).pipe(Effect.scoped))

it.effect("BEH-BR-091, 094: a plugin that reports itself broken fails its build, or stops with its dependents when it is up", () => Effect.gen(function* () {
  const { add, log, report } = yield* made(), gate = yield* Deferred.make<void>(), slowly = yield* add(slow("a", gate))
  yield* report("a", "lost in the build")
  yield* Deferred.succeed(gate, undefined)
  yield* settle
  expect(slowly.status).toMatchObject({ state: "failed", failure: { phase: "activation", code: "RuntimeFailed", message: "lost in the build" } })
  const c = yield* add(service("c", C, [])), b = yield* add(service("b", B, [C]))
  log.length = 0
  yield* report("c", "lost")
  // Only the first one counts.
  yield* report("c", "lost again")
  expect(c.status).toMatchObject({ state: "failed", failure: { phase: "runtime", code: "RuntimeFailed", message: "lost" } })
  expect(b.status.state).toBe("waiting")
  expect(log.filter((x) => x.includes("stopping>"))).toEqual([expect.stringMatching(/^stopping>waiting b/), expect.stringMatching(/^stopping>failed c/)])
}).pipe(Effect.scoped))

it.effect("BEH-BR-199: what completes the change that stops a broken plugin follows from the record of its failure", () => Effect.gen(function* () {
  const { add, causes, report } = yield* made()
  yield* add(service("a", A, []))
  causes.length = 0
  yield* report("a", "lost")
  // It begins to stop, and has stopped.
  expect(causes).toEqual(["record", "record"])
}).pipe(Effect.scoped))

it.effect("BEH-BR-039: a build that fails after its provider has left is discarded, and does not fail its plugin", () => Effect.gen(function* () {
  const { add, report } = yield* made(), gate = yield* Deferred.make<void>()
  yield* add(service("a", A, []))
  const b = yield* add(Plugin.fromLayer({ id: "b", requires: [A], provides: [B] }, () => Layer.effect(B, Effect.andThen(Deferred.await(gate), Effect.fail("no route")))))
  yield* report("a", "lost")
  yield* Deferred.succeed(gate, undefined)
  yield* settle
  expect([b.status.state, b.discardedFailures]).toEqual(["waiting", 1])
}).pipe(Effect.scoped))

it.effect("BEH-BR-034: a build that has failed leaves its place at once, not when its cleanup is over", () => Effect.gen(function* () {
  const { add, report } = yield* made(1), gate = yield* Deferred.make<void>(), cleaned = yield* Deferred.make<void>()
  // Effect closes a layer that fails as part of the build. This one comes up, and is broken by then.
  const b = yield* add(Plugin.fromLayer({ id: "b", requires: [], provides: [B] }, () => Layer.effect(B, Effect.andThen(Effect.addFinalizer(() => Deferred.await(cleaned)), Effect.as(Deferred.await(gate), "b")))))
  const c = yield* add(service("c", C, []))
  yield* report("b", "lost")
  yield* Deferred.succeed(gate, undefined)
  yield* settle
  expect([b.status, c.status]).toMatchObject([{ phase: "clearing" }, { state: "active" }])
  yield* Deferred.succeed(cleaned, undefined)
  yield* settle
  expect(b.status).toMatchObject({ state: "failed", failure: { message: "lost" } })
}).pipe(Effect.scoped))

it.effect("BEH-BR-034, 187: a build is part of the request that made its plugin ready, or of one of its own", () => Effect.gen(function* () {
  const { add } = yield* made(), seen: Array<Option.Option<string>> = []
  const telling = (name: string) => Plugin.fromLayer({ id: name, requires: [], provides: [] }, () => Layer.effectDiscard(Effect.map(CurrentCorrelation.get, (id) => { seen.push(id) })))
  yield* CurrentCorrelation.with("request")(add(telling("a")))
  const b = yield* add(telling("b"))
  expect([seen, b.status.state]).toEqual([[Option.some("request"), Option.some("id")], "active"])
}).pipe(Effect.scoped))
