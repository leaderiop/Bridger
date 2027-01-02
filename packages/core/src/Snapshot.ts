// What a host shows of itself (references/core behaviours 04 and 13): identifiers, states and messages, never a value, a
// key or a cause. Everything here is a Schema, so that a tool can decode what another process printed.
import { Option, Schema, Tuple } from "effect"
import { wellFormed } from "./internal/wellFormed.js"
import { LazyTrigger, MethodSchemas, PluginManifest } from "./internal/manifest.js"

const Strings = Schema.Array(Schema.String)
const Id = { id: Schema.String, realm: Schema.String }

/** The realm of the application's own services, and of whatever names no other. */
export const DEFAULT = "default"
/** Names a plugin, everywhere. Compares by value with `Equal`. */
export const PluginId = Schema.Struct(Id)
export type PluginId = typeof PluginId.Type
const Principal = Schema.Struct({ ...Id, version: Schema.optionalKey(Schema.String), digest: Schema.optionalKey(Schema.String), revision: Schema.Natural })
export type PrincipalRef = typeof Principal.Type
/** On whose behalf something was done: a plugin, as it was installed then. `revision` is that of the snapshot which first showed this run of it `starting`. */
export const PrincipalRef = Object.assign(Principal, {
  /** As one text, for whoever sends it to another host: "p1;" and the fields, each percent-encoded. */
  encode: ({ digest = "", id, realm, revision, version = "" }: PrincipalRef): string => ["p1", ...[id, realm, version, digest, String(revision)].map((x) => encodeURIComponent(wellFormed(x)))].join(";"),
  /** Only what `encode` gives; it proves nothing about who sent it. */
  decode: (encoded: string): Option.Option<PrincipalRef> => {
    try {
      const [, id = "", realm = "", version, digest, revision] = encoded.split(";").map(decodeURIComponent)
      const ref = { id, realm, ...(version && { version }), ...(digest && { digest }), revision: Number(revision) }
      return id !== "" && realm !== "" && Number.isSafeInteger(ref.revision) && ref.revision >= 0 && PrincipalRef.encode(ref) === encoded ? Option.some(ref) : Option.none()
    } catch {
      return Option.none()
    }
  }
})
/** An id, or whatever has one, such as the definition. Without a `realm` it means the plugin of that id in the realm that is asked: "default" for the host, its own for a `RealmHandle`. */
export type PluginRef = string | { readonly id: string; readonly realm?: string }

export const PluginState = Schema.Literals(["dormant", "waiting", "starting", "active", "stopping", "failed", "disabled"])
export type PluginState = typeof PluginState.Type

/** A plugin and the activation that was captured, or a service of the application. */
export const ProviderId = Schema.Union([Schema.Struct({ ...Id, activation: Schema.Natural }), Schema.Literal("base")])
export type ProviderId = typeof ProviderId.Type

/**
 * What becomes of the records of changes. "unwired": there is no audit sink, and never will be. "degraded": records may be
 * missing, and every change is refused until `Host.audit.acknowledge`. "recording": nothing is missing that was not acknowledged.
 */
const trail = <const Counts extends Schema.Struct.Fields>(counts: Counts) =>
  Schema.Union([Schema.Struct({ state: Schema.Literal("unwired") }), Schema.Struct({ state: Schema.Literals(["recording", "degraded"]), ...counts })])

