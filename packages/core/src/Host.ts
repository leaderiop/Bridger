// The host: the only place that changes a plugin's state (references/core behaviours 03 to 06 and 08, 13 for events and `inspect`, and 12 for the close of its scope).
import { Cause, Clock, Deferred, Duration, Effect, Equal, Exit, Fiber, HashSet, identity, Option, PubSub, Scope, Semaphore, Stream, SubscriptionRef, Context } from "effect"
import { ActivationFailed, AuditUnavailable, CleanupError, ConfigFingerprintUnavailable, ConfigInvalid, Conflict, DrainTimeout, DuplicateRealm, HostClosed, IdleTimeout, InvalidDefinition, OperationRejected, PluginRemoved, ReplaceError, ReplaceRolledBack, Superseded, UnknownPlugin, UnknownRealm, WaitTimeout, WouldDeadlock, type InstallError, InvalidRealm, type LeaseRevoked, type LeaseTimeout, type OperationError, type Refusal, type RemoveError, type ServiceUnavailable, type StopError } from "./Errors.js"
import type { HostControls } from "./Controls.js"
import { Events, makeBus } from "./EventBus.js"
import type { HostEvent } from "./Events.js"
import type { InstallOptions, PluginHandle, RemoveOptions } from "./Handle.js"
import { HeldPlugins, makeLeases, noLeases, revoke, type UseOptions } from "./Lease.js"
import { Annotations, recorded } from "./Annotations.js"
import { Actor, checkAttribution, correlated, CurrentCorrelation, CurrentOrigin, following, lacksReason, type AttributionPolicy, type OperationContext, type OperationOptions, type Origin } from "./Attribution.js"
import { describeChange, type ConfigFingerprinter, type FingerprintQuery } from "./ConfigFingerprinter.js"
import { copied } from "./internal/copied.js"
import { limitOf } from "./internal/duration.js"
import { checkDefinition } from "./internal/definition.js"
import type { AuditRecord, ConfigChange, SystemTransition } from "./Audit.js"
import type { AuditWriter, RecordDraft } from "./AuditWriter.js"
import { frozen } from "./internal/wellFormed.js"
import { ask, type OperationGate, type OperationRequest } from "./OperationGate.js"
import { awaitWithin, build, type BuildFailure, changedFields, changesBetween, close, closeAgain, keeping, partOfChange, remainsOf, tryConfig, type Remains, type ConfigSource } from "./Lifecycle.js"
import { CurrentTransition } from "./CodeContext.js"
import type { DesiredPlugin } from "./Desired.js"
import type * as Plugin from "./Plugin.js"
import { makeRuntime, watchHealth } from "./PluginRuntime.js"
import { DEFAULT, HOST_SERVICE, keyOf, realmOf, type Realm, type RealmOptions } from "./Realm.js"
import { diff, type Action, type Diff, type EntryError, type ReconcileError, type ReconcileOptions, type ReconcileReport, type Step } from "./Reconcile.js"
import { ActivePlugin, availableIn, buildOf, checkAgain, checkInstall, driveOf, holdsPlace, incoming, interceptionsOf, isAtRest, isCleaning, isOver, isParked, isQueued, isRequiredBy, isUnderway, isUp, missing, nameOf, resolve, runOf, untilAtRest, type Activation, type Active, type Owner, type Call, type Override, type Who, type Change, type Drive, type Flight, type Leak, type Leaked, type Provider, type Registration, type Registry, type Status, type Stopping, type Within } from "./Resolver.js"
import { identified, makeTelemetry, traced } from "./Telemetry.js"
import type { CleanupFailure, CloseReport, Failure, Health, HostSnapshot, Mutation, Operation, PluginFailure, PluginId, PluginInspection, PluginRef, PluginSnapshot, ProviderId, StopNext, StopReason } from "./Snapshot.js"

export interface ReplaceOptions extends RemoveOptions {
  /** The realm of the plugin to replace. Default: "default". */
  readonly realm?: string
  /**
   * What happens when the new definition fails to start. "stay-failed", the default: the plugin stays `failed`. `rollback`:
   * the call waits for the new build, and if that fails puts this definition in its place, once. That is a second
   * replacement, not an undo: its build runs its effects again.
   */
  readonly onFailure?: "stay-failed" | { readonly rollback: Plugin.Any }
}

export interface ShutdownOptions extends OperationOptions {
  /** How long the whole close waits for leases before it takes them back. Default: the host's `shutdownTimeout`. */
  readonly timeout?: Duration.Input
}

/** The other members of BEH-BR-013 arrive with the behaviours that specify them. */
export interface Host {
  /**
   * Registers the plugin and returns; it does not wait for the build. Providers may be installed in any order: a plugin
   * starts by itself once all it requires is active. A plugin that cannot start is a state, not an error of this call.
   */
  readonly install: (plugin: Plugin.Any, options?: InstallOptions) => Effect.Effect<PluginHandle, InstallError | ConfigFingerprintUnavailable | HostClosed | Refusal>
  /**
   * Defines a realm, which `install` can then name: the services that `isolate` lists mean the providers of that realm to its
   * plugins, and any other service those of the "default" realm. So one definition can run once for each tenant or database.
   * A realm does not change after that. It is no security boundary: see `RealmOptions`.
   */
  readonly defineRealm: (id: string, options: RealmOptions, operation?: OperationOptions) => Effect.Effect<void, InvalidRealm | DuplicateRealm | HostClosed | Refusal>
  /**
   * Stops the plugin, after every plugin that uses it, and forgets it. Those others stay installed and wait for another
   * provider. New calls are refused at once; running ones may finish. Interrupting the caller does not stop the removal.
   * A plugin whose cleanup had failed is only forgotten: the call acknowledges the leak, `retryCleanup` may still close it.
   * Removal does not unload code.
   */
  readonly remove: (ref: PluginRef, options?: RemoveOptions) => Effect.Effect<void, RemoveError>
  /**
   * Stops the plugin with this id as `remove` does, puts the new definition in its place and lets it start; it does not wait
   * for the new build. The definition is checked before anything stops. Should it fail to build, the plugin is `failed`: the
   * old one does not come back by itself, unless `onFailure` names it: then the call waits for the build, and fails with
   * `ReplaceRolledBack` after a failed one. Drops the plugin's `config`, which only a rollback to the very definition that
   * had it brings back. A disabled plugin stays disabled.
   */
  readonly replace: (plugin: Plugin.Any, options?: ReplaceOptions) => Effect.Effect<void, StopError | ReplaceError | ReplaceRolledBack>
  /**
   * Gives the plugin a `config` of its own, in the encoded form, or without one returns it to the host's source. It is
   * decoded before anything stops. A change in `volatile` fields alone reaches the running plugin through `Plugin.Config`;
   * any other restarts it, under the host's `drainTimeout`. After a `DrainTimeout` the change waits with the plugin: a
   * `restart` with a longer `drain` completes it, `abort` drops it. A plugin that failed starts again; one that is disabled
   * or waits gets the value when it next starts.
   */
  readonly reconfigure: (ref: PluginRef, config?: unknown, options?: OperationOptions) => Effect.Effect<void, StopError | ConfigInvalid | ConfigFingerprintUnavailable>
  /** Stops the plugin as `remove` does and starts it afresh, or starts one that failed. It does not wait for the build. */
  readonly restart: (ref: PluginRef, options?: RemoveOptions) => Effect.Effect<void, StopError>
  /** Stops the plugin as `remove` does but keeps it, with its `config`. Until `enable`, others may provide its services. */
  readonly disable: (ref: PluginRef, options?: RemoveOptions) => Effect.Effect<void, StopError>
  /** Lets a disabled plugin start again, once `install` would accept it now. Does nothing to any other, not even one that failed. */
  readonly enable: (ref: PluginRef, options?: OperationOptions) => Effect.Effect<void, Refusal | UnknownPlugin | Conflict | Exclude<InstallError, UnknownRealm> | WouldDeadlock | HostClosed>
  /** Lets a plugin that failed start again. Does nothing to one that did not fail; never happens by itself. It does not wait for the build. */
  readonly retry: (ref: PluginRef, options?: OperationOptions) => Effect.Effect<void, Refusal | UnknownPlugin | Conflict | WouldDeadlock | HostClosed>
  /**
   * Takes back an operation that failed with `DrainTimeout`: the plugin, and the dependents it had begun to stop, run on as
   * they were, with their leases. Dependents that had stopped already start again. It never waits.
   */
  readonly abort: (ref: PluginRef, options?: OperationOptions) => Effect.Effect<void, Refusal | UnknownPlugin | Conflict | HostClosed>
  /**
   * For a plugin whose cleanup failed, once the cause is fixed: runs the finalizers that failed a second time, so they must
   * allow that. When none is left the plugin is `disabled`; otherwise the call fails with those that are. It cannot reach
   * what still runs, nor what a finalizer closes in a scope of its own (`Scope.make`, `Layer.fresh`): check the resource itself.
   */
  readonly retryCleanup: (ref: PluginRef, options?: OperationOptions) => Effect.Effect<void, Refusal | UnknownPlugin | Conflict | CleanupError | WouldDeadlock | HostClosed>
  /**
   * Makes the plugins of one `scope` match the list: installs what is missing, replaces and reconfigures what differs, turns on
   * or off, and removes what the list no longer names. Those that others installed are never touched. Each change is an
   * operation of its own, with its own approval and records; one that fails is in the report and does not stop the others.
   * Ends when all are made, not when the plugins run. Definitions count as equal when they are one object, or have the same
   * `meta.version` and `meta.digest`: without those, a list whose modules are loaded anew replaces every plugin each time.
   * Calls run one after another. Interrupting the caller does not stop one that has begun. So do not call it from a build or
   * a finalizer of a plugin that a list may stop: the two would wait for each other until `buildTimeout` or `closeTimeout`.
   */
  readonly reconcile: (desired: ReadonlyArray<DesiredPlugin>, options?: ReconcileOptions & OperationOptions) => Effect.Effect<ReconcileReport, ReconcileError>
  /** Runs the callback with the service of an active plugin, or of the application, which stays open until the callback has ended. */
  readonly use: <I, S, A, E, R>(key: Context.Key<I, S>, run: (service: S) => Effect.Effect<A, E, R>, options?: UseOptions) =>
    Effect.Effect<A, E | ServiceUnavailable | UnknownRealm | LeaseRevoked | LeaseTimeout, R>
  /** `use` for several services: all of them or none. */
  readonly useAll: <const K extends Plugin.Keys, A, E, R>(keys: K, run: (services: Plugin.ServicesOf<K>) => Effect.Effect<A, E, R>, options?: UseOptions) =>
    Effect.Effect<A, E | ServiceUnavailable | UnknownRealm | LeaseRevoked | LeaseTimeout, R>
  /**
   * Holds the services until the scope closes. A removal with `force`, and a closing host, interrupt the fiber that called
   * this; where that is unacceptable use `use`, which runs its callback in a fiber of its own.
   */
  readonly lease: <const K extends Plugin.Keys>(keys: K, options?: Pick<UseOptions, "realm">) => Effect.Effect<Plugin.ServicesOf<K>, ServiceUnavailable | UnknownRealm, Scope.Scope>
  readonly snapshot: Effect.Effect<HostSnapshot>
  /** The current snapshot, then every later one, latest-wins, until the host closes. A state feed, not an audit trail. */
  readonly changes: Stream.Stream<HostSnapshot>
  /**
   * Every transition, for diagnosis: the latest `eventBuffer` events first, then each new one, until `closed`. A subscriber
   * that falls behind loses the oldest and sees a jump in `seq`; it never slows the host. Not an audit trail.
   */
  readonly events: Stream.Stream<HostEvent>
  readonly inspect: (ref: PluginRef) => Effect.Effect<PluginInspection, UnknownPlugin | HostClosed>
  /**
   * Stops every plugin, dependents first, and reports what went wrong. The end of the host's scope does the same, but can
   * report only to `onClose` and the log. A second call gets the same report; the first one's `timeout` counts.
   * Interrupting the caller does not stop the shutdown. The `base` layer is released with the scope, not here.
   */
  readonly shutdown: (options?: ShutdownOptions) => Effect.Effect<CloseReport, WouldDeadlock | Exclude<Refusal, AuditUnavailable | OperationRejected>>
  /**
   * Allows changes again after records may have gone missing (`HostSnapshot.auditDegraded`). It says that a person has
   * looked, so it always needs an actor and a reason; it brings no lost record back. Fails while the audit sink still does
   * not take what waits for it. Does nothing when nothing is missing, or without a sink.
   */
  readonly acknowledgeAuditDegraded: (options: { readonly context: OperationContext }) => Effect.Effect<void, Refusal | HostClosed>
  /** How the host was set up. Also readable after it has closed. */
  readonly controls: Effect.Effect<HostControls>
  /** The first snapshot in which nothing is starting or stopping. Plugins that wait for a missing provider, and parked ones, do not count. */
  readonly awaitIdle: (options?: { readonly timeout?: Duration.Input }) => Effect.Effect<HostSnapshot, IdleTimeout | WouldDeadlock | HostClosed>
}

export interface HostConfig {
  readonly hostId: string
  readonly controls: HostControls
  readonly base: (host: Host) => Context.Context<never>
  readonly config: ConfigSource
  /** `Infinity` for no limit. */
  readonly concurrency: number
  readonly buildTimeout: Duration.Duration
  readonly closeTimeout: Duration.Duration
  readonly drainTimeout: Duration.Duration
  readonly shutdownTimeout: Duration.Duration
  readonly nextId: Effect.Effect<string>
  readonly attribution: AttributionPolicy
  readonly audit: AuditWriter | undefined
  readonly gate: OperationGate["Service"] | undefined
  readonly fingerprinter: ConfigFingerprinter["Service"] | undefined
  readonly auditMessage: (message: string) => string
  readonly onClose: (report: CloseReport) => Effect.Effect<void>
  readonly staleFailureLimit: number
  readonly eventBuffer: number
  readonly listenerConcurrency: number
  readonly emitDepthCap: number
  readonly stallWarning: Duration.Input | "never"
}

/** An event before it is published, which adds what every event of one change shares. */
type Draft = HostEvent extends infer E ? E extends HostEvent ? Omit<E, "hostId" | "timestamp" | "revision"> : never : never
type StateChange = Extract<Draft, { readonly type: "state-changed" }>

const declared = ({ requires, optional = [], provides }: Plugin.Any) =>
  ({ requires: requires.map((k) => k.key), optional: optional.map((k) => k.key), provides: provides.map((k) => k.key) })
/** An absent value leaves no trace in a record. */
const only = <K extends string, V>(name: K, value: V | undefined) => (value === undefined ? {} : { [name]: value }) as { readonly [_ in K]?: V }
const versionOf = (def: Plugin.Any | undefined) => ({ ...only("version", def?.meta?.version), ...only("digest", def?.meta?.digest) })
/** What a snapshot and an error say; the log has the cause. */
const HOST_DIED = "a step of the host died"
/** What `move` is given: it numbers a stop itself. */
type Next = Exclude<Status, Stopping> | Omit<Stopping, "seq">
/** Time that has passed since, which setting the wall clock does not change (BEH-BR-209). */
const stopwatch = Effect.map(Clock.monotonicTimeNanos, (began) => Effect.map(Clock.monotonicTimeNanos, (now) => Duration.nanos(now - began)))
const wholeMillis = (time: Duration.Duration) => Math.round(Duration.toMillis(time))
/** The log may be what is broken: that must not keep anybody from going on. */
const logDeath = (cause: Cause.Cause<unknown>) => Effect.ignoreCause(Effect.logError("Bridger: a step of the host died", cause))
/** For a step that nobody joins: what kills it is a fault of the host, which would otherwise be seen by nobody (BEH-BR-116). */
const onItsOwn = <A, E>(step: Effect.Effect<A, E>) => Effect.tapCauseIf(step, Cause.hasDies, logDeath)
/** A step that others wait for: when it dies, `rescue` does what they still need. */
const rescued = <R>(step: Effect.Effect<void, never, R>, rescue: Effect.Effect<void, never, R>): Effect.Effect<void, never, R> => Effect.catchCause(step, (cause) => Cause.hasDies(cause) ? Effect.andThen(logDeath(cause), rescue) : Effect.failCause(cause))
const activationOf = (status: Next) => "running" in status ? status.running.number : status.state === "starting" ? status.activation : undefined
/** What follows from the end of a child's bond, of its parent's run or of the host. */
type Fate =
  | { readonly kind: "stays" }
  | { readonly kind: "host-closes"; readonly origin: Origin }
  | { readonly kind: "removed"; readonly by: "sub-scope" | "unmount"; readonly drive: Drive }
  | { readonly kind: "parent-ends"; readonly drive: Drive }
