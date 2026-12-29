// What becomes of a plugin when a call that stops it runs out of time (BEH-BR-074, 079; ADR-BR-015, 038).
import { expect } from "@effect/vitest"
import { Cause, Context, Deferred, Effect, Exit, Fiber, Layer, Schema } from "effect"
import { NextConfig, Bridger, DrainTimeout, IdGenerator, Plugin, type StopOptions } from "../src/index.js"
import { A, audit, B, brief, by, C, chain, D, entry, failureOf, field, fork, gate as gated, holding, id, installed, next, pass, recorder, service, settle, states, the, told } from "./support.js"
import { it } from "./watched.js"

const undone = { state: "undone" }
/** A stop that runs out of time is undone unless the call says otherwise. */
const abort = { drain: "1 second" } as const satisfies StopOptions
const gave = (fiber: Fiber.Fiber<Exit.Exit<unknown, unknown>>) => Effect.map(Fiber.join(fiber), failureOf)
/** Runs a call until its limit of one second has passed, and yields what it failed with. */
const timedOut = (call: Effect.Effect<unknown, unknown>) => Effect.gen(function* () {
  const calling = yield* fork(call)
  yield* pass("1 second")
  return yield* gave(calling)
})
/** A plugin that mounts children in its scope. */
const parent = Effect.gen(function* () {
  let runtime!: Plugin.RuntimeShape
  const plugin: Plugin.Any = Plugin.define({ id: "app", requires: [], provides: [D], build: Layer.effect(D, Effect.map(Plugin.Runtime, (given) => { runtime = given; return "app" })) })
  const { host } = yield* installed([plugin])
  return { host, runtime }
})

it.effect("BEH-BR-074: a call that runs out of time leaves the plugin at work, whoever asked and however slow its callers are", () => Effect.gen(function* () {
  const brings = Plugin.define({ id: "a", requires: [], provides: [A], config: Schema.Number, build: Layer.effect(A, Effect.map(Plugin.Config<number>(), ({ value }) => `a${value}`)) })
  for (const call of [
    (host: Bridger.Host) => host.restart("a", abort), (host: Bridger.Host) => host.remove("a", abort), (host: Bridger.Host) => host.disable("a", abort),
    (host: Bridger.Host) => host.replace(service("a", B, []), NextConfig.source, abort), (host: Bridger.Host) => host.reconfigure("a", NextConfig.value(2), abort)
  ]) {
    const { host } = yield* installed([brings], { config: () => Effect.succeed(1) }), gate = yield* Deferred.make<void>()
    const using = yield* holding(host, A, gate), before = yield* entry(host, "a")
    yield* settle
    expect(yield* timedOut(call(host))).toEqual(new DrainTimeout({ ...id("a"), leases: 1, stop: { state: "undone" } }))
    // The same activation, with its lease, its definition and its configuration; and it takes new callers.
    expect(yield* entry(host, "a")).toEqual(before)
    expect(yield* host.inspect("a")).not.toHaveProperty("pending")
    expect(yield* host.use(A, Effect.succeed)).toBe("a1")
    yield* Deferred.succeed(gate, undefined)
    expect(yield* Fiber.join(using)).toEqual(Exit.succeed("a1"))
    yield* host.restart("a")
    yield* host.awaitIdle()
    expect(yield* host.use(A, Effect.succeed)).toBe("a1")
  }
}))

it.effect("BEH-BR-074: it is undone in one change, which never shows as parked; what had stopped already starts again", () => Effect.gen(function* () {
  const log: Array<string> = [], closes = yield* Deferred.make<void>()
  // d holds b back; c has stopped; e is closing.
  class E extends Context.Service<E, string>()("test/E") {}
  const { host } = yield* installed([service("a", A, [], log), service("b", B, [A], log), service("d", D, [B], log), service("c", C, [A], log), service("e", E, [A], log, Deferred.await(closes))])
  yield* holding(host, D, yield* Deferred.make<void>())
  const seen = yield* recorder(host), before = yield* host.snapshot
  expect(yield* timedOut(host.restart("a", abort))).toMatchObject({ _tag: "DrainTimeout", ...id("d"), target: id("a"), stop: undone })
  yield* host.use(A, Effect.succeed)
  const events = seen.splice(0), from = events.findIndex(({ type }) => type === "drain-timeout"), change = events.slice(from)
  expect(events.filter(({ type }) => type === "stop-parked")).toEqual([])
  expect(change.slice(0, 7).map(brief)).toEqual(["drain-timeout d 1 for a", "stop-aborted a ends restart", "stopping>active a operator", "stop-aborted b", "stopping>active b operator", "stop-aborted d", "stopping>active d operator"])
  expect(change[7] && brief(change[7])).toBe("waiting>starting c provider-return")
  expect(new Set(change.slice(0, 8).map((e) => e.revision)).size).toBe(1)
  expect(states(yield* host.snapshot)).toEqual({ a: "active", b: "active", d: "active", c: "active", e: "stopping" })
  yield* Deferred.succeed(closes, undefined)
  yield* host.awaitIdle()
  expect(states(yield* host.snapshot)).toEqual(states(before))
  // What the attempt has cost: the runs of those that nobody held.
  expect(log).toEqual(["c closed before a", "e closed before a"])
}))