/** One per finalizer that failed, in the order they ran. */
export const Causes = Schema.Array(Schema.Struct({
  message: Schema.String,
  /** The resource that was not released, when it was acquired with `Plugin.Runtime.acquire`. */
  label: Schema.optionalKey(Schema.String)
}))
/** What a plugin has acquired with `Plugin.Runtime.acquire` and not released. What it acquires in any other way is not known here. */
export const Resource = Schema.Struct({
  label: Schema.String,
  /** Its release cannot take back what acquiring it has done. */
  irreversible: Schema.optionalKey(Schema.Literal(true)),
  /** "release-failed": the latest attempt to release it has failed. "held" also while a release is still running after the limit. */
  state: Schema.Literals(["held", "release-failed"])
})
export type Resource = typeof Resource.Type
/** The plugin does not run, and holds nothing. */
const PluginFailure = Schema.Struct({
  /** "load": the code of a lazy plugin did not come, or is not what its manifest says. "build": the plugin's own code. "activation": the host could not set it up. "runtime": it broke while it ran. */
  phase: Schema.Literals(["load", "build", "activation", "runtime"]),
  /** What went wrong, for programs; `message` is for people and its text may change. */
  code: Schema.Literals(["LoadFailed", "InvalidDefinition", "ManifestMismatch", "BuildFailed", "BuildTimeout", "UndeclaredAccess", "ConfigInvalid", "KeyMismatch", "IncompatibleContract", "InterceptionFailed", "ResolutionRefused", "NotProvided", "HandoffFailed", "RuntimeFailed"]),
  message: Schema.String
})
export type PluginFailure = typeof PluginFailure.Type
/** It could not be closed, and may still hold something. */
const CleanupFailure = Schema.Struct({ phase: Schema.Literal("cleanup"), code: Schema.Literal("CleanupFailed"), message: Schema.String, causes: Causes })
export type CleanupFailure = typeof CleanupFailure.Type
export const Failure = Schema.Union([PluginFailure, CleanupFailure])
export type Failure = typeof Failure.Type

/** A plugin that does not run, and why, as far as that is its own. */
const Halted = [
  Schema.Struct({ ...Id, state: Schema.Literals(["dormant", "starting", "stopping", "disabled"]) }),
  Schema.Struct({ ...Id, state: Schema.Literal("failed"), failure: Failure })
] as const
/** A service that is not there, and the plugin that would provide it. Without one, none is installed that would. */
export const Blocker = Schema.Struct({
  serviceId: Schema.String,
  /** "waiting" only for a child whose parent has to come back first: any other that waits has blockers of its own. */
  provider: Schema.optionalKey(Schema.Union([...Halted, Schema.Struct({ ...Id, state: Schema.Literal("waiting") })]))
})
export type Blocker = typeof Blocker.Type
/** A plugin that is not active. `waitsFor` leads through every provider that waits itself, to what somebody has to deal with. */
export const InactivePlugin = Schema.Union([...Halted, Schema.Struct({ ...Id, state: Schema.Literal("waiting"), waitsFor: Schema.Array(Blocker) })])
export type InactivePlugin = typeof InactivePlugin.Type

const Declared = { requires: Strings, optional: Strings, provides: Strings }
const Common = {
  ...Id,
  /** Of a child: the plugin that mounted it, and with whose activation it goes. */
  parentId: Schema.optionalKey(PluginId),
  /** The name of the list whose `reconcile` installed it: only a list of that name in its realm changes or removes it. */
  scope: Schema.optionalKey(Schema.String),
  /** The service ids of the definition: who needs what, and who would provide it, whatever the state. */
  ...Declared,
  /** Whether it may mount others. */
  allowChildren: Schema.Boolean,
  /** The services whose use by it, and by all that it mounts, its installation or that of a parent puts something around. */
  mandatoryServiceIds: Strings,
  /** Of a plugin that was installed by its manifest: whether its code is there now. */
  lazy: Schema.optionalKey(Schema.Struct({ loaded: Schema.Boolean })),
  meta: Schema.optionalKey(Schema.Struct({ version: Schema.optionalKey(Schema.String), digest: Schema.optionalKey(Schema.String), description: Schema.optionalKey(Schema.String) }))
}
const Running = { activation: Schema.Natural, providerIds: Schema.Array(ProviderId) }

/** What a lease is on. The host itself holds a `listener` (by its event) while it runs, and a `plugin` while it checks its health; no caller gets an error about those. */
export const Leased = Schema.Struct({ kind: Schema.Literals(["service", "contribution", "generation", "listener", "plugin"]), id: Schema.String })
export type Leased = typeof Leased.Type
/** Who keeps a plugin from closing: `leases` of one kind. `by`: the plugin whose code holds them; absent for the application. */
export const Holder = Schema.Struct({ of: Leased, by: Schema.optionalKey(PluginId), leases: Schema.Natural })
export type Holder = typeof Holder.Type

