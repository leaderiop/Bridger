// Keeping a provider open while something calls it (references/core behaviour 09).
import { Cause, Context, Deferred, type Duration, Effect, Exit, Fiber, HashSet, Option, Scope } from "effect"
import { Annotation, withinDeadline } from "./Annotations.js"
import type { Route } from "./Capability.js"
import type { Delivery } from "./Captures.js"
import { diedOf } from "./internal/diedOf.js"
import { only } from "./internal/only.js"
import { present } from "./internal/present.js"
import type { Get } from "./internal/servicesOf.js"
import { isRun, toldIfKept } from "./internal/work.js"
import { HostClosed, KeyMismatch, LeaseRevoked, LeaseTimeout, ServiceUnavailable, type Leased, type LeaseError, type ResolutionRefused, type UseError } from "./Errors.js"
import { HostLink } from "./HostLink.js"
import type * as Plugin from "./Plugin.js"
import { ActivePlugin, nameOf, type Activation, type Held, type Lease, type Provider } from "./Registration.js"
import { absenteeOf, isClosing, resolve, versionsOf, type Registry } from "./Resolver.js"
import type { Realm } from "./Realm.js"
import { DEFAULT, type PluginId } from "./Snapshot.js"

/** Something that keeps a plugin from stopping, such as a lease. A fiber may outlive it: then it holds the plugin no longer. */
export interface Hold { readonly plugin: PluginId; readonly isOver: () => boolean }
/**
 * What the fiber, or one it was forked from, holds: a wait for a plugin to stop would never end as long as one of these keeps it.
 * Whoever continues a holder's work on another fiber copies all of them.
 */
export const HeldPlugins = Context.Reference<ReadonlyArray<Hold>>("@bridger/core/HeldPlugins", { defaultValue: () => [] })
/** Those of them that a scoped lease holds. It may last as long as work that outlives the call it was started from, where a `use` ends with that call. */
export const ScopedPlugins = Context.Reference<ReadonlyArray<Hold>>("@bridger/core/ScopedPlugins", { defaultValue: () => [] })
/** The plugins that these still keep from stopping. */
export const stillHeld = (holds: ReadonlyArray<Hold>): HashSet.HashSet<PluginId> => HashSet.fromIterable(holds.filter(({ isOver }) => !isOver()).map(({ plugin }) => plugin))
/** Lets code hold what `holder` does, in a context that starts without it. */
export const holdingAs = (holder: Context.Context<never>) => <R>(context: Context.Context<R>): Context.Context<R> =>
  context.pipe(Context.add(HeldPlugins, Context.get(holder, HeldPlugins)), Context.add(ScopedPlugins, Context.get(holder, ScopedPlugins)))
