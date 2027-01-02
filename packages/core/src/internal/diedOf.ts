// What is left to say to one who was interrupted while it waited for work in another fiber (references/core BEH-BR-084).
import { Cause, Effect, Exit } from "effect"

/** Dies with the defects of work that has ended, as if the work had run in the fiber of whoever waits. */
export const diedOf = (exit: Exit.Exit<unknown, unknown>): Effect.Effect<void> => {
  const defects = Exit.isFailure(exit) ? exit.cause.reasons.filter(Cause.isDieReason) : []
  return defects.length > 0 ? Effect.failCause(Cause.fromReasons(defects)) : Effect.void
}
