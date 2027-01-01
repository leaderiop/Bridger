// Hands the entries of one host to its call log, one at a time and in order, and keeps none (references/core BEH-BR-279 and 280).
import { Clock, Context, DateTime, Deferred, Duration, Effect, Exit, Fiber, Option, Queue, type Scope } from "effect"
import { Annotations, CurrentAnnotations } from "./Annotations.js"
import { CurrentActor, CurrentCorrelation } from "./Attribution.js"
import { CallLogUnavailable, type CallCapture, type CallEntry, type CallLogShape, type OnFailure } from "./CallLog.js"
import { detached } from "./internal/detached.js"
import { only } from "./internal/only.js"
import { rescued } from "./internal/rescued.js"
import { storable } from "./internal/wellFormed.js"
import type { Wired } from "./Port.js"

type OmitEach<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
type Times = Pick<CallEntry, "startedAt" | "durationMs">
/** An entry whose identifier may still have to be made: whoever cannot wait cannot ask for one. */
type Draft = OmitEach<CallEntry, "callId" | "sanitized"> & { readonly callId?: string }
/** What somebody has recorded. The writer adds the caller and the times. */
export type Told = OmitEach<Draft, keyof Times | "actor" | "correlationId" | "annotations">
/** `since`: when it began, in ms; it ends now. Else what is known of it: by default it takes no time, and is now. */
export type When = { readonly since: number } | Partial<Times>
/** What is known of a call before it begins. */
export type CallSubject = { readonly kind: "call"; readonly member: string } & Pick<CallEntry, "consumer" | "serviceId" | "provider" | "origin">
/** What is known of it once it is over. */
export type CallEnd = Pick<CallEntry, "outcome" | "errorTag" | "contribution">
/** What has become of an entry. */
type Fate = "recorded" | CallLogUnavailable["why"]
export interface CallCounts { readonly failed: number; readonly dropped: number; readonly refused: number; readonly onFailure: OnFailure; readonly queue: number }
/** Those of a host without a log. */
export const NO_CALLS: CallCounts = { failed: 0, dropped: 0, refused: 0, onFailure: "drop", queue: 0 }
export interface CallLogWriter {
  readonly onFailure: OnFailure
  /** What becomes of a call of that service when its entry cannot be recorded; nothing when there is to be no entry. */
  readonly selected: (capture: CallCapture) => Effect.Effect<OnFailure | undefined>
  /**
   * Makes a call, from its identifier to its entry, and gives how it ended. Under "refuse" it does not begin without room for the entry, and how it
   * ended is given only once `record` has the entry: else this fails. An interruption reaches the call, or ends the wait for the entry.
   */
  readonly during: <A, E, R>(policy: OnFailure, of: CallSubject, call: (callId: string) => Effect.Effect<A, E, R>, endOf: (exit: Exit.Exit<A, E>) => CallEnd) => Effect.Effect<Exit.Exit<A, E>, CallLogUnavailable, R>
  /**
   * The same for a call that is over when it returns, in the step of whoever makes it: what it gives, or throws, is what this does. Nobody can wait here, so under "refuse"
   * it throws `CallLogUnavailable` only when the call cannot begin. Without an end there is no entry.
   */
  readonly duringSync: <A>(policy: OnFailure, of: CallSubject, call: () => A, endOf: (exit: Exit.Exit<A>) => CallEnd | undefined) => A
  /** For an entry that changes nothing for anybody: without room it is lost. */
  readonly offer: (told: Told, when?: When) => Effect.Effect<void>
  /** Waits until `record` has the entry, and fails when it does not get there. */
  readonly insist: (told: Told, when?: When) => Effect.Effect<void, CallLogUnavailable>
  readonly counts: () => CallCounts
}

export const QUEUE = 1024
const isoOf = (millis: number) => DateTime.formatIso(DateTime.makeUnsafe(millis))
const timesOf = (when: When, now: number): Times => "since" in when ? { startedAt: isoOf(when.since), durationMs: now - when.since } : { startedAt: when.startedAt ?? isoOf(now), durationMs: when.durationMs ?? 0 }
/** As the fiber that it happens in says. */
const drafted = (told: Told, when: When): Effect.Effect<Draft> => Effect.gen(function* () {
  const correlationId = yield* CurrentCorrelation.get, { entries } = Annotations.encode(Annotations.filter(yield* CurrentAnnotations, "callLog"))
  return {
    ...told, ...timesOf(when, yield* Clock.currentTimeMillis),
    actor: yield* CurrentActor, ...only("correlationId", Option.getOrUndefined(correlationId)), ...(entries.length > 0 && { annotations: entries })
  }
})

