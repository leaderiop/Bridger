// What a plugin is, before any host sees it (references/core behaviour 01).
import type { ChildNotAllowed, Conflict, HostClosed, InstallError } from "./Errors.js"
import type { ChildHandle, InstallOptions } from "./Handle.js"
import type { NamedKeys, NamedOptionals, OptionalService, OptionalServicesOf, ServicesOf } from "./internal/servicesOf.js"
import { Brand, Context, Effect, Layer, type Cause, type Duration, type Schedule, type Schema, type Scope, type Stream } from "effect"
import { declaredIn } from "./internal/declared.js"
import type { PluginPrincipal } from "./internal/principal.js"
import type { FromJson, PluginManifest } from "./internal/manifest.js"

export type { NamedKeys, NamedOptionals, OptionalService, OptionalServicesOf, ServicesOf }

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
export interface MountOptions<Raw = unknown> extends Omit<InstallOptions<Raw>, "context"> {
  /** The realm to install it into, which `Host.defineRealm` has defined. Default: that of the parent. */
  readonly realm?: string
}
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
  /**
   * Runs `run` with `services`, each got from `Plugin.Optional`, whenever all of them are there. What it acquires, such as a listener, stays when
   * it returns. As soon as one of them begins to leave, `run` is interrupted and what it acquired is released, while the services still
   * work; when they are back it runs again. The plugin itself stays as it is. It ends like `background`.
   */
  readonly whenAvailable: <const K extends NamedOptionals, A, E>(services: K, run: (services: OptionalServicesOf<K>) => Effect.Effect<A, E, Scope.Scope>, options?: WhenAvailableOptions) => Effect.Effect<void, never, Scope.Scope>
  /**
   * Installs `child` as a plugin of its own, "<parent>/<child>", for as long as the scope and this activation last: the host
   * removes it, after all that use it, before anything of this plugin closes. It returns before the child has built. The
   * child's failure is its own. It may require what this plugin provides, and then waits until this plugin is active: a build
   * must not wait for such a child. It goes into the realm of this plugin, unless `options` name another.
   */
  readonly install: <Raw>(child: Configured<Raw>, options?: MountOptions<NoInfer<Raw>>) => Effect.Effect<ChildHandle, InstallError | Conflict | HostClosed | ChildNotAllowed, Scope.Scope>
  /** The plugin can no longer do its work: it stops, after all that depend on it, and is `failed` until an operator acts. It does not wait for that. */
  readonly reportFailure: (cause: Cause.Cause<unknown>) => Effect.Effect<void>
  /** That of this run of the plugin, as `CurrentPlugin` gives it. */
  readonly principal: PluginPrincipal
  /**
   * Runs `effect` for this plugin itself. A method of a service runs for whoever calls it, so what it asks of the host counts as asked
   * for by that one: a plugin that acts on its own account in there says so with this.
   */
  readonly asSelf: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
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

declare const OptionalTypeId: unique symbol
/** The identifier of a plugin's way to the optional service `I`. */
export interface Optional<in out I> { readonly [OptionalTypeId]: (_: I) => I }
const OPTIONAL = "@bridger/core/Plugin.Optional:"
/** `yield* Plugin.Optional(Db)` in a build. `define` refuses a `Db` that the definition does not list in `optional`. Not with `Effect.serviceOption`: that hides a missing entry, and is always `None` then. */
export const Optional = <I, S>(key: Context.Key<I, S>): Context.Key<Optional<I>, OptionalService<S>> => Context.Service<Optional<I>, OptionalService<S>>(`${OPTIONAL}${key.key}`)
/** Why a build may not have the service with this key, which it asked for all the same. */
export const undeclared = (key: string): string => key.startsWith(OPTIONAL)
  ? `uses ${key.slice(OPTIONAL.length)}, which its definition does not list in \`optional\`` : `uses ${key}, which its definition does not require`
/** Distributive, as `IdentifiersOf`. */
type OptionalsOf<K extends Keys> = K[number] extends infer X ? (X extends Context.Key<infer I, unknown> ? Optional<I> : never) : never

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
export interface PluginDefinition<Requires extends Keys, Provides extends Keys, E, C = void, Raw = never, Optionals extends Keys = readonly []> {
  readonly id: string
  readonly requires: Requires
  readonly provides: Provides
  /** Decoded before each build (behaviour 11). */
  readonly config?: Schema.Codec<C, Raw>
  /** Top-level `config` fields that may change without a restart. */
  readonly volatile?: ReadonlyArray<keyof NoInfer<C> & string>
  /** Used when present, through `Plugin.Optional`; never holds back activation (behaviour 15). */
  readonly optional?: Optionals
  readonly meta?: Meta
  /** The same as data, for those who decide about the plugin without its code: it has to agree with `id`, `meta` and the services here. */
  readonly manifest?: PluginManifest
  /** Asked while the plugin is active; `failureThreshold` failures in a row stop it, and it is `failed`. */
  readonly health?: HealthCheck<IdentifiersOf<Requires> | IdentifiersOf<Provides>>
  /** Overrides the host's `closeTimeout` for this plugin (BEH-BR-046). */
  readonly closeTimeout?: Duration.Input | "forever"
  /**
   * A service that only a returned method reaches, at call time, is invisible to this type and must still be listed in
   * `requires`: otherwise the plugin may start without it and fail inside a caller's operation.
   */
  readonly build: Layer.Layer<IdentifiersOf<Provides>, E, IdentifiersOf<Requires> | Runtime | Config<NoInfer<C>> | OptionalsOf<Optionals>>
}

interface Defined extends Brand.Brand<"@bridger/core/Plugin"> {}
const defined = Brand.nominal<Defined>()({})

