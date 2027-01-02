// What the configuration of a plugin comes to when a call brings one: read, compared, told, and then kept, taken over or a reason to start afresh (references/core behaviours 11 and 22; ADR-BR-018, 033 and 039). The host waits, publishes and stops.
import { Cause, Config, Duration, Effect, Equal, Exit, Option, Predicate, Schema, SchemaIssue, SubscriptionRef } from "effect"
import type { ConfigChange, ConfigMove } from "./Audit.js"
import { runAs } from "./CodeContext.js"
import { describeChange, type ConfigFingerprinter, type Entry } from "./ConfigFingerprinter.js"
import type { ConfigSource } from "./ConfigSource.js"
import { ConfigFingerprintUnavailable, ConfigInvalid } from "./Errors.js"
import { copied } from "./internal/copied.js"
import { detached } from "./internal/detached.js"
import { only } from "./internal/only.js"
import type { Asked, Given } from "./Legality.js"
import * as Plugin from "./Plugin.js"
import type { Wired } from "./Port.js"
import { codeOf, isHostStop, isSameConfig, nameOf, rollbackOf, runConfigOf, runOf, type Override, type Own, type Registration, type Request, type RunConfig } from "./Registration.js"
import type { ConfigOrigin } from "./Snapshot.js"
import { identified } from "./Telemetry.js"

/** What a call brings that may leave the value out: then the source counts. A copy, so that it stays what is checked, approved and recorded. */
export const ownOf = (config: unknown): Own => ({ override: config === undefined ? undefined : { raw: copied(config) } })
/** As a call has it that `GivenConfig.ts` types more closely. */
export interface ToldConfig { readonly config?: unknown; readonly configFrom?: "source" | "current" }
/** What `replace` and `reconfigure` are told: nothing when that is neither. Here an `undefined` that is given is a value like any other. */
export const toldOf = (given: ToldConfig): Own | "current" | undefined => {
  const { config, configFrom } = given
  if (config !== undefined && configFrom !== undefined) throw new Error("`config` and `configFrom` are both given, and only one can count")
  switch (configFrom) {
    case "source": return { override: undefined }
    case "current": return "current"
    case undefined: return "config" in given ? { override: { raw: copied(config) } } : undefined
  }
  // Untyped code may give any word.
  throw new Error("`configFrom` must be \"source\", or for `replace` also \"current\"")
}
/** What `reconfigure` is told: it has to be something, and "current" would change nothing. */
export const nextOf = (given: ToldConfig): Own => {
  const told = toldOf(given)
  if (told === undefined || told === "current") throw new Error("reconfigure: say which configuration, `{ config: … }` with all of the new one, or `{ configFrom: \"source\" }`")
  return told
}
/** Gives it to the plugin for its own. */
export const keep = (r: Registration, { override }: Own) => {
  if (override) r.override = override
  else delete r.override
}

const originFor = (def: Plugin.Installable, override: Override | undefined): ConfigOrigin => {
  if (override) return "caller"
  if (Plugin.isLazy(def)) return def.manifest.config ? "source" : "unknown"
  return def.config ? "source" : "none"
}
/** Its code, or the manifest while that is not loaded. */
const knownOf = (r: Registration) => codeOf(r) ?? r.def
/** What a record says of the plugin getting this for its own, with the definition that it then has. */
export const moveOf = (r: Registration, { override }: Own, def: Plugin.Installable = knownOf(r)): ConfigMove => ({ before: originOf(r), after: originFor(def, override) })
/** Where the plugin has its configuration from. */
export const originOf = (r: Registration): ConfigOrigin => originFor(knownOf(r), r.override)

/** What counts as the configuration of a plugin at one moment: the override stored for it, and the value that its run has. */
export interface Configured { readonly override: Override | undefined; /** None when no run has read one. */ readonly value: Option.Option<unknown> }
const configuredOf = (r: Registration): Configured => ({ override: r.override, value: Option.map(Option.fromUndefinedOr(runConfigOf(r)), SubscriptionRef.getUnsafe) })
/** Nobody has stored another override since, and no run has read another value. A restart that reads the same one changes nothing. */
export const isConfiguredAs = (r: Registration, was: Configured): boolean => {
  const now = configuredOf(r)
  return now.override === was.override && (Option.isNone(now.value) || Option.isNone(was.value) || Equal.equals(now.value.value, was.value.value))
}

