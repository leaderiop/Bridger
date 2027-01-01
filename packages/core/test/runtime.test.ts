// What a running plugin does beside answering calls, and how it fails (references/core behaviour 10).
import { expect } from "@effect/vitest"
import { Cause, Context, Deferred, Effect, Exit, Fiber, Layer, Schedule, Scope } from "effect"
import { Bridger, CurrentTransition, Plugin, type PluginId } from "../src/index.js"
import { containing, heldIds, A, B, brief, C, chain, closable, entry, failureOf, holding, installed, logged, recorder, service, settle, states, pass, the, withHealth } from "./support.js"
import { it, plants } from "./watched.js"

type Run = (runtime: Plugin.RuntimeShape) => Effect.Effect<unknown, unknown, Scope.Scope>
/** Provides A; `run` gets the runtime inside the build. */
const working = (run: Run, more: Partial<Plugin.PluginDefinition<readonly [], readonly [typeof A], unknown>> = {}): Plugin.Any => Plugin.fromLayer({
  id: "a", requires: [], provides: [A], ...more
}, () => Layer.effect(A, Effect.flatMap(Plugin.Runtime, (runtime) => Effect.as(run(runtime), "a"))))
const checked = (check: Effect.Effect<void, unknown>, failureThreshold = 2): Plugin.Any =>
  working(({ checkHealth }) => checkHealth(check, { every: "10 seconds", timeout: "2 seconds", failureThreshold }))
/** A plugin whose failure the test releases. */
const fragile = Effect.gen(function* () {
  const breaks = yield* Deferred.make<never, unknown>()
  return { breaks, a: working(({ background }) => background("loop", Deferred.await(breaks), { onFailure: "fail-plugin" })) }
})

// ---- the failure of a running plugin
it.effect("BEH-BR-094, 096: a plugin that breaks is hidden, stops after its dependents and stays failed until someone acts", () => Effect.gen(function* () {
  const { a, breaks } = yield* fragile, log: Array<string> = [], gate = yield* Deferred.make<void>()
  const { host } = yield* installed([a, service("b", B, [A], log)])
  const seen = yield* recorder(host)
  yield* holding(host, B, gate, log)
  yield* settle
  yield* Deferred.fail(breaks, new Error("socket closed"))
  yield* settle
  expect(yield* host.snapshot).toMatchObject({ availableServiceIds: ["@bridger/core/Events", "@bridger/core/Host"], plugins: [
    { id: "a", state: "stopping", reason: "runtime-failure", next: "failed", parked: false }, { id: "b", state: "stopping", reason: "dependency-loss", next: "waiting" }] })
  expect(yield* host.plugin("a").inspect).toMatchObject({ parked: false, background: [{ name: "loop", policy: "fail-plugin", restarts: 0, running: false }] })
  yield* Deferred.succeed(gate, undefined)
  yield* host.awaitIdle()
  const failure = { phase: "runtime", code: "RuntimeFailed", message: "background loop: socket closed" }
  expect(yield* host.snapshot).toMatchObject({ plugins: [{ id: "a", state: "failed", failure }, { id: "b", state: "waiting" }] })
  yield* settle
  expect(seen.map(brief)).toEqual(["runtime-failure a", "active>stopping a runtime-failure", "active>stopping b dependency-loss", "stopping>waiting b system", "stopping>failed a system"])
  expect(seen[0]).toMatchObject({ message: failure.message, revision: the(seen[1]).revision })
  expect(seen.slice(1, 3)).toMatchObject([{ causeSeq: the(seen[0]).seq }, { causeSeq: the(seen[1]).seq }])
  yield* pass("1 hour")
  expect(states(yield* host.snapshot)).toEqual({ a: "failed", b: "waiting" })
}))

it.effect("BEH-BR-091: the first signal counts, a plugin can give it itself, and the log keeps every cause", () => {
  const { layer, lines } = logged()
  return Effect.gen(function* () {
    let runtime!: Plugin.RuntimeShape
    const { host } = yield* installed([working((x) => Effect.sync(() => { runtime = x }))])
    const seen = yield* recorder(host)
    yield* holding(host, A, yield* Deferred.make<void>())
    yield* settle
    yield* runtime.reportFailure(Cause.fail("no licence"))
    yield* runtime.reportFailure(Cause.die("again"))
    yield* pass("30 seconds")
    expect(yield* entry(host, "a")).toMatchObject({ state: "failed", failure: { phase: "runtime", message: "no licence" } })
    // The activation is over: what still speaks for it changes nothing.
    yield* runtime.reportFailure(Cause.interrupt(1))
    yield* settle
    expect(seen.map(brief).filter((e) => e.startsWith("runtime"))).toEqual(["runtime-failure a"])
    expect(lines.filter((l) => l.startsWith("Error")).map((l) => l.split(",")[0])).toEqual(["no licence", "again", "it was interrupted"].map((m) => `Error Bridger: plugin a failed: ${m}`))
  }).pipe(Effect.provide(layer))
})

