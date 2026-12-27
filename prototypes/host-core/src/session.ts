// The remote session over a `Connection` (remote 02 and 04): an epoch per session, calls and results carrying it, a stale epoch
// refused at both ends (BEH-RM-011), heartbeat (BEH-RM-025) and a link that opens a fresh session after one ends (BEH-RM-010, 029).
import { Clock, Deferred, Effect, Fiber, Option, Queue, Ref, type Scope } from "effect"
import type { WireSide } from "./handshake.js"
import { inProcess, type TokenAuthority } from "./tokens.js"
import { randomBytes } from "node:crypto"
import { mintRef } from "./hardening.js"
import { handleCallback, type CallbackContext } from "./callback.js"
import { guestServe, linkHandshake, type Connection, type LinkOutcome } from "./wire.js"

const parse = (s: string): { readonly t?: string; readonly [k: string]: unknown } | undefined => { try { const v = JSON.parse(s); return typeof v === "object" && v !== null && !Array.isArray(v) ? v : undefined } catch { return undefined } }

export type EndReason = "heartbeat-missed" | "transport-closed" | "guest-reset" | "closed" | "unavailable"
/** A call that did not complete normally: `outcome` says whether the guest may have run it (ADR-RM-008). */
export interface CallFailure { readonly _tag: "StaleEpoch" | "SessionLost" | "MethodNotServed" | "RemoteError" | "RemoteUnavailable" | "RemoteTimeout" | "Overloaded" | "WireDecodeError"; readonly outcome: "not-executed" | "unknown"; readonly detail?: unknown }
export interface Session {
  readonly epoch: string; readonly version: string
  /** `identity` is the caller's identity claims; only those the link lists in `disclose` and the call has cross, in the frame's `claims` (BEH-RM-024). */
  readonly call: (method: string, payload: unknown, identity?: Identity) => Effect.Effect<unknown, CallFailure>
  readonly ended: Effect.Effect<EndReason>
  readonly refusals: Effect.Effect<number>
  readonly close: Effect.Effect<void>
}
export type IdentityClaim = "actor" | "onBehalfOf" | "org" | "correlationId"
export type Identity = Partial<Record<IdentityClaim, unknown>>
export interface LogEntry { readonly kind: "crossing" | "refusal"; readonly direction: "outbound" | "inbound"; readonly method: string; readonly outcome: "success" | "failure" | "refused"; readonly epoch: string; readonly errorTag?: string; readonly reason?: string }
export interface SessionOptions { readonly epoch: string; readonly wire: ReadonlyArray<number>; readonly contract: WireSide & { readonly id: string; readonly accepts: string }; readonly heartbeat: { readonly every: number; readonly missed: number }
  /** Mints one token per host-to-guest call (BEH-RM-043); default: an in-process table. `tokenTtl` defaults to 30 s, `callTimeout` bounds `expires`. */
  /** Serves the guest's callbacks (BEH-RM-046): the grants, decoding and the way the host service is reached. */
  readonly callbacks?: Pick<CallbackContext, "grants" | "decode" | "run" | "offeredLabels" | "budget" | "admission" | "placement" | "maxCallbacks"> & { readonly revoked?: () => boolean; readonly rev?: CallbackContext["rev"] }
  readonly tokens?: TokenAuthority; readonly tokenTtl?: number; readonly callTimeout?: number
  /** INV-RM-003: calls in flight at once; a call beyond it fails fast `Overloaded`, not executed. Default 64. */
  readonly maxInFlight?: number
  /** The identity claims this link may send; the default is none (INV-RM-012). */
  readonly disclose?: ReadonlyArray<IdentityClaim>
  /** One entry per call at its end: kind, method, outcome, epoch; never a payload, result, error message or token (BEH-RM-047). */
  readonly log?: (entry: LogEntry) => Effect.Effect<void> }

