// One service that other plugins extend, because its owner lets them (references/core BEH-BR-168; ADR-BR-056).
import { Context, Duration, Effect, Option, Predicate, type Scope, Stream } from "effect"
import { extended, extensionMismatch, providedBy, referenceProblem, type Contract, type ContractClaim, type Members } from "./Contract.js"
import * as ContributionRegistry from "./ContributionRegistry.js"
import { IncompatibleContract, type ContributionUnavailable, type DuplicateContribution, type LeaseRevoked } from "./Errors.js"
import { extendableOf, isService, runningAs, viewOf, type AnyStream, type Method, type Work } from "./internal/members.js"
import { MandatoryInterception } from "./Interception.js"
import { nobodys } from "./internal/blame.js"
import { addressed, type Addressed, type Declaring } from "./internal/addressed.js"
import { readers, type Holder } from "./internal/contributors.js"
import { contributorsUp } from "./internal/contributorsUp.js"
import { ActivePlugin, nameOf } from "./Registration.js"
import { isPositiveFinite } from "./internal/duration.js"
import { effectFrom, memberCalls, streamFrom } from "./internal/memberCall.js"
import { ownTime } from "./internal/ownTime.js"
import { present } from "./internal/present.js"
import { extensionsOf } from "./internal/pointName.js"
import type { ByMember, Runs } from "./internal/work.js"

/** What stands in front of a member. `next` comes first, as a caller can leave optional arguments out. */
type Step<M> = M extends (...args: infer Args) => infer Made ? [Made] extends [Work | AnyStream] ? (next: M, ...args: Args) => Made : never
  : M extends Work ? (next: M) => M : never
/**
 * What a plugin puts in front of members of a service: methods that return an `Effect` or a `Stream`, and members that are an
 * `Effect`. `next` is the member as it was: call it with the same arguments or with others, more than once or not at all. It has the
 * types of the member, so whoever uses the service still gets what its owner has promised.
 */
export type Extension<S> = { readonly [K in keyof S as [Step<S[K]>] extends [never] ? never : K]?: Step<S[K]> }
/** The extension point: what the owner provides beside the service, and a plugin requires to extend it. The lowest `priority` is the first to see a call. */
export interface Extensions<S> extends Omit<ContributionRegistry.Registry<Extension<S>>, "add"> {
  /** As `add` of any registry. */
  readonly add: <X extends Extension<S>>(id: string, extension: X & Runs<X, Extension<S>>, options?: ContributionRegistry.AddOptions) => Effect.Effect<void, DuplicateContribution, Scope.Scope>
}
export interface ExtendOptions<S> extends ContributionRegistry.AddOptions {
  /** The contract of the service that the extension was written for: the extender's own copy. */
  readonly extends: ContractClaim<unknown, S>
}
/** The extension point of a service with a contract. */
export interface ContractExtensions<S> extends Omit<Extensions<S>, "add"> {
  /**
   * As `add` of any registry, but fails with `IncompatibleContract` unless each member that the extension changes has the same schemas in
   * `extends` as in the owner's contract; for a member without schemas, unless both are of the same minor version.
   */
  readonly add: <X extends Extension<S>>(id: string, extension: X & Runs<X, Extension<S>>, options: ExtendOptions<S>) => Effect.Effect<void, DuplicateContribution | IncompatibleContract, Scope.Scope>
}
export interface Extensible<S, Registry = Extensions<S>> {
  /** Extensions come and go without a restart of whoever uses the service. */
  readonly registry: Registry
  /**
   * The service to provide. Each call goes through the extensions that there are for its realm when it begins, and keeps the plugin of
   * each while that one works. A lazy plugin whose manifest declares an extension is started first; one that is gone by its turn is passed over, unless it is `required`, or of a plugin in `requiredFrom`. A call fails with what the service declares and nothing else: when an
   * extension had to go in the middle of it, `LeaseRevoked` is a defect. The owner's own methods call each other without extensions, unless they do so through `extended`.
   */
  readonly service: S
}

