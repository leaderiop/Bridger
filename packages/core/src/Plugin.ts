// What a plugin is, before any host sees it (references/core behaviour 01).
import type { OperationContext } from "./Attribution.js"
import type { CleanupError, Conflict, HostClosed, InstallError, LeaseRevoked, LeaseTimeout, UnknownPlugin, WouldDeadlock } from "./Errors.js"
import type { InstallOptions, PluginHandle } from "./Handle.js"
import type { PluginRef } from "./Snapshot.js"
import type { NamedKeys, ServicesOf } from "./internal/servicesOf.js"
import { Brand, Context, Effect, Layer, type Cause, type Duration, type Option, type Schedule, type Schema, type Scope, type Stream } from "effect"

export type { NamedKeys, ServicesOf }

export type Keys = ReadonlyArray<Context.Key<unknown, unknown>>

/** Distributive, so that an empty tuple yields `never` (BEH-BR-002). */
export type IdentifiersOf<K extends Keys> = K[number] extends infer X ? (X extends Context.Key<infer I, unknown> ? I : never) : never

export interface BackgroundOptions {
  /**
   * After a failure, a defect, or an interruption because the host took back a lease the work held. "fail-plugin", the
   * default: the plugin stops and is `failed`. "restart": the work runs again, up to five times, after 1, 2, 4, 8 and 16 seconds.
   * `restart`: as this schedule says. Either way one schedule counts for the whole activation, and once it gives up the plugin fails.
   * "ignore": it is logged.
   */
  readonly onFailure?: "fail-plugin" | "restart" | { readonly restart: Schedule.Schedule<unknown, unknown> } | "ignore"
}
export interface WhenAvailableOptions {
  /** What `inspect` calls it. Default: "whenAvailable#1", and so on. */
  readonly name?: string
  /** As for `background`; "restart" keeps to the default schedule, and "ignore" waits until the services come back. */
  readonly onFailure?: "fail-plugin" | "restart" | "ignore"
}
/** A mount is part of the parent's own start, so it names nobody. */
export type MountOptions<Raw = unknown> = Omit<InstallOptions<Raw>, "context">
/** The host's services for one activation; the members of behaviour 28 arrive with it. */
export interface RuntimeShape {
  /**
   * Runs `effect` beside the plugin until it ends, or the scope it was started in or the plugin does, which interrupts it
   * before the plugin's resources close. Each run has a scope of its own. Use this rather than `Effect.forkScoped`, whose failures nobody sees.
   * `effect`, like what `run` of `whenAvailable` returns, outlives whoever starts it and sees none of their services: provide it with
   * what it needs, such as a service taken from the build. The same goes for a `Context.Reference` that is not Effect's own,
   * which the compiler does not ask for.
   */
  readonly background: <A, E>(name: string, effect: Effect.Effect<A, E, Scope.Scope>, options?: BackgroundOptions) => Effect.Effect<void, never, Scope.Scope>
  /** Whether a service of `optional` is there now. It may be gone by the next step: to use it, call `useOptional`. */
  readonly optional: <I, S>(key: Context.Key<I, S>) => Effect.Effect<Option.Option<void>>
  /**
   * `Host.use` for a service of `optional`: none, without running `run`, when it is not there. A key that the definition
   * does not list in `optional` counts as never there, and is logged; so it does for the other two.
   */
  readonly useOptional: <I, S, A, E, R>(key: Context.Key<I, S>, run: (service: S) => Effect.Effect<A, E, R>, options?: { readonly timeout?: Duration.Input }) => Effect.Effect<Option.Option<A>, E | LeaseRevoked | LeaseTimeout, R>
  /**
   * Runs `run` with the services of `keys`, all of `optional`, whenever all of them are there. What it acquires, such as a listener, stays when
   * it returns. As soon as one of them begins to leave, `run` is interrupted and what it acquired is released, while the services still
   * work; when they are back it runs again. The plugin itself stays as it is. It ends like `background`.
   */
  readonly whenAvailable: <const K extends NamedKeys, A, E>(keys: K, run: (services: ServicesOf<K>) => Effect.Effect<A, E, Scope.Scope>, options?: WhenAvailableOptions) => Effect.Effect<void, never, Scope.Scope>
  /**
   * Installs `child` as a plugin of its own, "<parent>/<child>", for as long as the scope and this activation last: the host
   * removes it, after all that use it, before anything of this plugin closes. It returns before the child has built. The
   * child's failure is its own. It may require what this plugin provides, and then waits until this plugin is active: a build
   * must not wait for such a child. It goes into the realm of this plugin, unless `options` name another.
   */
  readonly install: <Raw>(child: Configured<Raw>, options?: MountOptions<NoInfer<Raw>>) => Effect.Effect<PluginHandle, InstallError | Conflict | HostClosed, Scope.Scope>
  /** Removes a child of this activation as the end of its scope would, and waits for that. `context` says on whose behalf, for the audit trail. A bare string means the "default" realm, as everywhere: use `plugin` of the handle for a child in another. */
  readonly unmount: (child: PluginRef, options: { readonly context: OperationContext }) => Effect.Effect<void, UnknownPlugin | HostClosed | WouldDeadlock | CleanupError>
  /** The plugin can no longer do its work: it stops, after all that depend on it, and is `failed` until an operator acts. It does not wait for that. */
  readonly reportFailure: (cause: Cause.Cause<unknown>) => Effect.Effect<void>
}
export class Runtime extends Context.Service<Runtime, RuntimeShape>()("@bridger/core/Plugin.Runtime") {}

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
/** `yield* Plugin.Config<C>()` in a build. `define` refuses a `C` that is not the decoded type of `config`. */
export const Config = <C>(): Context.Key<Config<C>, ConfigShape<C>> => Context.Service<Config<C>, ConfigShape<C>>("@bridger/core/Plugin.Config")

