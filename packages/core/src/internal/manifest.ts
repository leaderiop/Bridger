// The shape of a manifest, and what can be read from one alone (references/core behaviour 27). It imports next to nothing of the package: snapshots and records name it too.
import { Exit, Option, Schema, SchemaIssue } from "effect"
import { isTakingPart } from "./pointName.js"

const Text = Schema.optionalKey(Schema.String), Texts = Schema.optionalKey(Schema.Array(Schema.String))
/** A JSON Schema of what goes over the wire, without titles, descriptions and examples. */
const Shape = Schema.Struct({ schema: Schema.Json, definitions: Schema.JsonObject })
/**
 * What a method takes and gives, once encoded, and a stable hash of that. Where two hashes differ, the shapes tell whether the
 * later version only added to the earlier. One without shapes gave its own hash.
 */
export const MethodSchemas = Schema.Struct({ method: Schema.String, digest: Schema.String, shapes: Schema.optionalKey(Schema.Struct({ payload: Shape, success: Shape, error: Schema.optionalKey(Shape), stream: Schema.Boolean })) })
/**
 * `version` and `methods` stand together, for a service with a contract. `internal`: a plain key that never leaves its package, which the host only passes on.
 * `schemas`: those of the methods in the copy of the contract that the plugin was built with, whose version is there too. Without them the versions alone are compared until the code is there.
 */
const Reference = {
  serviceId: Schema.String, internal: Schema.optionalKey(Schema.Boolean), version: Text, methods: Texts,
  schemas: Schema.optionalKey(Schema.Struct({ version: Schema.String, methods: Schema.Array(MethodSchemas) }))
}
const ProvidedRef = Schema.Struct(Reference)
/** `range` stands with `version`, which is that of the plugin's own copy of the contract. `sometimes`: those of `methods` that a provider may lack. */
const RequiredRef = Schema.Struct({ ...Reference, range: Text, sometimes: Texts })

/** What starts a plugin whose code is not loaded yet. */
export const LazyTrigger = Schema.Union([
  /** Another plugin requires the service, or `Host.wake` names it. */
  Schema.TaggedStruct("OnService", { serviceId: Schema.String }),
  /** `Host.wake` names the contribution. */
  Schema.TaggedStruct("OnContribution", { registry: Schema.String, id: Schema.String }),
  /** Somebody dispatches the event, in any realm, or `Host.wake` names it. An `emit` starts only who has the event in `activation`, and any other dispatch also who has it in `listens`. */
  Schema.TaggedStruct("OnEvent", { eventId: Schema.String })
])
export type LazyTrigger = typeof LazyTrigger.Type

/**
 * The host reads `id`, `version`, `digest`, `provides`, `requires`, `optional`, `engines["@bridger/core"]`, `activation`,
 * `contributions`, `asks`, `listens`, `emits` and `mounts`. All else are labels, which it passes on and which mean what the application says they do. A manifest is
 * public: it must hold no configuration value.
 */
export const PluginManifest = Schema.Struct({
  manifestVersion: Schema.Literal(1),
  id: Schema.String,
  /** That of the plugin, `meta.version`. */
  version: Schema.String,
  /** Equal to `meta.digest`. One that is part of the package it describes cannot have it. */
  digest: Text,
  provides: Schema.Array(ProvidedRef),
  requires: Schema.Array(RequiredRef),
  optional: Schema.optionalKey(Schema.Array(RequiredRef)),
  /** Ranges by name. */
  engines: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  /** What starts it beside a service that it provides, a contribution that it declares, and a dispatch that waits for an event of `listens`. An event that is sent with `emit` has to be here to start it. */
  activation: Schema.optionalKey(Schema.Array(LazyTrigger)),
  /** `target` is for the registry to understand; `priority`, `before` and `after` are those of `add`. */
  contributions: Schema.optionalKey(Schema.Array(Schema.Struct({
    registry: Schema.String, id: Schema.String, role: Schema.optionalKey(Schema.Literal("veto")), target: Schema.optionalKey(Schema.Unknown), priority: Schema.optionalKey(Schema.Finite), before: Texts, after: Texts
  }))),
  /** The extension points of `requires` and `optional` that it only asks, and adds nothing to. A plugin that is loaded later says of each what it adds, in `contributions`, or lists it here. */
  asks: Texts,
  /** The ids of the events that it listens to, and of those that it emits. */
  listens: Texts,
  emits: Texts,
  /** The ids of the children that it mounts: it may mount no other. Without the list nothing is said of them, and it may mount any. */
  mounts: Texts,
  /** What it asks of the host through `Plugin.Runtime`: "mount" and "unmount". */
  hostOps: Texts,
  description: Text,
  publisher: Text,
  tier: Text,
  requested: Schema.optionalKey(Schema.Struct({
    /** Without `methods`: all of them. */
    capabilities: Schema.optionalKey(Schema.Array(Schema.Struct({ serviceId: Schema.String, methods: Texts }))),
    permissions: Texts,
    egress: Schema.optionalKey(Schema.Array(Schema.Struct({ host: Schema.String, purpose: Text })))
  })),
  residency: Text,
  config: Schema.optionalKey(Schema.Struct({ schema: Schema.Unknown, volatile: Texts })),
  /** Under the name of the package that they belong to. */
  extensions: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown))
})
/** As an author writes it: these fields and no others. */
export type PluginManifest = typeof PluginManifest.Type
/** One that was read: it may come from a later version, and have fields that nobody here knows. */
export type ManifestData = PluginManifest & { readonly [field: string]: unknown }
/** What the compiler makes of a manifest that is imported from a JSON file. The host checks the values. */
export type FromJson<T> = T extends string ? string : T extends number ? number : T extends boolean ? boolean
  : T extends ReadonlyArray<infer X> ? ReadonlyArray<FromJson<X>> : T extends object ? { readonly [K in keyof T]: FromJson<T[K]> } : T

