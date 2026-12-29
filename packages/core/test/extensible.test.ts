// A service that other plugins extend, because its owner lets them (references/core BEH-BR-168).
import { expect } from "@effect/vitest"
import { Bridger, ContributionUnavailable, Extensible, Plugin } from "../src/index.js"
import { Context, Deferred, Effect, Exit, Fiber, Scope, Stream } from "effect"
import { closable, containing, entry, failureOf, fork, installed, settle, untyped } from "./support.js"
import { it } from "./watched.js"

interface PricesShape {
  readonly of: (item: string, amount?: number) => Effect.Effect<number, string>
  readonly list: (from: number) => Stream.Stream<number>
  readonly total: Effect.Effect<number>
  readonly currency: () => string
}
class Prices extends Context.Service<Prices, PricesShape>()("test/Prices") {}
class PricesExtended extends Context.Service<PricesExtended, Extensible.Extensions<PricesShape>>()("test/PricesExtended") {}
const inner = (): PricesShape => ({
  of: (item, amount = 1) => item === "none" ? Effect.fail("no price") : Effect.succeed(100 * amount),
  list: (from) => Stream.make(from, from + 1), total: Effect.succeed(7), currency: () => "EUR"
})
const owner = Plugin.define({ id: "prices", provides: { prices: Prices, extended: PricesExtended } }, () => Effect.map(Extensible.make(Prices, inner()), ({ registry, service }) => ({ prices: service, extended: registry })))
const extender = (id: string, extension: Extensible.Extension<PricesShape>, priority = 0) => Plugin.define({ id, requires: [PricesExtended] }, () => Effect.flatMap(PricesExtended, (prices) => prices.add(id, extension, { priority })))
const priceOf = (host: Pick<Bridger.Host, "use">, item = "x") => host.use(Prices, (prices) => prices.of(item))

it.effect("BEH-BR-168: a plugin extends a service of another, with other arguments and another answer, and nobody restarts", () => Effect.gen(function* () {
  let starts = 0
  const seen: Array<ReadonlyArray<unknown>> = [], user = Plugin.define({ id: "user", requires: [Prices] }, () => Effect.gen(function* () {
    starts++
    yield* (yield* Prices).of("built")
  }))
  const { host } = yield* installed([owner, user])
  expect(yield* priceOf(host)).toBe(100)
  yield* host.install(extender("twice", { of: (next, item, amount) => { seen.push([item, amount]); return Effect.map(next(item, 2), (x) => x + 1) } }))
  yield* host.install(extender("free", { of: (next, item) => item === "gift" ? Effect.succeed(0) : next(item) }, -1))
  yield* host.awaitIdle()
  // An argument that the caller leaves out does not move the others.
  expect([yield* priceOf(host), yield* priceOf(host, "gift"), seen]).toEqual([201, 0, [["x", undefined]]])
  expect(yield* Effect.flip(priceOf(host, "none"))).toBe("no price")
  yield* host.remove("twice")
  expect([yield* priceOf(host), starts]).toEqual([100, 1])
  expect((yield* host.inspect("free")).contributions).toMatchObject([{ registry: "test/Prices", id: "free" }])
}))

it.effect("BEH-BR-168: the lowest priority sees a call first", () => Effect.gen(function* () {
  const { registry, service } = yield* Extensible.make(Prices, inner()), log: Array<string> = []
  const logs = (name: string): Extensible.Extension<PricesShape> => ({ of: (next, ...args) => { log.push(name); return Effect.tap(next(...args), () => Effect.sync(() => { log.push(`${name} after`) })) } })
  yield* registry.add("b", logs("b"))
  yield* registry.add("a", logs("a"))
  yield* registry.add("z", logs("z"), { priority: -1 })
  yield* service.of("x")
  expect(log).toEqual(["z", "a", "b", "b after", "a after", "z after"])
}))

it.effect("BEH-BR-168: streams and members that are effects are extended too, and what gives neither is left alone", () => Effect.gen(function* () {
  const { registry, service } = yield* Extensible.make(Prices, inner()), { total } = service
  const list = Effect.map(Stream.runCollect(service.list(1)), (x) => [...x])
  expect([yield* list, yield* total, service.currency()]).toEqual([[1, 2], 7, "EUR"])
  const scope = yield* Scope.make()
  yield* Scope.provide(registry.add("x", { list: (next, from) => Stream.concat(Stream.make(0), next(from + 10)), total: (next) => Effect.map(next, (x) => x * 2) }), scope)
  yield* registry.add("y", { list: (next, from) => Stream.map(next(from), (x) => -x), total: (next) => Effect.map(next, (x) => x + 1) })
  expect([yield* list, yield* total, service.currency()]).toEqual([[0, -11, -12], 16, "EUR"])
  yield* Scope.close(scope, Exit.void)
  expect([yield* list, yield* total]).toEqual([[-1, -2], 8])
}))