/** The host removes it, while it runs on itself. */
const isGoing = (fate: Fate): fate is Extract<Fate, { readonly drive: Drive }> => fate.kind === "removed" || fate.kind === "parent-ends"
/** Why nobody wants what a build has made, and under what it goes. `system`: no operation asked for that. */
interface Discard { readonly drive: Drive; readonly why: Pick<StateChange, "trigger" | "causeSeq">; readonly system: boolean }
/** What each operation overtakes when it finds it in flight; one of its own kind it joins, and any other refuses it (BEH-BR-072). */
const OVERTAKES: Record<Operation, ReadonlyArray<Operation>> = { remove: ["replace", "restart", "reconfigure", "disable"], replace: ["replace", "restart", "reconfigure"], disable: ["restart", "reconfigure"], restart: [], reconfigure: [] }
/** Either joins the other: both end in one fresh start. */
const isRestart = (operation: string) => operation === "restart" || operation === "reconfigure"
/** They start a plugin that holds nothing, and stop none. */
type Start = "enable" | "retry"
const isPlain = (x: unknown): x is object => typeof x === "object" && x !== null && !Array.isArray(x)
/** Of a snapshot: it is on its way to another state. A parked stop waits for a call, and a cleanup that runs again shows as `failed`. */
const isMoving = (x: PluginSnapshot) => x.state === "starting" || (x.state === "stopping" && !x.parked)
/** Something of it still runs that ends by itself. */
const isBusy = (status: Status) => status.state === "starting" || (status.state === "stopping" && !isParked(status)) || isCleaning(status)

