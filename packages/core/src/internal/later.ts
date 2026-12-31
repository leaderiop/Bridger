import { Effect, type Duration, type Scope } from "effect"

/** Has `tell` look, and warn, once `after` has passed: in a fiber of its own, which ends with `scope` at the latest. With "never" nothing is told. `tell` finds out for itself whether there still is something to say. */
export const warnLater = (after: Duration.Input | "never", scope: Scope.Scope) => (tell: Effect.Effect<void>): Effect.Effect<void> =>
  after === "never" ? Effect.void : tell.pipe(Effect.delay(after), Effect.forkIn(scope), Effect.asVoid)