/** The operations that stop a plugin which runs. */
export const Operation = Schema.Literals(["remove", "replace", "restart", "reconfigure", "disable"])
export type Operation = typeof Operation.Type
/**
 * Where a call that ran out of time has left the stop it had begun. "undone": taken back; the plugin goes on in the same activation, as if
 * nobody had asked. "parked": the plugin is still "stopping" and refuses new callers until another call, or the stop of its provider or
 * parent, takes that up. `because`: "asked", the call said so; else why it could not be undone, in the words of `PluginHandle.abort`:
 * "provider-stopping" and "remove" (its provider, or its parent, stops, and it with that). "still-in-use": its callers were interrupted
 * (`onDrainTimeout: "revoke"`), and one of them has not ended.
 */
export const StopLeft = Schema.Union([
  Schema.Struct({ state: Schema.Literal("undone") }),
  Schema.Struct({ state: Schema.Literal("parked"), because: Schema.Literals(["asked", "provider-stopping", "remove", "still-in-use"]) })
])
export type StopLeft = typeof StopLeft.Type
/** Everything a caller can ask the host to change. */
export const Mutation = Schema.Literals([...Operation.literals, "install", "retry", "enable", "abort", "retryCleanup", "acknowledgeAuditDegraded", "defineRealm", "retireRealm", "reconcile", "shutdown"])
export type Mutation = typeof Mutation.Type
/** What a `reconcile` does to a plugin. */
export const ListOperation = Schema.Literals(["install", "replace", "reconfigure", "enable", "disable", "remove", "retry"])
export type ListOperation = typeof ListOperation.Type
/** Why an activation is being stopped: an operation, a provider that leaves, a failure of its own, that nothing has needed it for long, or the end of the host. */
export const StopReason = Schema.Literals([...Operation.literals, "dependency-loss", "runtime-failure", "idle", "refused-digest", "shutdown"])
export type StopReason = typeof StopReason.Type
/** Where the plugin goes once it has stopped, as things are now. */
export const StopNext = Schema.Literals(["dormant", "waiting", "starting", "failed", "disabled", "gone"])
export type StopNext = typeof StopNext.Type

/** "unknown": no check is declared, or none has ended yet. "degraded": the latest failed, but not yet `failureThreshold` in a row. */
export const Health = Schema.Literals(["healthy", "degraded", "unknown"])
export type Health = typeof Health.Type

/** Each state carries only the fields that mean something in it. */
export const PluginSnapshot = Schema.Union([
  /** Its code is not loaded. It holds the services that it would provide, and `Host.wake` with any of `triggers` starts it. */
  Schema.Struct({ ...Common, state: Schema.Literal("dormant"), triggers: Schema.Array(LazyTrigger) }),
  Schema.Struct({ ...Common, state: Schema.Literal("waiting"), missingServiceIds: Strings,
    /** Its builds keep failing while its providers come and go; see `limits.staleFailureLimit`. */
    flapping: Schema.optionalKey(Schema.Struct({ discardedFailures: Schema.Natural }))
  }),
  Schema.Struct({ ...Common, state: Schema.Literal("starting"), ...Running,
    /** Its build has begun, and still waits for its code. */
    phase: Schema.Literals(["queued", "loading", "building", "clearing"])
  }),
  Schema.Struct({ ...Common, state: Schema.Literal("active"), ...Running, health: Health }),
  Schema.Struct({ ...Common, state: Schema.Literal("stopping"), reason: StopReason, next: StopNext,
    /** A call ran out of time: the plugin stays like this until the call is repeated, a provider of it is removed or the host closes. */
    parked: Schema.Boolean
  }),
  Schema.Struct({ ...Common, state: Schema.Literal("failed"), failure: Failure, missingServiceIds: Strings }),
  /** `reason`: the refusal list has kept it from starting. Without, a call turned it off. */
  Schema.Struct({ ...Common, state: Schema.Literal("disabled"), reason: Schema.optionalKey(Schema.Literal("refused-digest")) })
])
export type PluginSnapshot = typeof PluginSnapshot.Type
/** It is on its way to another state. A parked stop waits for a call, and a cleanup that runs again shows as `failed`. */
export const isMoving = (x: PluginSnapshot) => x.state === "starting" || (x.state === "stopping" && !x.parked)

