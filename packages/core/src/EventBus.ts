// Typed events between plugins (references/core behaviour 16). What happens to plugins themselves is on `Host.events`.
import { Cause, Context, Deferred, Duration, Effect, Equal, Exit, Fiber, Option, Scope, Schema, type Types } from "effect"
import { permitted, type AccessPolicyShape } from "./AccessPolicy.js"
import { Annotation, Annotations } from "./Annotations.js"
import { CurrentCorrelation } from "./Attribution.js"
import { listensTo, missingFrom } from "./Audience.js"
import { runAs } from "./CodeContext.js"
import { eventDescriptor, isSameEvent, type ContractVersion, type EventDescriptor, type EventIdentity } from "./Contract.js"
import type { HostEvent } from "./Events.js"
import { HostLink } from "./HostLink.js"
import type { EventMode } from "./internal/eventMode.js"
import { asWorkOf, type PassedOn } from "./internal/blame.js"
import { byCodeUnit } from "./internal/byCodeUnit.js"
import { CurrentDispatchChain, CurrentWaiters } from "./internal/inside.js"
import { isPositiveFinite } from "./internal/duration.js"
import { isCount } from "./internal/isCount.js"
import { LeftBehind } from "./internal/leftBehind.js"
import { checkNames, type Names } from "./internal/options.js"
import { ownTime, type Away } from "./internal/ownTime.js"
import { RuleMissing } from "./Errors.js"
import { endWithin, giveUp, holdingAs, holdingNothing, leasing, reserve, takeBack, type Reserved } from "./Lease.js"
import { messagesOf } from "./Lifecycle.js"
import { ActivePlugin, isHeldOpen, isOver, nameOf, type Activation, type Held, type HeldEvent, type Lease, type Owner } from "./Registration.js"
import { hears } from "./Realm.js"
import type { Registry } from "./Resolver.js"
import { DEFAULT } from "./Snapshot.js"
import { identified } from "./Telemetry.js"
import type { IsWork, Whole } from "./internal/work.js"

export type { EventMode } from "./internal/eventMode.js"

/** What a dispatch passes to each listener: one payload, or nothing. */
export type EventArgs = [] | [payload: unknown]

/** One kind of event. Its owner exports the key, and whoever listens or dispatches imports it. */
export interface EventKey<Args extends EventArgs, Result, E, Mode extends EventMode = EventMode> {
  /**
   * "domain/action". Whoever listens or dispatches with another key object of the same id is refused while one listens with this one,
   * as the payloads may differ: declare the key once and import it. Two that were both declared with schemas are compared by these instead.
   */
  readonly id: string
  /** Of one that was declared with schemas. */
  readonly described?: EventDescriptor
  readonly mode: Mode
  readonly concurrency?: number
  readonly failure?: "settle" | "fail-fast"
  /** Of one whose dispatch waits for its listeners. */
  readonly timeout?: WaitOptions["timeout"]
  readonly realm?: (...args: Args) => string
  /** Of a `check` event. */
  readonly requiredFrom?: RuleOptions["requiredFrom"]
  readonly "~types"?: { readonly args: Types.Invariant<Args>; readonly result: Types.Invariant<Result>; readonly error: Types.Invariant<E> }
}
/** Of an event with a payload. */
export interface EventOptions<in Payload> {
  /**
   * The realm that a dispatch concerns, read from its payload: `({ tenant }) => tenant`. Then only the plugins of that realm hear it,
   * with those of the "default" realm and the application, which hear all; a realm that is not defined is a defect. Without this,
   * every realm hears it. The bus does not work it out: a shared service, or a queue, dispatches for a realm that is not its own.
   */
  readonly realm?: (payload: Payload) => string
}
/** Of an event whose dispatch waits for its listeners, thus of any but `emit`. */
export interface WaitOptions {
  /**
   * How long each listener may take for itself in one dispatch: the time inside `next` is not its own. After that it is interrupted, and the dispatch ends with a defect that names it, so that a
   * `check` lets nothing pass. One that ignores its interruption is left behind a second later, also when the dispatcher is interrupted: it keeps its plugin until it ends, and its `next` runs
   * nothing any more. An earlier `Annotation.Deadline` of the dispatcher counts instead. Default: no limit, so that one that hangs holds up the dispatch.
   */
  readonly timeout?: Duration.Input
}
export interface ParallelOptions extends WaitOptions {
  /** How many listeners run at once. Default: the host's `limits.listenerConcurrency`. */
  readonly concurrency?: number
  /**
   * "settle", the default: every listener runs to its end, the first failure in their order fails the dispatch, and the others are
   * reported. "fail-fast": the first failure interrupts the rest, wherever they are.
   */
  readonly failure?: "settle" | "fail-fast"
}

/**
 * Of an event whose packages may each bring a key of their own, such as those of a marketplace. Within one major a later version may add optional fields to the payload, and
 * change nothing else. The bus decodes nothing: a listener gets the payload as it was dispatched.
 */
export interface DescribedOptions<Payload extends AnySchema> extends EventOptions<Payload["Type"]> {
  /** "MAJOR.MINOR.PATCH". */
  readonly version: ContractVersion
  readonly payload: Payload
  /** In place of the digest that is computed from the schemas, for those that have no JSON Schema. */
  readonly digest?: string
}
/** What a listener may fail with. Default: nothing. */
export interface DescribedError<Failure extends AnySchema> { readonly error?: Failure }
/** What a listener gives. Default: nothing. */
export interface DescribedResult<Success extends AnySchema, Failure extends AnySchema> extends DescribedError<Failure> { readonly success?: Success }
/** What a listener of `ask` answers. */
export interface DescribedAnswer<Success extends AnySchema, Failure extends AnySchema> extends DescribedError<Failure> { readonly success: Success }
type AnySchema = Schema.Codec<unknown, unknown>
type Described = Partial<Omit<DescribedOptions<AnySchema>, "realm"> & DescribedAnswer<AnySchema, AnySchema>>