it.effect("BEH-BR-073, 096: a call that meets the failing stop waits for it and is decided by the failure", () => Effect.gen(function* () {
  for (const [call, end] of [["retry", "starting"], ["restart", "starting"], ["disable", "disabled"], ["remove", undefined], ["enable", "failed"]] as const) {
    const { a, breaks } = yield* fragile, gate = yield* Deferred.make<void>()
    const { host } = yield* installed([a])
    yield* holding(host, A, gate)
    yield* settle
    yield* Deferred.fail(breaks, "lost")
    yield* settle
    const calling = yield* Effect.forkChild(call === "disable" || call === "remove" ? host.plugin("a")[call]() : host.plugin("a")[call]({ onFailure: "report" }))
    yield* settle
    expect([call, calling.pollUnsafe(), yield* host.plugin("a").inspect]).toMatchObject([call, undefined, { state: "stopping" }])
    expect(yield* host.plugin("a").inspect).not.toHaveProperty("pending")
    yield* Deferred.succeed(gate, undefined)
    yield* Fiber.join(calling)
    // `breaks` has failed for good, so what starts again breaks again.
    expect([call, (yield* entry(host, "a"))?.state]).toEqual([call, end])
  }
}))

it.effect("BEH-BR-095: nobody waits for the stop, so at the limit it takes the leases back, those of a dependent too; it never parks", () => Effect.gen(function* () {
  const { a, breaks } = yield* fragile
  const { host } = yield* installed([a, service("b", B, [A])], { timeouts: { drain: "5 seconds" } })
  const seen = yield* recorder(host)
  const using = [yield* holding(host, A, yield* Deferred.make<void>()), yield* holding(host, B, yield* Deferred.make<void>())]
  yield* settle
  yield* Deferred.fail(breaks, "lost")
  yield* pass("4999 millis")
  expect(states(yield* host.snapshot)).toEqual({ a: "stopping", b: "stopping" })
  yield* pass("1 millis")
  // The limit of `a` starts once its dependents are gone.
  yield* pass("5 seconds")
  expect(states(yield* host.snapshot)).toEqual({ a: "failed", b: "waiting" })
  for (const fiber of using) expect(failureOf(yield* Fiber.join(fiber))).toMatchObject({ _tag: "LeaseRevoked" })
  expect(seen.map(brief).filter((e) => /lease|park|drain/.test(e))).toEqual(["lease-revoked b 1", "lease-revoked a 1"])
}))

it.effect("BEH-BR-095: a host that lets leases run forever waits, visibly, and still closes in time", () => Effect.gen(function* () {
  const { a, breaks } = yield* fragile
  const { close, host } = yield* installed([a], { timeouts: { drain: "forever", shutdown: "10 seconds" } })
  yield* holding(host, A, yield* Deferred.make<void>())
  yield* settle
  yield* Deferred.fail(breaks, "lost")
  yield* pass("10 days")
  expect(yield* entry(host, "a")).toMatchObject({ state: "stopping", reason: "runtime-failure", parked: false })
  const closing = yield* Effect.forkChild(close)
  yield* settle
  expect(yield* entry(host, "a")).toMatchObject({ reason: "shutdown", next: "gone" })
  yield* pass("10 seconds")
  expect(closing.pollUnsafe()).toEqual(Exit.void)
  expect((yield* host.snapshot).plugins).toEqual([])
}))

it.effect("BEH-BR-094: the failure takes up a parked stop of a dependent and ends what an operator had asked of it", () => Effect.gen(function* () {
  const { a, breaks } = yield* fragile
  const { host } = yield* installed([a, service("b", B, [A])], { timeouts: { drain: "5 seconds" } })
  yield* holding(host, B, yield* Deferred.make<void>())
  yield* settle
  const disabling = yield* Effect.forkChild(Effect.flip(host.plugin("b").disable({ drain: "1 second", onDrainTimeout: "park" })))
  yield* pass("1 second")
  yield* Fiber.join(disabling)
  const seen = yield* recorder(host)
  yield* Deferred.fail(breaks, "lost")
  yield* settle
  expect(seen.map(brief)).toContain("stop-resumed b cascade ends disable")
  yield* pass("5 seconds")
  expect(states(yield* host.snapshot)).toEqual({ a: "failed", b: "waiting" })
}))

