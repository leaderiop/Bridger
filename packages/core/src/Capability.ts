// What a consumer gets of a service, as the application decides (references/core behaviour 29, BEH-BR-273, 274 and 281; ADR-BR-044).
import { Context, Schema, type Effect, type Stream } from "effect"
import type { Annotations } from "./Annotations.js"
import type { ResolutionRefused } from "./Errors.js"
import type { PluginControl } from "./Handle.js"
import type { Consumer } from "./Interception.js"
import type { PluginId } from "./Snapshot.js"

/** How a service is asked for: by `requires`, by `Plugin.Optional` or `whenAvailable`, or by `Host.use`, `useAll` or `lease`. */
export const Route = Schema.Literals(["required", "optional", "whenAvailable", "use", "useAll", "lease"])
export type Route = typeof Route.Type
/** Who serves it: a plugin, or the application itself. */
export type ServedBy = { readonly kind: "plugin"; readonly id: string; readonly realm: string; readonly version?: string; readonly digest?: string } | { readonly kind: "base" }
/** It names and never holds: neither the service nor its key, no configuration, and no actor, as this is decided for code and not for people. */
export interface ResolutionRequest {
  readonly consumer: Consumer
  readonly serviceId: string
  readonly provider: ServedBy
  readonly route: Route
  /** The contract that the provider declares, in the version that it declares. */
  readonly contract?: { readonly name: string; readonly version: string }
  /** The labels of the caller whose key declares "policy". */
  readonly annotations: Annotations
}

type Works = ((...args: never) => unknown) | Effect.Effect<unknown, unknown, unknown> | Stream.Stream<unknown, unknown, unknown>
/** What a grant can name of a member: the parts of a group, and of a handle that the host gives. */
type Parts<M> = M extends (...args: never) => infer Given ? (Given extends PluginControl ? Exclude<keyof Given, keyof PluginId> & string : never)
  : M extends ReadonlyArray<unknown> ? never : M extends { readonly [K in keyof M]: Works } ? keyof M & string : never
type MemberName<S> = { readonly [K in keyof S & string]: K | `${K}.${Parts<S[K]>}` }[keyof S & string]
/** All of a service, or some of its members by name. "orders.list" is a part of the member `orders`, which has several under one name; and "plugin.restart" of the host is what can be done with a plugin that `plugin` gives. */
export interface Grant { readonly serviceId: string; readonly members: "all" | ReadonlyArray<string> }
export const Grant = {
  all: (key: Context.Key<unknown, unknown>): Grant => ({ serviceId: key.key, members: "all" }),
  /** The compiler checks the names against the service. */
  of: <S>(key: Context.Key<unknown, S>, { methods }: { readonly methods: ReadonlyArray<MemberName<NoInfer<S>>> }): Grant => ({ serviceId: key.key, members: [...methods] })
}

/** As errors, events and `ResolveAgain` name a consumer. */
export const consumerName = (consumer: Consumer): string => {
  switch (consumer.kind) {
    case "plugin": return `plugin:${consumer.principal.id}@${consumer.principal.realm}`
    case "application": return `application@${consumer.realm}`
  }
}

/** Which grants to ask for again. Without a filter it means all. */
export interface ResolveAgain {
  /** "plugin:<id>@<realm>" or "application@<realm>". */
  readonly consumers?: ReadonlyArray<string>
  readonly serviceIds?: ReadonlyArray<string>
}
export interface CapabilityPolicyShape {
  /**
   * Fails with `ResolutionRefused` to refuse. One that dies, or needs longer than `timeouts.capability`, or than the caller's
   * `Annotation.Deadline` leaves, has refused, and so has a grant of another service or of a member that it does not have.
   * It must not call operations of the host that change something.
   */
  readonly resolve: (request: ResolutionRequest) => Effect.Effect<Grant, ResolutionRefused>
  /**
   * With it, what is in use can still be narrowed: for each element the host asks again about every service that somebody has now and that matches. Calls
   * that begin later go by the new answer. A refusal then grants nothing, and whoever has the service keeps running.
   */
  readonly changes?: Stream.Stream<ResolveAgain>
}
/**
 * Asked each time that a plugin, or the application through the host, gets a service: whether, and which of its members. Optional, and there is no default.
 *
 * To refuse a required service keeps the plugin from starting, with the reason in its failure; an optional one is then absent. `provider` lets
 * an application say whose service will do.
 *
 * It narrows the object that is handed over. It holds no plugin back that means harm: code in one process can import a module, or keep what a granted
 * method returns.
 */
export class CapabilityPolicy extends Context.Service<CapabilityPolicy, CapabilityPolicyShape>()("@bridger/core/CapabilityPolicy") {}
