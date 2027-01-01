// Values that many plugins add to one place, each for as long as a scope of its own lasts (references/core behaviour 19).
import { type Context, type Duration, Effect, Option, Result, Schema, type Scope, Stream } from "effect"
import { AccessPolicy, permitted } from "./AccessPolicy.js"
import { compatibleWith, isEarlier, isLocal, isPoint, mismatchOf, pointed, rangeProblem, referenceProblem, satisfies, undeclared, type Contract, type ContractClaim, type ContractRange, type ContractVersion, type Members, type Mismatch } from "./Contract.js"
import type { Arranged, Arrangement, DeclaredContribution, EntryPlace, RegistryEntry } from "./Arrangement.js"
import { type HostClosed, AccessDenied, ContributionUnavailable, DuplicateContribution, IncompatibleContract, type Leased, type LeaseRevoked, type LeaseTimeout } from "./Errors.js"
import { HostLink } from "./HostLink.js"
import { addressed, type Addressed, type Declaring, type ManifestEntry } from "./internal/addressed.js"
import { byCodeUnit } from "./internal/byCodeUnit.js"
import { madeRegistries, readers, type Participant } from "./internal/contributors.js"
import { checkLimits, limitOf } from "./internal/duration.js"
import { idProblem } from "./internal/idProblem.js"
import { LeftBehind } from "./internal/leftBehind.js"
import { withNames, checkNames, type Names } from "./internal/options.js"
import { makeLatest, makeNotices, type Numbered } from "./internal/feeds.js"
import { placed, reachable } from "./internal/ordered.js"
import { implementationsOf, MADE_BY } from "./internal/pointName.js"
import { present } from "./internal/present.js"
import type { ByMember, Runs } from "./internal/work.js"
import { toldIfKept } from "./internal/work.js"
import { endWithin, leased, leasing, runWithin, takeBack, type Leasing, type UseOptions } from "./Lease.js"
import { callingOwner, callingRealm } from "./Principal.js"
import { hears } from "./Realm.js"
import { ActivePlugin, isOver, nameOf, type Held, type Lease, type LeasedOn, type Owner, type Registration } from "./Registration.js"
import { DEFAULT, type PluginId } from "./Snapshot.js"

export type { Arranged, Arrangement, EntryPlace, RegistryEntry } from "./Arrangement.js"

