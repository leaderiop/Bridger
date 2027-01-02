// A handle of a plugin, with all that can be done with it (references/core behaviours 03, 06 and 07).
import type { Effect } from "effect"
import type { ConfigFingerprintUnavailable, ConfigInvalid, DefinitionError, NotActive, ReplaceRolledBack, StopError } from "./Errors.js"
import type { HandoffCallOptions, PluginControl, StartOptions, StopOptions } from "./Handle.js"
import type { Names } from "./internal/options.js"
import type { ConfigFrom, OwnConfig } from "./GivenConfig.js"
import type * as Plugin from "./Plugin.js"
import type { PluginId } from "./Snapshot.js"

/** What the new definition gets. The plugin may already have a configuration of its own, so it has to be said, but for a definition that is known to have no schema. "current" has to fit the schema of the new definition: that is checked before anything stops. */
type GivenConfig<Raw> = [Raw] extends [never] ? { readonly config?: never; readonly configFrom?: "source" | "current" } : OwnConfig<NoInfer<Raw>> | ConfigFrom<"source" | "current">
export interface ReplaceOptions extends StopOptions, HandoffCallOptions {
  /**
   * Put in the place of the new definition should that fail to start, once, with the configuration that the plugin has now. If that
   * does not fit, the call fails with `ConfigInvalid` before anything stops. That is a second replacement, not an undo: its build runs its effects again.
   * Without it the plugin stays `failed`, and `onFailure` says what the call does then. With it that is settled, so it takes no `onFailure`.
   */
  readonly rollback?: Plugin.Installable
}
export type Fallback = Plugin.Installable | undefined
/** `ReplaceRolledBack` only of a call that names a `rollback`. One that does has no `NotActive`, but whether an optional one is there the types cannot tell. */
export type Replaced<Rollback extends Fallback, Raw = unknown> = Effect.Effect<PluginHandle<Raw>, StopError | DefinitionError | ConfigInvalid | ConfigFingerprintUnavailable | NotActive | ([Rollback] extends [undefined] ? never : ReplaceRolledBack)>
type Instead<Raw, Options> = [Raw] extends [never] ? [options?: Options] : [options: Options]
export type Replace = <Raw, Rollback extends Fallback = undefined>(plugin: Plugin.Configured<Raw> | Plugin.Lazy<Raw>, ...how: Instead<Raw, GivenConfig<Raw> & StopOptions & HandoffCallOptions & { readonly rollback?: Rollback } & ([Rollback] extends [undefined] ? StartOptions : { readonly onFailure?: never })>) => Replaced<Rollback, Raw>

/**
 * All that can be asked of one plugin and done with it. That of an `install` stands for its installation, and never speaks for a later plugin
 * of the same id. That of `host.plugin(id)` stands for whatever has the id when it is used. Where there is no such plugin, a call fails
 * with `UnknownPlugin`. Calls of the host that name plugins take it in place of an id: `host.requireActive([handle])`. `Raw` is the encoded form of the plugin's configuration.
 */
export interface PluginHandle<Raw = unknown> extends PluginControl<Raw> {
  /**
   * Stops the plugin as `remove` does, puts the new definition, which has the same id, in its place, and waits until that runs and the plugins
   * that need it have started again, or cannot. What the plugin had in memory is gone unless both definitions have a `handoff`. One that a rollback brings back has its state again, if it has a `handoff` and the new one has not run.
   * The definition and its configuration are checked before anything stops, that of the source only for a plugin
   * that runs; the build reads the source again. Should it fail to build, the plugin is `failed`: the
   * old one does not come back by itself, unless `rollback` names it: then the call fails with
   * `ReplaceRolledBack`, and else with `NotActive`. The same holds when it does build and a plugin that ran before cannot run with it; after a rollback
   * the host starts that one again. The new definition may want another configuration, so unless it has no schema
   * the call says what it gets: `configFrom: "current"` for what the plugin has, else as with `reconfigure`. A rollback brings back what the plugin was
   * configured with. A disabled plugin stays disabled. The handle is that of the installation, which stays the same.
   */
  readonly replace: Replace
}
/** What a grant can name of it, as in "plugin.restart". Whoever may ask for a handle by an id may read that id. */
export const GRANTABLE: Names<Omit<PluginHandle, keyof PluginId>> = {
  state: true, inspect: true, requireActive: true, remove: true, replace: true, reconfigure: true, restart: true, disable: true, enable: true, retry: true, abort: true, retryCleanup: true
}
