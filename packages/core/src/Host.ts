// The host: the only place that changes a plugin's state (references/core behaviours 03 to 05, and 12 for the close of its scope).
import { Deferred, Duration, Effect, Exit, Option, Scope, Semaphore, Stream, SubscriptionRef, type Context } from "effect"
import { ActivationFailed, HostClosed, IdleTimeout, PluginRemoved, WaitTimeout, WouldDeadlock, type InstallError } from "./Errors.js"
import { build, close, CurrentTransition, type ConfigSource } from "./Lifecycle.js"
import type * as Plugin from "./Plugin.js"
import { checkInstall, missing, REALM, resolve, type Activation, type Provider, type Registration, type Registry } from "./Resolver.js"
import type { Failure, HostSnapshot, PluginSnapshot, PluginState, ProviderId } from "./Snapshot.js"

export interface InstallOptions {
  /** Replaces the configuration source for this plugin. Decoded at each activation, not here. */
  readonly config?: unknown
  /** Registers the plugin without starting it; it holds none of the services it provides. */
  readonly disabled?: boolean
}

/** Bound to one installation: it never speaks for a later plugin with the same id. */
export interface PluginHandle {
  readonly id: string
  readonly realm: string
  readonly state: Effect.Effect<PluginState | "uninstalled">
  /** Fails at once when the plugin fails. Without `timeout` it waits as long as the plugin waits for a provider. */
  readonly awaitActive: (options?: { readonly timeout?: Duration.Input }) => Effect.Effect<void, ActivationFailed | PluginRemoved | WaitTimeout>
}

/** The other members of BEH-BR-013 arrive with the behaviours that specify them. */
export interface HostShape {
  /**
   * Registers the plugin and returns; it does not wait for the build. Providers may be installed in any order: a plugin
   * starts by itself once all it requires is active. A plugin that cannot start is a state, not an error of this call.
   */
  readonly install: (plugin: Plugin.Any, options?: InstallOptions) => Effect.Effect<PluginHandle, InstallError | HostClosed>
  readonly snapshot: () => Effect.Effect<HostSnapshot>
  /** The current snapshot, then every later one, latest-wins, until the host closes. A state feed, not an audit trail. */
  readonly changes: Stream.Stream<HostSnapshot>
  /** The first snapshot in which nothing is starting or stopping. Plugins that wait for a missing provider do not count. */
  readonly awaitIdle: (options?: { readonly timeout?: Duration.Input }) => Effect.Effect<HostSnapshot, IdleTimeout | WouldDeadlock | HostClosed>
}

export interface HostConfig {
  readonly hostId: string
  readonly base: (host: HostShape) => Context.Context<never>
  readonly config: ConfigSource
  /** `Infinity` for no limit. */
  readonly concurrency: number
  readonly buildTimeout: Duration.Duration
  readonly closeTimeout: Duration.Input | "forever"
}

const isMoving = ({ state }: { readonly state: PluginState }) => state === "starting" || state === "stopping"