export interface ExtensibleOptions extends ContributionRegistry.RegistryOptions {
  /**
   * How long an extension may take for itself, in one call of a member that is an `Effect` or returns one: the time inside `next` is not its own, and a `Stream` has no limit.
   * After that it is interrupted, and the call ends with a defect that names it. Default: no limit, so that one that hangs holds up its callers.
   */
  readonly stepTimeout?: Duration.Input
  /**
   * The ids of the extensions that the service must not go without, such as a tax or a limit. A call is a defect that names the one which is not there: when the call begins, whatever that one extends,
   * and again at its turn. That is before the work of the owner, but after what those in front of it have done by then. An id says nothing of who has added it: for that there is `requiredFrom`.
   */
  readonly required?: ReadonlyArray<string>
  /**
   * The ids of the plugins that must have an extension, whatever its id, as in `Event.check`: anybody can add one with an id of `required`. A call is a defect that names the plugin which has none
   * as the call begins. Each that such a plugin has then is required at its turn, and one that another plugin has added in its place does not stand in for it.
   */
  readonly requiredFrom?: ReadonlyArray<string>
}

type Extending = Pick<ContributionRegistry.RegistryEntry<unknown>, "id" | "owner">
type Run<Made> = (...args: ReadonlyArray<unknown>) => Made
const isStep = (value: unknown): value is Method => typeof value === "function"

const nameOfPoint = (key: Context.Key<unknown, unknown>): string => {
  const contract = providedBy(key)
  return extensionsOf(contract?.name ?? key.key, contract?.version)
}
export interface ExtendedMembers<S> {
  /** Those that the plugin extends. Their schemas have to be the same as the owner's. Default: all. */
  readonly members?: ReadonlyArray<keyof Extension<S> & string>
}
/** The identifier of the extension point of the service `Self`. */
export type ExtensionsOf<Self> = ContributionRegistry.PointId<readonly ["extensions", Self]>
/** The key of an extension point, with what an application and a manifest say of it. */
export interface Point<Self, S> extends Context.Key<ExtensionsOf<Self>, Extensions<S>>, Addressed<Extension<S>, Declaring> {}
/** The same of a service with a contract. */
export interface ContractPoint<Self, S> extends Contract<ExtensionsOf<Self>, ContractExtensions<S>>, Addressed<Extension<S>, Declaring> {}
/**
 * The key for the extension point of a service: its owner, or the application with `opening`, provides the `registry` under it, and whoever extends the service requires it. It follows
 * from the key of the service, so an extension works in every application that has opened that. With a contract it has the version of that, and both sides are compared when either is installed or replaced:
 * a plugin that extends says in `members` what, so that a change of another member is no reason to refuse it.
 */
export function pointOf<Self, S, M extends Members>(contract: Contract<Self, S, M>, options?: ExtendedMembers<S>): ContractPoint<Self, S>
export function pointOf<I, S>(key: Context.Key<I, S>): Point<I, S>
export function pointOf<I, S>(key: Context.Key<I, S> | Contract<I, S>, { members }: ExtendedMembers<S> = {}): Context.Key<ExtensionsOf<I>, Extensions<S> | ContractExtensions<S>> & Addressed<Extension<S>, Declaring> {
  const id = nameOfPoint(key)
  const own = "methods" in key ? extended<ExtensionsOf<I>, ContractExtensions<S>>(id, key, members ?? key.descriptor.methods)
    : Context.Service<ExtensionsOf<I>, Extensions<S>>(id)
  // A key is an effect that needs itself, and the check does not see that `Self` is the same while it is generic.
  // @effect-diagnostics-next-line missingEffectContext:off
  return Object.assign(own, addressed<Extension<S>>(id))
}

