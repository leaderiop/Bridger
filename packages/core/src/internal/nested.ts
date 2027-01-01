import { Effect, Stream } from "effect"
import { CurrentWaiters, type Waiters } from "./inside.js"

/** Far more than a call that goes down a tree needs, and reached at once by one that never ends. */
const DEEPEST = 1000

/** Adds one more run of `who` to those that wait. Dies with `why` when that has called itself again and again, which would else fill the memory without a word. */
const deeper = (who: string, why: () => string): Effect.Effect<(waiters: Waiters) => Waiters> => Effect.flatMap(CurrentWaiters, ({ members }) => {
  const depth = (members.get(who) ?? 0) + 1
  return depth > DEEPEST ? Effect.die(new Error(why())) : Effect.succeed((waiters) => ({ ...waiters, members: new Map([...waiters.members, [who, depth]]) }))
})
/** Runs `work` of `who`, unless that has called itself without an end: then it dies with `why`. */
export const nested = (who: string, why: () => string) => <A, E, R>(work: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> => Effect.flatMap(deeper(who, why), (deepen) => Effect.updateService(work, CurrentWaiters, deepen))
/** The same of a stream, which calls itself while it runs. */
export const nestedStream = (who: string, why: () => string) => <A, E, R>(work: Stream.Stream<A, E, R>): Stream.Stream<A, E, R> => Stream.unwrap(Effect.map(deeper(who, why), (deepen) => Stream.updateService(work, CurrentWaiters, deepen)))
