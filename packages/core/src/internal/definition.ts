// The run-time rules of a definition (BEH-BR-003 a to h, j and k). They repeat what the compiler checks because an untyped loader
// can hand over anything. Rule (i) comes with handoffs (34).
import { Context, Predicate, SchemaAST, type Schema } from "effect"
import { referenceProblem } from "../Contract.js"
import { InvalidDefinition } from "../Errors.js"
import type * as Plugin from "../Plugin.js"
import { isPositiveFinite } from "./duration.js"
import { isCount } from "./isCount.js"

const fieldsOf = (config: Schema.Codec<unknown, unknown>): ReadonlyArray<PropertyKey> => {
  if (Predicate.hasProperty(config, "fields") && Predicate.isObjectOrArray(config.fields)) return Object.keys(config.fields)
  const decoded = SchemaAST.toType(config.ast)
  return decoded._tag === "Objects" ? decoded.propertySignatures.map((p) => p.name) : []
}

/** `Plugin.Runtime`, `Plugin.Config()` and every `Plugin.Optional(…)`: the host makes them for each activation, so no plugin can provide or wait for one. */
const isGiven = (id: string) => id.startsWith("@bridger/core/Plugin.")

const problem = (def: Plugin.Any): string | undefined => {
  if (typeof def.id !== "string" || def.id === "" || def.id.trim() !== def.id) return "id is empty, not a string, or has surrounding whitespace"
  const ids = { requires: new Set<string>(), provides: new Set<string>(), optional: new Set<string>() }
  for (const list of ["requires", "provides", "optional"] as const) {
    const keys: unknown = list === "optional" ? def.optional ?? [] : def[list]
    if (!Array.isArray(keys)) return `${list} is not a list`
    for (const key of keys) {
      if (!Context.isKey(key) || typeof key.key !== "string") return `${list} holds something that is not a service key`
      if (isGiven(key.key)) return `${list} lists ${key.key}, which the host itself gives to every build that asks for it`
      if (ids[list].has(key.key)) return `${list} lists ${key.key} twice`
      const broken = referenceProblem(key, list)
      if (broken !== undefined) return broken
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
    const { health } = def
    if (!isCount(health.failureThreshold)) return "health.failureThreshold is not a positive integer"
    for (const name of ["every", "timeout"] as const) if (!isPositiveFinite(health[name])) return `health.${name} is not a positive finite duration`
  }
  if (def.closeTimeout !== undefined && def.closeTimeout !== "forever" && !isPositiveFinite(def.closeTimeout)) return `closeTimeout is neither a positive finite duration nor "forever"`
  return undefined
}

export const checkDefinition = (def: Plugin.Any): InvalidDefinition | undefined => {
  const reason = problem(def)
  return reason === undefined ? undefined : new InvalidDefinition({ id: typeof def.id === "string" ? def.id : "", reason })
}
