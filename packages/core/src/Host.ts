// The host: its members, and how plugins are installed, built, mounted and closed (references/core behaviours 03 to 05 and 14, 13 for events and `inspect`, and 12 for the close of its scope).
import { Cause, Clock, Deferred, Duration, Effect, Equal, Exit, Option, Scope, Stream, Context } from "effect"
import { type AuditUnavailable, CleanupError, type ConfigFingerprintUnavailable, ConfigInvalid, Conflict, DuplicateRealm, HostClosed, IdleTimeout, OperationRejected, ReplaceError, ReplaceRolledBack, UnknownPlugin, UnknownRealm, WaitTimeout, WouldDeadlock, type InstallError, InvalidRealm, type LeaseRevoked, type LeaseTimeout, type Refusal, type RemoveError, type ServiceUnavailable, type StopError } from "./Errors.js"
import type { HostControls } from "./Controls.js"
import { Events, makeBus } from "./EventBus.js"
import type { HostEvent } from "./Events.js"
import type { ChildHandle, InstallOptions, PluginHandle, RemoveOptions } from "./Handle.js"
import { HeldPlugins, makeLeases, type UseOptions } from "./Lease.js"
import { correlated, correlation, following, origin, type AttributionPolicy, type OperationContext, type OperationOptions, type Origin } from "./Attribution.js"
import type { ConfigFingerprinter } from "./ConfigFingerprinter.js"
import { makeConfigurations, ownFrom, ownOf, type ConfigSource, type Found } from "./Configuration.js"
import { checkDefinition } from "./internal/definition.js"
import type { AuditRecord } from "./Audit.js"
import { showing, type AuditWriter } from "./AuditWriter.js"
import { only } from "./internal/only.js"
import { present } from "./internal/present.js"
import { servicesOf } from "./internal/servicesOf.js"
import { onItsOwn, rescued } from "./internal/rescued.js"
import type { OperationGate } from "./OperationGate.js"
import { makeOperations, type Operations } from "./Operations.js"
import { DONE, done, makeOversight, NOOP, type Ask } from "./Oversight.js"
import type { Asked } from "./Legality.js"
import { unwantedOf, verdictOnBuild, type Unwanted } from "./Ending.js"
import { awaitWithin, build, type BuildFailure, closeFailed, HOST_DIED, keeping, remainsOf } from "./Lifecycle.js"
import { CurrentTransition, heldHere } from "./CodeContext.js"
import type { DesiredPlugin } from "./Desired.js"
import { inspectionOf, outcomeOf, reasonOf, snapshotOf } from "./Observation.js"
import { makePlaces } from "./Places.js"
import type * as Plugin from "./Plugin.js"
import { makeRuntime, watchHealth } from "./PluginRuntime.js"
import { DEFAULT, defaultRealm, HOST_SERVICE, keyOf, realmOf, type Realm, type RealmOptions } from "./Realm.js"
import { makeReconcile, type ReconcileError, type ReconcileOptions, type ReconcileReport } from "./Reconcile.js"
import { ActivePlugin, become, buildOf, conflict, isBuilding, isBusy, isOver, isQueued, isUp, leakOf, nameOf, pendingOf, untilAtRest, type Activation, type Active, type Building, type Built, type Drive, type Outcome, type Owner, type Registration, type Status } from "./Registration.js"
import { availableIn, checkInstall, fateOf, find, isClosing, isInstalled, isRequiredBy, missing, resolve, verdictOnSignal, waitsFor, type Life, type Registry } from "./Resolver.js"
import { makeRevisions, type Revisions, type UnderLock, type Writer } from "./Revisions.js"
import { makeStops, type Stops } from "./Stops.js"
import { identified, makeTelemetry } from "./Telemetry.js"
import { about, makeTransitions, up, type Transitions } from "./Transitions.js"
import type { CloseReport, Health, HostSnapshot, PluginFailure, PluginId, PluginInspection, PluginRef, PluginSnapshot } from "./Snapshot.js"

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

/** Time that has passed since, which setting the wall clock does not change (BEH-BR-209). */
const stopwatch = Effect.map(Clock.monotonicTimeNanos, (began) => Effect.map(Clock.monotonicTimeNanos, (now) => Duration.nanos(now - began)))
const wholeMillis = (time: Duration.Duration) => Math.round(Duration.toMillis(time))
/** Of a snapshot: it is on its way to another state. A parked stop waits for a call, and a cleanup that runs again shows as `failed`. */
const isMoving = (x: PluginSnapshot) => x.state === "starting" || (x.state === "stopping" && !x.parked)

