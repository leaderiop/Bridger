// What becomes of a plugin when a call that stops it runs out of time (BEH-BR-074, 079; ADR-BR-015, 038).
import { expect } from "@effect/vitest"
import { Cause, Context, Deferred, Effect, Exit, Fiber, Layer, Schema } from "effect"
import { Bridger, DrainTimeout, IdGenerator, Plugin, type StopOptions } from "../src/index.js"
import { A, audit, B, brief, broken, by, C, chain, D, entry, failureOf, field, fork, gate as gated, holding, id, installed, next, pass, recorder, service, settle, states, the, told } from "./support.js"
import { it } from "./watched.js"

class Missing extends Context.Service<Missing, string>()("test/Missing") {}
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
  const plugin: Plugin.Any = Plugin.fromLayer({ id: "app", requires: [], provides: [D] }, () => Layer.effect(D, Effect.map(Plugin.Runtime, (given) => { runtime = given; return "app" })))
  const { host } = yield* installed([plugin])
  return { host, runtime }
})

it.effect("BEH-BR-074: a call that runs out of time leaves the plugin at work, whoever asked and however slow its callers are", () => Effect.gen(function* () {
  const brings = Plugin.fromLayer({ id: "a", requires: [], provides: [A], config: Schema.Number }, () => Layer.effect(A, Effect.map(Plugin.Config<number>(), ({ config: value }) => `a${value}`)))
  for (const call of [
    (host: Bridger.Host) => host.plugin("a").restart(abort), (host: Bridger.Host) => host.plugin("a").remove(abort), (host: Bridger.Host) => host.plugin("a").disable(abort),
    (host: Bridger.Host) => host.plugin("a").replace(service("a", B, []), { configFrom: "source", ...abort }), (host: Bridger.Host) => host.plugin("a").reconfigure({ config: 2, ...abort })
  ]) {
    const { host } = yield* installed([brings], { config: () => Effect.succeed(1) }), gate = yield* Deferred.make<void>()
    const using = yield* holding(host, A, gate), before = yield* entry(host, "a")
    yield* settle
    expect(yield* timedOut(call(host))).toEqual(new DrainTimeout({ ...id("a"), leases: 1, holders: [{ of: { kind: "service", id: "test/A" }, leases: 1 }], stop: { state: "undone" } }))
    // The same activation, with its lease, its definition and its configuration; and it takes new callers.
    expect(yield* entry(host, "a")).toEqual(before)
    expect(yield* host.plugin("a").inspect).not.toHaveProperty("pending")
    expect(yield* host.use(A, Effect.succeed)).toBe("a1")
    yield* Deferred.succeed(gate, undefined)
    expect(yield* Fiber.join(using)).toEqual(Exit.succeed("a1"))
    yield* host.plugin("a").restart()
    yield* host.awaitIdle()
    expect(yield* host.use(A, Effect.succeed)).toBe("a1")
  }
}))

it.effect("BEH-BR-074: nothing closes before all of it has drained, so all of it is undone, in one change, and nothing is built again", () => Effect.gen(function* () {
  const log: Array<string> = []
  // Only d is held; nobody uses a, b or c.
  const { host } = yield* installed([service("a", A, [], log), service("b", B, [A], log), service("d", D, [B], log), service("c", C, [A], log)])
  yield* holding(host, D, yield* Deferred.make<void>())
  const seen = yield* recorder(host), before = yield* host.snapshot
  expect(yield* timedOut(host.plugin("a").restart(abort))).toMatchObject({ _tag: "DrainTimeout", ...id("d"), target: id("a"), stop: undone })
  yield* host.use(A, Effect.succeed)
  const events = seen.splice(0), from = events.findIndex(({ type }) => type === "drain-timeout"), change = events.slice(from)
  expect(events.filter(({ type }) => type === "stop-parked")).toEqual([])
  expect(change.map(brief)).toEqual(["drain-timeout d 1 for a", "stop-aborted a ends restart", "stopping>active a operator", "stop-aborted b", "stopping>active b operator", "stop-aborted c", "stopping>active c operator", "stop-aborted d", "stopping>active d operator"])
  expect(new Set(change.map((e) => e.revision)).size).toBe(1)
  // The same activations: it has cost nobody anything.
  expect((yield* host.snapshot).plugins).toEqual(before.plugins)
  expect(log).toEqual([])
}))

