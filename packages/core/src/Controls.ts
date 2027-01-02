// How a host was set up, readable from the host itself (references/core behaviour 24, BEH-BR-212).
import { Schema, type Effect } from "effect"
import { Mutation } from "./Snapshot.js"

const Limit = Schema.Union([Schema.DurationFromMillis, Schema.Literal("forever")])
/** `HostControls` without `closed`. Its encoded form is plain JSON, durations in milliseconds: what a report embeds. */
export const HostControlsData = Schema.Struct({
  hostId: Schema.String,
  /** The ports that were there when the host was made. */
  wired: Schema.Struct({ audit: Schema.Boolean, gate: Schema.Boolean, fingerprinter: Schema.Boolean, accessPolicy: Schema.Boolean, refusalList: Schema.Boolean, capabilityPolicy: Schema.Boolean, callLog: Schema.Boolean }),
  /**
   * The services with a mandatory interception, for the whole host, without `realm`, or for a realm. An installation can add to it: `PluginSnapshot.mandatoryServiceIds`.
   * `unprovided`: those that no base service and no installed plugin provides there now. An interception of one is not in force: its id may be misspelt.
   */
  mandatory: Schema.Array(Schema.Struct({ realm: Schema.optionalKey(Schema.String), serviceIds: Schema.Array(Schema.String), unprovided: Schema.Array(Schema.String) })),
  /**
   * What the call log has missed since the host was made. `failed`: `record` did not take the entry. `dropped`: there was no room, or the host closed.
   * `refused`: calls that did not give their result, or did not begin, for one of these reasons. `queue` is 0 without a log.
   */
  callLog: Schema.Struct({ failed: Schema.Natural, dropped: Schema.Natural, refused: Schema.Natural, onFailure: Schema.Literals(["drop", "refuse"]), queue: Schema.Natural }),
  attribution: Schema.Struct({ require: Schema.Boolean, requireReason: Schema.Array(Mutation) }),
  /** `BridgerOptions.timeouts` as they are, defaults applied. A plugin, a call and `shutdown` can have limits of their own. */
  timeouts: Schema.Struct({
    build: Schema.DurationFromMillis, close: Limit, drain: Limit, shutdown: Schema.DurationFromMillis, gate: Limit, audit: Schema.DurationFromMillis,
    handoff: Schema.DurationFromMillis, fingerprint: Schema.DurationFromMillis, capability: Schema.DurationFromMillis, callLog: Schema.DurationFromMillis
  }),
  /** `BridgerOptions.limits`, the same. */
  limits: Schema.Struct({
    concurrency: Schema.Union([Schema.Natural, Schema.Literal("unbounded")]), listenerConcurrency: Schema.Natural, emitDepthCap: Schema.Natural, eventBuffer: Schema.Natural, staleFailureLimit: Schema.Natural,
    stallWarning: Schema.Union([Schema.DurationFromMillis, Schema.Literal("never")])
  }),
  /** Whether a definition without a `meta.digest` is refused. */
  requireDigest: Schema.Boolean,
  /** The services that every realm shares unless it isolates them: all, or only those that `BridgerOptions.shared` lists. */
  shared: Schema.Union([Schema.Literal("anything"), Schema.Array(Schema.String)]),
  /** Whether the application supplied an `IdGenerator`. */
  idGenerator: Schema.Literals(["default", "provided"]),
  /**
   * The highest number the sink has taken and the highest given out, now. Only with an audit sink. A store whose last
   * record of this host is below `lastWritten` has lost some.
   */
  auditPosition: Schema.optionalKey(Schema.Struct({ lastWritten: Schema.Natural, lastNumbered: Schema.Natural }))
})
export type HostControlsData = typeof HostControlsData.Encoded

/** How the audit trail ended, which no snapshot shows. `lastWritten` below `lastNumbered`: the sink never took the last record. */
export type CloseTail =
  | { readonly state: "unwired" }
  | { readonly state: "recording" | "degraded"; readonly lastNumbered: number; readonly lastWritten: number }

export type HostControls = typeof HostControlsData.Type & {
  /**
   * Resolves once the host has closed, its base layer is released and the audit sink has taken what was left, or not in time. A fiber that the close waits for, such as a build
   * or a finalizer, waits for ever when it awaits this.
   */
  readonly closed: Effect.Effect<CloseTail>
}
