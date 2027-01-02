// The two steps that run plugin code: building an activation and closing it (references/core behaviours 05 and 06).
import { Cause, Context, Duration, Effect, Exit, Fiber, Layer, Option, Predicate, Scope, Stream, SubscriptionRef } from "effect"
import { CurrentCorrelation } from "./Attribution.js"
import { runAs } from "./CodeContext.js"
import type { ConfigSource } from "./ConfigSource.js"
import { readConfig } from "./Configuration.js"
import { KeyMismatch } from "./Errors.js"
import type { Injection } from "./Injection.js"
import { without } from "./internal/copied.js"
import { checkLoaded } from "./internal/definition.js"
import { detached } from "./internal/detached.js"
import { limitOf } from "./internal/duration.js"
import { only } from "./internal/only.js"
import { present } from "./internal/present.js"
import { keepFinalizers } from "./internal/keepFinalizers.js"
import { lacksSteps, OwnSteps } from "./internal/ownSteps.js"
import { rescued } from "./internal/rescued.js"
import { watchedContext } from "./internal/watchedContext.js"
import { OptionalLookup, undeclared } from "./internal/optional.js"
import * as Plugin from "./Plugin.js"
import { codeOf, nameOf, rollbackOf, type Activation, type Broken, type Building, type Built, type Course, type Leaked, type Leak, type Owner, type Registration, type Woken, type TurnedOff } from "./Registration.js"
import { incompatible, idOfProvider } from "./Resolver.js"
import type { PluginFailure } from "./Snapshot.js"
import { MADE_BY } from "./internal/pointName.js"
import { isMadeByPoint } from "./Contract.js"
import { identified, traced } from "./Telemetry.js"
import type { Delivery } from "./Captures.js"
import { offered } from "./Wrapping.js"

const isText = (x: unknown): x is string => typeof x === "string" && x !== ""
/** Names the fields of an error that says nothing itself, and not what they hold: that may be a secret. */
const describe = (error: object): string => {
  const { constructor: { name: kind = "" } = {} } = error, tag = "_tag" in error && isText(error._tag) ? error._tag : error instanceof Error ? kind : "an error"
  const fields = Object.keys(error).filter((x) => !["_tag", "name", "message", "stack", "cause"].includes(x))
  return fields.length === 0 ? tag : `${tag} (fields: ${fields.join(", ")}; give the error a message to see more)`
}
const messageOf = (thrown: unknown): string => {
  const told = Predicate.hasProperty(thrown, "message") ? thrown.message : thrown
  const [line = ""] = (isText(told) ? told : Predicate.isObject(thrown) ? describe(thrown) : "unknown error").split("\n")
  return line.slice(0, 200)
}
/** On what the release of a resource of `Plugin.Runtime.acquire` has failed with: the label of that. */
export class ReleaseOf extends Context.Service<ReleaseOf, string>()("@bridger/core/internal/ReleaseOf") {}
const failuresIn = (reasons: ReadonlyArray<Cause.Reason<unknown>>): ReadonlyArray<Leak> => reasons.flatMap((reason) =>
  Cause.isInterruptReason(reason) ? [] : [{ message: messageOf(Cause.isFailReason(reason) ? reason.error : reason.defect), ...only("label", Context.getOrUndefined(Cause.reasonAnnotations(reason), ReleaseOf)) }])
/** Each failure and defect, in the order they happened. */
export const failuresOf = (exit: Exit.Exit<unknown, unknown>): ReadonlyArray<Leak> => Exit.isSuccess(exit) ? [] : failuresIn(exit.cause.reasons)
export const messagesOf = (exit: Exit.Exit<unknown, unknown>): ReadonlyArray<string> => failuresOf(exit).map(({ message }) => message)

/** Bounds the wait, not the fiber: a finalizer cannot be interrupted, so past the limit it is left running and reported. */
export const awaitWithin = <A, E>(fiber: Fiber.Fiber<A, E>, limit: Duration.Duration): Effect.Effect<Option.Option<Exit.Exit<A, E>>> =>
  Effect.timeoutOption(Fiber.await(fiber), limit)