export const makeHost = (options: HostConfig): Effect.Effect<Host, never, Scope.Scope> => Effect.gen(function* () {
  const plugins = new Map<string, Registration>(), realms = new Map([[DEFAULT, defaultRealm]]), telemetry = makeTelemetry(yield* Effect.context<never>())
  let activations = 0
  const { audit } = options, closeBegun = Deferred.makeUnsafe<void>()
  const configurations = makeConfigurations({ source: options.config, buildTimeout: options.buildTimeout, fingerprinter: options.fingerprinter, fingerprintTimeout: options.controls.fingerprintTimeout })
  /** For a record that others follow from before it is written. Without a sink there is none, and no identifier is used up. */
  const nextRecordId = audit ? options.nextId : Effect.undefined
  /** The audit state as the latest snapshot shows it. */
  let shownAudit: HostSnapshot["audit"] = showing(audit, "dropped")

  // ---- observation
  const snapshotAt = (revision: number): HostSnapshot => ({
    hostId: options.hostId, revision, plugins: Array.from(plugins.values(), (r) => snapshotOf(registry, r, options.staleFailureLimit)),
    availableServiceIds: availableIn(registry, present(realms.get(DEFAULT), "the default realm")),
    realms: Array.from(realms.values(), (realm) => ({ id: realm.id, isolatedServiceIds: [...realm.isolated].sort(), availableServiceIds: availableIn(registry, realm) })),
    audit: shownAudit
  })

  // ---- records
  /** A text of the plugin's own, which only the application can know to be fit for a record. */
  const redacted = (_tag: string, message: string): NonNullable<AuditRecord["error"]> => {
    try { return { _tag, message: String(options.auditMessage(message)) } } catch { return { _tag, message: "withheld: auditMessage failed" } }
  }
  const follows = (w: Writer, r: Registration, status: Status) => {
    if (status.state === "waiting") w.after(watchForStall(r))
    if (status.state === "active") {
      const { running } = status, { signal } = running
      // Its own failure came while a stop ran that was then aborted.
      w.after(signal ? revisions.locked((under) => breakDown(under, r, running, () => signal)) : checkingHealth(r, status))
    }
  }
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
    const trail = audit.trail()
    if (trail.state !== shownAudit.state) w.event(trail.state === "recording" ? { type: "audit-acknowledged" } : { type: "audit-degraded", message: trail.why })
    shownAudit = showing(audit, "dropped")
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

  const driveFor = ({ under }: Unwanted): Drive => under.kind === "removal" ? under.drive : alone(under.origin)

  /** It is active with what it has built, or stops at once: then under the drive that this yields. */
  const publishBuilt = (r: Registration, running: Activation, built: Built, durationMs: number, mine: Origin) => revisions.locked(({ commit }): Effect.Effect<"broke" | "active" | Drive> => {
    const verdict = verdictOnBuild(registry, r, running, mine)
    switch (verdict.kind) {
      case "broke": return Effect.succeed("broke")
      case "discarded": return commit((w) => Effect.sync(() => {
        const { system, why } = verdict.unwanted, drive = driveFor(verdict.unwanted)
        buildFinished(w, r, "success", durationMs, true)
        move(w, r, { state: "stopping", running, built, phase: "closing", system, drive, childGone: false, awaitedBy: pendingOf(r) }, why)
        return drive
      }))
      case "goes up": return commit((w) => Effect.sync(() => {
        buildFinished(w, r, "success", durationMs, false)
        note(w, "system-start", r, mine)
        move(w, r, up(running, built), { trigger: "system" })
        return "active"
      }))
    }
  })
  /** It built without a failure of its own, and has reported itself broken meanwhile. */
  const brokeWhileBuilding = ({ signal }: Activation, otherwise = "unknown error"): BuildFailure => {
    const message = signal?.message ?? otherwise
    return { message, failure: { phase: "activation", code: "RuntimeFailed", message }, end: (clear) => Effect.as(clear, []) }
  }
  /** Clears what a failed build leaves: its children, then its scope. */
  const clearFailed = (r: Registration, { config, running }: Building, broken: BuildFailure, durationMs: number, mine: Origin) => Effect.gen(function* () {
    const { failure } = broken
    let unwanted: Unwanted | undefined, drive = alone(mine)
    yield* revisions.report((w) => {
      unwanted = unwantedOf(registry, r, running, mine)
      if (unwanted) drive = driveFor(unwanted)
      become(w, r, { state: "starting", phase: "clearing", activation: running.number, running, config, drive, awaitedBy: pendingOf(r) })
      if (failure.code === "ConfigInvalid") w.event({ type: "config-rejected", ...about(r), message: failure.message })
      buildFinished(w, r, failure.code === "BuildTimeout" ? "interrupted" : "failure", durationMs, unwanted !== undefined)
    })
    // It has left its place.
    yield* places.refill
    const leaks = yield* following(drive.origin)(closeFailed(r, running, broken, clear(r, drive), options.closeTimeout))
    // A discarded build has not failed its plugin; what it leaked has.
    const remains = unwanted && leaks.length === 0 ? remainsOf(undefined, []) : remainsOf(failure, leaks)
    yield* following(drive.origin)(ended(r, running, remains, unwanted?.why))
  })
  const buildOnce = (r: Registration, building: Building): Effect.Effect<void> => Effect.gen(function* () {
    const { running } = building, mine = yield* origin, owner: Owner = { registration: r, running }
    // Without an end: whoever waits for a service there would else ask again and again once the host has closed.
    const [took, result] = yield* Effect.timed(build(r, building, makeRuntime(r, running, signal(r, running), leasesIn(r.realm), Stream.concat(changes, Stream.never), mount(owner, mine)), options))
    const durationMs = wholeMillis(took)
    if (Exit.isFailure(result)) return yield* clearFailed(r, building, Option.getOrElse(Exit.findErrorOption(result), () => brokeWhileBuilding(running)), durationMs, mine)
    const outcome = yield* publishBuilt(r, running, result.value, durationMs, mine)
    if (outcome === "active") return
    yield* outcome === "broke" ? clearFailed(r, building, brokeWhileBuilding(running), durationMs, mine) : discard(r, running, outcome)
  })
  const activate = (r: Registration, building: Building): Effect.Effect<void> => rescued(buildOnce(r, building), Effect.suspend(() => {
    const { running } = building
    // Its build is over, however far it came: it is cleared like one that has failed.
    if (buildOf({ registration: r, running })) return rescued(Effect.flatMap(origin, (mine) => clearFailed(r, building, brokeWhileBuilding(running, HOST_DIED), 0, mine)), giveUpOn(r, running))
    // It is up, and only the news of that was lost.
    return isUp({ registration: r, running }) ? onItsOwn(revisions.commit(nothing)) : giveUpOn(r, running)
  }))

  // ---- a plugin that breaks while it runs (behaviour 10)
  /** Stops a plugin that reported itself broken, dependents first, unless another stop came before. `signalled` yields its signal, as part of the change. */
  const breakDown = ({ commit }: UnderLock, r: Registration, running: Activation, signalled: (w: Writer) => NonNullable<Activation["signal"]>): Effect.Effect<void> => Effect.gen(function* () {
    const { status } = r
    if (status.state !== "active" || status.running !== running) return
    // A root: what follows names this very record.
    const correlationId = yield* correlation, from: Origin = { correlationId, recordId: yield* nextRecordId }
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
      const signalled = (w: Writer) => running.signal = { message, seq: w.event({ type: "runtime-failure", ...about(r), message }) }
      switch (verdictOnSignal(registry, { registration: r, running }).kind) {
        case "ignored": return Effect.void
        case "fails the build": return Effect.sync(() => { running.signal = { message } })
        case "breaks down": return breakDown(under, r, running, signalled)
        case "is kept": return under.report(signalled)
      }
    })))


  // ---- children (behaviour 14)
  const register = (w: Writer, r: Registration): PluginHandle => {
    plugins.set(keyOf(nameOf(r)), r)
    w.event({ type: "plugin-installed", ...about(r), state: r.status.state })
    if (r.status.state === "waiting") w.after(watchForStall(r))
    return handleOf(r)
  }
  const queued = (): Status => ({ state: "starting", phase: "queued", activation: ++activations })
  const firstStatus = (realm: Realm, def: Plugin.Any, disabled: boolean): Status => disabled ? { state: "disabled" } : missing(registry, realm, def).length > 0 ? { state: "waiting" } : queued()

  const mount = (owner: Owner, cause: Origin): Plugin.RuntimeShape["install"] => (def, { config, disabled = false, intercept, realm: into = owner.registration.realm.id } = {}) => Effect.uninterruptible(Effect.gen(function* () {
    const { registration: parent, running } = owner, { override } = ownOf(config)
    const wraps: Registration["intercept"] = intercept ? { source: "install", list: [...intercept] } : { source: "inherited", list: parent.intercept.list }
    const mounted: Origin = { correlationId: cause.correlationId, recordId: yield* nextRecordId }
    // Before it is there: it has to go also when the news of its mount is lost.
    let child: Registration | undefined
    yield* Scope.addFinalizer(yield* Effect.scope, Effect.suspend(() => child ? unmounted(child) : Effect.void))
    const { handle, r } = yield* following(mounted)(revisions.commit((w): Effect.Effect<{ readonly handle: PluginHandle; readonly r: Registration }, InstallError | Conflict | HostClosed> => {
      if (isClosing(registry)) return Effect.fail(new HostClosed())
      if (isOver(owner)) {
        // One that is gone keeps the status of its last stop.
        const why = isInstalled(registry, parent) && parent.status.state === "stopping" && parent.status.running === running ? reasonOf(registry, parent, parent.status) : "activation-over"
        return Effect.fail(why === "shutdown" ? new HostClosed() : conflict(parent, why))
      }
      return Effect.flatMap(realmNamed(into), (realm) => {
        const named = { ...def, id: `${parent.def.id}/${def.id}` }, error = checkDefinition(def) ?? checkInstall(registry, { realm, parent: owner }, named, disabled)
        if (error) return Effect.fail(error)
        const r: Registration = { def: named, realm, parent: { ...owner, mounted, bond: { state: "kept" } }, intercept: wraps, discardedFailures: 0, ...(override && { override }), status: firstStatus(realm, named, disabled) }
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
    const parent = present(r.parent, "the parent of a child"), { mounted } = parent, from: Origin = asked ? { correlationId: yield* correlation, recordId: yield* nextRecordId } : mounted
    yield* following(from)(revisions.locked(({ commit }) => stays() ? commit((w) => Effect.sync(() => {
      const { status } = r, drive = alone(from)
      if (asked) {
        const { actor: { display, id, kind }, reason } = asked
        note(w, "unmount-requested", r, { ...from, recordId: mounted.recordId }, { requestedBy: { actor: { id, kind, ...only("display", display) }, ...only("reason", reason) } }, from.recordId)
      }
      parent.bond = { state: "leaving", by, drive }
      const waitFor = (running: Activation) => { w.after(awaitGone(r, running, drive)) }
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

  // ---- the close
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
        live.push(untilAtRest(r))
        closeDown(w, r, drive)
      }
      return Effect.succeed(live)
    })
    yield* Effect.all(live, { concurrency: "unbounded", discard: true })
    // One that was given up may have ended without a word: this tells of it, and that the host has closed.
    if (registry.life.state !== "closed") yield* revisions.commit(nothing)
    yield* oversight.endLists(Duration.subtract(Duration.fromInputUnsafe(timeout), yield* passed))
    const report: CloseReport = {
      stopped: told.stopped,
      failed: [
        ...Array.from(told.overran, ([r, leases]) => ({ ...nameOf(r), cause: "drain" as const, message: `${leases} still in use after ${Duration.toMillis(options.drainTimeout)} ms` })),
        // Only a leak outlives the close.
        ...Array.from(plugins.values()).flatMap((r) => r.status.state === "failed" ? [{ ...nameOf(r), cause: "cleanup" as const, message: r.status.failure.message }] : [])
      ],
      forced: Array.from(told.forced, nameOf), durationMs: wholeMillis(yield* passed), audit: showing(audit, "lastWritten")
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
    const given = ownOf(config), list = [...intercept], target: PluginId = { id: def.id, realm: into.id }
    const check = Effect.flatMap(into.realm, (realm): Effect.Effect<Found, Exclude<InstallError, UnknownRealm> | ConfigFingerprintUnavailable> => {
      const error = checkInstall(registry, { realm }, def, disabled)
      return error ? Effect.fail(error) : configurations.ofInstall(target, given)
    })
    return ask("install", { target, installed: installedAs(() => find(registry, target)), def, check }, (call) => Effect.map(revisions.commit((w): Effect.Effect<PluginHandle, Exclude<InstallError, UnknownRealm> | E | ConfigFingerprintUnavailable | HostClosed> => {
      if (isClosing(registry)) return Effect.fail(new HostClosed())
      return Effect.flatMap(into.realm, (realm) => {
        const error = checkInstall(registry, { realm }, def, disabled), { override } = call.config ?? given
        if (error) return Effect.fail(error)
        return Effect.succeed(register(w, { def, realm, intercept: { source: "install", list }, ...only("scope", scope), discardedFailures: 0, ...(override && { override }), status: firstStatus(realm, def, disabled) }))
      })
    }), done))
  }

  /** A build that waits for an operation gives its place back meanwhile: that may have to wait for another build (BEH-BR-124). */
  const lendingHere = <A, E>(wait: Effect.Effect<A, E>): Effect.Effect<A, E> => Effect.flatMap(Effect.zipWith(CurrentTransition, ActivePlugin, (step, owner) => Option.isSome(step) ? owner : Option.none()), Option.match({
    onNone: () => wait, onSome: (owner) => places.lend(() => buildOf(owner))(wait)
  }))
  const on = <R extends Asked>(request: R, find: () => Registration | undefined, target: PluginId, options?: RemoveOptions) => operations.operate(oversight.byCaller(options), request, find, target, options)
  const onNamed = <R extends Asked>(request: R, target: PluginId, options?: RemoveOptions) => on(request, () => find(registry, target), target, options)

  /** A plugin given by its id alone is one of this realm. */
  const operationsIn = <E>(into: Target<E>): RealmOperations<PluginRef, E> => {
    const idOf = (ref: PluginRef): PluginId => typeof ref === "string" ? { id: ref, realm: into.id } : ref
    const leases = Effect.map(into.realm, (realm) => leasesIn(realm))
    return {
      install: (def, options) => installs(oversight.byCaller(options), into, def, options),
      remove: (ref, options) => onNamed({ operation: "remove" }, idOf(ref), options),
      replace: (def, { config, onFailure = "stay-failed", ...options } = {}) =>
        onNamed({ operation: "replace", def, config: ownOf(config), ...(onFailure !== "stay-failed" && { fallback: { def: onFailure.rollback } }) }, idOf(def.id), options),
      reconfigure: (ref, to, options) => onNamed({ operation: "reconfigure", config: ownFrom(to) }, idOf(ref), options),
      restart: (ref, options) => onNamed({ operation: "restart" }, idOf(ref), options),
      disable: (ref, options) => onNamed({ operation: "disable" }, idOf(ref), options),
      enable: (ref, options) => onNamed({ operation: "enable" }, idOf(ref), options),
      retry: (ref, options) => onNamed({ operation: "retry" }, idOf(ref), options),
      abort: (ref, options) => operations.abort(oversight.byCaller(options), idOf(ref)),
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
    reconcile: (desired, options) => lendingHere(reconcile(desired, options)),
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
      // Its request is written, and so is every record before it. The latch stays set for what was lost since.
      if (audit?.trail().state === "degraded") return commit(() => Effect.sync(() => { audit.acknowledge(); return DONE }))
      return Effect.succeed(NOOP)
    })),
    controls: Effect.sync(() => {
      const trail = audit?.trail()
      return { ...options.controls, ...(trail && { auditPosition: { lastWritten: trail.lastWritten, lastNumbered: trail.lastNumbered } }) }
    }),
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
  const transitions = makeTransitions({ registry, plugins, revision: revisions.current, redacted, follows }), { drop, failed, installedAs, move, note }: Transitions = transitions
  const stops: Stops = makeStops({
    registry, revisions, transitions, telemetry, drainTimeout: options.drainTimeout, closeTimeout: options.closeTimeout, nextRecordId, closeBegun: Deferred.await(closeBegun),
    // Each needs the other: an operation begins a stop, and the end of that carries the operation out. No stop ends before both are there.
    fulfil: (...end) => operations.fulfil(...end)
  })
  const { alone, awaitGone, beginStop, clear, closeDown, discard, ended, giveUpOn, told } = stops
  const operations: Operations = makeOperations({ registry, revisions, transitions, stops, configurations, undoing: oversight.undoing, drainTimeout: options.drainTimeout, queued, lending: lendingHere })
  const reconcile = makeReconcile({
    registry: () => registry, between: (read) => revisions.between(read), byList: oversight.byList, operate: operations.operate,
    install: (ask, { realm }, def, options, scope) => installs(ask, { id: realm, realm: realmNamed(realm) }, def, options, scope)
  })
  // Forked before the shutdown finalizer is added: scopes close last-in first-out, so every plugin has stopped before this closes.
  const activationScopes = yield* Scope.fork(yield* Effect.scope, "sequential")
  yield* Effect.addFinalizer(() => Effect.suspend(() => {
    const begun = end && Deferred.isDoneUnsafe(end.report) ? Effect.void : oversight.closing(({ origin }) => shutdown(origin, options.shutdownTimeout, true))
    // The outcome of a shutdown that somebody else asked for may still be on its way: after this the writer takes no more.
    return Effect.andThen(begun, Effect.andThen(Effect.suspend(() => Deferred.await(present(end, "the close").over)), oversight.settledUp))
  }))
  // The snapshot after the last would have to be another.
  if (audit) audit.onLoss(onItsOwn(revisions.locked(({ commit }) =>
    registry.life.state === "closed" || Equal.equals(shownAudit, showing(audit, "dropped")) ? Effect.void : commit(nothing))))
  return host
})
