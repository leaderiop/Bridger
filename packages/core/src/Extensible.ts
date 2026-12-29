// One service that other plugins extend, because its owner lets them (references/core BEH-BR-345; ADR-BR-056).
import { type Context, Effect, type Scope, Stream } from "effect"
import * as ContributionRegistry from "./ContributionRegistry.js"
import { ContributionUnavailable } from "./Errors.js"
import { extendableOf, isService, runningAs, viewOf, type Method, type Work } from "./internal/members.js"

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
export interface Extensible<S> {
  /** Extensions come and go without a restart of whoever uses the service. */
  readonly registry: Extensions<S>
  /**
   * The service to provide. Each call goes through the extensions that there are for its realm when it begins, and keeps the plugin of
   * each while that one works. One that is gone by then is passed over. Beside what the service declares, a call can fail with
   * `LeaseRevoked`, when an extension had to go. The owner's own methods call each other without extensions.
   */
  readonly service: S
}

type Run<Made> = (...args: ReadonlyArray<unknown>) => Made
const isStep = (value: unknown): value is Method => typeof value === "function"

/** Lives as long as the scope, as the registry does. A method is called once to see what it returns, and does its work only when that runs, as any that returns an `Effect` should. */
export const make = <I, S>(key: Context.Key<I, S>, inner: NoInfer<S>, options: ContributionRegistry.RegistryOptions = {}): Effect.Effect<Extensible<S>, never, Scope.Scope> => Effect.gen(function* () {
  const { name = key.key } = options, members = extendableOf(inner)
  if (!isService(inner)) throw new Error(`extensible ${name}: a plain value has nothing to extend`)
  const registry = yield* ContributionRegistry.make<Extension<S>>({ ...options, name })

  const stepOf = (extension: object, member: string): Method | undefined => {
    const step: unknown = Object.hasOwn(extension, member) ? Reflect.get(extension, member) : undefined
    return isStep(step) ? step : undefined
  }
  /** Those that extend it for the realm of the call, by id. */
  const extending = (member: string) => Effect.map(registry.view, ({ entries }) => entries.flatMap(({ id, value }) => stepOf(value, member) ? [id] : []))
  const effect = (made: unknown, who: string): Work => {
    if (!Effect.isEffect(made)) throw new Error(`extensible ${name}: ${who} returned no Effect`)
    return made
  }
  const stream = (made: unknown, who: string): AnyStream => {
    if (!Stream.isStream(made)) throw new Error(`extensible ${name}: ${who} returned no Stream`)
    return made
  }

  /** `last` behind the extensions of these ids, the first of them outermost. `shown` makes of it what an extension gets as its `next`. */
  const effects = (member: string, [id, ...rest]: ReadonlyArray<string>, last: Run<Work>, shown: (run: Run<Work>) => unknown): Run<Work> => {
    if (id === undefined) return last
    const inside = effects(member, rest, last, shown)
    return (...args) => Effect.suspend(() => {
      // The extension may itself fail with `ContributionUnavailable`: that is its answer, and no sign that it is gone.
      let isThere = false
      return Effect.catchIf(registry.use(id, (extension) => {
        isThere = true
        const step = stepOf(extension, member)
        return step ? effect(step(shown(inside), ...args), `${member} of ${id}`) : inside(...args)
      }), (error) => !isThere && error instanceof ContributionUnavailable, () => inside(...args))
    })
  }
  const streams = (member: string, [id, ...rest]: ReadonlyArray<string>, last: Run<AnyStream>): Run<AnyStream> => {
    if (id === undefined) return last
    const inside = streams(member, rest, last)
    return (...args) => Stream.unwrap(Effect.match(registry.acquire(id), {
      onFailure: () => inside(...args),
      onSuccess: (extension) => {
        const step = stepOf(extension, member)
        return step ? stream(step(inside, ...args), `${member} of ${id}`) : inside(...args)
      }
    }))
  }

  const service = viewOf(inner, {
    method: (member, method) => (args) => {
      const call: Method = (...given) => Reflect.apply(method, inner, given), made = call(...args)
      if (Effect.isEffect(made)) return runningAs(made, Effect.flatMap(extending(member), (ids) =>
        ids.length === 0 ? made : effects(member, ids, (...given) => effect(call(...given), member), (run) => run)(...args)))
      if (Stream.isStream(made)) return Stream.unwrap(Effect.map(extending(member), (ids) =>
        ids.length === 0 ? made : streams(member, ids, (...given) => stream(call(...given), member))(...args)))
      return made
    },
    work: (work, member) => Effect.flatMap(extending(member), (ids) => effects(member, ids, () => work, (run) => run())())
  })
  return {
    service,
    registry: {
      ...registry,
      add: (id, extension, options) => Effect.suspend(() => {
        const names = Object.keys(extension), unknown = names.find((member) => !members.has(member) || !stepOf(extension, member))
        if (unknown !== undefined) throw new Error(`extensible ${name}: ${id} extends ${unknown}, which is none of ${[...members].sort().join(", ")}, or not by a function`)
        if (names.length === 0) throw new Error(`extensible ${name}: ${id} extends nothing`)
        return registry.add(id, extension, options)
      })
    }
  }
})
