// Typed events between plugins (references/core behaviour 16). What happens to plugins themselves is on `Host.events`.
import { Cause, Context, Deferred, Effect, Equal, Exit, Fiber, Option, Scope, type Duration, type Types } from "effect"
import { Annotation, Annotations } from "./Annotations.js"
import { CurrentCorrelation } from "./Attribution.js"
import { runAs } from "./CodeContext.js"
import type { HostEvent } from "./Events.js"
import { isCount } from "./internal/isCount.js"
import { holdingAs, leasing, noLeases, revoke } from "./Lease.js"
import { messagesOf } from "./Lifecycle.js"
import { ActivePlugin, isOver, nameOf, type Held, type Owner } from "./Registration.js"
import { identified } from "./Telemetry.js"

/** How an event is dispatched. Its key fixes it, so that no listener waits for a style that nobody uses. */
export type EventMode = "emit" | "parallel" | "serial" | "waterfall"

/** One kind of event. Its owner exports the key, and whoever listens or dispatches imports it. */
export interface EventKey<Args extends ReadonlyArray<unknown>, Result, E, Mode extends EventMode = EventMode> {
  /** "domain/action". It alone matches listeners to dispatches: a change of the types needs a new id. */
  readonly id: string
  readonly mode: Mode
  readonly concurrency?: number
  readonly failure?: "settle" | "fail-fast"
  readonly "~types"?: { readonly args: Types.Invariant<Args>; readonly result: Types.Invariant<Result>; readonly error: Types.Invariant<E> }
}
export interface ParallelOptions {
  /** How many listeners run at once. Default: the host's `listenerConcurrency`. */
  readonly concurrency?: number
  /**
   * "settle", the default: every listener runs to its end, the first failure in their order fails the dispatch, and the others are
   * reported. "fail-fast": the first failure interrupts the rest, wherever they are.
   */
  readonly failure?: "settle" | "fail-fast"
}

export const Event = {
  /** `Event.make<[id: string], void, PostingError>()("billing/invoice-posted", { mode: "emit" })`: arguments, result, error of listeners. */
  make: <Args extends ReadonlyArray<unknown>, Result = void, E = never>() =>
    <const Mode extends EventMode>(id: string, options: { readonly mode: Mode } & (Mode extends "parallel" ? ParallelOptions : unknown)): EventKey<Args, Result, E, Mode> => {
      const { concurrency }: { readonly mode: EventMode } & ParallelOptions = options
      if (concurrency !== undefined && !isCount(concurrency)) throw new Error(`event ${id}: concurrency must be a positive integer`)
      return Object.freeze({ ...options, id })
    }
}

export interface OrderOptions {
  /** The lower runs first. Default 0. */
  readonly priority?: number
  /** First among those of the same priority, instead of last. */
  readonly prepend?: boolean
}
/** The last two concern `emit` alone: the other dispatches wait for their listeners. */
export interface ListenerOptions extends OrderOptions {
  /** How many of its calls may run or wait for their turn; one more is dropped, and reported. Default: the host's `listenerConcurrency`. */
  readonly maxInFlight?: number
  /** One call at a time, in the order of the emits. */
  readonly serialised?: boolean
}
export interface AroundOptions extends OrderOptions {
  /** "observe" always runs `next`: should it not, the host does, and reports it. "decide" may answer without. */
  readonly role: "observe" | "decide"
}

/**
 * A listener lives as long as the scope it is registered in; one of a plugin hears events while the plugin starts and runs. While it
 * runs it holds its plugin like a caller of `Host.use`, so that nothing it needs is closed under it.
 *
 * It runs for the dispatcher, whose span, correlation and "events" labels it sees, but not as them: it has no actor. No listener
 * can refuse or change what the host does; that is for the `OperationGate`.
 */