/** A definition that went through `define`. The brand exists in the types only. */
export type Plugin<Requires extends Keys, Provides extends Keys, E, C, Raw = never, Optionals extends Keys = readonly []> = PluginDefinition<Requires, Provides, E, C, Raw, Optionals> & Defined

/** What is known of a plugin before its code runs, or is even loaded. */
export interface Declared {
  readonly id: string
  readonly requires: Keys
  readonly provides: Keys
  readonly optional?: Keys
  readonly meta?: Meta
  readonly manifest?: PluginManifest
}
/** Any defined plugin, whatever its type arguments: what lists and loaders hold. */
export interface Any extends Defined, Declared {
  readonly config?: Schema.Codec<unknown, unknown>
  readonly volatile?: ReadonlyArray<string>
  readonly health?: HealthCheck<unknown>
  readonly closeTimeout?: Duration.Input | "forever"
  /** Made by `group`: it counts as active once its members are. */
  readonly group?: true
  readonly build: Layer.Layer<never, unknown, unknown>
}

/** Any plugin that is configured with a `Raw`: `never` for one without a schema, `unknown` where only `Any` is known. */
export interface Configured<Raw> extends Any { readonly config?: Schema.Codec<unknown, Raw> }

/**
 * Checks at compile time that `build` needs only what `requires` and `optional` declare and yields all that `provides` declares, and
 * returns the definition unchanged: nothing is built, registered or allocated. A module that exports a plugin must do
 * nothing else when it is imported; its runtime work belongs in `build`, the only part a host can undo.
 */
export const define = <const Requires extends Keys, const Provides extends Keys, E, C = void, Raw = never, const Optionals extends Keys = readonly []>(
  definition: PluginDefinition<Requires, Provides, E, C, Raw, Optionals>
): Plugin<Requires, Provides, E, NoInfer<C>, Raw, Optionals> => Object.assign(definition, defined) // adds nothing but the type. NoInfer: inside `install(...)`, C comes from `config` alone

/** A plugin whose code is loaded when something needs it. The host knows it by its manifest, and by `meta` whether it is another one. */
export interface Lazy extends Declared {
  readonly _tag: "LazyPlugin"
  readonly meta: Meta & { readonly version: string }
  readonly manifest: PluginManifest
  readonly load: Effect.Effect<Any, unknown>
  readonly idle?: Duration.Input
  readonly holdTimeout: Duration.Input
}
export interface LazyOptions {
  /** One from a JSON file will do. It is checked when the plugin is installed. */
  readonly manifest: PluginManifest | FromJson<PluginManifest>
  /**
   * Gets the code, such as by an `import()`, and checks where it comes from: the host only checks that it is what the manifest
   * says. It runs before the build, under the same limit, each time the plugin starts without its code.
   */
  readonly load: Effect.Effect<Any, unknown>
  /** That of the code, for a manifest that is part of its package and so cannot have it. The loaded definition has it as `meta.digest`. */
  readonly digest?: string
  /** When nothing has used or required the plugin for so long, it stops and gives its code back, until something needs it again. Default: never. */
  readonly idle?: Duration.Input
  /** How long the event that started the plugin is kept for its listeners. Default: 60 seconds. */
  readonly holdTimeout?: Duration.Input
}
// The compiler sees any text in a JSON file where one of a few is meant. The host looks at them when the plugin is installed.
function asManifest(given: LazyOptions["manifest"]): PluginManifest
function asManifest(given: unknown) { return given }
/**
 * Installs like any other plugin, but is `dormant`: it holds the services that its manifest lists, and runs nothing. A plugin that
 * requires one of them starts it, as do an event of the manifest's `activation` and `Host.wake`; a call that only looks for
 * one does not. Loaded code runs with all the rights of the process.
 */
export const lazy = ({ digest, holdTimeout = "60 seconds", idle, load, manifest: given }: LazyOptions): Lazy => {
  const manifest = asManifest(given), { description, id, version } = manifest, code = digest ?? manifest.digest
  // Not before somebody asks: the manifest is not checked yet.
  let declared: ReturnType<typeof declaredIn> | undefined
  const keys = () => declared ??= declaredIn(manifest)
  return {
    _tag: "LazyPlugin", id, manifest, load, holdTimeout, ...(idle !== undefined && { idle }),
    meta: { version, ...(code !== undefined && { digest: code }), ...(description !== undefined && { description }) },
    get requires() { return keys().requires },
    get provides() { return keys().provides },
    get optional() { return keys().optional }
  }
}
/** What can be installed. */
export type Installable = Any | Lazy
export const isLazy = (plugin: Installable): plugin is Lazy => "_tag" in plugin && plugin._tag === "LazyPlugin"

/** For a build written as an Effect that returns a `Context`; an ordinary `Layer` (BEH-BR-004). */
export const fromEffect: <A, E, R>(build: Effect.Effect<Context.Context<A>, E, R>) => ReturnType<typeof Layer.effectContext<A, E, R>> = Layer.effectContext

/**
 * A plugin that provides nothing and mounts `members` as its children, all of them or none: one name to remove, restart,
 * disable and enable them by. `awaitActive` of its handle waits for every member, and fails with the first that has failed.
 */
export const group = (id: string, members: ReadonlyArray<Any>): Plugin<readonly [], readonly [], InstallError | Conflict | HostClosed | ChildNotAllowed, void> => {
  const grouped: Plugin<readonly [], readonly [], InstallError | Conflict | HostClosed | ChildNotAllowed, void> & { readonly group: true } = {
    ...define({ id, requires: [], provides: [], build: Layer.effectDiscard(Effect.flatMap(Runtime, ({ install }) => Effect.forEach(members, (member) => install(member), { discard: true }))) }),
    group: true
  }
  return grouped
}