export const HostSnapshot = Schema.Struct({
  hostId: Schema.String,
  /** Increases on every change to any field; two snapshots of one host with one revision are equal (BEH-BR-029). */
  revision: Schema.Natural,
  /** In registration order. */
  plugins: Schema.Array(PluginSnapshot),
  /** The services a plugin of the "default" realm can use now, sorted. */
  availableServiceIds: Strings,
  /** In the order of their definition, "default" first. */
  realms: Schema.Array(Schema.Struct({
    id: Schema.String,
    /** "retiring": `retire` has begun to take it apart, and it takes nothing new. When a plugin of it could not be removed it stays so until `retire` is called again. */
    state: Schema.Literals(["open", "retiring"]),
    /** Those that only its own plugins provide to it. */
    isolatedServiceIds: Strings,
    /** Those that a plugin in it can use now. */
    availableServiceIds: Strings
  })),
  /** `dropped`: the records lost, ever, because too many waited for the sink; an acknowledgement does not bring them back. */
  audit: trail({ dropped: Schema.Natural })
})
export type HostSnapshot = typeof HostSnapshot.Type
/** One realm of that: what a page for one tenant needs, and nothing of the others. */
export const RealmSnapshot = Schema.Struct({ ...HostSnapshot.fields.realms.value.fields, revision: Schema.Natural, plugins: Schema.Array(PluginSnapshot) })
export type RealmSnapshot = typeof RealmSnapshot.Type
/** Nothing when the host has no such realm. */
export const snapshotOfRealm = ({ plugins, realms, revision }: HostSnapshot, id: string): RealmSnapshot | undefined => {
  const realm = realms.find((x) => x.id === id)
  return realm && { ...realm, revision, plugins: plugins.filter((x) => x.realm === id) }
}

/** How the host closed. One plugin can be in more than one list: its callers had to be interrupted, and then it stopped. */
export const CloseReport = Schema.Struct({
  /** Stopped, and everything they held is closed. Plugins that held nothing are not listed. */
  stopped: Schema.Array(PluginId),
  failed: Schema.Array(Schema.Struct({
    ...Id,
    /** "cleanup": closing it failed or took too long, now or before, and something may have leaked. "drain": it was still in use after the host's `timeouts.drain`. */
    cause: Schema.Literals(["cleanup", "drain"]),
    message: Schema.String
  })),
  /** Those whose callers the host interrupted when the time was up. */
  forced: Schema.Array(PluginId),
  durationMs: Schema.Natural,
  /** As far as was known when this was made. `lastWritten`: the last record the sink had taken by then; that of the close itself comes later (`HostControls.closed`). */
  audit: trail({ lastWritten: Schema.Natural })
})
export type CloseReport = typeof CloseReport.Type

/** What a contract says of its service, as plain data. */
export const ContractDescriptor = Schema.Struct({
  serviceId: Schema.String,
  /** The part of `serviceId` before "@". */
  name: Schema.String,
  version: Schema.String,
  /** Sorted, as the lists below are by method. */
  methods: Schema.Array(Schema.String),
  /** Of the methods that declare one, for whoever serves the contract to another host. */
  timeouts: Schema.Array(Schema.Struct({ method: Schema.String, millis: Schema.Finite })),
  /** A method that is missing here is not compared. */
  schemas: Schema.Array(MethodSchemas),
  /** The version of the copy that `schemas` are from: above `version` for what `Contract.at` gives. */
  schemaVersion: Schema.String,
  /** It must not be served to another host, nor provided from one. */
  local: Schema.Boolean,
  /** Of `Contract.proposal` alone: its `participants`. */
  proposal: Schema.optionalKey(Schema.Literals(["closed", "open"])),
  /** Of an extension point alone: the versions that a plugin which adds to it may have been built with. */
  accepts: Schema.optionalKey(Schema.String),
  /** Of the extension point of a service: who extends a method answers for it, so its schemas have to be the same on both sides. */
  exact: Schema.optionalKey(Schema.Literal(true))
})
export type ContractDescriptor = typeof ContractDescriptor.Type

