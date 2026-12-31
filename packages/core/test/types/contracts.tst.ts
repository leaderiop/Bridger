// What the compiler must allow and refuse of contracts.
import { Context, Effect, Layer, Schema, type Scope, Stream } from "effect"
import { expect, test } from "tstyche"
import { Broker, Contract, ContributionRegistry, type DuplicateContribution, Plugin, Proposals } from "../../src/index.js"

interface Shape {
  readonly get: (id: string) => Effect.Effect<number, "no">
  readonly all: () => Stream.Stream<number>
}
class Store extends Context.Service<Store, Shape>()("a/Store@1") {}
const S = Schema.String, N = Schema.Number, no = Schema.Literal("no")
const get = Contract.method({ payload: S, success: N, error: no }), all = Contract.method({ payload: Schema.Void, success: N, stream: true })
const version = "1.0.0"
const store = Contract.make(Store, { version, methods: { get, all } })

test("the methods are those of the service, each as it is", () => {
  expect(Contract.make).type.toBeCallableWith(Store, { version, methods: { get, all } })
  for (const wrong of [Contract.method({ payload: N, success: N, error: no })]) expect(Contract.make).type.not.toBeCallableWith(Store, { version, methods: { get: wrong, all } })
  expect(Contract.make).type.not.toBeCallableWith(Store, { version, methods: { get: Contract.method({ payload: S, success: S, error: no }), all } })
  expect(Contract.make).type.not.toBeCallableWith(Store, { version, methods: { get: Contract.method({ payload: S, success: N }), all } })
  expect(Contract.make).type.not.toBeCallableWith(Store, { version, methods: { get, all: Contract.method({ payload: Schema.Void, success: N }) } })
  expect(Contract.make).type.not.toBeCallableWith(Store, { version, methods: { get } })
  expect(Contract.make).type.not.toBeCallableWith(Store, { version, methods: { get, all, more: get } })
  expect(Contract.makeUnchecked).type.toBeCallableWith(Store, { version, methods: { get } })
})
test("a method that needs a service of its caller is only for a local contract", () => {
  const Needs = Context.Service<"Needs", { readonly get: (id: string) => Effect.Effect<number, never, Store> }>("a/Needs@1"), methods = { get: Contract.method({ payload: S, success: N }) }
  expect(Contract.make).type.not.toBeCallableWith(Needs, { version, methods })
  expect(Contract.proposal).type.not.toBeCallableWith(Needs, { version, methods })
  expect(Contract.local).type.toBeCallableWith(Needs, { version, members: ["get"] })
})
test("a local contract lists every member", () => {
  expect(Contract.local).type.toBeCallableWith(Store, { version, members: ["all", "get"], streams: ["all"] })
  expect(Contract.local).type.not.toBeCallableWith(Store, { version, members: ["get"] })
  expect(Contract.local).type.not.toBeCallableWith(Store, { version, members: ["get", "all", "more"] })
})
test("a reference stands for its key", () => {
  const ranged = store.range("^1")
  expect<Plugin.IdentifiersOf<[typeof store, typeof ranged]>>().type.toBe<Store>()
  expect(Plugin.fromLayer).type.toBeCallableWith({ id: "a", requires: [store.range("^1")], provides: [], build: Layer.effectDiscard(Store) })
  expect(Plugin.fromLayer).type.not.toBeCallableWith({ id: "a", requires: [], provides: [], build: Layer.effectDiscard(store) })
})
test("a registry with a contract holds its service, and proposals are typed by it", () => {
  expect(ContributionRegistry.make({ contract: store })).type.toBe<ReturnType<typeof ContributionRegistry.make<Store, Shape>>>()
  const registry = Effect.runSync(Effect.scoped(ContributionRegistry.make({ contract: store })))
  expect(Proposals.collect(registry, "get", "x", { timeout: 1 })).type.toBe<Effect.Effect<Proposals.Collected<number>, import("../../src/index.js").ProposalsFailed>>()
  expect(Proposals.collect).type.not.toBeCallableWith(registry, "get", 1, { timeout: 1 })
  expect(Proposals.collect).type.not.toBeCallableWith(registry, "get", "x", {})
})
test("a decision knows the codes of its rules, and is taken only with a method that gives an answer", () => {
  const Judgement = Proposals.Answer({ low: {}, high: { most: N } })
  interface Rule { readonly judge: (n: number) => Effect.Effect<typeof Judgement.Type>; readonly count: (n: number) => Effect.Effect<number> }
  const rule = Contract.proposal(Context.Service<Rule>("a/Rule@1"), { version, methods: { judge: Contract.method({ payload: N, success: Judgement }), count: Contract.method({ payload: N, success: N }) } })
  const rules = Effect.runSync(Effect.scoped(ContributionRegistry.make({ contract: rule })))
  expect(Proposals.decide(rules, "judge", 1, { timeout: 1 })).type.toBe<Effect.Effect<Proposals.Verdict<{ readonly low: {}; readonly high: { readonly most: number } }>>>()
  expect(Proposals.decide).type.not.toBeCallableWith(rules, "count", 1, { timeout: 1 })
  expect(Proposals.decide).type.not.toBeCallableWith(rules, "judge", "x", { timeout: 1 })
  expect(Proposals.decide).type.not.toBeCallableWith(rules, "judge", 1, { timeout: 1, onFailure: "report" })
  expect(Proposals.refuse("low")).type.toBeAssignableTo<typeof Judgement.Type>()
  expect(Proposals.refuse("high", { most: 1 })).type.toBeAssignableTo<typeof Judgement.Type>()
  for (const wrong of [Proposals.refuse("other"), Proposals.refuse("high"), Proposals.refuse("high", { most: "1" })] as const) expect(wrong).type.not.toBeAssignableTo<typeof Judgement.Type>()
})
test("a contribution says what it implements by a contract, and only where the registry has one", () => {
  const registry = Effect.runSync(Effect.scoped(ContributionRegistry.make({ contract: store }))), plain = Effect.runSync(Effect.scoped(ContributionRegistry.make<Shape>({ name: "registry" })))
  const shape: Shape = { get: () => Effect.succeed(1), all: () => Stream.empty }
  expect(registry.add).type.toBeCallableWith("a", shape, { implements: store })
  expect(registry.add).type.toBeCallableWith("a", shape, { implements: Contract.at(store, "1.0.0", { methods: ["get"] }), priority: 1 })
  for (const wrong of [version, store.range("^1"), Store, { version, methods: ["get"] }] as const) expect(registry.add).type.not.toBeCallableWith("a", shape, { implements: wrong })
  expect(registry.add).type.not.toBeCallableWith("a", shape, { implements: Contract.make(Context.Service<"Other", { readonly get: Shape["get"]; readonly more: Shape["get"] }>("a/Other@1"), { version, methods: { get, more: get } }) })
  expect(registry.add).type.not.toBeCallableWith("a", shape)
  expect(plain.add).type.toBeCallableWith("a", shape)
  expect(plain.add).type.not.toBeCallableWith("a", shape, { implements: store })
  expect(plain).type.not.toHaveProperty("within")
  expect(plain.add("a", shape)).type.toBe<Effect.Effect<void, DuplicateContribution, Scope.Scope>>()
  expect(Proposals.collect).type.not.toBeCallableWith(plain, "get", "x", { timeout: 1 })
})
test("who answers a call of a broker is chosen by a function", () => {
  expect(Broker.make).type.toBeCallableWith(ContributionRegistry.pointOf(store), { unavailable: Effect.die, select: Broker.first })
  expect(Broker.make).type.toBeCallableWith(ContributionRegistry.pointOf(store), { unavailable: Effect.die, select: Broker.byKey(({ method }) => method) })
  expect(Broker.make).type.not.toBeCallableWith(ContributionRegistry.pointOf(store), { unavailable: Effect.die, select: "first" })
})
test("a broker says what a call does that nobody answers, with an error that every method declares", () => {
  class Down extends Schema.TaggedError<Down>()("Down", {}) {}
  interface Pay { readonly pay: (n: number) => Effect.Effect<number, Down | "refused">; readonly fees: (n: number) => Stream.Stream<number, Down> }
  const paying = Contract.make(Context.Service<Pay>("a/Pay@1"), { version, methods: { pay: Contract.method({ payload: N, success: N, error: Schema.Union([Down, Schema.Literal("refused")]) }), fees: Contract.method({ payload: N, success: N, error: Down, stream: true }) } })
  expect(Broker.make).type.toBeCallableWith(ContributionRegistry.pointOf(paying), { unavailable: () => Effect.fail(new Down()) })
  expect(Broker.make).type.not.toBeCallableWith(ContributionRegistry.pointOf(paying), { unavailable: () => Effect.fail("refused" as const) })
  expect(Broker.make).type.not.toBeCallableWith(ContributionRegistry.pointOf(paying))
  expect(Broker.make).type.not.toBeCallableWith(ContributionRegistry.pointOf(store), { unavailable: () => Effect.fail(new Down()) })
})

test("a range says which members its lowest version may not have", () => {
  const plain = store.range("^1.0"), wider = store.range("^1.0", { sometimes: ["all"] })
  expect<Effect.Success<typeof plain>>().type.toBe<Shape>()
  type Wider = Effect.Success<typeof wider>
  expect<Wider["all"]>().type.toBe<Shape["all"] | undefined>()
  expect<Wider["get"]>().type.toBe<Shape["get"]>()
  expect(store.range).type.not.toBeCallableWith("^1.0", { sometimes: ["none"] })
  // A package that exports a plugin with such a key has to be able to name its type.
  expect(wider).type.toBeAssignableTo<Contract.ContractRequirement<Contract.Partly<Store, "all">, unknown>>()
  // Who gets it by the plain key would be told that it has them all.
  expect(Plugin.fromLayer).type.toBeCallableWith({ id: "a", requires: [wider], provides: [], build: Layer.effectDiscard(wider) })
  expect(Plugin.fromLayer).type.not.toBeCallableWith({ id: "a", requires: [wider], provides: [], build: Layer.effectDiscard(Store) })
})
