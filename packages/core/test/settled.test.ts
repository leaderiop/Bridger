// What became of chosen plugins, once they have come to rest (references/core BEH-BR-040).
import { expect } from "@effect/vitest"
import { type Context, Deferred, Effect, Fiber, Layer } from "effect"
import { Bridger, HostClosed, Plugin, SettleTimeout, type SettledPlugin } from "../src/index.js"
import { A, B, broken, C, closable, D, errorOf, failureOf, fork, id, installed, pass, service, settle } from "./support.js"
import { it } from "./watched.js"

const shown = (plugins: ReadonlyArray<SettledPlugin>) => plugins.map((p) => `${p.id} ${p.state}`)
/** Provides `key` once `until` is done. */
const slow = <I>(name: string, key: Context.Key<I, string>, until: Deferred.Deferred<void>, requires: Plugin.Keys = []) => {
  const { build, ...rest } = service(name, key, requires)
  return { ...rest, build: Layer.merge(build, Layer.effectDiscard(Deferred.await(until))) }
}
const deadlock = (name: string) => ({ _tag: "WouldDeadlock", ...id(name) })

it.effect("BEH-BR-040: after a list it says what became of each plugin, and why; it waits for no other", () => Effect.gen(function* () {
  const { host } = yield* closable(), never = yield* Deferred.make<void>()
  yield* host.install(slow("other", B, never))
  yield* host.reconcile([{ plugin: service("a", A, []) }, { plugin: broken("bad", "disk on fire") }, { plugin: service("waits", C, [D]) }, { plugin: service("off", D, []), disabled: true }])
  const settled = yield* host.awaitSettled({ scope: "default" })
  expect(shown(settled)).toEqual(["a active", "bad failed", "off disabled", "waits waiting"])
  expect(settled).toMatchObject([{}, { failure: { message: "disk on fire" } }, {}, { missingServiceIds: [D.key] }])
  expect(shown(yield* host.awaitSettled(["off", "nobody", "a"]))).toEqual(["off disabled", "nobody uninstalled", "a active"])
  expect(shown(yield* host.awaitSettled({ scope: "none" }))).toEqual([])
}))

it.effect("BEH-BR-040: a plugin that waits for one that is on its way has not settled, however far; it has once one of its services will not come", () => Effect.gen(function* () {
  const { host } = yield* closable(), until = yield* Deferred.make<void>()
  yield* host.install(slow("a", A, until))
  yield* host.install(service("b", B, [A]))
  yield* host.install(service("c", C, [A, B]))
  // For the D that nobody provides it stays, whatever becomes of a.
  yield* host.install(Plugin.define({ id: "stays", requires: [A, D], provides: [], build: Layer.empty }))
  const waiting = yield* fork(host.awaitSettled(["c"]))
  expect(waiting.pollUnsafe()).toBeUndefined()
  expect(shown(yield* host.awaitSettled(["stays"]))).toEqual(["stays waiting"])
  yield* Deferred.succeed(until, undefined)
  expect(shown(yield* yield* Fiber.join(waiting))).toEqual(["c active"])
}))

it.effect("BEH-BR-040: a provider that fails settles those that wait for it", () => Effect.gen(function* () {
  const { host } = yield* closable(), until = yield* Deferred.make<void>()
  const failing = { ...broken("a"), provides: [A], build: Layer.effect(A, Effect.andThen(Deferred.await(until), Effect.fail("no"))) }
  yield* host.install(failing)
  yield* host.install(service("b", B, [A]))
  const waiting = yield* fork(host.awaitSettled(["b"]))
  expect(waiting.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(until, undefined)
  expect(shown(yield* yield* Fiber.join(waiting))).toEqual(["b waiting"])
  yield* host.replace(service("a", A, []), "source")
  expect(shown(yield* host.awaitSettled(["a", "b"]))).toEqual(["a active", "b active"])
}))

it.effect("BEH-BR-040: a service that a replacement in flight will bring counts as on its way", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, []), service("c", C, [B])]), until = yield* Deferred.make<void>()
  yield* Effect.forkChild(host.use(A, () => Deferred.await(until)))
  yield* settle
  const replacing = yield* fork(host.replace(service("a", B, []), "source")), waiting = yield* fork(host.awaitSettled(["c"]))
  expect(waiting.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(until, undefined)
  expect(shown(yield* yield* Fiber.join(waiting))).toEqual(["c active"])
  yield* Fiber.join(replacing)
}))

it.effect("BEH-BR-040: the members of a group are told with it, as it counts as up only with them", () => Effect.gen(function* () {
  const { host } = yield* closable()
  yield* host.reconcile([{ plugin: Plugin.group("suite", [service("one", A, []), Plugin.group("inner", [broken("two")])]) }])
  expect(shown(yield* host.awaitSettled({ scope: "default" }))).toEqual(["suite active", "suite/one active", "suite/inner active", "suite/inner/two failed"])
}))

