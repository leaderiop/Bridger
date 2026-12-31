// The host: its members, and how plugins are installed and closed (references/core behaviours 03 and 04, 13 for events and `inspect`, and 12 for the close of its scope).
import { NO_CALLS, type CallLogWriter } from "./CallLogWriter.js"
import type { CapabilityPolicyShape } from "./Capability.js"
import { makeCaptures } from "./Captures.js"
import { HashSet, Clock, Deferred, Duration, Effect, Equal, Exit, identity, Option, Scope, Stream, Context } from "effect"
import type { AccessPolicyShape } from "./AccessPolicy.js"
import { type AuditUnavailable, type ConfigFingerprintUnavailable, ConfigInvalid, HostClosed, InvalidDefinition, NotActive, RealmInUse, RealmMismatch, RealmRetiring, type RuleMissing, ServiceUnavailable, SettleTimeout, UnknownPlugin, UnknownRealm, WouldDeadlock, type DefinitionError, type InstallError, InvalidRealm, type LeaseError, type Refusal, type UseError } from "./Errors.js"
import { Annotation, withinDeadline } from "./Annotations.js"
import { makeBuilds, type Builds } from "./Builds.js"
import { makeClose, type Close } from "./Close.js"
import { makeChildren, type Children } from "./Children.js"
import type { HostControls } from "./Controls.js"
import { Events, makeBus } from "./EventBus.js"
import type { HostEvent } from "./Events.js"
import { ACTIVE, INSTALL, OPERATION, RESTART, START, STOP, TIMEOUT, type ActiveOptions, type ChildHandle, type InstallOptions, type StartOptions, type StopOptions } from "./Handle.js"
import { GRANTABLE, type Fallback, type PluginHandle, type Replaced } from "./PluginHandle.js"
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
import { makeConfigurations, nextOf, ownAsFound, ownOf, toldOf, type Found, type ToldConfig } from "./Configuration.js"
import type { AuditRecord } from "./Audit.js"
import { showing, type AuditWriter } from "./AuditWriter.js"
import { only } from "./internal/only.js"
import { idProblem } from "./internal/idProblem.js"
import type { ErrorOf } from "./internal/operationErrors.js"
import { checkNames, withNames, type Names } from "./internal/options.js"
import { giving } from "./internal/members.js"
import { present } from "./internal/present.js"
import { servicesOf } from "./internal/servicesOf.js"
import { madeRegistries } from "./internal/contributors.js"
import { onItsOwn } from "./internal/rescued.js"
import type { OperationGate } from "./OperationGate.js"
import { makeOfferCallEntry, type OfferCallEntry } from "./OfferCallEntry.js"
import { makeOperations, type Operations } from "./Operations.js"
import { DONE, done, makeOversight, NOOP, type Ask } from "./Oversight.js"
import type { Given } from "./Legality.js"
import { awaitWithin } from "./Lifecycle.js"
import { CurrentTransition, heldHere } from "./CodeContext.js"
import type { DesiredPlugin } from "./Desired.js"
import { brokenAmong, inactiveIn, inspectionOf, isAsListed, isComingBack, isIn, isHeldUp, isAwaited, isUnsettled, listensTo, owesRule, runningWith, snapshotOf, withMembers } from "./Observation.js"
import * as Plugin from "./Plugin.js"
import { makeRuntime } from "./PluginRuntime.js"
import { defaultRealm, differingIn, hears, HOST_SERVICE, REALM, realmOf, type Realm, type RealmOptions } from "./Realm.js"
import { dependentsFirst, failingFor, isOfList, makeReconcile, RECONCILE, wrongWith, type OnListFailure, type ReconcileFailure, type ReconcileOptions, type ReconcileReport } from "./Reconcile.js"
import { policyWithin, UNBOUND } from "./Policy.js"
import { callingRealm, callingOwner } from "./Principal.js"
import { ActivePlugin, isOver, nameOf, type Outcome, type Own, type Owner, type Registration } from "./Registration.js"
import { refusalOf, type RefusalListShape } from "./RefusalList.js"
import { absentProvider, available, checkInstall, closesAfter, find, inactiveOf, isClosing, isInstalled, isProvided, type BaseServices, type Life, type Registry, resolve, standing, untilClosing, untilLimit, relyingOn, whenOpen, withService } from "./Resolver.js"
import { makeRevisions, type Revisions, type Writer } from "./Revisions.js"
import { CurrentScheduler } from "./Scheduler.js"
import { makeStops, type Stops } from "./Stops.js"
import { identified, makeTelemetry } from "./Telemetry.js"
import { makeTransitions, type Transitions } from "./Transitions.js"
import { DEFAULT, isMoving, type CloseReport, type HostSnapshot, type PluginId, type PluginInspection, type PluginRef, type RealmSnapshot, snapshotOfRealm } from "./Snapshot.js"
import { serviceIdsOf, toCaller, toPlugin } from "./Wrapping.js"

