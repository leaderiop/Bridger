// What a plugin is, before any host sees it (references/core behaviour 01).
import type { ChildInstallError } from "./Errors.js"
import type { ChildHandle, InstallOptions } from "./Handle.js"
import type { PluginId } from "./Snapshot.js"
import type { NamedKeys, OptionalService, ServicesOf } from "./internal/servicesOf.js"
import { Brand, Context, Effect, Layer, Predicate, type Cause, type Duration, type Exit, type Schedule, type Schema, type Scope, type Stream } from "effect"
import { declaredIn } from "./internal/declared.js"
import { OPTIONAL } from "./internal/optional.js"
import { fromMake, OwnSteps } from "./internal/ownSteps.js"
import type { EventRef, Partly } from "./Contract.js"
import { manifestOf, type ManifestDetails } from "./internal/manifestOf.js"
import type { GivesWork, Returned, Unrun, Whole } from "./internal/work.js"
import type { PluginPrincipal } from "./internal/principal.js"
import type { FromJson, PluginManifest } from "./internal/manifest.js"
import type { MADE_BY } from "./internal/pointName.js"

export type { NamedKeys, OptionalService, ServicesOf }

export type Keys = ReadonlyArray<Context.Key<unknown, unknown>>

/** Distributive, so that an empty tuple yields `never` */
export type IdentifiersOf<K extends Keys> = K[number] extends infer X ? (X extends Context.Key<infer I, unknown> ? I : never) : never

/**
 * What becomes of the plugin after a failure, a defect, or an interruption because the host took back a lease the work held.
 * "fail-plugin", the default: it stops and is `failed`. "ignore": it goes on, and the failure is logged. "restart": the work runs again
 * as `schedule` says, by default up to five times, after 1, 2, 4, 8 and 16 seconds; once that gives up the plugin fails. A run that has
 * lasted `resetAfter`, by default a minute, was a good one: the schedule begins anew with the failure that ends it.
 */
export type BackgroundOptions =
  | { readonly onFailure?: "fail-plugin" | "ignore"; readonly schedule?: never; readonly resetAfter?: never }
  | { readonly onFailure: "restart"; readonly schedule?: Schedule.Schedule<unknown, unknown>; readonly resetAfter?: Duration.Input | "forever" }
