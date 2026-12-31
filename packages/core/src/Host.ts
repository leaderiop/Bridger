// The host: its members, and how plugins are installed and closed (references/core behaviours 03 and 04, 13 for events and `inspect`, and 12 for the close of its scope).
import { NO_CALLS, type CallLogWriter } from "./CallLogWriter.js"
import type { CapabilityPolicyShape } from "./Capability.js"
import { makeCaptures } from "./Captures.js"
import { HashSet, Clock, Deferred, Duration, Effect, Equal, Exit, Option, Scope, Stream, Context } from "effect"
import type { AccessPolicyShape } from "./AccessPolicy.js"
import { type AuditUnavailable, CleanupError, type ConfigFingerprintUnavailable, ConfigInvalid, Conflict, DuplicateRealm, EntriesRejected, HostClosed, NotActive, RealmInUse, RemoveAllFailed, ReplaceRolledBack, ServiceUnavailable, SettleTimeout, UnknownPlugin, UnknownRealm, WouldDeadlock, type DefinitionError, type InstallError, InvalidRealm, type LeaseError, type Refusal, type RemoveError, type StopError, type UseError } from "./Errors.js"
import { Annotation, withinDeadline } from "./Annotations.js"
import { makeBuilds, type Builds } from "./Builds.js"
import { makeClose, type Close } from "./Close.js"
import { makeChildren, type Children } from "./Children.js"
import type { HostControls } from "./Controls.js"
import { Events, makeBus } from "./EventBus.js"
import type { HostEvent } from "./Events.js"
import { ACTIVE, INSTALL, OPERATION, STOP, TIMEOUT, type ActiveOptions, type InstallOptions, type PluginHandle, type StopOptions } from "./Handle.js"
import { unreadIn, type LazyTrigger } from "./internal/manifest.js"
import type { Arrangement } from "./Arrangement.js"
import { CONTRIBUTORS, LINK_WAKE, WAKE, type HostLink, type WakeOptions, type WakeReport } from "./HostLink.js"
import { CurrentInjection } from "./Injection.js"
import { Plugins } from "./Installed.js"
import { contributorsToCome, declaredIn, listenersToCome, makeLazies, type Lazies } from "./Lazy.js"
import { HeldPlugins, makeLeases, stillHeld, type LeaseOptions, type ServiceOptions } from "./Lease.js"
import { CurrentCorrelation, type AttributionPolicy, type OperationContext, type OperationOptions } from "./Attribution.js"
import type { ConfigFingerprinter } from "./ConfigFingerprinter.js"
import type { ConfigSource } from "./ConfigSource.js"
import { makeConfigurations, ownAsFound, ownFrom, ownOf, type Found } from "./Configuration.js"
import { NextConfig, type KeptConfig } from "./NextConfig.js"
import type { AuditRecord } from "./Audit.js"
import { showing, type AuditWriter } from "./AuditWriter.js"
import { only } from "./internal/only.js"
import { idProblem } from "./internal/idProblem.js"
import type { ErrorOf } from "./internal/operationErrors.js"
import { checkNames, withNames, type Names } from "./internal/options.js"
import { present } from "./internal/present.js"
import { servicesOf } from "./internal/servicesOf.js"
import { madeRegistries } from "./internal/contributors.js"
import { onItsOwn } from "./internal/rescued.js"
import type { OperationGate } from "./OperationGate.js"
import { makeOfferCallEntry, type OfferCallEntry } from "./OfferCallEntry.js"
import { makeOperations, type Operations } from "./Operations.js"
import { DONE, done, makeOversight, NOOP, type Ask } from "./Oversight.js"
import { isStop, type Given } from "./Legality.js"
import { awaitWithin } from "./Lifecycle.js"
import { CurrentTransition, heldHere } from "./CodeContext.js"
import type { DesiredPlugin } from "./Desired.js"
import { inactiveIn, inspectionOf, isComingBack, isHeldUp, isAwaited, isUnsettled, snapshotOf, withMembers } from "./Observation.js"
import * as Plugin from "./Plugin.js"
import { makeRuntime } from "./PluginRuntime.js"
import { defaultRealm, hears, HOST_SERVICE, REALM, realmOf, type Realm, type RealmOptions } from "./Realm.js"
import { dependentsFirst, failingFor, isOfList, makeReconcile, RECONCILE, wrongWith, type ReconcileError, type ReconcileFailure, type ReconcileOptions, type ReconcileReport } from "./Reconcile.js"
import { policyWithin, UNBOUND } from "./Policy.js"
import { callingRealm, callingOwner } from "./Principal.js"
import { ActivePlugin, isOver, nameOf, type Outcome, type Own, type Owner, type Registration } from "./Registration.js"
import { refusalOf, type RefusalListShape } from "./RefusalList.js"
import { absentProvider, available, checkInstall, find, inactiveOf, isClosing, isInstalled, isProvided, type BaseServices, type Life, type Registry, resolve, standing, untilLimit, upAfter, withService } from "./Resolver.js"
import { makeRevisions, type Revisions, type Writer } from "./Revisions.js"
import { CurrentScheduler } from "./Scheduler.js"
import { makeStops, type Stops } from "./Stops.js"
import { identified, makeTelemetry } from "./Telemetry.js"
import { makeTransitions, type Transitions } from "./Transitions.js"
import { DEFAULT, isMoving, type CloseReport, type HostSnapshot, type PluginId, type PluginInspection, type PluginRef, type RealmSnapshot, snapshotOfRealm } from "./Snapshot.js"
import { serviceIdsOf, toCaller, toPlugin } from "./Wrapping.js"

/** What the new definition gets. The plugin may already have a configuration of its own, so it has to be said, but for a definition that is known to have no schema. */
type GivenConfig<Raw> = [Raw] extends [never] ? { readonly config?: NextConfig<never> | KeptConfig } : { readonly config: NextConfig<NoInfer<Raw>> | KeptConfig }
export interface ReplaceOptions extends StopOptions {
  /**
   * Put in the place of the new definition should that fail to start, once, with the configuration that the plugin has now. If that
   * does not fit, the call fails with `ConfigInvalid` before anything stops. The call then waits for the new build, and until the plugins
   * that need this one have started again, or cannot. That is a second replacement, not an undo: its build runs its effects again.
   * Without it the plugin stays `failed`.
   */
  readonly rollback?: Plugin.Installable
}

type Fallback = Plugin.Installable | undefined
/** `ReplaceRolledBack` only of a call that names a `rollback`. */
type Replaced<Rollback extends Fallback, Raw = unknown, E = never> = Effect.Effect<PluginHandle<Raw>, E | StopError | DefinitionError | ConfigInvalid | ConfigFingerprintUnavailable | ([Rollback] extends [undefined] ? never : ReplaceRolledBack)>

/** Whether the call can fail with this, as `Replaced` says of it. */
/** On a handle, and on a copy of one: what it stands for. A symbol, as it is for the host alone. */
const INSTALLATION = Symbol("@bridger/core/installation")
interface Bound { readonly [INSTALLATION]: () => Registration | undefined }
const isBound = (ref: object): ref is Bound => INSTALLATION in ref
const LEASE: Names<LeaseOptions> = { waitFor: true }, USE: Names<ServiceOptions> = { ...TIMEOUT, ...LEASE }
const isErrorWith = <Rollback extends Fallback>(rollback: Rollback | undefined, error: ErrorOf<"replace">): error is Effect.Error<Replaced<Rollback>> => error._tag !== "ReplaceRolledBack" || rollback !== undefined

type Instead<Raw, Options> = [Raw] extends [never] ? [options?: Options] : [options: Options]
export type Replace<E = never> = <Raw, Rollback extends Fallback = undefined>(plugin: Plugin.Configured<Raw> | Plugin.Lazy<Raw>, ...how: Instead<Raw, GivenConfig<Raw> & StopOptions & { readonly rollback?: Rollback }>) => Replaced<Rollback, Raw, E>

export interface ShutdownOptions extends OperationOptions {
  /** How long the whole close may take, as `BridgerOptions.timeouts.shutdown` says. Default: that. */
  readonly timeout?: Duration.Input
}

/**
 * What can be done with the plugins and services of one realm. `Ref` names a plugin; `E` is how a call fails when there is no
 * such realm.
 */
