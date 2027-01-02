// The port that may refuse a change before it happens (references/core behaviour 25).
import { Context, Effect, Exit, Schema, type Duration } from "effect"
import { Annotations } from "./Annotations.js"
import type { Actor } from "./Attribution.js"
import type { ConfigChange, ConfigMove } from "./Audit.js"
import type { Refused } from "./Errors.js"
import { decided, type Draft, type Gate } from "./Gate.js"
import type { PluginManifest } from "./internal/manifest.js"
import { askPort, type Wired } from "./Port.js"
import type { Mutation, PluginId, PrincipalRef } from "./Snapshot.js"

/**
 * Whether a change can be taken back. "irreversible": it stops a plugin that holds something which was acquired as `irreversible`. "compensable": something else makes up for it; the host never says so, as only
 * whoever plans that can know. "reversible": an opposite change brings the plugin back, though not what it did outside the program.
 */
export const Reversibility = Schema.Literals(["reversible", "compensable", "irreversible"])
export type Reversibility = typeof Reversibility.Type

/** What a gate is asked about, in the words of the audit record that follows. It holds no configuration value. */
export interface OperationRequest {
  /** "shutdown" only when it is asked for on behalf of a plugin. */
  readonly operation: Exclude<Mutation, "reconcile">
  /** Absent when the change concerns the whole host. */
  readonly target?: PluginId
  readonly actor: Actor
  readonly reason?: string
  readonly correlationId: string
  /** The plugin whose code asks, if one does. The host says so, and no caller can: unlike `actor` it is no claim. */
  readonly onBehalfOf?: PrincipalRef
  /** With a `target`: what `install` and `replace` bring, for any other operation what is installed. Empty when that declares neither. */
  readonly definition?: { readonly version?: string; readonly digest?: string; readonly manifest?: PluginManifest }
  /** With a `target` that is a plugin, and not a realm: whether the plugin may mount others. For `install` as it would be. */
  readonly allowChildren?: boolean
  /** Likewise: the services around which its installation, or that of a parent, puts something, the innermost first. `id` only of one from `BridgerOptions.interceptionCatalog`. */
  readonly mandatoryInterceptions?: ReadonlyArray<{ readonly serviceId: string; readonly id?: string }>
  /** Of a `replace`: that of the definition which is replaced, so that `Manifest.consentDiff` can tell what the new one asks for besides. */
  readonly previousManifest?: PluginManifest
  /** The fields of the configuration that would change, with the fingerprints that a `ConfigFingerprinter` gave. */
  readonly configChange?: ConfigChange
  /** Of a `replace` and a `reconfigure`: where the configuration comes from now, and where it would. */
  readonly configFrom?: ConfigMove
  /** Of a `replace`, a `restart` or a `reconfigure` whose caller wants a cold start: no state of the plugin is handed on. */
  readonly cold?: true
  /** Only of a `remove` or a `replace` that is "irreversible". */
  readonly reversibility?: Reversibility
  /** The labels of the call whose key declares "gate". `authorize` runs with these alone. */
  readonly annotations: Annotations
  /** The host asks for this one, to take back a change that it asked about before: the fallback of a `replace` that failed. */
  readonly undo?: true
}

/** The answer of a gate that does not approve. `reason` is for the caller and the audit trail. */
export class GateRefused extends Schema.TaggedError<GateRefused>()("GateRefused", { reason: Schema.String }) {
  override get message() { return `the gate refused: ${this.reason}` }
}

/**
 * Approves or refuses every operation that changes something, except a `shutdown` by the application, each time and before anything is changed.
 * Of a `reconcile` it is asked about each change, never about the list.
 * Optional, and there is no default. What the host does as a consequence is not asked about.
 *
 * To refuse, fail with `GateRefused`; the caller gets it as `OperationRejected`, which names the operation. A gate that dies, or needs longer than
 * `timeouts.gate`, or than the caller's `Annotation.Deadline` leaves, refuses. It must not call operations of the host that change something: they would be asked about in turn.
 *
 * It guards one host. Another host, code that acts without the host and what a plugin's own code does are out of its reach.
 * Approvals and electronic signatures connect here: storing them, and proving who gave them, is the application's part.
 */
export class OperationGate extends Context.Service<OperationGate, { readonly authorize: (request: OperationRequest) => Effect.Effect<void, GateRefused> }>()("@bridger/core/OperationGate") {
  /**
   * The port that asks a `Gate`, which may be several combined by `Gate.all`. To the host a request that it defers is refused, and nothing waits: once the draft is approved, make the call again, which is then asked about again.
   * `deferReason` is what the caller and the audit trail read then; default: "deferred", as a draft may hold what is not for the trail.
   */
  static readonly fromGate = (gate: Gate<OperationRequest>, { deferReason = () => "deferred" }: { readonly deferReason?: (draft: Draft<OperationRequest>) => string } = {}): OperationGate["Service"] => ({
    authorize: (request) => Effect.flatMap(decided(gate, request, { annotations: request.annotations }), (decision) => {
      switch (decision._tag) {
        case "Allow": return Effect.void
        case "Refuse": return Effect.fail(new GateRefused({ reason: decision.reason }))
        case "Defer": return Effect.fail(new GateRefused({ reason: deferReason(decision.draft) }))
      }
    })
  })
  /** A port as a `Gate`, to combine it with others. It never defers. */
  static readonly asGate = ({ authorize }: OperationGate["Service"]): Gate<OperationRequest> => ({
    decide: (request) => authorize(request).pipe(Effect.as({ _tag: "Allow" } as const), Effect.catchTag("GateRefused", ({ reason }) => Effect.succeed({ _tag: "Refuse", reason } as const)))
  })
}

const host = (reason: Extract<Refused, { readonly by: "host" }>["reason"]): Refused => ({ by: "host", reason })
/**
 * Asks once; yields who refused, "host-closed" when the host closes first, or nothing for an approval. `waits` surrounds the wait, in which the caller can be interrupted;
 * `closing` ends it.
 */
export const ask = (gate: Wired<OperationGate["Service"]>, request: OperationRequest, { closing, timeout, waits }: {
  readonly closing: Effect.Effect<void>
  readonly timeout: Duration.Duration | "forever"
  readonly waits: <A>(wait: Effect.Effect<A>) => Effect.Effect<A>
}): Effect.Effect<Refused | "host-closed" | undefined> => Effect.gen(function* () {
  const decided = askPort(gate, {
    as: { kind: "gate", annotations: request.annotations }, question: () => gate.port.authorize(request), isRefusal: (error) => error instanceof GateRefused, timeout,
    // Nobody's deadline keeps the host from taking back what it began.
    deadlineOf: request.undo ? Annotations.empty : request.annotations
  })
  const ended = yield* Effect.exit(waits(Effect.raceFirst(decided, Effect.as(closing, { outcome: "host-closed" } as const))))
  if (Exit.isFailure(ended)) return host("caller-interrupted")
  const answer = ended.value
  switch (answer.outcome) {
    case "answered": return undefined
    case "host-closed": return "host-closed"
    case "refused": return { by: "gate", reason: answer.refusal.reason }
    case "timed out": return host("gate-timeout")
    case "defect":
      yield* Effect.logError(`Bridger: the operation gate failed, so ${request.operation}${request.target ? ` ${request.target.id}` : ""} is refused`, answer.cause)
      return host("gate-defect")
  }
})
