# 04 — States and Snapshots

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-BEH-04                                               |
> | Revision       | 0.45                                                        |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.45 (2027-01-02): failure code "HandoffFailed" (CCR-BR-219)<br>0.44 (2027-01-01): BEH-BR-029: a revision can show nothing else (CCR-BR-214)<br>0.43 (2026-12-31): BEH-BR-027: a realm has a `state` (CCR-BR-170)<br>0.42 (2026-12-30): the snapshot of an error is gone (CCR-BR-157)<br>0.41 (2026-12-30): BEH-BR-027: a `starting` plugin has a `phase` (CCR-BR-156)<br>0.40 (2026-12-29): BEH-BR-026 and 027: at its drain limit a stop is undone, or is parked where the call asks for it or a provider or the parent stops too, all of a call in one revision; a parked stop that a cascade took up does not park again (CCR-BR-109, CCR-BR-110); BEH-BR-026 and 031: `retryCleanup` leaves a cleanup failure too<br>0.39 (2026-12-29): BEH-BR-028: the code "ResolutionRefused" (CCR-BR-108)<br>0.38 (2026-12-29): `dormant`, `loading`, `lazy` and the stop reason "idle" exist (CCR-BR-106)<br>0.37 (2026-12-29): BEH-BR-028: `audit` is one state with its counts (CCR-BR-081)<br>0.36 (2026-12-29): `unmount` belongs to the handle of a child (CCR-BR-078)<br>0.35 (2026-12-28): Source: the modules that hold a state and publish it (CCR-BR-070)<br>0.34 (2026-12-28): Source: `scope` exists (CCR-BR-069)<br>0.33 (2026-12-28): the code "InterceptionFailed" (CCR-BR-068)<br>0.32 (2026-12-28): Source: `realms` exists (CCR-BR-067)<br>0.31 (2026-12-28): `causes` belongs to the phase "cleanup" alone (CCR-BR-064)<br>0.30 (2026-12-28): Source: `parentId` exists (CCR-BR-063)<br>0.29 (2026-12-28): Source: `audit`, `auditDegraded` and `auditDropped` exist (CCR-BR-057)<br>0.28 (2026-12-28): Source: `health`, the reason "runtime-failure" and the destination "failed" exist (CCR-BR-053)<br>0.27 (2026-12-28): Source names the stop reasons that exist (CCR-BR-050)<br>0.26 (2026-12-28): Source names the stop reasons that exist (CCR-BR-049)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-beh-04) |

---

This file specifies the plugin state machine and the values through which it
is observed: the seven `PluginState`s (`dormant` added by [27](./27-manifest-and-lazy-activation.md)) and their permitted transitions, the
discriminated-union `PluginSnapshot`, `HostSnapshot`, its revision, the
`changes` feed and `snapshot`, the stickiness of `failed`, and the rule that
`missingServiceIds` is kept current. It converts the SPEC.md section "State
and lifecycle" (its state table, diagram and implicit rules, but not the
numbered activation and removal rules, which [05 — Activation](./05-activation.md)
and [06 — Removal](./06-removal.md) convert), and the `HostSnapshot`,
`changes` and `ServiceId` paragraphs of "Host interface". This file owns
BEH-BR-025–032 and uses all eight.

Source: `packages/core/src/Snapshot.ts`, `packages/core/src/Registration.ts` (what
a plugin is doing), `packages/core/src/Observation.ts` (a snapshot of it) and
`packages/core/src/Revisions.ts` (what a new revision publishes, and in which order).
A snapshot carries only the
fields that the implemented behaviours give a meaning. The reason
"refused-digest" of a stop does not exist yet. `audit`, `parentId`, `scope` and `realms` do.

## BEH-BR-025: A registered plugin is in exactly one of seven states

