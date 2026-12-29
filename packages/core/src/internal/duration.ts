import { Duration, Option } from "effect"

/** An infinite duration is refused too: "forever" must be stated as the keyword (BEH-BR-011). Untyped callers reach it too: anything else is no duration. */
export const isPositiveFinite = (input: Duration.Input): boolean =>
  Option.exists(Duration.fromInput(input), (d) => Duration.isPositive(d) && Duration.isFinite(d))

/** A limit as a duration: "forever" is one that never comes. */
export const limitOf = (limit: Duration.Input | "forever"): Duration.Duration => limit === "forever" ? Duration.infinity : Duration.fromInputUnsafe(limit)
/** As events and reports tell it. */
export const wholeMillis = (time: Duration.Duration) => Math.round(Duration.toMillis(time))
