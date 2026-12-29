// Values that many plugins add to one place, each for as long as a scope of its own lasts (references/core behaviour 19).
import { Duration, Effect, Option, type Scope, type Stream } from "effect"
import { ContributionUnavailable, DuplicateContribution, type LeaseRevoked, type LeaseTimeout } from "./Errors.js"
import { isPositiveFinite, limitOf } from "./internal/duration.js"
import { makeLatest, makeNotices, type Numbered } from "./internal/feeds.js"
import { leasing, runWithin, takeBack, type Leasing, type UseOptions } from "./Lease.js"
import { ActivePlugin, nameOf, type Held } from "./Registration.js"
import type { PluginId } from "./Snapshot.js"

export interface RegistryEntry<A> {
  readonly id: string
  readonly priority: number
  readonly value: A
  /** The plugin that added it, to show and not to trust; absent when the application did. */
  readonly owner?: PluginId
}
export interface RegistryView<A> {
  /** 0 when nothing was ever added; one more for each entry that comes or goes. */
  readonly revision: number
  /** The lowest `priority` first, and by `id` within one. */
  readonly entries: ReadonlyArray<RegistryEntry<A>>
}
/** The registry took a contribution back from callbacks that still used it when `drainTimeout` had passed. */
export interface HoldRevoked extends Numbered {
  /** `RegistryOptions.name`. */
  readonly registry: string
  readonly id: string
  readonly owner?: PluginId
  /** How many callbacks were interrupted. */
  readonly holders: number
  /** Those of them that had not ended when `revokeTimeout` had passed. */
  readonly stuck: number
}
export interface AddOptions {
  /** The lower comes first. Default 0. */
  readonly priority?: number
}
/**
 * An extension point. It knows nothing of what is added to it, and belongs to no plugin: make one for the application, and give it
 * to plugins as a base service.
 *
 * It undoes what goes through it and nothing else: a plugin that changes a shared object in place has to change it back itself.
 */
export interface Registry<A> {
  /**
   * Adds `value` until the scope closes. Then it is out of sight at once, and gone when no callback uses it any more; only then is
   * its id free again. As a finalizer of the scope, that comes before what was acquired there earlier is released.
   */
  readonly add: (id: string, value: A, options?: AddOptions) => Effect.Effect<void, DuplicateContribution, Scope.Scope>
  /** Only a look: whatever the value needs may be closed the moment after. `use` keeps it open. */
  readonly get: (id: string) => Effect.Effect<Option.Option<A>>
  /** Only a look, as `get`. */
  readonly view: Effect.Effect<RegistryView<A>>
  /** The current view, then each newer one. Not a log: one who is slow skips views. Ends with the scope of the registry. */
  readonly changes: Stream.Stream<RegistryView<A>>
  /**
   * Runs `run` in a child, and keeps the contribution until that has ended. When it has to go and `drainTimeout` has passed, the child
   * is interrupted, and the call fails with `LeaseRevoked`. A callback that itself waits for the contribution to go, such as one that
   * stops its plugin, is ended that way: with `drainTimeout: "forever"`, never.
   */
  readonly use: <B, E, R>(id: string, run: (value: A) => Effect.Effect<B, E, R>, options?: UseOptions) => Effect.Effect<B, E | ContributionUnavailable | LeaseRevoked | LeaseTimeout, R>
  /** As `use`, with all there is now. */
  readonly useAll: <B, E, R>(run: (view: RegistryView<A>) => Effect.Effect<B, E, R>, options?: UseOptions) => Effect.Effect<B, E | LeaseRevoked | LeaseTimeout, R>
  /** From now on, for whoever keeps up: a gap in `seq` shows what was lost. No audit trail. Ends with the scope of the registry. */
  readonly revocations: Stream.Stream<HoldRevoked>
}
export interface RegistryOptions {
  /** For notices, log lines and `Host.inspect`. Default "registry". */
  readonly name?: string
  /** How long a contribution that has to go waits for the callbacks that use it. Then they are interrupted, which undoes nothing that they did elsewhere. Default 30 seconds. */
  readonly drainTimeout?: Duration.Input | "forever"
  /** How long it then waits for their finalizers. After that it goes all the same. Default 30 seconds. */
  readonly revokeTimeout?: Duration.Input | "forever"
}

