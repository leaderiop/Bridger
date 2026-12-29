import { Clock, Effect, Exit, PubSub, Semaphore, Stream, type Take } from "effect"

/** One at a time, in order: a `publish` that has to drop something for a slow subscriber takes more than one step. */
const publisher = <A>(options: { readonly capacity: number; readonly replay?: number }) => Effect.map(Effect.all([PubSub.sliding<Take.Take<A>>(options), Semaphore.make(1)]), ([pubsub, lock]) => ({
  publish: (next: Effect.Effect<A>) => Semaphore.withPermit(lock, Effect.flatMap(next, (a) => Effect.asVoid(PubSub.publish(pubsub, [a])))),
  stream: Stream.fromPubSubTake(pubsub),
  end: Effect.asVoid(PubSub.end(pubsub, Exit.void))
}))

/** Something that changes, and its latest state. */
export interface Latest<A> {
  readonly get: () => A
  /** Changes at once, and then tells of the latest state there is. */
  readonly set: (next: A) => Effect.Effect<void>
  /** Whoever subscribes gets the state there is, and then the new ones; one who is slow skips those that are overtaken, and none is kept for them. */
  readonly changes: Stream.Stream<A>
  /** Subscribers still get the latest state, and no more after that. */
  readonly end: Effect.Effect<void>
}
export const makeLatest = <A>(initial: A): Effect.Effect<Latest<A>> => Effect.gen(function* () {
  let latest = initial
  const { end, publish, stream } = yield* publisher<A>({ capacity: 1, replay: 1 }), tell = publish(Effect.sync(() => latest))
  yield* tell
  return {
    get: () => latest, end,
    set: (next) => Effect.suspend(() => { latest = next; return tell }),
    // Two changes before the first is told of are told of as one, twice.
    changes: Stream.changesWith(stream, (a, b) => a === b)
  }
})

/** What every notice carries: when it was given, and its number from 1 on, without a gap. A subscriber who is slow loses the oldest and sees a gap. */
export interface Numbered { readonly at: string; readonly seq: number }
/** Told to whoever listens at that moment, and kept for nobody. Telling never waits. */
export interface Notices<A> {
  readonly tell: (notice: A) => Effect.Effect<void>
  readonly stream: Stream.Stream<A & Numbered>
  /** Subscribers still get what was told before. */
  readonly end: Effect.Effect<void>
}
export const makeNotices = <A extends object>(): Effect.Effect<Notices<A>> => Effect.map(publisher<A & Numbered>({ capacity: 256 }), ({ end, publish, stream }) => {
  let seq = 0
  return { end, stream, tell: (notice) => publish(Effect.map(Clock.currentTimeMillis, (now) => ({ ...notice, at: new Date(now).toISOString(), seq: ++seq }))) }
})