it.effect("BEH-BR-074, 125: a plugin with children is undone like any other: they are as they were, whatever they did", () => Effect.gen(function* () {
  const { host, runtime } = yield* parent, log: Array<string> = []
  yield* (yield* runtime.install(service("kid", A, [], log))).requireActive()
  yield* runtime.install(service("off", B, [], log), { disabled: true })
  yield* runtime.install(service("waits", C, [Missing], log))
  yield* Effect.exit((yield* runtime.install(broken("bad"))).requireActive())
  const before = (yield* host.snapshot).plugins, seen = yield* recorder(host)
  expect(before).toHaveLength(5)
  // Only the parent is held.
  yield* holding(host, D, yield* Deferred.make<void>())
  yield* settle
  expect(yield* timedOut(host.plugin("app").restart(abort))).toMatchObject({ ...id("app"), leases: 1, stop: undone })
  expect((yield* host.snapshot).plugins).toEqual(before)
  expect(log).toEqual([])
  expect(seen.map(brief)).toEqual(["active>stopping app operator", "active>stopping app/kid dependency-loss", "drain-timeout app 1", "stop-aborted app ends restart", "stopping>active app operator", "stop-aborted app/kid", "stopping>active app/kid operator"])
  // Parked by request, it can be taken back too.
  yield* timedOut(host.plugin("app").restart({ ...abort, onDrainTimeout: "park" }))
  yield* host.plugin("app").abort()
  expect((yield* host.snapshot).plugins).toEqual(before)
}))

it.effect("BEH-BR-039, 074: a build that ends while what it needs, or its parent, only drains is not lost: it comes up when that is undone", () => Effect.gen(function* () {
  for (const [onDrainTimeout, ends] of [["abort", "before the limit"], ["abort", "after it"], ["park", "after it"]] as const) {
    const { host, runtime } = yield* parent, built = yield* Deferred.make<void>(), slow = (name: string, requires: Plugin.Keys): Plugin.Any => Plugin.fromLayer({ id: name, requires, provides: [] }, () => Layer.effectDiscard(Deferred.await(built)))
    yield* runtime.install(slow("kid", []))
    yield* host.install(slow("user", [D]), { onFailure: "report" })
    yield* holding(host, D, yield* Deferred.make<void>())
    yield* settle
    const calling = yield* fork(host.plugin("app").restart({ ...abort, onDrainTimeout }))
    if (ends === "before the limit") yield* Deferred.succeed(built, undefined)
    yield* pass("1 second")
    expect(yield* gave(calling)).toMatchObject({ _tag: "DrainTimeout", stop: onDrainTimeout === "abort" ? undone : { state: "parked" } })
    yield* Deferred.succeed(built, undefined)
    yield* settle
    if (onDrainTimeout === "park") {
      expect((yield* host.snapshot).plugins).toMatchObject([{ parked: true }, { id: "app/kid", parked: true, next: "gone" }, { id: "user", parked: true }])
      yield* host.plugin("app").abort()
    }
    // The run that was being built, and no other.
    expect((yield* host.awaitIdle()).plugins).toMatchObject([{ id: "app", state: "active", activation: 1 }, { id: "app/kid", state: "active", activation: 2 }, { id: "user", state: "active", activation: 3 }])
  }
}))

it.effect("BEH-BR-049: a replace that names a fallback is told that the new definition came up, also when that comes up into a parked stop", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, []), service("b", B, [A])]), built = yield* Deferred.make<void>()
  const next: Plugin.Any = Plugin.fromLayer({ id: "b", requires: [A], provides: [B] }, () => Layer.effect(B, Effect.as(Deferred.await(built), "next")))
  const replacing = yield* fork(host.plugin(next).replace(next, { configFrom: "source", rollback: service("b", B, [A]) }))
  yield* settle
  expect(yield* timedOut(host.plugin("a").restart({ ...abort, onDrainTimeout: "park" }))).toMatchObject({ ...id("b"), leases: 0, stop: { state: "parked" } })
  yield* Deferred.succeed(built, undefined)
  yield* settle
  expect((yield* host.snapshot).plugins).toMatchObject([{ id: "a", parked: true }, { id: "b", parked: true }])
  expect(replacing.pollUnsafe()).toMatchObject({ _tag: "Success", value: { _tag: "Success" } })
}))

