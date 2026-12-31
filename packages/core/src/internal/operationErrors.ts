// What each operation can fail with (references/core behaviour 08): the types of `Host` and the check at run time come from the one table.
import { Effect } from "effect"
import type { OperationError } from "../Errors.js"
import type { Asked } from "../Legality.js"

const REFUSED = ["Unattributed", "ReasonRequired", "AuditUnavailable", "OperationRejected", "UnknownPlugin", "WouldDeadlock", "HostClosed"] as const
const STARTS = [...REFUSED, "Conflict"] as const
const REMOVES = [...REFUSED, "CleanupError", "DrainTimeout"] as const
const STOPS = [...REMOVES, "Conflict", "Superseded"] as const
const DEFINITION = ["InvalidDefinition", "IncompatibleEngine", "DuplicatePlugin", "DuplicateProvider", "DependencyCycle", "IncompatibleContract", "IncompatibleEvent"] as const
const ERRORS = {
  remove: REMOVES, restart: STOPS, disable: STOPS,
  replace: [...STOPS, ...DEFINITION, "ReplaceRolledBack", "ConfigInvalid", "ConfigFingerprintUnavailable"],
  reconfigure: [...STOPS, "ConfigInvalid", "ConfigFingerprintUnavailable"],
  enable: [...STARTS, ...DEFINITION],
  retry: STARTS, retryCleanup: [...STARTS, "CleanupError"]
} as const satisfies Record<Asked["operation"], ReadonlyArray<OperationError["_tag"]>>

export type ErrorOf<O extends Asked["operation"]> = Extract<OperationError, { readonly _tag: (typeof ERRORS)[O][number] }>
const isErrorOf = <O extends Asked["operation"]>(operation: O, error: OperationError): error is ErrorOf<O> => {
  const tags: ReadonlyArray<string> = ERRORS[operation]
  return tags.includes(error._tag)
}
/** Any other error is a fault of the host, not an answer that the caller could expect. */
export const failingAs = <O extends Asked["operation"]>(operation: O) => <A>(call: Effect.Effect<A, OperationError>): Effect.Effect<A, ErrorOf<O>> =>
  Effect.catch(call, (error) => isErrorOf(operation, error) ? Effect.fail(error) : Effect.die(error))