> **See:** [ADR-BR-005](../decisions/005-failure-is-sticky.md)
> **Satisfies:** [URS-BR-004](../urs.md#urs-br-004-know-why-a-plugin-is-not-running)

```ts
// illustrative — not type-checked
type PluginState = "dormant" | "waiting" | "starting" | "active" | "stopping" | "failed" | "disabled"
```

| State | Meaning |
| --- | --- |
| `dormant` | Registered from its manifest; code not loaded; provider slots reserved; provides nothing; starts only when a trigger applies (27 — Manifest and Lazy Activation). |
| `waiting` | At least one required service has no active provider in the plugin's resolution scope. |
| `starting` | Every required service was available when it entered `starting`; the plugin is queued for a build slot, its code is loading, or its `build` is running. A requirement gone before its build begins returns it to `waiting` (05 — Activation, BEH-BR-035). |
| `active` | The build succeeded and every provided service is published. |
| `stopping` | The plugin accepts no new dependents or leases; its dependents, leases and activation scope are being closed. |
| `failed` | Activation, runtime or cleanup failed; the phase and a message are visible. It holds no live scope. |
| `disabled` | Registered with definition and configuration retained, deliberately not activated. It provides nothing and reserves no provider slot. With reason `refused-digest` the host, not an operator, disabled it, because a wired `RefusalList` refused a start (28 — Plugin Principal and Mandatory Policy, BEH-BR-267). |

```
REQUIREMENT: Every registered plugin MUST be in exactly one of the seven
             states at every snapshot revision. A plugin that has been
             removed MUST have no state and no snapshot entry.
```

```
REQUIREMENT: Within this specification, "failed(cleanup)" denotes a plugin
             in `failed` whose `failure.phase` is "cleanup". It is not an
             eighth state; it is the one failure phase with different
             legality (08 — Operation Legality).
```

The machine is the same as Cordis's fiber states, with `disabled` added and
with removal ending in no state rather than a `DISPOSED` marker: a removed
plugin's ID is free to be installed again, and keeping a tombstone would make
that a special case.

**Settled here.** SPEC.md defined `starting` as "the plugin's `build` effect
is running". A plugin whose requirements are available but which is queued
behind the `concurrency` limit fitted no state: it is not `waiting` (nothing is
missing, and the settled `PluginSnapshot` requires a `waiting` entry to name
at least one missing service) and its build is not yet running. `starting` now
covers both queued and building. Idle detection is unaffected: a queued plugin
is ready, and a ready plugin already made the host non-idle
([05 — Activation](./05-activation.md)).

## BEH-BR-026: Only the listed transitions occur

> **Invariant:** [INV-BR-009](../invariants.md#inv-br-009-at-most-one-transition-in-flight-per-plugin)
> **See:** [ADR-BR-005](../decisions/005-failure-is-sticky.md), [ADR-BR-013](../decisions/013-total-operation-legality.md)

```mermaid
stateDiagram-v2
    [*] --> waiting: install, a requirement missing
    [*] --> starting: install, requirements available
    [*] --> disabled: install with disabled
    waiting --> starting: requirements available (also replace)
    waiting --> disabled: disable
    waiting --> [*]: remove, or shutdown begins (12, BEH-BR-105)
    starting --> active: build succeeds and is published
    starting --> failed: build or activation fails, or build times out
    starting --> stopping: target changes; the in-flight step settles first
    starting --> waiting: a requirement is gone when the build would begin (05, BEH-BR-035)
    starting --> [*]: shutdown begins while its build has not begun (12, BEH-BR-105)
    active --> stopping: dependency loss, remove, replace, restart, reconfigure, disable, runtime failure, shutdown, refused background restart or whenAvailable re-run (15, 28), a child's sub-scope close or unmount (14)
    stopping --> active: the stop is undone, at the drain limit of its call or by abort (08, BEH-BR-074)
    stopping --> waiting: requirements missing
    stopping --> starting: requirements available (replace, restart, reconfigure, provider returned)
    stopping --> failed: cleanup fails, or runtime failure completes
    stopping --> disabled: disable completes
    stopping --> [*]: removal completes, or a stop under shutdown completes (12, BEH-BR-105)
    failed --> starting: retry, restart, replace or reconfigure, requirements available
    failed --> waiting: retry, restart, replace or reconfigure, requirements missing
    failed --> disabled: disable (not after a cleanup failure), or retryCleanup after one
    failed --> [*]: remove; or shutdown begins, except after a cleanup failure (12, BEH-BR-105)
    disabled --> starting: enable, requirements available
    disabled --> waiting: enable, requirements missing
    disabled --> [*]: remove, or shutdown begins (12, BEH-BR-105)
    [*] --> dormant: install of a lazy definition (27)
    dormant --> starting: triggered, requirements available (27)
    dormant --> waiting: triggered, requirements missing (27)
    dormant --> disabled: disable (27)
    dormant --> [*]: remove, or shutdown begins (27; 12, BEH-BR-105)
    disabled --> dormant: enable, not yet loaded (27)
    waiting --> dormant: replace with a lazy definition (27)
    failed --> dormant: replace with a lazy definition (27)
    stopping --> dormant: replace with a lazy definition completes (27)
    active --> stopping: idle return of a loaded lazy plugin, next dormant (27, BEH-BR-252)
    stopping --> dormant: idle return completes (27, BEH-BR-252)
    waiting --> disabled: start refused (28)
    dormant --> disabled: start refused (28)
    stopping --> disabled: start refused (28)
```

```
REQUIREMENT: The host MUST NOT move a plugin between states except along a
             transition in the diagram above. The edges of the
             diagram are held in the transition ledger (`transitions.yaml`).
```

```
REQUIREMENT: A plugin in `failed` with phase "cleanup" MUST leave `failed`
             only by `remove`, or by a `retryCleanup` that leaves nothing
             to clean up, which ends in `disabled` (08 — Operation
             Legality).
```

```
REQUIREMENT: A plugin that has entered `starting` MUST leave it only to
             `active`, `failed` or `stopping`; to `waiting` when a key in
             its `requires` has no `active` provider at the moment its build
             would begin (05 — Activation, BEH-BR-035); or out of the
             snapshot, unregistered without a stop step, when shutdown
             begins before its build has begun (12 — Shutdown and Hosting,
             BEH-BR-105). When it leaves for
             `stopping` before its build has begun, the stop MUST complete
             without running any finalizer, since none exists.
```

Which operation causes which transition, and what each operation does in each
state, is the business of the total table in
[08 — Operation Legality](./08-operation-legality.md); the diagram here is
the set of edges that table may use. Changes that keep the state —
`replace` of a `disabled` plugin, `reconfigure` of a `waiting` one, a health
check result — are not transitions, though they may change the snapshot.

**Settled here.** Four edges differ from SPEC.md's diagram. `[*] → starting`
and `disabled → starting` are added because a plugin with nothing missing
cannot be a `waiting` entry (BEH-BR-025); SPEC.md's prose already said
`enable` "moves the plugin to `waiting` or `starting`". `failed → disabled` is
withheld from `disable` after a cleanup failure, because settled legality
allows only `remove` and `retryCleanup` there (08 — Operation Legality,
BEH-BR-071). `starting → waiting` was added by CCR-BR-010: a
`starting` plugin whose requirement is gone when its build would begin returns
to `waiting` without a stop (05 — Activation, BEH-BR-035). The nine `dormant`
edges were added by CCR-BR-017 ([27 — Manifest and Lazy
Activation](./27-manifest-and-lazy-activation.md), BEH-BR-244).

## BEH-BR-027: PluginSnapshot is a discriminated union on state

> **See:** [ADR-BR-014](../decisions/014-discriminated-plugin-snapshot.md)
> **Satisfies:** [URS-BR-004](../urs.md#urs-br-004-know-why-a-plugin-is-not-running), [URS-BR-028](../urs.md#urs-br-028-know-which-plugin-version-was-active-at-any-time)

```ts
// illustrative — not type-checked
type PluginSnapshot = PluginCommon & (
  | { readonly state: "dormant";  readonly triggers: readonly LazyTrigger[] }                      // 27
  | { readonly state: "waiting";  readonly missingServiceIds: readonly [ServiceId, ...ServiceId[]]; readonly flapping?: { readonly discardedFailures: number } }   // flapping: BEH-BR-039
  | { readonly state: "starting"; readonly activation: number; readonly providerIds: readonly ({ readonly id: string; readonly realm: string; readonly activation: number } | "base")[]; readonly phase: "queued" | "loading" | "building" | "clearing" }   // loading: 27
  | { readonly state: "active";   readonly activation: number; readonly providerIds: readonly ({ readonly id: string; readonly realm: string; readonly activation: number } | "base")[]; readonly health: "healthy" | "degraded" | "unknown" }
  | { readonly state: "stopping"; readonly reason: StopReason; readonly next: "waiting" | "starting" | "disabled" | "dormant" | "gone" | "failed"; readonly parked: boolean }
  | { readonly state: "failed";   readonly failure: { readonly phase: "load" | "build" | "activation" | "runtime" | "cleanup"; readonly code: FailureCode; readonly message: string; readonly causes?: readonly { readonly message: string; readonly label?: string }[] }; readonly missingServiceIds: readonly ServiceId[] }
  | { readonly state: "disabled"; readonly reason?: "refused-digest" }   // absent: disabled by an operator (28, BEH-BR-267)
)
type FailureCode =
  | "LoadFailed" | "ManifestMismatch" | "InvalidDefinition"           // phase "load" (27)
  | "ConfigInvalid" | "KeyMismatch" | "InterceptionFailed" | "ResolutionRefused" | "NotProvided" | "HandoffFailed"   // phase "activation" (05, 11, 17, 29, 34)
  | "BuildFailed" | "BuildTimeout" | "UndeclaredAccess"               // phase "build" (05)
  | "RuntimeFailed"                                                   // phase "runtime", or "activation" when signalled while `starting` (10)
  | "CleanupFailed"                                                   // phase "cleanup" (06)
interface PluginCommon {
  readonly id: string
  readonly realm: string
  readonly requires: readonly ServiceId[]        // of the definition, in its order; so are the next two
  readonly optional: readonly ServiceId[]
  readonly provides: readonly ServiceId[]
  readonly parentId?: { readonly id: string; readonly realm: string }   // the parent, as a record: a child may sit in another realm (17, BEH-BR-147)
  readonly scope?: string        // the reconcile scope that owns the plugin (18, BEH-BR-155); absent when unowned
  readonly meta?: { readonly version?: string; readonly digest?: string; readonly description?: string }
  readonly lazy?: { readonly loaded: boolean }   // exactly for a registration made from a lazy definition (27, BEH-BR-244)
  readonly allowChildren: boolean                // effective value (28, BEH-BR-263)
  readonly mandatoryServiceIds: readonly ServiceId[]   // installation-mandatory interceptions, own and inherited (28, BEH-BR-265)
}
type StopReason = "dependency-loss" | "remove" | "replace" | "restart" | "reconfigure" | "disable" | "runtime-failure" | "shutdown" | "idle"   // idle: 27, BEH-BR-252
  // "remove" also: a child's removal by its sub-scope close or ChildHandle.unmount (14, BEH-BR-121)
  | "refused-digest"   // a background restart or `whenAvailable` re-run the RefusalList refused; `next` "disabled" (28, BEH-BR-267)
```

```
REQUIREMENT: Every entry of `HostSnapshot.plugins` MUST be a
             `PluginSnapshot` of exactly this shape. A field MUST be present
             only on the variant that declares it. The `causes` of a
             `failure` MUST be present exactly when its `phase` is "cleanup"
             (CCR-BR-064).
```

```
REQUIREMENT: `realm` MUST be "default" unless the plugin was installed into
             another realm; `parentId` MUST be set exactly for child plugins,
             as the parent's `{ id, realm }` (14 — Children and Groups); `scope` MUST be set exactly
             while the plugin is owned by a reconcile scope, as that scope's
             name, and MUST be absent for a plugin no scope owns — one
             installed by `Host.install`, a child, a group member
             (18 — Reconciliation and Confluence, BEH-BR-155; CCR-BR-039); `meta` MUST carry the version,
             digest and description of the definition currently registered
             under the ID, and nothing else from it.
```

```
REQUIREMENT: `requires`, `optional` and `provides` MUST be the `ServiceId`s of
             the definition registered under the ID, in every state, so that
             one snapshot shows which plugin would provide a service that
             another one misses.
```

```
REQUIREMENT: `providerIds` MUST list, without duplicates and in the order of
             first appearance in `requires`, the provider of each required
             key — a plugin as the record `{ id, realm }` (17 — Realms and
             Interception, BEH-BR-147), or "base" for a base service — as
             captured
             for the activation, or, before the build has begun, as it would
             be captured now. A plugin entry carries the `activation` of
             the provider captured.
```

```
REQUIREMENT: A `starting` or `active` plugin MUST carry `activation`, a
             host-scoped counter that increases by one at each entry to
             `starting` and is never reused; other states MUST NOT carry it.
             For every `starting` or `active` dependent at every revision,
             each plugin entry of its `providerIds` whose provider is `starting` or
             `active` MUST name the provider's current `activation`; a stale
             pair is a defect (report 01, R3). While the provider is
             `stopping` it is hidden and its dependents are about to stop
             (BEH-BR-042), so the pair names the activation the provider had;
             the provider is never `waiting`, `failed` or absent while a
             dependent is `starting` or `active`.
             The comparison of 18 — Reconciliation and Confluence leaves
             `activation` out, as it leaves out `revision`.
```

```
REQUIREMENT: `health` MUST be "unknown" when no check is declared or none
             has completed in this activation (10 — Runtime Failure and
             Health).
```

```
REQUIREMENT: On a `stopping` entry, `reason` MUST name what began the stop,
             except as the following requirements state (a cascade's
             takeover of a parked operation → "dependency-loss"; a call's
             resumption → its operation; shutdown → "shutdown"). A child's
             removal by the close of its sub-scope or by
             `ChildHandle.unmount` MUST show "remove" with `next`
             "gone", both when it begins the child's stop and when it
             resumes a stop parked outside the parent's stop, from the
             revision in which it begins or resumes it (14 — Children and
             Groups, BEH-BR-121); a child stop the parent's stop parked —
             a parked system stop of the cascade (08 — Operation Legality,
             BEH-BR-080) — keeps `reason` "dependency-loss"; a sub-scope
             close or an `unmount` does not change it, nor does it change
             those of a stop begun outside the parent's stop — an operator
             call's, another provider's cascade or the child's own system
             stop — that it takes over while that stop still drains, whose
             operation is not redirected, until the removal it runs once
             that operation has settled (BEH-BR-121; CCR-BR-039,
             CCR-BR-040). `next` MUST
             name where the plugin will go when the stop completes ("gone"
             for removal), and MUST be updated in the same revision as any
             change to the stop's destination, parked or not.
```

```
REQUIREMENT: On a `stopping` entry, `parked` MUST be true exactly while the
             stop is parked: the call that began it failed with
             `DrainTimeout` and did not have it undone, because the call
             said `onDrainTimeout: "park"` or because a provider or the
             parent stops too, and it waits for a call, a cascade or
             shutdown to resume it, or, for a child whose stop was parked
             outside its parent's stop, before the parent's stop has begun
             (from the revision in which the parent becomes `stopping`, its
             activation fails or shutdown begins), the close of its
             sub-scope or its `unmount` (14 — Children and Groups,
             BEH-BR-121) —
             whether it is a parked operation or a parked system stop
             (08 — Operation Legality, BEH-BR-074). It MUST become false in
             the revision in which a call, a cascade, shutdown, or a child's
             sub-scope close or `unmount` resumes the stop, and the entry
             becomes `active` in the revision in which the stop is undone.
```

```
REQUIREMENT: When a call fails with `DrainTimeout`, all that stops for it —
             its own stop and every dependency-loss stop it started, at any
             depth — MUST change in one revision (BEH-BR-079): each stop is
             undone, its plugin `active` again with the activation it had,
             or is parked. Nothing of them has closed by then. Which of the
             two holds for the stop of the call's own plugin is `stop` in
             the error.
```

```
REQUIREMENT: When a cascade resumes a parked operation's stop and so ends
             the parked operator intent (08 — Operation Legality,
             BEH-BR-080), `reason` MUST become "dependency-loss" and `next`
             MUST become the destination of a dependency-loss stop —
             "waiting" or "starting", or "gone" for a child (14 — Children
             and Groups, BEH-BR-125) — in the revision in which the cascade
             resumes it. A cascade resumes a parked stop only once its own
             stop can no longer be undone, so from then on the stop MUST
             NOT park again.
```

```
REQUIREMENT: When a call resumes a parked stop, `reason` MUST become, in the
             revision in which it resumes it, the operation the call is in
             flight for: for a parked operation, the operation BEH-BR-072's
             row names (the in-flight operation for a join, the incoming one
             for a supersede), with `next` its destination; for a parked
             system stop, the call's operation, with `next` the
             dependency-loss destination until the stop settles and the call
             is decided (08 — Operation Legality, BEH-BR-074).
```

```
REQUIREMENT: Once shutdown has begun, every `stopping` entry MUST show
             `reason` "shutdown" and `next` "gone", the destination of every
             stop under shutdown (12 — Shutdown and Hosting, BEH-BR-105):
             a stop that shutdown begins, from the revision in which it
             begins; a stop already running, parked or not, from the
             revision in which shutdown takes it over or resumes it. A stop
             whose cleanup then fails still ends in `failed` with phase
             "cleanup" (06 — Removal, BEH-BR-046).
```

```
REQUIREMENT: `failure.code` MUST be the host's own classification of the
             failure, never read from a text that a plugin's author chose,
             except that "UndeclaredAccess" is recognised by the message of
             Effect's missing-service defect, which is the only trace of it.
             `failure.message` is for people and MAY change its wording; it
             MUST NOT be needed to tell one kind of failure from another.
```

```
REQUIREMENT: `failure.message` MUST be a message only. It MUST NOT contain
             configuration values, key objects, fibers or a raw `Cause`; full
             causes stay in the core's diagnostics.
```

**Why a union.** SPEC.md gave every entry one flat shape — `state`,
`missingServiceIds`, `providerIds`, optional `health` and optional `failure`
side by side. That shape can represent states that cannot occur: an `active`
plugin with a `failure`, a `waiting` plugin with an empty `missingServiceIds`
(waiting for nothing), a `failed` plugin with a `health`, a `disabled` plugin
with providers. Each impossible combination is a branch every consumer — the
UI adapter, an admin screen, an operator script — must either
handle or silently get wrong. The union makes them unrepresentable: TypeScript
narrows on `state`, and the fields that exist are the fields that mean
something in that state. Two pieces of information the flat shape could not
carry at all are added where they belong: a `stopping` entry says *why* and
*where to* (`reason`, `next`), so a screen can say "restarting" instead of
"stopping", and `meta.digest` is shown so that which build of a plugin was
registered at a given revision can be read from the record
([URS-BR-028](../urs.md#urs-br-028-know-which-plugin-version-was-active-at-any-time)).
A failure with phase "cleanup" stays distinguishable by its phase. The full
rationale and alternatives are in
[ADR-BR-014](../decisions/014-discriminated-plugin-snapshot.md).

**Settled here.** A parked stop looks, by `state`, `reason` and `next` alone,
exactly like a stop still draining; only the second needs no operator. The
`stopping` variant therefore carries `parked`, so a screen or script can tell
"waiting for leases" from "waiting for you" without reading the audit trail
(CCR-BR-008). When a cascade takes over a parked operation, the operator's
destination no longer applies, and `reason` and `next` say so in the same
revision rather than naming an intent that will not complete. When a call
resumes a stop, `reason` names that call's operation — the one now in flight —
while `next` still says where the stop itself will land, since the call is
decided only once the stop settles; shutdown's takeover is shown as
"shutdown". `reason` therefore names what the stop is now for, which is what
began it except across a resumption.

For a lazy registration, `meta` is the lazy definition's identity `meta` (the
manifest's `version`, the digest supplied beside or in the manifest, the
manifest's `description`), and `phase` is "loading"
while its `load` runs in the build step ([27 — Manifest and Lazy
Activation](./27-manifest-and-lazy-activation.md), BEH-BR-244, BEH-BR-246).

A `starting` plugin says what it is at, in `phase`: "queued" waits for a build
slot (05 — Activation, BEH-BR-034), "building" runs its build, and "clearing" closes what a build
left that failed or is not wanted any more. Until CCR-BR-156 there was only a flag
`loading`, and a plugin that waited behind builds that hang looked like one of them.

## BEH-BR-028: HostSnapshot

> **Invariant:** [INV-BR-013](../invariants.md#inv-br-013-configuration-values-are-never-observable)
> **See:** [ADR-BR-007](../decisions/007-observation-primitives.md)
> **Satisfies:** [URS-BR-004](../urs.md#urs-br-004-know-why-a-plugin-is-not-running)
> **Risk:** [RSK-BR-008](../gxp/03-risk-assessment.md#rsk-br-008)

```ts
// illustrative — not type-checked
interface HostSnapshot {
  readonly hostId: string
  readonly revision: number                            // BEH-BR-029
  readonly plugins: readonly PluginSnapshot[]
  readonly availableServiceIds: readonly ServiceId[]   // the default realm's list; includes base services
  readonly realms: readonly {
    readonly id: string
    readonly state: "open" | "retiring"                // "retiring": `retire` has begun, and nothing new comes in (33, BEH-BR-335)
    readonly isolatedServiceIds: readonly ServiceId[]
    readonly availableServiceIds: readonly ServiceId[]
  }[]
  readonly audit:                                      // the trail of changes (02, 23)
    | { readonly state: "unwired" }                    // no AuditSink
    | { readonly state: "recording" | "degraded"       // "degraded": the audit latch is set
        readonly dropped: number }                     // records dropped for writer-queue overflow, ever (BEH-BR-202)
}
```

```
REQUIREMENT: `availableServiceIds` MUST list exactly the `ServiceId`s with
             an `active` provider in the default realm, including base
             services. Each entry of `realms` MUST list the realm's isolated
             keys and the `ServiceId`s available to a plugin installed in it
             (17 — Realms and Interception).
```

```
REQUIREMENT: A snapshot MUST hold identifiers, states, counts and messages
             only. It MUST NOT hold configuration values, key objects,
             service implementations, fibers or raw causes.
```

```
REQUIREMENT: `audit.state` MUST be "unwired" exactly when the host was
             constructed without an `AuditSink` (BEH-BR-015), and otherwise
             "degraded" exactly while the audit latch of 23 — Audit Sink and
             Record is set. "recording" MUST NOT be described as a complete
             trail: records that were dropped stay in `dropped` after an
             acknowledgement (CCR-BR-081).
```

```
REQUIREMENT: `HostSnapshot`, `PluginSnapshot`, `PluginInspection` and
             `HostEvent` (13 — Observability and Diagnostics) MUST be
             defined by Effect Schemas from which their types are derived.
             Each value MUST survive encoding to JSON and decoding.
```

**Settled here (CCR-BR-047).** A snapshot that crosses a process
boundary was checked by nothing. An inspector or a
script that reads a printed snapshot needs the same schema.

Adapters answer "is this service available?" by mapping a key to `key.key` and
looking it up; they never need the key object from the host. Keeping causes
and values out of the snapshot is what lets the snapshot be logged, sent to a
browser or rendered on an admin screen without a redaction step anyone could
forget ([INV-BR-013](../invariants.md#inv-br-013-configuration-values-are-never-observable)).
The state of the trail is in the snapshot because an operator whose changes are being
refused must be able to see why without reading logs.

## BEH-BR-029: Snapshot revisions never regress

> **Invariant:** [INV-BR-008](../invariants.md#inv-br-008-snapshot-revisions-never-regress)
> **See:** [ADR-BR-007](../decisions/007-observation-primitives.md)

```
REQUIREMENT: State changes MUST be applied atomically in a single order per
             host. Each applied change MUST produce exactly one new snapshot
             whose `revision` is greater than every earlier revision of the
             same host.
```

```
REQUIREMENT: Any change to any field of the `HostSnapshot` MUST increase
             `revision`. Two snapshots of one host with equal revisions MUST
             be equal.
```

```
REQUIREMENT: A change that affects several plugins at once — a provider
             published together with its plugin becoming `active`, a
             `waiting` plugin's last missing service appearing — MUST be
             applied in one revision, so that no snapshot shows a partial
             change.
```

A revision is the host's single order of events. An adapter can drop any
snapshot whose revision is not greater than the last one it rendered, and two
observers comparing notes can tell which saw the later state. Without the
rule that equal revisions mean equal content, a revision could not be used as
a cache key or a version in a UI. The reverse does not hold: a new configuration
that restarts nothing has a revision, and the snapshot shows nothing else of it (11, BEH-BR-102).

**Settled here.** SPEC.md said the revision "increases on every state change".
It increases on every change to any snapshot field — including
`missingServiceIds`, `health`, `next`, `meta`, the realms list and
`audit` — because a field that changes without a new revision would
be invisible to any consumer that compares revisions.

## BEH-BR-030: changes is a gap-free, latest-wins state feed; snapshot reads the same value

> **Invariant:** [INV-BR-008](../invariants.md#inv-br-008-snapshot-revisions-never-regress)
> **See:** [ADR-BR-007](../decisions/007-observation-primitives.md)
> **Satisfies:** [URS-BR-004](../urs.md#urs-br-004-know-why-a-plugin-is-not-running)
> **Risk:** [RSK-BR-012](../gxp/03-risk-assessment.md#rsk-br-012)

```ts
// illustrative — not type-checked
readonly snapshot: Effect.Effect<HostSnapshot>
readonly changes: Stream.Stream<HostSnapshot>   // SubscriptionRef.changes over SubscriptionRef<HostSnapshot>
```

```
REQUIREMENT: `changes` MUST be `SubscriptionRef.changes` over the host's
             `SubscriptionRef<HostSnapshot>`. Each subscription MUST receive
             the current snapshot first and MUST register without a gap, so
             that no later revision can be missed between the first value
             and the subscription.
```

```
REQUIREMENT: A subscriber MUST never receive a snapshot with a lower
             revision after one with a higher revision. A slow subscriber
             MAY skip intermediate revisions and MUST then receive the
             latest.
```

```
REQUIREMENT: `changes` MUST end when the host closes. `snapshot` MUST
             return the same value `changes` would deliver at that moment.
```

```
REQUIREMENT: Documentation MUST describe `changes` as a state feed, and
             MUST NOT describe it, or `Host.events`, as an audit log or
             audit trail.
```

This is the observation stream the UI adapter consumes (its `HostSnapshots` query). "Latest
wins" is the right contract for rendering — a UI that falls behind wants the
current state, not a backlog — and the wrong one for a record of what
happened, because a skipped revision is gone. A lossy feed mistaken for an
audit trail (RSK-BR-012) is exactly the failure the GxP hooks exist to
prevent; the lifecycle record is the `AuditSink` of
[23 — Audit Sink and Record](../behaviors/23-audit-sink-and-record.md), and
nothing else.

## BEH-BR-031: Failure is sticky

> **Invariant:** [INV-BR-007](../invariants.md#inv-br-007-failure-is-sticky)
> **See:** [ADR-BR-005](../decisions/005-failure-is-sticky.md)
> **Satisfies:** [URS-BR-006](../urs.md#urs-br-006-recover-from-failure-explicitly-and-never-silently)
> **Risk:** [RSK-BR-003](../gxp/03-risk-assessment.md#rsk-br-003), [RSK-BR-016](../gxp/03-risk-assessment.md#rsk-br-016)

```
REQUIREMENT: A `failed` plugin MUST hold no live activation scope and MUST
             publish nothing.
```

```
REQUIREMENT: A `failed` plugin MUST stay `failed` when its requirements
             disappear or return. It MUST leave `failed` only through an
             explicit operation — `retry`, `restart`, `replace`,
             `reconfigure`, `disable` or `remove` — for every failure phase,
             "runtime" included; with phase "cleanup", only `remove` or
             `retryCleanup`. The
             one other exit is shutdown, which unregisters a `failed`
             plugin of any phase but "cleanup" when it begins
             (12 — Shutdown and Hosting, BEH-BR-105).
```

```
REQUIREMENT: Dependency loss MUST change only `starting` and `active` plugins,
             each through `stopping`, except a `starting` plugin whose build
             has not begun when its requirement is gone, which returns to
             `waiting` directly (05 — Activation, BEH-BR-035). It MUST NOT
             change the state of a `dormant`, `waiting`, `failed` or
             `disabled` plugin.
```

```
REQUIREMENT: The host MUST NOT retry a failed activation on its own, on any
             trigger.
```

Automatic retries on dependency changes hide repeated side effects of `build`
— a migration run twice, a message sent twice — and can loop. A failure that
stays put is a failure somebody sees and decides about. A plugin that merely
*lost a dependency* is different: it is `waiting`, not `failed`, and starts by
itself when the dependency returns, because that is a normal start
([05 — Activation](./05-activation.md)). The difference between the two is
the difference between "nothing went wrong yet" and "something went wrong".

**Settled here.** SPEC.md's runtime-failure paragraph omitted `disable` from
the operations that leave `failed`, while its state rules included it. The
state rules govern: all six operations leave every non-cleanup phase.

## BEH-BR-032: missingServiceIds is kept current

> **Satisfies:** [URS-BR-004](../urs.md#urs-br-004-know-why-a-plugin-is-not-running), [URS-BR-010](../urs.md#urs-br-010-detect-a-plugin-that-waits-forever)

```
REQUIREMENT: For every `waiting` and `failed` entry, `missingServiceIds`
             MUST equal, at every revision, the `ServiceId`s in the plugin's
             `requires` that have no `active` provider in its resolution
             scope, in `requires` order.
```

```
REQUIREMENT: A `waiting` plugin whose `missingServiceIds` would become empty
             MUST leave `waiting` in the same revision. Keys in `optional`
             MUST NEVER appear in `missingServiceIds`.
```

For a `waiting` plugin the list says what it waits for. For a `failed` plugin
it says what `retry` would do: an empty list means `retry` lands in
`starting`, a non-empty one means it lands in `waiting`. Keeping the list
current while the plugin is failed is what lets an adapter show that before
the operator acts. Optional keys never gate activation, so listing one would
claim a wait that does not exist
([15 — Optional and Reactive Dependencies](./15-optional-and-reactive.md)).

---

_Previous: [03 — Installation](./03-installation.md)_ · _Next: [05 — Activation](./05-activation.md)_
