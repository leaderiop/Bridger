// The host: the only place that changes a plugin's state (references/core behaviours 03 to 06 and 08, 13 for events and `inspect`, and 12 for the close of its scope).
import { Clock, Deferred, Duration, Effect, Exit, HashSet, Option, PubSub, Scope, Semaphore, Stream, SubscriptionRef, type Context } from "effect"
import { ActivationFailed, CleanupError, DrainTimeout, HostClosed, IdleTimeout, PluginRemoved, UnknownPlugin, WaitTimeout, WouldDeadlock, type InstallError, type LeaseRevoked, type LeaseTimeout, type RemoveError, type ServiceUnavailable } from "./Errors.js"
import type { HostControls } from "./Controls.js"
import type { HostEvent } from "./Events.js"
import { HeldPlugins, makeLeases, noLeases, revoke, type Leases, type UseOptions } from "./Lease.js"
import { build, close, CurrentTransition, leaked, type ConfigSource } from "./Lifecycle.js"
import type * as Plugin from "./Plugin.js"
import { checkInstall, missing, nameOf, REALM, resolve, type Activation, type Drive, type Provider, type Registration, type Registry, type Status, type Stopping } from "./Resolver.js"
import type { Failure, HostSnapshot, PluginId, PluginInspection, PluginRef, PluginSnapshot, PluginState, ProviderId } from "./Snapshot.js"

export interface InstallOptions {
  /** Replaces the configuration source for this plugin. Decoded at each activation, not here. */
  readonly config?: unknown
  /** Registers the plugin without starting it; it holds none of the services it provides. */
  readonly disabled?: boolean
}

export interface RemoveOptions {
  /** How long each plugin that has to stop may wait for its leases. Default: the host's `drainTimeout`. */
  readonly drain?: Duration.Input | "forever"
  /** After `drain`, interrupt whoever still holds a lease instead of failing. What they did outside the program is not undone. */
  readonly force?: boolean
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
}

/** The other members of BEH-BR-013 arrive with the behaviours that specify them. */
export interface Host {
  /**
   * Registers the plugin and returns; it does not wait for the build. Providers may be installed in any order: a plugin
   * starts by itself once all it requires is active. A plugin that cannot start is a state, not an error of this call.
   */
  readonly install: (plugin: Plugin.Any, options?: InstallOptions) => Effect.Effect<PluginHandle, InstallError | HostClosed>
  /**
   * Stops the plugin, after every plugin that uses it, and forgets it. Those others stay installed and wait for another
   * provider. New calls are refused at once; running ones may finish. Interrupting the caller does not stop the removal.
   * A plugin whose cleanup had failed is only forgotten: the call acknowledges the leak. Removal does not unload code.
   */
  readonly remove: (ref: PluginRef, options?: RemoveOptions) => Effect.Effect<void, RemoveError>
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
  readonly staleFailureLimit: number
  readonly eventBuffer: number
  readonly stallWarning: Duration.Input | "never"
}

/** An event before it is published, which adds what every event of one change shares. */
type Draft = HostEvent extends infer E ? E extends HostEvent ? Omit<E, "hostId" | "timestamp" | "revision"> : never : never
type StateChange = Extract<Draft, { readonly type: "state-changed" }>

const declared = ({ requires, optional = [], provides }: Plugin.Any) =>
  ({ requires: requires.map((k) => k.key), optional: optional.map((k) => k.key), provides: provides.map((k) => k.key) })
const activationOf = (status: Status) => "running" in status && status.running ? status.running.number : status.state === "starting" ? status.activation : undefined
const isMoving = (x: { readonly state: PluginState; readonly parked?: boolean }) => x.state === "starting" || (x.state === "stopping" && x.parked !== true)