/** An entry of a registry with a contract. */
export interface ImplementationEntry<A> extends RegistryEntry<A> {
  /** What `add` said that it implements. */
  readonly version: ContractVersion
  readonly methods: ReadonlyArray<string>
}
export interface RegistryView<A, Entry extends RegistryEntry<A> = RegistryEntry<A>> {
  /** 0 when nothing was ever added; one more for each change of what is there, however many entries come or go with it. */
  readonly revision: number
  /** By their `before` and `after`, then the lowest `priority` first, and by `id` within one. */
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
/** Default: `priority` 0. */
export interface AddOptions extends Partial<EntryPlace> {}
/** What whoever makes a registry can change of an entry that others add. */
export interface ArrangeOptions<A> {
  /**
   * Asked once for each entry, as it is added: with which value and priority the registry shows it, or `Option.none()` to hide it. So an application
   * renames, moves, replaces or hides what a plugin adds, without changing the plugin. A hidden one keeps its id, and a veto that is hidden counts as absent.
   * For a registry that a plugin has made, give the host an `arrangement`.
   */
  readonly arrange?: (entry: RegistryEntry<A>) => Option.Option<Arranged<A>>
}
/** For a registry with a contract. */
export interface ImplementationOptions<A> extends AddOptions {
  /**
   * What the value has of the contract, as `provides` of a definition says it: the contributor's own copy of the contract, or
   * `Contract.at(copy, "2.1.0", { methods })` for one that speaks an earlier version.
   */
  readonly implements: ContractClaim<unknown, A>
}
/**
 * What can be seen and used of a registry. It is about one realm, and shows what the plugins of that have added, with what is for all:
 * the contributions of the "default" realm and of the application. An id names one of those.
 */
export interface RegistryReader<A, Entry extends RegistryEntry<A> = RegistryEntry<A>> {
  /** `RegistryOptions.name`. */
  readonly name: string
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
interface RegistryFeed<A> {
  /**
   * Puts another value in the place of one that the caller has added, in one step: whoever watches never sees the entry gone, as with a badge that counts. A callback that uses the
   * entry keeps the value it was given. It is checked and arranged as the first one was. Fails when the entry is not there any more; that of somebody else is a defect.
   */
  readonly update: (id: string, value: A) => Effect.Effect<void, ContributionUnavailable>
  /** From now on, for whoever keeps up: a gap in `seq` shows what was lost. No audit trail. Ends with the scope of the registry. */
  readonly revocations: Stream.Stream<HoldRevoked>
}
/**
 * An extension point. With realms, whoever reads it sees what is there for the realm of the call: that of the plugin that calls, or
 * for the application's own code the one of the handle whose `use` it is in, else "default". It is no security boundary. It knows nothing of what is added to it, and belongs to no plugin: make one for the application, and give it
 * to plugins as a base service.
 *
 * It undoes what goes through it and nothing else: a plugin that changes a shared object in place has to change it back itself.
 */
export interface Registry<A> extends RegistryReader<A>, RegistryFeed<A> {
  /**
   * Adds `value` until the scope closes, for the realm of the plugin that adds it. So two realms can each have an id, but none that is
   * there for all. When the scope closes it is out of sight at once, and gone when no callback uses it any more; only then is
   * its id free again. As a finalizer of the scope, that comes before what was acquired there earlier is released.
   */
  readonly add: (id: string, value: A, options?: AddOptions) => Effect.Effect<void, DuplicateContribution, Scope.Scope>
  /** What is there for that realm, whoever asks: for code that serves several, such as a web server. Nobody checks that the realm is defined; for one that is not, it is what is for all. */
  readonly forRealm: (realm: string) => RegistryReader<A>
}
/** What can be seen and used of a registry with a contract. */
export interface ContractReader<A> extends RegistryReader<A, ImplementationEntry<A>> {
  readonly contract: Contract<unknown, A>
  /** As if there were only the contributions of a version in that range. `revision` still counts all. */
  readonly within: (range: ContractRange) => Effect.Effect<RegistryReader<A, ImplementationEntry<A>>>
}
/** Whether `V` is `A`, or what an earlier version of it has. */
type Implements<A, V> = [A] extends [V] ? unknown : "it claims a method that the contract of the registry does not have"
/** A registry of implementations of one contract, which `make` gives for `ContractOptions`. */
export interface ContractRegistry<A> extends ContractReader<A>, RegistryFeed<A> {
  /**
   * As `add` of any registry, but fails with `IncompatibleContract` unless `implements` fits the contract and the range of the
   * registry. That is taken on trust: nobody looks at the value. A claim that contradicts itself, such as a version above that of its copy, is a defect.
   */
  readonly add: <V, W extends NoInfer<V>>(id: string, value: W & ByMember<NoInfer<V>> & Runs<W, NoInfer<V>>, options: ImplementationOptions<V> & Implements<A, V>) => Effect.Effect<void, DuplicateContribution | IncompatibleContract, Scope.Scope>
  /** As that of any registry. */
  readonly forRealm: (realm: string) => ContractReader<A>
}
/** How long a registry waits. */
export interface RegistryLimits {
  /** How long a contribution that has to go waits for the callbacks that use it. Then they are interrupted, which undoes nothing that they did elsewhere. Default 30 seconds. */
  readonly drainTimeout?: Duration.Input | "forever"
  /** How long it then waits for their finalizers. After that it goes all the same. Default 30 seconds. */
  readonly revokeTimeout?: Duration.Input | "forever"
}
export interface RegistryOptions extends RegistryLimits {
  /** What manifests, arrangements, notices and log lines call it. Default: that of the `pointOf` its contract. */
  readonly name?: string
}
/** For a registry of values. */
export interface EntryOptions<A> extends RegistryLimits, ArrangeOptions<A> {
  /** What manifests, arrangements, notices and log lines call it: no two in one host have the same. */
  readonly name: string
  /**
   * What a value has to be: `add` checks each, and one that does not fit is a defect that says why. For a registry that plugins of other packages add to, which may
   * have been built with an earlier or a later form of it. It checks the value as it is, and decodes nothing.
   */
  readonly schema?: Schema.Codec<A, unknown>
}
/** For a registry of implementations of one contract. */
export interface ContractOptions<Self, Shape> extends RegistryOptions, ArrangeOptions<Shape> {
  readonly contract: Contract<Self, Shape>
  /** The versions that an implementation may be of. Default: all of the major, or below 1.0.0 of the minor. An earlier one may lack a method: its entry says so with `methods`. */
  readonly range?: ContractRange
  /** With a proposal contract: what a plugin that contributes must not have asked for, on top of every local contract, such as the database. It is refused by what it, or a plugin that mounts it, declares; nobody can see what its code reaches otherwise. */
  readonly withheld?: ReadonlyArray<Context.Key<unknown, unknown>>
}

const contributionOf = (id: string): Leased => ({ kind: "contribution", id })
const ADD: Names<ImplementationOptions<unknown>> = { priority: true, before: true, after: true, implements: true }
type AnyOptions<A> = Partial<ContractOptions<unknown, A>> & Omit<EntryOptions<A>, "name">
const REGISTRY: Names<AnyOptions<unknown>> = { schema: true, name: true, drainTimeout: true, revokeTimeout: true, contract: true, range: true, withheld: true, arrange: true }
interface Contribution<Entry> extends Held {
  /** As it is shown. */
  entry: Entry
  /** Whose run added it. None for one of the application. */
  readonly plugin: Owner | undefined
  /** On whose behalf it was added, which a plugin can do for another. None for the application. */
  readonly actsFor: Owner | undefined
  /** "hidden": `arrange` keeps it out of sight. "leaving": its scope is closing, and its id still taken. */
  state: "listed" | "hidden" | "leaving"
  readonly leftBehind: LeftBehind
}
type Shown<Entry> = Pick<Contribution<Entry>, "entry"> & { readonly state: "listed" | "hidden" }
/** One that can have another value: how the registry shows it then. */
interface Changing<A, Entry> extends Contribution<Entry> { readonly shownWith: (value: A) => Shown<Entry> }
/**
 * Whether callers find it: not once its plugin has begun to stop, which can be undone. One that reports itself broken while it builds stays until that build
 * ends, unlike its listeners: of a plugin a registry reads only whether it stops (BEH-BR-162), and nobody tells it of more.
 */
const isThere = ({ plugin, state }: Contribution<RegistryEntry<unknown>>) => state === "listed" && !(plugin && isOver(plugin))
/** Whoever uses an entry holds its plugin too, as a caller of `Host.use` does: so the limits of a stop, and its undoing, count for both. */
const holding = (all: ReadonlyArray<Contribution<RegistryEntry<unknown>>>): Lease["on"] => new Map(all.flatMap((x): ReadonlyArray<readonly [Held, LeasedOn]> => {
  const of = contributionOf(x.entry.id)
  return x.plugin ? [[x, { of }], [x.plugin.running, { of, plugin: nameOf(x.plugin.registration) }]] : [[x, { of }]]
}))
type Place = Pick<RegistryEntry<unknown>, "id" | keyof EntryPlace>
const comesFirst = (a: Place, b: Place) => (a.before?.includes(b.id) ?? false) || (b.after?.includes(a.id) ?? false)
/** The ids of a circle that `before` and `after` make with that entry, or none. */
const circleOf = (entry: Place, all: ReadonlyArray<Place>): ReadonlyArray<string> => {
  const after = (one: Place) => reachable(one, (x) => all.filter((other) => other !== x && comesFirst(x, other)))
  return after(entry).has(entry) ? [...after(entry)].filter((one) => after(one).has(entry)).map(({ id }) => id).sort(byCodeUnit) : []
}
const inOrder = <X>(all: ReadonlyArray<X>, placeOf: (x: X) => Place): ReadonlyArray<X> => {
  const sorted = all.map((x) => ({ x, place: placeOf(x) })).sort((a, b) => a.place.priority - b.place.priority || byCodeUnit(a.place.id, b.place.id))
  const asks = ({ place: { after, before } }: (typeof sorted)[number]) => before !== undefined || after !== undefined
  return (sorted.some(asks) ? placed(sorted, asks, (one) => sorted.filter((other) => other !== one && comesFirst(other.place, one.place))) : sorted).map(({ x }) => x)
}
/** The compiler cannot know which registry has that name: whoever wrote the arrangement has said of what it is. */
const isOf = <A>(registry: string) => (x: Arrangement): x is Arrangement<A> => x.registry === registry
/** Whose it is; what the application adds is for all, as what the default realm does. */
const realmOf = ({ owner }: RegistryEntry<unknown>): string => owner?.realm ?? DEFAULT

/** The keys for which a plugin may not contribute proposals: its own, and those of the plugins that it is a part of. */
const forbidden = ({ def, parent }: Registration, withheld: ReadonlySet<string>, isClosed: boolean): ReadonlyArray<string> => [
  ...[...def.requires, ...def.optional ?? []].filter((key) => (isClosed && isLocal(key) && !isPoint(key)) || withheld.has(key.key)).map(({ key }) => key), ...(parent ? forbidden(parent.registration, withheld, isClosed) : [])
]

/** What an arrangement says. Whoever adds the entry or looks fails with a mistake in it, so the error has to say that the mistake is there. */
const answerOf = <Made extends EntryPlace>(whose: string, id: string, ask: () => Option.Option<Made>): Option.Option<Made> => {
  let made: Option.Option<Made>
  try { made = ask() } catch (cause) { throw new Error(`${whose} throws for ${id}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause }) }
  if (Option.isSome(made) && !Number.isFinite(made.value.priority)) throw new Error(`${whose} gives ${id} a priority that is no finite number`)
  return made
}

/** The names that are taken now, by host. */
const namesIn = new WeakMap<HostLink, Set<string>>()
/** What a registry is, whatever its entries say of themselves. */
const opened = Effect.fnUntraced(function*<A, Entry extends RegistryEntry<A>>({ arrange, drainTimeout = "30 seconds", name, revokeTimeout = "30 seconds", schema }: AnyOptions<A>) {
  const wrongName = name === undefined ? "id is missing" : idProblem(name)
  if (name === undefined || wrongName !== undefined) throw new Error(`a registry has no name: its ${wrongName}`)
  checkLimits(`registry ${name}`, { drainTimeout, revokeTimeout })
  madeRegistries.add(name)
  const maker = Option.getOrUndefined(yield* ActivePlugin)
  const link = Option.getOrUndefined(yield* HostLink.reference)
  if (link) {
    const own = `${maker?.running.principal.realm ?? DEFAULT}\n${name}`, live = namesIn.get(link) ?? new Set<string>()
    namesIn.set(link, live)
    if (live.has(own)) throw new Error(`registry ${name}: the realm has another one of this name, and arrangements and manifests would mean both`)
    yield* Effect.acquireRelease(Effect.sync(() => { live.add(own) }), () => Effect.sync(() => { live.delete(own) }))
  }
  if (maker) yield* Effect.acquireRelease(Effect.sync(() => { maker.running.registries.add(name) }), () => Effect.sync(() => { maker.running.registries.delete(name) }))
  const policy = Option.getOrUndefined(yield* Effect.serviceOption(AccessPolicy)), contributions = new Map<string, Map<string, Changing<A, Entry>>>() // by id, then by realm
  const views = yield* makeLatest<RegistryView<A, Entry>>({ revision: 0, entries: [] }), notices = yield* makeNotices<Omit<HoldRevoked, keyof Numbered>>()
  yield* Effect.addFinalizer(() => Effect.andThen(views.end, notices.end))

  /** The one that has the id for that realm: its own, or one for all. There are never both. */
  const taken = (id: string, realm: string) => {
    const ofId = contributions.get(id)
    return ofId?.get(realm) ?? ofId?.get(DEFAULT)
  }
  /** Who is in the way of a new one: for one that is for all, that of any realm. */
  const inTheWay = (id: string, realm: string) => realm === DEFAULT ? contributions.get(id)?.values().next().value : taken(id, realm)
  const allThere = () => Array.from(contributions.values()).flatMap((ofId) => Array.from(ofId.values())).filter(isThere)
  let latest: RegistryView<A, Entry> = { revision: 0, entries: [] }
  /** The view as it is now: a plugin that begins or ceases to stop changes it at once, and tells the registry only then. */
  const upToDate = () => {
    const entries = inOrder(allThere(), ({ entry }) => entry).map(({ entry }) => entry)
    if (entries.length !== latest.entries.length || entries.some((entry, i) => entry !== latest.entries[i])) latest = { revision: latest.revision + 1, entries }
    return latest
  }
  const refresh = Effect.suspend(() => views.set(upToDate()))
  const withdraw = Effect.fnUntraced(function* (contribution: Contribution<Entry>) {
    const { entry: { id, owner } } = contribution
    contribution.state = "leaving"
    yield* refresh
    const { revoked, stuck } = (yield* endWithin(contribution, limitOf(drainTimeout))) ? { revoked: 0, stuck: 0 } : yield* takeBack(contribution, limitOf(revokeTimeout))
    if (revoked > 0) {
      yield* Effect.logWarning(`Bridger: registry ${name}: removing ${id} interrupted ${revoked} that used it${stuck > 0 ? `, of which ${stuck} still run` : ""}`)
      yield* notices.tell({ registry: name, id, ...(owner && { owner }), holders: revoked, stuck })
    }
    const ofId = contributions.get(id)
    ofId?.delete(realmOf(contribution.entry))
    if (ofId?.size === 0) contributions.delete(id)
  })

  /** What a realm makes of each entry, asked once: the same entry is the same to it until its value is another. */
  const ofRealms = new WeakMap<Arrangement, WeakMap<Entry, Option.Option<Entry>>>()
  const arrangedBy = (arrangement: Arrangement<A>, entry: Entry): Option.Option<Entry> => {
    const known = ofRealms.get(arrangement) ?? new WeakMap<Entry, Option.Option<Entry>>(), shown = known.get(entry) ?? arrangedOnce(entry, "of the realm", (now) => arrangement.arrange(now))
    ofRealms.set(arrangement, known.set(entry, shown))
    return shown
  }
  /** One that is there, and as whoever asks sees it. */
  interface Found { readonly contribution: Contribution<Entry>; readonly entry: Entry }
  /** Who asks: from which realm, and what that makes of the entries. */
  interface Asking { readonly realm: string; readonly by: ReadonlyArray<Arrangement<A>> }
  /** What there is for the realm that `from` says, as if there were only those that `isIn` lets through. Every reader is made here, with what else it has as `more`: so each is known by its realm. */
  const reading = <More extends object>(from: Effect.Effect<string>, more: More, isIn: (entry: Entry) => boolean = () => true): RegistryReader<A, Entry> & More => {
    const asked: Effect.Effect<Asking> = Effect.zipWith(from, HostLink.reference, (realm, link) => ({ realm, by: Option.match(link, { onNone: () => [], onSome: ({ arrangementsOf }) => arrangementsOf(realm).filter(isOf<A>(name)) }) }))
    const shownTo = (entry: Entry, by: Asking["by"]) => by.reduce<Option.Option<Entry>>((shown, arrangement) => Option.flatMap(shown, (now) => arrangedBy(arrangement, now)), Option.some(entry))
    const found = (id: string, { by, realm }: Asking): Found | undefined => {
      const contribution = taken(id, realm)
      if (!contribution || !isThere(contribution) || !isIn(contribution.entry)) return undefined
      return Option.getOrUndefined(Option.map(shownTo(contribution.entry, by), (entry) => ({ contribution, entry })))
    }
    const using = <B, E, R>(id: string, there: () => Found | undefined, run: (value: A) => Effect.Effect<B, E, R>, timeout: UseOptions["timeout"]) => leasing((): Leasing<B, E | ContributionUnavailable | LeaseRevoked | LeaseTimeout, R> | Effect.Effect<never, ContributionUnavailable> => {
      const now = there()
      if (!now) return Effect.fail(new ContributionUnavailable({ id }))
      const { contribution, entry: { value } } = now, on = holding([contribution])
      return { on, use: (runLeased) => runWithin(runLeased, Effect.tap(Effect.suspend(() => run(value)), toldIfKept(`the use of ${id} of registry ${name}`, [value])), { timeout, first: contributionOf(id) }) }
    })
    const participantOf = (asking: Asking) => ({ id }: Entry): ReadonlyArray<Participant<Entry>> => {
      const was = found(id, asking)
      if (!was) return []
      const { contribution, entry } = was
      const still = () => { const now = found(id, asking); return now?.contribution === contribution && now.entry.value === entry.value ? now : undefined }
      return [{ entry, actsFor: contribution.actsFor, isStill: () => still() !== undefined, leftBehind: contribution.leftBehind, use: (run, { timeout } = {}) => using(id, still, run, timeout) }]
    }
    /** The rule of events: who hears what concerns a realm is also who contributes to it. */
    const isFor = (realm: string) => (entry: Entry) => hears(realmOf(entry), realm) && isIn(entry)
    const only = ({ entries, revision }: RegistryView<A, Entry>, { by, realm }: Asking): RegistryView<A, Entry> => {
      const its = entries.filter(isFor(realm))
      return { revision, entries: by.length === 0 ? its : inOrder(its.flatMap((entry) => Option.toArray(shownTo(entry, by))), (entry) => entry) }
    }
    const reader: RegistryReader<A, Entry> & More = {
      ...more, name,
      get: (id) => Effect.map(asked, (asking) => Option.map(Option.fromUndefinedOr(found(id, asking)), ({ entry }) => entry.value)),
      view: Effect.map(asked, (asking) => only(upToDate(), asking)),
      changes: Stream.unwrap(Effect.map(asked, (asking) => Stream.map(views.changes, (view) => only(view, asking)))),
      use: (id, run, { timeout } = {}) => Effect.flatMap(asked, (asking) => using(id, () => found(id, asking), run, timeout)),
      useAll: (run, { timeout } = {}) => Effect.flatMap(asked, (asking) => leasing(() => {
        const view = only(upToDate(), asking), ids = new Set(view.entries.map(({ id }) => id)), on = holding(allThere().filter(({ entry }) => isFor(asking.realm)(entry) && ids.has(entry.id)))
        return { on, use: (runLeased) => runWithin(runLeased, Effect.suspend(() => run(view)), { timeout }) }
      })),
      acquire: (id) => Effect.flatMap(asked, (asking) => leased(() => {
        const there = found(id, asking)
        return there ? { on: holding([there.contribution]), value: there.entry.value } : Effect.fail(new ContributionUnavailable({ id }))
      }))
    }
    readers.set(reader, {
      registry: contributions, realm: from,
      // One that is not there has left nothing behind: the call itself says that it is gone.
      leftBehindOf: (id) => Effect.map(asked, (asking) => found(id, asking)?.contribution.leftBehind ?? new LeftBehind()),
      ofPlugin: (plugin) => reading(from, {}, (entry) => entry.owner?.id === plugin && isIn(entry)), participants: Effect.map(asked, (asking) => only(upToDate(), asking).entries.flatMap(participantOf(asking)))
    })
    return reader
  }

  const fits = (what: string, value: A) => {
    const found = schema && Schema.decodeUnknownResult(Schema.toType(schema))(value)
    if (found && Result.isFailure(found)) throw new Error(`registry ${name}: ${what} does not fit: ${found.failure.message}`)
  }
  const arrangedOnce = (now: Entry, whose: string, arrange: (entry: Entry) => Option.Option<Arranged<A>>): Option.Option<Entry> => Option.map(answerOf(`registry ${name}: arrange ${whose}`, now.id, () => arrange(now)), ({ after, before, priority, value }) => {
    fits(`what arrange ${whose} makes of ${now.id}`, value)
    return { ...now, value, priority, before, after }
  })
  /** What is shown of an entry, once the maker of the registry and then the application of the host have arranged it. */
  const shownAs = (entry: Entry, arrangements: ReadonlyArray<Arrangement>): Option.Option<Entry> => {
    const own = arrange ? [{ whose: "of the registry", arrange }] : [], ofHost = arrangements.filter(isOf<A>(name)).map((by) => ({ whose: "of the host", arrange: (now: Entry) => by.arrange(now) }))
    return [...own, ...ofHost].reduce<Option.Option<Entry>>((shown, { arrange, whose }) => Option.flatMap(shown, (now) => arrangedOnce(now, whose, arrange)), Option.some(entry))
  }

  /** `entered` makes the entry of that plugin, or of the application, or refuses it. */
  const put = <E>(id: string, value: A, options: AddOptions, entered: (plugin: Owner | undefined, entry: RegistryEntry<A>) => Effect.Effect<Entry, E>) => Effect.uninterruptible(Effect.gen(function* () {
    const wrong = idProblem(id)
    if (wrong !== undefined) throw new Error(`registry ${name}: ${JSON.stringify(id)} is no id of an entry: ${wrong}`)
    checkNames(`registry ${name}, ${id}`, ADD, options)
    const actsFor = yield* callingOwner, plugin = Option.getOrUndefined(yield* ActivePlugin), owner = plugin && nameOf(plugin.registration)
    // Where a list has shown it until now, while its plugin slept.
    const declared = plugin?.registration.def.manifest?.contributions?.find((x) => x.registry === name && x.id === id)
    const { after = declared?.after, before = declared?.before, priority = declared?.priority ?? 0 } = options
    if (!Number.isFinite(priority)) throw new Error(`registry ${name}: the priority of ${id} must be a finite number`)
    yield* permitted(policy, { kind: "contribute", registry: name, id })
    const entry = yield* entered(plugin, { id, priority, ...(before && { before }), ...(after && { after }), value, ...(owner && { owner }) })
    const realm = realmOf(entry), other = inTheWay(id, realm)
    if (other) return yield* Effect.fail(new DuplicateContribution({ id, ...(other.entry.owner && { owner: other.entry.owner }) }))
    const arrangements = Option.match(yield* HostLink.reference, { onNone: () => [], onSome: ({ arrangements }) => arrangements })
    const shownWith = (value: A): Shown<Entry> => {
      fits(`the value of ${id}`, value)
      const given = { ...entry, value }
      return Option.match(shownAs(given, arrangements), { onNone: () => ({ entry: given, state: "hidden" }), onSome: (entry) => ({ entry, state: "listed" }) })
    }
    const contribution: Changing<A, Entry> = { ...shownWith(value), shownWith, plugin, actsFor, leases: new Set(), leftBehind: new LeftBehind() }, shown = contribution.entry
    const listed = { registry: name, id, policed: policy !== undefined, refresh }
    const ofId = contributions.get(id) ?? new Map<string, Changing<A, Entry>>()
    contributions.set(id, ofId.set(realm, contribution))
    plugin?.running.contributions.add(listed)
    yield* refresh
    const circle = circleOf(shown, allThere().map((one) => one.entry))
    if (circle.length > 0) yield* Effect.logWarning(`Bridger: registry ${name}: with ${id}, the \`before\` and \`after\` of ${circle.join(", ")} make a circle, so they count for nothing between these`)
    yield* Effect.addFinalizer(() => Effect.andThen(withdraw(contribution), Effect.sync(() => { plugin?.running.contributions.delete(listed) })))
  }))
  const update = Effect.fnUntraced(function* (id: string, value: A) {
    const caller = Option.getOrUndefined(yield* ActivePlugin), realm = caller?.registration.realm.id ?? DEFAULT, contribution = contributions.get(id)?.get(realm)
    if (!contribution || contribution.state === "leaving") return yield* new ContributionUnavailable({ id })
    if (contribution.plugin?.running !== caller?.running) throw new Error(`registry ${name}: ${id} is not of whoever updates it, but of ${contribution.plugin ? `plugin ${contribution.plugin.registration.def.id}` : "the application"}`)
    Object.assign(contribution, contribution.shownWith(value))
    yield* refresh
  })
  return { name, put, reading, update, revocations: notices.stream }
})

