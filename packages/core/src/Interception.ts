// What somebody gets in place of a service that they use (references/core behaviours 17 and 28).
import { Brand, type Context } from "effect"
import type { ByMember, NoOther, Runs } from "./internal/work.js"
import type { PluginId, PrincipalRef } from "./Snapshot.js"

interface Made extends Brand.Brand<"@bridger/core/Interception"> {}
const made = Brand.nominal<Made>()({})
export interface Wrapper<S, For> {
  /** What `inspect` calls it. */
  readonly id?: string
  /** As the provider declares the service: under another key object of the same id, or for a version that the provider does not have, the plugin does not get it. */
  readonly key: Context.Key<unknown, S>
  /**
   * Called for each plugin by itself: once per start for a service it requires, and at each use of an optional one. If it throws,
   * the plugin does not get the service: it does not start, or that use of it fails. `{ ...service, get }` changes one member and
   * keeps the others, also of a service that is an instance of a class. A getter is read once for such a copy.
   */
  // A method, so that one list can hold those of different services: `key` says which is which.
  wrap(service: S, consumer: For): S
}
/** What the compiler checks where one is made: that `wrap` takes and gives the service of `key`, which a list of several could not. */
interface Fitting<S, For, W extends S = S> { readonly id?: string; readonly key: Context.Key<unknown, S>; readonly wrap: (...args: Parameters<Wrapper<NoInfer<S>, For>["wrap"]>) => W & ByMember<NoInfer<S>> & Runs<W, NoInfer<S>> & NoOther<W, NoInfer<S>> }
const fitted = <S, For>(given: Pick<Wrapper<S, For>, "id" | "key" | "wrap">): Wrapper<S, For> => ({ ...(given.id !== undefined && { id: given.id }), key: given.key, wrap: (service, consumer) => given.wrap(service, consumer) })

/**
 * Gives one plugin its own view of a service, such as a logger that names it or a client that is slowed down. It adapts, and
 * protects nothing: a plugin that mounts another can leave it away there, and `Host.use`, `useAll` and `lease` give the service without it.
 */
export interface Interception<S> extends Wrapper<S, PluginId>, Made {}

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
 * It covers what the host hands out. A service that a layer of the application reads by itself is for the application to wrap, and
 * what `wrap` returns must not expose the service.
 */
export interface MandatoryInterception<S> extends Wrapper<S, Consumer>, Reach, Imposed {}
/** One that a list for `Host.reconcile` can name. */
export interface NamedInterception<S> extends MandatoryInterception<S> { readonly id: string }

function mandatory<S, W extends NoInfer<S>>(given: Fitting<S, Consumer, W> & Reach & { readonly id: string }): NamedInterception<S>
function mandatory<S, W extends NoInfer<S>>(given: Fitting<S, Consumer, W> & Reach): MandatoryInterception<S>
function mandatory<S>(given: Wrapper<S, Consumer> & Reach): MandatoryInterception<S> {
  return { ...fitted(given), ...(given.appliesTo !== undefined && { appliesTo: given.appliesTo }), ...imposed }
}
/** The only ways to one. */
export const Interception = {
  make: <S, W extends NoInfer<S>>(given: Fitting<S, PluginId, W>): Interception<S> => ({ ...fitted(given), ...made }),
  mandatory
}
export type Interceptions = ReadonlyArray<Interception<unknown>>
export type MandatoryInterceptions = ReadonlyArray<MandatoryInterception<unknown>>
