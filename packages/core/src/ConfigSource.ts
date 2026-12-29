// Where the host looks for the configuration of a plugin that has none of its own (references/core BEH-BR-098).
import type { ConfigProvider, Effect } from "effect"
import type { PluginId } from "./Snapshot.js"

/**
 * Raw configuration by plugin. A provider is read under the plugin's id, so it says the same to every realm: to tell tenants apart,
 * give each realm a source of its own (`RealmOptions.config`), or use a function, which is told the realm too. A function returns
 * the schema's encoded form: for a secret given as plain text the plugin's schema is `Schema.RedactedFromValue`. Values never
 * appear in an error or a snapshot.
 */
export type ConfigSource = ConfigProvider.ConfigProvider | ((plugin: PluginId) => Effect.Effect<unknown, unknown>)
