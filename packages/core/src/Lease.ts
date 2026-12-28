// Keeping a provider open while something calls it (references/core behaviour 09).
import { Cause, Context, Deferred, type Duration, Effect, Exit, Fiber, HashSet, Option, Scope } from "effect"
import { Annotation, withinDeadline } from "./Annotations.js"
import { LeaseRevoked, LeaseTimeout, ServiceUnavailable } from "./Errors.js"
import type * as Plugin from "./Plugin.js"
import { nameOf, resolve, type Activation, type Held, type Lease, type Registry } from "./Resolver.js"
import type { Realm } from "./Realm.js"
import type { PluginId } from "./Snapshot.js"

/**
 * The plugins that the fiber, or one it was forked from, holds a lease on: a wait for one of them to stop would never end.
 * Whoever continues a holder's work on another fiber copies the holder's set, never a smaller one.
 */
export const HeldPlugins = Context.Reference<HashSet.HashSet<PluginId>>("@bridger/core/HeldPlugins", { defaultValue: HashSet.empty })
/** Those of them that a scoped lease holds. It may last as long as work that outlives the call it was started from, where a `use` ends with that call. */
export const ScopedPlugins = Context.Reference<HashSet.HashSet<PluginId>>("@bridger/core/ScopedPlugins", { defaultValue: HashSet.empty })
/** Lets code hold what `holder` does, in a context that starts without it. */
export const holdingAs = (holder: Context.Context<never>) => <R>(context: Context.Context<R>): Context.Context<R> =>
  context.pipe(Context.add(HeldPlugins, Context.get(holder, HeldPlugins)), Context.add(ScopedPlugins, Context.get(holder, ScopedPlugins))) as Context.Context<R>

/** The scoped leases of each fiber that has taken one: they may overlap, and end in any order. */
const scopedLeases = new WeakMap<Fiber.Fiber<unknown, unknown>, Map<Lease, ReadonlyArray<PluginId>>>()
/**
 * From the first of them on, what the fiber holds follows its scoped leases whatever context it runs in. A plain update
 * would not last: Effect puts an earlier context back at the end of a span, or of anything else that provides something. That
 * would drop a lease taken inside, and bring one back that has ended since. All of it goes through `setContext`.
 */
const scopedLeasesOf = (fiber: Fiber.Fiber<unknown, unknown>) => {
  const known = scopedLeases.get(fiber)
  if (known) return known
  const own = new Map<Lease, ReadonlyArray<PluginId>>(), setContext = fiber.setContext.bind(fiber)
  /** For each set made here, the one without the fiber's own leases. */
  const inherited = new WeakMap<HashSet.HashSet<PluginId>, HashSet.HashSet<PluginId>>()
  const withOwn = (context: Context.Context<never>, set: typeof HeldPlugins) => {
    const before = Context.get(context, set), others = inherited.get(before) ?? before
    const held = [...own.values()].flat().reduce((plugins, plugin) => HashSet.add(plugins, plugin), others)
    inherited.set(held, others)
    return held === before ? context : Context.add(context, set, held) as Context.Context<never>
  }
  fiber.setContext = (context) => setContext(withOwn(withOwn(context, HeldPlugins), ScopedPlugins))
  scopedLeases.set(fiber, own)
  return own
}

type ServicesOf<K extends Plugin.Keys> = Plugin.ServicesOf<K>

export interface UseOptions {
  /** From the moment the lease is granted. On expiry the callback is interrupted, and its finalizers run, before the call fails. An earlier `Annotation.Deadline` of the caller counts instead. */
  readonly timeout?: Duration.Input
  /** The realm in which the services are looked up. Default: "default". */
  readonly realm?: string
}

/** For whoever asks from one realm. */
export interface Leases {
  readonly useAll: <const K extends Plugin.Keys, A, E, R>(keys: K, run: (services: ServicesOf<K>) => Effect.Effect<A, E, R>, options?: Pick<UseOptions, "timeout">) =>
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

/** What work that the host has ended failed with of its own, as in a finalizer: that is for whoever asked for the work to see (BEH-BR-084). */
const ownFailure = <E>(exit: Exit.Exit<unknown, E>): Cause.Cause<E> | undefined => {
  const own = Exit.isFailure(exit) ? exit.cause.reasons.filter((reason) => !Cause.isInterruptReason(reason)) : []
  return own.length > 0 ? Cause.fromReasons(own) : undefined
}
const isTakenBack = (lease: Lease, exit: Exit.Exit<unknown, unknown>) => lease.revoked !== undefined && Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause)