it.effect("BEH-BR-079: the limit of a call counts once, for all that has to stop for it", () => Effect.gen(function* () {
  const { host } = yield* installed(chain()), before = yield* host.snapshot
  yield* fork(host.use(B, () => Effect.sleep("700 millis")))
  yield* fork(host.use(A, () => Effect.sleep("1500 millis")))
  expect(yield* timedOut(host.plugin("a").remove(abort))).toMatchObject({ ...id("a"), leases: 1, stop: undone })
  expect((yield* host.snapshot).plugins).toEqual(before.plugins)
}))

it.effect("BEH-BR-074, 079: two calls whose plugins have dependents in common do not wait for each other", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, []), service("c", C, []), service("x", B, [A, C]), service("y", D, [C, A])]), gate = yield* Deferred.make<void>()
  yield* holding(host, B, gate)
  yield* holding(host, D, gate)
  yield* settle
  const calls = [yield* fork(host.plugin("a").remove(abort)), yield* fork(host.plugin("x").disable(abort)), yield* fork(host.plugin("y").disable(abort)), yield* fork(host.plugin("c").remove(abort))]
  yield* Deferred.succeed(gate, undefined)
  // Without any time going by.
  for (const call of calls) expect(yield* Fiber.join(call)).toEqual(Exit.void)
  expect(states(yield* host.snapshot)).toEqual({ x: "disabled", y: "disabled" })
}))

it.effect("BEH-BR-074, 081: what a dependent holds for as long as it runs ends with it, and does not keep its provider from draining", () => Effect.gen(function* () {
  let host!: Bridger.Host
  const log: Array<string> = [], user: Plugin.Any = Plugin.fromLayer({ id: "user", requires: [A], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
    yield* Effect.addFinalizer(() => Effect.sync(() => { log.push("user closed") }))
    yield* host.lease({ A })
    yield* (yield* Plugin.Runtime).background("uses", Effect.andThen(host.use(A, () => Effect.never), Effect.void), { onFailure: "fail-plugin" })
  })))
  host = (yield* installed([service("a", A, [], log)])).host
  yield* host.install(user)
  yield* host.awaitIdle()
  yield* settle
  expect((yield* host.plugin("a").inspect).leases).toBe(2)
  // Anybody else's counts.
  const gate = yield* Deferred.make<void>(), using = yield* holding(host, A, gate), before = yield* host.snapshot
  yield* settle
  expect(yield* timedOut(host.plugin("a").remove(abort))).toMatchObject({ ...id("a"), leases: 1, stop: undone })
  expect([(yield* host.snapshot).plugins, log]).toEqual([before.plugins, []])
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(using)
  yield* host.plugin("a").remove({ drain: 0 })
  expect(log).toEqual(["user closed", "a closed"])
}))

it.effect("BEH-BR-074: a lease of a plugin's own code that outlives its run is taken back, as nothing can be undone by then", () => Effect.gen(function* () {
  let host!: Bridger.Host
  const log: Array<string> = [], user: Plugin.Any = Plugin.fromLayer({ id: "user", requires: [A], provides: [] }, () => Layer.effectDiscard(Effect.suspend(() => Effect.forkDetach(host.use(A, () => Effect.never)))))
  host = (yield* installed([service("a", A, [], log)], { timeouts: { drain: "5 seconds" } })).host
  yield* host.install(user)
  yield* host.awaitIdle()
  yield* settle
  const removing = yield* fork(host.plugin("a").remove({ drain: "forever" }))
  expect(states(yield* host.snapshot)).toEqual({ a: "stopping", user: "waiting" })
  yield* pass("5 seconds")
  expect([yield* Fiber.join(removing), log]).toEqual([Exit.void, ["a closed"]])
}))

it.effect("BEH-BR-083, 084: work in flight has all that it uses until it is done, also while everything drains at once", () => Effect.gen(function* () {
  const log: Array<string> = [], half = yield* Deferred.make<void>()
  class Work extends Context.Service<Work, Effect.Effect<string>>()("test/Work") {}
  const { host } = yield* installed([service("a", A, [], log), Plugin.fromLayer({ id: "worker", requires: [A], provides: [Work] }, () => Layer.effect(Work, Effect.map(A, (a) => Effect.as(Deferred.await(half), `with ${a}`)))), service("idle", B, [A], log)])
  const working = yield* fork(host.use(Work, (work) => Effect.tap(work, () => Effect.sync(() => { log.push("worked") }))))
  const removing = yield* fork(host.plugin("a").remove())
  expect(log).toEqual([])
  yield* Deferred.succeed(half, undefined)
  expect([yield* Fiber.join(working), yield* Fiber.join(removing)]).toEqual([Exit.succeed("with a"), Exit.void])
  expect(log).toEqual(["worked", "idle closed before a", "a closed"])
}))