/** On a handle, and on a copy of one: what it stands for, and in which host. A symbol, as it is for the host alone. */
const INSTALLATION = Symbol("@bridger/core/installation")
interface Bound { readonly [INSTALLATION]: { readonly host: HostLink; readonly find: () => Registration | undefined } }
const isBound = (ref: object): ref is Bound => INSTALLATION in ref
const LEASE: Names<LeaseOptions> = { waitFor: true }, USE: Names<ServiceOptions> = { ...TIMEOUT, ...LEASE }
/** The options of each operation on one plugin. */
const namesOf = (operation: Given["operation"]): Readonly<Record<string, true>> => {
  switch (operation) {
    case "remove": case "disable": return STOP
    case "restart": case "reconfigure": case "replace": return RESTART
    case "enable": case "retry": return START
    case "retryCleanup": return OPERATION
  }
}
/** Whether the call can fail with this, as `Replaced` says of it. */
const isErrorWith = <Rollback extends Fallback>(rollback: Rollback | undefined, error: ErrorOf<"replace"> | NotActive): error is Effect.Error<Replaced<Rollback>> => error._tag !== "ReplaceRolledBack" || rollback !== undefined

export interface ShutdownOptions extends OperationOptions {
  /** How long the whole close may take, as `BridgerOptions.timeouts.shutdown` says. Default: that. */
  readonly timeout?: Duration.Input
}

/** What can be done with the plugins and services of one realm. `E` is how a call fails when there is no such realm. */
export interface RealmOperations<E> {
  /**
   * Brings the plugin in, and waits until it runs, or waits itself for a service that nobody is about to bring. Providers may be installed in any order: a plugin
   * starts by itself once all it requires is active, and once all calls have ended, each plugin that can run does. One that fails to start stays installed, as `failed`, and the call fails with `NotActive`;
   * `onFailure: "report"` leaves out the wait. A plugin that installs one which needs it does not wait for that in its build. Interrupting the caller leaves the plugin installed. For several plugins that belong together there is `reconcile`.
   */
  readonly install: <Raw>(plugin: Plugin.Configured<Raw> | Plugin.Lazy<Raw>, options?: InstallOptions<NoInfer<Raw>>) => Effect.Effect<PluginHandle<Raw>, InstallError | E>
  /**
   * One plugin of this realm, to ask about it or change it: `host.plugin("shop/billing").restart()`. It looks nothing up and does not fail: an id stands for whatever has it when
   * the handle is used, and where nothing has, the call that needs it fails with `UnknownPlugin`. Given a handle, it stands for what that does.
   * Given the definition in place of the id, the compiler checks the configuration of a `reconfigure`.
   */
  readonly plugin: <Raw = unknown>(ref: string | PluginId | PluginHandle<Raw> | ChildHandle<Raw> | Plugin.Configured<Raw> | Plugin.Lazy<Raw>) => PluginHandle<Raw>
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
   * Makes the plugins of this realm match the list, and waits until they run: installs what is missing, replaces and reconfigures what differs, turns on
   * or off, and removes what the list no longer names. When something is not as the list wants it, the call has made all the other changes and fails; `onFailure` can say otherwise.
   * `list` is the name of the list: two in one realm, such as that of the application and that of an administrator, each have their own. A list speaks for this realm alone, and there for what
   * the last one of its name has installed: never for another realm, nor for what others installed. With tenants, each has a list of its own; the
   * realms that are there, for one that no list names any more, are those of the snapshot. Each change is an
   * operation of its own, with its own approval and records.
   * Definitions count as equal when they are one object, or have the same
   * `meta.version` and `meta.digest`: without those, a list whose modules are loaded anew replaces every plugin each time.
   * Calls for one realm make their changes one after another. Interrupting the caller does not stop one that has begun. One that
   * waits for its turn while the list before it waits for the caller, which holds a plugin or is a build or a finalizer of one, fails with `WouldDeadlock`.
   * `Raws` are the encoded forms of the configurations, entry by entry; in a list typed as `DesiredPlugin`s each can be anything.
   */
  readonly reconcile: <const Raws extends ReadonlyArray<unknown>, Mode extends OnListFailure = "fail">(list: string, desired: { readonly [I in keyof Raws]: DesiredPlugin<Raws[I]> }, options?: ReconcileOptions<Mode>) => Effect.Effect<ReconcileReport, ReconcileFailure<Mode> | E>
  /**
   * All of these run, or it fails and says of each that does not why: it has failed, waits for a service that nobody is about to
   * bring, is off, `dormant` or not installed. It answers as soon as none of them changes by itself any more, or when `timeout` has passed.
   * For a group its members count, but for those that somebody turned off. So it is what a program asks before it says that it is ready;
   * `awaitIdle` succeeds whatever has failed, and gives the snapshot that says so.
   */
  readonly requireActive: (refs: ReadonlyArray<PluginRef>, options?: ActiveOptions) => Effect.Effect<void, NotActive | WouldDeadlock | HostClosed | E>
  /**
   * Starts the `dormant` plugins of this realm that a trigger names: those that provide a service, or whose manifest has the
   * contribution or the event. `use` and `lease` start none, so a caller that wants a service of one wakes it first and then waits
   * for it. It needs no approval, like any other consequence of an installation.
   */
  readonly wake: (trigger: LazyTrigger, options?: WakeOptions) => Effect.Effect<WakeReport, HostClosed | E>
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
  /**
   * For a tenant that leaves: removes every plugin of the realm, whoever installed it, and then the realm, so that it is in no snapshot any more. The plugins go as
   * `remove` lets them, each with a request and a record of its own, at the same time but for a provider: that goes after those that need it. A child goes with its parent.
   * From when it begins the realm is `retiring`: what is in it may finish, and whatever would bring something new, such as `install`, `reconcile` or `realms.open`, fails with `RealmRetiring`.
   * There is no way back. When a plugin is still there in the end the realm stays like that, and `RealmInUse` says why: call it again. A caller that holds a plugin of it is told so before anything has begun. "default" stays open, with all that is in it.
   * Afterwards the handle fails with `UnknownRealm`, and an event that names the realm is a defect. The name is free to be opened again: this handle does not speak for that realm.
   */
  readonly retire: (options?: StopOptions) => Effect.Effect<void, UnknownRealm | RealmInUse | HostClosed | Refusal>
}

