// Requests that wait for the authority (command 08, BEH-CM-057–063; INV-CM-009, ADR-CM-008): an action that commits the company is made anywhere, kept on disk, and
// decided once by the one place entitled to. `dispatch` stays the only path to a handler; the full dispatcher of command 02 is given here as a port.
import { isDeepStrictEqual } from "node:util"
import { Cause, Effect, Exit, Schema, Semaphore } from "effect"
import type { Actor } from "./gxp.js"

/** What storage would keep: undefined fields go, and a value JSON has no word for throws instead of changing silently. */
const asJson = (value: unknown): Schema.Json => JSON.parse(JSON.stringify(value, (_k, v) => { if (typeof v === "number" && !Number.isFinite(v)) throw new Error("not a JSON number"); return v }) ?? "null")
/** Deeper than 100 levels, a comparison with the stored copy could overflow, and an accepted request could never be answered again. */
const shallow = (value: unknown): boolean => { let level = [value]; for (let d = 0; d <= 100; d++) { level = level.flatMap((v) => typeof v === "object" && v !== null ? Object.values(v) : []); if (level.length === 0) return true } return false }
const Text = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200))
/** What crosses. It names no actor: the authority takes that from the connection it authenticated. `madeAt` is the sender's claim. */
export const RequestEnvelope = Schema.Struct({ requestId: Text, command: Text, version: Schema.Int, input: Schema.Json.check(Schema.makeFilter(shallow)), after: Schema.Array(Text).check(Schema.isMaxLength(100)), madeAt: Schema.Finite })
export type RequestEnvelope = typeof RequestEnvelope.Type
/** Accepted, Refused and Held are recorded by the authority before it answers. `Later` is not recorded and promises nothing: the sender keeps waiting. */
export const RequestAnswer = Schema.Union([
  Schema.TaggedStruct("Accepted", { output: Schema.Json }),
  Schema.TaggedStruct("Refused", { reason: Schema.String, detail: Schema.optionalKey(Schema.Json) }),
  Schema.TaggedStruct("Held", { draftId: Schema.String }),
  Schema.TaggedStruct("Later", { reason: Schema.String })
])
export type RequestAnswer = typeof RequestAnswer.Type
type Recorded = Exclude<RequestAnswer, { readonly _tag: "Later" }>

/** A command that may arrive as a request. Converters are pure and go from version n to n + 1 (as durable-bus BEH-DB-025). */
export interface RequestSpec {
  readonly command: string; readonly version: number; readonly input: Schema.Codec<any, any>
  readonly minVersion?: number; readonly upcast?: Readonly<Record<number, (input: any) => unknown>>
}
export interface AuthorityRecord {
  readonly requestId: string; readonly revision: number; readonly actor: Actor; readonly envelope: RequestEnvelope; readonly answer: Recorded; readonly at: number
  readonly approvalId?: string; readonly refusedBy?: string
}
export interface OutboxEntry {
  readonly requestId: string; readonly revision: number; readonly actorId: string; readonly envelope: RequestEnvelope
  readonly state: "waiting" | "held" | "accepted" | "refused"; readonly answer?: RequestAnswer; readonly attempts: number; readonly lastProblem?: string
}
/** The application's durable store, one per side. `transaction` commits on success and undoes everything otherwise. */
export interface RequestStore<Tx, R> {
  readonly transaction: <A, E>(body: (tx: Tx) => Effect.Effect<A, E>) => Effect.Effect<A, E>
  readonly get: (tx: Tx, requestId: string) => Effect.Effect<R | undefined>
  /** Writes `record` only if the stored revision is `expected` (0: there is none); false otherwise. */
  readonly save: (tx: Tx, record: R, expected: number) => Effect.Effect<boolean>
}
export interface OutboxStore<Tx> extends RequestStore<Tx, OutboxEntry> {
  /** Entries of one actor in the order they were first saved. */
  readonly list: (tx: Tx, actorId: string) => Effect.Effect<ReadonlyArray<OutboxEntry>>
}

