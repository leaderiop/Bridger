// What a plugin gets in place of a service that it uses (references/core behaviour 17).
import { Brand, type Context } from "effect"

interface Made extends Brand.Brand<"@bridger/core/Interception"> {}
const made = Brand.nominal<Made>()({})
interface Given<S> {
  /** What `inspect` calls it. */
  readonly id?: string
  /** As the provider declares the service: under another key object of the same id, or for a version that the provider does not have, the plugin does not get it. */
  readonly key: Context.Key<unknown, S>
  /**
   * Called for each plugin by itself: once per start for a service it requires, and at each use of an optional one. If it throws,
   * the plugin does not get the service: it does not start, or that use of it fails.
   */
  // A method, so that one list can hold those of different services: `key` says which is which.
  wrap(service: S, consumer: { readonly pluginId: string; readonly realm: string }): S
}
/**
 * Gives one plugin its own view of a service, such as a logger that names it or a client that is slowed down. It adapts, and
 * protects nothing: what `wrap` returns may expose the service itself, and `Host.use`, `useAll` and `lease` always give that.
 */
export interface Interception<S> extends Given<S>, Made {}
export const Interception = {
  /** The only way to one: here the compiler checks that `wrap` takes and gives the service of `key`, which a list of several could not. */
  make: <S>(given: { readonly id?: string; readonly key: Context.Key<unknown, S>; readonly wrap: (...args: Parameters<Given<NoInfer<S>>["wrap"]>) => NoInfer<S> }): Interception<S> =>
    ({ ...(given.id !== undefined && { id: given.id }), key: given.key, wrap: (service, consumer) => given.wrap(service, consumer), ...made })
}
export type Interceptions = ReadonlyArray<Interception<unknown>>