it.effect("BEH-BR-091, 074: a failure during another stop does not redirect it; if that is aborted, it is the plugin's failure after all", () => Effect.gen(function* () {
  for (const abort of [true, false]) {
    const { a, breaks } = yield* fragile, gate = yield* Deferred.make<void>()
    const { host } = yield* installed([a], { timeouts: { drain: "1 second" } })
    yield* holding(host, A, gate)
    yield* settle
    const disabling = yield* Effect.forkChild(Effect.flip(host.plugin("a").disable({ onDrainTimeout: "park" })))
    yield* pass("1 second")
    yield* Fiber.join(disabling)
    const seen = yield* recorder(host)
    yield* Deferred.fail(breaks, "lost")
    yield* settle
    expect(yield* entry(host, "a")).toMatchObject({ state: "stopping", reason: "disable", next: "disabled", parked: true })
    expect(seen.map(brief)).toEqual(["runtime-failure a"])
    if (abort) {
      yield* host.plugin("a").abort()
      yield* settle
      expect(seen.map(brief)).toEqual(["runtime-failure a", "stop-aborted a ends disable", "stopping>active a operator", "active>stopping a runtime-failure"])
      expect(seen[3]).toMatchObject({ causeSeq: the(seen[0]).seq, revision: the(seen[2]).revision + 1 })
    }
    yield* Deferred.succeed(gate, undefined)
    yield* abort ? Effect.asVoid(host.awaitIdle()) : host.plugin("a").disable()
    expect(yield* entry(host, "a")).toMatchObject({ state: abort ? "failed" : "disabled" })
  }
}))

it.effect("BEH-BR-094: a cleanup that fails during the stop is the stricter failure, and says what came first", () => Effect.gen(function* () {
  const breaks = yield* Deferred.make<never, unknown>()
  const { host } = yield* installed([working(({ background }) => Effect.andThen(Effect.addFinalizer(() => Effect.die("busy")), background("loop", Deferred.await(breaks), { onFailure: "fail-plugin" })))])
  yield* Deferred.fail(breaks, "lost")
  yield* settle
  expect(yield* entry(host, "a")).toMatchObject({ state: "failed", failure: { phase: "cleanup", message: "background loop: lost; then its cleanup failed: busy", causes: [{ message: "busy" }] } })
  expect(yield* Effect.flip(host.plugin("a").retry())).toMatchObject({ _tag: "Conflict", pending: "cleanup-failure" })
}))

it.effect("BEH-BR-091: a signal during the build fails the activation, and nothing of it is ever seen", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<void>(), closed: Array<string> = []
  const { host } = yield* closable()
  yield* host.install(working(({ background }) => Effect.gen(function* () {
    yield* Effect.addFinalizer(() => Effect.sync(() => { closed.push("a") }))
    yield* background("loop", Effect.fail("no route"), { onFailure: "fail-plugin" })
    yield* Deferred.await(gate)
  })), { onFailure: "report" })
  yield* host.install(service("b", B, [A]), { onFailure: "report" })
  const seen = yield* recorder(host)
  expect(states(yield* host.snapshot)).toEqual({ a: "starting", b: "waiting" })
  yield* Deferred.succeed(gate, undefined)
  yield* host.awaitIdle()
  expect(yield* entry(host, "a")).toMatchObject({ state: "failed", failure: { phase: "activation", code: "RuntimeFailed", message: "background loop: no route" } })
  yield* settle
  expect(seen.map(brief)).toEqual(["build-finished a failure", "starting>failed a system"])
  expect(closed).toEqual(["a"])
}))

it.effect("BEH-BR-049, 091: a replacement that breaks during its build is rolled back like one that does not build", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, [])])
  expect(yield* Effect.flip(host.plugin("a").replace(working(({ reportFailure }) => reportFailure(Cause.fail("no"))), { configFrom: "source", rollback: service("a", A, []) }))).toMatchObject({ _tag: "ReplaceRolledBack", failure: { phase: "activation", message: "no" }, rollback: { state: "restored" } })
}))

it.effect("BEH-BR-039, 091: a build that is discarded anyway takes its signal with it", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<void>()
  const { host } = yield* installed([service("b", B, [])])
  yield* host.install(Plugin.fromLayer({ id: "c", requires: [B], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
    yield* (yield* Plugin.Runtime).reportFailure(Cause.fail("early"))
    yield* Deferred.await(gate)
  }))), { onFailure: "report" })
  yield* settle
  const removing = yield* Effect.forkChild(host.plugin("b").remove())
  yield* settle
  const seen = yield* recorder(host)
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(removing)
  yield* settle
  expect(seen.map(brief)).toEqual(["build-finished c failure stale 1", "starting>waiting c dependency-loss", "plugin-removed b"])
  expect(yield* entry(host, "c")).toMatchObject({ state: "waiting" })
}))

it.effect("BEH-BR-089, 091: an activation that is over speaks neither for the next one nor for a plugin that is gone", () => Effect.gen(function* () {
  const runtimes: Array<Plugin.RuntimeShape> = [], lost = Cause.fail("lost")
  const { close, host } = yield* installed([working((x) => Effect.sync(() => { runtimes.push(x) })), service("c", C, [], [], Effect.sleep("1 second"))])
  const seen = yield* recorder(host)
  yield* host.plugin("a").restart()
  yield* host.awaitIdle()
  yield* the(runtimes[0]).reportFailure(lost)
  yield* settle
  expect(states(yield* host.snapshot)).toEqual({ a: "active", c: "active" })
  const closing = yield* Effect.forkChild(close)
  yield* settle
  expect(states(yield* host.snapshot)).toEqual({ c: "stopping" })
  yield* the(runtimes[1]).reportFailure(lost)
  yield* pass("1 second")
  yield* Fiber.join(closing)
  expect(seen.map(brief).filter((e) => e.startsWith("runtime"))).toEqual([])
}))

