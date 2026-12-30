// What an installation gives back, and what can be asked of it (references/core behaviours 03 and 06).
import type { Duration, Effect } from "effect"
import type { OperationContext, OperationOptions } from "./Attribution.js"
import type { ActivationFailed, CleanupError, HostClosed, PluginRemoved, RemoveError, StopError, UnknownPlugin, WaitTimeout, WouldDeadlock } from "./Errors.js"
import type { Interceptions } from "./Interception.js"
import type { InstallPolicy } from "./Policy.js"
import type { PluginId, PluginState } from "./Snapshot.js"
import type { Names } from "./internal/options.js"

export const OPERATION: Names<OperationOptions> = { context: true }
export const TIMEOUT: Names<{ readonly timeout?: Duration.Input }> = { timeout: true }

/** `Raw` is the encoded form of the plugin's configuration. */
export interface InstallOptions<Raw = unknown> extends OperationOptions, InstallPolicy {
  /** Replaces the configuration source for this plugin. One that does not fit is refused (`ConfigInvalid`); of lazy code only the first start can tell. Decoded again at each activation. */
  readonly config?: Raw
  /** Registers the plugin without starting it; it holds none of the services it provides. */
  readonly disabled?: boolean
  /**
   * Wraps services for this plugin alone, in this order, each around the one before and all around those of its realm. They stay
   * with the installation. Its children get the same, unless they are installed with a list of their own, even an empty one.
   */
  readonly interceptions?: Interceptions
}

/**
 * What a call does when `drain` has passed and leases are still held. "abort" and "park" fail with `DrainTimeout`, and nobody is interrupted.
 * By then nothing has closed: what stops for the call closes only once none of it is in use any more.
 * "abort": the stop is undone as `Host.abort` does it, in the same step, with all that stopped for it. Only where its provider or its
 * parent stops too the plugin is parked, and the error says why.
 * "park": the plugin stays "stopping" and refuses new callers, so that the next call has less to wait for. "revoke": the call
 * goes on: it interrupts whoever still holds a lease. What they did outside the program is not undone.
 */
export type OnDrainTimeout = "abort" | "park" | "revoke"

export interface StopOptions extends OperationOptions {
  /** How long the call may wait, once, until neither the plugin nor any that has to stop with it is in use. Default: the host's `drainTimeout`. */
  readonly drain?: Duration.Input | "forever"
  /** Default: "abort". */
  readonly onDrainTimeout?: OnDrainTimeout
}

export const STOP: Names<StopOptions> = { ...OPERATION, drain: true, onDrainTimeout: true }
export const INSTALL: Names<InstallOptions> = { ...OPERATION, config: true, disabled: true, interceptions: true, mandatoryInterceptions: true, allowChildren: true }

/** Bound to one installation: it never speaks for a later plugin with the same id. */
export interface PluginHandle {
  /** The name, for the host's own operations: those act on whatever plugin has it by then. */
  readonly plugin: PluginId
  readonly state: Effect.Effect<PluginState | "uninstalled">
  /** Fails at once when the plugin fails, or as soon as it can only come up after the caller is done. Without `timeout` it waits as long as the plugin waits for a provider, is disabled, or is `dormant`: this wakes none. */
  readonly awaitActive: (options?: { readonly timeout?: Duration.Input }) => Effect.Effect<void, ActivationFailed | PluginRemoved | WaitTimeout | WouldDeadlock>
  /** `Host.remove` for this installation only; `UnknownPlugin` once it has ended. */
  readonly remove: (options?: StopOptions) => Effect.Effect<void, RemoveError>
  /** `Host.restart` for this installation only; `UnknownPlugin` once it has ended. */
  readonly restart: (options?: StopOptions) => Effect.Effect<void, StopError>
}

/** What a plugin gets for a child that it has mounted. */
export interface ChildHandle extends PluginHandle {
  /** Removes the child as the end of its scope would, and waits for that; `UnknownPlugin` once it has ended. `context` says on whose behalf, for the audit trail. */
  readonly unmount: (options: { readonly context: OperationContext }) => Effect.Effect<void, UnknownPlugin | HostClosed | WouldDeadlock | CleanupError>
}
