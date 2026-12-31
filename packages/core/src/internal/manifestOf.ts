import { Schema, type Context } from "effect"
import { providedBy, requiredBy, type EventIdentity } from "../Contract.js"
import type { PluginManifest, Ref } from "./manifest.js"
import { only } from "./only.js"

/** What only its author knows of a plugin. The rest is in the definition, and its `config` too, unless you give another here. */
export type ManifestDetails = Omit<PluginManifest, "manifestVersion" | "id" | "version" | "description" | "provides" | "requires" | "optional" | "listens" | "emits">
const referenceOf = ({ key: serviceId }: Context.Key<unknown, unknown>, contract: ReturnType<typeof providedBy>): Ref => contract
  ? { serviceId, version: contract.version, methods: contract.methods, ...(contract.schemas.length > 0 && { schemas: { version: contract.schemaVersion, methods: contract.schemas } }) } : { serviceId }
const neededBy = (key: Context.Key<unknown, unknown>): Ref => {
  const needed = requiredBy(key)
  return { ...referenceOf(key, needed?.contract), ...only("range", needed?.range), ...(needed && needed.sometimes.length > 0 && { sometimes: needed.sometimes }) }
}
/** With the JSON Schema of what `install` takes. A schema that has none says at least that there is a configuration. */
const configOf = (config: Schema.Codec<unknown, unknown>, volatile: ReadonlyArray<string> = []): Pick<PluginManifest, "config"> => {
  const schemaOf = () => { try { return Schema.toJsonSchemaDocument(config, { onExcessProperty: "error" }) } catch { return {} } }
  return { config: { schema: schemaOf(), volatile } }
}
/** A definition, as `Plugin.Any` has it. */
interface Described {
  readonly id: string
  readonly requires: ReadonlyArray<Context.Key<unknown, unknown>>
  readonly provides: ReadonlyArray<Context.Key<unknown, unknown>>
  readonly optional?: ReadonlyArray<Context.Key<unknown, unknown>>
  readonly listens?: ReadonlyArray<EventIdentity>
  readonly emits?: ReadonlyArray<EventIdentity>
  readonly meta?: { readonly version?: string; readonly digest?: string; readonly description?: string }
  readonly manifest?: PluginManifest
  readonly config?: Schema.Codec<unknown, unknown>
  readonly volatile?: ReadonlyArray<string>
  readonly group?: ReadonlyArray<{ readonly plugin: { readonly id: string } }>
}
/** Not checked: it may lack a version, or have a detail that no manifest has. */
export const manifestOf = ({ config, emits = [], group, id, listens = [], manifest, meta, optional = [], provides, requires, volatile }: Described, given: ManifestDetails): PluginManifest => {
  const details = { ...manifest, ...given }
  return {
    ...(config && configOf(config, volatile)), ...(group && { mounts: group.map(({ plugin }) => plugin.id) }), ...details, manifestVersion: 1, id, version: meta?.version ?? "", ...only("description", meta?.description),
    provides: provides.map((key) => referenceOf(key, providedBy(key))), requires: requires.map(neededBy),
    ...(optional.length > 0 && { optional: optional.map(neededBy) }), 
    ...(listens.length > 0 && { listens: listens.map(({ id }) => id) }), ...(emits.length > 0 && { emits: emits.map(({ id }) => id) }), ...only("digest", given.digest ?? meta?.digest)
  }
}