it.effect("BEH-BR-074, 125: one that has lost a child cannot be undone: the call says that it is parked, and why", () => Effect.gen(function* () {
  const { host, runtime } = yield* parent
  yield* (yield* runtime.install(service("kid", A, []))).awaitActive()
  // Only the parent is held: its child goes first, and is gone when the limit passes.
  const gate = yield* Deferred.make<void>()
  yield* holding(host, D, gate)
  yield* settle
  const seen = yield* recorder(host)
  expect(yield* timedOut(host.restart("app", abort))).toMatchObject({ ...id("app"), leases: 1, stop: { state: "parked", because: "child-removed" } })
  yield* settle
  expect(seen.map(brief).slice(-2)).toEqual(["drain-timeout app 1", "stop-parked app 1"])
  expect(yield* entry(host, "app")).toMatchObject({ state: "stopping", reason: "restart", parked: true })
  expect(yield* Effect.flip(host.abort("app"))).toMatchObject({ _tag: "Conflict", pending: "child-removed" })
  // The call repeated, whatever it asks for at its limit, goes on from there.
  yield* Deferred.succeed(gate, undefined)
  yield* host.restart("app", abort)
  expect((yield* host.awaitIdle()).plugins).toMatchObject([{ id: "app", state: "active" }])
}))

it.effect("BEH-BR-074, 125: a child whose parent goes is not undone: it goes with it", () => Effect.gen(function* () {
  const { host, runtime } = yield* parent, gate = yield* Deferred.make<void>()
  yield* (yield* runtime.install(service("kid", A, []))).awaitActive()
  yield* holding(host, A, gate)
  yield* settle
  const restarting = yield* fork(host.restart("app/kid", abort)), removing = yield* fork(host.remove("app"))
  yield* pass("1 second")
  expect(yield* gave(restarting)).toMatchObject({ ...id("app/kid"), stop: { state: "parked", because: "remove" } })
  yield* Deferred.succeed(gate, undefined)
  expect(yield* Fiber.join(removing)).toEqual(Exit.void)
  expect((yield* host.snapshot).plugins).toEqual([])
}))

it.effect("BEH-BR-074, 079: one whose provider stops stays parked until that one takes it along, or brings it back", () => Effect.gen(function* () {
  for (const provider of ["goes", "is undone too"] as const) {
    const { host } = yield* installed(chain()), gate = yield* Deferred.make<void>()
    yield* holding(host, B, gate)
    yield* settle
    const dependent = yield* fork(host.restart("b", abort))
    const removing = yield* fork(host.remove("a", { ...abort, drain: "3 seconds" }))
    yield* pass("1 second")
    expect(yield* gave(dependent)).toMatchObject({ stop: { state: "parked", because: "provider-stopping" } })
    // By now the stop of the provider has taken it up.
    expect(yield* entry(host, "b")).toMatchObject({ state: "stopping", reason: "dependency-loss", parked: false })
    if (provider === "goes") yield* Deferred.succeed(gate, undefined)
    yield* pass("3 seconds")
    if (provider === "goes") expect([yield* Fiber.join(removing), states(yield* host.snapshot)]).toEqual([Exit.void, { b: "waiting" }])
    else expect([yield* gave(removing), states(yield* host.snapshot)]).toMatchObject([{ ...id("b"), stop: undone }, { a: "active", b: "active" }])
  }
}))