/** `done` never fails: it completes when `record` is over, at the latest after the time limit, or as the host closes. */
interface Pending { readonly draft: Draft; readonly done: Deferred.Deferred<Fate>; readonly at: number }
/** Lives as long as the scope, whose end waits for what is left, at most `timeout` from when the last of it came. */
export const makeCallLogWriter = ({ log: { port: log, runs }, nextId, timeout }: { readonly log: Wired<CallLogShape>; readonly nextId: Effect.Effect<string>; readonly timeout: Duration.Duration }): Effect.Effect<CallLogWriter, never, Scope.Scope> => Effect.gen(function* () {
  const { onFailure = "drop", queue = QUEUE } = log, clock = yield* Clock.Clock, pending = yield* Queue.unbounded<Pending>()
  /** Of `queue` places: those of calls that still run, and the entries that `record` is not done with, in order. */
  const rooms = new Set<symbol>(), waiting = new Set<Pending>()
  let isClosing = false, failed = 0, dropped = 0, refused = 0

  const about = ({ member, serviceId }: Pick<CallEntry, "serviceId" | "member">) => `${serviceId}${member === undefined ? "" : `.${member}`}`
  /** What is told of a lost entry changes nothing for anybody: not for the call, nor for the entries that wait. */
  const lost = (draft: Draft, why: string, ...cause: ReadonlyArray<unknown>) => Effect.ignoreCause(Effect.logWarning(`Bridger: the call log has no entry for a call of ${about(draft)}: ${why}`, ...cause))
  const settle = (entry: Pending, fate: Fate) => {
    waiting.delete(entry)
    Deferred.doneUnsafe(entry.done, Exit.succeed(fate))
  }
  const unavailable = ({ member, serviceId }: Pick<CallEntry, "serviceId" | "member">, why: CallLogUnavailable["why"]) => {
    refused++
    return new CallLogUnavailable({ serviceId, ...only("member", member), why })
  }

  const lacksRoom = (): "host-closing" | "queue-full" | undefined => {
    if (isClosing) return "host-closing"
    return rooms.size + waiting.size >= queue ? "queue-full" : undefined
  }
  /** Room, until it is left or an entry has it. */
  const take = (of: Pick<CallEntry, "serviceId" | "member">): symbol | CallLogUnavailable => {
    const why = lacksRoom()
    if (why) return unavailable(of, why)
    const room = Symbol()
    rooms.add(room)
    return room
  }
  /** Does nothing once an entry has it. */
  const leave = (room: symbol) => { rooms.delete(room) }
  const enqueue = (draft: Draft, room?: symbol): Pending => {
    const entry: Pending = { draft, done: Deferred.makeUnsafe(), at: clock.currentTimeMillisUnsafe() }
    if (room) leave(room)
    waiting.add(entry)
    // The host may have closed since the room was taken: then nobody records it any more.
    if (!Queue.offerUnsafe(pending, entry)) { dropped++; settle(entry, "host-closing") }
    return entry
  }
  const enqueueOrDrop = (draft: Draft) => Effect.suspend(() => {
    const why = lacksRoom()
    if (!why) { enqueue(draft); return Effect.void }
    dropped++
    return lost(draft, why === "queue-full" ? `${queue} others wait for it` : "the host closes")
  })
  /** `work` runs only with room for the entry that it comes to, and `given` is given only if that is recorded. The wait for that is all that `restore` lets an interruption end. */
  const withRoom = <A, R>(of: Pick<CallEntry, "serviceId" | "member">, restore: <X, E>(wait: Effect.Effect<X, E>) => Effect.Effect<X, E>, work: Effect.Effect<{ readonly draft: Draft; readonly given: A }, never, R>) => Effect.suspend((): Effect.Effect<A, CallLogUnavailable, R> => {
    const room = take(of)
    if (room instanceof CallLogUnavailable) return Effect.fail(room)
    return work.pipe(
      Effect.map(({ draft, given }) => ({ entry: enqueue(draft, room), given })),
      Effect.ensuring(Effect.sync(() => { leave(room) })),
      Effect.flatMap(({ entry, given }) => Effect.flatMap(restore(Deferred.await(entry.done)), (fate) => fate === "recorded" ? Effect.succeed(given) : Effect.fail(unavailable(of, fate)))))
  })

  const write = Effect.fnUntraced(function* (entry: Pending) {
    const { draft } = entry, identified = draft.callId === undefined ? nextId : Effect.succeed(draft.callId)
    // The limit is for the identifier too: whatever does not come holds up all that wait.
    const inTime = yield* detached(() => Effect.flatMap(identified, (callId) => log.record(storable({ ...draft, callId })))).pipe(Effect.flatten, Effect.timeoutOption(timeout), Effect.exit)
    const fail = (why: "record-failed" | "record-timeout", told: string, ...cause: ReadonlyArray<unknown>) => {
      failed++
      settle(entry, why)
      return lost(draft, told, ...cause)
    }
    if (Exit.isFailure(inTime)) return yield* fail("record-failed", "`record` failed", inTime.cause)
    if (Option.isNone(inTime.value)) return yield* fail("record-timeout", `\`record\` took longer than ${Duration.toMillis(timeout)} ms`)
    settle(entry, "recorded")
  })
  const loop = yield* Effect.forkDetach(runs({ kind: "told" })(Effect.forever(Effect.flatMap(Queue.take(pending), write))))
  /** Ends with the last entry, or its time. Each that comes meanwhile had its room before, and has a time of its own. */
  const emptied: Effect.Effect<void> = Effect.suspend(() => {
    const last = [...waiting].at(-1)
    if (!last) return Effect.void
    const left = last.at + Duration.toMillis(timeout) - clock.currentTimeMillisUnsafe()
    return left > 0 ? Effect.andThen(Effect.timeoutOption(Deferred.await(last.done), left), emptied) : Effect.void
  })
  yield* Effect.addFinalizer(() => Effect.gen(function* () {
    isClosing = true
    yield* rescued(emptied, rescued(emptied, Effect.void))
    // Not awaited: a log that cannot be interrupted would hold up the close.
    loop.interruptUnsafe()
    yield* Queue.shutdown(pending)
    for (const entry of waiting) {
      dropped++
      settle(entry, "host-closing")
      yield* lost(entry.draft, "the host has closed")
    }
  }))

  return {
    onFailure,
    selected: (capture) => Effect.suspend(() => {
      try {
        const answer = log.select(capture)
        return Effect.succeed(answer === true ? onFailure : answer === "drop" || answer === "refuse" ? answer : undefined)
      } catch (error) {
        return Effect.as(Effect.logWarning(`Bridger: \`select\` of the call log failed, so calls of ${capture.serviceId} are not recorded`, error), undefined)
      }
    }),
    during: (policy, of, call, endOf) => Effect.uninterruptibleMask((restore) => {
      const work = Effect.gen(function* () {
        const callId = yield* restore(nextId), since = yield* Clock.currentTimeMillis, given = yield* Effect.exit(restore(Effect.suspend(() => call(callId))))
        return { given, draft: yield* drafted({ ...of, ...endOf(given), callId }, { since }) }
      })
      switch (policy) {
        case "drop": return Effect.flatMap(work, ({ draft, given }) => Effect.as(enqueueOrDrop(draft), given))
        case "refuse": return withRoom(of, restore, work)
      }
    }),
    duringSync: (policy, of, call, endOf) => {
      const context = Fiber.getCurrent()?.context ?? Context.empty(), since = Context.get(context, Clock.Clock).currentTimeMillisUnsafe()
      const room = policy === "refuse" ? take(of) : undefined
      if (room instanceof CallLogUnavailable) throw room
      const over = (exit: Parameters<typeof endOf>[0]) => {
        const end = endOf(exit)
        if (end) Effect.runSyncWith(context)(Effect.flatMap(drafted({ ...of, ...end }, { since }), (draft) => room ? Effect.sync(() => { enqueue(draft, room) }) : enqueueOrDrop(draft)))
      }
      try {
        let made: ReturnType<typeof call>
        try { made = call() } catch (error) {
          over(Exit.die(error))
          throw error
        }
        over(Exit.succeed(made))
        return made
      } finally { if (room) leave(room) }
    },
    offer: (told, when = {}) => Effect.flatMap(drafted(told, when), enqueueOrDrop),
    insist: (told, when = {}) => Effect.uninterruptibleMask((restore) => withRoom(told, restore, Effect.map(drafted(told, when), (draft) => ({ draft, given: undefined })))),
    counts: () => ({ failed, dropped, refused, onFailure, queue })
  }
})
