// How a change of the host becomes visible: one at a time, as one revision, in one order (references/core behaviours 04 and 13).
import { type Context, DateTime, Deferred, Effect, Fiber, PubSub, Semaphore, Stream, SubscriptionRef } from "effect"
import { originIn, type Origin } from "./Attribution.js"
import type { AuditWriter, RecordDraft } from "./AuditWriter.js"
import type { HostEvent } from "./Events.js"
import { onItsOwn } from "./internal/rescued.js"
import type { HostSnapshot } from "./Snapshot.js"

/** An event as its change writes it down: its number comes with that, and what every event of one change shares when it is published. */
export type Draft = HostEvent extends infer E ? E extends HostEvent ? Omit<E, "hostId" | "seq" | "timestamp" | "revision"> : never : never
/** Why a plugin changes its state, and the event that this follows from. */
export type Why = Pick<Extract<Draft, { readonly type: "state-changed" }>, "trigger" | "causeSeq">
type Numbered = Draft & { readonly seq: number }

/** Proof that the lock is held, for what may change only then. */
export interface Locked {
  /** Throws unless the fiber that runs now has the lock. */
  readonly assertLocked: () => void
}
/** What a change tells of itself. Only for as long as that is being made: afterwards writing throws. */
export interface Writer extends Locked {
  /** Yields the number of the event. */
  readonly event: (draft: Draft) => number
  /** The events that are not published yet, those of this change last. */
  readonly events: ReadonlyArray<Numbered>
  /** What the change follows from. Only for one that is part of something: a change that starts a plugin always is. */
  readonly origin: () => Origin
  /** For the audit trail, if there is one. `make` runs once the whole change is made. */
  readonly record: (make: () => RecordDraft, recordId?: string) => void
  /** Sets something going once the change is published, in a fiber of the host: no caller can interrupt it. */
  readonly after: (work: Effect.Effect<unknown>) => void
  /** Under which this change is published. */
  readonly revision: number
}
/** What the fiber that has the lock can do. Nobody else changes anything meanwhile. */
export interface UnderLock extends Locked {
  /** Makes one change, completes it, and publishes both as one revision. A change that fails publishes nothing. */
  readonly commit: <A, E>(change: (w: Writer) => Effect.Effect<A, E>) => Effect.Effect<A, E>
  /** Publishes without a new revision: `write` changes nothing that a snapshot shows, and makes nothing ready. */
  readonly report: (write: (w: Writer) => void) => Effect.Effect<void>
}
/** `commit` and `report` take the lock themselves. Whoever has it already uses those that `locked` gives: these die there, as they would wait for ever. */
export interface Revisions extends Pick<UnderLock, "commit" | "report"> {
  /** Decides, between two changes, whether to make one. */
  readonly locked: <A, E>(decide: (under: UnderLock) => Effect.Effect<A, E>) => Effect.Effect<A, E>
  /** Reads between two changes, so that the state and the revision belong together. Changes nothing, so whoever waits for it can be interrupted. */
  readonly between: <A, E>(read: (revision: number) => Effect.Effect<A, E>) => Effect.Effect<A, E>
  /** Until `holds`, which is asked after each of these steps: also after one that publishes nothing. It reads what only they change. */
  readonly until: (holds: () => boolean) => Effect.Effect<void>
  readonly current: () => number
  readonly snapshot: Effect.Effect<HostSnapshot>
  /** Ends with the revision that has the `closed` event. */
  readonly changes: Stream.Stream<HostSnapshot>
  /** Ends with the `closed` event, which stays the newest: what is reported later is on record only. */
  readonly events: Stream.Stream<HostEvent>
}