export interface Meta {
  readonly version?: string
  readonly digest?: string
  readonly description?: string
  readonly tags?: ReadonlyArray<string>
}

export interface HealthCheck<R> {
  /** Fails when the plugin is not well. It may use what the plugin requires and what it provides. */
  readonly check: Effect.Effect<void, unknown, R>
  /** From the end of one check, or the start of the plugin, to the next. */
  readonly every: Duration.Input
  /** A check that takes longer has failed. */
  readonly timeout: Duration.Input
  readonly failureThreshold: number
}

/** `C` is the decoded configuration, `Raw` its encoded form: what `install`, `replace` and a source give. */
export interface PluginDefinition<Requires extends Keys, Provides extends Keys, E, C = void, Raw = never> {
  readonly id: string
  readonly requires: Requires
  readonly provides: Provides
  /** Decoded before each build (behaviour 11). */
  readonly config?: Schema.Codec<C, Raw>
  /** Top-level `config` fields that may change without a restart. */
  readonly volatile?: ReadonlyArray<keyof NoInfer<C> & string>
  /** Used when present; never holds back activation (behaviour 15). */
  readonly optional?: Keys
  readonly meta?: Meta
  /** Asked while the plugin is active; `failureThreshold` failures in a row stop it, and it is `failed`. */
  readonly health?: HealthCheck<IdentifiersOf<Requires> | IdentifiersOf<Provides>>
  /** Overrides the host's `closeTimeout` for this plugin (BEH-BR-046). */
  readonly closeTimeout?: Duration.Input | "forever"
  /**
   * A service that only a returned method reaches, at call time, is invisible to this type and must still be listed in
   * `requires`: otherwise the plugin may start without it and fail inside a caller's operation.
   */
  readonly build: Layer.Layer<IdentifiersOf<Provides>, E, IdentifiersOf<Requires> | Runtime | Config<NoInfer<C>>>
}

interface Defined extends Brand.Brand<"@bridger/core/Plugin"> {}
const defined = Brand.nominal<Defined>()({})

/** A definition that went through `define`. The brand exists in the types only. */
export type Plugin<Requires extends Keys, Provides extends Keys, E, C, Raw = never> = PluginDefinition<Requires, Provides, E, C, Raw> & Defined

/** Any defined plugin, whatever its type arguments: what lists and loaders hold. */
export interface Any extends Defined {
  readonly id: string
  readonly requires: Keys
  readonly provides: Keys
  readonly config?: Schema.Codec<unknown, unknown>
  readonly volatile?: ReadonlyArray<string>
  readonly optional?: Keys
  readonly meta?: Meta
  readonly health?: HealthCheck<unknown>
  readonly closeTimeout?: Duration.Input | "forever"
  /** Made by `group`: it counts as active once its members are. */
  readonly group?: true
  readonly build: Layer.Layer<never, unknown, unknown>
}

/** Any plugin that is configured with a `Raw`: `never` for one without a schema, `unknown` where only `Any` is known. */
export interface Configured<Raw> extends Any { readonly config?: Schema.Codec<unknown, Raw> }

/**
 * Checks at compile time that `build` needs only what `requires` declares and yields all that `provides` declares, and
 * returns the definition unchanged: nothing is built, registered or allocated. A module that exports a plugin must do
 * nothing else when it is imported; its runtime work belongs in `build`, the only part a host can undo.
 */
export const define = <const Requires extends Keys, const Provides extends Keys, E, C = void, Raw = never>(
  definition: PluginDefinition<Requires, Provides, E, C, Raw>
): Plugin<Requires, Provides, E, NoInfer<C>, Raw> => Object.assign(definition, defined) // adds nothing but the type. NoInfer: inside `install(...)`, C comes from `config` alone

/** For a build written as an Effect that returns a `Context`; an ordinary `Layer` (BEH-BR-004). */
export const fromEffect: <A, E, R>(build: Effect.Effect<Context.Context<A>, E, R>) => ReturnType<typeof Layer.effectContext<A, E, R>> = Layer.effectContext

/**
 * A plugin that provides nothing and mounts `members` as its children, all of them or none: one name to remove, restart,
 * disable and enable them by. `awaitActive` of its handle waits for every member, and fails with the first that has failed.
 */
export const group = (id: string, members: ReadonlyArray<Any>): Plugin<readonly [], readonly [], InstallError | Conflict | HostClosed, void> => {
  const grouped: Plugin<readonly [], readonly [], InstallError | Conflict | HostClosed, void> & { readonly group: true } = {
    ...define({ id, requires: [], provides: [], build: Layer.effectDiscard(Effect.flatMap(Runtime, ({ install }) => Effect.forEach(members, (member) => install(member), { discard: true }))) }),
    group: true
  }
  return grouped
}
