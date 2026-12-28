// The port that may refuse a change before it happens (references/core behaviour 25).
import { Context, Effect, Exit, Option, type Duration } from "effect"
import { Annotations, CurrentAnnotations, withinDeadline } from "./Annotations.js"
import type { Actor } from "./Attribution.js"
import type { ConfigChange } from "./Audit.js"
import { OperationRejected } from "./Errors.js"
import { detached } from "./internal/detached.js"
import type { Mutation, PluginId } from "./Snapshot.js"

/** What a gate is asked about, in the words of the audit record that follows. It holds no configuration value. */
export interface OperationRequest {
  readonly operation: Exclude<Mutation, "shutdown" | "reconcile">
  /** Absent when the change concerns the whole host. */
  readonly target?: PluginId
  readonly actor: Actor
  readonly reason?: string
  readonly correlationId: string
  /** With a `target`: what `install` and `replace` bring, for any other operation what is installed. Empty when that declares neither. */
  readonly definition?: { readonly version?: string; readonly digest?: string }
  /** The fields of the configuration that would change, with the fingerprints that a `ConfigFingerprinter` gave. */
  readonly configChange?: ConfigChange
  /** The labels of the call whose key declares "gate". `authorize` runs with these alone. */
  readonly annotations: Annotations
  /** The host asks for this one, to take back a change that it asked about before: the fallback of a `replace` that failed. */
  readonly undo?: true
}

/**
 * Approves or refuses every operation that changes something, except `shutdown`, each time and before anything is changed.
 * Of a `reconcile` it is asked about each change, never about the list.
 * Optional, and there is no default. What the host does as a consequence is not asked about.
 *
 * To refuse, fail with `OperationRejected`; the host fills in its `target`. A gate that dies, or needs longer than
 * `gateTimeout`, or than the caller's `Annotation.Deadline` leaves, refuses. It must not call operations of the host that change something: they would be asked about in turn.
 *
 * It guards one host. Another host, code that acts without the host and what a plugin's own code does are out of its reach.
 * Approvals and electronic signatures connect here: storing them, and proving who gave them, is the application's part.
 */
export class OperationGate extends Context.Service<OperationGate, { readonly authorize: (request: OperationRequest) => Effect.Effect<void, OperationRejected> }>()("@bridger/core/OperationGate") {}

/** Who refused, and why: a gate's own text can read like one of the host's. */
export interface Refused { readonly by: "gate" | "host"; readonly reason: string }
const host = (reason: "gate-timeout" | "host-closed" | "caller-interrupted" | "gate-defect"): Refused => ({ by: "host", reason })
/**
 * Asks once; yields who refused, or nothing for an approval. `waits` surrounds the wait, in which the caller can be interrupted;
 * `closing` ends it.
 */
export const ask = (gate: OperationGate["Service"], request: OperationRequest, { closing, timeout, waits }: {
  readonly closing: Effect.Effect<void>
  readonly timeout: Duration.Duration | "forever"
  readonly waits: <A>(wait: Effect.Effect<A>) => Effect.Effect<A>
}): Effect.Effect<Refused | undefined> => Effect.gen(function* () {
  // Nobody's deadline keeps the host from taking back what it began.
  const limit = yield* withinDeadline(request.undo ? Annotations.empty : request.annotations, timeout)
  if (limit === "past") return host("gate-timeout")
  const decided = Effect.raceFirst(Effect.provideService(detached(() => gate.authorize(request)), CurrentAnnotations, request.annotations), Effect.as(closing, host("host-closed")))
  const answer = yield* Effect.exit(waits(Effect.timeoutOrElse(decided, { duration: limit, orElse: () => Effect.succeed(host("gate-timeout")) })))
  if (Exit.isFailure(answer)) return host("caller-interrupted")
  if (!Exit.isExit(answer.value)) return answer.value
  if (Exit.isSuccess(answer.value)) return undefined
  const refusal = Option.getOrUndefined(Exit.findErrorOption(answer.value))
  if (refusal instanceof OperationRejected) return { by: "gate", reason: refusal.reason }
  yield* Effect.logError(`Bridger: the operation gate failed, so ${request.operation}${request.target ? ` ${request.target.id}` : ""} is refused`, answer.value.cause)
  return host("gate-defect")
})
