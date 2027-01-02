// What an installation gives back, and what can be asked of it (references/core behaviours 03 and 06).
import type { Duration, Effect } from "effect"
import type { OperationContext, OperationOptions } from "./Attribution.js"
import type { ConfigFrom, OwnConfig } from "./GivenConfig.js"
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
   * Fails also when one of those that need them does not run, but for what somebody turned off or what sleeps. The call waits for these in any case, but without this not for one that waits for the caller: a `replace`, a `restart`
   * or a `reconfigure` stops them too, and each starts again only once its provider is up. Default: false.
   */
  readonly dependents?: boolean
}
export const ACTIVE: Names<ActiveOptions> = { ...TIMEOUT, dependents: true }

/** `Raw` is the encoded form of the plugin's configuration. */
export interface InstallOptions<Raw = unknown> extends OperationOptions, StartOptions, InstallPolicy {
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
 * "abort": the stop is undone as `PluginHandle.abort` does it, in the same step, with all that stopped for it. Only where its provider or its
 * parent stops too the plugin is parked, and the error says why.
 * "park": the plugin stays "stopping" and refuses new callers, so that the next call has less to wait for. "revoke": the call
 * goes on: it interrupts whoever still holds a lease, and gives them the host's `timeouts.close` to end. One that cannot be interrupted, or whose finalizers
 * do not end, may still use the plugin, so that does not close: the call then fails with `DrainTimeout` as "park" does. What they did outside the program is not undone.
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

export interface StartOptions {
  /**
   * Of a call after which the plugin is to run. "fail": it waits until the plugin runs, and fails with `NotActive` when that does not come about: the build has failed, or it waits for a
   * service that nobody is about to bring. The change stays made, and the error says how the plugin is now. One that stays off, or sleeps until it is needed, is as it should be.
   * It also fails for each plugin that needs this one, ran just before the change was made, after any approval, and cannot run with it as it is now.
   * `install` and `enable` bring a plugin in, and what it needs may come after it: they also succeed when it waits for a service that nobody is about to bring. So the order does not matter, and once
   * they have all ended, each plugin that can run does.
   * "report": it ends with the change, and whether the plugin runs is for `requireActive` or the snapshot to say. For code that the plugin itself waits for, such as a build that it needs. Default: "fail".
   */
  readonly onFailure?: "fail" | "report"
}

export interface HandoffCallOptions {
  /**
   * The plugin starts without the state of its last run, also where its `handoff` would hand that on. That it was left behind is on record as what this call asked for. A call shares one that is still in flight
   * only if both say the same here, and else fails with `Conflict`. Nothing else depends on it, so it may be given for any plugin. Default: false.
   */
  readonly cold?: boolean
}

/** `config` is all of the new configuration, as `install` takes it, and not only what changes. */
export type ReconfigureOptions<Raw = unknown> = (OwnConfig<Raw> | ConfigFrom<"source">) & StopOptions & StartOptions & HandoffCallOptions

export const STOP: Names<StopOptions> = { ...OPERATION, drain: true, onDrainTimeout: true }
export const START: Names<OperationOptions & StartOptions> = { ...OPERATION, onFailure: true }, RESTART: Names<StopOptions & StartOptions & HandoffCallOptions> = { ...STOP, cold: true, onFailure: true }
export const INSTALL: Names<InstallOptions> = { ...START, config: true, disabled: true, interceptions: true, mandatoryInterceptions: true, allowChildren: true }

/** What can be asked of one plugin and done with it, but to put another definition in its place. */
export interface PluginControl<Raw = unknown> extends PluginId {
  readonly state: Effect.Effect<PluginState | "uninstalled">
  /** All there is to know of the plugin, in one revision; `configFrom` says whether it has a configuration of its own. */
  readonly inspect: Effect.Effect<PluginInspection, UnknownPlugin | HostClosed>
  /** `Host.requireActive` for this plugin: succeeds once it runs, and fails as soon as it will not by itself. One that waits for a provider that nobody installs does not: install all first, then ask. */
  readonly requireActive: (options?: ActiveOptions) => Effect.Effect<void, NotActive | HostClosed | WouldDeadlock>
  /**
   * Stops the plugin, after every plugin that uses it, and forgets it. Those others stay installed and wait for another
   * provider. New calls are refused at once; running ones may finish. Interrupting the caller does not stop the removal.
   * A plugin whose cleanup had failed is only forgotten: the call acknowledges the leak, `retryCleanup` may still close it.
   * Removal does not unload code.
   */
  readonly remove: (options?: StopOptions) => Effect.Effect<void, RemoveError>
  /**
   * Gives the plugin a configuration of its own, in the encoded form, `reconfigure({ config: { … } })`, or returns it to the source of its realm, `reconfigure({ configFrom: "source" })`. It is
   * decoded before anything stops. A change in `volatile` fields alone reaches the running plugin through `Plugin.Config`;
   * any other restarts it. After a `DrainTimeout` the change is dropped if the stop was undone. If that is parked the change waits
   * with it: a `restart` with a longer `drain` completes it, `abort` drops it. A plugin that failed starts again; one that is
   * disabled or waits gets the value when it next starts. Waits until the plugin runs with it. A method, so that a list can hold the handles of different plugins.
   */
  reconfigure(how: ReconfigureOptions<Raw>): Effect.Effect<void, StopError | NotActive | ConfigInvalid | ConfigFingerprintUnavailable>
  /** Stops the plugin as `remove` does and starts it afresh, or starts one that failed, and waits until it runs. What it had in memory is gone, unless its `handoff` lists "restart" in `alsoOn`. */
  readonly restart: (options?: StopOptions & StartOptions & HandoffCallOptions) => Effect.Effect<void, StopError | NotActive>
  /** Stops the plugin as `remove` does but keeps it, with its `config`. Until `enable`, others may provide its services. */
  readonly disable: (options?: StopOptions) => Effect.Effect<void, StopError>
  /** Lets a disabled plugin start again, once `install` would accept it now. Does nothing to any other, not even one that failed. Waits as `install` does. */
  readonly enable: (options?: OperationOptions & StartOptions) => Effect.Effect<void, Refusal | NotActive | UnknownPlugin | Conflict | DefinitionError | WouldDeadlock | HostClosed>
  /** Lets a plugin that failed start again. Does nothing to one that did not fail; never happens by itself. Waits until it runs. */
  readonly retry: (options?: OperationOptions & StartOptions) => Effect.Effect<void, Refusal | NotActive | UnknownPlugin | Conflict | WouldDeadlock | HostClosed>
  /**
   * Takes back an operation that failed with `DrainTimeout` and has left the plugin parked: the plugin, and the dependents it had begun to stop, run on as
   * they were, with their leases. It never waits.
   */
  readonly abort: (options?: OperationOptions) => Effect.Effect<void, Refusal | UnknownPlugin | Conflict | HostClosed>
  /**
   * For a plugin whose cleanup failed, once the cause is fixed: runs the finalizers that failed a second time, so they must
   * allow that. When none is left the plugin is `disabled`; otherwise the call fails with those that are. It cannot reach
   * what still runs, nor what a finalizer closes in a scope of its own (`Scope.make`, `Layer.fresh`): check the resource itself.
   */
  readonly retryCleanup: (options?: OperationOptions) => Effect.Effect<void, Refusal | UnknownPlugin | Conflict | CleanupError | WouldDeadlock | HostClosed>
}

/** What a plugin gets for a child that it has mounted. For another definition it unmounts the child and mounts that: whether it may mount one is asked at each `mount`. */
export interface ChildHandle<Raw = unknown> extends PluginControl<Raw> {
  /** Removes the child as the end of its scope would, and waits for that; `UnknownPlugin` once it has ended. `context` says on whose behalf, for the audit trail. */
  readonly unmount: (options: { readonly context: OperationContext }) => Effect.Effect<void, UnknownPlugin | HostClosed | WouldDeadlock | CleanupError>
}
