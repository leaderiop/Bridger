// The list of plugins that an application wants, and how lists are put together (references/core behaviour 18). Asks no host.
import { emptyLike, isRecord } from "./internal/copied.js"
import type * as Plugin from "./Plugin.js"
import { DEFAULT, keyOf } from "./Realm.js"
import type { PluginId } from "./Snapshot.js"

interface DesiredFields {
  /** What `reconfigure` would be given. Without it the plugin has no configuration of its own, whatever it had before. */
  readonly config?: unknown
  /** Installed, but not running. */
  readonly disabled?: boolean
  /** With what the plugin is installed: of `BridgerOptions.mandatoryCatalog`, by id, the innermost first. Default: nothing. An entry that wants something else than the plugin has is refused (`PolicyMismatch`). */
  readonly mandatoryInterceptions?: ReadonlyArray<string>
  /** As for `Host.install`, and refused like the above. */
  readonly allowChildren?: boolean
  /** Default: "default". */
  readonly realm?: string
}
/** An entry has the id of its plugin. One kept elsewhere, as in a row of a table, is for the reader of that table to compare. */
export interface DesiredPlugin extends DesiredFields {
  readonly plugin: Plugin.Installable
  readonly id?: never
}
/** Changes the entry of that name and realm, whatever its plugin. */
export interface DesiredChange extends DesiredFields {
  readonly id: string
  readonly plugin?: never
}
export type DesiredPatch = DesiredPlugin | DesiredChange

export const targetOf = ({ id, plugin, realm = DEFAULT }: DesiredPatch): PluginId => ({ id: plugin === undefined ? id : plugin.id, realm })

const merged = (below: unknown, above: unknown): unknown => {
  if (!isRecord(below) || !isRecord(above)) return above
  const both = emptyLike(below)
  const put = (name: PropertyKey, value: unknown) => Object.defineProperty(both, name, { value, configurable: true, enumerable: true, writable: true })
  for (const name of Object.keys(below)) put(name, below[name])
  for (const name of Object.keys(above)) put(name, Object.hasOwn(below, name) ? merged(below[name], above[name]) : above[name])
  return both
}

export const Desired: {
  /**
   * Applies the patches in order, each to the entry with its id and realm: a field that it has takes the place of the entry's,
   * and `config` is merged object by object, where a list counts as one value. Where there is no such entry, a `DesiredPlugin`
   * becomes one, and a `DesiredChange` is dropped. It checks nothing else: `Host.reconcile` does.
   */
  readonly overlay: (base: ReadonlyArray<DesiredPlugin>, patches: ReadonlyArray<DesiredPatch>) => ReadonlyArray<DesiredPlugin>
} = {
  overlay: (base, patches) => {
    const result = [...base]
    for (const patch of patches) {
      const { id: _, plugin, ...fields } = patch, name = keyOf(targetOf(patch)), isMeant = (entry: DesiredPlugin) => keyOf(targetOf(entry)) === name
      if (result.some(isMeant)) result.forEach((entry, i) => { if (isMeant(entry)) result[i] = { ...entry, ...fields, plugin: plugin ?? entry.plugin, ...("config" in fields && { config: merged(entry.config, fields.config) }) } })
      else if (plugin) result.push({ ...fields, plugin })
    }
    return result
  }
}
