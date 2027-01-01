// Hands the records of one host to its sink, one at a time and in order (references/core behaviours 23 and 24).
import { Cause, Clock, DateTime, Deferred, Duration, Effect, Exit, Fiber, Option, Queue, Scope, Struct } from "effect"
import { AuditWriteFailed, type AuditRecord, type AuditSink } from "./Audit.js"
import { only } from "./internal/only.js"
import { rescued } from "./internal/rescued.js"
import { storable } from "./internal/wellFormed.js"
import type * as Plugin from "./Plugin.js"
import type { Wired } from "./Port.js"

/** A record before it has an identity and a number. The writer adds what only it knows. */
export type RecordDraft = Omit<AuditRecord, "schemaVersion" | "recordId" | "hostId" | "auditSeq" | "timestamp" | "auditDropped" | "droppedSinceAck" | "sanitized">
/** What a record tells of a definition. */
export const versionOf = (def: Plugin.Declared | undefined) => ({ ...only("version", def?.meta?.version), ...only("digest", def?.meta?.digest) })
/** What waits behind a sink that does not answer. */
const CAPACITY = 1024

interface Pending {
  readonly content: Omit<AuditRecord, "auditSeq" | "auditDropped">
  readonly written: Deferred.Deferred<void>
  /** When it was queued, by the clock that nobody sets (BEH-BR-209). */
  readonly at: bigint
}
export interface AuditWriter {
  /** `make` runs when the record asks for its place in the order. Undefined when there was no room, or the writer has ended: the record is lost. */
  readonly add: (make: () => RecordDraft, recordId?: string) => Effect.Effect<{ readonly recordId: string; /** False once `timeouts.audit` has passed. */ readonly written: Effect.Effect<boolean> } | undefined>
  /** A record is lost that never came here: records may be missing from now on. Says nothing to the log. */
  readonly lose: (why: string) => Effect.Effect<void>
  /**
   * Somebody has looked, and says so. Only once the request for that is written, and with it all that came before; the record
   * that it is done then settles the count of the lost. What went wrong after the request had its place nobody has looked at,
   * so the latch stays set for that (BEH-BR-206).
   */
  readonly acknowledge: () => void
  readonly trail: () => Trail
  /** Runs `tell` each time that records may be missing. Nothing is added before the host runs, so it misses none if it is set by then. */
  readonly onLoss: (tell: Effect.Effect<void>) => void
}
/** Are records missing that nobody has acknowledged? `why`: the first thing that went wrong since. */
type Latch = { readonly state: "recording" } | { readonly state: "degraded"; readonly why: string }
export type Trail = Latch & {
  /** For lack of room, ever. */
  readonly dropped: number
  readonly lastNumbered: number
  readonly lastWritten: number
}
/** What is told of the trail, with those of its counts that somebody is shown. "unwired" without a writer, and so without counts. */
export const showing = <K extends "dropped" | "lastNumbered" | "lastWritten">(audit: Pick<AuditWriter, "trail"> | undefined, ...counts: ReadonlyArray<K>): { readonly state: "unwired" } | Pick<Trail, "state" | K> =>
  audit ? Struct.pick(audit.trail(), ["state", ...counts]) : { state: "unwired" }