const plain = <A>(options: AnyOptions<A>): Effect.Effect<Registry<A>, never, Scope.Scope> => Effect.map(opened<A, RegistryEntry<A>>(options), ({ name, put, reading, revocations, update }) => {
  if (options.range !== undefined || options.withheld) throw new Error(`registry ${name}: it has no contract, so no range and nothing to withhold`)
  const own: Omit<Registry<A>, keyof RegistryReader<A>> = { revocations, update, forRealm: (realm) => reading(Effect.succeed(realm), {}), add: (id, value, options = {}) => {
    // A type that is wider than `AddOptions` lets it through, and whoever claims something expects a check.
    if ("implements" in options) return Effect.die(new Error(`registry ${name}: it has no contract that ${id} could implement`))
    return put(id, value, options, (_plugin, entry) => Effect.succeed(entry))
  } }
  return reading(callingRealm, own)
})
const implementing = <A>({ contract, range, schema, withheld, ...options }: AnyOptions<A> & Pick<ContractOptions<unknown, A>, "contract">): Effect.Effect<ContractRegistry<A>, never, Scope.Scope> => Effect.map(opened<A, ImplementationEntry<A>>(options), ({ name, put, reading, revocations, update }) => {
  const accepts = range ?? compatibleWith(contract.version), isForProposals = contract.descriptor.proposal !== undefined, kept = new Set(withheld?.map(({ key }) => key))
  const checkRange = (range: ContractRange) => {
    const problem = contract.invalid ?? rangeProblem(contract, range)
    if (problem !== undefined) throw new Error(`registry ${name}: ${problem}`)
  }
  checkRange(accepts)
  if (schema) throw new Error(`registry ${name}: it has a contract, which says what an implementation is, and takes no schema`)
  if (withheld && !isForProposals) throw new Error(`registry ${name}: withheld is only for a proposal contract`)
  /** Untyped code may leave the claim out. */
  const fitting = (id: string, claim: ContractClaim<unknown, A> | undefined) => (plugin: Owner | undefined, entry: RegistryEntry<A>): Effect.Effect<ImplementationEntry<A>, IncompatibleContract> => Effect.suspend(() => {
    const barred = plugin && isForProposals ? [...new Set(forbidden(plugin.registration, kept, contract.descriptor.proposal === "closed"))] : []
    if (plugin && barred.length > 0) return Effect.die(new AccessDenied({ kind: "contribute", subject: `${name}/${id}`, principal: plugin.registration.def.id, reason: `whoever proposes must not declare ${barred.join(", ")}: put this in a plugin of its own, or have the contract say \`participants: "open"\`` }))
    const problem = claim && referenceProblem(claim, "provides")
    if (problem !== undefined) throw new Error(`registry ${name}: what ${id} implements: ${problem}`)
    const refused = (mismatch: Mismatch) => Effect.fail(new IncompatibleContract({ serviceId: contract.key, dependent: { registry: name }, provider: plugin ? nameOf(plugin.registration) : "application", required: accepts, ...mismatch }))
    // One of another service says nothing of this one.
    if (claim?.key !== contract.key) return refused(undeclared)
    const { descriptor } = claim, mismatch = mismatchOf({ range: accepts, contract: contract.descriptor, sometimes: isEarlier(descriptor.version, contract.version) ? contract.descriptor.methods : [] }, descriptor)
    return mismatch ? refused(mismatch) : Effect.succeed({ ...entry, version: descriptor.version, methods: descriptor.methods })
  })
  const ranged = (asked: Effect.Effect<string>): Pick<ContractReader<A>, "contract" | "within"> => ({
    contract,
    within: (range) => Effect.sync(() => {
      checkRange(range)
      return reading(asked, {}, ({ version }) => satisfies(version, range))
    })
  })
  const own: Omit<ContractRegistry<A>, keyof RegistryReader<A>> = {
    ...ranged(callingRealm), revocations, update,
    add: (id, value, options) => { const given = claimed<A>(value, options); return put(id, given.value, given.options, fitting(id, given.options?.implements)) },
    forRealm: (realm) => reading(Effect.succeed(realm), ranged(Effect.succeed(realm)))
  }
  return reading(callingRealm, own)
})