export interface RealmOperations<E> {
  /**
   * Registers the plugin and returns; it does not wait for the build. Providers may be installed in any order: a plugin
   * starts by itself once all it requires is active. A plugin that cannot start is a state, not an error of this call.
   */
  readonly install: <Raw>(plugin: Plugin.Configured<Raw> | Plugin.Lazy<Raw>, options?: InstallOptions<NoInfer<Raw>>) => Effect.Effect<PluginHandle<Raw>, InstallError | E>
  /**
   * Stops the plugin, after every plugin that uses it, and forgets it. Those others stay installed and wait for another
   * provider. New calls are refused at once; running ones may finish. Interrupting the caller does not stop the removal.
   * A plugin whose cleanup had failed is only forgotten: the call acknowledges the leak, `retryCleanup` may still close it.
   * Removal does not unload code.
   */
  readonly remove: (ref: PluginRef, options?: StopOptions) => Effect.Effect<void, RemoveError | E>
  /**
   * Removes every plugin of the realm, for `Host` that is "default" and no other, whoever installed it, each as `remove` does, with a request and a record of its own. They go at the same
   * time, but for a provider: that goes after those that need it. A child goes with its parent. When some cannot be removed the call fails with all of
   * them once the others are gone: call it again. What somebody installs meanwhile is left alone.
   */
  readonly removeAll: (options?: StopOptions) => Effect.Effect<void, ReconcileError | RemoveAllFailed | E>
  /**
   * What the plugin had in memory is gone, also when a rollback brings the old version back.
   * Stops the plugin with this id as `remove` does, puts the new definition in its place and lets it start; it does not wait
   * for the new build. The definition and its configuration are checked before anything stops, that of the source only for a plugin
   * that runs; the build reads the source again. Should it fail to build, the plugin is `failed`: the
   * old one does not come back by itself, unless `rollback` names it: then the call waits for the build, and fails with
   * `ReplaceRolledBack` after a failed one. The new definition may want another configuration, so unless it has no schema
   * `config` says what it gets: `NextConfig.current` for what the plugin has, else as with `reconfigure`. A rollback brings back what the plugin was
   * configured with. A disabled plugin stays disabled. The handle is that of the installation, which stays the same.
   */
  readonly replace: Replace<E>
  /**
   * Gives the plugin a configuration of its own, in the encoded form, or returns it to the source of its realm. It is
   * decoded before anything stops. A change in `volatile` fields alone reaches the running plugin through `Plugin.Config`;
   * any other restarts it. Given the definition in place of the id, the compiler checks that the configuration fits it. After a `DrainTimeout` the change is dropped if the stop was undone. If that is parked the change waits
   * with it: a `restart` with a longer `drain` completes it, `abort` drops it. A plugin that failed starts again; one that is
   * disabled or waits gets the value when it next starts.
   */
  readonly reconfigure: <Raw = unknown>(ref: string | PluginId | PluginHandle<Raw> | Plugin.Configured<Raw> | Plugin.Lazy<Raw>, next: NextConfig<NoInfer<Raw>>, options?: StopOptions) => Effect.Effect<void, StopError | ConfigInvalid | ConfigFingerprintUnavailable | E>
  /** Stops the plugin as `remove` does and starts it afresh, or starts one that failed. It does not wait for the build. */
  readonly restart: (ref: PluginRef, options?: StopOptions) => Effect.Effect<void, StopError | E>
  /** Stops the plugin as `remove` does but keeps it, with its `config`. Until `enable`, others may provide its services. */
  readonly disable: (ref: PluginRef, options?: StopOptions) => Effect.Effect<void, StopError | E>
  /** Lets a disabled plugin start again, once `install` would accept it now. Does nothing to any other, not even one that failed. */
  readonly enable: (ref: PluginRef, options?: OperationOptions) => Effect.Effect<void, Refusal | UnknownPlugin | Conflict | DefinitionError | WouldDeadlock | HostClosed | E>
  /** Lets a plugin that failed start again. Does nothing to one that did not fail; never happens by itself. It does not wait for the build. */
  readonly retry: (ref: PluginRef, options?: OperationOptions) => Effect.Effect<void, Refusal | UnknownPlugin | Conflict | WouldDeadlock | HostClosed | E>
  /**
   * Takes back an operation that failed with `DrainTimeout` and has left the plugin parked: the plugin, and the dependents it had begun to stop, run on as
   * they were, with their leases. It never waits.
   */
  readonly abort: (ref: PluginRef, options?: OperationOptions) => Effect.Effect<void, Refusal | UnknownPlugin | Conflict | HostClosed | E>
  /**
   * For a plugin whose cleanup failed, once the cause is fixed: runs the finalizers that failed a second time, so they must
   * allow that. When none is left the plugin is `disabled`; otherwise the call fails with those that are. It cannot reach
   * what still runs, nor what a finalizer closes in a scope of its own (`Scope.make`, `Layer.fresh`): check the resource itself.
   */
  readonly retryCleanup: (ref: PluginRef, options?: OperationOptions) => Effect.Effect<void, Refusal | UnknownPlugin | Conflict | CleanupError | WouldDeadlock | HostClosed | E>
  /** Runs the callback with the service of an active plugin, or of the application, which stays open until the callback has ended. Do not hand the service itself out of it: once its plugin has stopped, a call of it is a defect (`ServiceEnded`). For longer than one callback there is `lease`. */
  readonly use: <I, S, A, F, R>(key: Context.Key<I, S>, run: (service: S) => Effect.Effect<A, F, R>, options?: ServiceOptions) =>
    Effect.Effect<A, F | E | UseError, R>
  /** `use` for several services, all of them or none: `useAll({ ledger: Ledger, mailer: Mailer }, ({ ledger, mailer }) => …)`. */
  readonly useAll: <const K extends Plugin.NamedKeys, A, F, R>(keys: K, run: (services: Plugin.ServicesOf<K>) => Effect.Effect<A, F, R>, options?: ServiceOptions) =>
    Effect.Effect<A, F | E | UseError, R>
  /**
   * Holds the services until the scope closes. A stop with "revoke", and a closing host, interrupt the fiber that called
   * this; where that is unacceptable use `use`, which runs its callback in a fiber of its own.
   */
  readonly lease: <const K extends Plugin.NamedKeys>(keys: K, options?: LeaseOptions) => Effect.Effect<Plugin.ServicesOf<K>, E | LeaseError, Scope.Scope>
  /**
   * Makes the plugins of this realm match the list: installs what is missing, replaces and reconfigures what differs, turns on
   * or off, and removes what the list no longer names. It speaks for this realm alone, and there for what a list of the same
   * `scope` has installed: never for another realm, nor for what others installed. With tenants, each has a list of its own; the
   * realms that are there, for one that no list names any more, are those of the snapshot. Each change is an
   * operation of its own, with its own approval and records; one that fails is in the report and does not stop the others, but for `atomic`.
   * Ends when all are made, not when the plugins run. Definitions count as equal when they are one object, or have the same
   * `meta.version` and `meta.digest`: without those, a list whose modules are loaded anew replaces every plugin each time.
   * Calls for one realm run one after another. Interrupting the caller does not stop one that has begun. So do not call it from a build or
   * a finalizer of a plugin that a list may stop: the two would wait for each other until `timeouts.build` or `timeouts.close`.
   * `Raws` are the encoded forms of the configurations, entry by entry; in a list typed as `DesiredPlugin`s each can be anything.
   */
  readonly reconcile: <const Raws extends ReadonlyArray<unknown>, Atomic extends boolean = false>(desired: { readonly [I in keyof Raws]: DesiredPlugin<Raws[I]> }, options?: ReconcileOptions & { readonly atomic?: Atomic }) => Effect.Effect<ReconcileReport, ReconcileFailure<Atomic> | E>
  /**
   * All of these run, or it fails and says of each that does not why: it has failed, waits for a service that nobody is about to
   * bring, is off, `dormant` or not installed. It answers as soon as none of them changes by itself any more, or when `timeout` has passed.
   * For a group its members count, but for those that somebody turned off. So it is what a program asks before it says that it is ready;
   * `awaitIdle` succeeds whatever has failed, and gives the snapshot that says so.
   */
  readonly requireActive: (refs: ReadonlyArray<PluginRef>, options?: ActiveOptions) => Effect.Effect<void, NotActive | WouldDeadlock | HostClosed | E>
  /**
   * All that the list of a `reconcile` wants is there and runs, or it fails: at once with `EntriesRejected` when the report has a rejected
   * entry, as then the plugin may well run, but as it was before; and else as `requireActive` does. It goes by the report, and not
   * by what others have changed since. With `atomic` the call itself has made sure of this.
   */
  readonly requireApplied: (report: ReconcileReport, options?: { readonly timeout?: Duration.Input }) => Effect.Effect<void, EntriesRejected | NotActive | WouldDeadlock | HostClosed | E>
  /**
   * Starts the `dormant` plugins of this realm that a trigger names: those that provide a service, or whose manifest has the
   * contribution or the event. `use` and `lease` start none, so a caller that wants a service of one wakes it first and then waits
   * for it. It needs no approval, like any other consequence of an installation.
   */
  readonly wake: (trigger: LazyTrigger, options?: WakeOptions) => Effect.Effect<WakeReport, HostClosed | E>
  /** All there is to know of one plugin, in one revision; `configFrom` says whether it has a configuration of its own. */
  readonly inspect: (ref: PluginRef) => Effect.Effect<PluginInspection, UnknownPlugin | HostClosed | E>
}

