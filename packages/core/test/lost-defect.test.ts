// What a call breaks with as it cleans up, after whoever waited for it has given it up or has gone: somebody hears of it, once (BEH-BR-084, 142, 168, 236).
// The plain `it`: the one of `watched.ts` has no fiber end with a defect, which is what each of these does.
import { expect, it } from "@effect/vitest"
import { Cause, Context, Effect, Exit, Fiber, Schema, Stream, type Scope } from "effect"
import { Bridger, Broker, Contract, ContributionRegistry, Event, Extensible, Plugin, Proposals } from "../src/index.js"
import { closable, logged, pass } from "./support.js"

interface Price { readonly price: (n: number) => Effect.Effect<number> }
class Shop extends Context.Service<Shop, Price & { readonly prices: () => Stream.Stream<number> }>()("lost/Shop") {}
class Tax extends Context.Service<Tax, Price>()("lost/Tax@1") {}
class Rules extends Context.Service<Rules, Price>()("lost/Rules@1") {}
const price = Contract.method({ payload: Schema.Number, success: Schema.Number })
const TaxV1 = Contract.make(Tax, { version: "1.0.0", methods: { price } }), RulesV1 = Contract.proposal(Rules, { version: "1.0.0", methods: { price } })
const timeout = "1 second"
const All = Event.parallel<number, string>("lost/all", { timeout }), Any = Event.parallel<number, string>("lost/any"), Checked = Event.check<number, string>("lost/checked", { timeout }), Around = Event.waterfall<number, number>("lost/around", { timeout })
type Body = Effect.Effect<never>
/** Breaks as it is interrupted: at once, or after everybody has stopped to wait. */
const breaking = (what: string, after = 0): Body => Effect.onInterrupt(Effect.never, () => Effect.andThen(Effect.sleep(after), Effect.die(new Error(what))))

type Bus = Context.Service.Shape<typeof Bridger.Events>
/** A call, of which the host or the registry lasts as long as the scope. */
type Made = Effect.Effect<Effect.Effect<unknown, unknown>, unknown, Scope.Scope>
const listening = (plugin: (events: Bus) => Effect.Effect<void, never, Scope.Scope>, call: (events: Bus) => Effect.Effect<unknown, unknown>): Made => Effect.gen(function* () {
  const { host } = yield* closable()
  yield* host.install(Plugin.define({ id: "slow", requires: [Bridger.Events], listens: [Checked] }, () => Effect.flatMap(Bridger.Events, plugin)))
  return call(yield* host.use(Bridger.Events, Effect.succeed))
})
const extended = (body: Body, options: { readonly stepTimeout?: "1 second" } = {}) => Effect.gen(function* () {
  const { registry, service } = yield* Extensible.make(Shop, () => ({ price: Effect.succeed, prices: () => Stream.empty }), options)
  yield* registry.add("x", { price: () => body, prices: () => Stream.fromEffect(body) })
  return service
})
const shop = (body: Body) => Effect.gen(function* () {
  const { host } = yield* closable()
  yield* host.install(Plugin.define({ id: "slow", provides: { tax: Tax } }, () => Effect.succeed({ tax: { price: () => body } })))
  return host
})
/** By kind of call: how to make it, and whether its time can be up. */
const KINDS: Readonly<Record<string, readonly [(body: Body) => Made, limited: boolean]>> = {
  "parallel": [(body: Body) => listening((e) => e.on(All, () => body), (e) => e.parallel(All, 1)), true],
  "parallel without a limit": [(body: Body) => listening((e) => e.on(Any, () => body), (e) => e.parallel(Any, 1)), false],
  "check": [(body: Body) => listening((e) => e.on(Checked, () => body), (e) => e.check(Checked, 1)), true],
  "waterfall": [(body: Body) => listening((e) => e.around(Around, () => body), (e) => e.waterfall(Around, 1)(Effect.succeed(1))), true],
  "extension": [(body: Body) => Effect.map(extended(body, { stepTimeout: timeout }), (service) => service.price(1)), true],
  "extension without a limit": [(body: Body) => Effect.map(extended(body), (service) => service.price(1)), false],
  "stream of an extension": [(body: Body) => Effect.map(extended(body), (service) => Stream.runDrain(service.prices())), false],
  "broker": [(body: Body) => Effect.gen(function* () {
    const { registry, service } = yield* Broker.make(ContributionRegistry.pointOf(TaxV1), { unavailable: (why) => Effect.die(why) })
    yield* registry.add("x", { price: () => body }, { implements: TaxV1 })
    return service.price(1)
  }), false],
  "participant": [(body: Body) => Effect.gen(function* () {
    const registry = yield* ContributionRegistry.pointOf(RulesV1).make({})
    yield* registry.add("x", { price: () => body }, { implements: RulesV1 })
    return Proposals.collect(registry, "price", 1, { timeout, onFailure: "report" })
  }), true],
  "use": [(body: Body) => Effect.map(shop(body), (host) => host.use(Tax, (tax) => tax.price(1), { timeout })), true],
  "use without a limit": [(body: Body) => Effect.map(shop(body), (host) => host.use(Tax, (tax) => tax.price(1))), false]
}

