// What a host shows of itself (references/core behaviours 04 and 13): identifiers, states and messages, never a value, a
// key or a cause. Everything here is a Schema, so that a tool can decode what another process printed.
import { Schema } from "effect"

const Strings = Schema.Array(Schema.String)
const Id = { id: Schema.String, realm: Schema.String }

/** Names a plugin, everywhere. Compares by value with `Equal`. */
export const PluginId = Schema.Struct(Id)
export type PluginId = typeof PluginId.Type
/** A bare string means the plugin of that id in the "default" realm. */
export type PluginRef = string | PluginId

export const PluginState = Schema.Literals(["waiting", "starting", "active", "stopping", "failed", "disabled"])
export type PluginState = typeof PluginState.Type

/** A plugin and the activation that was captured, or a service of the application. */
export const ProviderId = Schema.Union([Schema.Struct({ ...Id, activation: Schema.Number }), Schema.Literal("base")])
export type ProviderId = typeof ProviderId.Type

/** One per finalizer that failed, in the order they ran. */
export const Causes = Schema.Array(Schema.Struct({ message: Schema.String }))
export const FailureFields = {
  /** "build": the plugin's own code. "activation": the host could not set it up. "cleanup": closing it failed, and something may have leaked. */
  phase: Schema.Literals(["build", "activation", "cleanup"]),
  /** What went wrong, for programs; `message` is for people and its text may change. */
  code: Schema.Literals(["BuildFailed", "BuildTimeout", "UndeclaredAccess", "ConfigInvalid", "KeyMismatch", "NotProvided", "CleanupFailed"]),
  message: Schema.String,
  /** Exactly when `phase` is "cleanup". */
  causes: Schema.optionalKey(Causes)
}
export const Failure = Schema.Struct(FailureFields)
export type Failure = typeof Failure.Type

const Declared = { requires: Strings, optional: Strings, provides: Strings }
const Common = {
  ...Id,
  /** The service ids of the definition: who needs what, and who would provide it, whatever the state. */
  ...Declared,
  meta: Schema.optionalKey(Schema.Struct({ version: Schema.optionalKey(Schema.String), digest: Schema.optionalKey(Schema.String), description: Schema.optionalKey(Schema.String) }))
}
const Running = { activation: Schema.Number, providerIds: Schema.Array(ProviderId) }

/** The operations that stop a plugin which runs. */
export const Operation = Schema.Literals(["remove", "replace", "restart", "reconfigure", "disable"])
export type Operation = typeof Operation.Type
/** Why an activation is being stopped: an operation, a provider that leaves, or the end of the host. */
export const StopReason = Schema.Literals([...Operation.literals, "dependency-loss", "shutdown"])
export type StopReason = typeof StopReason.Type
/** Where the plugin goes once it has stopped, as things are now. */
export const StopNext = Schema.Literals(["waiting", "starting", "disabled", "gone"])
export type StopNext = typeof StopNext.Type

/** Each state carries only the fields that mean something in it. */
export const PluginSnapshot = Schema.Union([
  Schema.Struct({ ...Common, state: Schema.Literal("waiting"), missingServiceIds: Strings,
    /** Its builds keep failing while its providers come and go; see `staleFailureLimit`. */
    flapping: Schema.optionalKey(Schema.Struct({ discardedFailures: Schema.Number }))
  }),
  Schema.Struct({ ...Common, state: Schema.Literal("starting"), ...Running }),
  Schema.Struct({ ...Common, state: Schema.Literal("active"), ...Running }),
  Schema.Struct({ ...Common, state: Schema.Literal("stopping"), reason: StopReason, next: StopNext,
    /** A call ran out of time: the plugin stays like this until the call is repeated, a provider of it is removed or the host closes. */
    parked: Schema.Boolean
  }),
  Schema.Struct({ ...Common, state: Schema.Literal("failed"), failure: Failure, missingServiceIds: Strings }),
  Schema.Struct({ ...Common, state: Schema.Literal("disabled") })
])
export type PluginSnapshot = typeof PluginSnapshot.Type

export const HostSnapshot = Schema.Struct({
  hostId: Schema.String,
  /** Increases on every change to any field; two snapshots of one host with one revision are equal (BEH-BR-029). */
  revision: Schema.Number,
  /** In registration order. */
  plugins: Schema.Array(PluginSnapshot),
  /** The services a plugin can use now, sorted. */
  availableServiceIds: Strings
})
export type HostSnapshot = typeof HostSnapshot.Type

/** One plugin's own view; the counts of what it holds arrive with the behaviours that create them. */
export const PluginInspection = Schema.Struct({
  ...Id,
  /** Of the snapshot this describes: compare it to know whether two reads show one moment. */
  revision: Schema.Number,
  state: PluginState,
  ...Declared,
  /** Calls and scopes that hold one of its services now. */
  leases: Schema.Number,
  parked: Schema.Boolean,
  /** The operation in flight on it, also while parked. */
  pending: Schema.optionalKey(Schema.Struct({ operation: Operation })),
  /** How long its latest finished build took, successful or not. */
  lastBuildMs: Schema.optionalKey(Schema.Number)
})
export type PluginInspection = typeof PluginInspection.Type
