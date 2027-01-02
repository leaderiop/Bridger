# 13 — Observability and Diagnostics

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-BEH-13                                               |
> | Revision       | 0.48                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.48 (2027-01-02): *Source*: `pending.cold` exists (CCR-BR-220)<br>0.47 (2027-01-01): Source: `pending.requestedRecordId` exists (CCR-BR-217)<br>0.46 (2027-01-01): BEH-BR-119: `Plugin.Runtime.acquire` exists; how long a resource is listed (CCR-BR-213)<br>0.45 (2027-01-01): BEH-BR-118: work of `start` is listed until it is over (CCR-BR-212)<br>0.44 (2027-01-01): BEH-BR-116: work that may outlive its cause knows the span of that by its ids (CCR-BR-210)<br>0.43 (2026-12-31): `LateWarnings.ts` (CCR-BR-181)<br>0.42 (2026-12-31): BEH-BR-118: `holders` (CCR-BR-170)<br>0.41 (2026-12-31): the operations have their places (ADR-BR-059) (CCR-BR-167)<br>0.40 (2026-12-30): BEH-BR-114: `contributions-missing`; BEH-BR-118: `registries` and `configFrom` (CCR-BR-156)<br>0.39 (2026-12-30): decisions with `Proposals.decide` in place of hook points (CCR-BR-148)<br>0.38 (2026-12-29): `interceptions`, `mandatoryInterceptions`, `interceptionCatalog`, `mandatoryInterceptionIds` (CCR-BR-136)<br>0.37 (2026-12-29): BEH-BR-118: a contract is shown with its schemas (CCR-BR-135)<br>0.36 (2026-12-29): BEH-BR-120: `plugin-stalled.waitsFor`, and a warning in the log (CCR-BR-127)<br>0.35 (2026-12-29): BEH-BR-119: `source` "host" of an interception (CCR-BR-126)<br>0.34 (2026-12-29): `reconcile-partial` names the realm of the list (CCR-BR-122)<br>0.34 (2026-12-29): BEH-BR-114: `stop` of `drain-timeout`, and `stop-aborted` for each stop that a call out of time undoes; BEH-BR-117: outcome "undone"; BEH-BR-118: an inspection has the fields of the snapshot entry (CCR-BR-109)<br>0.33 (2026-12-29): `resolution-refused` has no `plugin` for the application (CCR-BR-108)<br>0.32 (2026-12-29): Source: an inspection's `contributions` exists (CCR-BR-103)<br>0.31 (2026-12-29): BEH-BR-113: `reason` and `failure` go with the state that `state-changed` leads to (CCR-BR-081)<br>0.30 (2026-12-29): `unmount` belongs to the handle of a child (CCR-BR-078)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-beh-13) |

---

Bridger has three observation channels with three different promises, and
the most dangerous mistake a reader can make is to take one for another.
This file converts SPEC.md "Observability" (events, `seq`, the sliding
`PubSub`, spans, metrics, logs) and "Inspection and diagnostics" (`inspect`,
stall warnings, log and span context). This file owns BEH-BR-113–120 and
uses all eight.

Source: `packages/core/src/Events.ts` and `packages/core/src/Snapshot.ts`
define the types, and `packages/core/src/Revisions.ts` (what is published),
`packages/core/src/Observation.ts` (an inspection), `packages/core/src/LateWarnings.ts`
(`plugin-stalled`) and `packages/core/src/Host.ts`
implement BEH-BR-113, 115, 118 and 120, with the events `plugin-installed`, `plugin-removed`,
`build-started`, `build-finished`, `config-rejected`, `config-updated`,
`state-changed`, `runtime-failure`, `listener-failed`, `listener-overflow`, `plugin-stalled`, `lease-timeout`, `lease-revoked`, `drain-timeout`,
`stop-parked`, `stop-resumed`, `stop-aborted`, `build-flapping`, `audit-degraded`, `audit-acknowledged` and `closed`, and the fields of an inspection that the
implemented behaviours give a meaning, among them the `cold`, the `correlationId` and the `requestedRecordId` of
`pending`. `packages/core/src/Telemetry.ts` holds
the metrics, spans and log lines of BEH-BR-116 and 117. Of BEH-BR-119 the reference `ActivePlugin` exists inside the
package, for the event bus and for `ContributionRegistry`, which list what is
registered on the activation it names; it is not exported and has no `report`, which waits for a helper outside the package.
`Plugin.Runtime.acquire` (`packages/core/src/PluginRuntime.ts`) lists on that activation by itself. A child that leaves by its
sub-scope, by `unmount` or because its parent's activation failed has a
`state-changed` event with `trigger` "system"; one that leaves with its
parent's stop has "dependency-loss" and names that stop (14).

| Channel | Promise | Not |
| --- | --- | --- |
| `Host.changes` / `snapshot` | Latest state; revisions never regress; may skip intermediate revisions | A history |
| `Host.events` | Every transition, in order, while the subscriber keeps up; loss is visible as a `seq` gap | An audit trail |
| `AuditSink` ([23](./23-audit-sink-and-record.md)) | One `requested` and one terminal record per mutating call, contiguous `auditSeq`, fail-closed | A diagnostic feed |

