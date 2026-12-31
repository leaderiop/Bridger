import { Context, Effect } from "effect"
import { expect } from "vitest"
import { Bridger, Plugin } from "../src/index.js"
import { it } from "./watched.js"

class A extends Context.Service<A, { readonly name: string }>()("test/A") {}
class B extends Context.Service<B, { readonly name: string }>()("test/B") {}
const nameOf = <I>(host: Bridger.Host, key: Context.Key<I, { readonly name: string }>) => Effect.match(host.use(key, ({ name }) => Effect.succeed(name)), { onSuccess: (name) => name, onFailure: ({ _tag }) => _tag })

// Providers are found by an index, which has to follow each way in which a plugin comes, changes and goes.
it.effect("finds a provider after a replace by a definition that provides something else, and after a removal", () => Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  const realm = yield* host.realms.open("acme", { isolate: [A] })
  yield* host.install(Plugin.define({ id: "x", provides: { a: A } }, () => Effect.succeed({ a: { name: "default" } })))
  yield* realm.install(Plugin.define({ id: "x", provides: { a: A } }, () => Effect.succeed({ a: { name: "acme" } })))
  yield* host.awaitIdle({ everyRealm: true })
  expect([yield* nameOf(host, A), yield* Effect.orDie(realm.use(A, ({ name }) => Effect.succeed(name)))]).toEqual(["default", "acme"])

  yield* host.plugin("x").replace(Plugin.define({ id: "x", provides: { b: B } }, () => Effect.succeed({ b: { name: "new" } })))
  yield* host.awaitIdle({ everyRealm: true })
  expect([yield* nameOf(host, A), yield* nameOf(host, B)]).toEqual(["ServiceUnavailable", "new"])
  const { availableServiceIds, realms } = yield* host.snapshot
  expect(availableServiceIds).toContain("test/B")
  expect(realms.find(({ id }) => id === "acme")?.availableServiceIds).toEqual(expect.arrayContaining(["test/A", "test/B"]))
  // The service that it gave up is free for another.
  yield* host.install(Plugin.define({ id: "y", provides: { a: A } }, () => Effect.succeed({ a: { name: "y" } })))
  yield* host.plugin("x").remove()
  yield* host.awaitIdle({ everyRealm: true })
  expect([yield* nameOf(host, A), yield* nameOf(host, B)]).toEqual(["y", "ServiceUnavailable"])
})))
