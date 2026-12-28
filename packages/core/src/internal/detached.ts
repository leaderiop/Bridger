import { Effect, Fiber, type Exit } from "effect"

/** How the application's own code ends. An interruption reaches it, and does not wait for it: it may not let itself be interrupted. */
export const detached = <A, E>(code: () => Effect.Effect<A, E>): Effect.Effect<Exit.Exit<A, E>> => Effect.uninterruptibleMask((restore) =>
  Effect.flatMap(Effect.forkDetach(Effect.suspend(code)), (fiber) => Effect.ensuring(restore(Fiber.await(fiber)), Effect.sync(() => { fiber.interruptUnsafe() }))))