it.effect("BEH-BR-168: two members that are the same function, or the same effect, are extended apart", () => Effect.gen(function* () {
  const one = () => Effect.succeed(1), two = Effect.succeed(2)
  class Twins extends Context.Service<Twins, { readonly a: () => Effect.Effect<number>; readonly b: () => Effect.Effect<number>; readonly c: Effect.Effect<number>; readonly d: Effect.Effect<number> }>()("test/Twins") {}
  const { registry, service } = yield* Extensible.make(Twins, { a: one, b: one, c: two, d: two })
  yield* registry.add("x", { b: () => Effect.succeed(10), d: () => Effect.succeed(20) })
  expect([yield* service.a(), yield* service.b(), yield* service.c, yield* service.d]).toEqual([1, 10, 2, 20])
  expect(service.b).toBe(service.b)
}))

it.effect("BEH-BR-168: one of a realm extends the calls of that realm, and one of the default realm all", () => Effect.gen(function* () {
  const { host } = yield* installed([owner]), acme = yield* host.defineRealm("acme", { isolate: [] }), globex = yield* host.defineRealm("globex", { isolate: [] })
  yield* acme.install(extender("vat", { of: (next, ...args) => Effect.map(next(...args), (x) => x + 20) }))
  yield* host.install(extender("fee", { of: (next, ...args) => Effect.map(next(...args), (x) => x + 1) }))
  yield* host.awaitIdle()
  expect([yield* priceOf(acme), yield* priceOf(globex), yield* priceOf(host)]).toEqual([121, 101, 101])
}))

it.effect("BEH-BR-168: a call keeps the plugin of an extension while that works, and passes over one that has gone since it began", () => Effect.gen(function* () {
  const open = yield* Deferred.make<void>(), log: Array<string> = [], { host } = yield* installed([owner])
  yield* host.install(extender("first", { of: (next, ...args) => Effect.andThen(Deferred.await(open), next(...args)), list: (next, from) => Stream.unwrap(Effect.as(Deferred.await(open), next(from))) }, -1))
  yield* host.install(extender("second", { of: () => { log.push("second"); return Effect.succeed(0) }, list: () => Stream.make(0) }))
  yield* host.awaitIdle()
  const price = yield* fork(priceOf(host)), listed = yield* fork(host.use(Prices, (prices) => Stream.runCollect(prices.list(1))))
  // Not reached yet, so nobody holds it.
  yield* host.remove("second")
  const removing = yield* fork(host.remove("first"))
  expect(removing.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(open, undefined)
  expect(yield* Fiber.join(price)).toEqual(Exit.succeed(100))
  expect(yield* Effect.map(Effect.flatten(Fiber.join(listed)), (x) => [...x])).toEqual([1, 2])
  expect(yield* Fiber.join(removing)).toEqual(Exit.void)
  yield* settle
  expect(log).toEqual([])
}))

it.effect("BEH-BR-168: an extension of nothing, of a member that is not there or by no function is a defect that says so, as is a wrong answer", () => Effect.gen(function* () {
  const { registry, service } = yield* Extensible.make(Prices, inner(), { name: "prices" })
  for (const [extension, message] of [[{}, "x extends nothing"], [{ off: () => Effect.succeed(1) }, "x extends off, which is none of currency, list, of, total"], [{ of: 1 }, "x extends of"]] as const)
    expect(failureOf(yield* Effect.exit(registry.add("x", untyped(extension))))).toMatchObject({ message: containing(`extensible prices: ${message}`) })
  yield* registry.add("bad", untyped({ of: () => 1, list: () => 1 }))
  expect(failureOf(yield* Effect.exit(service.of("x")))).toMatchObject({ message: containing("of of bad returned no Effect") })
  expect(failureOf(yield* Effect.exit(Stream.runDrain(service.list(1))))).toMatchObject({ message: containing("list of bad returned no Stream") })
  class Plain extends Context.Service<Plain, number>()("test/Plain") {}
  expect(failureOf(yield* Effect.exit(Extensible.make(Plain, 1)))).toMatchObject({ message: containing("a plain value has nothing to extend") })
  const { host } = yield* closable()
  yield* host.install(extender("alone", { total: (next) => next }))
  yield* host.awaitIdle()
  expect((yield* entry(host, "alone"))?.state).toBe("waiting")
}))

it.effect("BEH-BR-168: an extension that fails with ContributionUnavailable has answered, and is not passed over", () => Effect.gen(function* () {
  class Stock extends Context.Service<Stock, { readonly take: () => Effect.Effect<string, ContributionUnavailable> }>()("test/Stock") {}
  const { registry, service } = yield* Extensible.make(Stock, { take: () => Effect.succeed("taken") })
  yield* registry.add("x", { take: () => Effect.fail(new ContributionUnavailable({ id: "elsewhere" })) })
  expect(yield* Effect.flip(service.take())).toMatchObject({ id: "elsewhere" })
}))
