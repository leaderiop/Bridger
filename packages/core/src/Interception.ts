// What a plugin gets in place of a service that it uses (references/core behaviour 17).
import type { Context } from "effect"

/**
 * Gives one plugin its own view of a service, such as a logger that names it or a client that is slowed down. It adapts, and
 * protects nothing: what `wrap` returns may expose the service itself, and `Host.use`, `useAll` and `lease` always give that.
 */
export interface Interception<S> {
  /** What `inspect` calls it. */
  readonly id?: string
  readonly key: Context.Key<unknown, S>
  /**
   * Called for each plugin by itself: once per start for a service it requires, and at each use of an optional one. If it throws,
   * the plugin does not get the service: it does not start, or that use of it fails.
   */
  // A method, so that one list can hold those of different services: `key` says which is which.
  wrap(service: S, consumer: { readonly pluginId: string; readonly realm: string }): S
}
export type Interceptions = ReadonlyArray<Interception<unknown>>
