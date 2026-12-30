// One service, which others implement: each call goes to one of them (references/core BEH-BR-168).
import { Effect, Option, Stream, type Duration, type Scope } from "effect"
import { CurrentCall } from "./CallLog.js"
import type { Contract, ContractRange } from "./Contract.js"
import * as ContributionRegistry from "./ContributionRegistry.js"
import { ContributionUnavailable, type LeaseRevoked } from "./Errors.js"
import { contributorsUp } from "./internal/contributorsUp.js"

/** One call of the service, as it is made. */
export interface Call { readonly method: string; readonly args: ReadonlyArray<unknown> }
/** Who answers a call, by id, of those that have its method; asked again, once, if there is none of that id. Such as `first` and `byKey(…)`. */
export type Select<A> = (view: ContributionRegistry.RegistryView<A, ContributionRegistry.ImplementationEntry<A>>, call: Call) => string | undefined
export interface Broker<Shape> {
  /** What the implementations are added to. To exchange one restarts nobody who uses the service. */
  readonly registry: ContributionRegistry.ContractRegistry<Shape>
  /**
   * The service to provide, in `base` or by one plugin. Each call keeps the implementation that it goes to until it has ended, or its
   * stream has. A lazy plugin whose manifest declares an implementation is started first. It fails with what the contract declares and nothing else: `BrokerOptions.unavailable` says how when nobody answers.
   */
  readonly service: Shape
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
  /** Of the registry. Default: the service id of the contract. */
  readonly name?: string
  /** Of the implementations. Default: the version of the contract, or a later one of its major. */
  readonly range?: ContractRange
  /** Default: `first`. */
  readonly select?: Select<Shape>
  readonly drainTimeout?: Duration.Input | "forever"
}
/** The first of the view, thus the lowest `priority`. */
export const first: Select<unknown> = ({ entries }) => entries[0]?.id
/** By the id that a call names in its arguments, such as a region or a currency. */
export const byKey = <A>(keyOf: (call: Call) => string | undefined): Select<A> => (_view, call) => keyOf(call)

/** The compiler does not follow members that are made one by one; the contract was checked against the type of the service. */
const stands = <Shape>(members: object, methods: ReadonlyArray<string>): members is object & Shape => methods.every((method) => Object.hasOwn(members, method))

/** Lives as long as the scope. */
export const make = <Self, Shape>(contract: Contract<Self, Shape>, { drainTimeout, name = contract.key, range, select = first, unavailable }: BrokerOptions<Shape>): Effect.Effect<Broker<Shape>, never, Scope.Scope> => Effect.gen(function* () {
  const registry = yield* ContributionRegistry.make({ name, contract, ...(range !== undefined && { range }), ...(drainTimeout !== undefined && { drainTimeout }) })
  /** Does `use` with the one that the call goes to. If that is not there any more, one is chosen once more. */
  const reaching = <A, R>(call: Call, use: (id: string) => Effect.Effect<A, Unavailable, R>, isLast = false): Effect.Effect<A, Unavailable, R> => Effect.flatMap(registry.view, ({ entries: all, revision }) => {
    // One of an earlier minor version may lack the method.
    const entries = all.filter(({ methods }) => methods.includes(call.method)), id = select({ entries, revision }, call)
    if (id === undefined || !entries.some((entry) => entry.id === id)) return Effect.fail(new ContributionUnavailable({ id: name }))
    return isLast ? use(id) : Effect.catchTag(use(id), "ContributionUnavailable", () => reaching(call, use, true))
  })
  const call = (value: Shape, { args, method }: Call): unknown => {
    const member: unknown = typeof value === "object" && value !== null ? Reflect.get(value, method) : undefined
    if (typeof member !== "function") throw new Error(`broker ${name}: ${method} of the implementation is no function`)
    return Reflect.apply(member, value, args)
  }
  /** Those whose plugin sleeps are there to choose from too. */
  const chosen = <A, R>(call: Call, use: (id: string) => Effect.Effect<A, Unavailable, R>) => Effect.andThen(contributorsUp(name), reaching(call, use))
  const service: object = Object.fromEntries(Object.entries(contract.methods).map(([method, spec]) => [method, (...args: ReadonlyArray<unknown>): unknown => {
    const at = { method, args }
    if ("stream" in spec && spec.stream === true) return Stream.unwrap(Effect.map(Effect.catch(chosen(at, registry.acquire), (why) => unavailable(why, at)), (value) => {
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
      return Effect.result(answer)
    })), "LeaseTimeout", Effect.die)) // it was given no time limit
    return Effect.flatMap(Effect.catch(answered, (why) => unavailable(why, at)), Effect.fromResult)
  }] as const))
  if (!stands<Shape>(service, contract.descriptor.methods)) throw new Error(`broker ${name}: it lacks a method`)
  return { registry, service }
})
