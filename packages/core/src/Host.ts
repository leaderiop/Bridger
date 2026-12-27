// The host: the only place that changes a plugin's state (references/core behaviours 03 to 05, 13 for events and `inspect`, and 12 for the close of its scope).
import { Clock, Deferred, Duration, Effect, Exit, Option, PubSub, Scope, Semaphore, Stream, SubscriptionRef, type Context } from "effect"
import { ActivationFailed, HostClosed, IdleTimeout, PluginRemoved, UnknownPlugin, WaitTimeout, WouldDeadlock, type InstallError } from "./Errors.js"
import type { HostControls } from "./Controls.js"
import type { HostEvent } from "./Events.js"
import { build, close, CurrentTransition, leaked, type ConfigSource } from "./Lifecycle.js"
import type * as Plugin from "./Plugin.js"
import { checkInstall, missing, REALM, resolve, type Activation, type Provider, type Registration, type Registry, type Status } from "./Resolver.js"
import type { Failure, HostSnapshot, PluginId, PluginInspection, PluginRef, PluginSnapshot, PluginState, ProviderId } from "./Snapshot.js"

export interface InstallOptions {
  /** Replaces the configuration source for this plugin. Decoded at each activation, not here. */
  readonly config?: unknown
  /** Registers the plugin without starting it; it holds none of the services it provides. */
  readonly disabled?: boolean
}

/** Bound to one installation: it never speaks for a later plugin with the same id. */
export interface PluginHandle {
  /** The name, for the host's own operations: those act on whatever plugin has it by then. */
  readonly plugin: PluginId
  readonly state: Effect.Effect<PluginState | "uninstalled">
  /** Fails at once when the plugin fails. Without `timeout` it waits as long as the plugin waits for a provider. */
  readonly awaitActive: (options?: { readonly timeout?: Duration.Input }) => Effect.Effect<void, ActivationFailed | PluginRemoved | WaitTimeout>
}

/** The other members of BEH-BR-013 arrive with the behaviours that specify them. */
export interface Host {
  /**
   * Registers the plugin and returns; it does not wait for the build. Providers may be installed in any order: a plugin
   * starts by itself once all it requires is active. A plugin that cannot start is a state, not an error of this call.
   */
  readonly install: (plugin: Plugin.Any, options?: InstallOptions) => Effect.Effect<PluginHandle, InstallError | HostClosed>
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
  /** The first snapshot in which nothing is starting or stopping. Plugins that wait for a missing provider do not count. */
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
  readonly eventBuffer: number
  readonly stallWarning: Duration.Input | "never"
}

/** An event before it is published, which adds what every event of one change shares. */
type Draft = HostEvent extends infer E ? E extends HostEvent ? Omit<E, "hostId" | "timestamp" | "revision"> : never : never
type StateChange = Extract<Draft, { readonly type: "state-changed" }>

const nameOf = ({ def }: Registration): PluginId => ({ id: def.id, realm: REALM })
const declared = ({ requires, optional = [], provides }: Plugin.Any) =>
  ({ requires: requires.map((k) => k.key), optional: optional.map((k) => k.key), provides: provides.map((k) => k.key) })
