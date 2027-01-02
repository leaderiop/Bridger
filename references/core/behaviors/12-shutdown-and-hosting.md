# 12 — Shutdown and Hosting

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-BEH-12                                               |
> | Revision       | 0.43                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.43 (2027-01-02): BEH-BR-105: a use through `Bridger.Host` orders no stop (CCR-BR-229)<br>0.42 (2027-01-01): BEH-BR-107: the limit of a cleanup is begun again when the clock fails (CCR-BR-188)<br>0.41 (2026-12-31): BEH-BR-107: a close begins also when the trail or the clock is broken (CCR-BR-170)<br>0.40 (2026-12-31): the operations have their places (ADR-BR-059) (CCR-BR-167)<br>0.39 (2026-12-31): BEH-BR-107: what uses a plugin, and its children, go first also when steps of the host die (CCR-BR-166)<br>0.38 (2026-12-31): BEH-BR-107: a stop that has died twice waits for every lease, also one that somebody else has taken back (CCR-BR-164)<br>0.37 (2026-12-30): BEH-BR-109: `awaitSettled` is gone (CCR-BR-161)<br>0.36 (2026-12-30): BEH-BR-105: what an interrupted build fails with is no failure of a cleanup (CCR-BR-160)<br>0.35 (2026-12-30): BEH-BR-105: a build is interrupted when the shutdown begins (CCR-BR-159)<br>0.34 (2026-12-30): BEH-BR-105, 107: `shutdownTimeout` bounds the whole shutdown (CCR-BR-158)<br>0.33 (2026-12-30): BEH-BR-105: a shutdown by code that holds a plugin says so (CCR-BR-156)<br>0.32 (2026-12-29): `requireActive` ends with `HostClosed` (CCR-BR-128)<br>0.31 (2026-12-29): BEH-BR-105: no stop is undone once shutdown has begun, and what is not in use closes at once; the base is a build (CCR-BR-113) (CCR-BR-109)<br>0.30 (2026-12-29): Source: `Close.ts` (CCR-BR-097)<br>0.29 (2026-12-29): Source: `Stops.ts` (CCR-BR-092)<br>0.28 (2026-12-29): BEH-BR-106, 108, 110: `audit` is one state with its last number (CCR-BR-081)<br>0.27 (2026-12-29): BEH-BR-107: a child whose repeated cleanup dies still goes (CCR-BR-075)<br>0.26 (2026-12-28): Source: `Oversight.ts`, `Revisions.ts` and `internal/rescued.ts` (CCR-BR-070)<br>0.25 (2026-12-28): Source: BEH-BR-108 a shutdown waits for a running `reconcile` (CCR-BR-069)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-beh-12) |

---

A host that stops without saying what failed to stop has hidden exactly the
failures an operator most needs to see. This file converts SPEC.md
"Shutdown" and "Hosting from non-Effect code (ManagedRuntime)": the ordered,
bounded shutdown, the `CloseReport`, the scope-close path and `onClose`,
`HostClosed`, shutdown's relation to the audit latch, and the rules for
holding a host through `ManagedRuntime`. This file owns BEH-BR-105–112 and
uses all eight.

Source: `packages/core/src/Close.ts` implements the close, its limit, the
`CloseReport` and `onClose`; `packages/core/src/Host.ts` begins it, by `shutdown`
or by the end of the host's scope, with the audit trail of both
(BEH-BR-105 to 110), and ends what the gate is deciding (25 — Operation Gate,
BEH-BR-221); `packages/core/src/Stops.ts` has each plugin go with the host;
`packages/core/src/Oversight.ts` writes the records of its
callers, and `packages/core/src/internal/rescued.ts` with `packages/core/src/Revisions.ts`
keeps a step that dies from leaving anybody waiting (BEH-BR-107). It waits for a running `reconcile`; what concerns `onFailure: "undo"` is not
implemented.

## BEH-BR-105: Shutdown stops every plugin in reverse dependency order, bounded