/** One that has what an earlier version of `A` has counts as an `A`: whoever asks for more looks at its `version` or its `methods`. */
function claimed<A>(value: unknown, options: unknown): { readonly value: A; readonly options: ImplementationOptions<A> }
function claimed(value: unknown, options: unknown) { return { value, options } }

/** Lives as long as the scope. What was added stays until its own scope closes. */
export function make<Self, Shape>(options: ContractOptions<Self, Shape>): Effect.Effect<ContractRegistry<Shape>, never, Scope.Scope>
export function make<A>(options: EntryOptions<A>): Effect.Effect<Registry<A>, never, Scope.Scope>
export function make<A>(options: AnyOptions<A>): Effect.Effect<Registry<A> | ContractRegistry<A>, never, Scope.Scope> {
  const { contract } = options, checked = withNames("ContributionRegistry.make", REGISTRY, options)
  return contract ? checked(implementing({ name: implementationsOf(contract.name, contract.version), ...options, contract })) : checked(plain(options))
}

// ---- a registry with an identity of its own
declare const PointTypeId: unique symbol
/** The identifier of the extension point `Of`. */
export interface PointId<out Of> { readonly [PointTypeId]: Of }
/** What an extension point has made: any other registry may take what the point does not allow. */
export interface MadeByPoint { readonly [MADE_BY]: string }
const madeBy = (id: string) => <R extends object>(registry: R): R & MadeByPoint => Object.assign(registry, { [MADE_BY]: id })
type Targeted<Target> = unknown extends Target ? { readonly target?: unknown } : { readonly target: Target }
/**
 * An extension point to which plugins add values: the key under which its owner provides the registry, and what a plugin requires to add to it. The version of both is
 * compared when either is installed or replaced, before anything stops.
 */
