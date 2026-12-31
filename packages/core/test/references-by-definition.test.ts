// What a call can name a plugin by, what it can wait for, and how its errors go together (references/core BEH-BR-013, 040, 157; ADR-BR-008).
import { expect } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber, Layer } from "effect"
import { isDefinitionError, isRefusal, NextConfig, Plugin, ReasonRequired } from "../src/index.js"
import { A, B, C, D, errorOf, fork, id, installed, logged, pass, service, states } from "./support.js"
import { it } from "./watched.js"

it.effect("BEH-BR-013: a definition stands for the plugin of its id, wherever one is named", () => Effect.gen(function* () {
  const a = service("a", A, []), { host } = yield* installed([a]), tenant = yield* host.defineRealm("tenant", { isolate: [A] })
  yield* tenant.install(a)
  yield* host.requireActive([a])
  yield* host.restart(a)
  yield* tenant.disable(a)
  yield* host.awaitIdle({ everyRealm: true })
  expect([(yield* host.inspect(a)).state, (yield* tenant.inspect(a)).state]).toEqual(["active", "disabled"])
  yield* host.remove(a)
  expect((yield* host.snapshot).plugins.map(({ id, realm }) => [id, realm])).toEqual([["a", "tenant"]])
}))

it.effect("BEH-BR-040: with `dependents` it is up only when all that needs it is, but for what somebody turned off", () => Effect.gen(function* () {
  let gate: Effect.Effect<void> = Effect.void
  const b = Plugin.fromLayer({ id: "b", requires: [A], provides: [B], build: Layer.effect(B, Effect.suspend(() => Effect.as(gate, "b"))) })
  const { host } = yield* installed([service("a", A, []), b, service("c", C, [B]), service("off", D, [A])]), open = yield* Deferred.make<void>()
  yield* host.disable("off")
  gate = Deferred.await(open)
  const a = yield* host.replace(service("a", A, []), { config: NextConfig.current })
  // Without it the others are waited for all the same, but for no longer than the call may take, and none of them fails it.
  const alone = yield* fork(a.requireActive({ timeout: "500 millis" }))
  yield* pass("499 millis")
  expect(alone.pollUnsafe()).toBeUndefined()
  yield* pass("1 millis")
  expect(yield* Fiber.join(alone)).toEqual(Exit.void)
  const all = yield* Effect.forEach([a.requireActive({ dependents: true }), host.requireActive(["a", "b"], { dependents: true })], (call) => fork(call))
  expect(all.map((call) => call.pollUnsafe())).toEqual([undefined, undefined])
  const late = yield* fork(errorOf(a.requireActive({ dependents: true, timeout: "1 second" })))
  yield* pass("1 second")
  // Each is told once.
  expect(yield* Effect.flatten(Fiber.join(late))).toMatchObject({ _tag: "NotActive", plugins: [{ ...id("b"), state: "starting" }, { ...id("c"), state: "waiting" }] })
  yield* Deferred.succeed(open, undefined)
  for (const call of all) expect(yield* Fiber.join(call)).toEqual(Exit.void)
  expect(states(yield* host.snapshot)).toEqual({ a: "active", b: "active", c: "active", off: "disabled" })
}))

it.effect("ADR-BR-008: the errors of a call go together in groups that can be asked for", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, [])]), refused = new ReasonRequired({ operation: "remove" })
  const kindOf = (error: unknown) => isDefinitionError(error) ? `definition: ${error._tag}` : isRefusal(error) ? `refusal: ${error._tag}` : "other"
  const calls: ReadonlyArray<Effect.Effect<unknown, unknown>> = [host.install(service("a", A, [])), host.replace(service("a", A, [A]), { config: NextConfig.source }), host.remove("b"), Effect.fail(refused), Effect.fail("text")]
  expect(yield* Effect.forEach(calls, (call) => Effect.map(Effect.flip(call), kindOf)))
    .toEqual(["definition: DuplicatePlugin", "definition: InvalidDefinition", "other", "refusal: ReasonRequired", "other"])
}))

it.effect("BEH-BR-155: a list that has nothing in common with the last one of its scope says so, as it may be another list", () => Effect.gen(function* () {
  const { layer, lines } = logged(), told = () => lines.filter((line) => line.includes("nothing in common")).length
  yield* Effect.gen(function* () {
    const { host } = yield* installed([]), a = { plugin: service("a", A, []) }, b = { plugin: service("b", B, []) }, c = { plugin: service("c", C, []) }
    yield* host.reconcile([a, b])
    // Some went, or all of them.
    yield* host.reconcile([b, c])
    yield* host.reconcile([])
    expect(lines.filter((line) => line.includes("an empty list for realm default"))).toHaveLength(1)
    yield* host.reconcile([a])
    expect(told()).toBe(0)
    yield* host.reconcile([b], { scope: "other" })
    yield* host.reconcile([c], { scope: "other" })
    expect(told()).toBe(0)
    yield* host.reconcile([b])
    expect(told()).toBe(1)
  }).pipe(Effect.provide(layer))
}))
