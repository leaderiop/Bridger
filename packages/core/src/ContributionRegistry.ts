// Values that many plugins add to one place, each for as long as a scope of its own lasts (references/core behaviour 19).
import { type Context, type Duration, Effect, Option, type Scope, Stream } from "effect"
import { isLocal, mismatchOf, rangeProblem, referenceProblem, satisfies, type Contract, type ContractClaim, type ContractRange, type ContractVersion } from "./Contract.js"
import { AccessDenied, ContributionUnavailable, DuplicateContribution, IncompatibleContract, type Leased, type LeaseRevoked, type LeaseTimeout } from "./Errors.js"
import { checkLimits, limitOf } from "./internal/duration.js"
import { makeLatest, makeNotices, type Numbered } from "./internal/feeds.js"
import { endWithin, leased, leasing, runWithin, takeBack, type Leasing, type UseOptions } from "./Lease.js"
import { ActivePlugin, isOver, nameOf, type Held, type Lease, type LeasedOn, type Owner, type Registration } from "./Registration.js"
import type { PluginId } from "./Snapshot.js"

export interface RegistryEntry<A> {
  readonly id: string
  readonly priority: number
  readonly value: A
  /** The plugin that added it, to show and not to trust; absent when the application did. */
  readonly owner?: PluginId
  /** What `add` said that it implements; only where the registry has a contract. */
  readonly version?: ContractVersion
  readonly methods?: ReadonlyArray<string>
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
/** For a registry with a contract. */
export interface ImplementationOptions<A> extends AddOptions {
  /**
   * What the value has of the contract, as `provides` of a definition says it: the contributor's own copy of the contract, or
   * `Contract.at(copy, "2.1.0", { methods })` for one that speaks an earlier version.
   */
  readonly implements: ContractClaim<unknown, A>
}
/** What can be seen and used of a registry. */
export interface RegistryReader<A> {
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
  /** Keeps the contribution until the scope closes, for what does not fit in one callback. When it has to go and `drainTimeout` has passed, the fiber that called this is interrupted. */
  readonly acquire: (id: string) => Effect.Effect<A, ContributionUnavailable, Scope.Scope>
}
/**
 * An extension point. It knows nothing of what is added to it, and belongs to no plugin: make one for the application, and give it
 * to plugins as a base service.
 *
 * It undoes what goes through it and nothing else: a plugin that changes a shared object in place has to change it back itself.
 */
export interface Registry<A> extends RegistryReader<A> {
  readonly name: string
  /**
   * Adds `value` until the scope closes. Then it is out of sight at once, and gone when no callback uses it any more; only then is
   * its id free again. As a finalizer of the scope, that comes before what was acquired there earlier is released.
   */
  readonly add: (id: string, value: A, options?: AddOptions) => Effect.Effect<void, DuplicateContribution, Scope.Scope>
  /** From now on, for whoever keeps up: a gap in `seq` shows what was lost. No audit trail. Ends with the scope of the registry. */
  readonly revocations: Stream.Stream<HoldRevoked>
}
/** A registry of implementations of one contract, which `make` gives for `ContractOptions`. */
export interface ContractRegistry<A> extends Omit<Registry<A>, "add"> {
  readonly contract: Contract<unknown, A>
  /**
   * As `add` of any registry, but fails with `IncompatibleContract` unless `implements` fits the contract and the range of the
   * registry. That is taken on trust: nobody looks at the value. A claim that contradicts itself, such as a version above that of its copy, is a defect.
   */
  readonly add: (id: string, value: A, options: ImplementationOptions<A>) => Effect.Effect<void, DuplicateContribution | IncompatibleContract, Scope.Scope>
  /** As if there were only the contributions of a version in that range. `revision` still counts all. */
  readonly within: (range: ContractRange) => Effect.Effect<RegistryReader<A>>
}
export interface RegistryOptions {
  /** For notices, log lines and `Host.inspect`. Default "registry". */
  readonly name?: string
  /** How long a contribution that has to go waits for the callbacks that use it. Then they are interrupted, which undoes nothing that they did elsewhere. Default 30 seconds. */
  readonly drainTimeout?: Duration.Input | "forever"
  /** How long it then waits for their finalizers. After that it goes all the same. Default 30 seconds. */
  readonly revokeTimeout?: Duration.Input | "forever"
}
/** For a registry of implementations of one contract. */
export interface ContractOptions<Self, Shape> extends RegistryOptions {
  readonly contract: Contract<Self, Shape>
  /** Default: the version of `contract`, or a later one of its major. */
  readonly range?: ContractRange
  /** With a proposal contract: what a plugin that contributes must not have asked for, on top of every local contract, such as the database. It is refused by what it, or a plugin that mounts it, declares; nobody can see what its code reaches otherwise. */
  readonly withheld?: ReadonlyArray<Context.Key<unknown, unknown>>
}

const contributionOf = (id: string): Leased => ({ kind: "contribution", id })
interface Contribution<A> extends Held {
  readonly entry: RegistryEntry<A>
  /** Whose run added it. None for one of the application. */
  readonly plugin: Owner | undefined
  /** "leaving": its scope is closing, and its id still taken. */
  state: "listed" | "leaving"
}
/** Whether callers find it: not once its plugin has begun to stop, which can be undone. */
const isThere = ({ plugin, state }: Contribution<unknown>) => state === "listed" && !(plugin && isOver(plugin))
/** Whoever uses an entry holds its plugin too, as a caller of `Host.use` does: so the limits of a stop, and its undoing, count for both. */
const holding = (all: ReadonlyArray<Contribution<unknown>>): Lease["on"] => new Map(all.flatMap((x): ReadonlyArray<readonly [Held, LeasedOn]> => {
  const of = contributionOf(x.entry.id)
  return x.plugin ? [[x, { of }], [x.plugin.running, { of, plugin: nameOf(x.plugin.registration) }]] : [[x, { of }]]
}))
const inOrder = (a: RegistryEntry<unknown>, b: RegistryEntry<unknown>) => a.priority - b.priority || (a.id < b.id ? -1 : 1)

/** The keys for which a plugin may not contribute proposals: its own, and those of the plugins that it is a part of. */
const forbidden = ({ def, parent }: Registration, withheld: ReadonlySet<string>): ReadonlyArray<string> => [
  ...[...def.requires, ...def.optional ?? []].filter((key) => isLocal(key) || withheld.has(key.key)).map(({ key }) => key), ...(parent ? forbidden(parent.registration, withheld) : [])
]

/** Lives as long as the scope. What was added stays until its own scope closes. */
export function make<Self, Shape>(options: ContractOptions<Self, Shape>): Effect.Effect<ContractRegistry<Shape>, never, Scope.Scope>
export function make<A>(options?: RegistryOptions): Effect.Effect<Registry<A>, never, Scope.Scope>
export function make<A>({ contract, drainTimeout = "30 seconds", name = "registry", range, revokeTimeout = "30 seconds", withheld }: RegistryOptions & Partial<ContractOptions<unknown, A>> = {}): Effect.Effect<Registry<A> | ContractRegistry<A>, never, Scope.Scope> { return Effect.gen(function* () {
  checkLimits(`registry ${name}`, { drainTimeout, revokeTimeout })
  const contributions = new Map<string, Contribution<A>>()
  const views = yield* makeLatest<RegistryView<A>>({ revision: 0, entries: [] }), notices = yield* makeNotices<Omit<HoldRevoked, keyof Numbered>>()
  yield* Effect.addFinalizer(() => Effect.andThen(views.end, notices.end))

  const there = (id: string) => {
    const found = contributions.get(id)
    return found && isThere(found) ? found : undefined
  }
  const allThere = () => Array.from(contributions.values()).filter(isThere)
  let latest: RegistryView<A> = { revision: 0, entries: [] }
  /** The view as it is now: a plugin that begins or ceases to stop changes it at once, and tells the registry only then. */
  const upToDate = () => {
    const entries = allThere().map(({ entry }) => entry).sort(inOrder)
    if (entries.length !== latest.entries.length || entries.some((entry, i) => entry !== latest.entries[i])) latest = { revision: latest.revision + 1, entries }
    return latest
  }
  const refresh = Effect.suspend(() => views.set(upToDate()))
  const withdraw = (contribution: Contribution<A>) => Effect.gen(function* () {
    const { entry: { id, owner } } = contribution
    contribution.state = "leaving"
    yield* refresh
    const { revoked, stuck } = (yield* endWithin(contribution, limitOf(drainTimeout))) ? { revoked: 0, stuck: 0 } : yield* takeBack(contribution, limitOf(revokeTimeout))
    if (revoked > 0) {
      yield* Effect.logWarning(`Bridger: registry ${name}: removing ${id} interrupted ${revoked} that used it${stuck > 0 ? `, of which ${stuck} still run` : ""}`)
      yield* notices.tell({ registry: name, id, ...(owner && { owner }), holders: revoked, stuck })
    }
    contributions.delete(id)
  })

  /** As if there were only those that `isIn` lets through. */
  const reading = (isIn: (entry: RegistryEntry<A>) => boolean): RegistryReader<A> => {
    const found = (id: string) => {
      const contribution = there(id)
      return contribution && isIn(contribution.entry) ? contribution : undefined
    }
    const only = ({ entries, revision }: RegistryView<A>): RegistryView<A> => ({ revision, entries: entries.filter(isIn) })
    return {
      get: (id) => Effect.sync(() => Option.map(Option.fromUndefinedOr(found(id)), ({ entry }) => entry.value)),
      view: Effect.sync(() => only(upToDate())),
      changes: Stream.map(views.changes, only),
      use: <B, E, R>(id: string, run: (value: A) => Effect.Effect<B, E, R>, { timeout }: UseOptions = {}) => leasing((): Leasing<B, E | ContributionUnavailable | LeaseRevoked | LeaseTimeout, R> | Effect.Effect<never, ContributionUnavailable> => {
        const contribution = found(id)
        if (!contribution) return Effect.fail(new ContributionUnavailable({ id }))
        const on = holding([contribution])
        return { on, use: (runLeased) => runWithin(runLeased, on, Effect.suspend(() => run(contribution.entry.value)), { timeout, first: contributionOf(id) }) }
      }),
      useAll: (run, { timeout } = {}) => leasing(() => {
        const view = only(upToDate()), on = holding(allThere().filter(({ entry }) => isIn(entry)))
        return { on, use: (runLeased) => runWithin(runLeased, on, Effect.suspend(() => run(view)), { timeout }) }
      }),
      acquire: (id) => leased(() => {
        const contribution = found(id)
        return contribution ? { on: holding([contribution]), value: contribution.entry.value } : Effect.fail(new ContributionUnavailable({ id }))
      })
    }
  }

  /** `claimed` says what the contribution of that plugin, or of the application, implements, or refuses it. */
  const put = <E>(id: string, value: A, { priority = 0 }: AddOptions, claimed: (plugin: Owner | undefined) => Effect.Effect<Pick<RegistryEntry<A>, "version" | "methods">, E>) => Effect.uninterruptible(Effect.gen(function* () {
    if (!Number.isFinite(priority)) throw new Error(`registry ${name}: the priority of ${id} must be a finite number`)
    const plugin = Option.getOrUndefined(yield* ActivePlugin), owner = plugin && nameOf(plugin.registration), implemented = yield* claimed(plugin)
    if (contributions.has(id)) return yield* Effect.fail(new DuplicateContribution({ id }))
    const contribution: Contribution<A> = { entry: { id, priority, value, ...(owner && { owner }), ...implemented }, plugin, state: "listed", leases: new Set() }
    const listed = { registry: name, id, refresh }
    contributions.set(id, contribution)
    plugin?.running.contributions.add(listed)
    yield* refresh
    yield* Effect.addFinalizer(() => Effect.andThen(withdraw(contribution), Effect.sync(() => { plugin?.running.contributions.delete(listed) })))
  }))
  const registry: Registry<A> = { name, ...reading(() => true), revocations: notices.stream, add: (id, value, options = {}) => put(id, value, options, () => {
    // A type that is wider than `AddOptions` lets it through, and whoever claims something expects a check.
    if ("implements" in options) throw new Error(`registry ${name}: it has no contract that ${id} could implement`)
    return Effect.succeed({})
  }) }
  if (!contract) {
    if (range !== undefined || withheld) throw new Error(`registry ${name}: it has no contract, so no range and nothing to withhold`)
    return registry
  }

  // ---- implementations of a contract
  const accepts = range ?? `^${contract.version}`, isForProposals = contract.descriptor.proposal === true, kept = new Set(withheld?.map(({ key }) => key))
  const checkRange = (range: ContractRange) => {
    const problem = contract.invalid ?? rangeProblem(contract, range)
    if (problem !== undefined) throw new Error(`registry ${name}: ${problem}`)
  }
  checkRange(accepts)
  if (withheld && !isForProposals) throw new Error(`registry ${name}: withheld is only for a proposal contract`)
  /** Untyped code may leave the claim out. */
  const fitting = (id: string, claim: ContractClaim<unknown, A> | undefined) => (plugin: Owner | undefined) => Effect.suspend(() => {
    const barred = plugin && isForProposals ? [...new Set(forbidden(plugin.registration, kept))] : []
    if (barred.length > 0) return Effect.die(new AccessDenied({ kind: "contribute", subject: `${name}/${id}`, reason: `whoever proposes must not declare ${barred.join(", ")}` }))
    const problem = claim && referenceProblem(claim, "provides")
    if (problem !== undefined) throw new Error(`registry ${name}: what ${id} implements: ${problem}`)
    // One of another service says nothing of this one.
    const claimed = claim?.key === contract.key ? claim.descriptor : undefined, mismatch = mismatchOf({ range: accepts, contract: contract.descriptor }, claimed)
    return mismatch ? Effect.fail(new IncompatibleContract({ serviceId: contract.key, dependent: { registry: name }, provider: plugin ? nameOf(plugin.registration) : "application", required: accepts, ...mismatch }))
      : Effect.succeed({ ...(claimed && { version: claimed.version, methods: claimed.methods }) })
  })
  const implementing: ContractRegistry<A> = {
    ...registry, contract,
    add: (id, value, options) => put(id, value, options, fitting(id, options?.implements)),
    within: (range) => Effect.sync(() => {
      checkRange(range)
      return reading(({ version }) => version !== undefined && satisfies(version, range))
    })
  }
  return implementing
}) }
