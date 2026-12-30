import { Effect, Predicate } from "effect"
import { PrincipalForged } from "../Errors.js"

/** Never taken for "no plugin": the application's own code may do more than any plugin (INV-BR-035). */
export const forged = (claimed: unknown) => {
  const error = new PrincipalForged({ id: Predicate.hasProperty(claimed, "id") ? String(claimed.id) : "unknown" })
  return Effect.andThen(Effect.logError(`Bridger: ${error.message}`), Effect.die(error))
}
