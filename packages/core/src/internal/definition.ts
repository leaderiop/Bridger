// The run-time rules of a definition (BEH-BR-003 a to k). They repeat what the compiler checks because an untyped loader
// can hand over anything. That of a handoff is (i) (34). A lazy definition is checked by what its manifest says (27).
import { Context, Effect, Predicate, Schema, SchemaAST, Struct } from "effect"
import { isRange, providedBy, referenceProblem, requiredBy, satisfies, type Position } from "../Contract.js"
import { IncompatibleEngine, InvalidDefinition } from "../Errors.js"
import * as Plugin from "../Plugin.js"
import { byCodeUnit } from "./byCodeUnit.js"
import { declaredIn } from "./declared.js"
import { isPositiveFinite } from "./duration.js"
import { idProblem } from "./idProblem.js"
import { engineOf, LISTS, manifestProblem, triggersOf, unsaidIn, type PluginManifest } from "./manifest.js"
import { notOneOf, unknownName, type Names } from "./options.js"
import { VERSION } from "./version.js"

const fieldsOf = (config: Schema.Codec<unknown, unknown>): ReadonlyArray<PropertyKey> => {
  if (Predicate.hasProperty(config, "fields") && Predicate.isObjectOrArray(config.fields)) return Object.keys(config.fields)
  const decoded = SchemaAST.toType(config.ast)
  return decoded._tag === "Objects" ? decoded.propertySignatures.map((p) => p.name) : []
}

/** `Plugin.Runtime`, `Plugin.Config()` and every `Plugin.Optional(…)`: the host makes them for each activation, so no plugin can provide or wait for one. */
const isGiven = (id: string) => id.startsWith("@bridger/core/Plugin.")

