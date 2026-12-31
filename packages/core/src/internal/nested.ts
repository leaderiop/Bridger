import { Context, Effect, Stream } from "effect"

type Depths = ReadonlyMap<string, number>
/** How many times each of them runs inside itself, in this fiber. */
const Inside = Context.Reference<Depths>("@bridger/core/Inside", { defaultValue: () => new Map() })
/** Far more than a call that goes down a tree needs, and reached at once by one that never ends. */
const DEEPEST = 1000

/** The depths for one more run of `who`. Dies with `why` when that has called itself again and again, which would else fill the memory without a word. */
const deeper = (who: string, why: () => string): Effect.Effect<Depths> => Effect.flatMap(Inside, (inside) => {
  const depth = (inside.get(who) ?? 0) + 1
  return depth > DEEPEST ? Effect.die(new Error(why())) : Effect.succeed(new Map([...inside, [who, depth]]))
})
/** Runs `work` of `who`, unless that has called itself without an end: then it dies with `why`. */
export const nested = (who: string, why: () => string) => <A, E, R>(work: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> => Effect.flatMap(deeper(who, why), (depths) => Effect.provideService(work, Inside, depths))
/** The same of a stream, which calls itself while it runs. */
export const nestedStream = (who: string, why: () => string) => <A, E, R>(work: Stream.Stream<A, E, R>): Stream.Stream<A, E, R> => Stream.unwrap(Effect.map(deeper(who, why), (depths) => Stream.provideService(work, Inside, depths)))
