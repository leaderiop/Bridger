// One service, which others implement: each call goes to one of them (references/core BEH-BR-168).
import { Effect, Option, Stream, type Duration, type Scope } from "effect"
import { CurrentCall } from "./CallLog.js"
import * as ContributionRegistry from "./ContributionRegistry.js"
import { ContributionUnavailable, type LeaseRevoked } from "./Errors.js"
import { contributorsUp } from "./internal/contributorsUp.js"
import { callingRealm } from "./Principal.js"
import { nested } from "./internal/nested.js"

/** One call of the service, as it is made. `realm`: that of whoever makes it, such as the tenant. */
export interface Call { readonly method: string; readonly args: ReadonlyArray<unknown>; readonly realm: string }
/**
 * Who answers a call, by id, of those that have its method; asked again, once, if there is none of that id. Such as `first` and `byKey(…)`, or one that reads a setting of
 * the tenant: `(_view, { realm }) => Effect.map(settings.of(realm), ({ payments }) => Option.some(payments))`.
 */
export type Select<A> = (view: ContributionRegistry.RegistryView<A, ContributionRegistry.ImplementationEntry<A>>, call: Call) => Effect.Effect<Option.Option<string>>
export interface Broker<Shape> {
  /** What the implementations are added to. To exchange one restarts nobody who uses the service. */
  readonly registry: ContributionRegistry.ContractRegistry<Shape> & ContributionRegistry.MadeByPoint
  /**
   * The service to provide, in `base` or by one plugin. Each call keeps the implementation that it goes to until it has ended, or its
   * stream has. A lazy plugin whose manifest declares an implementation is started first. It fails with what the contract declares and nothing else: `BrokerOptions.unavailable` says how when nobody answers.
   */
  readonly service: Shape
  /**
   * Which implementations have each method, in the realm of whoever asks, then the same each time that this changes. An implementation of an earlier version may lack one: the
   * versions fit all the same, and a call of it ends with `unavailable`.
   */
  readonly coverage: Stream.Stream<ReadonlyArray<{ readonly method: string; readonly ids: ReadonlyArray<string> }>>
}
type ErrorOf<M> = M extends (...args: never) => Effect.Effect<unknown, infer E, unknown> | Stream.Stream<unknown, infer E, unknown> ? E : never
/** What every method may fail with: the parameter of a function that is each of theirs. */
type ErrorOfAll<Shape> = { [K in keyof Shape]: (error: ErrorOf<Shape[K]>) => void }[keyof Shape] extends (error: infer E) => void ? E : never
/** Why nobody has answered: none was there, or the one that had the call had to go. */
export type Unavailable = ContributionUnavailable | LeaseRevoked
export interface BrokerOptions<Shape> {
  /**
   * What a call does when nobody answers it. It can fail with an error that each method of the contract declares, such as a `PaymentsDown`.
   * Without such an error, `Effect.die`: whoever uses the service then cannot handle it.
   */
  readonly unavailable: (why: Unavailable, call: Call) => Effect.Effect<never, ErrorOfAll<Shape>>
  /** Default: `first`. */
  readonly select?: Select<Shape>
  readonly drainTimeout?: Duration.Input | "forever"
}
type Asked = Omit<Call, "realm">
/** The first of the view, thus the lowest `priority`. */
export const first: Select<unknown> = ({ entries }) => Effect.succeed(Option.map(Option.fromUndefinedOr(entries[0]), ({ id }) => id))
/** By the id that a call names in its arguments, such as a region or a currency. */
export const byKey = <A>(keyOf: (call: Call) => string | undefined): Select<A> => (_view, call) => Effect.succeed(Option.fromUndefinedOr(keyOf(call)))

type NoMethod<Shape> = { [N in keyof Shape & string]-?: Shape[N] extends (...args: never) => Effect.Effect<unknown, unknown, unknown> | Stream.Stream<unknown, unknown, unknown> ? never : N }[keyof Shape & string]
/** Nothing, for a service of methods alone: anything else would have to be there before one of the implementations is chosen. */
type Callable<Shape> = [NoMethod<Shape>] extends [never] ? unknown : `${NoMethod<Shape>} is no method that returns an Effect or a Stream, so no call of it can be sent to an implementation`
/** The compiler does not follow members that are made one by one; the contract was checked against the type of the service. */
const stands = <Shape>(members: object, methods: ReadonlyArray<string>): members is object & Shape => methods.every((method) => Object.hasOwn(members, method))

/**
 * For the extension point of a contract, `ContributionRegistry.pointOf(contract)`: provide the `registry` under it, and the `service` under the contract. Lives as long as the scope.
 */