/** Runs what nobody waits for who holds anything. */
export const holdingNothing = <A, E, R>(work: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> => Effect.updateContext(work, holdingAs(Context.empty()))

/** The scoped leases of each fiber that has taken one: they may overlap, and end in any order. */
const scopedLeases = new WeakMap<Fiber.Fiber<unknown, unknown>, Map<Lease, ReadonlyArray<Hold>>>()
/**
 * From the first of them on, what the fiber holds follows its scoped leases whatever context it runs in. A plain update
 * would not last: Effect puts an earlier context back at the end of a span, or of anything else that provides something. That
 * would drop a lease taken inside, and bring one back that has ended since. All of it goes through `setContext`.
 */
const scopedLeasesOf = (fiber: Fiber.Fiber<unknown, unknown>) => {
  const known = scopedLeases.get(fiber)
  if (known) return known
  const own = new Map<Lease, ReadonlyArray<Hold>>(), setContext = fiber.setContext.bind(fiber)
  /** For each list made here, the one without the fiber's own leases. */
  const inherited = new WeakMap<ReadonlyArray<Hold>, ReadonlyArray<Hold>>()
  const withOwn = (context: Context.Context<never>, list: typeof HeldPlugins) => {
    const before = Context.get(context, list), others = inherited.get(before) ?? before
    const held = own.size === 0 ? others : [...others, ...[...own.values()].flat()]
    inherited.set(held, others)
    return held === before ? context : Context.add(context, list, held)
  }
  fiber.setContext = (context) => setContext(withOwn(withOwn(context, HeldPlugins), ScopedPlugins))
  scopedLeases.set(fiber, own)
  return own
}

export interface UseOptions {
  /** From the moment the lease is granted. On expiry the callback is interrupted, and its finalizers run, before the call fails. An earlier `Annotation.Deadline` of the caller counts instead. */
  readonly timeout?: Duration.Input
}

export interface LeaseOptions {
  /**
   * How long to wait for a service that is not there now, as while its plugin is being replaced. The call fails with
   * `ServiceUnavailable` when the time is up, and at once when nobody brings the service by itself: its plugin has failed, is
   * turned off or sleeps, or waits for one that is, or for the caller. Default: it does not wait. An earlier `Annotation.Deadline` counts instead.
   */
  readonly waitFor?: Duration.Input
}
/** `timeout` begins when `waitFor` has ended. */
export interface ServiceOptions extends UseOptions, LeaseOptions {}

/** For whoever asks from one realm. */
export interface Leases {
  /** `run` takes the services once, when it wants them: they are delivered then, and it decides what becomes of a refusal. */
  readonly useAll: <A, E, R>(route: Route, keys: Plugin.Keys, run: (taking: Effect.Effect<Get, ResolutionRefused>) => Effect.Effect<A, E, R>, options?: UseOptions) =>
    Effect.Effect<A, E | UseError, R>
  /** When it fails, or is interrupted, the lease may be held until the scope closes. */
  readonly lease: (keys: Plugin.Keys) => Effect.Effect<Get, LeaseError, Scope.Scope>
  /** Whether all of `keys` have a provider now. Not whether a lease would be granted: under another key object one is there, and `lease` says what is wrong with it. */
  readonly available: (keys: Plugin.Keys) => boolean
  /** Why the one who provides that service now is no provider of it for this key. */
  readonly misfit: (key: Context.Key<unknown, unknown>) => Option.Option<ServiceUnavailable>
  /** Whether an optional service is available, and would be given. */
  readonly isThere: (key: Context.Key<unknown, unknown>) => Effect.Effect<boolean>
  /** Done as soon as one of the plugins that provide `keys` now begins to stop, whatever comes back later. */
  readonly leaving: (keys: Plugin.Keys) => Effect.Effect<void>
}

/** In the step that has found all of `lease.on` to admit it. */
const take = (lease: Lease): Lease => {
  for (const held of lease.on.keys()) held.leases.add(lease)
  return lease
}
const release = (lease: Lease) => {
  for (const held of lease.on.keys()) held.leases.delete(lease)
  // Before anybody who waits for the leases goes on.
  lease.over?.()
  delete lease.over
  if (lease.ended) Deferred.doneUnsafe(lease.ended, Effect.void)
  for (const held of lease.on.keys()) if (held.leases.size === 0) held.freed?.()
}
/** Until the lease has ended: whoever holds it releases it, or the interruption that takes it back does. */
export const untilReleased = (lease: Lease): Effect.Effect<void> => Effect.suspend(() =>
  isReleased(lease) ? Effect.void : Deferred.await(lease.ended ??= Deferred.makeUnsafe()))
/** A lease that `fiber` itself holds until `release`: it has no child to end, so revoking interrupts the fiber. */
const takeFor = (fiber: Fiber.Fiber<unknown, unknown>, what: Pick<Lease, "on" | "over">): Lease => {
  // Released here too, as the scope may outlive the fiber that a revocation ends.
  const lease = take({ ...what, by: Context.get(fiber.context, ActivePlugin), interrupt: Effect.andThen(Fiber.interrupt(fiber), Effect.sync(() => release(lease))) })
  return lease
}
const isReleased = (lease: Lease): boolean => !Array.from(lease.on.keys()).some(({ leases }) => leases.has(lease))
const holdsOf = (lease: Lease): ReadonlyArray<Hold> => Array.from(lease.on.values()).flatMap(({ plugin }) => plugin ? [{ plugin, isOver: () => isReleased(lease) }] : [])
/** Takes the lease that `decide` asks for, in the same step, until the scope closes. The fiber holds its plugins for that long. */
export const leased = <A, E>(decide: () => Pick<Lease, "on" | "over"> & { readonly value: A } | Effect.Effect<never, E>): Effect.Effect<A, E, Scope.Scope> => Effect.uninterruptible(Effect.withFiber((fiber) => {
  const decided = decide()
  if (Effect.isEffect(decided)) return decided
  const { value, ...what } = decided, lease = takeFor(fiber, what), own = scopedLeasesOf(fiber)
  own.set(lease, holdsOf(lease))
  fiber.setContext(fiber.context)
  return Effect.as(Effect.addFinalizer(() => Effect.sync(() => {
    release(lease)
    own.delete(lease)
    fiber.setContext(fiber.context)
  })), value)
}))

/** Only for what is stopping: it admits no new lease, so once there is none there will be none. */
export const noLeases = (activation: Held): Effect.Effect<void> => Effect.suspend(() => {
  const [lease] = activation.leases
  return lease ? Effect.andThen(untilReleased(lease), noLeases(activation)) : Effect.void
})

/** Marks the leases, or those `of` them, that nobody has revoked yet; `interrupt` ends them, finalizers included, and `left` counts those that have not ended. */
export const revoke = (activation: Held, of: Iterable<Lease> = activation.leases): { readonly count: number; readonly interrupt: Effect.Effect<void>; readonly left: () => number } => {
  const leases = [...of].filter((lease) => lease.revoked === undefined)
  for (const lease of leases) lease.revoked = present(lease.on.get(activation), "what a lease is on").of
  return { count: leases.length, interrupt: Effect.forEach(leases, (lease) => lease.interrupt, { concurrency: "unbounded", discard: true }), left: () => leases.filter((lease) => activation.leases.has(lease)).length }
}
/** Whether the leases have ended when the time is up. */
export const endWithin = (held: Held, limit: Duration.Duration) => Effect.map(Effect.timeoutOption(noLeases(held), limit), (inTime) => Option.isSome(inTime))
/** Revokes the leases, and gives them the time `within` to end. `stuck` of the `revoked` did not, and `left` of all that were there. */
export const takeBack = (held: Held, within: Duration.Duration): Effect.Effect<{ readonly revoked: number; readonly stuck: number; readonly left: number }> => Effect.gen(function* () {
  const all = [...held.leases], { count, interrupt, left } = revoke(held)
  // On its own: a finalizer that never ends would keep whoever waits for `interrupt`.
  yield* Effect.forkDetach(interrupt, { startImmediately: true })
  // Also for one that somebody else has revoked, as it can hold several things.
  yield* endWithin(held, within)
  return { revoked: count, stuck: left(), left: all.filter((lease) => held.leases.has(lease)).length }
})

/** What work that the host has ended failed with of its own, as in a finalizer: that is for whoever asked for the work to see (BEH-BR-084). */
const ownFailure = <E>(exit: Exit.Exit<unknown, E>): Cause.Cause<E> | undefined => {
  const own = Exit.isFailure(exit) ? exit.cause.reasons.filter((reason) => !Cause.isInterruptReason(reason)) : []
  return own.length > 0 ? Cause.fromReasons(own) : undefined
}

/** How leased work has ended. "taken back": the host has interrupted it, as the provider of that service had to go, and it failed with nothing of its own. */
export type End<A, E> =
  | { readonly state: "ended"; readonly exit: Exit.Exit<A, E> }
  | { readonly state: "taken back"; readonly of: Leased }
const endOf = <A, E>({ revoked }: Lease, exit: Exit.Exit<A, E>): End<A, E> => {
  if (revoked === undefined || Exit.isSuccess(exit) || !Cause.hasInterrupts(exit.cause)) return { state: "ended", exit }
  const own = ownFailure(exit)
  return own ? { state: "ended", exit: Exit.failCause(own) } : { state: "taken back", of: revoked }
}

/** Runs `work`, once, in a child that holds the plugins of the lease and that the host can end, and `watch` beside it. When `watch` is over or interrupted the child is ended, and then the lease. */
export type RunLeased = <A, E, R, W>(work: Effect.Effect<A, E, R>, watch: (child: Fiber.Fiber<A, E>) => Effect.Effect<W>) => Effect.Effect<{ readonly watched: W; readonly end: End<A, E> }, never, R>
/** What to hold a lease on, and what to do with it. */
export interface Leasing<A, E, R> extends Pick<Lease, "on" | "over"> {
  /** The lease on `on`, if it was taken before. */
  readonly reserved?: Reserved | undefined
  readonly use: (run: RunLeased) => Effect.Effect<A, E, R>
}
/** A lease that was taken before the work that it is for has a fiber. */
export interface Reserved {
  readonly lease: Lease
  /** The child that does the work, or none when it ended without one: only then can the lease be taken back. */
  readonly child: Deferred.Deferred<Fiber.Fiber<unknown, unknown> | undefined>
}
/** Takes a lease at once, for whoever has found all of `on` to admit it. It is to be given to `leasing`, or to `giveUp`: a stop waits for that. */
export const reserve = ({ by, on, over }: Pick<Lease, "by" | "on" | "over">): Reserved => {
  const child = Deferred.makeUnsafe<Fiber.Fiber<unknown, unknown> | undefined>()
  return { child, lease: take({ on, by, interrupt: Effect.flatMap(Deferred.await(child), (fiber) => fiber ? Fiber.interrupt(fiber) : Effect.void), ...(over && { over }) }) }
}
/** Ends what was reserved. Nothing if it has ended. */
export const giveUp = ({ child, lease }: Reserved) => {
  Deferred.doneUnsafe(child, Exit.succeed(undefined))
  release(lease)
}
/** Takes the lease that `decide` asks for, in the same step, and ends it with `use` at the latest. Without one it does what `decide` gives instead. */
export const leasing = <A, E, R>(decide: () => Leasing<A, E, R> | Effect.Effect<A, E, R>): Effect.Effect<A, E, R> => Effect.uninterruptibleMask((restore) => Effect.withFiber((fiber) => {
  const decided = decide()
  if (Effect.isEffect(decided)) return decided
  // The lease may be taken back before the child exists: the interruption then waits for it, or until `use` has ended without one.
  const { use, reserved = reserve({ ...decided, by: Context.get(fiber.context, ActivePlugin) }) } = decided, { child, lease } = reserved
  const run: RunLeased = (work, watch) => Effect.flatMap(Effect.forkChild(Effect.updateService(work, HeldPlugins, (held) => [...held, ...holdsOf(lease)])), (fiber) => {
    Deferred.doneUnsafe(child, Exit.succeed(fiber))
    // If the lease ended first, the finalizers of `work` would find a closed provider (BEH-BR-084).
    const end = Effect.andThen(Fiber.interrupt(fiber), Effect.sync(() => release(lease)))
    return Effect.onExit(restore(watch(fiber)), (watched) => Exit.isSuccess(watched) ? end : Effect.andThen(end, Effect.flatMap(Fiber.await(fiber), diedOf))).pipe(
      Effect.flatMap((watched) => Effect.map(Fiber.await(fiber), (exit) => ({ watched, end: endOf(lease, exit) }))))
  })
  return Effect.ensuring(use(run), Effect.sync(() => giveUp(reserved)))
}))

/** Runs `work` under its lease, for `timeout` at most and not beyond the caller's deadline. A timeout names `first`, and `tell` hears of it. */
export const runWithin = <A, E, R>(run: RunLeased, work: Effect.Effect<A, E, R>, { first, tell = Effect.void, timeout }: {
  readonly timeout: Duration.Input | undefined
  /** What the call asked for first. */
  readonly first?: Leased | undefined
  readonly tell?: Effect.Effect<void>
}): Effect.Effect<A, E | LeaseRevoked | LeaseTimeout, R> => Effect.gen(function* () {
  const limit = timeout === undefined ? undefined : yield* withinDeadline(yield* Annotation.current, timeout)
  const expired = (millis: number, own?: Cause.Cause<E>) => Effect.andThen(tell,
    Effect.failCause<E | LeaseTimeout>(own ?? Cause.fail(new LeaseTimeout({ ...(first && { of: first }), timeout: millis }))))
  if (limit === "past") {
    // Ends the lease, as any other that expires, before that is told.
    yield* run(Effect.void, () => Effect.void)
    return yield* expired(0)
  }
  const { end, watched: inTime } = yield* run(work, (child) =>
    limit === undefined ? Effect.as(Fiber.await(child), true) : Effect.map(Effect.timeoutOption(Fiber.await(child), limit), Option.isSome))
  if (limit !== undefined && !inTime) return yield* expired(limit, end.state === "ended" ? ownFailure(end.exit) : undefined)
  if (end.state === "taken back") return yield* new LeaseRevoked({ of: end.of })
  return yield* isRun(`a use of ${first ? `${first.kind} ${first.id}` : "no service"}`)(yield* end.exit)
})

/** What a call for services was granted. */
interface Admitted extends Pick<Lease, "on"> {
  /** The first service it asked for, by id. */
  readonly first: string | undefined
  /** For as long as `scope` is open. Each service is delivered once, whatever number of keys ask for it. */
  readonly taking: (route: Route, scope: Scope.Scope) => Effect.Effect<Get, ResolutionRefused>
  readonly span: { readonly attributes: Record<string, unknown> }
}
/** What there is of a service for whoever asks for it. */
type Found =
  | { readonly state: "usable" | "other key"; readonly provider: Provider }
  | { readonly state: "other version"; readonly error: ServiceUnavailable }
  | { readonly state: "absent" }
/** Who provides it, as far as one is told that it is there. Under another key object it is: only a use says what is wrong with it (BEH-BR-130, 134). */
const providerIn = (found: Found): Provider | undefined => {
  switch (found.state) {
    case "usable": case "other key": return found.provider
    case "other version": case "absent": return undefined
  }
}
const idsOf = (keys: Plugin.Keys): ReadonlyArray<string> => [...new Set(keys.map(({ key }) => key))].sort()
/** `delivery` puts a service in the form that whoever gets it is to have. */
export const makeLeases = (
  registry: Registry, link: HostLink, begin: () => () => void, timedOut: (serviceId: string, plugin: PluginId | undefined) => Effect.Effect<void>
): ((realm: Realm, delivery: Delivery) => Leases) => (realm, delivery) => {
  const ofRealm = realm.id === DEFAULT ? {} : { realm: realm.id }
  /** A service may be asked for with several of `keys`, each with a range of its own. */
  const find = (serviceId: string, keys: Plugin.Keys): Found => {
    const provider = resolve(registry, realm, serviceId)
    if (provider === undefined) return { state: "absent" }
    const fit = delivery.fitOf(keys.filter(({ key }) => key === serviceId), provider)
    switch (fit.state) {
      case "fits": return { state: "usable", provider }
      case "other key": return { state: "other key", provider }
      case "other version": return { state: "other version", error: new ServiceUnavailable({ serviceId, ...ofRealm, provider: versionsOf(fit.required, provider) }) }
    }
  }
  /** All or none, so two calls cannot each hold what the other waits for: the lease is taken in the same step. Ascending ids fix which missing one is named. */
  const admit = (keys: Plugin.Keys): Admitted | Effect.Effect<never, LeaseError> => {
    const ids = idsOf(keys), providers = new Map<string, Provider>()
    const on = new Map<Activation, { readonly plugin: PluginId; readonly of: Leased }>()
    // No provider is to blame: a closing host grants no lease.
    if (isClosing(registry)) return Effect.fail(new HostClosed())
    for (const serviceId of ids) {
      const found = find(serviceId, keys)
      switch (found.state) {
        case "absent": return Effect.fail(new ServiceUnavailable({ serviceId, ...ofRealm, ...only("provider", absenteeOf(registry, realm, serviceId)) }))
        case "other key": return Effect.fail(new KeyMismatch({ serviceId }))
        case "other version": return Effect.fail(found.error)
        case "usable": break
      }
      const { provider } = found
      providers.set(serviceId, provider)
      if (provider.owner === "base") continue
      const { registration, running } = provider.owner
      if (!on.has(running)) on.set(running, { of: { kind: "service", id: serviceId }, plugin: nameOf(registration) })
    }
    const taking: Admitted["taking"] = (route, scope) => Effect.map(
      Effect.forEach(ids, (id) => {
        const key = present(keys.find(({ key }) => key === id), "a key that was asked for")
        return Effect.map(delivery.deliver(key, present(providers.get(id), `the provider of ${id}`), route, scope), (service) => Context.make(key, service))
      }), (given) => { const services = Context.mergeAll(...given); return (key) => Context.getUnsafe(services, key) })
    return { on, first: ids[0], span: { attributes: { services: ids, plugins: Array.from(on.values(), ({ plugin }) => plugin.id) } }, taking }
  }

  /** Who provides each of `keys`, when all of them are there. A closing host gives nothing. */
  const providersOf = (keys: Plugin.Keys): ReadonlyArray<Provider> | undefined => {
    if (isClosing(registry)) return undefined
    const all = idsOf(keys).map((id) => providerIn(find(id, keys)))
    return all.every((provider) => provider !== undefined) ? all : undefined
  }
  return {
    available: (keys) => providersOf(keys) !== undefined,
    misfit: (key) => {
      const found = find(key.key, [key])
      return found.state === "other version" ? Option.some(found.error) : Option.none()
    },
    isThere: (key) => Effect.suspend(() => {
      const [provider] = providersOf([key]) ?? []
      return provider ? delivery.wouldDeliver(key, provider) : Effect.succeed(false)
    }),
    leaving: (keys) => {
      const providers = providersOf(keys)
      return providers ? Effect.raceAllFirst([Effect.never, ...providers.flatMap(({ owner }) => owner === "base" ? [] : [Deferred.await(owner.leaving)])]) : Effect.void
    },
    // The callback runs in a child, so that the host can end it without interrupting its caller.
    useAll: <A, E, R>(route: Route, keys: Plugin.Keys, run: (taking: Effect.Effect<Get, ResolutionRefused>) => Effect.Effect<A, E, R>, { timeout }: UseOptions = {}) =>
      leasing((): Leasing<A, E | UseError, R> | Effect.Effect<never, LeaseError> => {
        const admitted = admit(keys)
        if (Effect.isEffect(admitted)) return admitted
        const { first, on, span, taking } = admitted, scope = Scope.makeUnsafe(), lent: Array<unknown> = []
        const given = Effect.map(taking(route, scope), (get): Get => (key) => { const service = get(key); lent.push(service); return service })
        // What the application or the host itself provides does not go away.
        const ran = Effect.suspend(() => on.size === 0 ? run(given) : Effect.tap(run(given), toldIfKept(`a use of ${first ?? "a service"}`, lent)))
        const work = Effect.ensuring(ran, Scope.close(scope, Exit.void)).pipe(Effect.provideService(HostLink.reference, Option.some(link)))
        return { on, over: begin(), use: (runLeased) => runWithin(runLeased, work, {
          timeout, first: first === undefined ? undefined : { kind: "service", id: first },
          tell: Effect.suspend(() => first === undefined ? Effect.void : timedOut(first, Array.from(on.values()).find(({ of }) => of.id === first)?.plugin))
        }).pipe(Effect.withSpan("bridger.lease", span, { captureStackTrace: false })) }
      }),
    lease: (keys) => Effect.flatMap(leased((): Pick<Lease, "on" | "over"> & { readonly value: Admitted } | Effect.Effect<never, LeaseError> => {
      const admitted = admit(keys)
      return Effect.isEffect(admitted) ? admitted : { on: admitted.on, over: begin(), value: admitted }
    }), ({ span, taking }) => Effect.andThen(Effect.makeSpanScoped("bridger.lease", span), Effect.flatMap(Effect.scope, (scope) => taking("lease", scope))))
  }
}
