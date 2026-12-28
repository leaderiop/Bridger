// The host: the only place that changes a plugin's state (references/core behaviours 03 to 06 and 08, 13 for events and `inspect`, and 12 for the close of its scope).
import { Cause, Clock, Deferred, Duration, Effect, Equal, Exit, Fiber, HashSet, identity, Option, PubSub, Scope, Semaphore, Stream, SubscriptionRef, Context } from "effect"
import { ActivationFailed, AuditUnavailable, CleanupError, ConfigFingerprintUnavailable, ConfigInvalid, Conflict, DrainTimeout, HostClosed, IdleTimeout, InvalidDefinition, OperationRejected, PluginRemoved, ReplaceError, ReplaceRolledBack, Superseded, UnknownPlugin, WaitTimeout, WouldDeadlock, type InstallError, type LeaseRevoked, type LeaseTimeout, type OperationError, type Refusal, type RemoveError, type ServiceUnavailable, type StopError } from "./Errors.js"
import type { HostControls } from "./Controls.js"
import { Events, makeBus } from "./EventBus.js"
import type { HostEvent } from "./Events.js"
import { HeldPlugins, makeLeases, noLeases, revoke, type Leases, type UseOptions } from "./Lease.js"
import { Annotations, recorded } from "./Annotations.js"
import { Actor, checkAttribution, correlated, CurrentCorrelation, CurrentOrigin, following, type AttributionPolicy, type OperationContext, type OperationOptions, type Origin } from "./Attribution.js"
import { describeChange, type ConfigFingerprinter, type FingerprintQuery } from "./ConfigFingerprinter.js"
import { copied } from "./internal/copied.js"
import type { AuditRecord, ConfigChange, SystemTransition } from "./Audit.js"
import type { AuditWriter, RecordDraft } from "./AuditWriter.js"
import { frozen } from "./internal/wellFormed.js"
import { ask, type OperationGate, type OperationRequest } from "./OperationGate.js"
import { awaitWithin, build, type BuildFailure, changedFields, changesBetween, close, closeAgain, CurrentTransition, keeping, leaked, partOfChange, tryConfig, type ConfigSource } from "./Lifecycle.js"
import type * as Plugin from "./Plugin.js"
import { makeRuntime, watchHealth } from "./PluginRuntime.js"
import { checkAgain, checkInstall, incoming, missing, nameOf, REALM, resolve, type Activation, type Call, type Override, type Who, type Change, type Drive, type Flight, type Leak, type Provider, type Registration, type Registry, type Status, type Stopping } from "./Resolver.js"
import { identified, makeTelemetry, traced } from "./Telemetry.js"
import type { CloseReport, Failure, HostSnapshot, Mutation, Operation, PluginId, PluginInspection, PluginRef, PluginSnapshot, PluginState, ProviderId, StopNext, StopReason } from "./Snapshot.js"

export interface InstallOptions extends OperationOptions {
  /** Replaces the configuration source for this plugin. Decoded at each activation, not here. */
  readonly config?: unknown
  /** Registers the plugin without starting it; it holds none of the services it provides. */
  readonly disabled?: boolean
}

export interface RemoveOptions extends OperationOptions {
  /** How long each plugin that has to stop may wait for its leases. Default: the host's `drainTimeout`. */
  readonly drain?: Duration.Input | "forever"
  /** After `drain`, interrupt whoever still holds a lease instead of failing. What they did outside the program is not undone. */
  readonly force?: boolean
}

