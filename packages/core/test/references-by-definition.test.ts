// What a call can name a plugin by, what it can wait for, and how its errors go together (references/core BEH-BR-013, 040, 157; ADR-BR-008).
import { expect } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber, Layer } from "effect"
import { isDefinitionError, isRefusal, NextConfig, Plugin, ReasonRequired, UnknownPlugin } from "../src/index.js"
import { A, B, C, D, errorOf, fork, id, installed, pass, service, states } from "./support.js"
import { it } from "./watched.js"

it.effect("BEH-BR-013: a definition stands for the plugin of its id, wherever one is named", () => Effect.gen(function* () {
  const a = service("a", A, []), { host } = yield* installed([a]), tenant = yield* host.realms.open("tenant", { isolate: [A] })
  yield* tenant.install(a)
  yield* host.requireActive([a])
  yield* host.plugin(a).restart()
  yield* tenant.plugin(a).disable()
  yield* host.awaitIdle({ everyRealm: true })
  expect([(yield* host.plugin(a).inspect).state, (yield* tenant.plugin(a).inspect).state]).toEqual(["active", "disabled"])
  yield* host.plugin(a).remove()
  expect((yield* host.snapshot).plugins.map(({ id, realm }) => [id, realm])).toEqual([["a", "tenant"]])
}))

it.effect("BEH-BR-013: `plugin` with a name is whatever has it at each call, and with a handle that installation alone", () => Effect.gen(function* () {
  const { host } = yield* installed([]), named = host.plugin("a"), gone = new UnknownPlugin(id("a"))
  expect(yield* named.state).toBe("uninstalled")
  expect(yield* errorOf(named.restart())).toEqual(gone)
  const first = yield* host.install(service("a", A, [])), kept = host.plugin(first)
  yield* host.requireActive([named, kept])
  yield* named.remove()
  yield* host.install(service("a", B, []))
  yield* host.awaitIdle()
  expect([yield* named.state, yield* kept.state, yield* first.state]).toEqual(["active", "uninstalled", "uninstalled"])
  expect((yield* named.inspect).provides).toEqual([B.key])
  for (const handle of [kept, first]) expect(yield* errorOf(handle.remove())).toEqual(gone)
  expect(states(yield* host.snapshot)).toEqual({ a: "active" })
}))

it.effect("BEH-BR-013, 060: a plugin is not replaced by one with another id", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, [])])
  expect(yield* errorOf(host.plugin("a").replace(service("b", B, []), { config: NextConfig.source }))).toMatchObject({ _tag: "InvalidDefinition", id: "b", reason: "it is to replace plugin a, and has another id" })
  expect(states(yield* host.snapshot)).toEqual({ a: "active" })
}))

it.effect("BEH-BR-040: with `dependents` it is up only when all that needs it is, but for what somebody turned off", () => Effect.gen(function* () {
  let gate: Effect.Effect<void> = Effect.void
  const b = Plugin.fromLayer({ id: "b", requires: [A], provides: [B] }, () => Layer.effect(B, Effect.suspend(() => Effect.as(gate, "b"))))
  const { host } = yield* installed([service("a", A, []), b, service("c", C, [B]), service("off", D, [A])]), open = yield* Deferred.make<void>()
  yield* host.plugin("off").disable()
  gate = Deferred.await(open)
  const a = yield* host.plugin("a").replace(service("a", A, []), { config: NextConfig.current, onFailure: "report" })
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
  const calls: ReadonlyArray<Effect.Effect<unknown, unknown>> = [host.install(service("a", A, [])), host.plugin("a").replace(service("a", A, [A]), { config: NextConfig.source }), host.plugin("b").remove(), Effect.fail(refused), Effect.fail("text")]
  expect(yield* Effect.forEach(calls, (call) => Effect.map(Effect.flip(call), kindOf)))
    .toEqual(["definition: DuplicatePlugin", "definition: InvalidDefinition", "other", "refusal: ReasonRequired", "other"])
}))