/** Lives as long as the scope, whose end waits for what is left, at most `timeout`. */
export const makeAuditWriter = (options: { readonly sink: Wired<AuditSink["Service"]>; readonly hostId: string; readonly nextId: Effect.Effect<string>; readonly timeout: number }): Effect.Effect<AuditWriter, never, Scope.Scope> => Effect.gen(function* () {
  const queue = yield* Queue.unbounded<Pending>(), unwritten = new Set<Pending>(), watching = yield* Scope.make()
  let last: Pending | undefined, hasEnded = false, latch: Latch = { state: "recording" }, sinceRequest: Latch = latch, told = Effect.void
  let dropped = 0, droppedSinceAck = 0, lastNumbered = 0, lastWritten = 0

  const nameOf = ({ content: { operation, phase, target } }: Pending) => `the ${phase} record of ${operation}${target ? ` ${target.id}` : ""}`
  // A change whose request was not written is not made; a shutdown is.
  const matters = ({ content: { operation, phase } }: Pending) => phase !== "requested" || operation === "shutdown"
  const doubt = (why: string) => {
    const degraded: Latch = { state: "degraded", why }
    if (latch.state === "recording") latch = degraded
    if (sinceRequest.state === "recording") sinceRequest = degraded
  }
  const tell = Effect.suspend(() => Effect.forkDetach(told))
  /** What is said of a record is for the operator: a logger that fails must not end the writer, a close or a call. */
  const say = (log: Effect.Effect<void>) => Effect.ignoreCause(log)
  const degrade = (why: string) => Effect.suspend(() => {
    doubt(why)
    return Effect.andThen(say(Effect.logError(`Bridger: records may be missing from the audit trail: ${why}`)), tell)
  })
  const writer: AuditWriter = {
    trail: () => ({ ...latch, dropped, lastNumbered, lastWritten }),
    lose: (why) => Effect.suspend(() => { doubt(why); return Effect.asVoid(tell) }),
    acknowledge: () => { latch = sinceRequest },
    onLoss: (work) => { told = work },
    add: (make, given) => Effect.gen(function* () {
      const recordId = given ?? (yield* options.nextId), timestamp = DateTime.formatIso(yield* DateTime.now), at = yield* Clock.monotonicTimeNanos
      const draft = make(), acknowledges = draft.operation === "acknowledgeAuditDegraded"
      const content = storable({ schemaVersion: 1 as const, recordId, hostId: options.hostId, timestamp, ...draft, ...only("droppedSinceAck", acknowledges ? droppedSinceAck : undefined) })
      const pending: Pending = { content, written: Deferred.makeUnsafe(), at }
      if (hasEnded) {
        yield* degrade(`${nameOf(pending)} came after the host had closed`)
        return undefined
      }
      if (unwritten.size > CAPACITY) {
        dropped++
        droppedSinceAck++
        yield* degrade(`${nameOf(pending)} was dropped, as ${CAPACITY} others wait for the sink`)
        return undefined
      }
      // Told by this very record. One that found no room has told nobody.
      if (acknowledges && draft.phase === "completed") droppedSinceAck = 0
      if (acknowledges && draft.phase === "requested") sinceRequest = { state: "recording" }
      unwritten.add(pending)
      last = pending
      Queue.offerUnsafe(queue, pending)
      const written = Effect.map(Effect.timeoutOption(Deferred.await(pending.written), options.timeout), Option.isSome)
      if (!matters(pending)) return { recordId, written }
      const judged = Effect.tap(written, (inTime) => inTime ? Effect.void : degrade(`${nameOf(pending)} was not written in ${options.timeout} ms`))
      const watch = yield* Effect.forkIn(rescued(judged, Effect.as(degrade(`nobody can tell whether ${nameOf(pending)} was written in time: the clock has failed`), false)), watching)
      return { recordId, written: Fiber.join(watch) }
    })
  }

  const write = Effect.fnUntraced(function* (pending: Pending) {
    // Numbered here and only once: a number never belongs to two records, and none is skipped.
    let record: AuditRecord = Object.freeze({ ...pending.content, auditSeq: ++lastNumbered, auditDropped: dropped }), stub = false
    for (let delay = 100, tries = 1; ; tries++) {
      const exit = yield* Effect.exit(Effect.timeoutOrElse(Effect.suspend(() => options.sink.port.record(record)), { duration: options.timeout, orElse: () => Effect.fail(new AuditWriteFailed({ message: `no answer in ${options.timeout} ms` })) }))
      if (Exit.isSuccess(exit)) break
      if (tries === 1) yield* say(Effect.logWarning(`Bridger: the audit sink did not take ${nameOf(pending)}, number ${record.auditSeq}; it is tried again`, exit.cause))
      const error = Cause.squash(exit.cause)
      if (!stub && error instanceof AuditWriteFailed && error.permanent) {
        const { annotations: _, configChange: __, list: ___, reason: ____, ...rest } = record
        record = Object.freeze({ ...rest, error: { _tag: "UnrepresentableRecord", message: "the sink cannot store the record as it was" }, sanitized: true })
        stub = true
        continue
      }
      const pause = Effect.sleep(Math.min(delay, options.timeout))
      // By the clock of the machine when that of the host fails: without a pause it would try without end.
      yield* rescued(pause, Effect.provideService(pause, Clock.Clock, Clock.Clock.defaultValue()))
      delay *= 2
    }
    lastWritten = record.auditSeq
    unwritten.delete(pending)
    Deferred.doneUnsafe(pending.written, Exit.void)
  })
  const loop = yield* Effect.forkDetach(options.sink.runs({ kind: "told" })(Effect.forever(Effect.flatMap(Queue.take(queue), write))))

  /** Ends with the last record, or its time. Another may come meanwhile, and is then the last. */
  const emptied: Effect.Effect<void> = Effect.gen(function* () {
    while (last && unwritten.has(last)) {
      const left = Duration.subtract(Duration.millis(options.timeout), Duration.nanos((yield* Clock.monotonicTimeNanos) - last.at))
      if (!Duration.isPositive(left)) return
      yield* Effect.timeoutOption(Deferred.await(last.written), left)
    }
  })
  yield* Effect.addFinalizer(() => Effect.gen(function* () {
    yield* rescued(emptied, rescued(emptied, Effect.void))
    // Not awaited: a sink that cannot be interrupted would hold up the close.
    loop.interruptUnsafe()
    hasEnded = true
    yield* Scope.close(watching, Exit.void)
    if (unwritten.size > 0) doubt("records were lost as the host closed")
    for (const pending of unwritten) yield* say(Effect.logError(`Bridger: ${nameOf(pending)} is lost: the host closed before the audit sink took it`))
  }))
  return writer
})