interface Contribution<A> extends Held {
  readonly entry: RegistryEntry<A>
  /** "leaving": out of sight, while its id is still taken. */
  state: "there" | "leaving"
}
const inOrder = (a: RegistryEntry<unknown>, b: RegistryEntry<unknown>) => a.priority - b.priority || (a.id < b.id ? -1 : 1)

/** Lives as long as the scope. What was added stays until its own scope closes. */
export const make = <A>({ drainTimeout = "30 seconds", name = "registry", revokeTimeout = "30 seconds" }: RegistryOptions = {}): Effect.Effect<Registry<A>, never, Scope.Scope> => Effect.gen(function* () {
  for (const [option, limit] of Object.entries({ drainTimeout, revokeTimeout }))
    if (limit !== "forever" && !isPositiveFinite(limit)) throw new Error(`registry ${name}: ${option} must be a positive finite duration or "forever"`)
  const contributions = new Map<string, Contribution<A>>()
  const views = yield* makeLatest<RegistryView<A>>({ revision: 0, entries: [] }), notices = yield* makeNotices<Omit<HoldRevoked, keyof Numbered>>()
  yield* Effect.addFinalizer(() => Effect.andThen(views.end, notices.end))

  const there = (id: string) => {
    const found = contributions.get(id)
    return found?.state === "there" ? found : undefined
  }
  const allThere = () => Array.from(contributions.values()).filter(({ state }) => state === "there")
  const show = Effect.suspend(() => views.set({ revision: views.get().revision + 1, entries: allThere().map(({ entry }) => entry).sort(inOrder) }))
  const withdraw = (contribution: Contribution<A>) => Effect.gen(function* () {
    const { entry: { id, owner } } = contribution
    contribution.state = "leaving"
    yield* show
    const { revoked, stuck } = yield* takeBack(contribution, { after: limitOf(drainTimeout), within: limitOf(revokeTimeout) })
    if (revoked > 0) {
      yield* Effect.logWarning(`Bridger: registry ${name}: removing ${id} interrupted ${revoked} that used it${stuck > 0 ? `, of which ${stuck} still run` : ""}`)
      yield* notices.tell({ registry: name, id, ...(owner && { owner }), holders: revoked, stuck })
    }
    contributions.delete(id)
  })

  return {
    add: (id, value, { priority = 0 } = {}) => Effect.uninterruptible(Effect.gen(function* () {
      if (!Number.isFinite(priority)) throw new Error(`registry ${name}: the priority of ${id} must be a finite number`)
      const plugin = Option.getOrUndefined(yield* ActivePlugin)
      if (contributions.has(id)) return yield* Effect.fail(new DuplicateContribution({ id }))
      const contribution: Contribution<A> = { entry: { id, priority, value, ...(plugin && { owner: nameOf(plugin.registration) }) }, state: "there", leases: new Set() }
      const listed = { registry: name, id }
      contributions.set(id, contribution)
      plugin?.running.contributions.add(listed)
      yield* show
      yield* Effect.addFinalizer(() => Effect.andThen(withdraw(contribution), Effect.sync(() => { plugin?.running.contributions.delete(listed) })))
    })),
    get: (id) => Effect.sync(() => Option.map(Option.fromUndefinedOr(there(id)), ({ entry }) => entry.value)),
    view: Effect.sync(views.get),
    changes: views.changes,
    use: <B, E, R>(id: string, run: (value: A) => Effect.Effect<B, E, R>, { timeout }: UseOptions = {}) => leasing((): Leasing<B, E | ContributionUnavailable | LeaseRevoked | LeaseTimeout, R> | Effect.Effect<never, ContributionUnavailable> => {
      const contribution = there(id)
      if (!contribution) return Effect.fail(new ContributionUnavailable({ id }))
      return { on: new Map([[contribution, { serviceId: id }]]), use: (leased) => runWithin(leased, Effect.suspend(() => run(contribution.entry.value)), { timeout, first: id, named: (id) => ({ id }) }) }
    }),
    useAll: (run, { timeout } = {}) => leasing(() => {
      const view = views.get()
      return { on: new Map(allThere().map((x) => [x, { serviceId: x.entry.id }])), use: (leased) => runWithin(leased, Effect.suspend(() => run(view)), { timeout, named: (id) => ({ id }) }) }
    }),
    revocations: notices.stream
  }
})
