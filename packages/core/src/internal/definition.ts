// The run-time rules of a definition (BEH-BR-003 a to h). They repeat what the compiler checks because an untyped loader
// can hand over anything. Rules (i) and (j) come with handoffs (34) and contracts (26).
import { Context, Effect, SchemaAST, type Schema } from "effect"
import { InvalidDefinition } from "../Errors.js"
import type * as Plugin from "../Plugin.js"
import { isPositiveFinite } from "./duration.js"

const fieldsOf = (config: Schema.Codec<unknown, unknown>): ReadonlyArray<PropertyKey> => {
  if ("fields" in config) return Object.keys(config.fields as object)
  const decoded = SchemaAST.toType(config.ast)
  return decoded._tag === "Objects" ? decoded.propertySignatures.map((p) => p.name) : []
}

const problem = (def: Plugin.Any): string | undefined => {
  if (typeof def.id !== "string" || def.id === "" || def.id.trim() !== def.id) return "id is empty, not a string, or has surrounding whitespace"
  const ids = { requires: new Set<string>(), provides: new Set<string>(), optional: new Set<string>() }
  for (const list of ["requires", "provides", "optional"] as const) {
    const keys: unknown = list === "optional" ? def.optional ?? [] : def[list]
    if (!Array.isArray(keys)) return `${list} is not a list`
    for (const key of keys) {
      if (!Context.isKey(key) || typeof key.key !== "string") return `${list} holds something that is not a service key`
      if (ids[list].has(key.key)) return `${list} lists ${key.key} twice`
      ids[list].add(key.key)
    }
  }
  for (const [a, b] of [["requires", "provides"], ["requires", "optional"], ["provides", "optional"]] as const)
    for (const id of ids[a]) if (ids[b].has(id)) return `${id} is in both ${a} and ${b}`
  if (def.volatile !== undefined) {
    if (def.config === undefined) return "volatile is declared without config"
    const fields = fieldsOf(def.config)
    const unknown = def.volatile.find((name) => !fields.includes(name))
    if (unknown !== undefined) return `volatile names ${unknown}, which is not a top-level field of config`
  }
  if (def.health !== undefined) {
    const health = def.health as { readonly failureThreshold: number; readonly every: unknown; readonly timeout: unknown }
    if (!(health.failureThreshold >= 1)) return "health.failureThreshold is below 1"
    for (const name of ["every", "timeout"] as const) if (!isPositiveFinite(health[name])) return `health.${name} is not a positive finite duration`
  }
  return undefined
}

export const validateDefinition = (def: Plugin.Any): Effect.Effect<void, InvalidDefinition> => Effect.suspend(() => {
  const reason = problem(def)
  return reason === undefined ? Effect.void : Effect.fail(new InvalidDefinition({ id: typeof def.id === "string" ? def.id : "", reason }))
})