/** Of a rule without which the event makes no sense. */
export interface RuleOptions {
  /**
   * The ids of the plugins whose rule has to take part. A plugin that is installed and lists the event in its `listens` is missed in any case; one of these also when
   * nobody has installed it, or somebody has turned it off: `check` then fails with `RuleMissing` and asks nobody.
   */
  readonly requiredFrom: readonly [plugin: string, ...others: ReadonlyArray<string>]
}

type OfRealm<Args extends EventArgs> = Pick<EventKey<Args, unknown, unknown>, "realm">
const OF_REALM: Names<OfRealm<[]>> = { realm: true }
const AWAITED: Names<OfRealm<[]> & WaitOptions> = { ...OF_REALM, timeout: true }
const DESCRIBED: Names<Described> = { version: true, payload: true, digest: true, success: true, error: true }
const KEY: Readonly<Record<EventMode, Readonly<Record<string, true>>>> = {
  emit: OF_REALM, ask: AWAITED, waterfall: AWAITED, check: { ...AWAITED, requiredFrom: true }, parallel: { ...AWAITED, concurrency: true, failure: true }
}
/** Its schemas as they are compared, if it has any. */
const describedBy = (id: string, { digest, error, payload, success, version }: Described): EventDescriptor | undefined => {
  if (version === undefined && payload === undefined) return undefined
  if (version === undefined || payload === undefined) throw new Error(`event ${id}: its version and the schema of its payload go together`)
  const found = eventDescriptor(version, { payload, success: success ?? Schema.Void, ...(error && { error }), ...(digest !== undefined && { digest }) })
  if (typeof found === "string") throw new Error(`event ${id}: ${found}`)
  return found
}
const declare = <Args extends EventArgs, Result, E, Mode extends EventMode>(id: string, mode: Mode, given: ParallelOptions & OfRealm<Args> & Pick<EventKey<Args, Result, E>, "requiredFrom"> & Described = {}): EventKey<Args, Result, E, Mode> => {
  checkNames(`event ${id}`, { ...KEY[mode], ...DESCRIBED }, given)
  if (given.timeout !== undefined && !isPositiveFinite(given.timeout)) throw new Error(`event ${id}: timeout must be a positive finite duration`)
  const { digest: _digest, error: _error, payload: _payload, success: _success, version: _version, ...options } = given, described = describedBy(id, given)
  return Object.freeze({ ...options, id, mode, ...(described && { described }) })
}

// Overloads, not a conditional type: that would not resolve in code that is generic in its payload.
function emit<Payload extends AnySchema>(id: string, options: DescribedOptions<Payload>): EventKey<[payload: Payload["Type"]], unknown, unknown, "emit">
function emit<_Payload extends void = void>(id: string): EventKey<[], unknown, unknown, "emit">
function emit<Payload>(id: string, options?: EventOptions<Payload>): EventKey<[payload: Payload], unknown, unknown, "emit">
function emit<Args extends EventArgs>(id: string, options?: OfRealm<Args> & Described): EventKey<Args, unknown, unknown, "emit"> { return declare(id, "emit", options) }

function parallel<Payload extends AnySchema, Success extends AnySchema = typeof Schema.Void, Failure extends AnySchema = typeof Schema.Never>(id: string, options: ParallelOptions & DescribedOptions<Payload> & DescribedResult<Success, Failure>): EventKey<[payload: Payload["Type"]], Success["Type"], Failure["Type"], "parallel">
function parallel<_Payload extends void = void, Result = void, E = never>(id: string, options?: ParallelOptions): EventKey<[], Result, E, "parallel">
function parallel<Payload, Result = void, E = never>(id: string, options?: ParallelOptions & EventOptions<Payload>): EventKey<[payload: Payload], Result, E, "parallel">
function parallel<Args extends EventArgs, Result, E>(id: string, options?: ParallelOptions & OfRealm<Args> & Described): EventKey<Args, Result, E, "parallel"> {
  if (options?.concurrency !== undefined && !isCount(options.concurrency)) throw new Error(`event ${id}: concurrency must be a positive integer`)
  return declare(id, "parallel", options)
}

function check<Payload extends AnySchema, Failure extends AnySchema = typeof Schema.Never>(id: string, options: WaitOptions & DescribedOptions<Payload> & DescribedError<Failure> & Partial<RuleOptions>): EventKey<[payload: Payload["Type"]], unknown, Failure["Type"], "check">
function check<_Payload extends void = void, E = never>(id: string, options?: WaitOptions & Partial<RuleOptions>): EventKey<[], unknown, E, "check">
function check<Payload, E = never>(id: string, options?: WaitOptions & Partial<RuleOptions> & EventOptions<Payload>): EventKey<[payload: Payload], unknown, E, "check">
function check<Args extends EventArgs, E>(id: string, options: WaitOptions & OfRealm<Args> & Partial<RuleOptions> & Described = {}): EventKey<Args, unknown, E, "check"> {
  if (options.requiredFrom?.length === 0) throw new Error(`event ${id}: requiredFrom must name a plugin`)
  return declare(id, "check", options)
}

function ask<Payload extends AnySchema, Success extends AnySchema, Failure extends AnySchema = typeof Schema.Never>(id: string, options: WaitOptions & DescribedOptions<Payload> & DescribedAnswer<Success, Failure>): EventKey<[payload: Payload["Type"]], Option.Option<Success["Type"]>, Failure["Type"], "ask">
function ask<_Payload extends void, Answer, E = never>(id: string, options?: WaitOptions): EventKey<[], Option.Option<Answer>, E, "ask">
function ask<Payload, Answer, E = never>(id: string, options?: WaitOptions & EventOptions<Payload>): EventKey<[payload: Payload], Option.Option<Answer>, E, "ask">
function ask<Args extends EventArgs, Answer, E>(id: string, options?: WaitOptions & OfRealm<Args> & Described): EventKey<Args, Option.Option<Answer>, E, "ask"> { return declare(id, "ask", options) }

