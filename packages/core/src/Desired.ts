// The list of plugins that an application wants, and how lists are put together (references/core behaviour 18). Asks no host.
import { copied, emptyLike, isRecord } from "./internal/copied.js"
import type { Names } from "./internal/options.js"
import type * as Plugin from "./Plugin.js"

interface DesiredFields<Raw = unknown> {
  /** What `reconfigure` would be given. Without it the plugin has no configuration of its own, whatever it had before. */
  readonly config?: Raw
  /** Installed, but not running. */
  readonly disabled?: boolean
  /** With what the plugin is installed: of `BridgerOptions.interceptionCatalog`, by id, the innermost first. Default: nothing. An entry that wants something else than the plugin has is refused (`PolicyMismatch`). */
  readonly mandatoryInterceptionIds?: ReadonlyArray<string>
  /** As for `Host.install`, and refused like the above. */
  readonly allowChildren?: boolean
  /** A list is that of one realm: hand the entries of each to `reconcile` of its `RealmHandle`. */
  readonly realm?: never
}
/** `Raw` is the encoded form of the plugin's configuration. An entry has the id of its plugin. One kept elsewhere, as in a row of a table, is for the reader of that table to compare. */
export interface DesiredPlugin<Raw = unknown> extends DesiredFields<NoInfer<Raw>> {
  readonly plugin: Plugin.Configured<Raw> | Plugin.Lazy<Raw>
  readonly id?: never
}
/** What an entry can have. */
export const ENTRY: Names<Omit<DesiredPlugin, "id" | "realm">> = { plugin: true, config: true, disabled: true, mandatoryInterceptionIds: true, allowChildren: true }
/** Changes the entry of that name, whatever its plugin. */
export interface DesiredChange extends DesiredFields {
  readonly id: string
  readonly plugin?: never
}
export type DesiredPatch = DesiredPlugin | DesiredChange

export const idOf = ({ id, plugin }: DesiredPatch): string => plugin === undefined ? id : plugin.id

/** As it is now: what the caller does to a configuration later changes nothing. */
export const asGiven = (list: ReadonlyArray<DesiredPlugin>): ReadonlyArray<DesiredPlugin> => list.map((entry) => ({ ...entry, config: copied(entry.config) }))

const merged = (below: unknown, above: unknown): unknown => {
  if (!isRecord(below) || !isRecord(above)) return above
  const both = emptyLike(below)
  const put = (name: PropertyKey, value: unknown) => Object.defineProperty(both, name, { value, configurable: true, enumerable: true, writable: true })
  for (const name of Object.keys(below)) put(name, below[name])
  for (const name of Object.keys(above)) put(name, Object.hasOwn(below, name) ? merged(below[name], above[name]) : above[name])
  return both
}

/** Each field of an object may be left out, at any depth. A list counts as one value. */
type Partially<T> = T extends ReadonlyArray<unknown> ? T : T extends object ? { readonly [K in keyof T]?: Partially<T[K]> } : T

export const Desired: {
  /** A `DesiredChange` for that plugin whose `config` the compiler compares with its schema. One written by hand, or read from a file, is only compared by `reconcile`. */
  readonly change: <Raw>(plugin: Plugin.Configured<Raw> | Plugin.Lazy<Raw>, fields: DesiredFields<Partially<NoInfer<Raw>>>) => DesiredChange
  /**
   * Applies the patches in order, each to the entry with its id: a field that it has takes the place of the entry's,
   * and `config` is merged object by object, where a list counts as one value. Where there is no such entry, a `DesiredPlugin`
   * becomes one, and a `DesiredChange` is `unmatched`: its name may be misspelt, or the plugin one that this list goes without.
   * It checks nothing else: `reconcile` does.
   */
  readonly overlay: (base: ReadonlyArray<DesiredPlugin>, patches: ReadonlyArray<DesiredPatch>) => { readonly entries: ReadonlyArray<DesiredPlugin>; readonly unmatched: ReadonlyArray<DesiredChange> }
} = {
  change: ({ id }, fields) => ({ ...fields, id }),
  overlay: (base, patches) => {
    const entries = [...base], unmatched: Array<DesiredChange> = []
    for (const patch of patches) {
      const { id: _, plugin, ...fields } = patch, name = idOf(patch), isMeant = (entry: DesiredPlugin) => idOf(entry) === name
      if (entries.some(isMeant)) entries.forEach((entry, i) => { if (isMeant(entry)) entries[i] = { ...entry, ...fields, plugin: plugin ?? entry.plugin, ...("config" in fields && { config: merged(entry.config, fields.config) }) } })
      else if (patch.plugin) entries.push({ ...fields, plugin: patch.plugin })
      else unmatched.push(patch)
    }
    return { entries, unmatched }
  }
}