export const makeHost = (options: HostConfig): Effect.Effect<Host, never, Scope.Scope> => Effect.gen(function* () {
  const plugins = new Map<string, Registration>(), realms = new Map([[DEFAULT, realmOf(DEFAULT, { isolate: [] })]]), telemetry = makeTelemetry(yield* Effect.context<never>())
  let revision = 0, activations = 0, seq = 0
  /** Closing from the change that stops everything, and closed with the one after which nothing runs any more. `origin` is the shutdown's. */
  let life: { readonly state: "open" } | { readonly state: "closing"; readonly origin: Origin } | { readonly state: "closed"; readonly origin: Origin; readonly revision: number } = { state: "open" }
  const isClosing = () => life.state !== "open"
  const { attribution, audit, fingerprinter, gate } = options, closeBegun = Deferred.makeUnsafe<void>()
  /** The audit state as the latest snapshot shows it. */
  let shownDegraded = false, shownDropped = 0
  /** What the report of the close needs and the last snapshot does not show. */
  const stopped: Array<PluginId> = [], overran = new Map<Registration, number>(), forced = new Set<Registration>()

  // ---- observation
  const providerIds = ({ def, realm }: Registration, captured?: ReadonlyMap<string, Provider>): ReadonlyArray<ProviderId> => {
    const owners = new Map<Provider["owner"] | Registration, ProviderId>()
    for (const { key } of def.requires) {
      // All are there: a build that waits for its place goes back to `waiting` when one leaves.
      const { owner } = (captured ? captured.get(key) : resolve(registry, realm, key))!
      if (owner === "base") owners.set(owner, owner)
      else owners.set(owner.registration, { ...nameOf(owner.registration), activation: owner.running.number })
    }
    return [...owners.values()]
  }
  // Derived, so that a stop always says what it is for now, whoever has taken it over meanwhile (BEH-BR-027).
  const reasonOf = (r: Registration, { drive, failure }: Stopping): StopReason => {
    const fate = fateOf(r)
    if (fate.kind === "host-closes") return "shutdown"
    if (fate.kind === "removed" && fate.drive === drive) return "remove"
    if (failure) return "runtime-failure"
    return r.pending ? r.pending.operation : "dependency-loss"
  }
  const nextOf = (r: Registration, { drive, failure, system }: Stopping): StopNext => {
    const fate = fateOf(r)
    switch (fate.kind) {
      case "host-closes": case "parent-ends": return "gone"
      // The removal may still wait for a stop that somebody else began, which goes on for that one.
      case "removed": if (fate.drive === drive || (r.parent !== undefined && isOver(r.parent))) return "gone"; break
      case "stays": break
    }
    if (failure) return "failed"
    if (!system && r.pending?.operation === "remove") return "gone"
    if (!system && r.pending?.operation === "disable") return "disabled"
    return missing(registry, r.realm, incoming(r) ?? r.def).length > 0 ? "waiting" : "starting"
  }
  const snapshotOf = (r: Registration): PluginSnapshot => {
    const { def, status, discardedFailures } = r
    const { version, digest, description } = def.meta ?? {}
    const common = { ...nameOf(r), ...(r.parent && { parentId: nameOf(r.parent.registration) }), ...only("scope", r.scope), ...declared(def), ...(def.meta && { meta: { ...(version !== undefined && { version }), ...(digest !== undefined && { digest }), ...(description !== undefined && { description }) } }) }
    switch (status.state) {
      case "waiting": return { ...common, state: "waiting", missingServiceIds: missing(registry, r.realm, def), ...(discardedFailures >= options.staleFailureLimit && { flapping: { discardedFailures } }) }
      case "starting": return { ...common, state: "starting", activation: status.activation, providerIds: providerIds(r, runOf(r)?.providers) }
      case "active": return { ...common, state: "active", activation: status.running.number, providerIds: providerIds(r, status.running.providers), health: status.running.health }
      case "stopping": return { ...common, state: "stopping", reason: reasonOf(r, status), next: nextOf(r, status), parked: status.phase === "parked" }
      case "failed": return { ...common, state: "failed", failure: status.failure, missingServiceIds: missing(registry, r.realm, def) }
      case "disabled": return { ...common, state: "disabled" }
    }
  }
  const hostSnapshot = (): HostSnapshot => ({
    hostId: options.hostId, revision, plugins: Array.from(plugins.values(), snapshotOf),
    availableServiceIds: availableIn(registry, realms.get(DEFAULT)!),
    realms: Array.from(realms.values(), (realm) => ({ id: realm.id, isolatedServiceIds: [...realm.isolated].sort(), availableServiceIds: availableIn(registry, realm) })),
    audit: audit ? "wired" : "unwired", auditDegraded: shownDegraded, auditDropped: shownDropped
  })

  // ---- events: written down by the change that causes them, published once it is applied
  const pubsub = yield* PubSub.sliding<HostEvent>({ capacity: options.eventBuffer, replay: options.eventBuffer })
  let drafts: Array<Draft> = []
  /** Before the snapshot that shows the change: whoever waits for that may add the next record. */
  const handOver = Effect.gen(function* () {
    for (const { before, more, operation, origin, r, recordId } of notes.splice(0)) yield* audit!.add(() => ({
      actor: Actor.system, correlationId: origin.correlationId, ...only("causationId", origin.recordId), operation, target: nameOf(r), phase: "system", ...before, ...described("after", r), ...more
    }), recordId)
  })
  const publish = Effect.gen(function* () {
    yield* handOver
    // `closed` stays the newest event, whoever still has something to report.
    if (life.state === "closed" && !drafts.some(({ type }) => type === "closed")) { drafts = []; return }
    const common = { hostId: options.hostId, timestamp: new Date(yield* Clock.currentTimeMillis).toISOString(), revision }
    const events = drafts.map((draft): HostEvent => ({ ...draft, ...common }))
    drafts = []
    yield* PubSub.publishAll(pubsub, events)
    yield* Effect.forEach(events, telemetry.record, { discard: true })
  })

  // ---- records: of what the host does as a consequence, written down like the events, and handed over in the same order
  const described = (when: "before" | "after", r: Registration | undefined): Pick<RecordDraft, "before" | "after"> => only(when, r && isInstalled(r) ? { state: r.status.state, ...versionOf(r.def), revision } : undefined)
  const notes: Array<{ readonly operation: SystemTransition; readonly r: Registration; readonly origin: Origin; readonly before: Pick<RecordDraft, "before">; readonly more: Pick<RecordDraft, "error" | "endsIntentOf" | "configChange" | "requestedBy">; readonly recordId: string | undefined }> = []
  /** Before the change that it tells of. The origin is what the change follows from; a `recordId` is given when others follow from this one. */
  const note = (operation: SystemTransition, r: Registration, origin: Origin, more: (typeof notes)[number]["more"] = {}, recordId?: string) => {
    if (audit) notes.push({ operation, r, origin, before: described("before", r), more, recordId })
  }
  /** A text of the plugin's own, which only the application can know to be fit for a record. */
  const redacted = (_tag: string, message: string): NonNullable<AuditRecord["error"]> => {
    try { return { _tag, message: String(options.auditMessage(message)) } } catch { return { _tag, message: "withheld: auditMessage failed" } }
  }
  const failed = (failure: Failure | undefined) => only("error", failure && redacted(failure.phase === "cleanup" ? "CleanupError" : "ActivationFailed", failure.message))
  const concerns = (change: ConfigChange | undefined) => only("configChange", change)
  /** An error without a message of its own says what stood in the way in its fields, which are names and numbers. */
  const errorOf = (cause: Cause.Cause<unknown>): NonNullable<AuditRecord["error"]> => {
    if (Cause.hasInterruptsOnly(cause)) return { _tag: "Interrupted", message: "caller interrupted before its intent was recorded" }
    const { _tag = "Defect", message, ...fields } = Cause.squash(cause) as { readonly _tag?: string; readonly message?: string; readonly reason?: string }
    if (_tag === "CleanupError" || _tag === "ReplaceRolledBack") return redacted(_tag, message!)
    if (_tag === "OperationRejected") return { _tag, message: fields.reason! }
    return { _tag, message: message || Object.entries(fields).flatMap(([name, value]) => name === "id" || name === "realm" ? [] : [`${name}: ${typeof value === "string" ? value : JSON.stringify(value)}`]).join(", ") || _tag }
  }
  const about = (r: Registration, activation = activationOf(r.status)) => ({ seq: ++seq, plugin: nameOf(r), ...(activation !== undefined && { activation }) })
  /**
   * The only place where a registered plugin changes state, as a snapshot shows it, and where what goes with a state begins and
   * ends. A new `phase` within a state is written where it begins.
   */
  const move = (r: Registration, next: Next, why: Pick<StateChange, "trigger" | "causeSeq">) => {
    const from = r.status, event = about(r, activationOf(next) ?? activationOf(from)), status: Status = next.state === "stopping" ? { ...next, seq: event.seq } : next
    r.status = status
    if (from.state === "active") Deferred.doneUnsafe(from.leaving, Exit.void)
    if (status.state === "waiting") launch.push(watchForStall(r))
    // Its own failure came while a stop ran that was then aborted.
    if (status.state === "active") launch.push(status.running.signal ? locked(Effect.suspend(() => breakDown(r, status.running))) : checkingHealth(r, status))
    drafts.push({
      type: "state-changed", ...event, from: from.state, to: status.state, ...why,
      ...(status.state === "stopping" && { reason: reasonOf(r, status) }), ...(status.state === "failed" && { failure: status.failure })
    })
  }
  const up = (running: Activation, services: Active["services"]): Active => ({ state: "active", running, services, leaving: Deferred.makeUnsafe() })
  const checkingHealth = (r: Registration, { leaving, running, services }: Active): Effect.Effect<void> => {
    if (!r.def.health) return Effect.void
    const show = (health: Health, tell: () => void) => locked(Effect.suspend(() => isUp({ registration: r, running }) && running.health !== health ? apply(() => Effect.sync(() => {
      tell()
      running.health = health
    })) : Effect.void))
    // Only getting worse is on record, as the root of what may follow.
    const degraded = correlated(undefined, options.nextId)(Effect.flatMap(correlation, (correlationId) => show("degraded", () => { note("health-degraded", r, { correlationId }) })))
    return watchHealth(r, running, services, leaving, { show: (health) => health === "degraded" && audit ? degraded : show(health, () => {}), fail: signal(r, running) })
  }
  const unregister = (r: Registration) => {
    // A parent that has lost a child to its own stop cannot be taken back (`abort`).
    if (r.parent && fateOf(r).kind === "parent-ends") {
      const { status } = r.parent.registration
      if (status.state === "stopping") status.childGone = true
    }
    plugins.delete(keyOf(nameOf(r)))
    drafts.push({ type: "plugin-removed", ...about(r) })
  }
  const buildFinished = (r: Registration, outcome: "success" | "failure" | "interrupted", durationMs: number, stale: boolean) => {
    r.lastBuildMs = durationMs
    const discarded = stale && outcome !== "success"
    if (discarded) r.discardedFailures++
    else if (!stale) r.discardedFailures = 0
    drafts.push({ type: "build-finished", ...about(r), outcome, durationMs, ...(stale && { stale }), ...(discarded && { discardedFailures: r.discardedFailures }) })
    if (discarded && !isClosing() && r.discardedFailures >= options.staleFailureLimit) drafts.push({ type: "build-flapping", ...about(r), discardedFailures: r.discardedFailures })
  }

  // ---- changing state
  const correlation = Effect.map(CurrentCorrelation.get, Option.getOrThrow)
  const origin: Effect.Effect<Origin> = Effect.zipWith(correlation, CurrentOrigin, (correlationId, recordId) => ({ correlationId, recordId }))
  type Found = Pick<Call, "config" | "configChange" | "read">
  /** What a call is about: nothing when it is the whole host. */
  interface Subject<E> {
    readonly target?: PluginId
    readonly find?: () => Registration | undefined
    /** The definition it brings; else that of the plugin counts. */
    readonly def?: Plugin.Any
    /** What can be refused before the request is recorded, and what that found out. */
    readonly check?: Effect.Effect<Found | void, E>
    /** What else it would change now, for which a reason may be required. */
    readonly alsoFor?: () => ReadonlyArray<Mutation>
  }
  /** How a call is attributed, approved and recorded. */
  type Ask = <A, E>(operation: Mutation, call: (call: Call) => Effect.Effect<A, E>, subject?: Subject<E>) => Effect.Effect<A, E | HostClosed | Refusal>
  /** The calls that still owe the trail a record: the outcome of a shutdown comes after theirs. */
  const owing = new Set<Deferred.Deferred<void>>()
  /** Those of them that are a `reconcile`: the close waits for these before it reports. */
  const reconciling = new Map<Deferred.Deferred<void>, Call>()
  const settledUp = (but?: Deferred.Deferred<void>) => Effect.timeoutOption(Effect.forEach([...owing].filter((over) => over !== but), Deferred.await, { discard: true }), options.controls.auditTimeout)
  /** What stays the same about one call that is put on record or before the gate. */
  const overseeing = (operation: Mutation, who: Who, { def, find = () => undefined, target }: Subject<unknown>, mine: string, within?: Within) => {
    const { actor: { display, id, kind }, reason } = who, correlationId = who.correlationId || mine, labels = who.annotations ?? Annotations.empty
    const causationId = within?.as === "entry" ? within.of.origin.recordId : within?.of.recordId
    const request = { actor: { id, kind, ...only("display", display) }, ...only("reason", reason), operation, ...only("target", target), correlationId }
    return {
      operation, def, find, target, mine, within, labels, request, closes: operation === "shutdown", acknowledges: operation === "acknowledgeAuditDegraded",
      common: { ...request, ...(audit && recorded(labels)), ...only("causationId", causationId), ...only("undoes", within?.as === "undo" ? causationId : undefined) }
    }
  }
  type Oversight = ReturnType<typeof overseeing>
  type Requested = Effect.Success<ReturnType<AuditWriter["add"]>>
  /** What it brings, in the words of the request for the gate and of the first record. */
  const presenting = ({ def, find, operation, target }: Oversight, { configChange }: Found) => ({ ...concerns(configChange), ...only("definition", target && operation !== "defineRealm" ? versionOf(def ?? find()?.def) : undefined) })
  type Presented = ReturnType<typeof presenting>
  const asRequested = ({ acknowledges, common, find }: Oversight, presented: Presented) =>
    ({ ...common, ...presented, ...described("before", find()), ...only("droppedSinceAck", acknowledges ? audit?.sinceAck : undefined) })
  /** It has a record of its own, which the `reconcile` that it is part of counts. */
  const counted = ({ within }: Oversight) => { if (within?.as === "entry") within.of.children = (within.of.children ?? 0) + 1 }
  /** Asks the gate, if there is one. A refusal is on record before the caller hears of it. */
  const approval = (o: Oversight, presented: Presented, waits: Call["waits"]) => Effect.gen(function* () {
    const { operation, target } = o
    // A list is no change in itself: each of its changes is asked about.
    if (!gate || operation === "shutdown" || operation === "reconcile") return
    const refused = yield* ask(gate, Object.freeze({ ...frozen<Omit<OperationRequest, "annotations">>({ ...o.request, operation, ...presented, ...only("undo", o.within?.as === "undo" ? true : undefined) }), annotations: Annotations.filter(o.labels, "gate") }), { closing: Deferred.await(closeBegun), timeout: options.controls.gateTimeout, waits })
    if (!refused) return
    const { by, reason } = refused
    if (audit && (yield* audit.add(() => ({ ...asRequested(o, presented), phase: "rejected", error: { _tag: "OperationRejected", message: reason } })))) counted(o)
    return yield* by === "host" && reason === "host-closed" ? new HostClosed() : new OperationRejected({ operation, ...only("target", target), reason })
  })
  /** Until the request is written. A shutdown goes on without its record; nothing else does. */
  const onRecord = ({ closes, operation }: Oversight, requested: Requested, waits: Call["waits"]) => Effect.gen(function* () {
    if (!audit) return
    const inTime = requested ? yield* waits(requested.written) : false
    if (!inTime && !closes) return yield* new AuditUnavailable({ operation, message: requested ? "the audit sink did not take the record of the request in time" : "too many records wait for the audit sink" })
  })
  /** The one record of how a call ended. */
  const recordOutcome = (audit: AuditWriter, { acknowledges, common, find }: Oversight, { children, configChange, resumes, special }: Call, exit: Exit.Exit<unknown, unknown>) => Effect.gen(function* () {
    const error = Exit.isFailure(exit) ? errorOf(exit.cause) : undefined
    const how = (): Pick<RecordDraft, "phase" | "noop" | "causationId"> & { readonly correlationId?: string } => {
      switch (special?.as) {
        case "joined": return { phase: "joined", correlationId: special.by.correlationId, causationId: common.correlationId }
        case "overtaken": return { phase: "superseded", ...only("causationId", special.by) }
        case "noop": return error ? { phase: "failed" } : { phase: "completed", noop: true }
        case undefined: return { phase: error ? "failed" : "completed" }
      }
    }
    let told = 0
    const added = yield* audit.add(() => {
      told = audit.sinceAck
      return { ...common, ...how(), ...described("after", find()), ...concerns(configChange), ...only("error", error), ...only("resumes", resumes), ...only("children", children), ...only("droppedSinceAck", acknowledges ? told : undefined) }
    })
    // Those that were lost since, this very record among them, are still to be told of.
    if (acknowledges && !error && added) audit.sinceAck -= told
  })
  /**
   * With an audit sink or a gate: no change before it is approved and its request is written, and one record of how it ended,
   * whatever becomes of the caller (BEH-BR-188, 198, 203, 221). So the call runs in a fiber of the host, which an
   * interruption reaches only in its `waits`.
   */
  const overseen = <A, E>(operation: Mutation, who: Who, subject: Subject<E>, call: (call: Call) => Effect.Effect<A, E>, within?: Within): Effect.Effect<A, E | AuditUnavailable | OperationRejected | HostClosed> => Effect.gen(function* () {
    const o = overseeing(operation, who, subject, yield* correlation, within), { check = Effect.void } = subject
    if (audit?.degraded !== undefined && !o.closes && !o.acknowledges && within?.as !== "undo") return yield* new AuditUnavailable({ operation, message: `records may be missing from the audit trail: ${audit.degraded}` })
    const answered = (found: Found, over: Deferred.Deferred<void>, waits: Call["waits"]) => Effect.gen(function* () {
      // The gate is told of the definition installed now, so an approval holds for that one.
      const approved = gate && !o.def ? { def: o.find()?.def } : undefined, presented = presenting(o, found)
      yield* approval(o, presented, waits)
      const requested = audit && (yield* audit.add(() => ({ ...asRequested(o, presented), phase: "requested" })))
      if (requested) counted(o)
      const made: Call = { origin: { correlationId: o.mine, recordId: requested?.recordId }, who, approved, waits, ...found, ...(operation === "reconcile" && { children: 0 }) }
      if (operation === "reconcile") reconciling.set(over, made)
      const exit = yield* Effect.exit(Effect.andThen(onRecord(o, requested, waits), Effect.suspend(() => Effect.provideService(call(made), CurrentOrigin, requested?.recordId))))
      // The trail of a host ends with the outcome of its shutdown.
      if (o.closes && made.special?.as !== "joined") yield* settledUp(over)
      if (audit && requested && !made.lost) yield* recordOutcome(audit, o, made, exit)
      return yield* exit
    })
    const run = Effect.uninterruptibleMask((waits) => Effect.gen(function* () {
      const found = (yield* waits(check)) ?? {}, over = Deferred.makeUnsafe<void>()
      // The trail may have ended meanwhile. From here on a shutdown waits for this call.
      if (isClosing() && !o.closes) return yield* new HostClosed()
      owing.add(over)
      return yield* Effect.ensuring(answered(found, over, waits), Effect.sync(() => {
        owing.delete(over)
        reconciling.delete(over)
        Deferred.doneUnsafe(over, Exit.void)
      }))
    }))
    return yield* Effect.uninterruptibleMask((restore) => Effect.flatMap(Effect.forkDetach(run), (fiber) => Effect.onInterrupt(restore(Fiber.join(fiber)), () => Effect.sync(() => fiber.interruptUnsafe()))))
  })
  /** Otherwise a call can run in the fiber of its caller; not so a `reconcile`, of which an interruption would leave a part undone. */
  const isOverseen = audit !== undefined || gate !== undefined || fingerprinter !== undefined
  const attributed = <A, E>(operation: Mutation, { context }: OperationOptions = {}, call: (call: Call) => Effect.Effect<A, E>, subject: Subject<E> = {}): Effect.Effect<A, E | HostClosed | Refusal> => Effect.suspend((): Effect.Effect<A, E | HostClosed | Refusal> => {
    if (isClosing() && operation !== "shutdown") return Effect.fail(new HostClosed())
    return Effect.flatMap(checkAttribution(operation, context, operation === "acknowledgeAuditDegraded" ? { require: true, requireReason: [operation] } : options.attribution, subject.alsoFor), (who) =>
      correlated(context?.correlationId, options.nextId)(isOverseen || operation === "reconcile" ? overseen(operation, { ...who, correlationId: context?.correlationId }, subject, call) : Effect.flatMap(origin, (origin) => call({ origin, waits: identity }))))
  })
  const byCaller = (options: OperationOptions | undefined): Ask => (operation, call, subject) => attributed(operation, options, call, subject)
  /** As one change of that `reconcile`: whoever answers for the list answers for it, and that was checked once. */
  const partOf = (list: Call): Ask => (operation, call, subject = {}) => isOverseen ? overseen(operation, list.who!, subject, call, { as: "entry", of: list }) : Effect.flatMap(origin, (origin) => call({ origin, waits: identity }))
  const lock = yield* Semaphore.make(1)
  /** What a change sets going, forked once the change is published, in fibers of the host: no caller can interrupt it. */
  const launch: Array<Effect.Effect<unknown>> = []
  const locked = <A, E>(effect: Effect.Effect<A, E>) => Effect.uninterruptible(Semaphore.withPermit(lock, effect))
  /** Publishes what `write` reports without a new revision: it changes nothing that a snapshot shows, and makes nothing ready. */
  const report = (write: () => void) => locked(Effect.suspend(() => { write(); return publish }))
  /** Applies one change, starts what it made ready, and publishes both as one revision. A change that fails publishes nothing. Only under `lock`. */
  const apply = <A, E>(change: () => Effect.Effect<A, E>): Effect.Effect<A, E> => Effect.suspend(change).pipe(
    Effect.tap(() => Effect.gen(function* () {
      yield* startReady
      revision++
      if (audit) {
        const { degraded, dropped } = audit
        shownDropped = dropped
        if (shownDegraded !== (degraded !== undefined)) drafts.push(degraded !== undefined ? { type: "audit-degraded", seq: ++seq, message: degraded } : { type: "audit-acknowledged", seq: ++seq })
        shownDegraded = degraded !== undefined
      }
      if (life.state === "closing" && !Array.from(plugins.values()).some(({ status }) => isBusy(status))) {
        life = { ...life, state: "closed", revision }
        drafts.push({ type: "closed", seq: ++seq })
      }
      // A closed host counts none, or what leaked in it would be counted for as long as the process lives.
      telemetry.show(life.state !== "closed" ? Array.from(plugins.values(), ({ status }) => status.state) : [])
      yield* handOver
      yield* SubscriptionRef.set(feed, hostSnapshot())
      yield* publish
    }).pipe(
      // Also when that dies: the change is made, and somebody waits for what it began.
      Effect.ensuring(Effect.suspend(() => Effect.forEach(launch.splice(0), (run) => Effect.forkDetach(onItsOwn(run)), { discard: true }))))))
  const transact = <A, E>(change: () => Effect.Effect<A, E>) => locked(apply(change))

  // ---- places among the builds that may run at once
  /** Builds that want their place back, first come, first served. */
  const returning: Array<{ readonly owner: Owner; readonly place: Deferred.Deferred<void> }> = []
  const hasFreePlace = () => Array.from(plugins.values()).filter(({ status }) => holdsPlace(status)).length < options.concurrency
  // Nothing that a snapshot shows changes, unless another build can begin.
  const refill = locked(Effect.suspend(() => hasFreePlace() && (returning.length > 0 || Array.from(plugins.values()).some(({ status }) => isQueued(status))) ? apply(() => Effect.void) : Effect.void))
  /** Waits for a child without the place that a build of the child, or of one below it, may need. The build counts again as soon as a place is free: `place` tells when. */
  const lendPlace = (owner: Owner, place = Deferred.makeUnsafe<void>()) => <A, E>(wait: Effect.Effect<A, E>): Effect.Effect<A, E> => Effect.acquireUseRelease(
    Effect.sync(() => {
      const build = buildOf(owner)
      if (build) build.place = { state: "lent", waits: build.place.state === "lent" ? build.place.waits + 1 : 1 }
    }),
    () => Effect.andThen(refill, wait),
    () => Effect.sync(() => {
      const build = buildOf(owner)
      if (build?.place.state === "lent") {
        const waits = build.place.waits - 1
        if (waits === 0) {
          // `startReady` completes `place`.
          build.place = { state: "returning" }
          returning.push({ owner, place })
          return
        }
        build.place = { state: "lent", waits }
      }
      // Its children still need the place, or it is no build and needs none: it goes on at once.
      Deferred.doneUnsafe(place, Exit.void)
    }))
  /** The same for a build that goes on only when it has a place again (BEH-BR-124). */
  const withoutPlace = (owner: Owner) => <A, E>(wait: Effect.Effect<A, E>): Effect.Effect<A, E> => Effect.suspend(() => {
    const place = Deferred.makeUnsafe<void>()
    return Effect.flatMap(Effect.exit(lendPlace(owner, place)(wait)), (exit) => Effect.andThen(refill, Effect.andThen(Deferred.await(place), exit)))
  })

  /** Only inside `apply`. In order of becoming ready, then of registration (BEH-BR-034). A closing host has nothing left that waits or is queued. */
  const startReady = Effect.gen(function* () {
    /** The last of its providers to become active in this change. */
    const causeOf = (r: Registration) => drafts.findLast((draft) => {
      const provider = draft.type === "state-changed" && draft.to === "active" ? find(draft.plugin) : undefined
      return provider !== undefined && isRequiredBy(provider, r)
    })
    for (const r of plugins.values()) if (r.status.state === "waiting" && missing(registry, r.realm, r.def).length === 0)
      move(r, queued(), { trigger: "provider-return", ...only("causeSeq", causeOf(r)?.seq) })
    // Before any new build: these hold resources already.
    for (const x of returning.splice(0)) {
      const build = buildOf(x.owner)
      if (build?.place.state === "returning") {
        if (!hasFreePlace()) { returning.push(x); continue }
        build.place = { state: "held" }
      }
      Deferred.doneUnsafe(x.place, Exit.void)
    }
    const here = yield* Effect.context<never>()
    const waiting = Array.from(plugins.values()).flatMap((r) => r.status.state === "starting" && r.status.phase === "queued" ? [{ r, status: r.status }] : [])
    // Also for those that find no place yet: each belongs to the change that made it ready.
    for (const { status } of waiting) status.madeReadyIn ??= here
    for (const { r, status: { activation: number, madeReadyIn = here } } of waiting.sort((a, b) => a.status.activation - b.status.activation)) {
      if (!hasFreePlace()) break
      const providers = new Map(r.def.requires.map(({ key }) => [key, resolve(registry, r.realm, key)!]))
      const running: Activation = { number, providers, captured: Context.empty(), ...keeping(yield* Scope.fork(activationScopes, "sequential")), ended: yield* Deferred.make<void>(), leases: new Set(), listeners: new Set(), reactive: [], background: [], health: "unknown", failedChecks: 0 }
      r.status = { state: "starting", phase: "building", activation: number, running, place: { state: "held" } }
      drafts.push({ type: "build-started", ...about(r) })
      launch.push(Effect.updateContext(activate(r, running), () => madeReadyIn))
    }
  })

  /** The provider whose stop makes what this activation captured useless, or the parent with which it goes. No provider can be back in another run: its stop waits for all that captured it. */
  const leavingProvider = ({ parent }: Registration, { providers }: Activation): Registration | undefined => {
    for (const { owner } of providers.values()) if (owner !== "base" && owner.registration.status.state !== "active") return owner.registration
    return parent && isOver(parent) ? parent.registration : undefined
  }
  /** A parent that was never active has no stop to name. */
  const lostTo = ({ status }: Registration): Pick<StateChange, "trigger" | "causeSeq"> => status.state === "stopping" ? { trigger: "dependency-loss", causeSeq: status.seq } : { trigger: "system" }
  /** Nobody waits for such a stop and could decide, so at the limit it takes the leases back. */
  const alone = (origin: Origin): Drive => ({ expiry: Effect.sleep(options.drainTimeout), force: true, over: Deferred.makeUnsafe(), origin, settled: false })
  /** The one place that decides whether a plugin has to go though nobody asked for it by name. */
  const fateOf = ({ parent }: Registration): Fate => {
    if (life.state !== "open") return { kind: "host-closes", origin: life.origin }
    if (!parent) return { kind: "stays" }
    if (parent.bond.state === "leaving") return { kind: "removed", by: parent.bond.by, drive: parent.bond.drive }
    if (!isOver(parent)) return { kind: "stays" }
    // Always there: a run waits for its children before it ends (`alongside`), so a parent at rest has none.
    return { kind: "parent-ends", drive: driveOf(parent.registration)! }
  }
  /** What follows such a build is part of the change that wants it gone, not of `mine`, which began it. */
  const discardOf = (r: Registration, running: Activation, mine: Origin): Discard | undefined => {
    const fate = fateOf(r)
    switch (fate.kind) {
      case "host-closes": return { drive: alone(fate.origin), why: { trigger: "shutdown" }, system: true }
      case "removed": return { drive: fate.drive, why: { trigger: "system" }, system: true }
      // What was asked of the child itself comes before what follows from its parent, which `leavingProvider` finds.
      case "parent-ends": case "stays": break
    }
    if (r.pending) return { drive: alone(r.pending.origin), why: { trigger: "operator" }, system: false }
    const lost = leavingProvider(r, running)
    // A provider that is at rest already left nothing to name.
    return lost && { drive: alone(driveOf(lost)?.origin ?? mine), why: lostTo(lost), system: true }
  }

  /** It is active with what it has built, unless it has reported itself broken, or has to go or lost a provider: then that is discarded (BEH-BR-039). */
  const publishBuilt = (r: Registration, running: Activation, services: Active["services"], durationMs: number, mine: Origin) => locked(Effect.suspend((): Effect.Effect<"broken" | "active" | Discard> => running.signal ? Effect.succeed("broken") : apply(() => {
    const discard = discardOf(r, running, mine)
    buildFinished(r, "success", durationMs, discard !== undefined)
    if (discard) move(r, { state: "stopping", running, services, phase: "closing", system: discard.system, drive: discard.drive, childGone: false }, discard.why)
    else {
      note("system-start", r, mine)
      move(r, up(running, services), { trigger: "system" })
    }
    return Effect.succeed(discard ?? "active")
  })))
  /** Nobody wants what was built: it stops before it was ever active. */
  const throwAway = (r: Registration, running: Activation, { drive }: Discard) => following(drive.origin)(
    Effect.flatMap(traced("stop", nameOf(r), running.number)(Effect.andThen(clear(r, drive), closeStopped(r, running))), stopEnded(r, running)))
  /** It built without a failure of its own, and has reported itself broken meanwhile. */
  const brokeWhileBuilding = ({ signal }: Activation, otherwise = "unknown error"): BuildFailure => {
    const message = signal?.message ?? otherwise
    return { message, failure: { phase: "activation", code: "RuntimeFailed", message }, end: (clear) => Effect.as(clear, []) }
  }
  /** Clears what a failed build leaves: its children, then its scope. */
  const clearFailed = (r: Registration, running: Activation, { end, failure }: BuildFailure, durationMs: number, mine: Origin) => Effect.gen(function* () {
    let discard: Discard | undefined, drive = alone(mine)
    yield* report(() => {
      discard = discardOf(r, running, mine)
      if (discard) drive = discard.drive
      r.status = { state: "starting", phase: "clearing", activation: running.number, running, drive }
      if (failure.code === "ConfigInvalid") drafts.push({ type: "config-rejected", ...about(r), message: failure.message })
      buildFinished(r, failure.code === "BuildTimeout" ? "interrupted" : "failure", durationMs, discard !== undefined)
    })
    // It has left its place.
    yield* refill
    const leaks = yield* following(drive.origin)(Effect.gen(function* () {
      const early = yield* partOfChange(r)(end(clear(r, drive)))
      return [...early, ...yield* partOfChange(r)(close(r, running, options.closeTimeout))]
    }))
    // A discarded build has not failed its plugin; what it leaked has.
    const remains = discard && leaks.length === 0 ? remainsOf(undefined, []) : remainsOf(failure, leaks)
    yield* following(drive.origin)(ended(r, running, remains, discard?.why))
  })
  const buildOnce = (r: Registration, running: Activation): Effect.Effect<void> => Effect.gen(function* () {
    const mine = yield* origin, owner: Owner = { registration: r, running }
    const children = { install: mount(owner, mine), unmount: unmount(owner) }
    const [took, result] = yield* Effect.timed(partOfChange(r)(build(r, running, makeRuntime(r, running, signal(r, running), leasesIn(r.realm), SubscriptionRef.changes(feed), children), options)))
    const durationMs = wholeMillis(took)
    if (Exit.isFailure(result)) return yield* clearFailed(r, running, Option.getOrElse(Exit.findErrorOption(result), () => brokeWhileBuilding(running)), durationMs, mine)
    const outcome = yield* publishBuilt(r, running, result.value, durationMs, mine)
    if (outcome === "active") return
    yield* outcome === "broken" ? clearFailed(r, running, brokeWhileBuilding(running), durationMs, mine) : throwAway(r, running, outcome)
  })
  const activate = (r: Registration, running: Activation): Effect.Effect<void> => rescued(buildOnce(r, running), Effect.suspend(() => {
    // Its build is over, however far it came: it is cleared like one that has failed.
    if (buildOf({ registration: r, running })) return rescued(Effect.flatMap(origin, (mine) => clearFailed(r, running, brokeWhileBuilding(running, HOST_DIED), 0, mine)), giveUpOn(r, running))
    // It is up, and only the news of that was lost.
    return isUp({ registration: r, running }) ? onItsOwn(transact(() => Effect.void)) : giveUpOn(r, running)
  }))

  /** An activation that has ended, as the change that tells of it finds its plugin. */
  interface Ending {
    readonly r: Registration
    readonly remains: Remains
    /** The stop it ended by; nothing when its build has failed. */
    readonly stop: Stopping | undefined
    /** The operation that waited for it. */
    readonly pending: Flight | undefined
    readonly why: Pick<StateChange, "trigger" | "causeSeq">
  }
  const hasLeaked = (remains: Remains): remains is Leaked => remains.state === "failed" && remains.phase === "leaked"
  /** Tells whoever asked something of a child that is gone: only a `remove` has got what it wanted (BEH-BR-073). */
  const answerGone = (r: Registration, pending: Flight | undefined, exit: Exit.Exit<void, CleanupError>) => {
    if (pending) settle(pending, pending.operation === "remove" ? exit : Exit.fail(new UnknownPlugin(nameOf(r))))
  }
  const recordEnding = ({ pending, r, remains, stop }: Ending, fate: Fate, origin: Origin, recordId: string | undefined) => {
    const leak = hasLeaked(remains) ? remains.failure : undefined, failure = remains.state === "failed" ? remains.failure : undefined
    if (stop) note("system-stop", r, origin, failed(fate.kind === "host-closes" ? leak : failure), recordId)
    else if (leak || (failure && !pending && fate.kind === "stays")) note("system-start", r, origin, failed(failure), recordId)
  }
  const goneWithHost = ({ r, remains, stop }: Ending) => {
    // A leak stays visible, even as the host closes.
    if (hasLeaked(remains)) return
    if (stop) stopped.push(nameOf(r))
    unregister(r)
  }
  const goneAsChild = ({ pending, r, remains, stop }: Ending, { origin }: Drive) => {
    // One that has leaked is shown as failed first, and forgotten in the next revision.
    if (hasLeaked(remains)) return
    // A stop that somebody else began has a record of its own, which is not that of the removal.
    if (stop && (stop.drive.origin === origin || pending?.operation === "remove")) unregister(r)
    else drop(r, origin)
    answerGone(r, pending, Exit.void)
  }
  /** It stays installed: as what the activation has left, or as the operation wants it that waited for this. */
  const goesOn = ({ pending, r, remains, stop, why }: Ending) => {
    const leak = leakOf(r), system = stop?.system === true
    if (!pending) {
      if (!leak) move(r, remains, why)
      return
    }
    if (leak && !system) return settle(pending, Exit.fail(leak))
    // The stop was not the operation's own: only now does the operation meet the state it left, and reserved nothing before (BEH-BR-074).
    if (system && !leak) move(r, { state: "waiting" }, why)
    const refused = system ? unfit(r, pending) : undefined, step = refused ?? decide(r, pending.operation, pending, "system")
    if (typeof step === "function") step()
    settle(pending, step === undefined || typeof step === "function" ? Exit.void : Exit.fail(step))
  }
  /** The activation holds nothing any more, or has leaked: a leak stays visible until an operator acts. */
  const ended = (r: Registration, running: Activation, remains: Remains, why: Ending["why"] = { trigger: "system" }) => Effect.gen(function* () {
    if (hasLeaked(remains)) yield* Effect.logError(`Bridger: plugin ${r.def.id} did not clean up: ${remains.leaks.map(({ message }) => message).join("; ")}`).pipe(identified(nameOf(r)))
    const recordId = audit && (yield* options.nextId)
    yield* locked(Effect.suspend(() => {
      const { pending, status } = r, fate = fateOf(r), ending: Ending = { r, remains, stop: status.state === "stopping" ? status : undefined, pending, why }
      // Under what it goes by now: that may have been taken over since this fiber began.
      const from = fate.kind === "host-closes" ? fate.origin : driveOf(r)!.origin
      const change = apply(() => Effect.sync(() => {
        recordEnding(ending, fate, from, recordId)
        delete r.pending
        if (hasLeaked(remains)) move(r, remains, { trigger: "system" })
        switch (fate.kind) {
          case "host-closes": return goneWithHost(ending)
          case "removed": case "parent-ends": return goneAsChild(ending, fate.drive)
          case "stays": return goesOn(ending)
        }
      }))
      const forgotten = apply(() => Effect.sync(() => {
        const leak = leakOf(r)
        drop(r, { ...from, recordId })
        answerGone(r, pending, leak ? Exit.fail(leak) : Exit.void)
      }))
      return following(from)(hasLeaked(remains) && isGoing(fate) ? Effect.andThen(change, forgotten) : change)
    }))
    yield* Deferred.succeed(running.ended, undefined)
  })
  /**
   * For a run whose step has died where it cannot be begun again: it fails with what it may still hold, and nobody waits for it
   * any longer. Only by the step that was to end the run.
   */
  const giveUpOn = (r: Registration, running: Activation): Effect.Effect<void> => {
    const remains = () => remainsOf(undefined, [{ message: HOST_DIED }, ...running.failed.splice(0)]) as Leaked
    // Else the change itself was made, and only the news of it lost.
    const unfinished = () => isInstalled(r) && runOf(r) === running
    const orderly = Effect.suspend(() => unfinished() && driveOf(r) ? ended(r, running, remains()) : transact(() => Effect.sync(() => {
      const fate = fateOf(r)
      if (isInstalled(r) && isAtRest(r.status) && isGoing(fate)) drop(r, fate.drive.origin)
    })))
    // Whatever is broken still is: nothing more can be published, but whoever waits is told.
    return Effect.ensuring(onItsOwn(orderly), Effect.sync(() => {
      const { pending } = r
      if (unfinished()) {
        r.status = remains()
        delete r.pending
        if (pending) Deferred.doneUnsafe(pending.outcome, Exit.fail(leakOf(r)!))
      }
      Deferred.doneUnsafe(running.ended, Exit.void)
    }))
  }

  // ---- stopping (behaviours 06 and 08)
  /** Decides what a drive's callers get. They get it after the change that decided it is published. */
  const settle = (drive: Drive | Flight, exit: Exit.Exit<void, OperationError>) => {
    if (drive.settled) return
    drive.settled = true
    if ("outcome" in drive) launch.push(Deferred.done(drive.outcome, exit))
    launch.push(Deferred.succeed(drive.over, undefined))
  }
  const childrenOf = (r: Registration) => Array.from(plugins.values()).filter(({ parent }) => parent?.registration === r)
  /** Every activation that captured a service of `r`, or that `r` has mounted: built, building or stopping. */
  const dependentsOf = (r: Registration) => Array.from(plugins.values()).flatMap((d) => {
    const running = runOf(d)
    return running && (d.parent?.registration === r || Array.from(running.providers.values()).some(({ owner }) => owner !== "base" && owner.registration === r)) ? [{ d, running }] : []
  })
  /** Begins the stop of all that goes before `r` does. A child that holds nothing is gone at once; one that is being cleaned up again goes after that. */
  const cascade = (r: Registration, drive: Drive) => {
    for (const child of childrenOf(r)) if (isAtRest(child.status)) drop(child, drive.origin)
    for (const { d } of dependentsOf(r))
      if (d.status.state === "active") beginStop(d, d.status, drive, true, lostTo(r))
  }

  /** Hides the plugin and all that depends on it in one revision (BEH-BR-042). What is being built is left to end: `activate` discards it. */
  const beginStop = (r: Registration, { running, services }: Active, drive: Drive, system: boolean, why: Pick<StateChange, "trigger" | "causeSeq">, failure?: PluginFailure) => {
    move(r, { state: "stopping", running, services, phase: "draining", system, drive, childGone: false, ...(failure && { failure }) }, why)
    launch.push(stop(r, running, drive))
    cascade(r, drive)
    for (const d of plugins.values())
      if (isQueued(d.status) && isRequiredBy(r, d)) move(d, { state: "waiting" }, lostTo(r))
  }

  /**
   * What a record says of a parked operation that will not be carried out, and of the configuration it does not bring: the
   * fields go back to what they were, so the fingerprints are those of the override that stays.
   */
  const endOf = ({ config, origin, target }: Flight) => {
    const paths = config?.change?.paths, fingerprints = target.override?.change?.fingerprints?.filter(({ path }) => paths?.includes(path))
    return { ...only("endsIntentOf", origin.recordId), ...concerns(paths && { paths, ...only("fingerprints", fingerprints?.length ? fingerprints : undefined) }) }
  }
  /** Takes a parked stop up again. Only a call for this very plugin, its `flight`, keeps an operation alive (BEH-BR-080). */
  const resume = (r: Registration, status: Stopping, by: { readonly asked: "operator"; readonly flight: Flight } | { readonly asked: "cascade" | "shutdown"; readonly drive: Drive }) => {
    const flight = by.asked === "operator" ? by.flight : undefined, drive = by.asked === "operator" ? by.flight : by.drive
    const fate = fateOf(r), who = fate.kind === "removed" && fate.drive === drive ? fate.by : by.asked
    if (!flight && r.pending) note("intent-ended", r, drive.origin, endOf(r.pending))
    drafts.push({ type: "stop-resumed", ...about(r), by: who, ...(!flight && r.pending && { endsIntent: r.pending.operation }) })
    if (flight) r.pending = flight
    else delete r.pending
    r.status = { ...status, phase: "draining", system: status.system || !flight, drive }
    launch.push(stop(r, status.running, drive))
  }
  /** Every stop that runs for `from` goes on for the operation that overtook it, under that one's limits. */
  const takeOver = (from: Flight, to: Flight) => {
    for (const r of plugins.values()) if (r.status.state === "stopping" && r.status.drive === from) {
      r.status = { ...r.status, drive: to }
      if (r.status.phase !== "closing") launch.push(stop(r, r.status.running, to))
    }
    from.call.special = { as: "overtaken", by: to.origin.recordId }
    settle(from, Exit.fail(new Superseded(nameOf(from.target))))
  }

  /** Waits for `step`, which `who` holds up. Past the limit it takes the leases of `who` back and waits on, or gives up for the whole drive: then it ends early, and the drive is settled. */
  const within = (step: Effect.Effect<void>, who: Registration, running: Activation, drive: Drive): Effect.Effect<void> => Effect.gen(function* () {
    if (yield* Effect.raceFirst(Effect.as(step, true), Effect.as(drive.expiry, false))) return
    if (!drive.force) return yield* giveUp(drive, who, running)
    yield* takeBack(who, running, drive)
    yield* step
  })
  /** As one step: nobody else ends a lease that is marked already, so whoever takes the stop over meanwhile must not cut it short. */
  const takeBack = (who: Registration, running: Activation, drive: Drive) => Effect.uninterruptible(Effect.suspend(() => {
    const { count, interrupt } = revoke(running)
    if (count === 0) return Effect.void
    if (isClosing()) forced.add(who)
    // Whatever becomes of the report: they are marked, so nobody else would end them.
    return Effect.ensuring(report(() => {
      note("lease-revoked", who, drive.origin)
      drafts.push({ type: "lease-revoked", ...about(who), leases: count })
    }), interrupt)
  }))
  /** The call fails, and every stop of its own that has not begun to close stays where it is (BEH-BR-074). */
  const giveUp = (drive: Drive, who: Registration, { leases }: Activation) => locked(Effect.suspend(() => drive.settled ? Effect.void : apply(() => {
    const other = (r: Registration) => drive.target && drive.target !== r ? { target: nameOf(drive.target) } : {}
    drafts.push({ type: "drain-timeout", ...about(who), leases: leases.size, ...other(who) })
    for (const r of plugins.values()) if (r.status.state === "stopping" && r.status.drive === drive && r.status.phase !== "closing") {
      r.status = { ...r.status, phase: "parked" }
      drafts.push({ type: "stop-parked", ...about(r), leases: r.status.running.leases.size, ...other(r) })
    }
    settle(drive, Exit.fail(new DrainTimeout({ ...nameOf(who), leases: leases.size, ...other(who) })))
    return Effect.void
  })))

  /** Waits until a stop is over: it has ended, or the drive it ran under gave up. */
  const stepOf = (r: Registration, running: Activation): Effect.Effect<void> => {
    const { status } = r, end = Deferred.await(running.ended)
    return status.state === "stopping" && status.phase !== "closing" ? Effect.raceFirst(end, Deferred.await(status.drive.over)) : end
  }
  /** Until the dependent has closed, or `drive` is settled, which whoever waits has to look at. Its stop may run under this drive, under another, or under none, parked (BEH-BR-079, 080). */
  const awaitDependent = (d: Registration, running: Activation, drive: Drive): Effect.Effect<void> => Effect.suspend(() => {
    if (Deferred.isDoneUnsafe(running.ended) || drive.settled) return Effect.void
    const { status } = d
    if (status.state === "stopping" && status.drive === drive) return Effect.raceFirst(Deferred.await(running.ended), Deferred.await(drive.over))
    const step = isParked(status)
      ? transact(() => { if (d.status === status && !drive.settled) resume(d, status, { asked: "cascade", drive }); return Effect.void })
      : within(stepOf(d, running), d, running, drive)
    return Effect.andThen(step, awaitDependent(d, running, drive))
  })

  /** Until all that goes before `r` has gone, or `drive` is settled. */
  const alongside = (r: Registration, drive: Drive) => Effect.all([
    ...dependentsOf(r).map((x) => awaitDependent(x.d, x.running, drive)),
    ...childrenOf(r).filter(({ status }) => isCleaning(status)).map(untilAtRest)
  ], { concurrency: "unbounded", discard: true })
  /** Removes the children of a run that goes without having been active, before it closes (BEH-BR-125). */
  const clear = (r: Registration, drive: Drive) => Effect.gen(function* () {
    if (childrenOf(r).length === 0) return
    yield* locked(Effect.suspend(() => isClosing() ? Effect.void : apply(() => Effect.sync(() => { cascade(r, drive) }))))
    yield* untilClosing(alongside(r, drive))
    // The shutdown has begun to stop them, under a limit of its own.
    for (const child of childrenOf(r)) yield* untilAtRest(child)
  })
  const untilClosing = (wait: Effect.Effect<void>) => Effect.raceFirst(wait, Deferred.await(closeBegun))

  /** One stop under one drive: dependents first, then the leases, then the scope, so a finalizer can still use its providers. */
  const stopOnce = (r: Registration, running: Activation, drive: Drive, closes: () => void): Effect.Effect<void> => Effect.gen(function* () {
    // A close gives every plugin until its one limit, but reports who needed more than a plugin normally gets.
    const drained = !isClosing() ? noLeases(running) : Effect.flatMap(Effect.timeoutOption(noLeases(running), options.drainTimeout), (inTime) => {
      if (Option.isSome(inTime)) return Effect.void
      overran.set(r, running.leases.size)
      return noLeases(running)
    })
    const ready = alongside(r, drive).pipe(
      Effect.andThen(Effect.suspend(() => drive.settled ? Effect.void : Effect.ensuring(within(drained, r, running, drive), Effect.sync(telemetry.time("wait"))))))
    yield* Effect.raceFirst(ready, Deferred.await(drive.over))
    const { status } = r
    if (drive.settled || status.state !== "stopping" || status.drive !== drive) return undefined
    closes()
    r.status = { ...status, phase: "closing" }
    return yield* closeStopped(r, running)
  }).pipe(traced("stop", nameOf(r), running.number), Effect.flatMap((leaks) => leaks ? stopEnded(r, running)(leaks) : Effect.void))
  const stop = (r: Registration, running: Activation, drive: Drive): Effect.Effect<void> => {
    /** Set by the stop that closes the scope: from there on the run is its own to end. */
    let closing = false
    const closes = () => { closing = true }, once = stopOnce(r, running, drive, closes)
    /** Its provider closes next, so it has to be closed itself, whatever cannot be told or waited for any more. */
    const atOnce = Effect.suspend(() => {
      closes()
      if (r.status.state === "stopping") r.status = { ...r.status, phase: "closing" }
      return Effect.flatMap(Effect.andThen(revoke(running).interrupt, closeStopped(r, running)), stopEnded(r, running))
    })
    const orElse = (goOn: Effect.Effect<void>) => Effect.suspend(() => {
      if (closing) return giveUpOn(r, running)
      const { status } = r
      // Else another stop has taken over, or the drive gave up: the run is not this one's to end.
      return status.state === "stopping" && status.running === running && status.drive === drive && !drive.settled ? goOn : Effect.void
    })
    // Nothing has closed when it dies the first time, so beginning again repeats nothing.
    return rescued(once, orElse(rescued(once, orElse(rescued(atOnce, giveUpOn(r, running))))))
  }
  const closeStopped = (r: Registration, running: Activation) => Effect.tap(partOfChange(r)(close(r, running, options.closeTimeout)), (leaks) =>
    leaks.length > 0 ? Effect.annotateCurrentSpan("leaks", leaks.length) : Effect.void)
  /** Outside the stop's span: what the host starts next is not part of the stop. */
  const stopEnded = (r: Registration, running: Activation) => (leaks: ReadonlyArray<Leak>) => {
    const failure = r.status.state === "stopping" ? r.status.failure : undefined
    return ended(r, running, remainsOf(failure, leaks))
  }

  // ---- a plugin that breaks while it runs (behaviour 10)
  /** Stops a plugin that reported itself broken, dependents first, unless another stop came before. Only under `lock`. */
  const breakDown = (r: Registration, running: Activation): Effect.Effect<void> => Effect.gen(function* () {
    const { status } = r, { signal } = running
    if (status.state !== "active" || status.running !== running || !signal) return
    // A root: what follows names this very record.
    const correlationId = yield* correlation, from: Origin = { correlationId, recordId: audit && (yield* options.nextId) }
    const { message, seq } = signal
    const drive = alone(from), failure: PluginFailure = { phase: "runtime", code: "RuntimeFailed", message }
    yield* following(from)(apply(() => Effect.sync(() => {
      note("runtime-failure", r, { correlationId }, failed(failure), from.recordId)
      beginStop(r, status, drive, true, { trigger: "runtime-failure", ...only("causeSeq", seq) }, failure)
    })))
  })
  /** The first signal of an activation counts (BEH-BR-091). One that comes during the build fails it; one that comes during a stop changes nothing, unless that is aborted. */
  const signal = (r: Registration, running: Activation) => (message: string, cause: Cause.Cause<unknown>) => Effect.andThen(
    identified(nameOf(r))(Effect.logError(`Bridger: plugin ${r.def.id} failed: ${message}`, cause)),
    // Part of the request that found out, if one did (BEH-BR-199).
    correlated(undefined, options.nextId)(locked(Effect.suspend(() => {
      const { status } = r
      if (running.signal || !isInstalled(r) || runOf(r) !== running) return Effect.void
      if (status.state === "starting") return Effect.sync(() => { running.signal = { message } })
      const event = { type: "runtime-failure", ...about(r), message } as const
      drafts.push(event)
      running.signal = { message, seq: event.seq }
      return status.state === "active" ? breakDown(r, running) : publish
    }))))

  /** Unregisters a plugin that holds nothing. One whose cleanup had failed leaves a leak behind, which the log keeps (BEH-BR-047). */
  const forget = (r: Registration) => {
    const leak = leakOf(r)
    if (leak) launch.push(Effect.logWarning(`Bridger: plugin ${r.def.id} was removed although its cleanup had failed; what it leaked is acknowledged, not released: ${leak.causes.map(({ message }) => message).join("; ")}`).pipe(identified(nameOf(r))))
    unregister(r)
  }
  /** Why it could not be cleaned up, if that is so. */
  const leakOf = (r: Registration): CleanupError | undefined => {
    if (r.status.state !== "failed") return undefined
    switch (r.status.phase) {
      case "broken": return undefined
      case "leaked": case "cleaning": return cleanupError(r, r.status.failure)
    }
  }
  const cleanupError = (r: Registration, { causes, message }: CleanupFailure) => new CleanupError({ ...nameOf(r), message, causes })

  // ---- children (behaviour 14)
  /** Forgets a child that holds nothing. Nobody else could acknowledge what it leaked: its name must be free for the next start of its parent. */
  const drop = (r: Registration, origin: Origin) => {
    const leak = leakOf(r)
    note(leak ? "leak-acknowledged" : "system-stop", r, origin, only("error", leak && redacted("CleanupError", leak.message)))
    forget(r)
  }
  /** The plugins that the calling fiber keeps from stopping. */
  const heldHere = Effect.zipWith(CurrentTransition, HeldPlugins, (step, held) => Option.match(step, { onNone: () => held, onSome: (name) => HashSet.add(held, name) }))
  const waitsFor = (held: HashSet.HashSet<PluginId>) => (r: Registration): boolean => {
    // Many ways can lead to one dependent; it is asked once.
    const asked = new Set<Registration>()
    const waits = (x: Registration): boolean => {
      if (asked.has(x)) return false
      asked.add(x)
      return HashSet.has(held, nameOf(x)) || dependentsOf(x).some(({ d }) => waits(d))
    }
    return waits(r)
  }
  const register = (r: Registration): PluginHandle => {
    plugins.set(keyOf(nameOf(r)), r)
    drafts.push({ type: "plugin-installed", ...about(r), state: r.status.state })
    if (r.status.state === "waiting") launch.push(watchForStall(r))
    return handleOf(r)
  }
  const queued = (): Status => ({ state: "starting", phase: "queued", activation: ++activations })
  const firstStatus = (realm: Realm, def: Plugin.Any, disabled: boolean): Status => disabled ? { state: "disabled" } : missing(registry, realm, def).length > 0 ? { state: "waiting" } : queued()

  const mount = (owner: Owner, cause: Origin): Plugin.RuntimeShape["install"] => (def, { config, disabled = false, intercept, realm: into = owner.registration.realm.id } = {}) => Effect.uninterruptible(Effect.gen(function* () {
    const { registration: parent, running } = owner, raw = copied(config)
    const wraps: Registration["intercept"] = intercept ? { source: "install", list: [...intercept] } : { source: "inherited", list: parent.intercept.list }
    const mounted: Origin = { correlationId: cause.correlationId, recordId: audit && (yield* options.nextId) }
    // Before it is there: it has to go also when the news of its mount is lost.
    let child: Registration | undefined
    yield* Scope.addFinalizer(yield* Effect.scope, Effect.suspend(() => child ? unmounted(child) : Effect.void))
    const handle = yield* following(mounted)(transact((): Effect.Effect<PluginHandle, InstallError | Conflict | HostClosed> => {
      if (isClosing()) return Effect.fail(new HostClosed())
      if (isOver(owner)) return Effect.fail(conflict(parent, parent.status.state === "stopping" && parent.status.running === running ? reasonOf(parent, parent.status) as Exclude<StopReason, "shutdown"> : "activation-over"))
      return inRealm(into, (realm) => {
        const named = { ...def, id: `${parent.def.id}/${def.id}` }, error = checkDefinition(def) ?? checkInstall(registry, { realm, parent: owner }, named, disabled)
        if (error) return Effect.fail(error)
        const r: Registration = { def: named, realm, parent: { ...owner, mounted, bond: { state: "kept" } }, intercept: wraps, discardedFailures: 0, ...(config !== undefined && { override: { raw } }), status: firstStatus(realm, named, disabled) }
        note("system-start", r, cause, {}, mounted.recordId)
        child = r
        return Effect.succeed(register(r))
      })
    }))
    return { ...handle, awaitActive: (options) => withoutPlace(owner)(handle.awaitActive(options)) }
  }))
  /** The scope that a child was mounted in has closed. */
  const unmounted = (r: Registration) => Effect.gen(function* () {
    if (!isInstalled(r)) return
    if (!waitsFor(yield* heldHere)(r)) return yield* dismiss(r, "sub-scope")
    yield* Effect.logWarning(`Bridger: the scope of plugin ${r.def.id} has closed, in code that itself keeps the plugin from stopping: it is removed later`).pipe(identified(nameOf(r)))
    yield* Effect.forkDetach(onItsOwn(dismiss(r, "sub-scope")), { startImmediately: true })
  })
  const unmount = (owner: Owner): Plugin.RuntimeShape["unmount"] => (ref, { context }) => Effect.gen(function* () {
    const name = parse(ref), r = find(name)
    // While the host closes it waits like the end of a scope does.
    if (life.state === "closed") return yield* new HostClosed()
    if (r?.parent?.running !== owner.running) return yield* new UnknownPlugin(name)
    if (waitsFor(yield* heldHere)(r)) return yield* new WouldDeadlock(name)
    yield* correlated(context.correlationId, options.nextId)(dismiss(r, "unmount", context))
    const leak = leakOf(r)
    if (leak) return yield* leak
  })
  /** Removes a child before its parent stops, and waits until it has gone. Once the parent's stop has begun it only waits, unless that is taken back (BEH-BR-121). */
  const dismiss = (r: Registration, by: "sub-scope" | "unmount", asked?: OperationContext): Effect.Effect<void> => Effect.gen(function* () {
    const stays = () => isInstalled(r) && fateOf(r).kind === "stays"
    /** It is gone; or the closing host is through with it, leaked as it may be; or it stays after all, as its parent's stop was taken back. */
    const isDecided = () => {
      if (!isInstalled(r)) return true
      switch (fateOf(r).kind) {
        case "host-closes": return !isBusy(r.status)
        case "stays": return true
        case "removed": case "parent-ends": return false
      }
    }
    const parent = r.parent!, { mounted } = parent, from: Origin = asked ? { correlationId: yield* correlation, recordId: audit && (yield* options.nextId) } : mounted
    yield* following(from)(locked(Effect.suspend(() => stays() ? apply(() => Effect.sync(() => {
      const { status } = r, drive = alone(from)
      if (asked) {
        const { actor: { display, id, kind }, reason } = asked
        note("unmount-requested", r, { ...from, recordId: mounted.recordId }, { requestedBy: { actor: { id, kind, ...only("display", display) }, ...only("reason", reason) } }, from.recordId)
      }
      parent.bond = { state: "leaving", by, drive }
      const waitFor = (running: Activation) => { launch.push(untilClosing(awaitDependent(r, running, drive))) }
      switch (status.state) {
        case "waiting": case "disabled": return drop(r, from)
        case "active": return beginStop(r, status, drive, true, { trigger: "system" })
        // A build is left to end, and a stop that somebody else began too.
        case "starting": return status.phase === "queued" ? drop(r, from) : waitFor(status.running)
        case "stopping": return waitFor(status.running)
        // `cleanAgain` drops it when it is through.
        case "failed": return status.phase === "cleaning" ? undefined : drop(r, from)
      }
    })) : Effect.void)))
    // A removal waits for no place, so neither does what follows it.
    yield* lendPlace(parent)(Stream.runDrain(Stream.takeUntil(changes, isDecided)))
    if (stays()) yield* dismiss(r, by, asked)
  })

  // ---- operations (behaviours 07 and 08)
  const conflict = (r: Registration, pending: Conflict["pending"]) => new Conflict({ ...nameOf(r), pending })
  const unfit = (r: Registration, { def, fallback }: Change) => {
    const check = (def: Plugin.Any | undefined) => def && checkAgain(registry, r, def, r.status.state === "disabled")
    const cause = check(def) ?? (fallback && fallback.id !== r.def.id ? new InvalidDefinition({ id: fallback.id, reason: `the definition to roll back to is not one of ${r.def.id}` }) : check(fallback))
    return cause && new ReplaceError({ ...nameOf(r), cause })
  }
  const configure = (r: Registration, config: Change["config"]) => {
    if (config?.override) r.override = config.override
    else delete r.override
  }
  /** It goes whatever is asked of it, as its parent ends or removes it: its parked stop can only go on. */
  const isParkedForGood = (r: Registration) => isParked(r.status) && isGoing(fateOf(r))
  const isUnbuilt = (status: Status) => status.state === "waiting" || isQueued(status)
  /** To `starting` when all it requires is there, else to `waiting` (BEH-BR-057). */
  const land = (r: Registration, trigger: StateChange["trigger"]) => {
    // A build that failed and was discarded ends its start; what follows is another one.
    if (isUnderway(r.status)) move(r, { state: "waiting" }, { trigger })
    if (missing(registry, r.realm, r.def).length > 0) { if (r.status.state !== "waiting") move(r, { state: "waiting" }, { trigger }) }
    else if (r.status.state !== "starting") move(r, queued(), { trigger })
  }
  /** What an operation comes to once nothing of the plugin runs (BEH-BR-071): a refusal, a change to make, or nothing to do. */
  const decide = (r: Registration, operation: Operation | Start, { config, def, fallback }: Change, trigger: StateChange["trigger"]): Conflict | InstallError | (() => void) | undefined => {
    const { status } = r, disabled = status.state === "disabled"
    if (operation === "remove") return () => forget(r)
    if (leakOf(r)) return conflict(r, "cleanup-failure")
    if (operation === "disable") return disabled ? undefined : () => move(r, { state: "disabled" }, { trigger })
    if (operation === "enable") return disabled ? checkAgain(registry, r, r.def, false) ?? (() => land(r, trigger)) : undefined
    if (operation !== "replace") {
      if (disabled) return operation === "reconfigure" ? () => configure(r, config) : conflict(r, "disabled")
      if (operation === "retry" && status.state !== "failed") return undefined
      // Nothing was built yet: the start to come is already a fresh one.
      const start = isUnbuilt(status) ? undefined : () => land(r, trigger)
      return config ? () => { configure(r, config); start?.() } : start
    }
    return () => {
      if (fallback) r.fallback = { def: fallback, override: fallback === r.def ? r.override : undefined }
      else delete r.fallback
      r.def = def!
      r.discardedFailures = 0
      configure(r, config)
      if (!disabled) land(r, trigger)
    }
  }

  /** Runs what failed in a cleanup again, in a fiber of the host. */
  const cleanAgain = (r: Registration, leaks: ReadonlyArray<Leak>, over: Deferred.Deferred<void>, outcome: Deferred.Deferred<void, OperationError>) => rescued(cleanOnce(r, leaks, over, outcome), Effect.suspend(() => {
    // Which of them have run again is not known, so none is kept to be tried once more.
    if (r.status.state === "failed" && r.status.phase === "cleaning" && r.status.over === over) r.status = remainsOf(undefined, [{ message: HOST_DIED }, ...leaks.map(({ message }) => ({ message }))]) as Leaked
    const leak = leakOf(r)
    return Effect.ensuring(onItsOwn(transact(() => Effect.void)), Effect.andThen(Deferred.succeed(over, undefined), Deferred.done(outcome, leak ? Exit.fail(leak) : isClosing() ? Exit.fail(new HostClosed()) : Exit.void)))
  }))
  const cleanOnce = (r: Registration, leaks: ReadonlyArray<Leak>, over: Deferred.Deferred<void>, outcome: Deferred.Deferred<void, OperationError>) => Effect.gen(function* () {
    const left = yield* partOfChange(r)(closeAgain(r, leaks, options.closeTimeout))
    const remains = remainsOf(undefined, left)
    const exit = yield* transact((): Effect.Effect<Exit.Exit<void, OperationError>> => {
      const answer = isClosing() ? Exit.fail(new HostClosed()) : hasLeaked(remains) ? Exit.fail(cleanupError(r, remains.failure)) : Exit.void
      if (hasLeaked(remains)) r.status = remains
      else if (isClosing()) {
        stopped.push(nameOf(r))
        unregister(r)
      }
      else move(r, { state: "disabled" }, { trigger: "operator" })
      const fate = fateOf(r)
      if (isGoing(fate)) drop(r, fate.drive.origin)
      return Effect.succeed(answer)
    })
    yield* Deferred.succeed(over, undefined)
    yield* Deferred.done(outcome, exit)
  })

  /** What a stop does with an operation that it finds in flight (BEH-BR-072). */
  const meets = (operation: Operation, config: Change["config"], pending: Flight): "joins" | "overtakes" | "is refused" => {
    if (OVERTAKES[operation].includes(pending.operation)) return "overtakes"
    if (operation === "reconfigure" && pending.operation === "reconfigure") return Equal.equals(config?.override?.raw, pending.config?.override?.raw) ? "joins" : "overtakes"
    return operation === pending.operation || (isRestart(operation) && isRestart(pending.operation)) ? "joins" : "is refused"
  }
  const isStop = (operation: Asking["operation"]): operation is Operation => operation !== "enable" && operation !== "retry" && operation !== "retryCleanup"
  /** One call of an operation while it is being decided, which can take several rounds: each wait begins another one. */
  interface Asking {
    readonly call: Call
    readonly operation: Operation | Start | "retryCleanup"
    readonly change: Change
    readonly limits: Required<Pick<RemoveOptions, "drain" | "force">>
    readonly by: "operator" | "system"
    /** The plugin whose build or finalizer makes the call. */
    readonly step: Option.Option<PluginId>
    readonly waitsForCaller: (r: Registration) => boolean
    readonly outcome: Deferred.Deferred<void, OperationError>
    /** Whose stop, begun by the host, or whose cleanup it has waited for. */
    awaited: Registration | undefined
    /** The configuration as it was read last. */
    read: Call["read"]
    /** Held while it reads that: later calls on the plugin wait for it. */
    turn: { readonly r: Registration; readonly done: Deferred.Deferred<void> } | undefined
  }
  /** Yields what is left to wait for once the operation is recorded: from there on it no longer depends on the caller. */
  type Decided = Effect.Effect<Effect.Effect<void, OperationError>, OperationError>
  /** Only under `lock`, or once the call has nothing left to decide: whoever waits for the turn comes after it. */
  const endTurn = (asking: Asking) => {
    if (!asking.turn) return
    delete asking.turn.r.configuring
    Deferred.doneUnsafe(asking.turn.done, Exit.void)
    asking.turn = undefined
  }
  /** Nothing of that name is installed. A child that this call has waited for went with its parent, which is what a removal wanted. */
  const notThere = ({ awaited, call, operation }: Asking, asked: PluginId): Decided => {
    if (operation !== "remove" || !awaited?.parent) return Effect.fail(new UnknownPlugin(asked))
    const leak = leakOf(awaited)
    call.special = { as: "noop" }
    return leak ? Effect.fail(leak) : Effect.succeed(Effect.void)
  }
  /** What is refused whatever the plugin does just now. */
  const refusalOf = ({ change, operation, step }: Asking, r: Registration): OperationError | undefined => {
    if (operation !== "remove" && isParkedForGood(r)) return conflict(r, "remove")
    const refused = unfit(r, change)
    if (refused) return refused
    // It waits for a build, which may need the place that the build around this call takes.
    return change.fallback && Option.isSome(step) ? new WouldDeadlock(step.value) : undefined
  }
  /** Reads the configuration, once for each definition, and applies it if nothing has to stop for that. Nothing when the plugin has to start afresh. */
  const reconfigured = (asking: Asking, r: Registration, config: NonNullable<Change["config"]>, again: Effect.Effect<void, OperationError>): Decided | undefined => {
    const { by, call, change, read } = asking, { status } = r
    if (read?.def !== r.def) {
      if (config.change?.fingerprints) return Effect.fail(new ConfigFingerprintUnavailable({ operation: "reconfigure", message: "configuration fingerprints unavailable: definition changed" }))
      const { def } = r, done = Deferred.makeUnsafe<void>()
      asking.turn = { r, done }
      r.configuring = done
      return Effect.succeed(Effect.flatMap(call.waits(tryConfig(nameOf(r), def, config.override, options)), (result) => { asking.read = { def, result }; return again }))
    }
    const { result } = read
    if (Exit.isFailure(result)) {
      const message = Option.getOrThrow(Exit.findErrorOption(result))
      drafts.push({ type: "config-rejected", ...about(r), message })
      return Effect.andThen(publish, Effect.fail(new ConfigInvalid({ ...nameOf(r), message })))
    }
    // Nothing that a snapshot shows changes.
    const quietly = decide(r, "reconfigure", change, by)
    if (typeof quietly === "function" && (isUnbuilt(status) || status.state === "disabled")) return Effect.sync(() => { quietly(); return Effect.void })
    if (status.state !== "active") return undefined
    const current = status.running.config!, paths = changedFields(SubscriptionRef.getUnsafe(current), result.value)
    if (!paths?.every((name) => r.def.volatile?.includes(name))) return undefined
    return Effect.gen(function* () {
      if (paths.length === 0 && Equal.equals(r.override?.raw, config.override?.raw)) call.special = { as: "noop" }
      configure(r, config)
      if (paths.length > 0) {
        yield* SubscriptionRef.set(current, result.value)
        drafts.push({ type: "config-updated", ...about(r), paths })
        yield* publish
      }
      return Effect.void
    })
  }
  /** What the plugin does just now that keeps the operation from being carried out, and that no wait would change. */
  const obstacleTo = ({ operation, waitsForCaller }: Asking, r: Registration): Conflict | WouldDeadlock | undefined => {
    const { pending, status } = r, stops = isStop(operation)
    if (!stops && pending) return conflict(r, pending.operation)
    if (!stops && isParked(status)) return conflict(r, "dependency-loss")
    // One that stops nothing waits only for a step that already runs.
    return (stops || isCleaning(status) || status.state === "stopping") && waitsForCaller(r) ? new WouldDeadlock(nameOf(r)) : undefined
  }
  /** What has to end before the operation can be decided: a cleanup that runs again, or a stop that the host began, which is not redirected (BEH-BR-073). */
  const endsFirst = (r: Registration): Effect.Effect<void> | undefined => {
    const { pending, status } = r
    if (status.state === "stopping" && !isParked(status) && !pending) return stepOf(r, status.running)
    return isCleaning(status) ? untilAtRest(r) : undefined
  }
  const cleanupRetried = ({ outcome }: Asking, r: Registration): Decided => {
    const { status } = r
    if (status.state !== "failed" || status.phase !== "leaked") return Effect.fail(conflict(r, "not-cleanup-failed"))
    const cleaned = Deferred.makeUnsafe<void>()
    r.status = { state: "failed", phase: "cleaning", failure: status.failure, over: cleaned }
    return Effect.as(Effect.forkDetach(cleanAgain(r, status.leaks, cleaned, outcome)), Deferred.await(outcome))
  }
  /** Whatever follows the operation is the host's to finish, like the operation itself. */
  const accepted = ({ call, change: { def, fallback }, limits }: Asking, r: Registration, then: Effect.Effect<void, OperationError>): Decided =>
    fallback && def ? Effect.map(Effect.forkDetach(Effect.andThen(then, guard(call, r, def, limits))), Fiber.join) : Effect.succeed(then)
  const carriedOut = (asking: Asking, r: Registration, write: () => void, then: Effect.Effect<void, OperationError>): Decided => Effect.andThen(apply(() => Effect.sync(write)), accepted(asking, r, then))
  /** Begins the stop that the operation needs, or shares or takes over the one under way. Nothing when there is nothing to stop. */
  const stopFor = (asking: Asking, r: Registration, operation: Operation): Decided | undefined => {
    const { call, change, limits: { drain, force }, outcome } = asking, { config } = change, { pending, status } = r
    const met = pending && meets(operation, config, pending)
    if (pending && met === "is refused") return Effect.fail(conflict(r, pending.operation))
    const joined = met === "joins" ? pending : undefined, brought = config ?? joined?.config
    const flight: Flight = { operation: joined?.operation ?? operation, call, origin: call.origin, target: r, ...change, ...(brought && { config: brought }), expiry: Effect.sleep(limitOf(drain)), force, outcome, over: Deferred.makeUnsafe(), settled: false }
    const ends = Deferred.await(outcome)
    if (isParked(status)) return carriedOut(asking, r, () => {
      if (pending) call.resumes = pending.origin.recordId
      if (brought) call.configChange = brought.change
      resume(r, status, { asked: "operator", flight })
    }, ends)
    if (joined) return Effect.sync(() => { call.special = { as: "joined", by: joined.origin }; if (config) joined.config = config; return Deferred.await(joined.outcome) })
    if (pending) return carriedOut(asking, r, () => { r.pending = flight; takeOver(pending, flight) }, ends)
    if (isUnderway(status)) return Effect.suspend(() => { r.pending = flight; return accepted(asking, r, ends) })
    if (status.state === "active") return carriedOut(asking, r, () => { r.pending = flight; beginStop(r, status, flight, false, { trigger: "operator" }) }, ends)
    return undefined
  }
  /** Nothing of the plugin runs: the operation is done with the change itself. */
  const atRest = (asking: Asking, r: Registration, operation: Operation | Start): Decided => {
    const next = decide(r, operation, asking.change, asking.by)
    if (typeof next === "function") return carriedOut(asking, r, next, Effect.void)
    if (next) return Effect.fail(next)
    asking.call.special = { as: "noop" }
    return Effect.succeed(Effect.void)
  }
  /**
   * `find` is asked again after every wait: by then the plugin may be gone, or be another installation. `E` is what the
   * tables of behaviour 08 leave possible for the operation, which the compiler cannot read from them.
   */
  const operate = <E extends OperationError>(call: Call, operation: Asking["operation"], find: () => Registration | undefined, asked: PluginId, { drain = options.drainTimeout, force = false }: RemoveOptions = {}, brings: Change = {}, by: Asking["by"] = "operator") => Effect.gen(function* () {
    const config = call.config ?? brings.config
    const asking: Asking = {
      call, operation, change: { ...brings, ...(config && { config }) }, limits: { drain, force }, by, step: yield* CurrentTransition, waitsForCaller: waitsFor(yield* heldHere),
      outcome: yield* Deferred.make<void, OperationError>(), awaited: undefined, read: call.read, turn: undefined
    }
    const attempt: Effect.Effect<void, OperationError> = Effect.flatten(locked(Effect.suspend((): Decided => {
      endTurn(asking)
      if (isClosing()) return Effect.fail(new HostClosed())
      const r = find()
      if (r === undefined) return notThere(asking, asked)
      if (call.approved && call.approved.def !== r.def) return Effect.fail(new OperationRejected({ operation, target: nameOf(r), reason: "definition-changed" }))
      if (r.configuring) return Option.exists(asking.step, (x) => Equal.equals(x, nameOf(r))) ? Effect.fail(new WouldDeadlock(nameOf(r))) : Effect.succeed(Effect.andThen(call.waits(Deferred.await(r.configuring)), attempt))
      const refused = refusalOf(asking, r)
      if (refused) return Effect.fail(refused)
      const inPlace = operation === "reconfigure" && config ? reconfigured(asking, r, config, attempt) : undefined
      if (inPlace) return inPlace
      const obstacle = obstacleTo(asking, r)
      if (obstacle) return Effect.fail(obstacle)
      const first = endsFirst(r)
      if (first) {
        asking.awaited = r
        return Effect.succeed(Effect.andThen(call.waits(first), attempt))
      }
      if (operation === "retryCleanup") return cleanupRetried(asking, r)
      const stopping = isStop(operation) ? stopFor(asking, r, operation) : undefined
      if (stopping) return stopping
      return atRest(asking, r, operation)
    })))
    yield* Effect.ensuring(attempt, Effect.sync(() => endTurn(asking)))
  }) as Effect.Effect<void, E>
  const fingerprinted = (query: FingerprintQuery, changes: ReturnType<typeof changesBetween>) => describeChange(fingerprinter, options.controls.fingerprintTimeout, query, changes)
  /** What a call can be refused for before its request is recorded (BEH-BR-188, step 4). All of it is asked again when the call is decided. */
  const checked = (find: () => Registration | undefined, asked: PluginId, change: Change): Effect.Effect<Found, OperationError> => Effect.gen(function* () {
    const r = find()
    if (r === undefined) return yield* new UnknownPlugin(asked)
    const { config } = change, refused = unfit(r, change)
    if (refused) return yield* refused
    if (!config) return {}
    const { override } = r, read = { def: r.def, result: yield* tryConfig(nameOf(r), r.def, config.override, options) }
    if (Exit.isFailure(read.result)) {
      const message = Option.getOrThrow(Exit.findErrorOption(read.result))
      yield* report(() => { drafts.push({ type: "config-rejected", ...about(r), message }) })
      return yield* new ConfigInvalid({ ...nameOf(r), message })
    }
    // A cleared one names what it had been stored for: what the source holds is nobody's change.
    let described: ConfigChange | undefined = override?.change && { paths: override.change.paths }
    if (config.override) {
      const current = runOf(r)?.config, now = current ? yield* SubscriptionRef.get(current) : Option.getOrUndefined(Exit.getSuccess(yield* tryConfig(nameOf(r), r.def, override, options)))
      described = yield* fingerprinted({ operation: "reconfigure", target: asked, form: "decoded" }, changesBetween(now ?? {}, read.result.value))
    }
    return { configChange: described, read, config: { change: described, override: config.override && { ...config.override, ...only("change", described) } } }
  })
  /** A build that waits for an operation gives its place back meanwhile: that may have to wait for another build (BEH-BR-124). */
  const lendingHere = <A, E>(wait: Effect.Effect<A, E>): Effect.Effect<A, E> => Effect.flatMap(Effect.zipWith(CurrentTransition, ActivePlugin, (step, owner) => Option.isSome(step) ? owner : Option.none()), Option.match({
    onNone: () => wait, onSome: (owner) => lendPlace(owner)(wait)
  }))
  const asked = <E extends OperationError>(ask: Ask, operation: Operation | Start | "retryCleanup", find: () => Registration | undefined, target: PluginId, options?: RemoveOptions, change: Change = {}) =>
    lendingHere(ask(operation, (call) => operate<E>(call, operation, find, target, options, change), { target, find, ...(change.def && { def: change.def }), check: checked(find, target, change) as Effect.Effect<Found, E> })) as Effect.Effect<void, E>
  const on = <E extends OperationError>(operation: Operation | Start | "retryCleanup", find: () => Registration | undefined, target: PluginId, options?: RemoveOptions, change?: Change) => asked<E>(byCaller(options), operation, find, target, options, change)
  const onRef = <E extends OperationError>(operation: Operation | Start | "retryCleanup", ref: PluginRef, options?: RemoveOptions, change?: Change) => on<E>(operation, () => find(parse(ref)), parse(ref), options, change)
  /** Where the plugin comes to rest with this definition: its failure, if it is one. Also ends when the plugin gets another one, or goes. */
  const restOf = (r: Registration, def: Plugin.Any): Effect.Effect<Failure | undefined> => changes.pipe(
    Stream.filter(() => !isInstalled(r) || r.def !== def || !(r.status.state === "starting" || r.status.state === "stopping")), Stream.runHead,
    Effect.map(() => isInstalled(r) && r.def === def && r.status.state === "failed" ? r.status.failure : undefined))
  /** Follows a `replace` that names a fallback: should `def` fail to start, that takes its place, once (BEH-BR-049). */
  const guard = ({ origin, who }: Call, r: Registration, def: Plugin.Any, limits: RemoveOptions): Effect.Effect<void, OperationError> => Effect.gen(function* () {
    const fallback = r.def === def ? r.fallback : undefined, failure = yield* restOf(r, def)
    const free = () => { if (r.fallback === fallback) delete r.fallback }
    if (isClosing()) return yield* new HostClosed()
    if (!failure || !fallback) return free()
    // Only while it is still this failure: what others have done to the plugin meanwhile stands.
    const target = nameOf(r), find = () => isInstalled(r) && r.def === def && r.status.state === "failed" ? r : undefined
    const step = (call: Call) => operate(call, "replace", find, target, limits, { def: fallback.def, config: { override: fallback.override } }, "system")
    // A change like any other, as the call that asked for it: else a `replace` that fails on purpose would bring in what no gate has seen.
    const back = yield* Effect.exit(Effect.andThen(
      who ? overseen("replace", who, { target, find: () => r, def: fallback.def, check: Effect.suspend(() => find() ? Effect.void : Effect.fail(new UnknownPlugin(target))) }, step, { as: "undo", of: origin }) : step({ origin, waits: identity }),
      restOf(r, fallback.def)))
    free()
    if (isClosing()) return yield* new HostClosed()
    /** Why the fallback does not run now; nothing when it does. */
    const problem = (): string | undefined => {
      if (Exit.isSuccess(back)) return back.value?.message
      const error = Exit.findErrorOption(back)
      if (Option.isNone(error)) return "defect"
      return error.value._tag === "UnknownPlugin" ? "another call changed the plugin first" : error.value._tag
    }
    const rollbackMessage = problem()
    return yield* new ReplaceRolledBack({ ...nameOf(r), phase: failure.phase, message: failure.message, ...(rollbackMessage === undefined ? { rollback: "restored" } : { rollback: "failed", rollbackMessage }) })
  })
  /** `r`, and all that stopped only because it did: they come back with it, each after its providers. */
  const returnsWith = (r: Registration, status: Stopping): ReadonlyMap<Registration, Stopping> => {
    const back = new Map([[r, status]])
    const isBack = (x: Registration) => x.status.state === "active" || back.has(x)
    // Grows as it goes: one that also uses another provider which stops is asked again when that one is back.
    for (const x of back.keys()) for (const { d, running } of dependentsOf(x)) {
      const { parent, pending, status } = d
      if (!isParked(status) || pending || parent?.bond.state === "leaving") continue
      const needs = [...Array.from(running.providers.values()).flatMap(({ owner }) => owner === "base" ? [] : [owner.registration]), ...(parent ? [parent.registration] : [])]
      if (needs.every(isBack)) back.set(d, status)
    }
    return back
  }
  /** Undoes a parked stop, of which nothing has closed yet. It decides and changes in one step, so it waits for nothing (BEH-BR-074). */
  const abort = (ref: PluginRef, options?: OperationOptions) => attributed("abort", options, ({ approved, origin }) => transact((): Effect.Effect<void, UnknownPlugin | Conflict | HostClosed | OperationRejected> => {
    if (isClosing()) return Effect.fail(new HostClosed())
    const r = find(parse(ref))
    if (r === undefined) return Effect.fail(new UnknownPlugin(parse(ref)))
    if (approved && approved.def !== r.def) return Effect.fail(new OperationRejected({ operation: "abort", target: nameOf(r), reason: "definition-changed" }))
    const { pending, status } = r
    if (isParkedForGood(r)) return Effect.fail(conflict(r, "remove"))
    if (!isParked(status) || !pending) return Effect.fail(conflict(r, pending?.operation ?? (status.state === "stopping" ? "dependency-loss" : "not-parked")))
    if (leavingProvider(r, status.running)) return Effect.fail(conflict(r, "provider-stopping"))
    const back = returnsWith(r, status)
    /** Neither it nor one that comes back with it may be left without a child that it had mounted. */
    const isBereft = (x: Registration, { childGone }: Stopping) => childGone || childrenOf(x).some((child) => child.status.state === "stopping" && child.status.phase === "closing")
    if (Array.from(back).some(([x, stopped]) => isBereft(x, stopped))) return Effect.fail(conflict(r, "child-removed"))
    for (const [x, stopped] of back) {
      if (x.pending) note("intent-ended", x, origin, endOf(x.pending))
      drafts.push({ type: "stop-aborted", ...about(x), ...(x.pending && { endsIntent: x.pending.operation }) })
      delete x.pending
      move(x, up(stopped.running, stopped.services), { trigger: "operator" })
    }
    return Effect.void
  }), { target: parse(ref), find: () => find(parse(ref)), check: Effect.suspend(() => find(parse(ref)) ? Effect.void : Effect.fail(new UnknownPlugin(parse(ref)))) })
  /** Builds that run are left to end, bounded by `buildTimeout`; everything without a scope is unregistered at once (BEH-BR-105). */
  const stopAll = (timeout: Duration.Input, origin: Origin) => Effect.gen(function* () {
    const passed = yield* stopwatch
    // One limit for the whole close, not one per stop; nobody is left to repeat a call, so it takes the leases back.
    const drive: Drive = { expiry: Effect.flatMap(passed, (spent) => Effect.sleep(Duration.subtract(Duration.fromInputUnsafe(timeout), spent))), force: true, over: Deferred.makeUnsafe(), origin, settled: false }
    const live = yield* transact(() => {
      life = { state: "closing", origin }
      Deferred.doneUnsafe(closeBegun, Exit.void)
      const live: Array<Effect.Effect<void>> = []
      for (const r of Array.from(plugins.values())) {
        const { pending, status } = r
        live.push(untilAtRest(r))
        if (status.state === "active") {
          move(r, { state: "stopping", running: status.running, services: status.services, phase: "draining", system: false, drive, childGone: false }, { trigger: "shutdown" })
          launch.push(stop(r, status.running, drive))
        } else if (status.state === "stopping") {
          // Ends what still waits under it, and with that its limit.
          settle(status.drive, Exit.fail(new HostClosed()))
          if (isParked(status)) resume(r, status, { asked: "shutdown", drive })
          else {
            r.status = { ...status, drive }
            if (status.phase !== "closing") launch.push(stop(r, status.running, drive))
          }
        } else if (isAtRest(status) && !leakOf(r)) unregister(r)
        if (pending) settle(pending, Exit.fail(new HostClosed()))
        delete r.pending
      }
      return Effect.succeed(live)
    })
    yield* Effect.all(live, { concurrency: "unbounded", discard: true })
    // One that was given up may have ended without a word: this tells of it, and that the host has closed.
    if (life.state !== "closed") yield* transact(() => Effect.void)
    if (audit) {
      const spent = yield* passed
      yield* Effect.timeoutOption(Effect.forEach([...reconciling.keys()], Deferred.await, { discard: true }), Duration.subtract(Duration.fromInputUnsafe(timeout), spent))
      for (const [over, call] of reconciling) {
        call.lost = true
        owing.delete(over)
        audit.degraded ??= "the host closed before a reconcile had ended"
        yield* Effect.logError(`Bridger: the outcome of the reconcile ${call.origin.correlationId} is lost: it had not ended when the host closed`)
      }
    }
    const report: CloseReport = {
      stopped,
      failed: [
        ...Array.from(overran, ([r, leases]) => ({ ...nameOf(r), cause: "drain" as const, message: `${leases} still in use after ${Duration.toMillis(options.drainTimeout)} ms` })),
        // Only a leak outlives the close.
        ...Array.from(plugins.values()).flatMap((r) => r.status.state === "failed" ? [{ ...nameOf(r), cause: "cleanup" as const, message: r.status.failure.message }] : [])
      ],
      forced: Array.from(forced, nameOf), durationMs: wholeMillis(yield* passed), auditDegraded: audit?.degraded !== undefined, ...(audit && { auditLastSeq: audit.lastWritten })
    }
    return report
  })
  let end: { readonly origin: Origin; readonly report: Deferred.Deferred<CloseReport>; readonly over: Deferred.Deferred<void> } | undefined
  /** Begins the one close of this host, or joins it. `over` follows `onClose`, which may itself ask for the report. */
  const shutdown = (call: Call, timeout: Duration.Input, unheard: boolean) => Effect.uninterruptible(Effect.suspend(() => {
    if (end) {
      call.special = { as: "joined", by: end.origin }
      return Effect.succeed(end)
    }
    const { origin } = call, { over, report } = end = { origin, report: Deferred.makeUnsafe<CloseReport>(), over: Deferred.makeUnsafe<void>() }
    return Effect.as(Effect.forkDetach(onItsOwn(Effect.gen(function* () {
      const result = yield* stopAll(timeout, origin)
      yield* Deferred.succeed(report, result)
      if (unheard) for (const { cause, id, message, realm } of result.failed) yield* Effect.logError(`Bridger: the host closed, but plugin ${id} did not ${cause === "drain" ? "drain in time" : "clean up"}: ${message}`).pipe(identified({ id, realm }))
      yield* Effect.catchCause(Effect.suspend(() => options.onClose(result)), (cause) => Effect.logError("Bridger: onClose failed", cause))
    }).pipe(Effect.onExit((exit) => Effect.andThen(Exit.isFailure(exit) ? Deferred.failCause(report, exit.cause) : Effect.void, Deferred.succeed(over, undefined)))))), end)
  }))

  // ---- the host's members
  const isInstalled = (r: Registration) => plugins.get(keyOf(nameOf(r))) === r
  const changes: Host["changes"] = Stream.suspend(() => SubscriptionRef.changes(feed)).pipe(Stream.takeUntil((s) => life.state === "closed" && s.revision === life.revision))

  /** Reports a plugin that still waits, uninterrupted, once `stallWarning` has passed. Ends with the host at the latest. */
  const watchForStall = (r: Registration, wait = r.status) => options.stallWarning === "never" ? Effect.void : report(() => {
    if (isInstalled(r) && r.status === wait) drafts.push({ type: "plugin-stalled", ...about(r), missingServiceIds: missing(registry, r.realm, r.def) })
  }).pipe(Effect.delay(options.stallWarning), Effect.forkIn(activationScopes), Effect.asVoid)

  const handleOf = (r: Registration): PluginHandle => {
    const plugin = nameOf(r)
    /** What there is to tell whoever waits for it. A group is up when all its members are, and fails with the first that does. */
    const outcomeOf = (r: Registration): "pending" | "up" | ActivationFailed | PluginRemoved => {
      if (!isInstalled(r)) return new PluginRemoved(nameOf(r))
      if (r.status.state === "failed") return new ActivationFailed({ ...nameOf(r), ...r.status.failure })
      if (r.status.state !== "active") return "pending"
      if (!r.def.group) return "up"
      const members = childrenOf(r).map(outcomeOf)
      return members.find((x) => typeof x !== "string") ?? (members.includes("pending") ? "pending" : "up")
    }
    // The last snapshot of a closing host settles every wait: by then a plugin is gone or has failed.
    const settled = changes.pipe(Stream.map(() => outcomeOf(r)), Stream.filter((x) => x !== "pending"), Stream.runHead, Effect.flatMap((end) => {
      const x = Option.getOrThrow(end)
      return x === "up" ? Effect.void : Effect.fail(x)
    }))
    return {
      plugin,
      state: Effect.sync(() => isInstalled(r) ? r.status.state : "uninstalled"),
      awaitActive: ({ timeout } = {}) => timeout === undefined ? settled
        : Effect.timeoutOrElse(settled, { duration: timeout, orElse: () => Effect.fail(new WaitTimeout({ ...plugin, timeout: Duration.toMillis(timeout) })) }),
      remove: (options) => on<RemoveError>("remove", () => isInstalled(r) ? r : undefined, plugin, options),
      restart: (options) => on<StopError>("restart", () => isInstalled(r) ? r : undefined, plugin, options)
    }
  }

  const parse = (ref: PluginRef): PluginId => typeof ref === "string" ? { id: ref, realm: DEFAULT } : ref
  const find = (name: PluginId) => plugins.get(keyOf(name))
  const inRealm = <A, E, R>(id: string, run: (realm: Realm) => Effect.Effect<A, E, R>): Effect.Effect<A, E | UnknownRealm, R> => Effect.suspend((): Effect.Effect<A, E | UnknownRealm, R> => {
    const realm = realms.get(id)
    return realm ? run(realm) : Effect.fail(new UnknownRealm({ id }))
  })

  /** Held leases do not count: the close takes them back in the end. */
  const mayClose = Effect.flatMap(CurrentTransition, (step) => Option.isSome(step) ? Effect.fail(new WouldDeadlock(step.value)) : Effect.void)

  /** `scope` is that of the `reconcile` that installs it. */
  const installs = (ask: Ask, def: Plugin.Any, { config, disabled = false, intercept = [], realm: into = DEFAULT }: InstallOptions = {}, scope?: string) => {
    // What is approved and recorded is what the build reads, whatever becomes of the caller's object.
    const raw = copied(config), list = [...intercept], target: PluginId = { id: def.id, realm: into }
    return ask("install", (call) => transact((): Effect.Effect<PluginHandle, InstallError | ConfigFingerprintUnavailable | HostClosed> => {
      if (isClosing()) return Effect.fail(new HostClosed())
      return inRealm(into, (realm) => {
        const error = checkInstall(registry, { realm }, def, disabled), override: Override | undefined = call.config?.override ?? (config === undefined ? undefined : { raw })
        if (error) return Effect.fail(error)
        return Effect.succeed(register({ def, realm, intercept: { source: "install", list }, ...only("scope", scope), discardedFailures: 0, ...(override && { override }), status: firstStatus(realm, def, disabled) }))
      })
    }), { target, find: () => find(target), def, check: inRealm(into, (realm): Effect.Effect<Found, InstallError | ConfigFingerprintUnavailable> => {
      const error = checkInstall(registry, { realm }, def, disabled)
      if (error) return Effect.fail(error)
      if (config === undefined) return Effect.succeed({})
      // Not decoded here, so these are the fields as they were given.
      return Effect.map(fingerprinted({ operation: "install", target, form: "raw" }, isPlain(raw) ? Object.entries(raw).map(([path, value]) => ({ path, value })) : []), (change) => ({ configChange: change, config: { change, override: { raw, change } } }))
    }) })
  }

  // ---- making the plugins match a list (behaviour 18)
  /** One list at a time: two would each act on what the other is changing. */
  const turn = yield* Semaphore.make(1)
  const LISTS = { install: "installed", replace: "replaced", reconfigure: "reconfigured", enable: "enabled", disable: "disabled", remove: "removed" } as const satisfies Record<Action["do"], keyof ReconcileReport>
  /** The operation that a caller would use for it. */
  const perform = (ask: Ask, { realm, target }: Step, action: Action, scope: string, pruning: RemoveOptions): Effect.Effect<unknown, OperationError> => {
    // By now somebody else may have installed another one under that name, which is not the list's to change.
    const own = () => { const r = find(target); return r?.scope === scope ? r : undefined }
    switch (action.do) {
      case "install": return installs(ask, action.def, { config: action.config, disabled: action.disabled, realm: realm.id }, scope)
      case "replace": return asked(ask, "replace", own, target, {}, { def: action.def })
      case "reconfigure": return asked(ask, "reconfigure", own, target, {}, { config: { override: action.config === undefined ? undefined : { raw: action.config } } })
      case "disable": case "enable": return asked(ask, action.do, own, target)
      case "remove": return asked(ask, "remove", own, target, pruning)
    }
  }
  const carryOut = (list: Call, { rejected, steps, unchanged }: Diff, scope: string, pruning: RemoveOptions) => Effect.gen(function* () {
    const report: { readonly [K in keyof ReconcileReport]: Array<ReconcileReport[K][number]> } = { installed: [], replaced: [], reconfigured: [], enabled: [], disabled: [], removed: [], unchanged: [...unchanged], rejected: [...rejected] }
    const ask = partOf(list)
    /** Nothing more may be changed: the host closes, or can no longer record it. */
    const mayGoOn = Effect.suspend((): Effect.Effect<void, HostClosed | AuditUnavailable> => isClosing() ? Effect.fail(new HostClosed()) : audit?.degraded !== undefined ? Effect.fail(new AuditUnavailable({ operation: "reconcile", message: `records may be missing from the audit trail: ${audit.degraded}` })) : Effect.void)
    for (const step of steps) for (const action of step.actions) {
      yield* mayGoOn
      const exit = yield* Effect.exit(perform(ask, step, action, scope, pruning))
      if (Exit.isSuccess(exit)) { report[LISTS[action.do]].push(step.target); continue }
      const error = Exit.findErrorOption(exit)
      if (Option.isNone(error)) return yield* Effect.failCause(exit.cause as Cause.Cause<never>)
      const { value: reason } = error
      if (reason._tag === "HostClosed" || reason._tag === "AuditUnavailable") return yield* reason
      report.rejected.push({ ...step.target, reason: (reason._tag === "ReplaceError" ? reason.cause : reason) as EntryError })
      break
    }
    yield* mayGoOn
    if (list.children === 0) list.special = { as: "noop" }
    return report
  })
  const reconcile: Host["reconcile"] = (given, { prune = true, pruneDrain, pruneForce, scope = "default", ...options } = {}) => {
    const desired = given.map((entry) => ({ ...entry, config: copied(entry.config) })), pruning: RemoveOptions = { ...only("drain", pruneDrain), ...only("force", pruneForce) }
    const now = () => diff(registry, desired, scope, prune), operations = ({ steps }: Diff) => steps.flatMap(({ actions }) => actions.map((x) => x.do))
    return lendingHere(attributed("reconcile", options, (list) => Effect.acquireUseRelease(list.waits(Semaphore.take(turn, 1)), () => Effect.gen(function* () {
      if (isClosing()) return yield* new HostClosed()
      const found = yield* locked(Effect.sync(now)), lacking = lacksReason(attribution, list.who?.reason, () => operations(found))
      if (lacking) return yield* lacking
      return yield* carryOut(list, found, scope, pruning)
    }), () => Semaphore.release(turn, 1)), { alsoFor: () => operations(now()) })) as Effect.Effect<ReconcileReport, ReconcileError> // no gate is asked about the list itself
  }

  const host: Host = {
    install: (def, options) => installs(byCaller(options), def, options),
    reconcile,
    defineRealm: (id, given, asked) => {
      const realm = realmOf(id, given)
      const check = Effect.suspend((): Effect.Effect<void, InvalidRealm | DuplicateRealm> => {
        const owned = [HOST_SERVICE, Events.key].find((serviceId) => realm.isolated.has(serviceId))
        if (owned !== undefined) return Effect.fail(new InvalidRealm({ id, reason: `${owned} belongs to the host: every realm shares it` }))
        return realms.has(id) ? Effect.fail(new DuplicateRealm({ id })) : Effect.void
      })
      return attributed("defineRealm", asked, () => transact((): Effect.Effect<void, InvalidRealm | DuplicateRealm | HostClosed> =>
        isClosing() ? Effect.fail(new HostClosed()) : Effect.andThen(check, Effect.sync(() => { realms.set(id, realm) }))), { target: { id, realm: id }, check })
    },
    remove: (ref, options) => onRef("remove", ref, options),
    replace: (def, { onFailure = "stay-failed", realm = DEFAULT, ...options } = {}) =>
      on<StopError | ReplaceError | ReplaceRolledBack>("replace", () => find({ id: def.id, realm }), { id: def.id, realm }, options, { def, ...(onFailure !== "stay-failed" && { fallback: onFailure.rollback }) }),
    reconfigure: (ref, config, options) => onRef("reconfigure", ref, options, { config: { override: config === undefined ? undefined : { raw: copied(config) } } }),
    restart: (ref, options) => onRef("restart", ref, options),
    disable: (ref, options) => onRef("disable", ref, options),
    enable: (ref, options) => onRef("enable", ref, options),
    retry: (ref, options) => onRef("retry", ref, options),
    abort,
    retryCleanup: (ref, options) => onRef("retryCleanup", ref, options),
    use: (key, run, options) => inRealm(options?.realm ?? DEFAULT, (realm) => leasesIn(realm).useAll([key], ([service]) => run(service), options)),
    useAll: (keys, run, options) => inRealm(options?.realm ?? DEFAULT, (realm) => leasesIn(realm).useAll(keys, run, options)),
    lease: (keys, options) => inRealm(options?.realm ?? DEFAULT, (realm) => leasesIn(realm).lease(keys)),
    snapshot: Effect.suspend(() => SubscriptionRef.get(feed)),
    changes,
    // `closed` is the newest event and so never dropped: whoever subscribes, however late, reaches it.
    events: Stream.fromPubSub(pubsub).pipe(Stream.takeUntil((event) => event.type === "closed")),
    shutdown: ({ timeout = options.shutdownTimeout, ...asked } = {}) => Effect.suspend(() => end && Deferred.isDoneUnsafe(end.report) ? Deferred.await(end.report) : attributed("shutdown", asked, (call) => Effect.andThen(mayClose, Effect.flatMap(shutdown(call, timeout, false), ({ report }) => Deferred.await(report))), { check: mayClose }) as ReturnType<Host["shutdown"]>),
    acknowledgeAuditDegraded: (options) => attributed("acknowledgeAuditDegraded", options, (call) => locked(Effect.suspend(() => {
      if (isClosing()) return Effect.fail(new HostClosed())
      // Its request is written, and so is every record before it.
      if (audit?.degraded !== undefined) return apply(() => Effect.sync(() => { audit.degraded = undefined }))
      call.special = { as: "noop" }
      return Effect.void
    }))),
    controls: Effect.sync(() => ({ ...options.controls, ...(audit && { auditPosition: { lastWritten: audit.lastWritten, lastNumbered: audit.lastNumbered } }) })),
    // Between two changes, so that the state and the revision belong together.
    inspect: (ref) => Semaphore.withPermit(lock, Effect.suspend((): Effect.Effect<PluginInspection, UnknownPlugin | HostClosed> => {
      if (isClosing()) return Effect.fail(new HostClosed())
      const plugin = parse(ref), r = find(plugin)
      if (r === undefined) return Effect.fail(new UnknownPlugin(plugin))
      const { status } = r, running = runOf(r), used = new Set([...r.def.requires, ...r.def.optional ?? []].map(({ key }) => key))
      return Effect.succeed({ ...plugin, revision, state: status.state, ...declared(r.def), leases: running?.leases.size ?? 0,
        parked: isParked(status), background: running?.background.map(({ name, policy, restarts, state }) => ({ name, policy, restarts, running: state === "running" })) ?? [],
        interceptions: interceptionsOf(r).flatMap(({ interception: { id, key: { key } }, source }) => used.has(key) ? [{ key, source, ...(id !== undefined && { id }) }] : []),
        children: childrenOf(r).map(nameOf), whenAvailable: running?.reactive.map((x) => ({ ...x })) ?? [],
        listeners: Array.from(running?.listeners ?? [], ({ dropped, event, id, priority }) => ({ event, id, priority, dropped })), ...(r.pending && { pending: { operation: r.pending.operation, correlationId: r.pending.origin.correlationId } }), ...(r.lastBuildMs !== undefined && { lastBuildMs: r.lastBuildMs }) })
    })),
    awaitIdle: ({ timeout } = {}) => Effect.gen(function* () {
      const [waiting] = [...Option.toArray(yield* CurrentTransition), ...(yield* HeldPlugins)]
      if (waiting) return yield* new WouldDeadlock(waiting)
      if (isClosing()) return yield* new HostClosed()
      const idle = changes.pipe(Stream.filter((s) => !s.plugins.some(isMoving)), Stream.runHead,
        Effect.flatMap((s) => isClosing() || Option.isNone(s) ? Effect.fail(new HostClosed()) : Effect.succeed(s.value)))
      return yield* timeout === undefined ? idle
        : Effect.timeoutOrElse(idle, { duration: timeout, orElse: () => Effect.flatMap(SubscriptionRef.get(feed), (snapshot) => Effect.fail(new IdleTimeout({ snapshot }))) })
    })
  }

  // Closed after the plugins have stopped, as a scope closes last in, first out; like theirs, its cleanup may not hold up the host for ever.
  const busScope = yield* Scope.make()
  yield* Effect.addFinalizer(() => Effect.flatMap(Effect.forkDetach(Scope.close(busScope, Exit.void)), (closing) => awaitWithin(closing, options.closeTimeout)))
  const bus = makeBus({ ...options, scope: busScope, tell: (event) => report(() => { drafts.push({ ...event, seq: ++seq }) }) })
  const registry: Registry = { base: Context.add(options.base(host), Events, bus), realms, plugins }
  const leasesIn = makeLeases(registry, isClosing, () => telemetry.time("hold"), (serviceId, plugin) => report(() => { drafts.push({ type: "lease-timeout", seq: ++seq, ...(plugin && { plugin }), serviceId }) }))
  const feed = yield* SubscriptionRef.make(hostSnapshot())
  // Forked before the shutdown finalizer is added: scopes close last-in first-out, so every plugin has stopped before this closes.
  const activationScopes = yield* Scope.fork(yield* Effect.scope, "sequential")
  yield* Effect.addFinalizer(() => Effect.suspend(() => {
    const close = (call: Call) => Effect.flatMap(shutdown(call, options.shutdownTimeout, true), ({ report }) => Deferred.await(report))
    const begun = end && Deferred.isDoneUnsafe(end.report) ? Effect.void : correlated(undefined, options.nextId)(audit ? Effect.orDie(overseen("shutdown", { actor: Actor.system, annotations: undefined, correlationId: undefined, reason: undefined }, {}, close)) : Effect.flatMap(origin, (origin) => close({ origin, waits: identity })))
    // The outcome of a shutdown that somebody else asked for may still be on its way: after this the writer takes no more.
    return Effect.andThen(begun, Effect.andThen(Effect.suspend(() => Deferred.await(end!.over)), Effect.suspend(() => settledUp())))
  }))
  // The snapshot after the last would have to be another.
  if (audit) audit.changed = onItsOwn(locked(Effect.suspend(() => life.state === "closed" || (shownDegraded === (audit.degraded !== undefined) && shownDropped === audit.dropped) ? Effect.void : apply(() => Effect.void))))
  return host
})