it.effect("BEH-BR-074: two calls that run out of time at the same moment leave nothing parked, in either order", () => Effect.gen(function* () {
  for (const order of [["b", "a"], ["a", "b"]] as const) {
    const { host } = yield* installed(chain())
    yield* holding(host, B, yield* Deferred.make<void>())
    yield* settle
    const calls = yield* Effect.forEach(order, (name) => fork(host.restart(name, abort)))
    yield* pass("1 second")
    yield* pass("1 second")
    for (const call of calls) expect(yield* gave(call)).toMatchObject({ _tag: "DrainTimeout" })
    expect(states(yield* host.snapshot), order.join()).toEqual({ a: "active", b: "active" })
  }
}))

it.effect("BEH-BR-074: whoever wanted it parked keeps that when its provider comes back", () => Effect.gen(function* () {
  const { host } = yield* installed(chain())
  yield* holding(host, B, yield* Deferred.make<void>())
  yield* settle
  expect(yield* timedOut(host.disable("b", { ...abort, onDrainTimeout: "park" }))).toMatchObject({ stop: { state: "parked", because: "asked" } })
  expect(yield* entry(host, "b")).toMatchObject({ parked: true, reason: "disable" })
  // The provider's stop ends what was asked of it; from then on it goes, or comes back, with that.
  expect(yield* timedOut(host.restart("a", abort))).toMatchObject({ stop: undone })
  expect(states(yield* host.snapshot)).toEqual({ a: "active", b: "active" })
}))

it.effect("BEH-BR-074: one that only its provider's parked stop kept from being undone comes back with that one", () => Effect.gen(function* () {
  const { host } = yield* installed(chain())
  yield* holding(host, B, yield* Deferred.make<void>())
  yield* settle
  yield* timedOut(host.restart("a", { ...abort, onDrainTimeout: "park" }))
  expect(yield* timedOut(host.restart("b", abort))).toMatchObject({ ...id("b"), stop: { state: "parked", because: "provider-stopping" } })
  yield* host.abort("a")
  expect(states(yield* host.snapshot)).toEqual({ a: "active", b: "active" })
}))

it.effect("BEH-BR-074, 079: a dependent that another provider also stops is left to that one", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, []), service("c", C, []), service("both", B, [A, C])]), gate = yield* Deferred.make<void>()
  yield* holding(host, B, gate)
  yield* settle
  const short = yield* fork(host.remove("a", abort)), long = yield* fork(host.remove("c", { drain: "10 seconds" })), seen = yield* recorder(host)
  yield* pass("1 second")
  expect(yield* gave(short)).toMatchObject({ ...id("both"), target: id("a"), stop: undone })
  expect(states(yield* host.snapshot)).toEqual({ a: "active", c: "stopping", both: "stopping" })
  expect(seen.map(brief)).toEqual(["drain-timeout both 1 for a", "stop-parked both 1 for a", "stop-aborted a ends remove", "stopping>active a operator", "stop-resumed both cascade"])
  yield* Deferred.succeed(gate, undefined)
  expect(yield* Fiber.join(long)).toEqual(Exit.void)
  expect(states(yield* host.snapshot)).toEqual({ a: "active", both: "waiting" })
}))

it.effect("BEH-BR-072, 074: who joins is told what the owner's limit did; who overtakes brings a limit and an end of its own", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, [])])
  yield* holding(host, A, yield* Deferred.make<void>())
  yield* settle
  const owner = yield* fork(host.restart("a", abort)), joined = yield* fork(host.restart("a", { drain: "1 hour", onDrainTimeout: "park" }))
  yield* pass("1 second")
  for (const call of [owner, joined]) expect(yield* gave(call)).toMatchObject({ _tag: "DrainTimeout", stop: undone })
  const first = yield* fork(host.restart("a", { drain: "1 second", onDrainTimeout: "park" })), second = yield* fork(host.remove("a", { ...abort, drain: "2 seconds" }))
  expect(yield* gave(first)).toMatchObject({ _tag: "Superseded" })
  yield* pass("1 second")
  expect(yield* entry(host, "a")).toMatchObject({ state: "stopping", parked: false })
  yield* pass("1 second")
  expect([yield* gave(second), states(yield* host.snapshot)]).toMatchObject([{ stop: undone }, { a: "active" }])
}))