/** The link's end of one session: handshake, then calls and heartbeat until it ends. Resolves to the refusal when the handshake fails. */
export const openSession = (conn: Connection, o: SessionOptions): Effect.Effect<Session | Exclude<LinkOutcome, { session: unknown }>> => Effect.gen(function* () {
  const h = yield* linkHandshake(conn, { wire: o.wire, epoch: o.epoch, contract: o.contract })
  if (!("session" in h)) return h
  const pending = new Map<string, Deferred.Deferred<{ value?: unknown; error?: { _tag?: string } }>>()
  const endedD = yield* Deferred.make<EndReason>()
  const refusals = yield* Ref.make(0)
  const lastSeen = yield* Ref.make(yield* Clock.currentTimeMillis)
  let n = 0
  const tokens = o.tokens ?? inProcess(() => mintRef(() => randomBytes(16)))                // 128-bit refs, not a counter a guest could guess (BEH-RM-043)
  const callbackSeen = new Set<string>()
  const fibers: Array<Fiber.Fiber<unknown, unknown>> = []
  const finish = (reason: EndReason) => Effect.gen(function* () {
    if (!(yield* Deferred.succeed(endedD, reason))) return
    for (const [, d] of pending) yield* Deferred.succeed(d, { error: { _tag: "SessionLost" } })     // every call in flight ends with outcome unknown
    pending.clear()
    for (const f of fibers) yield* Effect.forkDetach(Fiber.interrupt(f))
  })
  fibers.push(yield* Effect.forkDetach(Effect.forever(Effect.gen(function* () {
    const f = parse(yield* conn.receive)
    if (!f) return
    if (f.t === "callback" && typeof f.callId === "string") {                                  // BEH-RM-011: another epoch is refused with StaleEpoch, nothing leased
      yield* Effect.forkDetach(Effect.gen(function* () {
        const exit = f.epoch !== o.epoch ? { refused: { reason: "stale-epoch", tag: "StaleEpoch" } }
          : !o.callbacks ? { refused: { reason: "denied", tag: "CallbackDenied" } }
          : yield* handleCallback({ ...o.callbacks, epoch: o.epoch, revoked: o.callbacks.revoked?.() ?? false, rev: o.callbacks.rev ?? { pluginIds: new Set(), digests: new Set() }, now: Clock.currentTimeMillis, inFlight: (id) => pending.has(id), seen: callbackSeen, authority: tokens, tokenTtl: o.tokenTtl ?? 30_000 },
            { epoch: String(f.epoch), callId: String(f.callId), parent: String(f.parent), token: String(f.token), contract: String(f.contract), method: String(f.method), payload: f.payload })
        if (f.epoch !== o.epoch) yield* Ref.update(refusals, (x) => x + 1)
        if (o.log) {                                                                 // one entry per callback at its end; every refusal is a "refusal" entry; no payload, token or message
          const refused = "refused" in exit ? exit.refused : undefined
          yield* o.log(refused ? { kind: "refusal", direction: "inbound", method: String(f.method), outcome: "refused", epoch: String(f.epoch), errorTag: refused.tag, reason: refused.reason }
            : { kind: "crossing", direction: "inbound", method: String(f.method), outcome: "ok" in exit ? "success" : "failure", epoch: String(f.epoch), ...("failed" in exit ? { errorTag: (exit.failed as { _tag: string })._tag } : {}) })
        }
        yield* conn.send(JSON.stringify({ t: "callback-result", epoch: f.epoch, callId: f.callId, exit }))
      }))
      return
    }
    if (f.epoch !== o.epoch) { yield* Ref.update(refusals, (x) => x + 1); return }              // a frame of another epoch is dropped and counted
    yield* Ref.set(lastSeen, yield* Clock.currentTimeMillis)                                  // any decoding frame of the epoch is a sign of life
    if (f.t === "refuse" && (f.reason === "incompatible-contract" || f.reason === "stale-epoch")) return yield* finish("guest-reset")
    if (f.t === "result" && typeof f.callId === "string") {
      const d = pending.get(f.callId)
      if (d) { pending.delete(f.callId); yield* Deferred.succeed(d, f.error ? { error: f.error as { _tag?: string } } : { value: f.value }) }
      if ((f.error as { _tag?: string } | undefined)?._tag === "StaleEpoch") yield* finish("guest-reset")
    }
  }))))
  fibers.push(yield* Effect.forkDetach(Effect.gen(function* () {
    while (true) {
      yield* Effect.sleep(o.heartbeat.every)
      if ((yield* Clock.currentTimeMillis) - (yield* Ref.get(lastSeen)) >= o.heartbeat.every * o.heartbeat.missed) return yield* finish("heartbeat-missed")
      yield* conn.send(JSON.stringify({ t: "ping", epoch: o.epoch, n: ++n }))
    }
  })))
  if (conn.closed) fibers.push(yield* Effect.forkDetach(Effect.andThen(conn.closed, finish("transport-closed"))))      // a dead guest is known at once, not at a missed heartbeat (BEH-RM-013)
  const call = (method: string, payload: unknown, identity: Identity = {}): Effect.Effect<unknown, CallFailure> => Effect.gen(function* () {
    if (yield* Deferred.isDone(endedD)) return yield* Effect.fail({ _tag: "SessionLost", outcome: "not-executed" } satisfies CallFailure)
    if (pending.size >= (o.maxInFlight ?? 64)) return yield* Effect.fail({ _tag: "Overloaded", outcome: "not-executed" } satisfies CallFailure)
    const callId = `c-${++n}`
    const d = yield* Deferred.make<{ value?: unknown; error?: { _tag?: string } }>()
    pending.set(callId, d)
    const issuedAt = yield* Clock.currentTimeMillis
    const token = yield* tokens.mint({ pluginId: o.contract.id, realm: "", epoch: o.epoch, callId, contractVersion: h.session.version, issuedAt, expires: issuedAt + Math.min(o.tokenTtl ?? 30_000, o.callTimeout ?? Infinity) })
    const order: ReadonlyArray<IdentityClaim> = ["actor", "onBehalfOf", "org", "correlationId"]
    const disclosed = order.filter((k) => (o.disclose ?? []).includes(k) && identity[k] !== undefined)         // a claim the link does not list, or the call lacks, is omitted, never empty
    const claims = { pluginId: o.contract.id, contractVersion: h.session.version, ...Object.fromEntries(disclosed.map((k) => [k, identity[k]])) }   // never the TokenRef or its id
    yield* conn.send(JSON.stringify({ t: "call", epoch: o.epoch, callId, method, payload, version: h.session.version, token, claims }))
    const awaited = o.callTimeout === undefined ? Deferred.await(d) : Effect.flatMap(Deferred.await(d).pipe(Effect.timeoutOption(o.callTimeout)), (x) => Option.isSome(x) ? Effect.succeed(x.value) : Effect.sync(() => { pending.delete(callId); return { error: { _tag: "RemoteTimeout" } } as { value?: unknown; error?: { _tag?: string } } }))   // INV-RM-003: every call has a deadline; the outcome is unknown
    const r = yield* awaited.pipe(Effect.ensuring(Effect.andThen(tokens.end(token), Effect.sync(() => { for (const k of callbackSeen) if (k.startsWith(`${callId}/`)) callbackSeen.delete(k) }))))     // the token dies with the call: result, failure, cancellation or session loss
    if (o.log) yield* o.log({ kind: "crossing", direction: "outbound", method, outcome: r.error ? "failure" : "success", epoch: o.epoch, ...(r.error?._tag ? { errorTag: r.error._tag } : {}) })
    if (r.error) {
      const tag = r.error._tag
      return yield* Effect.fail({ _tag: tag === "StaleEpoch" || tag === "SessionLost" || tag === "MethodNotServed" || tag === "RemoteTimeout" ? tag : "RemoteError", outcome: tag === "SessionLost" || tag === "RemoteTimeout" ? "unknown" : "not-executed", detail: r.error } satisfies CallFailure)
    }
    return r.value
  })
  const session: Session = { epoch: o.epoch, version: h.session.version, call, ended: Deferred.await(endedD), refusals: Ref.get(refusals), close: finish("closed") }
  return session
})

