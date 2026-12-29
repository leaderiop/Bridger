// The two steps that run plugin code: building an activation and closing it (references/core behaviours 05 and 06).
import { Cause, Config, Context, Duration, Effect, Equal, Exit, Fiber, Layer, Option, Predicate, Schema, SchemaIssue, Scope, Stream, SubscriptionRef, type ConfigProvider } from "effect"
import { CurrentCorrelation } from "./Attribution.js"
import { runAs } from "./CodeContext.js"
import { detached } from "./internal/detached.js"
import { limitOf } from "./internal/duration.js"
import { present } from "./internal/present.js"
import { keepFinalizers } from "./internal/keepFinalizers.js"
import * as Plugin from "./Plugin.js"
import { isSameConfig, nameOf, type Activation, type Broken, type Building, type Built, type Leaked, type Leak, type Override, type Own, type Registration, type RunConfig, wrappedFor } from "./Registration.js"
import type { PluginFailure, PluginId } from "./Snapshot.js"
import { identified, traced } from "./Telemetry.js"

/**
 * Raw configuration by plugin id. A function returns the schema's encoded form: for a secret given as
 * plain text the plugin's schema is `Schema.RedactedFromValue`. Values never appear in an error or a snapshot.
 */
export type ConfigSource = ConfigProvider.ConfigProvider | ((id: string) => Effect.Effect<unknown, unknown>)

const messageOf = (thrown: unknown): string => {
  const told = [Predicate.hasProperty(thrown, "message") && thrown.message, Predicate.hasProperty(thrown, "_tag") && thrown._tag, thrown]
  const [line = ""] = (told.find((x): x is string => typeof x === "string" && x !== "") ?? "unknown error").split("\n")
  return line.slice(0, 200)
}
/** The message of each failure and defect, in the order they happened. */
export const messagesOf = (exit: Exit.Exit<unknown, unknown>): ReadonlyArray<string> =>
  Exit.isSuccess(exit) ? [] : exit.cause.reasons.flatMap((r) => r._tag === "Fail" ? [messageOf(r.error)] : r._tag === "Die" ? [messageOf(r.defect)] : [])

/** Bounds the wait, not the fiber: a finalizer cannot be interrupted, so past the limit it is left running and reported. */
export const awaitWithin = <A, E>(fiber: Fiber.Fiber<A, E>, limit: Duration.Duration): Effect.Effect<Option.Option<Exit.Exit<A, E>>> =>
  Effect.timeoutOption(Fiber.await(fiber), limit)
const stillRunning = (limit: Duration.Duration) => `a finalizer is still running after ${Duration.toMillis(limit)} ms`
/** How long a cleanup of the plugin may take: its own limit, or else the host's. */
const closeLimit = ({ closeTimeout }: Plugin.Any, host: Duration.Duration) => closeTimeout === undefined ? host : limitOf(closeTimeout)

/** An author's own message can quote the value it rejects, so only texts that Effect derives from the schema are kept (BEH-BR-103). */
const issuesOf = SchemaIssue.makeFormatterStandardSchemaV1({
  leafHook: (issue) => issue._tag === "InvalidType" || issue._tag === "MissingKey" ? SchemaIssue.defaultLeafHook(issue) : "Not a valid value",
  checkHook: () => undefined
})

/** The configuration of one activation, read and decoded afresh (BEH-BR-097 to 099); fails with the message of a "ConfigInvalid" failure. */
const readConfig = ({ def, override }: Pick<Registration, "def" | "override">, source: ConfigSource, limit: Duration.Duration): Effect.Effect<unknown, string> => {
  const { config, id } = def
  if (config === undefined) return Effect.void
  const read = (): Effect.Effect<unknown, unknown> => {
    const decode = Schema.decodeUnknownEffect(config, { errors: "all" })
    if (override) return decode(override.raw)
    if (typeof source === "function") return Effect.flatMap(source(id), decode)
    return Effect.mapError(Config.schema(config, id).parse(source), (error) => error.cause)
  }
  // The limit bounds the wait, whatever the source does with an interruption.
  return Effect.flatten(detached(read)).pipe(
    Effect.catchCause((cause) => {
      const error = Cause.squash(cause)
      return Effect.fail(Schema.isSchemaError(error)
        ? [...new Set(issuesOf(error.issue).issues.map(({ path = [], message }) => `${path.length > 0 ? path.map(String).join(".") : "the value"}: ${message}`))].join("; ")
        : "the source failed")
    }),
    Effect.timeoutOrElse({ duration: limit, orElse: () => Effect.fail(`the source did not answer in ${Duration.toMillis(limit)} ms`) }))
}

