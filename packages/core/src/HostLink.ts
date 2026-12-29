// What a helper outside the host, such as a hook point, can ask of the host whose code it runs in (references/core BEH-BR-245 and 250).
import { Context, Effect, Option } from "effect"
import type { HostClosed, UnknownRealm } from "./Errors.js"
import type { LazyTrigger, PluginManifest } from "./internal/manifest.js"
import type { Names } from "./internal/options.js"
import type { PluginId } from "./Snapshot.js"

export interface WakeOptions {
  /** Where the trigger is meant. Default: "default". */
  readonly realm?: string
  /** Joins what follows to the request that it is for. Default: a new id. */
  readonly correlationId?: string
}
/**
 * `triggered`: the plugins that it has started, or that wait for a provider now. One that is just going back to `dormant` as it was
 * idle is not among them, though it starts once it is there: an empty list does not say that nothing will start.
 */
export const WAKE: Names<WakeOptions> = { realm: true, correlationId: true }
export interface WakeReport { readonly triggered: ReadonlyArray<PluginId> }
/** Starts the plugins that are `dormant` and that the trigger names in that realm. It does not wait for them. */
export type Wake = (trigger: LazyTrigger, options?: WakeOptions) => Effect.Effect<WakeReport, UnknownRealm | HostClosed>

type Declared = NonNullable<PluginManifest["contributions"]>[number]
/** What the manifest of an installed plugin says that it adds to a registry, while the plugin is not active. */
export interface DeclaredContribution extends Declared {
  readonly owner: PluginId
  /**
   * "waking": it waits or starts. "idling": it stops because nothing needed it, and is `dormant` next. "inactive": it is disabled,
   * has failed after its code was loaded, or stops for any other reason.
   */
  readonly status: "dormant" | "waking" | "load-failed" | "idling" | "refused" | "inactive"
}

export interface HostLink {
  /** Absent on `HostLink.none`. */
  readonly hostId?: string
  readonly declaredContributions: (registry: string) => Effect.Effect<ReadonlyArray<DeclaredContribution>, HostClosed>
  readonly wake: Wake
}
export const HostLink: {
  /**
   * That of the host whose plugin's code, or whose callback, the fiber runs. Other code provides `Option.some(host.link)`. Anybody
   * can provide another one, which may declare nothing, and whoever reads it cannot tell; it gives no more than its two members do.
   */
  readonly reference: Context.Reference<Option.Option<HostLink>>
  /** Of no host: it declares nothing and wakes nobody. For a test of a helper by itself. */
  readonly none: HostLink
} = {
  reference: Context.Reference<Option.Option<HostLink>>("@bridger/core/HostLink", { defaultValue: Option.none }),
  none: { declaredContributions: () => Effect.succeed([]), wake: () => Effect.succeed({ triggered: [] }) }
}