it.effect("BEH-BR-074, 086: a call that takes leases back does so at its limit; until then nothing has closed, and another call may still have it undone", () => Effect.gen(function* () {
  const log: Array<string> = [], { host } = yield* installed([...chain(log), service("c", C, [A], log)]), before = yield* host.snapshot
  yield* holding(host, B, yield* Deferred.make<void>(), log)
  yield* settle
  const revoke = { drain: "2 seconds", onDrainTimeout: "revoke" } as const, first = yield* fork(host.plugin("a").disable(revoke))
  yield* pass("1 second")
  expect(log).toEqual([])
  expect(yield* timedOut(host.plugin("a").remove(abort))).toMatchObject({ stop: undone })
  expect(yield* gave(first)).toMatchObject({ _tag: "Superseded" })
  expect((yield* host.snapshot).plugins).toEqual(before.plugins)
  const second = yield* fork(host.plugin("a").disable(revoke))
  yield* pass("2 seconds")
  expect(yield* Fiber.join(second)).toEqual(Exit.void)
  expect([log[0], log.slice(1, 3).sort(), log[3]]).toEqual(["callback interrupted", ["b closed before a", "c closed before a"], "a closed"])
}))

it.effect("BEH-BR-095, 105: a stop that nobody could undo holds nothing back: what is not in use closes at once", () => Effect.gen(function* () {
  for (const how of ["runtime failure", "shutdown"] as const) {
    const log: Array<string> = []
    let runtime!: Plugin.RuntimeShape
    const { host } = yield* installed([Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.map(Plugin.Runtime, (given) => { runtime = given; return "a" }))), service("b", B, [A], log), service("c", C, [A], log)])
    yield* holding(host, B, yield* Deferred.make<void>())
    yield* settle
    yield* how === "shutdown" ? fork(host.shutdown()) : runtime.reportFailure(Cause.fail("broken"))
    yield* settle
    expect([how, log]).toEqual([how, ["c closed before a"]])
  }
}))

it.effect("BEH-BR-095, 107: a provider that breaks takes a dependent along that only drains for another call, however long that may wait", () => Effect.gen(function* () {
  let runtime!: Plugin.RuntimeShape
  const log: Array<string> = [], { host } = yield* installed([Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.map(Plugin.Runtime, (given) => { runtime = given; return "a" }))), service("c", C, [], log), service("both", B, [A, C], log)])
  yield* holding(host, C, yield* Deferred.make<void>())
  yield* settle
  const calling = yield* fork(host.plugin("c").restart({ drain: "1 hour" }))
  yield* runtime.reportFailure(Cause.fail("broken"))
  yield* settle
  expect([log, states(yield* host.snapshot)]).toEqual([["both closed before a,c"], { a: "failed", c: "stopping", both: "waiting" }])
  yield* pass("1 hour")
  expect(yield* gave(calling)).toMatchObject({ ...id("c"), stop: undone })
}))

it.effect("BEH-BR-074, 124: a group is undone with its members, whichever of them is held", () => Effect.gen(function* () {
  const { host } = yield* installed([Plugin.group({ id: "suite" }, [{ plugin: service("one", A, []) }, { plugin: Plugin.group({ id: "inner" }, [{ plugin: service("two", B, [A]) }, { plugin: service("three", C, []) }]) }])]), before = yield* host.snapshot
  yield* holding(host, B, yield* Deferred.make<void>())
  yield* settle
  expect(yield* timedOut(host.plugin("suite").remove(abort))).toMatchObject({ ...id("suite/inner/two"), target: id("suite"), stop: undone })
  expect((yield* host.snapshot).plugins).toEqual(before.plugins)
}))