/** What a served call can do: call back into the host under the call's token. */
export interface ServeContext { readonly claims: Readonly<Record<string, unknown>>; readonly callback: (contract: string, method: string, payload: unknown) => Effect.Effect<{ readonly exit: unknown }> }
export type Handlers = Readonly<Record<string, (payload: unknown, ctx: ServeContext) => Effect.Effect<unknown, unknown>>>
/** The guest's end: answer the handshake, adopt the epoch, then serve calls of that epoch only and answer pings. Never answers a call of another epoch by executing it. */
export const serveGuest = (conn: Connection, guest: { readonly wire: ReadonlyArray<number>; readonly served: ReadonlyArray<WireSide>; readonly maxInFlight: number; readonly handlers: Handlers }): Effect.Effect<{ readonly answered: "welcome" | "refuse" }> =>
  Effect.gen(function* () {
    const h = yield* guestServe(conn, guest)
    if (h.answered !== "welcome") return { answered: h.answered }
    const waiting = new Map<string, Deferred.Deferred<unknown>>()
    let cb = 0
    const calls = new Map<string, string | undefined>()                                         // INV-RM-009: callId -> the result frame once sent; undefined while running
    yield* Effect.forkDetach(Effect.forever(Effect.gen(function* () {
      const f = parse(yield* conn.receive)
      if (!f) return
      if (f.t === "ping" && f.epoch === h.epoch) return yield* conn.send(JSON.stringify({ t: "pong", epoch: h.epoch, n: f.n }))
      if (f.t === "callback-result" && typeof f.callId === "string") { const d = waiting.get(f.callId); if (d) { waiting.delete(f.callId); yield* Deferred.succeed(d, f.exit) } return }
      if (f.t !== "call" || typeof f.callId !== "string") return
      if (f.epoch !== h.epoch) return yield* conn.send(JSON.stringify({ t: "result", epoch: f.epoch, callId: f.callId, error: { _tag: "StaleEpoch", epoch: f.epoch }, outcome: "not-executed" }))
      if (calls.has(f.callId)) { const stored = calls.get(f.callId); if (stored !== undefined) yield* conn.send(stored); return }   // a duplicate never runs the handler twice
      calls.set(f.callId, undefined)
      const fn = guest.handlers[String(f.method)]
      if (!fn) return yield* conn.send(JSON.stringify({ t: "result", epoch: h.epoch, callId: f.callId, error: { _tag: "MethodNotServed" } }))
      const ctx: ServeContext = { claims: (f.claims && typeof f.claims === "object" ? f.claims : {}) as Record<string, unknown>, callback: (contract, method, payload) => Effect.gen(function* () {
        const id = `cb-${++cb}`; const d = yield* Deferred.make<unknown>(); waiting.set(id, d)
        yield* conn.send(JSON.stringify({ t: "callback", epoch: h.epoch, callId: id, parent: f.callId, token: f.token, contract, method, payload }))
        return { exit: yield* Deferred.await(d) }
      }) }
      yield* Effect.forkDetach(fn(f.payload, ctx).pipe(Effect.matchEffect({
        onFailure: (error) => { const fr = JSON.stringify({ t: "result", epoch: h.epoch, callId: f.callId, error }); calls.set(f.callId as string, fr); return conn.send(fr) },        // a typed failure of the handler crosses as the call's error, the caller sees RemoteError with it as `detail`
        onSuccess: (value) => { const fr = JSON.stringify({ t: "result", epoch: h.epoch, callId: f.callId, value }); calls.set(f.callId as string, fr); return conn.send(fr) }
      })))   // a handler may await a callback: it must not block the loop
    })))
    return { answered: "welcome" as const }
  })

