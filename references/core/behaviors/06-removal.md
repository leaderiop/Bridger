# 06 — Removal

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-BEH-06                                               |
> | Revision       | 0.22                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.22 (2027-01-01): BEH-BR-047: an acknowledged leak names the stop in which it arose; one of two removals is enough to acknowledge it (CCR-BR-217)<br>0.21 (2027-01-01): Source: the `label` of a cause exists (CCR-BR-213)<br>0.20 (2026-12-31): BEH-BR-045: "revoke" ends also with a holder that does not, and `DrainTimeout` names the holders (CCR-BR-170)<br>0.19 (2026-12-30): BEH-BR-045: "revoke" ends a build that runs (CCR-BR-162)<br>0.18 (2026-12-29): BEH-BR-042, 043, 045: a stop drains as a whole before anything closes, and a drain that times out is undone unless the call says otherwise; `StopOptions` (CCR-BR-110) (CCR-BR-109)<br>0.17 (2026-12-29): Source: `Operations.ts` (CCR-BR-094)<br>0.16 (2026-12-29): Source: `Stops.ts` (CCR-BR-092)<br>0.15 (2026-12-29): `unmount` belongs to the handle of a child (CCR-BR-078)<br>0.14 (2026-12-28): Source: who has to stop first (CCR-BR-070)<br>0.13 (2026-12-28): BEH-BR-046 what counts as a cleanup failure of a failed build; a close that timed out keeps the causes known by then (CCR-BR-064)<br>0.12 (2026-12-28): Source: children exist (CCR-BR-063)<br>0.11 (2026-12-28): Source (CCR-BR-051)<br>0.10 (2026-12-28): `remove` exists (CCR-BR-049)<br>0.9 (2026-12-27): Source exists in part (CCR-BR-046)<br>0.14 (2026-11-22): BEH-BR-047 `retryCleanup` re-runs the failed finalizers of the activation's layers (improvement report 03, R8)<br>0.13 (2026-11-22): BEH-BR-046 a plugin definition may override `closeTimeout` (improvement report 03, R1)<br>0.12 (2026-11-22): BEH-BR-047 `retryCleanup` is the one operation a `failed(cleanup)` plugin accepts besides `remove` (improvement report 03, R8)<br>0.11 (2026-11-22): BEH-BR-046 and BEH-BR-047 `CleanupError`, the failure and the `leak-acknowledged` error list every failed finalizer in `causes` (improvement report 03, R2, T3)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-beh-06) |

---

This file specifies `remove` and the stop path every other stopping operation
reuses: hiding a provider from new consumers, stopping dependents before their
provider, the spatial guarantee that a dependent can still use its provider in
its own finalizers, lease draining at the point where it meets removal, and
what happens when cleanup fails — including the settled rule that removing a
plugin whose cleanup failed acknowledges the leak rather than retrying the
cleanup. It converts the `remove` paragraph of the SPEC.md section "Host
interface", rules 4 and 6 and the cleanup-failure paragraph of "State and
lifecycle", and the subsection "Removal ordering". Lease drain, its limit and
re-entrancy are converted in [09 — Leases](./09-leases.md); shutdown in
[12 — Shutdown and Hosting](./12-shutdown-and-hosting.md). This file owns
BEH-BR-041–048 and uses all eight.

Source: `packages/core/src/Lifecycle.ts`, `packages/core/src/Resolver.ts` (who has
to stop first), `packages/core/src/Stops.ts` (how a stop goes, under whose limits,
and how a run ends), `packages/core/src/Operations.ts` (the call) and
`packages/core/src/Host.ts` (the members)
implement `remove`, on the host and on a handle (BEH-BR-041 to 047). Attribution,
the gate and the audit trail are those of files 22 and 23.

`remove` is a mutating operation. Like every such operation it is attributed,
gated and audited as specified in
[22 — Attributable Operations](../behaviors/22-attributable-operations.md) and
[23 — Audit Sink and Record](../behaviors/23-audit-sink-and-record.md); those
rules are not repeated here.

