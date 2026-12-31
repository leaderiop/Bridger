// What an installation gives back, and what can be asked of it (references/core behaviours 03 and 06).
import type { Duration, Effect } from "effect"
import type { OperationContext, OperationOptions } from "./Attribution.js"
import type { NextConfig } from "./NextConfig.js"
import type { CleanupError, ConfigFingerprintUnavailable, ConfigInvalid, Conflict, DefinitionError, HostClosed, NotActive, Refusal, RemoveError, StopError, UnknownPlugin, WouldDeadlock } from "./Errors.js"
import type { Interceptions } from "./Interception.js"
import type { InstallPolicy } from "./Policy.js"
import type { PluginId, PluginInspection, PluginState } from "./Snapshot.js"
import type { Names } from "./internal/options.js"

export const OPERATION: Names<OperationOptions> = { context: true }
export const TIMEOUT: Names<{ readonly timeout?: Duration.Input }> = { timeout: true }

export interface ActiveOptions {
  readonly timeout?: Duration.Input
  /**
   * Fails also when one of those that need them does not run, but for what somebody turned off or what sleeps. The call waits for these in any case: a `replace`, a `restart`
   * or a `reconfigure` stops them too, and each starts again only once its provider is up. Default: false.
   */
  readonly dependents?: boolean
}
export const ACTIVE: Names<ActiveOptions> = { ...TIMEOUT, dependents: true }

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
  /**
   * How long the call may wait, once, until neither the plugin nor any that has to stop with it is in use. A negative time is none.
   * A build of the plugin itself is waited for until it has ended, `timeouts.build` at most; with "revoke" it is interrupted when this has passed. Default: the host's `timeouts.drain`.
   */
  readonly drain?: Duration.Input | "forever"
  /** Default: "abort". */
  readonly onDrainTimeout?: OnDrainTimeout
}

export const STOP: Names<StopOptions> = { ...OPERATION, drain: true, onDrainTimeout: true }
export const INSTALL: Names<InstallOptions> = { ...OPERATION, config: true, disabled: true, interceptions: true, mandatoryInterceptions: true, allowChildren: true }

/**
 * Bound to one installation: it never speaks for a later plugin with the same id. The operations of the host take it in place
 * of an id, and then mean this installation too: `host.requireActive([handle])`.
 */
export interface PluginHandle<Raw = unknown> extends PluginId {
  readonly state: Effect.Effect<PluginState | "uninstalled">
  /** `Host.requireActive` for this installation only: succeeds once the plugin runs, and fails as soon as it will not by itself. One that waits for a provider that nobody installs does not: install all first, then ask. */
  readonly requireActive: (options?: ActiveOptions) => Effect.Effect<void, NotActive | HostClosed | WouldDeadlock>
  /** `Host.remove` for this installation only; `UnknownPlugin` once it has ended. */
  readonly remove: (options?: StopOptions) => Effect.Effect<void, RemoveError>
  /** `Host.restart` for this installation only; `UnknownPlugin` once it has ended. */
  readonly restart: (options?: StopOptions) => Effect.Effect<void, StopError>
  /** `Host.disable`, `enable` and `retry` for this installation only; `UnknownPlugin` once it has ended. */
  readonly disable: (options?: StopOptions) => Effect.Effect<void, StopError>
  readonly enable: (options?: OperationOptions) => Effect.Effect<void, Refusal | UnknownPlugin | Conflict | DefinitionError | WouldDeadlock | HostClosed>
  readonly retry: (options?: OperationOptions) => Effect.Effect<void, Refusal | UnknownPlugin | Conflict | WouldDeadlock | HostClosed>
  /** `Host.abort` and `retryCleanup` for this installation only; `UnknownPlugin` once it has ended. */
  readonly abort: (options?: OperationOptions) => Effect.Effect<void, Refusal | UnknownPlugin | Conflict | HostClosed>
  readonly retryCleanup: (options?: OperationOptions) => Effect.Effect<void, Refusal | UnknownPlugin | Conflict | CleanupError | WouldDeadlock | HostClosed>
  /** `Host.inspect` for this installation only; `UnknownPlugin` once it has ended. */
  readonly inspect: Effect.Effect<PluginInspection, UnknownPlugin | HostClosed>
  /** `Host.reconfigure` for this installation only, with a configuration that fits the plugin; `UnknownPlugin` once it has ended. A method, so that a list can hold the handles of different plugins. */
  reconfigure(next: NextConfig<Raw>, options?: StopOptions): Effect.Effect<void, StopError | ConfigInvalid | ConfigFingerprintUnavailable>
}

/** What a plugin gets for a child that it has mounted. */
export interface ChildHandle<Raw = unknown> extends PluginHandle<Raw> {
  /** Removes the child as the end of its scope would, and waits for that; `UnknownPlugin` once it has ended. `context` says on whose behalf, for the audit trail. */
  readonly unmount: (options: { readonly context: OperationContext }) => Effect.Effect<void, UnknownPlugin | HostClosed | WouldDeadlock | CleanupError>
}
