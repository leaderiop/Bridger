/** A positive integer. Takes `unknown`: untyped callers reach it. */
export const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0
