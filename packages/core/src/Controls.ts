// How a host was set up, readable from the host itself (references/core behaviour 24, BEH-BR-212).
import { Schema, type Effect } from "effect"

/** `HostControls` without `closed`. Its encoded form is plain JSON, durations in milliseconds: what a report embeds. */
export const HostControlsData = Schema.Struct({
  hostId: Schema.String,
  /** The effective limit of one build, defaults applied. */
  buildTimeout: Schema.DurationFromMillis,
  staleFailureLimit: Schema.Number,
  /** Whether the application supplied an `IdGenerator`. */
  idGenerator: Schema.Literals(["default", "provided"])
})
export type HostControlsData = typeof HostControlsData.Encoded

/** The audit facts that arise after the last snapshot. Without an audit sink: false, 0 and 0. */
export interface CloseTail {
  readonly auditDegraded: boolean
  readonly lastNumbered: number
  readonly lastWritten: number
}

/** The wiring of the audit, gate and policy ports and their limits arrive with those ports. */
export type HostControls = typeof HostControlsData.Type & {
  /**
   * Resolves once the host has closed and its base layer is released. A fiber that the close waits for, such as a build
   * or a finalizer, waits for ever when it awaits this.
   */
  readonly closed: Effect.Effect<CloseTail>
}
