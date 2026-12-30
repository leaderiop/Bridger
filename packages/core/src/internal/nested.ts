import { Context, Effect } from "effect"

/** How many times each of them runs inside itself, in this fiber. */
const Inside = Context.Reference<ReadonlyMap<string, number>>("@bridger/core/Inside", { defaultValue: () => new Map() })
/** Far more than a call that goes down a tree needs, and reached at once by one that never ends. */
const DEEPEST = 1000

/** Runs `work` of `who`. Dies with `why` when that has called itself again and again, which would else fill the memory without a word. */
export const nested = (who: string, why: () => string) => <A, E, R>(work: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> => Effect.flatMap(Inside, (inside) => {
  const depth = (inside.get(who) ?? 0) + 1
  return depth > DEEPEST ? Effect.die(new Error(why())) : Effect.provideService(work, Inside, new Map([...inside, [who, depth]]))
})