/** The limits of the host for a cleanup: `each` for that of a plugin which does not set its own, and `share`, which a shutdown leaves to it. */
export interface CleanupLimits { readonly each: Duration.Duration; readonly share: Effect.Effect<void> }
/** How a cleanup of the plugin ended, or why nobody waits for it any more. */
const endOfCleanup = <A, E>(r: Registration, fiber: Fiber.Fiber<A, E>, { each, share }: CleanupLimits): Effect.Effect<Exit.Exit<A, E> | { readonly late: string }> => {
  const own = codeOf(r)?.closeTimeout, limit = own === undefined ? each : limitOf(own)
  /** A clock that fails once must not end the wait early; one that is broken for good must not keep it from ending. */
  const passes = (timer: Effect.Effect<void>, late: string) => Effect.as(rescued(timer, timer), { late })
  return Effect.raceAllFirst([
    Fiber.await(fiber),
    passes(Effect.sleep(limit), `a finalizer is still running after ${Duration.toMillis(limit)} ms`),
    passes(share, "a finalizer is still running, and the shutdown has to go on")
  ])
}

/** What an activation leaves behind: a plugin that may run again, one that nobody needs, one that may not start, one that has failed, or one that may still hold something. */
export type Remains = { readonly state: "waiting" } | { readonly state: "dormant"; readonly woken?: Woken } | TurnedOff | Broken | Leaked
/** What a snapshot and an error say when a step of the host has died; the log has the cause. */
export const HOST_DIED = "a step of the host died"
export const leakedWith = (of: Activation, failure: PluginFailure | undefined, leaks: readonly [Leak, ...ReadonlyArray<Leak>]): Leaked => ({ state: "failed", phase: "leaked", of, leaks, failure: {
  phase: "cleanup", code: "CleanupFailed", causes: leaks.map(({ label, message }) => ({ message, ...only("label", label) })), message: failure ? `${failure.message}; then its cleanup failed: ${leaks[0].message}` : leaks[0].message
} })
/** Of a run that was active, or was to be: where its stop leads if nothing leaks. */
export const remainsOf = (of: Activation, course: Course, leaks: ReadonlyArray<Leak>): Remains => {
  const [first, ...others] = leaks
  if (first) return leakedWith(of, course.kind === "broken" ? course.failure : undefined, [first, ...others])
  switch (course.kind) {
    case "asked": return { state: "waiting" }
    case "broken": return { state: "failed", phase: "broken", failure: course.failure }
    case "idle": return { state: "dormant", ...only("woken", course.woken) }
    case "refused": return { state: "disabled", by: "refusal-list", reason: course.reason }
  }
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
const leaksOf = (failures: ReadonlyArray<Leak>, { failed }: Activation): ReadonlyArray<Leak> => [...failures.map((failure) => {
  const at = failed.findIndex(({ label, message }) => message === failure.message && label === failure.label)
  const [kept = failure] = at < 0 ? [] : failed.splice(at, 1)
  return kept
}), ...failed.splice(0)]

/**
 * Every step below runs in this. It tells the plugin's code meanwhile what it is part of; what the plugin leaves running afterwards is part of nothing.
 * Kept on the registration, as a finalizer brings along the context of its build and still has to see the change that stops it.
 */
export const partOfChange = (r: Registration) => <A>(step: Effect.Effect<A>): Effect.Effect<A> => Effect.flatMap(CurrentCorrelation.get, (id) => {
  r.correlation = Option.getOrUndefined(id)
  return Effect.ensuring(step, Effect.sync(() => { r.correlation = undefined }))
})

/** The code of a lazy plugin, once it is what the manifest says (BEH-BR-246). What `load` failed with is for the log alone: it may quote anything. */
const loadedOf = Effect.fnUntraced(function* (def: Plugin.Lazy, load: Plugin.Lazy["load"], limit: Duration.Duration, fail: (code: PluginFailure["code"], message: string, cause?: Cause.Cause<unknown>) => Effect.Effect<never, BuildFailure>) {
  const inTime = yield* Effect.timeoutOption(detached(() => load), limit)
  if (Option.isNone(inTime)) return yield* fail("LoadFailed", `the load took longer than ${Duration.toMillis(limit)} ms`)
  if (Exit.isFailure(inTime.value)) {
    const { cause } = inTime.value
    return yield* fail("LoadFailed", cause.reasons.some(Cause.isFailReason) ? "the load failed: the log has the reason" : Cause.hasInterruptsOnly(cause) ? "the load was interrupted" : "the load died: the log has the reason", cause)
  }
  const code = inTime.value.value, wrong = checkLoaded(code, def)
  if (!wrong) return code
  return yield* "breaks" in wrong ? fail("InvalidDefinition", wrong.breaks) : fail("ManifestMismatch", `the loaded definition is not what its manifest says: ${wrong.differsIn}`)
})

/** Of what was still coming up: nothing is wrong with it. */
export const HOST_CLOSED = "the host closed before it was done", TAKEN_AWAY = "it was stopped before it was done, as its time to drain had passed"
/** Never fails and never publishes: the host decides what the result means. The scope stays open either way. */
export const build = (
  registration: Registration, building: Building, runtime: Context.Context<Plugin.Runtime>, options: { readonly config: ConfigSource; readonly injection: Injection; readonly buildTimeout: Duration.Duration; readonly cleanup: CleanupLimits; /** Ends, and says why, when nobody would use what the build makes. */ readonly cutShort: Effect.Effect<string>; /** Nobody would: then it is no news that it made nothing. */ readonly superseded: () => boolean; /** Whether the host has a service of this id for the plugin. */ readonly isOffered: (serviceId: string) => boolean; /** Has the code that a lazy plugin has loaded kept, and shown. */ readonly keep: (code: Plugin.Any) => Effect.Effect<void>; readonly delivery: Delivery }
): Effect.Effect<Exit.Exit<Built, BuildFailure>> => Effect.gen(function* () {
  const { def: installed } = registration, { running } = building, { finalizers, providers, scope } = running
  // The full cause goes to the log alone: a snapshot, an event and an error carry its message (BEH-BR-116).
  const fail = (failure: PluginFailure, end: BuildFailure["end"], cause: Cause.Cause<unknown> = Cause.empty) =>
    // Whoever has named a rollback is told of the failure, and has an answer to it.
    Effect.andThen(Effect.suspend(() => (options.superseded() ? Effect.logInfo : rollbackOf(registration.wayBack?.asked) ? Effect.logWarning : Effect.logError)(`Bridger: plugin ${installed.id} did not start: ${failure.message}`, cause)), Effect.fail<BuildFailure>({ message: failure.message, failure, end }))
  /** Before anything of the plugin has run. */
  const unbegun = (phase: "load" | "activation") => (code: PluginFailure["code"], message: string, cause?: Cause.Cause<unknown>) => fail({ phase, code, message }, (clear) => Effect.as(clear, []), cause)
  const activation = unbegun("activation"), there = codeOf(registration)
  const orCutShort = <A>(step: Effect.Effect<A, BuildFailure>, phase: "load" | "activation") => Effect.raceFirst(step, Effect.flatMap(options.cutShort, (why) => unbegun(phase)("BuildTimeout", why)))
  const def = there ?? (yield* Plugin.isLazy(installed) ? orCutShort(loadedOf(installed, options.injection.loadOf(nameOf(registration), installed), options.buildTimeout, unbegun("load")), "load") : Effect.die(new Error("Bridger: a definition without code")))
  if (!there) yield* options.keep(def)
  const wrapped: Array<Context.Context<unknown>> = []
  for (const key of def.requires) {
    const provider = present(providers.get(key.key), `the provider of ${key.key}`)
    const fit = options.delivery.fitOf([key], provider)
    switch (fit.state) {
      case "fits": break
      case "other key": return yield* activation("KeyMismatch", new KeyMismatch({ serviceId: key.key }).message)
      // That of the consumer was compared before either was installed, but for code that a lazy plugin has loaded since, whose manifest need not have the schemas.
      case "other version": return yield* fit.by === "consumer" ? activation("IncompatibleContract", incompatible(nameOf(registration), idOfProvider(provider), fit).message)
        : activation("InterceptionFailed", `an interception of ${key.key} is for another version than its provider has`)
    }
    const given = yield* Effect.exit(Effect.map(options.delivery.deliver(key, provider, "required", scope), (service) => Context.make(key, service)))
    const refusal = Option.getOrUndefined(Exit.findErrorOption(given))
    if (refusal) return yield* activation("ResolutionRefused", refusal.message)
    if (Exit.isFailure(given)) return yield* activation("InterceptionFailed", `an interception of ${key.key} failed: ${messageOf(Cause.squash(given.cause))}`, given.cause)
    wrapped.push(given.value)
  }
  const required = Context.mergeAll(...wrapped)
  const config = yield* orCutShort(Effect.catch(readConfig({ def, override: registration.override, realm: registration.realm }, options.config, options.buildTimeout, (fields) =>
    Effect.logWarning(`Bridger: plugin ${def.id}: its configuration has ${fields.join(", ")}, which it does not know: is the name the right one?`)), (message) => activation("ConfigInvalid", message)), "activation")
  const current = building.config = yield* SubscriptionRef.make(config)
  const captured = required.pipe(Context.merge(runtime),
    Context.add(Plugin.Config<unknown>(), { config: without(config, def.volatile ?? [], (name) => `plugin ${def.id}: ${name} may change without a restart, so \`config\` does not have it: read it from \`current\``), current: SubscriptionRef.get(current), changes: def.config === undefined ? Stream.empty : SubscriptionRef.changes(current) }))
  // A memo map shared between activations would hand a restart the closed resources of the previous one (BEH-BR-036).
  const missed = new Set<string>(), optional = new Set(def.optional?.map(({ key }) => key))
  const miss = (id: string) => {
    if (optional.has(id)) throw new OptionalLookup(def.id, id)
    missed.add(id)
  }
  const fiber = yield* Layer.buildWithMemoMap(options.injection.layerOf(nameOf(registration), def), finalizers.memoMap, scope).pipe(
    Effect.updateContext((inherited: Context.Context<never>) => watchedContext(captured, inherited, miss)),
    Effect.forkDetach)
  const late = `the build took longer than ${Duration.toMillis(options.buildTimeout)} ms`
  const built = yield* Effect.raceFirst(Effect.map(awaitWithin(fiber, options.buildTimeout), Option.getOrElse(() => ({ late }))), Effect.map(options.cutShort, (why) => ({ late: why })))
  if ("late" in built) return yield* fail({ phase: "build", code: "BuildTimeout", message: built.late }, (clear) => Effect.gen(function* () {
    yield* Effect.forkDetach(Fiber.interrupt(fiber))
    yield* clear
    const end = yield* endOfCleanup(registration, fiber, options.cleanup)
    if ("late" in end) return leaksOf([{ message: end.late }], running)
    // What the build itself failed with, once it was interrupted, is no failure of its cleanup: that can only die.
    const failures = Exit.isFailure(end) ? failuresIn(end.cause.reasons.filter(Cause.isDieReason)) : []
    if (Exit.isFailure(end) && failures.length > 0) yield* identified(nameOf(registration))(Effect.logError(`Bridger: plugin ${def.id}: a finalizer failed`, end.cause))
    return leaksOf(failures, running)
  }))
  if (Exit.isFailure(built)) {
    const { cause } = built, [first, ...others] = cause.reasons.filter((reason) => !Cause.isInterruptReason(reason))
    // Effect closes the scope of a layer that fails inside the build: what its finalizers threw follows the failure itself, as
    // defects. Another typed failure is that of a step which ran beside the first.
    const leaks = leaksOf(failuresIn(others.filter(Cause.isDieReason)), running)
    const failed = (code: PluginFailure["code"], message: string) => fail({ phase: "build", code, message }, (clear) => Effect.as(clear, leaks), cause)
    if (first === undefined) return yield* failed("BuildFailed", "the build was interrupted")
    if (Cause.isFailReason(first)) return yield* failed("BuildFailed", messageOf(first.error))
    if (first.defect instanceof OptionalLookup) return yield* failed("UndeclaredAccess", first.defect.message)
    const message = messageOf(first.defect), missing = /^Service not found: (.+)$/.exec(message)?.[1]
    return yield* missing ? failed("UndeclaredAccess", `plugin ${def.id} ${undeclared(missing)}`) : failed("BuildFailed", message)
  }
  const services = built.value, recovered = running.failed.splice(0)
  // The plugin itself went on without the layer that failed, so this is no failure of the plugin.
  if (recovered.length > 0) yield* Effect.logWarning(`Bridger: plugin ${def.id} recovered from a part of its build that did not clean up: ${recovered.map(({ message }) => message).join("; ")}`)
  // Only a warning: a library may ask for what it can do without, and another plugin's installation must not break this one.
  const unseen = [...missed].filter((id) => !def.provides.some(({ key }) => key === id) && options.isOffered(id))
  if (unseen.length > 0) yield* Effect.logWarning(`Bridger: plugin ${def.id} looked for ${unseen.join(", ")} and was told that there is none, as its definition does not list it: list it in \`requires\`, or in \`optional\` and use \`Plugin.Optional\``)
  const absent = def.provides.filter((key) => !services.mapUnsafe.has(key.key)).map((key) => key.key)
  if (absent.length > 0) return yield* activation("NotProvided", `the build did not provide ${absent.join(", ")}`)
  if (lacksSteps(def.handoff, services)) return yield* activation("NotProvided", "`make` did not return `export` and `import` of its handoff, as `handoff`")
  const foreign = def.provides.filter((key) => isMadeByPoint(key)).find(({ key }) => { const given: unknown = services.mapUnsafe.get(key); return !(Predicate.hasProperty(given, MADE_BY) && given[MADE_BY] === key) })
  if (foreign) return yield* activation("NotProvided", `the build provides ${foreign.key} with a registry that this extension point has not made, and which may take what the point does not allow: get it with \`make\` of the point`)
  const unlisted = [...services.mapUnsafe.keys()].filter((id) => !captured.mapUnsafe.has(id) && id !== Layer.CurrentMemoMap.key && id !== OwnSteps.key && !def.provides.some((key) => key.key === id))
  if (unlisted.length > 0) yield* Effect.logWarning(`Bridger: plugin ${def.id} also builds ${unlisted.join(", ")}, which its definition does not list in \`provides\`: no other plugin can use it`)
  return { services, offered: offered(building, def.provides, services), captured: required, config: current }
}).pipe(runAs({ kind: "build", owner: { registration, running: building.running } }), identified(nameOf(registration)), traced("build", nameOf(registration), building.running.number), Effect.exit, partOfChange(registration))

/** What failed in `finalizers`, which run as the plugin's own step; one that is still running at the limit cannot be run again beside itself. */
const finalize = (owner: Owner, finalizers: Effect.Effect<void>, limits: CleanupLimits) => Effect.gen(function* () {
  const end = yield* endOfCleanup(owner.registration, yield* Effect.forkDetach(runAs({ kind: "finalizers", owner })(finalizers)), limits)
  if ("late" in end) return end
  if (Exit.isFailure(end)) yield* Effect.logError(`Bridger: plugin ${owner.registration.def.id}: a finalizer failed`, end.cause)
  return failuresOf(end)
}).pipe(identified(nameOf(owner.registration)))
/** Closes the activation's scope; returns one leak for each finalizer that failed, in the order they ran. */
export const close = (r: Registration, running: Activation, limits: CleanupLimits): Effect.Effect<ReadonlyArray<Leak>> => partOfChange(r)(Effect.suspend(() => {
  running.finalizers.watch()
  return Effect.map(finalize({ registration: r, running }, Scope.close(running.scope, Exit.void), limits), (end) => leaksOf("late" in end ? [{ message: end.late }] : end, running))
}))
/** The same for a build that has failed, once what is left of it has ended; `clear` as in `BuildFailure`. */
export const closeFailed = (r: Registration, running: Activation, { end }: BuildFailure, clear: Effect.Effect<void>, limits: CleanupLimits): Effect.Effect<ReadonlyArray<Leak>> =>
  Effect.zipWith(partOfChange(r)(end(clear)), close(r, running, limits), (early, late) => [...early, ...late])
/** Runs the kept finalizers again, each under its own limit; returns what is left. */
export const closeAgain = (r: Registration, running: Activation, leaks: ReadonlyArray<Leak>, limits: CleanupLimits): Effect.Effect<ReadonlyArray<Leak>> => partOfChange(r)(Effect.gen(function* () {
  const left: Array<Leak> = [], tried = new Set<Effect.Effect<void>>()
  for (const leak of leaks) {
    const { again } = leak
    if (again === undefined) { left.push(leak); continue }
    // One finalizer can fail for several reasons.
    if (tried.has(again)) continue
    tried.add(again)
    const end = yield* finalize({ registration: r, running }, again, limits)
    left.push(..."late" in end ? [{ message: end.late, ...only("label", leak.label) }] : end.map((failure) => ({ ...failure, again })))
  }
  return left
}))
/** What an activation needs so that its failed finalizers can be kept. */
export const keeping = (scope: Scope.Closeable): Pick<Activation, "scope" | "finalizers" | "failed"> => {
  const failed: Array<Leak> = []
  return { scope, failed, finalizers: keepFinalizers(scope, (cause, again) => { failed.push(...failuresIn(cause.reasons).map((failure) => ({ ...failure, again }))) }) }
}