it.effect("BEH-BR-091: a run that is over does not speak for the stop of the next one", () => Effect.gen(function* () {
  const runtimes: Array<Plugin.RuntimeShape> = []
  const { host } = yield* installed([working((x) => Effect.andThen(Effect.addFinalizer(() => runtimes.length > 1 ? Effect.sleep("1 second") : Effect.void), Effect.sync(() => { runtimes.push(x) })))])
  yield* host.plugin("a").restart()
  yield* host.awaitIdle()
  const seen = yield* recorder(host), disabling = yield* Effect.forkChild(host.plugin("a").disable())
  yield* settle
  expect(states(yield* host.snapshot)).toEqual({ a: "stopping" })
  yield* the(runtimes[0]).reportFailure(Cause.fail("lost"))
  yield* pass("1 second")
  yield* Fiber.join(disabling)
  expect(seen.map(brief)).toEqual(["active>stopping a operator", "stopping>disabled a system"])
}))

// ---- background work
it.effect("BEH-BR-089, 090: work ends with the plugin, before what the plugin holds, and that is no failure", () => Effect.gen(function* () {
  const log: Array<string> = [], note = (line: string) => Effect.sync(() => { log.push(line) })
  const { host } = yield* installed([working(({ background }) => Effect.gen(function* () {
    yield* Effect.acquireRelease(Effect.void, () => note("connection closed"))
    yield* background("loop", Effect.andThen(Effect.addFinalizer(() => note("loop closed")), Effect.never))
    yield* background("once", Effect.addFinalizer(() => note("once closed")))
    yield* Effect.acquireRelease(Effect.void, () => note("cache closed"))
  }))])
  yield* settle
  expect(log).toEqual(["once closed"])
  expect((yield* host.plugin("a").inspect).background).toEqual([{ name: "loop", policy: "fail-plugin", restarts: 0, running: true }, { name: "once", policy: "fail-plugin", restarts: 0, running: false }])
  yield* host.plugin("a").disable()
  expect(log).toEqual(["once closed", "loop closed", "cache closed", "connection closed"])
  expect(yield* host.plugin("a").inspect).toMatchObject({ state: "disabled", background: [] })
}))

it.effect("BEH-BR-089, 090: when the build fails, work ends before what that build had opened", () => Effect.gen(function* () {
  for (const before of [settle, Effect.void]) {
    const log: Array<string> = [], note = (line: string) => Effect.sync(() => { log.push(line) }), { host } = yield* closable()
    yield* host.install(working(({ background }) => Effect.gen(function* () {
      yield* Effect.acquireRelease(Effect.void, () => Effect.andThen(note("connection closed"), Effect.sleep("1 second")))
      yield* background("loop", Effect.andThen(note("loop opened"), Effect.andThen(Effect.addFinalizer(() => Effect.andThen(Effect.sleep("1 second"), note("loop closed"))), Effect.never)))
      yield* before
      return yield* Effect.fail("late")
    })), { onFailure: "report" })
    yield* settle
    yield* settle
    yield* pass("1 second")
    yield* pass("1 second")
    expect(log).toEqual(before === settle ? ["loop opened", "loop closed", "connection closed"] : ["connection closed"])
    expect(yield* entry(host, "a")).toMatchObject({ state: "failed", failure: { phase: "build", message: "late" } })
  }
}))

it.effect("BEH-BR-046, 090: work that fails to clean up after itself is a failed cleanup of the plugin", () => Effect.gen(function* () {
  yield* plants("defects")
  const { host } = yield* installed([working(({ background }) => background("loop", Effect.andThen(Effect.addFinalizer(() => Effect.die("still locked")), Effect.never)))])
  expect(yield* Effect.flip(host.plugin("a").disable())).toMatchObject({ _tag: "CleanupError", causes: [{ message: "background loop: still locked" }] })
}))

