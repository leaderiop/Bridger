// What keeps one plugin's mistake from being everybody's riddle: who hangs, who calls itself, who crashed, what is misspelt (references/core BEH-BR-168, 212; ADR-BR-056).
import { expect } from "@effect/vitest"
import { Context, Deferred, Effect, Exit, Fiber, Layer, Option, Schema, Scope, Stream } from "effect"
import { TestClock } from "effect/testing"
import { Bridger, Broker, Contract, ContributionRegistry, Event, Extensible, HostLink, Interception, Plugin } from "../src/index.js"
import { A, B, closable, containing, fork, gate, installed, logged, pass, service, settle } from "./support.js"
import { it } from "./watched.js"

interface PricesShape { readonly of: (item: string) => Effect.Effect<number>; readonly list: Stream.Stream<number> }
class Prices extends Context.Service<Prices, PricesShape>()("test/Prices") {}
const prices = (work: Effect.Effect<number>): PricesShape => ({ of: () => work, list: Stream.make(1) })
const died = (exit: Exit.Exit<unknown, unknown> | undefined): string => exit && Exit.isFailure(exit) ? String(exit.cause) : ""

it.effect("BEH-BR-168: an extension that takes too long for itself ends with a defect that names it; what the service takes is not its time", () => Effect.gen(function* () {
  const { layer, lines } = logged()
  yield* Effect.gen(function* () {
    const slow = prices(Effect.as(Effect.sleep("1 minute"), 100)), { registry, service } = yield* Extensible.make(Prices, () => slow, { stepTimeout: "5 seconds" })
    yield* registry.add("fine", { of: (next, item) => Effect.gen(function* () {
      yield* Effect.sleep("2 seconds")
      const [one, two] = yield* Effect.all([next(item), next(item)], { concurrency: 2 })
      yield* Effect.sleep("2 seconds")
      return one + two
    }) })
    const call = yield* fork(service.of("x"))
    yield* pass("64 seconds")
    expect(call.pollUnsafe()).toEqual(Exit.succeed(Exit.succeed(200)))
    yield* registry.add("hangs", { of: (next, item) => Effect.andThen(next(item), Effect.never) }, { priority: -1 })
    const hanging = yield* fork(service.of("x"))
    yield* pass("68 seconds")
    expect(hanging.pollUnsafe()).toBeUndefined()
    yield* pass("1 second")
    expect(String(hanging.pollUnsafe())).toContain("it took more than 5s for itself")
    expect(lines.filter((line) => line.includes("extension hangs of test/Prices"))).toHaveLength(1)
    expect(lines.filter((line) => line.includes("extension fine"))).toEqual([])
  }).pipe(Effect.provide(layer))
  expect(died(yield* Effect.exit(Effect.scoped(Extensible.make(Prices, () => prices(Effect.never), { stepTimeout: 0 }))))).toContain("`stepTimeout` must be more than 0")
}))

it.effect("BEH-BR-168: one that calls itself through the service, in place of `next`, is told so and does not run for ever", () => Effect.gen(function* () {
  const { registry, service } = yield* Extensible.make(Prices, () => prices(Effect.succeed(1)))
  yield* registry.add("loops", { of: (_next, item) => service.of(item) })
  expect(died(yield* Effect.exit(service.of("x")))).toContain("of calls itself through the service, without an end: call `next`")
  class Pay extends Context.Service<Pay, { readonly charge: (cents: number) => Effect.Effect<string> }>()("test/Pay@1") {}
  const PayContract = Contract.make(Pay, { version: "1.0.0", methods: { charge: Contract.method({ payload: Schema.Number, success: Schema.String }) } })
  const broker = yield* Broker.make(ContributionRegistry.pointOf(PayContract), { unavailable: Effect.die })
  // One that goes on to itself with less to do comes to an end.
  yield* broker.registry.add("halves", { charge: (cents) => cents > 1 ? broker.service.charge(cents - 1) : Effect.succeed("paid") }, { implements: PayContract })
  expect(yield* broker.service.charge(200)).toBe("paid")
  expect(died(yield* Effect.exit(broker.service.charge(Infinity)))).toContain("broker test/Pay@1: halves calls itself through the service")
}))

