// What somebody gets in place of a service that they use (references/core behaviours 17 and 28).
import { Brand, Context, Effect, Stream } from "effect"
import { entriesOf, isMethod, isService, runningAs, standingOf, viewOf } from "./internal/members.js"
import type { ByMember, NoOther, Runs } from "./internal/work.js"
import type { PluginId, PrincipalRef } from "./Snapshot.js"

interface Ordinary extends Brand.Brand<"@bridger/core/Interception"> {}
const made = Brand.nominal<Ordinary>()({})
export interface Wrapper<S, For> {
  /** What `inspect` calls it. */
  readonly id?: string
  /** As the provider declares the service: under another key object of the same id, or for a version that the provider does not have, the plugin does not get it. */
  readonly key: Context.Key<unknown, S>
  // A method, so that one list can hold those of different services: `key` says which is which.
  wrap(service: S, consumer: For): S
}

type Plain = string | number | boolean | bigint | symbol | null | undefined
type Live = Effect.Effect<unknown, unknown, unknown> | Stream.Stream<unknown, unknown, unknown>
type AnyMethod = (...args: never) => unknown
/** Several members under one name, as in `{ orders: { list, get } }`. */
type IsGroup<M> = [M] extends [AnyMethod | Live | ReadonlyArray<unknown>] ? false : [M] extends [object] ? [keyof M] extends [never] ? false : [M[keyof M]] extends [AnyMethod | Live | undefined] ? true : false : false
/** What stands in front of a member. `next` comes first, as a caller can leave optional arguments out. */
type Step<M> = M extends (...args: infer Args) => infer Gives ? (next: M, ...args: Args) => Gives
  : M extends Live ? (next: M) => M
  : IsGroup<M> extends true ? Changes<M> : never
/** The members of a service that can be changed, each with what stands in front of it. Not a plain value: nobody calls that. Unlike an extension it can also change a method that returns no `Effect`. */
export type Changes<S> = S extends Plain | AnyMethod ? {} : { readonly [N in keyof S as [Step<Exclude<S[N], undefined>>] extends [never] ? never : N]?: Step<Exclude<S[N], undefined>> }
/** What is wrong with `C` as changes of `S`, as far as only the names tell; nothing for one that fits. */
type Misnamed<C, S, Of extends string = ""> = { [N in keyof C & string]: N extends keyof Changes<S> ? IsGroup<Exclude<S[N & keyof S], undefined>> extends true ? Misnamed<C[N], Exclude<S[N & keyof S], undefined>, `${Of}${N}.`> : never
  : N extends keyof S ? `${Of}${N} is a value, which nobody calls: use replace` : `${Of}${N} is no member of the service: it would change nothing` }[keyof C & string]
type Text<X> = X extends string ? X : never
type Made<M> = M extends (...args: never) => infer X ? X : never
/** As `Plugin.define` checks its `make`: while `M` is not known yet, `Fits` types the parameters, and then a message takes the place of a type that does not fit. */
type Changing<M, S, Fits> = [M] extends [never] ? Fits : [unknown] extends [M] ? Fits
  : [Misnamed<Made<M>, S>] extends [never] ? [Text<Runs<Made<M>, Changes<S>>>] extends [never] ? M & Fits : Runs<Made<M>, Changes<S>> : Misnamed<Made<M>, S>

type ChangingFor<M, S, For> = Changing<M, NoInfer<S>, (consumer: For, service: NoInfer<S>) => Changes<NoInfer<S>>>