it.effect("BEH-BR-090, 134: a run that has lasted `resetAfter` was a good one, and the restarts begin anew", () => Effect.gen(function* () {
  const hourly = Effect.andThen(Effect.sleep("1 hour"), Effect.fail("lost"))
  const poller = (id: string, start: (runtime: Plugin.RuntimeShape, a: Plugin.OptionalService<Context.Service.Shape<typeof A>>) => Effect.Effect<void, never, Scope.Scope | Plugin.Optional<A>>) => Plugin.fromLayer({
    id, requires: [], optional: [A], provides: []
  }, () => Layer.effectDiscard(Effect.gen(function* () { yield* start(yield* Plugin.Runtime, yield* Plugin.Optional(A)) })))
  const { host } = yield* installed([service("a", A, []),
    poller("background", ({ background }) => background("poll", hourly, { onFailure: "restart" })),
    poller("reactive", ({ whenAvailable }) => whenAvailable({ a: A }, () => hourly, { onFailure: "restart" })),
    poller("strict", ({ background }) => background("poll", hourly, { onFailure: "restart", resetAfter: "forever" })),
    poller("twice", ({ whenAvailable }) => whenAvailable({ a: A }, () => Effect.fail("lost"), { onFailure: "restart", schedule: Schedule.recurs(2) }))])
  for (let i = 0; i < 8; i++) { yield* pass("1 hour"); yield* pass("16 seconds") }
  expect(states(yield* host.snapshot)).toMatchObject({ background: "active", reactive: "active", strict: "failed", twice: "failed" })
  expect(yield* entry(host, "twice")).toMatchObject({ failure: { message: containing("after 2 restarts: lost") } })
  expect(yield* entry(host, "strict")).toMatchObject({ failure: { message: containing("after 5 restarts: lost") } })
  expect((yield* host.plugin("background").inspect).background).toMatchObject([{ restarts: 8 }])
}))
it.effect("BEH-BR-090: restarts follow the schedule and touch nothing but the work; when it gives up, the plugin fails", () => Effect.gen(function* () {
  for (const [given, delays] of [[{}, [1, 2, 4, 8, 16]], [{ schedule: Schedule.upTo(Schedule.spaced("3 seconds"), { times: 2 }) }, [3, 3]]] as const) {
    let runs = 0
    const { host } = yield* installed([working(({ background }) => background("loop", Effect.suspend(() => Effect.andThen(Effect.sleep("1 second"), ++runs % 2 ? Effect.fail("lost") : Effect.die("lost"))), { onFailure: "restart", ...given }))])
    const { revision } = yield* host.snapshot
    for (const [restarts, delay] of delays.entries()) {
      yield* pass("1 second")
      expect((yield* host.plugin("a").inspect).background).toEqual([{ name: "loop", policy: "restart", restarts, running: false }])
      yield* pass(delay * 1000 - 1)
      expect(runs).toBe(restarts + 1)
      yield* pass(1)
      expect((yield* host.plugin("a").inspect).background).toEqual([{ name: "loop", policy: "restart", restarts: restarts + 1, running: true }])
    }
    expect((yield* host.snapshot).revision).toBe(revision)
    yield* pass("1 second")
    expect(yield* entry(host, "a")).toMatchObject({ state: "failed", failure: { phase: "runtime", message: `background loop, after ${delays.length} restarts: lost` } })
  }
}))

it.effect("BEH-BR-090: a restart that waits for its turn ends with the plugin", () => Effect.gen(function* () {
  let runs = 0
  const { host } = yield* installed([working(({ background }) => background("loop", Effect.suspend(() => { runs++; return Effect.fail("lost") }), { onFailure: "restart" }))])
  yield* host.plugin("a").disable()
  yield* pass("1 hour")
  expect(runs).toBe(1)
}))

it.effect("BEH-BR-090: an ignored failure is logged and changes nothing", () => {
  const { layer, lines } = logged()
  return Effect.gen(function* () {
    const { host } = yield* installed([working(({ background }) => background("sync", Effect.fail("offline"), { onFailure: "ignore" }))])
    yield* settle
    expect(states(yield* host.snapshot)).toEqual({ a: "active" })
    expect(lines.map((l) => l.split(",")[0])).toEqual(["Error Bridger: plugin a: background sync failed: offline"])
  }).pipe(Effect.provide(layer))
})

it.effect("BEH-BR-086, 090: a lease that the host takes back is a failure of the work that held it", () => Effect.gen(function* () {
  for (const [onFailure, state, restarts] of [["fail-plugin", "failed", 0], ["restart", "active", 1], ["ignore", "active", 0]] as const) {
    const { host } = yield* installed([service("b", B, [])])
    yield* host.install(working(({ background }) => background("reader", Effect.andThen(Effect.ignore(host.lease({ B })), Effect.never), { onFailure })))
    yield* host.awaitIdle()
    yield* settle
    expect((yield* host.plugin("b").inspect).leases).toBe(1)
    const removing = yield* Effect.forkChild(host.plugin("b").remove({ drain: "1 second", onDrainTimeout: "revoke" }))
    yield* pass("1 second")
    yield* Fiber.join(removing)
    yield* pass("1 second")
    expect([onFailure, (yield* entry(host, "a"))?.state]).toEqual([onFailure, state])
    if (state === "active") expect((yield* host.plugin("a").inspect).background).toMatchObject([{ restarts, running: onFailure === "restart" }])
  }
}))

