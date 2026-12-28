// What becomes of a step of the host that dies (BEH-BR-107 and BEH-BR-116).
import { Cause, Effect } from "effect"

/** The log may be what is broken: that must not keep anybody from going on. */
const logDeath = (cause: Cause.Cause<unknown>) => Effect.ignoreCause(Effect.logError("Bridger: a step of the host died", cause))
/** For a step that nobody joins: what kills it is a fault of the host, which would otherwise be seen by nobody (BEH-BR-116). */
export const onItsOwn = <A, E>(step: Effect.Effect<A, E>) => Effect.tapCauseIf(step, Cause.hasDies, logDeath)
/** A step that others wait for: when it dies, `rescue` does what they still need. */
export const rescued = <R>(step: Effect.Effect<void, never, R>, rescue: Effect.Effect<void, never, R>): Effect.Effect<void, never, R> => Effect.catchCause(step, (cause) => Cause.hasDies(cause) ? Effect.andThen(logDeath(cause), rescue) : Effect.failCause(cause))
