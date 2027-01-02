// What the compiler says of realms that come and go (references/core behaviour 33).
import { Effect, type Scope } from "effect"
import { expect, test } from "tstyche"
import { type Bridger, type FamilyMemberUnavailable, type FamilyEvictionError, Realm, type UseError, type UnknownRealm } from "../../src/index.js"
import { A } from "../support.js"

declare const host: Bridger.Host
const context = { actor: { id: "svc", kind: "service" } } as const

test("a family knows its keys, and a call the services that it asked for and how it fails", () => {
  const made = Realm.family<"north" | "south">(host, { id: "shop", realm: (key) => { expect(key).type.toBe<"north" | "south">(); return { isolate: [A] } }, plugins: () => [], context })
  expect(made).type.toBe<Effect.Effect<Realm.RealmFamily<"north" | "south">, never, Scope.Scope>>()
  Effect.map(made, (shop) => {
    expect(shop.use("north", { a: A }, ({ a }) => Effect.succeed(a))).type.toBe<Effect.Effect<string, UseError | UnknownRealm | FamilyMemberUnavailable>>()
    expect(shop.use).type.not.toBeCallableWith("west", { a: A }, () => Effect.void)
    expect(shop.evict("north")).type.toBe<Effect.Effect<void, FamilyEvictionError>>()
    // Somebody answers for it.
    expect(shop.reset).type.not.toBeCallableWith("north")
  })
})

test("a member cannot provide what it does not isolate, and every change has a context", () => {
  expect(Realm.family).type.not.toBeCallableWith(host, { id: "shop", realm: () => ({ isolate: [A], provideNonIsolated: "allow" as const }), plugins: () => [], context })
  expect(Realm.family).type.not.toBeCallableWith(host, { id: "shop", realm: () => ({ isolate: [A] }), plugins: () => [] })
  expect(Realm.ephemeral).type.not.toBeCallableWith(host, { realm: { isolate: [A] }, plugins: [] })
})