it.effect("BEH-BR-168: a stream that calls itself through the service is told so too, by an extension and by an implementation", () => Effect.gen(function* () {
  interface Feed { readonly tail: (from: number) => Stream.Stream<number> }
  class Tail extends Context.Service<Tail, Feed>()("test/Tail@1") {}
  const { layer, lines } = logged(), TailContract = Contract.make(Tail, { version: "1.0.0", methods: { tail: Contract.method({ payload: Schema.Number, success: Schema.Number, stream: true }) } })
  yield* Effect.gen(function* () {
    const extended = yield* Extensible.make(Tail, () => ({ tail: (from) => Stream.make(from) })), broker = yield* Broker.make(ContributionRegistry.pointOf(TailContract), { unavailable: Effect.die })
    yield* extended.registry.add("loops", { tail: (_next, from) => from === 0 ? Stream.make(0) : Stream.suspend(() => extended.service.tail(from - 1)) })
    yield* broker.registry.add("loops", { tail: (from) => from === 0 ? Stream.make(0) : broker.service.tail(from - 1) }, { implements: TailContract })
    for (const [{ service }, told] of [[extended, "extension loops of test/Tail@1 failed in tail: extensible test/Tail@1: in loops, tail calls itself"], [broker, "implementation loops of test/Tail@1 failed in tail: broker test/Tail@1: loops calls itself"]] as const) {
      expect(yield* Stream.runCollect(service.tail(200))).toEqual([0])
      expect(lines).toEqual([])
      expect(died(yield* Effect.exit(Stream.runDrain(service.tail(Infinity))))).toContain("calls itself through the service, without an end")
      expect(lines.splice(0)).toEqual([containing(told)])
    }
  }).pipe(Effect.provide(layer))
}))

it.effect("BEH-BR-041: a listener that crashes in the middle of a dispatch is named, once, as the dispatcher cannot see whose it is; a refusal is none of that", () => Effect.gen(function* () {
  const { layer, lines } = logged(), Rule = Event.check<string, string>("t/rule"), Asked = Event.ask<string, string>("t/asked"), Around = Event.waterfall<string, string>("t/around"), All = Event.parallel<string>("t/all")
  yield* Effect.gen(function* () {
    const bad = Plugin.define({ id: "bad", requires: [Bridger.Events], listens: [Rule] }, () => Effect.gen(function* () {
      const events = yield* Bridger.Events
      yield* events.on(Rule, (x) => x === "no" ? Effect.fail("refused") : Effect.die("rule"))
      yield* events.on(Asked, () => Effect.die("asked"))
      yield* events.on(All, () => Effect.die("all"))
      yield* events.around(Around, (x, next) => x === "own" ? Effect.die("around") : next)
      yield* events.around(Around, (_x, next) => next, { priority: -1 })
    }))
    const { host } = yield* installed([bad]), { events } = yield* host.use(Bridger.Events, (events) => Effect.succeed({ events }))
    const told = () => lines.splice(0).filter((line) => line.includes("a listener of"))
    expect(yield* Effect.flip(events.check(Rule, "no"))).toBe("refused")
    expect(told()).toEqual([])
    yield* Effect.exit(events.check(Rule, "x"))
    expect(told()).toEqual([containing("a listener of t/rule, from plugin bad, failed: rule")])
    yield* Effect.exit(events.ask(Asked, "x"))
    expect(told()).toEqual([containing("a listener of t/asked, from plugin bad, failed: asked")])
    yield* Effect.exit(events.parallel(All, "x"))
    expect(told()).toEqual([containing("a listener of t/all, from plugin bad, failed: all")])
    yield* Effect.exit(events.waterfall(Around, "own")(Effect.succeed("")))
    expect(told()).toEqual([containing("a listener of t/around, from plugin bad, failed: around")])
    yield* Effect.exit(events.waterfall(Around, "x")(Effect.die("the dispatcher's own")))
    expect(told()).toEqual([])
  }).pipe(Effect.provide(layer))
}))