export interface Point<out Of, A, Target> extends Contract<PointId<Of>, Registry<A> & MadeByPoint>, Addressed<A, Declaring & Targeted<Target>> {
  readonly entry: Schema.Codec<A, unknown>
  /** For `listing`. */
  readonly target: Schema.Codec<Target, unknown>
  /** The registry to provide. It takes only what fits `entry`. Lives as long as the scope. */
  readonly make: (options?: RegistryLimits & ArrangeOptions<A>) => Effect.Effect<Registry<A> & MadeByPoint, never, Scope.Scope>
}
/** The same for implementations of a contract. */
export interface ImplementationPoint<out Of, Shape> extends Contract<PointId<Of>, ContractRegistry<Shape> & MadeByPoint>, Addressed<Shape, Declaring> {
  /** What is implemented. */
  readonly contract: Contract<unknown, Shape>
  readonly make: (options?: Omit<ContractOptions<unknown, Shape>, "name" | "contract" | "range">) => Effect.Effect<ContractRegistry<Shape> & MadeByPoint, never, Scope.Scope>
}
/** The versions that a plugin which adds to it may have been built with. Default: all of the major, or below 1.0.0 of the minor. */
interface Accepting { readonly accepts?: ContractRange }
/** The last part is the major version. */
type PointName = `${string}@${number}`
export interface PointOptions<A> extends Accepting {
  readonly version: ContractVersion
  /** What an entry is. */
  readonly entry: Schema.Codec<A, unknown>
  /** What a manifest says of an entry while its plugin sleeps, such as a title and a path. */
  readonly target?: Schema.Codec<unknown, unknown> | undefined
}


