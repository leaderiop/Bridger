// How the host asks a port of the application that has to answer: what its code sees, for how long, and how it ended (references/core BEH-BR-188, 192, 221 and 274).
import { Effect, Exit, Option, type Cause, type Duration } from "effect"
import { withinDeadline, type Annotations } from "./Annotations.js"
import { detached } from "./internal/detached.js"

/** One kind of run of what the application has given the host. */
export type PortRun =
  | { readonly kind: "gate"; readonly annotations: Annotations }
  | { readonly kind: "policy"; readonly annotations: Annotations }
  | { readonly kind: "fingerprinter" }
  /** What is only told: `onClose`, the audit sink, the call log. Also the `changes` of a policy. */
  | { readonly kind: "told" }
/** What the application has given one host. `CodeContext` makes it, and says what each kind of run sees. */
export interface Wired<Port> {
  readonly port: Port
  /** All code of the port runs in this. */
  readonly runs: (run: PortRun) => <A, E>(code: Effect.Effect<A, E>) => Effect.Effect<A, E>
}
/** Each ask ends in exactly one of these, whatever the port does later. */
export type Answer<A, Refusal> =
  | { readonly outcome: "answered"; readonly value: A }
  | { readonly outcome: "refused"; readonly refusal: Refusal }
  /** Also when there was no time left to ask. */
  | { readonly outcome: "timed out" }
  /** It died, was interrupted by itself, or failed with what is no refusal: a port may be written without the compiler. */
  | { readonly outcome: "defect"; readonly cause: Cause.Cause<unknown> }

export interface Asking<A, Refusal> {
  readonly as: PortRun
  readonly question: () => Effect.Effect<A, unknown>
  /** The errors by which the port says no. */
  readonly isRefusal: (error: unknown) => error is Refusal
  readonly timeout: Duration.Duration | "forever"
  /** The labels whose deadline shortens the wait: none when nobody's may. */
  readonly deadlineOf: Annotations
}
/** Asks once. Never fails; an interruption ends the wait at once, also for a port that does not let itself be interrupted. */
export const askPort = <A, Refusal>({ runs }: Wired<unknown>, { as, deadlineOf, isRefusal, question, timeout }: Asking<A, Refusal>): Effect.Effect<Answer<A, Refusal>> => Effect.gen(function* () {
  const limit = yield* withinDeadline(deadlineOf, timeout)
  if (limit === "past") return { outcome: "timed out" }
  const inTime = yield* detached(question).pipe(runs(as), Effect.timeoutOption(limit))
  if (Option.isNone(inTime)) return { outcome: "timed out" }
  const { value: end } = inTime
  if (Exit.isSuccess(end)) return { outcome: "answered", value: end.value }
  const error = Option.getOrUndefined(Exit.findErrorOption(end))
  return isRefusal(error) ? { outcome: "refused", refusal: error } : { outcome: "defect", cause: end.cause }
})
