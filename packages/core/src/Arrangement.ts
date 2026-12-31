// What an entry of a registry is, and what an application makes of those that plugins add (references/core behaviour 19).
import type { Option } from "effect"
import type { PluginManifest } from "./internal/manifest.js"
import type { PluginId } from "./Snapshot.js"

/** Where an entry stands: the lowest `priority` first, then by `id`. One with `before` or `after` moves to where it asks, and leaves the others as they are. */
export interface EntryPlace {
  /** The lower comes first. */
  readonly priority: number
  /** The ids of entries that it comes before, whatever their priority. One that is not there counts for nothing, and nor do those of a circle. */
  readonly before?: ReadonlyArray<string>
  /** The same for those that it comes after. */
  readonly after?: ReadonlyArray<string>
}
export interface RegistryEntry<A> extends EntryPlace {
  readonly id: string
  readonly value: A
  /** The plugin that added it, to show and not to trust; absent when the application did. */
  readonly owner?: PluginId
}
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
/** What the registry shows of an entry. Its `before` and `after` are those given here: `{ ...entry, value }` keeps what the plugin asked for. */
export interface Arranged<A> extends EntryPlace { readonly value: A }
/** What the application makes of the entries of one registry, whoever has made that. */
export interface Arrangement<A = unknown> {
  readonly registry: string
  // A method, so that one list can hold those of every registry.
  arrange(entry: RegistryEntry<A>): Option.Option<Arranged<A>>
  /** Where a list shows what a sleeping plugin only declares, or nothing to hide it. Its value is not there yet. Default: as the manifest says. */
  readonly declared?: (entry: DeclaredContribution & EntryPlace) => Option.Option<EntryPlace>
}
