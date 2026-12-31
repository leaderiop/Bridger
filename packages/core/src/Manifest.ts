// What a plugin says of itself as data, for whoever decides about it before any code of it runs (references/core behaviour 27; ADR-BR-041). Pure: it asks no host.
import { type Context, Equal, Schema } from "effect"
import { providedBy, requiredBy } from "./Contract.js"
import { byCodeUnit } from "./internal/byCodeUnit.js"
import { manifestProblem, type PluginManifest, type Ref } from "./internal/manifest.js"
import { only } from "./internal/only.js"
import type { Any, Declared } from "./Plugin.js"

export { LazyTrigger, PluginManifest, type ManifestData } from "./internal/manifest.js"

/** What only its author knows of a plugin. The rest is in the definition, and its `config` too, unless you give another here. */
export type ManifestDetails = Omit<PluginManifest, "manifestVersion" | "id" | "version" | "description" | "provides" | "requires" | "optional">
const referenceOf = ({ key: serviceId }: Context.Key<unknown, unknown>, contract: ReturnType<typeof providedBy>): Ref => contract ? { serviceId, version: contract.version, methods: contract.methods } : { serviceId }
const neededBy = (key: Context.Key<unknown, unknown>): Ref => {
  const needed = requiredBy(key)
  return { ...referenceOf(key, needed?.contract), ...only("range", needed?.range) }
}
/** With the JSON Schema of what `install` takes. A schema that has none says at least that there is a configuration. */
const configOf = (config: Schema.Codec<unknown, unknown>, volatile: ReadonlyArray<string> = []): Pick<PluginManifest, "config"> => {
  const schemaOf = () => { try { return Schema.toJsonSchemaDocument(config) } catch { return {} } }
  return { config: { schema: schemaOf(), volatile } }
}
/**
 * The manifest of a plugin, from its definition: plain JSON, to write to a file when the package is built, or to compare with that file in a
 * test. The definition needs a `meta.version`. For the plugin installed by `Plugin.lazy` this has to run where the code is, not in the application.
 */
export const of = ({ config, id, meta, optional = [], provides, requires, volatile }: Declared & Pick<Any, "config" | "volatile">, details: ManifestDetails = {}): PluginManifest => {
  if (meta?.version === undefined) throw new Error(`Manifest.of: plugin ${id} has no meta.version`)
  const digest = details.digest ?? meta.digest
  const manifest: PluginManifest = {
    manifestVersion: 1, id, version: meta.version, ...only("description", meta.description),
    provides: provides.map((key) => referenceOf(key, providedBy(key))), requires: requires.map(neededBy),
    ...(optional.length > 0 && { optional: optional.map(neededBy) }), ...(config && configOf(config, volatile)), ...details, ...only("digest", digest)
  }
  const problem = manifestProblem(manifest)
  if (problem !== undefined) throw new Error(`Manifest.of: plugin ${id}: ${problem}`)
  return manifest
}

/** Something in a manifest, by its path, such as "requested.egress", that is not as it was. */
export interface ConsentChange {
  readonly path: string
  readonly added?: ReadonlyArray<string>
  readonly removed?: ReadonlyArray<string>
  readonly from?: string
  readonly to?: string
}
/** Each list is sorted by path. */
export interface ConsentDiff {
  /** It asks for more. */
  readonly widened: ReadonlyArray<ConsentChange>
  readonly narrowed: ReadonlyArray<ConsentChange>
  /** `publisher`, `tier` or `residency` is another one. */
  readonly relabelled: ReadonlyArray<ConsentChange>
  /** Something else differs. What that means nobody here knows, so somebody has to look. */
  readonly unclassified: ReadonlyArray<ConsentChange>
  /** Anything but narrowed. */
  readonly requiresConsent: boolean
}
const LABELS = ["publisher", "tier", "residency"] as const
/** Compared field by field, or not at all: they are about the version itself. */
const HANDLED = new Set<string>(["manifestVersion", "version", "digest", "description", "requested", "requires", "optional", "emits", "mounts", "hostOps", ...LABELS])
const HANDLED_REQUESTS = new Set(["capabilities", "permissions", "egress"])
/** The fields that differ, but for `handled`. */
const differing = (a: object, b: object, handled: ReadonlySet<string>) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((name) => !handled.has(name) && !Equal.equals(Reflect.get(a, name), Reflect.get(b, name)))
/**
 * What `next` asks for that `previous` did not, for whoever has to agree to it; without `previous`, all of it. A function of the
 * two alone: the same answer before a download, in a gate, and in a review years later. The host never acts on it.
 */
export const consentDiff = (previous: PluginManifest | undefined, next: PluginManifest): ConsentDiff => {
  const widened: Array<ConsentChange> = [], narrowed: Array<ConsentChange> = [], relabelled: Array<ConsentChange> = [], unclassified: Array<ConsentChange> = []
  const compare = (path: string, before: ReadonlyArray<string> = [], after: ReadonlyArray<string> = []) => {
    const without = (all: ReadonlyArray<string>, others: ReadonlyArray<string>) => [...new Set(all)].filter((x) => !others.includes(x)).sort(byCodeUnit)
    const added = without(after, before), removed = without(before, after)
    if (added.length > 0) widened.push({ path, added })
    if (removed.length > 0) narrowed.push({ path, removed })
  }
  const changed = (path: string, from: string | undefined, to: string | undefined): ConsentChange => ({ path, ...(from !== undefined && { from }), ...(to !== undefined && { to }) })
  const before = previous?.requested ?? {}, after = next.requested ?? {}

  compare("requested.capabilities", before.capabilities?.map((x) => x.serviceId), after.capabilities?.map((x) => x.serviceId))
  for (const { methods, serviceId } of after.capabilities ?? []) {
    const was = before.capabilities?.find((x) => x.serviceId === serviceId), path = `requested.capabilities[${serviceId}].methods`
    if (!was) continue
    if (was.methods && methods) compare(path, was.methods, methods)
    else if (was.methods) widened.push(changed(path, "list", "all"))
    else if (methods) narrowed.push(changed(path, "all", "list"))
  }
  compare("requested.permissions", before.permissions, after.permissions)
  compare("requested.egress", before.egress?.map((x) => x.host), after.egress?.map((x) => x.host))
  for (const { host, purpose } of after.egress ?? []) {
    const was = before.egress?.find((x) => x.host === host)
    if (was && was.purpose !== purpose) unclassified.push(changed(`requested.egress[${host}].purpose`, was.purpose, purpose))
  }
  for (const list of ["emits", "mounts", "hostOps"] as const) compare(list, previous?.[list], next[list])
  for (const list of ["requires", "optional"] as const) compare(list, previous?.[list]?.map((x) => x.serviceId), next[list]?.map((x) => x.serviceId))
  for (const label of LABELS) if (previous?.[label] !== next[label]) relabelled.push(changed(label, previous?.[label], next[label]))
  // Of a first version only what it asks for is told.
  if (previous) {
    unclassified.push(...differing(before, after, HANDLED_REQUESTS).map((name) => ({ path: `requested.${name}` })), ...differing(previous, next, HANDLED).map((path) => ({ path })))
  }
  for (const list of [widened, narrowed, relabelled, unclassified]) list.sort((a, b) => byCodeUnit(a.path, b.path))
  return { widened, narrowed, relabelled, unclassified, requiresConsent: widened.length + relabelled.length + unclassified.length > 0 }
}