it.effect("BEH-BR-088: work is no step of the plugin: it may wait for the host, and stop its own plugin", () => Effect.gen(function* () {
  const go = yield* Deferred.make<void>(), carried: Array<unknown> = []
  const { host } = yield* closable()
  yield* host.install(working(({ background }) => background("self", Effect.gen(function* () {
    carried.push(yield* CurrentTransition, yield* heldIds)
    yield* host.awaitIdle()
    yield* Deferred.await(go)
    yield* host.plugin("a").disable()
  }), { onFailure: "fail-plugin" })))
  yield* host.awaitIdle()
  yield* settle
  expect(carried).toMatchObject([{ _tag: "None" }, []])
  yield* Deferred.succeed(go, undefined)
  yield* settle
  expect(states(yield* host.awaitIdle())).toEqual({ a: "disabled" })
}))

it.effect.each(["background", "whenAvailable"] as const)("BEH-BR-083, 088: %s that a call starts holds what the caller has a scoped lease on, and not what the caller only uses", (how) => Effect.gen(function* () {
  class Starter extends Context.Service<Starter, { readonly start: (work: Effect.Effect<void>) => Effect.Effect<void> }>()("test/Starter") {}
  const starts = Plugin.fromLayer({ id: "starts", requires: [], provides: [Starter], optional: [B] }, () => Layer.effect(Starter, Effect.gen(function* () {
    const { background, whenAvailable } = yield* Plugin.Runtime, b = yield* Plugin.Optional(B), scope = yield* Effect.scope
    return { start: (work) => Scope.provide(how === "background" ? background("later", work) : Effect.provideService(whenAvailable({ b: B }, () => work), Plugin.Optional(B), b), scope) }
  })))
  const { host } = yield* installed([service("a", A, []), service("b", B, []), service("c", C, []), starts])
  const own = how === "background" ? [] : ["b"], held: Array<ReadonlyArray<string>> = [], restarted: Array<unknown> = []
  /** Starts work inside a use of A, and lets it restart the plugin of A once that has ended. */
  const start = Effect.gen(function* () {
    const ended = yield* Deferred.make<void>()
    yield* host.use(A, () => host.use(Starter, (x) => x.start(Effect.gen(function* () {
      held.push(yield* heldIds)
      yield* Deferred.await(ended)
      restarted.push(failureOf(yield* Effect.exit(host.plugin("a").restart())))
    }))))
    yield* Deferred.succeed(ended, undefined)
    yield* settle
  })
  yield* start
  // The lease is on the fiber that calls `use`, whose callback runs in another.
  yield* Effect.scoped(Effect.andThen(host.lease({ A, C }), start))
  yield* start
  expect(held).toEqual([own, ["a", ...own, "c"], own])
  expect(restarted).toMatchObject([undefined, { _tag: "WouldDeadlock", id: "a" }, undefined])
}))

it.effect("BEH-BR-118: work that is over gives way to the next of its name; two that run are both shown", () => Effect.gen(function* () {
  let runtime!: Plugin.RuntimeShape
  const { host } = yield* installed([working((x) => Effect.sync(() => { runtime = x }))])
  yield* runtime.background("first", Effect.void)
  for (let i = 0; i < 3; i++) { yield* runtime.background("job", Effect.void); yield* settle }
  expect((yield* host.plugin("a").inspect).background.map((x) => x.name)).toEqual(["first", "job"])
  for (let i = 0; i < 2; i++) yield* runtime.background("job", Effect.never)
  expect((yield* host.plugin("a").inspect).background.map((x) => x.running)).toEqual([false, true, true])
}))

// ---- health checks
it.effect("BEH-BR-092: the checks move the health, one good one clears the count, and enough bad ones in a row fail the plugin", () => Effect.gen(function* () {
  let well = true
  const { host } = yield* installed([checked(Effect.suspend(() => well ? Effect.void : Effect.fail("disk full")), 3), service("b", B, [A])])
  const health = Effect.map(entry(host, "a"), (x) => x?.state === "active" ? x.health : x?.state)
  expect([yield* health, (yield* entry(host, "b"))]).toMatchObject(["unknown", { health: "unknown" }])
  yield* pass("9999 millis")
  expect(yield* health).toBe("unknown")
  yield* pass("1 millis")
  const { revision } = yield* host.snapshot
  expect(yield* health).toBe("healthy")
  yield* pass("10 seconds")
  expect((yield* host.snapshot).revision).toBe(revision)
  well = false
  for (let i = 0; i < 2; i++) { yield* pass("10 seconds"); expect(yield* health).toBe("degraded") }
  expect((yield* host.snapshot).revision).toBe(revision + 1)
  well = true
  yield* pass("10 seconds")
  expect(yield* health).toBe("healthy")
  well = false
  for (let i = 0; i < 2; i++) { yield* pass("10 seconds"); expect(yield* health).toBe("degraded") }
  yield* pass("10 seconds")
  expect(yield* entry(host, "a")).toMatchObject({ state: "failed", failure: { phase: "runtime", message: "health check failed (3 in a row): disk full" } })
  yield* host.plugin("a").retry()
  yield* host.awaitIdle()
  expect(yield* health).toBe("unknown")
  yield* pass("20 seconds")
  expect(yield* health).toBe("degraded")
}))