export interface Approval { readonly draftId: string; readonly approvalId: string }
export interface DispatchCall<Tx> { readonly requestId: string; readonly command: string; readonly input: unknown; readonly actor: Actor; readonly approval?: Approval; readonly tx: Tx }
/** The ends of command 02 this file tells apart; any other failure or defect is not an answer. */
export type DispatchFailure =
  | { readonly _tag: "CommandRefused"; readonly reason: string } | { readonly _tag: "CommandVetoed"; readonly reason: string }
  | { readonly _tag: "CommandDeferred"; readonly draftId: string }
  | { readonly _tag: "HandlerError"; readonly error: { readonly _tag: string }; readonly retryable: boolean }
  | { readonly _tag: "CommandTimeout" | "ToolChanged" | "ApprovalMismatch" | "CommandWrapperFailed" }

const NOT_A_DECISION = new Set(["gate-defect", "gate-timeout", "receipts-unavailable"])
const later = (reason: string): RequestAnswer => ({ _tag: "Later", reason })
/** The rule said no even when its explanation cannot be written down. */
const detailOf = (error: unknown): { readonly detail?: Schema.Json } => { try { return { detail: asJson(error) } } catch { return {} } }
const answerTo = (e: DispatchFailure): RequestAnswer => {
  switch (e?._tag) {
    case "CommandRefused": return NOT_A_DECISION.has(e.reason) ? later(e.reason) : { _tag: "Refused", reason: e.reason }
    case "CommandVetoed": return { _tag: "Refused", reason: e.reason }
    case "CommandDeferred": return { _tag: "Held", draftId: e.draftId }
    case "HandlerError": return e.retryable ? later(e.error._tag) : { _tag: "Refused", reason: e.error._tag, ...detailOf(e.error) }
    default: return later(e?._tag ?? "failed")
  }
}
const sameRequest = (r: AuthorityRecord, e: RequestEnvelope, actor: Actor) => r.actor.id === actor.id && isDeepStrictEqual(contentOf(r.envelope), contentOf(e))
const contentOf = (e: RequestEnvelope) => JSON.parse(JSON.stringify([e.command, e.version, e.input, e.after]))
/** Leaves a transaction undone and carries out why. */
class Undone { constructor(readonly answer: RequestAnswer | "raced") {} }

export interface AuthorityOptions<Tx> {
  readonly store: RequestStore<Tx, AuthorityRecord>
  /** The commands that may arrive as requests, now: a withdrawn plugin's command is not found, and its requests wait. */
  readonly spec: (command: string) => RequestSpec | undefined
  readonly dispatch: (call: DispatchCall<Tx>) => Effect.Effect<unknown, DispatchFailure>
  readonly now: () => number
}

