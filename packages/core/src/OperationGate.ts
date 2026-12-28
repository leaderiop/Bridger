// The port that may refuse a change before it happens (references/core behaviour 25).
import { Context, Duration, Effect, Exit, Fiber, Option } from "effect"
import type { Actor } from "./Attribution.js"
import { OperationRejected } from "./Errors.js"
import type { Mutation, PluginId } from "./Snapshot.js"

/** What a gate is asked about, in the words of the audit record that follows. It holds no configuration value. */
export interface OperationRequest {
  readonly operation: Exclude<Mutation, "shutdown">
  /** Absent when the change concerns the whole host. */
  readonly target?: PluginId
  readonly actor: Actor
  readonly reason?: string
  readonly correlationId: string
  /** With a `target`: what `install` and `replace` bring, for any other operation what is installed. Empty when that declares neither. */
  readonly definition?: { readonly version?: string; readonly digest?: string }
  /** The fields of the configuration that would change, as "db.pool.max". */
  readonly configChange?: { readonly paths: ReadonlyArray<string> }
  /** The host asks for this one, to take back a change that it asked about before: the fallback of a `replace` that failed. */
  readonly undo?: true
}

/**
 * Approves or refuses every operation that changes something, except `shutdown`, each time and before anything is changed.
 * Optional, and there is no default. What the host does as a consequence is not asked about.
 *
 * To refuse, fail with `OperationRejected`; the host fills in its `target`. A gate that dies, or needs longer than
 * `gateTimeout`, refuses. It must not call operations of the host that change something: they would be asked about in turn.
 *
 * It guards one host. Another host, code that acts without the host and what a plugin's own code does are out of its reach.
 * Approvals and electronic signatures connect here: storing them, and proving who gave them, is the application's part.
 */
export class OperationGate extends Context.Service<OperationGate, { readonly authorize: (request: OperationRequest) => Effect.Effect<void, OperationRejected> }>()("@bridger/core/OperationGate") {}

/**
 * Asks once; yields why not, or nothing for an approval. `waits` surrounds the wait, in which the caller can be interrupted;
 * `closing` ends it. Neither waits for a gate that does not let itself be interrupted.
 */
export const ask = (gate: OperationGate["Service"], request: OperationRequest, { closing, timeout, waits }: {
  readonly closing: Effect.Effect<void>
  readonly timeout: Duration.Duration | "forever"
  readonly waits: <A>(wait: Effect.Effect<A>) => Effect.Effect<A>
}): Effect.Effect<string | undefined> => Effect.gen(function* () {
  const deciding = yield* Effect.forkDetach(Effect.suspend(() => gate.authorize(request)))
  const decided = Effect.raceFirst(Fiber.await(deciding), Effect.as(closing, "host-closed"))
  const answer = yield* Effect.exit(waits(timeout === "forever" ? decided : Effect.timeoutOrElse(decided, { duration: timeout, orElse: () => Effect.succeed("gate-timeout") })))
  deciding.interruptUnsafe()
  if (Exit.isFailure(answer)) return "caller-interrupted"
  if (typeof answer.value === "string") return answer.value
  if (Exit.isSuccess(answer.value)) return undefined
  const refusal = Option.getOrUndefined(Exit.findErrorOption(answer.value))
  if (refusal instanceof OperationRejected) return refusal.reason
  yield* Effect.logError(`Bridger: the operation gate failed, so ${request.operation}${request.target ? ` ${request.target.id}` : ""} is refused`, answer.value.cause)
  return "gate-defect"
})
