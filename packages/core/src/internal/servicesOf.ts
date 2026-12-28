import { Struct, type Context } from "effect"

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