export const makeAuthority = <Tx>(o: AuthorityOptions<Tx>) => {
  const { store } = o
  const undo = (answer: RequestAnswer | "raced") => Effect.fail(new Undone(answer))

  /** Success is an acceptance, still uncommitted. Everything else undoes the transaction. */
  const judge = (tx: Tx, env: RequestEnvelope, actor: Actor, approval?: Approval) => Effect.gen(function* () {
    const spec = o.spec(env.command)
    if (!spec) return yield* undo(later("unknown-command"))
    if (env.version > spec.version) return yield* undo(later("newer-version"))
    if (env.version < (spec.minVersion ?? 1)) return yield* undo({ _tag: "Refused", reason: "version-too-old", detail: { version: env.version, oldest: spec.minVersion ?? 1 } })
    let waits = false
    for (const id of env.after) {
      const before = yield* store.get(tx, id)
      if (!before || before.actor.id !== actor.id || before.answer._tag === "Held") waits = true
      else if (before.answer._tag === "Refused") return yield* undo({ _tag: "Refused", reason: "after-refused", detail: { requestId: id } })
    }
    if (waits) return yield* undo(later("after-waiting"))
    const converted = yield* Effect.exit(Effect.try({ try: () => { let v: unknown = structuredClone(env.input);       // the record keeps what was sent, whatever a converter or a handler does to its copy
      for (let n = env.version; n < spec.version; n++) v = spec.upcast![n]!(v); return v }, catch: (e) => e })
      .pipe(Effect.flatMap((v) => Schema.decodeUnknownEffect(spec.input)(v))))
    // An old input that no longer reads is our converter's fault, not the author's: fixing it must still let the request through.
    if (Exit.isFailure(converted)) return yield* undo(env.version < spec.version ? later("converter-failed") : Cause.hasDies(converted.cause) || !Cause.hasFails(converted.cause) ? later("failed") : { _tag: "Refused", reason: "input-invalid" })
    const output = yield* o.dispatch({ requestId: env.requestId, command: env.command, input: converted.value, actor, tx, ...(approval ? { approval } : {}) })
      .pipe(Effect.catch((e) => undo(answerTo(e))))
    // Undone, not accepted: an order must not exist whose answer could not be recorded.
    return { _tag: "Accepted", output: yield* Effect.try({ try: () => asJson(output), catch: () => new Undone(later("output-invalid")) }) } as const
  })

  /** Runs `attempt` in one transaction; a refusal or a hold is written in a second one, once the first is undone. */
  const settle = (requestId: string, attempt: (tx: Tx) => Effect.Effect<RequestAnswer, Undone>, record: (tx: Tx, a: Recorded) => Effect.Effect<boolean>) => Effect.gen(function* () {
    for (let i = 0; i < 3; i++) {
      const first = yield* Effect.exit(store.transaction(attempt))
      if (Exit.isSuccess(first)) return first.value
      const why = Cause.squash(first.cause)
      if (!(why instanceof Undone)) {
        yield* Effect.logError(`request ${requestId} could not be decided`, (why as { _tag?: string })?._tag ?? "defect")
        return later("failed")
      }
      const { answer } = why
      if (answer === "raced") continue
      if (answer._tag === "Later") return answer
      const second = yield* Effect.exit(store.transaction((tx) => record(tx, answer)))
      if (Exit.isFailure(second)) return later("failed")
      if (second.value) return answer
    }
    return later("busy")
  })

  /** `actor` is the authenticated author of the connection, never a claim of the envelope. */
  const receive = (raw: unknown, actor: Actor): Effect.Effect<RequestAnswer> => Effect.gen(function* () {
    const read = yield* Effect.exit(Schema.decodeUnknownEffect(RequestEnvelope)(raw))
    if (Exit.isFailure(read)) return later("malformed")
    const env = read.value, fresh = (answer: Recorded): AuthorityRecord => ({ requestId: env.requestId, revision: 1, actor, envelope: env, answer, at: o.now() })
    return yield* settle(env.requestId, (tx) => Effect.gen(function* () {
      const known = yield* store.get(tx, env.requestId)
      if (known) return sameRequest(known, env, actor) ? known.answer : later("id-in-use")
      const answer = yield* judge(tx, env, actor)
      return (yield* store.save(tx, fresh(answer), 0)) ? answer : yield* undo("raced")
    }), (tx, answer) => store.save(tx, fresh(answer), 0))
  })

  const onHeld = (requestId: string, f: (tx: Tx, r: AuthorityRecord) => Effect.Effect<RequestAnswer, Undone>, extra: Partial<AuthorityRecord>) => Effect.gen(function* () {
    let held: AuthorityRecord | undefined
    const next = (answer: Recorded): AuthorityRecord => ({ ...held!, ...(answer._tag === "Held" ? {} : extra), answer, revision: held!.revision + 1, at: o.now() })
    return yield* settle(requestId, (tx) => Effect.gen(function* () {
      held = yield* store.get(tx, requestId)
      if (!held) return later("unknown-request")
      if (held.answer._tag !== "Held") return held.answer                      // decided already: the second person reads what was decided
      const answer = yield* f(tx, held)
      if (answer._tag === "Later") return answer
      return (yield* store.save(tx, next(answer), held.revision)) ? answer : yield* undo("raced")
    }), (tx, answer) => store.save(tx, next(answer), held!.revision))
  })
  /** Dispatches a held request again, whole: with the approval of its draft, or with none to have a fresh draft made. */
  const reconsider = (requestId: string, approval?: Approval): Effect.Effect<RequestAnswer> => onHeld(requestId, (tx, r) =>
    approval && r.answer._tag === "Held" && r.answer.draftId !== approval.draftId ? Effect.succeed(later("another-draft")) : judge(tx, r.envelope, r.actor, approval),
    approval ? { approvalId: approval.approvalId } : {})
  const refuse = (requestId: string, reason: string, by: Actor): Effect.Effect<RequestAnswer> => reason.trim() === "" || by.id.trim() === "" || by.kind !== "user"
    ? Effect.die(new Error("requests: a refusal needs a reason and the person who gives it"))
    : onHeld(requestId, () => Effect.succeed({ _tag: "Refused", reason }), { refusedBy: by.id })
  return { receive, reconsider, refuse }
}

