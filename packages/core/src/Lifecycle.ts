// The two steps that run plugin code: building an activation and closing it (references/core behaviours 05 and 06).
import { Cause, Config, Context, Duration, Effect, Equal, Exit, Fiber, Layer, Option, Schema, SchemaIssue, Scope, Stream, SubscriptionRef, type ConfigProvider } from "effect"
import { correlatedBy, CurrentCorrelation } from "./Attribution.js"
import { closedContext } from "./internal/closedContext.js"
import { detached } from "./internal/detached.js"
import { limitOf } from "./internal/duration.js"
import { keepFinalizers } from "./internal/keepFinalizers.js"
import * as Plugin from "./Plugin.js"
import { ActivePlugin, nameOf, type Activation, type Broken, type Leaked, type Leak, type Override, type Registration, wrappedFor } from "./Resolver.js"
import type { PluginFailure, PluginId } from "./Snapshot.js"
import { identified, traced } from "./Telemetry.js"

/** The plugin whose build or finalizer the fiber runs, if any: a wait for the host from there would never end. */
export const CurrentTransition = Context.Reference<Option.Option<PluginId>>("@bridger/core/CurrentTransition", { defaultValue: Option.none })

/**
 * Raw configuration by plugin id. A function returns the schema's encoded form: for a secret given as
 * plain text the plugin's schema is `Schema.RedactedFromValue`. Values never appear in an error or a snapshot.
 */
export type ConfigSource = ConfigProvider.ConfigProvider | ((id: string) => Effect.Effect<unknown, unknown>)

const messageOf = (thrown: unknown): string => {
  const error = thrown as { readonly message?: unknown; readonly _tag?: unknown } | null | undefined
  const text = [error?.message, error?._tag, error].find((x) => typeof x === "string" && x !== "") ?? "unknown error"
  return (text as string).split("\n")[0]!.slice(0, 200)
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

/** Runs plugin code with nothing of its caller's but References, marked as this plugin's own step. */
const asStepOf = (plugin: PluginId) => <A, E>(effect: Effect.Effect<A, E>) => effect.pipe(
  Effect.provideService(CurrentTransition, Option.some(plugin)),
  identified(plugin),
  Effect.updateContext(closedContext))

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
  readConfig({ def, ...(override && { override }) }, options.config, options.buildTimeout).pipe(asStepOf(plugin), Effect.exit)
/** The top-level fields that differ; `undefined` when they do not account for the difference (BEH-BR-102). */
export const changedFields = (before: unknown, after: unknown): ReadonlyArray<string> | undefined => {
  if (Equal.equals(before, after)) return []
  if (typeof before !== "object" || typeof after !== "object" || !before || !after) return undefined
  const a = before as Record<string, unknown>, b = after as Record<string, unknown>
  const fields = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((name) => !Equal.equals(a[name], b[name]))
  return fields.length > 0 ? fields : undefined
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
export const remainsOf = (failure: PluginFailure | undefined, leaks: ReadonlyArray<Leak>): Remains => {
  const [first] = leaks
  if (first) return { state: "failed", phase: "leaked", leaks, failure: {
    phase: "cleanup", code: "CleanupFailed", causes: leaks.map(({ message }) => ({ message })), message: failure ? `${failure.message}; then its cleanup failed: ${first.message}` : first.message
  } }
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
  return at < 0 ? { message } : failed.splice(at, 1)[0]!
}), ...failed.splice(0)]