## BEH-BR-041: remove stops a plugin and unregisters it after cleanup

> **See:** [ADR-BR-006](../decisions/006-one-instance-per-id-per-realm.md)
> **Satisfies:** [URS-BR-002](../urs.md#urs-br-002-remove-or-replace-a-plugin-safely-while-it-is-in-use)
> **Risk:** [RSK-BR-004](../gxp/03-risk-assessment.md#rsk-br-004)

```ts
// illustrative — not type-checked
remove(ref: PluginRef, options?: StopOptions):
  Effect.Effect<void,
    | UnknownPlugin | CleanupError | DrainTimeout | WouldDeadlock | HostClosed
    | Unattributed | ReasonRequired | AuditUnavailable | OperationRejected>
```

```
REQUIREMENT: `remove` MUST stop the plugin, if it has a live activation,
             through the stop path of this file, and MUST unregister its
             definition only after its cleanup has completed successfully.
```

```
REQUIREMENT: `remove` MUST complete successfully only once the plugin has no
             snapshot entry. Its provider slots, configuration override and
             ID MUST be released in that same revision, and a
             `plugin-removed` event MUST be emitted.
```

```
REQUIREMENT: Dependents of the removed plugin MUST remain installed, except
             its children, which MUST be removed (14 — Children and Groups,
             BEH-BR-125). Each other dependent that was `starting` or
             `active` MUST end `waiting` with the lost keys in
             `missingServiceIds`, except where its own stop ends otherwise:
             a cleanup that fails ends
             `failed` with phase "cleanup" (BEH-BR-046). `dormant`,
             `waiting`, `failed` and `disabled` dependents MUST keep their
             state; a `stopping` dependent ends as 08 — Operation Legality,
             BEH-BR-079, gives.
```

```
REQUIREMENT: The outcome of `remove` in each state, and against an operation
             already in flight, MUST be as given by the tables of
             08 — Operation Legality.
```

A dependent is not removed with its provider: it was installed independently,
may be configured independently, and will start again by itself when another
provider of the key is installed
([05 — Activation](./05-activation.md)). Removal releases the ID, so the same
ID can be installed again at once.

From a state with no live scope — `waiting`, `failed` (other than phase
"cleanup") or `disabled` — removal has nothing to stop and unregisters at
once. From `starting`, the plugin passes through `stopping`: a running build
settles first and its result is discarded
([05 — Activation](./05-activation.md), BEH-BR-039), and a plugin still
queued for a build slot has nothing to close, so its stop completes at once
([04 — States and Snapshots](./04-states-and-snapshots.md)).

## BEH-BR-042: A provider is hidden from new consumers as soon as removal begins

> **Invariant:** [INV-BR-006](../invariants.md#inv-br-006-a-leased-provider-does-not-close-under-its-lease)
> **Satisfies:** [URS-BR-005](../urs.md#urs-br-005-never-lose-a-provider-in-the-middle-of-a-call)
> **Risk:** [RSK-BR-001](../gxp/03-risk-assessment.md#rsk-br-001)

```
REQUIREMENT: In the revision in which a removal begins, the plugin MUST
             become `stopping` and its provided services MUST become
             unavailable to new consumers: they leave `availableServiceIds`,
             new leases on them fail with `ServiceUnavailable`, and no
             plugin may begin a build that captures them. The same MUST
             happen in the same revision to every `active` plugin that
             depends on it, at any depth, its children included
             (08 — Operation Legality, BEH-BR-079). They MUST NOT become
             available again except when the stop is undone (BEH-BR-045).
```

```
REQUIREMENT: Leases admitted before the removal began, and the captured
             bindings of existing dependents, MUST remain usable until they
             are released through the steps of BEH-BR-043.
```

Hiding first is what makes the removal finite: from that revision on, the set
of things holding the provider can only shrink. A provider still visible to new
consumers while it waits for old ones to finish could be held open
indefinitely by a steady stream of new calls.

## BEH-BR-043: Dependents stop before their provider

> **Invariant:** [INV-BR-005](../invariants.md#inv-br-005-dependents-stop-before-their-providers), [INV-BR-006](../invariants.md#inv-br-006-a-leased-provider-does-not-close-under-its-lease)
> **Satisfies:** [URS-BR-002](../urs.md#urs-br-002-remove-or-replace-a-plugin-safely-while-it-is-in-use), [URS-BR-005](../urs.md#urs-br-005-never-lose-a-provider-in-the-middle-of-a-call)
> **Risk:** [RSK-BR-001](../gxp/03-risk-assessment.md#rsk-br-001)

```mermaid
sequenceDiagram
    participant App as Application
    participant Host as Bridger Host
    participant Providers as Provider table
    participant Audit as Audit activation
    participant Logger as Logger activation

    App->>Host: remove logger plugin
    Host->>Providers: hide Logger and Audit from new consumers
    Host->>Audit: await active leases
    Host->>Logger: await active leases
    Note over Host,Logger: both have drained: from here on nothing is undone
    Host->>Audit: close scope and run finalizers
    Audit-->>Host: cleanup complete
    Host->>Logger: close scope and run finalizers
    Logger-->>Host: cleanup complete
    Host->>Providers: remove Logger binding
    Host->>Audit: transition to waiting
    Host-->>App: Logger removed and Audit waiting
```

```
REQUIREMENT: Before a provider's activation scope begins to close, the host
             MUST stop every live dependent of it — every plugin that
             captured one of its services, every child plugin, which is
             removed as a dependent (14 — Children and Groups, BEH-BR-125),
             and every `whenAvailable` block that holds one of its services
             (15 — Optional and Reactive Dependencies) — transitively, in
             reverse dependency order.
```

```
REQUIREMENT: Stopping one plugin MUST consist of: becoming `stopping` and
             blocking new leases and dependents; waiting for its leases to
             drain (09 — Leases); closing its activation scope, which runs
             its finalizers last-in-first-out. A provider's scope MUST NOT
             begin to close until every dependent's scope has closed and
             every lease on the provider has ended or been revoked.
```

```
REQUIREMENT: When an operator call drives the stop, no scope MUST begin to
             close until the plugin and every plugin that has to close
             before it have drained (08 — Operation Legality, BEH-BR-079).
             A stop with no caller at its root cannot be undone, so
             there each plugin MUST close as soon as its own dependents have
             closed and its own leases have ended.
```

```
REQUIREMENT: Stops of independent subtrees MAY run concurrently, without
             limit; stops along one dependency path MUST NOT. A stop MUST
             NOT take or wait for a `concurrency` slot, which bounds builds
             only (05 — Activation, BEH-BR-034; 08 — Operation Legality,
             BEH-BR-078).
```

```
REQUIREMENT: Each dependent stopped because its provider is leaving MUST
             show `stopping` with `reason` "dependency-loss", and MUST then
             go to `waiting`, or to `starting` when a replacement provider
             is already available (07 — Replacement and Reactivation),
             except where its stop ends otherwise: a cleanup that fails ends `failed` with phase "cleanup"
             (BEH-BR-046), and a move into `starting` that a wired
             `RefusalList` refuses ends `disabled` with reason
             "refused-digest" (05 — Activation, BEH-BR-033). A child of the
             leaving provider MUST instead be removed, whatever services it
             holds (14 — Children and Groups, BEH-BR-125); if its cleanup
             fails it is recorded `failed` with phase "cleanup" and then
             unregistered by the system acknowledgement (BEH-BR-047; 14,
             BEH-BR-121). A child whose removal or
             take-over its sub-scope close or `unmount` began before the
             provider's stop is not removed again: the cascade waits for
             that removal and starts none of its own, and only shutdown
             takes it over (14, BEH-BR-121; CCR-BR-041). Under shutdown
             every such stop ends "gone" instead (12 — Shutdown and
             Hosting, BEH-BR-105), a child whose cleanup fails staying
             registered `failed` (cleanup).
```

Closing a provider first would leave each dependent holding a captured
service whose resources are gone, and the dependent's own finalizers — which
often need that service, to flush a buffer or deregister — would fail or,
worse, act on a closed resource. Dependents-first is Cordis's guarded
withdrawal, made bounded by the drain limit. Draining everything before
closing anything is what makes that limit harmless: as long as one caller
still holds a lease, every plugin that would stop still has its scope open and
can go on as if nothing had been asked.

A child plugin removed because its parent stops is a consequence of the
parent's activation, not an operator decision: it is audited as a
`system-stop` whose `causationId` is the cascade root's record, as
[22 — Attributable Operations](../behaviors/22-attributable-operations.md)
(BEH-BR-190) gives it — when the parent was stopped directly by an operator
call, that call's `requested` record. Children are removed as dependents,
before the parent's scope begins to close, never by the parent's own
finalizers.

## BEH-BR-044: The spatial guarantee

> **Invariant:** [INV-BR-005](../invariants.md#inv-br-005-dependents-stop-before-their-providers)
> **Satisfies:** [URS-BR-005](../urs.md#urs-br-005-never-lose-a-provider-in-the-middle-of-a-call)
> **Risk:** [RSK-BR-001](../gxp/03-risk-assessment.md#rsk-br-001)

```
REQUIREMENT: A dependent MUST be able to use the provider services it
             captured from within its own finalizers, and every such use
             MUST observe the provider's scope still open.
```

```
REQUIREMENT: The provider's binding MUST be removed from the provider table
             only after the provider's own cleanup has completed.
```

This is the guarantee the ordering exists for: in the example, `Audit` can
write a final record through its committed `Logger` binding while it closes,
and `Logger` closes only after `Audit` has released it. Within each scope,
finalizers run in last-in-first-out order, so a plugin's own resources are
also released in the reverse of the order it acquired them.

## BEH-BR-045: A drain that times out is undone, unless the call says otherwise

> **Invariant:** [INV-BR-017](../invariants.md#inv-br-017-every-drain-is-bounded-unless-declared-forever)
> **See:** [ADR-BR-015](../decisions/015-leases-one-primitive.md)
> **Satisfies:** [URS-BR-010](../urs.md#urs-br-010-detect-a-plugin-that-waits-forever)
> **Risk:** [RSK-BR-015](../gxp/03-risk-assessment.md#rsk-br-015)

```
REQUIREMENT: `drain` (default `BridgerOptions.drainTimeout`) MUST limit how
             long `remove` waits, once for the whole call, until neither the
             plugin nor any plugin that has to stop with it is in use. When
             it passes first, `onDrainTimeout` MUST decide (08 — Operation
             Legality, BEH-BR-074):
             - "abort" (default): everything that stopped for the call
               MUST return to `active` in one revision, in the activation it
               had, and `remove` MUST fail with `DrainTimeout`, its `stop`
               `{ state: "undone" }`. Where a plugin cannot return, because
               a provider or its parent stops as well, it MUST be parked
               instead, and `stop` says so;
             - "park": everything that stopped for the call MUST stay
               `stopping`, hidden from new consumers and parked, and
               `remove` MUST fail with `DrainTimeout`, its `stop`
               `{ state: "parked", because: "asked" }`;
             - "revoke": the leases that are left MUST be revoked
               (09 — Leases, BEH-BR-086), and the removal MUST go on.
               When a holder has not ended `closeTimeout` later, `remove`
               MUST fail with `DrainTimeout`, its `stop`
               `{ state: "parked", because: "still-in-use" }` (CCR-BR-170).
             The same MUST hold for every operation that stops a plugin —
             `replace`, `restart`, `reconfigure` and `disable`.
```

```
REQUIREMENT: When `remove` fails with `DrainTimeout`, no scope MUST have
             begun to close, and except after "revoke" no lease MUST have been interrupted. Only
             the call under whose options the drain ran MUST fail, with
             those that joined it; another call that waits for one of the
             same plugins goes on (08, BEH-BR-079).
```

```
REQUIREMENT: A `remove` that would wait for a lease held by its own fiber,
             or by a fiber that inherited the held-plugin reference, MUST
             fail at once with `WouldDeadlock { id, realm }` and change nothing
             (09 — Leases).
```

```
REQUIREMENT: `DrainTimeout { id, realm, leases, holders, target?, stop }` MUST name,
             in `id` and `realm`, the plugin that was still in use or whose
             running build or close the call was waiting for; it is a
             dependent of the named plugin when that one held the call up
             (08 — Operation Legality, BEH-BR-079). `target` MUST name the
             plugin the call named, as the record `{ id, realm }`
             (17 — Realms and Interception, BEH-BR-147), and MUST be
             present exactly when it differs from the plugin `id` and
             `realm` name. `leases` MUST be the number of leases that held
             the call up, and 0 when it was waiting for a build. `stop` MUST
             say what became of the stop, as above. A `Generation` that
             does not drain has an error of its own,
             `GenerationDrainTimeout` (20 — Generation).
```

```
REQUIREMENT: The limit MUST run while the call waits for the build of a
             dependent too. When it expires then, "abort" and "park" MUST
             fail the call, naming that dependent, whose build goes on:
             it comes up as if the removal had not been asked for, or joins
             the parked stop (05 — Activation, BEH-BR-039). With "revoke"
             there is nothing to revoke, and the wait MUST continue under
             `buildTimeout`, as it MUST in a cascade with no caller at its
             root.
```

```
REQUIREMENT: Once everything has drained, `remove` MUST NOT fail with
             `DrainTimeout` any more. A lease that shows up on a plugin that
             waits to close, taken by code that outlives the plugin that
             started it, MUST be revoked after another
             `BridgerOptions.drainTimeout` (08, BEH-BR-079).
```

How the stop of a dependent is ordered against an operation already in flight
on that dependent is specified in
[08 — Operation Legality](./08-operation-legality.md) (BEH-BR-079, BEH-BR-080).
A cascading call's total wait is therefore bounded by its own drain limit,
once, however many plugins stop with the one it named; it is not the sum of
theirs, nor of another call's limits, since its own limit runs while it waits.
Each stop on the longest path then
adds at most `closeTimeout` for closing its scope (BEH-BR-046; "forever" only
when declared, and then the bound assumes finalizers that return).
What happens to a parked removal, and how a
repeated call resumes it, is specified in
[08 — Operation Legality](./08-operation-legality.md); how "revoke" takes
leases back, and why that is reported and audited, in [09 — Leases](./09-leases.md).
Revoking interrupts work that may be mid-write (RSK-BR-015), which is why it is
never the default.

**Settled here.** `DrainTimeout` names, in `id`, the plugin whose leases did
not drain, and, in `target`, the plugin the call named when the two differ
(CCR-BR-008). A caller that removed `Logger` and is told `Audit` did not drain
can see both without parsing a message. The cascading call's own drain limit
runs while it waits for a dependent's step, so a dependent's `drain: "forever"`
operation cannot hold another operator's call without bound; when the step is
a build, `leases` is 0, since nothing was left to drain. When the call fails,
every stop it was driving is undone or parks with it: a dependency-loss stop it started
that stayed running with no call driving it could otherwise wait for a step
that nobody would ever resume.

**Settled here (CCR-BR-109).** SPEC.md leaves a plugin whose drain timed out
`stopping`. The caller that gave up then left it out of service, and its
dependents had already stopped for nothing. Undoing is the default because it
is what a failed call means everywhere else in this interface: it changed
nothing. A caller that means to finish the removal later says "park", and one
that must finish it now says "revoke".

```
REQUIREMENT: With "revoke", a build of the plugin that the call names MUST be interrupted when `drain` has
             passed, and what it had acquired MUST be released before the call goes on. With
             "abort" and "park" the call MUST wait for the build, within `buildTimeout`
             (CCR-BR-162).
```

A new version that hung while it started held up its own rollback for a minute, whatever limit the call gave.

```
REQUIREMENT: `holders` of `DrainTimeout` MUST say who has the leases that it counts, as `inspect` does
             (13, BEH-BR-118), and its message MUST name them (CCR-BR-170).
```

## BEH-BR-046: A cleanup failure is reported, never hidden

> **Invariant:** [INV-BR-007](../invariants.md#inv-br-007-failure-is-sticky)
> **Satisfies:** [URS-BR-006](../urs.md#urs-br-006-recover-from-failure-explicitly-and-never-silently)
> **Risk:** [RSK-BR-009](../gxp/03-risk-assessment.md#rsk-br-009)

```
REQUIREMENT: When closing a plugin's activation scope fails, the host MUST
             still treat the scope as closed and the plugin's services as
             unpublished, MUST record the plugin `failed` with phase
             "cleanup" and a message, and MUST keep it registered.
```

```
REQUIREMENT: The host MUST report every failure of the close, not the first
             alone: `CleanupError`, the `failure` of the `failed` snapshot
             entry with phase "cleanup", and the `error` of a
             `leak-acknowledged` record carry `causes`, one
             `{ message, label? }` for each finalizer that failed, in the
             order the finalizers ran (last acquired first), and `message`
             equals the first of them. `label` names the resource when it was
             acquired through `Plugin.Runtime.acquire` (13 — Observability and
             Diagnostics, BEH-BR-119) and is otherwise absent. A close that
             timed out adds one cause naming the limit, first, to the
             failures known by then (CCR-BR-064).
```

```
REQUIREMENT: When a build fails, only what its finalizers threw is a cleanup
             failure. A second typed failure, of a step that ran beside the
             first, MUST NOT be reported as a leak. The time the children of
             a build that timed out take to go MUST NOT count as
             `closeTimeout` of that build's own finalizers. What a layer
             leaked that the plugin recovered from, so that its build
             succeeded, MUST be logged as a warning (CCR-BR-064).
```

```
REQUIREMENT: Closing one activation scope MUST be bounded by
             `BridgerOptions.closeTimeout` (default 30 seconds; "forever" only
             when stated explicitly, 02). When it expires with a finalizer
             still running, the host MUST stop waiting, MUST treat the close
             as failed as above with a message that names the limit
             ("close timed out after N ms"), MUST NOT claim any resource of
             that scope released, and MUST leave the plugin registered with its
             slot reserved. The host MUST NOT interrupt the finalizer: the
             close continues detached from the host's steps, and its late
             completion changes nothing recorded. A plugin definition MAY set
             its own `closeTimeout` (01), which then replaces the host's for
             that plugin's scope; `"forever"` is accepted only when stated.
```

```
REQUIREMENT: A `remove` whose own target's cleanup failed MUST fail with
             `CleanupError { id, realm, message, causes }` and MUST NOT unregister the
             plugin.
```

```
REQUIREMENT: The host MUST NOT claim, in any snapshot, event, log or audit
             record, that a resource whose finalizer failed has been
             released or recovered.
```

```
REQUIREMENT: When a dependent's cleanup fails during the removal of its
             provider, the dependent MUST be recorded `failed` with phase
             "cleanup", and the removal of the provider MUST continue. The
             provider's `remove` MUST NOT fail because of the dependent.
```

Effect runs every finalizer of a scope even when one fails, so after a failed
close nothing more can be released through the scope: the services are gone,
and whatever the failing finalizer was responsible for may have leaked. The
plugin stays registered in phase "cleanup" so that the leak stays visible and
its provider slot stays reserved — a replacement that would reacquire the same
external resource is withheld until the application has dealt with it
([08 — Operation Legality](./08-operation-legality.md)).

**Settled here.** SPEC.md does not say what a provider's `remove` reports when
a *dependent's* cleanup fails. The dependent's scope has closed (all its
finalizers ran), so the provider is no longer used by it and may close; the
failure belongs to the dependent and is recorded on it as sticky state and as
its own `system-stop` audit record. Failing the provider's `remove` would tell
the caller their removal had not happened when it had.

## BEH-BR-047: Removing a plugin whose cleanup failed acknowledges the leak

> **Invariant:** [INV-BR-011](../invariants.md#inv-br-011-every-state-and-operation-pair-has-a-defined-outcome)
> **See:** [ADR-BR-013](../decisions/013-total-operation-legality.md)
> **Satisfies:** [URS-BR-006](../urs.md#urs-br-006-recover-from-failure-explicitly-and-never-silently)
> **Risk:** [RSK-BR-009](../gxp/03-risk-assessment.md#rsk-br-009)

```
REQUIREMENT: `remove` of a plugin in `failed` with phase "cleanup" MUST
             unregister it and MUST NOT attempt to run its cleanup again.
```

```
REQUIREMENT: Such a removal MUST be reported as an acknowledgement of a
             leak, never as a successful cleanup: the host MUST log at
             warning level that the leak recorded for that plugin was
             acknowledged by this removal, with the original cleanup message and every cause.
```

```
REQUIREMENT: Until it is removed, a plugin in `failed` with phase "cleanup"
             MUST refuse every other operation that names it, except
             `retryCleanup`, which re-runs the finalizers of the activation's
             layers that failed, as given in
             08 — Operation Legality (BEH-BR-074).
```

```
REQUIREMENT: The host MUST acknowledge a leak itself — the system
             acknowledgement — exactly when one of these removals, not
             under shutdown, causes or meets a plugin `failed` with phase
             "cleanup", and on no other path:
             - the removal of a child by the system: by its parent's stop
               (a failed activation included), by the close of the
               sub-scope it was mounted under, by
               `ChildHandle.unmount`, or by a take-over (14 — Children
               and Groups, BEH-BR-121, BEH-BR-125, BEH-BR-126), whether
               its cleanup fails in that removal or the removal meets it
               already `failed` (cleanup);
             - a prune `remove` of a `reconcile` with
               `pruneAcknowledgeLeaks: true` whose own target's cleanup
               fails (18 — Reconciliation and Confluence, BEH-BR-155):
               the prune every realm family and ephemeral realm makes to
               empty a realm before retiring it — idle eviction,
               `family.evict`, `family.reset`, the family's scope close
               and an ephemeral teardown (33 — Realm Families, BEH-BR-329,
               BEH-BR-333, BEH-BR-336).
             An operator call whose own target's cleanup fails without that
             option keeps the plugin registered (BEH-BR-046), and an
             operator `remove` of a plugin already `failed` (cleanup) is the
             operator acknowledgement of the first requirement, never this
             one. Under shutdown the plugin stays registered (12 — Shutdown
             and Hosting, BEH-BR-105); whether shutdown has begun is decided
             in the revision the acknowledgement would be made.
```

```
REQUIREMENT: The system acknowledgement MUST be made within the plugin's
             turn of the removal that triggered it, with no other operation
             on the plugin admitted between the failure, or the meeting, and
             the acknowledgement: calls waiting on the triggering removal
             are decided as against that removal (08 — Operation Legality),
             and a call reaching the plugin's linearization point afterwards
             finds no plugin (`UnknownPlugin`). It MUST:
             - unregister the plugin as `remove` does (BEH-BR-041): its
               snapshot entry, reconcile ownership, provider slots,
               configuration override and ID released in one revision,
               with a `plugin-removed` event, and its cleanup NOT run
               again;
             - log at warning level that the leak recorded for its
               `{ id, realm }` was acknowledged by the system, with the
               original cleanup message;
             - with a sink wired, write one system record with
               `operation` "leak-acknowledged" (23 — Audit Sink and
               Record, BEH-BR-199): actor `Actor.system`, no `reason`,
               `target` the plugin, `before.state` "failed", no `after`,
               `error` `{ _tag: "CleanupError", message, causes }` with the
               original cleanup message and causes, and as `causationId` the
               `recordId` of the plugin's `system-stop` record when the
               failure arose in that stop, whoever asked for it
               (CCR-BR-217), and otherwise — a removal that met the plugin
               already `failed` (cleanup), which has no stop of its own —
               the cause that removal gives a child's `system-stop` record
               (22 — Attributable Operations, BEH-BR-190; 14, BEH-BR-126).
             When a `remove` that acknowledges the leak and one that does not
             wait for the same stop, the leak MUST be acknowledged, and both
             fail with `CleanupError` (CCR-BR-217).
             It MUST NOT consult the `OperationGate` or require
             attribution, as no system transition does, and MUST NOT be
             reported anywhere as a successful cleanup. The removal that
             triggered it still reports the failure as its own rule states:
             a parent's stop continues (BEH-BR-046), a sub-scope close logs
             the child at error level, `unmount` fails with `CleanupError`,
             a prune lists the entry in `rejected` with `CleanupError`.
```

The scope was closed when its cleanup failed; Effect cannot re-run a closed
scope's finalizers, and the core never held a second handle on the resource.
"Retrying the cleanup" therefore has no meaning the host could implement
honestly. What the operator can do is resolve the external resource by
application means and then tell the host so. `remove` is that statement: it
frees the ID and slots, and the audit record of the call — who removed it, when
and why ([23 — Audit Sink and Record](../behaviors/23-audit-sink-and-record.md))
— is the record that the leak was acknowledged. Two removals are the exception
(CCR-BR-041), and they share one operation, the system acknowledgement: a
child lives only for its parent's activation, and a family or ephemeral
realm must be empty before it is retired, so a plugin left `failed`
(cleanup) there would outlive what owned it and block the next mount or
creation. The system acknowledgement unregisters it at once and says so in
the trail: a `leak-acknowledged` record by `Actor.system`, told apart from
an operator's acknowledgement — the `requested` and terminal records of a
`remove` under the operator's own actor — by its `operation` and actor, and
caused by the removal that met or caused the failure. The removal still
reports the failure (`unmount` returns `CleanupError`, a prune lists it in
`rejected`, a sub-scope close logs it), so the leak is never hidden; what
the trail cannot show is a person deciding the leak is acceptable, which is
why the regulated user reviews `leak-acknowledged` records (RSK-BR-009).

**Settled here.** SPEC.md's race table says that for a phase-"cleanup"
failure "`remove` retries the cleanup". That is not possible with Effect's
scope model and would claim a recovery that did not happen. This
specification replaces it: `remove` unregisters and records the leak as
acknowledged, and does not re-run cleanup.

**Settled here (CCR-BR-041, second pass).** The system acknowledgement is
one operation, defined here, that every removal entitled to it cites. Round 9
first stated it per caller, and had a family remove a plugin left `failed`
(cleanup) by issuing its prune a second time: an operator `remove` under the
family's context, gated, so that a gate refusal kept the realm, and recorded
as if the family's actor had decided the leak was acceptable. A family is
owned code, not an operator; the prune it issues to empty a realm now asks
for the system acknowledgement explicitly (`pruneAcknowledgeLeaks`), and the
trail shows the system, not a person, acknowledging. The dedicated
`leak-acknowledged` record, rather than a `system-stop` with a flag, keeps
the two meanings of "unregistered" apart for every reader of the trail.

## BEH-BR-048: Removal releases behaviour, not imported code

> **See:** [ADR-BR-027](../decisions/027-core-exclusions.md)
> **Risk:** [RSK-BR-017](../gxp/03-risk-assessment.md#rsk-br-017)

```
REQUIREMENT: Removal MUST release the plugin's tracked resources and
             registrations (its activation scope, its contributions and its
             listeners). Documentation MUST state that removal does not
             reclaim imported code and does not compensate emissions already
             made — messages sent, transactions committed, writes seen by
             another process.
```

Scope cleanup concerns what the scope tracked. A message already sent cannot
be unsent by a finalizer, and compensation for such emissions is
application-defined. Saying so in the removal contract keeps anyone from reading
"removed" as "undone".

---

_Previous: [05 — Activation](./05-activation.md)_ · _Next: [07 — Replacement and Reactivation](./07-replacement-and-reactivation.md)_