export interface EventBus {
  readonly on: <Args extends ReadonlyArray<unknown>, Result, E>(
    event: EventKey<Args, Result, E, "emit" | "parallel" | "serial">, listener: (...args: NoInfer<Args>) => Effect.Effect<NoInfer<Result>, NoInfer<E>>, options?: ListenerOptions
  ) => Effect.Effect<void, never, Scope.Scope>
  /** `next` runs the rest of the chain, at most once. */
  readonly around: <Args extends ReadonlyArray<unknown>, Result, E>(
    event: EventKey<Args, Result, E, "waterfall">, listener: (args: NoInfer<Args>, next: Effect.Effect<Result, E>) => Effect.Effect<NoInfer<Result>, NoInfer<E>>, options: AroundOptions
  ) => Effect.Effect<void, never, Scope.Scope>
  /** Starts every listener and waits for none. A failure is reported as `listener-failed`; under overload calls are dropped. */
  readonly emit: <Args extends ReadonlyArray<unknown>, Result, E>(event: EventKey<Args, Result, E, "emit">, ...args: NoInfer<Args>) => Effect.Effect<void>
  /** Every result, in the order of the listeners. */
  readonly parallel: <Args extends ReadonlyArray<unknown>, Result, E>(event: EventKey<Args, Result, E, "parallel">, ...args: NoInfer<Args>) => Effect.Effect<ReadonlyArray<Result>, E>
  /** One after the other, up to the first that returns something other than `undefined`. */
  readonly serial: <Args extends ReadonlyArray<unknown>, Result, E>(event: EventKey<Args, Result, E, "serial">, ...args: NoInfer<Args>) => Effect.Effect<Option.Option<Exclude<Result, undefined | void>>, E>
  /** Runs `final` inside the listeners, the first outermost. */
  readonly waterfall: <Args extends ReadonlyArray<unknown>, Result, E>(event: EventKey<Args, Result, E, "waterfall">, args: NoInfer<Args>, final: Effect.Effect<NoInfer<Result>, NoInfer<E>>) => Effect.Effect<Result, E>
}
/** A base service of every host: list it in `requires`. */
export class Events extends Context.Service<Events, EventBus>()("@bridger/core/Events") {}

/** What the fiber is inside, outermost first: the dispatches, and the listeners they run, of which a waterfall can have several. */
interface Chain { readonly events: ReadonlyArray<string>; readonly listeners: ReadonlyArray<Listener> }
const CurrentDispatchChain = Context.Reference<Chain>("@bridger/core/CurrentDispatchChain", { defaultValue: () => ({ events: [], listeners: [] }) })

interface Registered extends Held, ListenerOptions {
  readonly id: string
  readonly event: string
  readonly owner: Owner | undefined
  readonly priority: number
  /** Among those of its priority. */
  readonly rank: number
  removed: boolean
  /** Of `emit`: the calls that run or wait, those dropped since it was last below its bound, and those dropped ever. */
  inFlight: number
  overflow: number
  dropped: number
  /** Done when the latest call of a serialised listener is over. */
  last?: Deferred.Deferred<void>
}
// `run` is a method, so that one list can hold those of every event: `event` says of which they are.
interface On<Args, Result, E> extends Registered { readonly by: "on"; run(args: Args): Effect.Effect<Result, E> }
interface Around<Args, Result, E> extends Registered { readonly by: "around"; readonly role: AroundOptions["role"]; run(args: Args, next: Effect.Effect<Result, E>): Effect.Effect<Result, E> }
type Listener = On<never, unknown, unknown> | Around<never, unknown, unknown>
// The id alone tells the types of an event (see `EventKey`), and `claim` keeps the two kinds apart.
const isOn = <Args extends ReadonlyArray<unknown>, Result, E>({ id }: EventKey<Args, Result, E>) => (x: Listener): x is On<Args, Result, E> => x.by === "on" && x.event === id
const isAround = <Args extends ReadonlyArray<unknown>, Result, E>({ id }: EventKey<Args, Result, E>) => (x: Listener): x is Around<Args, Result, E> => x.by === "around" && x.event === id
const isGiven = <A>(result: A): result is Exclude<A, undefined | void> => result !== undefined
interface Dispatch { readonly mode: EventMode; readonly chain: ReadonlyArray<string>; readonly annotations: Annotations; readonly correlationId: Option.Option<string> }
/** The result of `listener` is missing because its plugin had to go: that is not its failure, but may be one of whoever asked it. */
class Removed extends Error {
  constructor(readonly listener: Listener) {
    super(`a listener of ${listener.event} was removed during the dispatch`)
    // Effect compares the reasons of a cause, and would otherwise walk through the whole host.
    Equal.byReferenceUnsafe(this)
  }
}

