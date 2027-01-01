// When a whole realm is idle (references/core BEH-BR-040), and where that is another question than for plugins that are named.
import { expect } from "@effect/vitest"
import { Deferred, Effect, Fiber } from "effect"
import { HostClosed, type Plugin, SettleTimeout, UnknownRealm } from "../src/index.js"
import { A, B, closable, errorOf, failureOf, fork, id, installed, pass, rising, service, settle, settledIn, states } from "./support.js"
import { it } from "./watched.js"

/** "a" of "default" provides `A`, and is up once `go` is done. "b" of the realm "tenant" needs that. */
const across = (a: Plugin.Any) => Effect.gen(function* () {
  const { host } = yield* closable(), tenant = yield* host.realms.open("tenant", { isolate: [B] })
  yield* host.install(a, { onFailure: "report" })
  yield* tenant.install(service("b", B, [A]), { onFailure: "report" })
  return { host, tenant }
})

it.effect("BEH-BR-040: a plugin of another realm does not hold a realm up, also not one that is about to bring what a plugin here waits for; that plugin by its name waits", () => Effect.gen(function* () {
  const go = yield* Deferred.make<void>(), { host, tenant } = yield* across(rising("a", A, Deferred.await(go)))
  expect((yield* tenant.awaitIdle({ timeout: 0 })).plugins).toMatchObject([{ id: "b", state: "waiting" }])
  const named = yield* fork(tenant.awaitIdle({ plugins: ["b"] })), every = yield* fork(host.awaitIdle({ everyRealm: true }))
  expect([named.pollUnsafe(), every.pollUnsafe()]).toEqual([undefined, undefined])
  expect(yield* errorOf(tenant.awaitIdle({ plugins: ["b"], timeout: 0 }))).toEqual(new SettleTimeout({ ids: [{ id: "b", realm: "tenant" }] }))
  yield* Deferred.succeed(go, undefined)
  expect(yield* yield* Fiber.join(named)).toMatchObject({ plugins: [{ state: "active" }] })
  expect(states(yield* yield* Fiber.join(every))).toEqual({ a: "active", b: "active" })
}))

it.effect("BEH-BR-040: so a provider of another realm that restarts again and again cannot keep a realm from being idle", () => Effect.gen(function* () {
  const { host, tenant } = yield* across(rising("a", A, Effect.sleep("1 second")))
  const restarting = yield* Effect.forkChild(Effect.forever(host.plugin("a").restart({ onFailure: "report" })))
  yield* settle
  const whole = yield* fork(tenant.awaitIdle()), named = yield* fork(tenant.awaitIdle({ plugins: ["b"] }))
  for (let i = 0; i < 20; i++) yield* pass("1 second")
  expect([whole.pollUnsafe() === undefined, named.pollUnsafe() === undefined]).toEqual([false, true])
  yield* Fiber.interrupt(restarting)
  yield* pass("2 seconds")
  expect(yield* yield* Fiber.join(named)).toMatchObject({ plugins: [{ state: "active" }] })
}))

it.effect("BEH-BR-040, 046: a cleanup that runs again leaves the plugin `failed`, and the host idle", () => Effect.gen(function* () {
  const again = yield* Deferred.make<void>()
  let runs = 0
  const leaks = service("a", A, [], [], Effect.suspend(() => ++runs === 1 ? Effect.die("stuck") : Deferred.await(again)))
  const { host } = yield* installed([leaks])
  yield* Effect.exit(host.plugin("a").restart())
  expect(states(yield* host.awaitIdle())).toEqual({ a: "failed" })
  const cleaning = yield* fork(host.plugin("a").retryCleanup())
  expect([cleaning.pollUnsafe(), runs]).toEqual([undefined, 2])
  expect(states(yield* host.awaitIdle({ timeout: 0 }))).toEqual({ a: "failed" })
  expect(states(yield* host.awaitIdle({ plugins: ["a"], timeout: 0 }))).toEqual({ a: "failed" })
  yield* Deferred.succeed(again, undefined)
  yield* Fiber.join(cleaning)
}))

it.effect("BEH-BR-040: it also waits for what is installed during the wait, and gives a snapshot in which nothing moves", () => Effect.gen(function* () {
  const { host } = yield* closable(), first = yield* Deferred.make<void>(), second = yield* Deferred.make<void>()
  yield* host.install(rising("a", A, Deferred.await(first)), { onFailure: "report" })
  const idle = yield* fork(host.awaitIdle())
  yield* host.install(rising("b", B, Deferred.await(second)), { onFailure: "report" })
  yield* Deferred.succeed(first, undefined)
  yield* settle
  expect(idle.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(second, undefined)
  expect(states(yield* yield* Fiber.join(idle))).toEqual({ a: "active", b: "active" })
}))

it.effect("BEH-BR-040, 088: whoever holds a plugin may not ask for a whole realm, also not for another one; it may name what does not wait for that", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, [])]), tenant = yield* host.realms.open("tenant", { isolate: [B] })
  yield* tenant.install(service("b", B, []))
  const asks = host.use(A, () => Effect.all([errorOf(tenant.awaitIdle()), errorOf(host.awaitIdle({ everyRealm: true })), settledIn(tenant, ["b"])]))
  expect(yield* asks).toMatchObject([{ _tag: "WouldDeadlock", ...id("a") }, { _tag: "WouldDeadlock", ...id("a") }, [{ id: "b", state: "active" }]])
}))

/** Its stop takes three seconds, and something builds beside it. */
const closingSlowly = Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, [], [], Effect.sleep("3 seconds"))])
  yield* host.install(rising("slow", B, Effect.never), { onFailure: "report" })
  return host
})
it.effect("BEH-BR-109: a wait for a whole realm ends when the host begins to close, and not once that is over", () => Effect.gen(function* () {
  const host = yield* closingSlowly, idle = yield* fork(host.awaitIdle()), closing = yield* fork(host.shutdown())
  expect(idle.pollUnsafe()).toBeDefined()
  expect(failureOf(yield* Fiber.join(idle))).toEqual(new HostClosed())
  yield* pass("3 seconds")
  yield* Fiber.join(closing)
}))
it.effect("BEH-BR-109: it says that the host closes, and not that the time is up, when its limit passes during the close", () => Effect.gen(function* () {
  const host = yield* closingSlowly, idle = yield* fork(host.awaitIdle({ timeout: "1 second" })), closing = yield* fork(host.shutdown())
  yield* pass("3 seconds")
  expect(failureOf(yield* Fiber.join(idle))).toEqual(new HostClosed())
  yield* Fiber.join(closing)
}))

it.effect("BEH-BR-040, 335: an empty realm is idle; one that is retired is idle once its last plugin has gone, and then there is no such realm", () => Effect.gen(function* () {
  const { host } = yield* closable(), tenant = yield* host.realms.open("tenant", { isolate: [A] }), go = yield* Deferred.make<void>()
  expect(yield* tenant.awaitIdle({ timeout: 0 })).toMatchObject({ plugins: [] })
  yield* tenant.install(service("a", A, [], [], Deferred.await(go)))
  const retiring = yield* fork(tenant.retire()), idle = yield* fork(tenant.awaitIdle())
  expect(idle.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(go, undefined)
  expect(yield* yield* Fiber.join(idle)).toMatchObject({ state: "retiring", plugins: [] })
  yield* Fiber.join(retiring)
  expect(yield* errorOf(tenant.awaitIdle())).toEqual(new UnknownRealm({ id: "tenant" }))
}))
