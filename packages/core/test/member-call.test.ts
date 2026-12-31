// One call of a member of a contribution, without a service in front of it (references/core BEH-BR-168).
import { expect } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber, Result, Scope, Stream } from "effect"
import { ContributionRegistry } from "../src/index.js"
import { memberCalls } from "../src/internal/memberCall.js"
import { failureOf, fork, logged, pass, settle, untyped } from "./support.js"
import { it } from "./watched.js"

/** A member may need anything, which its caller has; those of these tests need nothing. */
const alone = <A, E>(work: Effect.Effect<A, E, unknown>) => untyped<Effect.Effect<A, E>>(work)
const made = Effect.gen(function* () {
  const registry = yield* ContributionRegistry.make<string>({ name: "parts", drainTimeout: "1 second" }), leaves = yield* Scope.make()
  yield* Scope.provide(registry.add("a", "value"), leaves)
  const { effect, stream } = memberCalls(registry, { service: "shop", contribution: (id) => `part ${id}`, endless: (id, member) => `${id} asks ${member} for ever` })
  const calls = { effect: (...args: Parameters<typeof effect>) => alone(effect(...args)), list: (...args: Parameters<typeof stream>) => alone(Stream.runCollect(Stream.unwrap(stream(...args)))) }
  return { a: { id: "a" }, calls, leave: Scope.close(leaves, Exit.void) }
})
const gone = { _tag: "ContributionUnavailable", id: "a" }

it.effect("BEH-BR-168: the outcome of a member is a value, so that an error of the registry is no answer", () => Effect.gen(function* () {
  const { a, calls, leave } = yield* made
  expect(yield* calls.effect(a, "of", (value) => Effect.succeed(value))).toEqual(Result.succeed("value"))
  expect(yield* calls.effect(a, "of", () => Effect.fail("refused"))).toEqual(Result.fail("refused"))
  expect(yield* calls.list(a, "list", (value) => Stream.make(value, value))).toEqual(["value", "value"])
  yield* leave
  expect(failureOf(yield* Effect.exit(calls.effect(a, "of", () => Effect.void)))).toMatchObject(gone)
  expect(failureOf(yield* Effect.exit(calls.list(a, "list", () => Stream.empty)))).toMatchObject(gone)
}))

it.effect("BEH-BR-168: a contribution is held until its member has ended, a stream too, and one that takes too long is taken back", () => Effect.gen(function* () {
  const read = yield* made, open = yield* Deferred.make<void>()
  const reading = yield* fork(read.calls.list(read.a, "list", () => Stream.fromEffect(Effect.as(Deferred.await(open), 1)))), closing = yield* fork(read.leave)
  yield* settle
  expect(closing.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(open, undefined)
  expect(yield* Fiber.join(reading)).toEqual(Exit.succeed([1]))
  yield* Fiber.join(closing)
  const { a, calls, leave } = yield* made, hanging = yield* fork(calls.effect(a, "of", () => Effect.never)), leaving = yield* fork(leave)
  yield* settle
  expect(leaving.pollUnsafe()).toBeUndefined()
  yield* pass("1 second")
  expect(failureOf(yield* Fiber.join(hanging))).toMatchObject({ _tag: "LeaseRevoked" })
  yield* Fiber.join(leaving)
}))

it.effect("BEH-BR-168: what is no Effect or no Stream, throws or never ends is a defect that names the member, and is told once", () => {
  const { layer, lines } = logged()
  return Effect.gen(function* () {
    const { a, calls } = yield* made, both = (make: () => unknown) => [calls.effect(a, "of", make), calls.list(a, "of", make)]
    const effect: Effect.Effect<unknown, unknown> = Effect.suspend(() => calls.effect(a, "of", () => effect)), stream: Effect.Effect<unknown, unknown> = Effect.suspend(() => calls.list(a, "of", () => Stream.fromEffect(stream)))
    const cases = [
      [both(() => 1), "shop: of of a returned no "], [both(() => { throw new Error("thrown") }), "thrown"],
      [[effect, stream], "shop: a asks of for ever"]
    ] as const
    for (const [works, message] of cases) for (const work of works) {
      expect(String(yield* Effect.exit(work))).toContain(message)
      expect(lines.splice(0)).toEqual([expect.stringContaining(`Warn Bridger: part a failed in of: ${message}`)])
    }
  }).pipe(Effect.provide(layer))
})