const CASES = Object.entries(KINDS).flatMap(([kind, [make, limited]]) => ([["its time is up", limited], ["its caller leaves", true]] as const).flatMap(([end, can]) => can ? [0, 5000].map((after) => ({ kind, make, end, after })) : []))
it.effect.each(CASES)("BEH-BR-084, 142, 168, 236: $kind: $end, and the cleanup breaks after $after ms", ({ after, end, kind, make }) => {
  const { layer, lines } = logged()
  return Effect.gen(function* () {
    const call = yield* Effect.forkDetach(yield* make(breaking("no rollback", after)), { startImmediately: true })
    yield* pass("1 millis")
    lines.splice(0)
    if (end === "its caller leaves") yield* Effect.forkDetach(Fiber.interrupt(call), { startImmediately: true })
    for (const time of ["1 second", "1 second", "10 seconds"] as const) yield* pass(time)
    const exit = call.pollUnsafe(), told = lines.filter((line) => line.includes("no rollback"))
    // `use` runs the code of whoever calls it: the host tells nobody else.
    if (kind.startsWith("use")) expect([told, exit && Exit.isFailure(exit) && Cause.pretty(exit.cause).includes("no rollback")]).toEqual([[], true])
    else expect(told).toEqual([expect.stringContaining(kind === "broker" || kind === "participant" || kind.includes("extension") ? " x of " : "from plugin slow")])
  }).pipe(Effect.provide(layer), Effect.scoped)
})

// ---- one call in another
const nested = (made: Effect.Effect<Effect.Effect<unknown, unknown>, unknown, Scope.Scope>, own?: string) => {
  const { layer, lines } = logged()
  return Effect.gen(function* () {
    const inner = Effect.andThen(Effect.orDie(yield* made), Effect.never), body = own === undefined ? inner : Effect.onInterrupt(inner, () => Effect.die(new Error(own)))
    const call = yield* Effect.forkDetach(yield* listening((e) => e.on(All, () => body), (e) => e.parallel(All, 1)), { startImmediately: true })
    yield* pass("1 millis")
    lines.splice(0)
    yield* pass("1 second")
    yield* pass("10 seconds")
    expect(call.pollUnsafe()).toBeDefined()
    return lines.map((line) => line.replace(/^\w+ Bridger: /, ""))
  }).pipe(Effect.provide(layer), Effect.scoped)
}
it.effect("BEH-BR-142, 168: a listener that is given up, and an extension in it, are told of each for its own defect, once", () => Effect.gen(function* () {
  const told = yield* nested(Effect.map(extended(breaking("of the extension")), (service) => service.price(1)), "of the listener")
  expect(told).toEqual(["extension x of lost/Shop failed in price: of the extension", "a listener of lost/all, from plugin slow, failed: of the listener", "a listener of lost/all, from plugin slow, failed: event lost/all: a listener of slow took more than 1s for itself"])
}))
it.effect("BEH-BR-084, 142: what breaks in a `use` by a listener that is given up is its own", () => Effect.gen(function* () {
  expect(yield* nested(Effect.map(shop(breaking("of the service")), (host) => host.use(Tax, (tax) => tax.price(1))))).toEqual(["a listener of lost/all, from plugin slow, failed: of the service", "a listener of lost/all, from plugin slow, failed: event lost/all: a listener of slow took more than 1s for itself"])
}))

// ---- behind `next`, and beside each other
const NEXT: Readonly<Record<string, (behind: Body) => Made>> = {
  "listener": (behind) => listening((e) => e.around(Around, (_, next) => next), (e) => e.waterfall(Around, 1)(behind)),
  "extension": (behind) => Effect.gen(function* () {
    const { registry, service } = yield* Extensible.make(Shop, () => ({ price: () => behind, prices: () => Stream.empty }))
    yield* registry.add("x", { price: (next, n) => next(n) })
    return service.price(1)
  }),
  "stream of an extension": (behind) => Effect.gen(function* () {
    const { registry, service } = yield* Extensible.make(Shop, () => ({ price: Effect.succeed, prices: () => Stream.fromEffect(behind) }))
    yield* registry.add("x", { prices: (next) => next() })
    return Stream.runDrain(service.prices())
  })
}
it.effect.each(Object.entries(NEXT))("BEH-BR-142, 168: what breaks behind `next` as the caller leaves is laid to no %s, and is the caller's to see", ([, make]) => {
  const { layer, lines } = logged()
  return Effect.gen(function* () {
    const call = yield* Effect.forkDetach(yield* make(breaking("behind")), { startImmediately: true })
    yield* pass("1 millis")
    lines.splice(0)
    yield* Effect.forkDetach(Fiber.interrupt(call), { startImmediately: true })
    yield* pass("1 second")
    const exit = call.pollUnsafe()
    expect([lines, exit && Exit.isFailure(exit) && Cause.pretty(exit.cause).includes("behind")]).toEqual([[], true])
  }).pipe(Effect.provide(layer), Effect.scoped)
})
it.effect("BEH-BR-142: of several listeners of one dispatch that break, each is told of once", () => {
  const { layer, lines } = logged()
  return Effect.gen(function* () {
    const call = yield* listening((e) => Effect.andThen(e.on(Any, () => Effect.die(new Error("one"))), e.on(Any, () => Effect.die(new Error("two")))), (e) => e.parallel(Any, 1))
    lines.splice(0)
    yield* Effect.exit(call)
    expect(lines).toEqual([expect.stringContaining("failed: one"), expect.stringContaining("failed: two")])
  }).pipe(Effect.provide(layer), Effect.scoped)
})
it.effect("BEH-BR-236: a participant that breaks once the deadline has passed has timed out", () => Effect.scoped(Effect.gen(function* () {
  const registry = yield* ContributionRegistry.pointOf(RulesV1).make({})
  yield* registry.add("x", { price: () => breaking("no rollback") }, { implements: RulesV1 })
  const call = yield* Effect.forkChild(Proposals.collect(registry, "price", 1, { timeout: "10 seconds", deadline: timeout, onFailure: "report" }), { startImmediately: true })
  yield* pass("1 second")
  expect((yield* Fiber.join(call)).failures).toEqual([{ id: "x", reason: "timeout" }])
})))
