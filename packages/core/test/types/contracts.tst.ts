// What the compiler must allow and refuse of contracts.
import { Context, Effect, Layer, Schema, type Stream } from "effect"
import { expect, test } from "tstyche"
import { Contract, ContributionRegistry, Plugin, Proposals } from "../../src/index.js"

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
  expect(Contract.local).type.toBeCallableWith(Store, { version, members: ["all", "get"] })
  expect(Contract.local).type.not.toBeCallableWith(Store, { version, members: ["get"] })
  expect(Contract.local).type.not.toBeCallableWith(Store, { version, members: ["get", "all", "more"] })
})
test("a reference stands for its key", () => {
  expect<Plugin.IdentifiersOf<[typeof store, ReturnType<typeof store.range>]>>().type.toBe<Store>()
  expect(Plugin.define).type.toBeCallableWith({ id: "a", requires: [store.range("^1")], provides: [], build: Layer.effectDiscard(Store) })
  expect(Plugin.define).type.not.toBeCallableWith({ id: "a", requires: [], provides: [], build: Layer.effectDiscard(store) })
})
test("a registry with a contract holds its service, and proposals are typed by it", () => {
  expect(ContributionRegistry.make({ contract: store })).type.toBe<ReturnType<typeof ContributionRegistry.make<Store, Shape>>>()
  const registry = Effect.runSync(Effect.scoped(ContributionRegistry.make({ contract: store })))
  expect(Proposals.collect(registry, "get", "x", { timeout: 1 })).type.toBe<Effect.Effect<Proposals.Collected<number>, import("../../src/index.js").ProposalsFailed>>()
  expect(Proposals.collect).type.not.toBeCallableWith(registry, "get", 1, { timeout: 1 })
  expect(Proposals.collect).type.not.toBeCallableWith(registry, "get", "x", {})
})