/** The rule that a list of keys breaks by itself. */
export const keysProblem = (list: Position, keys: unknown): string | undefined => {
  if (!Array.isArray(keys)) return `${list} is not a list`
  const ids = new Set<string>()
  for (const key of keys) {
    if (!Context.isKey(key) || typeof key.key !== "string") return `${list} holds something that is not a service key`
    if (isGiven(key.key)) return `${list} lists ${key.key}, which the host itself gives to every build that asks for it`
    if (ids.has(key.key)) return `${list} lists ${key.key} twice`
    const broken = referenceProblem(key, list)
    if (broken !== undefined) return broken
    ids.add(key.key)
  }
  return undefined
}
const listsProblem = (def: Plugin.Declared): string | undefined => {
  const lists = { requires: def.requires, provides: def.provides, optional: def.optional ?? [] }
  for (const list of Struct.keys(lists)) {
    const broken = keysProblem(list, lists[list])
    if (broken !== undefined) return broken
  }
  const idsOf = (keys: Plugin.Keys) => new Set(keys.map(({ key }) => key)), ids = { requires: idsOf(lists.requires), provides: idsOf(lists.provides), optional: idsOf(lists.optional) }
  for (const [a, b] of [["requires", "provides"], ["requires", "optional"], ["provides", "optional"]] as const)
    for (const id of ids[a]) if (ids[b].has(id)) return `${id} is in both ${a} and ${b}`
  return eventsProblem("listens", def.listens) ?? eventsProblem("emits", def.emits)
}
const eventsProblem = (list: "listens" | "emits", events: unknown): string | undefined => {
  if (events === undefined) return undefined
  if (!Array.isArray(events)) return `${list} is not a list`
  const ids = new Set<string>()
  for (const event of events) {
    if (!Predicate.hasProperty(event, "id") || typeof event.id !== "string" || !Predicate.hasProperty(event, "mode")) return `${list} holds something that is not the key of an event`
    if (ids.has(event.id)) return `${list} lists ${event.id} twice`
    ids.add(event.id)
  }
  return undefined
}
const META: Names<Plugin.Meta> = { version: true, digest: true, description: true }
const DECLARED: Names<Plugin.Declared> = { id: true, requires: true, provides: true, optional: true, listens: true, emits: true, meta: true, manifest: true }
// The brand is there in the types only.
const CODE: { readonly [K in Exclude<keyof Plugin.Any, `~${string}`>]-?: true } = { ...DECLARED, config: true, volatile: true, closeTimeout: true, handoff: true, group: true, build: true }
const LAZY: Names<Plugin.Lazy> = { ...DECLARED, _tag: true, load: true, idle: true, holdTimeout: true }
/** A field that nobody reads, usually one that is misspelt: the types let it pass in a value that was made elsewhere. */
const fieldsProblem = (def: Plugin.Installable): string | undefined => {
  const known = Plugin.isLazy(def) ? LAZY : CODE, field = unknownName(known, def), ofMeta = unknownName(META, def.meta)
  if (field !== undefined) return `the field ${notOneOf(known, field)}`
  return ofMeta === undefined ? undefined : `in its meta the field ${notOneOf(META, ofMeta)}`
}
const HANDOFF: { readonly [K in Exclude<keyof Plugin.Handoff<unknown>, `~${string}`>]-?: true } = { version: true, schema: true, export: true, import: true, upgrades: true, alsoOn: true }
const ALSO_ON: { readonly [K in Plugin.HandoffOccasion]: true } = { restart: true, reconfigure: true }
const handoffProblem = (handoff: unknown): string | undefined => {
  if (!Predicate.isObject(handoff)) return "handoff is not one: make it with Plugin.handoff"
  const field = unknownName(HANDOFF, handoff), has = (name: string, is: (x: unknown) => boolean) => Predicate.hasProperty(handoff, name) && is(handoff[name])
  if (field !== undefined) return `in its handoff the field ${notOneOf(HANDOFF, field)}`
  if (!has("version", (x) => typeof x === "string" && x !== "")) return "the version of its handoff is not a text, or an empty one"
  if (!has("schema", Schema.isSchema)) return "the schema of its handoff is not one"
  if (!has("export", Effect.isEffect)) return "the export of its handoff is not an Effect"
  if (!has("import", Predicate.isFunction)) return "the import of its handoff is not a function"
  const alsoOn = Predicate.hasProperty(handoff, "alsoOn") ? handoff.alsoOn : undefined
  if (alsoOn !== undefined && !(Array.isArray(alsoOn) && alsoOn.every((x) => typeof x === "string" && Object.hasOwn(ALSO_ON, x)) && new Set(alsoOn).size === alsoOn.length)) return `the alsoOn of its handoff is not a list of ${Object.keys(ALSO_ON).map((x) => JSON.stringify(x)).join(" and ")}, each once at most`
  const upgrades = Predicate.hasProperty(handoff, "upgrades") ? handoff.upgrades : undefined
  if (upgrades === undefined) return undefined
  if (!Predicate.isObject(upgrades)) return "the upgrades of its handoff are not functions by version"
  const bad = Object.entries(upgrades).find(([, upgrade]) => !Predicate.isFunction(upgrade))
  if (bad) return `the upgrade of its handoff from ${JSON.stringify(bad[0])} is not a function`
  return has("version", (own) => Object.keys(upgrades).some((from) => from === own)) ? "its handoff has an upgrade from its own version" : undefined
}
/** Of what only the code says. */
const codeProblem = (def: Plugin.Any): string | undefined => {
  if (def.volatile !== undefined) {
    if (def.config === undefined) return "volatile is declared without config"
    const fields = fieldsOf(def.config)
    const unknown = def.volatile.find((name) => !fields.includes(name))
    if (unknown !== undefined) return `volatile names ${unknown}, which is not a top-level field of config`
  }
  if (def.closeTimeout !== undefined && def.closeTimeout !== "forever" && !isPositiveFinite(def.closeTimeout)) return `closeTimeout is neither a positive finite duration nor "forever"`
  return def.handoff === undefined ? undefined : handoffProblem(def.handoff)
}