/**
 * Its own operations are about the realm of whoever has it: a plugin that gets `Bridger.Host` acts in its own realm, as code in
 * `realm.use` does in that one, and the application in "default". `plugin({ id, realm })` is a plugin of another realm, and `realms.get(id)` gives all the operations there.
 */
export interface Host extends RealmOperations<never> {
  /** The realms besides "default", such as one for each tenant. Those that are there are in the snapshot. */
  readonly realms: {
    /**
     * Defines a realm, or gives the one that is there with the same options, for which nobody is asked and nothing is recorded: code need not know whether it is the first. The handle installs into the realm
     * and looks up services there: the services that `isolate` lists mean the
     * providers of that realm to its plugins, and any other service those of the "default" realm. So one definition can run once
     * for each tenant or database. A realm does not change after that: with other options the call fails with `RealmMismatch`. Functions and lists of them, as in `config` and `interceptions`, are the same only if
     * they are the same objects, so keep them outside of the code that calls this. It is no security boundary: see `RealmOptions`.
     */
    readonly open: (id: string, options: RealmOptions, operation?: OperationOptions) => Effect.Effect<RealmHandle, InvalidRealm | RealmMismatch | RealmRetiring | HostClosed | Refusal>
    /** The realm that `open` has defined, for code that does not know its options. */
    readonly get: (id: string) => Effect.Effect<RealmHandle, UnknownRealm>
  }
  /** What is recorded of this host, and how it was set up, for whoever has to answer for it. */
  readonly audit: {
    /**
     * Allows changes again after records may have gone missing (`HostSnapshot.audit`). It says that a person has
     * looked, so it always needs an actor and a reason that is not blank; it brings no lost record back. Fails while the audit sink still does
     * not take what waits for it. Does nothing when nothing is missing, or without a sink.
     */
    readonly acknowledge: (options: { readonly context: OperationContext & { readonly reason: string } }) => Effect.Effect<void, Refusal | HostClosed>
    /**
     * Adds an entry to the `CallLog`, for a companion that sees what the host does not, such as a call that goes to another host. Does nothing without a log.
     * It is here and not on `link`, which every plugin can read: a grant can keep it from one.
     */
    readonly offerCallEntry: OfferCallEntry
    /** How the host was set up. Also readable after it has closed. */
    readonly controls: Effect.Effect<HostControls>
  }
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
   * The first snapshot in which nothing of this realm is starting or stopping. Plugins that wait for a missing provider, that have failed, and parked ones, do not
   * count: whether all is well is for `requireActive`. Nor does what listeners of `emit` still do.
   */
  readonly awaitIdle: (options?: IdleOptions & { /** Of all realms, and not only of this one. */ readonly everyRealm?: boolean }) => Effect.Effect<HostSnapshot, SettleTimeout | WouldDeadlock | HostClosed>
}