export interface ReplaceOptions extends RemoveOptions {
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

/** Bound to one installation: it never speaks for a later plugin with the same id. */
export interface PluginHandle {
  /** The name, for the host's own operations: those act on whatever plugin has it by then. */
  readonly plugin: PluginId
  readonly state: Effect.Effect<PluginState | "uninstalled">
  /** Fails at once when the plugin fails. Without `timeout` it waits as long as the plugin waits for a provider. */
  readonly awaitActive: (options?: { readonly timeout?: Duration.Input }) => Effect.Effect<void, ActivationFailed | PluginRemoved | WaitTimeout>
  /** `Host.remove` for this installation only; `UnknownPlugin` once it has ended. */
  readonly remove: (options?: RemoveOptions) => Effect.Effect<void, RemoveError>
  /** `Host.restart` for this installation only; `UnknownPlugin` once it has ended. */
  readonly restart: (options?: RemoveOptions) => Effect.Effect<void, StopError>
}

/** The other members of BEH-BR-013 arrive with the behaviours that specify them. */
export interface Host {
  /**
   * Registers the plugin and returns; it does not wait for the build. Providers may be installed in any order: a plugin
   * starts by itself once all it requires is active. A plugin that cannot start is a state, not an error of this call.
   */
  readonly install: (plugin: Plugin.Any, options?: InstallOptions) => Effect.Effect<PluginHandle, InstallError | ConfigFingerprintUnavailable | HostClosed | Refusal>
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
  readonly enable: (ref: PluginRef, options?: OperationOptions) => Effect.Effect<void, Refusal | UnknownPlugin | Conflict | InstallError | WouldDeadlock | HostClosed>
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
  /** Runs the callback with the service of an active plugin, or of the application, which stays open until the callback has ended. */
  readonly use: <I, S, A, E, R>(key: Context.Key<I, S>, run: (service: S) => Effect.Effect<A, E, R>, options?: UseOptions) =>
    Effect.Effect<A, E | ServiceUnavailable | LeaseRevoked | LeaseTimeout, R>
  /** `use` for several services: all of them or none. */
  readonly useAll: Leases["useAll"]
  /**
   * Holds the services until the scope closes. A removal with `force`, and a closing host, interrupt the fiber that called
   * this; where that is unacceptable use `use`, which runs its callback in a fiber of its own.
   */
  readonly lease: Leases["lease"]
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
  readonly closeTimeout: Duration.Input | "forever"
  readonly drainTimeout: Duration.Input | "forever"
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
const activationOf = (status: Status) => "running" in status && status.running ? status.running.number : status.state === "starting" ? status.activation : undefined
/** What each operation overtakes when it finds it in flight; one of its own kind it joins, and any other refuses it (BEH-BR-072). */
const OVERTAKES: Record<Operation, ReadonlyArray<Operation>> = { remove: ["replace", "restart", "reconfigure", "disable"], replace: ["replace", "restart", "reconfigure"], disable: ["restart", "reconfigure"], restart: [], reconfigure: [] }
/** Either joins the other: both end in one fresh start. */
const isRestart = (operation: string) => operation === "restart" || operation === "reconfigure"
/** They start a plugin that holds nothing, and stop none. */
type Start = "enable" | "retry"
const isPlain = (x: unknown): x is object => typeof x === "object" && x !== null && !Array.isArray(x)
const isMoving = (x: { readonly state: PluginState; readonly parked?: boolean }) => x.state === "starting" || (x.state === "stopping" && x.parked !== true)

export const makeHost = (options: HostConfig): Effect.Effect<Host, never, Scope.Scope> => Effect.gen(function* () {
  const plugins = new Map<string, Registration>(), telemetry = makeTelemetry(yield* Effect.context<never>())
  let revision = 0, activations = 0, building = 0, seq = 0, closing = false, silent = false
  let lastRevision: number | undefined
  const { audit, fingerprinter, gate } = options, closeBegun = Deferred.makeUnsafe<void>()
  /** The audit state as the latest snapshot shows it. */
  let shownDegraded = false, shownDropped = 0
  /** What the report of the close needs and the last snapshot does not show. */
  const stopped: Array<PluginId> = [], overran = new Map<Registration, number>(), forced = new Set<Registration>()

  // ---- observation
  const providerIds = (def: Plugin.Any, captured?: ReadonlyMap<string, Provider>): ReadonlyArray<ProviderId> => {
    const owners = new Map<Provider["owner"] | Registration, ProviderId>()
    for (const { key } of def.requires) {
      const owner = (captured ? captured.get(key) : resolve(registry, key))?.owner ?? "base"
      if (owner === "base") owners.set(owner, owner)
      else owners.set(owner.registration, { id: owner.registration.def.id, realm: REALM, activation: owner.activation })
    }
    return [...owners.values()]
  }
  // Derived, so that a stop always says what it is for now, whoever has taken it over meanwhile (BEH-BR-027).
  const reasonOf = ({ pending, status }: Registration): StopReason => closing ? "shutdown" : status.state === "stopping" && status.failure ? "runtime-failure" : pending?.operation ?? "dependency-loss"
  const nextOf = (r: Registration, { failure, system }: Stopping): StopNext => {
    if (closing) return "gone"
    if (failure) return "failed"
    if (!system && r.pending?.operation === "remove") return "gone"
    if (!system && r.pending?.operation === "disable") return "disabled"
    return missing(registry, incoming(r) ?? r.def).length > 0 ? "waiting" : "starting"
  }
  const snapshotOf = (r: Registration): PluginSnapshot => {
    const { def, status, discardedFailures } = r
    const { version, digest, description } = def.meta ?? {}
    const common = { id: def.id, realm: REALM, ...declared(def), ...(def.meta && { meta: { ...(version !== undefined && { version }), ...(digest !== undefined && { digest }), ...(description !== undefined && { description }) } }) }
    switch (status.state) {
      case "waiting": return { ...common, state: "waiting", missingServiceIds: missing(registry, def), ...(discardedFailures >= options.staleFailureLimit && { flapping: { discardedFailures } }) }
      case "starting": return { ...common, state: "starting", activation: status.activation, providerIds: providerIds(def, status.running?.providers) }
      case "active": return { ...common, state: "active", activation: status.running.number, providerIds: providerIds(def, status.running.providers), health: status.running.health }
      case "stopping": return { ...common, state: "stopping", reason: reasonOf(r), next: nextOf(r, status), parked: status.parked }
      case "failed": return { ...common, state: "failed", failure: status.failure, missingServiceIds: missing(registry, def) }
      case "disabled": return { ...common, state: "disabled" }
    }
  }
  const hostSnapshot = (): HostSnapshot => ({
    hostId: options.hostId, revision, plugins: Array.from(plugins.values(), snapshotOf),
    availableServiceIds: [...registry.base.mapUnsafe.keys(), ...Array.from(plugins.values()).flatMap(({ def, status }) => status.state === "active" ? def.provides.map((k) => k.key) : [])].sort(),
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
    if (silent) { drafts = []; return }
    silent = drafts.some(({ type }) => type === "closed")
    const common = { hostId: options.hostId, timestamp: new Date(yield* Clock.currentTimeMillis).toISOString(), revision }
    const events = drafts.map((draft): HostEvent => ({ ...draft, ...common }))
    drafts = []
    yield* PubSub.publishAll(pubsub, events)
    yield* Effect.forEach(events, telemetry.record, { discard: true })
  })

  // ---- records: of what the host does as a consequence, written down like the events, and handed over in the same order
  const described = (when: "before" | "after", r: Registration | undefined): Pick<RecordDraft, "before" | "after"> => only(when, r && isInstalled(r) ? { state: r.status.state, ...versionOf(r.def), revision } : undefined)
  const notes: Array<{ readonly operation: SystemTransition; readonly r: Registration; readonly origin: Origin; readonly before: Pick<RecordDraft, "before">; readonly more: Pick<RecordDraft, "error" | "endsIntentOf" | "configChange">; readonly recordId: string | undefined }> = []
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
  /** The only place where a registered plugin changes state. */
  const move = (r: Registration, status: Status, why: Pick<StateChange, "trigger" | "causeSeq">) => {
    const from = r.status.state, before = activationOf(r.status), event = about(r, activationOf(status) ?? before)
    r.status = status
    if (status.state === "stopping") r.stopSeq = event.seq
    if (status.state === "waiting") launch.push(watchForStall(r))
    if (from === "active" && status.state === "stopping" && status.running.leaving) Deferred.doneUnsafe(status.running.leaving, Exit.void)
    if (status.state === "active") {
      const { running, services } = status
      const leaving = running.leaving = Deferred.makeUnsafe()
      // Its own failure came while a stop ran that was then aborted.
      if (running.signal) launch.push(locked(Effect.suspend(() => breakDown(r, running))))
      else if (r.def.health) launch.push(watchHealth(r, running, services, leaving, {
        show: (health) => {
          const show = (origin?: Origin) => locked(Effect.suspend(() => runs(r, running) && running.health !== health ? apply(() => Effect.sync(() => {
            if (origin) note("health-degraded", r, origin)
            running.health = health
          })) : Effect.void))
          return audit && health === "degraded" ? correlated(undefined, options.nextId)(Effect.flatMap(correlation, (correlationId) => show({ correlationId }))) : show()
        },
        fail: signal(r, running)
      }))
    }
    drafts.push({
      type: "state-changed", ...event, from, to: status.state, ...why,
      ...(status.state === "stopping" && { reason: reasonOf(r) }), ...(status.state === "failed" && { failure: status.failure })
    })
  }
  const unregister = (r: Registration) => {
    plugins.delete(r.def.id)
    drafts.push({ type: "plugin-removed", ...about(r) })
  }
  const buildFinished = (r: Registration, outcome: "success" | "failure" | "interrupted", durationMs: number, stale: boolean) => {
    r.lastBuildMs = durationMs
    const discarded = stale && outcome !== "success"
    if (discarded) r.discardedFailures++
    else if (!stale) r.discardedFailures = 0
    drafts.push({ type: "build-finished", ...about(r), outcome, durationMs, ...(stale && { stale }), ...(discarded && { discardedFailures: r.discardedFailures }) })
    if (discarded && !closing && r.discardedFailures >= options.staleFailureLimit) drafts.push({ type: "build-flapping", ...about(r), discardedFailures: r.discardedFailures })
  }

  // ---- changing state
  const correlation = Effect.map(CurrentCorrelation.get, Option.getOrThrow)
  const origin: Effect.Effect<Origin> = Effect.zipWith(correlation, CurrentOrigin, (correlationId, recordId) => ({ correlationId, recordId }))
  /** What a call is about: nothing when it is the whole host. */
  interface Subject<E> {
    readonly target?: PluginId
    readonly find?: () => Registration | undefined
    /** The definition it brings; else that of the plugin counts. */
    readonly def?: Plugin.Any
    /** What can be refused before the request is recorded, and what that found out. */
    readonly check?: Effect.Effect<Pick<Call, "configChange" | "read"> | void, E>
  }
  /** The calls that still owe the trail a record: the outcome of a shutdown comes after theirs. */
  const owing = new Set<Deferred.Deferred<void>>()
  const settledUp = (but?: Deferred.Deferred<void>) => Effect.timeoutOption(Effect.forEach([...owing].filter((over) => over !== but), Deferred.await, { discard: true }), options.controls.auditTimeout)
  /**
   * With an audit sink or a gate: no change before it is approved and its request is written, and one record of how it ended,
   * whatever becomes of the caller (BEH-BR-188, 198, 203, 221). So the call runs in a fiber of the host, which an
   * interruption reaches only in its `waits`. `undoing` is what a change of the host's own takes back.
   */
  const overseen = <A, E>(operation: Mutation, who: Who, { check = Effect.void, def, find = () => undefined, target }: Subject<E>, call: (call: Call) => Effect.Effect<A, E>, undoing?: Origin): Effect.Effect<A, E | AuditUnavailable | OperationRejected | HostClosed> => Effect.gen(function* () {
    const { actor: { display, id, kind }, reason } = who
    const closes = operation === "shutdown", acknowledges = operation === "acknowledgeAuditDegraded"
    if (audit?.degraded !== undefined && !closes && !acknowledges && !undoing) return yield* new AuditUnavailable({ operation, message: `records may be missing from the audit trail: ${audit.degraded}` })
    const mine = yield* correlation, correlationId = who.correlationId || mine
    const request = { actor: { id, kind, ...only("display", display) }, ...only("reason", reason), operation, ...only("target", target), correlationId }
    const labels = who.annotations ?? Annotations.empty
    const common = { ...request, ...(audit && recorded(labels)), ...only("causationId", undoing?.recordId), ...only("undoes", undoing?.recordId) }
    const answered = (found: Pick<Call, "configChange" | "read">, over: Deferred.Deferred<void>, waits: Call["waits"]) => Effect.gen(function* () {
      const now = find()?.def, presented = { ...concerns(found.configChange), ...only("definition", target && versionOf(def ?? now)) }
      const asked = () => ({ ...common, ...presented, ...described("before", find()), ...only("droppedSinceAck", acknowledges ? audit!.sinceAck : undefined) })
      if (gate && operation !== "shutdown") {
        const why = yield* ask(gate, Object.freeze({ ...frozen<Omit<OperationRequest, "annotations">>({ ...request, operation, ...presented, ...only("undo", undoing && true) }), annotations: Annotations.filter(labels, "gate") }), { closing: Deferred.await(closeBegun), timeout: options.controls.gateTimeout, waits })
        if (why !== undefined) {
          if (audit) yield* audit.add(() => ({ ...asked(), phase: "rejected", error: { _tag: "OperationRejected", message: why } }))
          return yield* closing && why === "host-closed" ? new HostClosed() : new OperationRejected({ operation, ...only("target", target), reason: why })
        }
      }
      const requested = audit && (yield* audit.add(() => ({ ...asked(), phase: "requested" })))
      const made: Call = { origin: { correlationId: mine, recordId: requested?.recordId }, who, approved: gate && !def ? now : undefined, waits, ...found }
      const exit = yield* Effect.exit(Effect.flatMap(!audit ? Effect.succeed(true) : requested ? waits(requested.written) : Effect.succeed(false), (written): Effect.Effect<A, E | AuditUnavailable> => written || closes
        ? Effect.provideService(call(made), CurrentOrigin, requested?.recordId)
        : Effect.fail(new AuditUnavailable({ operation, message: requested ? "the audit sink did not take the record of the request in time" : "too many records wait for the audit sink" }))))
      const { configChange, joined, noop, overtakenBy, resumes } = made
      // The trail of a host ends with the outcome of its shutdown.
      if (closes && !joined) yield* settledUp(over)
      if (audit && requested) yield* audit.add(() => {
        const error = Exit.isFailure(exit) ? errorOf(exit.cause) : undefined, superseded = error?._tag === "Superseded", { sinceAck } = audit
        if (acknowledges && !error) audit.sinceAck = 0
        return {
          ...common, correlationId: joined?.correlationId ?? correlationId, ...only("causationId", joined ? correlationId : superseded ? overtakenBy : undefined),
          phase: joined ? "joined" : superseded ? "superseded" : error ? "failed" : "completed", ...only("noop", noop), ...described("after", find()), ...concerns(configChange), ...only("error", error), ...only("resumes", resumes), ...only("droppedSinceAck", acknowledges ? sinceAck : undefined)
        }
      })
      return yield* exit
    })
    const run = Effect.uninterruptibleMask((waits) => Effect.gen(function* () {
      const found = (yield* waits(check)) ?? {}, over = Deferred.makeUnsafe<void>()
      // The trail may have ended meanwhile. From here on a shutdown waits for this call.
      if (closing && !closes) return yield* new HostClosed()
      owing.add(over)
      return yield* Effect.ensuring(answered(found, over, waits), Effect.sync(() => {
        owing.delete(over)
        Deferred.doneUnsafe(over, Exit.void)
      }))
    }))
    return yield* Effect.uninterruptibleMask((restore) => Effect.flatMap(Effect.forkDetach(run), (fiber) => Effect.onInterrupt(restore(Fiber.join(fiber)), () => Effect.sync(() => fiber.interruptUnsafe()))))
  })
  const attributed = <A, E>(operation: Mutation, { context }: OperationOptions = {}, call: (call: Call) => Effect.Effect<A, E>, subject: Subject<E> = {}): Effect.Effect<A, E | HostClosed | Refusal> => Effect.suspend((): Effect.Effect<A, E | HostClosed | Refusal> => {
    if (closing && operation !== "shutdown") return Effect.fail(new HostClosed())
    return Effect.flatMap(checkAttribution(operation, context, operation === "acknowledgeAuditDegraded" ? { require: true, requireReason: [operation] } : options.attribution), (who) =>
      correlated(context?.correlationId, options.nextId)(audit || gate || fingerprinter ? overseen(operation, { ...who, correlationId: context?.correlationId }, subject, call) : Effect.flatMap(origin, (origin) => call({ origin, waits: identity }))))
  })
  const lock = yield* Semaphore.make(1)
  /** What a change sets going, forked once the change is published, in fibers of the host: no caller can interrupt it. */
  const launch: Array<Effect.Effect<unknown>> = []
  /** Publishes what `write` reports without a new revision: it changes nothing that a snapshot shows. */
  const report = (write: () => void) => Effect.suspend(() => { write(); return publish }).pipe((effect) => Semaphore.withPermit(lock, effect), Effect.uninterruptible)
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
      if (closing && !Array.from(plugins.values()).some(({ retrying, status }) => retrying || isMoving(status))) {
        lastRevision = revision
        drafts.push({ type: "closed", seq: ++seq })
      }
      // A closed host counts none, or what leaked in it would be counted for as long as the process lives.
      telemetry.show(lastRevision === undefined ? Array.from(plugins.values(), ({ status }) => status.state) : [])
      yield* handOver
      yield* SubscriptionRef.set(feed, hostSnapshot())
      yield* publish
      for (const run of launch.splice(0)) yield* Effect.forkDetach(run)
    })))
  const locked = <A, E>(effect: Effect.Effect<A, E>) => Effect.uninterruptible(Semaphore.withPermit(lock, effect))
  const transact = <A, E>(change: () => Effect.Effect<A, E>) => locked(apply(change))

  /** Only inside `apply`. In order of becoming ready, then of registration (BEH-BR-034). A closing host has nothing left that waits or is queued. */
  const startReady = Effect.gen(function* () {
    const cause = drafts.find((draft) => draft.type === "state-changed" && draft.to === "active")
    for (const r of plugins.values()) if (r.status.state === "waiting" && missing(registry, r.def).length === 0)
      move(r, { state: "starting", activation: ++activations }, { trigger: "provider-return", ...(cause && { causeSeq: cause.seq }) })
    const here = yield* Effect.context<never>()
    const queued = Array.from(plugins.values()).flatMap((r) => r.status.state === "starting" && r.status.running === undefined ? [{ r, number: r.status.activation, origin: r.status.origin ??= here }] : [])
    for (const { r, number, origin } of queued.sort((a, b) => a.number - b.number)) {
      if (building >= options.concurrency) break
      const providers = new Map(r.def.requires.map(({ key }) => [key, resolve(registry, key)!]))
      const running: Activation = { number, providers, ...keeping(yield* Scope.fork(activationScopes, "sequential")), ended: yield* Deferred.make<void>(), leases: new Set(), listeners: new Set(), reactive: [], background: [], health: "unknown", failedChecks: 0 }
      r.status = { state: "starting", activation: number, running }
      building++
      drafts.push({ type: "build-started", ...about(r) })
      launch.push(Effect.updateContext(activate(r, running), () => origin))
    }
  })

  /** The provider whose stop makes what this activation captured useless. */
  const leavingProvider = ({ providers }: Activation) => Array.from(providers.values(), ({ owner }) => owner)
    .find((owner) => owner !== "base" && owner.registration.status.state !== "active") as Exclude<Provider["owner"], "base"> | undefined
  const lostTo = ({ stopSeq }: Registration): Pick<StateChange, "trigger" | "causeSeq"> => ({ trigger: "dependency-loss", ...(stopSeq !== undefined && { causeSeq: stopSeq }) })

  /** What follows a build whose plugin has to go is part of the change that wants it gone, not of the one that began the build. */
  const forWhom = (r: Registration, lost: ReturnType<typeof leavingProvider>) => {
    const provider = lost?.registration.status, from = (closing ? end : r.pending ?? (provider?.state === "stopping" ? provider.drive : undefined))?.origin
    return from === undefined ? <A>(rest: Effect.Effect<A>) => rest : following(from)
  }

  const activate = (r: Registration, running: Activation): Effect.Effect<void> => Effect.gen(function* () {
    const began = yield* Clock.currentTimeMillis
    const result = yield* partOfChange(r)(build(r, running, makeRuntime(r, running, signal(r, running), leases, SubscriptionRef.changes(feed)), options))
    const durationMs = (yield* Clock.currentTimeMillis) - began, mine = yield* origin
    // A build whose plugin has to go, or whose provider leaves, is left to end and then discarded (BEH-BR-039).
    let part!: ReturnType<typeof forWhom>
    const published = Exit.isFailure(result) ? undefined : yield* locked(Effect.suspend(() => running.signal ? Effect.succeed(undefined) : apply(() => {
        const lost = leavingProvider(running), stale = closing || r.pending !== undefined || lost !== undefined
        part = forWhom(r, lost)
        building--
        buildFinished(r, "success", durationMs, stale)
        if (!stale) note("system-start", r, mine)
        if (!stale) move(r, { state: "active", running, services: result.value }, { trigger: "system" })
        else move(r, { state: "stopping", running, services: result.value, parked: false, closing: true, system: !r.pending }, closing ? { trigger: "shutdown" } : r.pending ? { trigger: "operator" } : lostTo(lost!.registration))
        return Effect.succeed(!stale)
    })))
    if (published !== undefined) return published ? undefined : yield* part(Effect.flatMap(traced("stop", r.def.id, running.number)(closeStopped(r, running)), stopEnded(r, running)))
    const { failure, leaks: early }: BuildFailure = Option.getOrElse(Exit.findErrorOption(result), () => ({ message: running.signal!.message, failure: { phase: "activation", code: "RuntimeFailed", message: running.signal!.message }, leaks: [] }))
    let lost: ReturnType<typeof leavingProvider>
    yield* report(() => {
      lost = leavingProvider(running)
      part = forWhom(r, lost)
      if (failure.code === "ConfigInvalid") drafts.push({ type: "config-rejected", ...about(r), message: failure.message })
      buildFinished(r, failure.code === "BuildTimeout" ? "interrupted" : "failure", durationMs, closing || r.pending !== undefined || lost !== undefined)
    })
    const leaks = [...early, ...yield* part(partOfChange(r)(close(r, running, options.closeTimeout)))]
    const outcome = leaks.length > 0 ? leaked(leaks, failure.message) : lost ? undefined : failure
    yield* part(ended(r, running, outcome, leaks, lost && lostTo(lost.registration), () => { building-- }))
  })

  /** The activation holds nothing any more, or has leaked: a leak stays visible until an operator acts, even as the host closes. */
  const ended = (r: Registration, running: Activation, failure: Failure | undefined, leaks: ReadonlyArray<Leak>, why: Pick<StateChange, "trigger" | "causeSeq"> = { trigger: "system" }, also: () => void = () => {}) => Effect.gen(function* () {
    const leak = failure?.phase === "cleanup" ? failure : undefined
    if (leak) yield* Effect.logError(`Bridger: plugin ${r.def.id} did not clean up: ${leak.causes!.map(({ message }) => message).join("; ")}`).pipe(identified(r.def.id))
    const mine = yield* origin
    yield* locked(Effect.suspend(() => {
      const { pending, status } = r, stopping = status.state === "stopping"
      // Whoever drives it by now: it may have been taken over since this fiber began.
      const from = (closing ? end : (stopping ? status.drive : undefined) ?? pending)?.origin ?? mine
      return following(from)(apply(() => {
      also()
      const system = stopping && status.system
      if (stopping) note("system-stop", r, from, failed(closing ? leak : failure))
      else if (leak || (failure && !pending && !closing)) note("system-start", r, from, failed(failure))
      delete r.pending
      if (leak) move(r, { state: "failed", failure: leak, leaks }, { trigger: "system" })
      if (closing) {
        if (!leak && status.state === "stopping") stopped.push(nameOf(r))
        if (!leak) unregister(r)
      }
      else if (!pending) { if (!leak) move(r, failure ? { state: "failed", failure, leaks } : { state: "waiting" }, why) }
      else if (leak && !system) settle(pending, Exit.fail(new CleanupError({ ...nameOf(r), message: leak.message, causes: leak.causes! })))
      else {
        // The stop was not the operation's own: only now does the operation meet the state it left, and reserved nothing before (BEH-BR-074).
        if (system && !leak) move(r, { state: "waiting" }, why)
        const step = system && unfit(r, pending) || decide(r, pending.operation, pending, "system")
        if (typeof step === "function") step()
        settle(pending, step === undefined || typeof step === "function" ? Exit.void : Exit.fail(step))
      }
      return Effect.void
      }))
    }))
    yield* Deferred.succeed(running.ended, undefined)
  })

  // ---- stopping (behaviours 06 and 08)
  /** Decides what a drive's callers get. They get it after the change that decided it is published. */
  const settle = (drive: Drive, exit: Exit.Exit<void, OperationError>) => {
    if (drive.settled) return
    drive.settled = true
    launch.push(Deferred.done(drive.over, exit))
  }
  /** Every activation that captured a service of `r`: built, building or stopping. */
  const dependentsOf = (r: Registration) => Array.from(plugins.values()).flatMap((d) => "running" in d.status && d.status.running &&
    Array.from(d.status.running.providers.values()).some(({ owner }) => owner !== "base" && owner.registration === r) ? [{ d, running: d.status.running }] : [])

  /** Hides the plugin and all that depends on it in one revision (BEH-BR-042). What is being built is left to end: `activate` discards it. */
  const beginStop = (r: Registration, { running, services }: Extract<Status, { readonly state: "active" }>, drive: Drive, system: boolean, why: Pick<StateChange, "trigger" | "causeSeq">, failure?: Failure) => {
    move(r, { state: "stopping", running, services, parked: false, closing: false, system, drive, ...(failure && { failure }) }, why)
    launch.push(stop(r, running, drive))
    for (const { d } of dependentsOf(r))
      if (d.status.state === "active") beginStop(d, d.status, drive, true, lostTo(r))
    for (const d of plugins.values())
      if (d.status.state === "starting" && d.status.running === undefined && d.def.requires.some(({ key }) => r.def.provides.some((k) => k.key === key))) move(d, { state: "waiting" }, lostTo(r))
  }

  /** What a record says of a parked operation that will not be carried out, and of the configuration it does not bring. */
  /** The fields go back to what they were, so the fingerprints are those of the override that stays. */
  const endOf = ({ config, origin, target }: Flight) => {
    const paths = config?.change?.paths, fingerprints = target?.override?.change?.fingerprints?.filter(({ path }) => paths?.includes(path))
    return { ...only("endsIntentOf", origin.recordId), ...concerns(paths && { paths, ...only("fingerprints", fingerprints?.length ? fingerprints : undefined) }) }
  }
  /** Takes a parked stop up again. Only a call for this very plugin, its `flight`, keeps an operation alive (BEH-BR-080). */
  const resume = (r: Registration, status: Stopping, drive: Drive, by: "operator" | "cascade" | "shutdown", flight?: Flight) => {
    if (!flight && r.pending) note("intent-ended", r, drive.origin, endOf(r.pending))
    drafts.push({ type: "stop-resumed", ...about(r), by, ...(!flight && r.pending && { endsIntent: r.pending.operation }) })
    if (flight) r.pending = flight
    else delete r.pending
    r.status = { ...status, parked: false, system: status.system || !flight, drive }
    launch.push(stop(r, status.running, drive))
  }
  /** Every stop that runs for `from` goes on for the operation that overtook it, under that one's limits. */
  const takeOver = (from: Flight, to: Flight) => {
    for (const r of plugins.values()) if (r.status.state === "stopping" && r.status.drive === from) {
      r.status = { ...r.status, drive: to }
      if (!r.status.closing) launch.push(stop(r, r.status.running, to))
    }
    from.call.overtakenBy = to.origin.recordId
    settle(from, Exit.fail(new Superseded(nameOf(from.target!))))
  }

  /** Waits for `step`, which `who` holds up. Past the limit it takes the leases of `who` back and waits on, or gives up for the whole drive. */
  const within = (step: Effect.Effect<void>, who: Registration, running: Activation, drive: Drive): Effect.Effect<void> => Effect.gen(function* () {
    if (yield* Effect.raceFirst(Effect.as(step, true), Effect.as(drive.expiry, false))) return
    if (!drive.force) return yield* Effect.andThen(giveUp(drive, who, running), Effect.never)
    const { count, interrupt } = revoke(running)
    if (closing && count > 0) forced.add(who)
    if (count > 0) yield* report(() => {
      note("lease-revoked", who, drive.origin)
      drafts.push({ type: "lease-revoked", ...about(who), leases: count })
    })
    yield* interrupt
    yield* step
  })
  /** The call fails, and every stop of its own that has not begun to close stays where it is (BEH-BR-074). */
  const giveUp = (drive: Drive, who: Registration, { leases }: Activation) => locked(Effect.suspend(() => drive.settled ? Effect.void : apply(() => {
    const other = (r: Registration) => drive.target && drive.target !== r ? { target: nameOf(drive.target) } : {}
    drafts.push({ type: "drain-timeout", ...about(who), leases: leases.size, ...other(who) })
    for (const r of plugins.values()) if (r.status.state === "stopping" && r.status.drive === drive && !r.status.closing) {
      r.status = { ...r.status, parked: true }
      drafts.push({ type: "stop-parked", ...about(r), leases: r.status.running.leases.size, ...other(r) })
    }
    settle(drive, Exit.fail(new DrainTimeout({ ...nameOf(who), leases: leases.size, ...other(who) })))
    return Effect.void
  })))

  /** Waits until a stop is over: it has ended, or the drive it ran under gave up. */
  const stepOf = (r: Registration, running: Activation): Effect.Effect<void> => {
    const { status } = r, end = Deferred.await(running.ended)
    return status.state === "stopping" && status.drive && !status.closing ? Effect.raceFirst(end, Effect.exit(Deferred.await(status.drive.over))).pipe(Effect.asVoid) : end
  }
  /** Until the dependent has closed. Its stop may run under this drive, under another, or under none, parked (BEH-BR-079, 080). */
  const awaitDependent = (d: Registration, running: Activation, drive: Drive): Effect.Effect<void> => Effect.suspend(() => {
    if (Deferred.isDoneUnsafe(running.ended)) return Effect.void
    if (drive.settled) return Effect.never
    const { status } = d
    if (status.state === "stopping" && status.drive === drive) return Deferred.await(running.ended)
    const step = status.state === "stopping" && status.parked
      ? transact(() => { if (d.status === status && !drive.settled) resume(d, status, drive, "cascade"); return Effect.void })
      : within(stepOf(d, running), d, running, drive)
    return Effect.andThen(step, awaitDependent(d, running, drive))
  })

  /** One stop under one drive: dependents first, then the leases, then the scope, so a finalizer can still use its providers. */
  const stop = (r: Registration, running: Activation, drive: Drive): Effect.Effect<void> => Effect.gen(function* () {
    // A close gives every plugin until its one limit, but reports who needed more than a plugin normally gets.
    const drained = !closing || options.drainTimeout === "forever" ? noLeases(running) : Effect.flatMap(Effect.timeoutOption(noLeases(running), options.drainTimeout), (inTime) => {
      if (Option.isSome(inTime)) return Effect.void
      overran.set(r, running.leases.size)
      return noLeases(running)
    })
    const ready = Effect.all(dependentsOf(r).map((x) => awaitDependent(x.d, x.running, drive)), { concurrency: "unbounded", discard: true }).pipe(
      Effect.andThen(Effect.suspend(() => Effect.ensuring(within(drained, r, running, drive), Effect.sync(telemetry.time("wait"))))))
    yield* Effect.raceFirst(ready, Effect.exit(Deferred.await(drive.over)))
    const { status } = r
    if (drive.settled || status.state !== "stopping" || status.drive !== drive) return undefined
    r.status = { ...status, closing: true }
    return yield* closeStopped(r, running)
  }).pipe(traced("stop", r.def.id, running.number), Effect.flatMap((leaks) => leaks ? stopEnded(r, running)(leaks) : Effect.void))
  const closeStopped = (r: Registration, running: Activation) => Effect.tap(partOfChange(r)(close(r, running, options.closeTimeout)), (leaks) =>
    leaks.length > 0 ? Effect.annotateCurrentSpan("leaks", leaks.length) : Effect.void)
  /** Outside the stop's span: what the host starts next is not part of the stop. */
  const stopEnded = (r: Registration, running: Activation) => (leaks: ReadonlyArray<Leak>) => {
    const failure = r.status.state === "stopping" ? r.status.failure : undefined
    return ended(r, running, leaks.length > 0 ? leaked(leaks, failure?.message) : failure, leaks)
  }

  // ---- a plugin that breaks while it runs (behaviour 10)
  const runs = (r: Registration, running: Activation) => r.status.state === "active" && r.status.running === running
  /** Stops a plugin that reported itself broken, dependents first, unless another stop came before. Only under `lock`. */
  const breakDown = (r: Registration, running: Activation): Effect.Effect<void> => Effect.gen(function* () {
    const { status } = r
    if (status.state !== "active" || status.running !== running) return
    // A root: what follows names this very record.
    const correlationId = yield* correlation, from: Origin = { correlationId, recordId: audit && (yield* options.nextId) }
    const { message, seq } = running.signal!
    // Nobody waits for it and could decide, so at the limit it takes the leases back.
    const drive: Drive = { expiry: options.drainTimeout === "forever" ? Effect.never : Effect.sleep(options.drainTimeout), force: true, over: Deferred.makeUnsafe(), origin: from, settled: false }, failure: Failure = { phase: "runtime", code: "RuntimeFailed", message }
    yield* following(from)(apply(() => Effect.sync(() => {
      note("runtime-failure", r, { correlationId }, failed(failure), from.recordId)
      beginStop(r, status, drive, true, { trigger: "runtime-failure", causeSeq: seq! }, failure)
    })))
  })
  /** The first signal of an activation counts (BEH-BR-091). One that comes during the build fails it; one that comes during a stop changes nothing, unless that is aborted. */
  const signal = (r: Registration, running: Activation) => (message: string, cause: Cause.Cause<unknown>) => Effect.andThen(
    identified(r.def.id)(Effect.logError(`Bridger: plugin ${r.def.id} failed: ${message}`, cause)),
    // Part of the request that found out, if one did (BEH-BR-199).
    correlated(undefined, options.nextId)(locked(Effect.suspend(() => {
      const { status } = r
      if (running.signal || !isInstalled(r) || !("running" in status) || status.running !== running) return Effect.void
      if (status.state === "starting") return Effect.sync(() => { running.signal = { message } })
      const event = { type: "runtime-failure", ...about(r), message } as const
      drafts.push(event)
      running.signal = { message, seq: event.seq }
      return status.state === "active" ? breakDown(r, running) : publish
    }))))

  /** Unregisters a plugin that holds nothing. One whose cleanup had failed leaves a leak behind, which the log keeps (BEH-BR-047). */
  const forget = (r: Registration) => {
    if (r.status.state === "failed" && r.status.failure.phase === "cleanup")
      launch.push(Effect.logWarning(`Bridger: plugin ${r.def.id} was removed although its cleanup had failed; what it leaked is acknowledged, not released: ${r.status.failure.causes!.map(({ message }) => message).join("; ")}`).pipe(identified(r.def.id)))
    unregister(r)
  }

  // ---- operations (behaviours 07 and 08)
  const conflict = (r: Registration, pending: Conflict["pending"]) => new Conflict({ ...nameOf(r), pending })
  const unfit = (r: Registration, { def, fallback }: Change) => {
    const check = (def: Plugin.Any | undefined) => def && checkAgain(registry, def, r.status.state === "disabled")
    const cause = check(def) ?? (fallback && fallback.id !== r.def.id ? new InvalidDefinition({ id: fallback.id, reason: `the definition to roll back to is not one of ${r.def.id}` }) : check(fallback))
    return cause && new ReplaceError({ ...nameOf(r), cause })
  }
  const configure = (r: Registration, config: Change["config"]) => {
    if (config?.override) r.override = config.override
    else delete r.override
  }
  const isUnbuilt = (status: Status) => status.state === "waiting" || (status.state === "starting" && !status.running)
  /** To `starting` when all it requires is there, else to `waiting` (BEH-BR-057). */
  const land = (r: Registration, trigger: StateChange["trigger"]) => {
    // A build that failed and was discarded ends its start; what follows is another one.
    if (r.status.state === "starting" && r.status.running) move(r, { state: "waiting" }, { trigger })
    if (missing(registry, r.def).length > 0) { if (r.status.state !== "waiting") move(r, { state: "waiting" }, { trigger }) }
    else if (r.status.state !== "starting") move(r, { state: "starting", activation: ++activations }, { trigger })
  }
  /** What an operation comes to once nothing of the plugin runs (BEH-BR-071): a refusal, a change to make, or nothing to do. */
  const decide = (r: Registration, operation: Operation | Start, { config, def, fallback }: Change, trigger: StateChange["trigger"]): Conflict | InstallError | (() => void) | undefined => {
    const { status } = r, disabled = status.state === "disabled"
    if (operation === "remove") return () => forget(r)
    if (status.state === "failed" && status.failure.phase === "cleanup") return conflict(r, "cleanup-failure")
    if (operation === "disable") return disabled ? undefined : () => move(r, { state: "disabled" }, { trigger })
    if (operation === "enable") return disabled ? checkAgain(registry, r.def, false) ?? (() => land(r, trigger)) : undefined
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
  const cleanAgain = (r: Registration, leaks: ReadonlyArray<Leak>, over: Deferred.Deferred<void, OperationError>) => Effect.gen(function* () {
    const left = yield* partOfChange(r)(closeAgain(r, leaks, options.closeTimeout))
    const failure = left.length > 0 ? leaked(left) : undefined
    yield* transact(() => {
      delete r.retrying
      if (failure) r.status = { state: "failed", failure, leaks: left }
      else if (closing) {
        stopped.push(nameOf(r))
        unregister(r)
      }
      else move(r, { state: "disabled" }, { trigger: "operator" })
      return Effect.void
    })
    yield* Deferred.done(over, closing ? Exit.fail(new HostClosed()) : failure ? Exit.fail(new CleanupError({ ...nameOf(r), message: failure.message, causes: failure.causes! })) : Exit.void)
  })

  /**
   * `find` is asked again after every wait: by then the plugin may be gone, or be another installation. `E` is what the
   * tables of behaviour 08 leave possible for the operation, which the compiler cannot read from them.
   */
  const operate = <E extends OperationError>(call: Call, operation: Operation | Start | "retryCleanup", find: () => Registration | undefined, asked: PluginId, { drain = options.drainTimeout, force = false }: RemoveOptions = {}, change: Change = {}, by: "operator" | "system" = "operator") => Effect.gen(function* () {
    const { config, def, fallback } = change
    const step = yield* CurrentTransition
    const held = Option.match(step, { onNone: () => HashSet.empty<PluginId>(), onSome: HashSet.make }).pipe(HashSet.union(yield* HeldPlugins))
    const waitsForCaller = (r: Registration): boolean => HashSet.has(held, nameOf(r)) || dependentsOf(r).some(({ d }) => waitsForCaller(d))
    const over = yield* Deferred.make<void, OperationError>(), { origin } = call
    let { read } = call, turn: { readonly r: Registration; readonly done: Deferred.Deferred<void> } | undefined
    /** Only under `lock`, or once this call has nothing left to decide: whoever waits for the turn comes after it. */
    const endTurn = () => {
      if (!turn) return
      delete turn.r.configuring
      Deferred.doneUnsafe(turn.done, Exit.void)
      turn = undefined
    }
    // Yields what is left to wait for once the operation is recorded: from there on it no longer depends on the caller.
    const attempt: Effect.Effect<void, OperationError> = Effect.flatten(locked(Effect.suspend((): Effect.Effect<Effect.Effect<void, OperationError>, OperationError> => {
      endTurn()
      if (closing) return Effect.fail(new HostClosed())
      const r = find()
      if (r === undefined) return Effect.fail(new UnknownPlugin(asked))
      if (call.approved && call.approved !== r.def) return Effect.fail(new OperationRejected({ operation: operation as Mutation, target: nameOf(r), reason: "definition-changed" }))
      const { pending, status } = r, itself = Option.exists(step, (x) => Equal.equals(x, nameOf(r)))
      if (r.configuring) return itself ? Effect.fail(new WouldDeadlock(nameOf(r))) : Effect.succeed(Effect.andThen(call.waits(Deferred.await(r.configuring)), attempt))
      const refused = unfit(r, change)
      if (refused) return Effect.fail(refused)
      // It waits for a build, which may need the place that the build around this call takes.
      if (fallback && Option.isSome(step)) return Effect.fail(new WouldDeadlock(step.value))
      if (operation === "reconfigure" && config) {
        if (read?.def !== r.def) {
          if (config.change?.fingerprints) return Effect.fail(new ConfigFingerprintUnavailable({ operation, message: "configuration fingerprints unavailable: definition changed" }))
          const { def } = r
          turn = { r, done: Deferred.makeUnsafe<void>() }
          r.configuring = turn.done
          return Effect.succeed(Effect.flatMap(call.waits(tryConfig(def, config.override, options)), (result) => { read = { def, result }; return attempt }))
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
        if (status.state === "active") {
          const current = status.running.config!, paths = changedFields(SubscriptionRef.getUnsafe(current), result.value)
          if (paths?.every((name) => r.def.volatile?.includes(name))) return Effect.gen(function* () {
            if (paths.length === 0 && Equal.equals(r.override?.raw, config.override?.raw)) call.noop = true
            configure(r, config)
            if (paths.length > 0) {
              yield* SubscriptionRef.set(current, result.value)
              drafts.push({ type: "config-updated", ...about(r), paths })
              yield* publish
            }
            return Effect.void
          })
        }
      }
      const stops = operation !== "enable" && operation !== "retry" && operation !== "retryCleanup"
      if (!stops) {
        if (pending) return Effect.fail(conflict(r, pending.operation))
        if (status.state === "stopping" && status.parked) return Effect.fail(conflict(r, "dependency-loss"))
      }
      // One that stops nothing waits only for a step that already runs.
      if ((stops || r.retrying || status.state === "stopping") && waitsForCaller(r)) return Effect.fail(new WouldDeadlock(nameOf(r)))
      // A stop that the host began is not redirected: it ends, or parks, and then this call is decided (BEH-BR-073).
      if (status.state === "stopping" && !status.parked && !pending) return Effect.succeed(Effect.andThen(call.waits(stepOf(r, status.running)), attempt))
      if (r.retrying) return Effect.succeed(Effect.andThen(call.waits(Effect.exit(Deferred.await(r.retrying))), attempt))
      if (operation === "retryCleanup") {
        if (status.state !== "failed" || status.leaks.length === 0) return Effect.fail(conflict(r, "not-cleanup-failed"))
        r.retrying = over
        return Effect.as(Effect.forkDetach(cleanAgain(r, status.leaks, over)), Deferred.await(over))
      }
      // Whatever follows the operation is the host's to finish, like the operation itself.
      const accepted = (then: Effect.Effect<void, OperationError>) => fallback ? Effect.map(Effect.forkDetach(Effect.andThen(then, guard(call, r, def!, { drain, force }))), Fiber.join) : Effect.succeed(then)
      const make = (write: () => void, then: Effect.Effect<void, OperationError>) => Effect.andThen(apply(() => Effect.sync(write)), accepted(then))
      if (stops) {
        const overtakes = pending !== undefined && (OVERTAKES[operation].includes(pending.operation) || (operation === "reconfigure" && pending.operation === "reconfigure" && !Equal.equals(config?.override?.raw, pending.config?.override?.raw)))
        if (pending && !overtakes && pending.operation !== operation && !(isRestart(operation) && isRestart(pending.operation))) return Effect.fail(conflict(r, pending.operation))
        const joined = overtakes ? undefined : pending, brought = config ?? joined?.config
        const flight: Flight = { operation: joined?.operation ?? operation, call, origin, target: r, ...change, ...(brought && { config: brought }), expiry: drain === "forever" ? Effect.never : Effect.sleep(drain), force, over, settled: false }
        const outcome = Deferred.await(over)
        if (status.state === "stopping" && status.parked) return make(() => {
          if (pending) call.resumes = pending.origin.recordId
          if (brought) call.configChange = brought.change
          resume(r, status, flight, "operator", flight)
        }, outcome)
        if (pending && !overtakes) return Effect.sync(() => { call.joined = pending.origin; if (config) pending.config = config; return Deferred.await(pending.over) })
        if (pending) return make(() => { r.pending = flight; takeOver(pending, flight) }, outcome)
        if (status.state === "starting" && status.running) return Effect.suspend(() => { r.pending = flight; return accepted(outcome) })
        if (status.state === "active") return make(() => { r.pending = flight; beginStop(r, status, flight, false, { trigger: "operator" }) }, outcome)
      }
      const next = decide(r, operation, change, by)
      if (next === undefined) call.noop = true
      return next === undefined ? Effect.succeed(Effect.void) : typeof next === "function" ? make(next, Effect.void) : Effect.fail(next)
    })))
    yield* Effect.ensuring(attempt, Effect.sync(endTurn))
  }) as Effect.Effect<void, E>
  const fingerprinted = (query: FingerprintQuery, changes: ReturnType<typeof changesBetween>) => describeChange(fingerprinter, options.controls.fingerprintTimeout, query, changes)
  /** What a call can be refused for before its request is recorded (BEH-BR-188, step 4). All of it is asked again when the call is decided. */
  const checked = (find: () => Registration | undefined, asked: PluginId, change: Change): Effect.Effect<Pick<Call, "configChange" | "read">, OperationError> => Effect.gen(function* () {
    const r = find()
    if (r === undefined) return yield* new UnknownPlugin(asked)
    const { config } = change, refused = unfit(r, change)
    if (refused) return yield* refused
    if (!config) return {}
    const { override, status } = r, read = { def: r.def, result: yield* tryConfig(r.def, config.override, options) }
    if (Exit.isFailure(read.result)) {
      const message = Option.getOrThrow(Exit.findErrorOption(read.result))
      yield* report(() => { drafts.push({ type: "config-rejected", ...about(r), message }) })
      return yield* new ConfigInvalid({ ...nameOf(r), message })
    }
    // A cleared one names what it had been stored for: what the source holds is nobody's change.
    let described: ConfigChange | undefined = override?.change && { paths: override.change.paths }
    if (config.override) {
      const now = "running" in status && status.running?.config ? yield* SubscriptionRef.get(status.running.config) : Option.getOrUndefined(Exit.getSuccess(yield* tryConfig(r.def, override, options)))
      described = yield* fingerprinted({ operation: "reconfigure", target: asked, form: "decoded" }, changesBetween(now ?? {}, read.result.value))
    }
    change.config = { change: described, override: config.override && { ...config.override, change: described! } }
    return { configChange: described, read }
  })
  const on = <E extends OperationError>(operation: Operation | Start | "retryCleanup", find: () => Registration | undefined, target: PluginId, options?: RemoveOptions, change: Change = {}) =>
    attributed(operation, options, (call) => operate<E>(call, operation, find, target, options, change), { target, find, ...(change.def && { def: change.def }), check: checked(find, target, change) as Effect.Effect<Pick<Call, "configChange" | "read">, E> }) as Effect.Effect<void, E>
  const onRef = <E extends OperationError>(operation: Operation | Start | "retryCleanup", ref: PluginRef, options?: RemoveOptions, change?: Change) => on<E>(operation, () => find(parse(ref)), parse(ref), options, change)
  /** Where the plugin comes to rest with this definition: its failure, if it is one. Also ends when the plugin gets another one, or goes. */
  const restOf = (r: Registration, def: Plugin.Any): Effect.Effect<Failure | undefined> => changes.pipe(
    Stream.filter(() => !isInstalled(r) || r.def !== def || !(r.status.state === "starting" || r.status.state === "stopping")), Stream.runHead,
    Effect.map(() => isInstalled(r) && r.def === def && r.status.state === "failed" ? r.status.failure : undefined))
  /** Follows a `replace` that names a fallback: should `def` fail to start, that takes its place, once (BEH-BR-049). */
  const guard = ({ origin, who }: Call, r: Registration, def: Plugin.Any, limits: RemoveOptions): Effect.Effect<void, OperationError> => Effect.gen(function* () {
    const fallback = r.def === def ? r.fallback : undefined, failure = yield* restOf(r, def)
    const free = () => { if (r.fallback === fallback) delete r.fallback }
    if (closing) return yield* new HostClosed()
    if (!failure || !fallback) return free()
    // Only while it is still this failure: what others have done to the plugin meanwhile stands.
    const target = nameOf(r), find = () => isInstalled(r) && r.def === def && r.status.state === "failed" ? r : undefined
    const step = (call: Call) => operate(call, "replace", find, target, limits, { def: fallback.def, config: { override: fallback.override } }, "system")
    // A change like any other, as the call that asked for it: else a `replace` that fails on purpose would bring in what no gate has seen.
    const back = yield* Effect.exit(Effect.andThen(
      who ? overseen("replace", who, { target, find: () => r, def: fallback.def, check: Effect.suspend(() => find() ? Effect.void : Effect.fail(new UnknownPlugin(target))) }, step, origin) : step({ origin, waits: identity }),
      restOf(r, fallback.def)))
    free()
    if (closing) return yield* new HostClosed()
    const refused = Option.getOrUndefined(Exit.findErrorOption(back))?._tag
    const rollbackMessage = refused === "UnknownPlugin" ? "another call changed the plugin first" : refused ?? Option.getOrUndefined(Exit.getSuccess(back))?.message
    return yield* new ReplaceRolledBack({ ...nameOf(r), phase: failure.phase, message: failure.message, rollback: rollbackMessage === undefined ? "restored" : "failed", ...(rollbackMessage !== undefined && { rollbackMessage }) })
  })
  /** Undoes a parked stop, of which nothing has closed yet. It decides and changes in one step, so it waits for nothing (BEH-BR-074). */
  const abort = (ref: PluginRef, options?: OperationOptions) => attributed("abort", options, ({ approved, origin }) => transact((): Effect.Effect<void, UnknownPlugin | Conflict | HostClosed | OperationRejected> => {
    if (closing) return Effect.fail(new HostClosed())
    const r = find(parse(ref))
    if (r === undefined) return Effect.fail(new UnknownPlugin(parse(ref)))
    if (approved && approved !== r.def) return Effect.fail(new OperationRejected({ operation: "abort", target: nameOf(r), reason: "definition-changed" }))
    const { pending, status } = r
    if (status.state !== "stopping" || !status.parked || !pending) return Effect.fail(conflict(r, pending?.operation ?? (status.state === "stopping" ? "dependency-loss" : "not-parked")))
    if (leavingProvider(status.running)) return Effect.fail(conflict(r, "provider-stopping"))
    const revive = (x: Registration, stopped: Stopping) => {
      if (x.pending) note("intent-ended", x, origin, endOf(x.pending))
      drafts.push({ type: "stop-aborted", ...about(x), ...(x.pending && { endsIntent: x.pending.operation }) })
      delete x.pending
      move(x, { state: "active", running: stopped.running, services: stopped.services }, { trigger: "operator" })
      // One that also uses another provider which stops belongs to that stop too, until the last of them is back.
      for (const { d } of dependentsOf(x)) if (d.status.state === "stopping" && d.status.parked && !d.pending && !leavingProvider(d.status.running)) revive(d, d.status)
    }
    revive(r, status)
    return Effect.void
  }), { target: parse(ref), find: () => find(parse(ref)), check: Effect.suspend(() => find(parse(ref)) ? Effect.void : Effect.fail(new UnknownPlugin(parse(ref)))) })
  /** Builds that run are left to end, bounded by `buildTimeout`; everything without a scope is unregistered at once (BEH-BR-105). */
  const stopAll = (timeout: Duration.Input, origin: Origin) => Effect.gen(function* () {
    const began = yield* Clock.currentTimeMillis, deadline = began + Duration.toMillis(timeout)
    // One limit for the whole close, not one per stop; nobody is left to repeat a call, so it takes the leases back.
    const drive: Drive = { expiry: Effect.flatMap(Clock.currentTimeMillis, (now) => Effect.sleep(Math.max(0, deadline - now))), force: true, over: yield* Deferred.make<void, OperationError>(), origin, settled: false }
    const live = yield* transact(() => {
      closing = true
      Deferred.doneUnsafe(closeBegun, Exit.void)
      const live: Array<Effect.Effect<void>> = []
      for (const r of Array.from(plugins.values())) {
        const { pending, status } = r
        if ("running" in status && status.running) live.push(Deferred.await(status.running.ended))
        if (r.retrying) live.push(Effect.ignore(Deferred.await(r.retrying)))
        if (status.state === "active") {
          move(r, { state: "stopping", running: status.running, services: status.services, parked: false, closing: false, system: false, drive }, { trigger: "shutdown" })
          launch.push(stop(r, status.running, drive))
        } else if (status.state === "stopping") {
          // Ends what still waits under it, and with that its limit.
          if (status.drive) settle(status.drive, Exit.fail(new HostClosed()))
          if (status.parked) resume(r, status, drive, "shutdown")
          else {
            r.status = { ...status, drive }
            if (!status.closing) launch.push(stop(r, status.running, drive))
          }
        } else if (!(status.state === "starting" && status.running) && !(status.state === "failed" && status.failure.phase === "cleanup")) unregister(r)
        if (pending) settle(pending, Exit.fail(new HostClosed()))
        delete r.pending
      }
      return Effect.succeed(live)
    })
    yield* Effect.all(live, { concurrency: "unbounded", discard: true })
    const report: CloseReport = {
      stopped,
      failed: [
        ...Array.from(overran, ([r, leases]) => ({ ...nameOf(r), cause: "drain" as const, message: `${leases} still in use after ${Duration.toMillis(options.drainTimeout as Duration.Input)} ms` })),
        // Only a leak outlives the close.
        ...Array.from(plugins.values()).flatMap((r) => r.status.state === "failed" ? [{ ...nameOf(r), cause: "cleanup" as const, message: r.status.failure.message }] : [])
      ],
      forced: Array.from(forced, nameOf), durationMs: (yield* Clock.currentTimeMillis) - began, auditDegraded: audit?.degraded !== undefined, ...(audit && { auditLastSeq: audit.lastWritten })
    }
    return report
  })
  let end: { readonly origin: Origin; readonly report: Deferred.Deferred<CloseReport>; readonly over: Deferred.Deferred<void> } | undefined
  /** Begins the one close of this host, or joins it. `over` follows `onClose`, which may itself ask for the report. */
  const shutdown = (call: Call, timeout: Duration.Input, unheard: boolean) => Effect.uninterruptible(Effect.suspend(() => {
    if (end) {
      call.joined = end.origin
      return Effect.succeed(end)
    }
    const { origin } = call, { over, report } = end = { origin, report: Deferred.makeUnsafe<CloseReport>(), over: Deferred.makeUnsafe<void>() }
    return Effect.as(Effect.forkDetach(Effect.gen(function* () {
      const result = yield* stopAll(timeout, origin)
      yield* Deferred.succeed(report, result)
      if (unheard) for (const { cause, id, message } of result.failed) yield* Effect.logError(`Bridger: the host closed, but plugin ${id} did not ${cause === "drain" ? "drain in time" : "clean up"}: ${message}`).pipe(identified(id))
      yield* Effect.catchCause(Effect.suspend(() => options.onClose(result)), (cause) => Effect.logError("Bridger: onClose failed", cause))
      yield* Deferred.succeed(over, undefined)
    })), end)
  }))

  // ---- the host's members
  const isInstalled = (r: Registration) => plugins.get(r.def.id) === r
  const changes: Host["changes"] = Stream.suspend(() => SubscriptionRef.changes(feed)).pipe(Stream.takeUntil((s) => s.revision === lastRevision))

  /** Reports a plugin that still waits, uninterrupted, once `stallWarning` has passed. Ends with the host at the latest. */
  const watchForStall = (r: Registration, wait = r.status) => options.stallWarning === "never" ? Effect.void : report(() => {
    if (isInstalled(r) && r.status === wait) drafts.push({ type: "plugin-stalled", ...about(r), missingServiceIds: missing(registry, r.def) })
  }).pipe(Effect.delay(options.stallWarning), Effect.forkIn(activationScopes), Effect.asVoid)

  const handleOf = (r: Registration): PluginHandle => {
    const plugin = nameOf(r)
    const outcome = (): Effect.Effect<void, ActivationFailed | PluginRemoved> | undefined => {
      if (!isInstalled(r)) return Effect.fail(new PluginRemoved(plugin))
      if (r.status.state === "failed") return Effect.fail(new ActivationFailed({ ...plugin, ...r.status.failure }))
      return r.status.state === "active" ? Effect.void : undefined
    }
    // The last snapshot of a closing host settles every wait: by then a plugin is gone or has failed.
    const settled = changes.pipe(Stream.map(outcome), Stream.filter((x) => x !== undefined), Stream.runHead, Effect.flatMap(Option.getOrThrow))
    return {
      plugin,
      state: Effect.sync(() => isInstalled(r) ? r.status.state : "uninstalled"),
      awaitActive: ({ timeout } = {}) => timeout === undefined ? settled
        : Effect.timeoutOrElse(settled, { duration: timeout, orElse: () => Effect.fail(new WaitTimeout({ ...plugin, timeout: Duration.toMillis(timeout) })) }),
      remove: (options) => on<RemoveError>("remove", () => isInstalled(r) ? r : undefined, plugin, options),
      restart: (options) => on<StopError>("restart", () => isInstalled(r) ? r : undefined, plugin, options)
    }
  }

  const parse = (ref: PluginRef): PluginId => typeof ref === "string" ? { id: ref, realm: REALM } : ref
  const find = ({ id, realm }: PluginId) => realm === REALM ? plugins.get(id) : undefined

  /** Held leases do not count: the close takes them back in the end. */
  const mayClose = Effect.flatMap(CurrentTransition, (step) => Option.isSome(step) ? Effect.fail(new WouldDeadlock(step.value)) : Effect.void)

  const host: Host = {
    install: (def, { config, disabled = false, ...asked } = {}) => {
      // What is approved and recorded is what the build reads, whatever becomes of the caller's object.
      const raw = copied(config)
      let override: Override | undefined = config === undefined ? undefined : { raw }
      return attributed("install", asked, () => transact((): Effect.Effect<PluginHandle, InstallError | ConfigFingerprintUnavailable | HostClosed> => {
      if (closing) return Effect.fail(new HostClosed())
      const error = checkInstall(registry, def, disabled)
      if (error) return Effect.fail(error)
      const r: Registration = { def, discardedFailures: 0, ...(override && { override }), status: disabled ? { state: "disabled" } : missing(registry, def).length > 0 ? { state: "waiting" } : { state: "starting", activation: ++activations } }
      plugins.set(def.id, r)
      drafts.push({ type: "plugin-installed", ...about(r), state: r.status.state })
      if (r.status.state === "waiting") launch.push(watchForStall(r))
      return Effect.succeed(handleOf(r))
    }), { target: { id: def.id, realm: REALM }, find: () => plugins.get(def.id), def, check: Effect.suspend((): Effect.Effect<Pick<Call, "configChange">, InstallError | ConfigFingerprintUnavailable> => {
      const error = checkInstall(registry, def, disabled)
      if (error) return Effect.fail(error)
      if (!override) return Effect.succeed({})
      // Not decoded here, so these are the fields as they were given.
      return Effect.map(fingerprinted({ operation: "install", target: { id: def.id, realm: REALM }, form: "raw" }, isPlain(raw) ? Object.entries(raw).map(([path, value]) => ({ path, value })) : []), (configChange) => {
        override = { raw, change: configChange }
        return { configChange }
      })
    }) })
    },
    remove: (ref, options) => onRef("remove", ref, options),
    replace: (def, { onFailure = "stay-failed", ...options } = {}) =>
      on<StopError | ReplaceError | ReplaceRolledBack>("replace", () => plugins.get(def.id), { id: def.id, realm: REALM }, options, { def, ...(onFailure !== "stay-failed" && { fallback: onFailure.rollback }) }),
    reconfigure: (ref, config, options) => onRef("reconfigure", ref, options, { config: { override: config === undefined ? undefined : { raw: copied(config) } } }),
    restart: (ref, options) => onRef("restart", ref, options),
    disable: (ref, options) => onRef("disable", ref, options),
    enable: (ref, options) => onRef("enable", ref, options),
    retry: (ref, options) => onRef("retry", ref, options),
    abort,
    retryCleanup: (ref, options) => onRef("retryCleanup", ref, options),
    use: (key, run, options) => leases.useAll([key], ([service]) => run(service), options),
    useAll: (keys, run, options) => leases.useAll(keys, run, options),
    lease: (keys) => leases.lease(keys),
    snapshot: Effect.suspend(() => SubscriptionRef.get(feed)),
    changes,
    // `closed` is the newest event and so never dropped: whoever subscribes, however late, reaches it.
    events: Stream.fromPubSub(pubsub).pipe(Stream.takeUntil((event) => event.type === "closed")),
    shutdown: ({ timeout = options.shutdownTimeout, ...asked } = {}) => Effect.suspend(() => end && Deferred.isDoneUnsafe(end.report) ? Deferred.await(end.report) : attributed("shutdown", asked, (call) => Effect.andThen(mayClose, Effect.flatMap(shutdown(call, timeout, false), ({ report }) => Deferred.await(report))), { check: mayClose }) as ReturnType<Host["shutdown"]>),
    acknowledgeAuditDegraded: (options) => attributed("acknowledgeAuditDegraded", options, (call) => locked(Effect.suspend(() => {
      if (closing) return Effect.fail(new HostClosed())
      // Its request is written, and so is every record before it.
      if (audit?.degraded !== undefined) return apply(() => Effect.sync(() => { audit.degraded = undefined }))
      call.noop = true
      return Effect.void
    }))),
    controls: Effect.sync(() => ({ ...options.controls, ...(audit && { auditPosition: { lastWritten: audit.lastWritten, lastNumbered: audit.lastNumbered } }) })),
    // Between two changes, so that the state and the revision belong together.
    inspect: (ref) => Semaphore.withPermit(lock, Effect.suspend((): Effect.Effect<PluginInspection, UnknownPlugin | HostClosed> => {
      if (closing) return Effect.fail(new HostClosed())
      const plugin = parse(ref), r = find(plugin)
      if (r === undefined) return Effect.fail(new UnknownPlugin(plugin))
      const { status } = r
      return Effect.succeed({ ...plugin, revision, state: status.state, ...declared(r.def), leases: "running" in status && status.running ? status.running.leases.size : 0,
        parked: status.state === "stopping" && status.parked, background: "running" in status && status.running ? status.running.background.map(({ name, policy, restarts, running }) => ({ name, policy, restarts, running })) : [],
        whenAvailable: "running" in status && status.running ? status.running.reactive.map((x) => ({ ...x })) : [],
        listeners: "running" in status && status.running ? Array.from(status.running.listeners, ({ dropped, event, id, priority }) => ({ event, id, priority, dropped })) : [], ...(r.pending && { pending: { operation: r.pending.operation, correlationId: r.pending.origin.correlationId } }), ...(r.lastBuildMs !== undefined && { lastBuildMs: r.lastBuildMs }) })
    })),
    awaitIdle: ({ timeout } = {}) => Effect.gen(function* () {
      const [waiting] = [...Option.toArray(yield* CurrentTransition), ...(yield* HeldPlugins)]
      if (waiting) return yield* new WouldDeadlock(waiting)
      if (closing) return yield* new HostClosed()
      const idle = changes.pipe(Stream.filter((s) => !s.plugins.some(isMoving)), Stream.runHead,
        Effect.flatMap((s) => closing || Option.isNone(s) ? Effect.fail(new HostClosed()) : Effect.succeed(s.value)))
      return yield* timeout === undefined ? idle
        : Effect.timeoutOrElse(idle, { duration: timeout, orElse: () => Effect.flatMap(SubscriptionRef.get(feed), (snapshot) => Effect.fail(new IdleTimeout({ snapshot }))) })
    })
  }

  // Closed after the plugins have stopped, as a scope closes last in, first out; like theirs, its cleanup may not hold up the host for ever.
  const busScope = yield* Scope.make()
  yield* Effect.addFinalizer(() => Effect.flatMap(Effect.forkDetach(Scope.close(busScope, Exit.void)), (closing) => awaitWithin(closing, options.closeTimeout)))
  const bus = makeBus({ ...options, scope: busScope, tell: (event) => report(() => { drafts.push({ ...event, seq: ++seq }) }) })
  const registry: Registry = { base: Context.add(options.base(host), Events, bus), plugins }
  const leases = makeLeases(registry, () => closing, () => telemetry.time("hold"), (serviceId, plugin) => report(() => { drafts.push({ type: "lease-timeout", seq: ++seq, ...(plugin && { plugin }), serviceId }) }))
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
  if (audit) audit.changed = locked(Effect.suspend(() => lastRevision !== undefined || (shownDegraded === (audit.degraded !== undefined) && shownDropped === audit.dropped) ? Effect.void : apply(() => Effect.void)))
  return host
})
