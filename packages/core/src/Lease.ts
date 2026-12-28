// Keeping a provider open while something calls it (references/core behaviour 09).
import { Cause, Context, Deferred, type Duration, Effect, Equal, Exit, Fiber, HashSet, Option, Scope } from "effect"
import { Annotation, withinDeadline } from "./Annotations.js"
import { LeaseRevoked, LeaseTimeout, ServiceUnavailable } from "./Errors.js"
import type * as Plugin from "./Plugin.js"
import { nameOf, resolve, type Activation, type Held, type Lease, type Registry, type Status } from "./Resolver.js"
import type { PluginId } from "./Snapshot.js"

/**
 * The plugins that the fiber, or one it was forked from, holds a lease on: a wait for one of them to stop would never end.
 * Whoever continues a holder's work on another fiber copies the holder's set, never a smaller one.
 */
export const HeldPlugins = Context.Reference<HashSet.HashSet<PluginId>>("@bridger/core/HeldPlugins", { defaultValue: HashSet.empty })

type ServicesOf<K extends Plugin.Keys> = Plugin.ServicesOf<K>

export interface UseOptions {
  /** From the moment the lease is granted. On expiry the callback is interrupted, and its finalizers run, before the call fails. An earlier `Annotation.Deadline` of the caller counts instead. */
  readonly timeout?: Duration.Input
}

export interface Leases {
  readonly useAll: <const K extends Plugin.Keys, A, E, R>(keys: K, run: (services: ServicesOf<K>) => Effect.Effect<A, E, R>, options?: UseOptions) =>
    Effect.Effect<A, E | ServiceUnavailable | LeaseRevoked | LeaseTimeout, R>
  readonly lease: <const K extends Plugin.Keys>(keys: K) => Effect.Effect<ServicesOf<K>, ServiceUnavailable, Scope.Scope>
  /** Whether a lease on all of `keys` would be granted now. */
  readonly available: (keys: Plugin.Keys) => boolean
  /** Done as soon as one of the plugins that provide `keys` now begins to stop, whatever comes back later. */
  readonly leaving: (keys: Plugin.Keys) => Effect.Effect<void>
}

const release = (lease: Lease) => {
  lease.over?.()
  delete lease.over
  for (const activation of lease.on.keys())
    if (activation.leases.delete(lease) && activation.leases.size === 0 && activation.drained) {
      Deferred.doneUnsafe(activation.drained, Effect.void)
      // The stop that waited may have been aborted: the next one must wait for the leases granted since.
      delete activation.drained
    }
}

/** Only for what is stopping: it admits no new lease, so once there is none there will be none. */
export const noLeases = (activation: Held): Effect.Effect<void> => Effect.suspend(() =>
  activation.leases.size === 0 ? Effect.void : Deferred.await(activation.drained ??= Deferred.makeUnsafe()))

/** Marks the leases that nobody has revoked yet; `interrupt` ends them, finalizers included. */
export const revoke = (activation: Held): { readonly count: number; readonly interrupt: Effect.Effect<void> } => {
  const leases = [...activation.leases].filter((lease) => lease.revoked === undefined)
  for (const lease of leases) lease.revoked = lease.on.get(activation)!.serviceId
  return { count: leases.length, interrupt: Effect.forEach(leases, (lease) => lease.interrupt, { concurrency: "unbounded", discard: true }) }
}

/** The child that a lease runs in. It may be taken back before the child exists: the interruption then waits for it. */
const childOf = () => {
  const child = Deferred.makeUnsafe<Fiber.Fiber<unknown, unknown> | undefined>()
  return { is: (fiber?: Fiber.Fiber<unknown, unknown>) => { Deferred.doneUnsafe(child, Exit.succeed(fiber)) }, interrupt: Effect.flatMap(Deferred.await(child), (fiber) => fiber ? Fiber.interrupt(fiber) : Effect.void) }
}

