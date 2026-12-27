// What a plugin is, before any host sees it (references/core behaviour 01).
import { Context, Layer, type Duration, type Effect, type Schema, type Stream } from "effect"

export type Keys = ReadonlyArray<Context.Key<unknown, unknown>>

/** Distributive, so that an empty tuple yields `never` (BEH-BR-002). */
export type IdentifiersOf<K extends Keys> = K[number] extends infer X ? (X extends Context.Key<infer I, unknown> ? I : never) : never

/** The host's services for one activation. Its members arrive with behaviours 10, 14, 15 and 28. */
export class Runtime extends Context.Service<Runtime, Readonly<Record<never, never>>>()("@bridger/core/Plugin.Runtime") {}

declare const ConfigTypeId: unique symbol
/** The identifier of a plugin's decoded configuration, by its type. */
export interface Config<in out C> { readonly [ConfigTypeId]: (_: C) => C }
export interface ConfigShape<C> {
  /** Decoded at the start of the activation; never changes during it (BEH-BR-100). */
  readonly value: C
  /** The latest decoded value; differs from `value` only in volatile fields. */
  readonly current: Effect.Effect<C>
  /** The current value first, then every change, latest-wins. */
  readonly changes: Stream.Stream<C>
}
const configKey = Context.Service<Config<unknown>, ConfigShape<unknown>>("@bridger/core/Plugin.Config")
/** `yield* Plugin.Config<C>()` in a build. `define` refuses a `C` that is not the decoded type of `config`. */
export const Config = <C>() => configKey as unknown as Context.Key<Config<C>, ConfigShape<C>>

export interface Meta {
  readonly version?: string
  readonly digest?: string
  readonly description?: string
  readonly tags?: ReadonlyArray<string>
}

export interface PluginDefinition<Requires extends Keys, Provides extends Keys, E, C = void> {
  readonly id: string
  readonly requires: Requires
  readonly provides: Provides
  /** Decoded before each build (behaviour 11). */
  readonly config?: Schema.Codec<C, unknown>
  /** Top-level `config` fields that may change without a restart. */
  readonly volatile?: ReadonlyArray<keyof NoInfer<C> & string>
  /** Used when present; never holds back activation (behaviour 15). */
  readonly optional?: Keys
  readonly meta?: Meta
  readonly health?: {
    readonly check: Effect.Effect<void, unknown, IdentifiersOf<Requires>>
    readonly every: Duration.Input
    readonly timeout: Duration.Input
    readonly failureThreshold: number
  }
  /** Overrides the host's `closeTimeout` for this plugin (BEH-BR-046). */
  readonly closeTimeout?: Duration.Input | "forever"
  /**
   * A service that only a returned method reaches, at call time, is invisible to this type and must still be listed in
   * `requires`: otherwise the plugin may start without it and fail inside a caller's operation.
   */
  readonly build: Layer.Layer<IdentifiersOf<Provides>, E, IdentifiersOf<Requires> | Runtime | Config<NoInfer<C>>>
}

declare const PluginTypeId: unique symbol
interface Brand { readonly [PluginTypeId]: typeof PluginTypeId }

/** A definition that went through `define`. The brand exists in the types only. */
export type Plugin<Requires extends Keys, Provides extends Keys, E, C> = PluginDefinition<Requires, Provides, E, C> & Brand

/** Any defined plugin, whatever its type arguments: what lists and loaders hold. */
export interface Any extends Brand {
  readonly id: string
  readonly requires: Keys
  readonly provides: Keys
  readonly config?: Schema.Codec<unknown, unknown>
  readonly volatile?: ReadonlyArray<string>
  readonly optional?: Keys
  readonly meta?: Meta
  readonly health?: unknown
  readonly closeTimeout?: Duration.Input | "forever"
  readonly build: Layer.Layer<never, unknown, unknown>
}

/**
 * Checks at compile time that `build` needs only what `requires` declares and yields all that `provides` declares, and
 * returns the definition unchanged: nothing is built, registered or allocated. A module that exports a plugin must do
 * nothing else when it is imported; its runtime work belongs in `build`, the only part a host can undo.
 */
export const define = <const Requires extends Keys, const Provides extends Keys, E, C = void>(
  definition: PluginDefinition<Requires, Provides, E, C>
): Plugin<Requires, Provides, E, NoInfer<C>> => definition as Plugin<Requires, Provides, E, NoInfer<C>> // NoInfer: inside `install(...)`, C comes from `config` alone

/** For a build written as an Effect that returns a `Context`; an ordinary `Layer` (BEH-BR-004). */
export const fromEffect: <A, E, R>(build: Effect.Effect<Context.Context<A>, E, R>) => ReturnType<typeof Layer.effectContext<A, E, R>> = Layer.effectContext