/**
 * Declares an extension point: `const Menu = ContributionRegistry.point("shell/menu@1", { version: "1.0.0", entry: MenuItem })`. Its owner provides `Menu` with `Menu.make()`, a plugin
 * requires `Menu` and calls `add`, and its manifest, an arrangement and a list name it with what it has for that. Raise the version as that of a contract: a minor one may add
 * optional fields to `entry`. Without JSON Schema, as for a function in an entry, the versions alone are compared.
 */
export function point<const Id extends PointName, A, Target>(id: Id, options: PointOptions<A> & { readonly target: Schema.Codec<Target, unknown> }): Point<Id, A, Target>
export function point<const Id extends PointName, A>(id: Id, options: PointOptions<A> & { readonly target?: undefined }): Point<Id, A, unknown>
export function point<const Id extends PointName, A>(id: Id, { accepts, entry, target = Schema.Unknown, version }: PointOptions<A> & { readonly target?: Schema.Codec<unknown, unknown> | undefined }): Point<Id, A, unknown> {
  const { arrangement, contribution } = addressed<A>(id)
  // A key is an effect that needs itself, and the check does not see that `Self` is the same while it is generic.
  // @effect-diagnostics-next-line missingEffectContext:off
  return Object.assign(pointed<PointId<Id>, Registry<A> & MadeByPoint, Members>(id, version, { add: { payload: entry, success: Schema.Void } }, accepts), {
    entry, target, arrangement, make: (options: RegistryLimits & ArrangeOptions<A> = {}) => Effect.map(make<A>({ ...options, name: id, schema: entry }), madeBy(id)),
    contribution: ({ target: given, ...declared }: Declaring & Targeted<unknown>): ManifestEntry => ({ ...contribution(declared), ...(given !== undefined && { target: Schema.encodeUnknownSync(target)(given) }) })
  })
}
/**
 * The extension point for those who implement `contract`: its owner calls them, itself or with a `Broker`. It has the version of the contract, and an id that follows from
 * that of the service, so that everybody who has the contract has the same.
 */
