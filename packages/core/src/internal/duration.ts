import { Duration, Option } from "effect"

/** An infinite duration is refused too: "forever" must be stated as the keyword (BEH-BR-011). Takes `unknown`: untyped callers reach it. */
export const isPositiveFinite = (input: unknown): boolean =>
  Option.exists(Duration.fromInput(input as Duration.Input), (d) => Duration.isPositive(d) && Duration.isFinite(d))

/** A limit as a duration: "forever" is one that never comes. */
export const limitOf = (limit: Duration.Input | "forever"): Duration.Duration => limit === "forever" ? Duration.infinity : Duration.fromInputUnsafe(limit)
