// One service that other plugins extend, because its owner lets them (references/core BEH-BR-345; ADR-BR-056).
import { Cause, type Context, Effect, Exit, Option, type Scope, Stream } from "effect"
import { extensionMismatch, providedBy, referenceProblem, type Contract, type ContractClaim, type Members } from "./Contract.js"
import * as ContributionRegistry from "./ContributionRegistry.js"
import { IncompatibleContract, type DuplicateContribution } from "./Errors.js"
import { extendableOf, isService, runningAs, viewOf, type Method, type Work } from "./internal/members.js"
import { contributorsUp } from "./internal/contributorsUp.js"
import { messagesOf } from "./Lifecycle.js"
import { ActivePlugin, nameOf } from "./Registration.js"
import { identified } from "./Telemetry.js"

type AnyStream = Stream.Stream<unknown, unknown, unknown>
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
export type Extensions<S> = ContributionRegistry.Registry<Extension<S>>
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
  readonly add: (id: string, extension: Extension<S>, options: ExtendOptions<S>) => Effect.Effect<void, DuplicateContribution | IncompatibleContract, Scope.Scope>
}
export interface Extensible<S, Registry = Extensions<S>> {
  /** Extensions come and go without a restart of whoever uses the service. */
  readonly registry: Registry
  /**
   * The service to provide. Each call goes through the extensions that there are for its realm when it begins, and keeps the plugin of
   * each while that one works. A lazy plugin whose manifest declares an extension is started first; one that is gone by then is passed over. A call fails with what the service declares and nothing else: when an
   * extension had to go in the middle of it, `LeaseRevoked` is a defect. The owner's own methods call each other without extensions.
   */
  readonly service: S
}

type Extending = Pick<ContributionRegistry.RegistryEntry<unknown>, "id" | "owner">
type Run<Made> = (...args: ReadonlyArray<unknown>) => Made
const isStep = (value: unknown): value is Method => typeof value === "function"

