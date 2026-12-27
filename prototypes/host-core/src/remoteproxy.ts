// The remote proxy plugin (remote BEH-RM-026, 027): while a session is open it mounts a session child that provides the contract,
// and a partition withdraws that child, so dependents wait instead of failing. Core's children do the lifecycle.
import { Effect, Exit, Layer, Schema, Scope } from "effect"
import { Contract, at, type Contract as ContractT } from "./contract.js"
import { define, type AnyPlugin } from "./plugin.js"
import { PluginRuntime } from "./runtime.js"
import { startLink, type CallFailure, type EndReason, type Identity, type IdentityClaim, type Session, type SessionOptions } from "./session.js"
import type { Connection } from "./wire.js"

type Codec = (schema: Schema.Codec<unknown, unknown>) => (value: unknown) => Effect.Effect<unknown, unknown>
const coded = (by: Codec, schema: unknown, value: unknown, outcome: CallFailure["outcome"]): Effect.Effect<unknown, CallFailure> =>
  Schema.isSchema(schema) ? by(schema as never)(value).pipe(Effect.mapError((): CallFailure => ({ _tag: "WireDecodeError", outcome }))) : Effect.succeed(value)

/**
 * `contract` is the local copy of the remote contract; `dial` yields a connection to a started guest.
 * A failed call fails with a `CallFailure` (`_tag`, `outcome`), not a defect: the caller can tell "not executed" from "unknown" (ADR-RM-008).
 */
export const remoteProxy = (o: {
  readonly id: string; readonly contract: ContractT; readonly accepts: string; readonly dial: Effect.Effect<Connection, never, Scope.Scope>
  readonly heartbeat: { readonly every: number; readonly missed: number }; readonly backoff: number
  readonly onEnd?: (why: EndReason) => void
  /** "withdraw" (default): the child follows the session. "hold": one child for the activation; calls fail fast while no session is open (BEH-RM-030). */
  readonly mode?: "withdraw" | "hold"; readonly stableFor?: number
  /** The identity claims this link discloses to its peer (default none), and how the application reads the caller's identity for a call. */
  readonly disclose?: ReadonlyArray<IdentityClaim>; readonly identity?: Effect.Effect<Identity>
  readonly callTimeout?: number; readonly handshakeTimeout?: number
  /** What the guest may call back: nothing when absent (BEH-RM-043). */
  readonly callbacks?: SessionOptions["callbacks"]; readonly log?: SessionOptions["log"]
}): AnyPlugin => define({
  id: o.id, requires: [] as const, provides: [] as const,
  build: Layer.effectDiscard(Effect.gen(function* () {
    const rt = yield* PluginRuntime
    const d = o.contract.descriptor
    let sub: Scope.Closeable | undefined
    let live: Session | undefined
    const hold = o.mode === "hold"
    const mount = (s: Session) => Effect.gen(function* () {
      const impl = Object.fromEntries(d.methods.map((m) => [m, (payload: unknown) => Effect.gen(function* () {
        if (!live) return yield* Effect.fail<CallFailure>({ _tag: "RemoteUnavailable", outcome: "not-executed" })
        const spec = o.contract.methods[m]!, session = live
        const input = yield* coded(Schema.encodeUnknownEffect, spec.payload, payload, "not-executed")
        // What the peer answers is data from another party: it reaches a dependent only in the contract's shape (BEH-RM-004).
        return yield* coded(Schema.decodeUnknownEffect, spec.success, yield* session.call(m, input, yield* o.identity ?? Effect.succeed({} as Identity)), "unknown")
      })]))
      const child = define({ id: "session", requires: [] as const, provides: [at(o.contract, o.contract.version, { methods: d.methods })] as const,
        build: Layer.succeed(o.contract.contractKey as never, impl as never) as never }) as unknown as AnyPlugin
      sub = yield* Scope.make()
      yield* rt.install(child).pipe(Scope.provide(sub), Effect.catch((e) => Effect.logWarning(`session child refused: ${JSON.stringify(e)}`)))
      void s
    })
    const link = yield* startLink(o.dial, {
      wire: [1], contract: { id: d.serviceId, accepts: o.accepts, version: d.version, methods: d.methods, schemas: d.schemas },
      heartbeat: o.heartbeat, backoff: o.backoff, ...(o.disclose ? { disclose: o.disclose } : {}),
      stableFor: o.stableFor, handshakeTimeout: o.handshakeTimeout, ...(o.callTimeout !== undefined ? { callTimeout: o.callTimeout } : {}), ...(o.callbacks ? { callbacks: o.callbacks } : {}), ...(o.log ? { log: o.log } : {}),
      onSession: (s: Session) => Effect.gen(function* () { live = s; if (!hold || !sub) yield* mount(s) }),
      onEnd: (_s, why) => Effect.gen(function* () { live = undefined; o.onEnd?.(why); if (!hold && sub) { const sc = sub; sub = undefined; yield* Scope.close(sc, Exit.void) } })    // the sub-scope close withdraws the child (BEH-BR-121)
    })
    yield* Effect.addFinalizer(() => link.stop.pipe(Effect.andThen(Effect.suspend(() => sub ? Scope.close(sub, Exit.void) : Effect.void))))
  })) as never
}) as unknown as AnyPlugin
void Contract