/** What a manifest says of the key where it stands, in one text. The digests of its schemas tell of these, but for a manifest that has none. */
const told = (key: Context.Key<unknown, unknown>, list: (typeof LISTS)[number], hasSchemas: boolean) => {
  const required = list === "provides" ? undefined : requiredBy(key), contract = required?.contract ?? providedBy(key)
  return JSON.stringify([key.key, required?.range, contract?.version, contract?.methods, ...(hasSchemas ? [contract?.schemas.map(({ digest, method }) => [method, digest])] : [])])
}
/** The first field in which a definition is not what the manifest says. `id` is what the manifest calls it. */
const disagreementOf = (def: Plugin.Declared, id: string, manifest: PluginManifest, digest: "of the manifest" | { readonly is: string | undefined }): string | undefined => {
  if (id !== manifest.id) return "id"
  if (def.meta?.version !== manifest.version) return "version"
  if (digest === "of the manifest" ? manifest.digest !== undefined && def.meta.digest !== manifest.digest : def.meta.digest !== digest.is) return "digest"
  const declared = declaredIn(manifest), idsOf = (events: Plugin.Declared["listens"] = []) => events.map((x) => x.id).sort(byCodeUnit)
  for (const list of ["listens", "emits"] as const) if (JSON.stringify(idsOf(def[list])) !== JSON.stringify([...manifest[list] ?? []].sort(byCodeUnit))) return list
  return LISTS.find((list) => {
    const withSchemas = new Set((manifest[list] ?? []).filter(({ schemas }) => schemas !== undefined).map(({ serviceId }) => serviceId))
    const [theirs, ours] = [def[list] ?? [], declared[list]].map((keys) => keys.map((key) => told(key, list, withSchemas.has(key.key))).sort(byCodeUnit))
    return JSON.stringify(theirs) !== JSON.stringify(ours)
  })
}
/** A child has the id of its parent before its own, which its manifest does not know. */
const ownId = (id: string, parentId: string | undefined, known: string) => parentId !== undefined && id === `${parentId}/${known}` ? known : id
const lazyProblem = ({ holdTimeout, idle, manifest, meta }: Plugin.Lazy): string | undefined => {
  if (manifest.digest !== undefined && meta.digest !== manifest.digest) return "manifest: digest is not the one given beside it"
  if (triggersOf(manifest).length === 0) return "manifest: nothing can start it, as it has no provides, contributions, activation or listens"
  const unsaid = unsaidIn(manifest)
  if (unsaid !== undefined) return `manifest: it can add to ${unsaid} and does not say so, and nobody would miss it while the plugin sleeps: name what it adds in contributions, or list the point in asks if it adds nothing`
  if (idle !== undefined && !isPositiveFinite(idle)) return "idle is not a positive finite duration"
  return isPositiveFinite(holdTimeout) ? undefined : "holdTimeout is not a positive finite duration"
}
const problem = (def: Plugin.Installable, parentId: string | undefined): string | undefined => {
  const { manifest } = def, broken = idProblem(def.id) ?? (manifest === undefined ? undefined : manifestProblem(manifest))
  if (broken !== undefined) return broken
  const wrong = fieldsProblem(def) ?? listsProblem(def) ?? (Plugin.isLazy(def) ? lazyProblem(def) : codeProblem(def))
  if (wrong !== undefined || !manifest) return wrong
  if (!Plugin.isLazy(def) && def.meta?.version === undefined) return "it has `declares`, which needs a `meta.version`"
  const field = Plugin.isLazy(def) ? undefined : disagreementOf(def, ownId(def.id, parentId, manifest.id), manifest, "of the manifest"), range = engineOf(manifest)
  if (field !== undefined) return `manifest: ${field} is not that of the definition`
  return range === undefined || isRange(range) ? undefined : `manifest: engines["@bridger/core"] is not a range`
}
/** `parentId`: of one that is there as a child, or takes the place of one. */
export const checkDefinition = (def: Plugin.Installable, parentId?: string): InvalidDefinition | IncompatibleEngine | undefined => {
  const reason = problem(def, parentId), range = reason === undefined && def.manifest ? engineOf(def.manifest) : undefined
  if (reason !== undefined) return new InvalidDefinition({ id: typeof def.id === "string" ? def.id : "", reason })
  return range === undefined || satisfies(VERSION, range) ? undefined : new IncompatibleEngine({ id: def.id, engine: "@bridger/core", range, actual: VERSION })
}
/** What is wrong with the code that a lazy definition has loaded, if it is a definition at all. */
export const checkLoaded = (code: Plugin.Any | undefined, { manifest, meta }: Plugin.Lazy): { readonly breaks: string } | { readonly differsIn: string } | undefined => {
  // A module that does not export the name gives nothing.
  if (!Predicate.isObject(code)) return { breaks: `load gave ${code === undefined ? "undefined" : "something else"}, not a plugin: is the name of the export right?` }
  if (Plugin.isLazy(code)) return { differsIn: "lazy" }
  const breaks = idProblem(code.id) ?? fieldsProblem(code) ?? listsProblem(code) ?? codeProblem(code)
  if (breaks !== undefined) return { breaks }
  const differsIn = disagreementOf(code, code.id, manifest, { is: meta.digest })
  return differsIn === undefined ? undefined : { differsIn }
}