export const pointOf = <Self, Shape>(contract: Contract<Self, Shape>, { accepts }: Accepting = {}): ImplementationPoint<readonly ["implementations", Self], Shape> => {
  const id = implementationsOf(contract.name, contract.version)
  return Object.assign(pointed<PointId<readonly ["implementations", Self]>, ContractRegistry<Shape> & MadeByPoint, Members>(id, contract.version, contract.methods, accepts), {
    ...addressed<Shape>(id), contract, make: (options: Omit<ContractOptions<Self, Shape>, "name" | "contract" | "range"> = {}) => Effect.map(make({ ...options, name: id, contract, range: accepts ?? compatibleWith(contract.version) }), madeBy(id))
  })
}

/**
 * For `arrange` of `Bridger.make`: what the application makes of the entries that plugins add to the registry of that name, also when a plugin has made the
 * registry: `ContributionRegistry.arrangement<MenuItem>("shell/menu", (entry) => entry.id === "billing/trial" ? Option.none() : Option.some(entry))`. It comes after
 * the `arrange` of the registry itself. Nothing can check that the registry holds an `A`. `declared` does the same for what `listing` shows of plugins that sleep.
 */
export const arrangement = <A>(registry: string, arrange: (entry: RegistryEntry<A>) => Option.Option<Arranged<A>>, options?: Pick<Arrangement<A>, "declared">): Arrangement<A> => addressed<A>(registry).arrangement(arrange, options)

/** One that somebody made by hand says nothing of it: then it is that of the call. */
const realmShownBy = (reader: object): Effect.Effect<string> => readers.get(reader)?.realm ?? callingRealm