it.effect("BEH-BR-073: a call that waited for the stop of a dependent finds it at work, and stops it itself", () => Effect.gen(function* () {
  const { host } = yield* installed(chain()), gate = yield* Deferred.make<void>()
  yield* holding(host, B, gate)
  yield* settle
  const provider = yield* fork(host.restart("a", abort)), dependent = yield* fork(host.disable("b"))
  yield* pass("1 second")
  expect(yield* gave(provider)).toMatchObject({ stop: undone })
  expect(yield* host.inspect("b")).toMatchObject({ state: "stopping", pending: { operation: "disable" } })
  yield* Deferred.succeed(gate, undefined)
  expect(yield* Fiber.join(dependent)).toEqual(Exit.void)
  expect(states(yield* host.snapshot)).toEqual({ a: "active", b: "disabled" })
}))

it.effect("BEH-BR-074: the last lease that ends as the limit passes: the call has either stopped the plugin or left it at work", () => Effect.gen(function* () {
  const ends = new Set<string>()
  for (const [lease, drain] of [[1000, 999], [1000, 1000], [999, 1000], [1000, 1001]] as const) for (const turns of [0, 1, 2, 3, 5, 8]) {
    const { host } = yield* installed([service("a", A, [])]), before = yield* entry(host, "a")
    yield* Effect.forkChild(host.use(A, () => Effect.andThen(Effect.sleep(lease), Effect.forEach(Array.from({ length: turns }), () => Effect.yieldNow, { discard: true }))))
    yield* settle
    const calling = yield* fork(host.disable("a", { drain }))
    yield* pass("2 seconds")
    const exit = yield* Fiber.join(calling), now = yield* entry(host, "a")
    if (Exit.isSuccess(exit)) expect(now).toMatchObject({ state: "disabled" })
    else {
      expect(failureOf(exit)).toMatchObject({ _tag: "DrainTimeout", stop: undone })
      expect(now).toEqual(before)
      if (field(failureOf(exit), "leases") === 0) ends.add("no lease left")
    }
    ends.add(exit._tag)
  }
  expect(ends).toEqual(new Set(["Success", "Failure"]))
}))

it.effect("BEH-BR-091: a plugin that broke while it was stopped breaks down once that is undone", () => Effect.gen(function* () {
  let runtime!: Plugin.RuntimeShape
  const { host } = yield* installed([Plugin.define({ id: "a", requires: [], provides: [A], build: Layer.effect(A, Effect.map(Plugin.Runtime, (given) => { runtime = given; return "a" })) })], { drainTimeout: "1 second" })
  const using = yield* holding(host, A, yield* Deferred.make<void>())
  const calling = yield* fork(host.restart("a", abort))
  yield* runtime.reportFailure(Cause.fail("broken"))
  yield* pass("1 second")
  expect(yield* gave(calling)).toMatchObject({ stop: undone })
  // A stop that nobody asked for: at its limit it takes the leases back, as before.
  expect(yield* entry(host, "a")).toMatchObject({ state: "stopping", reason: "runtime-failure", parked: false })
  yield* pass("1 second")
  expect([failureOf(yield* Fiber.join(using)), yield* entry(host, "a")]).toMatchObject([{ _tag: "LeaseRevoked" }, { state: "failed" }])
}))

it.effect("BEH-BR-075, 107: a closing host undoes nothing: the call ends with it", () => Effect.gen(function* () {
  const { host } = yield* installed(chain(), { shutdownTimeout: "3 seconds" })
  yield* holding(host, B, yield* Deferred.make<void>())
  yield* settle
  const calling = yield* fork(host.restart("a", abort)), seen = yield* recorder(host), closing = yield* fork(host.shutdown())
  yield* pass("1 second")
  expect(yield* gave(calling)).toMatchObject({ _tag: "HostClosed" })
  expect(states(yield* host.snapshot)).toEqual({ a: "stopping", b: "stopping" })
  yield* pass("2 seconds")
  expect(Exit.isSuccess(yield* Fiber.join(closing))).toBe(true)
  expect(seen.filter(({ type }) => type === "stop-aborted" || type === "drain-timeout" || type === "stop-parked")).toEqual([])
}))

