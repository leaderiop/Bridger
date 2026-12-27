// Requests that wait for the authority (command 08, BEH-CM-057–065; INV-CM-009, INV-CM-010, ADR-CM-008, ADR-CM-009): an action that commits the company is made anywhere, kept on disk, and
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
  // `restored`: accepted before the authority went back to a backup, which lost it; `draftId` is then the request's own identifier
  Schema.TaggedStruct("Held", { draftId: Schema.String, restored: Schema.optionalKey(Schema.Literal(true)) }),
  Schema.TaggedStruct("Later", { reason: Schema.String })
])
export type RequestAnswer = typeof RequestAnswer.Type
type Recorded = Exclude<RequestAnswer, { readonly _tag: "Later" }>
const Decision = Schema.Union([RequestAnswer.members[0], RequestAnswer.members[1]])
/** An answer that settles a request. */
export type Decision = typeof Decision.Type
/** One exchange: the envelope, the generation of the authority the sender believes it speaks to, what an earlier generation decided, as the sender was told, and whether the author takes the request back. */
export const RequestMessage = Schema.Struct({ ...RequestEnvelope.fields, generation: Text, decided: Schema.optionalKey(Decision), withdraw: Schema.optionalKey(Schema.Literal(true)) })
export type RequestMessage = typeof RequestMessage.Type
/** The period between two restores of the authority's data. While `restoring`, nothing new is decided. */
export interface Generation { readonly id: string; readonly restoring: boolean }