export interface IdleOptions {
  readonly timeout?: Duration.Input
  /** Only these, and the providers that they need: until none of them changes by itself any more. One that is not there is in no snapshot. */
  readonly plugins?: ReadonlyArray<PluginRef>
}
const IDLE: Names<IdleOptions & { readonly everyRealm?: boolean }> = { ...TIMEOUT, plugins: true, everyRealm: true }

/**
 * One realm of the host. Its plugins go by their id, or by what its reports and handles say, `{ id, realm }`. One of another realm is
 * a defect, so code that is given this and not the host cannot reach that by mistake. It names the realm and holds nothing of it.
 */
export interface RealmHandle extends RealmOperations<UnknownRealm> {
  readonly id: string
  /** What the snapshot of the host says of this realm. */
  readonly snapshot: Effect.Effect<RealmSnapshot, UnknownRealm>
  /** The same now, then each time that something in the realm changes, latest-wins. Ends when the realm is gone, or the host closes. */
  readonly changes: Stream.Stream<RealmSnapshot>
  /** `Host.awaitIdle` for this realm. */
  readonly awaitIdle: (options?: IdleOptions) => Effect.Effect<RealmSnapshot, UnknownRealm | SettleTimeout | WouldDeadlock | HostClosed>
}

/**
 * Its own operations are about the realm of whoever has it: a plugin that gets `Bridger.Host` acts in its own realm, as code in
 * `realm.use` does in that one, and the application in "default". `{ id, realm }` names a plugin of another realm, and `realm(id)` gives all the operations there.
 */
export interface Host extends RealmOperations<never> {
  /**
   * Defines a realm, and gives what installs into it and looks up services there: the services that `isolate` lists mean the
   * providers of that realm to its plugins, and any other service those of the "default" realm. So one definition can run once
   * for each tenant or database. A realm does not change after that. It is no security boundary: see `RealmOptions`.
   */
  readonly defineRealm: (id: string, options: RealmOptions, operation?: OperationOptions) => Effect.Effect<RealmHandle, InvalidRealm | DuplicateRealm | HostClosed | Refusal>
  /**
   * Takes back a realm in which no plugin is installed, in whatever state, so that it is in no snapshot any more. It stops and removes
   * nothing: for a tenant that leaves, call `removeAll` of its handle first. "default" stays. Afterwards its handle fails with `UnknownRealm`,
   * and an event that names it is a defect. The name is free to be defined again: the old handle does not speak for that realm.
   */
  readonly retireRealm: (id: string, operation?: OperationOptions) => Effect.Effect<void, UnknownRealm | RealmInUse | HostClosed | Refusal>
  /** What `defineRealm` gave for the realm, for code that was not there. */
  readonly realm: (id: string) => Effect.Effect<RealmHandle, UnknownRealm>
  /** What a helper can ask that is not given the host: what manifests declare for a registry, and `wake`. The code of a plugin has it as `HostLink.reference`. */
  readonly link: HostLink
  /** Of every realm. */
  readonly snapshot: Effect.Effect<HostSnapshot>
  /** The current snapshot, of every realm, then every later one, latest-wins, until the host closes. A state feed, not an audit trail. */
  readonly changes: Stream.Stream<HostSnapshot>
  /**
   * Every transition, for diagnosis: the latest `limits.eventBuffer` events first, then each new one, until `closed`. A subscriber
   * that falls behind loses the oldest and sees a jump in `seq`; it never slows the host. Not an audit trail.
   */
  readonly events: Stream.Stream<HostEvent>
  /**
   * Stops every plugin, dependents first, and reports what went wrong. The end of the host's scope does the same, but can
   * report only to `onClose` and the log. A second call gets the same report; the first one's `timeout` counts.
   * Interrupting the caller does not stop the shutdown. An operation gate is asked only when a plugin's code calls it. The `base` layer is released with the scope, not here.
   */
  readonly shutdown: (options?: ShutdownOptions) => Effect.Effect<CloseReport, WouldDeadlock | Exclude<Refusal, AuditUnavailable>>
  /**
   * Allows changes again after records may have gone missing (`HostSnapshot.audit`). It says that a person has
   * looked, so it always needs an actor and a reason that is not blank; it brings no lost record back. Fails while the audit sink still does
   * not take what waits for it. Does nothing when nothing is missing, or without a sink.
   */
  readonly acknowledgeAuditDegraded: (options: { readonly context: OperationContext & { readonly reason: string } }) => Effect.Effect<void, Refusal | HostClosed>
  /**
   * Adds an entry to the `CallLog`, for a companion that sees what the host does not, such as a call that goes to another host. Does nothing without a log.
   * It is here and not on `link`, which every plugin can read: a grant can keep it from one.
   */
  readonly offerCallEntry: OfferCallEntry
  /** How the host was set up. Also readable after it has closed. */
  readonly controls: Effect.Effect<HostControls>
  /**
   * The first snapshot in which nothing of this realm is starting or stopping. Plugins that wait for a missing provider, that have failed, and parked ones, do not
   * count: whether all is well is for `requireActive`. Nor does what listeners of `emit` still do.
   */
  readonly awaitIdle: (options?: IdleOptions & { /** Of all realms, and not only of this one. */ readonly everyRealm?: boolean }) => Effect.Effect<HostSnapshot, SettleTimeout | WouldDeadlock | HostClosed>
}

export interface HostConfig {
  readonly hostId: string
  readonly controls: Omit<HostControls, "mandatory" | "auditPosition" | "callLog">
  readonly base: (host: Host) => Registry["base"]
  readonly shared: Registry["shared"]
  readonly interceptions: Registry["interceptions"]
  readonly mandatoryInterceptions: Registry["mandatoryInterceptions"]
  readonly catalog: Registry["catalog"]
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
  readonly access: AccessPolicyShape | undefined
  readonly refusalList: RefusalListShape | undefined
  readonly capabilities: CapabilityPolicyShape | undefined
  readonly callLog: CallLogWriter | undefined
  readonly resolutionTimeout: Duration.Duration
  readonly requireDigest: Registry["requireDigest"]
  readonly fingerprinter: ConfigFingerprinter["Service"] | undefined
  readonly auditMessage: (message: string) => string
  readonly onClose: (report: CloseReport) => Effect.Effect<void>
  readonly staleFailureLimit: number
  readonly eventBuffer: number
  readonly listenerConcurrency: number
  readonly emitDepthCap: number
  readonly stallWarning: Duration.Input | "never"
  readonly arrange: ReadonlyArray<Arrangement>
}

