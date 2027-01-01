// A service that other plugins extend, because its owner lets them (references/core BEH-BR-168).
import { describe, expect } from "@effect/vitest"
import { Bridger, Contract, ContributionUnavailable, Extensible, Plugin } from "../src/index.js"
import { Context, Deferred, Effect, Exit, Fiber, Schema, Scope, Stream } from "effect"
import { closable, containing, entry, errorOf, failureOf, fork, installed, logged, pass, settle, untyped } from "./support.js"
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
const raise = (error: Error): never => { throw error }
const owner = Plugin.define({ id: "prices", provides: { prices: Prices, extended: PricesExtended } }, () => Effect.map(Extensible.make(Prices, () => inner()), ({ registry, service }) => ({ prices: service, extended: registry })))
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
  yield* host.plugin("twice").remove()
  expect([yield* priceOf(host), starts]).toEqual([100, 1])
  expect((yield* host.plugin("free").inspect).contributions).toMatchObject([{ registry: "test/Prices/extensions", id: "free" }])
}))

it.effect("BEH-BR-168: the lowest priority sees a call first", () => Effect.gen(function* () {
  const { registry, service } = yield* Extensible.make(Prices, () => inner()), log: Array<string> = []
  const logs = (name: string): Extensible.Extension<PricesShape> => ({ of: (next, ...args) => { log.push(name); return Effect.tap(next(...args), () => Effect.sync(() => { log.push(`${name} after`) })) } })
  yield* registry.add("b", logs("b"))
  yield* registry.add("a", logs("a"))
  yield* registry.add("z", logs("z"), { priority: -1 })
  yield* service.of("x")
  expect(log).toEqual(["z", "a", "b", "b after", "a after", "z after"])
}))

it.effect("BEH-BR-168: streams and members that are effects are extended too, and what gives neither is left alone", () => Effect.gen(function* () {
  const { registry, service } = yield* Extensible.make(Prices, () => inner()), { total } = service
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
  const { registry, service } = yield* Extensible.make(Twins, () => ({ a: one, b: one, c: two, d: two }))
  yield* registry.add("x", { b: () => Effect.succeed(10), d: () => Effect.succeed(20) })
  expect([yield* service.a(), yield* service.b(), yield* service.c, yield* service.d]).toEqual([1, 10, 2, 20])
  expect(service.b).toBe(service.b)
}))

it.effect("BEH-BR-168: one of a realm extends the calls of that realm, and one of the default realm all", () => Effect.gen(function* () {
  const { host } = yield* installed([owner]), acme = yield* host.realms.open("acme", { isolate: [] }), globex = yield* host.realms.open("globex", { isolate: [] })
  yield* acme.install(extender("vat", { of: (next, ...args) => Effect.map(next(...args), (x) => x + 20) }))
  yield* host.install(extender("fee", { of: (next, ...args) => Effect.map(next(...args), (x) => x + 1) }))
  yield* host.awaitIdle({ everyRealm: true })
  expect([yield* priceOf(acme), yield* priceOf(globex), yield* priceOf(host)]).toEqual([121, 101, 101])
}))