/** What becomes of the plugin when `run` fails is said as for `background`; with "ignore" it waits until the services come back. */
export type WhenAvailableOptions = BackgroundOptions & {
  /** What `inspect` calls it. Default: "whenAvailable#1", and so on. */
  readonly name?: string
}
export interface HealthOptions {
  /** From the end of one check, or the start of the plugin, to the next. Default: 30 seconds. */
  readonly every?: Duration.Input
  /** A check that takes longer has failed. Default: 5 seconds. */
  readonly timeout?: Duration.Input
  /** So many failures in a row stop the plugin, and it is `failed`. Until then it is "degraded". Default: 3. */
  readonly failureThreshold?: number
}
export interface AcquireOptions {
  /** Releasing it cannot take back what acquiring it has done, such as a message that is sent. Default: false. */
  readonly irreversible?: boolean
}
/** A mount is part of the parent's own start: it names nobody, and does not wait for the child, which may need what the parent provides. */
export interface MountOptions<Raw = unknown> extends Omit<InstallOptions<Raw>, "context" | "onFailure"> {
  /** The realm to install it into, which `Host.realms.open` has defined. Default: that of the parent. */
  readonly realm?: string
}
/** Nothing, for work that needs no more than a scope. Else it says what is wrong, in place of the type that the work should have. */
type Alone<R> = [Exclude<R, Scope.Scope>] extends [never] ? unknown : `it uses ${Needed<Exclude<R, Scope.Scope>>}, which this work does not have: get it in make first`
/** For work of one call among many, when it can fail: nobody but the author knows whether that is the end of the whole plugin. */
type Decided<E, O> = [E] extends [never] ? unknown : O extends { readonly onFailure: string } ? unknown : "it can fail: say in the options, with onFailure, what happens to the plugin then"
/** One call of a method starts it, and anything can crash: so also for work that cannot fail. */
type Chosen<O> = O extends { readonly onFailure: string } ? unknown : "say in the options, with onFailure, what happens to the plugin when this fails or crashes"
type Start = <A, E, R, const O extends BackgroundOptions = {}>(name: string, effect: Effect.Effect<A, E, R> & Alone<R> & Whole<A> & Chosen<NoInfer<O>>, options?: O & { readonly [K in Exclude<keyof O, keyof BackgroundOptions>]: never }) => Effect.Effect<void>
/** What the host gives one run of a plugin: its work, its health, its children, and who it is. */
export interface RuntimeShape {
  /** The plugin itself, by the name that the host knows it by: for a child that is "<parent>/<child>", and the realm is the one it was installed into. */
  readonly plugin: PluginId
  /**
   * Runs `effect` beside the plugin until it ends, or the scope it was started in or the plugin does, which interrupts it
   * before the plugin's resources close. Each run has a scope of its own. Use this rather than `Effect.forkScoped`, whose failures nobody sees.
   * `effect`, like what `run` of `whenAvailable` returns, outlives whoever starts it and sees none of their services: provide it with
   * what it needs, such as a service taken from the build. The same goes for a `Context.Reference` that is not Effect's own,
   * which the compiler does not ask for.
   */
  readonly background: <A, E, R, const O extends BackgroundOptions = {}>(name: string, effect: Effect.Effect<A, E, R> & Alone<R> & Whole<A> & Decided<E, NoInfer<O>>, options?: O & { readonly [K in Exclude<keyof O, keyof BackgroundOptions>]: never }) => Effect.Effect<void, never, Scope.Scope>
  /**
   * `background` for a method of a service, which has no scope to end with: the work goes on until it ends or the plugin does, whoever
   * asked for it. It always says `onFailure`, as any work can crash: with "fail-plugin" one bad call stops the service for everybody. In a build use `background`. A method that `make` itself calls may use this all the same: when the build fails, the work ends before anything is released.
   *
   * @example
   * ```ts
   * const { start } = yield* Plugin.Runtime
   * return { mailer: { send: (to) => start(`mail to ${to}`, deliver(to), { onFailure: "ignore" }) } }
   * ```
   */
  readonly start: Start
  /**
   * Runs `run` with the services of these keys, each of which the definition lists in `optional`, whenever all of them are there. What it acquires, such as a listener, stays when
   * it returns. As soon as one of them begins to leave, `run` is interrupted and what it acquired is released, while the services still
   * work; when they are back it runs again. The plugin itself stays as it is. A `run` that can fail needs an `onFailure`: with "fail-plugin" a service that
   * the plugin can do without takes it down with it. A service that is there under
   * another key object of the same id (`KeyMismatch`) counts as a failure of `run`.
   *
   * @example
   * ```ts
   * const { whenAvailable } = yield* Plugin.Runtime
   * yield* whenAvailable({ menu: Menu }, ({ menu }) => menu.add("orders", { title: "Orders" }), { onFailure: "ignore" })
   * ```
   */
  readonly whenAvailable: <const K extends NamedKeys, A, E, R, const O extends WhenAvailableOptions = {}>(services: K, run: (services: ServicesOf<K>) => Effect.Effect<A, E, R> & Alone<R> & Whole<A> & Decided<E, NoInfer<O>>, options?: O & { readonly [N in Exclude<keyof O, keyof WhenAvailableOptions>]: never }) => Effect.Effect<void, never, Scope.Scope | OptionalsOf<ReadonlyArray<K[keyof K]>>>
  /**
   * `Effect.acquireRelease` with a name: `inspect` lists it under `resources` until it is released, and a release that fails is told of by that name.
   * The name is for people and goes into the audit trail: keep secrets out of it. The value that is acquired is shown nowhere.
   *
   * @example
   * ```ts
   * const { acquire } = yield* Plugin.Runtime
   * const socket = yield* acquire("socket to the printer", open(config.printer), (x) => x.close)
   * ```
   */
  readonly acquire: <A, E, R, R2>(label: string, acquire: Effect.Effect<A, E, R>, release: (acquired: A, exit: Exit.Exit<unknown, unknown>) => Effect.Effect<unknown, never, R2>, options?: AcquireOptions) => Effect.Effect<A, E, R | R2 | Scope.Scope>
  /**
   * Installs `child` as a plugin of its own, "<parent>/<child>", for as long as the scope and this activation last: the host
   * removes it, after all that use it, before anything of this plugin closes. It returns before the child has built. The
   * child's failure is its own. It may require what this plugin provides, and then waits until this plugin is active: a build
   * must not wait for such a child. It goes into the realm of this plugin, unless `options` name another.
   */
  readonly mount: <Raw>(child: Configured<Raw>, options?: MountOptions<NoInfer<Raw>>) => Effect.Effect<ChildHandle<Raw>, ChildInstallError, Scope.Scope>
  /**
   * Asks `check` again and again while the plugin is active: it fails when the plugin is not well, and gives nothing, as nobody looks at a `false`. It is for the build, which has the state
   * to look at. A plugin has one check, of as many things as you like. As with `background`, it sees none of the services of the build.
   */
  readonly checkHealth: <A, E, R>(check: Effect.Effect<A, E, R> & Alone<R> & ([A] extends [void] ? unknown : "a health check gives nothing: it fails when the plugin is not well"), options?: HealthOptions) => Effect.Effect<void>
  /**
   * Runs `effect` once the plugin is active and others can use it, and not at all if its build fails or is discarded. For what must not be said too early, such
   * as an event that tells of the plugin: a build may still come to nothing after it has told that. Several run in the order in which they were given, each for as long as a build may take at most.
   * One that fails is logged, and changes nothing else. Nobody waits for them, and the stop of the plugin interrupts them. Called later, as in a method, it runs `effect` at once. As with `background`, it sees none of the services of the build.
   *
   * @example
   * ```ts
   * const { afterPublish } = yield* Plugin.Runtime
   * yield* afterPublish(events.emit("search.ready", { entries }))
   * ```
   */
  readonly afterPublish: <A, E, R>(effect: Effect.Effect<A, E, R> & Alone<R> & Whole<A>) => Effect.Effect<void>
  /**
   * Whether what the build makes will be thrown away: somebody wants the plugin stopped, removed or replaced meanwhile, or what it uses goes. The host lets a
   * build go on all the same. One that takes long can ask now and then and fail, which does not count as a failure of the plugin. Always false once the plugin has been active.
   */
  readonly superseded: Effect.Effect<boolean>
  /** Until `superseded` is true. It never ends for a build that is published: race it with the work of the build, as in `Effect.raceFirst(index, Effect.andThen(whenSuperseded, Effect.fail("superseded")))`. */
  readonly whenSuperseded: Effect.Effect<void>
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
/** The identifier of a plugin's decoded configuration, by its type and the names of its volatile fields. */
export interface Config<in out C, in out Volatile extends string = never> { readonly [ConfigTypeId]: (_: [C, Volatile]) => [C, Volatile] }
/** Whether `K` is the key of an index signature, such as `string`, and not the name of one field. */
type IsIndex<K extends PropertyKey> = Record<never, never> extends Record<K, 1> ? true : false
/** The fields that `volatile` may list. None that an index signature covers: `value.name` would have the type of that signature, though the field is not there. */
export type FieldOf<C> = Exclude<keyof { readonly [K in keyof C as IsIndex<K> extends true ? never : K]: 1 }, keyof { readonly [K in keyof C as IsIndex<K> extends true ? K : never]: 1 }> extends infer Name extends string ? Name : never
/** Stands in `config` for a volatile field that is optional, and is never there. Without it `config` would pass for the whole configuration, with that field not set. */
export type ReadFromCurrent = symbol & { readonly [ConfigTypeId]: "it may change without a restart: read it from `current`" }
type OptionalAmong<C, Names extends string> = { readonly [K in keyof C & Names & FieldOf<C>]: Record<never, never> extends Pick<C, K> ? K : never }[keyof C & Names & FieldOf<C>]
/** `Omit`, under a name that the compiler shows to whoever reads such a field. */
type WithoutVolatile<C, Names extends string> = { [K in keyof C as K extends Names ? never : K]: C[K] }
type Without<C, Names extends string> = [OptionalAmong<C, Names>] extends [never] ? WithoutVolatile<C, Names> : WithoutVolatile<C, Names> & { readonly [K in OptionalAmong<C, Names>]?: ReadFromCurrent }
/** Distributive, so that each of several forms loses its own fields. */
type Fixed<C, Volatile extends string> = [Volatile] extends [never] ? C : C extends unknown ? Without<C, Volatile> : never
export interface ConfigShape<C, Volatile extends string = never> {
  /** Decoded at the start of the activation; never changes during it. It lacks the volatile fields, so that nothing shows one that is out of date: read those from `current` whenever they are used. */
  readonly config: Fixed<C, Volatile>
  /** The latest decoded value, with its volatile fields. */
  readonly current: Effect.Effect<C>
  /** The current value first, then every change, latest-wins. */
  readonly changes: Stream.Stream<C>
}
/** For the layer of `fromLayer`; with `define`, `make` is given the same. `yield* Plugin.Config<C>()` in a build, or `Plugin.Config<C, "rate" | "level">()` with every field that `volatile` lists. `define` refuses any other `C` than the decoded type of `config`, and any other list. */
export const Config = <C, Volatile extends FieldOf<C> = never>(): Context.Key<Config<C, Volatile>, ConfigShape<C, Volatile>> =>
  Context.Service<Config<C, Volatile>, ConfigShape<C, Volatile>>("@bridger/core/Plugin.Config")

declare const OptionalTypeId: unique symbol
/** The identifier of a plugin's way to the optional service `I`. */
export interface Optional<in out I> { readonly [OptionalTypeId]: (_: I) => I }
/** `yield* Plugin.Optional(Db)` in a build. `define` refuses a `Db` that the definition does not list in `optional`. Not with `Effect.serviceOption`, which fails the build: the service comes and goes, so it is never in the context. */
export const Optional = <I, S>(key: Context.Key<I, S>): Context.Key<Optional<I>, OptionalService<S>> => Context.Service<Optional<I>, OptionalService<S>>(`${OPTIONAL}${key.key}`)
/** Distributive, as `IdentifiersOf`. */
type OptionalsOf<K extends Keys> = K[number] extends infer X ? (X extends Context.Key<infer I, unknown> ? Optional<I> : never) : never

/** What tells one build of a plugin from another. The host shows it, and reads nothing out of it but whether two are the same. */
export interface Meta {
  /** That of the package, such as "1.4.0". A manifest needs it. */
  readonly version?: string
  /** Of the code. With this and `version` a list knows that a definition which was loaded anew is the one that runs. */
  readonly digest?: string
  /** For people: `inspect` and the manifest show it. */
  readonly description?: string
}

/** What `handoff` takes. `S` is the state, which the `schema` turns into JSON and back. */
export interface HandoffSpec<S, RE, RI> {
  /** Of the form that the state has here, such as "2". It changes when that does, and need not follow the version of the plugin. */
  readonly version: string
  readonly schema: Schema.Codec<S, unknown>
  /** Takes the state out of the run that stops. Nobody uses the plugin any more, and its services are still open. */
  readonly export: Effect.Effect<NoInfer<S>, unknown, RE>
  /** Puts it into the run that follows, before anybody can use that. If this fails the plugin does not start, as it may have a part of the state. */
  readonly import: (state: NoInfer<S>) => Effect.Effect<void, unknown, RI>
  /** The earlier versions that it reads too, each with what makes the state of today out of the JSON of then. */
  readonly upgrades?: { readonly [version: string]: (old: Schema.Json) => Effect.Effect<NoInfer<S>, unknown> }
  /** The calls that hand the state on too, from one run of this definition to the next. Default: none, so that a `restart` clears it. A call with `cold: true` still does. */
  readonly alsoOn?: ReadonlyArray<HandoffOccasion>
}
/** What starts a plugin anew with the definition that it has: a `reconfigure` only where it does not reach the plugin while it runs. */
export type HandoffOccasion = "restart" | "reconfigure"
interface Defined extends Brand.Brand<"@bridger/core/Plugin"> {}
const defined = Brand.nominal<Defined>()({})
interface HandsOff extends Brand.Brand<"@bridger/core/Plugin.Handoff"> {}
const handsOff = Brand.nominal<HandsOff>()({})
/** How a plugin hands its state to the run that takes its place. Made by `handoff`. `R` is what its steps use: services that the plugin itself provides. */
export interface Handoff<R> extends HandsOff {
  readonly version: string
  readonly schema: Schema.Codec<unknown, unknown>
  readonly export: Effect.Effect<unknown, unknown, R>
  import(state: unknown): Effect.Effect<void, unknown, R>
  readonly upgrades?: { readonly [version: string]: (old: Schema.Json) => Effect.Effect<unknown, unknown> }
  readonly alsoOn?: ReadonlyArray<HandoffOccasion>
}
/**
 * For `handoff` of `fromLayer`, whose layer has nothing but services; `define` takes a `HandoffForm`. What the plugin holds in memory goes along when a `replace` puts another definition in its place, if both have one. The old run stops first, as always;
 * between the two the host keeps the state in memory, and shows it to nobody. If it cannot be carried over the new run starts without it, and a record and an event say so.
 * It does not outlive the process. If the new definition does not start and the call brings the old one back, that one has its state again. With `alsoOn` the same holds for a `restart` or a `reconfigure`; a call with `cold: true` leaves the state behind.
 *
 * @example
 * ```ts
 * handoff: Plugin.handoff({
 *   version: "2", schema: Schema.Struct({ counts: Schema.Record(Schema.String, Schema.Number) }),
 *   export: Effect.flatMap(Counter, (counter) => counter.snapshot),
 *   import: (state) => Effect.flatMap(Counter, (counter) => counter.restore(state)),
 *   upgrades: { "1": (old) => Effect.map(Schema.decodeUnknownEffect(V1)(old), ({ total }) => ({ counts: { all: total } })) }
 * })
 * ```
 */
export const handoff = <S, RE = never, RI = never>(spec: HandoffSpec<S, RE, RI>): Handoff<RE | RI> => ({ ...spec, ...handsOff })
/**
 * What `define` takes as `handoff`: the form of the state. `make` returns the steps, as `handoff` beside the services, so they reach whatever it has made and no service has to show it.
 *
 * @example
 * ```ts
 * Plugin.define({ id: "acme/counter", provides: { counter: Counter }, handoff: { version: "1", schema: Schema.Finite } }, () => Effect.map(Ref.make(0), (count) => ({
 *   counter: { next: Ref.updateAndGet(count, (n) => n + 1) },
 *   handoff: { export: Ref.get(count), import: (n) => Ref.set(count, n) }
 * })))
 * ```
 */
export interface HandoffForm<S> extends Pick<HandoffSpec<S, never, never>, "version" | "schema" | "upgrades" | "alsoOn"> { readonly export?: never; readonly import?: never }
/** What `make` returns as `handoff`: for the host alone. */
export interface HandoffSteps<S> {
  /** Takes the state out of the run that stops. Nobody uses the plugin any more, and what it has acquired is still open. */
  readonly export: Effect.Effect<S, unknown>
  /** Puts it into the run that follows, before anybody can use that. If this fails the plugin does not start, as it may have a part of the state. */
  readonly import: (state: S) => Effect.Effect<void, unknown>
}

/** `C` is the decoded configuration, `Raw` its encoded form: what `install`, `replace` and a source give. */
export interface PluginDefinition<Requires extends Keys, Provides extends Keys, E, C = void, Raw = never, Optionals extends Keys = readonly [], Volatile extends string = never> {
  readonly id: string
  readonly requires: Requires
  readonly provides: Provides
  /** Decoded before each build. */
  readonly config?: Schema.Codec<C, Raw>
  /** Top-level `config` fields that may change without a restart. The build names them too, in `Plugin.Config<C, Volatile>()`. */
  readonly volatile?: ReadonlyArray<Volatile & FieldOf<NoInfer<C>>>
  /** Used when present, with `yield* Plugin.Optional(Key)` in the build; never holds back activation. Never with `Effect.serviceOption`: that has nothing in the build, and in a method it asks what the caller has. */
  readonly optional?: Optionals
  /**
   * The keys of the events that it listens to. A rule, which is a listener of a `check` event, has to be here: as long as the plugin is installed and its rule is not heard, `check`
   * lets nothing pass. The version of an event is compared with that in `listens` and `emits` of the others before anything changes.
   */
  readonly listens?: ReadonlyArray<EventRef>
  /** The keys of the events that it dispatches, in whatever way. Whoever listens for a version that does not fit is then refused, in place of breaking the dispatch. */
  readonly emits?: ReadonlyArray<EventRef>
  readonly meta?: Meta
  /** The same as data, for those who decide about the plugin without its code: it has to agree with `id`, `meta` and the services here. */
  readonly manifest?: PluginManifest
  /** Hands the state of this plugin to the run of another definition that takes its place. Its steps use only what `provides` lists. */
  readonly handoff?: Handoff<IdentifiersOf<NoInfer<Provides>>>
  /** How long the cleanup of this plugin may take. Default: the `timeouts.close` of the host, which is 30 seconds unless the application says otherwise. */
  readonly closeTimeout?: Duration.Input | "forever"
  /**
   * Gets its services while it builds. A method of what it provides runs in the context of whoever calls it, where they are not:
   * one that asks for a service itself fails there, whatever `requires` lists, unless that caller happens to have it. With
   * `Effect.serviceOption` it does not fail, but gets the answer that is right for the caller.
   */
  readonly build: Layer.Layer<IdentifiersOf<Provides>, E, IdentifiersOf<Requires> | Runtime | Config<NoInfer<C>, NoInfer<Volatile>> | OptionalsOf<Optionals>>
}

/** A definition that went through `define` or `fromLayer`. The brand exists in the types only. */
export type Plugin<Requires extends Keys, Provides extends Keys, E, C, Raw = never, Optionals extends Keys = readonly [], Volatile extends string = never> = PluginDefinition<Requires, Provides, E, C, Raw, Optionals, Volatile> & Defined

/** What is known of a plugin before its code runs, or is even loaded. */
export interface Declared {
  readonly id: string
  readonly requires: Keys
  readonly provides: Keys
  readonly optional?: Keys
  readonly listens?: ReadonlyArray<EventRef>
  readonly emits?: ReadonlyArray<EventRef>
  readonly meta?: Meta
  readonly manifest?: PluginManifest
}
/** Any defined plugin, whatever its type arguments: what lists and loaders hold. */
export interface Any extends Defined, Declared {
  readonly config?: Schema.Codec<unknown, unknown>
  readonly volatile?: ReadonlyArray<string>
  readonly handoff?: Handoff<unknown>
  readonly closeTimeout?: Duration.Input | "forever"
  /** Made by `group`, of these: it counts as active once they are. */
  readonly group?: ReadonlyArray<Member>
  readonly build: Layer.Layer<never, unknown, unknown>
}

/** Any plugin that is configured with a `Raw`: `never` for one without a schema, `unknown` where only `Any` is known. */
export interface Configured<Raw> extends Any { readonly config?: Schema.Codec<unknown, Raw> }

// ---- a plugin whose services a function returns
/** The services that a plugin provides, each under the name by which `make` returns it. */
interface ServicesByName { readonly [name: string]: Keys[number] }
type Fields = Readonly<Record<string, unknown>>

type ShapeOf<K> = K extends Context.Key<unknown, infer S> ? S : never
/** What `make` returns for `provides`. */
type Implementation<P> = [keyof P] extends [never] ? void : { readonly [N in keyof P]: ShapeOf<P[N]> }
type ListOf<P> = [keyof P] extends [never] ? readonly [] : ReadonlyArray<P[keyof P]>

/** What `make` is given: `Config`, without a way to read a volatile field that is out of date. */
export interface MakeContext<C, V extends string = never> {
  /** Decoded at the start of the activation. It lacks the volatile fields: they are read from `current` or `changes`. */
  readonly config: NoInfer<Fixed<C, V>>
  /** The latest configuration, all of it. */
  readonly current: Effect.Effect<NoInfer<C>>
  /** The current value first, then every change, latest-wins. */
  readonly changes: Stream.Stream<NoInfer<C>>
}
type Make<A, E, R, C, V extends string> = (context: MakeContext<C, V>) => Effect.Effect<A, E, R>

/** All that `fromLayer` lets a build use, and the scope that `Layer.effect` gives it. */
type Allowed<R extends Keys, O extends Keys, C, V extends string> = IdentifiersOf<R> | OptionalsOf<O> | Runtime | Config<C, V> | Scope.Scope

// The messages below replace the type of `make` when it does not fit, so that the compiler's one line says what is wrong.
type Named<I> = I extends { readonly key: infer K extends string } ? K : I extends Partly<infer J, infer N> ? `${Named<J>}, which may lack ${N},` : I extends HostLike ? "Bridger.Host" : "a service without a literal key"
/** The host, whose key has no type of its own. */
interface HostLike { readonly install: unknown; readonly realms: unknown; readonly audit: unknown }
/** Of a service that `optional` lists, `Uses` has the way to it. */
type Undeclared<I, Uses> = I extends Optional<infer J> ? `Plugin.Optional(${Named<J>}), which optional does not list`
  : I extends Config<infer _C, infer _V> ? "a Plugin.Config of another type than config decodes to, or with other fields than volatile lists"
  : [Extract<Uses, Partly<I, string>>] extends [never] ? [Optional<I>] extends [Uses] ? `${Named<I>}, which is optional: get it with Plugin.Optional` : `${Named<I>}, which requires does not list`
  : `${Named<I>}, of which members may be missing: get it with the key that range gives`
type Text<N> = N extends string ? N : N extends typeof MADE_BY ? "the mark of its extension point, whose own `make` gives the registry," : "a member"
type ErrorsOf<X> = X extends Effect.Effect<unknown, infer E, unknown> ? E : X extends Stream.Stream<unknown, infer E, unknown> ? E : never
type NeedsOf<X> = X extends Effect.Effect<unknown, unknown, infer R> ? R : X extends Stream.Stream<unknown, unknown, infer R> ? R : never
type Needed<I> = I extends Optional<infer J> ? `Plugin.Optional(${Named<J>})` : I extends Config<infer _C, infer _V> ? "Plugin.Config" : I extends Scope.Scope ? "Scope.Scope" : Named<I>
type Failure<E> = E extends { readonly _tag: infer T extends string } ? T : "an error without a _tag"
/** Why the member `A` is not an `S`, as far as that can be told: each reason, and none if there is no such difference. */
type Reasons<A, S, Id extends string> =
  | (S extends (...args: infer P) => unknown ? A extends (...args: P) => unknown ? never : A extends (...args: never) => unknown ? "takes other parameters" : never : never)
  | (Exclude<NeedsOf<Returned<A>>, NeedsOf<Returned<S>>> extends infer I ? I extends unknown ? `uses ${Needed<I>}, which a method does not have: ${I extends Scope.Scope ? "acquire it in make, or for this call alone with Effect.scoped; work that goes on after the call is for Plugin.Runtime.start" : "get it in make"}` : never : never)
  | (GivesWork<A, S> extends true ? "succeeds with an Effect, a Stream or a Promise that nobody waits for" : never)
  | (Exclude<ErrorsOf<Returned<A>>, ErrorsOf<Returned<S>>> extends infer E ? E extends unknown ? `can fail with ${Failure<E>}, which ${Id} does not declare` : never : never)
/** What is left when no reason applies. */
type Otherwise<A, S> = [A, S] extends [(...args: never) => unknown, (...args: never) => unknown] ? "returns another type"
  : [A, S] extends [Effect.Effect<unknown, unknown, unknown>, Effect.Effect<unknown, unknown, unknown>] ? "succeeds with another type" : "has another type"
type IsUnknown<X> = 0 extends 1 & X ? true : [unknown] extends [X] ? true : false
/** One that TypeScript could not work out, mostly for an error elsewhere. */
type Unclear<A> = true extends IsUnknown<A> | IsUnknown<NeedsOf<Returned<A>>> | IsUnknown<ErrorsOf<Returned<A>>> ? true : false
type Reason<A, S, Id extends string> = Unclear<A> extends true ? "has a type that is not known: correct the other errors first" : [Reasons<A, S, Id>] extends [never] ? Otherwise<A, S> : Reasons<A, S, Id>
/** The members of `S` that `A` lacks, or has and why they do not fit. */
type Faults<A, S, Id extends string> = S extends object
  ? { [N in keyof S]-?: N extends keyof A ? [A[N], GivesWork<A[N], S[N]>] extends [S[N], false] ? never : `${Text<N>} ${Reason<A[N], S[N], Id>}` : Record<never, never> extends Pick<S, N> ? never : `${Text<N>} is missing` }[keyof S]
  : "it has another type"
/**
 * Which members of the services `A` give work that those of `I` do not. A mapped type, so that it is the same for the same service, also while that is generic. With `-?`
 * the compiler looks at the flags: without it, it takes what holds between the services for what holds between these.
 */
type WorkIn<A, I> = { [N in keyof A]-?: { [K in keyof A[N]]: N extends keyof I ? K extends keyof I[N] ? GivesWork<A[N][K], I[N][K]> : false : false } }
/** The members of a service that a provider may leave out. */
type MayLack<S> = { [N in keyof S]-?: Record<never, never> extends Pick<S, N> ? N : never }[keyof S]
type FirstOf<N> = N extends `${infer First}${string}` ? Lowercase<First> : never
/** What `A` has and `S` does not, and an optional member of `S` that `A` lacks begins with the same letter: that is most likely its name, misspelt. Else a class may have more than its service. */
type Misspelt<A, S> = A extends (...args: never) => unknown ? never : { [N in Exclude<keyof A, keyof S>]: FirstOf<N> extends FirstOf<Exclude<MayLack<S>, keyof A>> ? N : never }[Exclude<keyof A, keyof S>]
type MisspeltIn<A, P> = { [N in keyof P & keyof A]: Misspelt<A[N], ShapeOf<P[N]>> }[keyof P & keyof A]
type Mismatch<A, P> = [keyof P] extends [never] ? "make returns a value, but the definition has no provides"
  : { [N in keyof P & string]: N extends keyof A ? IsUnknown<A[N]> extends true ? `make returns ${N} with a type that is not known: say its type, or correct the other errors first`
    : [A[N], Unrun<A[N], ShapeOf<P[N]>>] extends [ShapeOf<P[N]>, never] ? [Misspelt<A[N], ShapeOf<P[N]>>] extends [never] ? never
      : `make returns ${N} with ${Text<Misspelt<A[N], ShapeOf<P[N]>>>}, which ${Named<P[N]>} does not have, and without ${Text<Exclude<MayLack<ShapeOf<P[N]>>, keyof A[N]>>}: correct the name, or give the value the type of the service` : `make does not return ${Named<P[N]>} as ${N}: ${Faults<A[N], ShapeOf<P[N]>, Named<P[N]>>}` : `make does not return ${Named<P[N]>} as ${N}` }[keyof P & string]
/** What `make` returns that `provides` does not name. Nothing when it always fails, as `keyof never` is every name. */
type Unnamed<A, P> = [A] extends [never] ? never : [keyof P] extends [never] ? never : Exclude<keyof A, keyof P>
type Problem<Id extends string, M, P, Uses> = M extends Effect.Effect<infer A, unknown, infer R>
  ? `${Id}: ${IsUnknown<R> extends true ? "make has a type that is not known: correct the other errors first" : [R] extends [Uses] ? [Unnamed<A, P>] extends [never] ? Mismatch<A, P> : `make returns ${Text<Unnamed<A, P>>}, which provides does not name` : `make uses ${Undeclared<Exclude<R, Uses>, Uses>}`}` : `${Id}: make is not a function that returns an Effect`

/** What `make` returns, if it is a function. */
type Made<M> = M extends (...args: never) => infer X ? X : "no function"
/** Compared by itself: an `Effect` of anything is assignable to an `Effect<void>`. */
type SuccessOf<M> = M extends Effect.Effect<infer A, unknown, unknown> ? A : never
/**
 * While the compiler infers a call that stands in the place of `make`, such as `Effect.fnUntraced(function* …)`, what `define` has not inferred yet is `never` for it.
 * Without another type in its place, it infers nothing from it, and what the generator is given would be `any`.
 */
type Known<T, Otherwise> = [T] extends [never] ? Otherwise : T
/**
 * `M` is the type of `make` as written, and `Fits` what it has to be. While `M` is still unknown, `Fits` types the parameters
 * inside `make`, and `Inner` does so inside a call that makes it (see `Known`). The check has this form, one conditional and no `infer`, so that it also holds for a `provides` or `requires` that is generic.
 */
type Checked<Id extends string, M, P, Uses, Fits, Inner> = [M] extends [never] ? Inner : [unknown] extends [M] ? Fits
  : [Made<M>, SuccessOf<Made<M>>, Unnamed<SuccessOf<Made<M>>, P>, MisspeltIn<SuccessOf<Made<M>>, P>, WorkIn<SuccessOf<Made<M>>, Implementation<P>>] extends [Effect.Effect<unknown, unknown, Uses>, Implementation<P>, never, never, WorkIn<Implementation<P>, Implementation<P>>] ? Fits & M : Explained<Problem<Id, Made<M>, P, Uses>, M, Fits>
/** Where only the types differ, the compiler shows best where: it compares `M` with `Fits`. */
type Explained<Why, M, Fits> = [Why] extends [`${string} ${"returns another type" | "succeeds with another type" | "has another type"}`] ? M extends Fits ? Why : Fits : Why

/**
 * `T`, as the definition alone gives it. Inside `install(...)` or a list, the compiler would else take what the definition leaves out from the
 * type that is expected there, and accept a `make` that uses a service which `requires` does not list. `NoInfer` does the same, but stays in the type of the plugin.
 */
type Given<T> = [T][T extends unknown ? 0 : never]

/** The digest of a plugin is that of its `meta`. */
interface OwnDetails extends Omit<ManifestDetails, "digest"> {}
/** A manifest names a version. */
type Versioned = { readonly declares?: never } | { readonly declares: OwnDetails; readonly meta: Meta & { readonly version: string } }
interface Declares {
  /**
   * What the plugin says of itself beyond this definition, for those who decide about it without its code, such as the contributions and events that it has. With it
   * the plugin gets a `manifest`, whose other fields are taken from here. It needs a `meta.version`.
   */
  readonly declares?: OwnDetails
}
interface SpecOf<Id extends string, Requires extends Keys, P extends ServicesByName, C, Raw, Optionals extends Keys, V extends string>
  extends Omit<PluginDefinition<Requires, ListOf<P>, unknown, C, Raw, Optionals>, "id" | "requires" | "provides" | "config" | "volatile" | "manifest" | "build" | "handoff">, Declares {
  /** Names the plugin in its realm, where no other may have it: such as "acme/orders". No blank before or after it. A plugin that another mounts is "<parent>/<id>" there. */
  readonly id: Id
  /** The plugin starts once all of these are there, and stops before one of them leaves. Default: none. */
  readonly requires?: Requires
  /** The keys of the services, each under a name of your choice, by which `make` returns it. Default: none, and `make` returns nothing. */
  readonly provides?: P
  /** Top-level `config` fields that may change without a restart. */
  readonly volatile?: ReadonlyArray<V>
}
interface WithConfig<C, Raw> {
  /** Decoded before each build. */
  readonly config?: Schema.Codec<C, Raw>
}
interface HandsOn<S> {
  /** The form of the state that it hands to the run which takes its place. `make` returns how, as `handoff`. */
  readonly handoff?: HandoffForm<S>
}
/** What `make` returns, by name: its services, and the steps of its handoff if there is one. */
type Returns<P, S> = [S] extends [never] ? P : P & { readonly handoff: Context.Key<HandoffSteps<S>, HandoffSteps<S>> & { readonly key: "the steps of its handoff" } }
/** The definition that `define` takes. */
export interface PluginSpec<Id extends string, Requires extends Keys, P extends ServicesByName, C, Raw, Optionals extends Keys, V extends string, S = never> extends SpecOf<Id, Requires, P, C, Raw, Optionals, V>, WithConfig<C, Raw>, HandsOn<S> {}
/**
 * `T`, but a call that is written there gets no type to expect. As soon as the compiler meets a generic call that does, such as `config: Schema.Struct({ … })`, it settles for all calls in `make`
 * what `define` has inferred until then, which is nothing: the parameters of a method that `Effect.fn` makes would be `any`. It sees through a condition, but not to a branch that may be `unknown`.
 */
type Unprompted<T, C> = C extends unknown ? T : unknown

/**
 * The way to write a plugin: what it is, and `make`, which returns the services that it provides under the names that `provides`
 * gives them. Nothing runs, and nothing is registered or allocated, before a host starts the plugin; a module that exports one must
 * do nothing else when it is imported. For a `Layer` that you have already, there is `fromLayer`.
 * With several steps, `make` is `Effect.fnUntraced(function* ({ config }) { … })`, or `Effect.fn("name")(…)` for a span of its own.
 * `make` stands beside the definition and not in it, as only then the compiler knows the types of the parameters of the methods that it returns.
 * For work beside the plugin there is `Plugin.Runtime.background`: nobody sees a fork of your own fail.
 * What `make` acquires closes with the plugin, but `Effect.provide(PoolLive)` inside it closes the layer as soon as what it is given to has ended, and leaves a service that is closed:
 * build it into the scope of the plugin, `Context.get(yield* Layer.build(PoolLive), Pool)`.
 * Get services in `make`. A method that it returns runs in the context of whoever calls it, where they are not, whatever `requires` lists.
 *
 * @example
 * ```ts
 * export const orders = Plugin.define(
 *   { id: "acme/orders", requires: [Database], provides: { orders: Orders }, config: Schema.Struct({ limit: Schema.Number }) },
 *   ({ config }) => Effect.map(Database, (db) => ({ orders: { latest: () => db.query("orders", config.limit) } }))
 * )
 * ```
 */
export function define<const Id extends string, E, M, const P extends ServicesByName = {}, const Requires extends Keys = readonly [], const Optionals extends Keys = readonly [], C = void, Raw = never, const V extends FieldOf<C> = never, S = never>(
  definition: SpecOf<Id, Requires, P, C, Raw, Optionals, V> & HandsOn<S> & Unprompted<WithConfig<C, Raw>, C> & Versioned,
  make: Checked<Id, M, Returns<NoInfer<P>, NoInfer<S>>, Allowed<NoInfer<Requires>, NoInfer<Optionals>, NoInfer<C>, NoInfer<V>>,
    Make<Implementation<Returns<NoInfer<P>, NoInfer<S>>>, E, Allowed<NoInfer<Requires>, NoInfer<Optionals>, NoInfer<C>, NoInfer<V>>, C, V>,
    Make<Implementation<Returns<NoInfer<P>, NoInfer<S>>>, E, Allowed<NoInfer<Requires>, NoInfer<Optionals>, NoInfer<C>, NoInfer<V>>, Known<C, void>, Known<V, never>>>
): Plugin<Given<Requires>, ListOf<P>, E, Given<C>, Raw, Given<Optionals>, Given<V>>
// The types of the fields are lost from here on, which takes no assertion: this overload is not visible to callers.
export function define({ handoff: form, provides = {}, requires = [], volatile, ...rest }: PluginSpec<string, Keys, ServicesByName, Fields, unknown, Keys, string, unknown>, make: Make<unknown, unknown, unknown, Fields, never>): Any {
  const made = Effect.flatMap(Config<Fields>(), ({ config, current, changes }) => make({ config, current, changes }))
  // A service that is missing all the same is left out, and the host reports it.
  const build = Layer.effectContext(Effect.map(made, (services) => Context.makeUnsafe<unknown>(new Map(
    Object.entries({ ...provides, ...(form && { handoff: OwnSteps }) }).flatMap(([name, { key }]) => Predicate.hasProperty(services, name) ? [[key, services[name]]] : [])
  ))))
  const plugin = defineLayer({ ...rest, requires, provides: Object.values(provides), build, ...(form && { handoff: { ...form, ...handsOff, ...fromMake } }) })
  // `Fields` names no field, so the names can only be added to what is defined already.
  return volatile ? { ...plugin, volatile, ...(plugin.manifest?.config && { manifest: { ...plugin.manifest, config: { ...plugin.manifest.config, volatile } } }) } : plugin
}

/** A definition for `fromLayer`: as `PluginDefinition`, without the lists that are empty. */
export interface LayerSpec<Id extends string, Requires extends Keys, Provides extends Keys, C, Raw, Optionals extends Keys, Volatile extends string>
  extends Omit<PluginDefinition<Requires, Provides, unknown, C, Raw, Optionals, Volatile>, "id" | "requires" | "provides" | "manifest" | "build">, Declares {
  readonly id: Id
  /** The plugin starts once all of these are there, and stops before one of them leaves. Default: none. */
  readonly requires?: Requires
  /** The keys of what the layer yields. Default: none. */
  readonly provides?: Provides
}
type Untyped = LayerSpec<string, Keys, Keys, Fields, unknown, Keys, never> & { readonly build: Layer.Layer<never, unknown, unknown> }
/** Nothing, for a layer that fits. Else what is wrong, in place of the type that the layer should have. */
type Fitting<Id extends string, A, R, Provides, Uses> = Provides extends Keys ? [R, IdentifiersOf<Provides>] extends [Uses, A] ? unknown
  : [R] extends [Uses] ? `${Id}: the layer does not yield ${Named<Exclude<IdentifiersOf<Provides>, A>>}, which provides lists` : `${Id}: the layer uses ${Undeclared<Exclude<R, Uses>, Uses>}`
  : unknown // its own error says that `provides` is no list
/**
 * A plugin from a `Layer` that is there already. `layer` gets the configuration, as `make` of `define` does, and gives the layer of one activation: what that acquires closes with
 * the plugin. It checks at compile time that the layer needs only what `requires` and `optional` declare and yields all that `provides` declares. `provides` is a list here: a layer
 * has its services by their keys, so a name for each would say nothing. `define` writes the layer for you.
 *
 * @example
 * ```ts
 * export const database = Plugin.fromLayer({ id: "acme/database", provides: [Pool], config: Schema.Struct({ url: Schema.String }) }, ({ config }) => Pool.layer(config.url))
 * ```
 */
export function fromLayer<const Id extends string, A, E, R, const Requires extends Keys = readonly [], const Provides extends Keys = readonly [], C = void, Raw = never, const Optionals extends Keys = readonly [], const Volatile extends string = never>(
  definition: LayerSpec<Id, Requires, Provides, C, Raw, Optionals, Volatile> & Versioned,
  layer: (context: MakeContext<NoInfer<C>, NoInfer<Volatile>>) => Layer.Layer<A, E, R> & Fitting<Id, A, R, NoInfer<Provides>, IdentifiersOf<NoInfer<Requires>> | Runtime | Config<NoInfer<C>, NoInfer<Volatile>> | OptionalsOf<NoInfer<Optionals>>>
): Plugin<Given<Requires>, Given<Provides>, E, NoInfer<C>, Raw, Given<Optionals>, NoInfer<Volatile>>
export function fromLayer(definition: LayerSpec<string, Keys, Keys, Fields, unknown, Keys, never>, layer: (context: MakeContext<Fields, never>) => Layer.Layer<never, unknown, unknown>): Any {
  return defineLayer({ ...definition, build: Layer.unwrap(Effect.map(Config<Fields>(), ({ config, current, changes }) => layer({ config, current, changes }))) })
}
function defineLayer({ declares, provides = [], requires = [], ...rest }: Untyped): Any {
  const plugin: Any = { ...rest, requires, provides, ...defined }
  return declares ? { ...plugin, manifest: manifestOf(plugin, declares) } : plugin
}

/** A plugin whose code is loaded when something needs it. The host knows it by its manifest, and by `meta` whether it is another one. */
export interface Lazy<Raw = unknown> extends Declared {
  readonly _tag: "LazyPlugin"
  readonly meta: Meta & { readonly version: string }
  readonly manifest: PluginManifest
  readonly load: Effect.Effect<Configured<Raw>, unknown>
  readonly idle?: Duration.Input
  readonly holdTimeout: Duration.Input
}
export interface LazyOptions<Raw = unknown> {
  /** One from a JSON file will do. It is checked when the plugin is installed. */
  readonly manifest: PluginManifest | FromJson<PluginManifest>
  /**
   * Gets the code, such as by an `import()`, and checks where it comes from: the host only checks that it is what the manifest
   * says. It runs before the build, under the same limit, each time the plugin starts without its code.
   */
  readonly load: Effect.Effect<Configured<Raw>, unknown>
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
 * requires one of them starts it, as do an event of the manifest's `activation`, one of its `listens` whose sender waits for an answer, and `Host.wake`; a call
 * that only looks for one does not. Loaded code runs with all the rights of the process.
 */
export const lazy = <Raw>({ digest, holdTimeout = "60 seconds", idle, load, manifest: given, ...unknown }: LazyOptions<Raw>): Lazy<Raw> => {
  const manifest = asManifest(given), { description, id, version } = manifest, code = digest ?? manifest.digest
  // Not before somebody asks: the manifest is not checked yet.
  let declared: ReturnType<typeof declaredIn> | undefined
  const keys = () => declared ??= declaredIn(manifest)
  return {
    // Whatever nobody reads goes along, so that the host refuses it by its name.
    ...unknown, _tag: "LazyPlugin", id, manifest, load, holdTimeout, ...(idle !== undefined && { idle }),
    meta: { version, ...(code !== undefined && { digest: code }), ...(description !== undefined && { description }) },
    get requires() { return keys().requires },
    get provides() { return keys().provides },
    get optional() { return keys().optional }
  }
}
/** What can be installed. */
export type Installable = Any | Lazy
export const isLazy = (plugin: Installable): plugin is Lazy => "_tag" in plugin && plugin._tag === "LazyPlugin"

/** A plugin of a group, with what `Runtime.mount` takes for it. `Raw` is the encoded form of its configuration. */
export interface Member<Raw = unknown> extends MountOptions<NoInfer<Raw>> { readonly plugin: Configured<Raw> }
/**
 * A plugin that provides nothing and mounts `members` as its children, all of them or none: one name to remove, restart,
 * disable and enable them by. `requireActive` of its handle goes for every member that is not turned off, and names each that does not run.
 * A list compares a group by its members, so one that is made anew of the same ones is no change; `meta` is for who has to see or to refuse a version.
 * The `config` of a member goes for every installation of the group. For one that differs from host to host or from realm to realm, leave
 * it out: the configuration source is then asked for the member by its own name, "<group>/<member>".
 */
export const group = <const Raws extends ReadonlyArray<unknown>>(definition: { readonly id: string; readonly meta?: Meta; /** A group has no code: these are for its members to say. */ readonly requires?: never; readonly provides?: never; readonly optional?: never; readonly config?: never }, members: { readonly [I in keyof Raws]: Member<Raws[I]> }): Plugin<readonly [], readonly [], ChildInstallError, void> => {
  const { id, meta, ...unknown } = definition, listed: ReadonlyArray<Member> = [...members]
  const grouped: Plugin<readonly [], readonly [], ChildInstallError, void> & { readonly group: ReadonlyArray<Member> } = {
    ...unknown, ...fromLayer({ id, ...(meta && { meta }), requires: [], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Runtime, ({ mount }) => Effect.forEach(listed, ({ plugin, ...options }) => mount(plugin, options), { discard: true })))),
    group: listed
  }
  return grouped
}