export const make = <Of, Shape>(point: ContributionRegistry.ImplementationPoint<Of, Shape> & Callable<Shape>, { drainTimeout, select = first, unavailable }: BrokerOptions<Shape>): Effect.Effect<Broker<Shape>, never, Scope.Scope> => Effect.gen(function* () {
  const { contract } = point, name = contract.key, registry = yield* point.make(drainTimeout === undefined ? {} : { drainTimeout })
  /** The methods of which it has been said that nobody has them. */
  const told = new Set<string>()
  /** To its caller it looks as if nobody were there, while every plugin runs. */
  const uncovered = ({ method }: Call, all: ReadonlyArray<ContributionRegistry.ImplementationEntry<Shape>>) => Effect.suspend(() => {
    if (told.has(method)) return Effect.void
    told.add(method)
    return Effect.logWarning(`Bridger: broker ${name}: no implementation has ${method}: ${all.map(({ id, version }) => `${id} is of ${version}`).join(", ")}`)
  })
  /** Does `use` with the one that the call goes to. If that is not there any more, one is chosen once more. */
  const reaching = Effect.fnUntraced(function*<A, R>(call: Call, use: (id: string) => Effect.Effect<A, Unavailable, R>, isLast = false): Effect.fn.Return<A, Unavailable, R> {
    const { entries: all, revision } = yield* registry.view
    // One of an earlier minor version may lack the method.
    const entries = all.filter(({ methods }) => methods.includes(call.method)), id = Option.getOrUndefined(yield* select({ entries, revision }, call))
    if (id === undefined || !entries.some((entry) => entry.id === id)) {
      if (entries.length === 0 && all.length > 0) yield* uncovered(call, all)
      return yield* new ContributionUnavailable({ id: name, ...(id !== undefined && { chosen: id }) })
    }
    return yield* isLast ? use(id) : Effect.catchTag(use(id), "ContributionUnavailable", () => reaching(call, use, true))
  })
  const call = (value: Shape, { args, method }: Asked): unknown => {
    const member: unknown = typeof value === "object" && value !== null ? Reflect.get(value, method) : undefined
    if (typeof member !== "function") throw new Error(`broker ${name}: ${method} of the implementation is no function`)
    return Reflect.apply(member, value, args)
  }
  /** Those whose plugin sleeps are there to choose from too. */
  const chosen = <A, R>(asked: Asked, use: (id: string) => Effect.Effect<A, Unavailable, R>) => Effect.andThen(contributorsUp(registry.name), Effect.flatMap(callingRealm, (realm) => reaching({ ...asked, realm }, use)))
  const nobody = (why: Unavailable, asked: Asked) => Effect.flatMap(callingRealm, (realm) => unavailable(why, { ...asked, realm }))
  const service: object = Object.fromEntries(Object.entries(contract.methods).map(([method, spec]) => [method, (...args: ReadonlyArray<unknown>): unknown => {
    const at = { method, args }
    if ("stream" in spec && spec.stream === true) return Stream.unwrap(Effect.map(Effect.catch(chosen(at, registry.acquire), (why) => nobody(why, at)), (value) => {
      const stream = call(value, at)
      if (!Stream.isStream(stream)) throw new Error(`broker ${name}: ${method} of the implementation returned no Stream`)
      return stream
    }))
    // What the implementation answers comes as a value, a failure too: any error beside that is one of the registry.
    const answered = chosen(at, (id) => Effect.catchTag(registry.use(id, (value) => Effect.flatMap(CurrentCall.get, (current) => {
      // That of another service, whose method calls this one, has gone to nobody here.
      if (Option.isSome(current) && current.value.serviceId === contract.key) current.value.contributed(id)
      const answer = call(value, at)
      if (!Effect.isEffect(answer)) throw new Error(`broker ${name}: ${method} of the implementation returned no Effect`)
      return Effect.result(nested(`${registry.name} ${id}`, () => `broker ${name}: ${id} calls itself through the service, without an end: ${method} of it asks the broker that asked it`)(answer))
    })), "LeaseTimeout", Effect.die)) // it was given no time limit
    return Effect.flatMap(Effect.catch(answered, (why) => nobody(why, at)), Effect.fromResult)
  }] as const))
  if (!stands<Shape>(service, contract.descriptor.methods)) throw new Error(`broker ${name}: it lacks a method`)
  return {
    registry, service,
    coverage: Stream.map(registry.changes, ({ entries }) => contract.descriptor.methods.map((method) => ({ method, ids: entries.filter(({ methods }) => methods.includes(method)).map(({ id }) => id) })))
  }
})