function waterfall<Payload extends AnySchema, Success extends AnySchema = typeof Schema.Void, Failure extends AnySchema = typeof Schema.Never>(id: string, options: WaitOptions & DescribedOptions<Payload> & DescribedResult<Success, Failure>): EventKey<[payload: Payload["Type"]], Success["Type"], Failure["Type"], "waterfall">
function waterfall<_Payload extends void = void, Result = void, E = never>(id: string, options?: WaitOptions): EventKey<[], Result, E, "waterfall">
function waterfall<Payload, Result = void, E = never>(id: string, options?: WaitOptions & EventOptions<Payload>): EventKey<[payload: Payload], Result, E, "waterfall">
function waterfall<Args extends EventArgs, Result, E>(id: string, options?: WaitOptions & OfRealm<Args> & Described): EventKey<Args, Result, E, "waterfall"> { return declare(id, "waterfall", options) }

/**
 * Declares an event, by the one way in which it is dispatched: `Event.emit<{ readonly invoiceId: string }>("billing/invoice-posted")`,
 * and for the others `Event.parallel<Payload, Result, E>(id)`, with the result and the error of each listener. `void` is no payload.
 * `Event.check<Payload, E>(id)` is a rule: each listener lets it pass, or fails; name those that it cannot do without in `requiredFrom`. `Event.ask<Payload, Answer, E>(id)` is a question: each
 * listener answers with `Option.some`, or passes it on with `Option.none()`.
 * Each also takes its types from schemas, with a version: `Event.emit("billing/invoice-posted", { version: "1.0.0", payload: Schema.Struct({ … }) })`, and `success` and `error` where it
 * has a result: then packages that each bring a key of their own hear each other, as long as the schemas fit.
 * An `emit` event states neither: its listeners may fail with anything, as whoever emits hears nothing of it.
 */
export const Event = { emit, parallel, check, ask, waterfall }

/** Among those that ask for the same, the application goes first, then plugins by their id. So it does not matter when each one started. */
export interface OrderOptions {
  /** The lower runs first. Default 0. */
  readonly priority?: number
  /** Before those of the same priority that do not ask for it, and before what the same plugin has prepended until now. */
  readonly prepend?: boolean
}
/** Of a listener that nobody waits for: one of `emit`, or one that observes. The others hold up the dispatch, so that nothing piles up. */
export interface ListenerOptions extends OrderOptions {
  /** How many of its calls may run or wait for their turn; one more is dropped, and reported. Default: the host's `limits.listenerConcurrency`. */
  readonly maxInFlight?: number
  /** One call at a time, in the order of the dispatches. */
  readonly serialised?: boolean
}

const LISTENER: Names<ListenerOptions> = { priority: true, prepend: true, maxInFlight: true, serialised: true }
/** Refuses the options of `emit` also where they come in a variable. */
interface AwaitedOptions extends OrderOptions { readonly maxInFlight?: never; readonly serialised?: never }
interface OnOptions { readonly emit: ListenerOptions; readonly parallel: AwaitedOptions; readonly check: AwaitedOptions; readonly ask: AwaitedOptions }

type SuccessOf<X> = X extends Effect.Effect<infer A, unknown, unknown> ? A : never
/** Compared by the success alone: an `Effect` of anything is assignable to an `Effect<void>`. */
type Ruling<Mode, Returned> = [Mode] extends ["check"] ? [SuccessOf<Returned>] extends [void] ? unknown : [unknown] extends [SuccessOf<Returned>] ? unknown /* it is the error that does not fit */ : "a rule returns nothing: it refuses by failing" : unknown
/** The payload and what follows it. A condition, so that the compiler has the payload from the event and never from the listener. */
type Before<Args extends EventArgs, Last extends readonly [unknown]> = Args extends unknown ? [...Args, ...Last] : never
/** An event whose result is an `Effect` may have one. */
type Running<Result, Returned> = IsWork<Result> extends true ? unknown : Whole<SuccessOf<Returned>>

/**
 * A listener lives as long as the scope it is registered in; one of a plugin hears events while the plugin starts and runs. While it
 * runs it holds its plugin like a caller of `Host.use`, so that nothing it needs is closed under it.
 *
 * It runs for the dispatcher, whose span, correlation and "events" labels it sees, but not as them: it has no actor. No listener
 * can refuse or change what the host does; that is for the `OperationGate`.
 */
