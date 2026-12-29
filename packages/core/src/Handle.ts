// What an installation gives back, and what can be asked of it (references/core behaviours 03 and 06).
import type { Duration, Effect } from "effect"
import type { OperationContext, OperationOptions } from "./Attribution.js"
import type { ActivationFailed, CleanupError, HostClosed, PluginRemoved, RemoveError, StopError, UnknownPlugin, WaitTimeout, WouldDeadlock } from "./Errors.js"
import type { Interceptions } from "./Interception.js"
import type { PluginId, PluginState } from "./Snapshot.js"

/** `Raw` is the encoded form of the plugin's configuration. */
export interface InstallOptions<Raw = unknown> extends OperationOptions {
  /** The realm to install it into, which `Host.defineRealm` has defined. Default: "default", or for a child that of its parent. */
  readonly realm?: string
  /** Replaces the configuration source for this plugin. Decoded at each activation, not here. */
  readonly config?: Raw
  /** Registers the plugin without starting it; it holds none of the services it provides. */
  readonly disabled?: boolean
  /**
   * Wraps services for this plugin alone, in this order, each around the one before and all around those of its realm. They stay
   * with the installation. Its children get the same, unless they are installed with a list of their own, even an empty one.
   */
  readonly intercept?: Interceptions
}

export interface RemoveOptions extends OperationOptions {
  /** How long each plugin that has to stop may wait for its leases. Default: the host's `drainTimeout`. */
  readonly drain?: Duration.Input | "forever"
  /** After `drain`, interrupt whoever still holds a lease instead of failing. What they did outside the program is not undone. */
  readonly force?: boolean
}

/** Bound to one installation: it never speaks for a later plugin with the same id. */
export interface PluginHandle {
  /** The name, for the host's own operations: those act on whatever plugin has it by then. */
  readonly plugin: PluginId
  readonly state: Effect.Effect<PluginState | "uninstalled">
  /** Fails at once when the plugin fails. Without `timeout` it waits as long as the plugin waits for a provider. */
  readonly awaitActive: (options?: { readonly timeout?: Duration.Input }) => Effect.Effect<void, ActivationFailed | PluginRemoved | WaitTimeout>
  /** `Host.remove` for this installation only; `UnknownPlugin` once it has ended. */
  readonly remove: (options?: RemoveOptions) => Effect.Effect<void, RemoveError>
  /** `Host.restart` for this installation only; `UnknownPlugin` once it has ended. */
  readonly restart: (options?: RemoveOptions) => Effect.Effect<void, StopError>
}

/** What a plugin gets for a child that it has mounted. */
export interface ChildHandle extends PluginHandle {
  /** Removes the child as the end of its scope would, and waits for that; `UnknownPlugin` once it has ended. `context` says on whose behalf, for the audit trail. */
  readonly unmount: (options: { readonly context: OperationContext }) => Effect.Effect<void, UnknownPlugin | HostClosed | WouldDeadlock | CleanupError>
}