/** Never fails and never publishes: the host decides what the result means. The scope stays open either way. */
export const build = (
  registration: Registration, running: Activation, runtime: Plugin.RuntimeShape, options: { readonly config: ConfigSource; readonly buildTimeout: Duration.Duration; readonly closeTimeout: Duration.Duration }
): Effect.Effect<Exit.Exit<Context.Context<never>, BuildFailure>> => Effect.gen(function* () {
  const { def } = registration, { finalizers, providers, scope } = running
  // The full cause goes to the log alone: a snapshot, an event and an error carry its message (BEH-BR-116).
  const fail = (failure: PluginFailure, end: BuildFailure["end"], cause: Cause.Cause<unknown> = Cause.empty) =>
    Effect.andThen(Effect.logError(`Bridger: plugin ${def.id} did not start: ${failure.message}`, cause), Effect.fail<BuildFailure>({ message: failure.message, failure, end }))
  const activation = (code: PluginFailure["code"], message: string, cause?: Cause.Cause<unknown>) => fail({ phase: "activation", code, message }, (clear) => Effect.as(clear, []), cause)
  const captured = new Map<string, unknown>()
  for (const key of def.requires) {
    const provider = providers.get(key.key)!
    if (provider.key !== undefined && provider.key !== key)
      return yield* activation("KeyMismatch", `${key.key} is a different key object in the plugin and in its provider; is a package bundled twice?`)
    const wrapped = yield* Effect.exit(Effect.sync(() => wrappedFor(registration, key, provider.service)))
    if (Exit.isFailure(wrapped)) return yield* activation("InterceptionFailed", `an interception of ${key.key} failed: ${messageOf(Cause.squash(wrapped.cause))}`, wrapped.cause)
    captured.set(key.key, wrapped.value)
  }
  running.captured = Context.makeUnsafe(new Map(captured))
  const config = yield* Effect.catch(readConfig(registration, options.config, options.buildTimeout), (message) => activation("ConfigInvalid", message))
  const current = running.config = yield* SubscriptionRef.make(config)
  captured.set(Plugin.Runtime.key, runtime)
  captured.set(Plugin.Config().key, { value: config, current: SubscriptionRef.get(current), changes: def.config === undefined ? Stream.empty : SubscriptionRef.changes(current) } satisfies Plugin.ConfigShape<unknown>)
  // A memo map shared between activations would hand a restart the closed resources of the previous one (BEH-BR-036).
  const fiber = yield* Layer.buildWithMemoMap(def.build as Layer.Layer<never, unknown>, finalizers.memoMap, scope).pipe(
    Effect.updateContext((inherited: Context.Context<never>) => Context.merge(inherited, Context.makeUnsafe<never>(captured))),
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
    const message = messageOf(first.defect), undeclared = /^Service not found: (.+)$/.exec(message)
    return yield* undeclared ? failed("UndeclaredAccess", `plugin ${def.id} uses ${undeclared[1]}, which its definition does not require`) : failed("BuildFailed", message)
  }
  const services = inTime.value.value, recovered = running.failed.splice(0)
  // The plugin itself went on without the layer that failed, so this is no failure of the plugin.
  if (recovered.length > 0) yield* Effect.logWarning(`Bridger: plugin ${def.id} recovered from a part of its build that did not clean up: ${recovered.map(({ message }) => message).join("; ")}`)
  const absent = def.provides.filter((key) => !services.mapUnsafe.has(key.key)).map((key) => key.key)
  if (absent.length > 0) return yield* activation("NotProvided", `the build did not provide ${absent.join(", ")}`)
  const unlisted = [...services.mapUnsafe.keys()].filter((id) => !captured.has(id) && id !== Layer.CurrentMemoMap.key && !def.provides.some((key) => key.key === id))
  if (unlisted.length > 0) yield* Effect.logWarning(`Bridger: plugin ${def.id} also builds ${unlisted.join(", ")}, which its definition does not list in \`provides\`: no other plugin can use it`)
  return services
}).pipe(askingChange(registration), Effect.provideService(ActivePlugin, Option.some({ registration, running })), asStepOf(nameOf(registration)), traced("build", nameOf(registration), running.number), Effect.exit)

/** Runs a build or a close of `r`, which tells the plugin's code meanwhile what it is part of. What the plugin leaves running afterwards is part of nothing. */
export const partOfChange = (r: Registration) => <A>(step: Effect.Effect<A>): Effect.Effect<A> => Effect.flatMap(CurrentCorrelation.get, (id) => {
  r.correlation = Option.getOrUndefined(id)
  return Effect.ensuring(step, Effect.sync(() => { r.correlation = undefined }))
})

/** Tells code of `r` what `partOfChange` says, asked each time. */
const askingChange = (r: Registration) => correlatedBy(() => Option.fromUndefinedOr(r.correlation))

/** What failed in `finalizers`, which run as the plugin's own step; one that is still running at the limit cannot be run again beside itself. */
const finalize = (r: Registration, finalizers: Effect.Effect<void>, limit: Duration.Duration) => Effect.gen(function* () {
  const end = yield* awaitWithin(yield* Effect.forkDetach(asStepOf(nameOf(r))(askingChange(r)(finalizers))), limit)
  if (Option.isNone(end)) return undefined
  if (Exit.isFailure(end.value)) yield* Effect.logError(`Bridger: plugin ${r.def.id}: a finalizer failed`, end.value.cause)
  return messagesOf(end.value)
}).pipe(identified(nameOf(r)))
/** Closes the activation's scope; returns one leak for each finalizer that failed, in the order they ran. */
export const close = (r: Registration, running: Activation, hostTimeout: Duration.Duration): Effect.Effect<ReadonlyArray<Leak>> => Effect.suspend(() => {
  const limit = closeLimit(r.def, hostTimeout)
  running.finalizers.watch()
  return Effect.map(finalize(r, Scope.close(running.scope, Exit.void), limit), (messages) => leaksOf(messages ?? [stillRunning(limit)], running))
})
/** Runs the kept finalizers again, each under its own limit; returns what is left. */
export const closeAgain = (r: Registration, leaks: ReadonlyArray<Leak>, hostTimeout: Duration.Duration): Effect.Effect<ReadonlyArray<Leak>> => Effect.gen(function* () {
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
})
/** What an activation needs so that its failed finalizers can be kept. */
export const keeping = (scope: Scope.Closeable): Pick<Activation, "scope" | "finalizers" | "failed"> => {
  const failed: Array<Leak> = []
  return { scope, failed, finalizers: keepFinalizers(scope, (cause, again) => { failed.push(...messagesOf(Exit.failCause(cause)).map((message) => ({ message, again }))) }) }
}