export interface EventBus {
  /** A listener of a `check` event returns nothing: it lets pass, or fails. One that returns a value, such as `false`, does not compile, and is a defect of the dispatch. */
  readonly on: <Args extends EventArgs, Result, E, Mode extends Exclude<EventMode, "waterfall">, Returned extends Effect.Effect<NoInfer<Result>, NoInfer<E>>>(
    event: EventKey<Args, Result, E, Mode>, listener: (...args: NoInfer<Args>) => Returned & Ruling<Mode, Returned> & Running<Result, Returned>, options?: OnOptions[Mode]
  ) => Effect.Effect<void, never, Scope.Scope>
  /** Takes part in the outcome. `next`, after the payload, runs the rest of the chain, at most once; without it the listener answers in place of the rest. */
  readonly around: <Args extends EventArgs, Result, E, Returned extends Effect.Effect<NoInfer<Result>, NoInfer<E>>>(
    event: EventKey<Args, Result, E, "waterfall">, listener: (...args: Before<Args, [next: Effect.Effect<NoInfer<Result>, NoInfer<E>>]>) => Returned & Running<Result, Returned>, options?: AwaitedOptions
  ) => Effect.Effect<void, never, Scope.Scope>
  /**
   * Is told, after the payload, how each dispatch has ended for whoever asked, be it by an interruption. Nobody waits for it and nothing
   * it does changes the outcome: like a listener of `emit` it may fail with anything, which is reported, and is dropped under overload.
   */
  readonly observe: <Args extends EventArgs, Result, E, Returned extends Effect.Effect<unknown, unknown>>(
    event: EventKey<Args, Result, E, "waterfall">, listener: (...args: Before<Args, [exit: Exit.Exit<NoInfer<Result>, NoInfer<E>>]>) => Returned & Running<unknown, Returned>, options?: ListenerOptions
  ) => Effect.Effect<void, never, Scope.Scope>
  /** Starts every listener and waits for none. A failure is reported as `listener-failed`; under overload calls are dropped. */
  readonly emit: <Args extends EventArgs>(event: EventKey<Args, unknown, unknown, "emit">, ...args: NoInfer<Args>) => Effect.Effect<void>
  /** Every result, in the order of the listeners. */
  readonly parallel: <Args extends EventArgs, Result, E>(event: EventKey<Args, Result, E, "parallel">, ...args: NoInfer<Args>) => Effect.Effect<ReadonlyArray<Result>, E>
  /**
   * One after the other, up to the first that fails. With nobody to ask it succeeds. It fails with `RuleMissing`, and asks nobody, while an installed plugin that lists the event in its
   * `listens` does not hear it, as it has failed or waits, or one that `requiredFrom` names.
   */
  readonly check: <Args extends EventArgs, E>(event: EventKey<Args, unknown, E, "check">, ...args: NoInfer<Args>) => Effect.Effect<void, E | RuleMissing>
  /** One after the other, up to the first that answers with `Option.some`, or fails. `Option.none()` when nobody answers. */
  readonly ask: <Args extends EventArgs, Answer, E>(event: EventKey<Args, Option.Option<Answer>, E, "ask">, ...args: NoInfer<Args>) => Effect.Effect<Option.Option<Answer>, E>
  /** `post.pipe(events.waterfall(Posting, { invoiceId }))` runs `post` inside the listeners, the first outermost. `events.waterfall(...)(post)` is the same, and infers literals in `post`. */
  readonly waterfall: <Args extends EventArgs, Result, E>(event: EventKey<Args, Result, E, "waterfall">, ...args: NoInfer<Args>) => <Final extends Effect.Effect<Result, E>>(final: Final & Running<Result, Final>) => Effect.Effect<Result, E>
}
/** A base service of every host: list it in `requires`. */
export class Events extends Context.Service<Events, EventBus>()("@bridger/core/Events") {}

/** What the bus reads of a key that it does not have to call. */
interface Declared extends EventIdentity { readonly mode: EventMode; readonly realm?: unknown; readonly requiredFrom?: unknown }
interface Registered extends Held, ListenerOptions {
  readonly id: string
  readonly key: Declared
  readonly owner: Owner | undefined
  readonly priority: number
  readonly prepend: boolean
  /** Counts up with each registration. */
  readonly number: number
  removed: boolean
  /** Of one that nobody waits for: the calls that run or wait, those dropped since it was last below its bound, and those dropped ever. */
  inFlight: number
  overflow: number
  dropped: number
  /** Of one that is waited for. */
  readonly leftBehind: LeftBehind
  /** Done when the latest call of a serialised listener is over. */
  last?: Deferred.Deferred<void>
}
// `run` is a method, so that one list can hold those of every event: `key` says of which they are.
interface On<Args, Result, E> extends Registered { readonly by: "on"; run(args: Args): Effect.Effect<Result, E> }
interface Around<Args, Result, E> extends Registered { readonly by: "around"; run(args: Args, next: Effect.Effect<Result, E>): Effect.Effect<Result, E> }
interface Observe<Args, Result, E> extends Registered { readonly by: "observe"; run(args: Args, exit: Exit.Exit<Result, E>): Effect.Effect<unknown, unknown> }
type Listener = On<never, unknown, unknown> | Around<never, unknown, unknown> | Observe<never, unknown, unknown>
/** Whether both keys mean the same payload and result: one object that both import, or two whose schemas fit. */
const isSameKey = (a: EventIdentity, b: EventIdentity) => a === b || (a.id === b.id && a.described !== undefined && b.described !== undefined && isSameEvent(a.described, b.described))
// That tells the types of an event (see `EventKey`).
const isOn = <Args extends EventArgs, Result, E>(key: EventKey<Args, Result, E>) => (x: Listener): x is On<Args, Result, E> => x.by === "on" && isSameKey(x.key, key)
const isAround = <Args extends EventArgs, Result, E>(key: EventKey<Args, Result, E>) => (x: Listener): x is Around<Args, Result, E> => x.by === "around" && isSameKey(x.key, key)
const isObserve = <Args extends EventArgs, Result, E>(key: EventKey<Args, Result, E>) => (x: Listener): x is Observe<Args, Result, E> => x.by === "observe" && isSameKey(x.key, key)
/** No plugin has the empty name that this gives the application. */
const whoListens = ({ owner }: Listener) => owner ? nameOf(owner.registration) : { id: "", realm: "" }
/** Of what is there, and not of when it came: only listeners of one plugin are told apart by that. */
const inOrder = (a: Listener, b: Listener) => {
  const x = whoListens(a), y = whoListens(b)
  return a.priority - b.priority || Number(b.prepend) - Number(a.prepend) || byCodeUnit(x.id, y.id) || byCodeUnit(x.realm, y.realm)
    || (a.prepend ? b.number - a.number : a.number - b.number)
}
interface Dispatch { readonly chain: ReadonlyArray<string>; readonly annotations: Annotations; readonly correlationId: Option.Option<string> }
/** The result of `listener` is missing because its plugin had to go: that is not its failure, but may be one of whoever asked it. */
class Removed extends Error {
  constructor(readonly listener: Listener) {
    super(`a listener of ${listener.key.id} was removed during the dispatch`)
    // Effect compares the reasons of a cause, and would otherwise walk through the whole host.
    Equal.byReferenceUnsafe(this)
  }
}

