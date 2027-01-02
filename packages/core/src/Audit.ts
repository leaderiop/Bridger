// The record of every change and the port that takes it (references/core behaviours 23 and 24).
import { Context, Schema, type Effect } from "effect"
import { AnnotationEntry } from "./Annotations.js"
import { LazyTrigger } from "./internal/manifest.js"
import { Causes, ConfigOrigin, Mutation, PluginId, PluginState, PrincipalRef, Resource } from "./Snapshot.js"

const Text = Schema.optionalKey(Schema.String)
const ActorRef = Schema.Struct({ id: Schema.String, kind: Schema.Literals(["user", "service", "system"]), display: Text })
const Version = { version: Text, digest: Text }
/** A plugin at one moment; `revision` is that of the host's snapshot. */
const Described = Schema.Struct({ state: PluginState, ...Version, revision: Schema.Natural })

/** What the host does as a consequence, not because a call asked for that very thing. */
export const SystemTransition = Schema.Literals(["system-start", "system-stop", "runtime-failure", "lease-revoked", "health-degraded", "intent-ended", "unmount-requested", "leak-acknowledged", "lazy-triggered", "lazy-idle", "start-refused", "handoff"])
export type SystemTransition = typeof SystemTransition.Type

/** Which fields of the configuration a change concerns, as "db.pool.max", and what a `ConfigFingerprinter` gave for some of them. Never a value. */
export const ConfigChange = Schema.Struct({
  paths: Schema.Array(Schema.String),
  /** In the order of `paths`. */
  fingerprints: Schema.optionalKey(Schema.Array(Schema.Struct({ path: Schema.String, fingerprint: Schema.String })))
})
export type ConfigChange = typeof ConfigChange.Type
/**
 * Where it came from before a `replace` or a `reconfigure`, and where it comes from with it. What a call had given is dropped
 * either way: "caller" twice is another value, unless `configChange` names no field.
 */
export const ConfigMove = Schema.Struct({ before: ConfigOrigin, after: ConfigOrigin })
export type ConfigMove = typeof ConfigMove.Type
/** Whose plugins a `reconcile` speaks for: those that lists of this scope have installed in this realm. */
export const ListScope = Schema.Struct({ realm: Schema.String, scope: Schema.String })
export type ListScope = typeof ListScope.Type
/**
 * One fact about one change. A call writes "requested" before it changes anything and exactly one of "completed", "failed",
 * "superseded" and "joined" after; one that the gate refused writes "rejected" and nothing else. What follows is "system". A field that does not apply is absent.
 *
 * Order is `auditSeq` alone: `timestamp` is what the clock said, and a clock can step back or be wrong. Keeping its
 * accuracy, like storing, retaining, protecting and reviewing the records, is the application's part.
 */
export const AuditRecord = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  recordId: Schema.String,
  hostId: Schema.String,
  /** 1, 2, 3, ... for each host, without a gap. */
  auditSeq: Schema.Natural,
  /** ISO 8601, UTC: when it happened, not when it was written. */
  timestamp: Schema.String,
  /** As the caller named itself: the host does not authenticate. */
  actor: ActorRef,
  reason: Text,
  /** Of "joined": that of the call it joined. */
  correlationId: Schema.String,
  /** The `recordId` this follows from. Of "superseded": the request that took over. Of "joined": this call's own `correlationId`. */
  causationId: Text,
  operation: Schema.Union([Mutation, SystemTransition]),
  /** Absent when the change concerns the whole host. */
  target: Schema.optionalKey(PluginId),
  phase: Schema.Literals(["requested", "rejected", "completed", "failed", "superseded", "joined", "system"]),
  /** The call succeeded and changed nothing. */
  noop: Schema.optionalKey(Schema.Literal(true)),
  /** Absent when the plugin was not installed. */
  before: Schema.optionalKey(Described),
  after: Schema.optionalKey(Described),
  /** Of a call that brings a configuration, or drops one that an earlier call had given. */
  configChange: Schema.optionalKey(ConfigChange),
  /** Of every `replace` and `reconfigure`, and of the call that carries on a parked one. */
  configFrom: Schema.optionalKey(ConfigMove),
  /** Of a call with `cold: true`. Of "handoff": such a call is why the state of the plugin was not handed on, so it is no loss. */
  cold: Schema.optionalKey(Schema.Literal(true)),
  /** Of every `reconcile`; its changes follow from it by `causationId`. */
  list: Schema.optionalKey(ListScope),
  /** Of a call: its labels whose key declares "audit", by id. */
  annotations: Schema.optionalKey(Schema.Array(AnnotationEntry)),
  /** The ids of those left out: they have no JSON form, hold a `Redacted`, or found no room among 16 labels and 4096 bytes. */
  annotationsOmitted: Schema.optionalKey(Schema.Array(Schema.String)),
  /** On "requested" and "rejected" for a plugin: what the call would install, or acts on. Empty when that declares neither. */
  definition: Schema.optionalKey(Schema.Struct(Version)),
  error: Schema.optionalKey(Schema.Struct({
    _tag: Schema.String,
    message: Schema.String,
    /** Of "OperationRejected", always: whose words `message` are. A gate can write what the host would. */
    refusedBy: Schema.optionalKey(Schema.Literals(["gate", "host", "refusal-list"])),
    /** Of "leak-acknowledged": why the cleanup failed, one for each finalizer. */
    causes: Schema.optionalKey(Causes),
    /** Of "leak-acknowledged": what the plugin had acquired with `Plugin.Runtime.acquire` and had not released. Absent when that is nothing. */
    resources: Schema.optionalKey(Schema.Array(Resource))
  })),
  /** Of `acknowledgeAuditDegraded`: how many records were lost to a full queue since the previous one. */
  droppedSinceAck: Schema.optionalKey(Schema.Natural),
  /** Of "intent-ended": the request, parked until now, that will not be carried out. */
  endsIntentOf: Text,
  /** Of the outcome of a `reconcile`: how many changes it asked for that have records of their own. Those have its request as `causationId`. */
  children: Schema.optionalKey(Schema.Natural),
  /** The request that this one takes back: the fallback of a `replace` that failed. */
  undoes: Text,
  /** The request, parked until then, that this call carried on. */
  resumes: Text,
  /** Of "unmount-requested": for whom the parent removes its child. */
  requestedBy: Schema.optionalKey(Schema.Struct({ actor: ActorRef, reason: Text })),
  /** The plugin on whose behalf the code ran that made the call, or that woke the plugin of a "lazy-triggered". The host says so; it is no actor. */
  onBehalfOf: Schema.optionalKey(PrincipalRef),
  /** Of "lazy-triggered": what started the plugin. */
  trigger: Schema.optionalKey(LazyTrigger),
  /** How many records had been lost to a full queue when this one got its number. */
  auditDropped: Schema.Natural,
  /** Half a surrogate pair somewhere in this record was replaced with U+FFFD. */
  sanitized: Schema.optionalKey(Schema.Literal(true))
})
export type AuditRecord = typeof AuditRecord.Type