/**
 * `use` of an entry whose plugin may still sleep, as a menu does when somebody chooses one that `listing` shows as `Declared`: starts that plugin if the entry is
 * not there, and waits until it runs or stays down. `timeout` counts from when the entry is there.
 */
export const open = <A, B, E, R>(from: RegistryReader<A>, id: string, run: (value: A) => Effect.Effect<B, E, R>, options?: UseOptions): Effect.Effect<B, E | ContributionUnavailable | LeaseRevoked | LeaseTimeout | HostClosed, R> => Effect.gen(function* () {
  const link = yield* HostLink.reference, realm = yield* realmShownBy(from)
  if (Option.isSome(link) && Option.isNone(yield* from.get(id))) yield* link.value.awaitContributors(from.name, { realm, id })
  return yield* from.use(id, run, options)
})

/** An entry of a list, of a plugin that runs or of one whose code is not there yet. */
export type Listed<A, Target> =
  | { readonly _tag: "Present"; readonly entry: RegistryEntry<A> }
  /** Its plugin sleeps, or is about to run: `open` starts it. */
  | ({ readonly _tag: "Declared"; readonly id: string; readonly owner: PluginId; readonly target: Target } & EntryPlace)

/** Whether the plugin adds it once it is needed, so that a list shows it before. */
const isToCome = ({ status }: DeclaredContribution): boolean => {
  switch (status) {
    case "dormant": case "waking": case "idling": return true
    // One that runs and has not added it does not have it, or it is hidden.
    case "active": case "load-failed": case "refused": case "inactive": return false
  }
}
const placeIn = ({ after, before, priority = 0 }: Partial<EntryPlace>): EntryPlace => ({ priority, ...(before && { before }), ...(after && { after }) })
/** Where it stands once the application has arranged it; nothing when that hides it. What one arrangement leaves out is gone for the next, as with an entry that is there. */
const shownDeclared = (one: DeclaredContribution, arrangements: ReadonlyArray<Arrangement>): Option.Option<EntryPlace> => {
  const { after: _after, before: _before, ...its } = one
  return arrangements.reduce<Option.Option<EntryPlace>>((place, { declared, registry }) => declared ? Option.flatMap(place, (now) => Option.map(answerOf(`registry ${registry}: the \`declared\` of an arrangement`, one.id, () => declared({ ...its, ...now })), placeIn)) : place, Option.some(placeIn(one)))
}
const placeOf = <A>(listed: Listed<A, unknown>): Place => listed._tag === "Present" ? listed.entry : listed
/** What there is to tell of it, compared by identity. */
const factsOf = <A>(listed: Listed<A, unknown>): ReadonlyArray<unknown> => listed._tag === "Present" ? [listed.entry] : [listed.id, listed.owner.id, listed.owner.realm, JSON.stringify([listed.priority, listed.before, listed.after, listed.target])]
const isSameList = <A>(a: ReadonlyArray<Listed<A, unknown>>, b: ReadonlyArray<Listed<A, unknown>>) => a.length === b.length && a.every((x, i) => {
  const mine = factsOf(x), theirs = factsOf(present(b[i], "an entry of a list as long"))
  return mine.length === theirs.length && mine.every((fact, n) => fact === theirs[n])
})
/**
 * What is in the registry now, and what the manifests of plugins that sleep declare for it, in one order; then each newer list. So a menu shows
 * the pages of plugins that are not loaded. `target` is the schema of what a manifest says of such an entry; one that does not fit is left out, with a
 * warning. The `declared` of an `arrangement` sees them, and no `arrange` does. In code that no host runs, provide `HostLink.reference` with `Option.some(host.link)`: else only what is there is listed.
 */
export const listing = <A, Target>(from: RegistryReader<A>, target: Schema.Codec<Target, unknown>): Stream.Stream<ReadonlyArray<Listed<A, Target>>> => Stream.unwrap(Effect.gen(function* () {
  const realm = yield* realmShownBy(from), link = yield* HostLink.reference, warned = new Set<string>()
  const declared = Option.match(link, { onNone: () => Stream.make<[ReadonlyArray<DeclaredContribution>]>([]), onSome: ({ declaredChanges }) => declaredChanges(from.name) })
  const arrangements = Option.match(link, { onNone: () => [], onSome: ({ arrangements, arrangementsOf }) => [...arrangements, ...arrangementsOf(realm)] }).filter(({ registry }) => registry === from.name)
  const read = Effect.fnUntraced(function* (one: DeclaredContribution) {
    const { id, owner } = one, found = Schema.decodeUnknownOption(target)(one.target), place = `${owner.realm}/${owner.id}/${id}`
    if (Option.isSome(found)) return Option.toArray(Option.map(shownDeclared(one, arrangements), (place) => ({ _tag: "Declared" as const, id, ...place, owner, target: found.value })))
    if (!warned.has(place)) yield* Effect.logWarning(`Bridger: registry ${from.name}: the target that the manifest of plugin ${owner.id} declares for ${id} does not fit, so it is not listed`)
    warned.add(place)
    return []
  })
  return Stream.zipLatestWith(from.changes, declared, (view, all) => ({ view, all })).pipe(
    Stream.mapEffect(({ all, view: { entries } }) => Effect.map(
      Effect.forEach(all.filter((one) => isToCome(one) && hears(one.owner.realm, realm) && !entries.some(({ id }) => id === one.id)), read),
      (sleeping): ReadonlyArray<Listed<A, Target>> => inOrder([...entries.map((entry) => ({ _tag: "Present" as const, entry })), ...sleeping.flat()], placeOf))),
    Stream.changesWith(isSameList))
}))