type Told = Extract<HostEvent, { readonly type: "listener-failed" | "listener-overflow" }>
export type Tell = (event: Told extends infer T ? T extends Told ? Omit<T, "hostId" | "seq" | "timestamp" | "revision"> : never : never) => Effect.Effect<void>

/** The other key would leave them out or be misread. Only those that listen now count: a plugin that is loaded anew brings a key object of its own. */
const refuseOtherKey = (key: Declared, listeners: ReadonlyArray<Listener>) => {
  const other = listeners.find((listener) => !isSameKey(listener.key, key))
  if (other) throw heardUnderOtherKey(other, key)
}
/** The types cannot tell two keys of one id apart, nor can the bus tell whether they differ, unless both have schemas: else only the object that both import is safe (ADR-BR-011). */
const heardUnderOtherKey = ({ key: { described, id }, owner }: Listener, other: EventIdentity) => {
  const who = owner ? `plugin ${owner.registration.def.id}` : "the application"
  return new Error(described && other.described ? `event ${id}: ${who} listens for version ${described.version}, whose schemas do not fit those of version ${other.described.version}`
    : `event ${id} has two keys, which may differ in their payload: ${who} listens with another one than this; is a package bundled twice?`)
}
/** The plugin of a listener that was built with another version of the event, whose schemas do not fit. */
const outdated = ({ key, owner }: Listener, dispatched: EventIdentity): RuleMissing["plugins"][number] | undefined => owner && key.described && dispatched.described && !isSameKey(key, dispatched)
  ? { ...nameOf(owner.registration), state: "other-version", listensFor: key.described.version, dispatched: dispatched.described.version } : undefined
/** Whether the listener hears a dispatch that concerns `realm`, or, when that is undefined, every realm. */
const isConcerned = ({ owner }: Listener, realm: string | undefined) => hears(owner?.registration.realm.id ?? DEFAULT, realm)