it.effect("BEH-BR-142, 168: a defect that goes through extensions and listeners is told once, for the one that had it", () => Effect.gen(function* () {
  const { layer, lines } = logged(), Rule = Event.check("t/rule"), Outer = Event.check("t/outer"), All = Event.parallel("t/all"), Around = Event.waterfall("t/around"), bug = new Error("boom")
  class Taxes extends Context.Service<Taxes, PricesShape>()("test/Taxes") {}
  yield* Effect.gen(function* () {
    const { host } = yield* installed([]), { events } = yield* host.use(Bridger.Events, (events) => Effect.succeed({ events }))
    const prices_ = yield* Extensible.make(Prices, () => prices(Effect.succeed(1))), taxes = yield* Extensible.make(Taxes, () => prices(Effect.succeed(1)))
    const told = (work: Effect.Effect<unknown, unknown>) => Effect.map(Effect.exit(work), () => lines.splice(0).filter((line) => line.includes("failed")))
    yield* taxes.registry.add("culprit", { of: () => Effect.die(bug) })
    yield* prices_.registry.add("innocent", { of: (_next, item) => item === "asks" ? Effect.as(Effect.orDie(events.check(Rule)), 1) : taxes.service.of(item) })
    const culprit = ["Warn Bridger: extension culprit of test/Taxes failed in of: boom"]
    expect(yield* told(prices_.service.of("x"))).toEqual(culprit)
    yield* Effect.scoped(Effect.gen(function* () {
      yield* events.on(Rule, () => Effect.asVoid(prices_.service.of("x")))
      yield* events.on(All, () => Effect.asVoid(prices_.service.of("x")))
      yield* events.around(Around, (next) => next)
      for (const work of [events.check(Rule), events.parallel(All), events.waterfall(Around)(Effect.asVoid(prices_.service.of("x")))]) expect(yield* told(work)).toEqual(culprit)
    }))
    // The same object in the next dispatch, and from another listener, is another defect; so is a text.
    for (const defect of [bug, "boom"]) yield* Effect.scoped(Effect.gen(function* () {
      yield* events.on(Rule, () => Effect.die(defect))
      yield* events.on(Outer, () => Effect.asVoid(prices_.service.of("asks")))
      for (const work of [events.check(Rule), events.check(Outer)]) expect(yield* told(work)).toEqual(["Warn Bridger: a listener of t/rule failed: boom"])
      yield* events.on(Outer, () => Effect.die(defect), { priority: -1 })
      expect(yield* told(events.check(Outer))).toEqual(["Warn Bridger: a listener of t/outer failed: boom"])
    }))
  }).pipe(Effect.provide(layer))
}))

it.effect("BEH-BR-168: that an extension or a listener had to go is not told as a defect of whoever called through it", () => Effect.gen(function* () {
  const { layer, lines } = logged()
  class Taxes extends Context.Service<Taxes, PricesShape>()("test/Taxes") {}
  yield* Effect.gen(function* () {
    const outer = yield* Extensible.make(Prices, () => prices(Effect.succeed(1))), taxes = yield* Extensible.make(Taxes, () => prices(Effect.succeed(1)), { drainTimeout: "1 second" }), leaves = yield* Scope.make()
    yield* Scope.provide(taxes.registry.add("gone", { of: () => Effect.never }), leaves)
    yield* outer.registry.add("innocent", { of: (_next, item) => taxes.service.of(item) })
    const call = yield* fork(outer.service.of("x")), leaving = yield* fork(Scope.close(leaves, Exit.void))
    yield* pass("1 second")
    yield* Fiber.join(leaving)
    expect(String(yield* Fiber.join(call))).toContain("contribution gone had to go")
    expect(lines.filter((line) => line.includes("failed"))).toEqual([])
    // A listener that has gone before its turn is the same (found by formal/MemberCall.tla).
    const { host } = yield* installed([]), { events } = yield* host.use(Bridger.Events, (events) => Effect.succeed({ events })), Rule = Event.check("t/rule"), turn = yield* Deferred.make<void>(), goes = yield* Scope.make()
    yield* events.on(Rule, () => Deferred.await(turn))
    yield* Scope.provide(events.on(Rule, () => Effect.void), goes)
    yield* outer.registry.add("first", { of: () => Effect.as(Effect.orDie(events.check(Rule)), 1) }, { priority: -1 })
    const asking = yield* fork(outer.service.of("x"))
    yield* Scope.close(goes, Exit.void)
    yield* Deferred.succeed(turn, undefined)
    expect(String(yield* Fiber.join(asking))).toContain("a listener of t/rule was removed during the dispatch")
    expect(lines.filter((line) => line.includes("failed"))).toEqual([])
  }).pipe(Effect.provide(layer))
}))