export interface HostConfig {
  readonly hostId: string
  /** The ids of the ports that it was made without. */
  readonly withoutPorts: ReadonlyArray<string>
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
      realms: Array.from(realms.values(), (realm) => ({ id: realm.id, state: realm.state, isolatedServiceIds: [...realm.isolated].sort(), availableServiceIds: availableIn(realm) })),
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
  const meantBy = (ref: PluginRef, id: PluginId): (() => Registration | undefined) => typeof ref === "object" && isBound(ref) ? ref[INSTALLATION].find : () => find(registry, id)
  /** Has a call that starts the plugin wait for that, and tell when it does not come about, unless `report` is asked for. `isThere`: where the call can bring it. */
  const comesUp = (onFailure: StartOptions["onFailure"], mine: () => Registration | undefined, plugin: PluginId, isThere = isAsListed) => <A, E>(call: Effect.Effect<A, E>): Effect.Effect<A, E | NotActive | HostClosed> => {
    if (onFailure === "report") return call
    return Effect.flatMap(revisions.between(() => Effect.sync(() => { const r = mine(); return r ? runningWith(registry, [r]) : [] })), (before) => {
      // Without its members, which count for themselves.
      const own = (): NotActive["plugins"] => { const r = mine(); return r ? withMembers(registry, r).flatMap((x) => isThere(x) ? [] : inactiveOf(registry, x) ?? []) : [{ ...plugin, state: "uninstalled" }] }
      /** What needs it is down because it is, unless it runs. */
      const amiss = () => { const down = own(); return down.length > 0 ? down : brokenAmong(registry, before).flatMap((x) => inactiveOf(registry, x) ?? []) }
      const settled = Effect.map(settledOf(withThoseAfter([{ id: plugin, find: mine }]), amiss, undefined, () => Effect.succeed([])), (plugins) => ({ plugins, waited: "settled" as const }))
      const told = Effect.catchTag(settled, "WouldDeadlock", () => Effect.map(revisions.between(() => Effect.sync(amiss)), (plugins) => ({ plugins, waited: "deadlock" as const })))
      return Effect.tap(call, () => Effect.flatMap(told, ({ plugins, waited }) => plugins.length === 0 ? Effect.void : Effect.fail(new NotActive({ plugins, waited }))))
    })
  }
  const handleOf = (r: Registration): PluginHandle => handleFor(nameOf(r), () => isInstalled(registry, r) ? r : undefined)
  const handleFor = <Raw>(plugin: PluginId, mine: () => Registration | undefined): PluginHandle<Raw> => {
    const handle: PluginHandle<Raw> & Bound = {
      ...plugin, [INSTALLATION]: { host: link, find: mine },
      state: Effect.sync(() => mine()?.status.state ?? "uninstalled"),
      requireActive: (options = {}) => withNames("requireActive", ACTIVE, options)(activeOnceSettled([{ id: plugin, find: mine }], options)),
      remove: (options) => on({ operation: "remove" }, mine, plugin, options),
      replace: <Rollback extends Fallback = undefined>(def: Plugin.Installable, { onFailure, rollback, ...given }: ToldConfig & StopOptions & StartOptions & { readonly rollback?: Rollback } = {}) => {
        const { config: _, configFrom: __, ...options } = given, config = toldOf(given) ?? { override: undefined }
        const lost = Effect.suspend(() => mine()?.override && !Plugin.isLazy(def) && !def.config && rollback === undefined
          ? Effect.logWarning(`Bridger: plugin ${plugin.id} had a configuration of its own, which is gone with a version that takes none`).pipe(identified(plugin)) : Effect.void)
        // Another id would leave the plugin under a name that is not its own.
        if (def.id !== plugin.id) return Effect.fail(new InvalidDefinition({ id: def.id, reason: `it is to replace plugin ${plugin.id}, and has another id` }))
        if (rollback) checkNames("replace with a rollback", STOP, { ...options, onFailure })
        const waits = rollback ? identity : comesUp(onFailure, mine, plugin)
        return Effect.andThen(lost, waits(doneTo({ operation: "replace", def, config, ...(rollback && { fallback: { def: rollback } }) }, mine, plugin, options)).pipe(
          Effect.catch((error): Effect.Effect<never, Effect.Error<Replaced<Rollback>>> => isErrorWith(rollback, error) ? Effect.fail(error) : Effect.die(error)),
          Effect.map(handleOf)))
      },
      restart: ({ onFailure, ...options } = {}) => comesUp(onFailure, mine, plugin)(on({ operation: "restart" }, mine, plugin, options)),
      reconfigure: ({ onFailure, ...given }) => {
        const { config: _, configFrom: __, ...options } = given
        return comesUp(onFailure, mine, plugin)(on({ operation: "reconfigure", config: nextOf(given) }, mine, plugin, options))
      },
      disable: (options) => on({ operation: "disable" }, mine, plugin, options),
      enable: ({ onFailure, ...options } = {}) => comesUp(onFailure, mine, plugin, isIn)(on({ operation: "enable" }, mine, plugin, options)),
      retry: ({ onFailure, ...options } = {}) => comesUp(onFailure, mine, plugin)(on({ operation: "retry" }, mine, plugin, options)),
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
    // The close ends every wait, also of a host that is too broken to tell anything more.
    const settled = Effect.raceFirst(Effect.andThen(untilClosing(registry), Effect.fail(new HostClosed())), changes.pipe(Stream.mapEffect(() => now), Stream.map(({ told }) => told), Stream.filter(Option.isSome), Stream.runHead, Effect.map((end) => Option.getOrThrow(end).value)))
    return timeout === undefined ? settled : Effect.timeoutOrElse(settled, { duration: timeout, orElse: () => Effect.flatMap(now, ({ moving, told }): Effect.Effect<A, E> => Option.isSome(told) ? Effect.succeed(told.value) : late(moving)) })
  }))

  /** Waits for those that can come to rest during the call: one that waits for the caller does so only after it. */
  const restOfFree = (present: () => ReadonlyArray<Registration>) => Effect.flatMap(heldHere, (held) =>
    Effect.catchTag(settledOf(() => present().filter((r) => !isHeldUp(registry, held)(r)), () => undefined, undefined, () => Effect.void), "WouldDeadlock", () => Effect.void))
  /** Starts those that sleep, each by the first of its triggers here, and waits until all of them run or cannot. A closing host starts nobody. */
  const broughtUp = (toCome: ReadonlyArray<Registration>, triggers: (r: Registration) => ReadonlyArray<LazyTrigger>) => {
    const wakes = Effect.flatMap(CurrentCorrelation.get, (correlationId) => Effect.forEach(toCome, (r) => Effect.forEach(triggers(r), (trigger) =>
      Effect.catchTag(lazies.wake(trigger, { realm: r.realm.id, context: only("correlationId", Option.getOrUndefined(correlationId)) }), "UnknownRealm", () => Effect.void)), { discard: true }))
    return Effect.andThen(wakes, restOfFree(() => toCome.filter((r) => isInstalled(registry, r))))
  }
  const listenersUp = (eventId: string, realm: string | undefined) => Effect.suspend(() => {
    const isBack = isComingBack(registry), sleeping = listenersToCome(registry, eventId, realm)
    const toCome = [...sleeping, ...Array.from(plugins.values()).filter((r) => (r.asked?.has(eventId) || listensTo(r, eventId)) && !sleeping.includes(r) && hears(r.realm.id, realm) && isBack(r))]
    if (toCome.length === 0) return Effect.void
    const passedOver = Effect.flatMap(heldHere, (held) => Effect.forEach(toCome.filter((r) => isInstalled(registry, r) && isHeldUp(registry, held)(r)), (r) =>
      Effect.logWarning(`Bridger: plugin ${r.def.id} does not hear this dispatch of ${eventId}: it can start only once the caller has ended`).pipe(identified(nameOf(r))), { discard: true }))
    return Effect.catchTag(Effect.andThen(broughtUp(toCome, () => [{ _tag: "OnEvent", eventId }]), passedOver), "HostClosed", () => Effect.void)
  })

  /** What a call names, by its name or by its installation. */
  interface Named { readonly id: PluginId; readonly find: () => Registration | undefined }
  /** Those that stopped with it come back after it: also a caller that does not ask for them finds them as they will stay. */
  const withThoseAfter = (named: ReadonlyArray<Named>) => () => named.flatMap(({ find }) => { const r = find(); return r ? [r, ...relyingOn(registry, r).filter(isAwaited)].flatMap((x) => withMembers(registry, x)) : [] })
  const activityOf = (named: ReadonlyArray<Named>, dependents: boolean) => {
    const meant = (r: Registration): ReadonlyArray<Registration> => dependents ? relyingOn(registry, r).filter(isAwaited) : [r]
    const missing = (): NotActive["plugins"] => {
      const all = named.flatMap(({ find, id }): NotActive["plugins"] => { const r = find(); return r ? [r, ...meant(r)].flatMap((x) => inactiveIn(registry, x)) : [{ ...id, state: "uninstalled" }] })
      // Several of the named may lead to one, and a group to its members.
      return all.filter((x, i) => all.findIndex(({ id, realm }) => id === x.id && realm === x.realm) === i)
    }
    return { missing: revisions.between(() => Effect.sync(missing)), atRest: (timeout: Duration.Input | undefined) => settledOf(withThoseAfter(named), (): Rest => ({ inactive: missing(), waited: "settled" }), timeout, () => revisions.between(() => Effect.sync((): Rest => ({ inactive: missing(), waited: "timeout" })))) }
  }
  interface Rest { readonly inactive: NotActive["plugins"]; readonly waited: "settled" | "timeout" }
  const activeOnceSettled = (named: ReadonlyArray<Named>, { dependents = false, timeout }: ActiveOptions) => Effect.flatMap(activityOf(named, dependents).atRest(timeout), ({ inactive, waited }) =>
    inactive.length === 0 ? Effect.void : Effect.fail(new NotActive({ plugins: inactive, waited })))

  const realmNamed = (id: string): Effect.Effect<Realm, UnknownRealm> => Effect.suspend(() => {
    const realm = realms.get(id)
    return realm ? Effect.succeed(realm) : Effect.fail(new UnknownRealm({ id }))
  })
  /** Whether it is still defined: another realm may have its id by now. */
  const isDefined = (realm: Realm) => realms.get(realm.id) === realm
  const whileDefined = (realm: Realm): Effect.Effect<Realm, UnknownRealm> => Effect.suspend(() => isDefined(realm) ? Effect.succeed(realm) : Effect.fail(new UnknownRealm({ id: realm.id })))
  /** A realm as a caller means it. It is looked up at each step of a call, and `E` is how that fails. */
  interface Target<E> { readonly id: string; /** Whether a reference may name another realm. */ readonly reaches: "any realm" | "itself"; readonly realm: Effect.Effect<Realm, E>; /** Not of one that was retired, though another may have its id by now. */ readonly isThere: () => boolean; /** It was retired in the middle of a call. */ readonly gone: (error: UnknownRealm) => Effect.Effect<never, E> }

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
    const home = Effect.flatMap(into.realm, whenOpen)
    const check = Effect.flatMap(home, (realm): Effect.Effect<Found, DefinitionError | ConfigInvalid | ConfigFingerprintUnavailable> => {
      const error = checkInstall(registry, { realm }, def, disabled)
      return error ? Effect.fail(error) : configurations.ofInstall({ def, realm, link }, given)
    })
    // `check` is asked only of a call that somebody approves or records.
    const fits = Effect.flatMap(home, (realm) => checkInstall(registry, { realm }, def, disabled) ? Effect.void : configurations.fits({ def, realm, link }, given))
    return ask("install", { target, installed: installedAs(() => find(registry, target)), def, policy, check, ...(!disabled && { starts: () => ({ def, realm: into.id }) }) }, (call) => Effect.map(Effect.andThen(fits, revisions.commit((w): Effect.Effect<PluginHandle, DefinitionError | E | RealmRetiring | ConfigInvalid | ConfigFingerprintUnavailable | HostClosed> => {
      if (isClosing(registry)) return Effect.fail(new HostClosed())
      return Effect.flatMap(home, (realm) => {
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
    withNames(request.operation, namesOf(request.operation), options)(operations.operate(oversight.byCaller(options), request, find, target, options))
  const on = <R extends Given>(...call: Parameters<typeof doneTo<R>>) => Effect.asVoid(doneTo(...call))

  /** Throws, inside the effect of a call, for a plugin that a handle must not reach. */
  const refIn = (realm: Pick<Realm, "id">, reaches: Target<unknown>["reaches"]) => (ref: PluginRef): PluginId => {
    if (typeof ref === "string") return { id: ref, realm: realm.id }
    const { id, realm: its = realm.id } = ref
    // What this host did to it would leave the other one with a plugin that it no longer controls.
    if (isBound(ref) && ref[INSTALLATION].host !== link) throw new Error(`host ${link.hostId} was given the handle of plugin ${id} of host ${ref[INSTALLATION].host.hostId}`)
    if (reaches === "itself" && its !== realm.id) throw new Error(`the handle of realm ${realm.id} was given plugin ${id} of realm ${its}`)
    return { id, realm: its }
  }
  /** A plugin given by its id alone is one of this realm. */
  const operationsIn = <E>(into: Target<E>): RealmOperations<E> => {
    const idOf = refIn(into, into.reaches)
    const leases = Effect.flatMap(callingOwner, (caller) => Effect.map(into.realm, (realm) => leasesIn(realm, captures.deliveryTo(toCaller(registry, caller, realm)))))
    return {
      // What is approved and recorded is what the build reads, whatever becomes of the caller's object.
      install: (def, { config, onFailure, ...options } = {}) => withNames("install", INSTALL, options)(Effect.tap(installs(oversight.byCaller(options), into, def, ownOf(config), options),
        (handle) => comesUp(onFailure, meantBy(handle, handle), handle, isIn)(Effect.void))),
      plugin: giving(GRANTABLE, <Raw>(ref: PluginRef) => {
        const plugin = idOf(ref), meant = meantBy(ref, plugin)
        return handleFor<Raw>(plugin, () => plugin.realm === into.id && !into.isThere() ? undefined : meant())
      }),
      use: (key, run, options) => withNames("use", USE, options)(patiently(into.realm, options?.waitFor, (granted) => Effect.flatMap(leases, (from) =>
        from.useAll("use", [key], (taking) => { granted(); return Effect.flatMap(taking, (get) => run(get(key))) }, options)))),
      useAll: (keys, run, options) => withNames("useAll", USE, options)(patiently(into.realm, options?.waitFor, (granted) => Effect.flatMap(leases, (from) =>
        from.useAll("useAll", Object.values(keys), (taking) => { granted(); return Effect.flatMap(taking, (get) => run(servicesOf(keys, get))) }, options)))),
      lease: (keys, options) => withNames("lease", LEASE, options)(patiently(into.realm, options?.waitFor, () => Effect.flatMap(leases, (from) => leasedOrLost(Effect.map(from.lease(Object.values(keys)), (get) => servicesOf(keys, get)))))),
      reconcile: <const Raws extends ReadonlyArray<unknown>, Mode extends OnListFailure = "fail">(name: string, desired: { readonly [I in keyof Raws]: DesiredPlugin<Raws[I]> }, options?: ReconcileOptions<Mode>) => {
        // Read now, not when the effect runs.
        const list = reconcile(name, desired, options), known = options?.onFailure === "report" ? RECONCILE.report : RECONCILE.waiting
        return withNames("reconcile", known, options)(Effect.flatMap(into.realm, (realm) => lendingHere(Effect.catch(list(realm), (error): Effect.Effect<never, E | ReconcileFailure<Mode>> => error._tag === "UnknownRealm" ? into.gone(error) : failingFor(options?.onFailure)(error)))))
      },
      requireActive: (refs, options = {}) => withNames("requireActive", ACTIVE, options)(Effect.andThen(into.realm, Effect.suspend(() => activeOnceSettled(refs.map((ref) => { const id = idOf(ref); return { id, find: meantBy(ref, id) } }), options)))),
      wake: (trigger, options) => withNames("wake", WAKE, options)(Effect.andThen(into.realm, Effect.catchTag(lazies.wake(trigger, { ...options, realm: into.id }), "UnknownRealm", into.gone)))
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
  /** Approved as a whole before anything stops; each removal has its own approval besides. */
  const retires = (realm: Realm, options: StopOptions = {}): Effect.Effect<void, UnknownRealm | RealmInUse | HostClosed | Refusal> => {
    const { drain: _, onDrainTimeout: __, ...asked } = options, target = { id: realm.id, realm: realm.id }
    const check = Effect.andThen(whileDefined(realm), realm.id === DEFAULT ? Effect.fail(new RealmInUse({ id: DEFAULT, plugins: [] })) : Effect.void)
    const inIt = () => Array.from(plugins.values()).filter((r) => r.realm === realm)
    // Somebody else may have removed it by now.
    const removes = (r: Registration) => Effect.map(wrongWith(handleOf(r).remove(options)), (reason) => reason && reason._tag !== "UnknownPlugin" ? [{ r, reason }] : [])
    return oversight.byCaller(asked)("retireRealm", { target, check }, () => Effect.gen(function* () {
      const waitsForCaller = closesAfter(registry, yield* heldHere)
      // In one step with the last look at whether it can be: whatever was not in by now stays out, so what is found below is all there will ever be.
      yield* revisions.commit(() => Effect.flatMap(check, (): Effect.Effect<void, RealmInUse> => {
        const stuck = inIt().filter(waitsForCaller)
        if (stuck.length > 0) return Effect.fail(new RealmInUse({ id: realm.id, plugins: stuck.map((r) => ({ id: r.def.id, reason: new WouldDeadlock(nameOf(r)) })) }))
        realm.state = "retiring"
        return Effect.void
      }))
      const failed = (yield* dependentsFirst(registry, inIt().filter(({ parent }) => !parent).reverse(), removes)).flat(), ofAll = failed.map(({ reason }) => reason).find((x) => isOfList(x) && x._tag !== "RealmRetiring") // no removal brings anything in
      if (ofAll) return yield* ofAll
      return done(yield* revisions.commit((): Effect.Effect<void, UnknownRealm | RealmInUse | HostClosed> => {
        if (isClosing(registry)) return Effect.fail(new HostClosed())
        const left = inIt().map((r) => ({ id: r.def.id, ...only("reason", failed.find((x) => x.r === r)?.reason) }))
        return Effect.andThen(check, left.length > 0 ? Effect.fail(new RealmInUse({ id: realm.id, plugins: left })) : Effect.sync(() => { realms.delete(realm.id) }))
      }))
    }))
  }
  /** Defines it, or gives the one that is there and just like it. */
  const opens = (id: string, given: RealmOptions, asked?: OperationOptions): Effect.Effect<RealmHandle, InvalidRealm | RealmMismatch | RealmRetiring | HostClosed | Refusal> => {
    const realm = realmOf(id, given)
    const standing = Effect.suspend((): Effect.Effect<Realm | undefined, InvalidRealm | RealmMismatch | RealmRetiring | HostClosed> => {
      if (isClosing(registry)) return Effect.fail(new HostClosed())
      const wrong = idProblem(id), owned = [HOST_SERVICE, Events.key].find((serviceId) => realm.isolated.has(serviceId))
      if (wrong !== undefined) return Effect.fail(new InvalidRealm({ id, reason: wrong }))
      if (owned !== undefined) return Effect.fail(new InvalidRealm({ id, reason: `${owned} belongs to the host: every realm shares it` }))
      const there = realms.get(id), differs = there ? differingIn(there, realm) : []
      if (there?.state === "retiring") return Effect.fail(new RealmRetiring({ id }))
      return differs.length > 0 ? Effect.fail(new RealmMismatch({ id, differs })) : Effect.succeed(there)
    })
    const defines = oversight.byCaller(asked)("defineRealm", { target: { id, realm: id }, check: Effect.asVoid(standing) }, () => revisions.commit(() => Effect.map(standing, (there): Outcome<RealmHandle, never> => {
      // Somebody else was faster.
      if (there) return { ...done(realmHandle(there)), how: { as: "noop" } }
      realms.set(id, realm)
      return done(realmHandle(realm))
    })))
    return Effect.flatMap(standing, (there) => there ? Effect.succeed(realmHandle(there)) : Effect.tap(defines, () => Effect.andThen(watchInterceptions(realm), watchArrangements(realm.arrange))))
  }
  const realmHandle = (realm: Realm): RealmHandle => ({
    id: realm.id,
    snapshot: Effect.andThen(whileDefined(realm), Effect.map(Effect.suspend(() => revisions.snapshot), (all) => present(snapshotOfRealm(all, realm.id), "a realm that is defined"))),
    changes: changes.pipe(Stream.map((all) => isDefined(realm) ? snapshotOfRealm(all, realm.id) : undefined), Stream.takeWhile((x) => x !== undefined), Stream.changesWith((a, b) => Equal.equals({ ...a, revision: 0 }, { ...b, revision: 0 }))),
    awaitIdle: (options) => Effect.andThen(whileDefined(realm), Effect.flatMap(idleIn(realm, refIn(realm, "itself"))(options), (all) =>
      Effect.map(whileDefined(realm), () => present(snapshotOfRealm(all, realm.id), "a realm that is defined")))),
    retire: (options) => withNames("retire", STOP, options)(retires(realm, options)),
    ...operationsIn({ id: realm.id, reaches: "itself", realm: whileDefined(realm), isThere: () => isDefined(realm), gone: Effect.fail })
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
    realms: {
      open: (id, given, asked) => Effect.andThen(Effect.sync(() => { checkNames("realms.open", REALM, given) }), withNames("realms.open", OPERATION, asked)(opens(id, given, asked))),
      get: (id) => Effect.map(realmNamed(id), realmHandle)
    },
    audit: {
      acknowledge: (options) => withNames("audit.acknowledge", OPERATION, options)(oversight.byCaller(options)("acknowledgeAuditDegraded", {}, () => revisions.locked(({ commit }): Effect.Effect<Outcome<void, HostClosed>, HostClosed> => {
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
      })
    },
    snapshot: Effect.suspend(() => revisions.snapshot),
    changes,
    events: Stream.suspend(() => revisions.events),
    shutdown: ({ timeout = options.shutdownTimeout, ...asked } = {}) => withNames("shutdown", OPERATION, asked)(Effect.andThen(warnOfOwnHold, Effect.suspend(() => close.reported() ?? oversight.byCaller(asked)("shutdown", { check: mayClose }, ({ origin }) => Effect.andThen(mayClose, close.shutdown(origin, timeout, false))).pipe(Effect.catchTag(["HostClosed", "AuditUnavailable"], Effect.die))))), // a missing record keeps no host from closing
  }
  /** As it is for code of that realm. A realm is not retired while a plugin is in it, so only code that kept the host for longer finds it gone. */
  const hostIn = (realm: Realm): Host => ({ ...operationsIn({ id: realm.id, reaches: "any realm", realm: Effect.orDie(whileDefined(realm)), isThere: () => isDefined(realm), gone: Effect.die }), ...everywhere, awaitIdle: idleIn(realm, refIn(realm, "any realm")) })
  const host = hostIn(defaultRealm)

  // Closed after the plugins have stopped, as a scope closes last in, first out; like theirs, its cleanup may not hold up the host for ever.
  const busScope = yield* Scope.make()
  yield* Effect.addFinalizer(() => Effect.flatMap(Effect.forkDetach(Scope.close(busScope, Exit.void)), (closing) => awaitWithin(closing, options.closeTimeout)))
  const whyUnheard = (r: Registration): RuleMissing["plugins"][number] => inactiveOf(registry, r) ?? { ...nameOf(r), state: "active" }
  const { bus, deliver } = makeBus({ ...options, isRealm: (id) => realms.has(id), policy: options.access, link, scope: busScope, dispatched: (event) => lazies.dispatched(event), listenersUp, tell: (event) => revisions.report((w) => { w.event(event) }),
    unheard: (id, realm) => {
      const there = [...plugins.values()].filter((r) => r.def.id === id && hears(r.realm.id, realm))
      return there.length === 0 ? [{ id, realm: realm ?? DEFAULT, state: "uninstalled" }] : there.map(whyUnheard)
    },
    silent: (eventId, realm, has) => [...plugins.values()].filter((r) => !has(r) && hears(r.realm.id, realm) && owesRule(registry, r, eventId)).map(whyUnheard) })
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
  const restAfter = (owner: Owner) => Effect.catchTag(settledOf(() => isOver(owner) ? [] : relyingOn(registry, owner.registration), () => undefined, undefined, () => Effect.void), "WouldDeadlock", () => Effect.void)
  const operations: Operations = makeOperations({ registry, restAfter, revisions, scheduler, transitions, stops, configurations, undoing: oversight.undoing, drainTimeout: options.drainTimeout, land: builds.land, enter: builds.enter, lending: lendingHere })
  const reconcile = makeReconcile({
    registry, between: revisions.between, byList: oversight.byList, operate: operations.operate, revive: operations.revive,
    install: (ask, { realm, scope }, def, config, options) => installs(ask, { id: realm.id, realm: standing(registry, realm) }, def, config, options, scope),
    settled: (ids) => settledOf(() => presentOf(ids).filter((x) => "def" in x), () => undefined, undefined, () => Effect.void),
    // Whoever asks also waits for something else, which ends when the host closes.
    stuckOn: (ids) => Effect.flatMap(heldHere, (held) => Stream.zipLatestWith(changes, ids, (_, now) => now).pipe(
      Stream.mapEffect((now) => revisions.between(() => Effect.sync(() => presentOf(now).filter((x) => "def" in x).filter(isUnsettled(registry)).find(isHeldUp(registry, held))))),
      Stream.filter((r) => r !== undefined), Stream.runHead, Effect.flatMap(Option.match({ onNone: () => Effect.never, onSome: (r) => Effect.fail(new WouldDeadlock(nameOf(r))) })))),
    settledButHeld: (ids) => restOfFree(() => presentOf(ids).filter((x) => "def" in x)),
    atRest: (ids, timeout) => {
      const { atRest, missing } = activityOf(ids.map((id) => ({ id, find: () => find(registry, id) })), false)
      return Effect.catchTag(atRest(timeout), "WouldDeadlock", () => Effect.map(missing, (inactive) => ({ inactive, waited: "deadlock" as const })))
    },
    fits: (def, realm, config) => configurations.fits({ def, realm, link }, config),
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
