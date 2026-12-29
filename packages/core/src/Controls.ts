// How a host was set up, readable from the host itself (references/core behaviour 24, BEH-BR-212).
import { Schema, type Effect } from "effect"
import { Mutation } from "./Snapshot.js"

/** `HostControls` without `closed`. Its encoded form is plain JSON, durations in milliseconds: what a report embeds. */
export const HostControlsData = Schema.Struct({
  hostId: Schema.String,
  /** The ports that were there when the host was made. */
  wired: Schema.Struct({ audit: Schema.Boolean, gate: Schema.Boolean, fingerprinter: Schema.Boolean, accessPolicy: Schema.Boolean, refusalList: Schema.Boolean }),
  /** What is mandatory for every service of the host, without `realm`, and for the services of a realm. An installation can add to it: `PluginSnapshot.mandatoryServiceIds`. */
  mandatory: Schema.Array(Schema.Struct({ realm: Schema.optionalKey(Schema.String), serviceIds: Schema.Array(Schema.String) })),
  attribution: Schema.Struct({ require: Schema.Boolean, requireReason: Schema.Array(Mutation) }),
  auditTimeout: Schema.DurationFromMillis,
  fingerprintTimeout: Schema.DurationFromMillis,
  gateTimeout: Schema.Union([Schema.DurationFromMillis, Schema.Literal("forever")]),
  /** The effective limit of one build, defaults applied. */
  buildTimeout: Schema.DurationFromMillis,
  staleFailureLimit: Schema.Natural,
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