export interface LinkStatus { readonly state: "active" | "partitioned" | "stopped"; readonly sessions: ReadonlyArray<{ readonly epoch: string; readonly ended?: EndReason }>; readonly withdrawals: number }
/**
 * A link that keeps one session open: after a session ends it dials again and handshakes with a new epoch, never reusing one
 * (BEH-RM-010, 029). `dial` yields a connection to a guest that has already been started on its end.
 */
export const startLink = (dial: Effect.Effect<Connection, never, Scope.Scope>, o: Omit<SessionOptions, "epoch"> & { readonly backoff: number; readonly handshakeTimeout?: number | undefined; readonly stableFor?: number | undefined; readonly flapWarning?: number; readonly flapWindow?: number; readonly onSession?: (s: Session) => Effect.Effect<void>; readonly onEnd?: (s: Session, why: EndReason) => Effect.Effect<void> }) => Effect.gen(function* () {
  const status = yield* Ref.make<LinkStatus>({ state: "partitioned", sessions: [], withdrawals: 0 })
  const withdrawn: Array<number> = []
  const current = yield* Ref.make<Option.Option<Session>>(Option.none())
  let seq = 0
  const loop = Effect.gen(function* () {
    while (true) {
      const epoch = `epoch-${++seq}`
      // The connection lives as long as its attempt: a session that ends, or a peer that never answers, releases it (BEH-RM-012, 049).
      yield* Effect.scoped(Effect.gen(function* () {
      const conn = yield* dial
      const opened = openSession(conn, { ...o, epoch }).pipe(Effect.timeoutOption(o.handshakeTimeout ?? 10_000))
      const got = yield* conn.closed ? Effect.raceFirst(opened, Effect.as(conn.closed, Option.none())) : opened
      if (Option.isNone(got)) return
      const out = got.value
      if ("call" in out) {
        yield* Ref.update(status, (s) => ({ ...s, state: "active" as const, sessions: [...s.sessions, { epoch }] }))
        yield* Ref.set(current, Option.some(out))
        // BEH-RM-029: a child is mounted only once the session has stayed open for `stableFor`; one that ends sooner mounts none.
        const stable = (o.stableFor ?? 0) <= 0 ? true : (yield* Effect.raceFirst(Effect.sleep(o.stableFor!).pipe(Effect.as(true)), out.ended.pipe(Effect.as(false))))
        if (stable && o.onSession) yield* o.onSession(out)
        const reason = yield* out.ended
        yield* Ref.set(current, Option.none())
        if (stable) {
          if (o.onEnd) yield* o.onEnd(out, reason)
          const now = yield* Clock.currentTimeMillis
          withdrawn.push(now)
          const window = o.flapWindow ?? 600_000
          while (withdrawn.length && now - withdrawn[0]! > window) withdrawn.shift()
          yield* Ref.update(status, (s) => ({ ...s, withdrawals: s.withdrawals + 1 }))
          if (withdrawn.length > (o.flapWarning ?? 5)) yield* Effect.logWarning(`remote link flapping: ${withdrawn.length} withdrawals within ${window} ms`)
        }
        yield* Ref.update(status, (s) => ({ ...s, state: "partitioned" as const, sessions: s.sessions.map((x) => x.epoch === epoch ? { ...x, ended: reason } : x) }))
      }
      }))
      yield* Effect.sleep(o.backoff)
    }
  })
  const fiber = yield* Effect.forkDetach(loop)
  return { status: Ref.get(status), current: Ref.get(current), stop: Fiber.interrupt(fiber).pipe(Effect.andThen(Ref.update(status, (s) => ({ ...s, state: "stopped" as const })))) }
})

