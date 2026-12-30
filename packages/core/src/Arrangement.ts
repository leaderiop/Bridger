// What an entry of a registry is, and what an application makes of those that plugins add (references/core behaviour 19).
import type { Option } from "effect"
import type { PluginId } from "./Snapshot.js"

/** Where an entry stands: by `before` and `after` first, then the lowest `priority`, then by `id`. */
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
/** What the registry shows of an entry. Its `before` and `after` are those given here: `{ ...entry, value }` keeps what the plugin asked for. */
export interface Arranged<A> extends EntryPlace { readonly value: A }
/** What the application makes of the entries of one registry, whoever has made that. */
export interface Arrangement<A = unknown> {
  readonly registry: string
  // A method, so that one list can hold those of every registry.
  arrange(entry: RegistryEntry<A>): Option.Option<Arranged<A>>
}
