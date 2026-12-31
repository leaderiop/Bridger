import { Context, Effect, Exit } from "effect"

/** Whether `A` is itself an `Effect`, other than one that is only a value; `any` and `never` tell nothing. */
export type IsWork<A> = 0 extends 1 & A ? false : [A] extends [never] ? false : [A] extends [Error | Exit.Exit<unknown, unknown>] ? false : [A] extends [Effect.Effect<unknown, unknown, unknown>] ? true : false
/** Nothing, unless the work gives another one, such as with `Effect.sync(() => save)`: TypeScript lets that pass for one that gives nothing. */
export type Whole<A> = IsWork<A> extends true ? "it succeeds with an Effect that nobody runs" : unknown
/** The same of a value. A key, an error and an `Exit` can be run as well, but whoever answers with one means the value. */
export const isWork = (value: unknown): boolean => Effect.isEffect(value) && !Exit.isExit(value) && !(value instanceof Error) && !Context.isKey(value)
