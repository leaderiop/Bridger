// Hands the entries of one host to its call log, one at a time and in order, and keeps none (references/core BEH-BR-279 and 280).
import { Clock, DateTime, Deferred, Duration, Effect, Exit, Option, Queue, type Scope } from "effect"
import { Annotations, CurrentAnnotations } from "./Annotations.js"
import { CurrentActor, CurrentCorrelation } from "./Attribution.js"
import { CallLogUnavailable, type CallCapture, type CallEntry, type CallLogShape, type OnFailure } from "./CallLog.js"
import { detached } from "./internal/detached.js"
import { only } from "./internal/only.js"
import { storable } from "./internal/wellFormed.js"
import type { Wired } from "./Port.js"

type OmitEach<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
/** An entry whose identifier may still have to be made: a method that returns no effect cannot ask for one. */
export type Draft = OmitEach<CallEntry, "callId" | "sanitized"> & { readonly callId?: string }
/** What has become of an entry. */
type Fate = "recorded" | CallLogUnavailable["why"]
/** Room for one entry, held until `record` is done with that. */
export interface Slot {
  /** Done, and never failing, with the call of `record`, or as the host closes without it. */
  readonly fill: (draft: Draft) => Deferred.Deferred<Fate>
  /** There is no entry after all. */
  readonly free: () => void
}
export interface CallCounts { readonly failed: number; readonly dropped: number; readonly refused: number; readonly onFailure: OnFailure; readonly queue: number }
/** Those of a host without a log. */
export const NO_CALLS: CallCounts = { failed: 0, dropped: 0, refused: 0, onFailure: "drop", queue: 0 }
export interface CallLogWriter {
  readonly onFailure: OnFailure
  /** What becomes of a call of that service when its entry cannot be recorded; nothing when there is to be no entry. */
  readonly selected: (capture: CallCapture) => Effect.Effect<OnFailure | undefined>
  readonly reserve: () => Slot | "queue-full" | "host-closing"
  /** For an entry that changes nothing for anybody: without room it is lost. */
  readonly offer: (draft: Draft) => Effect.Effect<void>
  /** Counts what is refused for that. */
  readonly unavailable: (of: Pick<CallEntry, "serviceId" | "member">, why: CallLogUnavailable["why"]) => CallLogUnavailable
  readonly counts: () => CallCounts
}

export const QUEUE = 1024
/** What the entry of a call says of the fiber that makes it. */
export const callerOf = Effect.gen(function* () {
  const correlationId = yield* CurrentCorrelation.get, { entries } = Annotations.encode(Annotations.filter(yield* CurrentAnnotations, "callLog"))
  return { actor: yield* CurrentActor, ...only("correlationId", Option.getOrUndefined(correlationId)), ...(entries.length > 0 && { annotations: entries }) }
})
export const isoOf = (millis: number) => DateTime.formatIso(DateTime.makeUnsafe(millis))

interface Pending { readonly draft: Draft; readonly done: Deferred.Deferred<Fate> }
/** Lives as long as the scope, whose end waits for what is left, at most `timeout` from when the last of it came. */
export const makeCallLogWriter = ({ log: { port: log, runs }, nextId, timeout }: { readonly log: Wired<CallLogShape>; readonly nextId: Effect.Effect<string>; readonly timeout: Duration.Duration }): Effect.Effect<CallLogWriter, never, Scope.Scope> => Effect.gen(function* () {
  const pending = yield* Queue.unbounded<Pending>(), waiting = new Set<Pending>(), clock = yield* Clock.Clock
  const { onFailure = "drop", queue = QUEUE } = log
  /** `last`: the latest entry, and when it came. */
  let taken = 0, isClosing = false, last: { readonly entry: Pending; readonly at: number } | undefined, failed = 0, dropped = 0, refused = 0

  const about = ({ member, serviceId }: Pick<CallEntry, "serviceId" | "member">) => `${serviceId}${member === undefined ? "" : `.${member}`}`
  const settle = (entry: Pending, fate: Fate) => {
    waiting.delete(entry)
    taken--
    Deferred.doneUnsafe(entry.done, Exit.succeed(fate))
  }
  const reserve: CallLogWriter["reserve"] = () => {
    if (isClosing) return "host-closing"
    if (taken >= queue) return "queue-full"
    taken++
    return {
      free: () => { taken-- },
      fill: (draft) => {
        const entry: Pending = { draft, done: Deferred.makeUnsafe() }
        last = { entry, at: clock.currentTimeMillisUnsafe() }
        waiting.add(entry)
        // The host may have closed since the room was taken: then nobody records it any more.
        if (!Queue.offerUnsafe(pending, entry)) { dropped++; settle(entry, "host-closing") }
        return entry.done
      }
    }
  }
  const lost = (draft: Draft, why: string, ...cause: ReadonlyArray<unknown>) => Effect.logWarning(`Bridger: the call log has no entry for a call of ${about(draft)}: ${why}`, ...cause)

  const write = Effect.fnUntraced(function* (entry: Pending) {
    const { draft } = entry, callId = draft.callId ?? (yield* nextId)
    const inTime = yield* Effect.timeoutOption(detached(() => log.record(storable({ ...draft, callId }))), timeout)
    if (Option.isNone(inTime)) {
      failed++
      settle(entry, "record-timeout")
      return yield* lost(draft, `\`record\` took longer than ${Duration.toMillis(timeout)} ms`)
    }
    if (Exit.isSuccess(inTime.value)) return settle(entry, "recorded")
    failed++
    settle(entry, "record-failed")
    yield* lost(draft, "`record` failed", inTime.value.cause)
  })
  const loop = yield* Effect.forkDetach(runs({ kind: "told" })(Effect.forever(Effect.flatMap(Queue.take(pending), write))))
  yield* Effect.addFinalizer(() => Effect.gen(function* () {
    isClosing = true
    if (last) yield* Effect.timeoutOption(Deferred.await(last.entry.done), Math.max(0, last.at + Duration.toMillis(timeout) - (yield* Clock.currentTimeMillis)))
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
    onFailure, reserve,
    selected: (capture) => Effect.suspend(() => {
      try {
        const answer = log.select(capture)
        return Effect.succeed(answer === true ? onFailure : answer === "drop" || answer === "refuse" ? answer : undefined)
      } catch (error) {
        return Effect.as(Effect.logWarning(`Bridger: \`select\` of the call log failed, so calls of ${capture.serviceId} are not recorded`, error), undefined)
      }
    }),
    offer: (draft) => Effect.suspend(() => {
      const slot = reserve()
      if (typeof slot !== "string") { slot.fill(draft); return Effect.void }
      dropped++
      return lost(draft, slot === "queue-full" ? `${queue} others wait for it` : "the host closes")
    }),
    unavailable: (of, why) => {
      refused++
      return new CallLogUnavailable({ serviceId: of.serviceId, ...only("member", of.member), why })
    },
    counts: () => ({ failed, dropped, refused, onFailure, queue })
  }
})