export interface OutboxOptions<Tx> {
  readonly store: OutboxStore<Tx>
  /** One exchange with the authority; it fails when no answer came, whether or not the request arrived. */
  readonly send: (envelope: RequestEnvelope) => Effect.Effect<unknown, unknown>
  readonly newId: () => string
  readonly now: () => number
  /** Per exchange, in ms. */
  readonly timeout: number
}
const settled = (e: OutboxEntry) => e.state === "accepted" || e.state === "refused"
const STATE = { Accepted: "accepted", Refused: "refused", Held: "held", Later: "waiting" } as const

export const makeOutbox = <Tx>(o: OutboxOptions<Tx>) => {
  const { store } = o, one = Semaphore.makeUnsafe(1)
  /** On disk once this returns. `tx` joins the caller's own transaction, for what the screen shows as provisional. */
  const submit = (spec: RequestSpec, input: unknown, by: { readonly actorId: string; readonly after?: ReadonlyArray<string>; readonly tx?: Tx }) => Effect.gen(function* () {
    const encoded = yield* Schema.encodeUnknownEffect(spec.input)(input), json = yield* Effect.exit(Effect.try(() => asJson(encoded)))       // what JSON cannot hold fails below, as a SchemaError
    const envelope = yield* Schema.decodeUnknownEffect(RequestEnvelope)({ requestId: o.newId(), command: spec.command, version: spec.version, input: Exit.isSuccess(json) ? json.value : encoded, after: by.after ?? [], madeAt: o.now() })
    const write = (tx: Tx) => Effect.gen(function* () {
      for (const id of envelope.after) if ((yield* store.get(tx, id))?.actorId !== by.actorId) return yield* Effect.die(new Error(`requests: ${id} is not an earlier request of this author`))
      if (!(yield* store.save(tx, { requestId: envelope.requestId, revision: 1, actorId: by.actorId, envelope, state: "waiting", attempts: 0 }, 0))) return yield* Effect.die(new Error("requests: the new identifier is already used"))
    })
    yield* by.tx === undefined ? store.transaction(write) : write(by.tx)
    return envelope.requestId
  })
  const note = (requestId: string, answer: RequestAnswer | undefined, problem?: string) => store.transaction((tx) => Effect.gen(function* () {
    const e = yield* store.get(tx, requestId)
    if (!e || settled(e)) return                                               // an answer that comes late never reopens a decided request
    const kept = answer && answer._tag !== "Later" ? { state: STATE[answer._tag], answer } : {}
    const { lastProblem: _, ...rest } = e
    yield* store.save(tx, { ...rest, ...kept, attempts: e.attempts + 1, revision: e.revision + 1, ...(problem !== undefined ? { lastProblem: problem } : {}) }, e.revision)
  }))
  /** Sends what one author still waits for, held requests included, oldest first. Three silences in a row mean there is no network. */
  const flush = (actorId: string) => one.withPermits(1)(Effect.gen(function* () {
    let silences = 0
    for (const { requestId } of (yield* store.transaction((tx) => store.list(tx, actorId))).filter((x) => !settled(x))) {
      const e = yield* store.transaction((tx) => store.get(tx, requestId))
      if (!e || settled(e)) continue                                           // decided since, through another outbox on this store
      const got = yield* Effect.exit(Effect.suspend(() => o.send(e.envelope)).pipe(Effect.flatMap((a) => Schema.decodeUnknownEffect(RequestAnswer)(a)), Effect.timeout(o.timeout)))
      if (Exit.isFailure(got)) {
        yield* note(e.requestId, undefined, "no-answer")
        // shortcut: three requests in a row that each break the exchange stop the ones behind them; rotate the order if that is ever seen
        if (++silences === 3) return
        continue
      }
      silences = 0
      yield* note(e.requestId, got.value, got.value._tag === "Later" ? got.value.reason : undefined)
    }
  }))
  const entries = (actorId: string) => store.transaction((tx) => store.list(tx, actorId))
  return { submit, flush, entries }
}
