import type { Effect } from "effect"

/** Whether `A` is itself an `Effect`; `any` and `never` tell nothing. */
export type IsWork<A> = 0 extends 1 & A ? false : [A] extends [never] ? false : [A] extends [Effect.Effect<unknown, unknown, unknown>] ? true : false
/** Nothing, unless the work gives another one, such as with `Effect.sync(() => save)`: TypeScript lets that pass for one that gives nothing. */
export type Whole<A> = IsWork<A> extends true ? "it succeeds with an Effect that nobody runs" : unknown
