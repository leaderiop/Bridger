// What R11 lacks, as an author can write it outside: one call, stepped to its end. A proposal for `SteppedHost.run`.
import type { SteppedHost } from "@bridger/core/testing"
import { Effect, Fiber } from "effect"

/** Runs a call that waits, steps the host until it has ended, and dies with what holds it up when steps are not enough. */
export const run = <A, E, R>(host: SteppedHost, call: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> => Effect.gen(function* () {
  const fiber = yield* Effect.forkChild(call)
  const { plugins } = yield* host.runUntilIdle
  if (fiber.pollUnsafe()) return yield* Fiber.join(fiber)
  const pending = (yield* host.pending).map((x) => `${x.waiter ? `${x.waiter.id} waits for ` : `${x.kind} `}${x.plugin.id}`)
  return yield* Effect.die(new Error(`the call waits for the clock or for a lease; pending: ${pending.join(", ") || "nothing"}; plugins: ${plugins.map((x) => `${x.id} ${x.state}`).join(", ")}`))
})