/** A command that may arrive as a request. Converters are pure and go from version n to n + 1 (as durable-bus BEH-DB-025). */
export interface RequestSpec {
  readonly command: string; readonly version: number; readonly input: Schema.Codec<any, any>
  readonly minVersion?: number; readonly upcast?: Readonly<Record<number, (input: any) => unknown>>
}
export interface AuthorityRecord {
  readonly requestId: string; readonly revision: number; readonly actor: Actor; readonly envelope: RequestEnvelope; readonly answer: Recorded; readonly at: number
  readonly approvalId?: string; readonly refusedBy?: string
  /** What the sender was told before a restore lost it, and the person who then had it decided again. */
  readonly restored?: Decision; readonly restoredBy?: string
}
export interface OutboxEntry {
  readonly requestId: string; readonly revision: number; readonly actorId: string; readonly envelope: RequestEnvelope
  readonly state: "waiting" | "held" | "accepted" | "refused"; readonly answer?: RequestAnswer; readonly attempts: number; readonly lastProblem?: string
  /** The last decision told, and the generation that took it. It stays while a later generation looks at the request again. */
  readonly decided?: Decision; readonly generation?: string
  /** The author took it back. Only the authority can say whether that came in time. */
  readonly withdrawing?: true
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
export interface DispatchCall<Tx> { readonly requestId: string; readonly command: string; readonly input: unknown; readonly actor: Actor; readonly approval?: Approval; readonly tx: Tx
  /** What this request gave before a restore lost it (its order number, say). Its effects outside the store may exist already. */
  readonly restored?: Schema.Json }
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
const WITHDRAWN = { _tag: "Refused", reason: "withdrawn" } as const
const isPerson = (by: Actor | undefined): by is Actor => by?.kind === "user" && by.id.trim() !== ""
const contentOf = (e: RequestEnvelope) => JSON.parse(JSON.stringify([e.command, e.version, e.input, e.after]))
/** Leaves a transaction undone and carries out why. */
class Undone { constructor(readonly answer: RequestAnswer | "raced") {} }

export interface AuthorityOptions<Tx> {
  readonly store: RequestStore<Tx, AuthorityRecord>
  /** The commands that may arrive as requests, now: a withdrawn plugin's command is not found, and its requests wait. */
  readonly spec: (command: string) => RequestSpec | undefined
  readonly dispatch: (call: DispatchCall<Tx>) => Effect.Effect<unknown, DispatchFailure>
  readonly now: () => number
  /** Kept with the data. Restoring a backup must change it before the authority answers anyone. */
  readonly generation: (tx: Tx) => Effect.Effect<Generation>
  /** The state of an action that is no request here (a fact, a command decided elsewhere). `undefined`: not known, and it waits. */
  readonly prior?: (tx: Tx, id: string, actor: Actor) => Effect.Effect<"done" | "refused" | "waiting" | undefined>
}

export const makeAuthority = <Tx>(o: AuthorityOptions<Tx>) => {
  const { store } = o
  const undo = (answer: RequestAnswer | "raced") => Effect.fail(new Undone(answer))

  /** Success is an acceptance, still uncommitted. Everything else undoes the transaction. */
  const judge = (tx: Tx, env: RequestEnvelope, actor: Actor, approval?: Approval, restored?: Decision) => Effect.gen(function* () {
    const spec = o.spec(env.command)
    if (!spec) return yield* undo(later("unknown-command"))
    if (env.version > spec.version) return yield* undo(later("newer-version"))
    if (env.version < (spec.minVersion ?? 1)) return yield* undo({ _tag: "Refused", reason: "version-too-old", detail: { version: env.version, oldest: spec.minVersion ?? 1 } })
    let waits = false
    for (const id of env.after) {
      const before = yield* store.get(tx, id)
      const state = before ? (before.actor.id !== actor.id || before.answer._tag === "Held" ? "waiting" : before.answer._tag === "Refused" ? "refused" : "done") : o.prior ? yield* o.prior(tx, id, actor) : undefined
      if (state === "refused") return yield* undo({ _tag: "Refused", reason: "after-refused", detail: { requestId: id } })
      if (state !== "done") waits = true
    }
    if (waits) return yield* undo(later("after-waiting"))
    const converted = yield* Effect.exit(Effect.try({ try: () => { let v: unknown = structuredClone(env.input);       // the record keeps what was sent, whatever a converter or a handler does to its copy
      for (let n = env.version; n < spec.version; n++) v = spec.upcast![n]!(v); return v }, catch: (e) => e })
      .pipe(Effect.flatMap((v) => Schema.decodeUnknownEffect(spec.input)(v))))
    // An old input that no longer reads is our converter's fault, not the author's: fixing it must still let the request through.
    if (Exit.isFailure(converted)) return yield* undo(env.version < spec.version ? later("converter-failed") : Cause.hasDies(converted.cause) || !Cause.hasFails(converted.cause) ? later("failed") : { _tag: "Refused", reason: "input-invalid" })
    const output = yield* o.dispatch({ requestId: env.requestId, command: env.command, input: converted.value, actor, tx, ...(approval ? { approval } : {}), ...(restored?._tag === "Accepted" ? { restored: restored.output } : {}) })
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
    const read = yield* Effect.exit(Schema.decodeUnknownEffect(RequestMessage)(raw))
    if (Exit.isFailure(read)) return later("malformed")
    const { generation, decided, withdraw, ...env } = read.value, fresh = (answer: Recorded): AuthorityRecord => ({ requestId: env.requestId, revision: 1, actor, envelope: env, answer, at: o.now(), ...(decided ? { restored: decided } : {}) })
    return yield* settle(env.requestId, (tx) => Effect.gen(function* () {
      const current = yield* o.generation(tx)
      if (generation !== current.id) return later("generation-changed")
      const known = yield* store.get(tx, env.requestId)
      if (known && !sameRequest(known, env, actor)) return later("id-in-use")
      // Decided before a restore lost it. A refusal stands; an acceptance may have left traces outside (an order at the supplier), so a person looks first.
      const brought: Recorded | undefined = decided && (decided._tag === "Refused" ? decided : { _tag: "Held", draftId: env.requestId, restored: true })
      if (known) {
        // Its author gives no claim, so was told of no decision; one held since a restore may exist outside and stays with a person.
        if (withdraw && !decided && known.answer._tag === "Held" && !known.restored) {
          if (current.restoring) return later("restoring")
          return (yield* store.save(tx, { ...known, answer: WITHDRAWN, revision: known.revision + 1, at: o.now() }, known.revision)) ? WITHDRAWN : yield* undo("raced")
        }
        if (!decided || isDeepStrictEqual(decided, known.answer) || isDeepStrictEqual(decided, known.restored)) return known.answer
        // The backup is older than what the sender was told. A decision it holds has its effect in the data: it stays, with the other beside it for a person.
        const answer = known.answer._tag === "Held" ? brought! : known.answer
        return (yield* store.save(tx, { ...known, answer, restored: decided, revision: known.revision + 1, at: o.now() }, known.revision)) ? answer : yield* undo("raced")
      }
      const answer: Recorded = brought ? brought : current.restoring ? yield* undo(later("restoring")) : withdraw ? WITHDRAWN : yield* judge(tx, env, actor)      // recorded even when never seen: a late copy must find it
      return (yield* store.save(tx, fresh(answer), 0)) ? answer : yield* undo("raced")
    }), (tx, answer) => store.save(tx, fresh(answer), 0))
  })

  const onHeld = (requestId: string, f: (tx: Tx, r: AuthorityRecord) => Effect.Effect<RequestAnswer, Undone>, extra: Partial<AuthorityRecord>, by?: Actor) => Effect.gen(function* () {
    let held: AuthorityRecord | undefined
    const next = (answer: Recorded): AuthorityRecord => ({ ...held!, ...(answer._tag === "Held" ? {} : extra), ...(held!.answer._tag === "Held" && held!.answer.restored && isPerson(by) ? { restoredBy: by.id } : {}), answer, revision: held!.revision + 1, at: o.now() })
    return yield* settle(requestId, (tx) => Effect.gen(function* () {
      held = yield* store.get(tx, requestId)
      if (!held) return later("unknown-request")
      if (held.answer._tag !== "Held") return held.answer                      // decided already: the second person reads what was decided
      // Its author may have been told a decision the backup does not hold: they must be heard first.
      if (!held.restored && (yield* o.generation(tx)).restoring) return later("restoring")
      const answer = yield* f(tx, held)
      if (answer._tag === "Later") return answer
      return (yield* store.save(tx, next(answer), held.revision)) ? answer : yield* undo("raced")
    }), (tx, answer) => store.save(tx, next(answer), held!.revision))
  })
  /** Dispatches a held request again, whole: with the approval of its draft, or with none to have a fresh draft made. One held since a restore needs `by`, the person who checked it. */
  const reconsider = (requestId: string, approval?: Approval, by?: Actor): Effect.Effect<RequestAnswer> => onHeld(requestId, (tx, r) => {
    const held = r.answer as Extract<RequestAnswer, { _tag: "Held" }>
    if (held.restored && !isPerson(by)) return Effect.succeed(later("needs-a-person"))
    return approval && held.draftId !== approval.draftId ? Effect.succeed(later("another-draft")) : judge(tx, r.envelope, r.actor, approval, r.restored).pipe(
      // What was accepted once may exist outside: only a person's `refuse` ends it, never a rule.
      Effect.catch((e) => undo(r.restored?._tag === "Accepted" && e.answer !== "raced" && e.answer._tag === "Refused" ? later(e.answer.reason) : e.answer)))
  }, { ...(approval ? { approvalId: approval.approvalId } : {}) }, by)
  const refuse = (requestId: string, reason: string, by: Actor): Effect.Effect<RequestAnswer> => reason.trim() === "" || !isPerson(by)
    ? Effect.die(new Error("requests: a refusal needs a reason and the person who gives it"))
    : onHeld(requestId, () => Effect.succeed({ _tag: "Refused", reason }), { refusedBy: by.id })
  return { receive, reconsider, refuse }
}

export interface OutboxOptions<Tx> {
  readonly store: OutboxStore<Tx>
  /** One exchange with the authority; it fails when no answer came, whether or not the request arrived. */
  readonly send: (message: RequestMessage) => Effect.Effect<unknown, unknown>
  /** Asks the authority for its generation; it fails when there is no answer. */
  readonly generation: () => Effect.Effect<string, unknown>
  /** Whether `id` is an earlier action of this author kept outside this outbox (a fact, say), so that a request may depend on it. */
  readonly prior?: (tx: Tx, id: string, actorId: string) => Effect.Effect<boolean>
  readonly newId: () => string
  readonly now: () => number
  /** Per exchange, in ms. */
  readonly timeout: number
}
const settled = (e: OutboxEntry) => e.state === "accepted" || e.state === "refused"
const settledIn = (e: OutboxEntry, generation: string) => settled(e) && e.generation === generation
const STATE = { Accepted: "accepted", Refused: "refused", Held: "held", Later: "waiting" } as const

export const makeOutbox = <Tx>(o: OutboxOptions<Tx>) => {
  const { store } = o, one = Semaphore.makeUnsafe(1)
  /** On disk once this returns. `tx` joins the caller's own transaction, for what the screen shows as provisional. */
  const submit = (spec: RequestSpec, input: unknown, by: { readonly actorId: string; readonly after?: ReadonlyArray<string>; readonly tx?: Tx }) => Effect.gen(function* () {
    const encoded = yield* Schema.encodeUnknownEffect(spec.input)(input), json = yield* Effect.exit(Effect.try(() => asJson(encoded)))       // what JSON cannot hold fails below, as a SchemaError
    const envelope = yield* Schema.decodeUnknownEffect(RequestEnvelope)({ requestId: o.newId(), command: spec.command, version: spec.version, input: Exit.isSuccess(json) ? json.value : encoded, after: by.after ?? [], madeAt: o.now() })
    const write = (tx: Tx) => Effect.gen(function* () {
      for (const id of envelope.after) {
        const known = yield* store.get(tx, id)
        if (known ? known.actorId === by.actorId : o.prior ? yield* o.prior(tx, id, by.actorId) : false) continue
        return yield* Effect.die(new Error(`requests: ${id} is not an earlier request of this author`))
      }
      if (!(yield* store.save(tx, { requestId: envelope.requestId, revision: 1, actorId: by.actorId, envelope, state: "waiting", attempts: 0 }, 0))) return yield* Effect.die(new Error("requests: the new identifier is already used"))
    })
    yield* by.tx === undefined ? store.transaction(write) : write(by.tx)
    return envelope.requestId
  })
  /** Takes back a request nobody decided yet, as far as this computer knows. `false`: too late, the entry holds the decision. The next `flush` tells the authority, whose answer counts. */
  const withdraw = (requestId: string, actorId: string): Effect.Effect<boolean> => store.transaction((tx) => Effect.gen(function* () {
    const e = yield* store.get(tx, requestId)
    if (e?.actorId !== actorId) return yield* Effect.die(new Error(`requests: ${requestId} is not a request of this author`))
    if (settled(e) || e.decided) return false
    return e.withdrawing || (yield* store.save(tx, { ...e, withdrawing: true, revision: e.revision + 1 }, e.revision)) ? true : undefined
  })).pipe(Effect.flatMap((done) => done === undefined ? withdraw(requestId, actorId) : Effect.succeed(done)))
  const note = (sent: OutboxEntry, generation: string, answer: RequestAnswer | undefined, problem?: string) => store.transaction((tx) => Effect.gen(function* () {
    const e = yield* store.get(tx, sent.requestId)
    // An answer that comes late never reopens a decided request: only a newer generation asked about this very revision does.
    if (!e || (settled(e) && (e.revision !== sent.revision || e.generation === generation))) return
    const { lastProblem: _, ...rest } = e
    const kept = !answer || answer._tag === "Later" ? {} : { state: STATE[answer._tag], answer, ...(answer._tag === "Held" ? {} : { decided: answer, generation }) }
    yield* store.save(tx, { ...rest, ...kept, attempts: e.attempts + 1, revision: e.revision + 1, ...(problem !== undefined ? { lastProblem: problem } : {}) }, e.revision)
  }))
  /**
   * Sends what one author still waits for, held requests included, oldest first, and what an earlier generation of the authority decided.
   * No generation, or three silences in a row, means there is no network.
   */
  const flush = (actorId: string) => one.withPermits(1)(Effect.gen(function* () {
    const asked = yield* Effect.exit(Effect.suspend(o.generation).pipe(Effect.flatMap((g) => Schema.decodeUnknownEffect(Text)(g)), Effect.timeout(o.timeout)))
    if (Exit.isFailure(asked)) return
    const generation = asked.value
    let silences = 0
    for (const { requestId } of (yield* store.transaction((tx) => store.list(tx, actorId))).filter((x) => !settledIn(x, generation))) {
      const e = yield* store.transaction((tx) => store.get(tx, requestId))
      if (!e || settledIn(e, generation)) continue                             // decided since, through another outbox on this store
      const message: RequestMessage = { ...e.envelope, generation, ...(e.decided && e.generation !== generation ? { decided: e.decided } : {}), ...(e.withdrawing ? { withdraw: true } : {}) }
      const got = yield* Effect.exit(Effect.suspend(() => o.send(message)).pipe(Effect.flatMap((a) => Schema.decodeUnknownEffect(RequestAnswer)(a)), Effect.timeout(o.timeout)))
      if (Exit.isFailure(got)) {
        yield* note(e, generation, undefined, "no-answer")
        // shortcut: three requests in a row that each break the exchange stop the ones behind them; rotate the order if that is ever seen
        if (++silences === 3) return
        continue
      }
      silences = 0
      yield* note(e, generation, got.value, got.value._tag === "Later" ? got.value.reason : undefined)
    }
  }))
  const entries = (actorId: string) => store.transaction((tx) => store.list(tx, actorId))
  return { submit, withdraw, flush, entries }
}
