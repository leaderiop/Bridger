// The steps and the waits of a host, one at a time and in an order that the test names (BEH-BR-177, 178).
import { expect } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber, Layer, Scope } from "effect"
import * as core from "../src/index.js"
import { Plugin } from "../src/index.js"
import { held } from "./held.js"
import { A, B, C, D, broken, chain, diamond, failureOf, fork, holding, pass, service, settle, states } from "./support.js"
import { it } from "./watched.js"

it("BEH-BR-177: the scheduler is no part of the package", () => {
  expect(Object.keys(core).filter((name) => /schedul/i.test(name))).toEqual([])
})

it.effect("BEH-BR-034, 178: builds are held in the order in which they became ready, no more of them than have a place", () => Effect.gen(function* () {
  const { all, hold, host, pending, step } = yield* held({ concurrency: 2 })
  yield* hold
  for (const x of [service("a", A, []), service("b", B, [A]), service("c", C, []), service("d", D, [])]) yield* host.install(x)
  expect(yield* pending).toEqual(["build a", "build c"])
  expect(yield* step("build c")).toBe("build c")
  expect(states(yield* host.snapshot)).toEqual({ a: "starting", b: "waiting", c: "active", d: "starting" })
  expect(yield* all).toEqual(["build a", "build d", "build b"])
  expect(states(yield* host.awaitIdle())).toEqual({ a: "active", b: "active", c: "active", d: "active" })
}))

it.effect("BEH-BR-046, 178: a cascade stops one plugin for each step, and each wait of a provider is one of its own", () => Effect.gen(function* () {
  const log: Array<string> = [], { all, hold, host, pending, step } = yield* held()
  for (const x of chain(log)) yield* host.install(x)
  yield* host.awaitIdle()
  yield* hold
  const removing = yield* fork(host.remove("a"))
  expect(yield* pending).toEqual(["stop a", "stop b"])
  expect([yield* step(), yield* pending, log]).toEqual(["stop a", ["stop b", "a waits for b"], []])
  expect([yield* step(), yield* pending, log]).toEqual(["stop b", ["a waits for b"], ["b closed before a"]])
  expect(removing.pollUnsafe()).toBeUndefined()
  expect(yield* all).toEqual(["a waits for b"])
  expect(log).toEqual(["b closed before a", "a closed"])
  yield* Fiber.join(removing)
}))

it.effect("BEH-BR-074, 178: a stop that is overtaken before it has begun leaves one stop to step, not two", () => Effect.gen(function* () {
  const log: Array<string> = [], { all, hold, host, pending } = yield* held()
  yield* host.install(service("a", A, [], log))
  yield* host.awaitIdle()
  yield* hold
  const disabling = yield* fork(host.disable("a")), removing = yield* fork(host.remove("a"))
  expect(yield* pending).toEqual(["stop a"])
  expect(failureOf(yield* Fiber.join(disabling))).toMatchObject({ _tag: "Superseded" })
  expect(yield* all).toEqual(["stop a"])
  expect(log).toEqual(["a closed"])
  yield* Fiber.join(removing)
}))

it.effect("BEH-BR-072, 178: a call that meets a stop of the host waits as an item of its own, and decides again once that is stepped", () => Effect.gen(function* () {
  const { hold, host, pending, step } = yield* held()
  for (const x of chain()) yield* host.install(x)
  yield* host.awaitIdle()
  yield* hold
  const removing = yield* fork(host.remove("a"))
  // b stops for its provider; what is asked of b now has to wait for that.
  const enabling = yield* fork(host.enable("b"))
  expect(yield* pending).toEqual(["stop a", "stop b", "b waits for b"])
  yield* step("stop b")
  expect([yield* pending, enabling.pollUnsafe()]).toEqual([["stop a", "b waits for b"], undefined])
  yield* step("b waits for b")
  expect(enabling.pollUnsafe()).toBeDefined()
  yield* Fiber.interrupt(removing)
}))

it.effect("BEH-BR-049, 178: the fallback of a replace waits as an item for what becomes of the new definition", () => Effect.gen(function* () {
  const { all, hold, host, pending, step } = yield* held()
  yield* host.install(service("a", A, []))
  yield* host.awaitIdle()
  yield* hold
  const replacing = yield* fork(host.replace(broken("a"), "source", { onFailure: { rollback: service("a", A, []) } }))
  yield* step("stop a")
  expect(yield* pending).toEqual(["a waits for a", "build a"])
  yield* step("build a")
  // It has failed, and nobody has taken its place yet.
  expect([states(yield* host.snapshot), yield* pending]).toEqual([{ a: "failed" }, ["a waits for a"]])
  expect(yield* all).toEqual(["a waits for a", "build a"])
  expect(failureOf(yield* Fiber.join(replacing))).toMatchObject({ _tag: "ReplaceRolledBack" })
  expect(states(yield* host.snapshot)).toEqual({ a: "active" })
}))

