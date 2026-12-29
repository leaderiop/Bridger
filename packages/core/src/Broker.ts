// One service, which others implement: each call goes to one of them (references/core BEH-BR-168).
import { Effect, Option, Stream, type Duration, type Scope } from "effect"
import { CurrentCall } from "./CallLog.js"
import type { Contract, ContractRange } from "./Contract.js"
import * as ContributionRegistry from "./ContributionRegistry.js"
import { ContributionUnavailable } from "./Errors.js"

/** One call of the service, as it is made. */
export interface Call { readonly method: string; readonly args: ReadonlyArray<unknown> }
/** Who answers a call, by id; asked again, once, if there is none of that id. Such as `first` and `byKey(…)`. */
export type Select<A> = (view: ContributionRegistry.RegistryView<A, ContributionRegistry.ImplementationEntry<A>>, call: Call) => string | undefined
export interface Broker<Shape> {
  /** What the implementations are added to. To exchange one restarts nobody who uses the service. */
  readonly registry: ContributionRegistry.ContractRegistry<Shape>
  /**
   * The service to provide, in `base` or by one plugin. Each call keeps the implementation that it goes to until it has ended, or its
   * stream has. Beside what the contract declares, a call can fail with `ContributionUnavailable`, when nobody is there to answer,
   * and with `LeaseRevoked`, when its implementation had to go.
   */
  readonly service: Shape
}
export interface BrokerOptions<Shape> {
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
export const make = <Self, Shape>(contract: Contract<Self, Shape>, { drainTimeout, name = contract.key, range, select = first }: BrokerOptions<Shape> = {}): Effect.Effect<Broker<Shape>, never, Scope.Scope> => Effect.gen(function* () {
  const registry = yield* ContributionRegistry.make({ name, contract, ...(range !== undefined && { range }), ...(drainTimeout !== undefined && { drainTimeout }) })
  /** Does `use` with the one that the call goes to. If it is not there any more, and `use` never told `taken`, one is chosen once more. */
  const reaching = <A, E, R>(call: Call, use: (id: string, taken: () => void) => Effect.Effect<A, E, R>, isLast = false): Effect.Effect<A, E | ContributionUnavailable, R> => Effect.flatMap(registry.view, (view) => {
    const id = select(view, call)
    if (id === undefined) return Effect.fail(new ContributionUnavailable({ id: name }))
    // The implementation may itself fail with `ContributionUnavailable`: that is its answer, and no reason to ask another.
    let isTaken = isLast
    return Effect.catchIf(use(id, () => { isTaken = true }), (error) => !isTaken && error instanceof ContributionUnavailable, () => reaching(call, use, true))
  })
  const call = (value: Shape, { args, method }: Call): unknown => {
    const member: unknown = typeof value === "object" && value !== null ? Reflect.get(value, method) : undefined
    if (typeof member !== "function") throw new Error(`broker ${name}: ${method} of the implementation is no function`)
    return Reflect.apply(member, value, args)
  }
  const service: object = Object.fromEntries(Object.entries(contract.methods).map(([method, spec]) => [method, (...args: ReadonlyArray<unknown>): unknown => {
    const at = { method, args }
    if ("stream" in spec && spec.stream === true) return Stream.unwrap(Effect.map(reaching(at, registry.acquire), (value) => {
      const stream = call(value, at)
      if (!Stream.isStream(stream)) throw new Error(`broker ${name}: ${method} of the implementation returned no Stream`)
      return stream
    }))
    return reaching(at, (id, taken) => registry.use(id, (value) => Effect.flatMap(CurrentCall.get, (current) => {
      taken()
      // That of another service, whose method calls this one, has gone to nobody here.
      if (Option.isSome(current) && current.value.serviceId === contract.key) current.value.contributed(id)
      const answer = call(value, at)
      if (!Effect.isEffect(answer)) throw new Error(`broker ${name}: ${method} of the implementation returned no Effect`)
      return answer
    })))
  }] as const))
  if (!stands<Shape>(service, contract.descriptor.methods)) throw new Error(`broker ${name}: it lacks a method`)
  return { registry, service }
})
