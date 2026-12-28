/** A positive integer. Takes `unknown`: untyped callers reach it. */
export const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value > 0