interface Opened<S> {
  readonly registry: Extensions<S> | ContractExtensions<S>
  /** The service with all that extends it. */
  readonly extend: (inner: S) => S
}
const opened = Effect.fnUntraced(function*<I, S>(key: Context.Key<I, S>, { required = [], requiredFrom = [], stepTimeout, ...options }: ExtensibleOptions): Effect.fn.Return<Opened<S>, never, Scope.Scope> {
  const { name = key.key } = options, contract = providedBy(key), wrong = referenceProblem(key, "provides")
  /** What can be extended, once that is known: a service without a contract has to be there for that. */
  let members: ReadonlySet<string> | undefined = contract && new Set(contract.methods)
  if (wrong !== undefined) throw new Error(`extensible ${name}: ${wrong}`)
  const limit = stepTimeout === undefined ? undefined : Duration.fromInputUnsafe(stepTimeout)
  if (limit && !isPositiveFinite(limit)) throw new Error(`extensible ${name}: \`stepTimeout\` must be more than 0, and end`)
  const registry = yield* ContributionRegistry.make<Extension<S>>({ name: nameOfPoint(key), ...options })

  const stepOf = (extension: unknown, member: string): Method | undefined => {
    const step: unknown = Predicate.isObjectKeyword(extension) && Object.hasOwn(extension, member) ? Reflect.get(extension, member) : undefined
    return isStep(step) ? step : undefined
  }
  const notAMember = (id: string, member: string) => `extensible ${name}: ${id} extends ${member}, which is none of ${[...members ?? []].sort().join(", ")}, or not by a function`
  /** The entries of which it has been said that they extend what the service does not have. */
  const told = new WeakSet<object>()
  /** Nobody's mistake, so that it is not laid to an extension of another service that makes the call. */
  const lacking = (member: string, missing: ReadonlyArray<string>) => Effect.suspend(() => nobodys(new Error(`extensible ${name}: ${member} needs ${missing.join(" and ")}, which is not there`)))
  /** Those that extend it for the realm of the call, with those whose plugin sleeps until then. */
  const extending = Effect.fnUntraced(function* (member: string) {
    yield* contributorsUp(registry.name)
    const { entries } = yield* registry.view
    for (const entry of entries) {
      const unknown = Object.keys(entry.value).find((name) => members && !members.has(name))
      if (unknown === undefined || told.has(entry)) continue
      told.add(entry)
      yield* Effect.logWarning(`Bridger: ${notAMember(entry.id, unknown)}`)
    }
    const missing = [
      ...required.filter((id) => !entries.some((entry) => entry.id === id)).map((id) => `the extension ${id}`),
      ...requiredFrom.filter((plugin) => !entries.some(({ owner }) => owner?.id === plugin)).map((plugin) => `an extension of plugin ${plugin}`)
    ]
    if (missing.length > 0) return yield* lacking(member, missing)
    return entries.filter(({ value }) => stepOf(value, member) !== undefined)
  })
  const callsIn = (reader: Holder) => memberCalls(reader, {
    service: `extensible ${name}`, contribution: (id) => `extension ${id} of ${name}`,
    endless: (id, member) => `in ${id}, ${member} calls itself through the service, without an end: call \`next\` for the member as it was`
  })
  const anybodys = callsIn(registry), { ofPlugin } = present(readers.get(registry), "the registry of a reader")
  const callsOf = new Map(requiredFrom.map((plugin) => [plugin, callsIn(ofPlugin(plugin))]))
  /** How it is called, and what the call misses when it has gone by its turn; nothing of one that the service can go without. One that is required of its plugin is only found if it is still of that. */
  const askedAs = ({ id, owner }: Extending) => {
    const calls = owner && callsOf.get(owner.id)
    return calls ? { calls, missed: `the extension ${id} of plugin ${owner.id}` } : { calls: anybodys, missed: required.includes(id) ? `the extension ${id}` : undefined }
  }

  /** The turn of one that was there when the call began. If it has gone since, the call goes on `behind` it, unless it would be `missed`: that one is started again when it only sleeps. */
  const turnOf = <A, R>(missed: string | undefined, member: string, use: Effect.Effect<A, ContributionUnavailable | LeaseRevoked, R>, behind: () => A): Effect.Effect<A, never, R> => {
    const unlessGone = <B, R2>(gone: Effect.Effect<B, never, R2>) => Effect.catchTags(use, { ContributionUnavailable: () => gone, LeaseRevoked: nobodys })
    return missed === undefined ? unlessGone(Effect.sync(behind)) : unlessGone(Effect.andThen(contributorsUp(registry.name), unlessGone(lacking(member, [missed]))))
  }

  /** `last` behind these extensions, the first of them outermost. `shown` makes of it what an extension gets as its `next`. */
  const effects = (member: string, [first, ...rest]: ReadonlyArray<Extending>, last: Run<Work>, shown: (run: Run<Work>) => unknown): Run<Work> => {
    if (first === undefined) return last
    const inside = effects(member, rest, last, shown), { calls, missed } = askedAs(first)
    return (...args) => Effect.suspend(() => Effect.flatten(turnOf(missed, member, Effect.map(calls.effect(first, member, (extension, passedOn) => {
      const step = stepOf(extension, member), behind = (...given: ReadonlyArray<unknown>) => Effect.tapCause(inside(...given), passedOn)
      if (!step) return behind(...args)
      if (!limit) return step(shown(behind), ...args)
      return ownTime(limit, () => new Error(`it took more than ${Duration.format(limit)} for itself`), (away) =>
        Effect.suspend(() => effectFrom(step(shown((...given) => away(behind(...given))), ...args), `extensible ${name}: ${member} of ${first.id}`)))
    }), Effect.fromResult), () => inside(...args))))
  }
  const streams = (member: string, [first, ...rest]: ReadonlyArray<Extending>, last: Run<AnyStream>): Run<AnyStream> => {
    if (first === undefined) return last
    const inside = streams(member, rest, last), { calls, missed } = askedAs(first)
    return (...args) => Stream.unwrap(turnOf(missed, member, calls.stream(first, member, (extension, passedOn) => {
      const step = stepOf(extension, member), behind = (...given: ReadonlyArray<unknown>) => Stream.tapCause(inside(...given), passedOn)
      return step ? step(behind, ...args) : behind(...args)
    }), () => inside(...args)))
  }

  const extend = (inner: S): S => {
    if (!isService(inner)) throw new Error(`extensible ${name}: a plain value has nothing to extend`)
    members = extendableOf(inner)
    return viewOf(inner, {
      method: (member, method) => (args) => {
        const call: Method = (...given) => Reflect.apply(method, inner, given), made = call(...args)
        if (Effect.isEffect(made)) return runningAs(made, Effect.flatMap(extending(member), (found) =>
          found.length === 0 ? made : effects(member, found, (...given) => effectFrom(call(...given), `extensible ${name}: ${member}`), (run) => run)(...args)))
        if (Stream.isStream(made)) return Stream.unwrap(Effect.map(extending(member), (found) =>
          found.length === 0 ? made : streams(member, found, (...given) => streamFrom(call(...given), `extensible ${name}: ${member}`))(...args)))
        return made
      },
      work: (work, member) => Effect.flatMap(extending(member), (found) => effects(member, found, () => work, (run) => run())())
    })
  }
  /** The members that it changes. */
  const extendedBy = (id: string, extension: Extension<S>) => {
    const names = Object.keys(extension), unknown = names.find((member) => members?.has(member) === false || !stepOf(extension, member))
    if (unknown !== undefined) throw new Error(notAMember(id, unknown))
    if (names.length === 0) throw new Error(`extensible ${name}: ${id} extends nothing`)
    return names
  }
  const unchecked: Extensions<S>["add"] = (id, extension, options) => Effect.suspend(() => {
    extendedBy(id, extension)
    return registry.add(id, extension, options)
  })
  if (!contract) return { extend, registry: { ...registry, add: unchecked } }
  /** Untyped code may leave the claim out. */
  const checked = Effect.fnUntraced(function* (id: string, extension: Extension<S>, { extends: claim, ...options }: Partial<ExtendOptions<S>> = {}) {
    const extended = extendedBy(id, extension)
    const problem = claim && referenceProblem(claim, "provides")
    if (problem !== undefined) throw new Error(`extensible ${name}: what ${id} extends: ${problem}`)
    const mismatch = extensionMismatch(claim && providedBy(claim), contract, extended), plugin = Option.getOrUndefined(yield* ActivePlugin)
    if (mismatch) return yield* new IncompatibleContract({ serviceId: contract.serviceId, dependent: { registry: name }, provider: plugin ? nameOf(plugin.registration) : "application", required: contract.version, ...mismatch })
    return yield* registry.add(id, extension, options)
  })
  return { extend, registry: { ...registry, add: checked } }
})

