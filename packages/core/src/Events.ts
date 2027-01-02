// The diagnostic feed (references/core behaviour 13). Lossy by design: it is not an audit trail.
import { Schema } from "effect"
import { Route } from "./Capability.js"
import { LazyTrigger } from "./internal/manifest.js"
import { Blocker, Failure, ListOperation, Operation, PluginId, PluginState, StopReason, StopLeft } from "./Snapshot.js"

const Common = {
  hostId: Schema.String,
  /** From 1, one step per event. A jump, or a first event above 1, means this subscriber missed events. */
  seq: Schema.Natural,
  /** ISO 8601, UTC. */
  timestamp: Schema.String,
  /** The snapshot revision that shows the change; for an event that changes no snapshot, the current one. */
  revision: Schema.Natural
}
const OfPlugin = { ...Common, plugin: PluginId, activation: Schema.optionalKey(Schema.Natural) }

/** How a run came to start without the state of the one before: the export failed, the new definition does not read its version, could not upgrade it, could not decode it, or failed to import it; or no build came up that could have taken it. */
export const HandoffLoss = Schema.Literals(["HandoffExportFailed", "HandoffVersionUnaccepted", "HandoffUpgradeFailed", "HandoffDecodeFailed", "HandoffImportFailed", "HandoffAbandoned"])
export type HandoffLoss = typeof HandoffLoss.Type

const Change = {
  ...OfPlugin, type: Schema.Literal("state-changed"), from: PluginState,
  /** "system": a build or a stop of the host itself ended. "provider-return": the last missing service appeared. */
  trigger: Schema.Literals(["operator", "system", "provider-return", "dependency-loss", "runtime-failure", "shutdown"]),
  /** The `seq` of the event that caused this one. */
  causeSeq: Schema.optionalKey(Schema.Natural)
}