it.effect("BEH-BR-212: an ordinary interception of a service that nobody provides is told too", () => Effect.gen(function* () {
  const { layer, lines } = logged()
  yield* Effect.gen(function* () {
    const { host } = yield* closable({ interceptions: [Interception.replace(A, (x) => x), Interception.replace(B, (x) => x)], limits: { stallWarning: "30 seconds" } })
    yield* host.install(Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.succeed(A, "a")))
    yield* TestClock.adjust("31 seconds")
    expect(lines).toEqual([containing("an interception of the host is for test/B, which nobody provides")])
  }).pipe(Effect.provide(layer))
}))

it.effect("BEH-BR-212: one of a realm is looked for in that realm, and told with its name", () => Effect.gen(function* () {
  const { layer, lines } = logged()
  yield* Effect.gen(function* () {
    const { host } = yield* closable({ limits: { stallWarning: "30 seconds" } })
    yield* host.install(Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.succeed(A, "a")))
    yield* host.realms.open("acme", { isolate: [A], interceptions: [Interception.replace(A, (x) => x)] })
    yield* TestClock.adjust("31 seconds")
    expect(lines).toEqual([containing("an interception of realm acme is for test/A, which nobody provides")])
  }).pipe(Effect.provide(layer))
}))

it.effect("BEH-BR-145, 265: of two calls that define a realm at the same time one does, and what is wrong with it is told once", () => Effect.gen(function* () {
  const { layer, lines } = logged(), open = yield* Deferred.make<void>(), port = gate(() => Deferred.await(open)), scope = yield* Scope.make()
  yield* Effect.gen(function* () {
    const host = yield* port.guarded(Scope.provide(Bridger.make({ limits: { stallWarning: "30 seconds" } }), scope)), given = { isolate: [A], interceptions: [Interception.replace(A, (x: string) => x)] }
    const calls = yield* fork(Effect.all([host.realms.open("acme", given), host.realms.open("acme", given)], { concurrency: "unbounded" }))
    yield* Deferred.succeed(open, undefined)
    yield* Fiber.join(calls)
    yield* pass("31 seconds")
    expect(lines).toEqual([containing("an interception of realm acme is for test/A, which nobody provides")])
    yield* Scope.close(scope, Exit.void)
  }).pipe(Effect.provide(layer))
}))

it.effect("BEH-BR-212, 250: what was given for a realm is not told of once that is being retired", () => Effect.gen(function* () {
  const { layer, lines } = logged(), given = (id: string) => ({ isolate: [A, B], interceptions: [Interception.replace(A, (x: string) => x)], arrange: [ContributionRegistry.arrangement<string>(`safeguards/${id}`, () => { throw new Error("never asked") })] })
  yield* Effect.gen(function* () {
    const { host } = yield* closable({ limits: { stallWarning: "30 seconds" } }), gate = yield* Deferred.make<void>()
    const [gone, leaving] = [yield* host.realms.open("gone", given("gone")), yield* host.realms.open("leaving", given("leaving"))]
    yield* host.realms.open("stays", given("stays"))
    yield* gone.retire()
    yield* leaving.install(service("b", B, []))
    yield* fork(leaving.use(B, () => Deferred.await(gate)))
    const retiring = yield* fork(leaving.retire({ drain: "forever" }))
    yield* pass("31 seconds")
    expect((yield* host.snapshot).realms.map(({ id, state }) => [id, state])).toEqual([["default", "open"], ["leaving", "retiring"], ["stays", "open"]])
    expect(lines.toSorted()).toEqual([containing("`arrange` names safeguards/stays, a registry"), containing("an interception of realm stays is for test/A, which")])
    yield* Deferred.succeed(gate, undefined)
    yield* Fiber.join(retiring)
  }).pipe(Effect.provide(layer))
}))

