import { Struct, type Context, type Duration, type Effect, type Option } from "effect"
import type { KeyMismatch, LeaseRevoked, LeaseTimeout } from "../Errors.js"

/** Keys, each under the name that its service is handed over by. */
export type NamedKeys = Readonly<Record<string, Context.Key<unknown, unknown>>>
/** Yields the service of a key that was asked for. */
export type Get = <S>(key: Context.Key<unknown, S>) => S
/** `Get` for the compiler. It takes "~lambda.out" on trust, so that line and the call must say the same. */
interface Read extends Struct.Lambda {
  <S>(key: Context.Key<unknown, S>): S
  readonly "~lambda.out": this["~lambda.in"] extends Context.Key<infer _I, infer S> ? S : never
}
/** The services of `K`, under the same names. */
export type ServicesOf<K extends NamedKeys> = { [N in keyof K]: Struct.Apply<Read, K[N]> }
export const servicesOf = <K extends NamedKeys>(keys: K, get: Get): ServicesOf<K> => Struct.map(keys, Struct.lambda<Read>(get))

/** A service that may come and go: the way to it, never the service itself. */
export interface OptionalService<out S> {
  readonly key: Context.Key<unknown, S>
  /** Whether it is there now. It may be gone by the next step: to use it, call `use`. */
  readonly isThere: Effect.Effect<boolean>
  /** `Host.use`, but none, without running `run`, when the service is not there. One under another key object is there: that fails with `KeyMismatch`. */
  readonly use: <A, E, R>(run: (service: S) => Effect.Effect<A, E, R>, options?: { readonly timeout?: Duration.Input }) => Effect.Effect<Option.Option<A>, E | KeyMismatch | LeaseRevoked | LeaseTimeout, R>
  /**
   * `use` for what may as well not happen, such as a notification: none also when the service leaves in the middle of it or `timeout` has passed, though `run` may
   * have done a part by then. It fails with what `run` fails with and nothing else, so a method can call it as it is. A service under another key object is a defect.
   */
  readonly attempt: <A, E, R>(run: (service: S) => Effect.Effect<A, E, R>, options?: { readonly timeout?: Duration.Input }) => Effect.Effect<Option.Option<A>, E, R>
}
export type NamedOptionals = Readonly<Record<string, OptionalService<unknown>>>
/** `Read`, by way of `Plugin.Optional`; the same caution applies. */
interface ReadOptional extends Struct.Lambda {
  <S>(service: OptionalService<S>): S
  readonly "~lambda.out": this["~lambda.in"] extends OptionalService<infer S> ? S : never
}
export type OptionalServicesOf<K extends NamedOptionals> = { [N in keyof K]: Struct.Apply<ReadOptional, K[N]> }
export const optionalServicesOf = <K extends NamedOptionals>(services: K, get: Get): OptionalServicesOf<K> => Struct.map(services, Struct.lambda<ReadOptional>(({ key }) => get(key)))