export const HostEvent = Schema.Union([
  /** `state` is the first state; every later one is a `state-changed`. */
  Schema.Struct({ ...OfPlugin, type: Schema.Literal("plugin-installed"), state: PluginState }),
  Schema.Struct({ ...OfPlugin, type: Schema.Literal("plugin-removed") }),
  Schema.Struct({ ...OfPlugin, type: Schema.Literal("config-rejected"), message: Schema.String }),
  /** A `reconfigure` changed only volatile fields, and the plugin runs on. `paths` names those fields. */
  Schema.Struct({ ...OfPlugin, type: Schema.Literal("config-updated"), paths: Schema.Array(Schema.String) }),
  /** The host took up the build step: it reads the configuration, then runs the plugin's build. */
  Schema.Struct({ ...OfPlugin, type: Schema.Literal("build-started") }),
  /** "interrupted": the build exceeded its limit. */
  Schema.Struct({ ...OfPlugin, type: Schema.Literal("build-finished"), durationMs: Schema.Natural, outcome: Schema.Literals(["success", "failure", "interrupted"]),
    /** The result was discarded: while it was built a provider left, an operation came or the host closed. */
    stale: Schema.optionalKey(Schema.Literal(true)),
    /** With a stale failure: how many there were in a row. */
    discardedFailures: Schema.optionalKey(Schema.Natural)
  }),
  /** `limits.staleFailureLimit` builds in a row failed and were discarded: the plugin itself is likely broken. */
  Schema.Struct({ ...OfPlugin, type: Schema.Literal("build-flapping"), discardedFailures: Schema.Natural }),
  Schema.Struct({ ...Change, to: Schema.Literals(["dormant", "waiting", "starting", "active"]) }),
  Schema.Struct({ ...Change, to: Schema.Literal("disabled"), reason: Schema.optionalKey(Schema.Literal("refused-digest")) }),
  Schema.Struct({ ...Change, to: Schema.Literal("stopping"), reason: StopReason }),
  Schema.Struct({ ...Change, to: Schema.Literal("failed"), failure: Failure }),
  /** The plugin broke: its background work or health check failed, or it said so. Once per activation; one that already stops goes where it was going. */
  Schema.Struct({ ...OfPlugin, type: Schema.Literal("runtime-failure"), message: Schema.String }),
  /** Once for each time the plugin waits longer than `limits.stallWarning`. */
  /** `missingServiceIds`: what it requires itself. `waitsFor`: what keeps it waiting in the end, which may be the provider of its provider. */
  Schema.Struct({ ...OfPlugin, type: Schema.Literal("plugin-stalled"), missingServiceIds: Schema.Array(Schema.String), waitsFor: Schema.Array(Blocker) }),
  /** A plugin has been active for `limits.stallWarning`, and has not added what its manifest says that it contributes: the name of the registry or the id may be another in its code. */
  Schema.Struct({ ...OfPlugin, type: Schema.Literal("contributions-missing"), contributions: Schema.Array(Schema.Struct({ registry: Schema.String, id: Schema.String })) }),
  /** A call gave up waiting for the leases, or the running build, of `plugin`. `target`: the plugin the call named, when another. */
  Schema.Struct({ ...OfPlugin, type: Schema.Literal("drain-timeout"), leases: Schema.Natural, target: Schema.optionalKey(PluginId), stop: StopLeft }),
  /** One for each stop that call left unfinished. */
  Schema.Struct({ ...OfPlugin, type: Schema.Literal("stop-parked"), leases: Schema.Natural, target: Schema.optionalKey(PluginId) }),
  /** `endsIntent`: the parked operation that will now not be completed. "sub-scope" and "unmount": a parent removes its child. */
  Schema.Struct({ ...OfPlugin, type: Schema.Literal("stop-resumed"), by: Schema.Literals(["operator", "cascade", "shutdown", "sub-scope", "unmount"]), endsIntent: Schema.optionalKey(Operation) }),
  /** An `abort`, or a call that ran out of time, took the stop back: the plugin runs on. `endsIntent` is absent for a dependent, whose stop was no operation of its own. */
  Schema.Struct({ ...OfPlugin, type: Schema.Literal("stop-aborted"), endsIntent: Schema.optionalKey(Operation) }),
  Schema.Struct({ ...OfPlugin, type: Schema.Literal("lease-revoked"), leases: Schema.Natural }),
  /** A caller's own limit passed. No `plugin` when the application provides the service. */
  Schema.Struct({ ...OfPlugin, plugin: Schema.optionalKey(PluginId), type: Schema.Literal("lease-timeout"), serviceId: Schema.String }),
  /** A listener under `emit` or an observer failed, or one of several under `parallel`. `event` is the id of its event. No `plugin` for a listener of the application. */
  Schema.Struct({ ...OfPlugin, plugin: Schema.optionalKey(PluginId), type: Schema.Literal("listener-failed"), event: Schema.String, listenerId: Schema.String, message: Schema.String }),
  /** A listener had `bound` calls in flight, and `emit` dropped the next. Once more with `ended` when it has room again, and `dropped` then counts them all. */
  Schema.Struct({ ...OfPlugin, plugin: Schema.optionalKey(PluginId), type: Schema.Literal("listener-overflow"), event: Schema.String, listenerId: Schema.String, bound: Schema.Natural, dropped: Schema.Natural, ended: Schema.optionalKey(Schema.Literal(true)) }),
  /** The capability policy did not give `plugin`, or without one the application, an optional service, or has taken back what was granted of any. Who asks in another way is told. */
  Schema.Struct({ ...OfPlugin, plugin: Schema.optionalKey(PluginId), type: Schema.Literal("resolution-refused"), serviceId: Schema.String, route: Route }),
  /** `plugin` may not mount the plugin that would have been `childId`. */
  Schema.Struct({ ...OfPlugin, type: Schema.Literal("child-refused"), childId: PluginId }),
  /** Something needs a dormant plugin: it starts, or waits for what it requires. */
  Schema.Struct({ ...OfPlugin, type: Schema.Literal("plugin-triggered"), trigger: LazyTrigger }),
  /** Nothing has needed the plugin for as long as its `idle` says: it is dormant again, without its code. */
  Schema.Struct({ ...OfPlugin, type: Schema.Literal("plugin-idled") }),
  /**
   * The event that woke the plugin did not reach it. "no-listener": it is active and does not listen to it. "activation-failed": it did
   * not start. "ended": it was removed, replaced or disabled first, or the host closed. "timeout": it was not active within `holdTimeout`.
   */
  Schema.Struct({ ...OfPlugin, type: Schema.Literal("held-event-dropped"), event: Schema.String, reason: Schema.Literals(["no-listener", "activation-failed", "ended", "timeout"]) }),
  /** A run has the state of the one before it, and comes up with that. */
  Schema.Struct({ ...OfPlugin, type: Schema.Literal("handoff-imported") }),
  /** The state of the last run is gone. With "HandoffImportFailed" the plugin has failed; else the next run, if there is one, starts without it. */
  Schema.Struct({ ...OfPlugin, type: Schema.Literal("handoff-lost"), tag: HandoffLoss }),
  /** A `reconcile` with `onFailure: "undo"` failed, and could not take these changes back: they stay until somebody deals with them. */
  Schema.Struct({ ...Common, type: Schema.Literal("reconcile-partial"), realm: Schema.String, scope: Schema.String, correlationId: Schema.String, notUndone: Schema.Array(Schema.Struct({ ...PluginId.fields, action: ListOperation })) }),
  /** From now on changes are refused: a record was not written in time, or lost. */
  Schema.Struct({ ...Common, type: Schema.Literal("audit-degraded"), message: Schema.String }),
  Schema.Struct({ ...Common, type: Schema.Literal("audit-acknowledged") }),
  /** The last event of a host. */
  Schema.Struct({ ...Common, type: Schema.Literal("closed") })
])
export type HostEvent = typeof HostEvent.Type