export const makeRevisions = ({ audit, complete, eventBuffer, hostId, observe, snapshotAt }: {
  readonly hostId: string
  readonly eventBuffer: number
  readonly audit: Pick<AuditWriter, "add"> | undefined
  /** Adds to a change what follows from it at once. */
  readonly complete: (w: Writer) => Effect.Effect<void>
  readonly snapshotAt: (revision: number) => HostSnapshot
  /** Sees every event that is published. */
  readonly observe: (event: HostEvent) => Effect.Effect<void>
}): Effect.Effect<Revisions> => Effect.gen(function* () {
  let revision = 0, seq = 0
  /** The revision with the `closed` event. */
  let last: number | undefined
  let holder: Fiber.Fiber<unknown, unknown> | undefined
  const lock = yield* Semaphore.make(1), feed = yield* SubscriptionRef.make(snapshotAt(revision))
  const pubsub = yield* PubSub.sliding<HostEvent>({ capacity: eventBuffer, replay: eventBuffer })
  /** What is still to be told, in order. Not of one change alone: when telling of one dies, the next tells what is left (BEH-BR-107). */
  const events: Array<Numbered> = [], records: Array<readonly [make: () => RecordDraft, recordId: string | undefined]> = [], work: Array<Effect.Effect<unknown>> = []
  /** Each until its question is answered with yes. */
  const waiting = new Map<Deferred.Deferred<void>, () => boolean>()
  const answer = () => { for (const [answered, holds] of waiting) if (holds()) Deferred.doneUnsafe(answered, Effect.void) }
  const isClosed = () => events.some(({ type }) => type === "closed")

  const notLocked = () => new Error("Bridger: a change by a fiber that does not have the lock")
  const assertLocked = () => { if (!holder || Fiber.getCurrent() !== holder) throw notLocked() }
  /** Runs `change` with a writer of its own, and takes back what it wrote if it fails. */
  const written = <A, E>(change: (w: Writer) => Effect.Effect<A, E>, as: number): Effect.Effect<A, E> => Effect.contextWith((context: Context.Context<never>) => {
    let isOpen = true
    const put = <X>(list: Array<X>, x: X) => {
      if (!isOpen) throw new Error("Bridger: this change has been made already, and can tell nothing more")
      list.push(x)
    }
    const lengths = [events, records, work].map((list) => ({ list, length: list.length }))
    return change({
      assertLocked,
      revision: as,
      origin: () => originIn(context),
      events,
      event: (draft) => { put(events, { ...draft, seq: ++seq }); return seq },
      record: (make, recordId) => { if (audit) put(records, [make, recordId]) },
      after: (x) => { put(work, x) }
    }).pipe(
      Effect.tapError(() => Effect.sync(() => { for (const { length, list } of lengths) list.length = length })),
      Effect.ensuring(Effect.sync(() => { isOpen = false })))
  })
  const handOver = Effect.gen(function* () {
    if (audit) for (const [make, recordId] of records.splice(0)) yield* audit.add(make, recordId)
  })
  const publish = Effect.gen(function* () {
    if (last !== undefined && !isClosed()) { events.length = 0; return }
    const common = { hostId, timestamp: DateTime.formatIso(yield* DateTime.now), revision }
    const told = events.splice(0).map((event): HostEvent => ({ ...event, ...common }))
    yield* PubSub.publishAll(pubsub, told)
    yield* Effect.forEach(told, observe, { discard: true })
  })
  /** Whatever becomes of `telling`: the change is made, and somebody waits for what it began. */
  const thenWork = (telling: Effect.Effect<void>) => Effect.ensuring(telling, Effect.suspend(() => Effect.forEach(work.splice(0), (x) => Effect.forkDetach(onItsOwn(x)), { discard: true })))

  const held = <A, E>(step: Effect.Effect<A, E>) => Effect.withFiber<A, E>((fiber) => fiber === holder ? step : Effect.die(notLocked()))
  const under: UnderLock = {
    assertLocked,
    // Each step also when the one before it dies: the change is made, and who waits for it, or for the last one of a closing host, hears of it.
    commit: (change) => held(Effect.tap(Effect.suspend(() => written(change, revision + 1)), () => thenWork(Effect.suspend(() => written(complete, revision + 1)).pipe(
      Effect.ensuring(Effect.suspend(() => {
        revision++
        if (isClosed()) last ??= revision
        // Before the snapshot that shows the change: whoever waits for that may add the next record.
        return handOver
      })),
      Effect.ensuring(Effect.suspend(() => SubscriptionRef.set(feed, snapshotAt(revision)))),
      Effect.andThen(publish))))),
    report: (write) => held(Effect.andThen(Effect.suspend(() => written((w) => Effect.sync(() => write(w)), revision)), thenWork(Effect.andThen(handOver, publish))))
  }
  const alone = <A, E>(step: () => Effect.Effect<A, E>) => Effect.withFiber<A, E>((fiber) => fiber === holder
    ? Effect.die(new Error("Bridger: a change inside another one, which it would wait for: use what `locked` gives"))
    : Semaphore.withPermit(lock, Effect.ensuring(Effect.suspend(() => { holder = fiber; return step() }), Effect.sync(() => { holder = undefined; answer() }))))
  const locked: Revisions["locked"] = (decide) => Effect.uninterruptible(alone(() => decide(under)))

  return {
    locked,
    between: (read) => alone(() => read(revision)),
    commit: (change) => locked(({ commit }) => commit(change)),
    report: (write) => locked(({ report }) => report(write)),
    until: (holds) => Effect.suspend(() => {
      if (holds()) return Effect.void
      const answered = Deferred.makeUnsafe<void>()
      waiting.set(answered, holds)
      return Effect.ensuring(Deferred.await(answered), Effect.sync(() => { waiting.delete(answered) }))
    }),
    current: () => revision,
    snapshot: SubscriptionRef.get(feed),
    changes: SubscriptionRef.changes(feed).pipe(Stream.takeUntil((s) => s.revision === last)),
    // `closed` is never dropped: whoever subscribes, however late, reaches it.
    events: Stream.fromPubSub(pubsub).pipe(Stream.takeUntil(({ type }) => type === "closed"))
  }
})