declare const OF_NEXT: unique symbol
/** What `next` succeeds or fails with. There is no other way to one, so that whoever is in front of every member gives each caller what the service has promised. */
interface OfNext<out Of> { readonly [OF_NEXT]: Of }
export interface MemberCall<For> {
  /** Its name, "orders.list" for one of a group, and "" for a service that is itself a function. */
  readonly member: string
  /** None for a member that is itself an `Effect` or a `Stream`. */
  readonly args: ReadonlyArray<unknown>
  readonly consumer: For
}
/** Stands in front of every member. It may run `next` more than once or not at all; to refuse a call it dies, as it does not know the errors of the member. */
export type Middleware<For> = (next: Effect.Effect<OfNext<"success">, OfNext<"failure">>, call: MemberCall<For>) => Effect.Effect<OfNext<"success">, OfNext<"failure">>
/** The members that nothing can wait in front of. */
type Immediate<S> = S extends AnyMethod ? IsImmediate<S> extends true ? "the service" : keyof S
  : { [N in keyof S]-?: IsImmediate<Exclude<S[N], undefined>> extends true ? N : IsGroup<Exclude<S[N], undefined>> extends true ? [Immediate<Exclude<S[N], undefined>>] extends [never] ? never : N : IsMixed<Exclude<S[N], undefined>> extends true ? N : never }[keyof S]
/** An object that does something and is no group, so that its members are not seen. */
type IsMixed<M> = 0 extends 1 & M ? false : [M] extends [AnyMethod | Live | Plain | ReadonlyArray<unknown>] ? false : true extends { [N in keyof M]-?: IsLive<Exclude<M[N], undefined>> }[keyof M] ? true : false
type IsLive<M> = [M] extends [never] ? false : 0 extends 1 & M ? false : [M] extends [Live] ? true : [M] extends [(...args: never) => infer Gives] ? [Gives] extends [never] ? false : 0 extends 1 & Gives ? false : [Gives] extends [Live] ? true : false : false
type IsImmediate<M> = M extends (...args: never) => infer Gives ? [Gives] extends [Live] ? false : true : false
/** A `Middleware`, or why nothing can stand in front of every member. */
type InFrontOf<S, For> = S extends Plain ? "the service is a plain value, which nobody calls: use replace"
  : [Immediate<S>] extends [never] ? Middleware<For> : `${Immediate<S> & string} gives no Effect and no Stream, so every would miss it: use make`

export interface InterceptionOptions {
  /** What `inspect` calls it. */
  readonly id?: string
}

const serviceOf = <S>(key: Context.Key<unknown, S>, service: S): S => {
  if (!isService(service)) throw new Error(`Bridger: an interception of ${key.key} is for its members, and it is a plain value: use replace`)
  return service
}
/** What stands in front of each member, by name. Read once, so that a class works as well as an object literal. */
const stepsOf = (changes: unknown): ReadonlyMap<string, unknown> => new Map(entriesOf(changes).filter(([, step]) => step !== undefined))
/** The types tell this too, but not of a service that is another object than its type says. One that is not there may be optional. */
const reaches = (place: string, step: unknown, member: unknown): void => {
  if (member !== undefined && standingOf(member) !== (typeof step === "function" ? "work" : "group")) throw new Error(`Bridger: an interception cannot stand in front of ${place}, as that is ${typeof step === "function" ? "nothing that is called" : "no object literal of methods, Effects and Streams"}: use replace`)
}
const changed = <S>(service: S, serviceId: string, changes: unknown, of = ""): S => {
  const steps = stepsOf(changes)
  for (const [name, member] of entriesOf(service)) if (steps.has(name)) reaches(`${of}${name} of ${serviceId}`, steps.get(name), member)
  function inFront<M>(name: string, next: M): M
  function inFront(name: string, next: unknown) { const step = steps.get(name); return isMethod(step) ? Reflect.apply(step, changes, [next]) : next }
  return viewOf(service, {
    method: (name, method) => {
      const next = (...args: ReadonlyArray<unknown>) => Reflect.apply(method, service, args), step = steps.get(name)
      return (args) => isMethod(step) ? Reflect.apply(step, changes, [next, ...args]) : next(...args)
    },
    work: (work, name) => inFront(name, work), stream: (stream, name) => inFront(name, stream),
    group: (group, name) => steps.has(name) ? changed(group, serviceId, steps.get(name), `${of}${name}.`) : group
  })
}
type AnyMiddleware<For> = (next: Effect.Effect<unknown, unknown, unknown>, call: MemberCall<For>) => Effect.Effect<unknown, unknown, unknown>
const guarded = <S, For>(service: S, serviceId: string, middleware: AnyMiddleware<For>, consumer: For, group = ""): S => {
  for (const [name, member] of entriesOf(service)) if (standingOf(member) === "closed") throw new Error(`Bridger: ${group}${name} of ${serviceId} does something and is no object literal of methods, Effects and Streams, so an interception of every member would miss that: use make`)
  const run = (work: Effect.Effect<unknown, unknown, unknown>, name: string, args: ReadonlyArray<unknown> = []) => Effect.suspend(() => middleware(work, { member: `${group}${name}`, args, consumer }))
  // What `next` gives here is the stream, unread: the middleware is done before its first element.
  const reading = (stream: Stream.Stream<unknown, unknown, unknown>, name: string, args?: ReadonlyArray<unknown>) => Stream.unwrap(Effect.as(run(Effect.void, name, args), stream))
  return viewOf(service, {
    method: (name, method) => (args) => {
      const gives = Reflect.apply(method, service, args)
      // It has to be called to know what it gives. That itself runs only if the middleware lets it.
      if (Effect.isEffect(gives)) return runningAs(gives, run(gives, name, args))
      if (Stream.isStream(gives)) return reading(gives, name, args)
      throw new Error(`Bridger: ${group}${name} of ${serviceId} returned no Effect and no Stream, so an interception of every member has missed that call`)
    },
    work: (work, name) => run(work, name), stream: (stream, name) => reading(stream, name),
    group: (inside, name) => guarded(inside, serviceId, middleware, consumer, `${group}${name}.`)
  })
}