it.effect("BEH-BR-040, 074: a stop that runs is waited for, a parked one is not; one that goes meanwhile is told to be gone", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, []), service("b", B, [A])]), until = yield* Deferred.make<void>()
  yield* Effect.forkChild(host.use(A, () => Deferred.await(until)))
  yield* settle
  yield* fork(host.remove("a", { drain: "1 second", onDrainTimeout: "park" }))
  const waiting = yield* fork(host.awaitSettled(["a", "b"]))
  expect(waiting.pollUnsafe()).toBeUndefined()
  yield* pass("1 second")
  const parked = yield* yield* Fiber.join(waiting)
  expect(shown(parked)).toEqual(["a stopping", "b waiting"])
  expect(parked[0]).toMatchObject({ parked: true })
  const removing = yield* fork(host.remove("a")), gone = yield* fork(host.awaitSettled(["a", "b"]))
  expect(gone.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(until, undefined)
  yield* Fiber.join(removing)
  expect(shown(yield* yield* Fiber.join(gone))).toEqual(["a uninstalled", "b waiting"])
}))

it.effect("BEH-BR-040: it ends with its limit, naming what has not settled, and with the host", () => Effect.gen(function* () {
  const { host } = yield* closable({ buildTimeout: "1 minute" }), never = yield* Deferred.make<void>()
  for (const x of [slow("a", A, never), service("b", B, [A]), service("c", C, [])]) yield* host.install(x)
  const limited = yield* fork(host.awaitSettled(["c", "b", "a"], { timeout: "1 second" })), open = yield* fork(host.awaitSettled(["a"]))
  yield* pass("1 second")
  expect(failureOf(yield* Fiber.join(limited))).toEqual(new SettleTimeout({ ids: [id("b"), id("a")] }))
  yield* fork(host.shutdown())
  expect(failureOf(yield* Fiber.join(open))).toEqual(new HostClosed())
  expect(yield* errorOf(host.awaitSettled(["c"]))).toEqual(new HostClosed())
  yield* pass("1 minute")
}))

it.effect("BEH-BR-040, 088: refused when it could end only after its caller, at once or from when that comes about", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, []), service("user", B, [A])]), seen: Array<unknown> = []
  const app = Plugin.define({ id: "app", requires: [Bridger.Host], provides: [D], build: Layer.effect(D, Effect.gen(function* () {
    const inside = yield* Bridger.Host
    for (const target of [["app"], ["needs"], ["a", "needs"], { scope: "mine" }]) seen.push(yield* errorOf(inside.awaitSettled(target)))
    seen.push(shown(yield* Effect.orDie(inside.awaitSettled(["a", "nobody"]))))
    return "app"
  })) })
  yield* host.install(service("needs", C, [D]))
  yield* host.reconcile([{ plugin: app }], { scope: "mine" })
  expect(shown(yield* host.awaitSettled(["app", "needs"]))).toEqual(["app active", "needs active"])
  expect(seen).toMatchObject([deadlock("app"), deadlock("needs"), deadlock("needs"), deadlock("app"), ["a active", "nobody uninstalled"]])
  // What a lease holds up, the holder cannot wait for.
  const holder = yield* fork(host.use(A, () => Effect.andThen(Effect.sleep("1 second"), host.awaitSettled(["user"]))))
  yield* fork(host.restart("a", { drain: "forever" }))
  yield* pass("1 second")
  expect(failureOf(yield* Fiber.join(holder))).toMatchObject(deadlock("user"))
}))

it.effect("BEH-BR-040, 124: a build that waits gives its place back", () => Effect.gen(function* () {
  const { host } = yield* closable({ concurrency: 1 })
  yield* host.install(Plugin.define({ id: "loader", requires: [Bridger.Host], provides: [], build: Layer.effectDiscard(Effect.gen(function* () {
    const inside = yield* Bridger.Host
    yield* inside.install(service("a", A, []))
    expect(shown(yield* inside.awaitSettled(["a"]))).toEqual(["a active"])
  })) }))
  expect(shown(yield* host.awaitSettled(["loader"]))).toEqual(["loader active"])
}))

it.effect("BEH-BR-040: a realm tells of its own plugins, and a scope is that of the realm", () => Effect.gen(function* () {
  const { host } = yield* closable(), acme = yield* host.defineRealm("acme", { isolate: [A] })
  yield* host.reconcile([{ plugin: service("a", A, []) }])
  yield* acme.reconcile([{ plugin: broken("p") }])
  expect(yield* acme.awaitSettled({ scope: "default" })).toMatchObject([{ id: "p", realm: "acme", state: "failed" }])
  expect(shown(yield* acme.awaitSettled(["a"]))).toEqual(["a uninstalled"])
  expect(shown(yield* host.awaitSettled({ scope: "default" }))).toEqual(["a active"])
  expect(shown(yield* host.awaitSettled([{ id: "p", realm: "acme" }]))).toEqual(["p failed"])
}))
