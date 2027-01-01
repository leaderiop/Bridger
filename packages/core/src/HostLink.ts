// What a helper outside the host, such as `Proposals`, can ask of the host whose code it runs in (references/core BEH-BR-245 and 250).
import { Context, Effect, Option, Stream } from "effect"
import type { Arrangement, DeclaredContribution } from "./Arrangement.js"
import type { OperationContext } from "./Attribution.js"
import type { HostClosed, UnknownRealm } from "./Errors.js"
import type { LazyTrigger } from "./internal/manifest.js"
import type { Names } from "./internal/options.js"
import type { PluginId } from "./Snapshot.js"

export interface WakeOptions {
  /** `correlationId` joins what follows to the request that it is for. Default: a new id. Nobody is asked to approve a wake, so it takes no actor. */
  readonly context?: Pick<OperationContext, "correlationId">
}
/** For a helper, which is no handle of a realm. */
export interface LinkWakeOptions extends WakeOptions {
  /** Where the trigger is meant. Default: the realm of the plugin that the code runs for, and "default" for the application. */
  readonly realm?: string
}
/**
 * `triggered`: the plugins that it has started, or that wait for a provider now. One that is just going back to `dormant` as it was
 * idle is not among them, though it starts once it is there: an empty list does not say that nothing will start.
 */
export const WAKE: Names<WakeOptions> = { context: true }
export const LINK_WAKE: Names<LinkWakeOptions> = { ...WAKE, realm: true }
export interface ContributorsOptions extends Pick<LinkWakeOptions, "realm"> {
  /** Only who declares this entry. Default: everybody. */
  readonly id?: string
}
export const CONTRIBUTORS: Names<ContributorsOptions> = { realm: true, id: true }
export interface WakeReport { readonly triggered: ReadonlyArray<PluginId> }
/** Starts the plugins that are `dormant` and that the trigger names in that realm. It does not wait for them. */
export type Wake = (trigger: LazyTrigger, options?: LinkWakeOptions) => Effect.Effect<WakeReport, UnknownRealm | HostClosed>

/** The default of `Limits.listenerConcurrency`. */
export const LISTENER_CONCURRENCY = 64

export interface HostLink {
  /** Absent on `HostLink.none`. */
  readonly hostId?: string
  /** All of them, in every realm: it loads and starts nothing. What the view of the registry lacks of these is not there, for whatever reason. */
  readonly declaredContributions: (registry: string) => Effect.Effect<ReadonlyArray<DeclaredContribution>, HostClosed>
  /** The same now, and again after each change of the host, until that closes. */
  readonly declaredChanges: (registry: string) => Stream.Stream<ReadonlyArray<DeclaredContribution>>
  /** What the application of the host makes of what its plugins add to registries. */
  readonly arrangements: ReadonlyArray<Arrangement>
  /** What that realm makes of them besides, for whoever asks from it. */
  readonly arrangementsOf: (realm: string) => ReadonlyArray<Arrangement>
  /** `Limits.listenerConcurrency` of the host. */
  readonly listenerConcurrency: number
  readonly wake: Wake
  /**
   * For a helper that is about to ask everybody who contributes to a registry: starts the lazy plugins that sleep and declare something for it, and waits until each
   * runs, or stays down. It waits for none that comes up only after the code that asks, and for nothing when none sleeps. `realm` as for `wake`.
   */
  readonly awaitContributors: (registry: string, options?: ContributorsOptions) => Effect.Effect<void, HostClosed>
}
export const HostLink: {
  /**
   * That of the host whose plugin's code, or whose callback, the fiber runs. Other code provides `Option.some(host.link)`. Anybody
   * can provide another one, which may declare nothing, and whoever reads it cannot tell; it gives no more than its members do.
   */
  readonly reference: Context.Reference<Option.Option<HostLink>>
  /** Of no host: it declares nothing and wakes nobody. For a test of a helper by itself. */
  readonly none: HostLink
} = {
  reference: Context.Reference<Option.Option<HostLink>>("@bridger/core/HostLink", { defaultValue: Option.none }),
  none: { listenerConcurrency: LISTENER_CONCURRENCY, arrangements: [], arrangementsOf: () => [], declaredContributions: () => Effect.succeed([]), declaredChanges: () => Stream.make([]), wake: () => Effect.succeed({ triggered: [] }), awaitContributors: () => Effect.void }
}
/** How many calls of one contribution may be left behind before no other one begins: as many as of a listener. Code that no host runs has the default. */
export const mostLeftBehind: Effect.Effect<number> = Effect.map(HostLink.reference, Option.match({ onNone: () => LISTENER_CONCURRENCY, onSome: ({ listenerConcurrency }) => listenerConcurrency }))
