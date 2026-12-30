// What a helper outside the host, such as `Proposals`, can ask of the host whose code it runs in (references/core BEH-BR-245 and 250).
import { Context, Effect, Option, Stream } from "effect"
import type { Arrangement } from "./Arrangement.js"
import type { HostClosed, UnknownRealm } from "./Errors.js"
import type { LazyTrigger, PluginManifest } from "./internal/manifest.js"
import type { Names } from "./internal/options.js"
import type { PluginId } from "./Snapshot.js"

export interface WakeOptions {
  /** Joins what follows to the request that it is for. Default: a new id. */
  readonly correlationId?: string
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
export const WAKE: Names<WakeOptions> = { correlationId: true }
export const LINK_WAKE: Names<LinkWakeOptions> = { ...WAKE, realm: true }
export const CONTRIBUTORS: Names<Pick<LinkWakeOptions, "realm">> = { realm: true }
export interface WakeReport { readonly triggered: ReadonlyArray<PluginId> }
/** Starts the plugins that are `dormant` and that the trigger names in that realm. It does not wait for them. */
export type Wake = (trigger: LazyTrigger, options?: LinkWakeOptions) => Effect.Effect<WakeReport, UnknownRealm | HostClosed>

type Declared = NonNullable<PluginManifest["contributions"]>[number]
/** What the manifest of an installed plugin says that it adds to a registry. */
export interface DeclaredContribution extends Declared {
  readonly owner: PluginId
  /**
   * That of the plugin. "active": it runs, and has added this or not: the view of the registry tells. "waking": it waits or starts.
   * "idling": it stops because nothing needed it, and is `dormant` next. "inactive": it is disabled, has failed after its code was
   * loaded, or stops for any other reason.
   */
  readonly status: "active" | "dormant" | "waking" | "load-failed" | "idling" | "refused" | "inactive"
}

export interface HostLink {
  /** Absent on `HostLink.none`. */
  readonly hostId?: string
  /** All of them, in every realm: it loads and starts nothing. What the view of the registry lacks of these is not there, for whatever reason. */
  readonly declaredContributions: (registry: string) => Effect.Effect<ReadonlyArray<DeclaredContribution>, HostClosed>
  /** The same now, and again after each change of the host, until that closes. */
  readonly declaredChanges: (registry: string) => Stream.Stream<ReadonlyArray<DeclaredContribution>>
  /** What the application of the host makes of what its plugins add to registries. */
  readonly arrangements: ReadonlyArray<Arrangement>
  readonly wake: Wake
  /**
   * For a helper that is about to ask everybody who contributes to a registry: starts the lazy plugins that sleep and declare something for it, and waits until each
   * runs, or stays down. It waits for none that comes up only after the code that asks, and for nothing when none sleeps. `realm` as for `wake`.
   */
  readonly awaitContributors: (registry: string, options?: Pick<LinkWakeOptions, "realm">) => Effect.Effect<void, HostClosed>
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
  none: { arrangements: [], declaredContributions: () => Effect.succeed([]), declaredChanges: () => Stream.make([]), wake: () => Effect.succeed({ triggered: [] }), awaitContributors: () => Effect.void }
}