/** Runs `work` in a child as a lease on all of `on`; nothing when the host took that back, or `mayStart`, asked in the step that takes the lease, says no. */
export const underLease = <A, E>(on: Lease["on"], mayStart: () => boolean, work: Effect.Effect<A, E>): Effect.Effect<Option.Option<Exit.Exit<A, E>>> => Effect.uninterruptibleMask((restore) => Effect.suspend(() => {
  if (!mayStart()) return Effect.succeedNone
  const child = childOf(), lease: Lease = { on, interrupt: child.interrupt }
  for (const held of on.keys()) held.leases.add(lease)
  return Effect.forkChild(work).pipe(
    Effect.flatMap((fiber) => { child.is(fiber); return Effect.onInterrupt(restore(Fiber.await(fiber)), () => Fiber.interrupt(fiber)) }),
    Effect.map((exit) => {
      if (!isTakenBack(lease, exit)) return Option.some(exit)
      const own = ownFailure(exit)
      return own ? Option.some(Exit.failCause(own)) : Option.none()
    }),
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
): ((realm: Realm) => Leases) => (realm) => {
  /** All or none, in one step, so two calls cannot each hold what the other waits for. Ascending ids fix which missing one is named. */
  const admit = <K extends Plugin.Keys>(keys: K, interrupt: Effect.Effect<void>) => {
    const ids = [...new Set(keys.map((key) => key.key))].sort()
    const services = new Map<string, unknown>()
    const on = new Map<Activation, { readonly plugin: PluginId; readonly serviceId: string }>(), lease: Lease = { on, interrupt }
    for (const serviceId of ids) {
      const provider = isClosing() ? undefined : resolve(registry, realm, serviceId)
      if (provider === undefined) return new ServiceUnavailable({ serviceId })
      services.set(serviceId, provider.service)
      if (provider.owner === "base") continue
      const { registration, running } = provider.owner
      if (!on.has(running)) on.set(running, { serviceId, plugin: nameOf(registration) })
    }
    for (const activation of lease.on.keys()) activation.leases.add(lease)
    lease.over = begin()
    return { lease, first: ids[0], span: { attributes: { services: ids, plugins: Array.from(on.values(), ({ plugin }) => plugin.id) } }, services: keys.map((key) => services.get(key.key)) as unknown as ServicesOf<K>, plugins: Array.from(on.values(), ({ plugin }) => plugin) }
  }

  const available = (keys: Plugin.Keys) => !isClosing() && keys.every(({ key }) => resolve(registry, realm, key) !== undefined)
  return {
    available,
    leaving: (keys) => !available(keys) ? Effect.void : Effect.raceAllFirst([Effect.never, ...keys.flatMap(({ key }) => {
      const { owner } = resolve(registry, realm, key)!
      return owner === "base" ? [] : [Deferred.await(owner.leaving)]
    })]),
    // The callback runs in a child, so that the host can end it without interrupting its caller.
    useAll: <const K extends Plugin.Keys, A, E, R>(keys: K, run: (services: ServicesOf<K>) => Effect.Effect<A, E, R>, { timeout }: Pick<UseOptions, "timeout"> = {}) =>
      Effect.uninterruptibleMask((restore) => Effect.withFiber((caller): Effect.Effect<A, E | ServiceUnavailable | LeaseRevoked | LeaseTimeout, R> => {
      const child = childOf(), granted = admit(keys, child.interrupt)
      if (granted instanceof ServiceUnavailable) return Effect.fail(granted)
      const { lease, first, services, plugins, span } = granted
      const held = plugins.reduce((set, plugin) => HashSet.add(set, plugin), caller.getRef(HeldPlugins))
      return Effect.gen(function* () {
        const limit = timeout === undefined ? undefined : yield* withinDeadline(yield* Annotation.current, timeout)
        const expired = (millis: number, own?: Cause.Cause<E>) => Effect.andThen(Effect.suspend(() => {
          release(lease)
          return first === undefined ? Effect.void : timedOut(first, Array.from(lease.on.values()).find(({ serviceId }) => serviceId === first)?.plugin)
        }), Effect.failCause<E | LeaseTimeout>(own ?? Cause.fail(new LeaseTimeout({ ...(first !== undefined && { serviceId: first }), timeout: millis }))))
        if (limit === "past") return yield* expired(0)
        const running = yield* Effect.forkChild(Effect.suspend(() => run(services)).pipe(Effect.provideService(HeldPlugins, held)))
        child.is(running)
        const ends = Fiber.await(running), bounded = limit === undefined ? Effect.asSome(ends) : Effect.timeoutOption(ends, limit)
        // Without this the lease would end first and the callback's finalizers would find a closed provider (BEH-BR-084).
        const inTime = yield* Effect.onInterrupt(restore(bounded), () => Fiber.interrupt(running))
        if (limit !== undefined && Option.isNone(inTime)) {
          yield* Fiber.interrupt(running)
          return yield* expired(limit, ownFailure(yield* ends))
        }
        const exit = yield* ends
        if (lease.revoked !== undefined && isTakenBack(lease, exit)) return yield* Effect.failCause<E | LeaseRevoked>(ownFailure(exit) ?? Cause.fail(new LeaseRevoked({ serviceId: lease.revoked })))
        return yield* exit
      }).pipe(Effect.ensuring(Effect.sync(() => { child.is(); release(lease) })), Effect.withSpan("bridger.lease", span, { captureStackTrace: false })) as Effect.Effect<A, E | LeaseRevoked | LeaseTimeout, R>
    })),
    // The holder has no child to end, so revoking interrupts the fiber that took the lease.
    lease: (keys) => Effect.uninterruptible(Effect.flatMap(Effect.scope, (scope) => Effect.withFiber((fiber) => {
      // Released here too, as the scope may outlive the fiber that a revocation ends.
      const interrupt: Effect.Effect<void> = Effect.andThen(Fiber.interrupt(fiber), Effect.sync(() => release(lease)))
      const granted = admit(keys, Effect.suspend(() => interrupt))
      if (granted instanceof ServiceUnavailable) return Effect.fail(granted)
      const { lease, services, plugins, span } = granted
      const own = scopedLeasesOf(fiber)
      own.set(lease, plugins)
      fiber.setContext(fiber.context)
      return Effect.andThen(Effect.makeSpanScoped("bridger.lease", span), Effect.as(Scope.addFinalizer(scope, Effect.sync(() => {
        release(lease)
        own.delete(lease)
        fiber.setContext(fiber.context)
      })), services))
    })))
  }
}