it.effect("BEH-BR-088: whoever holds a plugin that drains is not left waiting for one that stops with it", () => Effect.gen(function* () {
  const { host } = yield* installed(chain()), asked: Array<unknown> = []
  yield* fork(host.use(A, () => Effect.andThen(Effect.sleep("500 millis"), Effect.flatMap(Effect.exit(host.plugin("b").disable()), (exit) => Effect.sync(() => { asked.push(failureOf(exit)) })))))
  const removing = yield* fork(host.plugin("a").remove(abort))
  yield* pass("500 millis")
  expect(asked).toMatchObject([{ _tag: "WouldDeadlock", ...id("b") }])
  expect(yield* Fiber.join(removing)).toEqual(Exit.void)
}))

it.effect("BEH-BR-074, 125: a child whose parent goes is not undone: it goes with it", () => Effect.gen(function* () {
  const { host, runtime } = yield* parent, gate = yield* Deferred.make<void>()
  yield* (yield* runtime.install(service("kid", A, []))).requireActive()
  yield* holding(host, A, gate)
  yield* settle
  const restarting = yield* fork(host.plugin("app/kid").restart(abort)), removing = yield* fork(host.plugin("app").remove())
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
    const dependent = yield* fork(host.plugin("b").restart(abort))
    const removing = yield* fork(host.plugin("a").remove({ ...abort, drain: "3 seconds" }))
    yield* pass("1 second")
    expect(yield* gave(dependent)).toMatchObject({ stop: { state: "parked", because: "provider-stopping" } })
    // The stop of the provider takes it up only when it can no longer be undone itself.
    expect(yield* entry(host, "b")).toMatchObject({ state: "stopping", reason: "restart", parked: true })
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
    const calls = yield* Effect.forEach(order, (name) => fork(host.plugin(name).restart(abort)))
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
  expect(yield* timedOut(host.plugin("b").disable({ ...abort, onDrainTimeout: "park" }))).toMatchObject({ stop: { state: "parked", because: "asked" } })
  expect(yield* entry(host, "b")).toMatchObject({ parked: true, reason: "disable" })
  // A stop of the provider that comes to nothing changes nothing of what was asked of the other one.
  expect(yield* timedOut(host.plugin("a").restart(abort))).toMatchObject({ ...id("b"), target: id("a"), stop: undone })
  expect([states(yield* host.snapshot), yield* entry(host, "b")]).toMatchObject([{ a: "active", b: "stopping" }, { parked: true, reason: "disable" }])
}))

it.effect("BEH-BR-074: one that only its provider's parked stop kept from being undone comes back with that one", () => Effect.gen(function* () {
  const { host } = yield* installed(chain())
  yield* holding(host, B, yield* Deferred.make<void>())
  yield* settle
  yield* timedOut(host.plugin("a").restart({ ...abort, onDrainTimeout: "park" }))
  expect(yield* timedOut(host.plugin("b").restart(abort))).toMatchObject({ ...id("b"), stop: { state: "parked", because: "provider-stopping" } })
  yield* host.plugin("a").abort()
  expect(states(yield* host.snapshot)).toEqual({ a: "active", b: "active" })
}))

it.effect("BEH-BR-074, 079: a dependent that another provider also stops is left to that one", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, []), service("c", C, []), service("both", B, [A, C])]), gate = yield* Deferred.make<void>()
  yield* holding(host, B, gate)
  yield* settle
  const short = yield* fork(host.plugin("a").remove(abort)), long = yield* fork(host.plugin("c").remove({ drain: "10 seconds" })), seen = yield* recorder(host)
  yield* pass("1 second")
  expect(yield* gave(short)).toMatchObject({ ...id("both"), target: id("a"), stop: undone })
  expect(states(yield* host.snapshot)).toEqual({ a: "active", c: "stopping", both: "stopping" })
  expect(seen.map(brief)).toEqual(["drain-timeout both 1 for a", "stop-parked both 1 for a", "stop-aborted a ends remove", "stopping>active a operator"])
  yield* Deferred.succeed(gate, undefined)
  expect(yield* Fiber.join(long)).toEqual(Exit.void)
  expect(states(yield* host.snapshot)).toEqual({ a: "active", both: "waiting" })
}))

