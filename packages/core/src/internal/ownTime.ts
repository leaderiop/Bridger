import { Clock, Duration, Effect, Latch } from "effect"

/** Runs `work`, and dies with `late` once that has taken `limit` for itself. What it runs by `away` is the time of somebody else, and does not count. */
export const ownTime = <A, E, R>(limit: Duration.Duration, late: () => Error, work: (away: <B, F, S>(other: Effect.Effect<B, F, S>) => Effect.Effect<B, F, S>) => Effect.Effect<A, E, R>): Effect.Effect<A, E, R> => Effect.gen(function* () {
  const clock = yield* Clock.Clock, now = () => clock.currentTimeMillisUnsafe(), allowed = Duration.toMillis(limit), isBack = Latch.makeUnsafe(true)
  /** How many of `away` run: it may start several at once. */
  let others = 0, spent = 0, since = now()
  const own = () => others > 0 ? spent : spent + now() - since
  const leave = () => {
    spent = own()
    others++
    Latch.closeUnsafe(isBack)
  }
  const comeBack = () => {
    since = now()
    others--
    if (others === 0) Latch.openUnsafe(isBack)
  }
  // It ends with `work`, or when the time is up: each round waits for `away`, which ends, or for what is left.
  const watch = Effect.gen(function* () {
    while (own() < allowed) {
      yield* isBack.await
      yield* Effect.sleep(allowed - own())
    }
    return yield* Effect.die(late())
  })
  return yield* Effect.raceFirst(work((other) => Effect.acquireUseRelease(Effect.sync(leave), () => other, () => Effect.sync(comeBack))), watch)
})