/** An author's own message can quote the value it rejects, so only texts that Effect derives from the schema are kept (BEH-BR-103). */
const UNKNOWN_FIELD = "Unknown field"
const issuesOf = SchemaIssue.makeFormatterStandardSchemaV1({
  leafHook: (issue) => {
    switch (issue._tag) {
      case "InvalidType": case "MissingKey": return SchemaIssue.defaultLeafHook(issue)
      case "UnexpectedKey": return UNKNOWN_FIELD
      default: return "Not a valid value"
    }
  },
  checkHook: () => undefined
})

/** Not a text, as a source may fail with any. */
const NOT_GIVEN = Symbol("no configuration was given")
/** The configuration of one activation, read and decoded afresh (BEH-BR-097 to 099); fails with the message of a "ConfigInvalid" failure. */
export const readConfig = ({ def, override, realm }: Pick<Registration, "realm"> & { readonly def: Plugin.Any; readonly override?: Override | undefined }, ofHost: ConfigSource, limit: Duration.Duration, ignores: (fields: ReadonlyArray<string>) => Effect.Effect<void> = () => Effect.void): Effect.Effect<unknown, string> => {
  const { config, id } = def, source = realm.config ?? ofHost
  if (config === undefined) return override?.raw === undefined ? Effect.void : Effect.fail("the plugin takes no configuration")
  const read = (): Effect.Effect<unknown, unknown> => {
    // Nothing at all may be what the schema wants, so that is told only once it does not fit.
    const decode = (onExcessProperty: "error" | "ignore") => (raw: unknown) =>
      Effect.mapError(Schema.decodeUnknownEffect(config, { errors: "all", onExcessProperty })(raw), (error) => raw === undefined ? NOT_GIVEN : error)
    // A call brings its value for this very definition, so a field that is not there is a misspelt one. A source may serve another version too.
    if (override) return decode("error")(override.raw)
    // Settings that may all be left out are complete when all of them are.
    const orDefaults = Effect.catch((error: unknown) => error === NOT_GIVEN ? Effect.mapError(decode("ignore")({}), () => NOT_GIVEN) : Effect.fail(error))
    /** It may be for another version, and so it is no error; or misspelt, and then the plugin runs on a default that nobody meant. */
    const tellOf = (raw: unknown, isSure: (fields: ReadonlyArray<string>) => boolean = () => true) => Effect.flatMap(Effect.exit(Schema.decodeUnknownEffect(config, { errors: "all", onExcessProperty: "error" })(raw)), (exit) => {
      const error = Option.getOrUndefined(Exit.findErrorOption(exit)), fields = error ? issuesOf(error.issue).issues.flatMap(({ message, path = [] }) => message === UNKNOWN_FIELD ? [path.map(String).join(".")] : []) : []
      return fields.length > 0 && isSure(fields) ? ignores([...new Set(fields)]) : Effect.void
    })
    if (typeof source === "function") return orDefaults(Effect.flatMap(source(nameOf({ def, realm })), (raw) => Effect.tap(decode("ignore")(raw), () => tellOf(raw))))
    // Of a provider only the names of the top are compared, and only when one of them is that of a field: it may have a way of its own to write them.
    const tellOfProvider = Effect.flatMap(source.load([id]), (node) => node?._tag !== "Record" ? Effect.void
      : tellOf(Object.fromEntries(Array.from(node.keys, (key) => [key, ""])), (fields) => fields.length < node.keys.size))
    return Effect.tap(orDefaults(Effect.catch(Config.schema(config, id).parse(source), ({ cause }) =>
      Schema.isSchemaError(cause) ? Effect.flatMap(source.load([id]), (node) => Effect.fail(node === undefined ? NOT_GIVEN : cause)) : Effect.fail(cause))), () => Effect.ignore(tellOfProvider))
  }
  // The limit bounds the wait, whatever the source does with an interruption.
  return Effect.flatten(detached(read)).pipe(
    Effect.catchCause((cause) => {
      const error = Cause.squash(cause)
      if (error === NOT_GIVEN) return Effect.fail(`no configuration was given: give one as \`config\`, or in the host's \`config\` source`)
      return Effect.fail(Schema.isSchemaError(error)
        ? [...new Set(issuesOf(error.issue).issues.map(({ path = [], message }) => `${path.length > 0 ? path.map(String).join(".") : "the value"}: ${message}`))].join("; ")
        : "the source failed")
    }),
    Effect.timeoutOrElse({ duration: limit, orElse: () => Effect.fail(`the source did not answer in ${Duration.toMillis(limit)} ms`) }))
}