/**
 * Gives one plugin its own view of a service, such as a logger that names it or a client that is slowed down. It adapts, and
 * protects nothing: a plugin that mounts another can leave it away there, and `Host.use`, `useAll` and `lease` give the service without it.
 */
export interface Interception<S> extends Wrapper<S, PluginId>, Ordinary {}

/** Who gets a service: a plugin, whoever provides it, or code of the application that calls the host on `realm`. */
export type Consumer = { readonly kind: "plugin"; readonly principal: PrincipalRef } | { readonly kind: "application"; readonly realm: string }
interface Imposed extends Brand.Brand<"@bridger/core/MandatoryInterception"> {}
const imposed = Brand.nominal<Imposed>()({})
interface Reach {
  /** "all", the default: also for the application's own `Host.use`, `useAll` and `lease`. "plugins": for plugins alone. */
  readonly appliesTo?: "plugins" | "all"
}
/**
 * A policy on a service, such as a log of who reads what. Given to a host, to a realm or with an installation, it is around every
 * other interception, also for the plugins that are mounted, and nobody can leave it away: only the end of the installation ends it.
 *
 * It covers what the host hands out. A service that a layer of the application reads by itself is for the application to change where it makes it.
 */
export interface MandatoryInterception<S> extends Wrapper<S, Consumer>, Reach, Imposed {}
/** One that a list for `Host.reconcile` can name. */
export interface NamedInterception<S> extends MandatoryInterception<S> { readonly id: string }

export interface MandatoryOptions extends InterceptionOptions, Reach {}
/** With an `id` it is one that a list can name. */
type Imposing<S, O> = O extends { readonly id: string } ? NamedInterception<S> : MandatoryInterception<S>
type Exactly<O> = O & { readonly [N in Exclude<keyof O, keyof MandatoryOptions>]: never }

