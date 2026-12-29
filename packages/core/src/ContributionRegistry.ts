// Values that many plugins add to one place, each for as long as a scope of its own lasts (references/core behaviour 19).
import { type Context, type Duration, Effect, Option, type Scope, Stream } from "effect"
import { AccessPolicy, permitted } from "./AccessPolicy.js"
import { isLocal, mismatchOf, rangeProblem, referenceProblem, satisfies, undeclared, type Contract, type ContractClaim, type ContractRange, type ContractVersion, type Mismatch } from "./Contract.js"
import { AccessDenied, ContributionUnavailable, DuplicateContribution, IncompatibleContract, type Leased, type LeaseRevoked, type LeaseTimeout } from "./Errors.js"
import { contributors } from "./internal/contributors.js"
import { checkLimits, limitOf } from "./internal/duration.js"
import { withNames, checkNames, type Names } from "./internal/options.js"
import { makeLatest, makeNotices, type Numbered } from "./internal/feeds.js"
import { endWithin, leased, leasing, runWithin, takeBack, type Leasing, type UseOptions } from "./Lease.js"
import { callingOwner } from "./Principal.js"
import { ActivePlugin, isOver, nameOf, type Held, type Lease, type LeasedOn, type Owner, type Registration } from "./Registration.js"
import type { PluginId } from "./Snapshot.js"