const activationOf = (status: Status) => "running" in status && status.running ? status.running.number : status.state === "starting" ? status.activation : undefined
const isMoving = ({ state }: { readonly state: PluginState }) => state === "starting" || state === "stopping"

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
  const snapshotOf = ({ def, status }: Registration): PluginSnapshot => {
    const { version, digest, description } = def.meta ?? {}
    const common = { id: def.id, realm: REALM, ...declared(def), ...(def.meta && { meta: { ...(version !== undefined && { version }), ...(digest !== undefined && { digest }), ...(description !== undefined && { description }) } }) }
    switch (status.state) {
      case "waiting": return { ...common, state: "waiting", missingServiceIds: missing(registry, def) }
      case "starting": return { ...common, state: "starting", activation: status.activation, providerIds: providerIds(def, status.running?.providers) }
      case "active": return { ...common, state: "active", activation: status.running.number, providerIds: providerIds(def, status.running.providers) }
      case "stopping": return { ...common, state: "stopping", reason: "shutdown", next: "gone" }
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
    const from = r.status.state, before = activationOf(r.status)
    r.status = status
    drafts.push({
      type: "state-changed", ...about(r, activationOf(status) ?? before), from, to: status.state, ...why,
      ...(status.state === "stopping" && { reason: "shutdown" as const }), ...(status.state === "failed" && { failure: status.failure })
    })
  }
  const unregister = (r: Registration) => {
    plugins.delete(r.def.id)
    drafts.push({ type: "plugin-removed", ...about(r) })
  }
  const buildFinished = (r: Registration, outcome: "success" | "failure" | "interrupted", durationMs: number) => {
    r.lastBuildMs = durationMs
    drafts.push({ type: "build-finished", ...about(r), outcome, durationMs })
  }

  // ---- changing state
  const lock = yield* Semaphore.make(1)
  /** Publishes what `write` reports without a new revision: it changes nothing that a snapshot shows. */
  const report = (write: () => void) => Effect.suspend(() => { write(); return publish }).pipe((effect) => Semaphore.withPermit(lock, effect), Effect.uninterruptible)
  /** Applies one change, starts what it made ready, and publishes both as one revision. A change that fails publishes nothing. */
  const transact = <A, E>(change: () => Effect.Effect<A, E>): Effect.Effect<A, E> => Effect.suspend(change).pipe(
    Effect.tap(() => Effect.gen(function* () {
      const builds = yield* startReady
      revision++
      if (closing && !Array.from(plugins.values()).some(({ status }) => isMoving(status))) {
        lastRevision = revision
        drafts.push({ type: "closed", seq: ++seq })
      }
      yield* SubscriptionRef.set(feed, hostSnapshot())
      yield* publish
      for (const run of builds) yield* Effect.forkDetach(run)
    })),
    (effect) => Semaphore.withPermit(lock, effect), Effect.uninterruptible)

  /** Only inside `transact`. In order of becoming ready, then of registration (BEH-BR-034). A closing host has nothing left that waits or is queued. */
  const startReady = Effect.gen(function* () {
    const cause = drafts.find((draft) => draft.type === "state-changed" && draft.to === "active")
    for (const r of plugins.values()) if (r.status.state === "waiting" && missing(registry, r.def).length === 0)
      move(r, { state: "starting", activation: ++activations }, { trigger: "provider-return", ...(cause && { causeSeq: cause.seq }) })
    const builds: Array<Effect.Effect<void>> = []
    const queued = Array.from(plugins.values()).flatMap((r) => r.status.state === "starting" && r.status.running === undefined ? [{ r, number: r.status.activation }] : [])
    for (const { r, number } of queued.sort((a, b) => a.number - b.number)) {
      if (building >= options.concurrency) break
      const providers = new Map(r.def.requires.map(({ key }) => [key, resolve(registry, key)!]))
      const running: Activation = { number, providers, scope: yield* Scope.fork(activationScopes, "sequential"), ended: yield* Deferred.make<void>() }
      r.status = { state: "starting", activation: number, running }
      building++
      drafts.push({ type: "build-started", ...about(r) })
      builds.push(activate(r, running))
    }
    return builds
  })

  const activate = (r: Registration, running: Activation): Effect.Effect<void> => Effect.gen(function* () {
    const began = yield* Clock.currentTimeMillis
    const result = yield* build(r, running, options)
    const durationMs = (yield* Clock.currentTimeMillis) - began
    if (Exit.isSuccess(result)) {
      // A build that ends after the host began to close is discarded: whatever it captured is about to go (BEH-BR-039).
      const published = yield* transact(() => {
        building--
        buildFinished(r, "success", durationMs)
        if (closing) move(r, { state: "stopping", running }, { trigger: "shutdown" })
        else move(r, { state: "active", running, services: result.value }, { trigger: "system" })
        return Effect.succeed(!closing)
      })
      return published ? undefined : yield* stop(r, running)
    }
    const failure = Option.getOrThrow(Exit.findErrorOption(result))
    yield* report(() => {
      if (failure.code === "ConfigInvalid") drafts.push({ type: "config-rejected", ...about(r), message: failure.message })
      buildFinished(r, failure.code === "BuildTimeout" ? "interrupted" : "failure", durationMs)
    })
    const leak = yield* close(r, running, options.closeTimeout)
    yield* ended(r, running, leak === undefined ? failure : leaked(leak, failure.message), () => { building-- })
  })

  /** The activation holds nothing any more, or has leaked: a leak stays visible until an operator acts, even as the host closes. */
  const ended = (r: Registration, running: Activation, failure: Failure | undefined, also: () => void = () => {}) => Effect.gen(function* () {
    if (failure?.phase === "cleanup") yield* Effect.logError(`Bridger: plugin ${r.def.id} did not clean up: ${failure.message}`)
    yield* transact(() => {
      also()
      if (failure === undefined || (closing && failure.phase !== "cleanup")) unregister(r)
      else move(r, { state: "failed", failure }, { trigger: "system" })
      return Effect.void
    })
    yield* Deferred.succeed(running.ended, undefined)
  })

  /** Closes an activation once every activation that captured it has closed, so a finalizer can still use its providers. */
  const stop = (r: Registration, running: Activation): Effect.Effect<void> => Effect.gen(function* () {
    for (const { status } of Array.from(plugins.values()))
      if ("running" in status && status.running && Array.from(status.running.providers.values()).some(({ owner }) => owner !== "base" && owner.registration === r))
        yield* Deferred.await(status.running.ended)
    const leak = yield* close(r, running, options.closeTimeout)
    yield* ended(r, running, leak === undefined ? undefined : leaked(leak))
  })

  /** Builds that run are left to end, bounded by `buildTimeout`; everything without a scope is unregistered at once (BEH-BR-105). */
  const shutdown = Effect.gen(function* () {
    const live = yield* transact(() => {
      closing = true
      const live: Array<Effect.Effect<void>> = []
      for (const r of Array.from(plugins.values())) {
        if (r.status.state === "active") {
          const { running } = r.status
          move(r, { state: "stopping", running }, { trigger: "shutdown" })
          live.push(stop(r, running))
        } else if (r.status.state === "starting" && r.status.running) live.push(Deferred.await(r.status.running.ended))
        else if (!(r.status.state === "failed" && r.status.failure.phase === "cleanup")) unregister(r)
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
        : Effect.timeoutOrElse(settled, { duration: timeout, orElse: () => Effect.fail(new WaitTimeout({ ...plugin, timeout: Duration.toMillis(timeout) })) })
    }
  }

  const host: Host = {
    install: (def, { config, disabled = false } = {}) => transact((): Effect.Effect<PluginHandle, InstallError | HostClosed> => {
      if (closing) return Effect.fail(new HostClosed())
      const error = checkInstall(registry, def, disabled)
      if (error) return Effect.fail(error)
      const r: Registration = { def, ...(config !== undefined && { override: { raw: config } }), status: disabled ? { state: "disabled" } : missing(registry, def).length > 0 ? { state: "waiting" } : { state: "starting", activation: ++activations } }
      plugins.set(def.id, r)
      drafts.push({ type: "plugin-installed", ...about(r), state: r.status.state })
      return Effect.as(r.status.state === "waiting" ? watchForStall(r) : Effect.void, handleOf(r))
    }),
    snapshot: Effect.suspend(() => SubscriptionRef.get(feed)),
    changes,
    // `closed` is the newest event and so never dropped: whoever subscribes, however late, reaches it.
    events: Stream.fromPubSub(pubsub).pipe(Stream.takeUntil((event) => event.type === "closed")),
    controls: Effect.succeed(options.controls),
    // Between two changes, so that the state and the revision belong together.
    inspect: (ref) => Semaphore.withPermit(lock, Effect.suspend((): Effect.Effect<PluginInspection, UnknownPlugin | HostClosed> => {
      if (closing) return Effect.fail(new HostClosed())
      const { id, realm } = typeof ref === "string" ? { id: ref, realm: REALM } : ref
      const r = realm === REALM ? plugins.get(id) : undefined
      if (r === undefined) return Effect.fail(new UnknownPlugin({ id, realm }))
      return Effect.succeed({ id, realm, revision, state: r.status.state, ...declared(r.def), ...(r.lastBuildMs !== undefined && { lastBuildMs: r.lastBuildMs }) })
    })),
    awaitIdle: ({ timeout } = {}) => Effect.gen(function* () {
      const step = yield* CurrentTransition
      if (Option.isSome(step)) return yield* new WouldDeadlock(step.value)
      if (closing) return yield* new HostClosed()
      const idle = changes.pipe(Stream.filter((s) => !s.plugins.some(isMoving)), Stream.runHead,
        Effect.flatMap((s) => closing || Option.isNone(s) ? Effect.fail(new HostClosed()) : Effect.succeed(s.value)))
      return yield* timeout === undefined ? idle
        : Effect.timeoutOrElse(idle, { duration: timeout, orElse: () => Effect.flatMap(SubscriptionRef.get(feed), (snapshot) => Effect.fail(new IdleTimeout({ snapshot }))) })
    })
  }

  const registry: Registry = { base: options.base(host), plugins }
  const feed = yield* SubscriptionRef.make(hostSnapshot())
  // Forked before the shutdown finalizer is added: scopes close last-in first-out, so every plugin has stopped before this closes.
  const activationScopes = yield* Scope.fork(yield* Effect.scope, "sequential")
  yield* Effect.addFinalizer(() => shutdown)
  return host
})