// Overloads, as what fits is a condition on the service, which the compiler does not work out while that is generic.
function change<S, M, For>(key: Context.Key<unknown, S>, changes: ChangingFor<M, S, For>): Pick<Wrapper<S, For>, "key" | "wrap">
function change<S, For>(key: Context.Key<unknown, S>, changes: (consumer: For, service: S) => unknown): Pick<Wrapper<S, For>, "key" | "wrap"> {
  return { key, wrap: (service, consumer) => changed(serviceOf(key, service), key.key, changes(consumer, service)) }
}
/** What `next` gives is opaque only to those who write a middleware. */
function opened<For>(middleware: unknown): AnyMiddleware<For>
function opened(middleware: unknown) { return middleware }
function guard<S, For>(key: Context.Key<unknown, S>, middleware: InFrontOf<NoInfer<S>, For>): Pick<Wrapper<S, For>, "key" | "wrap">
function guard<S, For>(key: Context.Key<unknown, S>, middleware: unknown): Pick<Wrapper<S, For>, "key" | "wrap"> {
  return { key, wrap: (service, consumer) => guarded(serviceOf(key, service), key.key, opened(middleware), consumer) }
}
const ordinary = <S>(wrapper: Pick<Wrapper<S, PluginId>, "key" | "wrap">, { id }: InterceptionOptions = {}): Interception<S> => ({ ...wrapper, ...(id !== undefined && { id }), ...made })
function imposing<S, O extends MandatoryOptions>(wrapper: Pick<Wrapper<S, Consumer>, "key" | "wrap">, options: O | undefined): Imposing<S, O>
function imposing<S>(wrapper: Pick<Wrapper<S, Consumer>, "key" | "wrap">, { appliesTo, id }: MandatoryOptions = {}): MandatoryInterception<S> {
  return { ...wrapper, ...(id !== undefined && { id }), ...(appliesTo !== undefined && { appliesTo }), ...imposed }
}
/** What may stand in the place of a service: the same members, none of which gives work that nobody runs. */
type Replacing<W, S> = W & ByMember<S> & Runs<W, S> & NoOther<W, S>

/** The only ways to an interception. Each is called for each plugin by itself: once per start for a service that it requires, and at each use of an optional one. If that throws, the plugin does not get the service. */
export const Interception = {
  /**
   * Changes the members that it names, and leaves the others as they are. Each gets `next`, the member as it was, and then the arguments of the call. What stands outside of the
   * object that is returned, such as a counter, is there once for each plugin. `service` is for those that need another member of it.
   *
   * @example
   * ```ts
   * const labelled = Interception.make(Logger, ({ id }) => ({ log: (next, message) => next(`[${id}] ${message}`) }))
   * ```
   */
  make: <I, S, M>(key: Context.Key<I, S>, changes: ChangingFor<M, S, PluginId>, options?: InterceptionOptions): Interception<S> => ordinary(change<S, M, PluginId>(key, changes), options),
  /**
   * Stands in front of every member, also of those that the service gets later: for what is about the service as a whole, such as a log of who uses it. For a `Stream`, `next`
   * is over when it begins. A service that has a method which returns neither an `Effect` nor a `Stream` does not compile, as that would be missed.
   */
  every: <I, S>(key: Context.Key<I, S>, middleware: InFrontOf<NoInfer<S>, PluginId>, options?: InterceptionOptions): Interception<S> => ordinary(guard<S, PluginId>(key, middleware), options),
  /**
   * Gives something else in the place of the service, or of a plain value. To change a few members use `make`: a copy, `{ ...service, get }`, reads each getter once and
   * has that value from then on.
   */
  replace: <I, S, W extends NoInfer<S>>(key: Context.Key<I, S>, other: (service: NoInfer<S>, consumer: PluginId) => Replacing<W, NoInfer<S>>, options?: InterceptionOptions): Interception<S> => ordinary({ key, wrap: other }, options)
}
/** The same for a policy, whose `consumer` may also be the application. */
export const MandatoryInterception = {
  make: <I, S, M, const O extends MandatoryOptions = {}>(key: Context.Key<I, S>, changes: ChangingFor<M, S, Consumer>, options?: Exactly<O>): Imposing<S, O> => imposing(change<S, M, Consumer>(key, changes), options),
  every: <I, S, const O extends MandatoryOptions = {}>(key: Context.Key<I, S>, middleware: InFrontOf<NoInfer<S>, Consumer>, options?: Exactly<O>): Imposing<S, O> => imposing(guard<S, Consumer>(key, middleware), options),
  replace: <I, S, W extends NoInfer<S>, const O extends MandatoryOptions = {}>(key: Context.Key<I, S>, other: (service: NoInfer<S>, consumer: Consumer) => Replacing<W, NoInfer<S>>, options?: Exactly<O>): Imposing<S, O> => imposing({ key, wrap: other }, options)
}
export type Interceptions = ReadonlyArray<Interception<unknown>>
export type MandatoryInterceptions = ReadonlyArray<MandatoryInterception<unknown>>
