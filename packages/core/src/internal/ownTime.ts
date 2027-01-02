import { Clock, Duration, Effect, Fiber, Latch, Option } from "effect"
import { Annotation, withinDeadline } from "../Annotations.js"
import { diedOf } from "./diedOf.js"
import type { LeftBehind } from "./leftBehind.js"

/** How long one who ignores its interruption can still keep whoever waits for it. After that it is left behind. */
const GRACE = Duration.seconds(1)

/** Runs what is the time of somebody else. */
export type Away = <A, E, R>(other: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>

interface Limits<U> {
  readonly limit: Duration.Duration
  /** The earlier calls of the same one, and how many of them may run on before no other one begins. */
  readonly leftBehind: LeftBehind
  readonly most: number
  /** How a call ends that has not answered. `why` goes on after the name of whoever was called. */
  readonly unanswered: (why: string) => Effect.Effect<U>
}
/**
 * Runs `work` for as long as it takes no more than `limit` for itself, or than the caller's deadline leaves as it begins, and ends as `unanswered` says once it has. What it runs by `away` does not count.
 * It is then interrupted, as when the caller is, who gets the defects that it ends with by then, and holds the caller for `GRACE` at most: one that runs on does so alone, with what it holds, and can start nothing by `away` any more.
 */
export const ownTime = <A, E, R, U = never>({ leftBehind, limit, most, unanswered }: Limits<U>, work: (away: Away) => Effect.Effect<A, E, R>): Effect.Effect<A | U, E, R> => Effect.uninterruptibleMask((restore) => Effect.gen(function* () {
  const allowed = yield* withinDeadline(yield* Annotation.current, limit), late = (allowed: Duration.Duration) => unanswered(`took more than ${Duration.format(allowed)} for itself`)
  if (allowed === "past") return yield* late(Duration.zero)
  if (leftBehind.isFull(most)) return yield* unanswered(`is not called: ${most} calls or more that were given up still run`)
  const clock = yield* Clock.Clock, now = () => clock.currentTimeMillisUnsafe(), isBack = Latch.makeUnsafe(true)
  /** How many of `away` run: it may start several at once. */
  let others = 0, spent = 0, since = now(), isGivenUp = false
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
  const away: Away = (other) => Effect.suspend(() => isGivenUp ? Effect.interrupt : Effect.acquireUseRelease(Effect.sync(leave), () => other, () => Effect.sync(comeBack)))
  const fiber = yield* Effect.forkDetach(work(away), { startImmediately: true })
  /** How it has ended, if it does before its own time comes to `most`. Each round waits for `away`, which ends, or for what is left. */
  const endsWithin = (most: number) => Effect.raceFirst(Effect.asSome(Fiber.await(fiber)), Effect.gen(function* () {
    while (own() < most) {
      yield* isBack.await
      yield* Effect.sleep(most - own())
    }
    return Option.none()
  }))
  const giveUp = Effect.suspend(() => {
    isGivenUp = true
    return Effect.andThen(Effect.forkDetach(Fiber.interrupt(fiber), { startImmediately: true }), Effect.tap(endsWithin(own() + Duration.toMillis(GRACE)), (end) => Effect.sync(() => { if (Option.isNone(end)) leftBehind.add(fiber) })))
  })
  const end = yield* Effect.onInterrupt(restore(endsWithin(allowed)), () => Effect.flatMap(giveUp, (end) => Option.isSome(end) ? diedOf(end.value) : Effect.void))
  return yield* Option.isSome(end) ? end.value : Effect.andThen(giveUp, late(Duration.millis(allowed)))
}))
