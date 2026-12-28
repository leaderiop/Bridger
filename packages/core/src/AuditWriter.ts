// Hands the records of one host to its sink, one at a time and in order (references/core behaviours 23 and 24).
import { Cause, Clock, Deferred, Effect, Exit, Fiber, Option, Queue, Scope } from "effect"
import { AuditWriteFailed, type AuditRecord, type AuditSink } from "./Audit.js"
import { wellFormed } from "./internal/wellFormed.js"

/** A record before it has an identity and a number. */
export type RecordDraft = Omit<AuditRecord, "schemaVersion" | "recordId" | "hostId" | "auditSeq" | "timestamp" | "auditDropped" | "sanitized">
/** What waits behind a sink that does not answer. */
const CAPACITY = 1024

interface Pending {
  readonly content: Omit<AuditRecord, "auditSeq" | "auditDropped">
  readonly written: Deferred.Deferred<void>
}
export interface AuditWriter {
  /** `make` runs when the record takes its place in the order. Undefined when there was no room: the record is lost. */
  readonly add: (make: () => RecordDraft, recordId?: string) => Effect.Effect<{ readonly recordId: string; /** False once `auditTimeout` has passed. */ readonly written: Effect.Effect<boolean> } | undefined>
  /** The latch, with what set it: records may be missing. */
  degraded: string | undefined
  /** For lack of room, ever and since the last acknowledgement. */
  dropped: number
  sinceAck: number
  lastNumbered: number
  lastWritten: number
  /** Shows the latch and the count; set by the host. */
  changed: Effect.Effect<void>
}

/** A copy that nobody can change, with every string fit for UTF-8. */
const frozen = <A>(value: A): A => (typeof value === "string" ? wellFormed(value)
  : Array.isArray(value) ? Object.freeze(value.map(frozen))
  : typeof value === "object" && value !== null ? Object.freeze(Object.fromEntries(Object.entries(value).map(([name, x]) => [name, frozen(x)])))
  : value) as A

/** Lives as long as the scope, whose end waits for what is left, at most `timeout`. */
export const makeAuditWriter = (options: { readonly sink: AuditSink["Service"]; readonly hostId: string; readonly nextId: Effect.Effect<string>; readonly timeout: number }): Effect.Effect<AuditWriter, never, Scope.Scope> => Effect.gen(function* () {
  const queue = yield* Queue.unbounded<Pending>(), unwritten = new Set<Pending>(), watching = yield* Scope.make()
  let last: Deferred.Deferred<void> | undefined

  const nameOf = ({ content: { operation, phase, target } }: Pending) => `the ${phase} record of ${operation}${target ? ` ${target.id}` : ""}`
  // A change whose request was not written is not made; a shutdown is.
  const matters = ({ content: { operation, phase } }: Pending) => phase !== "requested" || operation === "shutdown"
  const degrade = (why: string) => Effect.suspend(() => {
    writer.degraded ??= why
    return Effect.andThen(Effect.logError(`Bridger: records may be missing from the audit trail: ${why}`), Effect.forkDetach(writer.changed))
  })
  const writer: AuditWriter = {
    degraded: undefined, dropped: 0, sinceAck: 0, lastNumbered: 0, lastWritten: 0, changed: Effect.void,
    add: (make, given) => Effect.gen(function* () {
      const recordId = given ?? (yield* options.nextId), timestamp = new Date(yield* Clock.currentTimeMillis).toISOString()
      const raw = { schemaVersion: 1 as const, recordId, hostId: options.hostId, timestamp, ...make() }, content = frozen(raw)
      const pending: Pending = { content: JSON.stringify(content) === JSON.stringify(raw) ? content : Object.freeze({ ...content, sanitized: true as const }), written: Deferred.makeUnsafe() }
      if (unwritten.size > CAPACITY) {
        writer.dropped++
        writer.sinceAck++
        yield* degrade(`${nameOf(pending)} was dropped, as ${CAPACITY} others wait for the sink`)
        return undefined
      }
      unwritten.add(pending)
      last = pending.written
      Queue.offerUnsafe(queue, pending)
      const written = Effect.map(Effect.timeoutOption(Deferred.await(pending.written), options.timeout), Option.isSome)
      if (!matters(pending)) return { recordId, written }
      const watch = yield* Effect.forkIn(Effect.tap(written, (inTime) => inTime ? Effect.void : degrade(`${nameOf(pending)} was not written in ${options.timeout} ms`)), watching)
      return { recordId, written: Fiber.join(watch) }
    })
  }

  const write = (pending: Pending) => Effect.gen(function* () {
    // Numbered here and only once: a number never belongs to two records, and none is skipped.
    let record: AuditRecord = Object.freeze({ ...pending.content, auditSeq: ++writer.lastNumbered, auditDropped: writer.dropped }), stub = false
    for (let delay = 100, tries = 1; ; tries++) {
      const exit = yield* Effect.exit(Effect.timeoutOrElse(Effect.suspend(() => options.sink.record(record)), { duration: options.timeout, orElse: () => Effect.fail(new AuditWriteFailed({ message: `no answer in ${options.timeout} ms` })) }))
      if (Exit.isSuccess(exit)) break
      if (tries === 1) yield* Effect.logWarning(`Bridger: the audit sink did not take ${nameOf(pending)}, number ${record.auditSeq}; it is tried again`, exit.cause)
      const error = Cause.squash(exit.cause)
      if (!stub && error instanceof AuditWriteFailed && error.permanent) {
        const { configChange: _, reason: __, ...rest } = record
        record = Object.freeze({ ...rest, error: { _tag: "UnrepresentableRecord", message: "the sink cannot store the record as it was" }, sanitized: true })
        stub = true
        continue
      }
      yield* Effect.sleep(Math.min(delay, options.timeout))
      delay *= 2
    }
    writer.lastWritten = record.auditSeq
    unwritten.delete(pending)
    Deferred.doneUnsafe(pending.written, Exit.void)
  })
  const loop = yield* Effect.forkDetach(Effect.forever(Effect.flatMap(Queue.take(queue), write)))

  yield* Effect.addFinalizer(() => Effect.gen(function* () {
    if (last) yield* Effect.timeoutOption(Deferred.await(last), options.timeout)
    // Not awaited: a sink that cannot be interrupted would hold up the close.
    loop.interruptUnsafe()
    yield* Scope.close(watching, Exit.void)
    if (unwritten.size > 0) writer.degraded ??= "records were lost as the host closed"
    for (const pending of unwritten) yield* Effect.logError(`Bridger: ${nameOf(pending)} is lost: the host closed before the audit sink took it`)
  }))
  return writer
})