it.effect("BEH-BR-092: a check uses what the plugin requires and provides, and nothing of whoever caused its start", () => Effect.gen(function* () {
  const used: Array<unknown> = []
  const { host } = yield* installed([service("b", B, [])])
  yield* host.install(withHealth(Plugin.fromLayer({ id: "a", requires: [B], provides: [A] }, () => Layer.succeed(A, "own")),
    Effect.gen(function* () { used.push(yield* A, yield* B, (yield* Effect.serviceOption(C))._tag, yield* heldIds) }))).pipe(Effect.provideService(C, "caller"))
  yield* host.awaitIdle()
  yield* settle
  yield* pass("1 second")
  expect(used).toEqual(["own", "b", "None", ["a"]])
}))

it.effect("BEH-BR-093: a check that takes too long has failed, even one that cannot be interrupted", () => Effect.gen(function* () {
  for (const hang of [Effect.never, Effect.uninterruptible(Effect.sleep("1 minute"))]) {
    const { host } = yield* installed([checked(hang, 1)])
    yield* pass("11999 millis")
    expect(yield* host.plugin("a").inspect).toMatchObject({ state: "active", leases: 1 })
    yield* pass("1 millis")
    expect((yield* entry(host, "a"))?.state).toBe(hang === Effect.never ? "failed" : "stopping")
    yield* pass("1 minute")
    expect(yield* entry(host, "a")).toMatchObject({ state: "failed", failure: { message: "health check failed (1 in a row): no answer in 2000 ms" } })
  }
}))

it.effect("BEH-BR-092, 093: a stop ends the check that runs, at once and uncounted, and waits for its finalizers before anything closes", () => Effect.gen(function* () {
  const log: Array<string> = []
  const { host } = yield* installed([withHealth(Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.as(Effect.addFinalizer(() => Effect.sync(() => { log.push("closed") })), "a"))),
    Effect.onInterrupt(Effect.never, () => Effect.andThen(Effect.sleep("1 second"), Effect.sync(() => { log.push("check ended") }))), { every: "10 seconds", timeout: "1 minute" })])
  yield* pass("10 seconds")
  yield* host.awaitIdle()
  const disabling = yield* Effect.forkChild(host.plugin("a").disable())
  yield* pass("1 second")
  yield* Fiber.join(disabling)
  expect(log).toEqual(["check ended", "closed"])
  expect(states(yield* host.snapshot)).toEqual({ a: "disabled" })
  yield* pass("1 hour")
  expect(log).toHaveLength(2)
}))

it.effect("BEH-BR-092, 093: whatever the order within one instant, no check starts or counts once the stop has begun", () => Effect.gen(function* () {
  for (let ticks = 0; ticks < 30; ticks++) for (const stopFirst of [true, false]) {
    const wrong: Array<string> = [], some = Effect.gen(function* () { for (let i = 0; i < ticks; i++) yield* Effect.yieldNow })
    let closed = false
    const { host } = yield* installed([withHealth(Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.as(Effect.addFinalizer(() => Effect.sync(() => { closed = true })), "a"))),
      Effect.suspend(() => { if (closed) wrong.push("checked while closed"); return stopFirst ? Effect.fail("ill") : Effect.andThen(some, Effect.fail("ill")) }), { every: "10 seconds" })])
    const seen = yield* recorder(host)
    const stopping = yield* Effect.forkChild(Effect.sleep("10 seconds").pipe(Effect.andThen(stopFirst ? some : Effect.void), Effect.andThen(Effect.exit(host.plugin("a").disable()))))
    yield* pass("10 seconds")
    yield* settle
    yield* Fiber.join(stopping)
    const told = seen.map(brief), stop = told.indexOf("active>stopping a operator")
    expect([ticks, wrong, stop >= 0 && told.includes("runtime-failure a")]).toEqual([ticks, [], false])
  }
}))

it.effect("BEH-BR-093, 074: an aborted stop goes on with the health and the count it had", () => Effect.gen(function* () {
  let checks = 0
  const { host } = yield* installed([checked(Effect.suspend(() => { checks++; return Effect.fail("slow") }), 2)])
  yield* holding(host, A, yield* Deferred.make<void>())
  yield* pass("10 seconds")
  const disabling = yield* Effect.forkChild(Effect.flip(host.plugin("a").disable({ drain: "30 seconds", onDrainTimeout: "park" })))
  yield* pass("30 seconds")
  yield* Fiber.join(disabling)
  expect(checks).toBe(1)
  yield* host.plugin("a").abort()
  expect(yield* entry(host, "a")).toMatchObject({ state: "active", health: "degraded" })
  yield* pass("10 seconds")
  expect(yield* entry(host, "a")).toMatchObject({ state: "stopping", reason: "runtime-failure" })
}))

