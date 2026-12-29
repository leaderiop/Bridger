// `definePlugin`: core's `Plugin.define` for a build written as an Effect that returns what the plugin provides (references/kit behaviour 01).
import { Plugin } from "@bridger/core"
import { Context, Effect, Layer, Predicate, type Scope, type Stream } from "effect"

type Keys = Plugin.Keys
type Key = Keys[number]
type KeyRecord = Readonly<Record<string, Key>>
type Fields = Readonly<Record<string, unknown>>
/** One service, several by name, or none. */
type Provided = Key | KeyRecord | undefined

type ShapeOf<K> = K extends Context.Key<unknown, infer S> ? S : never
/** What `make` returns for `provides`. */
type Implementation<P> = P extends Key ? ShapeOf<P> : P extends KeyRecord ? { readonly [N in keyof P]: ShapeOf<P[N]> } : void
type ListOf<P> = P extends Key ? readonly [P] : P extends KeyRecord ? ReadonlyArray<P[keyof P]> : readonly []

/** What a `make` that is a function is given: `Plugin.Config`, without a way to read a volatile field that is out of date. */
export interface MakeContext<C, V extends string = never> {
  /** Decoded at the start of the activation. It lacks the volatile fields: they are read from `current` or `changes`. */
  readonly config: Plugin.ConfigShape<C, V>["value"]
  /** The latest configuration, all of it. */
  readonly current: Effect.Effect<C>
  /** The current value first, then every change, latest-wins. */
  readonly changes: Stream.Stream<C>
}
type Make<A, E, R, C, V extends string> = Effect.Effect<A, E, R> | ((context: MakeContext<C, V>) => Effect.Effect<A, E, R>)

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
type Mismatch<A, P> = P extends Key ? `make does not return ${Named<P>}: ${Faults<A, ShapeOf<P>>}`
  : P extends KeyRecord ? { [N in keyof P & string]: N extends keyof A ? A[N] extends ShapeOf<P[N]> ? never : `make does not return ${Named<P[N]>} as ${N}: ${Faults<A[N], ShapeOf<P[N]>>}` : `make does not return ${Named<P[N]>} as ${N}` }[keyof P & string]
  : "make returns a value, but the definition has no provides"
/** What `make` returns that `provides` does not name. */
type Unnamed<A, P> = P extends Key ? never : P extends KeyRecord ? Exclude<keyof A, keyof P> : never
type Problem<Id extends string, M, P, Uses> = M extends Effect.Effect<infer A, unknown, infer R>
  ? `${Id}: ${[R] extends [Uses] ? [Unnamed<A, P>] extends [never] ? Mismatch<A, P> : `make returns ${Text<Unnamed<A, P>>}, which provides does not name` : `make uses ${Undeclared<Exclude<R, Uses>>}`}` : `${Id}: make is not an Effect or a function that returns one`

type Made<M> = M extends Effect.Effect<unknown, unknown, unknown> ? M : M extends (...args: never) => infer X ? X : M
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
  /** One key, or a record of them, whose names `make` then returns. Without it `make` returns nothing. */
  readonly provides?: P
  /** Top-level `config` fields that may change without a restart. */
  readonly volatile?: ReadonlyArray<V>
}

/**
 * Defines a plugin from an Effect that returns what it provides, or from a function of its configuration that returns such an
 * Effect. The result is what `Plugin.define` returns for `Layer.effect(provides, make)`; for any other layer, use that.
 * A service that only a returned method reaches, at call time, is invisible to the compiler and must still be listed in `requires`.
 */
export function definePlugin<const Id extends string, E, M, const P extends Provided = undefined, const Requires extends Keys = readonly [], const Optionals extends Keys = readonly [], C = void, Raw = never, const V extends Plugin.FieldOf<C> = never>(
  spec: PluginSpec<Id, Requires, P, C, Raw, Optionals, V> & {
    readonly make: Checked<Id, M, NoInfer<P>, Allowed<NoInfer<Requires>, NoInfer<Optionals>, NoInfer<C>, NoInfer<V>>, Make<Implementation<NoInfer<P>>, E, Allowed<NoInfer<Requires>, NoInfer<Optionals>, NoInfer<C>, NoInfer<V>>, NoInfer<C>, V>>
  }
): Plugin.Plugin<Requires, ListOf<P>, E, C, Raw, Optionals, V>
// The types of the fields are lost from here on, which takes no assertion: this overload is not visible to callers.
export function definePlugin({ make, provides, requires = [], volatile, ...rest }: PluginSpec<string, Keys, Provided, Fields, unknown, Keys, string> & { readonly make: Make<unknown, unknown, unknown, Fields, never> }): Plugin.Any {
  // Asked first: a key is an Effect, and a function too
  const made = Effect.isEffect(make) ? make : Effect.flatMap(Plugin.Config<Fields>(), ({ value, current, changes }) => make({ config: value, current, changes }))
  /** `Fields` names none, so that the names can only be added to what is defined already. */
  const withVolatile = (plugin: Plugin.Any): Plugin.Any => volatile ? { ...plugin, volatile } : plugin
  if (provides === undefined) return withVolatile(Plugin.define({ ...rest, requires, provides: [], build: Layer.effectDiscard(made) }))
  if (Context.isKey(provides)) return withVolatile(Plugin.define({ ...rest, requires, provides: [provides], build: Layer.effect(provides, made) }))
  // A service that is missing all the same is left out, and the host reports it.
  const build = Layer.effectContext(Effect.map(made, (services) => Context.makeUnsafe<unknown>(new Map(
    Object.entries(provides).flatMap(([name, { key }]) => Predicate.hasProperty(services, name) ? [[key, services[name]]] : [])
  ))))
  return withVolatile(Plugin.define({ ...rest, requires, provides: Object.values(provides), build }))
}
