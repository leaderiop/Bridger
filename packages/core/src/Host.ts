// The host: the only place that changes a plugin's state (references/core behaviours 03 to 06 and 08, 13 for events and `inspect`, and 12 for the close of its scope).
import { Cause, Clock, Deferred, Duration, Effect, Equal, Exit, Fiber, HashSet, Option, Scope, Semaphore, Stream, SubscriptionRef, Context } from "effect"
import { type AuditUnavailable, CleanupError, ConfigFingerprintUnavailable, ConfigInvalid, Conflict, DrainTimeout, DuplicateRealm, HostClosed, IdleTimeout, InvalidDefinition, OperationRejected, ReplaceError, ReplaceRolledBack, Superseded, UnknownPlugin, UnknownRealm, WaitTimeout, WouldDeadlock, type InstallError, InvalidRealm, type LeaseRevoked, type LeaseTimeout, type OperationError, type Refusal, type RemoveError, type ServiceUnavailable, type StopError } from "./Errors.js"
import type { HostControls } from "./Controls.js"
import { Events, makeBus } from "./EventBus.js"
import type { HostEvent } from "./Events.js"
import type { ChildHandle, InstallOptions, PluginHandle, RemoveOptions } from "./Handle.js"
import { HeldPlugins, makeLeases, noLeases, revoke, type UseOptions } from "./Lease.js"
import { Actor, correlated, correlation, following, origin, type AttributionPolicy, type OperationContext, type OperationOptions, type Origin } from "./Attribution.js"
import { describeChange, type ConfigFingerprinter, type FingerprintQuery } from "./ConfigFingerprinter.js"
import { copied } from "./internal/copied.js"
import { limitOf } from "./internal/duration.js"
import { checkDefinition } from "./internal/definition.js"
import type { AuditRecord, ConfigChange, SystemTransition } from "./Audit.js"
import { trailOf, type AuditWriter, type RecordDraft } from "./AuditWriter.js"
import { only } from "./internal/only.js"
import { failingAs } from "./internal/operationErrors.js"
import { present } from "./internal/present.js"
import { servicesOf } from "./internal/servicesOf.js"
import { onItsOwn, rescued } from "./internal/rescued.js"
import type { OperationGate } from "./OperationGate.js"
import { done, makeOversight, versionOf, type Ask, type Call, type Found, type ListCall } from "./Oversight.js"
import { isStop, verdictAfter, verdictOn, verdictOnAbort, type Asked, type AtRest, type Verdict } from "./Legality.js"
import { awaitWithin, build, type BuildFailure, changedFields, changesBetween, close, closeAgain, keeping, leakedWith, partOfChange, remainsOf, tryConfig, type Remains, type ConfigSource } from "./Lifecycle.js"
import { CurrentTransition } from "./CodeContext.js"
import type { DesiredPlugin } from "./Desired.js"
import { inspectionOf, outcomeOf, reasonOf, snapshotOf } from "./Observation.js"
import { makePlaces } from "./Places.js"
import type * as Plugin from "./Plugin.js"
import { makeRuntime, watchHealth } from "./PluginRuntime.js"
import { DEFAULT, defaultRealm, HOST_SERVICE, keyOf, realmOf, type Realm, type RealmOptions } from "./Realm.js"
import { diff, type Action, type Diff, type ReconcileError, type ReconcileOptions, type ReconcileReport, type Step } from "./Reconcile.js"
import { ActivePlugin, become, buildOf, cleanupError, configOf, driveOf, isAtRest, isBuilding, isBusy, isCleaning, isOver, isParked, isQueued, isSameConfig, isUnderway, isUp, leakOf, nameOf, runConfigOf, runOf, untilAtRest, type Activation, type Active, type Building, type Built, type Drive, type Flight, type Leak, type Leaked, type Outcome, type Override, type Own, type Owner, type Registration, type Replacing, type Request, type Status, type Stopping } from "./Registration.js"
import { availableIn, checkAgain, checkInstall, childrenOf, dependentsOf, fateOf, find, isClosing, isGoing, isInstalled, isRequiredBy, leavingProvider, missing, resolve, waitsFor, type Fate, type Life, type Registry } from "./Resolver.js"
import { makeRevisions, type Draft, type Revisions, type UnderLock, type Writer } from "./Revisions.js"
import { identified, makeTelemetry, traced } from "./Telemetry.js"
import type { CloseReport, Failure, Health, HostSnapshot, PluginFailure, PluginId, PluginInspection, PluginRef, PluginSnapshot } from "./Snapshot.js"