it.effect("BEH-BR-092: a check holds its plugin, so a call from it that waits for the plugin is refused", () => Effect.gen(function* () {
  let host!: Bridger.Host
  const refused: Array<unknown> = []
  ;({ host } = yield* installed([checked(Effect.suspend(() => Effect.flatMap(Effect.flip(host.plugin("a").restart()), (e) => Effect.sync(() => { refused.push(e) }))))]))
  yield* pass("10 seconds")
  expect(refused).toMatchObject([{ _tag: "WouldDeadlock", id: "a" }])
}))

it.effect("BEH-BR-075, 092: a closing host ends the checks and the work", () => Effect.gen(function* () {
  let ended = 0
  const { close, host } = yield* installed([checked(Effect.onInterrupt(Effect.never, () => Effect.sync(() => { ended++ }))), ...chain().slice(1),
    Plugin.fromLayer({ id: "works", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Plugin.Runtime, (x) => x.background("job", Effect.onInterrupt(Effect.never, () => Effect.sync(() => { ended++ }))))))])
  yield* pass("10 seconds")
  expect(ended).toBe(0)
  yield* close
  expect(ended).toBe(2)
  expect((yield* host.snapshot).plugins).toEqual([])
}))

// ---- who it is
it.effect("a plugin knows its own name, as the host shows it: also a child, a member of a group, and one in another realm", () => Effect.gen(function* () {
  const told: Array<PluginId> = []
  const who = (name: string, then: Run = () => Effect.void) => Plugin.fromLayer({ id: name, requires: [], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Plugin.Runtime, (runtime) => { told.push(runtime.plugin); return then(runtime) })))
  const { host } = yield* closable(), tenant = yield* host.realms.open("tenant", { isolate: [] })
  yield* host.install(who("app", ({ mount }) => Effect.andThen(mount(who("kid")), mount(who("guest"), { realm: "tenant" }))))
  yield* tenant.install(Plugin.group({ id: "suite" }, [{ plugin: who("one", ({ mount }) => mount(who("deep"))) }]))
  yield* host.awaitIdle({ everyRealm: true })
  const names = (all: ReadonlyArray<PluginId>) => all.map((x) => `${x.realm} ${x.id}`).toSorted()
  expect(names(told)).toEqual(["default app", "default app/kid", "tenant app/guest", "tenant suite/one", "tenant suite/one/deep"])
  // The same as anywhere else: it finds the plugin, and compares by value.
  for (const plugin of told) expect(yield* host.plugin(plugin).inspect).toMatchObject({ ...plugin, state: "active" })
}))

it.effect("BEH-BR-090: work that a method starts goes on after the call, until the plugin stops", () => Effect.gen(function* () {
  class Jobs extends Context.Service<Jobs, { readonly run: Effect.Effect<void> }>()("test/Jobs") {}
  const seen: Array<string> = [], note = (text: string) => Effect.sync(() => { seen.push(text) })
  const { host } = yield* installed([Plugin.define({ id: "a", provides: { jobs: Jobs } }, () => Effect.map(Plugin.Runtime, ({ start }) => ({
    jobs: { run: start("job", Effect.andThen(Effect.addFinalizer(() => note("closed")), Effect.andThen(note("began"), Effect.never)), { onFailure: "fail-plugin" }) }
  })))])
  yield* host.use(Jobs, (jobs) => jobs.run)
  yield* settle
  expect(seen).toEqual(["began"])
  expect((yield* host.plugin("a").inspect).background).toEqual([{ name: "job", policy: "fail-plugin", restarts: 0, running: true }])
  yield* host.plugin("a").disable()
  expect(seen).toEqual(["began", "closed"])
}))

it.effect("BEH-BR-090: work of `start` is listed for as long as it is not over, so that a name for each does not fill the list", () => Effect.gen(function* () {
  let runtime!: Plugin.RuntimeShape
  const { host } = yield* installed([working((x) => Effect.sync(() => { runtime = x }))]), gate = yield* Deferred.make<void>()
  yield* runtime.start("stays", Deferred.await(gate), { onFailure: "ignore" })
  for (let i = 0; i < 20; i++) yield* runtime.start(`mail ${i}`, i % 2 ? Effect.fail("lost") : Effect.void, { onFailure: "ignore" })
  yield* settle
  const names = Effect.map(host.plugin("a").inspect, ({ background }) => background.map(({ name }) => name))
  expect(yield* names).toEqual(["stays"])
  yield* Deferred.succeed(gate, undefined)
  yield* settle
  expect(yield* names).toEqual([])
}))

it.effect("BEH-BR-090: work whose scope ends before it begins is not shown as running", () => Effect.gen(function* () {
  let runtime!: Plugin.RuntimeShape
  const { host } = yield* installed([working((x) => Effect.sync(() => { runtime = x }))])
  yield* Effect.scoped(runtime.background("job", Effect.never))
  yield* settle
  expect((yield* host.plugin("a").inspect).background).toEqual([{ name: "job", policy: "fail-plugin", restarts: 0, running: false }])
}))