it.effect("BEH-BR-074, 188, 199: the trail says who asked, that it ran out of time and that it was undone, and no gate is asked about that", () => Effect.gen(function* () {
  const { records, wired } = audit(), { asked, guarded } = gated(), configured: Plugin.Any = { ...service("a", A, []), config: Schema.Struct({ n: Schema.Number }) }
  let n = 0
  const { host } = yield* guarded(wired(installed([configured, service("b", B, [A]), service("c", C, [A])], { config: () => Effect.succeed({ n: 1 }) }))).pipe(Effect.provideService(IdGenerator, { next: Effect.sync(() => `id-${++n}`) }))
  yield* holding(host, B, yield* Deferred.make<void>())
  yield* next(records)
  asked.length = 0
  expect(yield* timedOut(host.reconfigure("a", NextConfig.value({ n: 2 }), { ...abort, ...by("one") }))).toMatchObject({ stop: undone })
  yield* host.awaitIdle()
  const seen = yield* next(records), [requested, stopped, ended, ...rest] = seen
  expect(seen.map(told)).toEqual(["reconfigure a requested {n}", "system-stop c >waiting", "intent-ended a >active {n}", "reconfigure a failed {n} DrainTimeout", "system-start c >active"])
  expect(ended).toMatchObject({ endsIntentOf: the(requested).recordId, before: { state: "stopping" }, after: { state: "active" } })
  expect(the(the(rest[0]).error).message).toBe("plugin b still had 1 lease when the time was up: plugin a goes on as before")
  for (const r of [stopped, ended, rest[1]]) expect(r).toMatchObject({ causationId: the(requested).recordId, correlationId: "one", actor: { id: "bridger:system" } })
  expect(asked.map(({ operation }) => operation)).toEqual(["reconfigure"])
}))

it.effect("BEH-BR-155: a list that runs out of time leaves a plugin as it was, and the next run asks for the same again", () => Effect.gen(function* () {
  const { host } = yield* installed([]), a = service("a", A, []), gate = yield* Deferred.make<void>()
  yield* host.reconcile([{ plugin: a }])
  yield* host.awaitIdle()
  yield* holding(host, A, gate)
  yield* settle
  const pruned = yield* fork(host.reconcile([], { drain: "1 second" }))
  yield* pass("1 second")
  expect(yield* yield* Fiber.join(pruned)).toMatchObject({ removed: [], rejected: [{ ...id("a"), reason: { _tag: "DrainTimeout", stop: undone } }] })
  // The list may change its mind: a parked removal would refuse that.
  expect(yield* host.reconcile([{ plugin: a }])).toMatchObject({ unchanged: [id("a")], rejected: [] })
  yield* Deferred.succeed(gate, undefined)
  expect(yield* host.reconcile([])).toMatchObject({ removed: [id("a")] })
}))

it.effect("BEH-BR-074: what parking keeps and undoing loses: a caller that came in between holds up the call that is repeated", () => Effect.gen(function* () {
  for (const [onDrainTimeout, waits] of [["park", false], ["abort", true]] as const) {
    const { host } = yield* installed([service("a", A, [])]), first = yield* Deferred.make<void>(), later = yield* Deferred.make<void>()
    yield* holding(host, A, first)
    yield* settle
    yield* timedOut(host.restart("a", { drain: "1 second", onDrainTimeout }))
    const between = yield* holding(host, A, later)
    yield* settle
    expect(between.pollUnsafe() === undefined).toBe(waits)
    const again = yield* fork(host.restart("a", { drain: "1 minute" }))
    yield* Deferred.succeed(first, undefined)
    yield* settle
    expect(again.pollUnsafe() === undefined, onDrainTimeout).toBe(waits)
    yield* Deferred.succeed(later, undefined)
    expect(yield* Fiber.join(again)).toEqual(Exit.void)
  }
}))

it.effect("BEH-BR-155: whatever a list stops a plugin for, its limits are those of the call", () => Effect.gen(function* () {
  const a = service("a", A, []), lists = [[], [{ plugin: a, disabled: true }], [{ plugin: service("a", A, []) }]]
  for (const list of lists) {
    const { host } = yield* installed([])
    yield* host.reconcile([{ plugin: a }])
    yield* host.awaitIdle()
    yield* holding(host, A, yield* Deferred.make<void>())
    yield* settle
    const running = yield* fork(host.reconcile(list, { drain: "1 second", onDrainTimeout: "park" }))
    yield* pass("1 second")
    expect(yield* yield* Fiber.join(running)).toMatchObject({ rejected: [{ ...id("a"), reason: { _tag: "DrainTimeout", stop: { state: "parked", because: "asked" } } }] })
  }
}))