const opened = <I, S>(key: Context.Key<I, S>, inner: S, options: ContributionRegistry.RegistryOptions): Effect.Effect<Extensible<S> | Extensible<S, ContractExtensions<S>>, never, Scope.Scope> => Effect.gen(function* () {
  const { name = key.key } = options, members = extendableOf(inner)
  if (!isService(inner)) throw new Error(`extensible ${name}: a plain value has nothing to extend`)
  const contract = providedBy(key), wrong = referenceProblem(key, "provides")
  if (wrong !== undefined) throw new Error(`extensible ${name}: ${wrong}`)
  const registry = yield* ContributionRegistry.make<Extension<S>>({ ...options, name })

  const stepOf = (extension: object, member: string): Method | undefined => {
    const step: unknown = Object.hasOwn(extension, member) ? Reflect.get(extension, member) : undefined
    return isStep(step) ? step : undefined
  }
  /** Those that extend it for the realm of the call, with those whose plugin sleeps until then. */
  const extending = (member: string) => Effect.map(Effect.andThen(contributorsUp(name), registry.view), ({ entries }) => entries.filter(({ value }) => stepOf(value, member) !== undefined))
  /** The caller gets a defect of an extension as if it were one of the service: the log says whose it is. */
  const watched = ({ id, owner }: Extending, member: string) => {
    const passedOn = new Set<unknown>(), defectsOf = (cause: Cause.Cause<unknown>) => cause.reasons.filter(Cause.isDieReason)
    return {
      /** For what comes out of `next`: that is not its own. */
      ofNext: (cause: Cause.Cause<unknown>) => Effect.sync(() => { for (const { defect } of defectsOf(cause)) passedOn.add(defect) }),
      ofStep: (cause: Cause.Cause<unknown>) => Effect.suspend(() => {
        const own = defectsOf(cause).filter(({ defect }) => !passedOn.has(defect))
        if (own.length === 0) return Effect.void
        const log = Effect.logWarning(`Bridger: extension ${id} of ${name}${owner ? `, from plugin ${owner.id},` : ""} failed in ${member}: ${messagesOf(Exit.failCause(Cause.fromReasons(own))).join("; ")}`, cause)
        return owner ? identified(owner)(log) : log
      })
    }
  }
  const effect = (made: unknown, who: string): Work => {
    if (!Effect.isEffect(made)) throw new Error(`extensible ${name}: ${who} returned no Effect`)
    return made
  }
  const stream = (made: unknown, who: string): AnyStream => {
    if (!Stream.isStream(made)) throw new Error(`extensible ${name}: ${who} returned no Stream`)
    return made
  }

  /** `last` behind these extensions, the first of them outermost. `shown` makes of it what an extension gets as its `next`. */
  const effects = (member: string, [first, ...rest]: ReadonlyArray<Extending>, last: Run<Work>, shown: (run: Run<Work>) => unknown): Run<Work> => {
    if (first === undefined) return last
    const { id } = first, inside = effects(member, rest, last, shown)
    return (...args) => Effect.suspend(() => {
      // What the extension answers comes as a value, a failure too: any error beside that is one of the registry.
      const answered = registry.use(id, (extension) => {
        const step = stepOf(extension, member), { ofNext, ofStep } = watched(first, member)
        if (!step) return Effect.result(inside(...args))
        const next = shown((...given) => Effect.tapCause(inside(...given), ofNext))
        return Effect.result(Effect.tapCause(Effect.suspend(() => effect(step(next, ...args), `${member} of ${id}`)), ofStep))
      })
      return Effect.matchEffect(answered, {
        onFailure: (error) => error._tag === "ContributionUnavailable" ? inside(...args) : Effect.die(error),
        onSuccess: Effect.fromResult
      })
    })
  }
  const streams = (member: string, [first, ...rest]: ReadonlyArray<Extending>, last: Run<AnyStream>): Run<AnyStream> => {
    if (first === undefined) return last
    const { id } = first, inside = streams(member, rest, last)
    return (...args) => Stream.unwrap(Effect.match(registry.acquire(id), {
      onFailure: () => inside(...args),
      onSuccess: (extension) => {
        const step = stepOf(extension, member), { ofNext, ofStep } = watched(first, member)
        if (!step) return inside(...args)
        const next: Run<AnyStream> = (...given) => Stream.tapCause(inside(...given), ofNext)
        return Stream.tapCause(Stream.suspend(() => stream(step(next, ...args), `${member} of ${id}`)), ofStep)
      }
    }))
  }

  const service = viewOf(inner, {
    method: (member, method) => (args) => {
      const call: Method = (...given) => Reflect.apply(method, inner, given), made = call(...args)
      if (Effect.isEffect(made)) return runningAs(made, Effect.flatMap(extending(member), (found) =>
        found.length === 0 ? made : effects(member, found, (...given) => effect(call(...given), member), (run) => run)(...args)))
      if (Stream.isStream(made)) return Stream.unwrap(Effect.map(extending(member), (found) =>
        found.length === 0 ? made : streams(member, found, (...given) => stream(call(...given), member))(...args)))
      return made
    },
    work: (work, member) => Effect.flatMap(extending(member), (found) => effects(member, found, () => work, (run) => run())())
  })
  /** The members that it changes. */
  const extendedBy = (id: string, extension: Extension<S>) => {
    const names = Object.keys(extension), unknown = names.find((member) => !members.has(member) || !stepOf(extension, member))
    if (unknown !== undefined) throw new Error(`extensible ${name}: ${id} extends ${unknown}, which is none of ${[...members].sort().join(", ")}, or not by a function`)
    if (names.length === 0) throw new Error(`extensible ${name}: ${id} extends nothing`)
    return names
  }
  const unchecked: Extensions<S>["add"] = (id, extension, options) => Effect.suspend(() => {
    extendedBy(id, extension)
    return registry.add(id, extension, options)
  })
  if (!contract) return { service, registry: { ...registry, add: unchecked } }
  /** Untyped code may leave the claim out. */
  const checked = (id: string, extension: Extension<S>, { extends: claim, ...options }: Partial<ExtendOptions<S>> = {}) => Effect.gen(function* () {
    const extended = extendedBy(id, extension)
    const problem = claim && referenceProblem(claim, "provides")
    if (problem !== undefined) throw new Error(`extensible ${name}: what ${id} extends: ${problem}`)
    const mismatch = extensionMismatch(claim && providedBy(claim), contract, extended), plugin = Option.getOrUndefined(yield* ActivePlugin)
    if (mismatch) return yield* new IncompatibleContract({ serviceId: contract.serviceId, dependent: { registry: name }, provider: plugin ? nameOf(plugin.registration) : "application", required: contract.version, ...mismatch })
    return yield* registry.add(id, extension, options)
  })
  return { service, registry: { ...registry, add: checked } }
})

/**
 * Lives as long as the scope, as the registry does. A method is called once to see what it returns, and does its work only when that runs, as any
 * that returns an `Effect` should. With a contract in place of the key, whoever extends the service says for which version, and that is checked.
 */
export function make<Self, S, M extends Members>(contract: Contract<Self, S, M>, inner: NoInfer<S>, options?: ContributionRegistry.RegistryOptions): Effect.Effect<Extensible<S, ContractExtensions<S>>, never, Scope.Scope>
export function make<I, S>(key: Context.Key<I, S>, inner: NoInfer<S>, options?: ContributionRegistry.RegistryOptions): Effect.Effect<Extensible<S>, never, Scope.Scope>
export function make<I, S>(key: Context.Key<I, S>, inner: S, options: ContributionRegistry.RegistryOptions = {}): Effect.Effect<Extensible<S> | Extensible<S, ContractExtensions<S>>, never, Scope.Scope> {
  return opened(key, inner, options)
}