export type Ref = typeof RequiredRef.Type
export const LISTS = ["provides", "requires", "optional"] as const

// ---- what is wrong with one
/** The fields that nobody here knows: of a later version, or misspelt. */
export const unreadIn = (manifest: object): ReadonlyArray<string> => Object.keys(manifest).filter((field) => !Object.hasOwn(PluginManifest.fields, field))
const issuesOf = SchemaIssue.makeFormatterStandardSchemaV1()
/** As "provides[1].serviceId". */
const pathOf = (path: ReadonlyArray<unknown>) => path.reduce<string>((at, name) => typeof name === "number" ? `${at}[${name}]` : at === "" ? String(name) : `${at}.${String(name)}`, "")
/** The rules between the fields of one reference. */
const refProblem = ({ internal, methods, range, schemas, sometimes, version }: Ref, isRequired: boolean): string | undefined => {
  if (version === undefined && schemas) return "schemas: without a version"
  if (version === undefined) return methods ? "methods: without a version" : range === undefined ? undefined : "range: without a version"
  if (internal !== undefined) return "internal: with a version"
  if (sometimes?.some((name) => !methods?.includes(name))) return "sometimes: not all of it in methods"
  if (!methods) return "methods: missing beside a version"
  return isRequired && range === undefined ? "range: missing beside a version" : undefined
}
/** Why it is no manifest. It names where, and never what stands there. */
export const manifestProblem = (manifest: unknown): string | undefined => {
  const read = Schema.decodeUnknownExit(PluginManifest)(manifest)
  if (Exit.isFailure(read)) {
    const [issue] = Option.match(Exit.findErrorOption(read), { onNone: () => [], onSome: (error) => issuesOf(error.issue).issues })
    return `manifest: ${pathOf(issue?.path ?? []) || "it"} is missing, or not what it should be`
  }
  for (const list of LISTS) for (const [i, ref] of (read.value[list] ?? []).entries()) {
    const problem = refProblem(ref, list !== "provides")
    if (problem !== undefined) return `manifest: ${list}[${i}].${problem}`
  }
  return undefined
}
/** The range of "@bridger/core" that it asks for; the host knows no other engine. */
export const engineOf = ({ engines }: PluginManifest): string | undefined => engines && Object.hasOwn(engines, "@bridger/core") ? engines["@bridger/core"] : undefined

/** The first extension point that it can add to and says nothing of: while its plugin sleeps, whoever asks that point would pass over what the plugin adds, such as a rule. */
export const unsaidIn = ({ asks = [], contributions = [], optional = [], requires }: PluginManifest): string | undefined =>
  [...requires, ...optional].map(({ serviceId }) => serviceId).find((id) => isTakingPart(id) && !asks.includes(id) && !contributions.some(({ registry }) => registry === id))

// ---- what starts its plugin
/** All that starts the plugin, each once: the services it provides, its contributions, what `activation` adds, then the events of `listens`, for which an `emit` does not start it. */
export const triggersOf = ({ activation = [], contributions = [], listens = [], provides }: PluginManifest): ReadonlyArray<LazyTrigger> => {
  const all: ReadonlyArray<LazyTrigger> = [
    ...provides.map(({ serviceId }) => ({ _tag: "OnService" as const, serviceId })), ...contributions.map(({ id, registry }) => ({ _tag: "OnContribution" as const, registry, id })), ...activation,
    ...listens.map((eventId) => ({ _tag: "OnEvent" as const, eventId }))
  ]
  return all.filter((trigger, i) => all.findIndex((x) => isSameTrigger(x, trigger)) === i)
}
export const isSameTrigger = (a: LazyTrigger, b: LazyTrigger): boolean => {
  switch (a._tag) {
    case "OnService": return b._tag === "OnService" && a.serviceId === b.serviceId
    case "OnContribution": return b._tag === "OnContribution" && a.registry === b.registry && a.id === b.id
    case "OnEvent": return b._tag === "OnEvent" && a.eventId === b.eventId
  }
}
