// The places of the builds that may run at once (references/core behaviours 05 and 14, BEH-BR-034 and BEH-BR-124).
import { Deferred, Effect, Exit } from "effect"

/** The place of a build among those that may run at once. */
export type Place =
  | { readonly state: "held" }
  /** Left to the builds of its children while it waits for them, so many times at once. */
  | { readonly state: "lent"; readonly waits: number }
  /** The last wait is over: it is in line for a place again. */
  | { readonly state: "returning" }
/** A build, which has its place for as long as it lasts: one that is over needs to give nothing back. */
export interface Placed { place: Place }
/** A build that waits to begin. */
interface InLine { readonly realm: object }
/** The build of one run, while it lasts. */
type Find = () => Placed | undefined

export interface Places {
  /** Runs `wait` without the place of the build, which another may need meanwhile. What follows does not wait for a place: the build counts again as soon as one is free. */
  readonly lend: (find: Find) => <A, E>(wait: Effect.Effect<A, E>) => Effect.Effect<A, E>
  /** The same for a build that goes on only when it has a place again. */
  readonly leave: (find: Find) => <A, E>(wait: Effect.Effect<A, E>) => Effect.Effect<A, E>
  /** Gives the free places away: to builds that return, first come, first served, as they hold resources already; then to those in `queue`: the first one of the realm that holds the fewest. `begin` puts its build among `builds`. Only inside a change. */
  readonly admit: <Queued extends InLine>(queue: ReadonlyArray<Queued>, begin: (next: Queued) => Effect.Effect<void>) => Effect.Effect<void>
  /** For whoever has left a place outside a change: makes one if a build can use it. */
  readonly refill: Effect.Effect<void>
}

export const makePlaces = ({ builds, change, isShared, limit, queue }: {
  /** `Infinity` for no limit. */
  readonly limit: number
  /** Those that run now. A place is taken only by being held here. */
  readonly builds: () => ReadonlyArray<Readonly<Placed> & InLine>
  /** Those that wait to begin. */
  readonly queue: () => ReadonlyArray<InLine>
  /** Whether there is more than one realm. Then no realm takes the last free place while it holds another, so that builds which hang in one do not keep all others from starting. */
  readonly isShared: () => boolean
  /** Makes a change, which calls `admit`, if `isNeeded` says so between two others. */
  readonly change: (isNeeded: () => boolean) => Effect.Effect<void>
}): Places => {
  /** `back` is done once the build has its place again, or needs none. */
  const returning: Array<{ readonly find: Find; readonly back: Deferred.Deferred<void> }> = []
  const held = () => builds().filter(({ place }) => place.state === "held")
  const hasFree = () => held().length < limit
  /** The one to begin now, if there is a place for any. */
  const nextIn = <Queued extends InLine>(queue: ReadonlyArray<Queued>): Queued | undefined => {
    const taken = held(), free = limit - taken.length, heldBy = ({ realm }: InLine) => taken.filter((x) => x.realm === realm).length
    if (free < 1) return undefined
    const mayBegin = free > 1 || !isShared() ? queue : queue.filter((x) => heldBy(x) === 0)
    return mayBegin.reduce<Queued | undefined>((first, x) => first && heldBy(first) <= heldBy(x) ? first : x, undefined)
  }
  const refill = change(() => (hasFree() && returning.length > 0) || nextIn(queue()) !== undefined)

  const lending = (find: Find, back: Deferred.Deferred<void>) => <A, E>(wait: Effect.Effect<A, E>): Effect.Effect<A, E> => Effect.acquireUseRelease(
    Effect.sync(() => {
      const build = find()
      if (build) build.place = { state: "lent", waits: build.place.state === "lent" ? build.place.waits + 1 : 1 }
    }),
    () => Effect.andThen(refill, wait),
    () => Effect.sync(() => {
      const build = find()
      if (build?.place.state === "lent") {
        const waits = build.place.waits - 1
        if (waits === 0) {
          // `admit` completes `back`.
          build.place = { state: "returning" }
          returning.push({ find, back })
          return
        }
        build.place = { state: "lent", waits }
      }
      // Its children still need the place, or it is no build and needs none: it goes on at once.
      Deferred.doneUnsafe(back, Exit.void)
    }))

  return {
    refill,
    lend: (find) => (wait) => Effect.suspend(() => lending(find, Deferred.makeUnsafe())(wait)),
    leave: (find) => (wait) => Effect.suspend(() => {
      const back = Deferred.makeUnsafe<void>()
      return Effect.flatMap(Effect.exit(lending(find, back)(wait)), (exit) => Effect.andThen(refill, Effect.andThen(Deferred.await(back), exit)))
    }),
    admit: (queue, begin) => Effect.gen(function* () {
      for (const x of returning.splice(0)) {
        const build = x.find()
        if (build?.place.state === "returning") {
          if (!hasFree()) { returning.push(x); continue }
          build.place = { state: "held" }
        }
        Deferred.doneUnsafe(x.back, Exit.void)
      }
      // A copy, as `begin` may take from the queue.
      const left = [...queue]
      for (let next = nextIn(left); next; next = nextIn(left)) {
        left.splice(left.indexOf(next), 1)
        yield* begin(next)
      }
    })
  }
}