it.effect("BEH-BR-072, 074: who joins is told what the owner's limit did; who overtakes brings a limit and an end of its own", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, [])])
  yield* holding(host, A, yield* Deferred.make<void>())
  yield* settle
  const owner = yield* fork(host.plugin("a").restart(abort)), joined = yield* fork(host.plugin("a").restart({ drain: "1 hour", onDrainTimeout: "park" }))
  yield* pass("1 second")
  for (const call of [owner, joined]) expect(yield* gave(call)).toMatchObject({ _tag: "DrainTimeout", stop: undone })
  const first = yield* fork(host.plugin("a").restart({ drain: "1 second", onDrainTimeout: "park" })), second = yield* fork(host.plugin("a").remove({ ...abort, drain: "2 seconds" }))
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
  const provider = yield* fork(host.plugin("a").restart(abort)), dependent = yield* fork(host.plugin("b").disable())
  yield* pass("1 second")
  expect(yield* gave(provider)).toMatchObject({ stop: undone })
  expect(yield* host.plugin("b").inspect).toMatchObject({ state: "stopping", pending: { operation: "disable" } })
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
    const calling = yield* fork(host.plugin("a").disable({ drain }))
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
  const { host } = yield* installed([Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.map(Plugin.Runtime, (given) => { runtime = given; return "a" })))], { timeouts: { drain: "1 second" } })
  const using = yield* holding(host, A, yield* Deferred.make<void>())
  const calling = yield* fork(host.plugin("a").restart(abort))
  yield* runtime.reportFailure(Cause.fail("broken"))
  yield* pass("1 second")
  expect(yield* gave(calling)).toMatchObject({ stop: undone })
  // A stop that nobody asked for: at its limit it takes the leases back, as before.
  expect(yield* entry(host, "a")).toMatchObject({ state: "stopping", reason: "runtime-failure", parked: false })
  yield* pass("1 second")
  expect([failureOf(yield* Fiber.join(using)), yield* entry(host, "a")]).toMatchObject([{ _tag: "LeaseRevoked" }, { state: "failed" }])
}))

it.effect("BEH-BR-075, 107: a closing host undoes nothing: the call ends with it", () => Effect.gen(function* () {
  const { host } = yield* installed(chain(), { timeouts: { shutdown: "3 seconds" } })
  yield* holding(host, B, yield* Deferred.make<void>())
  yield* settle
  const calling = yield* fork(host.plugin("a").restart(abort)), seen = yield* recorder(host), closing = yield* fork(host.shutdown())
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
  expect(yield* timedOut(host.plugin("a").reconfigure({ config: { n: 2 }, ...abort, ...by("one") }))).toMatchObject({ stop: undone })
  yield* host.awaitIdle()
  const seen = yield* next(records), [requested, ended, failed] = seen
  expect(seen.map(told)).toEqual(["reconfigure a requested {n}", "intent-ended a >active {n}", "reconfigure a failed {n} DrainTimeout"])
  expect(ended).toMatchObject({ endsIntentOf: the(requested).recordId, before: { state: "stopping" }, after: { state: "active" } })
  expect(the(the(failed).error).message).toBe("plugin b still had 1 lease (the application, which uses test/B) when the time was up: plugin a goes on as before")
  expect(ended).toMatchObject({ causationId: the(requested).recordId, correlationId: "one", actor: { id: "bridger:system" } })
  expect(asked.map(({ operation }) => operation)).toEqual(["reconfigure"])
}))

it.effect("BEH-BR-155: a list that runs out of time leaves a plugin as it was, and the next run asks for the same again", () => Effect.gen(function* () {
  const { host } = yield* installed([]), a = service("a", A, []), gate = yield* Deferred.make<void>()
  yield* host.reconcile("default", [{ plugin: a }], { onFailure: "report" })
  yield* host.awaitIdle()
  yield* holding(host, A, gate)
  yield* settle
  const pruned = yield* fork(host.reconcile("default", [], { onFailure: "report", drain: "1 second" }))
  yield* pass("1 second")
  expect(yield* yield* Fiber.join(pruned)).toMatchObject({ removed: [], rejected: [{ ...id("a"), reason: { _tag: "DrainTimeout", stop: undone } }] })
  // The list may change its mind: a parked removal would refuse that.
  expect(yield* host.reconcile("default", [{ plugin: a }], { onFailure: "report" })).toMatchObject({ unchanged: [id("a")], rejected: [] })
  yield* Deferred.succeed(gate, undefined)
  expect(yield* host.reconcile("default", [], { onFailure: "report" })).toMatchObject({ removed: [id("a")] })
}))