## BEH-BR-113: Host.events is a diagnostic feed, not an audit trail

> **See:** [ADR-BR-007](../decisions/007-observation-primitives.md), [ADR-BR-030](../decisions/030-audit-sink-port.md), [ADR-BR-037](../decisions/037-audit-sequence-separate-from-event-seq.md)
> **Satisfies:** [URS-BR-009](../urs.md#urs-br-009-see-plugin-lifecycle-in-existing-tracing-logs-and-metrics), [URS-BR-022](../urs.md#urs-br-022-obtain-a-complete-ordered-and-gap-detectable-lifecycle-record)
> **Risk:** [RSK-BR-012](../gxp/03-risk-assessment.md#rsk-br-012)

```
REQUIREMENT: `Host.events` MUST be specified, documented and named as a
             diagnostic feed. A document, API description or example MUST NOT
             describe it, or anything persisted from it, as an audit trail.
```

```
REQUIREMENT: The audit trail of host mutations MUST be the records written
             to the `AuditSink` (behaviour 23), ordered by their own
             `auditSeq`. The event `seq` and `auditSeq` MUST be independent
             counters; one MUST NOT be derived from the other.
```

```
REQUIREMENT: A host with no `AuditSink` wired MUST NOT present `Host.events`
             as a substitute for one.
```

Plainly: `Host.events` is lossy by design. It is bounded, it drops the
oldest events for a slow subscriber, it is written whether or not anyone is
listening, and its writing never blocks or refuses a host operation. Those
are the right properties for a diagnostic feed and the wrong ones for an
audit trail, which must be complete, must not lose a record silently, and
must stop a change it cannot record
([ADR-BR-031](../decisions/031-audit-failure-policy.md)). A consumer that
persists `Host.events` gets a useful operational log; it does not get a
record of who changed what, and a gap in `seq` tells it only that it fell
behind.

The two counters are separate
([ADR-BR-037](../decisions/037-audit-sequence-separate-from-event-seq.md))
because they count different things: `seq` counts diagnostic events, most of
which are not audited (`build-started`, `plugin-stalled`), and `auditSeq`
counts audit records, some of which have no event. Sharing one counter would
put gaps in the audit sequence that `verifyAuditSequence` could not tell
apart from lost records.

## BEH-BR-114: The event catalogue

> **See:** [ADR-BR-007](../decisions/007-observation-primitives.md)
> **Satisfies:** [URS-BR-009](../urs.md#urs-br-009-see-plugin-lifecycle-in-existing-tracing-logs-and-metrics), [URS-BR-004](../urs.md#urs-br-004-know-why-a-plugin-is-not-running)
> **Risk:** [RSK-BR-008](../gxp/03-risk-assessment.md#rsk-br-008)

```ts
// illustrative — not type-checked
interface HostEventCommon {
  readonly hostId: string
  readonly seq: number                 // BEH-BR-115
  readonly timestamp: string           // from the Clock service
  readonly plugin?: PluginId           // the plugin it is about, where one applies
  readonly revision: number            // the snapshot revision the event is part of (report 01, R7)
  readonly activation?: number         // the plugin's activation, where one applies (04, R3)
  readonly causeSeq?: number           // the `seq` of the earlier event that triggered this one, where known
}
type HostEvent = HostEventCommon & (
  | { readonly type: "plugin-installed"; readonly state: PluginState }    // its first state
  | { readonly type: "plugin-removed" }
  | { readonly type: "build-started" }
  | { readonly type: "build-finished"; readonly durationMs: number; readonly outcome: "success" | "failure" | "interrupted"; readonly stale?: true; readonly discardedFailures?: number }
  | { readonly type: "state-changed"; readonly from: PluginState
      readonly trigger: "operator" | "system" | "provider-return" | "dependency-loss" | "runtime-failure" | "shutdown" }
    & (
      | { readonly to: "stopping"; readonly reason: StopReason }
      | { readonly to: "failed"; readonly failure: Failure }   // the snapshot's `failure` (04, BEH-BR-027)
      | { readonly to: "waiting" | "starting" | "active" | "disabled" })   // CCR-BR-081
  | { readonly type: "runtime-failure"; readonly message: string }
  | { readonly type: "lease-timeout"; readonly serviceId: ServiceId }
  | { readonly type: "lease-revoked"; readonly leases: number }
  | { readonly type: "drain-timeout"; readonly leases: number; readonly target?: PluginId; readonly stop: StopLeft }   // plugin, leases, target, stop: those of the DrainTimeout
  | { readonly type: "stop-parked"; readonly leases: number; readonly target?: PluginId }
  | { readonly type: "stop-resumed"; readonly by: "operator" | "cascade" | "shutdown" | "sub-scope" | "unmount"; readonly endsIntent?: string }
  | { readonly type: "stop-aborted"; readonly endsIntent?: string }                           // 08, BEH-BR-074; `endsIntent` absent for a dependent
  | { readonly type: "config-rejected"; readonly message: string }
  | { readonly type: "config-updated"; readonly paths: readonly string[] }
  | { readonly type: "plugin-stalled"; readonly missingServiceIds: readonly ServiceId[]; readonly waitsFor: readonly Blocker[] }
  | { readonly type: "contributions-missing"; readonly contributions: readonly { readonly registry: string; readonly id: string }[] }   // 27, BEH-BR-250
  | { readonly type: "build-flapping"; readonly discardedFailures: number }   // BEH-BR-039
  | { readonly type: "listener-failed"; readonly event: string; readonly listenerId: string; readonly message: string }   // `plugin`: the owner, when the listener has one (16, BEH-BR-141)
  | { readonly type: "listener-overflow"; readonly event: string; readonly listenerId: string; readonly bound: number; readonly dropped: number; readonly ended?: true }   // 16, BEH-BR-141
  | { readonly type: "closed" }
  | { readonly type: "audit-degraded"; readonly message: string }
  | { readonly type: "audit-acknowledged" }
  | { readonly type: "plugin-triggered"; readonly trigger: LazyTrigger }                        // 27, BEH-BR-245
  | { readonly type: "plugin-idled" }                                                          // 27, BEH-BR-252
  | { readonly type: "held-event-dropped"; readonly event: string; readonly reason: "no-listener" | "activation-failed" | "ended" | "timeout" } // 27, BEH-BR-251
  | { readonly type: "child-refused"; readonly childId: PluginId }   // 28, BEH-BR-263; plugin = the parent; the child as it would have been
  | { readonly type: "resolution-refused"; readonly serviceId: ServiceId; readonly route: Route } // 29, BEH-BR-274; no `plugin` for the application
  | { readonly type: "handoff-imported" }                                                      // 34, BEH-BR-350
  | { readonly type: "handoff-lost"; readonly tag: string }                                    // 34, BEH-BR-350
  | { readonly type: "reconcile-partial"; readonly realm: string; readonly scope: string; readonly correlationId: string
      readonly notUndone: readonly { readonly id: string; readonly realm: string; readonly action: string }[] }   // 32, BEH-BR-324
)
```

```
REQUIREMENT: Every event MUST carry `revision`, the revision of the snapshot
             that the event's change is part of, so that events folded by
             `revision` reproduce the `state` changes of the snapshot stream.
             An event about one plugin's activation MUST carry its
             `activation`. `causeSeq`, when present, MUST be less than the
             event's `seq`; on a `state-changed` whose `trigger` is
             `dependency-loss` it MUST be the `seq` of the `stopping`
             `state-changed` of the provider whose stop caused this one, not
             merely the latest stop. `state-changed` MUST carry `trigger`
             (report 01, R7).
```

```
REQUIREMENT: `plugin-installed` MUST carry the state in which the plugin is
             registered; that state has no `state-changed` of its own. A
             `state-changed` MUST carry `trigger` "system" when a build or a
             stop of the host itself ended, and "provider-return" when the
             plugin's last missing service appeared, with `causeSeq` the
             `state-changed` of the provider that became `active`. An event
             that changes nothing a snapshot shows (`plugin-stalled`, `contributions-missing`,
             `config-rejected`, the `build-finished` of a failed build)
             carries the revision current at that moment and causes none.
```

```
REQUIREMENT: `build-started` MUST be emitted when the host takes up the build
             step, which begins with reading the configuration, and one
             `build-finished` MUST follow it: with outcome "interrupted"
             when the build exceeded `buildTimeout` or was interrupted. A
             failed build's `build-finished` MUST NOT wait for the cleanup
             that follows it.
```

```
REQUIREMENT: `Host.events` MUST emit, without coalescing: `plugin-installed`,
             `plugin-removed`, `build-started`, `build-finished` (with
             duration and outcome), `state-changed` (from, to, reason),
             `runtime-failure`, `lease-timeout`, `lease-revoked`,
             `drain-timeout`, `stop-parked`, `stop-resumed`, `stop-aborted`,
             `config-rejected`, `config-updated`, `plugin-stalled`, `build-flapping`,
             `listener-failed`, `listener-overflow`, `closed`, `audit-degraded` and
             `audit-acknowledged`; and, as the files that introduce them
             specify, `plugin-triggered`
             ([27](./27-manifest-and-lazy-activation.md), BEH-BR-245),
             `plugin-idled` and `held-event-dropped`
             ([27](./27-manifest-and-lazy-activation.md), BEH-BR-251,
             BEH-BR-252), `child-refused`
             ([28](./28-plugin-principal-and-mandatory-policy.md),
             BEH-BR-263), `resolution-refused`
             ([29](./29-capability-grants-and-call-log.md), BEH-BR-274),
             `handoff-imported` and `handoff-lost`
             ([34](./34-state-handoff.md), BEH-BR-350), and
             `reconcile-partial`
             ([32](./32-generic-gate-and-plan.md), BEH-BR-324).
```

```
REQUIREMENT: Helpers outside the `Host` interface — realm families
             ([33](./33-realm-families.md)) and `Generation`
             ([20](./20-generation.md)) — MUST NOT publish on
             `Host.events`, whose `seq` only the host assigns: a family's eviction outcomes on its own
             `events` stream (BEH-BR-333), and a generation's forced
             revocations on its own `revocations` stream as
             `GenerationRevoked` (BEH-BR-169, BEH-BR-174).
```

```
REQUIREMENT: A `drain-timeout` event MUST be emitted for each call that
             fails with `DrainTimeout`, with `plugin` set to the error's
             `id` and `realm`, `target` to the error's `target` (present
             exactly when the call named another plugin) and `stop` to the
             error's `stop`: what became of the stop, `{ state: "undone" }`
             or `{ state: "parked", because }` (09 — Leases, BEH-BR-085;
             CCR-BR-109).
```

```
REQUIREMENT: Such a call lets go of all its stops in one change: with the
             `drain-timeout`, and after it, one `stop-parked` event MUST be
             emitted for each stop of the call that stays, and one
             `stop-aborted` event for each stop that is undone (08,
             BEH-BR-074).
             `stop-aborted` MUST also be emitted for each stop that `abort`
             takes back, with `endsIntent` the operation that will now not
             be completed; it is absent for a dependent, whose stop was no
             operation of its own (CCR-BR-109).
```

```
REQUIREMENT: A `stop-parked` event MUST be emitted for each stop that parks
             — a parked operation or a parked system stop (08 — Operation
             Legality, BEH-BR-074) — with `plugin` the plugin whose stop
             parked, `leases` the number of leases still held on it, and
             `target` the plugin named by the failing call, as
             `{ id, realm }`, present when it differs from `plugin`.
             A `stop-resumed` event MUST be emitted when a parked stop
             resumes, with `by` naming what resumed it: an operator call
             ("operator"), a cascade ("cascade"), shutdown ("shutdown"), the
             close of the sub-scope a child was mounted under ("sub-scope")
             or `ChildHandle.unmount` of the child ("unmount"; 14 —
             Children and Groups, BEH-BR-121, BEH-BR-126) (CCR-BR-035) —
             the last two only for a child stop parked outside its parent's
             stop, and only before the parent's stop has begun (from the
             revision in which the parent becomes `stopping` or shutdown
             begins), since they never resume one the parent's stop parked
             (CCR-BR-037, CCR-BR-040).
             When the resumption ends a parked operator intent (BEH-BR-080),
             `endsIntent` MUST name that operation (for example "remove");
             when a call resumes a parked operation, the operation in flight
             is the one BEH-BR-072's row names (the in-flight operation for a
             join, the incoming one for a supersede).
```

```
REQUIREMENT: Every event MUST carry the host ID, the `PluginId` where one
             applies, a timestamp read from the `Clock` service, and `seq`.
```

```
REQUIREMENT: Events MUST carry identifiers, counts, states and messages only:
             never configuration values, service implementations, keys,
             fibers or raw causes.
```

`audit-degraded` is emitted when the audit latch is set — a terminal,
`rejected` or system record was not written within `auditTimeout`,
`shutdown`'s `requested` record was not written, a record was dropped for
writer-queue overflow, or a running `reconcile`'s parent terminal record was
lost because shutdown's wait for it ended (the full list of
[23 — Audit Sink and Record](./23-audit-sink-and-record.md), BEH-BR-205) —
except during shutdown once the final snapshot has been published, when the
latch is set without an event and reported by `HostControls.closed`
(24 — Time, Identifiers and Sequence, BEH-BR-212) — and `audit-acknowledged` when
`Host.audit.acknowledge` clears it; both are specified in
[23 — Audit Sink and Record](./23-audit-sink-and-record.md). They appear on
the diagnostic feed so that monitoring notices a degraded audit channel; the
feed reporting them does not make it part of the audit trail. Fields beyond
the common ones are illustrative and are fixed with the implementation,
except the `drain-timeout`, `stop-parked`, `stop-resumed` and `stop-aborted`
fields, which
the requirements above fix.

**Settled here.** `drain-timeout` reports a call's failure; `stop-parked`
reports what that failure can leave behind — a stop waiting for an operator —
and `stop-resumed` reports when that wait ends and by whom (CCR-BR-008). The
two are separate because they differ in number. By default a call that fails
with `DrainTimeout` leaves nothing behind: its own stop and each
dependency-loss stop it started are undone, and each has its `stop-aborted`.
Where it asked to park, or a stop can no longer be undone, one `drain-timeout`
can come with several `stop-parked` events, all with the same `target`
(CCR-BR-109); and a cascade with no caller
resumes a parked stop with no `drain-timeout` at all. Which operator intent a
resumption ended is recorded in the audit trail by the `intent-ended` record,
whose `endsIntentOf` is the `recordId` of the parked call's `requested` record
([23 — Audit Sink and Record](./23-audit-sink-and-record.md)); the event's
`endsIntent` only names the operation, for monitoring.

## BEH-BR-115: seq is monotonic, and loss shows as a gap

> **See:** [ADR-BR-007](../decisions/007-observation-primitives.md), [ADR-BR-037](../decisions/037-audit-sequence-separate-from-event-seq.md)
> **Satisfies:** [URS-BR-009](../urs.md#urs-br-009-see-plugin-lifecycle-in-existing-tracing-logs-and-metrics)
> **Risk:** [RSK-BR-012](../gxp/03-risk-assessment.md#rsk-br-012)

```
REQUIREMENT: `events` MUST be backed by a sliding `PubSub` whose capacity and
             replay are both `BridgerOptions.eventBuffer`, by default 1024:
             a subscriber that falls behind loses the oldest events and
             never blocks the host, and a new subscriber first receives the
             latest events published before it, at most `eventBuffer`, also
             after the host has closed.
```

```
REQUIREMENT: `seq` MUST start at 1 for each host and increase by exactly one
             per published event, in the order the host applied the changes
             the events describe.
```

```
REQUIREMENT: A subscriber MUST observe loss only as a gap in `seq`, never as
             reordering or as a repeated `seq`. A first event whose `seq` is
             above 1 is such a gap.
```

`events` is not coalesced, unlike `changes`: a subscriber that keeps up sees
every transition. It is bounded, unlike an audit sink: one that does not
keep up loses the oldest and can tell from the gap. Consumers who need a
lasting history of diagnostic events persist them themselves.

**Confirmed (CCR-BR-003).** A sliding `PubSub` drops per subscriber: each
subscriber loses only what *it* failed to read, a fast subscriber is not
affected by a slow one, and publishing never blocks (prototype checks
E1a–E1c, [ADR-BR-001](../decisions/001-effect-v4-as-effect-system.md)). A gap
in `seq` therefore means that this subscriber fell behind.

**Settled here (CCR-BR-047).** Without replay, whatever happened before the
subscription took effect was lost and nothing showed it: a reader forked just
before three installs saw the third alone. With replay, a subscriber gets the
start of a host's life, or a `seq` above 1 that says it did not. The cost is
one buffer of events per host, bounded by the same option.

**Settled here.** SPEC.md says only that `seq` is monotonic. Starting at 1
per host and stepping by exactly one is what makes a gap detectable at all;
a counter that could skip values on its own would make every gap ambiguous.

## BEH-BR-116: Spans and logs carry plugin identity

> **Satisfies:** [URS-BR-009](../urs.md#urs-br-009-see-plugin-lifecycle-in-existing-tracing-logs-and-metrics)
> **Risk:** [RSK-BR-008](../gxp/03-risk-assessment.md#rsk-br-008)

```
REQUIREMENT: The host MUST create the spans `bridger.plugin.build`,
             `bridger.plugin.stop` and `bridger.lease`.
```

```
REQUIREMENT: The host MUST log each plugin state change.
```

```
REQUIREMENT: Every activation, background fiber, `whenAvailable` run and
             event listener MUST run with the log annotations `plugin` and
             `realm` and below the span of the operation that started it.
```

```
REQUIREMENT: Work that may outlive whoever started it, which is work of
             `background`, `start` and `whenAvailable`, a health check, and a
             listener that the dispatcher does not wait for, MUST get that
             span by its trace id, span id and sampling alone, as Effect's `ExternalSpan`,
             and none of Effect's stack frames. Its own spans MUST have the
             same trace and the same parent as with the span itself (CCR-BR-210).
```

```
REQUIREMENT: Full failure causes MUST be available in the core's logs at the
             point of failure, and MUST NOT be placed in snapshots, events
             or error values.
```

```
REQUIREMENT: A defect that ends a step of the host which nobody waits for
             MUST be logged at level Error with its cause, and MUST NOT leave
             anybody waiting (12, BEH-BR-107; CCR-BR-066).
```

```
REQUIREMENT: The spans of a plugin MUST carry the attributes `plugin`,
             `realm` and `activation`, and `bridger.lease` the attributes
             `services` and `plugins`. The span of a failed build or of a
             lease whose callback failed MUST end as failed; that of a stop
             after which something leaked MUST carry `leaks`, their number
             (CCR-BR-055).
```

**Settled here (CCR-BR-055).** (1) Above a build or a stop is the span of the
call whose change let it begin: a plugin that waited is built under the
`install` that brought its provider, and a dependent stops under the call
that removes its provider, beside it and not below it. Without such a call
there is none above. (2) A stop has one span for each set of limits it ran
under, so one that parks and is taken up again has two. A lease that is
refused has none. (3) A finalizer runs in the context that registered it, as
always in Effect: its own spans are below the build. (4) State changes, with
a plugin's installation and removal, are logged at level Info. (5) The cause
of a "ConfigInvalid" failure is not logged, only its message: it can quote
the configuration (11 — Configuration, BEH-BR-103).

**Settled here (CCR-BR-210).** A span, and a stack frame, holds the one above it. Work that leads to its own next round through an event, such as a
listener that restarts the plugin that told it, so kept every round before: 4.6 KB for each restart and 0.7 KB for each `start`, for as long as
it went on. What a tracing system is sent is the same as before. In the work itself, outside a span of its own, `Effect.currentSpan` finds
none, `Effect.annotateCurrentSpan` does nothing and a log line is an event of no span; `Effect.currentParentSpan` gives the ids. The printed cause of a failure there ends at the work. **Rejected:** a trace of its
own with a link to the cause, as it would part a request from what it has set going, in every application. A trace may so grow for as long as a loop goes on.

Annotating at the source means every log line a plugin writes carries its
identity without a per-plugin logger service, and tracing follows the fiber
into lease callbacks because the supervised child inherits the caller's span
([09 — Leases](./09-leases.md)).

**Settled here.** Logging a plugin's failure cause can only print what the
plugin put into it. The core never inserts configuration values into a cause
and renders `Redacted` values redacted; the content of a plugin's own errors
is its author's responsibility.

## BEH-BR-117: Metrics have bounded labels

> **Satisfies:** [URS-BR-009](../urs.md#urs-br-009-see-plugin-lifecycle-in-existing-tracing-logs-and-metrics)
> **Risk:** [RSK-BR-008](../gxp/03-risk-assessment.md#rsk-br-008)

```
REQUIREMENT: The host MUST record: plugin count by state, build duration,
             transition counts by kind, lease wait duration, lease hold
             duration, and drain timeouts, as the metrics below.
```

| Metric | Kind | Attributes |
| --- | --- | --- |
| `bridger.plugins` | gauge | `state` |
| `bridger.plugin.build.duration` | histogram, ms | `outcome`: "success", "failure", "interrupted" |
| `bridger.plugin.transitions` | counter | `from`, `to`, `trigger` |
| `bridger.plugin.drain.timeouts` | counter | `outcome`: "undone", "parked", "revoked" |
| `bridger.lease.duration` | histogram, ms | none |
| `bridger.lease.wait.duration` | histogram, ms | none |

```
REQUIREMENT: The host MUST record into the metric registry, and with the
             metric attributes, of the context it was made in, whoever calls
             it. Hosts that share a registry MUST add up in
             `bridger.plugins`, and a closed host MUST count for nothing in
             it (CCR-BR-055).
```

```
REQUIREMENT: Metric labels MUST be drawn from bounded sets (for example state
             and outcome). Plugin IDs MUST NOT be metric labels; they appear
             in spans, events and logs only.
```

Plugin IDs are unbounded in a host that installs plugins at runtime, and an
unbounded label set is a memory leak in every metrics backend that receives
it ([NFR-BR-007](../urs.md#nfr-br-007-bounded-memory)).

**Settled here (CCR-BR-055).** The lease wait is that of a stopping plugin for
its leases to end: of one call it is timed once, for all that the call drains
together, as nothing closes before all of it has drained (CCR-BR-109). A caller never waits for a lease: it is granted or refused
at once (09 — Leases, BEH-BR-081). A drain timeout is counted when the limit
of the stop has consequences: the call is undone, its stops park, or leases
are revoked. An application
that wants its hosts apart gives each its own metric attributes.

## BEH-BR-118: inspect returns names and counts only

> **Invariant:** [INV-BR-013](../invariants.md#inv-br-013-configuration-values-are-never-observable)
> **See:** [ADR-BR-018](../decisions/018-configuration-decoded-before-build.md)
> **Satisfies:** [URS-BR-004](../urs.md#urs-br-004-know-why-a-plugin-is-not-running)
> **Risk:** [RSK-BR-008](../gxp/03-risk-assessment.md#rsk-br-008)

```ts
inspect(ref: PluginRef): Effect.Effect<PluginInspection, UnknownPlugin | HostClosed>

interface PluginInspection {
  // and every other field of the plugin's entry in the snapshot (04, BEH-BR-027), among them why it does not run:
  // `missingServiceIds`, `failure`, `reason`, `next`, `providerIds`, `health`
  readonly id: string; readonly realm: string; readonly state: PluginState
  readonly revision: number            // of the snapshot this inspection belongs to
  readonly requires: readonly ServiceId[]; readonly optional: readonly ServiceId[]; readonly provides: readonly ServiceId[]
  readonly children: readonly { readonly id: string; readonly realm: string }[]   // a child may sit in another realm (17, BEH-BR-147)
  readonly background: readonly { readonly name: string; readonly policy: string; readonly restarts: number; readonly running: boolean }[]   // work of `start` only until it is over (CCR-BR-212)
  readonly whenAvailable: readonly { readonly name: string; readonly keys: readonly ServiceId[]; readonly running: boolean }[]
  readonly listeners: readonly { readonly event: string; readonly id: string; readonly priority: number; readonly dropped: number }[]
  readonly leases: number
  readonly holders: readonly {                                                        // who has them (CCR-BR-170)
    readonly of: { readonly kind: "service" | "contribution" | "generation" | "listener" | "plugin"; readonly id: string }   // what is held; "plugin": a health check
    readonly by?: PluginId                                                            // absent: code of the application, or of the plugin itself for a listener
    readonly leases: number
  }[]
  readonly interceptions: readonly { readonly key: ServiceId; readonly source: "host" | "realm" | "install" | "inherited" | "mandatory"; readonly id?: string }[]   // 17, BEH-BR-151, 28, BEH-BR-261
  readonly contributions: readonly { readonly registry: string; readonly id: string }[]
  readonly registries: readonly string[]                                              // the names of those that it has made itself
  readonly configFrom: "caller" | "source" | "none" | "unknown"                      // never the value; unknown: its code is not loaded
  readonly resources: readonly { readonly label: string; readonly irreversible?: true; readonly state: "held" | "release-failed" }[]   // BEH-BR-119; partial by design
  readonly lastBuildMs?: number
  readonly parked: boolean                                                            // the plugin's stop is parked (BEH-BR-074)
  readonly pending?: {                                                               // the operator operation in flight, if any
    readonly operation: string
    readonly correlationId: string
    readonly cold: boolean                                                           // the operation's `cold`, absent read as false (34, BEH-BR-353)
    readonly requestedRecordId?: string                                              // present only with an AuditSink wired
  }
  readonly contracts: { /* requires, provides */ }                                   // 26, BEH-BR-232
  readonly manifest?: PluginManifest                                                 // 27, BEH-BR-249; read without loading
}
```

```
REQUIREMENT: `PluginInspection.interceptions` MUST list, in the composition
             order of BEH-BR-261, every interception a capture of the plugin
             passes through: the host's interceptions (`source` "host"), the
             realm's ("realm"), the
             interceptions inherited from the parent ("inherited") or, when
             it has them, its own `InstallOptions.interceptions` ("install"),
             then the mandatory layers that reach it ("mandatory": its own
             chain, its realm's, the host's). An entry carries the `ServiceId`
             and the interception's `id` when it has one — never the `wrap`
             function or any value (ADR-BR-033).
```

```
REQUIREMENT: `inspect(ref)` MUST return the owned-resources view above for
             the plugin, carrying names, identifiers and counts only — never
             values, keys, fibers, implementations or configuration. The
             contracts that it provides are shown as they are declared, with
             their schemas (26, BEH-BR-225; CCR-BR-135).
```

```
REQUIREMENT: `revision` MUST be the revision of the snapshot in which the
             plugin has the `state` shown, so that a reader of several
             inspections and a snapshot knows whether they show one moment
             (CCR-BR-047). `lastBuildMs` is the duration of the latest build
             that finished, whatever its outcome.
```

```
REQUIREMENT: `inspect` MUST fail with `UnknownPlugin` for an unknown
             reference, and with `HostClosed` once shutdown has started.
```

```
REQUIREMENT: `parked` MUST equal the `parked` field of the plugin's
             `stopping` snapshot entry, and MUST be false in every other
             state (04 — States and Snapshots, BEH-BR-027). `pending` MUST be
             present exactly while an operator operation is in flight on the
             plugin (08 — Operation Legality, BEH-BR-072), parked or not —
             including a call that has resumed a parked system stop — naming
             the operation BEH-BR-072's row names, the `correlationId` of
             the call that owns it and that operation's `cold`, so that a
             caller can join or resume it without a `cold` mismatch (34 —
             State Handoff, BEH-BR-353; CCR-BR-040); it MUST be absent while only a system
             stop runs or is parked. When an `AuditSink` is wired,
             `requestedRecordId` MUST be the `recordId` of the owning call's
             `requested` record (23 — Audit Sink and Record), the identifier
             that `endsIntentOf` and `resumes` use; without a sink it MUST be
             absent.
```

```
REQUIREMENT: `inspect` is not a mutating operation: it MUST NOT require
             attribution, consult the gate, or write audit records.
```

`inspect` is the counterpart of Cordis's effect tree: it answers "what does
this plugin own right now". SPEC.md's signature omitted `HostClosed`; it is
added, consistent with every other host read that waits on host state
([12 — Shutdown and Hosting](./12-shutdown-and-hosting.md)). `parked` and
`pending` (CCR-BR-008) answer the operator's question after a `DrainTimeout`
— "is this plugin waiting for me, and on whose call?" — without the audit
trail; a `correlationId` is an identifier, not a value, so it does not widen
what `inspect` exposes. `requestedRecordId` identifies the owning call the way
the audit trail does: a later `intent-ended` record names it in
`endsIntentOf`, and the terminal record of a call that resumes the operation
names it in `resumes`, so an operator can match the inspection to both.

```
REQUIREMENT: `holders` MUST account for every lease that `leases` counts, one entry for each pair of
             what is held and the plugin whose code holds it. The report of a close MUST name the
             holders of a plugin that was still in use (CCR-BR-170).
```

"1 lease" told an operator that something held a plugin up, and nothing of where to look.

## BEH-BR-119: Ownership is reported through ActivePlugin

> **Satisfies:** [URS-BR-004](../urs.md#urs-br-004-know-why-a-plugin-is-not-running)

```ts
// Context.Reference<Option<ActivePlugin>>, identifier "@bridger/core/ActivePlugin", default: none
interface ActivePlugin {
  readonly pluginId: string
  readonly realm: string
  // lists one registration under this plugin in `inspect` until the calling scope closes;
  // does nothing once the activation has ended; never fails
  readonly report: (registration:
    | { readonly kind: "contribution"; readonly registry: string; readonly id: string }
    | { readonly kind: "listener"; readonly event: string; readonly id: string; readonly priority: number }
    | { readonly kind: "resource"; readonly label: string; readonly irreversible?: boolean }
  ) => Effect.Effect<void, never, Scope.Scope>
}
```

```
REQUIREMENT: The host MUST set `@bridger/core/ActivePlugin` to the plugin's
             identity for every fiber running in a plugin's activation.
```

```
REQUIREMENT: `ContributionRegistry` MUST list each registration with the
             activation that the `ActivePlugin` value of the registering
             fiber names, in the scope of the registration, when a value is
             present, so that `inspect` lists it under the owning plugin
             until the registration ends. The host MUST make that value per
             activation; it is the only way a registry, built before the
             host and holding no reference to it, reaches the host (19 —
             Contribution Registry, BEH-BR-163). `report`, by which a helper
             outside the package does the same, MUST NOT publish
             an event and MUST do nothing once the activation has ended.
             When it is absent, the registration MUST still succeed and MUST
             NOT be attributed to any plugin.
```

```
REQUIREMENT: Each registration MUST be reported once. The event bus, which
             the host makes, MUST list a listener under `listeners` of the
             plugin that `ActivePlugin` names, until its scope closes, and
             never under `contributions` (CCR-BR-037; CCR-BR-061).
```

```
REQUIREMENT: `Plugin.Runtime.acquire(label, acquire, release, { irreversible? })`
             MUST behave as `Effect.acquireRelease` in the activation scope
             — the scope that the code has at that point, which closes with the
             activation at the latest — and, in addition, list the resource.
             `inspect` MUST list under `resources`, in the order they were
             acquired, each resource acquired this way that is held, and each
             whose release failed or has not been confirmed (`state`
             "release-failed" for the first of these, "held" otherwise) after
             the scope has closed: for as long as the activation lasts, and
             after that while the plugin is `failed` with phase "cleanup"
             (CCR-BR-213). A released resource MUST NOT be listed. A release that fails MUST make its cause carry
             `label` (06 — Removal, BEH-BR-046). A report names the resource
             and never carries its value (19, BEH-BR-168).
```

```
REQUIREMENT: The `leak-acknowledged` record of a plugin that still has
             resources listed MUST carry them in `error.resources`, each with
             its `label`, `irreversible` flag and `state` (23 — Audit Sink and
             Record, BEH-BR-199), so that the operator can tell a closed
             handle that leaked from an effect that cannot be taken back.
```

`acquire` is optional. A plugin that acquires through a `Layer` or a plain
`acquireRelease` is not listed, so an empty `resources` never means that
nothing is held; it means that nothing acquired through `acquire` is.

The reference is ambient so that a registry, which is a base service with no
knowledge of plugins
([19 — Contribution Registry](./19-contribution-registry.md)), can still
tell the host who registered what without a plugin-specific API.

**Settled here.** `ActivePlugin` is diagnostic attribution only. It is never
used as the `Actor` of an audit record: actor identity is not inferred from a
fiber or a plugin ([22 — Attributable Operations](./22-attributable-operations.md)).
`ActivePlugin` is not the plugin principal either: the principal that core
records as `onBehalfOf` and checks on every read is `CurrentPlugin`
([28 — Plugin Principal and Mandatory Policy](./28-plugin-principal-and-mandatory-policy.md),
BEH-BR-257).

## BEH-BR-120: A stalled plugin is reported once per stall

> **Invariant:** [INV-BR-024](../invariants.md#inv-br-024-time-and-identifiers-come-only-from-services)
> **Satisfies:** [URS-BR-010](../urs.md#urs-br-010-detect-a-plugin-that-waits-forever), [URS-BR-004](../urs.md#urs-br-004-know-why-a-plugin-is-not-running)

```ts
// BridgerOptions
readonly stallWarning?: Duration.Input | "never"   // default 30 seconds
```

```
REQUIREMENT: A plugin that stays `waiting` longer than `stallWarning`
             (default 30 seconds) MUST produce exactly one
             `plugin-stalled { plugin, missingServiceIds, waitsFor }` event for that
             stall, and one warning in the log that says the same. `waitsFor` is
             that of an `InactivePlugin` (09, BEH-BR-081; CCR-BR-127).
             `"never"` MUST disable the warning.
```

```
REQUIREMENT: A stall MUST end when the plugin leaves `waiting`. A later entry
             into `waiting` MUST start a new stall, which MAY produce a new
             event.
```

```
REQUIREMENT: Stall time MUST be measured with the `Clock` service.
```

A missing provider is never a silent hang: `awaitIdle` deliberately does not
wait for it, and this event is what tells an operator that a plugin is
waiting for something that has not arrived. One event per stall keeps a
plugin that waits for hours from flooding the bounded feed and pushing out
the events around it.

---

_Previous: [12 — Shutdown and Hosting](./12-shutdown-and-hosting.md)_ · _Next: [14 — Children and Groups](./14-children-and-groups.md)_