export const makeHost = (options: HostConfig): Effect.Effect<Host, never, Scope.Scope> => Effect.gen(function* () {
  const plugins = new Map<string, Registration>()
  let revision = 0, activations = 0, building = 0, seq = 0, closing = false
  let lastRevision: number | undefined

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
  const snapshotOf = ({ def, status, discardedFailures }: Registration): PluginSnapshot => {
    const { version, digest, description } = def.meta ?? {}
    const common = { id: def.id, realm: REALM, ...declared(def), ...(def.meta && { meta: { ...(version !== undefined && { version }), ...(digest !== undefined && { digest }), ...(description !== undefined && { description }) } }) }
    switch (status.state) {
      case "waiting": return { ...common, state: "waiting", missingServiceIds: missing(registry, def), ...(discardedFailures >= options.staleFailureLimit && { flapping: { discardedFailures } }) }
      case "starting": return { ...common, state: "starting", activation: status.activation, providerIds: providerIds(def, status.running?.providers) }
      case "active": return { ...common, state: "active", activation: status.running.number, providerIds: providerIds(def, status.running.providers) }
      case "stopping": return { ...common, state: "stopping", reason: status.reason, next: status.next, parked: status.parked }
      case "failed": return { ...common, state: "failed", failure: status.failure, missingServiceIds: missing(registry, def) }
      case "disabled": return { ...common, state: "disabled" }
    }
  }
  const hostSnapshot = (): HostSnapshot => ({
    hostId: options.hostId, revision, plugins: Array.from(plugins.values(), snapshotOf),
    availableServiceIds: [...registry.base.mapUnsafe.keys(), ...Array.from(plugins.values()).flatMap(({ def, status }) => status.state === "active" ? def.provides.map((k) => k.key) : [])].sort()
  })

  // ---- events: written down by the change that causes them, published once it is applied
  const pubsub = yield* PubSub.sliding<HostEvent>({ capacity: options.eventBuffer, replay: options.eventBuffer })
  let drafts: Array<Draft> = []
  const publish = Effect.gen(function* () {
    const common = { hostId: options.hostId, timestamp: new Date(yield* Clock.currentTimeMillis).toISOString(), revision }
    const events = drafts.map((draft): HostEvent => ({ ...draft, ...common }))
    drafts = []
    yield* PubSub.publishAll(pubsub, events)
  })
  const about = (r: Registration, activation = activationOf(r.status)) => ({ seq: ++seq, plugin: nameOf(r), ...(activation !== undefined && { activation }) })
  /** The only place where a registered plugin changes state. */
  const move = (r: Registration, status: Status, why: Pick<StateChange, "trigger" | "causeSeq">) => {
    const from = r.status.state, before = activationOf(r.status), event = about(r, activationOf(status) ?? before)
    r.status = status
    if (status.state === "stopping") r.stopSeq = event.seq
    if (status.state === "waiting") launch.push(watchForStall(r))
    drafts.push({
      type: "state-changed", ...event, from, to: status.state, ...why,
      ...(status.state === "stopping" && { reason: status.reason }), ...(status.state === "failed" && { failure: status.failure })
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
      if (closing && !Array.from(plugins.values()).some(({ status }) => isMoving(status))) {
        lastRevision = revision
        drafts.push({ type: "closed", seq: ++seq })
      }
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
    const queued = Array.from(plugins.values()).flatMap((r) => r.status.state === "starting" && r.status.running === undefined ? [{ r, number: r.status.activation }] : [])
    for (const { r, number } of queued.sort((a, b) => a.number - b.number)) {
      if (building >= options.concurrency) break
      const providers = new Map(r.def.requires.map(({ key }) => [key, resolve(registry, key)!]))
      const running: Activation = { number, providers, scope: yield* Scope.fork(activationScopes, "sequential"), ended: yield* Deferred.make<void>(), leases: new Set() }
      r.status = { state: "starting", activation: number, running }
      building++
      drafts.push({ type: "build-started", ...about(r) })
      launch.push(activate(r, running))
    }
  })

  /** The provider whose stop makes what this activation captured useless. */
  const leavingProvider = ({ providers }: Activation) => Array.from(providers.values(), ({ owner }) => owner)
    .find((owner) => owner !== "base" && owner.registration.status.state !== "active") as Exclude<Provider["owner"], "base"> | undefined
  const lostTo = ({ stopSeq }: Registration): Pick<StateChange, "trigger" | "causeSeq"> => ({ trigger: "dependency-loss", ...(stopSeq !== undefined && { causeSeq: stopSeq }) })

  const activate = (r: Registration, running: Activation): Effect.Effect<void> => Effect.gen(function* () {
    const began = yield* Clock.currentTimeMillis
    const result = yield* build(r, running, options)
    const durationMs = (yield* Clock.currentTimeMillis) - began
    if (Exit.isSuccess(result)) {
      // A build whose plugin has to go, or whose provider leaves, is left to end and then discarded (BEH-BR-039).
      const published = yield* transact(() => {
        const lost = leavingProvider(running), stale = closing || r.pending !== undefined || lost !== undefined
        building--
        buildFinished(r, "success", durationMs, stale)
        const discard = (reason: Stopping["reason"], next: Stopping["next"], why: Pick<StateChange, "trigger" | "causeSeq">) =>
          move(r, { state: "stopping", running, reason, next, parked: false, closing: true }, why)
        if (closing) discard("shutdown", "gone", { trigger: "shutdown" })
        else if (r.pending) discard("remove", "gone", { trigger: "operator" })
        else if (lost) discard("dependency-loss", "waiting", lostTo(lost.registration))
        else move(r, { state: "active", running, services: result.value }, { trigger: "system" })
        return Effect.succeed(!stale)
      })
      return published ? undefined : yield* closeStopped(r, running)
    }
    const failure = Option.getOrThrow(Exit.findErrorOption(result))
    let lost: ReturnType<typeof leavingProvider>
    yield* report(() => {
      lost = leavingProvider(running)
      if (failure.code === "ConfigInvalid") drafts.push({ type: "config-rejected", ...about(r), message: failure.message })
      buildFinished(r, failure.code === "BuildTimeout" ? "interrupted" : "failure", durationMs, closing || r.pending !== undefined || lost !== undefined)
    })
    const leaks = yield* close(r, running, options.closeTimeout)
    const outcome = leaks.length > 0 ? leaked(leaks, failure.message) : lost && failure.phase !== "cleanup" ? undefined : failure
    yield* ended(r, running, outcome, lost && lostTo(lost.registration), () => { building-- })
  })

  /** The activation holds nothing any more, or has leaked: a leak stays visible until an operator acts, even as the host closes. */
  const ended = (r: Registration, running: Activation, failure: Failure | undefined, why: Pick<StateChange, "trigger" | "causeSeq"> = { trigger: "system" }, also: () => void = () => {}) => Effect.gen(function* () {
    const leak = failure?.phase === "cleanup" ? failure : undefined
    if (leak) yield* Effect.logError(`Bridger: plugin ${r.def.id} did not clean up: ${leak.causes!.map(({ message }) => message).join("; ")}`)
    yield* transact(() => {
      also()
      const { pending, status } = r
      delete r.pending
      if (leak) move(r, { state: "failed", failure: leak }, { trigger: "system" })
      if (closing) { if (!leak) unregister(r) }
      else if (pending && status.state === "stopping" && status.next === "waiting") {
        // The stop was not the operation's own; now that it is over the operation meets the state it left (BEH-BR-074).
        if (!leak) move(r, { state: "waiting" }, why)
        forget(r)
        settle(pending, Exit.void)
      } else if (pending) {
        if (!leak) unregister(r)
        settle(pending, leak ? Exit.fail(new CleanupError({ ...nameOf(r), message: leak.message, causes: leak.causes! })) : Exit.void)
      } else if (!leak) move(r, failure ? { state: "failed", failure } : { state: "waiting" }, why)
      return Effect.void
    })
    yield* Deferred.succeed(running.ended, undefined)
  })

  // ---- stopping (behaviours 06 and 08)
  /** Decides what a drive's callers get. They get it after the change that decided it is published. */
  const settle = (drive: Drive, exit: Exit.Exit<void, RemoveError>) => {
    if (drive.settled) return
    drive.settled = true
    launch.push(Deferred.done(drive.over, exit))
  }
  /** Every activation that captured a service of `r`: built, building or stopping. */
  const dependentsOf = (r: Registration) => Array.from(plugins.values()).flatMap((d) => "running" in d.status && d.status.running &&
    Array.from(d.status.running.providers.values()).some(({ owner }) => owner !== "base" && owner.registration === r) ? [{ d, running: d.status.running }] : [])

  /** Hides the plugin and all that depends on it in one revision (BEH-BR-042). What is being built is left to end: `activate` discards it. */
  const beginStop = (r: Registration, running: Activation, drive: Drive, to: Pick<Stopping, "reason" | "next">, why: Pick<StateChange, "trigger" | "causeSeq">) => {
    move(r, { state: "stopping", running, ...to, parked: false, closing: false, drive }, why)
    launch.push(stop(r, running, drive))
    for (const { d, running: captured } of dependentsOf(r))
      if (d.status.state === "active") beginStop(d, captured, drive, { reason: "dependency-loss", next: "waiting" }, lostTo(r))
    for (const d of plugins.values())
      if (d.status.state === "starting" && d.status.running === undefined && d.def.requires.some(({ key }) => r.def.provides.some((k) => k.key === key))) move(d, { state: "waiting" }, lostTo(r))
  }

  /** Takes a parked stop up again. Whoever does so decides why the plugin stops; only a call for this very plugin keeps its operation alive (BEH-BR-080). */
  const resume = (r: Registration, status: Stopping, drive: Drive, by: "operator" | "cascade" | "shutdown") => {
    drafts.push({ type: "stop-resumed", ...about(r), by, ...(by !== "operator" && r.pending && { endsIntent: "remove" as const }) })
    if (by === "operator") r.pending = drive
    else delete r.pending
    const to = by === "operator" ? { reason: "remove" as const } : by === "cascade" ? { reason: "dependency-loss" as const, next: "waiting" as const } : { reason: "shutdown" as const, next: "gone" as const }
    r.status = { ...status, ...to, parked: false, drive }
    launch.push(stop(r, status.running, drive))
  }

  /** Waits for `step`, which `who` holds up. Past the limit it takes the leases of `who` back and waits on, or gives up for the whole drive. */
  const within = (step: Effect.Effect<void>, who: Registration, running: Activation, drive: Drive): Effect.Effect<void> => Effect.gen(function* () {
    if (yield* Effect.raceFirst(Effect.as(step, true), Effect.as(drive.expiry, false))) return
    if (!drive.force) return yield* Effect.andThen(giveUp(drive, who, running), Effect.never)
    const { count, interrupt } = revoke(running)
    if (count > 0) yield* report(() => { drafts.push({ type: "lease-revoked", ...about(who), leases: count }) })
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
    const ready = Effect.all(dependentsOf(r).map((x) => awaitDependent(x.d, x.running, drive)), { concurrency: "unbounded", discard: true }).pipe(
      Effect.andThen(within(noLeases(running), r, running, drive)))
    yield* Effect.raceFirst(ready, Effect.exit(Deferred.await(drive.over)))
    const { status } = r
    if (drive.settled || status.state !== "stopping" || status.drive !== drive) return
    r.status = { ...status, closing: true }
    yield* closeStopped(r, running)
  })
  const closeStopped = (r: Registration, running: Activation) => Effect.flatMap(close(r, running, options.closeTimeout), (leaks) => ended(r, running, leaks.length > 0 ? leaked(leaks) : undefined))

  /** Unregisters a plugin that holds nothing. One whose cleanup had failed leaves a leak behind, which the log keeps (BEH-BR-047). */
  const forget = (r: Registration) => {
    if (r.status.state === "failed" && r.status.failure.phase === "cleanup")
      launch.push(Effect.logWarning(`Bridger: plugin ${r.def.id} was removed although its cleanup had failed; what it leaked is acknowledged, not released: ${r.status.failure.causes!.map(({ message }) => message).join("; ")}`))
    unregister(r)
  }

  /** `find` is asked again after every wait: by then the plugin may be gone, or be another installation. */
  const remove = (find: () => Registration | undefined, asked: PluginId, { drain = options.drainTimeout, force = false }: RemoveOptions = {}): Effect.Effect<void, RemoveError> => Effect.gen(function* () {
    const step = yield* CurrentTransition
    const held = Option.match(step, { onNone: () => HashSet.empty<PluginId>(), onSome: HashSet.make }).pipe(HashSet.union(yield* HeldPlugins))
    const waitsForCaller = (r: Registration): boolean => HashSet.has(held, nameOf(r)) || dependentsOf(r).some(({ d }) => waitsForCaller(d))
    const over = yield* Deferred.make<void, RemoveError>()
    // Yields what is left to wait for once the operation is recorded: from there on it no longer depends on the caller.
    const attempt: Effect.Effect<void, RemoveError> = Effect.flatten(locked(Effect.suspend((): Effect.Effect<Effect.Effect<void, RemoveError>, RemoveError> => {
      if (closing) return Effect.fail(new HostClosed())
      const r = find()
      if (r === undefined) return Effect.fail(new UnknownPlugin(asked))
      if (waitsForCaller(r)) return Effect.fail(new WouldDeadlock(nameOf(r)))
      const { pending, status } = r
      const drive: Drive = { target: r, expiry: drain === "forever" ? Effect.never : Effect.sleep(drain), force, over, settled: false }
      const outcome = Deferred.await(over)
      if (status.state === "stopping" && status.parked) return Effect.as(apply(() => Effect.sync(() => resume(r, status, drive, "operator"))), outcome)
      if (pending) return Effect.succeed(Deferred.await(pending.over))
      // A stop that the host began is not redirected: it ends, or parks, and then this call is decided (BEH-BR-073).
      if (status.state === "stopping") return Effect.succeed(Effect.andThen(stepOf(r, status.running), attempt))
      if (status.state === "starting" && status.running) return Effect.sync(() => { r.pending = drive; return outcome })
      return Effect.as(apply(() => Effect.sync(() => {
        if (status.state !== "active") return forget(r)
        r.pending = drive
        beginStop(r, status.running, drive, { reason: "remove", next: "gone" }, { trigger: "operator" })
      })), status.state === "active" ? outcome : Effect.void)
    })))
    yield* attempt
  })

  /** Builds that run are left to end, bounded by `buildTimeout`; everything without a scope is unregistered at once (BEH-BR-105). */
  const shutdown = Effect.gen(function* () {
    const deadline = (yield* Clock.currentTimeMillis) + Duration.toMillis(options.shutdownTimeout)
    // One limit for the whole close, not one per stop; nobody is left to repeat a call, so it takes the leases back.
    const drive: Drive = { expiry: Effect.flatMap(Clock.currentTimeMillis, (now) => Effect.sleep(Math.max(0, deadline - now))), force: true, over: yield* Deferred.make<void, RemoveError>(), settled: false }
    const live = yield* transact(() => {
      closing = true
      const live: Array<Effect.Effect<void>> = []
      for (const r of Array.from(plugins.values())) {
        const { pending, status } = r
        if ("running" in status && status.running) live.push(Deferred.await(status.running.ended))
        if (status.state === "active") {
          move(r, { state: "stopping", running: status.running, reason: "shutdown", next: "gone", parked: false, closing: false, drive }, { trigger: "shutdown" })
          launch.push(stop(r, status.running, drive))
        } else if (status.state === "stopping") {
          if (status.parked) resume(r, status, drive, "shutdown")
          else {
            r.status = { ...status, reason: "shutdown", next: "gone", drive }
            if (!status.closing) launch.push(stop(r, status.running, drive))
          }
        } else if (!(status.state === "starting" && status.running) && !(status.state === "failed" && status.failure.phase === "cleanup")) unregister(r)
        if (pending) settle(pending, Exit.fail(new HostClosed()))
        delete r.pending
      }
      return Effect.succeed(live)
    })
    yield* Effect.all(live, { concurrency: "unbounded", discard: true })
  })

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
      remove: (options) => remove(() => isInstalled(r) ? r : undefined, plugin, options)
    }
  }

  const parse = (ref: PluginRef): PluginId => typeof ref === "string" ? { id: ref, realm: REALM } : ref
  const find = ({ id, realm }: PluginId) => realm === REALM ? plugins.get(id) : undefined

  const host: Host = {
    install: (def, { config, disabled = false } = {}) => transact((): Effect.Effect<PluginHandle, InstallError | HostClosed> => {
      if (closing) return Effect.fail(new HostClosed())
      const error = checkInstall(registry, def, disabled)
      if (error) return Effect.fail(error)
      const r: Registration = { def, discardedFailures: 0, ...(config !== undefined && { override: { raw: config } }), status: disabled ? { state: "disabled" } : missing(registry, def).length > 0 ? { state: "waiting" } : { state: "starting", activation: ++activations } }
      plugins.set(def.id, r)
      drafts.push({ type: "plugin-installed", ...about(r), state: r.status.state })
      if (r.status.state === "waiting") launch.push(watchForStall(r))
      return Effect.succeed(handleOf(r))
    }),
    remove: (ref, options) => remove(() => find(parse(ref)), parse(ref), options),
    use: (key, run, options) => leases.useAll([key], ([service]) => run(service), options),
    useAll: (keys, run, options) => leases.useAll(keys, run, options),
    lease: (keys) => leases.lease(keys),
    snapshot: Effect.suspend(() => SubscriptionRef.get(feed)),
    changes,
    // `closed` is the newest event and so never dropped: whoever subscribes, however late, reaches it.
    events: Stream.fromPubSub(pubsub).pipe(Stream.takeUntil((event) => event.type === "closed")),
    controls: Effect.succeed(options.controls),
    // Between two changes, so that the state and the revision belong together.
    inspect: (ref) => Semaphore.withPermit(lock, Effect.suspend((): Effect.Effect<PluginInspection, UnknownPlugin | HostClosed> => {
      if (closing) return Effect.fail(new HostClosed())
      const plugin = parse(ref), r = find(plugin)
      if (r === undefined) return Effect.fail(new UnknownPlugin(plugin))
      const { status } = r
      return Effect.succeed({ ...plugin, revision, state: status.state, ...declared(r.def), leases: "running" in status && status.running ? status.running.leases.size : 0,
        parked: status.state === "stopping" && status.parked, ...(r.pending && { pending: { operation: "remove" as const } }), ...(r.lastBuildMs !== undefined && { lastBuildMs: r.lastBuildMs }) })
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

  const registry: Registry = { base: options.base(host), plugins }
  const leases = makeLeases(registry, () => closing, (serviceId, plugin) => report(() => { drafts.push({ type: "lease-timeout", seq: ++seq, ...(plugin && { plugin }), serviceId }) }))
  const feed = yield* SubscriptionRef.make(hostSnapshot())
  // Forked before the shutdown finalizer is added: scopes close last-in first-out, so every plugin has stopped before this closes.
  const activationScopes = yield* Scope.fork(yield* Effect.scope, "sequential")
  yield* Effect.addFinalizer(() => shutdown)
  return host
})