/** An invocation transport (a Worker Loader stub): one frame in, one frame out, and it can fail at the transport. */
export type Invoke = (frame: string) => Effect.Effect<string, unknown>

/**
 * A logical session held on the host only (BEH-RM-025, `liveness: "per-call"`): the handshake runs in one invocation, every call is
 * its own invocation carrying the epoch and version, and no `ping` is sent. `unavailableAfter` consecutive transport failures end the
 * session; a `StaleEpoch` or contract refusal ends it at once with "guest-reset".
 */
export const openPerCallSession = (invoke: Invoke, o: Omit<SessionOptions, "heartbeat"> & { readonly unavailableAfter?: number }): Effect.Effect<Session | Exclude<LinkOutcome, { session: unknown }>> => Effect.gen(function* () {
  const inbox = yield* Queue.unbounded<string>()
  const conn: Connection = { send: (f) => Effect.forkDetach(invoke(f).pipe(Effect.flatMap((r) => Queue.offer(inbox, r)), Effect.ignore)).pipe(Effect.asVoid), receive: Queue.take(inbox) }
  const h = yield* linkHandshake(conn, { wire: o.wire, epoch: o.epoch, contract: o.contract })
  if (!("session" in h)) return h
  const endedD = yield* Deferred.make<EndReason>()
  const failures = yield* Ref.make(0)
  const refusals = yield* Ref.make(0)
  let n = 0
  const finish = (r: EndReason) => Deferred.succeed(endedD, r).pipe(Effect.asVoid)
  const call = (method: string, payload: unknown): Effect.Effect<unknown, CallFailure> => Effect.gen(function* () {
    if (yield* Deferred.isDone(endedD)) return yield* Effect.fail({ _tag: "SessionLost", outcome: "not-executed" } satisfies CallFailure)
    const raw = yield* Effect.exit(invoke(JSON.stringify({ t: "call", epoch: o.epoch, callId: `c-${++n}`, method, payload, version: h.session.version })))
    if (raw._tag === "Failure") {
      if ((yield* Ref.updateAndGet(failures, (x) => x + 1)) >= (o.unavailableAfter ?? 3)) yield* finish("unavailable")
      return yield* Effect.fail({ _tag: "SessionLost", outcome: "unknown" } satisfies CallFailure)
    }
    yield* Ref.set(failures, 0)
    const f = parse(raw.value)
    if (!f) return yield* Effect.fail({ _tag: "RemoteError", outcome: "unknown" } satisfies CallFailure)
    const err = f.error as { _tag?: string } | undefined
    if (f.t === "refuse" || err?._tag === "StaleEpoch") { yield* finish("guest-reset"); return yield* Effect.fail({ _tag: "StaleEpoch", outcome: "not-executed" } satisfies CallFailure) }
    if (f.epoch !== o.epoch) { yield* Ref.update(refusals, (x) => x + 1); return yield* Effect.fail({ _tag: "StaleEpoch", outcome: "unknown" } satisfies CallFailure) }
    if (err) return yield* Effect.fail({ _tag: err._tag === "MethodNotServed" ? "MethodNotServed" : "RemoteError", outcome: "not-executed", detail: err } satisfies CallFailure)
    return f.value
  })
  return { epoch: o.epoch, version: h.session.version, call, ended: Deferred.await(endedD), refusals: Ref.get(refusals), close: finish("closed") } satisfies Session
})

/** Offers each session entry to the core CallLog through `Host.offerCallEntry` (BEH-RM-047); a log that is not wired drops it. */
export const callLogTo = (host: { readonly offerCallEntry: (e: never, o?: never) => Effect.Effect<void, unknown> }, link: string, contractId: string) =>
  (e: LogEntry): Effect.Effect<void> => (host.offerCallEntry as (e: unknown) => Effect.Effect<void, unknown>)(
    e.kind === "refusal"
      ? { kind: "refusal", companion: "@bridger/remote", serviceId: contractId, member: e.method, outcome: "refused", ...(e.errorTag ? { errorTag: e.errorTag } : {}), refusal: { stage: "boundary", reason: e.reason ?? "refused" } }
      : { kind: "crossing", companion: "@bridger/remote", serviceId: contractId, member: e.method, outcome: e.outcome, ...(e.errorTag ? { errorTag: e.errorTag } : {}), crossing: { direction: e.direction, link, epoch: e.epoch } }).pipe(Effect.ignore)