export const makeHost = (options: HostConfig): Effect.Effect<HostShape, never, Scope.Scope> => Effect.gen(function* () {
  const plugins = new Map<string, Registration>()
  let revision = 0, activations = 0, building = 0, closing = false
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
    const common = { id: def.id, realm: REALM, ...(def.meta && { meta: { ...(version !== undefined && { version }), ...(digest !== undefined && { digest }), ...(description !== undefined && { description }) } }) }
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

  // ---- changing state
  const lock = yield* Semaphore.make(1)
  /** Applies one change, starts what it made ready, and publishes both as one revision. A change that fails publishes nothing. */
  const transact = <A, E>(change: () => Effect.Effect<A, E>): Effect.Effect<A, E> => Effect.suspend(change).pipe(
    Effect.tap(() => Effect.gen(function* () {
      const builds = yield* startReady
      revision++
      if (closing && !Array.from(plugins.values()).some(({ status }) => isMoving(status))) lastRevision = revision
      yield* SubscriptionRef.set(feed, hostSnapshot())
      for (const run of builds) yield* Effect.forkDetach(run)
    })),
    (effect) => Semaphore.withPermit(lock, effect), Effect.uninterruptible)

  /** Only inside `transact`. In order of becoming ready, then of registration (BEH-BR-034). A closing host has nothing left that waits or is queued. */
  const startReady = Effect.gen(function* () {
    for (const r of plugins.values()) if (r.status.state === "waiting" && missing(registry, r.def).length === 0) r.status = { state: "starting", activation: ++activations }
    const builds: Array<Effect.Effect<void>> = []
    const queued = Array.from(plugins.values()).flatMap((r) => r.status.state === "starting" && r.status.running === undefined ? [{ r, number: r.status.activation }] : [])
    for (const { r, number } of queued.sort((a, b) => a.number - b.number)) {
      if (building >= options.concurrency) break
      const providers = new Map(r.def.requires.map(({ key }) => [key, resolve(registry, key)!]))
      const running: Activation = { number, providers, scope: yield* Scope.fork(activationScopes, "sequential"), ended: yield* Deferred.make<void>() }
      r.status = { state: "starting", activation: number, running }
      building++
      builds.push(activate(r, running))
    }
    return builds
  })

  const activate = (r: Registration, running: Activation): Effect.Effect<void> => Effect.gen(function* () {
    const result = yield* build(r, running, options)
    if (Exit.isSuccess(result)) {
      // A build that ends after the host began to close is discarded: whatever it captured is about to go (BEH-BR-039).
      const published = yield* transact(() => {
        building--
        r.status = closing ? { state: "stopping", running } : { state: "active", running, services: result.value }
        return Effect.succeed(!closing)
      })
      return published ? undefined : yield* stop(r, running)
    }
    const failure = Option.getOrThrow(Exit.findErrorOption(result))
    const leak = yield* close(r, running, options.closeTimeout)
    yield* ended(r, running, leak === undefined ? failure : { phase: "cleanup", message: `${failure.message}; then its cleanup failed: ${leak}` }, () => { building-- })
  })

  /** The activation holds nothing any more, or has leaked: a leak stays visible until an operator acts, even as the host closes. */
  const ended = (r: Registration, running: Activation, failure: Failure | undefined, also: () => void = () => {}) => Effect.gen(function* () {
    if (failure?.phase === "cleanup") yield* Effect.logError(`Bridger: plugin ${r.def.id} did not clean up: ${failure.message}`)
    yield* transact(() => {
      also()
      if (failure === undefined || (closing && failure.phase !== "cleanup")) plugins.delete(r.def.id)
      else r.status = { state: "failed", failure }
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
    yield* ended(r, running, leak === undefined ? undefined : { phase: "cleanup", message: leak })
  })

  /** Builds that run are left to end, bounded by `buildTimeout`; everything without a scope is unregistered at once (BEH-BR-105). */
  const shutdown = Effect.gen(function* () {
    const live = yield* transact(() => {
      closing = true
      const live: Array<Effect.Effect<void>> = []
      for (const r of Array.from(plugins.values())) {
        if (r.status.state === "active") {
          const { running } = r.status
          r.status = { state: "stopping", running }
          live.push(stop(r, running))
        } else if (r.status.state === "starting" && r.status.running) live.push(Deferred.await(r.status.running.ended))
        else if (!(r.status.state === "failed" && r.status.failure.phase === "cleanup")) plugins.delete(r.def.id)
      }
      return Effect.succeed(live)
    })
    yield* Effect.all(live, { concurrency: "unbounded", discard: true })
  })

  // ---- the host's members
  const isInstalled = (r: Registration) => plugins.get(r.def.id) === r
  const changes: HostShape["changes"] = Stream.suspend(() => SubscriptionRef.changes(feed)).pipe(Stream.takeUntil((s) => s.revision === lastRevision))

  const handleOf = (r: Registration): PluginHandle => {
    const { id } = r.def
    const outcome = (): Effect.Effect<void, ActivationFailed | PluginRemoved> | undefined => {
      if (!isInstalled(r)) return Effect.fail(new PluginRemoved({ id }))
      if (r.status.state === "failed") return Effect.fail(new ActivationFailed({ id, ...r.status.failure }))
      return r.status.state === "active" ? Effect.void : undefined
    }
    // The last snapshot of a closing host settles every wait: by then a plugin is gone or has failed.
    const settled = changes.pipe(Stream.map(outcome), Stream.filter((x) => x !== undefined), Stream.runHead, Effect.flatMap(Option.getOrThrow))
    return {
      id, realm: REALM,
      state: Effect.sync(() => isInstalled(r) ? r.status.state : "uninstalled"),
      awaitActive: ({ timeout } = {}) => timeout === undefined ? settled
        : Effect.timeoutOrElse(settled, { duration: timeout, orElse: () => Effect.fail(new WaitTimeout({ id, timeout: Duration.toMillis(timeout) })) })
    }
  }

  const host: HostShape = {
    install: (def, { config, disabled = false } = {}) => transact((): Effect.Effect<PluginHandle, InstallError | HostClosed> => {
      if (closing) return Effect.fail(new HostClosed())
      const error = checkInstall(registry, def, disabled)
      if (error) return Effect.fail(error)
      const r: Registration = { def, ...(config !== undefined && { override: { raw: config } }), status: { state: disabled ? "disabled" : "waiting" } }
      plugins.set(def.id, r)
      return Effect.succeed(handleOf(r))
    }),
    snapshot: () => SubscriptionRef.get(feed),
    changes,
    awaitIdle: ({ timeout } = {}) => Effect.gen(function* () {
      const step = yield* CurrentTransition
      if (Option.isSome(step)) {
        const [realm, id] = JSON.parse(step.value) as [string, string]
        return yield* new WouldDeadlock({ id, realm })
      }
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