/** `Raw` is the encoded form of the new definition's configuration. */
export interface ReplaceOptions<Raw = unknown> extends RemoveOptions {
  /** The plugin's own configuration from now on, decoded before anything stops. Without it the host's source counts: what the old definition had is dropped. */
  readonly config?: Raw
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

/**
 * What can be done with the plugins and services of one realm. `Ref` names a plugin; `E` is how a call fails when there is no
 * such realm. The other members of BEH-BR-013 arrive with the behaviours that specify them.
 */
export interface RealmOperations<Ref, E> {
  /**
   * Registers the plugin and returns; it does not wait for the build. Providers may be installed in any order: a plugin
   * starts by itself once all it requires is active. A plugin that cannot start is a state, not an error of this call.
   */
  readonly install: <Raw>(plugin: Plugin.Configured<Raw>, options?: InstallOptions<NoInfer<Raw>>) => Effect.Effect<PluginHandle, Exclude<InstallError, UnknownRealm> | E | ConfigFingerprintUnavailable | HostClosed | Refusal>
  /**
   * Stops the plugin, after every plugin that uses it, and forgets it. Those others stay installed and wait for another
   * provider. New calls are refused at once; running ones may finish. Interrupting the caller does not stop the removal.
   * A plugin whose cleanup had failed is only forgotten: the call acknowledges the leak, `retryCleanup` may still close it.
   * Removal does not unload code.
   */
  readonly remove: (ref: Ref, options?: RemoveOptions) => Effect.Effect<void, RemoveError>
  /**
   * Stops the plugin with this id as `remove` does, puts the new definition in its place and lets it start; it does not wait
   * for the new build. The definition is checked before anything stops. Should it fail to build, the plugin is `failed`: the
   * old one does not come back by itself, unless `onFailure` names it: then the call waits for the build, and fails with
   * `ReplaceRolledBack` after a failed one. The plugin has the `config` given here, or none of its own; a rollback to the very
   * definition that it had brings back what it was configured with. A disabled plugin stays disabled.
   */
  readonly replace: <Raw>(plugin: Plugin.Configured<Raw>, options?: ReplaceOptions<NoInfer<Raw>>) => Effect.Effect<void, StopError | ReplaceError | ReplaceRolledBack | ConfigInvalid | ConfigFingerprintUnavailable>
  /**
   * Gives the plugin a `config` of its own, in the encoded form, or returns it to the host's "source". It is
   * decoded before anything stops. A change in `volatile` fields alone reaches the running plugin through `Plugin.Config`;
   * any other restarts it, under the host's `drainTimeout`. After a `DrainTimeout` the change waits with the plugin: a
   * `restart` with a longer `drain` completes it, `abort` drops it. A plugin that failed starts again; one that is disabled
   * or waits gets the value when it next starts.
   */
  readonly reconfigure: (ref: Ref, to: { readonly config: unknown } | "source", options?: OperationOptions) => Effect.Effect<void, StopError | ConfigInvalid | ConfigFingerprintUnavailable>
  /** Stops the plugin as `remove` does and starts it afresh, or starts one that failed. It does not wait for the build. */
  readonly restart: (ref: Ref, options?: RemoveOptions) => Effect.Effect<void, StopError>
  /** Stops the plugin as `remove` does but keeps it, with its `config`. Until `enable`, others may provide its services. */
  readonly disable: (ref: Ref, options?: RemoveOptions) => Effect.Effect<void, StopError>
  /** Lets a disabled plugin start again, once `install` would accept it now. Does nothing to any other, not even one that failed. */
  readonly enable: (ref: Ref, options?: OperationOptions) => Effect.Effect<void, Refusal | UnknownPlugin | Conflict | Exclude<InstallError, UnknownRealm> | WouldDeadlock | HostClosed>
  /** Lets a plugin that failed start again. Does nothing to one that did not fail; never happens by itself. It does not wait for the build. */
  readonly retry: (ref: Ref, options?: OperationOptions) => Effect.Effect<void, Refusal | UnknownPlugin | Conflict | WouldDeadlock | HostClosed>
  /**
   * Takes back an operation that failed with `DrainTimeout`: the plugin, and the dependents it had begun to stop, run on as
   * they were, with their leases. Dependents that had stopped already start again. It never waits.
   */
  readonly abort: (ref: Ref, options?: OperationOptions) => Effect.Effect<void, Refusal | UnknownPlugin | Conflict | HostClosed>
  /**
   * For a plugin whose cleanup failed, once the cause is fixed: runs the finalizers that failed a second time, so they must
   * allow that. When none is left the plugin is `disabled`; otherwise the call fails with those that are. It cannot reach
   * what still runs, nor what a finalizer closes in a scope of its own (`Scope.make`, `Layer.fresh`): check the resource itself.
   */
  readonly retryCleanup: (ref: Ref, options?: OperationOptions) => Effect.Effect<void, Refusal | UnknownPlugin | Conflict | CleanupError | WouldDeadlock | HostClosed>
  /** Runs the callback with the service of an active plugin, or of the application, which stays open until the callback has ended. */
  readonly use: <I, S, A, F, R>(key: Context.Key<I, S>, run: (service: S) => Effect.Effect<A, F, R>, options?: UseOptions) =>
    Effect.Effect<A, F | E | ServiceUnavailable | LeaseRevoked | LeaseTimeout, R>
  /** `use` for several services, all of them or none: `useAll({ ledger: Ledger, mailer: Mailer }, ({ ledger, mailer }) => …)`. */
  readonly useAll: <const K extends Plugin.NamedKeys, A, F, R>(keys: K, run: (services: Plugin.ServicesOf<K>) => Effect.Effect<A, F, R>, options?: UseOptions) =>
    Effect.Effect<A, F | E | ServiceUnavailable | LeaseRevoked | LeaseTimeout, R>
  /**
   * Holds the services until the scope closes. A removal with `force`, and a closing host, interrupt the fiber that called
   * this; where that is unacceptable use `use`, which runs its callback in a fiber of its own.
   */
  readonly lease: <const K extends Plugin.NamedKeys>(keys: K) => Effect.Effect<Plugin.ServicesOf<K>, E | ServiceUnavailable, Scope.Scope>
  readonly inspect: (ref: Ref) => Effect.Effect<PluginInspection, UnknownPlugin | HostClosed>
}

/**
 * One realm of the host. Its plugins go by their id alone, so code that is given this and not the host cannot reach another
 * realm by mistake. It names the realm and holds nothing of it.
 */
export interface RealmHandle extends RealmOperations<string, UnknownRealm> {
  readonly id: string
}

/** Its own operations are about the "default" realm, but for a plugin that is named with another: `{ id, realm }`. */
export interface Host extends RealmOperations<PluginRef, never> {
  /**
   * Defines a realm, and gives what installs into it and looks up services there: the services that `isolate` lists mean the
   * providers of that realm to its plugins, and any other service those of the "default" realm. So one definition can run once
   * for each tenant or database. A realm does not change after that. It is no security boundary: see `RealmOptions`.
   */
  readonly defineRealm: (id: string, options: RealmOptions, operation?: OperationOptions) => Effect.Effect<RealmHandle, InvalidRealm | DuplicateRealm | HostClosed | Refusal>
  /** What `defineRealm` gave for the realm, for code that was not there. */
  readonly realm: (id: string) => Effect.Effect<RealmHandle, UnknownRealm>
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
  readonly snapshot: Effect.Effect<HostSnapshot>
  /** The current snapshot, then every later one, latest-wins, until the host closes. A state feed, not an audit trail. */
  readonly changes: Stream.Stream<HostSnapshot>
  /**
   * Every transition, for diagnosis: the latest `eventBuffer` events first, then each new one, until `closed`. A subscriber
   * that falls behind loses the oldest and sees a jump in `seq`; it never slows the host. Not an audit trail.
   */
  readonly events: Stream.Stream<HostEvent>
  /**
   * Stops every plugin, dependents first, and reports what went wrong. The end of the host's scope does the same, but can
   * report only to `onClose` and the log. A second call gets the same report; the first one's `timeout` counts.
   * Interrupting the caller does not stop the shutdown. The `base` layer is released with the scope, not here.
   */
  readonly shutdown: (options?: ShutdownOptions) => Effect.Effect<CloseReport, WouldDeadlock | Exclude<Refusal, AuditUnavailable | OperationRejected>>
  /**
   * Allows changes again after records may have gone missing (`HostSnapshot.audit`). It says that a person has
   * looked, so it always needs an actor and a reason that is not blank; it brings no lost record back. Fails while the audit sink still does
   * not take what waits for it. Does nothing when nothing is missing, or without a sink.
   */
  readonly acknowledgeAuditDegraded: (options: { readonly context: OperationContext & { readonly reason: string } }) => Effect.Effect<void, Refusal | HostClosed>
  /** How the host was set up. Also readable after it has closed. */
  readonly controls: Effect.Effect<HostControls>
  /** The first snapshot in which nothing is starting or stopping. Plugins that wait for a missing provider, and parked ones, do not count. */
  readonly awaitIdle: (options?: { readonly timeout?: Duration.Input }) => Effect.Effect<HostSnapshot, IdleTimeout | WouldDeadlock | HostClosed>
}

export interface HostConfig {
  readonly hostId: string
  readonly controls: HostControls
  readonly base: (host: Host) => Context.Context<never>
  readonly shared: Registry["shared"]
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

type StateChange = Extract<Draft, { readonly type: "state-changed" }>

/** What a snapshot and an error say; the log has the cause. */
const HOST_DIED = "a step of the host died"
/** What `move` is given: it numbers a stop itself. */
type Next = Exclude<Status, Stopping> | Omit<Stopping, "seq">
/** Time that has passed since, which setting the wall clock does not change (BEH-BR-209). */
const stopwatch = Effect.map(Clock.monotonicTimeNanos, (began) => Effect.map(Clock.monotonicTimeNanos, (now) => Duration.nanos(now - began)))
const wholeMillis = (time: Duration.Duration) => Math.round(Duration.toMillis(time))
const activationOf = (status: Next) => "running" in status ? status.running.number : status.state === "starting" ? status.activation : undefined
/** Why nobody wants what a build has made, and under what it goes. `system`: no operation asked for that. */
interface Discard { readonly drive: Drive; readonly why: Pick<StateChange, "trigger" | "causeSeq">; readonly system: boolean }
const isPlain = (x: unknown): x is Readonly<Record<string, unknown>> => typeof x === "object" && x !== null && !Array.isArray(x)
/** Of a snapshot: it is on its way to another state. A parked stop waits for a call, and a cleanup that runs again shows as `failed`. */
const isMoving = (x: PluginSnapshot) => x.state === "starting" || (x.state === "stopping" && !x.parked)

export const makeHost = (options: HostConfig): Effect.Effect<Host, never, Scope.Scope> => Effect.gen(function* () {
  const plugins = new Map<string, Registration>(), realms = new Map([[DEFAULT, defaultRealm]]), telemetry = makeTelemetry(yield* Effect.context<never>())
  let activations = 0
  const { audit, fingerprinter } = options, closeBegun = Deferred.makeUnsafe<void>()
  /** The audit state as the latest snapshot shows it. */
  let shownAudit: HostSnapshot["audit"] = audit ? { state: "recording", dropped: 0 } : { state: "unwired" }
  /** What the report of the close needs and the last snapshot does not show. */
  const stopped: Array<PluginId> = [], overran = new Map<Registration, number>(), forced = new Set<Registration>()

  // ---- observation
  const snapshotAt = (revision: number): HostSnapshot => ({
    hostId: options.hostId, revision, plugins: Array.from(plugins.values(), (r) => snapshotOf(registry, r, options.staleFailureLimit)),
    availableServiceIds: availableIn(registry, present(realms.get(DEFAULT), "the default realm")),
    realms: Array.from(realms.values(), (realm) => ({ id: realm.id, isolatedServiceIds: [...realm.isolated].sort(), availableServiceIds: availableIn(registry, realm) })),
    audit: shownAudit
  })

  // ---- records: of what the host does as a consequence, written down like the events, in the same order
  const shown = (r: Registration): RecordDraft["before"] => isInstalled(registry, r) ? { state: r.status.state, ...versionOf(r.def), revision: revisions.current() } : undefined
  /** What a call names, for the gate and the records. */
  const installedAs = (find: () => Registration | undefined) => () => {
    const r = find()
    return r && { def: r.def, shown: shown(r) }
  }
  /** Before the change that it tells of. The origin is what the change follows from; a `recordId` is given when others follow from this one. */
  const note = (w: Writer, operation: SystemTransition, r: Registration, origin: Origin, more: Pick<RecordDraft, "error" | "endsIntentOf" | "configChange" | "requestedBy"> = {}, recordId?: string) => {
    const before = only("before", shown(r))
    w.record(() => ({
      actor: Actor.system, correlationId: origin.correlationId, ...only("causationId", origin.recordId), operation, target: nameOf(r), phase: "system", ...before, ...only("after", shown(r)), ...more
    }), recordId)
  }
  /** A text of the plugin's own, which only the application can know to be fit for a record. */
  const redacted = (_tag: string, message: string): NonNullable<AuditRecord["error"]> => {
    try { return { _tag, message: String(options.auditMessage(message)) } } catch { return { _tag, message: "withheld: auditMessage failed" } }
  }
  const failed = (failure: Failure | undefined) => only("error", failure && redacted(failure.phase === "cleanup" ? "CleanupError" : "ActivationFailed", failure.message))
  const concerns = (change: ConfigChange | undefined) => only("configChange", change)
  const about = (r: Registration, activation = activationOf(r.status)) => ({ plugin: nameOf(r), ...(activation !== undefined && { activation }) })
  /** The state it goes to, with what an event tells of that one. */
  const entering = (r: Registration, next: Next) => {
    switch (next.state) {
      case "waiting": case "starting": case "active": case "disabled": return { to: next.state }
      case "stopping": return { to: next.state, reason: reasonOf(registry, r, next) }
      case "failed": return { to: next.state, failure: next.failure }
    }
  }
  /**
   * The only place where a registered plugin changes state, as a snapshot shows it, and where what goes with a state begins and
   * ends. A new `phase` within a state is written where it begins.
   */
  const move = (w: Writer, r: Registration, next: Next, why: Pick<StateChange, "trigger" | "causeSeq">) => {
    const from = r.status
    const seq = w.event({
      type: "state-changed", ...about(r, activationOf(next) ?? activationOf(from)), from: from.state, ...why, ...entering(r, next)
    })
    const status: Status = next.state === "stopping" ? { ...next, seq } : next
    become(w, r, status)
    if (from.state === "active") Deferred.doneUnsafe(from.leaving, Exit.void)
    if (status.state === "waiting") w.after(watchForStall(r))
    if (status.state === "active") {
      const { running } = status, { signal } = running
      // Its own failure came while a stop ran that was then aborted.
      w.after(signal ? revisions.locked((under) => breakDown(under, r, running, () => signal)) : checkingHealth(r, status))
    }
  }
  const up = (running: Activation, built: Built): Active => ({ state: "active", running, built, leaving: Deferred.makeUnsafe() })
  const checkingHealth = (r: Registration, { built, leaving, running }: Active): Effect.Effect<void> => {
    const { health: check } = r.def
    if (!check) return Effect.void
    const show = (health: Health, tell: (w: Writer) => void) => revisions.locked(({ commit }) => isUp({ registration: r, running }) && running.health !== health ? commit((w) => Effect.sync(() => {
      tell(w)
      running.health = health
    })) : Effect.void)
    // Only getting worse is on record, as the root of what may follow.
    const degraded = correlated(undefined, options.nextId)(Effect.flatMap(correlation, (correlationId) => show("degraded", (w) => { note(w, "health-degraded", r, { correlationId }) })))
    return watchHealth(r, check, running, Context.merge(built.services, built.captured), leaving, { show: (health) => health === "degraded" && audit ? degraded : show(health, () => {}), fail: signal(r, running) })
  }
  const unregister = (w: Writer, r: Registration) => {
    // A parent that has lost a child to its own stop cannot be taken back (`abort`).
    if (r.parent && fateOf(registry, r).kind === "parent-ends") {
      const { status } = r.parent.registration
      if (status.state === "stopping") status.childGone = true
    }
    plugins.delete(keyOf(nameOf(r)))
    w.event({ type: "plugin-removed", ...about(r) })
  }
  const buildFinished = (w: Writer, r: Registration, outcome: "success" | "failure" | "interrupted", durationMs: number, stale: boolean) => {
    r.lastBuildMs = durationMs
    const discarded = stale && outcome !== "success"
    if (discarded) r.discardedFailures++
    else if (!stale) r.discardedFailures = 0
    w.event({ type: "build-finished", ...about(r), outcome, durationMs, ...(stale && { stale }), ...(discarded && { discardedFailures: r.discardedFailures }) })
    if (discarded && !isClosing(registry) && r.discardedFailures >= options.staleFailureLimit) w.event({ type: "build-flapping", ...about(r), discardedFailures: r.discardedFailures })
  }

  // ---- changing state
  const oversight = makeOversight({ ...options, redacted, isClosing: () => isClosing(registry), closeBegun: Deferred.await(closeBegun) })
  /** Tells of what the audit trail lacks, if the snapshot does not show it yet. */
  const showAudit = (w: Writer) => {
    if (!audit) return
    const state = trailOf(audit)
    if (state !== shownAudit.state) w.event(audit.degraded === undefined ? { type: "audit-acknowledged" } : { type: "audit-degraded", message: audit.degraded })
    shownAudit = { state, dropped: audit.dropped }
  }
  /** What every change brings about at once: builds that can begin, and the end of a host in which nothing runs any more. */
  const complete = (w: Writer) => Effect.andThen(startReady(w), Effect.sync(() => {
    showAudit(w)
    if (registry.life.state === "closing" && !Array.from(plugins.values()).some(({ status }) => isBusy(status))) {
      registry.life = { ...registry.life, state: "closed" }
      w.event({ type: "closed" })
    }
    // A closed host counts none, or what leaked in it would be counted for as long as the process lives.
    telemetry.show(registry.life.state !== "closed" ? Array.from(plugins.values(), ({ status }) => status.state) : [])
  }))
  /** A change that is made already, or that is only what `complete` finds. */
  const nothing = () => Effect.void

  // ---- places among the builds that may run at once
  const places = makePlaces({
    limit: options.concurrency,
    builds: () => Array.from(plugins.values(), ({ status }) => status).filter(isBuilding),
    isAnyQueued: () => Array.from(plugins.values()).some(({ status }) => isQueued(status)),
    // Nothing that a snapshot shows changes, unless another build can begin.
    change: (isNeeded) => Effect.suspend(() => revisions.locked(({ commit }) => isNeeded() ? commit(nothing) : Effect.void))
  })

  /** In order of becoming ready, then of registration (BEH-BR-034). A closing host has nothing left that waits or is queued. */
  const startReady = (w: Writer) => Effect.gen(function* () {
    /** The last of its providers to become active in this change. */
    const causeOf = (r: Registration) => w.events.findLast((draft) => {
      const provider = draft.type === "state-changed" && draft.to === "active" ? find(registry, draft.plugin) : undefined
      return provider !== undefined && isRequiredBy(provider, r)
    })
    for (const r of plugins.values()) if (r.status.state === "waiting" && missing(registry, r.realm, r.def).length === 0)
      move(w, r, queued(), { trigger: "provider-return", ...only("causeSeq", causeOf(r)?.seq) })
    const here = yield* Effect.context<never>()
    const queue = Array.from(plugins.values()).flatMap((r) => isQueued(r.status) ? [{ r, status: r.status }] : [])
    // Also for those that find no place yet: each belongs to the change that made it ready.
    for (const { status } of queue) status.madeReadyIn ??= here
    queue.sort((a, b) => a.status.activation - b.status.activation)
    yield* places.admit(queue, ({ r, status: { activation: number, madeReadyIn = here } }) => Effect.gen(function* () {
      const providers = new Map(r.def.requires.map(({ key }) => [key, present(resolve(registry, r.realm, key), `the provider of ${key}`)]))
      const running: Activation = { number, providers, ...keeping(yield* Scope.fork(activationScopes, "sequential")), ended: yield* Deferred.make<void>(), leases: new Set(), listeners: new Set(), reactive: [], background: [], health: "unknown", failedChecks: 0 }
      const building: Building = { state: "starting", phase: "building", activation: number, running, config: undefined, place: { state: "held" } }
      become(w, r, building)
      w.event({ type: "build-started", ...about(r) })
      w.after(Effect.updateContext(activate(r, building), () => madeReadyIn))
    }))
  })

  /** A parent that was never active has no stop to name. */
  const lostTo = ({ status }: Registration): Pick<StateChange, "trigger" | "causeSeq"> => status.state === "stopping" ? { trigger: "dependency-loss", causeSeq: status.seq } : { trigger: "system" }
  /** Nobody waits for such a stop and could decide, so at the limit it takes the leases back. */
  const alone = (origin: Origin): Drive => ({ expiry: Effect.sleep(options.drainTimeout), force: true, over: Deferred.makeUnsafe(), origin, settled: false })
  /** What follows such a build is part of the change that wants it gone, not of `mine`, which began it. */
  const discardOf = (r: Registration, running: Activation, mine: Origin): Discard | undefined => {
    const fate = fateOf(registry, r)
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
  const publishBuilt = (r: Registration, running: Activation, built: Built, durationMs: number, mine: Origin) => revisions.locked(({ commit }): Effect.Effect<"broken" | "active" | Discard> => running.signal ? Effect.succeed("broken") : commit((w) => {
    const discard = discardOf(r, running, mine)
    buildFinished(w, r, "success", durationMs, discard !== undefined)
    if (discard) move(w, r, { state: "stopping", running, built, phase: "closing", system: discard.system, drive: discard.drive, childGone: false }, discard.why)
    else {
      note(w, "system-start", r, mine)
      move(w, r, up(running, built), { trigger: "system" })
    }
    return Effect.succeed(discard ?? "active")
  }))
  /** Nobody wants what was built: it stops before it was ever active. */
  const throwAway = (r: Registration, running: Activation, { drive }: Discard) => following(drive.origin)(
    Effect.flatMap(traced("stop", nameOf(r), running.number)(Effect.andThen(clear(r, drive), closeStopped(r, running))), stopEnded(r, running)))
  /** It built without a failure of its own, and has reported itself broken meanwhile. */
  const brokeWhileBuilding = ({ signal }: Activation, otherwise = "unknown error"): BuildFailure => {
    const message = signal?.message ?? otherwise
    return { message, failure: { phase: "activation", code: "RuntimeFailed", message }, end: (clear) => Effect.as(clear, []) }
  }
  /** Clears what a failed build leaves: its children, then its scope. */
  const clearFailed = (r: Registration, { config, running }: Building, { end, failure }: BuildFailure, durationMs: number, mine: Origin) => Effect.gen(function* () {
    let discard: Discard | undefined, drive = alone(mine)
    yield* revisions.report((w) => {
      discard = discardOf(r, running, mine)
      if (discard) drive = discard.drive
      become(w, r, { state: "starting", phase: "clearing", activation: running.number, running, config, drive })
      if (failure.code === "ConfigInvalid") w.event({ type: "config-rejected", ...about(r), message: failure.message })
      buildFinished(w, r, failure.code === "BuildTimeout" ? "interrupted" : "failure", durationMs, discard !== undefined)
    })
    // It has left its place.
    yield* places.refill
    const leaks = yield* following(drive.origin)(Effect.gen(function* () {
      const early = yield* partOfChange(r)(end(clear(r, drive)))
      return [...early, ...yield* partOfChange(r)(close(r, running, options.closeTimeout))]
    }))
    // A discarded build has not failed its plugin; what it leaked has.
    const remains = discard && leaks.length === 0 ? remainsOf(undefined, []) : remainsOf(failure, leaks)
    yield* following(drive.origin)(ended(r, running, remains, discard?.why))
  })
  const buildOnce = (r: Registration, building: Building): Effect.Effect<void> => Effect.gen(function* () {
    const { running } = building, mine = yield* origin, owner: Owner = { registration: r, running }
    // Without an end: whoever waits for a service there would else ask again and again once the host has closed.
    const [took, result] = yield* Effect.timed(partOfChange(r)(build(r, building, makeRuntime(r, running, signal(r, running), leasesIn(r.realm), Stream.concat(changes, Stream.never), mount(owner, mine)), options)))
    const durationMs = wholeMillis(took)
    if (Exit.isFailure(result)) return yield* clearFailed(r, building, Option.getOrElse(Exit.findErrorOption(result), () => brokeWhileBuilding(running)), durationMs, mine)
    const outcome = yield* publishBuilt(r, running, result.value, durationMs, mine)
    if (outcome === "active") return
    yield* outcome === "broken" ? clearFailed(r, building, brokeWhileBuilding(running), durationMs, mine) : throwAway(r, running, outcome)
  })
  const activate = (r: Registration, building: Building): Effect.Effect<void> => rescued(buildOnce(r, building), Effect.suspend(() => {
    const { running } = building
    // Its build is over, however far it came: it is cleared like one that has failed.
    if (buildOf({ registration: r, running })) return rescued(Effect.flatMap(origin, (mine) => clearFailed(r, building, brokeWhileBuilding(running, HOST_DIED), 0, mine)), giveUpOn(r, running))
    // It is up, and only the news of that was lost.
    return isUp({ registration: r, running }) ? onItsOwn(revisions.commit(nothing)) : giveUpOn(r, running)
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
  const answerGone = (w: Writer, r: Registration, pending: Flight | undefined, exit: Exit.Exit<void, CleanupError>) => {
    if (pending) settle(w, pending, pending.request.operation === "remove" ? exit : Exit.fail(new UnknownPlugin(nameOf(r))))
  }
  const recordEnding = (w: Writer, { pending, r, remains, stop }: Ending, fate: Fate, origin: Origin, recordId: string | undefined) => {
    const leak = hasLeaked(remains) ? remains.failure : undefined, failure = remains.state === "failed" ? remains.failure : undefined
    if (stop) note(w, "system-stop", r, origin, failed(fate.kind === "host-closes" ? leak : failure), recordId)
    else if (leak || (failure && !pending && fate.kind === "stays")) note(w, "system-start", r, origin, failed(failure), recordId)
  }
  const goneWithHost = (w: Writer, { r, remains, stop }: Ending) => {
    // A leak stays visible, even as the host closes.
    if (hasLeaked(remains)) return
    if (stop) stopped.push(nameOf(r))
    unregister(w, r)
  }
  const goneAsChild = (w: Writer, { pending, r, remains, stop }: Ending, { origin }: Drive) => {
    // One that has leaked is shown as failed first, and forgotten in the next revision.
    if (hasLeaked(remains)) return
    // A stop that somebody else began has a record of its own, which is not that of the removal.
    if (stop && (stop.drive.origin === origin || pending?.request.operation === "remove")) unregister(w, r)
    else drop(w, r, origin)
    answerGone(w, r, pending, Exit.void)
  }
  /** It stays installed: as what the activation has left, or as the operation wants it that waited for this. */
  const goesOn = (w: Writer, { pending, r, remains, stop, why }: Ending) => {
    const leak = leakOf(r), system = stop?.system === true
    if (!pending) {
      if (!leak) move(w, r, remains, why)
      return
    }
    if (leak && !system) return settle(w, pending, Exit.fail(leak))
    // The stop was not the operation's own: only now does the operation meet the state it left, and reserved nothing before (BEH-BR-074).
    if (system && !leak) move(w, r, { state: "waiting" }, why)
    const refused = system ? unfit(r, pending.request) : undefined, step = refused ?? changeFor(r, verdictAfter(pending.request, r.status), "system")
    if (typeof step === "function") step(w)
    settle(w, pending, step === undefined || typeof step === "function" ? Exit.void : Exit.fail(step))
  }
  /** The activation holds nothing any more, or has leaked: a leak stays visible until an operator acts. */
  const ended = (r: Registration, running: Activation, remains: Remains, why: Ending["why"] = { trigger: "system" }) => Effect.gen(function* () {
    if (hasLeaked(remains)) yield* Effect.logError(`Bridger: plugin ${r.def.id} did not clean up: ${remains.leaks.map(({ message }) => message).join("; ")}`).pipe(identified(nameOf(r)))
    const recordId = audit && (yield* options.nextId)
    yield* revisions.locked(({ commit }) => {
      const { pending, status } = r, fate = fateOf(registry, r), ending: Ending = { r, remains, stop: status.state === "stopping" ? status : undefined, pending, why }
      // Under what it goes by now: that may have been taken over since this fiber began.
      const from = fate.kind === "host-closes" ? fate.origin : present(driveOf(r), "what a run ends under").origin
      const change = commit((w) => Effect.sync(() => {
        recordEnding(w, ending, fate, from, recordId)
        delete r.pending
        if (hasLeaked(remains)) move(w, r, remains, { trigger: "system" })
        switch (fate.kind) {
          case "host-closes": return goneWithHost(w, ending)
          case "removed": case "parent-ends": return goneAsChild(w, ending, fate.drive)
          case "stays": return goesOn(w, ending)
        }
      }))
      const forgotten = commit((w) => Effect.sync(() => {
        const leak = leakOf(r)
        drop(w, r, { ...from, recordId })
        answerGone(w, r, pending, leak ? Exit.fail(leak) : Exit.void)
      }))
      return following(from)(hasLeaked(remains) && isGoing(fate) ? Effect.andThen(change, forgotten) : change)
    })
    yield* Deferred.succeed(running.ended, undefined)
  })
  /**
   * For a run whose step has died where it cannot be begun again: it fails with what it may still hold, and nobody waits for it
   * any longer. Only by the step that was to end the run.
   */
  const giveUpOn = (r: Registration, running: Activation): Effect.Effect<void> => {
    const remains = () => leakedWith(undefined, [{ message: HOST_DIED }, ...running.failed.splice(0)])
    // Else the change itself was made, and only the news of it lost.
    const unfinished = () => isInstalled(registry, r) && runOf(r) === running
    const orderly = Effect.suspend(() => unfinished() && driveOf(r) ? ended(r, running, remains()) : revisions.commit((w) => Effect.sync(() => {
      const fate = fateOf(registry, r)
      if (isInstalled(registry, r) && isAtRest(r.status) && isGoing(fate)) drop(w, r, fate.drive.origin)
    })))
    // Whatever is broken still is: nothing more can be published, but whoever waits is told.
    return Effect.ensuring(onItsOwn(orderly), revisions.locked((lock) => Effect.sync(() => {
      const { pending } = r
      if (unfinished()) {
        const leaked = remains()
        become(lock, r, leaked)
        delete r.pending
        if (pending) Deferred.doneUnsafe(pending.outcome, Exit.succeed({ exit: Exit.fail(cleanupError(r, leaked.failure)) }))
      }
      Deferred.doneUnsafe(running.ended, Exit.void)
    })))
  }

  // ---- stopping (behaviours 06 and 08)
  /** Decides what a drive's callers get. They get it after the change that decided it is published. */
  const settle = (w: Writer, drive: Drive | Flight, exit: Exit.Exit<void, OperationError>, how?: Outcome<void, OperationError>["how"]) => {
    if (drive.settled) return
    drive.settled = true
    if ("outcome" in drive) w.after(Deferred.succeed(drive.outcome, { exit, ...only("how", how) }))
    w.after(Deferred.succeed(drive.over, undefined))
  }
  /** Begins the stop of all that goes before `r` does. A child that holds nothing is gone at once; one that is being cleaned up again goes after that. */
  const cascade = (w: Writer, r: Registration, drive: Drive) => {
    for (const child of childrenOf(registry, r)) if (isAtRest(child.status)) drop(w, child, drive.origin)
    for (const { d } of dependentsOf(registry, r))
      if (d.status.state === "active") beginStop(w, d, d.status, drive, true, lostTo(r))
  }

  /** Hides the plugin and all that depends on it in one revision (BEH-BR-042). What is being built is left to end: `activate` discards it. */
  const beginStop = (w: Writer, r: Registration, { built, running }: Active, drive: Drive, system: boolean, why: Pick<StateChange, "trigger" | "causeSeq">, failure?: PluginFailure) => {
    move(w, r, { state: "stopping", running, built, phase: "draining", system, drive, childGone: false, ...(failure && { failure }) }, why)
    w.after(stop(r, running, drive))
    cascade(w, r, drive)
    for (const d of plugins.values())
      if (isQueued(d.status) && isRequiredBy(r, d)) move(w, d, { state: "waiting" }, lostTo(r))
  }

  /**
   * What a record says of a parked operation that will not be carried out, and of the configuration it does not bring: the
   * fields go back to what they were, so the fingerprints are those of the override that stays.
   */
  const endOf = ({ origin, request, target }: Flight) => {
    const paths = configOf(request)?.change?.paths, fingerprints = target.override?.change?.fingerprints?.filter(({ path }) => paths?.includes(path))
    return { ...only("endsIntentOf", origin.recordId), ...concerns(paths && { paths, ...only("fingerprints", fingerprints?.length ? fingerprints : undefined) }) }
  }
  /** Takes a parked stop up again. Only a call for this very plugin, its `flight`, keeps an operation alive (BEH-BR-080). */
  const resume = (w: Writer, r: Registration, status: Stopping, by: { readonly asked: "operator"; readonly flight: Flight } | { readonly asked: "cascade" | "shutdown"; readonly drive: Drive }) => {
    const flight = by.asked === "operator" ? by.flight : undefined, drive = by.asked === "operator" ? by.flight : by.drive
    const fate = fateOf(registry, r), who = fate.kind === "removed" && fate.drive === drive ? fate.by : by.asked
    if (!flight && r.pending) note(w, "intent-ended", r, drive.origin, endOf(r.pending))
    w.event({ type: "stop-resumed", ...about(r), by: who, ...(!flight && r.pending && { endsIntent: r.pending.request.operation }) })
    if (flight) r.pending = flight
    else delete r.pending
    become(w, r, { ...status, phase: "draining", system: status.system || !flight, drive })
    w.after(stop(r, status.running, drive))
  }
  /** Every stop that runs for `from` goes on for the operation that overtook it, under that one's limits. */
  const takeOver = (w: Writer, from: Flight, to: Flight) => {
    for (const r of plugins.values()) if (r.status.state === "stopping" && r.status.drive === from) {
      const { phase, running } = r.status
      become(w, r, { ...r.status, drive: to })
      if (phase !== "closing") w.after(stop(r, running, to))
    }
    settle(w, from, Exit.fail(new Superseded(nameOf(from.target))), { as: "overtaken", by: to.origin })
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
    if (isClosing(registry)) forced.add(who)
    // Whatever becomes of the report: they are marked, so nobody else would end them.
    return Effect.ensuring(revisions.report((w) => {
      note(w, "lease-revoked", who, drive.origin)
      w.event({ type: "lease-revoked", ...about(who), leases: count })
    }), interrupt)
  }))
  /** The call fails, and every stop of its own that has not begun to close stays where it is (BEH-BR-074). */
  const giveUp = (drive: Drive, who: Registration, { leases }: Activation) => revisions.locked(({ commit }) => drive.settled ? Effect.void : commit((w) => {
    const other = (r: Registration) => drive.target && drive.target !== r ? { target: nameOf(drive.target) } : {}
    w.event({ type: "drain-timeout", ...about(who), leases: leases.size, ...other(who) })
    for (const r of plugins.values()) if (r.status.state === "stopping" && r.status.drive === drive && r.status.phase !== "closing") {
      const { running } = r.status
      become(w, r, { ...r.status, phase: "parked" })
      w.event({ type: "stop-parked", ...about(r), leases: running.leases.size, ...other(r) })
    }
    settle(w, drive, Exit.fail(new DrainTimeout({ ...nameOf(who), leases: leases.size, ...other(who) })))
    return Effect.void
  }))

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
      ? revisions.commit((w) => { if (d.status === status && !drive.settled) resume(w, d, status, { asked: "cascade", drive }); return Effect.void })
      : within(stepOf(d, running), d, running, drive)
    return Effect.andThen(step, awaitDependent(d, running, drive))
  })

  /** Until all that goes before `r` has gone, or `drive` is settled. */
  const alongside = (r: Registration, drive: Drive) => Effect.all([
    ...dependentsOf(registry, r).map((x) => awaitDependent(x.d, x.running, drive)),
    ...childrenOf(registry, r).filter(({ status }) => isCleaning(status)).map(untilAtRest)
  ], { concurrency: "unbounded", discard: true })
  /** Removes the children of a run that goes without having been active, before it closes (BEH-BR-125). */
  const clear = (r: Registration, drive: Drive) => Effect.gen(function* () {
    if (childrenOf(registry, r).length === 0) return
    yield* revisions.locked(({ commit }) => isClosing(registry) ? Effect.void : commit((w) => Effect.sync(() => { cascade(w, r, drive) })))
    yield* untilClosing(alongside(r, drive))
    // The shutdown has begun to stop them, under a limit of its own.
    for (const child of childrenOf(registry, r)) yield* untilAtRest(child)
  })
  const untilClosing = (wait: Effect.Effect<void>) => Effect.raceFirst(wait, Deferred.await(closeBegun))

  /** One stop under one drive: dependents first, then the leases, then the scope, so a finalizer can still use its providers. */
  const stopOnce = (r: Registration, running: Activation, drive: Drive, closes: () => void): Effect.Effect<void> => Effect.gen(function* () {
    // A close gives every plugin until its one limit, but reports who needed more than a plugin normally gets.
    const drained = !isClosing(registry) ? noLeases(running) : Effect.flatMap(Effect.timeoutOption(noLeases(running), options.drainTimeout), (inTime) => {
      if (Option.isSome(inTime)) return Effect.void
      overran.set(r, running.leases.size)
      return noLeases(running)
    })
    const ready = alongside(r, drive).pipe(
      Effect.andThen(Effect.suspend(() => drive.settled ? Effect.void : Effect.ensuring(within(drained, r, running, drive), Effect.sync(telemetry.time("wait"))))))
    yield* Effect.raceFirst(ready, Deferred.await(drive.over))
    const isOwn = yield* revisions.locked((lock) => Effect.sync(() => {
      const { status } = r
      if (drive.settled || status.state !== "stopping" || status.drive !== drive) return false
      closes()
      become(lock, r, { ...status, phase: "closing" })
      return true
    }))
    return isOwn ? yield* closeStopped(r, running) : undefined
  }).pipe(traced("stop", nameOf(r), running.number), Effect.flatMap((leaks) => leaks ? stopEnded(r, running)(leaks) : Effect.void))
  const stop = (r: Registration, running: Activation, drive: Drive): Effect.Effect<void> => {
    /** Set by the stop that closes the scope: from there on the run is its own to end. */
    let closing = false
    const closes = () => { closing = true }, once = stopOnce(r, running, drive, closes)
    /** Its provider closes next, so it has to be closed itself, whatever cannot be told or waited for any more. */
    const atOnce = revisions.locked((lock) => Effect.sync(() => {
      closes()
      if (r.status.state === "stopping") become(lock, r, { ...r.status, phase: "closing" })
    })).pipe(Effect.andThen(Effect.suspend(() => revoke(running).interrupt)), Effect.andThen(closeStopped(r, running)), Effect.flatMap(stopEnded(r, running)))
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
  /** Stops a plugin that reported itself broken, dependents first, unless another stop came before. `signalled` yields its signal, as part of the change. */
  const breakDown = ({ commit }: UnderLock, r: Registration, running: Activation, signalled: (w: Writer) => NonNullable<Activation["signal"]>): Effect.Effect<void> => Effect.gen(function* () {
    const { status } = r
    if (status.state !== "active" || status.running !== running) return
    // A root: what follows names this very record.
    const correlationId = yield* correlation, from: Origin = { correlationId, recordId: audit && (yield* options.nextId) }
    yield* following(from)(commit((w) => Effect.sync(() => {
      const { message, seq } = signalled(w), failure: PluginFailure = { phase: "runtime", code: "RuntimeFailed", message }
      note(w, "runtime-failure", r, { correlationId }, failed(failure), from.recordId)
      beginStop(w, r, status, alone(from), true, { trigger: "runtime-failure", ...only("causeSeq", seq) }, failure)
    })))
  })
  /** The first signal of an activation counts (BEH-BR-091). One that comes during the build fails it; one that comes during a stop changes nothing, unless that is aborted. */
  const signal = (r: Registration, running: Activation) => (message: string, cause: Cause.Cause<unknown>) => Effect.andThen(
    identified(nameOf(r))(Effect.logError(`Bridger: plugin ${r.def.id} failed: ${message}`, cause)),
    // Part of the request that found out, if one did (BEH-BR-199).
    correlated(undefined, options.nextId)(revisions.locked((under) => {
      const { status } = r
      if (running.signal || !isInstalled(registry, r) || runOf(r) !== running) return Effect.void
      if (status.state === "starting") return Effect.sync(() => { running.signal = { message } })
      const signalled = (w: Writer) => running.signal = { message, seq: w.event({ type: "runtime-failure", ...about(r), message }) }
      return status.state === "active" ? breakDown(under, r, running, signalled) : under.report(signalled)
    })))

  /** Unregisters a plugin that holds nothing. One whose cleanup had failed leaves a leak behind, which the log keeps (BEH-BR-047). */
  const forget = (w: Writer, r: Registration) => {
    const leak = leakOf(r)
    if (leak) w.after(Effect.logWarning(`Bridger: plugin ${r.def.id} was removed although its cleanup had failed; what it leaked is acknowledged, not released: ${leak.causes.map(({ message }) => message).join("; ")}`).pipe(identified(nameOf(r))))
    unregister(w, r)
  }

  // ---- children (behaviour 14)
  /** Forgets a child that holds nothing. Nobody else could acknowledge what it leaked: its name must be free for the next start of its parent. */
  const drop = (w: Writer, r: Registration, origin: Origin) => {
    const leak = leakOf(r)
    note(w, leak ? "leak-acknowledged" : "system-stop", r, origin, only("error", leak && redacted("CleanupError", leak.message)))
    forget(w, r)
  }
  /** The plugins that the calling fiber keeps from stopping. */
  const heldHere = Effect.zipWith(CurrentTransition, HeldPlugins, (step, held) => Option.match(step, { onNone: () => held, onSome: (name) => HashSet.add(held, name) }))
  const register = (w: Writer, r: Registration): PluginHandle => {
    plugins.set(keyOf(nameOf(r)), r)
    w.event({ type: "plugin-installed", ...about(r), state: r.status.state })
    if (r.status.state === "waiting") w.after(watchForStall(r))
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
    const { handle, r } = yield* following(mounted)(revisions.commit((w): Effect.Effect<{ readonly handle: PluginHandle; readonly r: Registration }, InstallError | Conflict | HostClosed> => {
      if (isClosing(registry)) return Effect.fail(new HostClosed())
      if (isOver(owner)) {
        const why = parent.status.state === "stopping" && parent.status.running === running ? reasonOf(registry, parent, parent.status) : "activation-over"
        return Effect.fail(why === "shutdown" ? new HostClosed() : conflict(parent, why))
      }
      return Effect.flatMap(realmNamed(into), (realm) => {
        const named = { ...def, id: `${parent.def.id}/${def.id}` }, error = checkDefinition(def) ?? checkInstall(registry, { realm, parent: owner }, named, disabled)
        if (error) return Effect.fail(error)
        const r: Registration = { def: named, realm, parent: { ...owner, mounted, bond: { state: "kept" } }, intercept: wraps, discardedFailures: 0, ...(config !== undefined && { override: { raw } }), status: firstStatus(realm, named, disabled) }
        note(w, "system-start", r, cause, {}, mounted.recordId)
        child = r
        return Effect.succeed({ handle: register(w, r), r })
      })
    }))
    return { ...handle, awaitActive: (options) => places.leave(() => buildOf(owner))(handle.awaitActive(options)), unmount: unmount(r) }
  }))
  /** The scope that a child was mounted in has closed. */
  const unmounted = (r: Registration) => Effect.gen(function* () {
    if (!isInstalled(registry, r)) return
    if (!waitsFor(registry, yield* heldHere)(r)) return yield* dismiss(r, "sub-scope")
    yield* Effect.logWarning(`Bridger: the scope of plugin ${r.def.id} has closed, in code that itself keeps the plugin from stopping: it is removed later`).pipe(identified(nameOf(r)))
    yield* Effect.forkDetach(onItsOwn(dismiss(r, "sub-scope")), { startImmediately: true })
  })
  const unmount = (r: Registration): ChildHandle["unmount"] => ({ context }) => Effect.gen(function* () {
    const name = nameOf(r)
    // While the host closes it waits like the end of a scope does.
    if (registry.life.state === "closed") return yield* new HostClosed()
    if (!isInstalled(registry, r)) return yield* new UnknownPlugin(name)
    if (waitsFor(registry, yield* heldHere)(r)) return yield* new WouldDeadlock(name)
    yield* correlated(context.correlationId, options.nextId)(dismiss(r, "unmount", context))
    const leak = leakOf(r)
    if (leak) return yield* leak
  })
  /** Removes a child before its parent stops, and waits until it has gone. Once the parent's stop has begun it only waits, unless that is taken back (BEH-BR-121). */
  const dismiss = (r: Registration, by: "sub-scope" | "unmount", asked?: OperationContext): Effect.Effect<void> => Effect.gen(function* () {
    const stays = () => isInstalled(registry, r) && fateOf(registry, r).kind === "stays"
    /** It is gone; or the closing host is through with it, leaked as it may be; or it stays after all, as its parent's stop was taken back. */
    const isDecided = () => {
      if (!isInstalled(registry, r)) return true
      switch (fateOf(registry, r).kind) {
        case "host-closes": return !isBusy(r.status)
        case "stays": return true
        case "removed": case "parent-ends": return false
      }
    }
    const parent = present(r.parent, "the parent of a child"), { mounted } = parent, from: Origin = asked ? { correlationId: yield* correlation, recordId: audit && (yield* options.nextId) } : mounted
    yield* following(from)(revisions.locked(({ commit }) => stays() ? commit((w) => Effect.sync(() => {
      const { status } = r, drive = alone(from)
      if (asked) {
        const { actor: { display, id, kind }, reason } = asked
        note(w, "unmount-requested", r, { ...from, recordId: mounted.recordId }, { requestedBy: { actor: { id, kind, ...only("display", display) }, ...only("reason", reason) } }, from.recordId)
      }
      parent.bond = { state: "leaving", by, drive }
      const waitFor = (running: Activation) => { w.after(untilClosing(awaitDependent(r, running, drive))) }
      switch (status.state) {
        case "waiting": case "disabled": return drop(w, r, from)
        case "active": return beginStop(w, r, status, drive, true, { trigger: "system" })
        // A build is left to end, and a stop that somebody else began too.
        case "starting": return status.phase === "queued" ? drop(w, r, from) : waitFor(status.running)
        case "stopping": return waitFor(status.running)
        // `cleanAgain` drops it when it is through.
        case "failed": return status.phase === "cleaning" ? undefined : drop(w, r, from)
      }
    })) : Effect.void))
    // A removal waits for no place, so neither does what follows it.
    yield* places.lend(() => buildOf(parent))(Stream.runDrain(Stream.takeUntil(changes, isDecided)))
    if (stays()) yield* dismiss(r, by, asked)
  })

  // ---- operations (behaviours 07 and 08)
  const conflict = (r: Registration, pending: Conflict["pending"]) => new Conflict({ ...nameOf(r), pending })
  /** The definition that it brings; without one that of the plugin counts. */
  const definitionOf = (request: Asked) => request.operation === "replace" ? request.def : undefined
  /** Why a definition that it brings cannot take the place of the one that is there. */
  const unfit = (r: Registration, request: Asked) => {
    if (request.operation !== "replace") return undefined
    const { def, fallback } = request, check = (def: Plugin.Any) => checkAgain(registry, r, def, r.status.state === "disabled")
    const cause = check(def) ?? (fallback && (fallback.def.id !== r.def.id ? new InvalidDefinition({ id: fallback.def.id, reason: `the definition to roll back to is not one of ${r.def.id}` }) : check(fallback.def)))
    return cause && new ReplaceError({ ...nameOf(r), cause })
  }
  /** What a call brings; without a value the source counts again. A copy, so that it stays what is checked, approved and recorded. */
  const ownConfig = (raw: unknown): Own => ({ override: raw === undefined ? undefined : { raw: copied(raw) } })
  const configure = (r: Registration, { override }: Own) => {
    if (override) r.override = override
    else delete r.override
  }
  /** To `starting` when all it requires is there, else to `waiting` (BEH-BR-057). */
  const land = (w: Writer, r: Registration, trigger: StateChange["trigger"]) => {
    // A build that failed and was discarded ends its start; what follows is another one.
    if (isUnderway(r.status)) move(w, r, { state: "waiting" }, { trigger })
    if (missing(registry, r.realm, r.def).length > 0) { if (r.status.state !== "waiting") move(w, r, { state: "waiting" }, { trigger }) }
    else if (r.status.state !== "starting") move(w, r, queued(), { trigger })
  }
  /** Carries out what an operation comes to when nothing of the plugin runs: the refusal, a change to make, or nothing to do. */
  const changeFor = (r: Registration, verdict: AtRest, trigger: StateChange["trigger"]): Conflict | InstallError | ((w: Writer) => void) | undefined => {
    switch (verdict.kind) {
      case "refused": return conflict(r, verdict.pending)
      case "nothing": return undefined
      case "forgets": return (w) => forget(w, r)
      case "disables": return (w) => move(w, r, { state: "disabled" }, { trigger })
      case "enables": return checkAgain(registry, r, r.def, false) ?? ((w) => land(w, r, trigger))
      case "stores": return () => configure(r, verdict.config)
      case "starts": return (w) => {
        if (verdict.config) configure(r, verdict.config)
        land(w, r, trigger)
      }
      case "replaces": return (w) => {
        const { config, def, fallback } = verdict.request
        if (fallback) r.fallback = { asked: fallback, override: fallback.def === r.def ? r.override : undefined }
        else delete r.fallback
        r.def = def
        r.discardedFailures = 0
        configure(r, config)
        if (r.status.state !== "disabled") land(w, r, trigger)
      }
    }
  }

  /** Where a repeated cleanup leaves the plugin; one that was to go meanwhile goes now, however the cleanup ended. */
  const cleaned = (w: Writer, r: Registration, remains: Remains) => {
    if (hasLeaked(remains)) become(w, r, remains)
    else if (isClosing(registry)) {
      stopped.push(nameOf(r))
      unregister(w, r)
    }
    else move(w, r, { state: "disabled" }, { trigger: "operator" })
    const fate = fateOf(registry, r)
    if (isGoing(fate)) drop(w, r, fate.drive.origin)
  }
  /** Runs what failed in a cleanup again, in a fiber of the host. */
  const cleanAgain = (r: Registration, leaks: ReadonlyArray<Leak>, over: Deferred.Deferred<void>, outcome: Flight["outcome"]) => rescued(cleanOnce(r, leaks, over, outcome), Effect.ensuring(onItsOwn(revisions.commit((w) => Effect.sync(() => {
    // Which of them have run again is not known, so none is kept to be tried once more.
    if (r.status.state === "failed" && r.status.phase === "cleaning" && r.status.over === over) cleaned(w, r, leakedWith(undefined, [{ message: HOST_DIED }, ...leaks.map(({ message }) => ({ message }))]))
  }))), Effect.suspend(() => {
    const leak = leakOf(r)
    return Effect.andThen(Deferred.succeed(over, undefined), Deferred.succeed(outcome, { exit: leak ? Exit.fail(leak) : isClosing(registry) ? Exit.fail(new HostClosed()) : Exit.void }))
  })))
  const cleanOnce = (r: Registration, leaks: ReadonlyArray<Leak>, over: Deferred.Deferred<void>, outcome: Flight["outcome"]) => Effect.gen(function* () {
    const left = yield* partOfChange(r)(closeAgain(r, leaks, options.closeTimeout))
    const remains = remainsOf(undefined, left)
    const exit = yield* revisions.commit((w): Effect.Effect<Exit.Exit<void, OperationError>> => {
      const answer = isClosing(registry) ? Exit.fail(new HostClosed()) : hasLeaked(remains) ? Exit.fail(cleanupError(r, remains.failure)) : Exit.void
      cleaned(w, r, remains)
      return Effect.succeed(answer)
    })
    yield* Deferred.succeed(over, undefined)
    yield* Deferred.succeed(outcome, { exit })
  })

  /** One call of an operation while it is being decided, which can take several rounds: each wait begins another one. */
  interface Asking {
    readonly call: Call
    readonly request: Asked
    readonly limits: Required<Pick<RemoveOptions, "drain" | "force">>
    readonly by: "operator" | "system"
    /** The plugin whose build or finalizer makes the call. */
    readonly step: Option.Option<PluginId>
    readonly waitsForCaller: (r: Registration) => boolean
    readonly outcome: Flight["outcome"]
    /** Whose stop, begun by the host, or whose cleanup it has waited for. */
    awaited: Registration | undefined
    /** The configuration as it was read last. */
    read: Call["read"]
    /** Held while it reads that: later calls on the plugin wait for it. */
    turn: { readonly r: Registration; readonly done: Deferred.Deferred<void> } | undefined
  }
  type Attempt = Effect.Effect<Outcome<void, OperationError>, OperationError>
  const DONE = done(undefined), NOOP: Outcome<void, never> = { ...DONE, how: { as: "noop" } }
  /** Yields what is left to wait for once the operation is recorded: from there on it no longer depends on the caller. */
  type Decided = Effect.Effect<Attempt, OperationError>
  /** Only under `lock`, or once the call has nothing left to decide: whoever waits for the turn comes after it. */
  const endTurn = (asking: Asking) => {
    if (!asking.turn) return
    delete asking.turn.r.configuring
    Deferred.doneUnsafe(asking.turn.done, Exit.void)
    asking.turn = undefined
  }
  /** Nothing of that name is installed. A child that this call has waited for went with its parent, which is what a removal wanted. */
  const notThere = ({ awaited, request }: Asking, asked: PluginId): Decided => {
    if (request.operation !== "remove" || !awaited?.parent) return Effect.fail(new UnknownPlugin(asked))
    const leak = leakOf(awaited)
    return leak ? Effect.fail(leak) : Effect.succeed(Effect.succeed(NOOP))
  }
  /** What is wrong with the call itself, whatever the plugin does just now. */
  const refusalOf = ({ request, step }: Asking, r: Registration): OperationError | undefined => {
    const refused = unfit(r, request)
    if (refused) return refused
    // It waits for a build, which may need the place that the build around this call takes.
    return request.operation === "replace" && request.fallback && Option.isSome(step) ? new WouldDeadlock(step.value) : undefined
  }
  /** Reads the configuration that the call brings, once for each definition, and refuses one that does not fit. Nothing when it does. */
  const tried = ({ report }: UnderLock, asking: Asking, r: Registration, config: Own, again: Attempt): Decided | undefined => {
    const { call, read, request } = asking, def = definitionOf(request) ?? r.def
    if (read?.def !== def) {
      if (config.change?.fingerprints) return Effect.fail(new ConfigFingerprintUnavailable({ operation: "reconfigure", message: "configuration fingerprints unavailable: definition changed" }))
      const done = Deferred.makeUnsafe<void>()
      asking.turn = { r, done }
      r.configuring = done
      return Effect.succeed(Effect.flatMap(call.waits(tryConfig(nameOf(r), def, config.override, options)), (result) => { asking.read = { def, result }; return again }))
    }
    if (Exit.isSuccess(read.result)) return undefined
    const message = Option.getOrThrow(Exit.findErrorOption(read.result))
    return Effect.andThen(report((w) => { w.event({ type: "config-rejected", ...about(r), message }) }), Effect.fail(new ConfigInvalid({ ...nameOf(r), message })))
  }
  /** Applies a configuration that fits if nothing has to stop for that. Nothing when the plugin has to start afresh. */
  const reconfigured = ({ report }: UnderLock, { read }: Asking, r: Registration, config: Own, verdict: Verdict): Decided | undefined => {
    const { status } = r, value = Exit.getSuccess(present(read, "the configuration that was tried").result)
    // Nothing that a snapshot shows changes.
    if (verdict.kind === "stores") return Effect.sync(() => { configure(r, config); return Effect.succeed(DONE) })
    if (status.state !== "active") return undefined
    const current = status.built.config, paths = changedFields(SubscriptionRef.getUnsafe(current), Option.getOrUndefined(value))
    if (!paths?.every((name) => r.def.volatile?.includes(name))) return undefined
    return Effect.gen(function* () {
      const isSame = paths.length === 0 && isSameConfig(r.override, config.override)
      configure(r, config)
      if (paths.length > 0) {
        yield* SubscriptionRef.set(current, Option.getOrUndefined(value))
        yield* report((w) => { w.event({ type: "config-updated", ...about(r), paths }) })
      }
      return Effect.succeed(isSame ? NOOP : DONE)
    })
  }
  const cleanupRetried = (lock: UnderLock, { outcome }: Asking, r: Registration, { failure, leaks }: Leaked): Decided => {
    const cleaned = Deferred.makeUnsafe<void>()
    become(lock, r, { state: "failed", phase: "cleaning", failure, over: cleaned })
    return Effect.as(Effect.forkDetach(cleanAgain(r, leaks, cleaned, outcome)), Deferred.await(outcome))
  }
  /** Whatever follows the operation is the host's to finish, like the operation itself. */
  const accepted = ({ call, limits, request }: Asking, r: Registration, then: Attempt): Decided => {
    const fallback = request.operation === "replace" ? request.fallback : undefined
    if (!fallback) return Effect.succeed(then)
    const guarded = Effect.flatMap(then, (outcome) => Exit.isFailure(outcome.exit) ? Effect.succeed(outcome) : Effect.map(Effect.exit(guard(call, r, fallback, limits)), (exit) => ({ ...outcome, exit })))
    return Effect.map(Effect.forkDetach(guarded), Fiber.join)
  }
  const carriedOut = ({ commit }: UnderLock, asking: Asking, r: Registration, write: (w: Writer) => void, then: Attempt): Decided => Effect.andThen(commit((w) => Effect.sync(() => write(w))), accepted(asking, r, then))
  const flightOf = ({ call, limits: { drain, force }, outcome }: Asking, r: Registration, request: Request): Flight =>
    ({ request, origin: call.origin, target: r, expiry: Effect.sleep(limitOf(drain)), force, outcome, over: Deferred.makeUnsafe(), settled: false })
  /** The verdict brings what each case needs. */
  const byVerdict = (under: UnderLock, asking: Asking, r: Registration, verdict: Exclude<Verdict, { readonly kind: "going" | "waits" }>): Decided => {
    const { by, outcome } = asking, ends = Deferred.await(outcome)
    switch (verdict.kind) {
      case "stops": return carriedOut(under, asking, r, (w) => {
        const flight = r.pending = flightOf(asking, r, verdict.request)
        beginStop(w, r, verdict.status, flight, false, { trigger: "operator" })
      }, ends)
      case "awaits build": return Effect.suspend(() => { r.pending = flightOf(asking, r, verdict.request); return accepted(asking, r, ends) })
      case "joins": return Effect.sync(() => {
        const { flight } = verdict
        flight.request = verdict.request
        return Effect.map(Deferred.await(flight.outcome), ({ exit }) => ({ exit, how: { as: "joined", by: flight.origin } }))
      })
      case "overtakes": return carriedOut(under, asking, r, (w) => {
        const flight = r.pending = flightOf(asking, r, verdict.request)
        takeOver(w, verdict.flight, flight)
      }, ends)
      case "resumes": {
        const { met, request, status } = verdict
        return carriedOut(under, asking, r, (w) => resume(w, r, status, { asked: "operator", flight: flightOf(asking, r, request) }),
          Effect.map(ends, (outcome) => ({ ...outcome, resumes: met?.flight.origin.recordId, configChange: configOf(request)?.change })))
      }
      case "cleans": return cleanupRetried(under, asking, r, verdict.status)
      case "refused": case "nothing": case "forgets": case "disables": case "enables": case "stores": case "starts": case "replaces": {
        const next = changeFor(r, verdict, by)
        if (typeof next === "function") return carriedOut(under, asking, r, next, Effect.succeed(DONE))
        if (next) return Effect.fail(next)
        return Effect.succeed(Effect.succeed(NOOP))
      }
    }
  }
  /**
   * `find` is asked again after every wait: by then the plugin may be gone, or be another installation. `E` is what the
   * tables of behaviour 08 leave possible for the operation, which the compiler cannot read from them.
   */
  const operate = (call: Call, given: Asked, find: () => Registration | undefined, asked: PluginId, { drain = options.drainTimeout, force = false }: RemoveOptions = {}, by: Asking["by"] = "operator") => Effect.gen(function* () {
    const request = asFound(given, call), { operation } = request
    const asking: Asking = {
      call, request, limits: { drain, force }, by, step: yield* CurrentTransition, waitsForCaller: waitsFor(registry, yield* heldHere),
      outcome: Deferred.makeUnsafe(), awaited: undefined, read: call.read, turn: undefined
    }
    const attempt: Attempt = Effect.flatten(revisions.locked((under): Decided => {
      endTurn(asking)
      if (isClosing(registry)) return Effect.fail(new HostClosed())
      const r = find()
      if (r === undefined) return notThere(asking, asked)
      if (call.approved && call.approved.def !== r.def) return Effect.fail(new OperationRejected({ operation, target: nameOf(r), refusal: { by: "host", reason: "definition-changed" } }))
      if (r.configuring) return Option.exists(asking.step, (x) => Equal.equals(x, nameOf(r))) ? Effect.fail(new WouldDeadlock(nameOf(r))) : Effect.succeed(Effect.andThen(call.waits(Deferred.await(r.configuring)), attempt))
      const verdict = verdictOn(registry, r, request)
      if (verdict.kind === "going") return Effect.fail(conflict(r, "remove"))
      const refused = refusalOf(asking, r)
      if (refused) return Effect.fail(refused)
      // What a rollback brings back the plugin has had before.
      const config = toTry(request), unread = config && by === "operator" ? tried(under, asking, r, config, attempt) : undefined
      if (unread) return unread
      const inPlace = request.operation === "reconfigure" ? reconfigured(under, asking, r, request.config, verdict) : undefined
      if (inPlace) return inPlace
      // One that stops nothing waits only for a step that already runs.
      if ((isStop(request) || verdict.kind === "waits") && asking.waitsForCaller(r)) return Effect.fail(new WouldDeadlock(nameOf(r)))
      if (verdict.kind !== "waits") return byVerdict(under, asking, r, verdict)
      asking.awaited = r
      const { status } = verdict, over = status.state === "stopping" ? stepOf(r, status.running) : Deferred.await(status.over)
      return Effect.succeed(Effect.andThen(call.waits(over), attempt))
    }))
    return yield* Effect.ensuring(attempt, Effect.sync(() => endTurn(asking)))
  })
  /** With its value as the check before the record found it, and what the records say of that. */
  const asFound = (request: Asked, { config }: Found): Asked => {
    switch (request.operation) {
      case "reconfigure": case "replace": return config ? { ...request, config } : request
      case "remove": case "disable": case "restart": case "enable": case "retry": case "retryCleanup": return request
    }
  }
  /** The configuration that has to fit before anything stops. A `replace` without a value leaves the source to the start of its definition. */
  const toTry = (request: Asked): Own | undefined => {
    switch (request.operation) {
      case "reconfigure": return request.config
      case "replace": return request.config.override && request.config
      case "remove": case "disable": case "restart": case "enable": case "retry": case "retryCleanup": return undefined
    }
  }
  const fingerprinted = (query: FingerprintQuery, changes: ReturnType<typeof changesBetween>) => describeChange(fingerprinter, options.controls.fingerprintTimeout, query, changes)
  /** What a call can be refused for before its request is recorded (BEH-BR-188, step 4). All of it is asked again when the call is decided. */
  const checked = (find: () => Registration | undefined, asked: PluginId, request: Asked): Effect.Effect<Found, OperationError> => Effect.gen(function* () {
    const r = find()
    if (r === undefined) return yield* new UnknownPlugin(asked)
    const config = toTry(request), refused = unfit(r, request)
    if (refused) return yield* refused
    if (!config) return {}
    const { override } = r, def = definitionOf(request) ?? r.def, read = { def, result: yield* tryConfig(nameOf(r), def, config.override, options) }
    if (Exit.isFailure(read.result)) {
      const message = Option.getOrThrow(Exit.findErrorOption(read.result))
      yield* revisions.report((w) => { w.event({ type: "config-rejected", ...about(r), message }) })
      return yield* new ConfigInvalid({ ...nameOf(r), message })
    }
    // A cleared one names what it had been stored for: what the source holds is nobody's change.
    let described: ConfigChange | undefined = override?.change && { paths: override.change.paths }
    if (config.override) {
      const current = runConfigOf(r), now = current ? yield* SubscriptionRef.get(current) : Option.getOrUndefined(Exit.getSuccess(yield* tryConfig(nameOf(r), r.def, override, options)))
      described = yield* fingerprinted({ operation: request.operation === "replace" ? "replace" : "reconfigure", target: asked, form: "decoded" }, changesBetween(now ?? {}, read.result.value))
    }
    return { configChange: described, read, config: { change: described, override: config.override && { ...config.override, ...only("change", described) } } }
  })
  /** A build that waits for an operation gives its place back meanwhile: that may have to wait for another build (BEH-BR-124). */
  const lendingHere = <A, E>(wait: Effect.Effect<A, E>): Effect.Effect<A, E> => Effect.flatMap(Effect.zipWith(CurrentTransition, ActivePlugin, (step, owner) => Option.isSome(step) ? owner : Option.none()), Option.match({
    onNone: () => wait, onSome: (owner) => places.lend(() => buildOf(owner))(wait)
  }))
  const asked = <R extends Asked>(ask: Ask, request: R, find: () => Registration | undefined, target: PluginId, options?: RemoveOptions) => {
    const operation: R["operation"] = request.operation, def = definitionOf(request)
    return lendingHere(ask(operation, { target, installed: installedAs(find), ...only("def", def), check: checked(find, target, request) }, (call) => operate(call, request, find, target, options))).pipe(failingAs(operation))
  }
  const on = <R extends Asked>(request: R, find: () => Registration | undefined, target: PluginId, options?: RemoveOptions) => asked(oversight.byCaller(options), request, find, target, options)
  const onNamed = <R extends Asked>(request: R, target: PluginId, options?: RemoveOptions) => on(request, () => find(registry, target), target, options)
  /** Where the plugin comes to rest with this definition: its failure, if it is one. Also ends when the plugin gets another one, or goes. */
  const restOf = (r: Registration, isStill: () => boolean): Effect.Effect<Failure | undefined> => changes.pipe(
    Stream.filter(() => !isInstalled(registry, r) || !isStill() || !(r.status.state === "starting" || r.status.state === "stopping")), Stream.runHead,
    Effect.map(() => isInstalled(registry, r) && isStill() && r.status.state === "failed" ? r.status.failure : undefined))
  /** Follows a `replace` that names a fallback: should `def` fail to start, that takes its place, once (BEH-BR-049). */
  const guard = (call: Call, r: Registration, asked: NonNullable<Replacing["fallback"]>, limits: RemoveOptions): Effect.Effect<void, OperationError> => Effect.gen(function* () {
    const isMine = () => r.fallback?.asked === asked, override = isMine() ? r.fallback?.override : undefined, failure = yield* restOf(r, isMine)
    const free = () => { if (isMine()) delete r.fallback }
    if (isClosing(registry)) return yield* new HostClosed()
    if (!failure) return free()
    // Only while it is still this failure: what others have done to the plugin meanwhile stands.
    const target = nameOf(r), find = () => isInstalled(registry, r) && isMine() && r.status.state === "failed" ? r : undefined
    const step = (call: Call) => operate(call, { operation: "replace", def: asked.def, config: { override } }, find, target, limits, "system")
    // A change like any other, as the call that asked for it: else a `replace` that fails on purpose would bring in what no gate has seen.
    const back = yield* Effect.exit(Effect.andThen(
      oversight.undoing(call)("replace", { target, installed: installedAs(() => r), def: asked.def, check: Effect.suspend(() => find() ? Effect.void : Effect.fail(new UnknownPlugin(target))) }, step),
      restOf(r, () => r.def === asked.def)))
    free()
    if (isClosing(registry)) return yield* new HostClosed()
    /** Why the fallback does not run now; nothing when it does. */
    const problem = (): string | undefined => {
      if (Exit.isSuccess(back)) return back.value?.message
      const error = Exit.findErrorOption(back)
      if (Option.isNone(error)) return "defect"
      return error.value._tag === "UnknownPlugin" ? "another call changed the plugin first" : error.value._tag
    }
    const message = problem()
    return yield* new ReplaceRolledBack({ ...nameOf(r), failure, rollback: message === undefined ? { state: "restored" } : { state: "failed", message } })
  })
  /** Undoes a parked stop, of which nothing has closed yet. It decides and changes in one step, so it waits for nothing (BEH-BR-074). */
  const abort = (target: PluginId, options?: OperationOptions) => oversight.byCaller(options)("abort", {
    target, installed: installedAs(() => find(registry, target)), check: Effect.suspend(() => find(registry, target) ? Effect.void : Effect.fail(new UnknownPlugin(target)))
  }, ({ approved, origin }) => Effect.map(revisions.commit((w): Effect.Effect<void, UnknownPlugin | Conflict | HostClosed | OperationRejected> => {
    if (isClosing(registry)) return Effect.fail(new HostClosed())
    const r = find(registry, target)
    if (r === undefined) return Effect.fail(new UnknownPlugin(target))
    if (approved && approved.def !== r.def) return Effect.fail(new OperationRejected({ operation: "abort", target: nameOf(r), refusal: { by: "host", reason: "definition-changed" } }))
    const verdict = verdictOnAbort(registry, r)
    if (verdict.kind === "refused") return Effect.fail(conflict(r, verdict.pending))
    for (const [x, stopped] of verdict.back) {
      if (x.pending) note(w, "intent-ended", x, origin, endOf(x.pending))
      w.event({ type: "stop-aborted", ...about(x), ...(x.pending && { endsIntent: x.pending.request.operation }) })
      delete x.pending
      move(w, x, up(stopped.running, stopped.built), { trigger: "operator" })
    }
    return Effect.void
  }), done))
  /** Builds that run are left to end, bounded by `buildTimeout`; everything without a scope is unregistered at once (BEH-BR-105). */
  const stopAll = (timeout: Duration.Input, origin: Origin) => Effect.gen(function* () {
    const passed = yield* stopwatch
    // One limit for the whole close, not one per stop; nobody is left to repeat a call, so it takes the leases back.
    const drive: Drive = { expiry: Effect.flatMap(passed, (spent) => Effect.sleep(Duration.subtract(Duration.fromInputUnsafe(timeout), spent))), force: true, over: Deferred.makeUnsafe(), origin, settled: false }
    const live = yield* revisions.commit((w) => {
      registry.life = { state: "closing", origin }
      Deferred.doneUnsafe(closeBegun, Exit.void)
      const live: Array<Effect.Effect<void>> = []
      for (const r of Array.from(plugins.values())) {
        const { pending, status } = r
        live.push(untilAtRest(r))
        if (status.state === "active") {
          move(w, r, { state: "stopping", running: status.running, built: status.built, phase: "draining", system: false, drive, childGone: false }, { trigger: "shutdown" })
          w.after(stop(r, status.running, drive))
        } else if (status.state === "stopping") {
          // Ends what still waits under it, and with that its limit.
          settle(w, status.drive, Exit.fail(new HostClosed()))
          if (isParked(status)) resume(w, r, status, { asked: "shutdown", drive })
          else {
            become(w, r, { ...status, drive })
            if (status.phase !== "closing") w.after(stop(r, status.running, drive))
          }
        } else if (isAtRest(status) && !leakOf(r)) unregister(w, r)
        if (pending) settle(w, pending, Exit.fail(new HostClosed()))
        delete r.pending
      }
      return Effect.succeed(live)
    })
    yield* Effect.all(live, { concurrency: "unbounded", discard: true })
    // One that was given up may have ended without a word: this tells of it, and that the host has closed.
    if (registry.life.state !== "closed") yield* revisions.commit(nothing)
    yield* oversight.endLists(Duration.subtract(Duration.fromInputUnsafe(timeout), yield* passed))
    const report: CloseReport = {
      stopped,
      failed: [
        ...Array.from(overran, ([r, leases]) => ({ ...nameOf(r), cause: "drain" as const, message: `${leases} still in use after ${Duration.toMillis(options.drainTimeout)} ms` })),
        // Only a leak outlives the close.
        ...Array.from(plugins.values()).flatMap((r) => r.status.state === "failed" ? [{ ...nameOf(r), cause: "cleanup" as const, message: r.status.failure.message }] : [])
      ],
      forced: Array.from(forced, nameOf), durationMs: wholeMillis(yield* passed), audit: audit ? { state: trailOf(audit), lastWritten: audit.lastWritten } : { state: "unwired" }
    }
    return report
  })
  let end: { readonly origin: Origin; readonly report: Deferred.Deferred<CloseReport>; readonly over: Deferred.Deferred<void> } | undefined
  /** Begins the one close of this host, or joins it. `over` follows `onClose`, which may itself ask for the report. */
  const shutdown = (origin: Origin, timeout: Duration.Input, unheard: boolean): Effect.Effect<Outcome<CloseReport, never>> => Effect.flatMap(Effect.uninterruptible(Effect.suspend(() => {
    if (end) return Effect.succeed({ report: end.report, how: { as: "joined", by: end.origin } as const })
    const { over, report } = end = { origin, report: Deferred.makeUnsafe<CloseReport>(), over: Deferred.makeUnsafe<void>() }
    return Effect.as(Effect.forkDetach(onItsOwn(Effect.gen(function* () {
      const result = yield* stopAll(timeout, origin)
      yield* Deferred.succeed(report, result)
      if (unheard) for (const { cause, id, message, realm } of result.failed) yield* Effect.logError(`Bridger: the host closed, but plugin ${id} did not ${cause === "drain" ? "drain in time" : "clean up"}: ${message}`).pipe(identified({ id, realm }))
      yield* Effect.catchCause(Effect.suspend(() => options.onClose(result)), (cause) => Effect.logError("Bridger: onClose failed", cause))
    }).pipe(Effect.onExit((exit) => Effect.andThen(Exit.isFailure(exit) ? Deferred.failCause(report, exit.cause) : Effect.void, Deferred.succeed(over, undefined)))))), { report })
  })), ({ report, ...how }) => Effect.map(Effect.exit(Deferred.await(report)), (exit) => ({ exit, ...how })))

  // ---- the host's members
  const changes: Host["changes"] = Stream.suspend(() => revisions.changes)

  /** Reports a plugin that still waits, uninterrupted, once `stallWarning` has passed. Ends with the host at the latest. */
  const watchForStall = (r: Registration, wait = r.status) => options.stallWarning === "never" ? Effect.void : revisions.report((w) => {
    if (isInstalled(registry, r) && r.status === wait) w.event({ type: "plugin-stalled", ...about(r), missingServiceIds: missing(registry, r.realm, r.def) })
  }).pipe(Effect.delay(options.stallWarning), Effect.forkIn(activationScopes), Effect.asVoid)

  const handleOf = (r: Registration): PluginHandle => {
    const plugin = nameOf(r)
    // The last snapshot of a closing host settles every wait: by then a plugin is gone or has failed.
    const settled = changes.pipe(Stream.map(() => outcomeOf(registry, r)), Stream.filter((x) => x !== "pending"), Stream.runHead, Effect.flatMap((end) => {
      const x = Option.getOrThrow(end)
      return x === "up" ? Effect.void : Effect.fail(x)
    }))
    return {
      plugin,
      state: Effect.sync(() => isInstalled(registry, r) ? r.status.state : "uninstalled"),
      awaitActive: ({ timeout } = {}) => timeout === undefined ? settled
        : Effect.timeoutOrElse(settled, { duration: timeout, orElse: () => Effect.fail(new WaitTimeout({ ...plugin, timeout: Duration.toMillis(timeout) })) }),
      remove: (options) => on({ operation: "remove" }, () => isInstalled(registry, r) ? r : undefined, plugin, options),
      restart: (options) => on({ operation: "restart" }, () => isInstalled(registry, r) ? r : undefined, plugin, options)
    }
  }

  const realmNamed = (id: string): Effect.Effect<Realm, UnknownRealm> => Effect.suspend(() => {
    const realm = realms.get(id)
    return realm ? Effect.succeed(realm) : Effect.fail(new UnknownRealm({ id }))
  })
  /** A realm as a caller means it. It is looked up at each step of a call, and `E` is how that fails. */
  interface Target<E> { readonly id: string; readonly realm: Effect.Effect<Realm, E> }

  /** Held leases do not count: the close takes them back in the end. */
  const mayClose = Effect.flatMap(CurrentTransition, (step) => Option.isSome(step) ? Effect.fail(new WouldDeadlock(step.value)) : Effect.void)

  /** `scope` is that of the `reconcile` that installs it. */
  const installs = <E>(ask: Ask, into: Target<E>, def: Plugin.Any, { config, disabled = false, intercept = [] }: InstallOptions = {}, scope?: string) => {
    // What is approved and recorded is what the build reads, whatever becomes of the caller's object.
    const raw = copied(config), list = [...intercept], target: PluginId = { id: def.id, realm: into.id }
    const check = Effect.flatMap(into.realm, (realm): Effect.Effect<Found, Exclude<InstallError, UnknownRealm> | ConfigFingerprintUnavailable> => {
      const error = checkInstall(registry, { realm }, def, disabled)
      if (error) return Effect.fail(error)
      if (config === undefined) return Effect.succeed({})
      // Not decoded here, so these are the fields as they were given.
      return Effect.map(fingerprinted({ operation: "install", target, form: "raw" }, isPlain(raw) ? Object.entries(raw).map(([path, value]) => ({ path, value })) : []), (change) => ({ configChange: change, config: { change, override: { raw, change } } }))
    })
    return ask("install", { target, installed: installedAs(() => find(registry, target)), def, check }, (call) => Effect.map(revisions.commit((w): Effect.Effect<PluginHandle, Exclude<InstallError, UnknownRealm> | E | ConfigFingerprintUnavailable | HostClosed> => {
      if (isClosing(registry)) return Effect.fail(new HostClosed())
      return Effect.flatMap(into.realm, (realm) => {
        const error = checkInstall(registry, { realm }, def, disabled), override: Override | undefined = call.config?.override ?? (config === undefined ? undefined : { raw })
        if (error) return Effect.fail(error)
        return Effect.succeed(register(w, { def, realm, intercept: { source: "install", list }, ...only("scope", scope), discardedFailures: 0, ...(override && { override }), status: firstStatus(realm, def, disabled) }))
      })
    }), done))
  }

  // ---- making the plugins match a list (behaviour 18)
  /** One list at a time: two would each act on what the other is changing. */
  const turn = yield* Semaphore.make(1)
  const LISTS = { install: "installed", replace: "replaced", reconfigure: "reconfigured", enable: "enabled", disable: "disabled", remove: "removed" } as const satisfies Record<Action["do"], keyof ReconcileReport>
  /** The operation that a caller would use for it. */
  const perform = (ask: Ask, { realm, target }: Step, action: Action, scope: string, pruning: RemoveOptions): Effect.Effect<unknown, OperationError> => {
    // By now somebody else may have installed another one under that name, which is not the list's to change.
    const own = () => { const r = find(registry, target); return r?.scope === scope ? r : undefined }
    switch (action.do) {
      case "install": return installs(ask, { id: realm.id, realm: realmNamed(realm.id) }, action.def, { config: action.config, disabled: action.disabled }, scope)
      case "replace": return asked(ask, { operation: "replace", def: action.def, config: ownConfig(action.config) }, own, target)
      case "reconfigure": return asked(ask, { operation: "reconfigure", config: ownConfig(action.config) }, own, target)
      case "disable": case "enable": return asked(ask, { operation: action.do }, own, target)
      case "remove": return asked(ask, { operation: "remove" }, own, target, pruning)
    }
  }
  const carryOut = ({ ask, mayGoOn }: ListCall, { rejected, steps, unchanged }: Diff, scope: string, pruning: RemoveOptions) => Effect.gen(function* () {
    const report: { readonly [K in keyof ReconcileReport]: Array<ReconcileReport[K][number]> } = { installed: [], replaced: [], reconfigured: [], enabled: [], disabled: [], removed: [], unchanged: [...unchanged], rejected: [...rejected] }
    for (const step of steps) for (const action of step.actions) {
      yield* mayGoOn
      const exit = yield* Effect.exit(perform(ask, step, action, scope, pruning))
      if (Exit.isSuccess(exit)) { report[LISTS[action.do]].push(step.target); continue }
      const error = Exit.findErrorOption(exit)
      if (Option.isNone(error)) return yield* Effect.failCause(Cause.fromReasons<never>(exit.cause.reasons.filter((x) => !Cause.isFailReason(x))))
      const { value: reason } = error
      switch (reason._tag) {
        // They concern the whole list.
        case "HostClosed": case "AuditUnavailable": case "Unattributed": case "ReasonRequired": return yield* reason
        // Only a `replace` with something to fall back to, which a list never asks for.
        case "ReplaceRolledBack": return yield* Effect.die(reason)
        default: report.rejected.push({ ...step.target, reason: reason._tag === "ReplaceError" ? reason.cause : reason })
      }
      break
    }
    yield* mayGoOn
    return report
  })
  const reconcile: Host["reconcile"] = (given, { prune = true, pruneDrain, pruneForce, scope = "default", ...options } = {}) => {
    const desired = given.map((entry) => ({ ...entry, config: copied(entry.config) })), pruning: RemoveOptions = { ...only("drain", pruneDrain), ...only("force", pruneForce) }
    const now = () => diff(registry, desired, scope, prune), operations = ({ steps }: Diff) => steps.flatMap(({ actions }) => actions.map((x) => x.do))
    return lendingHere(oversight.byList<ReconcileReport, ReconcileError>(options, () => operations(now()), (list) => Effect.acquireUseRelease(list.waits(Semaphore.take(turn, 1)), () => Effect.gen(function* () {
      if (isClosing(registry)) return yield* new HostClosed()
      const found = yield* revisions.locked(() => Effect.sync(now))
      yield* list.reasonFor(operations(found))
      return done(yield* carryOut(list, found, scope, pruning))
    }), () => Semaphore.release(turn, 1)))).pipe(Effect.catchTag("OperationRejected", Effect.die)) // no gate is asked about the list itself
  }

  /** A plugin given by its id alone is one of this realm. */
  const operationsIn = <E>(into: Target<E>): RealmOperations<PluginRef, E> => {
    const idOf = (ref: PluginRef): PluginId => typeof ref === "string" ? { id: ref, realm: into.id } : ref
    const leases = Effect.map(into.realm, (realm) => leasesIn(realm))
    return {
      install: (def, options) => installs(oversight.byCaller(options), into, def, options),
      remove: (ref, options) => onNamed({ operation: "remove" }, idOf(ref), options),
      replace: (def, { config, onFailure = "stay-failed", ...options } = {}) =>
        onNamed({ operation: "replace", def, config: ownConfig(config), ...(onFailure !== "stay-failed" && { fallback: { def: onFailure.rollback } }) }, idOf(def.id), options),
      reconfigure: (ref, to, options) => onNamed({ operation: "reconfigure", config: { override: to === "source" ? undefined : { raw: copied(to.config) } } }, idOf(ref), options),
      restart: (ref, options) => onNamed({ operation: "restart" }, idOf(ref), options),
      disable: (ref, options) => onNamed({ operation: "disable" }, idOf(ref), options),
      enable: (ref, options) => onNamed({ operation: "enable" }, idOf(ref), options),
      retry: (ref, options) => onNamed({ operation: "retry" }, idOf(ref), options),
      abort: (ref, options) => abort(idOf(ref), options),
      retryCleanup: (ref, options) => onNamed({ operation: "retryCleanup" }, idOf(ref), options),
      use: (key, run, options) => Effect.flatMap(leases, (from) => from.useAll([key], (get) => run(get(key)), options)),
      useAll: (keys, run, options) => Effect.flatMap(leases, (from) => from.useAll(Object.values(keys), (get) => run(servicesOf(keys, get)), options)),
      lease: (keys) => Effect.flatMap(leases, (from) => Effect.map(from.lease(Object.values(keys)), (get) => servicesOf(keys, get))),
      inspect: (ref) => revisions.between((revision): Effect.Effect<PluginInspection, UnknownPlugin | HostClosed> => {
        if (isClosing(registry)) return Effect.fail(new HostClosed())
        const plugin = idOf(ref), r = find(registry, plugin)
        if (r === undefined) return Effect.fail(new UnknownPlugin(plugin))
        return Effect.succeed(inspectionOf(registry, r, revision))
      })
    }
  }
  const realmHandle = (id: string): RealmHandle => ({ id, ...operationsIn({ id, realm: realmNamed(id) }) })

  const host: Host = {
    ...operationsIn({ id: DEFAULT, realm: Effect.succeed(defaultRealm) }),
    reconcile,
    defineRealm: (id, given, asked) => {
      const realm = realmOf(id, given)
      const check = Effect.suspend((): Effect.Effect<void, InvalidRealm | DuplicateRealm> => {
        const owned = [HOST_SERVICE, Events.key].find((serviceId) => realm.isolated.has(serviceId))
        if (owned !== undefined) return Effect.fail(new InvalidRealm({ id, reason: `${owned} belongs to the host: every realm shares it` }))
        return realms.has(id) ? Effect.fail(new DuplicateRealm({ id })) : Effect.void
      })
      return oversight.byCaller(asked)("defineRealm", { target: { id, realm: id }, check }, () => Effect.map(revisions.commit((): Effect.Effect<RealmHandle, InvalidRealm | DuplicateRealm | HostClosed> =>
        isClosing(registry) ? Effect.fail(new HostClosed()) : Effect.andThen(check, Effect.sync(() => { realms.set(id, realm); return realmHandle(id) }))), done))
    },
    realm: (id) => Effect.map(realmNamed(id), () => realmHandle(id)),
    snapshot: Effect.suspend(() => revisions.snapshot),
    changes,
    events: Stream.suspend(() => revisions.events),
    shutdown: ({ timeout = options.shutdownTimeout, ...asked } = {}) => Effect.suspend(() => end && Deferred.isDoneUnsafe(end.report) ? Deferred.await(end.report) : oversight.byCaller(asked)("shutdown", { check: mayClose }, ({ origin }) => Effect.andThen(mayClose, shutdown(origin, timeout, false))).pipe(Effect.catchTag(["HostClosed", "AuditUnavailable", "OperationRejected"], Effect.die))), // neither a missing record nor a gate keeps a host from closing,
    acknowledgeAuditDegraded: (options) => oversight.byCaller(options)("acknowledgeAuditDegraded", {}, () => revisions.locked(({ commit }): Effect.Effect<Outcome<void, HostClosed>, HostClosed> => {
      if (isClosing(registry)) return Effect.fail(new HostClosed())
      // Its request is written, and so is every record before it.
      if (audit?.degraded !== undefined) return commit(() => Effect.sync(() => { audit.degraded = undefined; return DONE }))
      return Effect.succeed(NOOP)
    })),
    controls: Effect.sync(() => ({ ...options.controls, ...(audit && { auditPosition: { lastWritten: audit.lastWritten, lastNumbered: audit.lastNumbered } }) })),
    awaitIdle: ({ timeout } = {}) => Effect.gen(function* () {
      const [waiting] = [...Option.toArray(yield* CurrentTransition), ...(yield* HeldPlugins)]
      if (waiting) return yield* new WouldDeadlock(waiting)
      if (isClosing(registry)) return yield* new HostClosed()
      const idle = changes.pipe(Stream.filter((s) => !s.plugins.some(isMoving)), Stream.runHead,
        Effect.flatMap((s) => isClosing(registry) || Option.isNone(s) ? Effect.fail(new HostClosed()) : Effect.succeed(s.value)))
      return yield* timeout === undefined ? idle
        : Effect.timeoutOrElse(idle, { duration: timeout, orElse: () => Effect.flatMap(revisions.snapshot, (snapshot) => Effect.fail(new IdleTimeout({ snapshot }))) })
    })
  }

  // Closed after the plugins have stopped, as a scope closes last in, first out; like theirs, its cleanup may not hold up the host for ever.
  const busScope = yield* Scope.make()
  yield* Effect.addFinalizer(() => Effect.flatMap(Effect.forkDetach(Scope.close(busScope, Exit.void)), (closing) => awaitWithin(closing, options.closeTimeout)))
  const bus = makeBus({ ...options, scope: busScope, tell: (event) => revisions.report((w) => { w.event(event) }) })
  const registry: Registry & { life: Life } = { base: Context.add(options.base(host), Events, bus), realms, shared: options.shared, plugins, life: { state: "open" } }
  const leasesIn = makeLeases(registry, () => telemetry.time("hold"), (serviceId, plugin) => revisions.report((w) => { w.event({ type: "lease-timeout", ...(plugin && { plugin }), serviceId }) }))
  // Everything above uses it only once the host runs.
  const revisions: Revisions = yield* makeRevisions({ hostId: options.hostId, eventBuffer: options.eventBuffer, audit, complete, snapshotAt, observe: telemetry.record })
  // Forked before the shutdown finalizer is added: scopes close last-in first-out, so every plugin has stopped before this closes.
  const activationScopes = yield* Scope.fork(yield* Effect.scope, "sequential")
  yield* Effect.addFinalizer(() => Effect.suspend(() => {
    const begun = end && Deferred.isDoneUnsafe(end.report) ? Effect.void : oversight.closing(({ origin }) => shutdown(origin, options.shutdownTimeout, true))
    // The outcome of a shutdown that somebody else asked for may still be on its way: after this the writer takes no more.
    return Effect.andThen(begun, Effect.andThen(Effect.suspend(() => Deferred.await(present(end, "the close").over)), oversight.settledUp))
  }))
  // The snapshot after the last would have to be another.
  if (audit) audit.changed = onItsOwn(revisions.locked(({ commit }) => registry.life.state === "closed" || Equal.equals(shownAudit, { state: trailOf(audit), dropped: audit.dropped }) ? Effect.void : commit(nothing)))
  return host
})