/**
 * The service as its owner has it. A method of it that calls another as `extended().priceOf(item)` gets what the extensions make of that; called directly, it is the
 * owner's own: `(extended) => ({ priceOf, total: (items) => sum(items, extended().priceOf) })`.
 */
export type Own<S> = (extended: () => S) => S & ByMember<S>
/**
 * Lives as long as the scope, as the registry does. A method is called once to see what it returns, and does its work only when that runs, as any
 * that returns an `Effect` should. With a contract in place of the key, whoever extends the service says for which version, and that is checked.
 */
// One signature for both: with one for each, the parameters of a method that `Effect.fn` makes would be `any`, as the compiler takes them from the first that it tries.
export function make<I, S, K extends Context.Key<I, S>>(key: K & Context.Key<I, S>, own: Own<NoInfer<S>>, options?: ExtensibleOptions): Effect.Effect<Extensible<S, K extends Contract<I, S> ? ContractExtensions<S> : Extensions<S>>, never, Scope.Scope>
export function make<I, S>(key: Context.Key<I, S>, own: Own<S>, options: ExtensibleOptions = {}): Effect.Effect<Extensible<S, Extensions<S> | ContractExtensions<S>>, never, Scope.Scope> {
  return Effect.map(opened(key, options), ({ extend, registry }) => {
    let extended: { readonly service: S } | undefined
    const service = extend(own(() => {
      if (!extended) throw new Error(`extensible ${options.name ?? key.key}: its own service asks for the extended one before it is there: do so in a method`)
      return extended.service
    }))
    extended = { service }
    return { registry, service }
  })
}