/** What it acquires stays until the scope closes, as ever, but goes at once when it fails: a service can still be refused once the lease is taken. */
const leasedOrLost = <A, E>(acquire: Effect.Effect<A, E, Scope.Scope>): Effect.Effect<A, E, Scope.Scope> => Effect.uninterruptibleMask((restore) => Effect.gen(function* () {
  const own = yield* Scope.fork(yield* Effect.scope)
  return yield* Effect.onError(restore(Scope.provide(acquire, own)), (cause) => Scope.close(own, Exit.failCause(cause)))
}))
export const makeHost = (options: HostConfig): Effect.Effect<Host, never, Scope.Scope> => Effect.gen(function* () {
  const plugins = new Plugins(), realms = new Map([[DEFAULT, defaultRealm]]), telemetry = makeTelemetry(yield* Effect.context<never>()), scheduler = yield* CurrentScheduler, injection = yield* CurrentInjection
  const { audit, callLog: log } = options
  const configurations = makeConfigurations({ source: options.config, buildTimeout: options.buildTimeout, fingerprinter: options.fingerprinter, fingerprintTimeout: options.controls.timeouts.fingerprint })
  /** For a record that others follow from before it is written. Without a sink there is none, and no identifier is used up. */
  const nextRecordId = audit ? options.nextId : Effect.undefined
  /** The audit state as the latest snapshot shows it. */
  let shownAudit: HostSnapshot["audit"] = showing(audit, "dropped")

  // ---- observation
  const snapshotAt = (revision: number): HostSnapshot => {
    const availableIn = available(registry)
    return {
      hostId: options.hostId, revision, plugins: Array.from(plugins.values(), (r) => snapshotOf(registry, r, options.staleFailureLimit)),
      availableServiceIds: availableIn(defaultRealm),
      realms: Array.from(realms.values(), (realm) => ({ id: realm.id, isolatedServiceIds: [...realm.isolated].sort(), availableServiceIds: availableIn(realm) })),
      audit: shownAudit
    }
  }

  // ---- records
  /** A text of the plugin's own, which only the application can know to be fit for a record. */
  const redacted = (_tag: string, message: string): NonNullable<AuditRecord["error"]> => {
    try { return { _tag, message: String(options.auditMessage(message)) } } catch { return { _tag, message: "withheld: auditMessage failed" } }
  }
  // ---- changing state
  /** Tells of what the audit trail lacks, if the snapshot does not show it yet. */
  const showAudit = (w: Writer) => {
    if (!audit) return
    const trail = audit.trail()
    if (trail.state !== shownAudit.state) w.event(trail.state === "recording" ? { type: "audit-acknowledged" } : { type: "audit-degraded", message: trail.why })
    shownAudit = showing(audit, "dropped")
  }
  /** What every change brings about at once: builds that can begin, and the end of a host in which nothing runs any more. */
  const complete = (w: Writer) => Effect.andThen(Effect.andThen(lazies.startNeeded(w), builds.startReady(w)), Effect.sync(() => {
    showAudit(w)
    close.complete(w)
    // A closed host counts none, or what leaked in it would be counted for as long as the process lives.
    telemetry.show(registry.life.state !== "closed" ? Array.from(plugins.values(), ({ status }) => status.state) : [])
  }))
  /** A change that is made already, or that is only what `complete` finds. */
  const nothing = () => Effect.void

  // ---- the host's members
  const link: HostLink = {
    hostId: options.hostId,
    arrangements: options.arrange,
    arrangementsOf: (realm) => realms.get(realm)?.arrange ?? [],
    declaredChanges: (name) => Stream.catch(Stream.mapEffect(Stream.suspend(() => revisions.changes), () => link.declaredContributions(name)), () => Stream.empty),
    declaredContributions: (name) => revisions.between(() => isClosing(registry) ? Effect.fail(new HostClosed()) : Effect.succeed(declaredIn(registry, name))),
    wake: (trigger, options) => withNames("wake", LINK_WAKE, options)(lazies.wake(trigger, options)),
    awaitContributors: (name, options = {}) => withNames("awaitContributors", CONTRIBUTORS, options)(Effect.flatMap(options.realm === undefined ? callingRealm : Effect.succeed(options.realm), (realm) => Effect.suspend(() => {
      const toCome = contributorsToCome(registry, name, realm, options.id)
      if (toCome.length === 0) return Effect.void
      return broughtUp(toCome, (r) => (r.def.manifest?.contributions ?? []).filter((x) => x.registry === name).slice(0, 1).map(({ id }) => ({ _tag: "OnContribution", registry: name, id })))
    })))
  }
  const changes: Host["changes"] = Stream.suspend(() => revisions.changes)

  const inspected = (plugin: PluginId, find: () => Registration | undefined) => revisions.between((revision): Effect.Effect<PluginInspection, UnknownPlugin | HostClosed> => {
    if (isClosing(registry)) return Effect.fail(new HostClosed())
    const r = find()
    return r === undefined ? Effect.fail(new UnknownPlugin(plugin)) : Effect.succeed(inspectionOf(registry, r, revision, options.staleFailureLimit))
  })
  /** Which plugin a call means. A handle stands for its installation, and never for a later plugin of the same id. */
  const meantBy = (ref: PluginRef, id: PluginId): (() => Registration | undefined) => typeof ref === "object" && isBound(ref) ? ref[INSTALLATION] : () => find(registry, id)
  const handleOf = (r: Registration): PluginHandle => {
    const plugin = nameOf(r)
    const mine = () => isInstalled(registry, r) ? r : undefined
    const handle: PluginHandle & Bound = {
      ...plugin, [INSTALLATION]: mine,
      state: Effect.sync(() => isInstalled(registry, r) ? r.status.state : "uninstalled"),
      requireActive: (options = {}) => withNames("requireActive", ACTIVE, options)(activeOnceSettled([{ id: plugin, find: mine }], options)),
      remove: (options) => on({ operation: "remove" }, mine, plugin, options),
      restart: (options) => on({ operation: "restart" }, mine, plugin, options),
      reconfigure: (next, options) => on({ operation: "reconfigure", config: ownFrom(next) }, mine, plugin, options),
      disable: (options) => on({ operation: "disable" }, mine, plugin, options),
      enable: (options) => on({ operation: "enable" }, mine, plugin, options),
      retry: (options) => on({ operation: "retry" }, mine, plugin, options),
      abort: (options) => withNames("abort", OPERATION, options)(operations.abort(oversight.byCaller(options), plugin, mine)),
      retryCleanup: (options) => on({ operation: "retryCleanup" }, mine, plugin, options),
      inspect: inspected(plugin, mine)
    }
    return handle
  }

  /** What `tell` says of these plugins, and their members, in the revision in which none of them changes by itself any more. `late` answers when the time is up before that. */
  const settledOf = <A, E>(present: () => ReadonlyArray<Registration>, tell: () => A, timeout: Duration.Input | undefined, late: (moving: ReadonlyArray<PluginId>) => Effect.Effect<A, E>) => lendingHere(Effect.flatMap(heldHere, (held) => {
    const now = revisions.between((): Effect.Effect<{ readonly moving: ReadonlyArray<PluginId>; /** Nothing while one of them moves. */ readonly told: Option.Option<A> }, HostClosed | WouldDeadlock> => {
      if (isClosing(registry)) return Effect.fail(new HostClosed())
      const isMoving = isUnsettled(registry), moving = present().filter(isMoving), stuck = moving.find(isHeldUp(registry, held))
      if (stuck) return Effect.fail(new WouldDeadlock(nameOf(stuck)))
      return Effect.succeed({ moving: moving.map(nameOf), told: moving.length > 0 ? Option.none() : Option.some(tell()) })
    })
    // The last snapshot of a closing host ends every wait, with `HostClosed`.
    const settled = changes.pipe(Stream.mapEffect(() => now), Stream.map(({ told }) => told), Stream.filter(Option.isSome), Stream.runHead, Effect.map((end) => Option.getOrThrow(end).value))
    return timeout === undefined ? settled : Effect.timeoutOrElse(settled, { duration: timeout, orElse: () => Effect.flatMap(now, ({ moving, told }): Effect.Effect<A, E> => Option.isSome(told) ? Effect.succeed(told.value) : late(moving)) })
  }))

  /** Starts those that sleep, each by the first of its triggers here, and waits until all of them run or cannot. A closing host starts nobody. */
  const broughtUp = (toCome: ReadonlyArray<Registration>, triggers: (r: Registration) => ReadonlyArray<LazyTrigger>) => {
    const wakes = Effect.flatMap(CurrentCorrelation.get, (correlationId) => Effect.forEach(toCome, (r) => Effect.forEach(triggers(r), (trigger) =>
      Effect.catchTag(lazies.wake(trigger, { realm: r.realm.id, context: only("correlationId", Option.getOrUndefined(correlationId)) }), "UnknownRealm", () => Effect.void)), { discard: true }))
    // One that waits for the caller comes up only after the call.
    const awaited = Effect.flatMap(heldHere, (held) => settledOf(() => toCome.filter((r) => isInstalled(registry, r) && !isHeldUp(registry, held)(r)), () => undefined, undefined, () => Effect.void))
    return Effect.andThen(wakes, Effect.catchTag(awaited, "WouldDeadlock", () => Effect.void))
  }
  const listenersUp = (eventId: string, realm: string | undefined) => Effect.suspend(() => {
    const isBack = isComingBack(registry), sleeping = listenersToCome(registry, eventId, realm)
    const toCome = [...sleeping, ...Array.from(plugins.values()).filter((r) => r.asked?.has(eventId) && !sleeping.includes(r) && hears(r.realm.id, realm) && isBack(r))]
    if (toCome.length === 0) return Effect.void
    const passedOver = Effect.flatMap(heldHere, (held) => Effect.forEach(toCome.filter((r) => isInstalled(registry, r) && isHeldUp(registry, held)(r)), (r) =>
      Effect.logWarning(`Bridger: plugin ${r.def.id} does not hear this dispatch of ${eventId}: it can start only once the caller has ended`).pipe(identified(nameOf(r))), { discard: true }))
    return Effect.catchTag(Effect.andThen(broughtUp(toCome, () => [{ _tag: "OnEvent", eventId }]), passedOver), "HostClosed", () => Effect.void)
  })

  /** What a call names, by its name or by its installation. */
  interface Named { readonly id: PluginId; readonly find: () => Registration | undefined }
  const activeOnceSettled = (named: ReadonlyArray<Named>, { dependents = false, timeout }: ActiveOptions) => {
    const meant = (r: Registration): ReadonlyArray<Registration> => dependents ? upAfter(registry, r).filter(isAwaited) : [r]
    // Those that stopped with it come back after it: also a caller that does not ask for them finds them as they will stay.
    const present = () => named.flatMap(({ find }) => { const r = find(); return r ? [r, ...upAfter(registry, r).filter(isAwaited)].flatMap((x) => withMembers(registry, x)) : [] })
    const missing = (): NotActive["plugins"] => {
      const all = named.flatMap(({ find, id }): NotActive["plugins"] => { const r = find(); return r ? [r, ...meant(r)].flatMap((x) => inactiveIn(registry, x)) : [{ ...id, state: "uninstalled" }] })
      // Several of the named may lead to one, and a group to its members.
      return all.filter((x, i) => all.findIndex(({ id, realm }) => id === x.id && realm === x.realm) === i)
    }
    const told = (timedOut: boolean) => (plugins: NotActive["plugins"]) => plugins.length === 0 ? Effect.void : Effect.fail(new NotActive({ plugins, timedOut }))
    return Effect.flatten(settledOf(present, () => told(false)(missing()), timeout, () => revisions.between(() => Effect.sync(() => told(true)(missing())))))
  }

  const realmNamed = (id: string): Effect.Effect<Realm, UnknownRealm> => Effect.suspend(() => {
    const realm = realms.get(id)
    return realm ? Effect.succeed(realm) : Effect.fail(new UnknownRealm({ id }))
  })
  /** Whether it is still defined: another realm may have its id by now. */
  const isDefined = (realm: Realm) => realms.get(realm.id) === realm
  const whileDefined = (realm: Realm): Effect.Effect<Realm, UnknownRealm> => Effect.suspend(() => isDefined(realm) ? Effect.succeed(realm) : Effect.fail(new UnknownRealm({ id: realm.id })))
  /** A realm as a caller means it. It is looked up at each step of a call, and `E` is how that fails. */
  interface Target<E> { readonly id: string; /** Whether a reference may name another realm. */ readonly reaches: "any realm" | "itself"; readonly realm: Effect.Effect<Realm, E>; /** It was retired in the middle of a call. */ readonly gone: (error: UnknownRealm) => Effect.Effect<never, E> }

  /** Held leases do not count: the close takes them back in the end. */
  const mayClose = Effect.flatMap(CurrentTransition, (step) => Option.isSome(step) ? Effect.fail(new WouldDeadlock(step.value)) : Effect.void)

  /** What is there of these plugins, each with its members, or its name. */
  const presentOf = (ids: ReadonlyArray<PluginId>) => ids.flatMap((id): ReadonlyArray<Registration | PluginId> => {
    const r = find(registry, id)
    return r ? withMembers(registry, r) : [id]
  })
  const onceSettled = (ids: ReadonlyArray<PluginId>, timeout: Duration.Input | undefined) => Effect.andThen(
    settledOf(() => presentOf(ids).filter((x) => "def" in x), () => undefined, timeout, (moving) => Effect.fail(new SettleTimeout({ ids: moving }))), revisions.snapshot)
  /** For a call that would wait for any plugin. */
  const notHolding = Effect.gen(function* () {
    // Any of them would do; the one whose code runs says most.
    const [waiting] = [...Option.toArray(yield* CurrentTransition), ...stillHeld(yield* HeldPlugins)]
    if (waiting) return yield* new WouldDeadlock(waiting)
  })

  /** `scope` is that of the `reconcile` that installs it. */
  const installs = <E>(ask: Ask, into: Pick<Target<E>, "id" | "realm">, def: Plugin.Installable, given: Own, { disabled = false, interceptions = [], ...own }: Omit<InstallOptions, "config">, scope?: string) => {
    const list = [...interceptions], policy = policyWithin(UNBOUND, own), target: PluginId = { id: def.id, realm: into.id }
    const check = Effect.flatMap(into.realm, (realm): Effect.Effect<Found, DefinitionError | ConfigInvalid | ConfigFingerprintUnavailable> => {
      const error = checkInstall(registry, { realm }, def, disabled)
      return error ? Effect.fail(error) : configurations.ofInstall({ def, realm, link }, given)
    })
    // `check` is asked only of a call that somebody approves or records.
    const fits = Effect.flatMap(into.realm, (realm) => checkInstall(registry, { realm }, def, disabled) ? Effect.void : configurations.fits({ def, realm, link }, given))
    return ask("install", { target, installed: installedAs(() => find(registry, target)), def, policy, check, ...(!disabled && { starts: () => ({ def, realm: into.id }) }) }, (call) => Effect.map(Effect.andThen(fits, revisions.commit((w): Effect.Effect<PluginHandle, DefinitionError | E | ConfigInvalid | ConfigFingerprintUnavailable | HostClosed> => {
      if (isClosing(registry)) return Effect.fail(new HostClosed())
      return Effect.flatMap(into.realm, (realm) => {
        const error = checkInstall(registry, { realm }, def, disabled), { override } = ownAsFound(given, call)
        if (error) return Effect.fail(error)
        const r: Registration = { def, realm, interceptions: { source: "install", list }, policy, ...only("scope", scope), discardedFailures: 0, ...(override && { override }), link, status: builds.firstStatus(realm, def, disabled) }
        transitions.register(w, r)
        return Effect.succeed(handleOf(r))
      })
    })), done)).pipe(Effect.tap(() => {
      const unread = Plugin.isLazy(def) ? unreadIn(def.manifest) : []
      return unread.length === 0 ? Effect.void : Effect.logWarning(`Bridger: the manifest of plugin ${def.id} has ${unread.join(", ")}, which this version does not read: is the name the right one?`).pipe(identified(target))
    }))
  }

  /** A build that waits for an operation, or for a plugin, gives its place back meanwhile: another build may need it (BEH-BR-124). */
  const lendingHere = <A, E>(wait: Effect.Effect<A, E>): Effect.Effect<A, E> => Effect.flatMap(Effect.zipWith(CurrentTransition, ActivePlugin, (step, owner) => Option.isSome(step) ? owner : Option.none()), Option.match({
    onNone: () => wait, onSome: (owner) => builds.lend(owner)(wait)
  }))
  /** For a call that found no provider: what is to come of waiting. `held`: what the caller keeps from ending. */
  const prospectOf = (realm: Realm, serviceId: string, held: HashSet.HashSet<PluginId>): "there" | "coming" | "nobody brings it" => {
    // The next try says that the host closes, or that the realm has gone.
    if (isClosing(registry) || !isDefined(realm) || resolve(registry, realm, serviceId)) return "there"
    const provider = absentProvider(registry, realm, serviceId)
    // One of another id may be on its way in, as in the middle of a list.
    if (!provider) return "coming"
    return isUnsettled(registry)(provider) && !isHeldUp(registry, held)(provider) ? "coming" : "nobody brings it"
  }
  /** Makes `call` again when the service that it lacks has come, for as long as `waitFor` says. `call` tells when it has its services: what its work fails with later is its answer. */
  const patiently = <A, F, R, G, S>(realm: Effect.Effect<Realm, G, S>, waitFor: Duration.Input | undefined, call: (granted: () => void) => Effect.Effect<A, F, R>): Effect.Effect<A, F | G, R | S> => {
    if (waitFor === undefined) return call(() => {})
    return Effect.gen(function* () {
      const here = yield* realm, held = yield* heldHere, limit = yield* withinDeadline(yield* Annotation.current, waitFor), start = yield* Clock.currentTimeMillis
      const hasCome = (serviceId: string) => Effect.flatMap(Clock.currentTimeMillis, (now) => {
        const left = limit === "past" ? 0 : start + limit - now, prospect = () => prospectOf(here, serviceId, held)
        const decided = lendingHere(changes.pipe(Stream.map(prospect), Stream.filter((x) => x !== "coming"), Stream.runHead))
        return left <= 0 ? Effect.succeed(false) : Effect.map(Effect.timeoutOption(decided, left), (end) => Option.getOrUndefined(Option.flatten(end)) === "there")
      })
      const tried: Effect.Effect<A, F, R> = Effect.suspend(() => {
        let isGranted = false
        return Effect.catch(call(() => { isGranted = true }), (error) => !isGranted && error instanceof ServiceUnavailable && error.provider?.state !== "other-version"
          ? Effect.flatMap(hasCome(error.serviceId), (isThere) => isThere ? tried : call(() => {})) : Effect.fail(error))
      })
      return yield* tried
    })
  }
  /** Gives the installation that it was done to. */
  const doneTo = <R extends Given>(request: R, find: () => Registration | undefined, target: PluginId, options?: StopOptions) =>
    withNames(request.operation, isStop(request) ? STOP : OPERATION, options)(operations.operate(oversight.byCaller(options), request, find, target, options))
  const on = <R extends Given>(...call: Parameters<typeof doneTo<R>>) => Effect.asVoid(doneTo(...call))

  /** Throws, inside the effect of a call, for a plugin that a handle must not reach. */
  const refIn = (realm: Pick<Realm, "id">, reaches: Target<unknown>["reaches"]) => (ref: PluginRef): PluginId => {
    if (typeof ref === "string") return { id: ref, realm: realm.id }
    const { id, realm: its = realm.id } = ref
    if (reaches === "itself" && its !== realm.id) throw new Error(`the handle of realm ${realm.id} was given plugin ${id} of realm ${its}`)
    return { id, realm: its }
  }
  /** A plugin given by its id alone is one of this realm. */
  const operationsIn = <E>(into: Target<E>): RealmOperations<E> => {
    const idOf = refIn(into, into.reaches)
    const onRef = <R extends Given>(request: R, ref: PluginRef, options?: StopOptions) => Effect.andThen(into.realm, Effect.suspend(() => { const target = idOf(ref); return on(request, meantBy(ref, target), target, options) }))
    const leases = Effect.flatMap(callingOwner, (caller) => Effect.map(into.realm, (realm) => leasesIn(realm, captures.deliveryTo(toCaller(registry, caller, realm)))))
    return {
      // What is approved and recorded is what the build reads, whatever becomes of the caller's object.
      install: (def, { config, ...options } = {}) => withNames("install", INSTALL, options)(installs(oversight.byCaller(options), into, def, ownOf(config), options)),
      remove: (ref, options) => onRef({ operation: "remove" }, ref, options),
      removeAll: (options) => withNames("removeAll", STOP, options)(Effect.flatMap(into.realm, () => Effect.flatMap(dependentsFirst(registry,
        Array.from(plugins.values()).filter(({ parent, realm }) => realm.id === into.id && !parent).reverse(),
        // Somebody else may have removed it by now.
        (r) => Effect.map(wrongWith(on({ operation: "remove" }, () => isInstalled(registry, r) ? r : undefined, nameOf(r), options)), (reason) => reason && reason._tag !== "UnknownPlugin" ? [{ ...nameOf(r), reason }] : [])),
      (all): Effect.Effect<void, ReconcileError | RemoveAllFailed | E> => {
        const failed = all.flat(), ofAll = failed.map(({ reason }) => reason).find(isOfList)
        if (ofAll) return ofAll._tag === "UnknownRealm" ? into.gone(ofAll) : Effect.fail(ofAll)
        return failed.length > 0 ? Effect.fail(new RemoveAllFailed({ failed })) : Effect.void
      }))),
      replace: <Rollback extends Fallback = undefined>(def: Plugin.Installable, { config = NextConfig.source, rollback, ...options }: StopOptions & { readonly config?: NextConfig | KeptConfig; readonly rollback?: Rollback } = {}) => {
        const target = idOf(def.id)
        const lost = Effect.suspend(() => find(registry, target)?.override && !Plugin.isLazy(def) && !def.config && rollback === undefined
          ? Effect.logWarning(`Bridger: plugin ${target.id} had a configuration of its own, which is gone with a version that takes none`).pipe(identified(target)) : Effect.void)
        return Effect.andThen(Effect.andThen(into.realm, lost), doneTo({ operation: "replace", def, config: config.from === "current" ? "current" : ownFrom(config), ...(rollback && { fallback: { def: rollback } }) }, () => find(registry, target), target, options).pipe(
          Effect.catch((error): Effect.Effect<never, Effect.Error<Replaced<Rollback>>> => isErrorWith(rollback, error) ? Effect.fail(error) : Effect.die(error)),
          Effect.map(handleOf)))
      },
      reconfigure: (ref, next, options) => onRef({ operation: "reconfigure", config: ownFrom(next) }, ref, options),
      restart: (ref, options) => onRef({ operation: "restart" }, ref, options),
      disable: (ref, options) => onRef({ operation: "disable" }, ref, options),
      enable: (ref, options) => onRef({ operation: "enable" }, ref, options),
      retry: (ref, options) => onRef({ operation: "retry" }, ref, options),
      abort: (ref, options) => withNames("abort", OPERATION, options)(Effect.andThen(into.realm, Effect.suspend(() => { const target = idOf(ref); return operations.abort(oversight.byCaller(options), target, meantBy(ref, target)) }))),
      retryCleanup: (ref, options) => onRef({ operation: "retryCleanup" }, ref, options),
      use: (key, run, options) => withNames("use", USE, options)(patiently(into.realm, options?.waitFor, (granted) => Effect.flatMap(leases, (from) =>
        from.useAll("use", [key], (taking) => { granted(); return Effect.flatMap(taking, (get) => run(get(key))) }, options)))),
      useAll: (keys, run, options) => withNames("useAll", USE, options)(patiently(into.realm, options?.waitFor, (granted) => Effect.flatMap(leases, (from) =>
        from.useAll("useAll", Object.values(keys), (taking) => { granted(); return Effect.flatMap(taking, (get) => run(servicesOf(keys, get))) }, options)))),
      lease: (keys, options) => withNames("lease", LEASE, options)(patiently(into.realm, options?.waitFor, () => Effect.flatMap(leases, (from) => leasedOrLost(Effect.map(from.lease(Object.values(keys)), (get) => servicesOf(keys, get)))))),
      reconcile: <const Raws extends ReadonlyArray<unknown>, Atomic extends boolean = false>(desired: { readonly [I in keyof Raws]: DesiredPlugin<Raws[I]> }, options?: ReconcileOptions & { readonly atomic?: Atomic }) => {
        // Read now, not when the effect runs.
        const list = reconcile(desired, options)
        return withNames("reconcile", RECONCILE, options)(Effect.flatMap(into.realm, (realm) => lendingHere(Effect.catch(list(realm), (error): Effect.Effect<never, E | ReconcileFailure<Atomic>> => error._tag === "UnknownRealm" ? into.gone(error) : failingFor(options?.atomic)(error)))))
      },
      requireActive: (refs, options = {}) => withNames("requireActive", ACTIVE, options)(Effect.andThen(into.realm, Effect.suspend(() => activeOnceSettled(refs.map((ref) => { const id = idOf(ref); return { id, find: meantBy(ref, id) } }), options)))),
      requireApplied: ({ expectedActive, rejected }, options = {}) => withNames("requireApplied", TIMEOUT, options)(Effect.andThen(into.realm, Effect.suspend((): Effect.Effect<void, EntriesRejected | NotActive | WouldDeadlock | HostClosed> =>
        rejected.length > 0 ? Effect.fail(new EntriesRejected({ rejected })) : activeOnceSettled(expectedActive.map(idOf).map((id) => ({ id, find: () => find(registry, id) })), options)))),
      wake: (trigger, options) => withNames("wake", WAKE, options)(Effect.andThen(into.realm, Effect.catchTag(lazies.wake(trigger, { ...options, realm: into.id }), "UnknownRealm", into.gone))),
      inspect: (ref) => Effect.andThen(into.realm, Effect.suspend(() => {
        const plugin = idOf(ref)
        return inspected(plugin, meantBy(ref, plugin))
      }))
    }
  }
  /** The first snapshot in which none of those plugins starts or stops. */
  const idleIn = (realm: Realm, idOf: (ref: PluginRef) => PluginId): Host["awaitIdle"] => (options = {}) => withNames("awaitIdle", IDLE, options)(Effect.gen(function* () {
    const { everyRealm = false, plugins: named, timeout } = options, isMeant = (plugin: PluginId) => everyRealm || plugin.realm === realm.id
    if (named) return yield* onceSettled(named.map(idOf), timeout)
    yield* notHolding
    if (isClosing(registry)) return yield* new HostClosed()
    const movingIn = ({ plugins }: HostSnapshot) => plugins.filter((x) => isMeant(x) && isMoving(x))
    const idle = changes.pipe(Stream.filter((s) => movingIn(s).length === 0), Stream.runHead,
      Effect.flatMap((s) => isClosing(registry) || Option.isNone(s) ? Effect.fail(new HostClosed()) : Effect.succeed(s.value)))
    return yield* timeout === undefined ? idle
      : Effect.timeoutOrElse(idle, { duration: timeout, orElse: () => Effect.flatMap(revisions.snapshot, (snapshot) => Effect.fail(new SettleTimeout({ ids: movingIn(snapshot).map(({ id, realm }) => ({ id, realm })) }))) })
  }))
  const realmHandle = (realm: Realm): RealmHandle => ({
    id: realm.id,
    snapshot: Effect.andThen(whileDefined(realm), Effect.map(Effect.suspend(() => revisions.snapshot), (all) => present(snapshotOfRealm(all, realm.id), "a realm that is defined"))),
    changes: changes.pipe(Stream.map((all) => isDefined(realm) ? snapshotOfRealm(all, realm.id) : undefined), Stream.takeWhile((x) => x !== undefined), Stream.changesWith((a, b) => Equal.equals({ ...a, revision: 0 }, { ...b, revision: 0 }))),
    awaitIdle: (options) => Effect.andThen(whileDefined(realm), Effect.flatMap(idleIn(realm, refIn(realm, "itself"))(options), (all) =>
      Effect.map(whileDefined(realm), () => present(snapshotOfRealm(all, realm.id), "a realm that is defined")))),
    ...operationsIn({ id: realm.id, reaches: "itself", realm: whileDefined(realm), gone: Effect.fail })
  })

  const unprovidedIn = (serviceIds: ReadonlyArray<string>, realm?: Realm) => {
    const where = realm ? [realm] : [...realms.values()]
    return serviceIds.filter((serviceId) => !where.some((x) => isProvided(registry, x, serviceId)))
  }
  /** The services with a mandatory interception, for the whole host or for one realm, and those of them that nothing provides there. */
  const mandatoryIn = (realm?: Realm): HostControls["mandatory"][number] => {
    const serviceIds = serviceIdsOf((realm ?? options).mandatoryInterceptions)
    return { ...(realm && { realm: realm.id }), serviceIds, unprovided: unprovidedIn(serviceIds, realm) }
  }
  const interceptedIn = (realm?: Realm) => {
    const serviceIds = serviceIdsOf((realm ?? options).interceptions)
    return [{ kind: "a mandatory interception", ...mandatoryIn(realm) }, { kind: "an interception", serviceIds, unprovided: unprovidedIn(serviceIds, realm) }]
  }
  /** One for a misspelt registry arranges nothing. */
  const watchArrangements = (arrange: ReadonlyArray<Arrangement>) => options.stallWarning === "never" || arrange.length === 0 ? Effect.void : Effect.suspend(() => {
    const unmade = [...new Set(arrange.map(({ registry }) => registry))].filter((name) => !madeRegistries.has(name))
    return unmade.length === 0 ? Effect.void : Effect.logWarning(`Bridger: \`arrange\` names ${unmade.join(", ")}, a registry that nobody has made so far: is the name the right one?`)
  }).pipe(Effect.delay(options.stallWarning), Effect.forkIn(activationScopes), Effect.asVoid)
  /** One for a misspelt service changes or protects nothing, and nobody would hear of it. */
  const watchInterceptions = (realm?: Realm) => options.stallWarning === "never" || interceptedIn(realm).every(({ serviceIds }) => serviceIds.length === 0) ? Effect.void : Effect.suspend(() => {
    const whose = realm ? `of realm ${realm.id}` : "of the host"
    return Effect.forEach(interceptedIn(realm), ({ kind, unprovided }) => unprovided.length === 0 ? Effect.void
      : Effect.logWarning(`Bridger: ${kind} ${whose} is for ${unprovided.join(", ")}, which nobody provides: is the key the right one?`), { discard: true })
  }).pipe(Effect.delay(options.stallWarning), Effect.forkIn(activationScopes), Effect.asVoid)

  /** It is not refused, as nothing may keep a host from closing (ADR-BR-016). */
  const warnOfOwnHold = Effect.flatMap(heldHere, (held) => HashSet.isEmpty(held) ? Effect.void
    : Effect.logWarning(`Bridger: shutdown is called by code that itself uses ${Array.from(held, ({ id }) => `plugin ${id}`).join(", ")}: it waits for that until its limit, and then interrupts it`))
  /** What does not depend on a realm. */
  const everywhere: Omit<Host, keyof RealmOperations<never> | "awaitIdle"> = {
    link,
    defineRealm: (id, given, asked) => {
      const realm = realmOf(id, given)
      const check = Effect.suspend((): Effect.Effect<void, InvalidRealm | DuplicateRealm> => {
        const wrong = idProblem(id)
        if (wrong !== undefined) return Effect.fail(new InvalidRealm({ id, reason: wrong }))
        const owned = [HOST_SERVICE, Events.key].find((serviceId) => realm.isolated.has(serviceId))
        if (owned !== undefined) return Effect.fail(new InvalidRealm({ id, reason: `${owned} belongs to the host: every realm shares it` }))
        return realms.has(id) ? Effect.fail(new DuplicateRealm({ id })) : Effect.void
      })
      return Effect.andThen(Effect.sync(() => { checkNames("defineRealm", REALM, given) }), withNames("defineRealm", OPERATION, asked)(oversight.byCaller(asked)("defineRealm", { target: { id, realm: id }, check }, () => Effect.map(revisions.commit((): Effect.Effect<RealmHandle, InvalidRealm | DuplicateRealm | HostClosed> =>
        isClosing(registry) ? Effect.fail(new HostClosed()) : Effect.andThen(check, Effect.sync(() => { realms.set(id, realm); return realmHandle(realm) }))), done)).pipe(Effect.tap(() => Effect.andThen(watchInterceptions(realm), watchArrangements(realm.arrange))))))
    },
    retireRealm: (id, asked) => {
      const check = Effect.flatMap(realmNamed(id), (): Effect.Effect<void, RealmInUse> => {
        const inIt = id === DEFAULT ? [] : Array.from(plugins.values()).filter(({ realm }) => realm.id === id).map(({ def }) => def.id)
        return id === DEFAULT || inIt.length > 0 ? Effect.fail(new RealmInUse({ id, plugins: inIt })) : Effect.void
      })
      return withNames("retireRealm", OPERATION, asked)(oversight.byCaller(asked)("retireRealm", { target: { id, realm: id }, check }, () => Effect.map(revisions.commit((): Effect.Effect<void, UnknownRealm | RealmInUse | HostClosed> =>
        isClosing(registry) ? Effect.fail(new HostClosed()) : Effect.andThen(check, Effect.sync(() => { realms.delete(id) }))), done)))
    },
    realm: (id) => Effect.map(realmNamed(id), realmHandle),
    snapshot: Effect.suspend(() => revisions.snapshot),
    changes,
    events: Stream.suspend(() => revisions.events),
    shutdown: ({ timeout = options.shutdownTimeout, ...asked } = {}) => withNames("shutdown", OPERATION, asked)(Effect.andThen(warnOfOwnHold, Effect.suspend(() => close.reported() ?? oversight.byCaller(asked)("shutdown", { check: mayClose }, ({ origin }) => Effect.andThen(mayClose, close.shutdown(origin, timeout, false))).pipe(Effect.catchTag(["HostClosed", "AuditUnavailable"], Effect.die))))), // a missing record keeps no host from closing
    acknowledgeAuditDegraded: (options) => withNames("acknowledgeAuditDegraded", OPERATION, options)(oversight.byCaller(options)("acknowledgeAuditDegraded", {}, () => revisions.locked(({ commit }): Effect.Effect<Outcome<void, HostClosed>, HostClosed> => {
      if (isClosing(registry)) return Effect.fail(new HostClosed())
      // Its request is written, and so is every record before it. The latch stays set for what was lost since.
      if (audit?.trail().state === "degraded") return commit(() => Effect.sync(() => { audit.acknowledge(); return DONE }))
      return Effect.succeed(NOOP)
    }))),
    offerCallEntry: makeOfferCallEntry(log, Effect.map(callingOwner, (caller) => toCaller(registry, caller, defaultRealm).consumer)),
    controls: Effect.sync(() => {
      const trail = audit?.trail()
      const mandatory = [mandatoryIn(), ...Array.from(realms.values(), mandatoryIn)].filter(({ serviceIds }) => serviceIds.length > 0)
      return { ...options.controls, mandatory, callLog: log?.counts() ?? NO_CALLS, ...(trail && { auditPosition: { lastWritten: trail.lastWritten, lastNumbered: trail.lastNumbered } }) }
    }),
  }
  /** As it is for code of that realm. A realm is not retired while a plugin is in it, so only code that kept the host for longer finds it gone. */
  const hostIn = (realm: Realm): Host => ({ ...operationsIn({ id: realm.id, reaches: "any realm", realm: Effect.orDie(whileDefined(realm)), gone: Effect.die }), ...everywhere, awaitIdle: idleIn(realm, refIn(realm, "any realm")) })
  const host = hostIn(defaultRealm)

  // Closed after the plugins have stopped, as a scope closes last in, first out; like theirs, its cleanup may not hold up the host for ever.
  const busScope = yield* Scope.make()
  yield* Effect.addFinalizer(() => Effect.flatMap(Effect.forkDetach(Scope.close(busScope, Exit.void)), (closing) => awaitWithin(closing, options.closeTimeout)))
  const { bus, deliver } = makeBus({ ...options, isRealm: (id) => realms.has(id), policy: options.access, link, scope: busScope, dispatched: (event) => lazies.dispatched(event), listenersUp, tell: (event) => revisions.report((w) => { w.event(event) }),
    unheard: (id, realm) => {
      const there = [...plugins.values()].filter((r) => r.def.id === id && hears(r.realm.id, realm))
      return there.length === 0 ? [{ id, realm: realm ?? DEFAULT, state: "uninstalled" }] : there.map((r) => inactiveOf(registry, r) ?? { ...nameOf(r), state: "active" })
    } })
  const base = withService(options.base(host), Events, bus), inRealms = new WeakMap<Realm, BaseServices["services"]>([[defaultRealm, base.services]])
  /** One for each realm, so that the plugins of one share it. */
  const baseFor = (realm: Realm) => {
    const services = inRealms.get(realm) ?? Context.merge(base.services, options.base(hostIn(realm)).services)
    inRealms.set(realm, services)
    return services
  }
  const registry: Registry & { life: Life } = { base, baseFor, realms, interceptions: options.interceptions, mandatoryInterceptions: options.mandatoryInterceptions, catalog: options.catalog, shared: options.shared, requireDigest: options.requireDigest, plugins, life: { state: "open", over: Deferred.makeUnsafe() } }
  const oversight = makeOversight({ ...options, redacted, registry })
  const captures = makeCaptures({ log, nextId: options.nextId, policy: options.capabilities, resolutionTimeout: options.resolutionTimeout, tell: (refused) => revisions.report((w) => { w.event({ type: "resolution-refused", ...refused }) }) })
  const leasesIn = makeLeases(registry, link, () => telemetry.time("hold"), (serviceId, plugin) => revisions.report((w) => { w.event({ type: "lease-timeout", ...(plugin && { plugin }), serviceId }) }))
  // Everything above uses it only once the host runs.
  const revisions: Revisions = yield* makeRevisions({ hostId: options.hostId, eventBuffer: options.eventBuffer, audit, complete, snapshotAt, observe: telemetry.record })
  const transitions = makeTransitions({ registry, plugins, revision: revisions.current, redacted, follows: (w, r, status) => { injection.isHere(nameOf(r)); builds.follows(w, r, status); lazies.follows(w, r, status) } }), { installedAs }: Transitions = transitions
  const cleanup = { each: options.closeTimeout, share: untilLimit(registry, "share") }
  const stops: Stops = makeStops({
    registry, revisions, scheduler, transitions, telemetry, drainTimeout: options.drainTimeout, cleanup, nextRecordId,
    // Each needs the other: an operation begins a stop, and the end of that carries the operation out. No stop ends before both are there.
    fulfil: (...end) => operations.fulfil(...end)
  })
  const close: Close = makeClose({ registry, revisions, stops, audit, endLists: oversight.endLists, onClose: options.onClose })
  // Forked before the shutdown finalizer is added: scopes close last-in first-out, so every plugin has stopped before this closes.
  const activationScopes = yield* Scope.fork(yield* Effect.scope, "sequential")
  const deliveryTo = (owner: Owner) => captures.deliveryTo(toPlugin(registry, owner))
  yield* Effect.forkIn(captures.followPolicy, activationScopes)
  yield* watchInterceptions()
  yield* watchArrangements(options.arrange)
  const builds: Builds = makeBuilds({
    ...options, registry, revisions, scheduler, transitions, stops, activationScopes, cleanup, nextRecordId, deliveryTo, injection,
    // Without an end: whoever waits for a service there would else ask again and again once the host has closed.
    runtimeOf: (owner, cause, watch) => makeRuntime(owner.registration, owner.running, watch, leasesIn(owner.registration.realm, deliveryTo(owner)), Stream.concat(changes, Stream.never), children.mount(owner, cause))
  })
  const lazies: Lazies = makeLazies({ registry, revisions, transitions, stops, builds, clock: yield* Clock.Clock, nextId: options.nextId, nextRecordId, deliver, timers: (timer) => Effect.asVoid(Effect.forkIn(timer, activationScopes)) })
  const children: Children = makeChildren({ access: options.access, refusalList: options.refusalList, link, registry, revisions, scheduler, transitions, stops, builds, nextId: options.nextId, nextRecordId, handleOf, configurations })
  // One that waits for a plugin that the caller holds comes up only after the call.
  const restAfter = (owner: Owner) => Effect.catchTag(settledOf(() => isOver(owner) ? [] : upAfter(registry, owner.registration), () => undefined, undefined, () => Effect.void), "WouldDeadlock", () => Effect.void)
  const operations: Operations = makeOperations({ registry, restAfter, revisions, scheduler, transitions, stops, configurations, undoing: oversight.undoing, drainTimeout: options.drainTimeout, land: builds.land, enter: builds.enter, lending: lendingHere })
  const reconcile = makeReconcile({
    registry, between: revisions.between, byList: oversight.byList, operate: operations.operate,
    install: (ask, { realm, scope }, def, config, options) => installs(ask, { id: realm.id, realm: standing(registry, realm) }, def, config, options, scope),
    mayWait: notHolding, settled: (ids) => Effect.catchTag(settledOf(() => presentOf(ids).filter((x) => "def" in x), () => undefined, undefined, () => Effect.void), "WouldDeadlock", Effect.die),
    refusal: (def, { id }) => refusalOf(options.refusalList, { def, realm: id }), tell: (event) => revisions.report((w) => { w.event(event) })
  })
  yield* Effect.addFinalizer(() => Effect.suspend(() => {
    const begun = close.reported() ? Effect.void : oversight.closing(({ origin }) => close.shutdown(origin, options.shutdownTimeout, true))
    // The outcome of a shutdown that somebody else asked for may still be on its way: after this the writer takes no more.
    return Effect.andThen(begun, Effect.andThen(close.over, oversight.settledUp))
  }))
  // The snapshot after the last would have to be another.
  if (audit) audit.onLoss(onItsOwn(revisions.locked(({ commit }) =>
    registry.life.state === "closed" || Equal.equals(shownAudit, showing(audit, "dropped")) ? Effect.void : commit(nothing))))
  return host
})