/** Where the configuration of a plugin comes from: a call gave it, the source has it, or its definition takes none. "unknown": it takes one only if its code says so, which is not loaded, and its manifest names none. */
export const ConfigOrigin = Schema.Literals(["caller", "source", "none", "unknown"])
export type ConfigOrigin = typeof ConfigOrigin.Type

/** One plugin's own view: its entry in the snapshot, so also why it does not run, and what it holds now. */
export const PluginInspection = PluginSnapshot.mapMembers(Tuple.map(Schema.fieldsAssign({
  /** Of the snapshot this describes: compare it to know whether two reads show one moment. */
  revision: Schema.Natural,
  /** Calls and scopes that hold one of its services now. */
  leases: Schema.Natural,
  /** Who has them: whoever a stop would wait for. */
  holders: Schema.Array(Holder),
  /** As in the snapshot, and false in every other state. */
  parked: Schema.Boolean,
  /** The work it started with `Plugin.Runtime.background`, and that of `start` until it is over. `running` is false between two restarts and once it has ended. */
  background: Schema.Array(Schema.Struct({ name: Schema.String, policy: Schema.Literals(["fail-plugin", "restart", "ignore"]), restarts: Schema.Natural, running: Schema.Boolean })),
  /** What it does while services of `optional` are there; `running` is false while one of `keys` is missing. */
  whenAvailable: Schema.Array(Schema.Struct({ name: Schema.String, keys: Schema.Array(Schema.String), running: Schema.Boolean })),
  /** What wraps the services that it requires or lists as optional, the innermost first, and where each was given: with the host, with its realm, its own installation or that of a parent; "mandatory" for those that nothing can leave away. */
  interceptions: Schema.Array(Schema.Struct({ key: Schema.String, source: Schema.Literals(["host", "realm", "install", "inherited", "mandatory"]), id: Schema.optionalKey(Schema.String) })),
  /** Whether `reconfigure` or `install` gave it a configuration of its own, "caller", or it has that of the source. Never the value. */
  configFrom: ConfigOrigin,
  /** What it has mounted with `Plugin.Runtime.mount` and is still installed. */
  children: Schema.Array(PluginId),
  /** What it listens to on the event bus. `dropped`: the calls it had no room for, ever. */
  listeners: Schema.Array(Schema.Struct({ event: Schema.String, id: Schema.String, priority: Schema.Finite, dropped: Schema.Natural })),
  /** What it has added to registries of the application, by the name of each, while it is there or being removed. */
  /** `policed`: whether its registry was made with an `AccessPolicy`. */
  contributions: Schema.Array(Schema.Struct({ registry: Schema.String, id: Schema.String, policed: Schema.Boolean })),
  /** What it has acquired with `Plugin.Runtime.acquire` and not released, in that order; also what a failed cleanup has left. None does not mean that it holds nothing. */
  resources: Schema.Array(Resource),
  /** The names of the registries that it has made itself, for others to add to. One that the application has made is in none. */
  registries: Schema.Array(Schema.String),
  /** Of its keys that have a version. `bound`: the version it got, while it runs. */
  contracts: Schema.Struct({
    requires: Schema.Array(Schema.Struct({ serviceId: Schema.String, range: Schema.String, bound: Schema.optionalKey(Schema.String) })),
    provides: Schema.Array(ContractDescriptor)
  }),
  /** The object that its definition has, whatever the state. */
  manifest: Schema.optionalKey(PluginManifest),
  /** The operation in flight on it, also while parked. `requestedRecordId` is the record of its request, when a sink is wired: what ends or resumes it later names that one. `cold`: whether its call wants a start without the state of the last run; another call shares the operation only if it says the same. */
  pending: Schema.optionalKey(Schema.Struct({ operation: Operation, cold: Schema.Boolean, correlationId: Schema.String, requestedRecordId: Schema.optionalKey(Schema.String) })),
  /** How long its latest finished build took, successful or not. */
  lastBuildMs: Schema.optionalKey(Schema.Natural)
})))
export type PluginInspection = typeof PluginInspection.Type