/** `permanent`: this record can never be stored, whatever happens. The host then hands over a stub with its number. Not for an outage. */
export class AuditWriteFailed extends Schema.TaggedError<AuditWriteFailed>()("AuditWriteFailed", { message: Schema.String, permanent: Schema.optionalKey(Schema.Boolean) }) {}

/**
 * Takes the records of a host, one at a time and in order. Optional: without it nothing is recorded, and
 * `HostSnapshot.audit` says so. With it no change is made whose request could not be written.
 *
 * Success means that the sink answers for the record from now on: the host keeps no copy. Storing, retaining, protecting,
 * exporting and reviewing records is the application's part. A failed or late write is repeated with the same record, so a
 * sink must accept again what it already has, by `recordId`, without storing it twice; a different record under a known
 * `recordId` it must keep as well, or refuse. It must not call operations of the host that change something: they would
 * wait for the very write they are part of.
 */
export class AuditSink extends Context.Service<AuditSink, { readonly record: (record: AuditRecord) => Effect.Effect<void, AuditWriteFailed> }>()("@bridger/core/AuditSink") {}

/**
 * Finds what a store lost, doubled or put in another order, for each host among the records. Not evidence against
 * tampering: records that were altered, renumbered or removed from the end pass.
 */
export const verifyAuditSequence = (records: Iterable<AuditRecord>): {
  /** Missing: all numbers strictly between the two. `after` is 0 when the start is missing. */
  readonly gaps: ReadonlyArray<{ readonly hostId: string; readonly after: number; readonly before: number }>
  readonly duplicates: ReadonlyArray<{ readonly hostId: string; readonly auditSeq: number; readonly recordIds: ReadonlyArray<string> }>
  /** Those that follow a record of the same host with a higher number; `index` is the place among `records`. */
  readonly outOfOrder: ReadonlyArray<{ readonly hostId: string; readonly auditSeq: number; readonly index: number }>
} => {
  const hosts = new Map<string, { highest: number; readonly ids: Map<number, Array<string>> }>()
  const outOfOrder: Array<{ hostId: string; auditSeq: number; index: number }> = []
  let index = 0
  for (const { auditSeq, hostId, recordId } of records) {
    let host = hosts.get(hostId)
    if (!host) hosts.set(hostId, host = { highest: 0, ids: new Map() })
    if (auditSeq < host.highest) outOfOrder.push({ hostId, auditSeq, index })
    host.highest = Math.max(host.highest, auditSeq)
    host.ids.set(auditSeq, [...host.ids.get(auditSeq) ?? [], recordId])
    index++
  }
  const each = Array.from(hosts, ([hostId, { ids }]) => ({ hostId, ids, sorted: [...ids.keys()].sort((a, b) => a - b) }))
  return {
    gaps: each.flatMap(({ hostId, sorted }) => sorted.flatMap((before, i) => { const after = sorted[i - 1] ?? 0; return before > after + 1 ? [{ hostId, after, before }] : [] })),
    duplicates: each.flatMap(({ hostId, ids }) => Array.from(ids).sort(([a], [b]) => a - b).flatMap(([auditSeq, recordIds]) => recordIds.length > 1 ? [{ hostId, auditSeq, recordIds }] : [])),
    outOfOrder
  }
}