/** Runs `work` in a child as a lease on all of `on`; nothing when the host took that back, or `mayStart`, asked in the step that takes the lease, says no. */
export const underLease = <A, E>(on: Lease["on"], mayStart: () => boolean, work: Effect.Effect<A, E>): Effect.Effect<Option.Option<Exit.Exit<A, E>>> => Effect.uninterruptibleMask((restore) => Effect.suspend(() => {
  if (!mayStart()) return Effect.succeedNone
  const child = childOf(), lease: Lease = { on, interrupt: child.interrupt }
  for (const held of on.keys()) held.leases.add(lease)
  return Effect.forkChild(work).pipe(
    Effect.flatMap((fiber) => { child.is(fiber); return Effect.onInterrupt(restore(Fiber.await(fiber)), () => Fiber.interrupt(fiber)) }),
    Effect.map((exit) => lease.revoked !== undefined && Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause) ? Option.none() : Option.some(exit)),
    Effect.ensuring(Effect.sync(() => release(lease))))
}))

/** Runs `work` in a fiber of its own as a lease on `running` itself, and `watch` beside it, unless the activation is about to stop. */
export const holding = <A, E>(running: Activation, plugin: PluginId, mayStart: () => boolean, work: Effect.Effect<A, E>, watch: (fiber: Fiber.Fiber<A, E>) => Effect.Effect<void>): Effect.Effect<void> =>
  Effect.uninterruptibleMask((restore) => Effect.suspend(() => {
    if (!mayStart()) return Effect.void
    const child = childOf(), lease: Lease = { on: new Map([[running, { plugin, serviceId: "" }]]), interrupt: child.interrupt }
    running.leases.add(lease)
    return Effect.forkChild(work).pipe(
      Effect.flatMap((fiber) => { child.is(fiber); return restore(watch(fiber)) }),
      Effect.ensuring(Effect.andThen(child.interrupt, Effect.sync(() => release(lease)))))
  }))

