// Where a test reaches into the plugins of a host, however each came into it (references/core behaviour 21, BEH-BR-180). Internal: the package does not export it.
import { Context } from "effect"
import type * as Plugin from "./Plugin.js"
import type { PluginId } from "./Snapshot.js"

export interface Injection {
  /** Told once a plugin of this name is in the host, whoever installed it, and again as often as it changes state. */
  readonly isHere: (plugin: PluginId) => void
  /** What the host loads the code of a lazy plugin with. */
  readonly loadOf: (plugin: PluginId, def: Plugin.Lazy) => Plugin.Lazy["load"]
  /** What the host builds for a run of `plugin`. */
  readonly layerOf: (plugin: PluginId, def: Plugin.Any) => Plugin.Any["build"]
  /** Whether a closing host gives a build that runs some time to end. */
  readonly waitsForBuilds: () => boolean
}
/** That of every host, unless a test injects faults. */
export const nothingInjected: Injection = { isHere: () => {}, loadOf: (_plugin, { load }) => load, layerOf: (_plugin, { build }) => build, waitsForBuilds: () => true }
/** Read once, when a host is made. */
export const CurrentInjection = Context.Reference<Injection>("@bridger/core/internal/Injection", { defaultValue: () => nothingInjected })