it.effect("BEH-BR-265: a host that closes does not ask whether the key is right, though what it has taken away was provided", () => Effect.gen(function* () {
  const { layer, lines } = logged()
  yield* Effect.gen(function* () {
    const { host } = yield* closable({ interceptions: [Interception.replace(A, (x) => x)], limits: { stallWarning: "30 seconds" } })
    yield* host.realms.open("acme", { isolate: [B], interceptions: [Interception.replace(B, (x) => x)] })
    yield* host.install(service("a", A, []))
    yield* host.shutdown()
    yield* pass("31 seconds")
    expect(lines).toEqual([])
  }).pipe(Effect.provide(layer))
}))

it.effect("BEH-BR-135: two plugins that use each other without an end are told so, when one does so through `optional`", () => Effect.gen(function* () {
  interface Step { readonly go: () => Effect.Effect<unknown> }
  class Log extends Context.Service<Log, Step>()("test/Log") {}
  class Db extends Context.Service<Db, Step>()("test/Db") {}
  const log = Plugin.define({ id: "log", provides: { log: Log }, optional: [Db] }, () => Effect.map(Plugin.Optional(Db), (db) => ({ log: { go: () => db.attempt((x) => x.go()) } })))
  const db = Plugin.define({ id: "db", provides: { db: Db }, requires: [Log] }, () => Effect.map(Log, (log) => ({ db: { go: () => log.go() } })))
  const { host } = yield* installed([log, db])
  expect(died(yield* Effect.exit(host.use(Log, (x) => x.go())))).toContain("plugin log uses test/Db, which uses it again, without an end")
}))

it.effect("BEH-BR-168: an extension that ignores its interruption holds the caller for a second after its time, and its plugin until it ends", () => Effect.gen(function* () {
  const { host } = yield* closable(), gate = yield* Deferred.make<void>(), { registry, service } = yield* Extensible.make(Prices, () => prices(Effect.succeed(1)), { stepTimeout: "5 seconds" })
  yield* host.install(Plugin.define({ id: "stuck" }, () => registry.add("stuck", { of: () => Effect.uninterruptible(Effect.as(Deferred.await(gate), 2)) })))
  const call = yield* fork(service.of("x"))
  yield* pass("5999 millis")
  expect(call.pollUnsafe()).toBeUndefined()
  yield* pass("1 millis")
  expect(String(call.pollUnsafe())).toContain("it took more than 5s for itself")
  const removing = yield* fork(host.plugin("stuck").remove())
  yield* pass("1 second")
  expect(removing.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(gate, undefined)
  expect(Exit.isSuccess(yield* Fiber.join(removing))).toBe(true)
}))
it.effect("BEH-BR-168: once as many calls of one extension are left behind as may be, no other begins until one of them ends; without a host the default holds", () => Effect.gen(function* () {
  const { host } = yield* closable({ limits: { listenerConcurrency: 2 } }), { registry, service } = yield* Extensible.make(Prices, () => prices(Effect.succeed(1)), { stepTimeout: "5 seconds" })
  const gate = yield* Deferred.make<void>(), call = Effect.provideService(service.of("x"), HostLink.reference, Option.some(host.link))
  let begun = 0
  const stuck: Extensible.Extension<PricesShape> = { of: () => Effect.suspend(() => ++begun > 2 ? Effect.succeed(3) : Effect.uninterruptible(Effect.as(Deferred.await(gate), 2))) }, scope = yield* Scope.make()
  yield* Scope.provide(registry.add("stuck", stuck), scope)
  for (const _ of [1, 2]) { yield* fork(call); yield* pass("6 seconds") }
  expect(died(yield* Effect.exit(call))).toContain("it is not called: 2 calls or more that were given up still run")
  expect(begun).toBe(2)
  expect(yield* service.of("x")).toBe(3)
  yield* Deferred.succeed(gate, undefined)
  yield* settle
  expect(yield* call).toBe(3)
  yield* Scope.close(scope, Exit.void)
}))
it.effect("BEH-BR-168: with a `stepTimeout` too, what the service itself dies with is not laid to an extension in front of it", () => Effect.gen(function* () {
  const { layer, lines } = logged()
  yield* Effect.gen(function* () {
    const { registry, service } = yield* Extensible.make(Prices, () => prices(Effect.die("the owner's")), { stepTimeout: "5 seconds" })
    yield* registry.add("front", { of: (next, item) => next(item) })
    expect(died(yield* Effect.exit(service.of("x")))).toContain("the owner's")
  }).pipe(Effect.provide(layer))
  expect(lines).toEqual([])
}))