export const makeLeases = (
  registry: Registry, isClosing: () => boolean, begin: () => () => void, timedOut: (serviceId: string, plugin: PluginId | undefined) => Effect.Effect<void>
): Leases => {
  /** All or none, in one step, so two calls cannot each hold what the other waits for. Ascending ids fix which missing one is named. */
  const admit = <K extends Plugin.Keys>(keys: K, interrupt: Effect.Effect<void>) => {
    const ids = [...new Set(keys.map((key) => key.key))].sort()
    const services = new Map<string, unknown>()
    const on = new Map<Activation, { readonly plugin: PluginId; readonly serviceId: string }>(), lease: Lease = { on, interrupt }
    for (const serviceId of ids) {
      const provider = isClosing() ? undefined : resolve(registry, serviceId)
      if (provider === undefined) return new ServiceUnavailable({ serviceId })
      services.set(serviceId, provider.service)
      if (provider.owner === "base") continue
      const { registration } = provider.owner, { status } = registration
      if (status.state === "active" && !on.has(status.running)) on.set(status.running, { serviceId, plugin: nameOf(registration) })
    }
    for (const activation of lease.on.keys()) activation.leases.add(lease)
    lease.over = begin()
    return { lease, first: ids[0], span: { attributes: { services: ids, plugins: Array.from(on.values(), ({ plugin }) => plugin.id) } }, services: keys.map((key) => services.get(key.key)) as unknown as ServicesOf<K>, plugins: Array.from(on.values(), ({ plugin }) => plugin) }
  }

  /** What a fiber held before its first scoped lease, and its scoped leases since: they may overlap, and end in any order. */
  const holders = new WeakMap<Fiber.Fiber<unknown, unknown>, { readonly before: HashSet.HashSet<PluginId>; readonly own: Set<Lease> }>()

  const available = (keys: Plugin.Keys) => !isClosing() && keys.every(({ key }) => resolve(registry, key) !== undefined)
  return {
    available,
    leaving: (keys) => !available(keys) ? Effect.void : Effect.raceAllFirst([Effect.never, ...keys.flatMap(({ key }) => {
      const { owner } = resolve(registry, key)!
      return owner === "base" ? [] : [Deferred.await((owner.registration.status as Extract<Status, { readonly state: "active" }>).running.leaving!)]
    })]),
    // The callback runs in a child, so that the host can end it without interrupting its caller.
    useAll: <const K extends Plugin.Keys, A, E, R>(keys: K, run: (services: ServicesOf<K>) => Effect.Effect<A, E, R>, { timeout }: UseOptions = {}) =>
      Effect.uninterruptibleMask((restore) => Effect.withFiber((caller): Effect.Effect<A, E | ServiceUnavailable | LeaseRevoked | LeaseTimeout, R> => {
      const child = childOf(), granted = admit(keys, child.interrupt)
      if (granted instanceof ServiceUnavailable) return Effect.fail(granted)
      const { lease, first, services, plugins, span } = granted
      const held = plugins.reduce((set, plugin) => HashSet.add(set, plugin), caller.getRef(HeldPlugins))
      return Effect.gen(function* () {
        const limit = timeout === undefined ? undefined : yield* withinDeadline(yield* Annotation.current, timeout)
        const expired = (millis: number) => Effect.andThen(Effect.suspend(() => {
          release(lease)
          return timedOut(first!, Array.from(lease.on.values()).find(({ serviceId }) => serviceId === first)?.plugin)
        }), Effect.fail(new LeaseTimeout({ serviceId: first!, timeout: millis })))
        if (limit === "past") return yield* expired(0)
        const running = yield* Effect.forkChild(Effect.suspend(() => run(services)).pipe(Effect.provideService(HeldPlugins, held)))
        child.is(running)
        // Without this the lease would end first and the callback's finalizers would find a closed provider (BEH-BR-084).
        const end = yield* restore(limit === undefined ? Effect.asSome(Fiber.await(running)) : Effect.timeoutOption(Fiber.await(running), limit)).pipe(
          Effect.onInterrupt(() => Fiber.interrupt(running)))
        if (Option.isNone(end)) {
          yield* Fiber.interrupt(running)
          return yield* expired(limit!)
        }
        if (lease.revoked !== undefined && Exit.isFailure(end.value) && Cause.hasInterrupts(end.value.cause)) {
          // The interruption is the host's; what the callback or its finalizers failed with is the caller's to see.
          const own = end.value.cause.reasons.filter((reason) => !Cause.isInterruptReason(reason))
          return yield* own.length > 0 ? Effect.failCause(Cause.fromReasons(own)) : Effect.fail(new LeaseRevoked({ serviceId: lease.revoked }))
        }
        return yield* end.value
      }).pipe(Effect.ensuring(Effect.sync(() => { child.is(); release(lease) })), Effect.withSpan("bridger.lease", span, { captureStackTrace: false })) as Effect.Effect<A, E | LeaseRevoked | LeaseTimeout, R>
    })),
    // The holder has no child to end, so revoking interrupts the fiber that took the lease.
    lease: (keys) => Effect.uninterruptible(Effect.flatMap(Effect.scope, (scope) => Effect.withFiber((fiber) => {
      // The scope may outlive the fiber, so the lease ends with whichever ends first.
      const interrupt: Effect.Effect<void> = Effect.andThen(Fiber.interrupt(fiber), Effect.sync(() => release(lease)))
      const granted = admit(keys, Effect.suspend(() => interrupt))
      if (granted instanceof ServiceUnavailable) return Effect.fail(granted)
      const { lease, services, plugins, span } = granted
      const holder = holders.get(fiber) ?? { before: fiber.getRef(HeldPlugins), own: new Set() }
      holders.set(fiber, holder)
      holder.own.add(lease)
      const stillHeld = (plugin: PluginId) => HashSet.has(holder.before, plugin) || [...holder.own].some(({ on }) => Array.from(on.values()).some((x) => Equal.equals(x.plugin, plugin)))
      const carry = (change: (held: HashSet.HashSet<PluginId>) => HashSet.HashSet<PluginId>) => fiber.setContext(Context.add(fiber.context, HeldPlugins, change(fiber.getRef(HeldPlugins))))
      carry((held) => plugins.reduce((set, plugin) => HashSet.add(set, plugin), held))
      return Effect.andThen(Effect.makeSpanScoped("bridger.lease", span), Effect.as(Scope.addFinalizer(scope, Effect.sync(() => {
        release(lease)
        holder.own.delete(lease)
        if (holder.own.size === 0) holders.delete(fiber)
        carry((held) => plugins.reduce((set, plugin) => stillHeld(plugin) ? set : HashSet.remove(set, plugin), held))
      })), services))
    })))
  }
}