it.effect("BEH-BR-155: each step of a list is undone as a whole; what an earlier step has done stays done, and is told", () => Effect.gen(function* () {
  const { host } = yield* installed([]), list = [service("a", A, []), service("b", B, [A]), service("c", C, []), service("d", D, [C])].map((plugin) => ({ plugin }))
  yield* host.reconcile("default", list, { onFailure: "report" })
  const before = yield* host.awaitIdle()
  yield* holding(host, B, yield* Deferred.make<void>())
  yield* settle
  const running = yield* fork(host.reconcile("default", [], { onFailure: "report", ...abort }))
  yield* pass("1 second")
  yield* pass("1 second")
  const { rejected, removed } = yield* yield* Fiber.join(running)
  expect(rejected).toMatchObject([{ ...id("b"), reason: { _tag: "DrainTimeout", stop: undone } }, { ...id("a"), reason: { _tag: "DrainTimeout", stop: undone } }])
  expect(removed).toEqual([id("d"), id("c")])
  expect((yield* host.snapshot).plugins).toEqual(before.plugins.slice(0, 2))
}))

it.effect("BEH-BR-074: what parking keeps and undoing loses: a caller that came in between holds up the call that is repeated", () => Effect.gen(function* () {
  for (const [onDrainTimeout, waits] of [["park", false], ["abort", true]] as const) {
    const { host } = yield* installed([service("a", A, [])]), first = yield* Deferred.make<void>(), later = yield* Deferred.make<void>()
    yield* holding(host, A, first)
    yield* settle
    yield* timedOut(host.plugin("a").restart({ drain: "1 second", onDrainTimeout }))
    const between = yield* holding(host, A, later)
    yield* settle
    expect(between.pollUnsafe() === undefined).toBe(waits)
    const again = yield* fork(host.plugin("a").restart({ drain: "1 minute" }))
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
    yield* host.reconcile("default", [{ plugin: a }], { onFailure: "report" })
    yield* host.awaitIdle()
    yield* holding(host, A, yield* Deferred.make<void>())
    yield* settle
    const running = yield* fork(host.reconcile("default", list, { onFailure: "report", drain: "1 second", onDrainTimeout: "park" }))
    yield* pass("1 second")
    expect(yield* yield* Fiber.join(running)).toMatchObject({ rejected: [{ ...id("a"), reason: { _tag: "DrainTimeout", stop: { state: "parked", because: "asked" } } }] })
  }
}))

it.effect("INV-BR-005, BEH-BR-125: a build that fails waits for its child to close, though what uses that child drains for a call that waits for the build", () => Effect.gen(function* () {
  for (const [shape, needs, asked] of [["only its user drains", [], false], ["it drains itself", [A], false], ["its user was asked for something too", [], true]] as const) {
    const closed: Array<string> = [], gate = yield* Deferred.make<void>()
    const closes = (name: string) => Effect.addFinalizer(() => Effect.andThen(Effect.sleep("10 millis"), Effect.sync(() => { closed.push(name) })))
    const kid = Plugin.fromLayer({ id: "kid", requires: [...needs], provides: [B] }, () => Layer.effect(B, Effect.as(closes("kid"), "kid")))
    const app = Plugin.fromLayer({ id: "app", requires: [A], provides: [D] }, () => Layer.effect(D, Effect.gen(function* () {
      yield* closes("app")
      yield* (yield* Plugin.Runtime).install(kid)
      yield* Deferred.await(gate)
      return yield* Effect.fail("unlucky")
    })))
    const user = Plugin.fromLayer({ id: "user", requires: [A, B], provides: [C] }, () => Layer.effect(C, Effect.as(closes("user"), "user")))
    const { host } = yield* installed([service("a", A, [])])
    yield* host.install(app, { onFailure: "report" })
    yield* host.install(user)
    yield* settle
    const removing = yield* fork(host.plugin("a").remove({ drain: "1 minute" }))
    yield* settle
    if (asked) yield* fork(host.plugin("user").disable({ drain: "1 minute" }))
    yield* settle
    yield* Deferred.succeed(gate, undefined)
    yield* pass("1 second")
    expect(closed, shape).toEqual(["user", "kid", "app"])
    expect(yield* Fiber.join(removing), shape).toEqual(Exit.void)
  }
}))