export interface RegistryEntry<A> {
  readonly id: string
  readonly priority: number
  readonly value: A
  /** The plugin that added it, to show and not to trust; absent when the application did. */
  readonly owner?: PluginId
}
/** An entry of a registry with a contract. */
export interface ImplementationEntry<A> extends RegistryEntry<A> {
  /** What `add` said that it implements. */
  readonly version: ContractVersion
  readonly methods: ReadonlyArray<string>
}
export interface RegistryView<A, Entry extends RegistryEntry<A> = RegistryEntry<A>> {
  /** 0 when nothing was ever added; one more for each change of what is there, however many entries come or go with it. */
  readonly revision: number
  /** The lowest `priority` first, and by `id` within one. */
  readonly entries: ReadonlyArray<Entry>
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
export interface RegistryReader<A, Entry extends RegistryEntry<A> = RegistryEntry<A>> {
  /** Only a look: whatever the value needs may be closed the moment after. `use` keeps it open. */
  readonly get: (id: string) => Effect.Effect<Option.Option<A>>
  /** Only a look, as `get`. */
  readonly view: Effect.Effect<RegistryView<A, Entry>>
  /** The current view, then each newer one. Not a log: one who is slow skips views. Ends with the scope of the registry. */
  readonly changes: Stream.Stream<RegistryView<A, Entry>>
  /**
   * Runs `run` in a child, and keeps the contribution until that has ended. When it has to go and `drainTimeout` has passed, the child
   * is interrupted, and the call fails with `LeaseRevoked`. A callback that stops the plugin of the contribution
   * is refused at once with `WouldDeadlock`. One that closes the scope of the contribution itself is ended by that limit: with
   * `drainTimeout: "forever"`, never.
   */
  readonly use: <B, E, R>(id: string, run: (value: A) => Effect.Effect<B, E, R>, options?: UseOptions) => Effect.Effect<B, E | ContributionUnavailable | LeaseRevoked | LeaseTimeout, R>
  /** As `use`, with all there is now. */
  readonly useAll: <B, E, R>(run: (view: RegistryView<A, Entry>) => Effect.Effect<B, E, R>, options?: UseOptions) => Effect.Effect<B, E | LeaseRevoked | LeaseTimeout, R>
  /** Keeps the contribution until the scope closes, for what does not fit in one callback. When it has to go and `drainTimeout` has passed, the fiber that called this is interrupted. */
  readonly acquire: (id: string) => Effect.Effect<A, ContributionUnavailable, Scope.Scope>
}
interface RegistryFeed {
  readonly name: string
  /** From now on, for whoever keeps up: a gap in `seq` shows what was lost. No audit trail. Ends with the scope of the registry. */
  readonly revocations: Stream.Stream<HoldRevoked>
}
/**
 * An extension point. It knows nothing of what is added to it, and belongs to no plugin: make one for the application, and give it
 * to plugins as a base service.
 *
 * It undoes what goes through it and nothing else: a plugin that changes a shared object in place has to change it back itself.
 */
export interface Registry<A> extends RegistryReader<A>, RegistryFeed {
  /**
   * Adds `value` until the scope closes. Then it is out of sight at once, and gone when no callback uses it any more; only then is
   * its id free again. As a finalizer of the scope, that comes before what was acquired there earlier is released.
   */
  readonly add: (id: string, value: A, options?: AddOptions) => Effect.Effect<void, DuplicateContribution, Scope.Scope>
}
/** A registry of implementations of one contract, which `make` gives for `ContractOptions`. */
export interface ContractRegistry<A> extends RegistryReader<A, ImplementationEntry<A>>, RegistryFeed {
  readonly contract: Contract<unknown, A>
  /**
   * As `add` of any registry, but fails with `IncompatibleContract` unless `implements` fits the contract and the range of the
   * registry. That is taken on trust: nobody looks at the value. A claim that contradicts itself, such as a version above that of its copy, is a defect.
   */
  readonly add: (id: string, value: A, options: ImplementationOptions<A>) => Effect.Effect<void, DuplicateContribution | IncompatibleContract, Scope.Scope>
  /** As if there were only the contributions of a version in that range. `revision` still counts all. */
  readonly within: (range: ContractRange) => Effect.Effect<RegistryReader<A, ImplementationEntry<A>>>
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
const ADD: Names<ImplementationOptions<unknown>> = { priority: true, implements: true }
const REGISTRY: Names<ContractOptions<unknown, unknown>> = { name: true, drainTimeout: true, revokeTimeout: true, contract: true, range: true, withheld: true }
interface Contribution<Entry> extends Held {
  readonly entry: Entry
  /** Whose run added it. None for one of the application. */
  readonly plugin: Owner | undefined
  /** "leaving": its scope is closing, and its id still taken. */
  state: "listed" | "leaving"
}
/** Whether callers find it: not once its plugin has begun to stop, which can be undone. */
const isThere = ({ plugin, state }: Contribution<RegistryEntry<unknown>>) => state === "listed" && !(plugin && isOver(plugin))
/** Whoever uses an entry holds its plugin too, as a caller of `Host.use` does: so the limits of a stop, and its undoing, count for both. */
const holding = (all: ReadonlyArray<Contribution<RegistryEntry<unknown>>>): Lease["on"] => new Map(all.flatMap((x): ReadonlyArray<readonly [Held, LeasedOn]> => {
  const of = contributionOf(x.entry.id)
  return x.plugin ? [[x, { of }], [x.plugin.running, { of, plugin: nameOf(x.plugin.registration) }]] : [[x, { of }]]
}))
const inOrder = (a: RegistryEntry<unknown>, b: RegistryEntry<unknown>) => a.priority - b.priority || (a.id < b.id ? -1 : 1)

/** The keys for which a plugin may not contribute proposals: its own, and those of the plugins that it is a part of. */
const forbidden = ({ def, parent }: Registration, withheld: ReadonlySet<string>): ReadonlyArray<string> => [
  ...[...def.requires, ...def.optional ?? []].filter((key) => isLocal(key) || withheld.has(key.key)).map(({ key }) => key), ...(parent ? forbidden(parent.registration, withheld) : [])
]

/** What a registry is, whatever its entries say of themselves. */
const opened = <A, Entry extends RegistryEntry<A>>({ drainTimeout = "30 seconds", name = "registry", revokeTimeout = "30 seconds" }: RegistryOptions) => Effect.gen(function* () {
  checkLimits(`registry ${name}`, { drainTimeout, revokeTimeout })
  const policy = Option.getOrUndefined(yield* Effect.serviceOption(AccessPolicy)), contributions = new Map<string, Contribution<Entry>>()
  const views = yield* makeLatest<RegistryView<A, Entry>>({ revision: 0, entries: [] }), notices = yield* makeNotices<Omit<HoldRevoked, keyof Numbered>>()
  yield* Effect.addFinalizer(() => Effect.andThen(views.end, notices.end))

  const there = (id: string) => {
    const found = contributions.get(id)
    return found && isThere(found) ? found : undefined
  }
  const allThere = () => Array.from(contributions.values()).filter(isThere)
  let latest: RegistryView<A, Entry> = { revision: 0, entries: [] }
  /** The view as it is now: a plugin that begins or ceases to stop changes it at once, and tells the registry only then. */
  const upToDate = () => {
    const entries = allThere().map(({ entry }) => entry).sort(inOrder)
    if (entries.length !== latest.entries.length || entries.some((entry, i) => entry !== latest.entries[i])) latest = { revision: latest.revision + 1, entries }
    return latest
  }
  const refresh = Effect.suspend(() => views.set(upToDate()))
  const withdraw = (contribution: Contribution<Entry>) => Effect.gen(function* () {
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
  const reading = (isIn: (entry: Entry) => boolean): RegistryReader<A, Entry> => {
    const found = (id: string) => {
      const contribution = there(id)
      return contribution && isIn(contribution.entry) ? contribution : undefined
    }
    const only = ({ entries, revision }: RegistryView<A, Entry>): RegistryView<A, Entry> => ({ revision, entries: entries.filter(isIn) })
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

  /** `entered` makes the entry of that plugin, or of the application, or refuses it. */
  const put = <E>(id: string, value: A, options: AddOptions, entered: (plugin: Owner | undefined, entry: RegistryEntry<A>) => Effect.Effect<Entry, E>) => Effect.uninterruptible(Effect.gen(function* () {
    const { priority = 0 } = options
    checkNames(`registry ${name}, ${id}`, ADD, options)
    if (!Number.isFinite(priority)) throw new Error(`registry ${name}: the priority of ${id} must be a finite number`)
    const adder = yield* callingOwner, plugin = Option.getOrUndefined(yield* ActivePlugin), owner = plugin && nameOf(plugin.registration)
    yield* permitted(policy, { kind: "contribute", registry: name, id })
    const entry = yield* entered(plugin, { id, priority, value, ...(owner && { owner }) })
    if (contributions.has(id)) return yield* Effect.fail(new DuplicateContribution({ id }))
    const contribution: Contribution<Entry> = { entry, plugin, state: "listed", leases: new Set() }
    const listed = { registry: name, id, policed: policy !== undefined, refresh }
    contributions.set(id, contribution)
    if (adder) contributors.set(entry, adder)
    plugin?.running.contributions.add(listed)
    yield* refresh
    yield* Effect.addFinalizer(() => Effect.andThen(withdraw(contribution), Effect.sync(() => { plugin?.running.contributions.delete(listed) })))
  }))
  return { name, put, reading, revocations: notices.stream }
})

const plain = <A>(options: RegistryOptions & Partial<ContractOptions<unknown, A>>): Effect.Effect<Registry<A>, never, Scope.Scope> => Effect.map(opened<A, RegistryEntry<A>>(options), ({ name, put, reading, revocations }) => {
  if (options.range !== undefined || options.withheld) throw new Error(`registry ${name}: it has no contract, so no range and nothing to withhold`)
  return { name, revocations, ...reading(() => true), add: (id, value, options = {}) => {
    // A type that is wider than `AddOptions` lets it through, and whoever claims something expects a check.
    if ("implements" in options) return Effect.die(new Error(`registry ${name}: it has no contract that ${id} could implement`))
    return put(id, value, options, (_plugin, entry) => Effect.succeed(entry))
  } }
})
const implementing = <A>({ contract, range, withheld, ...options }: ContractOptions<unknown, A>): Effect.Effect<ContractRegistry<A>, never, Scope.Scope> => Effect.map(opened<A, ImplementationEntry<A>>(options), ({ name, put, reading, revocations }) => {
  const accepts = range ?? `^${contract.version}`, isForProposals = contract.descriptor.proposal === true, kept = new Set(withheld?.map(({ key }) => key))
  const checkRange = (range: ContractRange) => {
    const problem = contract.invalid ?? rangeProblem(contract, range)
    if (problem !== undefined) throw new Error(`registry ${name}: ${problem}`)
  }
  checkRange(accepts)
  if (withheld && !isForProposals) throw new Error(`registry ${name}: withheld is only for a proposal contract`)
  /** Untyped code may leave the claim out. */
  const fitting = (id: string, claim: ContractClaim<unknown, A> | undefined) => (plugin: Owner | undefined, entry: RegistryEntry<A>): Effect.Effect<ImplementationEntry<A>, IncompatibleContract> => Effect.suspend(() => {
    const barred = plugin && isForProposals ? [...new Set(forbidden(plugin.registration, kept))] : []
    if (plugin && barred.length > 0) return Effect.die(new AccessDenied({ kind: "contribute", subject: `${name}/${id}`, principal: plugin.registration.def.id, reason: `whoever proposes must not declare ${barred.join(", ")}` }))
    const problem = claim && referenceProblem(claim, "provides")
    if (problem !== undefined) throw new Error(`registry ${name}: what ${id} implements: ${problem}`)
    const refused = (mismatch: Mismatch) => Effect.fail(new IncompatibleContract({ serviceId: contract.key, dependent: { registry: name }, provider: plugin ? nameOf(plugin.registration) : "application", required: accepts, ...mismatch }))
    // One of another service says nothing of this one.
    if (claim?.key !== contract.key) return refused(undeclared)
    const { descriptor } = claim, mismatch = mismatchOf({ range: accepts, contract: contract.descriptor }, descriptor)
    return mismatch ? refused(mismatch) : Effect.succeed({ ...entry, version: descriptor.version, methods: descriptor.methods })
  })
  return {
    name, revocations, contract, ...reading(() => true),
    add: (id, value, options) => put(id, value, options, fitting(id, options?.implements)),
    within: (range) => Effect.sync(() => {
      checkRange(range)
      return reading(({ version }) => satisfies(version, range))
    })
  }
})

/** Lives as long as the scope. What was added stays until its own scope closes. */
export function make<Self, Shape>(options: ContractOptions<Self, Shape>): Effect.Effect<ContractRegistry<Shape>, never, Scope.Scope>
export function make<A>(options?: RegistryOptions): Effect.Effect<Registry<A>, never, Scope.Scope>
export function make<A>(options: RegistryOptions & Partial<ContractOptions<unknown, A>> = {}): Effect.Effect<Registry<A> | ContractRegistry<A>, never, Scope.Scope> {
  const { contract } = options, checked = withNames("ContributionRegistry.make", REGISTRY, options)
  return contract ? checked(implementing({ ...options, contract })) : checked(plain(options))
}