it.effect("BEH-BR-125, 178: a parent that stops waits, as an item, for a child whose cleanup runs again", () => Effect.gen(function* () {
  const { all, hold, host, pending } = yield* held(), until = yield* Deferred.make<void>()
  let closing: Effect.Effect<void> = Effect.die("busy")
  yield* host.install(Plugin.define({ id: "app", requires: [], provides: [], build: Layer.effectDiscard(Effect.flatMap(Plugin.Runtime, (x) => x.install(service("kid", A, [], [], Effect.suspend(() => closing))))) }))
  yield* host.awaitIdle()
  yield* fork(host.disable("app/kid"))
  closing = Deferred.await(until)
  const cleaning = yield* fork(host.retryCleanup("app/kid"))
  yield* hold
  const disabling = yield* fork(host.disable("app"))
  expect(yield* all).toEqual(["stop app"])
  expect(yield* pending).toEqual(["app waits for app/kid"])
  yield* Deferred.succeed(until, undefined)
  expect(yield* all).toEqual(["app waits for app/kid"])
  yield* Fiber.join(cleaning)
  yield* Fiber.join(disabling)
  expect(states(yield* host.snapshot)).toEqual({ app: "disabled" })
}))

it.effect("BEH-BR-108, 178: a host whose scope ends goes on without steps", () => Effect.gen(function* () {
  const { hold, host, pending } = yield* held()
  yield* hold
  for (const x of diamond()) yield* host.install(x)
  // `it` fails when the host does not close.
  expect(yield* pending).toEqual(["build a"])
}))

// ---- the race of faults.test.ts, "a parked child whose removal has begun can only go, whenever the abort comes": there a count of turns has to hit the gap
/** A child whose restart gave up on a lease, and whose sub-scope has just been closed. */
const leaving = (log: Array<string>) => Effect.gen(function* () {
  let runtime!: Plugin.RuntimeShape
  const steps = yield* held({ drainTimeout: "5 seconds" }), { hold, host } = steps, scope = yield* Scope.make()
  yield* host.install(Plugin.define({ id: "app", requires: [], provides: [], build: Layer.effectDiscard(Effect.map(Plugin.Runtime, (x) => { runtime = x })) }))
  yield* host.awaitIdle()
  yield* (yield* Scope.provide(runtime.install(service("kid", A, [], log)), scope)).awaitActive()
  yield* holding(host, A, yield* Deferred.make<void>(), log)
  yield* settle
  const restarting = yield* fork(host.restart("app/kid", { drain: "1 second", onDrainTimeout: "park" }))
  yield* pass("1 second")
  expect(failureOf(yield* Fiber.join(restarting))).toMatchObject({ _tag: "DrainTimeout" })
  yield* hold
  const closing = yield* fork(Scope.close(scope, Exit.void))
  return { ...steps, closing }
})
it.effect("BEH-BR-074, 121: an abort between the removal of a parked child and the stop that it takes up is refused", () => Effect.gen(function* () {
  const log: Array<string> = [], { all, closing, host, pending } = yield* leaving(log)
  expect(yield* pending).toEqual(["app waits for app/kid", "app waits for app/kid"])
  expect(yield* Effect.flip(host.abort("app/kid"))).toMatchObject({ _tag: "Conflict", pending: "remove" })
  yield* all
  yield* pass("5 seconds")
  yield* all
  yield* Fiber.join(closing)
  expect(log).toEqual(["callback interrupted", "kid closed"])
  expect(states(yield* host.snapshot)).toEqual({ app: "active" })
}))
it.effect("BEH-BR-074, 121: an abort after the removal has taken the stop up is refused too", () => Effect.gen(function* () {
  const log: Array<string> = [], { all, closing, host, pending, step } = yield* leaving(log)
  yield* step("app waits for app/kid")
  expect(yield* pending).toContain("stop app/kid")
  expect(yield* Effect.flip(host.abort("app/kid"))).toMatchObject({ _tag: "Conflict", pending: "dependency-loss" })
  yield* all
  yield* pass("5 seconds")
  yield* all
  yield* Fiber.join(closing)
  expect(log).toEqual(["callback interrupted", "kid closed"])
}))