/** `scope` is that of the host: its end interrupts what `emit` started. */
export const makeBus = ({ closeTimeout, dispatched, drainTimeout, emitDepthCap, link, listenerConcurrency, listenersUp, policy, registry, scope, tell }: {
  readonly registry: Registry
  readonly policy: AccessPolicyShape | undefined
  readonly link: HostLink
  /** Told of every `emit`, for the plugins that it wakes: they hear it once they run. */
  readonly dispatched: (event: HeldEvent) => Effect.Effect<void>
  /** Until all who listen to the event are there or cannot be (`Audience`): else a rule would be passed over while its plugin restarts. */
  readonly listenersUp: (eventId: string, realm: string | undefined) => Effect.Effect<void>
  readonly listenerConcurrency: number
  readonly emitDepthCap: number
  /** How long a call may run on once its listener is removed, and then, once it is interrupted, as for a holder that a stop has interrupted. */
  readonly drainTimeout: Duration.Duration
  readonly closeTimeout: Duration.Duration
  readonly scope: Scope.Scope
  readonly tell: Tell
}): {
  readonly bus: EventBus
  /**
   * Has the listeners that the run has now hear an event which came before them, as an `emit` that nobody made. Nothing when it has none.
   * They hold the run from this step on, so that a stop which comes before the effect runs waits for them: the effect must be run.
   */
  readonly deliver: (running: Activation, event: HeldEvent) => Effect.Effect<void> | undefined
} => {
  const listeners = new Map<string, ReadonlyArray<Listener>>(), declared = new Map<string, { readonly mode: EventMode; readonly ofRealm: boolean; readonly hasRequired: boolean }>()
  let registered = 0

  /** The types say all this already, to whoever does not go around them. */
  const claim = (key: Declared, used: string, accepts: ReadonlyArray<EventMode>) => {
    const { id, mode, realm, requiredFrom } = key, ofRealm = realm !== undefined, hasRequired = requiredFrom !== undefined, known = declared.get(id) ?? { mode, ofRealm, hasRequired }, first = known.mode
    if (!accepts.includes(mode) || first !== mode) throw new Error(`event ${id} is of mode "${first}", not for ${used}${first === mode ? "" : ` with a key of mode "${mode}"`}`)
    if (known.ofRealm !== ofRealm) throw new Error(`event ${id} has two keys, and only one says which realm it concerns`)
    if (known.hasRequired !== hasRequired) throw new Error(`event ${id} has two keys, and only one says whose rules it requires`)
    declared.set(id, known)
  }
  /** Like the services of its plugin, but from the build on: a plugin that listens before it reads a state misses no change of it. */
  const admits = ({ owner, removed }: Listener) => {
    if (removed || !owner) return !removed
    return !isOver(owner) && !owner.running.signal // reported broken: it will be stopped
  }
  const of = (event: string) => (listeners.get(event) ?? []).filter(admits)
  const whose = ({ id, key, owner }: Listener) => ({ event: key.id, listenerId: id, ...(owner && { plugin: nameOf(owner.registration), activation: owner.running.number }) })
  const failedWith = (listener: Listener, cause: Cause.Cause<unknown>) => {
    const error = Cause.squash(cause)
    if (error instanceof Removed && error.listener === listener) return Effect.void
    const message = messagesOf(Exit.failCause(cause))[0] ?? "it was interrupted", log = Effect.logWarning(`Bridger: a listener of ${listener.key.id}${listener.owner ? `, from plugin ${listener.owner.registration.def.id},` : ""} failed: ${message}`, cause)
    return Effect.andThen(listener.owner ? identified(nameOf(listener.owner.registration))(log) : log, tell({ type: "listener-failed", ...whose(listener), message }))
  }

  /** For a listener whose failure goes to the dispatcher, who cannot see whose it is: a defect is told as one of it. What it fails with is its answer. */
  const blamed = (listener: Listener) => asWorkOf((own) => failedWith(listener, own))

  const register = (key: Declared, used: Listener["by"], make: (registered: Registered) => Listener, options: ListenerOptions = {}) => Effect.uninterruptible(Effect.gen(function* () {
    const { maxInFlight, prepend = false, priority = 0, serialised } = options
    checkNames(`a listener of ${key.id}`, LISTENER, options)
    claim(key, `\`${used}\``, used === "on" ? ["emit", "parallel", "check", "ask"] : ["waterfall"])
    refuseOtherKey(key, of(key.id))
    if (!Number.isFinite(priority)) throw new Error(`event ${key.id}: the priority of a listener must be a finite number`)
    if (maxInFlight !== undefined && !isCount(maxInFlight)) throw new Error(`event ${key.id}: maxInFlight must be a positive integer`)
    yield* permitted(policy, { kind: "listen", event: key.id, style: used })
    const n = ++registered, owner = Option.getOrUndefined(yield* ActivePlugin)
    if (owner && key.mode === "check" && !listensTo(owner.registration, key.id)) throw new Error(`event ${key.id}: plugin ${owner.registration.def.id} has a rule for it, and its definition does not say so: list the event in \`listens\`, or nobody would miss the rule when the plugin fails`)
    const listener = make({
      id: String(n), key, owner, priority, prepend, number: n, leases: new Set(), removed: false, inFlight: 0, overflow: 0, dropped: 0, leftBehind: new LeftBehind(),
      ...(serialised && { serialised }), ...(maxInFlight !== undefined && { maxInFlight })
    })
    listeners.set(key.id, [...listeners.get(key.id) ?? [], listener].sort(inOrder))
    owner?.running.listeners.add(listener)
    if (owner && key.mode !== "emit") (owner.registration.asked ??= new Set()).add(key.id)
    const scope = yield* Effect.scope, context = yield* Effect.context<never>()
    // Of `Effect.addFinalizer` it would only see who waited for the registration, and not who waits for whoever closes the scope.
    yield* Scope.addFinalizerExit(scope, (exit) => Effect.flatMap(CurrentWaiters, (waiters) => Effect.provideContext(Effect.gen(function* () {
      // A stop has waited for its leases by now, and a build that failed is not to be held up. A listener that ends itself cannot wait for its own end.
      const closesNow = owner !== undefined && (!isHeldOpen(owner) || (owner.registration.status.state === "starting" && Exit.isFailure(exit))), own = waiters.listeners.includes(listener)
      listener.removed = true
      const left = (listeners.get(key.id) ?? []).filter((x) => x !== listener)
      if (left.length > 0) listeners.set(key.id, left)
      else listeners.delete(key.id)
      if (!own && listener.leases.size > 0) yield* closesNow ? endNow(listener) : endInTime(listener)
      owner?.running.listeners.delete(listener)
    }), context)))
  }))
  /** What to say of the calls that have not ended, though interrupted. Nothing when all have. They keep their leases until they end. */
  const interrupted = (listener: Listener) => Effect.map(takeBack(listener, closeTimeout), ({ left }) => left === 0 ? undefined
    : `a listener of ${listener.key.id} was removed, and ${left} of its calls still run ${Duration.toMillis(closeTimeout)} ms after they were interrupted`)
  /** While its plugin runs on, or it has none. */
  const endInTime = Effect.fnUntraced(function* (listener: Listener) {
    if (yield* endWithin(listener, drainTimeout)) return
    yield* Effect.logWarning(`Bridger: a listener of ${listener.key.id} is interrupted: it was removed, and still runs once the host's drain time has passed`)
    const stuck = yield* interrupted(listener)
    if (stuck !== undefined) yield* Effect.logWarning(`Bridger: ${stuck}${listener.owner ? `: plugin ${listener.owner.registration.def.id} cannot stop before they end` : ""}`)
  })
  /** While its plugin closes: nobody else waits for those calls, so that what still runs is a failure of this cleanup. */
  const endNow = (listener: Listener) => Effect.flatMap(interrupted(listener), (stuck) => stuck === undefined ? Effect.void : Effect.die(new Error(stuck)))

  const begin = Effect.fnUntraced(function*<Args extends EventArgs>(key: Declared & OfRealm<Args>, mode: EventMode, args: Args) {
    const outer = yield* CurrentDispatchChain, chain = [...outer, key.id]
    if (outer.length >= emitDepthCap) throw new Error(`events nest deeper than emitDepthCap, ${emitDepthCap}: ${chain.join(" -> ")}`)
    claim(key, `\`${mode}\``, [mode])
    yield* permitted(policy, { kind: "emit", event: key.id, mode })
    const realm = key.realm?.(...args)
    if (realm !== undefined && !registry.realms.has(realm)) throw new Error(`event ${key.id} concerns realm "${realm}", which is not defined`)
    const dispatch: Dispatch = { chain, annotations: Annotations.filter(yield* Annotation.current, "events"), correlationId: yield* CurrentCorrelation.get }
    if (mode !== "emit") yield* listenersUp(key.id, realm)
    const listeners = of(key.id).filter((listener) => isConcerned(listener, realm))
    // Without them a rule would not be asked, or an answer be missing. `emit` waits for nobody: there they only fail themselves.
    // One that only has to be brought up to date is told of by `check` itself, with its plugin.
    if (mode !== "emit") refuseOtherKey(key, mode === "check" ? listeners.filter((x) => !outdated(x, key)) : listeners)
    if (mode === "emit") yield* dispatched({ ...dispatch, key, args, realm })
    return { dispatch, listeners, realm }
  })
  /** What one call of a listener holds: itself, and the run of its plugin. */
  const heldBy = (listener: Listener): Lease["on"] => {
    const { owner } = listener, held = { of: { kind: "listener" as const, id: listener.key.id }, ...(owner && { plugin: nameOf(owner.registration) }) }
    return new Map<Held, typeof held>([[listener, held], ...(owner ? [[owner.running, held] as const] : [])])
  }
  /** One call of a listener. Dies with `Removed` when it is gone, or has to go before it is done. `unawaited`: the dispatcher does not wait for it, and may have reserved its lease. */
  const invoke = <A, E>(dispatch: Dispatch, listener: Listener, call: () => Effect.Effect<A, E>, unawaited?: { readonly reserved: Reserved | undefined }): Effect.Effect<A, E> => Effect.suspend(() => {
    const gone = Effect.die(new Removed(listener)), { owner } = listener, { annotations, chain, correlationId } = dispatch, reserved = unawaited?.reserved
    const work = Effect.suspend(call).pipe(
      Effect.updateService(CurrentWaiters, (waiters) => ({ ...waiters, listeners: [...waiters.listeners, listener] })), Effect.provideService(CurrentDispatchChain, chain), runAs({ kind: "listener", link, owner, awaited: !unawaited, annotations, correlationId }))
    // A lease that is reserved was admitted when it was taken.
    return leasing(() => !reserved && !admits(listener) ? gone : {
      on: heldBy(listener), reserved,
      use: (runLeased) => Effect.flatMap(runLeased(work, Fiber.await), ({ end }) => end.state === "ended" ? end.exit : gone)
    })
  })

  const whoseIs = (listener: Listener) => whose(listener).plugin?.id ?? "the application"
  /** One call that the dispatcher waits for, as long as the event lets it. Its lease ends with the call, and a defect of it is told, also once nobody waits any more. What the listener runs that is not its own goes through `passedOn`. */
  const awaited = <A, E>(dispatch: Dispatch, { id, timeout }: Pick<EventKey<EventArgs, unknown, unknown>, "id" | "timeout">, listener: Listener, call: (passedOn: PassedOn, away: Away) => Effect.Effect<A, E>): Effect.Effect<A, E> => Effect.suspend(() => {
    const calling = (away: Away) => blamed(listener)((passedOn) => invoke(dispatch, listener, () => call(passedOn, away)))
    // `invoke` says of one that is gone that it is, and that is no failure of it.
    if (timeout === undefined || !admits(listener)) return calling((other) => other)
    return ownTime({
      limit: Duration.fromInputUnsafe(timeout), leftBehind: listener.leftBehind, most: listenerConcurrency,
      unanswered: (why) => blamed(listener)(() => Effect.die(new Error(`event ${id}: a listener of ${whoseIs(listener)} ${why}`)))
    }, calling)
  })

  /** One call that nobody waits for, in a fiber of the host. */
  const start = (dispatch: Dispatch, listener: Listener, run: () => Effect.Effect<unknown, unknown>, reserved?: Reserved) => Effect.suspend(() => {
    const bound = listener.maxInFlight ?? listenerConcurrency
    if (listener.inFlight >= bound) {
      if (reserved) giveUp(reserved)
      listener.dropped++
      return ++listener.overflow === 1 ? tell({ type: "listener-overflow", ...whose(listener), bound, dropped: 1 }) : Effect.void
    }
    listener.inFlight++
    const before = listener.last, over = Deferred.makeUnsafe<void>()
    if (listener.serialised) listener.last = over
    const call = invoke(dispatch, listener, run, { reserved }).pipe(Effect.catchCause((cause) => failedWith(listener, cause)))
    return Effect.forkIn(Effect.ensuring(before ? Effect.andThen(Deferred.await(before), call) : call, Effect.suspend(() => {
      const dropped = listener.overflow
      listener.inFlight--
      listener.overflow = 0
      Deferred.doneUnsafe(over, Exit.void)
      return dropped > 0 ? tell({ type: "listener-overflow", ...whose(listener), bound, dropped, ended: true }) : Effect.void
    })), scope, { startImmediately: true })
  })

  const deliver = (running: Activation, { annotations, args, chain, correlationId, key }: HeldEvent) => {
    const heard = of(key.id).filter((x): x is On<ReadonlyArray<unknown>, unknown, unknown> => x.by === "on" && x.owner?.running === running)
    if (heard.length === 0) return undefined
    const dispatch: Dispatch = { chain, annotations, correlationId }
    // It runs in the fiber context of whatever woke the plugin, which waits for none of this.
    const calls = heard.map((listener) => isSameKey(listener.key, key)
      ? start(dispatch, listener, () => listener.run(args), reserve({ on: heldBy(listener), by: Option.none() }))
      : failedWith(listener, Cause.die(heardUnderOtherKey(listener, key))))
    return holdingNothing(Effect.all(calls, { discard: true }))
  }

  // Overloads, as what follows the payload is a condition on `Args`, which the compiler does not work out while `Args` is generic.
  function around<Args extends EventArgs, Result, E, Returned extends Effect.Effect<NoInfer<Result>, NoInfer<E>>>(event: EventKey<Args, Result, E, "waterfall">, listener: (...args: Before<Args, [next: Effect.Effect<NoInfer<Result>, NoInfer<E>>]>) => Returned, options?: AwaitedOptions): Effect.Effect<void, never, Scope.Scope>
  function around<Result, E>(event: EventKey<EventArgs, Result, E, "waterfall">, listener: (...args: Before<EventArgs, [next: Effect.Effect<Result, E>]>) => Effect.Effect<Result, E>, options?: AwaitedOptions) {
    return register(event, "around", (registered) => ({ ...registered, by: "around", run: (args: EventArgs, next: Effect.Effect<Result, E>) => listener(...args, next) }), options)
  }
  function observe<Args extends EventArgs, Result, E>(event: EventKey<Args, Result, E, "waterfall">, listener: (...args: Before<Args, [exit: Exit.Exit<NoInfer<Result>, NoInfer<E>>]>) => Effect.Effect<unknown, unknown>, options?: ListenerOptions): Effect.Effect<void, never, Scope.Scope>
  function observe<Result, E>(event: EventKey<EventArgs, Result, E, "waterfall">, listener: (...args: Before<EventArgs, [exit: Exit.Exit<Result, E>]>) => Effect.Effect<unknown, unknown>, options?: ListenerOptions) {
    return register(event, "observe", (registered) => ({ ...registered, by: "observe", run: (args: EventArgs, exit: Exit.Exit<Result, E>) => listener(...args, exit) }), options)
  }

  const bus: EventBus = {
    on: <Args extends EventArgs, Result, E, Mode extends Exclude<EventMode, "waterfall">>(event: EventKey<Args, Result, E, Mode>, listener: (...args: NoInfer<Args>) => Effect.Effect<NoInfer<Result>, NoInfer<E>>, options?: OnOptions[Mode]) =>
      register(event, "on", (registered) => ({ ...registered, by: "on", run: (args: Args) => listener(...args) }), options),
    around,
    observe,
    emit: (event, ...args) => Effect.flatMap(begin(event, "emit", args), ({ dispatch, listeners }) => Effect.andThen(
      Effect.forEach(listeners.filter((x) => !isSameKey(x.key, event)), (listener) => failedWith(listener, Cause.die(heardUnderOtherKey(listener, event))), { discard: true }),
      Effect.forEach(listeners.filter(isOn(event)), (listener) => start(dispatch, listener, () => listener.run(args)), { discard: true }))),
    parallel: (event, ...args) => Effect.gen(function* () {
      const { dispatch, listeners: heard } = yield* begin(event, "parallel", args), listeners = heard.filter(isOn(event)), { concurrency = listenerConcurrency, failure } = event
      const call = (listener: (typeof listeners)[number]) => awaited(dispatch, event, listener, () => listener.run(args))
      if (failure === "fail-fast") return yield* Effect.forEach(listeners, call, { concurrency })
      const ended = yield* Effect.forEach(listeners, (listener) => Effect.map(Effect.exit(call(listener)), (exit) => ({ exit, listener })), { concurrency })
      const [first, ...others] = ended.flatMap(({ exit, listener }) => Exit.isFailure(exit) ? [{ cause: exit.cause, listener }] : [])
      if (!first) return ended.flatMap(({ exit }) => Exit.isSuccess(exit) ? [exit.value] : [])
      // The dispatcher gets the first alone, so what the others failed with is told as well. Their defects were.
      yield* Effect.forEach(others, ({ cause, listener }) => {
        const answers = cause.reasons.filter((reason) => !Cause.isDieReason(reason))
        return answers.length > 0 ? failedWith(listener, Cause.fromReasons(answers)) : Effect.void
      }, { discard: true })
      return yield* Effect.failCause(first.cause)
    }),
    check: (event, ...args) => Effect.gen(function* () {
      const { dispatch, listeners: heard, realm } = yield* begin(event, "check", args), listeners = heard.filter(isOn(event))
      // A plugin that has several listeners is told once.
      const unfit = new Map(heard.flatMap((x) => { const why = outdated(x, event); return x.owner && why ? [[x.owner.registration, why] as const] : [] }))
      const plugins = [...unfit.values(), ...missingFrom(registry, event, realm, new Set(heard.flatMap(({ owner }) => owner ? [owner.registration] : [])))]
      if (plugins.length > 0) return yield* new RuleMissing({ event: event.id, plugins })
      for (const listener of listeners) {
        const returned = yield* awaited(dispatch, event, listener, () => listener.run(args))
        // It may mean a refusal by it, such as `false`.
        if (returned !== undefined) return yield* Effect.die(new Error(`event ${event.id}: the rule of ${whoseIs(listener)} returned a value: a rule refuses by failing, and returns nothing`))
      }
    }),
    ask: (event, ...args) => Effect.gen(function* () {
      const { dispatch, listeners } = yield* begin(event, "ask", args)
      for (const listener of listeners.filter(isOn(event))) {
        const answer = yield* awaited(dispatch, event, listener, () => listener.run(args))
        if (Option.isSome(answer)) return answer
      }
      return Option.none()
    }),
    waterfall: <Args extends EventArgs, Result, E>(event: EventKey<Args, Result, E, "waterfall">, ...args: NoInfer<Args>) => (final: Effect.Effect<NoInfer<Result>, NoInfer<E>>) => Effect.gen(function* () {
      const { dispatch, listeners: heard } = yield* begin(event, "waterfall", args), listeners = heard.filter(isAround(event)), observers = heard.filter(isObserve(event)), dispatcher = yield* Effect.context<never>()
      const from = (i: number): Effect.Effect<Result, E> => {
        const listener = listeners[i]
        // `final` is the dispatcher's own code, but runs while the listeners around it hold their plugins.
        if (!listener) return Effect.updateContext(final, (inner: Context.Context<never>) => Context.add(holdingAs(inner)(dispatcher), CurrentWaiters, Context.get(inner, CurrentWaiters)))
        return awaited(dispatch, event, listener, (passedOn, away) => {
          let next: "unused" | "used" | "used twice" | "too late" = "unused"
          const twice = Effect.die(new Error(`a listener of ${event.id} ran \`next\` twice`))
          const runNext = Effect.suspend(() => {
            switch (next) {
              case "unused": next = "used"; return away(Effect.onError(from(i + 1), passedOn))
              case "used": case "used twice": next = "used twice"; return twice
              case "too late": return twice
            }
          })
          return Effect.flatMap(Effect.exit(listener.run(args, runNext)), (exit) => {
            // Also when the listener has caught it.
            if (next === "used twice") return twice
            next = "too late"
            return exit
          })
        })
      }
      return yield* Effect.onExit(from(0), (exit) => Effect.forEach(observers, (listener) => start(dispatch, listener, () => listener.run(args, exit)), { discard: true }))
    })
  }
  return { bus, deliver }
}