export interface Opening<S, Registry = Extensions<S>> {
  /** For `mandatoryInterceptions` of the host, or of a realm: it puts the extensions around the service, whichever plugin provides that. */
  readonly interception: MandatoryInterception<S>
  /** For the plugins that extend it: provide it in the `base`, under a key of its own. */
  readonly registry: Registry
}
/**
 * Opens a service that its own plugin has not opened, for an application that wants others to extend it. It is `make` without the service, which may come and go:
 * whoever gets it from the host gets it with the extensions, but for the plugin that provides it: its methods call each other as they were, so an extension of `priceOf` does not show in its `total`. Until the service is there, nobody can tell whether an extension names a member
 * that it does not have; then a warning does.
 */
export function opening<Self, S, M extends Members>(contract: Contract<Self, S, M>, options?: ExtensibleOptions): Effect.Effect<Opening<S, ContractExtensions<S>>, never, Scope.Scope>
export function opening<I, S>(key: Context.Key<I, S>, options?: ExtensibleOptions): Effect.Effect<Opening<S>, never, Scope.Scope>
export function opening<I, S>(key: Context.Key<I, S>, options: ExtensibleOptions = {}): Effect.Effect<Opening<S, Extensions<S> | ContractExtensions<S>>, never, Scope.Scope> {
  return Effect.map(opened(key, options), ({ extend, registry }) => ({ registry, interception: MandatoryInterception.replace(key, extend, { id: `extensible ${options.name ?? key.key}` }) }))
}
