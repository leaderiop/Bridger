// `definePlugin`: core's `Plugin.define` for a build written as a function that returns an Effect of what the plugin provides (references/kit behaviour 01).
import { Plugin } from "@bridger/core"
import { Context, Effect, Layer, Predicate, type Scope, type Stream } from "effect"

type Keys = Plugin.Keys
/** The services that a plugin provides, each under the name by which `make` returns it. */
type Provided = Readonly<Record<string, Keys[number]>>
type Fields = Readonly<Record<string, unknown>>

type ShapeOf<K> = K extends Context.Key<unknown, infer S> ? S : never
/** What `make` returns for `provides`. */
type Implementation<P> = [keyof P] extends [never] ? void : { readonly [N in keyof P]: ShapeOf<P[N]> }
type ListOf<P> = [keyof P] extends [never] ? readonly [] : ReadonlyArray<P[keyof P]>

/** What `make` is given: `Plugin.Config`, without a way to read a volatile field that is out of date. */
export interface MakeContext<C, V extends string = never> {
  /** Decoded at the start of the activation. It lacks the volatile fields: they are read from `current` or `changes`. */
  readonly config: Plugin.ConfigShape<C, V>["value"]
  /** The latest configuration, all of it. */
  readonly current: Effect.Effect<C>
  /** The current value first, then every change, latest-wins. */
  readonly changes: Stream.Stream<C>
}
type Make<A, E, R, C, V extends string> = (context: MakeContext<C, V>) => Effect.Effect<A, E, R>

type OptionalsOf<O extends Keys> = O[number] extends infer X ? (X extends Context.Key<infer I, unknown> ? Plugin.Optional<I> : never) : never
/** All that `Plugin.define` lets a build use, and the scope that `Layer.effect` gives it. */
type Allowed<R extends Keys, O extends Keys, C, V extends string> = Plugin.IdentifiersOf<R> | OptionalsOf<O> | Plugin.Runtime | Plugin.Config<C, V> | Scope.Scope

// The messages below replace the type of `make` when it does not fit, so that the compiler's one line says what is wrong.
type Named<I> = I extends { readonly key: infer K extends string } ? K : "a service without a literal key"
type Undeclared<I> = I extends Plugin.Optional<infer J> ? `Plugin.Optional(${Named<J>}), which optional does not list`
  : I extends Plugin.Config<infer _C, infer _V> ? "a Plugin.Config of another type than config decodes to, or with other fields than volatile lists" : `${Named<I>}, which requires does not list`
type Text<N> = N extends string ? N : "a member"
/** The members of `S` that `A` lacks or has with another type. */
type Faults<A, S> = S extends object ? { [N in keyof S]-?: N extends keyof A ? A[N] extends S[N] ? never : `${Text<N>} has another type` : `${Text<N>} is missing` }[keyof S] : "it has another type"
type Mismatch<A, P> = [keyof P] extends [never] ? "make returns a value, but the definition has no provides"
  : { [N in keyof P & string]: N extends keyof A ? A[N] extends ShapeOf<P[N]> ? never : `make does not return ${Named<P[N]>} as ${N}: ${Faults<A[N], ShapeOf<P[N]>>}` : `make does not return ${Named<P[N]>} as ${N}` }[keyof P & string]
/** What `make` returns that `provides` does not name. */
type Unnamed<A, P> = [keyof P] extends [never] ? never : Exclude<keyof A, keyof P>
type Problem<Id extends string, M, P, Uses> = M extends Effect.Effect<infer A, unknown, infer R>
  ? `${Id}: ${[R] extends [Uses] ? [Unnamed<A, P>] extends [never] ? Mismatch<A, P> : `make returns ${Text<Unnamed<A, P>>}, which provides does not name` : `make uses ${Undeclared<Exclude<R, Uses>>}`}` : `${Id}: make is not a function that returns an Effect`

/** What `make` returns, if it is a function. */
type Made<M> = M extends (...args: never) => infer X ? X : "no function"
/** Compared by itself: an `Effect` of anything is assignable to an `Effect<void>`. */
type SuccessOf<M> = M extends Effect.Effect<infer A, unknown, unknown> ? A : never
/**
 * `M` is the type of `make` as written, and `Fits` what it has to be. While `M` is still unknown, `Fits` types the parameters
 * inside `make`. The check has this form, one conditional and no `infer`, so that it also holds for a `provides` or `requires` that is generic.
 */
type Checked<Id extends string, M, P, Uses, Fits> = [unknown] extends [M] ? Fits
  : [Made<M>, SuccessOf<Made<M>>, Unnamed<SuccessOf<Made<M>>, P>] extends [Effect.Effect<unknown, unknown, Uses>, Implementation<P>, never] ? Fits & M : Problem<Id, Made<M>, P, Uses>

export interface PluginSpec<Id extends string, Requires extends Keys, P extends Provided, C, Raw, Optionals extends Keys, V extends string>
  extends Omit<Plugin.PluginDefinition<Requires, ListOf<P>, unknown, C, Raw, Optionals>, "id" | "requires" | "provides" | "volatile" | "build"> {
  readonly id: Id
  /** Default: none. */
  readonly requires?: Requires
  /** The keys of the services, each under a name of your choice, by which `make` returns it. Default: none, and `make` returns nothing. */
  readonly provides?: P
  /** Top-level `config` fields that may change without a restart. */
  readonly volatile?: ReadonlyArray<V>
}

/**
 * Defines a plugin whose services `make` returns. The result is what `Plugin.define` returns for a `Layer` that provides them; for
 * a layer that you have already, use that. `make` stands beside the definition and not in it, as only then the compiler knows the
 * types of the parameters of the methods that it returns.
 * A service that only a returned method reaches, at call time, is invisible to the compiler and must still be listed in `requires`.
 */
export function definePlugin<const Id extends string, E, M, const P extends Provided = {}, const Requires extends Keys = readonly [], const Optionals extends Keys = readonly [], C = void, Raw = never, const V extends Plugin.FieldOf<C> = never>(
  definition: PluginSpec<Id, Requires, P, C, Raw, Optionals, V>,
  make: Checked<Id, M, NoInfer<P>, Allowed<NoInfer<Requires>, NoInfer<Optionals>, NoInfer<C>, NoInfer<V>>, Make<Implementation<NoInfer<P>>, E, Allowed<NoInfer<Requires>, NoInfer<Optionals>, NoInfer<C>, NoInfer<V>>, NoInfer<C>, V>>
): Plugin.Plugin<Requires, ListOf<P>, E, C, Raw, Optionals, V>
// The types of the fields are lost from here on, which takes no assertion: this overload is not visible to callers.
export function definePlugin({ provides = {}, requires = [], volatile, ...rest }: PluginSpec<string, Keys, Provided, Fields, unknown, Keys, string>, make: Make<unknown, unknown, unknown, Fields, never>): Plugin.Any {
  const made = Effect.flatMap(Plugin.Config<Fields>(), ({ value, current, changes }) => make({ config: value, current, changes }))
  // A service that is missing all the same is left out, and the host reports it.
  const build = Layer.effectContext(Effect.map(made, (services) => Context.makeUnsafe<unknown>(new Map(
    Object.entries(provides).flatMap(([name, { key }]) => Predicate.hasProperty(services, name) ? [[key, services[name]]] : [])
  ))))
  const plugin = Plugin.define({ ...rest, requires, provides: Object.values(provides), build })
  // `Fields` names no field, so the names can only be added to what is defined already.
  return volatile ? { ...plugin, volatile } : plugin
}