type Told = Extract<HostEvent, { readonly type: "listener-failed" | "listener-overflow" }>
export type Tell = (event: Told extends infer T ? T extends Told ? Omit<T, "hostId" | "seq" | "timestamp" | "revision"> : never : never) => Effect.Effect<void>

/** `scope` is that of the host: its end interrupts what `emit` started. */
export const makeBus = ({ drainTimeout, emitDepthCap, listenerConcurrency, scope, tell }: {
  readonly listenerConcurrency: number
  readonly emitDepthCap: number
  readonly drainTimeout: Duration.Duration
  readonly scope: Scope.Scope
  readonly tell: Tell
}): EventBus => {
  const listeners = new Map<string, ReadonlyArray<Listener>>(), modes = new Map<string, EventMode>()
  let registered = 0

  /** The types say all this already, to whoever does not go around them. */
  const claim = ({ id, mode }: { readonly id: string; readonly mode: EventMode }, used: string, accepts: ReadonlyArray<EventMode>) => {
    const first = modes.get(id) ?? mode
    if (!accepts.includes(mode) || first !== mode) throw new Error(`event ${id} is of mode "${first}", not for ${used}${first === mode ? "" : ` with a key of mode "${mode}"`}`)
    modes.set(id, mode)
  }
  /** Like the services of its plugin, but from the build on: a plugin that listens before it reads a state misses no change of it. */
  const admits = ({ owner, removed }: Listener) => {
    if (removed || !owner) return !removed
    return !isOver(owner) && !owner.running.signal // reported broken: it will be stopped
  }
  const of = (event: string) => (listeners.get(event) ?? []).filter(admits)
  const whose = ({ event, id, owner }: Listener) => ({ event, listenerId: id, ...(owner && { plugin: nameOf(owner.registration), activation: owner.running.number }) })
  const failed = (listener: Listener, message: string, cause: Cause.Cause<unknown> = Cause.empty) => {
    const log = Effect.logWarning(`Bridger: a listener of ${listener.event} failed: ${message}`, cause)
    return Effect.andThen(listener.owner ? identified(nameOf(listener.owner.registration))(log) : log, tell({ type: "listener-failed", ...whose(listener), message }))
  }
  const failedWith = (listener: Listener, cause: Cause.Cause<unknown>) => {
    const error = Cause.squash(cause)
    return error instanceof Removed && error.listener === listener ? Effect.void : failed(listener, messagesOf(Exit.failCause(cause))[0] ?? "it was interrupted", cause)
  }

  const register = (key: { readonly id: string; readonly mode: EventMode }, used: Listener["by"], make: (registered: Registered) => Listener, { maxInFlight, prepend = false, priority = 0, serialised }: ListenerOptions = {}) => Effect.uninterruptible(Effect.gen(function* () {
    claim(key, `\`${used}\``, used === "on" ? ["emit", "parallel", "serial"] : ["waterfall"])
    if (!Number.isFinite(priority)) throw new Error(`event ${key.id}: the priority of a listener must be a finite number`)
    if (maxInFlight !== undefined && !isCount(maxInFlight)) throw new Error(`event ${key.id}: maxInFlight must be a positive integer`)
    const n = ++registered, owner = Option.getOrUndefined(yield* ActivePlugin)
    const listener = make({
      id: String(n), event: key.id, owner, priority, rank: prepend ? -n : n, leases: new Set(), removed: false, inFlight: 0, overflow: 0, dropped: 0,
      ...(serialised && { serialised }), ...(maxInFlight !== undefined && { maxInFlight })
    })
    listeners.set(key.id, [...listeners.get(key.id) ?? [], listener].sort((a, b) => a.priority - b.priority || a.rank - b.rank))
    owner?.running.listeners.add(listener)
    yield* Effect.addFinalizer((exit) => Effect.gen(function* () {
      // Its plugin is over: a stop has waited for its leases by now, and a build that failed is not to be held up. A listener that ends itself cannot wait for its own end.
      const over = !admits(listener) || (owner?.registration.status.state === "starting" && Exit.isFailure(exit)), own = (yield* CurrentDispatchChain).listeners.includes(listener)
      listener.removed = true
      const left = (listeners.get(key.id) ?? []).filter((x) => x !== listener)
      if (left.length > 0) listeners.set(key.id, left)
      else listeners.delete(key.id)
      if (!own && listener.leases.size > 0 && (over || !(yield* drained(listener)))) {
        yield* revoke(listener).interrupt
        // Also for a call that somebody else interrupts already, such as a removal that ran out of time.
        yield* noLeases(listener)
      }
      owner?.running.listeners.delete(listener)
    }))
  }))
  const drained = (listener: Listener) => Effect.gen(function* () {
    if (Option.isSome(yield* Effect.timeoutOption(noLeases(listener), drainTimeout))) return true
    yield* Effect.logWarning(`Bridger: a listener of ${listener.event} is interrupted: it was removed, and still runs at the host's drainTimeout`)
    return false
  })

  const begin = (key: { readonly id: string; readonly mode: EventMode }, mode: EventMode) => Effect.gen(function* () {
    const outer = (yield* CurrentDispatchChain).events, chain = [...outer, key.id]
    if (outer.length >= emitDepthCap) throw new Error(`events nest deeper than emitDepthCap, ${emitDepthCap}: ${chain.join(" -> ")}`)
    claim(key, `\`${mode}\``, [mode])
    const dispatch: Dispatch = { mode, chain, annotations: Annotations.filter(yield* Annotation.current, "events"), correlationId: yield* CurrentCorrelation.get }
    return { dispatch, listeners: of(key.id) }
  })
  /** One call of a listener. Dies with `Removed` when it is gone, or has to go before it is done. */
  const invoke = <A, E>(dispatch: Dispatch, listener: Listener, call: () => Effect.Effect<A, E>): Effect.Effect<A, E> => Effect.flatMap(CurrentDispatchChain, (outer) => {
    const gone = Effect.die(new Removed(listener)), { owner } = listener, { annotations, chain, correlationId, mode } = dispatch
    const of = { serviceId: "", ...(owner && { plugin: nameOf(owner.registration) }) }
    const work = Effect.suspend(call).pipe(
      Effect.provideService(CurrentDispatchChain, { events: chain, listeners: [...outer.listeners, listener] }), runAs({ kind: "listener", owner, awaited: mode !== "emit", annotations, correlationId }))
    return leasing(() => !admits(listener) ? gone : {
      on: new Map<Held, typeof of>([[listener, of], ...(owner ? [[owner.running, of] as const] : [])]),
      use: (runLeased) => Effect.flatMap(runLeased(work, Fiber.await), ({ end }) => end.state === "ended" ? end.exit : gone)
    })
  })

  /** One call under `emit`, in a fiber of the host. */
  const start = <Args>(dispatch: Dispatch, listener: On<Args, unknown, unknown>, args: Args) => Effect.suspend(() => {
    const bound = listener.maxInFlight ?? listenerConcurrency
    if (listener.inFlight >= bound) {
      listener.dropped++
      return ++listener.overflow === 1 ? tell({ type: "listener-overflow", ...whose(listener), bound, dropped: 1 }) : Effect.void
    }
    listener.inFlight++
    const before = listener.last, over = Deferred.makeUnsafe<void>()
    if (listener.serialised) listener.last = over
    const call = invoke(dispatch, listener, () => listener.run(args)).pipe(Effect.catchCause((cause) => failedWith(listener, cause)))
    return Effect.forkIn(Effect.ensuring(before ? Effect.andThen(Deferred.await(before), call) : call, Effect.suspend(() => {
      const dropped = listener.overflow
      listener.inFlight--
      listener.overflow = 0
      Deferred.doneUnsafe(over, Exit.void)
      return dropped > 0 ? tell({ type: "listener-overflow", ...whose(listener), bound, dropped, ended: true }) : Effect.void
    })), scope, { startImmediately: true })
  })

  return {
    on: <Args extends ReadonlyArray<unknown>, Result, E>(event: EventKey<Args, Result, E, "emit" | "parallel" | "serial">, listener: (...args: NoInfer<Args>) => Effect.Effect<NoInfer<Result>, NoInfer<E>>, options?: ListenerOptions) =>
      register(event, "on", (registered) => ({ ...registered, by: "on", run: (args: Args) => listener(...args) }), options),
    around: (event, listener, options) => Effect.suspend(() => {
      if (options?.role !== "observe" && options?.role !== "decide") throw new Error(`event ${event.id}: \`around\` needs a role, "observe" or "decide"`)
      return register(event, "around", (registered) => ({ ...registered, by: "around", role: options.role, run: listener }), options)
    }),
    emit: (event, ...args) => Effect.flatMap(begin(event, "emit"), ({ dispatch, listeners }) => Effect.forEach(listeners.filter(isOn(event)), (listener) => start(dispatch, listener, args), { discard: true })),
    parallel: (event, ...args) => Effect.gen(function* () {
      const { dispatch, listeners: heard } = yield* begin(event, "parallel"), listeners = heard.filter(isOn(event)), { concurrency = listenerConcurrency, failure } = event
      const call = (listener: (typeof listeners)[number]) => invoke(dispatch, listener, () => listener.run(args))
      if (failure === "fail-fast") return yield* Effect.forEach(listeners, call, { concurrency })
      const ended = yield* Effect.forEach(listeners, (listener) => Effect.map(Effect.exit(call(listener)), (exit) => ({ exit, listener })), { concurrency })
      const [first, ...others] = ended.flatMap(({ exit, listener }) => Exit.isFailure(exit) ? [{ cause: exit.cause, listener }] : [])
      if (!first) return ended.flatMap(({ exit }) => Exit.isSuccess(exit) ? [exit.value] : [])
      yield* Effect.forEach(others, ({ cause, listener }) => failedWith(listener, cause), { discard: true })
      return yield* Effect.failCause(first.cause)
    }),
    serial: (event, ...args) => Effect.gen(function* () {
      const { dispatch, listeners } = yield* begin(event, "serial")
      for (const listener of listeners.filter(isOn(event))) {
        const result = yield* invoke(dispatch, listener, () => listener.run(args))
        if (isGiven(result)) return Option.some(result)
      }
      return Option.none()
    }),
    waterfall: <Args extends ReadonlyArray<unknown>, Result, E>(event: EventKey<Args, Result, E, "waterfall">, args: NoInfer<Args>, final: Effect.Effect<NoInfer<Result>, NoInfer<E>>) => Effect.gen(function* () {
      const { dispatch, listeners: heard } = yield* begin(event, "waterfall"), listeners = heard.filter(isAround(event)), dispatcher = yield* Effect.context<never>()
      const from = (i: number): Effect.Effect<Result, E> => {
        const listener = listeners[i]
        // `final` is the dispatcher's own code, but runs while the listeners around it hold their plugins.
        if (!listener) return Effect.updateContext(final, (inner: Context.Context<never>) => holdingAs(inner)(dispatcher))
        return invoke(dispatch, listener, () => {
          let next: "unused" | "used" | "used twice" | "too late" = "unused"
          const twice = Effect.die(new Error(`a listener of ${event.id} ran \`next\` twice`))
          const runNext = Effect.suspend(() => {
            switch (next) {
              case "unused": next = "used"; return from(i + 1)
              case "used": case "used twice": next = "used twice"; return twice
              case "too late": return twice
            }
          })
          return Effect.flatMap(Effect.exit(listener.run(args, runNext)), (exit) => {
            // Also when the listener has caught it.
            if (next === "used twice") return twice
            const skipped = next === "unused"
            next = "too late"
            return skipped && listener.role === "observe" && Exit.isSuccess(exit) ? Effect.andThen(failed(listener, "observer skipped next"), from(i + 1)) : exit
          })
        })
      }
      return yield* from(0)
    })
  }
}