it.effect("BEH-BR-168: a call keeps the plugin of an extension while that works, and passes over one that has gone since it began", () => Effect.gen(function* () {
  const open = yield* Deferred.make<void>(), log: Array<string> = [], { host } = yield* installed([owner])
  yield* host.install(extender("first", { of: (next, ...args) => Effect.andThen(Deferred.await(open), next(...args)), list: (next, from) => Stream.unwrap(Effect.as(Deferred.await(open), next(from))) }, -1))
  yield* host.install(extender("second", { of: () => { log.push("second"); return Effect.succeed(0) }, list: () => Stream.make(0) }))
  yield* host.awaitIdle()
  const price = yield* fork(priceOf(host)), listed = yield* fork(host.use(Prices, (prices) => Stream.runCollect(prices.list(1))))
  // Not reached yet, so nobody holds it.
  yield* host.plugin("second").remove()
  const removing = yield* fork(host.plugin("first").remove())
  expect(removing.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(open, undefined)
  expect(yield* Fiber.join(price)).toEqual(Exit.succeed(100))
  expect(yield* Effect.map(Effect.flatten(Fiber.join(listed)), (x) => [...x])).toEqual([1, 2])
  expect(yield* Fiber.join(removing)).toEqual(Exit.void)
  yield* settle
  expect(log).toEqual([])
}))

it.effect("BEH-BR-168: an extension of nothing, of a member that is not there or by no function is a defect that says so, as is a wrong answer", () => Effect.gen(function* () {
  const { registry, service } = yield* Extensible.make(Prices, () => inner(), { name: "prices" })
  for (const [extension, message] of [[{}, "x extends nothing"], [{ off: () => Effect.succeed(1) }, "x extends off, which is none of currency, list, of, total"], [{ of: 1 }, "x extends of"]] as const)
    expect(failureOf(yield* Effect.exit(registry.add("x", untyped<{}>(extension))))).toMatchObject({ message: containing(`extensible prices: ${message}`) })
  yield* registry.add("bad", untyped<{}>({ of: () => 1, list: () => 1 }))
  expect(failureOf(yield* Effect.exit(service.of("x")))).toMatchObject({ message: containing("of of bad returned no Effect") })
  expect(failureOf(yield* Effect.exit(Stream.runDrain(service.list(1))))).toMatchObject({ message: containing("list of bad returned no Stream") })
  class Plain extends Context.Service<Plain, number>()("test/Plain") {}
  expect(failureOf(yield* Effect.exit(Extensible.make(Plain, () => 1)))).toMatchObject({ message: containing("a plain value has nothing to extend") })
  const { host } = yield* closable()
  yield* host.install(extender("alone", { total: (next) => next }))
  yield* host.awaitIdle()
  expect((yield* entry(host, "alone"))?.state).toBe("waiting")
}))

it.effect("BEH-BR-168: an extension that fails with ContributionUnavailable has answered, and is not passed over", () => Effect.gen(function* () {
  class Stock extends Context.Service<Stock, { readonly take: () => Effect.Effect<string, ContributionUnavailable> }>()("test/Stock") {}
  const { registry, service } = yield* Extensible.make(Stock, () => ({ take: () => Effect.succeed("taken") }))
  yield* registry.add("x", { take: () => Effect.fail(new ContributionUnavailable({ id: "elsewhere" })) })
  expect(yield* Effect.flip(service.take())).toMatchObject({ id: "elsewhere" })
}))

// ---- a service with a contract
interface TaxShape {
  readonly of: (order: { readonly cents: number }) => Effect.Effect<number>
  readonly rate: (country: string) => Effect.Effect<number>
}
class Tax extends Context.Service<Tax, TaxShape>()("test/Tax@1") {}
const rate = Contract.method({ payload: Schema.String, success: Schema.Number })
const taxAt = (version: string) => Contract.make(Tax, { version, methods: { of: Contract.method({ payload: Schema.Struct({ cents: Schema.Number }), success: Schema.Number }), rate } })
/** As another copy of the package has it, where an order also has a country. */
const taxWithCountry = (version: string) => Contract.makeUnchecked(Tax, { version, methods: { of: Contract.method({ payload: Schema.Struct({ cents: Schema.Number, country: Schema.optionalKey(Schema.String) }), success: Schema.Number }), rate } })
const tax: TaxShape = { of: ({ cents }) => Effect.succeed(cents / 5), rate: () => Effect.succeed(20) }
const free: Extensible.Extension<TaxShape> = { of: () => Effect.succeed(0) }

it.effect("BEH-BR-168: with a contract, an extension has to know the members that it changes as the owner does", () => Effect.gen(function* () {
  const { registry, service } = yield* Extensible.make(taxAt("1.2.0"), () => tax)
  const refused = (provided?: string, mismatchedMethods: ReadonlyArray<string> = []) => ({ _tag: "IncompatibleContract", serviceId: "test/Tax@1", dependent: { registry: "test/Tax@1" }, provider: "application", required: "1.2.0", ...(provided && { provided }), missingMethods: [], mismatchedMethods })
  // Older or newer: what a minor version may add for a caller is wrong for one who stands between.
  for (const version of ["1.1.0", "1.3.0"]) expect(yield* errorOf(Effect.scoped(registry.add("x", free, { extends: taxWithCountry(version) })))).toMatchObject(refused(version, ["of"]))
  expect(yield* errorOf(Effect.scoped(registry.add("x", free, { extends: untyped(Contract.at(taxAt("1.2.0"), "1.0.0", { methods: ["rate"] })) })))).toMatchObject(refused("1.0.0", ["of"]))
  expect(yield* errorOf(Effect.scoped(registry.add("x", free, untyped(undefined))))).toMatchObject(refused())
  expect((yield* registry.view).entries).toEqual([])
  // The other version matters only for what it changes.
  yield* registry.add("rate", { rate: () => Effect.succeed(5) }, { extends: taxWithCountry("1.1.0") })
  yield* registry.add("old", free, { extends: taxAt("1.0.0"), priority: 1 })
  expect([yield* service.of({ cents: 100 }), yield* service.rate("FR")]).toEqual([0, 5])
}))

it.effect("BEH-BR-168: members without schemas have to be of the same minor version", () => Effect.gen(function* () {
  const at = (version: string) => Contract.local(Tax, { version, members: ["of", "rate"] }), { registry } = yield* Extensible.make(at("1.2.0"), () => tax)
  for (const version of ["1.1.9", "1.3.0"]) expect(yield* errorOf(Effect.scoped(registry.add("x", free, { extends: at(version) })))).toMatchObject({ provided: version, mismatchedMethods: ["of"] })
  yield* registry.add("x", free, { extends: at("1.2.7") })
}))

it.effect("BEH-BR-168: the plugin is named, and its build fails; a contract that is none is a defect", () => Effect.gen(function* () {
  class TaxExtended extends Context.Service<TaxExtended, Extensible.ContractExtensions<TaxShape>>()("test/TaxExtended") {}
  const { host } = yield* closable()
  yield* host.install(Plugin.define({ id: "tax", provides: { extended: TaxExtended } }, () => Effect.map(Extensible.make(taxAt("1.2.0"), () => tax), ({ registry }) => ({ extended: registry }))))
  yield* host.install(Plugin.define({ id: "late", requires: [TaxExtended] }, () => Effect.flatMap(TaxExtended, (extended) => extended.add("late", free, { extends: taxWithCountry("1.1.0") }))), { onFailure: "report" })
  yield* host.awaitIdle()
  expect(yield* entry(host, "late")).toMatchObject({ state: "failed", failure: { message: containing("registry test/Tax@1 requires test/Tax@1 1.2.0, but plugin late provides 1.1.0, with another of") } })
  expect(failureOf(yield* Effect.exit(Extensible.make(taxAt("2.0.0"), () => tax)))).toMatchObject({ message: containing("version 2.0.0 is not of the major in the service id") })
  expect(failureOf(yield* Effect.exit(Extensible.make(taxAt("1.2.0").range("^1"), () => tax)))).toMatchObject({ message: containing("a range stands in provides") })
  const { registry } = yield* Extensible.make(taxAt("1.2.0"), () => tax)
  expect(failureOf(yield* Effect.exit(registry.add("x", free, { extends: taxAt("2.0.0") })))).toMatchObject({ message: containing("what x extends") })
}))

it.effect("BEH-BR-168: a defect of an extension reaches the caller as it is, and the log names whose it is", () => {
  const { layer, lines } = logged(), bug = new Error("a bug")
  return Effect.gen(function* () {
    const { host } = yield* installed([owner]), told = () => lines.splice(0)
    yield* host.install(extender("outer", { of: (next, ...args) => next(...args), list: (next, from) => next(from), total: (next) => next }, -1))
    yield* host.install(extender("vat", { of: (next, item, ...rest) => item === "throws" ? raise(bug) : Effect.flatMap(next(item, ...rest), () => Effect.die(bug)), list: () => Stream.die(bug), total: () => Effect.die(bug) }))
    yield* host.awaitIdle()
    const line = (member: string) => [`Warn Bridger: extension vat of test/Prices, from plugin vat, failed in ${member}: a bug`]
    for (const item of ["x", "throws"]) {
      expect(failureOf(yield* Effect.exit(priceOf(host, item)))).toBe(bug)
      expect(told()).toEqual(line("of"))
    }
    expect(failureOf(yield* Effect.exit(host.use(Prices, (prices) => Stream.runDrain(prices.list(1)))))).toBe(bug)
    expect(told()).toEqual(line("list"))
    expect(failureOf(yield* Effect.exit(host.use(Prices, (prices) => prices.total)))).toBe(bug)
    expect(told()).toEqual(line("total"))
    // What the service declares is an answer, not a bug.
    expect(failureOf(yield* Effect.exit(priceOf(host, "none")))).toBe("no price")
    expect(told()).toEqual([])
  }).pipe(Effect.provide(layer))
})

it.effect("BEH-BR-168: a defect of the service itself is not laid at the door of its extensions, and one of the application has no plugin", () => {
  const { layer, lines } = logged(), bug = new Error("a bug")
  return Effect.gen(function* () {
    const { registry, service } = yield* Extensible.make(Prices, () => ({ ...inner(), total: Effect.die(bug), list: () => Stream.die(bug) }))
    yield* registry.add("own", { of: () => Effect.die(bug), total: (next) => next, list: (next, from) => next(from) })
    expect(failureOf(yield* Effect.exit(service.total))).toBe(bug)
    expect(failureOf(yield* Effect.exit(Stream.runDrain(service.list(1))))).toBe(bug)
    expect(lines).toEqual([])
    yield* Effect.exit(service.of("x"))
    expect(lines).toEqual(["Warn Bridger: extension own of test/Prices failed in of: a bug"])
  }).pipe(Effect.provide(layer))
})

it.effect("BEH-BR-168: an extension that has to go in the middle of a call is a defect of that call, as no method declares it", () => Effect.gen(function* () {
  class Stock extends Context.Service<Stock, { readonly take: () => Effect.Effect<string> }>()("test/Stock") {}
  const { registry, service } = yield* Extensible.make(Stock, () => ({ take: () => Effect.succeed("taken") }), { drainTimeout: 1 }), scope = yield* Scope.make()
  yield* Scope.provide(registry.add("slow", { take: () => Effect.never }), scope)
  const taking = yield* fork(service.take())
  yield* settle
  const closing = yield* fork(Scope.close(scope, Exit.void))
  yield* pass("1 millis")
  const end = yield* Fiber.join(taking)
  expect([Exit.hasDies(end), Exit.hasFails(end), failureOf(end)]).toMatchObject([true, false, { _tag: "LeaseRevoked" }])
  yield* Fiber.join(closing)
}))

describe("BEH-BR-168: an extension that is required", () => {
  const PricesOpen = Extensible.pointOf(Prices), missed = (member: string) => ({ message: `extensible test/Prices: ${member} needs the extension tax, which is not there` })
  const vat = (plus: number): Extensible.Extension<PricesShape> => ({ of: (next, ...args) => Effect.map(next(...args), (x) => x + plus), list: (next, from) => Stream.map(next(from), (x) => x + plus), total: (next) => Effect.map(next, (x) => x + plus) })
  const list = (prices: PricesShape) => Effect.map(Stream.runCollect(prices.list(1)), (x) => x.join())
  const asks: ReadonlyArray<readonly [string, (prices: PricesShape) => Effect.Effect<unknown, unknown>]> = [["of", (prices) => prices.of("x")], ["list", list], ["total", (prices) => prices.total]]
  /** The service with one in front that waits for `go`, and what has been done so far. */
  const waiting = Effect.gen(function* () {
    const did: Array<string> = [], gate = yield* Deferred.make<void>(), does = (what: string) => Effect.sync(() => { did.push(what) }), wait = Effect.andThen(does("in front"), Deferred.await(gate)), { currency } = inner()
    const own: PricesShape = { currency, of: () => Effect.as(does("owner"), 100), list: (from) => Stream.fromEffect(Effect.as(does("owner"), from)), total: Effect.as(does("owner"), 7) }
    const front: Extensible.Extension<PricesShape> = { of: (next, ...args) => Effect.andThen(wait, next(...args)), list: (next, from) => Stream.unwrap(Effect.as(wait, next(from))), total: (next) => Effect.andThen(wait, next) }
    return { did, front, go: Deferred.succeed(gate, undefined), own }
  })
  /** The same in a host, where a plugin has to add the tax. */
  const shop = (plugin: Plugin.Installable, options: Extensible.ExtensibleOptions = { required: ["tax"] }) => Effect.gen(function* () {
    const { did, front, go, own } = yield* waiting
    const { host } = yield* installed([
      Plugin.define({ id: "prices", provides: { prices: Prices, open: PricesOpen } }, () => Effect.map(Extensible.make(Prices, () => own, options), ({ registry, service }) => ({ prices: service, open: registry }))),
      Plugin.define({ id: "front", requires: [PricesOpen] }, () => Effect.flatMap(PricesOpen, (open) => open.add("front", front, { priority: -1 })))
    ])
    yield* host.install(plugin)
    return { did, go, host }
  })
  const taxes = (plus: number, until: Effect.Effect<void, string> = Effect.void) => Plugin.define({ id: "taxes", requires: [PricesOpen], meta: { version: "1.0.0" } }, () => Effect.andThen(until, Effect.flatMap(PricesOpen, (open) => Effect.orDie(open.add("tax", vat(plus))))))

  for (const [member, ask] of asks) it.effect(`is missed when it goes before its turn, and the owner has done nothing yet: ${member}`, () => Effect.gen(function* () {
    const { did, front, go, own } = yield* waiting, { registry, service } = yield* Extensible.make(Prices, () => own, { required: ["tax"] }), leaves = yield* Scope.make()
    yield* registry.add("front", front, { priority: -1 })
    yield* Scope.provide(registry.add("tax", vat(20)), leaves)
    const asking = yield* fork(ask(service))
    yield* Scope.close(leaves, Exit.void)
    yield* go
    const end = yield* Fiber.join(asking)
    expect([Exit.hasDies(end), failureOf(end)]).toMatchObject([true, missed(member)])
    expect(did).toEqual(["in front"])
  }))

  it.effect("is the only one that is missed: another that goes before its turn is passed over", () => Effect.gen(function* () {
    const { front, go, own } = yield* waiting, { registry, service } = yield* Extensible.make(Prices, () => own, { required: ["tax"] }), leaves = yield* Scope.make()
    yield* registry.add("front", front, { priority: -1 })
    yield* registry.add("tax", vat(20))
    yield* Scope.provide(registry.add("fee", vat(1)), leaves)
    const asking = yield* fork(service.of("x"))
    yield* Scope.close(leaves, Exit.void)
    yield* go
    expect(yield* Fiber.join(asking)).toEqual(Exit.succeed(120))
  }))

  it.effect("also each time that one in front of it runs `next`, and of a service that the application opens", () => Effect.gen(function* () {
    const { did, own } = yield* waiting, leaves = yield* Scope.make(), { interception, registry } = yield* Extensible.opening(Prices, { required: ["tax"] })
    yield* registry.add("twice", { of: (next, item) => Effect.andThen(next(item), Effect.andThen(Scope.close(leaves, Exit.void), next(item))) }, { priority: -1 })
    yield* Scope.provide(registry.add("tax", vat(20)), leaves)
    const { host } = yield* installed([Plugin.define({ id: "prices", provides: { prices: Prices } }, () => Effect.succeed({ prices: own }))], { mandatoryInterceptions: [interception] })
    expect(failureOf(yield* Effect.exit(priceOf(host)))).toMatchObject(missed("of"))
    expect(did).toEqual(["owner"])
  }))

  it.effect("is missed while its plugin builds again, and counts as it is now once it is back", () => Effect.gen(function* () {
    for (const [isBack, answer] of [[true, Exit.succeed(130)], [false, undefined]] as const) {
      const built = yield* Deferred.make<void>()
      if (isBack) yield* Deferred.succeed(built, undefined)
      const { go, host } = yield* shop(taxes(20)), asking = yield* fork(priceOf(host)), replacing = yield* fork(host.plugin("taxes").replace(taxes(30, Deferred.await(built)), { configFrom: "source" }))
      yield* go
      const end = yield* Fiber.join(asking)
      if (answer) expect(end).toEqual(answer)
      else expect(failureOf(end)).toMatchObject(missed("of"))
      yield* Deferred.succeed(built, undefined)
      yield* Fiber.join(replacing)
    }
  }))

  it.effect("is started again when it has fallen asleep before its turn, and missed when it does not come", () => Effect.gen(function* () {
    for (const [again, answer] of [[Effect.void, Exit.succeed(120)], [Effect.fail("no more"), undefined]] as const) {
      let builds = 0
      const code = taxes(20, Effect.suspend(() => ++builds > 1 ? again : Effect.void)), manifest = { manifestVersion: 1, id: "taxes", version: "1.0.0", provides: [], requires: [{ serviceId: PricesOpen.key }], contributions: [PricesOpen.contribution({ id: "tax" })] } as const
      const { go, host } = yield* shop(Plugin.lazy({ manifest, idle: "1 minute", load: Effect.succeed(code) })), asking = yield* fork(priceOf(host))
      yield* pass("2 minutes")
      expect(yield* entry(host, "taxes")).toMatchObject({ state: "dormant" })
      yield* go
      const end = yield* Fiber.join(asking)
      if (answer) expect(end).toEqual(answer)
      else expect(failureOf(end)).toMatchObject(missed("of"))
      expect(builds).toBe(2)
    }
  }))

  /** Adds an extension, which says that it ran. */
  const adding = (id: string, extension: string, plus: number, ran: Array<string> = []) => Plugin.define({ id, requires: [PricesOpen] }, () => Effect.flatMap(PricesOpen, (open) => {
    const says = Effect.sync(() => { ran.push(id) }), { list = (next, from) => next(from), of = (next, ...args) => next(...args), total = (next) => next } = vat(plus)
    return Effect.orDie(open.add(extension, { of: (next, ...args) => Effect.andThen(says, of(next, ...args)), list: (next, from) => Stream.unwrap(Effect.as(says, list(next, from))), total: (next) => Effect.andThen(says, total(next)) }))
  }))
  const from = { requiredFrom: ["taxes"] }, none = (member: string) => ({ message: `extensible test/Prices: ${member} needs an extension of plugin taxes, which is not there` })
  const gone = (member: string, id = "tax") => ({ message: `extensible test/Prices: ${member} needs the extension ${id} of plugin taxes, which is not there` })

  it.effect("of a plugin: any id will do, but none of another plugin or of the application", () => Effect.gen(function* () {
    const { go, host } = yield* shop(adding("other", "tax", 1), from)
    yield* go
    expect(failureOf(yield* Effect.exit(priceOf(host)))).toMatchObject(none("of"))
    yield* host.install(adding("taxes", "vat", 20))
    expect(yield* priceOf(host)).toBe(121)
    yield* host.plugin("taxes").disable()
    expect(failureOf(yield* Effect.exit(priceOf(host)))).toMatchObject(none("of"))
    const { registry, service } = yield* Extensible.make(Prices, () => inner(), from)
    yield* registry.add("taxes", vat(1))
    expect(failureOf(yield* Effect.exit(service.of("x")))).toMatchObject(none("of"))
  }))

  for (const [member, ask] of asks) it.effect(`of a plugin: another that takes its id before its turn does not stand in for it: ${member}`, () => Effect.gen(function* () {
    // By its id alone it does, as anybody can add one with that.
    for (const [options, stands] of [[{ required: ["tax"] }, true], [from, false], [{ ...from, required: ["tax"] }, false]] as const) {
      const ran: Array<string> = [], { did, go, host } = yield* shop(adding("taxes", "tax", 20, ran), options), asking = yield* fork(host.use(Prices, ask))
      yield* host.plugin("taxes").remove()
      yield* host.install(adding("other", "tax", 0, ran))
      yield* go
      const end = yield* Fiber.join(asking)
      expect([Exit.isSuccess(end), ran, did]).toEqual(stands ? [true, ["other"], ["in front", "owner"]] : [false, [], ["in front"]])
      if (!stands) expect(failureOf(end)).toMatchObject(gone(member))
    }
  }))

  it.effect("of a plugin: each that it has is required at its turn, and one of another plugin is passed over", () => Effect.gen(function* () {
    for (const [leaves, answer] of [["vat", undefined], ["fee", Exit.succeed(123)]] as const) {
      const scope = yield* Scope.make(), two = Plugin.define({ id: "taxes", requires: [PricesOpen] }, () => Effect.gen(function* () {
        const open = yield* PricesOpen
        yield* open.add("tax", vat(20))
        yield* leaves === "vat" ? Scope.provide(open.add("vat", vat(3)), scope) : open.add("vat", vat(3))
      }))
      const { go, host } = yield* shop(two, from)
      yield* host.install(Plugin.define({ id: "fees", requires: [PricesOpen] }, () => Effect.flatMap(PricesOpen, (open) => leaves === "fee" ? Scope.provide(open.add("fee", vat(500)), scope) : open.add("fee", vat(500)))))
      const asking = yield* fork(priceOf(host))
      yield* Scope.close(scope, Exit.void)
      yield* go
      const end = yield* Fiber.join(asking)
      if (answer) expect(end).toEqual(answer)
      else expect(failureOf(end)).toMatchObject(gone("of", "vat"))
    }
  }))

  it.effect("of a plugin: it is started when it sleeps, also again before its turn, and counts as it is now when it was replaced", () => Effect.gen(function* () {
    let builds = 0
    const code = taxes(20, Effect.sync(() => { builds++ })), manifest = { manifestVersion: 1, id: "taxes", version: "1.0.0", provides: [], requires: [{ serviceId: PricesOpen.key }], contributions: [PricesOpen.contribution({ id: "tax" })] } as const
    const { go, host } = yield* shop(Plugin.lazy({ manifest, idle: "1 minute", load: Effect.succeed(code) }), from), asking = yield* fork(priceOf(host))
    yield* pass("2 minutes")
    expect(yield* entry(host, "taxes")).toMatchObject({ state: "dormant" })
    yield* go
    expect([yield* Fiber.join(asking), builds]).toEqual([Exit.succeed(120), 2])
    const replaced = yield* shop(taxes(20), from), other = yield* fork(priceOf(replaced.host))
    yield* replaced.host.plugin("taxes").replace(taxes(30), { configFrom: "source" })
    yield* replaced.go
    expect(yield* Fiber.join(other)).toEqual(Exit.succeed(130))
  }))

  it.effect("of a plugin: also for a service that the application opens, and a call names all that it misses", () => Effect.gen(function* () {
    const { interception, registry } = yield* Extensible.opening(Prices, { required: ["limit"], requiredFrom: ["taxes", "fees"] })
    const { host } = yield* installed([Plugin.define({ id: "prices", provides: { prices: Prices } }, () => Effect.succeed({ prices: inner() }))], { base: Bridger.baseOf([PricesOpen, registry]), mandatoryInterceptions: [interception] })
    expect(failureOf(yield* Effect.exit(priceOf(host)))).toMatchObject({ message: "extensible test/Prices: of needs the extension limit and an extension of plugin taxes and an extension of plugin fees, which is not there" })
    yield* registry.add("limit", vat(0))
    yield* host.install(adding("fees", "fee", 1))
    yield* host.install(adding("taxes", "tax", 20))
    expect(yield* priceOf(host)).toBe(121)
  }))

  it.effect("has no turn in a call of a member that it does not change, so only the beginning asks for it", () => Effect.gen(function* () {
    const { front, go, own } = yield* waiting, { registry, service } = yield* Extensible.make(Prices, () => own, { required: ["tax"] }), leaves = yield* Scope.make()
    yield* registry.add("front", front, { priority: -1 })
    yield* Scope.provide(registry.add("tax", { of: (next, ...args) => next(...args) }), leaves)
    const asking = yield* fork(service.total)
    yield* Scope.close(leaves, Exit.void)
    yield* go
    expect(yield* Fiber.join(asking)).toEqual(Exit.succeed(7))
    expect(failureOf(yield* Effect.exit(service.total))).toMatchObject(missed("total"))
  }))

  it.effect("is nobody's mistake when it is not there, whoever makes the call", () => {
    const { layer, lines } = logged()
    return Effect.gen(function* () {
      const { front, go, own } = yield* waiting, { registry, service } = yield* Extensible.make(Prices, () => own, { required: ["tax"] }), leaves = yield* Scope.make()
      class Bills extends Context.Service<Bills, { readonly bill: () => Effect.Effect<number, string> }>()("test/Bills") {}
      const bills = yield* Extensible.make(Bills, () => ({ bill: () => Effect.succeed(0) }))
      yield* bills.registry.add("priced", { bill: () => service.of("x") })
      expect([failureOf(yield* Effect.exit(bills.service.bill())), lines]).toMatchObject([missed("of"), []])
      yield* registry.add("front", front, { priority: -1 })
      yield* Scope.provide(registry.add("tax", vat(20)), leaves)
      const asking = yield* fork(bills.service.bill())
      yield* Scope.close(leaves, Exit.void)
      yield* go
      expect([failureOf(yield* Fiber.join(asking)), lines]).toMatchObject([missed("of"), []])
    }).pipe(Effect.provide(layer))
  })
})