/** Every field that differs, as "db.pool.max", and what it becomes; under "" the whole value, when no field of it accounts for the difference. */
export const changesBetween = (before: unknown, after: unknown, at = ""): ReadonlyArray<Entry> => {
  if (Equal.equals(before, after)) return []
  const hasFields = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && (at === "" || Array.isArray(x) || Object.getPrototypeOf(x) === Object.prototype)
  const changes = hasFields(before) && hasFields(after) ? [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((name) => changesBetween(before[name], after[name], at === "" ? name : `${at}.${name}`)) : []
  return changes.length > 0 ? changes : [{ path: at, value: after }]
}
/** The fields of a configuration as the caller gave it, which nobody has decoded: the top ones, and none of what is no object. */
export const fieldsOf = (raw: unknown): ReadonlyArray<Entry> => Predicate.isReadonlyObject(raw) ? Object.entries(raw).map(([path, value]) => ({ path, value })) : []
/** What a record says of a change that is dropped: its fields go back to what they were, so the fingerprints are those of the one that `stays`. */
export const takenBack = (dropped: ConfigChange | undefined, stays: ConfigChange | undefined): ConfigChange | undefined => {
  const paths = dropped?.paths, fingerprints = stays?.fingerprints?.filter(({ path }) => paths?.includes(path))
  return paths && { paths, ...only("fingerprints", fingerprints?.length ? fingerprints : undefined) }
}

/** The top-level fields that differ; `undefined` when they do not account for the difference (BEH-BR-102). */
export const changedFields = (before: unknown, after: unknown): ReadonlyArray<string> | undefined => {
  if (Equal.equals(before, after)) return []
  if (typeof before !== "object" || typeof after !== "object" || !before || !after) return undefined
  const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((name) => !Equal.equals(Reflect.get(before, name), Reflect.get(after, name)))
  return fields.length > 0 ? fields : undefined
}

/** What becomes of a configuration that fits. All but "restarts" keep it for the plugin's own. */
export type AfterReconfigure =
  /** Nothing runs with another value. */
  | { readonly kind: "stores" }
  /** It has this one already. */
  | { readonly kind: "changes nothing" }
  /** The run takes these fields over, all of them `volatile`. */
  | { readonly kind: "updates"; readonly config: RunConfig; readonly paths: ReadonlyArray<string> }
  /** Something has to stop first, as the plugin cannot take it over while it runs. */
  | { readonly kind: "restarts" }
/** `value` is what `config` decodes to. */
export const verdictOnConfig = (r: Registration, config: Own, value: unknown): AfterReconfigure => {
  const { override, status } = r
  switch (status.state) {
    case "dormant": case "waiting": case "starting": case "stopping": case "failed": case "disabled": return { kind: "restarts" }
    case "active": break
  }
  const current = status.built.config, paths = changedFields(SubscriptionRef.getUnsafe(current), value)
  if (!paths?.every((name) => codeOf(r)?.volatile?.includes(name))) return { kind: "restarts" }
  if (paths.length > 0) return { kind: "updates", config: current, paths }
  return isSameConfig(override, config.override) ? { kind: "changes nothing" } : { kind: "stores" }
}

/** An operation that can bring a configuration for an installed plugin. */
type Bringing = Extract<Request, { readonly operation: "replace" | "reconfigure" }>
const isBringing = (request: Asked): request is Bringing => {
  switch (request.operation) {
    case "reconfigure": case "replace": return true
    case "remove": case "disable": case "restart": case "enable": case "retry": case "retryCleanup": return false
  }
}
/**
 * The configuration has to fit before anything changes. A `replace` that leaves it to the source needs that only while the plugin has a
 * run that the call would cost it: without one the source is read at the next start, by when what the source itself needs may be there.
 */
const isToCheck = (r: Registration, request: Bringing): boolean => {
  switch (request.operation) {
    case "reconfigure": return true
    case "replace": return request.config.override !== undefined || (runOf(r) !== undefined && !isHostStop(r))
  }
}
/** A configuration as it was decoded for one definition, or why it does not fit. */
interface Read { readonly def: Plugin.Any; readonly override: Override | undefined; readonly result: Exit.Exit<unknown, string> }
/** What a call has had decoded so far. */
export interface Reads {
  /** What it brings. */
  readonly read?: Read | undefined
  /** What the plugin had then, for the definition that the call names to roll back to. */
  readonly back?: Read | undefined
}
/** What the check before the record found out about the configuration that a call brings. */
export interface Found extends Reads {
  /** What the records and the gate are told of it. */
  readonly configChange?: ConfigChange | undefined
  readonly configFrom?: ConfigMove | undefined
  /** What the plugin had when that was worked out; absent when the call does not touch it. */
  readonly against?: Configured
}
/** What it changes to drop an override for what the source has: all that had been given. What the source has by now is nobody's change. */
const dropOf = (override: Override | undefined): ConfigChange | undefined => override?.fields && { paths: override.fields }
/** What a rollback to `own` is on record with: the fields that the failed `replace` had changed, as they were told of when they were stored. */
export const broughtBack = (r: Registration, own: Own, def: Plugin.Installable): Found =>
  ({ configChange: takenBack(r.override ? r.override.change : dropOf(own.override), own.override?.change), configFrom: moveOf(r, own, def) })
/** What a call brings, with what the records say of it; as it is when nobody records or approves the call. */
export const ownAsFound = (own: Own, { against, configChange: change }: Found): Own => {
  if (!change) return own
  const fields = [...new Set([...against?.override?.fields ?? [], ...change.paths])]
  return { override: own.override && { ...own.override, change, fields }, change }
}
/** What a call asks of the plugin as it is now. */
export const askedOf = (r: Registration, given: Given): Asked => given.operation === "replace" && given.config === "current" ? { ...given, config: { override: r.override } } : given
/** The same, with what the records say of a value that it brings or clears. */
export const asFound = (r: Registration, given: Given, found: Found): Asked => {
  const request = askedOf(r, given)
  return isBringing(request) ? { ...request, config: ownAsFound(request.config, found) } : request
}

/** What the configuration of a request comes to for the plugin as it is now. */
export type Settled =
  /** Something has not been read for its definition: ask again with what `read` yields as well. */
  | { readonly kind: "unread"; readonly read: Effect.Effect<Reads> }
  | { readonly kind: "refused"; readonly error: ConfigInvalid | ConfigFingerprintUnavailable }
  /** It has this one, and only what the records say of it may differ. */
  | { readonly kind: "changes nothing"; readonly config: Own }
  /** Nothing has to stop: all there is to do is to keep it for the plugin's own, and to have its run take over what `updates` says. */
  | { readonly kind: "in place"; readonly config: Own; readonly updates?: { readonly paths: ReadonlyArray<string>; readonly apply: Effect.Effect<void> } }
  /** It fits, or there is none to check. What the operation does with the plugin gives it to it. */
  | { readonly kind: "goes with the operation" }
/** Whether nothing has to stop or start for it. */
export const leavesRunning = (settled: Settled): boolean => {
  switch (settled.kind) {
    case "in place": case "changes nothing": return true
    case "unread": case "refused": case "goes with the operation": return false
  }
}

/** A plugin that is not installed yet. */
type Coming = Pick<Registration, "def" | "realm" | "link">
export interface Configurations {
  /** Whether what brings a plugin gives it a configuration that fits. Of code that is not loaded the build finds out. */
  readonly fits: (coming: Coming, own: Own) => Effect.Effect<void, ConfigInvalid>
  /** The same for an `install`, whose fields are told as they were given. */
  readonly ofInstall: (coming: Coming, own: Own) => Effect.Effect<Found, ConfigInvalid | ConfigFingerprintUnavailable>
  /** Before the request is recorded: whether it fits, and what it changes. */
  readonly prepare: (r: Registration, given: Given) => Effect.Effect<Found, ConfigInvalid | ConfigFingerprintUnavailable>
  /** When the operation is decided. `onlyStores`: it keeps the value for the next start, whatever that is. Changes nothing itself. */
  readonly settle: (r: Registration, request: Asked, reads: Reads, onlyStores: boolean) => Settled
}
export const makeConfigurations = ({ buildTimeout, fingerprinter, fingerprintTimeout, source }: {
  readonly source: ConfigSource
  readonly buildTimeout: Duration.Duration
  readonly fingerprinter: Wired<ConfigFingerprinter["Service"]> | undefined
  readonly fingerprintTimeout: Duration.Duration
}): Configurations => {
  /** The configuration that the next activation would get. */
  const read = (r: Coming, def: Plugin.Any, override: Override | undefined): Effect.Effect<Read> =>
    readConfig({ def, override, realm: r.realm }, source, buildTimeout).pipe(runAs({ kind: "config", of: r }), identified(nameOf(r)), Effect.exit, Effect.map((result) => ({ def, override, result })))
  /** The code whose schema the value has to fit. Nothing while that is not loaded: then the build finds out, as after an `install` (BEH-BR-247). */
  const schemaOf = (r: Registration, request: Bringing) => codeOf(request.operation === "replace" ? { def: request.def } : r)
  const misfit = (r: Coming, result: Exit.Failure<unknown, string>) => new ConfigInvalid({ ...nameOf(r), reason: Option.getOrThrow(Exit.findErrorOption(result)) })
  const fits: Configurations["fits"] = (coming, { override }) => override === undefined || Plugin.isLazy(coming.def) ? Effect.void
    : Effect.flatMap(read(coming, coming.def, override), ({ result }) => Exit.isFailure(result) ? Effect.fail(misfit(coming, result)) : Effect.void)
  /** What a rollback would bring back, if that has to be checked: the very definition that has a configuration has taken it before, and of code that is not loaded the build finds out. */
  const broughtBackBy = (r: Registration, request: Bringing) => {
    if (request.operation !== "replace" || !r.override) return undefined
    const def = rollbackOf(request.wayBack)?.def
    return def === undefined || def === r.def || Plugin.isLazy(def) ? undefined : { def, override: r.override }
  }
  const readBack = (r: Registration, { def, override }: { readonly def: Plugin.Any; readonly override: Override }) => read(r, def, override)
  const misfitBack = (r: Registration, result: Exit.Failure<unknown, string>) =>
    new ConfigInvalid({ ...nameOf(r), reason: `the definition to roll back to does not take it: ${misfit(r, result).reason}` })
  return {
    fits,
    ofInstall: (coming, own) => own.override === undefined ? Effect.succeed({}) : Effect.andThen(fits(coming, own),
      Effect.map(describeChange(fingerprinter, fingerprintTimeout, { operation: "install", target: nameOf(coming), form: "raw" }, fieldsOf(own.override.raw)), (configChange) => ({ configChange }))),
    prepare: (r, given) => Effect.gen(function* () {
      const request = askedOf(r, given)
      if (!isBringing(request)) return {}
      const { config, operation } = request, { override } = config, def = schemaOf(r, request), against = configuredOf(r), configFrom = moveOf(r, config, operation === "replace" ? request.def : undefined), target = nameOf(r)
      const kept = broughtBackBy(r, request), back = kept && (yield* readBack(r, kept))
      if (back && Exit.isFailure(back.result)) return yield* misfitBack(r, back.result)
      let change = dropOf(against.override)
      if (!def) return { configChange: override ? yield* describeChange(fingerprinter, fingerprintTimeout, { operation, target, form: "raw" }, fieldsOf(override.raw)) : change, configFrom, against, back }
      if (!isToCheck(r, request)) return { configChange: change, configFrom, against, back }
      const found = yield* read(r, def, override)
      if (Exit.isFailure(found.result)) return yield* misfit(r, found.result)
      if (override) {
        const code = codeOf(r), now = Option.isSome(against.value) ? against.value.value : code && Option.getOrUndefined(Exit.getSuccess((yield* read(r, code, against.override)).result))
        change = yield* describeChange(fingerprinter, fingerprintTimeout, { operation, target, form: "decoded" }, changesBetween(now ?? {}, found.result.value))
      }
      return { configChange: change, configFrom, against, read: found, back }
    }),
    settle: (r, request, { back, read: found }, onlyStores) => {
      if (!isBringing(request)) return { kind: "goes with the operation" }
      const kept = broughtBackBy(r, request)
      if (kept) {
        if (back?.def !== kept.def || back.override !== kept.override) return { kind: "unread", read: Effect.map(readBack(r, kept), (back) => ({ back })) }
        if (Exit.isFailure(back.result)) return { kind: "refused", error: misfitBack(r, back.result) }
      }
      if (!isToCheck(r, request)) return { kind: "goes with the operation" }
      const { config } = request, def = schemaOf(r, request)
      if (!def) return onlyStores ? { kind: "in place", config } : { kind: "goes with the operation" }
      if (found?.def !== def || !isSameConfig(found.override, config.override)) return config.change?.fingerprints
        ? { kind: "refused", error: new ConfigFingerprintUnavailable({ operation: "reconfigure", message: "configuration fingerprints unavailable: definition changed" }) }
        : { kind: "unread", read: Effect.map(read(r, def, config.override), (read) => ({ read })) }
      if (Exit.isFailure(found.result)) return { kind: "refused", error: misfit(r, found.result) }
      if (request.operation === "replace") return { kind: "goes with the operation" }
      const { value } = found.result, next: AfterReconfigure = onlyStores ? { kind: "stores" } : verdictOnConfig(r, config, value)
      switch (next.kind) {
        case "restarts": return { kind: "goes with the operation" }
        case "stores": return { kind: "in place", config }
        case "changes nothing": return { kind: "changes nothing", config }
        case "updates": return { kind: "in place", config, updates: { paths: next.paths, apply: SubscriptionRef.set(next.config, value) } }
      }
    }
  }
}
