// The list of plugins that an application wants, and how lists are put together (references/core behaviour 18). Asks no host.
import { isRecord } from "./internal/copied.js"
import type * as Plugin from "./Plugin.js"
import { DEFAULT, keyOf } from "./Realm.js"
import type { PluginId } from "./Snapshot.js"

export interface DesiredPlugin {
  /** That of `plugin`, said again so that a patch can name the entry without it. */
  readonly id: string
  readonly plugin: Plugin.Any
  /** What `reconfigure` would be given. Without it the plugin has no configuration of its own, whatever it had before. */
  readonly config?: unknown
  /** Installed, but not running. */
  readonly disabled?: boolean
  /** Default: "default". */
  readonly realm?: string
}
export type DesiredPatch = Partial<DesiredPlugin> & Pick<DesiredPlugin, "id">

export const targetOf = ({ id, realm = DEFAULT }: DesiredPatch): PluginId => ({ id, realm })

const merged = (below: unknown, above: unknown): unknown => {
  if (!isRecord(below) || !isRecord(above)) return above
  const both = Object.create(Object.getPrototypeOf(below) as object | null) as object
  const put = (name: PropertyKey, value: unknown) => Object.defineProperty(both, name, { value, configurable: true, enumerable: true, writable: true })
  for (const name of Object.keys(below)) put(name, below[name])
  for (const name of Object.keys(above)) put(name, Object.hasOwn(below, name) ? merged(below[name], above[name]) : above[name])
  return both
}

export const Desired: {
  /**
   * Applies the patches in order, each to the entry with its id and realm: a field that it has takes the place of the entry's,
   * and `config` is merged object by object, where a list counts as one value. One that matches no entry becomes an entry
   * itself if it has a `plugin`, and is dropped otherwise. It checks nothing else: `Host.reconcile` does.
   */
  readonly overlay: (base: ReadonlyArray<DesiredPlugin>, patches: ReadonlyArray<DesiredPatch>) => ReadonlyArray<DesiredPlugin>
} = {
  overlay: (base, patches) => {
    const result = [...base]
    for (const patch of patches) {
      const name = keyOf(targetOf(patch)), isMeant = (entry: DesiredPlugin) => keyOf(targetOf(entry)) === name
      if (result.some(isMeant)) result.forEach((entry, i) => { if (isMeant(entry)) result[i] = { ...entry, ...patch, ...("config" in patch && { config: merged(entry.config, patch.config) }) } })
      else if (patch.plugin) result.push({ ...patch, plugin: patch.plugin })
    }
    return result
  }
}