> **Invariant:** [INV-BR-005](../invariants.md#inv-br-005-dependents-stop-before-their-providers), [INV-BR-017](../invariants.md#inv-br-017-every-drain-is-bounded-unless-declared-forever)
> **Satisfies:** [URS-BR-008](../urs.md#urs-br-008-shut-down-with-a-report-of-what-failed)

```ts
// illustrative — not type-checked
shutdown(options?: { readonly timeout?: Duration.Input } & OperationOptions):
  Effect.Effect<CloseReport, Unattributed | ReasonRequired | WouldDeadlock>   // never AuditUnavailable or OperationRejected (BEH-BR-110)
```

```
REQUIREMENT: `shutdown` MUST stop every plugin that has a live activation
             scope, dependents before their providers, with independent
             subtrees stopping concurrently. Stops MUST NOT take a
             `concurrency` slot (05 — Activation, BEH-BR-034).
```

What a plugin uses through `Bridger.Host` is no dependency, and orders no stop (CCR-BR-229). A front that serves all realms stops with them. The application takes it away
before the close, by the empty list of its own (18, BEH-BR-153). The host does not guess that from who requires `Bridger.Host`: a plugin of a realm may as well, and would then stop before whoever uses it.

```
REQUIREMENT: The whole shutdown MUST be bounded by `options.timeout`, default
             `BridgerOptions.shutdownTimeout` (default 60 seconds). Each
             plugin's drain MUST follow `drainTimeout`; once half of the limit has
             passed, leases MUST be revoked (BEH-BR-107; CCR-BR-158).
```

```
REQUIREMENT: From the revision in which shutdown begins, a plugin MUST NOT
             enter `starting` and a build or `load` MUST NOT begin: a
             `waiting` plugin MUST NOT move to `starting` when its
             requirements become available (05 — Activation, BEH-BR-033),
             a build slot MUST NOT be granted (BEH-BR-034), a lazy trigger
             MUST NOT apply (27 — Manifest and Lazy Activation,
             BEH-BR-245), and a stop MUST NOT end in `starting`, `waiting`,
             `disabled` or `dormant`.
```

```
REQUIREMENT: The destination of every stop under shutdown MUST be "gone":
             when the stop completes, the plugin MUST be unregistered as
             `remove` unregisters it (06 — Removal, BEH-BR-041), and a
             `plugin-removed` event MUST be emitted. A stop whose cleanup
             fails MUST instead end in `failed` with phase "cleanup"
             (BEH-BR-046) and stay registered. This MUST hold for a stop
             that shutdown begins and for every stop it takes over or
             resumes, whatever that stop's reason and earlier destination:
             an operator operation's, a dependency-loss stop, a runtime
             failure's, an idle return's and a child's.
```

```
REQUIREMENT: In the revision in which shutdown begins, the host MUST:
             - move every `active` plugin to `stopping`, hiding its
               providers from new consumers (06 — Removal, BEH-BR-042) —
               a plugin whose operator operation has a transition step in
               flight once that step has settled (08 — Operation Legality,
               BEH-BR-075);
             - cancel every queued build: a `starting` plugin whose build
               has not begun holds no scope and runs no finalizer, so it
               MUST be unregistered without a stop step, as below
               (04 — States and Snapshots, BEH-BR-026; 05 — Activation,
               BEH-BR-035 moves such a plugin without a stop step too);
             - give every `stopping` entry `reason` "shutdown" and `next`
               "gone" (04 — States and Snapshots, BEH-BR-027);
             - unregister, without a stop step, every plugin with nothing
               to stop — `dormant`, `waiting`, `disabled`, `failed` with
               any phase other than "cleanup", and `starting` with its
               build not begun — emitting a `plugin-removed` event for
               each.
```

```
REQUIREMENT: A build, a `load` and a read of the configuration that run when
             shutdown begins MUST be interrupted at once, and what the build
             has acquired MUST be released within the limits of a cleanup
             (CCR-BR-159). Its outcome, success or
             failure, MUST be discarded and never published
             (05 — Activation, BEH-BR-039). After a successful build the
             plugin MUST close what the build opened through `stopping`, with
             `reason` "shutdown" and `next` "gone". After a failed build or
             `load` nothing is open: the plugin is unregistered without a stop
             step and with no system record, as for a plugin whose build never
             began. A discarded failure under shutdown emits
             `build-finished` with `stale: true` but not `build-flapping`, and MUST NOT be
             logged as an error.
```

```
REQUIREMENT: A plugin unregistered without a stop step MUST appear in no
             `CloseReport` list and MUST get no system record of its own,
             since no stop settles for it (23 — Audit Sink and Record,
             BEH-BR-199): the shutdown's `requested` record ends every
             such registration. Every plugin that shutdown moves through
             `stopping` gets the `system-stop` record of BEH-BR-199 when
             its stop settles. A plugin already `failed` with
             phase "cleanup" when shutdown begins MUST stay registered and
             appear in `CloseReport.failed` (BEH-BR-106).
```

```
REQUIREMENT: Shutdown MUST resume every parked stop — a parked operation or
             a parked system stop (08 — Operation Legality, BEH-BR-074) —
             under its own limits: the drain under `drainTimeout`, then
             revocation once the overall limit has passed (BEH-BR-107). It
             MUST NOT leave any stop parked, and the plugin's snapshot
             `reason` MUST become "shutdown" in the revision in which
             shutdown resumes it (04 — States and Snapshots, BEH-BR-027).
             Each resumption MUST emit a `stop-resumed` event with `by`
             "shutdown" and, when it ends a parked operator intent,
             `endsIntent` (13 — Observability and Diagnostics). An `abort`
             (08, BEH-BR-074) is decided at its linearization point: if it
             linearizes before shutdown begins, the plugin is `active` in
             that revision, the `intent-ended` record is caused by the abort,
             and shutdown stops the plugin as any `active` plugin; if it
             linearizes after, it fails with `HostClosed` and shutdown
             resumes the parked stop as above. A parked intent ends exactly
             once, never with both an abort's and shutdown's `intent-ended`
             record.
```

```
REQUIREMENT: When shutdown resumes a parked operation, the parked operator
             intent MUST end in that revision: its remaining actions MUST
             NOT run, the call that parked it MUST NOT receive a further
             terminal record, the reservations of a parked `replace` MUST be
             released (07 — Replacement and Reactivation, BEH-BR-050), and
             every override change made under the intent MUST revert
             (11 — Configuration, BEH-BR-101). In the same revision the
             host MUST write the system record `intent-ended` with `target`
             the plugin, `endsIntentOf` the `recordId` of the parked call's
             `requested` record, `configChange.paths` of every reverted
             override path (paths only), and as `causationId` the `recordId`
             of the `requested` record of `shutdown` (23 — Audit Sink and
             Record; 22 — Attributable Operations, BEH-BR-190).
```

```
REQUIREMENT: Once shutdown has begun, a drain expiry MUST NOT park or undo any
             stop, whoever began it: every stop is final (08 — Operation
             Legality, BEH-BR-079), so each plugin closes as soon as its own
             dependents have closed and its leases have ended, also while
             another one is still in use. Shutdown MUST take the stop over under its own
             limits, and a call still waiting on that stop MUST complete with
             `HostClosed` (08 — Operation Legality, BEH-BR-075).
```

```
REQUIREMENT: Every stop shutdown drives, including the stops of dependents
             it cascades into, is a stop with no caller: it MUST drain under
             `drainTimeout`, MUST revoke only once the overall shutdown limit
             has passed (BEH-BR-107), MUST NOT park or be undone, and its system records
             MUST carry as
             `causationId` the `recordId` of the `requested` record of
             `shutdown` (22 — Attributable Operations, BEH-BR-190;
             10 — Runtime Failure and Health, BEH-BR-095).
```

```
REQUIREMENT: The base that `Bridger.base({ provides, build })` describes (02 —
             Host Construction, BEH-BR-011) MUST be released only after every
             plugin has stopped. What the caller has made itself and hands
             over as a finished value (`Layer.succeed`) stays the caller's
             to release.
```

```
REQUIREMENT: Shutdown MUST run in the host's own fibers once its intent is
             recorded. Interrupting the caller MUST stop only the caller's
             wait, never the shutdown.
```

```
REQUIREMENT: The limit of the call that began the shutdown MUST count: a call
             that joins it, and the close of the scope, MUST NOT change it.
             A stop that shutdown takes over MUST lose the limit it had,
             also when nobody called for it (10 — Runtime Failure and
             Health, BEH-BR-095): its leases are revoked at the overall
             limit, not at its own (CCR-BR-054).
```

The SPEC states the per-plugin rules for removal; shutdown is the same
dependents-first stop applied to the whole graph, so a provider is still
usable from its dependents' finalizers during shutdown exactly as during a
removal ([06 — Removal](./06-removal.md)).

**Settled here (CCR-BR-032).** Before CCR-BR-032 the snapshot union pointed
at "the destination of shutdown's stop", and this behaviour never named it;
nothing stopped a `waiting` plugin from starting during shutdown when a
build that was running settled, or a queued build from beginning. A
`starting` plugin whose build is still queued is treated like a `waiting`
one — unregistered without a stop step and without a record of its own —
rather than passed through `stopping`, because it holds no scope, and a
stop that closes nothing would write a `system-stop` record for a stop that
never ran. The
destination is "gone", the one end that needs no further operation on a
host that refuses every operation: a stop under shutdown ends as a removal
does, and a stop whose cleanup fails ends as a removal's does, in
`failed(cleanup)`, so the leak stays visible in the final snapshot
(BEH-BR-109) as well as in the report. No plugin starts once shutdown has
begun, so no build can capture a provider that is about to close and no
`waiting` plugin outlives its providers by starting against them. Plugins
with nothing to stop are unregistered in the first revision: they hold no
scope, nothing depends on them, and leaving them registered would show
`waiting` or `disabled` plugins that can never change again. A build already
running is not interrupted, for the reason BEH-BR-039 gives for any stale
build: its scope's finalizers stay in a known state.

```
REQUIREMENT: A `shutdown` called from a fiber that carries a plugin in
             `@bridger/core/CurrentTransition` — one that runs the plugin's
             `build` or `load`, or one of the finalizers of its activation
             scope, or a fiber such a fiber forked and awaits (09 — Leases,
             BEH-BR-088) — MUST fail at once with
             `WouldDeadlock { id, realm }` naming that plugin, MUST NOT begin shutdown or join one in
             progress, and MUST write no record. The check MUST be made
             after attribution and before the `requested` record
             (22 — Attributable Operations, BEH-BR-188), and MUST read
             `CurrentTransition` only, never `@bridger/core/HeldPlugins`.
```

**Settled here.** Because shutdown runs in the host's fibers, a `shutdown`
called from inside a lease callback does not deadlock on its own lease: the
caller waits, the overall limit eventually forces the remaining leases
(including the caller's, which interrupts its wait), and shutdown completes
and delivers its report to `onClose`. A lease callback's `shutdown`
therefore does not fail with `WouldDeadlock`; the check reads the
transition-step reference, which a lease callback does not carry, and not
the lease holders' set (CCR-BR-035). A finalizer is different: it
is never abandoned (BEH-BR-107), so a shutdown waiting for its own
finalizer's stop would wait forever; and a build waiting for a shutdown that
waits for the build would hold the host for a whole `buildTimeout`. Those
callers fail fast instead, as every re-entrant wait does.

**Settled here.** A parked stop waits for an operator call; once shutdown
has begun, every such call fails with `HostClosed`
([08 — Operation Legality](./08-operation-legality.md), BEH-BR-075), so
nothing but shutdown could ever resume it. Shutdown therefore resumes parked
stops of every kind under its own limits and revokes once the overall limit
passes, exactly as it does for any other plugin (CCR-BR-008). For the same
reason no stop parks once shutdown has begun: a stop whose drain expires then
is taken over by shutdown, and a call still waiting on it is answered with
`HostClosed`, since nothing could resume it. A parked intent that shutdown ends
gets its own `intent-ended` record, written when it ends, so the trail shows
that the operator's change will not happen — with the reverted override
paths, if any — before the plugin's `system-stop` record, which is an ordinary
one caused by the shutdown. A drain that expired before shutdown and expires
again during it is reported in `CloseReport.failed` with cause "drain" like
any other.

```
REQUIREMENT: When code that itself holds a lease of a plugin calls `shutdown`, the
             host MUST log a warning that names those plugins, as the shutdown then
             has to wait for that code until its limit (CCR-BR-156).
```

```
REQUIREMENT: What the code of a build fails with once it has been interrupted MUST NOT count as a
             failure of its cleanup; only a defect MAY (CCR-BR-160).
```

## BEH-BR-106: CloseReport reports every failure

> **Invariant:** [INV-BR-018](../invariants.md#inv-br-018-shutdown-reports-every-failure)
> **Satisfies:** [URS-BR-008](../urs.md#urs-br-008-shut-down-with-a-report-of-what-failed)
> **Risk:** [RSK-BR-009](../gxp/03-risk-assessment.md#rsk-br-009)

```ts
interface CloseReport {
  readonly stopped: readonly { readonly id: string; readonly realm: string }[]   // plugins whose scope closed without a cleanup failure
  readonly failed: readonly {
    readonly id: string
    readonly realm: string                            // CCR-BR-037
    readonly cause: "cleanup" | "drain"
    readonly message: string
  }[]
  readonly forced: readonly { readonly id: string; readonly realm: string }[]    // plugins whose leases were interrupted
  readonly durationMs: number                         // measured with the Clock service
  readonly audit:                                     // when the report was produced
    | { readonly state: "unwired" }                   // no AuditSink
    | { readonly state: "recording" | "degraded"      // "degraded": the audit latch was set (BEH-BR-110)
        readonly lastWritten: number }                // highest auditSeq written by then (24)
}
```

```
REQUIREMENT: Every cleanup failure and every drain that did not complete
             within `drainTimeout` during shutdown MUST appear in
             `CloseReport.failed`. A failure MUST NOT be dropped. Every
             entry of `stopped`, `failed` and `forced` MUST name its plugin
             by `id` and `realm` (17 — Realms and Interception, BEH-BR-147;
             CCR-BR-037).
```

```
REQUIREMENT: `failed[].cause` MUST be "cleanup" when closing the plugin's
             scope failed, and "drain" when its leases were still held when
             its drain limit expired. The limit is `drainTimeout`, from the
             moment the plugin's dependents have stopped; `"forever"` never
             expires, and a plugin whose leases the overall limit revokes
             before that is in `forced` alone. What happened before
             shutdown began MUST NOT appear in `forced` or as a "drain"
             (CCR-BR-054).
```

```
REQUIREMENT: `stopped` MUST list the plugins whose stop ended without a
             cleanup failure, in the order they ended, and a plugin whose
             `retryCleanup` was running when shutdown began and left no
             failure: its leak is resolved (CCR-BR-054). When finalizers
             still fail, the plugin is in `failed` as any other leak.
```

```
REQUIREMENT: A plugin already `failed` with phase "cleanup" when shutdown
             begins MUST appear in `failed` with cause "cleanup": its leak is
             still unresolved.
```

```
REQUIREMENT: `durationMs`, and what is left of `shutdownTimeout`, MUST be
             measured with the monotonic time of the `Clock` service
             (24, BEH-BR-209).
```

```
REQUIREMENT: `audit.state` MUST be "unwired" when no `AuditSink` is wired;
             otherwise "degraded" when the host's audit latch is set at the
             moment the report is produced — whether it was set before
             shutdown began or by an audit write that failed during it — and
             "recording" when it is not (CCR-BR-081).
```

```
REQUIREMENT: With an `AuditSink` wired, `audit.lastWritten` MUST be the highest `auditSeq` the sink had accepted
             when the report was produced — the audit position
             `lastWritten` at that moment (24 — Time, Identifiers and
             Sequence, BEH-BR-212), 0 when none had been accepted. It MUST
             NOT be presented as the last record of the host: the
             shutdown's own terminal record is written after the report is
             produced, and the final position MUST be read from
             `HostControls.closed` (24 — Time, Identifiers and Sequence,
             BEH-BR-212), which resolves once the writer has flushed.
```

SPEC.md named this field `phase`, reusing the vocabulary of
`PluginSnapshot.failure.phase` ("build", "activation", "runtime",
"cleanup"). The report's causes are a different and smaller set, and sharing
the name invited a reader to look for "runtime" in it. It is renamed `cause`.

**Settled here.** The three lists are not exclusive. A plugin whose drain
expired is listed in `failed` with cause "drain"; if it is then forced it is
also in `forced`; if its scope then closed cleanly it is also in `stopped`.
A plugin is in `stopped` or in `failed` with cause "cleanup", never both.
Listing a drain shortfall as a failure, even when force then succeeded,
keeps an overrun visible instead of folding it into success.

`audit.lastWritten` (CCR-BR-014) lets an `onClose` handler or the caller of
`shutdown` compare the host's audit position with its store at the moment
the host closes. The prototype showed that the report is produced before the
shutdown's terminal record is written (finding G34), so the field is defined
as the position when the report is produced, not as the host's last number;
`Host.audit.controls` stays readable after close for the final one, and its
`closed` member resolves with it once the final flush has ended
(CCR-BR-037).

## BEH-BR-107: Force after the overall limit

> **Invariant:** [INV-BR-017](../invariants.md#inv-br-017-every-drain-is-bounded-unless-declared-forever)
> **See:** [ADR-BR-015](../decisions/015-leases-one-primitive.md)
> **Satisfies:** [URS-BR-008](../urs.md#urs-br-008-shut-down-with-a-report-of-what-failed)
> **Risk:** [RSK-BR-015](../gxp/03-risk-assessment.md#rsk-br-015)

```
REQUIREMENT: When half of the overall shutdown limit has passed, the host MUST revoke the
             leases still held (callbacks fail with `LeaseRevoked`), MUST
             await their finalizers, MUST close the remaining scopes in
             dependency order, and MUST list each affected plugin in
             `forced`.
```

```
REQUIREMENT: Each revocation MUST be reported as a `lease-revoked` host event
             and, when an `AuditSink` is wired, audited as the system
             transition `lease-revoked` with `causationId` set to the record
             id of the shutdown.
```

```
REQUIREMENT: The host MUST NOT interrupt a finalizer that is still running in
             order to meet the overall limit. It MUST stop waiting for a scope's
             close at its own `closeTimeout` (06 — Removal, BEH-BR-046) or, if that
             is sooner, once the close has had half of what was left of the
             overall limit when it began (CCR-BR-158): the plugin is then
             `failed` with phase "cleanup", listed in `CloseReport.failed`, and
             no resource of that scope is claimed released.
```

```
REQUIREMENT: When a step of the host dies of a defect, of its own or of what
             the application provides, such as a clock or a logger, whoever
             waits for that step MUST still be answered, and a shutdown MUST
             still end (CCR-BR-066):
             - a change that was made is carried on, also when telling of it
               has died;
             - a stop that has closed nothing is begun again, once; when that
               dies too, it has what uses the plugin go, and takes the leases
               on that and on itself back at once, and closes as soon as all
               have ended, also those that another stop has taken back, so
               that no provider closes under it; a closing host waits for them
               no longer than for those of any other stop (CCR-BR-166);
             - the children of a build that has failed or is discarded go
               before it does, and whoever removes a child waits until it has
               gone, as if nothing had died (CCR-BR-166);
             - a limit on the wait for a cleanup is begun again, once, so
               that no provider closes under finalizers that still run as the
               clock has failed; when that dies too, the wait is over, as a
               cleanup that never ends would else keep the host open
               (CCR-BR-188);
             - a build is cleared like one that has failed, with code
               "RuntimeFailed";
             - a run whose close has died, and a cleanup that is run again,
               is `failed` with code "CleanupFailed", as it may still hold
               something; a child that was to go meanwhile, by `unmount` or
               with its parent, goes all the same (CCR-BR-075);
             - when the shutdown itself dies, its callers get the defect.
```

A host that cannot read its clock can tell nobody anything, so what a reader of
snapshots sees last may then be old. That a call and a close come to an end does
not depend on it.

**Settled here.** Effect cannot interrupt a running finalizer, and pretending
a resource was released because a deadline passed would be the false claim
that [RSK-BR-009](../gxp/03-risk-assessment.md#rsk-br-009) warns about. The
host therefore only stops waiting, and records the failure, never a release.
Until CCR-BR-158 a close had its whole `closeTimeout` also in a shutdown, so one
finalizer that hung in each of several plugins kept the host for longer than the
platform gives a process to end. No step may now take more than half of what is
left, so that a cleanup that hangs leaves time for that of its provider.

```
REQUIREMENT: When the application closes the scope of the host, a trail that is broken, or a clock that
             cannot be read, MUST NOT keep the host from closing: it MUST stop every plugin and end
             every wait all the same (CCR-BR-170).
```

## BEH-BR-108: Closing the scope performs the same shutdown

> **Invariant:** [INV-BR-018](../invariants.md#inv-br-018-shutdown-reports-every-failure)
> **Satisfies:** [URS-BR-008](../urs.md#urs-br-008-shut-down-with-a-report-of-what-failed)
> **Risk:** [RSK-BR-009](../gxp/03-risk-assessment.md#rsk-br-009)

```ts
// BridgerOptions
readonly onClose?: (report: CloseReport) => Effect.Effect<void>
```

```
REQUIREMENT: Closing the host's `Scope` (or releasing `Bridger.layer`) MUST
             perform the same shutdown as `shutdown()`.
```

```
REQUIREMENT: In the scope-close path the `CloseReport` MUST be passed to
             `BridgerOptions.onClose` when given, and MUST be logged at error
             level with each failure.
```

```
REQUIREMENT: When an `AuditSink` is wired, the scope-close path MUST hand
             every record queued by the shutdown — its terminal record
             included — to the sink before the audit writer closes, waiting
             at most `auditTimeout`. A record still unwritten when that limit
             passes MUST be logged at error level as lost; since the
             `CloseReport` is produced before this flush, that loss MUST be
             signalled by the error log and by `HostControls.closed`,
             not by `CloseReport.audit`: a lost record that was
             numbered leaves `CloseTail.lastWritten` below
             `CloseTail.lastNumbered`, and a terminal, `rejected` or system
             record still unwritten when the flush ends, whether numbered or
             not, sets the latch, carried as `CloseTail.state`; a
             lost `requested` record never numbered, other than
             `shutdown`'s (BEH-BR-110), is signalled by the error log only
             (24 — Time, Identifiers and Sequence, BEH-BR-212, BEH-BR-213;
             CCR-BR-037, CCR-BR-038).
```

```
REQUIREMENT: When an `AuditSink` is wired and a `reconcile` is running when
             shutdown begins, shutdown — by either path — MUST NOT produce its `CloseReport` or queue
             its own terminal record until that `reconcile`'s parent
             terminal record has been queued (18 — Reconciliation and
             Confluence: `failed` with `HostClosed`; with `onFailure: "undo"`,
             `PartialApply` or `ApplyRolledBack`, 32 — Generic Gate and
             Plan, BEH-BR-326). The wait MUST end no later than when every
             stop under shutdown has settled and the overall shutdown limit
             has passed (BEH-BR-105, BEH-BR-107). When it ends without that
             record, the parent terminal record MUST NOT be written after the
             shutdown's terminal record: the host MUST log it at error
             level as lost, by operation and `correlationId` (the fourth
             exception of 22 — Attributable Operations, BEH-BR-192), and
             set the audit-degraded latch (23 — Audit Sink and Record,
             BEH-BR-205) without publishing a snapshot or emitting an
             event, since the final snapshot has been published, so that
             the report and `CloseTail` say "degraded".
```

```
REQUIREMENT: When an `AuditSink` is wired, shutdown — by either path — MUST
             NOT queue its own terminal record before that of every call
             whose `requested` record was queued, nor before the `rejected`
             record of a call the gate was deciding (CCR-BR-058), and the
             scope-close path
             MUST NOT flush before the terminal record of a running
             `shutdown` is queued. Each wait MUST end after `auditTimeout`.
             A call that finds the host closing when it would queue its
             `requested` record, though it was not at step 1 of BEH-BR-188,
             MUST fail with `HostClosed` and write no record (CCR-BR-057).
```

```
REQUIREMENT: The scope-close path MUST NOT be refusable. It MUST perform
             `shutdown` attributed to `Actor.system` with no reason, and,
             when an `AuditSink` is wired, MUST be audited with operation
             `shutdown` under the same rules as an explicit call
             (BEH-BR-110). It MUST be exempt from the attribution checks
             (`attribution.require` and `attribution.requireReason`;
             22 — Attributable Operations, BEH-BR-189).
```

A scope finalizer cannot fail, so this path has no caller to return a
report to. Applications that must act on cleanup failures call `shutdown()`
before closing the scope; everyone else still gets the failures in
`onClose` and in the log, never nowhere.

**Settled here.** The audit writer is owned by the host scope that is
closing. Without the flush above, the shutdown's terminal record — the last
record of the host's trail (BEH-BR-109) — could still be queued when the writer
stops, and the trail would end with a `requested` record and no outcome. The
host-core prototype lost it this way (URS gap G18, CCR-BR-009). The wait is
bounded by `auditTimeout` because a scope finalizer cannot wait forever on a
sink that is down.

**Settled here (CCR-BR-035).** A `reconcile` interrupted by shutdown ends
with a parent terminal record of its own, which must be written before the
writer closes (18 — Reconciliation and Confluence). Flushing the queue alone
did not order it: the reconcile could queue it after the shutdown's terminal
record, or after the writer closed. Shutdown therefore waits for it before
producing the report, so the trail still ends with the shutdown's terminal
record (BEH-BR-109). The reconcile issues no further action once shutdown
begins and its actions in flight end under shutdown's own limits, so the
wait is normally short; the overall limit bounds it, and a parent record
that misses it is reported as lost rather than written out of order.
Shutdown's own terminal record is still queued last, so the claim of
BEH-BR-109 that the trail ends with it holds.

**Settled here (CCR-BR-037).** Three audit facts can arise after the final
snapshot or after the report: a lost reconcile parent record, a failed
terminal record, and records lost in the close flush. Publishing a snapshot
or an event for them would break the rule that the final snapshot is the
last revision and `closed` the last event, and the report has already been
handed over. They are therefore carried by `HostControls.closed`, which
resolves with a `CloseTail` once the host scope has closed and the flush has
ended (24 — Time, Identifiers and Sequence, BEH-BR-212). Delaying the final
snapshot and the report until after the flush was rejected: it would move
BEH-BR-109's final revision and lengthen every shutdown by the flush.

**Settled here.** (1) `onClose` is called exactly once per host, with the
report of the one shutdown that ran, whether that shutdown was started by
`shutdown()` or by the scope closing. (2) A defect in `onClose` is logged at
error level and does not stop the rest of the close, including release of
the base layer.

**Settled here (CCR-BR-054).** (1) `shutdown` returns its report before
`onClose` has ended, and the close of the scope waits for `onClose`. An
`onClose` that itself calls `shutdown` therefore gets the report instead of
waiting for itself, and one that never ends holds up only the scope. (2) The
failures are logged when the scope's close began the shutdown. When a call
did, its caller holds the report; a failed cleanup is logged at once in either
case.

## BEH-BR-109: After shutdown starts, operations fail with HostClosed

> **Invariant:** [INV-BR-011](../invariants.md#inv-br-011-every-state-and-operation-pair-has-a-defined-outcome)
> **Satisfies:** [URS-BR-008](../urs.md#urs-br-008-shut-down-with-a-report-of-what-failed)

```
REQUIREMENT: Once shutdown has started, every Host operation that has
             `HostClosed` in its error union MUST fail with `HostClosed`,
             including `awaitIdle`, `requireActive` and `inspect`. An
             `awaitIdle` or `requireActive` already waiting when shutdown
             begins MUST complete with `HostClosed`.
```

```
REQUIREMENT: A `shutdown` call made while a shutdown is in progress MUST
             join it and receive the same `CloseReport` (recorded with a
             `joined` terminal record when an `AuditSink` is wired) —
             except a call refused with `WouldDeadlock` (BEH-BR-105), which
             joins nothing and writes no record.
```

```
REQUIREMENT: A `shutdown` call made after shutdown has completed MUST return
             the original `CloseReport` and MUST write no audit record: the
             audit writer has already closed.
```

```
REQUIREMENT: The final snapshot MUST be the last revision the host
             publishes: the revision in which the last stop under shutdown
             settles, or, when shutdown has nothing to stop, the revision
             in which it begins (BEH-BR-105). The host MUST publish it
             before it produces the `CloseReport`, and MUST publish no
             revision after it. Its `plugins` MUST hold exactly the plugins
             in `failed` with phase "cleanup" — each listed in
             `CloseReport.failed` with cause "cleanup" (BEH-BR-106) — and
             no other plugin, and its `availableServiceIds` lists MUST NOT
             name a service provided by a plugin. The audit latch set after
             it (BEH-BR-108, BEH-BR-110) publishes no revision and emits no
             event (23 — Audit Sink and Record, BEH-BR-205); it is reported
             by `CloseReport.audit` when set before the report is
             produced, and always by `HostControls.closed`.
```

```
REQUIREMENT: `changes` MUST emit the final snapshot and then end when the
             host closes. `events` MUST emit `closed`, after every
             `plugin-removed` event of the shutdown, and then end.
             `snapshot` MUST keep returning the final snapshot.
```

SPEC.md's signatures for `awaitIdle` and `inspect` omitted `HostClosed`;
both are corrected here, since neither has anything meaningful to wait for or
inspect on a closed host. `use`, `useAll` and `lease` fail with
`ServiceUnavailable` instead ([09 — Leases](./09-leases.md)).

**Settled here.** A `shutdown` after completion returns the original report
rather than `HostClosed`, so a dispose path that calls `shutdown()` twice
never loses the report (BEH-BR-111). It writes no record, because the audit
writer closed with the host; the trail of that host ends with the terminal
record of the shutdown that ran.

## BEH-BR-110: Shutdown is always permitted, even with the audit latch set

> **Invariant:** [INV-BR-029](../invariants.md#inv-br-029-the-audit-degraded-latch-blocks-operator-mutations)
> **See:** [ADR-BR-031](../decisions/031-audit-failure-policy.md), [ADR-BR-032](../decisions/032-operation-gate.md)
> **Satisfies:** [URS-BR-008](../urs.md#urs-br-008-shut-down-with-a-report-of-what-failed), [URS-BR-023](../urs.md#urs-br-023-prevent-a-change-that-cannot-be-recorded)
> **Risk:** [RSK-BR-004](../gxp/03-risk-assessment.md#rsk-br-004)

```
REQUIREMENT: `shutdown` MUST skip the audit latch check: it MUST NOT be
             refused because the latch is set.
```

```
REQUIREMENT: `shutdown` MUST NOT be gated: the `OperationGate` MUST NOT be
             consulted for it, and it MUST NOT fail with
             `OperationRejected`.
```

```
REQUIREMENT: When an `AuditSink` is wired, `shutdown` MUST attempt its
             `requested` and terminal records. A failure to write either MUST
             NOT refuse or abort the shutdown; it MUST set the latch (event
             `audit-degraded`, unless the final snapshot has been published:
             then without a snapshot or an event, BEH-BR-109) and be logged
             at error level. A failure known when the report is produced
             MUST be reported as `CloseReport.audit.state` "degraded"; the
             terminal record, and any record lost in the close flush, are
             written after the report is produced, and their loss MUST be
             signalled as BEH-BR-108 states, never by the report: by the
             error log; by `HostControls.closed` with
             `CloseTail.state` "degraded" for a terminal, `rejected` or
             system record, or this shutdown's `requested` record, numbered
             or not; with `lastWritten` below `lastNumbered` for a numbered
             record; and by the error log alone for any other `requested`
             record never numbered (24 — Time, Identifiers and Sequence,
             BEH-BR-212, BEH-BR-213; CCR-BR-037, CCR-BR-039). `shutdown`
             MUST NOT fail with `AuditUnavailable`.
```

```
REQUIREMENT: An explicit `shutdown()` call MUST still pass the attribution
             check (`Unattributed`, `ReasonRequired`); a call refused there
             MUST change nothing.
```

The audit latch ([23 — Audit Sink and Record](./23-audit-sink-and-record.md))
exists to stop operator changes that cannot be recorded. Shutdown is the one
change that cannot be prevented anyway — closing the scope performs it
regardless — and refusing the explicit call would only push the application
onto the scope-close path, where the `CloseReport` reaches no caller. So the
latch never blocks it, and an unwritable audit record is reported loudly
rather than turned into a refusal.

Stopping is the safe direction; refusing to stop is not. A gate that could
refuse `shutdown` would add nothing either, since closing the scope stops
the host regardless. `audit` in the report puts the one fact a
reviewer of the shutdown most needs — that its audit trail may be
incomplete — in the value the caller already receives.

**Settled here.** For `shutdown` only, this behaviour overrides the
step order of [22 — Attributable Operations](./22-attributable-operations.md)
(BEH-BR-188: latch check, gate, refusal on an unwritable `requested` record)
and the rule that every mutating operation's error union carries all four GxP
errors: `shutdown`'s union is `Unattributed | ReasonRequired | WouldDeadlock`,
the last only from a build, `load` or finalizer fiber (BEH-BR-105). Attribution
still applies to the explicit call because it is the consumer's own policy,
not a failure of the audit channel. The scope-close path is attributed to
`Actor.system` (BEH-BR-108) and is exempt from `attribution.require` and
`attribution.requireReason`, so it never fails them: otherwise either option
would refuse `Actor.system` or the missing reason, and the host scope could
not close.

## BEH-BR-111: Hosting through ManagedRuntime — force the build, shut down before dispose

> **See:** [ADR-BR-009](../decisions/009-managedruntime-hosting.md)
> **Satisfies:** [URS-BR-018](../urs.md#urs-br-018-host-plugins-from-code-that-does-not-use-effect), [URS-BR-008](../urs.md#urs-br-008-shut-down-with-a-report-of-what-failed)

```ts
const runtime = ManagedRuntime.make(Bridger.layer(options))   // layer is built lazily on first use
await runtime.context()                                        // forces the build without running an effect (prototype E3b)
const report = await runtime.runPromise(Bridger.Host.use((host) => host.shutdown()))
await runtime.dispose()                                        // releases the layer; the runtime cannot be reused
```

```
REQUIREMENT: An application that is not an Effect program MUST hold the host
             through `ManagedRuntime.make(Bridger.layer(options))`.
```

```
REQUIREMENT: Because a `ManagedRuntime` builds its layer lazily on first use,
             an adapter that promises "ready after the initial snapshot" MUST
             force the build and await the first `snapshot` before
             resolving.
```

```
REQUIREMENT: An adapter's dispose MUST call `host.shutdown()` first, surface
             its `CloseReport`, and only then call `runtime.dispose()`.
```

```
REQUIREMENT: A disposed runtime MUST NOT be reused.
```

`dispose()` runs scope finalizers, which cannot fail, so a cleanup failure
during dispose alone would be logged and never returned. Calling `shutdown()`
first is what keeps the report. A base-layer build failure surfaces at the
forced build rather than at some later first use, where it would be
misattributed to whatever call happened to come first.

## BEH-BR-112: The runtime holds the static part only

> **See:** [ADR-BR-009](../decisions/009-managedruntime-hosting.md)
> **Satisfies:** [URS-BR-018](../urs.md#urs-br-018-host-plugins-from-code-that-does-not-use-effect)
> **Risk:** [RSK-BR-001](../gxp/03-risk-assessment.md#rsk-br-001)

```
REQUIREMENT: The runtime's `R` MUST contain only `Bridger.Host` and the
             application's base services. Plugin services MUST NOT appear in
             `R`; they MUST be reachable only through `host.use`, `useAll`
             and `lease`.
```

```
REQUIREMENT: The runtime is per application. A plugin MUST NOT create its own
             `ManagedRuntime`; it MUST use its activation `Scope` and
             `Plugin.Runtime`, so that its resources stay inside the
             activation scope.
```

This is a design rule, not a limitation: it is what lets plugins leave. A
plugin service placed in a long-lived runtime's context could be called after
its plugin was removed, with no lease to stop the provider closing under the
call. A plugin-owned runtime would hold resources outside the activation
scope, where removal cannot reach them.

---

_Previous: [11 — Configuration](./11-configuration.md)_ · _Next: [13 — Observability and Diagnostics](./13-observability-and-diagnostics.md)_