/** What `reconfigure` checks before it touches anything: the configuration that the next activation would get. */
export const tryConfig = (plugin: PluginId, def: Plugin.Any, override: Override | undefined, options: { readonly config: ConfigSource; readonly buildTimeout: Duration.Duration }): Effect.Effect<Exit.Exit<unknown, string>> =>
  readConfig({ def, ...(override && { override }) }, options.config, options.buildTimeout).pipe(runAs({ kind: "config", plugin }), identified(plugin), Effect.exit)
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
export const verdictOnConfig = ({ def, override, status }: Registration, config: Own, value: unknown): AfterReconfigure => {
  switch (status.state) {
    case "waiting": case "starting": case "stopping": case "failed": case "disabled": return { kind: "restarts" }
    case "active": break
  }
  const current = status.built.config, paths = changedFields(SubscriptionRef.getUnsafe(current), value)
  if (!paths?.every((name) => def.volatile?.includes(name))) return { kind: "restarts" }
  if (paths.length > 0) return { kind: "updates", config: current, paths }
  return isSameConfig(override, config.override) ? { kind: "changes nothing" } : { kind: "stores" }
}

/** Every field that differs, as "db.pool.max", and what it becomes; under "" the whole value, when no field of it accounts for the difference. */
export const changesBetween = (before: unknown, after: unknown, at = ""): ReadonlyArray<{ readonly path: string; readonly value: unknown }> => {
  if (Equal.equals(before, after)) return []
  const hasFields = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && (at === "" || Array.isArray(x) || Object.getPrototypeOf(x) === Object.prototype)
  const changes = hasFields(before) && hasFields(after) ? [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((name) => changesBetween(before[name], after[name], at === "" ? name : `${at}.${name}`)) : []
  return changes.length > 0 ? changes : [{ path: at, value: after }]
}

/** What an activation leaves behind: a plugin that may run again, one that has failed, or one that may still hold something. */
export type Remains = { readonly state: "waiting" } | Broken | Leaked
export const leakedWith = (failure: PluginFailure | undefined, leaks: readonly [Leak, ...ReadonlyArray<Leak>]): Leaked => ({ state: "failed", phase: "leaked", leaks, failure: {
  phase: "cleanup", code: "CleanupFailed", causes: leaks.map(({ message }) => ({ message })), message: failure ? `${failure.message}; then its cleanup failed: ${leaks[0].message}` : leaks[0].message
} })
export const remainsOf = (failure: PluginFailure | undefined, leaks: ReadonlyArray<Leak>): Remains => {
  const [first, ...others] = leaks
  if (first) return leakedWith(failure, [first, ...others])
  return failure ? { state: "failed", phase: "broken", failure } : { state: "waiting" }
}

/** Why a build gave nothing. Effect closes the scope of a layer that fails, so that something may have leaked already. */
export interface BuildFailure {
  /** What a trace shows. */
  readonly message: string
  readonly failure: PluginFailure
  /**
   * Ends what is left of the build, and tells what that leaked. `clear` removes the children that the build has mounted: they
   * go in their own time, which does not count as that of the build's finalizers.
   */
  readonly end: (clear: Effect.Effect<void>) => Effect.Effect<ReadonlyArray<Leak>>
}

/** Each failure with the kept finalizer it came from, if there is one; then those that Effect left out, as it joins equal failures into one. */
const leaksOf = (messages: ReadonlyArray<string>, { failed }: Activation): ReadonlyArray<Leak> => [...messages.map((message) => {
  const at = failed.findIndex((leak) => leak.message === message)
  const [kept = { message }] = at < 0 ? [] : failed.splice(at, 1)
  return kept
}), ...failed.splice(0)]

/**
 * Every step below runs in this. It tells the plugin's code meanwhile what it is part of; what the plugin leaves running afterwards is part of nothing.
 * Kept on the registration, as a finalizer brings along the context of its build and still has to see the change that stops it.
 */
const partOfChange = (r: Registration) => <A>(step: Effect.Effect<A>): Effect.Effect<A> => Effect.flatMap(CurrentCorrelation.get, (id) => {
  r.correlation = Option.getOrUndefined(id)
  return Effect.ensuring(step, Effect.sync(() => { r.correlation = undefined }))
})

/** Never fails and never publishes: the host decides what the result means. The scope stays open either way. */
export const build = (
  registration: Registration, building: Building, runtime: Context.Context<Plugin.Runtime>, options: { readonly config: ConfigSource; readonly buildTimeout: Duration.Duration; readonly closeTimeout: Duration.Duration }
): Effect.Effect<Exit.Exit<Built, BuildFailure>> => Effect.gen(function* () {
  const { def } = registration, { running } = building, { finalizers, providers, scope } = running
  // The full cause goes to the log alone: a snapshot, an event and an error carry its message (BEH-BR-116).
  const fail = (failure: PluginFailure, end: BuildFailure["end"], cause: Cause.Cause<unknown> = Cause.empty) =>
    Effect.andThen(Effect.logError(`Bridger: plugin ${def.id} did not start: ${failure.message}`, cause), Effect.fail<BuildFailure>({ message: failure.message, failure, end }))
  const activation = (code: PluginFailure["code"], message: string, cause?: Cause.Cause<unknown>) => fail({ phase: "activation", code, message }, (clear) => Effect.as(clear, []), cause)
  const wrapped: Array<Context.Context<unknown>> = []
  for (const key of def.requires) {
    const provider = present(providers.get(key.key), `the provider of ${key.key}`)
    if (provider.key !== undefined && provider.key !== key)
      return yield* activation("KeyMismatch", `${key.key} is a different key object in the plugin and in its provider; is a package bundled twice?`)
    const given = yield* Effect.exit(Effect.sync(() => Context.make(key, wrappedFor(registration, key, Context.getUnsafe(provider.services, key)))))
    if (Exit.isFailure(given)) return yield* activation("InterceptionFailed", `an interception of ${key.key} failed: ${messageOf(Cause.squash(given.cause))}`, given.cause)
    wrapped.push(given.value)
  }
  const required = Context.mergeAll(...wrapped)
  const config = yield* Effect.catch(readConfig(registration, options.config, options.buildTimeout), (message) => activation("ConfigInvalid", message))
  const current = building.config = yield* SubscriptionRef.make(config)
  const captured = required.pipe(Context.merge(runtime),
    Context.add(Plugin.Config<unknown>(), { value: config, current: SubscriptionRef.get(current), changes: def.config === undefined ? Stream.empty : SubscriptionRef.changes(current) }))
  // A memo map shared between activations would hand a restart the closed resources of the previous one (BEH-BR-036).
  const fiber = yield* Layer.buildWithMemoMap(def.build, finalizers.memoMap, scope).pipe(
    Effect.updateContext((inherited: Context.Context<never>) => Context.merge(inherited, captured)),
    Effect.forkDetach)
  const inTime = yield* awaitWithin(fiber, options.buildTimeout)
  if (Option.isNone(inTime)) {
    const limit = closeLimit(def, options.closeTimeout)
    return yield* fail({ phase: "build", code: "BuildTimeout", message: `the build took longer than ${Duration.toMillis(options.buildTimeout)} ms` }, (clear) => Effect.gen(function* () {
      yield* Effect.forkDetach(Fiber.interrupt(fiber))
      yield* clear
      const end = yield* awaitWithin(fiber, limit)
      if (Option.isNone(end)) return leaksOf([stillRunning(limit)], running)
      const messages = messagesOf(end.value)
      if (Exit.isFailure(end.value) && messages.length > 0) yield* identified(nameOf(registration))(Effect.logError(`Bridger: plugin ${def.id}: a finalizer failed`, end.value.cause))
      return leaksOf(messages, running)
    }))
  }
  if (Exit.isFailure(inTime.value)) {
    const { cause } = inTime.value, [first, ...others] = cause.reasons.filter((reason) => !Cause.isInterruptReason(reason))
    // Effect closes the scope of a layer that fails inside the build: what its finalizers threw follows the failure itself, as
    // defects. Another typed failure is that of a step which ran beside the first.
    const leaks = leaksOf(others.flatMap((reason) => Cause.isDieReason(reason) ? [messageOf(reason.defect)] : []), running)
    const failed = (code: PluginFailure["code"], message: string) => fail({ phase: "build", code, message }, (clear) => Effect.as(clear, leaks), cause)
    if (first === undefined) return yield* failed("BuildFailed", "the build was interrupted")
    if (Cause.isFailReason(first)) return yield* failed("BuildFailed", messageOf(first.error))
    const message = messageOf(first.defect), missing = /^Service not found: (.+)$/.exec(message)?.[1]
    return yield* missing ? failed("UndeclaredAccess", `plugin ${def.id} ${Plugin.undeclared(missing)}`) : failed("BuildFailed", message)
  }
  const services = inTime.value.value, recovered = running.failed.splice(0)
  // The plugin itself went on without the layer that failed, so this is no failure of the plugin.
  if (recovered.length > 0) yield* Effect.logWarning(`Bridger: plugin ${def.id} recovered from a part of its build that did not clean up: ${recovered.map(({ message }) => message).join("; ")}`)
  const absent = def.provides.filter((key) => !services.mapUnsafe.has(key.key)).map((key) => key.key)
  if (absent.length > 0) return yield* activation("NotProvided", `the build did not provide ${absent.join(", ")}`)
  const unlisted = [...services.mapUnsafe.keys()].filter((id) => !captured.mapUnsafe.has(id) && id !== Layer.CurrentMemoMap.key && !def.provides.some((key) => key.key === id))
  if (unlisted.length > 0) yield* Effect.logWarning(`Bridger: plugin ${def.id} also builds ${unlisted.join(", ")}, which its definition does not list in \`provides\`: no other plugin can use it`)
  return { services, captured: required, config: current }
}).pipe(runAs({ kind: "build", owner: { registration, running: building.running } }), identified(nameOf(registration)), traced("build", nameOf(registration), building.running.number), Effect.exit, partOfChange(registration))

/** What failed in `finalizers`, which run as the plugin's own step; one that is still running at the limit cannot be run again beside itself. */
const finalize = (r: Registration, finalizers: Effect.Effect<void>, limit: Duration.Duration) => Effect.gen(function* () {
  const end = yield* awaitWithin(yield* Effect.forkDetach(runAs({ kind: "finalizers", of: r })(finalizers)), limit)
  if (Option.isNone(end)) return undefined
  if (Exit.isFailure(end.value)) yield* Effect.logError(`Bridger: plugin ${r.def.id}: a finalizer failed`, end.value.cause)
  return messagesOf(end.value)
}).pipe(identified(nameOf(r)))
/** Closes the activation's scope; returns one leak for each finalizer that failed, in the order they ran. */
export const close = (r: Registration, running: Activation, hostTimeout: Duration.Duration): Effect.Effect<ReadonlyArray<Leak>> => partOfChange(r)(Effect.suspend(() => {
  const limit = closeLimit(r.def, hostTimeout)
  running.finalizers.watch()
  return Effect.map(finalize(r, Scope.close(running.scope, Exit.void), limit), (messages) => leaksOf(messages ?? [stillRunning(limit)], running))
}))
/** The same for a build that has failed, once what is left of it has ended; `clear` as in `BuildFailure`. */
export const closeFailed = (r: Registration, running: Activation, { end }: BuildFailure, clear: Effect.Effect<void>, hostTimeout: Duration.Duration): Effect.Effect<ReadonlyArray<Leak>> =>
  Effect.zipWith(partOfChange(r)(end(clear)), close(r, running, hostTimeout), (early, late) => [...early, ...late])
/** Runs the kept finalizers again, each under its own limit; returns what is left. */
export const closeAgain = (r: Registration, leaks: ReadonlyArray<Leak>, hostTimeout: Duration.Duration): Effect.Effect<ReadonlyArray<Leak>> => partOfChange(r)(Effect.gen(function* () {
  const limit = closeLimit(r.def, hostTimeout), left: Array<Leak> = [], tried = new Set<Effect.Effect<void>>()
  for (const leak of leaks) {
    const { again } = leak
    if (again === undefined) { left.push(leak); continue }
    // One finalizer can fail for several reasons.
    if (tried.has(again)) continue
    tried.add(again)
    const messages = yield* finalize(r, again, limit)
    left.push(...messages ? messages.map((message) => ({ message, again })) : [{ message: stillRunning(limit) }])
  }
  return left
}))
/** What an activation needs so that its failed finalizers can be kept. */
export const keeping = (scope: Scope.Closeable): Pick<Activation, "scope" | "finalizers" | "failed"> => {
  const failed: Array<Leak> = []
  return { scope, failed, finalizers: keepFinalizers(scope, (cause, again) => { failed.push(...messagesOf(Exit.failCause(cause)).map((message) => ({ message, again }))) }) }
}
