// The steps of a handoff that `make` of a plugin returns (references/core behaviour 34).
import { Context, Effect, Predicate } from "effect"

interface Steps { readonly export: Effect.Effect<unknown, unknown>; readonly import: (state: unknown) => Effect.Effect<void, unknown> }
/** Where they are in what the plugin has built. No plugin can list it, so no other one gets it. */
export class OwnSteps extends Context.Service<OwnSteps, Steps>()("@bridger/core/OwnSteps") {}
/** The steps of a definition that leaves them to `make`. */
export const fromMake = {
  export: Effect.flatMap(OwnSteps, (steps) => steps.export),
  import: (state: unknown) => Effect.flatMap(OwnSteps, (steps) => steps.import(state))
}
/** Whether `make` should have returned the steps of this handoff, and has not. */
export const lacksSteps = (handoff: { readonly import: unknown } | undefined, built: Context.Context<never>): boolean => {
  if (handoff?.import !== fromMake.import) return false
  const steps: unknown = built.mapUnsafe.get(OwnSteps.key)
  return !(Predicate.hasProperty(steps, "export") && Effect.isEffect(steps.export) && Predicate.hasProperty(steps, "import") && Predicate.isFunction(steps.import))
}
