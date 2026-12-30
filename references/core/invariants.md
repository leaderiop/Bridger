# Runtime Invariants

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-INV                                                  |
> | Revision       | 0.70                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.70 (2026-12-30): `requireActive` of a handle (CCR-BR-146)<br>0.69 (2026-12-29): `interceptions`, `mandatoryInterceptions`, `interceptionCatalog`, `mandatoryInterceptionIds` (CCR-BR-136)<br>0.68 (2026-12-29): INV-BR-031: the schemas fit (CCR-BR-135)<br>0.67 (2026-12-29): INV-BR-047: the lease that closes the gap before delivery (CCR-BR-125)<br>0.66 (2026-12-29): INV-BR-048 is implemented (CCR-BR-122)<br>0.65 (2026-12-29): INV-BR-005, 006, 009, 017, 030: a stop drains, then ends; INV-BR-012, 013, 022, 027, 028: what a record tells of a configuration; INV-BR-015, 031: keys of the base; INV-BR-016: `check` and `ask`; INV-BR-021: a list is that of one realm; the introduction: part of it is implemented (CCR-BR-109 to CCR-BR-116)<br>0.64 (2026-12-29): Sources of INV-BR-038 and 052 (CCR-BR-108)<br>0.63 (2026-12-29): Sources of INV-BR-035, 036, 037 and 050 (CCR-BR-107)<br>0.62 (2026-12-29): Sources of INV-BR-032 to 034, 046 and 047 (CCR-BR-106)<br>0.61 (2026-12-29): Source: `Contract.ts` exists (CCR-BR-105)<br>0.60 (2026-12-29): Source: `Generation.ts` exists (CCR-BR-104)<br>0.59 (2026-12-29): Source: `ContributionRegistry.ts` exists (CCR-BR-103)<br>0.58 (2026-12-29): INV-BR-024: `TestHost.ts` exists (CCR-BR-102)<br>0.57 (2026-12-29): INV-BR-016: `awaitActive` (CCR-BR-101)<br>0.56 (2026-12-29): INV-BR-016: the read of a configuration source (CCR-BR-099)<br>0.55 (2026-12-29): INV-BR-005, 017, 018: Source names `Close.ts` (CCR-BR-097)<br>0.54 (2026-12-29): INV-BR-002, 016: Source names `Children.ts`; INV-BR-016: `Host.ts` for `awaitIdle` and `shutdown` (CCR-BR-096)<br>0.53 (2026-12-29): INV-BR-004, 007, 050: Source names `Builds.ts`; INV-BR-005: also `Operations.ts` (CCR-BR-095)<br>0.52 (2026-12-29): INV-BR-001, 002, 009, 011, 012, 016: Source names `Operations.ts`; INV-BR-028: `Configuration.ts` (CCR-BR-094)<br>0.51 (2026-12-29): INV-BR-013: Source names `Configuration.ts` (CCR-BR-093)<br>Earlier revisions: [CHANGES.md](CHANGES.md#bridger-inv) |

---

Properties that hold for every execution. Each names the mechanism that will
enforce it, because an invariant nobody enforces is a wish.

This specification is prospective
([ADR-BR-036](decisions/036-prospective-specification.md)). Every **Source**
names a module and the mechanism that it carries, marked *(Planned)* where the
module does not exist yet; every **Verification** names the kind of check that
is to exercise the property, marked *(Planned)* until it is cited with a run.
No invariant here may be cited as evidence until a test that checks it has been
written and executed
([ADR-BR-035](decisions/035-evidence-from-executed-tests.md)).

Each invariant has the same shape: a one-sentence statement; the **Source**
that will enforce it; the **Implication** — the failure it prevents; the
**Verification** that will check it; and the **Related** behaviours and
decisions that motivate it. The behaviours are normative in detail; an
invariant is the property those behaviours together must never break.

## INV-BR-001: One provider per service key per realm

In every resolution scope, each `ServiceId` is held at every revision by at
most one provider: the base services, or one installed plugin that is not
`disabled`.

**Source**: `packages/core/src/Host.ts` — `install`, and
`packages/core/src/Operations.ts` — `replace` and `enable`, decide `DuplicateProvider` against a provider-slot table keyed by
(resolution scope, `ServiceId`), re-checked at the linearization point.
`packages/core/src/Realm.ts` — `scopeOf(R, K)` chooses the slot:
realm R's own when R isolates K, the default realm's otherwise. A slot is
reserved from the revision in which its plugin is registered until the
revision in which it is unregistered or disabled, whether or not the plugin
is `active`; the base services hold their slots for the host's lifetime.
A lazy plugin's slots are reserved from its manifest's `provides` at
registration, `dormant` included (BEH-BR-244; CCR-BR-017).

**Implication**: a consumer never resolves a key to one of two providers
chosen by start order. Reserving the slot of a `waiting` or `failed` provider
prevents a second provider from occupying it while the first is down and the
two from contending when the first returns. Ambiguity is refused at the call
that would create it, not discovered at resolution.

**Verification** *(Planned)*: a property test over generated sequences of
`install`, `replace`, `disable`, `enable` and `remove` across several realms,
asserting slot uniqueness in every published snapshot; scenarios for
`DuplicateProvider` with `provider: "base"`, with a plugin's `PluginId`, after
`replace` adds a key, and on `enable` of a plugin whose key was taken while it
was disabled.

**Related**: [BEH-BR-012](behaviors/02-host-construction.md), [BEH-BR-019](behaviors/03-installation.md), [BEH-BR-051](behaviors/07-replacement-and-reactivation.md), [BEH-BR-061](behaviors/07-replacement-and-reactivation.md), [BEH-BR-062](behaviors/07-replacement-and-reactivation.md), [BEH-BR-122](behaviors/14-children-and-groups.md), [BEH-BR-147](behaviors/17-realms-and-interception.md), [ADR-BR-003](decisions/003-one-provider-per-key-per-realm.md), [ADR-BR-006](decisions/006-one-instance-per-id-per-realm.md), [ADR-BR-019](decisions/019-realms-are-resolution-namespaces.md).

**Check**:

```yaml
predicate: none
scope: the planned check is every published snapshot, per realm and service key, and no evidence is cited so none runs yet
evidence: none
status: Planned
unchecked: the whole claim is unasserted; no test checks that two providers of one key never coexist in a realm, nor install races that could produce them
```

---

## INV-BR-002: The dependency graph is acyclic per resolution scope

The graph whose edges join each installed, non-`disabled` plugin to the
provider each of its required keys resolves to under `scopeOf` (dependency
edges, dependent→provider), and each child to the parent that mounted it
(mount edges, child→parent), contains no cycle.

**Source**: `packages/core/src/Resolver.ts` — cycle detection over
the resolved-edge graph with its child→parent mount edges — a child depends
on the parent that mounted it, so a child that requires its parent's services
is legal and a parent that requires a service of its own child is a cycle —
run by `install`,
`replace` (whose `requires` are evaluated afresh) and `enable` in
`packages/core/src/Operations.ts`, by `install` in `packages/core/src/Host.ts`, and by
`Plugin.Runtime.install` of a child in `packages/core/src/Children.ts`, before any state
changes. A child install that would close a cycle fails with
`DependencyCycle { path }`, the path beginning with the child, and registers
nothing; whether that fails the parent's build is the parent author's choice
(BEH-BR-121). Keys listed in `optional` and the base services contribute no
edges; a disabled plugin contributes none.

**Implication**: a cycle would leave every plugin on it `waiting` for another
forever and would make dependents-first stopping
([INV-BR-005](#inv-br-005-dependents-stop-before-their-providers)) undefined.
Refusing it at install with a `DependencyCycle { path }` that begins at the
plugin being installed names the culprit at the moment it is introduced. A
cycle that exists only across two realms' isolated slots is not a cycle
unless resolution actually connects it, so realms do not produce false
refusals.

**Verification** *(Planned)*: a property test over generated definition
graphs and realm layouts, asserting that `install` succeeds exactly when the
resolved graph stays acyclic and that `path` starts with the installed id;
scenarios for a cycle closed by `replace` and by `enable`, for a child install
whose dependency or mount edges would close a cycle (it fails, the path
begins with the child, and nothing is registered), for a child that requires
its parent's services (legal), and for a cross-realm layout that is not a
cycle.

**Related**: [BEH-BR-020](behaviors/03-installation.md), [BEH-BR-052](behaviors/07-replacement-and-reactivation.md), [BEH-BR-062](behaviors/07-replacement-and-reactivation.md), [BEH-BR-078](behaviors/08-operation-legality.md), [BEH-BR-121](behaviors/14-children-and-groups.md), [BEH-BR-148](behaviors/17-realms-and-interception.md), [ADR-BR-003](decisions/003-one-provider-per-key-per-realm.md), [ADR-BR-019](decisions/019-realms-are-resolution-namespaces.md), [ADR-BR-022](decisions/022-optional-and-reactive-dependencies.md).

**Check**:

```yaml
predicate: none
scope: the resolved dependency graph at install, replace and mount
evidence:
  - prototypes/host-core/src/host.ts
status: Prototyped
unchecked: whether a child cycle fails the parent's build is the parent author's choice (BEH-BR-121)
```

---

## INV-BR-003: Publication is atomic

The services a plugin provides become visible together, in the same revision
in which the plugin becomes `active` and only after its build has succeeded,
and a failed activation publishes nothing.

**Source**: `packages/core/src/Lifecycle.ts` — an activation ends
in one state update of the host's `SubscriptionRef<HostSnapshot>`
(`packages/core/src/Snapshot.ts`) that writes the provider-table
entries and the `active` state together; a build output missing a declared
key, a `ConfigInvalid` or a `KeyMismatch` fails the activation before that
update. `packages/core/src/Generation.ts` — `publish` replaces the
current value in a single `Ref` update, so a lease admitted before it keeps
the old value and one admitted after it receives the new.

**Implication**: no consumer sees half a plugin — some of its keys present and
others missing — and no consumer leases a service from a plugin whose build
then fails. A parent's provided services and its children's view of them,
and a group of behaviours switched through one `Generation`, change in one
step or not at all.

**Verification** *(Planned)*: a property test on the test host with
`Fault.buildFails` and builds whose output omits a declared key, asserting
that every snapshot shows either all of a plugin's provided keys with the
plugin `active` or none of them; a property test of `Generation` asserting no
lease observes a mixture of two published values.

**Related**: [BEH-BR-033](behaviors/05-activation.md), [BEH-BR-037](behaviors/05-activation.md), [BEH-BR-097](behaviors/11-configuration.md), [BEH-BR-124](behaviors/14-children-and-groups.md), [BEH-BR-170](behaviors/20-generation.md), [ADR-BR-002](decisions/002-plugin-build-is-a-layer.md), [ADR-BR-018](decisions/018-configuration-decoded-before-build.md), [ADR-BR-024](decisions/024-shared-state-helpers.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is snapshots across a build seen from a concurrent reader
evidence: none
status: Planned
unchecked: no test checks that a reader never sees a partial build, nor interleavings with a failing or interrupted build
```

---

## INV-BR-004: No stale build is published

A build whose plugin's target changed while it ran — an operation applied to
the plugin, or one of its captured providers beginning to stop — is allowed
to settle and its result is never published. A stale build's failure is
discarded the same way: it records no `failed` state, only a `build-finished`
event with `stale: true` and the `discardedFailures` counter, and the plugin
goes `waiting` (BEH-BR-039). For a build that receives
handed-off state, it runs until the host begins the import; from then on it
is committed to publication or failure, and a later change applies to what
it lands in (BEH-BR-349).

**Source**: `packages/core/src/Lifecycle.ts` — every activation
carries an attempt token; the publication step compares it with the plugin's
current target under the per-plugin linearization of
`packages/core/src/Builds.ts`, and on a mismatch closes the
build's scope through `stopping` and proceeds toward the latest target. The
build is not interrupted for that reason.

**Implication**: a service built against a provider that has since left, or
against a configuration or definition that has since been superseded, never
becomes visible. Letting the build settle rather than interrupting it keeps
its acquisition and release paired, so discarding it cannot strand a
half-acquired resource.

**Verification** *(Planned)*: scenarios on the steppable test host that hold
a build open, apply each of `remove`, `replace`, `restart`, `reconfigure` and
`disable` (and stop a captured provider), release the build, and assert the
stale result is never `active`, and a stale failing build never yields `failed`; a property test over generated interleavings
of builds and operations.

**Related**: [BEH-BR-039](behaviors/05-activation.md), [BEH-BR-349](behaviors/34-state-handoff.md), [ADR-BR-004](decisions/004-replace-is-stop-then-start.md), [ADR-BR-013](decisions/013-total-operation-legality.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is builds held open across each superseding operation
evidence: none
status: Planned
unchecked: no test checks that a superseded build is discarded rather than published, nor the timing of supersession against build completion
```

---

## INV-BR-005: Dependents stop before their providers

A provider's activation scope does not begin to close until every live
dependent of it — every plugin that captured one of its services, every child
plugin and every `whenAvailable` run holding one of its services — has
closed, transitively, and its binding leaves the provider table only after
its own cleanup has completed.

**Source**: `packages/core/src/Stops.ts` — all that a call stops drains
first, and nothing of it closes; from then on each plugin closes after its
dependents and children, in reverse dependency order, over the resolved edges
computed by `packages/core/src/Resolver.ts` (`goingWith`, `closesAfter`).
A plugin waits also for a dependent or child that stops for another call. Scopes
along one dependency path close one after another, and only independent subtrees
close concurrently; `packages/core/src/Lifecycle.ts` closes one scope. The
same ordering serves `remove`, `replace`, `restart`, `reconfigure`, runtime
failure, a parent's stop and `shutdown`, which begin in
`packages/core/src/Operations.ts`, `packages/core/src/Builds.ts` and `packages/core/src/Close.ts`.

**Implication**: a dependent's finalizers can still use the provider services
they captured and always find the provider open (the spatial guarantee). No
finalizer runs against a closed provider, and a provider in the default realm
serving consumers in several realms stops only after all of them.

**Verification** *(Planned)*: a property test over generated dependency
graphs that records finalizer order and asserts every dependent's finalizers
complete before its provider's begin; scenarios in which a dependent's
finalizer calls its captured provider during `remove`, runtime failure and
`shutdown`.

**Related**: [BEH-BR-035](behaviors/05-activation.md), [BEH-BR-043](behaviors/06-removal.md), [BEH-BR-044](behaviors/06-removal.md), [BEH-BR-051](behaviors/07-replacement-and-reactivation.md), [BEH-BR-094](behaviors/10-runtime-failure-and-health.md), [BEH-BR-101](behaviors/11-configuration.md), [BEH-BR-105](behaviors/12-shutdown-and-hosting.md), [BEH-BR-121](behaviors/14-children-and-groups.md), [BEH-BR-124](behaviors/14-children-and-groups.md), [BEH-BR-133](behaviors/15-optional-and-reactive.md), [ADR-BR-004](decisions/004-replace-is-stop-then-start.md), [ADR-BR-015](decisions/015-leases-one-primitive.md), [ADR-BR-017](decisions/017-runtime-failure-one-transition.md), [ADR-BR-021](decisions/021-children-and-groups.md).

**Check**:

```yaml
predicate: none
scope: a property over random dependency graphs (40 runs, pinned seed) removes one provider and asserts every transitive dependent closes exactly once and before its providers
evidence:
  - prototypes/host-core/test/pbt/properties.pbt.test.ts
status: Tested
unchecked: sampled over small generated graphs, not proved; failing or slow finalizers, concurrent operations and the shutdown path are not exercised
```

---

## INV-BR-006: A leased provider does not close under its lease

While a lease admitted on a provider is held, that provider's activation
scope does not begin to close; it closes only after every lease has ended or
been revoked and the revoked callbacks' finalizers have run.

**Source**: `packages/core/src/Lease.ts` — one scoped-lease
primitive: admission only while the provider is `active` and not hidden by a
removal or failing, a per-activation set of leases, and a drain that waits until
it is empty or, under `onDrainTimeout: "revoke"` or a path with no caller,
revokes the remaining callbacks and awaits their finalizers.
`packages/core/src/Stops.ts` closes a scope only after that
drain. `packages/core/src/ContributionRegistry.ts` and
`packages/core/src/Generation.ts` use the same primitive; an
interception wraps the service but leases the provider. Whoever uses an entry of
a registry holds its plugin too. `packages/core/src/EventBus.ts`
holds a listener's plugin with it while the listener runs (BEH-BR-140).

**Implication**: a provider is never closed in the middle of a call that
leased it ([RSK-BR-001](gxp/03-risk-assessment.md#rsk-br-001)). A revoked
`use`/`useAll` callback fails with `LeaseRevoked`, and a scoped-lease or
`acquire` holder is interrupted (BEH-BR-086, BEH-BR-174), each after its
finalizers have run; neither meets a closed resource. A reference that escapes its lease (
`ContributionRegistry.get`, a value read out of a `Generation`) is not covered
and is never described as protected.

**Verification** *(Planned)*: a property test on the test host with
`Fault.holdLease`, asserting that no provider scope's first finalizer starts
while a lease on it is held; scenarios for a revoking call, runtime failure
at the drain limit and the overall shutdown limit, asserting `LeaseRevoked`
and finalizer order; the same property for registry contributions and
generation values.

**Related**: [BEH-BR-042](behaviors/06-removal.md), [BEH-BR-043](behaviors/06-removal.md), [BEH-BR-076](behaviors/08-operation-legality.md), [BEH-BR-081](behaviors/09-leases.md), [BEH-BR-082](behaviors/09-leases.md), [BEH-BR-086](behaviors/09-leases.md), [BEH-BR-094](behaviors/10-runtime-failure-and-health.md), [BEH-BR-131](behaviors/15-optional-and-reactive.md), [BEH-BR-133](behaviors/15-optional-and-reactive.md), [BEH-BR-152](behaviors/17-realms-and-interception.md), [BEH-BR-166](behaviors/19-contribution-registry.md), [BEH-BR-172](behaviors/20-generation.md), [BEH-BR-176](behaviors/20-generation.md), [ADR-BR-015](decisions/015-leases-one-primitive.md), [ADR-BR-017](decisions/017-runtime-failure-one-transition.md), [ADR-BR-024](decisions/024-shared-state-helpers.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is lease counts against the start of a provider scope's finalizers
evidence: none
status: Planned
unchecked: no test citing this id asserts that finalizers wait while a lease is held, and the drain limit path is covered only for INV-BR-017
```

---

## INV-BR-007: Failure is sticky

A `failed` plugin holds no live activation scope, publishes nothing, and
leaves `failed` only through an explicit `retry`, `restart`, `replace`,
`reconfigure`, `disable` or `remove` — with phase "cleanup", only `remove`
or, outside shutdown, the system acknowledgement that a removal by the system
or a prune with `pruneAcknowledgeLeaks` makes (BEH-BR-047), which unregisters
it without re-running cleanup —
or, with any phase other than "cleanup", by being unregistered when shutdown
begins (BEH-BR-105); the host never retries it on its own. This holds for every failure
phase, including "load" for a lazy plugin (BEH-BR-246; CCR-BR-017).

**Source**: `packages/core/src/Lifecycle.ts` — the transition
function has no edge out of `failed` other than those operations and
shutdown's unregistration, and
dependency loss changes only `starting` and `active` plugins.
`packages/core/src/Builds.ts` schedules nothing against a failed
plugin: no timer, no retry policy, no reaction to its requirements
disappearing and returning. A background fiber's "restart" policy restarts
that fiber only.

**Implication**: a build or runtime failure is never silently repeated, so a
side effect a failed build performed is not performed again behind the
operator's back ([RSK-BR-003](gxp/03-risk-assessment.md#rsk-br-003)), and a
plugin that failed at runtime stays visibly failed rather than flapping
([RSK-BR-016](gxp/03-risk-assessment.md#rsk-br-016)). Confluence is allowed
to break on exactly this exception rather than be restored by retrying.

**Verification** *(Planned)*: a property test over generated sequences in
which a failed plugin's providers appear, disappear and return, asserting the
plugin stays `failed` with no live scope; scenarios for each failure phase
leaving `failed` through each permitted operation, and for `failed(cleanup)`
refusing every operation except `remove`, and unregistered without a cleanup
re-run only by `remove` or the system acknowledgement.

**Related**: [BEH-BR-021](behaviors/03-installation.md), [BEH-BR-024](behaviors/03-installation.md), [BEH-BR-031](behaviors/04-states-and-snapshots.md), [BEH-BR-046](behaviors/06-removal.md), [BEH-BR-053](behaviors/07-replacement-and-reactivation.md), [BEH-BR-055](behaviors/07-replacement-and-reactivation.md), [BEH-BR-056](behaviors/07-replacement-and-reactivation.md), [BEH-BR-071](behaviors/08-operation-legality.md), [BEH-BR-073](behaviors/08-operation-legality.md), [BEH-BR-096](behaviors/10-runtime-failure-and-health.md), [BEH-BR-105](behaviors/12-shutdown-and-hosting.md), [BEH-BR-160](behaviors/18-reconciliation-and-confluence.md), [ADR-BR-005](decisions/005-failure-is-sticky.md), [ADR-BR-014](decisions/014-discriminated-plugin-snapshot.md), [ADR-BR-017](decisions/017-runtime-failure-one-transition.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is plugin state across provider loss and return
evidence: none
status: Planned
unchecked: no test citing this id asserts that a failed plugin stays failed when its providers disappear and come back, nor the operator step that clears failure
```

---

## INV-BR-008: Snapshot revisions never regress

Each applied state change produces exactly one snapshot whose `revision` is
greater than every earlier revision of the same host, and no subscriber ever
receives a lower revision after a higher one.

**Source**: `packages/core/src/Snapshot.ts` — one
`SubscriptionRef<HostSnapshot>` per host, written only from the host's single
state-update section, which increments `revision` in the same update as the
change it describes; `changes` is that ref's `changes` stream and
`snapshot` reads the same ref. A change that affects several plugins at
once is one update. `packages/core/src/ContributionRegistry.ts`
keeps registry view revisions under the same rule.

**Implication**: a reader can compare two revisions and discard the older
view; equal revisions mean equal snapshots; `awaitIdle`'s "first idle
revision at or after the call" is well defined. A slow subscriber may skip
revisions but never goes backwards, so a state feed never shows a plugin
returning to a state it has left.

**Verification** *(Planned)*: a property test over generated operation
sequences with several concurrent subscribers, asserting strictly increasing
revisions per subscriber, equality of snapshots with equal revisions, and
`snapshot` agreeing with `changes`; the same property for registry views.

**Related**: [BEH-BR-029](behaviors/04-states-and-snapshots.md), [BEH-BR-030](behaviors/04-states-and-snapshots.md), [BEH-BR-165](behaviors/19-contribution-registry.md), [ADR-BR-007](decisions/007-observation-primitives.md), [ADR-BR-014](decisions/014-discriminated-plugin-snapshot.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is revisions seen by each snapshot subscriber
evidence: none
status: Planned
unchecked: no test citing this id asserts monotonic revisions for subscribers, including late subscribers and subscribers across a store swap
```

---

## INV-BR-009: At most one transition in flight per plugin

Operations on one plugin — the pair (realm, ID) — are linearized in call
order; the plugin runs at most one transition step (one build, or one stop)
at a time, whether the step serves an operator or the system; and it has at
most one operator operation in flight (BEH-BR-072). A parked stop — a parked
operation or a parked system stop — is the one case of a stop in flight with
no step running: it runs none until a call, the end of its provider or parent
(a cascade) or shutdown resumes it,
or an `abort` ends it (returning the plugin to `active`, BEH-BR-074),
or, for a child whose stop was parked outside its parent's stop, before the
parent's stop has begun (from the revision in which the parent becomes
`stopping`, its activation fails or shutdown begins), the close of its sub-scope or
`ChildHandle.unmount` of it; a child stop the parent's
stop parked stays the parent's, and a sub-scope close or `unmount` never
resumes it (BEH-BR-074, BEH-BR-080, BEH-BR-105, BEH-BR-121; CCR-BR-036,
CCR-BR-037, CCR-BR-038, CCR-BR-040).

**Source**: `packages/core/src/Operations.ts` — a per-plugin operation
order keyed by (realm, ID), owned by the reconciler, through which every route
passes: `Host` methods, `PluginHandle`, group operations as one unit, and each
`reconcile` entry action. `packages/core/src/Lifecycle.ts` starts
transition steps only from that order; system transitions (automatic starts,
dependency-loss and runtime-failure stops, child mounts) take the same slot.
An operator call that arrives while a system stop is running waits for it to
settle — before its intent, so the wait is interruptible — and is then decided
against the state the plugin landed in (BEH-BR-073); a call that arrives on a
parked system stop, or whose awaited system stop parks while it waits,
resumes it, or, for `retry` and `enable`, fails with
`Conflict { pending: "dependency-loss" }` (BEH-BR-073, BEH-BR-074); a child's
parked stop that removes it is resumed by no operator call but `remove` (`abort` is
refused for it), and
otherwise only by a cascade, shutdown, or — when it was parked outside its
parent's stop, and before the parent's stop has begun — the close of its
sub-scope or its `unmount`, the last two
under `drainTimeout`, revoking and never parking again (BEH-BR-121,
BEH-BR-125). Once
shutdown has begun, no stop parks: shutdown takes over every stop under its
own limits (BEH-BR-105, BEH-BR-107).

**Implication**: two builds, or a build and a stop, of the same plugin never
race, so a plugin's resources are never acquired twice or released while
being acquired. Concurrent operator actions on one plugin resolve to a stated
outcome instead of interleaving
([RSK-BR-019](gxp/03-risk-assessment.md#rsk-br-019)).

**Verification** *(Planned)*: a property test on the test host with many
concurrent callers per plugin, asserting at every step at most one transition
step running and at most one operator operation in flight per plugin, no step
running for a parked stop, and linearization in arrival order; scenarios for
an operator call arriving while a system stop is running, and for each call
arriving on a parked system stop.

**Related**: [BEH-BR-026](behaviors/04-states-and-snapshots.md), [BEH-BR-065](behaviors/08-operation-legality.md), [BEH-BR-072](behaviors/08-operation-legality.md), [BEH-BR-073](behaviors/08-operation-legality.md), [BEH-BR-074](behaviors/08-operation-legality.md), [BEH-BR-080](behaviors/08-operation-legality.md), [BEH-BR-128](behaviors/14-children-and-groups.md), [ADR-BR-012](decisions/012-intent-and-linearization.md), [ADR-BR-013](decisions/013-total-operation-legality.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is transition steps and operator operations in flight per plugin
evidence: none
status: Planned
unchecked: no test citing this id asserts mutual exclusion of transitions under concurrent calls, a timing and concurrency property
```

---

## INV-BR-010: Intent survives caller interruption

Once a call's intent is recorded, interrupting the caller ends only the
caller's wait — the transition and its terminal audit record proceed — and
interrupting it before that point leaves the host unchanged, with no record,
one `rejected` record (interrupted while the gate decides), or a `requested`
record answered by one `failed` (`Interrupted`) record.

**Source**: `packages/core/src/Host.ts` — the passage from the
gate's approval (or from validation, when no gate is wired) to the enqueue of
the `requested` record is uninterruptible; from that enqueue until the intent
is recorded, an interruption runs an interruption finalizer on the call path
that writes a `failed` terminal record (`Interrupted`), which is then the
call's only terminal record, and changes nothing; deciding the outcome at the
linearization point is uninterruptible; the transition then runs in the
reconciler's fibers, and the caller awaits its outcome through a `Deferred`.
With a sink wired the whole call runs in a fiber of the host, so its terminal
record is written whatever becomes of the caller.
Core offers no cancel operation; undoing a request is the opposite operation.

**Implication**: an interrupted caller never leaves a half-applied operation —
a plugin stopped but not restarted, a definition swapped but not built — and
never leaves a `requested` record with no outcome after it. Whether a change
happened is decided by the host, not by how long a caller was willing to
wait.

**Verification** *(Planned)*: scenarios on the steppable test host that
interrupt the caller at each step of the call order and at each step of the
transition; a property test asserting that for every interruption point
exactly one of these holds: the host is unchanged with no record; the host is
unchanged with one `rejected` record ("caller-interrupted"); the host is
unchanged with a `requested` record followed by one `failed` (`Interrupted`)
record; or the transition completes and exactly one terminal record follows
the `requested` record. A scenario interrupts a caller whose `requested`
record is still being retried and asserts that no `failed`
(`AuditUnavailable`) record follows the `Interrupted` one (acceptance check
46 of BEH-BR-184).

**Related**: [BEH-BR-066](behaviors/08-operation-legality.md), [BEH-BR-067](behaviors/08-operation-legality.md), [BEH-BR-074](behaviors/08-operation-legality.md), [BEH-BR-101](behaviors/11-configuration.md), [BEH-BR-156](behaviors/18-reconciliation-and-confluence.md), [BEH-BR-188](behaviors/22-attributable-operations.md), [BEH-BR-203](behaviors/23-audit-sink-and-record.md), [BEH-BR-221](behaviors/25-operation-gate.md), [ADR-BR-012](decisions/012-intent-and-linearization.md), [ADR-BR-008](decisions/008-error-taxonomy.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is the outcome of a call interrupted at each step of the call order
evidence: none
status: Planned
unchecked: no test interrupts a caller at each step to check the intent still completes or is recorded
```

---

## INV-BR-011: Every state and operation pair has a defined outcome

For every plugin state — the seven states, `dormant` included (BEH-BR-247;
CCR-BR-017), unknown, `failed` with phase "cleanup", and a closing host —, every operation, and every operation in flight, the call has
exactly one outcome — proceed, no-op, join, supersede, conflict or a named
error — and every route to an operation uses the same tables.

**Source**: `packages/core/src/Legality.ts` — the state ×
operation table and the in-flight table as total maps, typed so that a
missing cell is a compile error. `packages/core/src/Operations.ts`, for
the host, `PluginHandle` and the actions of a `reconcile` decide every
call through those maps only, at the linearization point.

**Implication**: no combination of state and request falls into behaviour
nobody specified. The gaps the predecessor design left open — `restart` of a
`starting` plugin, `remove` of a plugin whose cleanup failed, `retry` during a
stop — each have one written answer, and a handle, an adapter and `reconcile`
cannot disagree with the `Host` about it.

**Verification** *(Planned)*: a type-level check that both tables are total
over their key unions; one scenario per cell of each table, as the acceptance
checks of the core require; a property test asserting that the same operation
issued through `Host`, `PluginHandle` and `reconcile` has the same outcome.

**Related**: [BEH-BR-047](behaviors/06-removal.md), [BEH-BR-069](behaviors/08-operation-legality.md), [BEH-BR-071](behaviors/08-operation-legality.md), [BEH-BR-072](behaviors/08-operation-legality.md), [BEH-BR-077](behaviors/08-operation-legality.md), [BEH-BR-109](behaviors/12-shutdown-and-hosting.md), [ADR-BR-013](decisions/013-total-operation-legality.md), [ADR-BR-005](decisions/005-failure-is-sticky.md), [ADR-BR-026](decisions/026-deterministic-test-host.md).

**Check**:

```yaml
predicate: legal
scope: model legal and flight agree with the generated state and in-flight tables for every row and operation, with a few prototype legality calls
evidence:
  - prototypes/host-core/test/model.test.ts
status: Tested
unchecked: the tables are checked against the model and themselves; that every host route consults them and the observable outcome of each cell are not asserted here
```

---

## INV-BR-012: A definition error registers nothing

An `install` or `replace` that fails with an `InstallError` or `ReplaceError`
leaves no trace in the host: no snapshot entry, no revision increment, no
reserved provider slot, no stored override and no event. It leaves no audit
record when the failure is decided before the gate (BEH-BR-188 step 4); a
definition re-validation failure at intent is recorded `failed`, because a
`requested` record already exists by then.

**Source**: `packages/core/src/internal/definition.ts` — definition rules
checked as a pure function of the definition.
`packages/core/src/Host.ts` (`install`) and
`packages/core/src/Operations.ts` (`replace`, `enable`) — the realm, definition, duplicate,
provider and cycle checks run before the gate and before any record or state
update, and again at the linearization point; a failure returns before the
single state update, so there is nothing to undo. `replace` checks the new
definition, and the configuration that it gets, before anything about the old
plugin stops.

**Implication**: a rejected install never leaves a half-registered plugin
holding a provider slot or an id, which would make the corrected retry fail
with `DuplicatePlugin` or `DuplicateProvider`; a rejected replace never stops
a working plugin to make room for a definition that cannot run.

**Verification** *(Planned)*: a property test over generated invalid
definitions asserting the snapshot and revision before and after the call are
equal and that no event or record was produced; a scenario in which the
installed set changes between validation and intent, asserting the call
changes nothing and ends with a `failed` terminal record; one scenario per
`InstallError` variant, and one for `replace` with an invalid definition
leaving the old plugin `active`.

**Related**: [BEH-BR-003](behaviors/01-plugin-definition.md), [BEH-BR-018](behaviors/03-installation.md), [BEH-BR-050](behaviors/07-replacement-and-reactivation.md), [BEH-BR-070](behaviors/08-operation-legality.md), [ADR-BR-008](decisions/008-error-taxonomy.md), [ADR-BR-004](decisions/004-replace-is-stop-then-start.md), [ADR-BR-006](decisions/006-one-instance-per-id-per-realm.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is snapshot, revision, events and records before and after a refused definition
evidence: none
status: Planned
unchecked: no test compares host state before and after a refused definition, so the rule is not asserted
```

---

## INV-BR-013: Configuration values are never observable

No configuration value — raw, decoded, override or source, secret or not —
appears in a snapshot, host event, log, span, metric, error value, `inspect`
result, audit record or `OperationRequest`. The one place a value leaves core
is the consumer's own `ConfigFingerprinter` port, at step 4a of BEH-BR-188,
which receives only the values of the paths it selected and returns opaque
fingerprints; a fingerprint is not a configuration value, and core computes
no fingerprint or hash itself (CCR-BR-014,
[ADR-BR-039](decisions/039-config-fingerprint-port.md)).

**Source**: `packages/core/src/Lifecycle.ts` — the decoded value is
delivered only as the activation's `Plugin.Config` service; the only
derivative that is shown is a list of changed field paths, the
selected values go only to a wired `ConfigFingerprinter`
(`packages/core/src/ConfigFingerprinter.ts`), and
`ConfigInvalid.message` is formatted from issue paths and expected forms
alone (`packages/core/src/Configuration.ts`). Where a configuration comes from
("caller", "source" or "none") is told, what it holds is not. `packages/core/src/Snapshot.ts`, `packages/core/src/Events.ts` and
`packages/core/src/Audit.ts` define their types with no field
that can hold a configuration value.

**Implication**: a secret supplied through configuration cannot leak through
the library's own diagnostics, errors or records
([RSK-BR-008](gxp/03-risk-assessment.md#rsk-br-008)). Redaction is not relied
upon: a redacted value is still withheld, because a redaction that fails open
is invisible until it has leaked.

**Verification** *(Planned)*: a property test that supplies configurations
containing sentinel strings (in plain and `Redacted` fields), drives every
operation including decode failures, and scans every observable output for
the sentinels, with a recording `ConfigFingerprinter` wired that asserts it
receives only the selected paths' values; a type-level check that the
snapshot, event, error, `AuditRecord` and `OperationRequest` types carry no
configuration value.

**Related**: [BEH-BR-028](behaviors/04-states-and-snapshots.md), [BEH-BR-103](behaviors/11-configuration.md), [BEH-BR-118](behaviors/13-observability-and-diagnostics.md), [BEH-BR-188](behaviors/22-attributable-operations.md), [BEH-BR-192](behaviors/22-attributable-operations.md), [BEH-BR-197](behaviors/23-audit-sink-and-record.md), [BEH-BR-219](behaviors/25-operation-gate.md), [ADR-BR-018](decisions/018-configuration-decoded-before-build.md), [ADR-BR-033](decisions/033-no-config-values-in-audit.md), [ADR-BR-039](decisions/039-config-fingerprint-port.md), [ADR-BR-008](decisions/008-error-taxonomy.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is every observable output scanned for sentinel configuration strings
evidence: none
status: Planned
unchecked: no test scans outputs for configuration values, so absence from logs, events, errors and snapshots is not asserted
```

---

## INV-BR-014: Every activation gets a fresh scope and memo map

Every activation builds its Layer with a memo map created for that activation
alone, in a scope forked from the host scope for that activation alone.

**Source**: `packages/core/src/Lifecycle.ts` — each activation
runs `Layer.buildWithMemoMap(build, memoMap, activationScope)` with
`memoMap` from `Layer.makeMemoMap` and `activationScope` from
`Scope.fork(hostScope, "sequential")`, and supplies exactly the captured
provider services, that activation's `Plugin.Runtime` and its
`Plugin.Config`.

**Implication**: `restart`, `retry`, `reconfigure` and `replace` acquire
resources again instead of receiving memoized values whose scope has already
closed, and one plugin's resources never live in, or are released with,
another plugin's scope. Stopping one activation releases exactly what it
acquired. The activation's fibers also start from a closed context (BEH-BR-036):
nothing of the caller's environment but References is inherited.

**Verification** *(Planned)*: scenarios in which a layer counts its
acquisitions, asserting one acquisition per activation across `restart` and
`retry` and none shared between plugins; a property test asserting that
closing one activation runs exactly that activation's finalizers.

**Related**: [BEH-BR-036](behaviors/05-activation.md), [BEH-BR-058](behaviors/07-replacement-and-reactivation.md), [BEH-BR-099](behaviors/11-configuration.md), [ADR-BR-002](decisions/002-plugin-build-is-a-layer.md), [ADR-BR-001](decisions/001-effect-v4-as-effect-system.md), [ADR-BR-021](decisions/021-children-and-groups.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is a fresh scope and memo map for each activation
evidence: none
status: Planned
unchecked: no test citing this id asserts that two activations never share scope or memoized services, including restart and replace
```

---

## INV-BR-015: Key identity is checked by identifier and by object

Service keys are matched by `ServiceId`, and when a required key and the key
its provider declares share a `ServiceId` but are different objects, the
activation fails with `KeyMismatch` before `build` runs. The same check holds
for a service of the base, whose keys `Bridger.base` declares; for a `use` or a
`lease`, which fails with `KeyMismatch`; and for the key object of an
interception. Between two
contract references with one `ServiceId`, the object check is replaced by
the version and method-name check of
[INV-BR-031](#inv-br-031-a-registered-contract-requirement-is-satisfied-by-its-registered-provider)
(BEH-BR-229; CCR-BR-017).

**Source**: `packages/core/src/Resolver.ts` — the provider table
is keyed by `ServiceId` and leads to the key object each provider declared;
capture, lease and interception compare the key object they were given with that
object by reference. A definition keeps the key objects that it declares, and
`packages/core/src/Bridger.ts` those of the base. No shape comparison or coercion is performed.

**Implication**: two copies of a package — typically after dynamic loading —
whose keys share an identifier but whose service shapes may differ cannot be
silently wired together
([RSK-BR-010](gxp/03-risk-assessment.md#rsk-br-010)). The mismatch surfaces
as a `failed` plugin with phase "activation" and a named key, instead of as a
call on the wrong shape at some later time.

**Verification** *(Planned)*: scenarios with two distinct key objects for one
`ServiceId`, provided by a plugin and by the base, asserting `KeyMismatch` and
that `build` never ran, the same of a `use` and of an
interception under the other key; a property test asserting that activation succeeds
whenever every required key is the very object its provider declared.

**Related**: [BEH-BR-006](behaviors/01-plugin-definition.md), [BEH-BR-038](behaviors/05-activation.md), [BEH-BR-229](behaviors/26-versioned-contracts.md), [ADR-BR-011](decisions/011-serviceid-is-key-identity.md), [ADR-BR-040](decisions/040-versioned-contracts-in-core.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is a key matched by identifier and by object
evidence: none
status: Planned
unchecked: no test citing this id asserts that two keys with one identifier but distinct objects are told apart, nor the reverse
```

---

## INV-BR-016: A re-entrant wait fails fast

A call that would wait for a transition step of plugin P — P's drain, its
build or its stop — made from a fiber that carries P in
`@bridger/core/HeldPlugins` (a lease on P) or in
`@bridger/core/CurrentTransition` (P's build, `load` or finalizer step),
fails immediately with `WouldDeadlock` without recording intent. Both
references name a plugin by its `PluginId`, the record `{ id, realm }`, so a lease or
step in one realm never refuses an operation on the same ID in another, and
`WouldDeadlock` names the plugin's `id` and `realm` (BEH-BR-088; CCR-BR-036). A
`shutdown` made from a fiber that carries a plugin in `CurrentTransition`
fails with `WouldDeadlock` before its `requested` record, writes no record
and joins no shutdown in progress; a `shutdown` from a fiber that carries
plugins in `HeldPlugins` only does not fail with it. `ChildHandle.unmount`
fails with `WouldDeadlock` at the call, before any wait and writing no
record, whenever the calling fiber carries in `HeldPlugins` — its own lease
or one inherited from the fiber that forked it — or in `CurrentTransition` a
plugin of the child's removal set: the child and every plugin its removal
stops first, its dependents transitively, the set guarded for the stopping
calls (CCR-BR-040). A sub-scope
finalizer never fails, so it never raises `WouldDeadlock`: when the closing
fiber carries such a lease, it does not wait for the child's removal
(BEH-BR-121, BEH-BR-126; CCR-BR-038, CCR-BR-039). `PluginHandle.requireActive`
fails with it, whenever during the wait, once the awaited plugin can become
`active` only after the caller is done (CCR-BR-101).

**Source**: `packages/core/src/Lease.ts` — admitting a lease adds
the provider's `PluginId` to the `HeldPlugins` fiber reference of the callback's
fiber, inherited by every fiber it forks, by `OptionalService.use` callbacks and
`whenAvailable` runs; admitting a scoped `lease(keys)` adds it to the
acquiring fiber's `HeldPlugins` for the life of the lease's scope, restoring
the previous value when that scope closes, and every fiber that fiber forks
afterwards inherits it (BEH-BR-083; CCR-BR-040). `packages/core/src/Lifecycle.ts` runs each
build and `load` of P, and each finalizer of P's activation scope, in a fiber
that carries P in `CurrentTransition`, and so does every fiber that step
forks and awaits before returning; it never adds P to `HeldPlugins`. Fibers
the host forks through `background` or `whenAvailable` carry no plugin in
`CurrentTransition` and only the leases they hold in `HeldPlugins`, a scoped
`lease(keys)` that the forking fiber holds or has inherited included, which
they inherit (BEH-BR-083; CCR-BR-041), and a `use` they were started in not
(CCR-BR-070; `packages/core/src/CodeContext.ts`). The read of a configuration
source for `reconfigure` carries what its caller holds, as that caller waits
for it (CCR-BR-099). A fiber
that P's build, `load` or finalizer forks without awaiting it by any other
means — `Effect.forkScoped` into the activation scope, `Effect.forkDaemon` —
inherits P in `CurrentTransition` for its whole life, and its guarded calls
on P fail with `WouldDeadlock` after the step has returned: a documented
false positive (BEH-BR-088; CCR-BR-037). `packages/core/src/EventBus.ts`
dispatches `parallel`, `check`, `ask` and `waterfall` listeners in the
dispatcher's fiber context, so both references follow the call; `emit` and
`observe` listeners, which the dispatcher does not await, inherit `HeldPlugins` but carry no plugin in
`CurrentTransition` (BEH-BR-144). `packages/core/src/Operations.ts` checks both
references for `remove`, `replace`, `restart`, `disable`, `reconfigure` of P
or of a provider whose stopping would first stop P — also where P, or a plugin
that has to close before it, drains for another call that waits for the one named
(`stopEndsAfter` in `packages/core/src/Resolver.ts`) — and for `retry` and
`enable` of P while a system stop of P is running, at step 7 of the call
order (BEH-BR-188): before the call waits for anything, and again at the
linearization point before the intent, where a join — and so a wait for the
joined operation's step — first becomes known. These checks follow the
`requested` record and precede the intent, so that a refused call changes
nothing and, with a sink wired, ends with a `failed` terminal record. For
`unmount`, which is not a call of BEH-BR-188 and has no `requested` record,
`packages/core/src/Children.ts` checks `HeldPlugins` and `CurrentTransition` against the child's removal
set at the call, before any wait and before any record (CCR-BR-040), so that a refused `unmount` writes none; at
the start of a sub-scope finalizer it reads the closing fiber's
`HeldPlugins` against the same set to decide whether the finalizer waits
(BEH-BR-121, BEH-BR-126; CCR-BR-039). For
`awaitIdle`, which is not a mutating call, `packages/core/src/Host.ts` checks both references when the
call is made, and for `requireActive` after every change as well, by a question in
`packages/core/src/Observation.ts`. For `shutdown` it reads `CurrentTransition` only, after
attribution and before the `requested` record (BEH-BR-105, BEH-BR-188).

**Implication**: a lease callback, a build or a finalizer that asks the host
to stop the plugin it belongs to or is using fails at once instead of waiting
for its own step or lease to end. The check follows the carried reference
only: a request relayed through a fiber that does not inherit it is not
detected, and this invariant does not claim it is
([RSK-BR-011](gxp/03-risk-assessment.md#rsk-br-011)).

**Verification** *(Planned)*: one scenario per guarded operation and for
`awaitIdle` from a lease callback, a forked fiber, a `whenAvailable` run, an
event listener, a build, a `load`, a fiber a build forks and awaits, and a
finalizer of the activation scope (acceptance check 48 of BEH-BR-184), and
an `emit` listener of an event emitted from a build, which is not refused for
that build's plugin; for
`shutdown`, a scenario from a build and from a finalizer, each failing with
`WouldDeadlock`, writing no record and leaving a shutdown in progress
unjoined, and one from a lease callback, which proceeds and is ended by the
overall shutdown limit; a scenario in which
the join that would make the call wait is known only at the linearization
point; with a sink wired, a scenario asserting that a mutating call refused
with `WouldDeadlock` — every one but `shutdown`, which writes none — leaves
exactly one `requested` and one `failed` record and an unchanged snapshot;
a scenario with the same plugin ID in two realms, a lease on one not refusing
an operation on the other; a scenario pinning the stated limit, in which the
request is relayed through an unrelated fiber and is not detected; and an
`unmount` from a holder of a lease on the child, and one from a holder of a
lease on a dependent of the child, each failing with `WouldDeadlock` before
any wait and writing no record whether the parent is active, its
operator-rooted stop drains or parks, or its stop has no caller, and a
sub-scope close from such a fiber, which does not fail and does not wait,
and an `unmount` from the child's own finalizer fiber, which carries the
child in `CurrentTransition`, failing with `WouldDeadlock` the same way;
and a `background` fiber forked after a scoped `lease(keys)` on a provider,
whose `remove` of that provider fails with `WouldDeadlock` (checks 48 and
89; CCR-BR-041).

**Related**: [BEH-BR-040](behaviors/05-activation.md), [BEH-BR-078](behaviors/08-operation-legality.md), [BEH-BR-088](behaviors/09-leases.md), [BEH-BR-105](behaviors/12-shutdown-and-hosting.md), [BEH-BR-121](behaviors/14-children-and-groups.md), [BEH-BR-126](behaviors/14-children-and-groups.md), [BEH-BR-136](behaviors/15-optional-and-reactive.md), [BEH-BR-144](behaviors/16-event-bus.md), [BEH-BR-188](behaviors/22-attributable-operations.md), [ADR-BR-016](decisions/016-reentrancy-detection.md).

**Check**:

```yaml
predicate: none
scope: waits requested from fibers carrying a lease or a transition reference
evidence: none
status: Planned
unchecked: a request relayed through a fiber that does not inherit the carried reference (RSK-BR-011)
```

---

## INV-BR-017: Every drain is bounded unless declared forever

Every wait for leases or holders to end — on a stopping plugin, on runtime
failure, at shutdown, on a registry contribution and on a retired generation
value — has a finite limit unless the caller declared `"forever"` explicitly.

**Source**: `packages/core/src/Lease.ts` — every drain takes a
`Duration | "forever"` limit measured with `Clock`, defaulting to
`BridgerOptions.drainTimeout` (30 seconds); no default is unbounded. On
expiry, the outcome depends on whether an operator call is at the root of the
path. A call has one limit for all that it stops: the plugin it names, its
dependents and children, at any depth. Until none of them is in use any more
nothing of it closes, and until then its stop can be undone. When the limit
passes, `onDrainTimeout` of the call decides. With "revoke" the call takes the
remaining leases back and goes on. Otherwise it fails with `DrainTimeout`, and
in the same revision the whole set is undone, each plugin `active` again in the
activation it had ("abort", the default), or parked, `stopping` and closed to new
callers ("park"; with "abort" only where the provider or the parent of the
named plugin stops too) (BEH-BR-074, BEH-BR-079, BEH-BR-080); a dependent's stop
parked this way is a parked system stop (`reason` "dependency-loss"). The limit
also runs while the call waits for a dependent's running build step, or for one
that closes for another call, and then expires as `DrainTimeout` with `leases` 0.
Once all has drained the stop is ending: nothing of it is undone or parked any
more, and a parked dependent of what ends is taken along. A path with no caller — a runtime
failure, a refused background restart (BEH-BR-267), a cascade whose root is
one of these, a dependency-loss stop with no operator call at its root, or a
sub-scope close or `unmount` that itself removes a child or takes over a stop
of it begun outside its parent's stop, draining or parked, with the cascades
that stop the child's own dependents (BEH-BR-121, BEH-BR-126) — never parks: it revokes the remaining
leases, including those on dependents (BEH-BR-086, BEH-BR-095), and an expiry
while it waits for a build continues the wait under `buildTimeout`. Shutdown,
whose limits are in `packages/core/src/Close.ts`, never parks
either: once it has begun, no drain expiry parks a stop; shutdown takes the
stop over, drains under `drainTimeout` and revokes only once its overall limit
has passed (BEH-BR-105, BEH-BR-107). A parked stop met by a path with no
caller, or by shutdown, is resumed under those limits and revoked on
expiry. A sub-scope close or `unmount` that waits for a child removal its
parent's stop or shutdown already began — from the revision in which the
parent becomes `stopping`, its activation fails or shutdown begins, whichever comes first — sets
no limit of its own and never shortens shutdown's: it waits under that
stop's limits —
undone or parked with an operator call at its root, revoked only once the overall
limit has passed under shutdown, revoked at `drainTimeout` only on a path
with no caller (BEH-BR-086, BEH-BR-121; CCR-BR-036, CCR-BR-039). It never
resumes a child stop the parent's stop parked (CCR-BR-037). No wait of a
sub-scope close or an `unmount` is entered on a lease the closing or calling
fiber carries in `HeldPlugins`, its own or inherited, on a plugin of the
child's removal set (the child and its dependents, transitively): the
finalizer, which never fails, then does not wait — a removal it would begin
or take over goes to the host as a removal with no caller, forked outside
the closing fiber, and a removal the parent's stop began stays the parent's
— and logs a warning naming the child; an `unmount` fails with
`WouldDeadlock` at the call, before any wait, whatever removal is under way
or would begin (CCR-BR-038, CCR-BR-039). An `unmount` without such a lease
waits under the limits of the removal it joins or begins: the parent's
stop's, shutdown's, or `drainTimeout` with revocation for a removal with no
caller. Before the parent's stop has begun, a sub-scope close or `unmount`
that meets a stop of the child begun outside that stop — an operator call's,
another provider's cascade or the child's own system stop — takes it over
without cancelling the stop step: it waits only for that stop step — the
drain under `drainTimeout`, revoking at the limit, and an export after it
under `handoffTimeout` when the step has one — never for a build, and in the
revision that step ends begins the child's removal, so that no build of the
child begins and the owning operation and every call waiting on or queued
behind the stop are decided against the removal (BEH-BR-073): a wait
bounded by `drainTimeout`, plus `handoffTimeout` for an export, plus the
removal's own bounded steps. A removal a sub-scope close or `unmount` begins
itself on a `starting` child whose build is still queued for a
`concurrency` slot abandons that build and waits for no slot (BEH-BR-121; CCR-BR-040, CCR-BR-041). A parent's cascade
that meets such a removal or take-over waits for it and starts none of its
own; only shutdown takes it over (BEH-BR-079).
`packages/core/src/ContributionRegistry.ts` and
`packages/core/src/Generation.ts` apply the same rule: a contribution has a
`drainTimeout` and a `revokeTimeout`, and a drain of a generation that runs out of
time fails with `GenerationDrainTimeout`.

**Implication**: a lease that is never released cannot hang an operator call,
a runtime-failure transition, a cascade or shutdown indefinitely. An unbounded
wait is a visible decision in the caller's code, not an accident of a
default.

**Verification** *(Planned)*: a type-level check that drain options admit only
a duration or the literal `"forever"`; scenarios on the test host with
`Fault.holdLease` and `TestClock` advanced past each limit, asserting
`DrainTimeout` with the held count on operator-rooted paths, the whole set
`active` again in its activations by default and parked under
`onDrainTimeout: "park"`, a dependent's stop then a parked system stop, and no
finalizer run in either case; and revocation on every path with no caller, including a
runtime-failure cascade and a parked stop it meets (acceptance check 47 of
BEH-BR-184); and a sub-scope close waiting on a parent's operator-rooted stop
that revokes nothing unless the call says "revoke" and resumes nothing, and, when
the closing fiber holds a lease in the child's removal set, does not wait and
does not fail, while an `unmount` from such a fiber fails with
`WouldDeadlock` before any wait (check 89).

**Related**: [BEH-BR-045](behaviors/06-removal.md), [BEH-BR-074](behaviors/08-operation-legality.md), [BEH-BR-079](behaviors/08-operation-legality.md), [BEH-BR-080](behaviors/08-operation-legality.md), [BEH-BR-085](behaviors/09-leases.md), [BEH-BR-086](behaviors/09-leases.md), [BEH-BR-095](behaviors/10-runtime-failure-and-health.md), [BEH-BR-105](behaviors/12-shutdown-and-hosting.md), [BEH-BR-107](behaviors/12-shutdown-and-hosting.md), [BEH-BR-121](behaviors/14-children-and-groups.md), [BEH-BR-126](behaviors/14-children-and-groups.md), [BEH-BR-167](behaviors/19-contribution-registry.md), [BEH-BR-173](behaviors/20-generation.md), [BEH-BR-174](behaviors/20-generation.md), [BEH-BR-176](behaviors/20-generation.md), [ADR-BR-015](decisions/015-leases-one-primitive.md), [ADR-BR-017](decisions/017-runtime-failure-one-transition.md), [ADR-BR-024](decisions/024-shared-state-helpers.md).

**Check**:

```yaml
predicate: inv017
scope: drain starts, ends and limits on every path that waits for a lease or holder
evidence:
  - prototypes/host-core/test/model.test.ts
  - prototypes/host-core/test/pbt/properties.pbt.test.ts
status: Tested
unchecked: an author-declared `forever` is outside the bound by declaration
```

---

## INV-BR-018: Shutdown reports every failure

Every cleanup failure and every drain that overran its limit during shutdown,
and every plugin already `failed` with phase "cleanup" when shutdown began,
appears in the `CloseReport`; and the final snapshot holds exactly the
plugins the report lists as `failed` with cause "cleanup", every other plugin
having been unregistered (CCR-BR-032). Report entries and snapshot entries are
matched by the pair (`id`, `realm`), which every `CloseReport` entry carries
(BEH-BR-106, BEH-BR-147; CCR-BR-037).

**Source**: `packages/core/src/Close.ts` — `shutdown` collects the
outcome of every plugin's stop into `CloseReport.failed` (with `cause`
"cleanup" or "drain") and `CloseReport.forced`, and sets
`CloseReport.audit` from the latch; the scope-close path builds the
same report, passes it to `BridgerOptions.onClose` and logs each failure at
error level. `packages/core/src/Lifecycle.ts` never abandons a
running finalizer to meet the limit.

**Implication**: a resource that failed to release during shutdown is never
silent ([RSK-BR-009](gxp/03-risk-assessment.md#rsk-br-009)), including on the
scope-close path where no caller receives a return value. A leak already
known before shutdown is reported again rather than assumed resolved.

**Verification** *(Planned)*: scenarios with `Fault.stopFails` and
`Fault.holdLease` on several plugins, asserting each appears in `failed` with
the right `cause`; a property test asserting the number of `failed` entries
equals the number of injected cleanup and drain failures, on both the
explicit and the scope-close path, and that the plugins of the final
snapshot are exactly those listed with cause "cleanup".

**Related**: [BEH-BR-075](behaviors/08-operation-legality.md), [BEH-BR-105](behaviors/12-shutdown-and-hosting.md), [BEH-BR-106](behaviors/12-shutdown-and-hosting.md), [BEH-BR-108](behaviors/12-shutdown-and-hosting.md), [BEH-BR-109](behaviors/12-shutdown-and-hosting.md), [ADR-BR-009](decisions/009-managedruntime-hosting.md), [ADR-BR-005](decisions/005-failure-is-sticky.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is the shutdown report against injected stop failures
evidence: none
status: Planned
unchecked: no test injects stop failures and checks each appears in the report, nor timeouts during shutdown
```

---

## INV-BR-019: Optional dependencies never gate activation

A key listed in `optional` never keeps a plugin from activating, never
appears in `missingServiceIds`, takes no part in cycle detection or start
ordering, and its provider leaving never changes the state of the plugin that
lists it.

**Source**: `packages/core/src/Resolver.ts` — optional keys are
excluded from the requirement set and from the resolved-edge graph.
`packages/core/src/PluginRuntime.ts` — `whenAvailable` runs live in
child scopes of the activation whose start, completion and interruption do
not touch the plugin's own state; `OptionalService.isThere` is a point-in-time existence check.
`packages/core/src/internal/definition.ts` rejects a key listed in both
`requires` and `optional`.

**Implication**: an optional integration cannot leave a plugin `waiting`,
`failed` or restarting. A plugin that uses another when present keeps running
when it is absent, which is the whole point of declaring it optional.

**Verification** *(Planned)*: a property test over generated graphs with
optional edges, asserting the plugin's state sequence is the same with the
optional provider present, absent or flapping; scenarios for `whenAvailable`
interruption leaving the plugin `active`, and for `InvalidDefinition` on a
key that is both required and optional.

**Related**: [BEH-BR-129](behaviors/15-optional-and-reactive.md), [BEH-BR-130](behaviors/15-optional-and-reactive.md), [BEH-BR-132](behaviors/15-optional-and-reactive.md), [ADR-BR-022](decisions/022-optional-and-reactive-dependencies.md), [ADR-BR-010](decisions/010-cordis-parity.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is state sequence of a plugin with an optional provider present, absent or flapping
evidence: none
status: Planned
unchecked: no test citing this id asserts the optional provider never gates activation, including flapping timing
```

---

## INV-BR-020: A realm changes resolution only

A realm changes which provider a key resolves to, and nothing else: plugins
in different realms share one process, one host scope, one event bus and one
heap.

**Source**: `packages/core/src/Realm.ts` — a realm is a fixed
record of its id, isolated keys and interceptions. Only
`scopeOf` there says what a key means in it, and
`packages/core/src/Resolver.ts` asks it. No other module
branches on a realm except to form the plugin identity (id, realm). No type,
error or event calls a realm isolation, sandboxing, tenancy enforcement or
access control.

**Implication**: nobody is led to rely on a realm to contain untrusted or
tenant-separated code ([RSK-BR-013](gxp/03-risk-assessment.md#rsk-br-013)). A
plugin in one realm can still reach another realm's objects through the
event bus, a shared module or the heap, and the specification says so rather
than implying a boundary that does not exist.

**Verification** *(Planned)*: scenarios showing a key isolated in a realm
never resolves outside it, and showing that plugins in two realms exchange
events and share base services; a scenario showing that `defineRealm`
refuses to isolate `Bridger.Host` or `Bridger.Events` with `InvalidRealm`,
so that no realm can hold a second host or bus (CCR-BR-032); a documentation
check that the API reference and guides do not describe realms as a
security boundary.

**Related**: [BEH-BR-012](behaviors/02-host-construction.md), [BEH-BR-137](behaviors/16-event-bus.md), [BEH-BR-145](behaviors/17-realms-and-interception.md), [BEH-BR-146](behaviors/17-realms-and-interception.md), [BEH-BR-150](behaviors/17-realms-and-interception.md), [ADR-BR-019](decisions/019-realms-are-resolution-namespaces.md), [ADR-BR-027](decisions/027-core-exclusions.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is resolution inside and outside a realm, and events and base services across realms
evidence: none
status: Planned
unchecked: no test citing this id asserts that a realm changes resolution only and leaves events and base services shared
```

---

## INV-BR-021: Reconcile is idempotent

Running `reconcile(D, o)` again on one realm after it has completed issues no
action, and once the host is idle the plugins that lists of `o.scope` have
installed in that realm depend only on `D`, not on the edit history that led there.

**Source**: `packages/core/src/Reconcile.ts` — a diff by id
between `D` and the plugins of the realm that `o.scope` owns, the scope kept on
each registration, definition sameness decided by object identity or by equal
`meta.version` and `meta.digest`, and overrides compared structurally; each
derived action is issued as an ordinary operation through
`packages/core/src/Host.ts`. Plugins the scope does not own, and those
of another realm, are never acted on; an entry that names a realm is rejected with
`InvalidDefinition`.

**Implication**: a control loop can re-apply the same desired list on every
tick without restarting anything or repeating any side effect. The only
permitted divergence is a plugin that failed, which reconcile does not retry
([INV-BR-007](#inv-br-007-failure-is-sticky)).

**Verification** *(Planned)*: a property test over generated desired lists
and edit histories, asserting that a second run reports every entry
`unchanged` and that the owned set after idle depends only on `D`; a scenario
asserting that, with a sink wired, the second run still writes its parent
pair, the terminal record carrying `noop: true` and `children: 0`.

**Related**: [BEH-BR-154](behaviors/18-reconciliation-and-confluence.md), [BEH-BR-155](behaviors/18-reconciliation-and-confluence.md), [BEH-BR-159](behaviors/18-reconciliation-and-confluence.md), [BEH-BR-160](behaviors/18-reconciliation-and-confluence.md), [BEH-BR-201](behaviors/23-audit-sink-and-record.md), [ADR-BR-023](decisions/023-desired-state-reconcile.md), [ADR-BR-010](decisions/010-cordis-parity.md).

**Check**:

```yaml
predicate: none
scope: a property over random list pairs (40 runs, pinned seed) reconciles the second list twice and asserts the repeat reports nothing changed
evidence:
  - prototypes/host-core/test/pbt/properties.pbt.test.ts
status: Tested
unchecked: sampled with four trivial plugins, not proved; replacement, reconfiguration, failing plugins and the owned set after repeat runs are not asserted
```

---

## INV-BR-022: One requested and one terminal record per mutating call

Every mutating call that passes attribution, latch and gate checks produces
exactly one `requested` and one terminal record. A call refused at the gate,
or by the refusal list at step 4b of BEH-BR-188, produces exactly one
`rejected` record and no `requested` record. A call refused for attribution
or by the latch produces no record.

This holds when an `AuditSink` is wired; with none, no call produces a record
([INV-BR-026](#inv-br-026-an-unwired-sink-or-gate-changes-nothing)). A call
that fails `HostClosed`, validation or its configuration fingerprints (step
4a) — checks that precede the gate — also produces no record, and so does a
`shutdown` refused with `WouldDeadlock`, which is decided before its
`requested` record (BEH-BR-105, BEH-BR-188), and a call whose `requested` record is dropped
because the writer's queue is full: it fails at once with `AuditUnavailable`,
and the latch and the drop count record the loss (BEH-BR-202). The terminal
record is one of `completed`, `failed`, `superseded` or `joined`, and a no-op
is recorded as `completed` with `noop: true`. `reconcile` produces one such
pair for the call and one pair (or one `rejected` record) per entry action,
and a `replace` that returns to its `rollback` one more for that (BEH-BR-049).
A call the gate is deciding when the host closes fails `HostClosed` too, but
after it reached the gate, and leaves a `rejected` record (BEH-BR-221).
`shutdown` is not gated; its `requested` record is attempted, and when it
cannot be written shutdown proceeds and the latch is set
([INV-BR-029](#inv-br-029-the-audit-degraded-latch-blocks-operator-mutations)).
A `reconcile` running when shutdown begins may end with no parent terminal
record: when shutdown's wait for that record ends without it, the record is
logged as lost and the latch is set rather than written after shutdown's own
terminal record (BEH-BR-108; CCR-BR-036).

**Source**: `packages/core/src/Oversight.ts` — the fixed call pipeline
(`HostClosed`, attribution, latch, validation, configuration fingerprints,
refusal list, gate, `requested` record, intent; for `shutdown`, its
`WouldDeadlock` check before the `requested` record). `packages/core/src/OperationGate.ts` decides what
is a refusal. `Oversight.ts` creates its `rejected` record,
the `requested` record before intent and the terminal record, in a fiber of
the host, once the outcome is known, after every system record the
transition produced, so neither caller interruption nor a failed transition
can skip it; for a call interrupted before its intent, the call path's
interruption finalizer creates the `failed` (`Interrupted`) record instead
(BEH-BR-188). The first terminal cause wins, so no call receives a second
terminal record (BEH-BR-198).

**Implication**: every lifecycle change an operator requested is bracketed in
the trail by its request and its outcome
([RSK-BR-004](gxp/03-risk-assessment.md#rsk-br-004)), and a request with no
outcome, or an outcome with no request, signals a defect rather than a normal
case ([RSK-BR-006](gxp/03-risk-assessment.md#rsk-br-006)). A refusal is
recorded as a refusal, never as a request that was later abandoned.

**Verification** *(Planned)*: a property test on the test host with the
in-memory sink fixture over generated operation sequences (each generated
call with its own `correlationId`), refusals and caller interruptions,
pairing each `requested` record with the terminal record of the same call —
the record of that call's `correlationId`, `operation` and `target` that
follows it; a `joined` record, which carries the joined operation's
`correlationId`, is linked to its call as BEH-BR-200 states — and asserting
exactly one terminal record for every call that passed step 6 of BEH-BR-188,
exactly one `rejected` record for gate and refusal-list refusals and none for
attribution, latch, `HostClosed`, validation or fingerprint failures, for a
`shutdown` refused with `WouldDeadlock`, or for a call whose `requested`
record was dropped for overflow; scenarios for join, supersession, no-op,
`reconcile` and `shutdown`; for a resumption of a parked operation, whose
caller's terminal record carries `resumes` and the parked call receives no
further record; for a caller interrupted before its intent (`failed`,
`Interrupted`); and for an interruption while the `requested` record is being
retried, where `Interrupted` is the only terminal record and no
`AuditUnavailable` record follows.

**Related**: [BEH-BR-105](behaviors/12-shutdown-and-hosting.md), [BEH-BR-158](behaviors/18-reconciliation-and-confluence.md), [BEH-BR-188](behaviors/22-attributable-operations.md), [BEH-BR-190](behaviors/22-attributable-operations.md), [BEH-BR-195](behaviors/23-audit-sink-and-record.md), [BEH-BR-196](behaviors/23-audit-sink-and-record.md), [BEH-BR-198](behaviors/23-audit-sink-and-record.md), [BEH-BR-199](behaviors/23-audit-sink-and-record.md), [BEH-BR-200](behaviors/23-audit-sink-and-record.md), [BEH-BR-201](behaviors/23-audit-sink-and-record.md), [BEH-BR-218](behaviors/25-operation-gate.md), [BEH-BR-220](behaviors/25-operation-gate.md), [ADR-BR-030](decisions/030-audit-sink-port.md), [ADR-BR-031](decisions/031-audit-failure-policy.md), [ADR-BR-012](decisions/012-intent-and-linearization.md), [ADR-BR-023](decisions/023-desired-state-reconcile.md), [ADR-BR-028](decisions/028-gxp-scope.md).

**Check**:

```yaml
predicate: inv022
scope: audit records per mutating call, once idle
evidence:
  - prototypes/host-core/test/model.test.ts
  - prototypes/host-core/test/pbt/properties.pbt.test.ts
status: Tested
unchecked: a host with no sink wired writes no record; the invariant holds only with a sink
```

---

## INV-BR-023: The audit sequence is contiguous per host

The `auditSeq` values a host hands to its sink start at 1 and run 1, 2, 3, …
with no gap, each number belonging to exactly one record for the life of the
host.

**Source**: `packages/core/src/AuditWriter.ts` — a counter
owned by the host's single audit writer, assigned at the serialization point immediately before a
record's first write attempt. A failed or timed-out write is retried with the
same record — same `recordId`, same `auditSeq` — before any other record is
handed over, so a failed write does not consume its number. The counter is
independent of the event `seq` and of `HostSnapshot.revision`, and a new host
starts again at 1 with a new `hostId`.

**Implication**: a reviewer can order records by `auditSeq` rather than by a
wall clock that may step ([RSK-BR-021](gxp/03-risk-assessment.md#rsk-br-021)),
and a missing number between two present ones reveals a lost record
([RSK-BR-006](gxp/03-risk-assessment.md#rsk-br-006)). The guarantee has stated
limits: a record dropped for writer overflow, or still queued when the
process ends, was never numbered and leaves no gap, and a record whose write
was being retried when the host closed holds a number no later record
follows, so it leaves none either; an overflow drop is signalled by the latch
and the error log, a numbered record unwritten at close by the error log and
`HostControls.closed` (`CloseTail.lastWritten` below `lastNumbered`), a
terminal, `rejected` or system record unwritten at close, numbered or not,
also by the latch carried as `CloseTail.state`, as is `shutdown`'s
own `requested` record unwritten at close (BEH-BR-110), any other
`requested` record never numbered by the error log only, never by
`CloseReport.audit`, which is produced before the close flush
(BEH-BR-205, BEH-BR-213; CCR-BR-036, CCR-BR-037, CCR-BR-038, CCR-BR-039).
`verifyAuditSequence` detects gaps, duplicates and disorder only — it is not
tamper evidence, and records altered, renumbered consistently or removed from
the end of the trail pass it.

**Verification** *(Planned)*: a property test with a sink fixture that fails
and times out on a generated schedule, asserting the sequence of distinct
`auditSeq` values handed over is 1…n in order and that every retry repeats
the same `recordId`; a property test of `verifyAuditSequence` over generated
traces with injected gaps, duplicates and reorderings, and over a traced
alteration it must not detect.

**Related**: [BEH-BR-202](behaviors/23-audit-sink-and-record.md), [BEH-BR-205](behaviors/23-audit-sink-and-record.md), [BEH-BR-212](behaviors/24-time-ids-and-sequence.md), [BEH-BR-213](behaviors/24-time-ids-and-sequence.md), [BEH-BR-214](behaviors/24-time-ids-and-sequence.md), [BEH-BR-215](behaviors/24-time-ids-and-sequence.md), [ADR-BR-037](decisions/037-audit-sequence-separate-from-event-seq.md), [ADR-BR-030](decisions/030-audit-sink-port.md), [ADR-BR-025](decisions/025-deterministic-time-and-ids.md).

**Check**:

```yaml
predicate: inv023
scope: a property over random histories of up to 14 operations (30 runs) checks the sequence from the in-memory sink with inv023 and the host verifier
evidence:
  - prototypes/host-core/test/model.test.ts
  - prototypes/host-core/test/pbt/properties.pbt.test.ts
status: Tested
unchecked: sampled, not proved; the sink always stores, so retries after sink failure, the degraded latch and multi-host sequences are not exercised
```

---

## INV-BR-024: Time and identifiers come only from services

Every time core reads comes from Effect's `Clock`, and every identifier core
creates comes from the `IdGenerator` service, whose values are unique within
their host and across every host whose outputs reach a common store — an
obligation on the generator, which core states and does not check.

**Source**: `packages/core/src/IdGenerator.ts` — the
`@bridger/core/IdGenerator` service, read with `Effect.serviceOption` at
construction, with a default backed by `crypto.randomUUID`, the one recorded
exemption. `packages/core/src/Host.ts` draws the `hostId`, every
`recordId` and every generated `correlationId` from it, and reads every
timestamp, duration, timeout and schedule from `Clock`; ordering counters
(`revision`, event `seq`, `auditSeq`, registry revisions) are host-owned
deterministic counters. Durations and limits use the monotonic time of
`Clock`, timestamps its wall time. A generator that fails after construction
is logged and the default supplies that value.
`packages/core/src/testing/TestHost.ts`
supplies a counter-backed `IdGenerator`. An automated static
check in the core's build is to reject `Date.now()`, `performance.now()`,
`crypto.randomUUID()`, `crypto.getRandomValues()`, `Math.random()` and
argument-less `new Date()` outside the default `IdGenerator`.

**Implication**: two runs of the same script on the test host produce the
same timestamps, identifiers and records, so a lifecycle — and its audit
trail — can be reproduced exactly, and in production no two hosts, records
or generated correlations sharing a store carry one identifier unless the
generator breaks its obligation, which the sink's keep-or-refuse rule then
makes visible (BEH-BR-193)
([RSK-BR-007](gxp/03-risk-assessment.md#rsk-br-007)). The static check is a
drift guard against the ordinary form of ambient time and randomness; being
textual, it cannot see an aliased or indexed call, and is not described as
proof.

**Verification** *(Planned)*: the static source check, run in the build; a
scenario running one operation script twice on fresh test hosts and asserting
byte-identical snapshots, events and audit records; a scenario asserting
`AuditRecord.timestamp` follows `TestClock` exactly in ISO-8601 UTC with
milliseconds; acceptance check 114 for the uniqueness of the default and
counter generators; for a provided generator, installation check 8 of the
validation plan §5.1.

**Related**: [BEH-BR-016](behaviors/02-host-construction.md), [BEH-BR-120](behaviors/13-observability-and-diagnostics.md), [BEH-BR-179](behaviors/21-testing-host.md), [BEH-BR-193](behaviors/23-audit-sink-and-record.md), [BEH-BR-195](behaviors/23-audit-sink-and-record.md), [BEH-BR-209](behaviors/24-time-ids-and-sequence.md), [BEH-BR-210](behaviors/24-time-ids-and-sequence.md), [BEH-BR-211](behaviors/24-time-ids-and-sequence.md), [ADR-BR-025](decisions/025-deterministic-time-and-ids.md), [ADR-BR-026](decisions/026-deterministic-test-host.md).

**Check**:

```yaml
predicate: none
scope: time and identifiers read by core, by source check and by running a script twice
evidence: none
status: Planned
unchecked: uniqueness of what an IdGenerator returns is an obligation on the generator, stated and not checked
```

---

## INV-BR-025: No mutation proceeds without required attribution

A mutating call whose resolved context does not meet the attribution policy
fails with `Unattributed` or `ReasonRequired` before the latch, the gate or
any record, and changes nothing. The one check made later is a `reconcile`'s:
`requireReason` is applied at step 2 to the diff computed at the call, and
again to the diff recomputed at its intent; when the recomputed diff adds an
operation that needs a reason the call lacks, the call fails with
`ReasonRequired`, a parent `failed` terminal record, and no entry action, so
it still changes nothing. The one exemption is the host-originated
`shutdown` performed when the host scope closes: it is attributed to
`Actor.system` and is not subject to `attribution.require` or
`attribution.requireReason`. An explicit `shutdown()` call is checked.

**Source**: `packages/core/src/Attribution.ts` — resolves the
call's context (a per-call `options.context` wins over the
`@bridger/core/CurrentActor` reference) and applies the policy: an actor with
a blank `id` always fails; with `attribution.require: true`,
`Actor.unattributed`, `Actor.system` and any `bridger:`-prefixed actor fail;
an operation listed in `attribution.requireReason` fails without a non-blank
`reason`; `acknowledgeAuditDegraded` always requires a non-reserved actor and
a non-blank reason. `packages/core/src/Oversight.ts` runs this check
second in the call order, immediately after `HostClosed`, and skips it only
for the scope-close `shutdown`, which it attributes to `Actor.system` with no
reason (otherwise `require` would refuse the reserved actor and the host scope
could not close). For `reconcile`, `requireReason` is applied to the
operations of a provisional diff at step 2, and again to the diff
recomputed at the intent, before any entry action (BEH-BR-158). Actor identity
is never inferred from a fiber, a plugin id or `ActivePlugin`, and core does
not authenticate.

**Implication**: when a deployment requires attribution, no lifecycle change
is made without an actor and, where demanded, a reason
([RSK-BR-005](gxp/03-risk-assessment.md#rsk-br-005)). Binding that actor to an
authenticated person remains the consumer's job; the defaults change nothing
for a deployment that requires neither.

**Verification** *(Planned)*: a property test over generated contexts,
operations and policies, asserting the call fails at step 2 exactly when the
policy says so, with an unchanged snapshot and no record; scenarios for
per-call override of `CurrentActor`, reserved actors, blank reasons,
`acknowledgeAuditDegraded` with the default policy, and closing the host
scope under `require: true` and `requireReason: ["shutdown"]` (the shutdown
runs, attributed to `Actor.system`) while an explicit `shutdown()` under the
same policy is refused; and a `reconcile` with no reason whose recomputed diff
adds a prune `remove` under `requireReason: ["remove"]`, which fails with
`ReasonRequired`, a `requested` and a `failed` parent record, and no entry
action.

**Related**: [BEH-BR-014](behaviors/02-host-construction.md), [BEH-BR-185](behaviors/22-attributable-operations.md), [BEH-BR-186](behaviors/22-attributable-operations.md), [BEH-BR-187](behaviors/22-attributable-operations.md), [BEH-BR-189](behaviors/22-attributable-operations.md), [BEH-BR-190](behaviors/22-attributable-operations.md), [BEH-BR-108](behaviors/12-shutdown-and-hosting.md), [BEH-BR-158](behaviors/18-reconciliation-and-confluence.md), [BEH-BR-206](behaviors/23-audit-sink-and-record.md), [ADR-BR-029](decisions/029-attributable-mutations.md), [ADR-BR-028](decisions/028-gxp-scope.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is calls under generated contexts, operations and policies
evidence: none
status: Planned
unchecked: no test citing this id asserts that a mutation without required attribution is refused for every operation and context shape
```

---

## INV-BR-026: An unwired sink or gate changes nothing

A host constructed with no `AuditSink`, no `OperationGate` and default
`attribution` behaves exactly as files 02–21 and 26–34 specify — the same outcomes,
errors, snapshots and events, with no added waiting — and nothing in it
claims an audit exists. Likewise, a host with no `ConfigFingerprinter` wired
skips step 4a of BEH-BR-188: its records and requests carry `configChange`
with paths only, no call fails with `ConfigFingerprintUnavailable`, and
`fingerprintTimeout` has no effect (CCR-BR-014). A host with no
`EntitlementView` wired gives every activation's `Plugin.Runtime.entitled`
one constant state of mode `unmetered` and nothing else (BEH-BR-089;
CCR-BR-020, CCR-BR-022).

**Source**: `packages/core/src/Host.ts` — `AuditSink`,
`OperationGate`, `ConfigFingerprinter`, `EntitlementView` and `IdGenerator` are read once, at construction, with
`Effect.serviceOption`, and are not in the requirements of `Bridger.layer` or
`Bridger.make`. With no sink, `packages/core/src/Oversight.ts` creates
no record, `auditTimeout` has no effect and the latch is never set; with no
gate, `packages/core/src/Oversight.ts` skips step 5.
`HostSnapshot.audit.state` is "unwired" for the host's whole lifetime, or
never. Core exports no gate implementation, not even an allow-all one.

**Implication**: the GxP hooks cost a deployment that does not use them
nothing, so they need no feature flag and cannot regress the lifecycle core.
An unwired host cannot be mistaken for an audited one: no snapshot, event,
log, `CloseReport` or document implies its changes are recorded. A permissive
default gate would have been a control that does nothing while appearing to
be one, so there is none.

**Verification** *(Planned)*: the acceptance scenarios of files 02–21 and
26–34 run on a host with no ports; a differential property test comparing, for generated
operation scripts, a host with no ports against one wired with the in-memory
sink fixture and a scripted gate that allows every request, asserting equal
outcomes, snapshots and events apart from audit fields and identifiers drawn
from `IdGenerator`, which are compared by order of first appearance (check
38); a type-level check
that `Bridger.layer`'s requirements exclude `AuditSink`, `OperationGate` and
`ConfigFingerprinter`.

**Related**: [BEH-BR-015](behaviors/02-host-construction.md), [BEH-BR-188](behaviors/22-attributable-operations.md), [BEH-BR-192](behaviors/22-attributable-operations.md), [BEH-BR-193](behaviors/23-audit-sink-and-record.md), [BEH-BR-194](behaviors/23-audit-sink-and-record.md), [BEH-BR-217](behaviors/25-operation-gate.md), [ADR-BR-030](decisions/030-audit-sink-port.md), [ADR-BR-032](decisions/032-operation-gate.md), [ADR-BR-039](decisions/039-config-fingerprint-port.md), [ADR-BR-028](decisions/028-gxp-scope.md).

**Check**:

```yaml
predicate: none
scope: only src host.ts is cited; it reads the sink and gate as optional services, but no test asserts that a host without them behaves as one with them
evidence:
  - prototypes/host-core/src/host.ts
status: Prototyped
unchecked: the rule is implemented but not asserted; equivalence of outcomes with and without the in-memory sink and gate is unchecked
```

---

## INV-BR-027: A refused or unauditable mutation changes nothing

A mutating call refused for attribution, by the latch, by validation, for
its configuration fingerprints (step 4a of BEH-BR-188), by the refusal list
(step 4b) or by the gate, or whose `requested` record cannot be written
within `auditTimeout`, records no intent and changes no plugin's state, definition,
override or provider slots, and no revision.

**Source**: `packages/core/src/Oversight.ts` — the call order of
BEH-BR-188, in which intent is recorded only after every check has passed and
the `requested` record has been written; every check is a pure decision taken
before the single state update. What a gate approved is what is done: a call
that meets another definition or another configuration of the plugin at its
intent than the gate was told of fails ("definition-changed", "config-changed"). `packages/core/src/OperationGate.ts`
fails closed: a gate that dies, is interrupted by anything other
than the caller, or exceeds `gateTimeout` is a refusal.
`packages/core/src/Oversight.ts` fails the call with
`AuditUnavailable` when the `requested` record is not written in time, and
follows the eventual write with a `failed` terminal record. For `reconcile`,
an entry whose `requested` record cannot be written stops the call; entries
already applied remain applied and recorded.

**Implication**: a change the gate refused cannot happen anyway through a
side route of the `Host` it guards
([RSK-BR-014](gxp/03-risk-assessment.md#rsk-br-014)), and a change that cannot
be recorded is not made ([RSK-BR-004](gxp/03-risk-assessment.md#rsk-br-004)).
A slow or broken gate denies rather than permits.

**Verification** *(Planned)*: a property test that injects a refusal at each
step of the call order — attribution, latch, validation, fingerprinter
failure, refusal-list refusal, scripted gate refusal, gate defect, gate
timeout, sink failure — across every mutating
operation and every route (`Host`, `PluginHandle`, group, `reconcile` entry),
asserting the snapshot and revision are unchanged; scenarios for a caller
interrupted while the gate is deciding.

**Related**: [BEH-BR-014](behaviors/02-host-construction.md), [BEH-BR-066](behaviors/08-operation-legality.md), [BEH-BR-070](behaviors/08-operation-legality.md), [BEH-BR-158](behaviors/18-reconciliation-and-confluence.md), [BEH-BR-188](behaviors/22-attributable-operations.md), [BEH-BR-203](behaviors/23-audit-sink-and-record.md), [BEH-BR-218](behaviors/25-operation-gate.md), [BEH-BR-220](behaviors/25-operation-gate.md), [BEH-BR-221](behaviors/25-operation-gate.md), [BEH-BR-222](behaviors/25-operation-gate.md), [BEH-BR-267](behaviors/28-plugin-principal-and-mandatory-policy.md), [ADR-BR-031](decisions/031-audit-failure-policy.md), [ADR-BR-032](decisions/032-operation-gate.md), [ADR-BR-029](decisions/029-attributable-mutations.md), [ADR-BR-012](decisions/012-intent-and-linearization.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is snapshot and records after a refusal injected at each step of the call order
evidence: none
status: Planned
unchecked: no test injects refusals at each step to check nothing changed, including audit write failure
```

---

## INV-BR-028: Audit records carry no configuration values

No `AuditRecord` and no `OperationRequest` contains a configuration value —
raw, decoded, redacted, hashed or summarized — in any field; a configuration
change is described only by `configChange: { paths, fingerprints? }`. The one
exception is `fingerprints`: opaque strings produced by the consumer's
`ConfigFingerprinter` port at step 4a of BEH-BR-188, for a subset of `paths`.
A fingerprint is not a configuration value, and core computes no fingerprint
or hash itself (CCR-BR-014,
[ADR-BR-039](decisions/039-config-fingerprint-port.md)). `configFrom` says where a
configuration comes from, "caller", "source" or "none", before and after a
`replace` or a `reconfigure`, and nothing of what it holds.

**Source**: `packages/core/src/Configuration.ts` — for a `reconfigure` or
`replace` with a value, which is decoded at the call, computes the paths of the
decoded fields that differ from the configuration in effect; for one that
returns the plugin to the source, names every field that calls have changed
since the source last counted; for `install`, whose
`options.config` is not decoded at the call (an override that does not decode
is an activation failure), takes the top-level keys of the raw override
object, never its values. It builds records and
requests from those paths and the port's fingerprints only, carried
unchanged after `packages/core/src/ConfigFingerprinter.ts` has checked that the answer for each selected path is in
the fingerprint format, and core-produced `error.message` text is
drawn from errors that themselves carry no value
([INV-BR-013](#inv-br-013-configuration-values-are-never-observable)).

**Implication**: an audit trail is kept long and read widely; a secret that
reached it would be exposed for the trail's whole retention
([RSK-BR-008](gxp/03-risk-assessment.md#rsk-br-008)). Hashing by core is
excluded too, because a hash of a low-entropy secret can be reversed by
guessing; whether a consumer's fingerprint resists that is the consumer's
port's property ([RSK-BR-024](gxp/03-risk-assessment.md#rsk-br-024)).

**Verification** *(Planned)*: a property test supplying configurations
containing sentinel strings in plain and `Redacted` fields through `install`,
`reconfigure` and `reconcile`, asserting no record or request contains a
sentinel or a value derived from it other than the wired port's fingerprints
for selected paths, and that `paths` lists exactly the
changed fields (for `reconfigure` and `replace` with a value) or exactly the raw override's top-level
keys (for `install`); a type-level check that `AuditRecord` and `OperationRequest`
have no field typed to hold a configuration value.

**Related**: [BEH-BR-022](behaviors/03-installation.md), [BEH-BR-103](behaviors/11-configuration.md), [BEH-BR-197](behaviors/23-audit-sink-and-record.md), [BEH-BR-219](behaviors/25-operation-gate.md), [ADR-BR-033](decisions/033-no-config-values-in-audit.md), [ADR-BR-039](decisions/039-config-fingerprint-port.md), [ADR-BR-018](decisions/018-configuration-decoded-before-build.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is records and requests scanned for sentinel configuration strings
evidence: none
status: Planned
unchecked: no test scans audit records and requests for configuration values, so their absence is not asserted
```

---

## INV-BR-029: The audit-degraded latch blocks operator mutations

Once the audit-degraded latch is set, every mutating call except `shutdown`
and `acknowledgeAuditDegraded` fails with `AuditUnavailable` until an
`acknowledgeAuditDegraded` call succeeds.

**Source**: `packages/core/src/AuditWriter.ts` — the latch belongs
to the writer, which no other module can write to; it is set when a terminal, `rejected` or system record is not written within
`auditTimeout` or is still unwritten when the close flush ends, numbered or
not (CCR-BR-038, CCR-BR-039), when `shutdown`'s `requested` record is not
written, when
a record is dropped for writer overflow, and when a running `reconcile`'s
parent terminal record is lost because shutdown's wait for it ended without
it (BEH-BR-108; CCR-BR-036); setting it publishes
`HostSnapshot.audit.state` "degraded" (`packages/core/src/Snapshot.ts`
) and emits one `audit-degraded` event
(`packages/core/src/Events.ts`), except during shutdown once
the final snapshot is published, when it publishes and emits nothing and is
reported by `HostControls.closed` (BEH-BR-109, BEH-BR-212; CCR-BR-037).
`packages/core/src/Oversight.ts`
 checks it third in the call order. `shutdown` skips the check, so
stopping is never refused; `acknowledgeAuditDegraded` skips it, requires an
attributed actor and a reason, is gated and audited, and clears the latch
only once its own `requested` record — and so every record queued before it
— has been written, and only for what was lost before that record was queued
(CCR-BR-090). The latch never clears itself when the sink recovers.
Reads, leases and system transitions continue while it is set.

**Implication**: after the trail has lost a record, no further operator
change is made unrecorded on top of that loss
([RSK-BR-006](gxp/03-risk-assessment.md#rsk-br-006)); a person must take
attributed note of the loss before changes resume. The change whose record
failed is not undone, and the host does not stop serving: the latch blocks
decisions, not running plugins. A slow sink therefore blocks operator
mutations rather than the host
([RSK-BR-020](gxp/03-risk-assessment.md#rsk-br-020)), and acknowledgement does
not claim that records dropped for overflow were recovered.

**Verification** *(Planned)*: scenarios with a sink fixture that fails a
terminal, a `rejected` and a system record in turn, asserting the latch, the
event, `AuditUnavailable` for every operator mutation, success for
`shutdown`, and continued leases and system transitions; scenarios for
`acknowledgeAuditDegraded` failing while the sink is still down and clearing
the latch once its `requested` record is written; a close flush that ends with
a terminal, `rejected` or system record unwritten, numbered or not, asserting
`CloseTail.state` (check 57); a property test that the
latch never clears without a successful acknowledgement.

**Related**: [BEH-BR-110](behaviors/12-shutdown-and-hosting.md), [BEH-BR-205](behaviors/23-audit-sink-and-record.md), [BEH-BR-206](behaviors/23-audit-sink-and-record.md), [BEH-BR-220](behaviors/25-operation-gate.md), [ADR-BR-031](decisions/031-audit-failure-policy.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is operator mutations after the latch closes, and shutdown
evidence: none
status: Planned
unchecked: no test citing this id asserts that the latch blocks operator mutations while shutdown still proceeds, nor how the latch is reset
```
## INV-BR-030: Host transitions never wait on each other in a cycle

A transition on a plugin waits only for its own transition step, for steps of
plugins that depend on it (through captured services or as children), and for
leases on those plugins; no operation that names a plugin waits for a call on
an unrelated plugin, the serialization of `reconcile` calls and `awaitIdle`
aside.

**Source**: `packages/core/src/Lifecycle.ts` — one step runner per
plugin; `packages/core/src/Stops.ts` walks the dependents of a provider and
waits for the running step of each, whichever call it is for (BEH-BR-079), and
resumes a parked stop once the provider's stop can no longer be undone, under the
cascading call or the no-caller limits (BEH-BR-080). Two calls that stop
overlapping sets do not wait for each other's stops to end while both still
drain. There is no host-wide operation lock in
`packages/core/src/Host.ts`; builds capture providers when they
start and wait for no transition of another plugin (a free `concurrency` slot
aside), and stops take no `concurrency` slot and never wait for one
(BEH-BR-078). A child's removal by its sub-scope close or `unmount` never
waits for a slot either: a take-over waits only for the stop step it took
over, never for a build, and a removal one begins itself abandons a build of the
child still queued for a slot (BEH-BR-121; CCR-BR-041), so no build waits
for a slot held by the fiber that waits on that removal — a parent's build
closing a sub-scope in its own finalizer included. Each build, `load` and finalizer of an activation scope runs
with its plugin's `PluginId` in `CurrentTransition`, and so does every fiber it forks
and awaits before returning. The child-install cycle check is in
`packages/core/src/Resolver.ts`.

**Implication**: the wait-for relation between host transitions follows the
edges of a graph that is acyclic
([INV-BR-002](#inv-br-002-the-dependency-graph-is-acyclic-per-resolution-scope),
whose graph includes child→parent mount edges), so host transitions cannot
deadlock among themselves. A cycle can be closed only by code that runs inside
a lease, a build or a finalizer and calls the host. The carried references
catch such a call within the fiber tree, which fails fast with
`WouldDeadlock` ([INV-BR-016](#inv-br-016-a-re-entrant-wait-fails-fast)); a
hand-off to another fiber remains the residual of
[RSK-BR-011](gxp/03-risk-assessment.md#rsk-br-011), bounded by the drain
limits
([INV-BR-017](#inv-br-017-every-drain-is-bounded-unless-declared-forever)) and
`buildTimeout`.

**Verification** *(Planned)*: a property test over random operation histories
on random acyclic graphs, with leases held and released at random points and
re-entrant calls issued from leases, builds and finalizers, asserting that no
wait-for cycle forms among host fibers and that, with finite drain limits,
finite `buildTimeout` and finite `closeTimeout`, every call returns within
its bound: for a cascading call, its one drain limit for all that it stops, plus
`closeTimeout` for each scope that closes one after another (BEH-BR-079,
BEH-BR-046). A finalizer that never returns is cut off by
`closeTimeout` (the stop ends `failed(cleanup)`); the bound is asserted only
for finite `closeTimeout`. Scenarios for acceptance checks 43–45 and 48 of
BEH-BR-184.

**Related**: [BEH-BR-040](behaviors/05-activation.md), [BEH-BR-078](behaviors/08-operation-legality.md), [BEH-BR-079](behaviors/08-operation-legality.md), [BEH-BR-080](behaviors/08-operation-legality.md), [BEH-BR-088](behaviors/09-leases.md), [BEH-BR-107](behaviors/12-shutdown-and-hosting.md), [BEH-BR-121](behaviors/14-children-and-groups.md), [ADR-BR-016](decisions/016-reentrancy-detection.md), [ADR-BR-038](decisions/038-cross-plugin-stop-ordering.md).

**Check**:

```yaml
predicate: inv030
scope: wait-for edges between host transitions
evidence:
  - prototypes/host-core/src/host.ts
  - prototypes/host-core/test/model.test.ts
status: Tested
unchecked: a hand-off to another fiber stays the residual of RSK-BR-011, bounded by the drain limits and buildTimeout
```

---

## INV-BR-031: A registered contract requirement is satisfied by its registered provider

At every revision, for every registered, non-`disabled` plugin whose
`requires` holds a contract reference, the provider of that `ServiceId` in
its resolution scope — a registered, non-`disabled` plugin or the base —
declares a provision whose version satisfies the dependent's range and, when
that version is not below the dependent's copy of the contract, lists every
method name the dependent's copy declares. The schemas of a method that both
name fit (BEH-BR-228 clause 3b).

**Source**: `packages/core/src/Resolver.ts` — `install`,
`replace` and `enable` evaluate every registered pair the named plugin takes
part in, as dependent and as provider, from declarations only (contract
references, those of the base in `Bridger.base` among them, and manifests), against the definitions registered
at the linearization point, and fail with `IncompatibleContract` before
anything is registered. `packages/core/src/Contract.ts` —
`satisfies` over the restricted range grammar.

**Implication**: no change to the plugin set leaves a consumer bound, or able
to bind, to a provider whose declared version it did not accept or which
lacks a method its contract knows; a `replace` cannot take a method away from
a registered consumer within a major. What the provider actually does is not
covered ([RSK-BR-025](gxp/03-risk-assessment.md#rsk-br-025)).

**Verification** *(Planned)*: a property test over generated sequences of
`install`, `replace`, `disable`, `enable` and `remove` of contract providers
and dependents with random versions and ranges, asserting the property in
every published snapshot; table tests of `Contract.satisfies`; scenarios for
each direction of `IncompatibleContract`, for a contract that the base provides, and for an
incompatible optional provider treated as absent.

**Related**: [BEH-BR-225](behaviors/26-versioned-contracts.md), [BEH-BR-226](behaviors/26-versioned-contracts.md), [BEH-BR-227](behaviors/26-versioned-contracts.md), [BEH-BR-228](behaviors/26-versioned-contracts.md), [BEH-BR-229](behaviors/26-versioned-contracts.md), [BEH-BR-242](behaviors/27-manifest-and-lazy-activation.md), [ADR-BR-040](decisions/040-versioned-contracts-in-core.md), [ADR-BR-003](decisions/003-one-provider-per-key-per-realm.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is contract providers against dependents in every published snapshot
evidence: none
status: Planned
unchecked: no test citing this id asserts that a registered contract requirement resolves to its registered provider in each snapshot
```

---

## INV-BR-032: A dormant plugin has run none of its code

While a plugin is `dormant`, no code of it runs and its `load` has not been
called since it last entered `dormant` (at registration, by a replace with a
lazy definition, or by an idle return, BEH-BR-252); it provides nothing,
holds no scope and no lease, and its provider slots are reserved from its
manifest's `provides`.

**Source**: `packages/core/src/Lifecycle.ts` — `load` is called only
from the build step of an activation (BEH-BR-246), which begins only after a
trigger has moved the plugin out of `dormant`; no read, inspection,
comparison or operator operation calls it. `packages/core/src/Host.ts`
 — the provider-slot table is filled from the manifest at
registration.

**Implication**: registering, inspecting, reconciling, disabling or removing
a lazy plugin never evaluates its code, so the decision to run code is
always a trigger the record names (`lazy-triggered`); a key held by a dormant
plugin cannot be taken by another provider meanwhile.

**Verification** *(Planned)*: scenarios with a `load` that counts its calls,
across every operation of the dormant legality row, `inspect`, `snapshot`,
`reconcile`, `use` and `requireActive`, asserting zero calls; a property test
asserting that every `load` call is preceded by a `lazy-triggered` record for
the plugin.

**Related**: [BEH-BR-244](behaviors/27-manifest-and-lazy-activation.md), [BEH-BR-245](behaviors/27-manifest-and-lazy-activation.md), [BEH-BR-247](behaviors/27-manifest-and-lazy-activation.md), [BEH-BR-252](behaviors/27-manifest-and-lazy-activation.md), [ADR-BR-042](decisions/042-lazy-activation.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is calls to load across every operation on a dormant plugin
evidence: none
status: Planned
unchecked: no test counts load calls to show a dormant plugin runs none of its code under any operation
```

---

## INV-BR-033: A loaded definition is published only if it matches its manifest

A service of a lazily registered plugin is published only from a loaded
definition whose `id`, `version`, `digest`, `provides`, `requires`,
`optional` and contract references equal those of the manifest it was
registered with.

**Source**: `packages/core/src/Lifecycle.ts` — after `load` succeeds
and before configuration is decoded, the loaded definition is compared with
the manifest; any difference fails the activation with phase "load" and
`ManifestMismatch`, and the loaded definition is discarded.

**Implication**: what was registered, resolved, gated and recorded — the
manifest — is what runs, as far as declarations go; code that declares other
keys, versions or labels never publishes a service. Whether the code is the
code its digest names is the loader's to check
([RSK-BR-026](gxp/03-risk-assessment.md#rsk-br-026),
[RSK-BR-017](gxp/03-risk-assessment.md#rsk-br-017)).

**Verification** *(Planned)*: one scenario per compared field with a `load`
returning a definition that differs only in that field, asserting `failed`
with phase "load", `ManifestMismatch` naming the field, and nothing
published; mutation testing of the comparison.

**Related**: [BEH-BR-242](behaviors/27-manifest-and-lazy-activation.md), [BEH-BR-246](behaviors/27-manifest-and-lazy-activation.md), [ADR-BR-042](decisions/042-lazy-activation.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is a loaded definition against its manifest, one field at a time
evidence: none
status: Planned
unchecked: no test citing this id asserts that each manifest mismatch blocks publication, field by field
```

---

## INV-BR-034: Comparing and checking manifests evaluates no plugin code

Decoding a manifest, the definition checks made from it, `reconcile`'s
comparison of lazy definitions, `Manifest.consentDiff` and `inspect` call no
`load`, build no layer and resolve no service; `consentDiff` is a pure
function of its two arguments.

**Source**: `packages/core/src/Manifest.ts` and `packages/core/src/internal/manifest.ts` — decode and
`consentDiff` take data and return data; `packages/core/src/Reconcile.ts`
— the "same definition" rule, which reads `manifest.version` and
`manifest.digest` for lazy definitions.

**Implication**: a consent screen, a gate, a marketplace and a reconcile run
can decide about a plugin from its declaration alone, and the same two
manifests always give the same diff.

**Verification** *(Planned)*: property tests that `consentDiff` is
deterministic, does not mutate its inputs and reports every differing
property in exactly one list; scenarios asserting zero `load` calls during
`reconcile` of lazy entries and during definition checks.

**Related**: [BEH-BR-241](behaviors/27-manifest-and-lazy-activation.md), [BEH-BR-243](behaviors/27-manifest-and-lazy-activation.md), [BEH-BR-248](behaviors/27-manifest-and-lazy-activation.md), [BEH-BR-249](behaviors/27-manifest-and-lazy-activation.md), [ADR-BR-041](decisions/041-manifest-as-data.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is consentDiff and manifest checks, with load call counts
evidence: none
status: Planned
unchecked: no test citing this id asserts that comparing or checking manifests never calls load
```

---

## INV-BR-035: Only the host mints a plugin principal

A `PluginPrincipal` is created only by the host's activation path, one per
activation; every principal core reads is checked against the registry of
minted principals, and a value not in it is never treated as absent.

**Source**: `packages/core/src/Principal.ts` — a module-private
registry of frozen principals; the fiber reference's key is not exported for
providing; `CurrentPlugin.get`, mutating calls, access decisions, captures
and `CurrentCall` check membership and die with `PrincipalForged` otherwise;
a retired principal used to act dies with `PrincipalRetired`.

**Implication**: `onBehalfOf` in a record names the principal of the calling
fiber — the plugin on whose behalf the calling code ran under BEH-BR-258
(the consumer, for a provider's method serving it outside `asSelf`) — and no
plugin can claim another's name through Bridger's API. It
is attribution between cooperating trusted code, not authentication
([RSK-BR-028](gxp/03-risk-assessment.md#rsk-br-028)).

**Verification** *(Planned)*: scenarios providing a forged value through a
reference with the same identifier, using a principal after its activation,
and checking listener, provider-method and `asSelf` principals (check 67).

**Related**: [BEH-BR-257](behaviors/28-plugin-principal-and-mandatory-policy.md), [BEH-BR-258](behaviors/28-plugin-principal-and-mandatory-policy.md), [BEH-BR-259](behaviors/28-plugin-principal-and-mandatory-policy.md), [BEH-BR-277](behaviors/29-capability-grants-and-call-log.md), [ADR-BR-043](decisions/043-plugin-principal-and-mandatory-policy.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is principals offered through forged references, after activation, and on listener and provider paths
evidence: none
status: Planned
unchecked: no test citing this id asserts that a forged principal is never accepted on any path
```

---

## INV-BR-036: A mandatory interception reaches every capture in its scope

Every capture of a key — at activation, through optional and reactive reads,
and through `Host.use`, `useAll` and `lease` unless the interception is
restricted to plugins — delivers the service wrapped by every mandatory
interception that applies to the consumer, outside every ordinary one; no
child option, operation or route removes it.

**Source**: `packages/core/src/Wrapping.ts` — one composition
function for all routes, in the order of BEH-BR-261; installation-mandatory
lists are stored with the registration and inherited by every descendant; a
failing wrap fails the activation or kills the call and never delivers the
bare service.

**Implication**: a policy wrapper attached by an operator is shed only by
removing the plugin, an attributed and gated call
([RSK-BR-029](gxp/03-risk-assessment.md#rsk-br-029)).

**Verification** *(Planned)*: a property test over generated plugin trees,
realms and child options asserting the delivered wrapper chain on every
route equals the specified order (check 69).

**Related**: [BEH-BR-260](behaviors/28-plugin-principal-and-mandatory-policy.md), [BEH-BR-261](behaviors/28-plugin-principal-and-mandatory-policy.md), [BEH-BR-262](behaviors/28-plugin-principal-and-mandatory-policy.md), [BEH-BR-275](behaviors/29-capability-grants-and-call-log.md), [BEH-BR-151](behaviors/17-realms-and-interception.md), [ADR-BR-043](decisions/043-plugin-principal-and-mandatory-policy.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is the wrapper chain on every route, per plugin tree and realm
evidence: none
status: Planned
unchecked: no test citing this id asserts that a mandatory interception wraps every capture on every route
```

---

## INV-BR-037: An unwired policy port changes nothing

With no mandatory interception, no `AccessPolicy`, no `CapabilityPolicy`,
no `CallLog`, default `allowChildren` and no annotation set, every operation
behaves exactly as files 02–20 and 22–34 specify; the only difference a wired sink
sees is `onBehalfOf` on records of calls made from plugin code.

**Source**: `packages/core/src/Bridger.ts` — the ports are
read once with `Effect.serviceOption` and are not in the requirements of
`Bridger.layer`; with none wired no narrowing layer, recorder or
`CurrentCall` exists; core exports no implementation of any of them.

**Implication**: the policy seams cost an unwired deployment nothing, and an
unwired policy is reported as unwired by `Host.controls`, so it cannot be
mistaken for a wired one.

**Verification** *(Planned)*: the suites of files 02–20 and 22–34 on a host with none
wired; a type-level check of `Bridger.layer`'s requirements (checks 70, 73,
76).

**Related**: [BEH-BR-264](behaviors/28-plugin-principal-and-mandatory-policy.md), [BEH-BR-265](behaviors/28-plugin-principal-and-mandatory-policy.md), [BEH-BR-266](behaviors/28-plugin-principal-and-mandatory-policy.md), [BEH-BR-273](behaviors/29-capability-grants-and-call-log.md), [BEH-BR-276](behaviors/29-capability-grants-and-call-log.md), [BEH-BR-278](behaviors/29-capability-grants-and-call-log.md), [BEH-BR-295](behaviors/30-operation-context-annotations.md), [ADR-BR-043](decisions/043-plugin-principal-and-mandatory-policy.md), [ADR-BR-044](decisions/044-capability-policy-and-call-log-ports.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is the suites run on a host with no policy port
evidence: none
status: Planned
unchecked: no test reruns the suites without a policy port to show outcomes are unchanged
```

---

## INV-BR-038: A grant never widens what a consumer receives

The object delivered under a grant exposes no member the object it wraps
does not expose; a refused or malformed grant delivers nothing; a policy
that fails, dies or times out refuses.

**Source**: `packages/core/src/Calls.ts` (`guarded`) — the narrowed object
is built from the members of the object it wraps, and a call that the grant
does not name fails with `CapabilityDenied`;
`packages/core/src/Captures.ts` — a grant is checked before anything is
delivered, and whatever goes wrong is a refusal.

**Implication**: a policy decision can only reduce access through the
captured object ([RSK-BR-029](gxp/03-risk-assessment.md#rsk-br-029)); what
a granted member returns is outside it (shallow narrowing, documented).

**Verification** *(Planned)*: a property test over generated service shapes
and grants (check 72); fault scenarios for the policy (check 71).

**Related**: [BEH-BR-261](behaviors/28-plugin-principal-and-mandatory-policy.md), [BEH-BR-273](behaviors/29-capability-grants-and-call-log.md), [BEH-BR-274](behaviors/29-capability-grants-and-call-log.md), [BEH-BR-275](behaviors/29-capability-grants-and-call-log.md), [ADR-BR-044](decisions/044-capability-policy-and-call-log-ports.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is service shapes delivered under generated grants
evidence: none
status: Planned
unchecked: no test citing this id asserts that a grant only narrows the delivered shape, whatever the grant generated
```

---

## INV-BR-039: Annotations reach records only through declared flows

An annotation reaches a listener, a gate request, a resolution request, a
call-log entry or an audit record only when its key declares that flow; no
annotation appears in snapshots, events, logs, spans or metrics; no audit or
call-log entry carries an annotation value containing a `Redacted`, and
core never derives an annotation from configuration.

**Source**: `packages/core/src/Annotations.ts` — `filter` per
flow at each boundary; `encode` with omission by key id; empty bags at plugin
entry points.

**Implication**: what may enter the trail is decided once, where a key is
defined, and is reviewable there ([RSK-BR-031](gxp/03-risk-assessment.md#rsk-br-031)).

**Verification** *(Planned)*: scenarios per flow and per dispatch mode, and
a differential test with no annotations set (checks 74–76).

**Related**: [BEH-BR-289](behaviors/30-operation-context-annotations.md), [BEH-BR-290](behaviors/30-operation-context-annotations.md), [BEH-BR-292](behaviors/30-operation-context-annotations.md), [BEH-BR-293](behaviors/30-operation-context-annotations.md), [BEH-BR-197](behaviors/23-audit-sink-and-record.md), [ADR-BR-045](decisions/045-operation-context-annotations.md), [ADR-BR-033](decisions/033-no-config-values-in-audit.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is records and events per annotation flow and dispatch mode
evidence: none
status: Planned
unchecked: no test citing this id asserts that annotations reach records only through declared flows in each dispatch mode
```

---

## INV-BR-040: Only an admitted veto contribution decides a hook dispatch

A hook dispatch ends `Denied` only because of a veto-role contribution
admitted by the hook point's rule — registered with role "veto", or declared
with it by a registration not yet loaded — by its veto, its failure under its
effective `onError`, the deadline, a failed or late wake, or the point's
policy denying it; or because the point, failing closed, could not read
declarations or compute its target. No enrich or advisory contribution, and
no contribution or declaration the rule refused, changes the verdict.

**Source**: `packages/core/src/HookPoint.ts` *(Planned)* — `register` reads
the owner from the plugin principal, evaluates `who` once and adds nothing on
refusal; the role is fixed per contribution; the dispatch derives `Denied`
only in the veto phase, from a `Veto` with a declared code or from
`onError: "deny"`; results outside a role are errors; declarations are admitted by the same rule with `declared: true` (BEH-BR-309).

**Implication**: an application's rule "only shipped code may veto" holds for
every dispatch; a partner's advisory hook cannot block, and a plugin cannot
register as another plugin.

**Verification** *(Planned)*: property test over generated registrations
(roles, owners, labels, rules) and hook results, asserting that `decidedBy`
always names an admitted veto contribution; check 77, 78, 92 and 95.

**Related**: [BEH-BR-298](behaviors/31-hook-points.md), [BEH-BR-299](behaviors/31-hook-points.md), [BEH-BR-300](behaviors/31-hook-points.md), [BEH-BR-302](behaviors/31-hook-points.md), [BEH-BR-309](behaviors/31-hook-points.md), [BEH-BR-310](behaviors/31-hook-points.md), [BEH-BR-311](behaviors/31-hook-points.md), [BEH-BR-312](behaviors/31-hook-points.md), [ADR-BR-046](decisions/046-hook-points.md), [ADR-BR-050](decisions/050-dormant-veto-and-hook-phases.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is decidedBy of hook dispatches over generated registrations
evidence: none
status: Planned
unchecked: no test citing this id asserts that only an admitted veto contribution decides a dispatch
```

---

## INV-BR-041: A hook dispatch returns within its deadline

`dispatch` returns no later than its effective deadline — the least of the
hook point's, the call's and the context's `Deadline` annotation — plus the
time to build the outcome, whatever the contributions do.

**Source**: `packages/core/src/HookPoint.ts` *(Planned)* — the deadline is
measured with `Clock`; hooks run in supervised child fibers, are interrupted
at expiry, and their finalizers complete in hook-point-supervised fibers that
keep the contribution held; the dispatcher never awaits them, nor any
`settle` call, which also runs in a hook-point-supervised fiber (BEH-BR-302;
CCR-BR-037).

**Implication**: a caller with a fixed budget (a counter, a request handler)
gets an answer in that budget, and no contribution's cleanup is skipped.

**Verification** *(Planned)*: `TestClock` scenarios with hooks that hang, run
long finalizers or ignore interruption at their own level, or with a
`settle` that hangs until its `timeout`, asserting return time; check 79.

**Related**: [BEH-BR-302](behaviors/31-hook-points.md), [BEH-BR-303](behaviors/31-hook-points.md), [BEH-BR-291](behaviors/30-operation-context-annotations.md), [ADR-BR-046](decisions/046-hook-points.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is return time of hook dispatches under a TestClock
evidence: none
status: Planned
unchecked: no test citing this id asserts the deadline for hook dispatches, a timing property, and real-clock behavior is not exercised
```

---

## INV-BR-042: Hook-level failure never changes plugin state

No hook error, breaker transition or decision record changes the state of
any plugin, calls `reportFailure`, causes a host operation or writes an
`AuditSink` record.

**Source**: `packages/core/src/HookPoint.ts` *(Planned)* — the hook point has
no reference to the host's lifecycle; breakers are per contribution and are
discarded with it; records go to the outcome and the `decisions` feed only.

**Implication**: sticky failure ([INV-BR-007](#inv-br-007-failure-is-sticky))
keeps one meaning — an operator-cleared state of a plugin — and a failing
hook costs only its timeout, then nothing while its breaker is open.

**Verification** *(Planned)*: scenario tests asserting unchanged snapshots,
no host events (breaker transitions only on the hook point's own `decisions`
stream), and no sink records across failing,
timing-out and breaker-open hooks; check 79.

**Related**: [BEH-BR-302](behaviors/31-hook-points.md), [BEH-BR-304](behaviors/31-hook-points.md), [BEH-BR-305](behaviors/31-hook-points.md), [ADR-BR-005](decisions/005-failure-is-sticky.md), [ADR-BR-046](decisions/046-hook-points.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is snapshots, host events and records across failing, timing-out and open-breaker hooks
evidence: none
status: Planned
unchecked: no test citing this id asserts that hook-level failure leaves plugin state unchanged in each failure mode
```

---

## INV-BR-043: A plan changes nothing, and a stale plan applies nothing

`Host.plan` performs no action, record, event, gate or fingerprinter call;
`reconcile` with `expect` issues no entry action unless its diff, at the call
and again at its intent, equals the plan — entries, actions and their order,
each entry's expected registration, incoming version and digest, consent
diff, policy and configuration paths. Configuration values are not part of a
plan and are not compared (BEH-BR-318); a gate that must bind them uses the
fingerprints of the entry's gate request (BEH-BR-188). An entry's code is
bound only through `incoming.digest`: for an `install` or `replace` entry
whose definition declares no `meta.digest`, `expect` compares only
`meta.version`, so a different definition object with the same version —
different code — does not make the plan stale (BEH-BR-319).

**Source**: `packages/core/src/Plan.ts` *(Planned)* and
`packages/core/src/Reconcile.ts` — `plan` shares the diff computation with `reconcile` and stops
before the intent; `expect` is compared at step 4 and after the diff is
recomputed at the intent, using per-plugin `registeredAt`.

**Implication**: the plan's shape, versions, policy and configuration paths
that an approver reviewed are what runs, or nothing runs; a dry run can never
apply by mistake. A plan approved for one version of a plugin cannot apply
another. The code that runs is the code reviewed only where each definition
declares `meta.digest`; for a definition without one, this invariant does
not claim it, and an approver sees the gap as an `incoming` without `digest`
(CCR-BR-035).

**Verification** *(Planned)*: differential property test (plan vs. the
actions reconcile then takes) over random host states; scenarios changing
the host between plan and apply, before and after the intent; a scenario
replacing a digest-less definition with another object of the same
`meta.version`, which applies (the stated limit); check 83.

**Related**: [BEH-BR-316](behaviors/32-generic-gate-and-plan.md), [BEH-BR-317](behaviors/32-generic-gate-and-plan.md), [BEH-BR-318](behaviors/32-generic-gate-and-plan.md), [BEH-BR-319](behaviors/32-generic-gate-and-plan.md), [ADR-BR-047](decisions/047-generic-gate-and-plan.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is a plan against the actions reconcile then takes, over random host states
evidence: none
status: Planned
unchecked: no test citing this id asserts that planning changes nothing or that a stale plan applies nothing
```

---

## INV-BR-044: A realm is retired only when empty, and eviction never forces

`retireRealm` succeeds only for a non-default realm with no plugin installed
in any state, and stops, removes or revokes nothing; a family's idle eviction
never passes `onDrainTimeout: "revoke"` and never revokes a lease.

**Source**: `packages/core/src/Host.ts` — the emptiness check at
validation and again at the linearization point;
`packages/core/src/RealmFamily.ts` *(Planned)* — eviction through
`reconcile([], { scope })` with a bounded drain that is undone at its limit, abandoned on
`DrainTimeout`.

**Implication**: reclaiming idle members cannot cut off a call, and no realm
disappears under a plugin.

**Verification** *(Planned)*: scenarios with held leases during eviction and
concurrent installs during retirement; property test over random family
use/evict histories; check 85.

**Related**: [BEH-BR-332](behaviors/33-realm-families.md), [BEH-BR-333](behaviors/33-realm-families.md), [BEH-BR-335](behaviors/33-realm-families.md), [BEH-BR-336](behaviors/33-realm-families.md), [ADR-BR-048](decisions/048-realm-families-and-retirement.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is leases during eviction, concurrent installs during retirement
evidence: none
status: Planned
unchecked: no test citing this id asserts that a realm is retired only when empty and that eviction never forces, a concurrency property
```

---

## INV-BR-045: Handed-off state is never observable, and its loss is recorded

State exported during a `replace`, or during a `restart` or restarting
`reconfigure` whose definition lists it in `alsoOn`, as the stop's final
step, is held only in memory until it is imported into a build that will be
published, appears in no record, event, log, snapshot, inspection or error,
outlives a build that a `restart` or `reconfigure` supersedes without being
given to it, is dropped once imported or abandoned, and every attempt yields
exactly one `handoff` record (with a sink wired) saying whether it was
imported; a handoff skipped because the call passed `cold: true` — or
abandoned because a call with `cold: true` superseded it — yields one such
record marked `cold: true`, and the call's gate request and records carry
`cold: true`; `cold` is part of the operation, so a call joins only an
operation with the same `cold` and a plan binds it (BEH-BR-350, BEH-BR-351,
BEH-BR-353; CCR-BR-038, CCR-BR-039).

**Source**: `packages/core/src/Handoff.ts` *(Planned)* — the held value is
private to the handing-off operation's transition and the builds that
follow it; the record writer receives only the outcome tag and a
core-written message.

**Implication**: an upgrade that silently forgot its state is impossible to
miss in the trail, and state never leaks through the observation surfaces.

**Verification** *(Planned)*: scenarios with every loss path, and with a
`cold: true` skip and a `cold: true` call superseding a handoff, asserting one record before `system-start`; a scan of records, events, logs and snapshots
for a sentinel value placed in the state; checks 87, 88 and 103.

**Related**: [BEH-BR-348](behaviors/34-state-handoff.md), [BEH-BR-349](behaviors/34-state-handoff.md), [BEH-BR-350](behaviors/34-state-handoff.md), [BEH-BR-351](behaviors/34-state-handoff.md), [BEH-BR-353](behaviors/34-state-handoff.md), [ADR-BR-049](decisions/049-state-handoff-on-replace.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is records, events, logs and snapshots scanned for handed-off values
evidence: none
status: Planned
unchecked: no test scans outputs for handed-off values or checks that loss is recorded
```

---

## INV-BR-046: A declared veto of a plugin not yet loaded is never passed over unrecorded

For every hook dispatch on a point with veto codes, each veto contribution
that the manifest of a registration, eager or lazy, that is not `active`
declares for the point, and that the point's rule admits,
is either woken and run as a contribution, or ends the dispatch `Denied`, or
is recorded as skipped under an explicit `onError: "skip"` or by the point's
policy; a dispatch that cannot read declarations — no link, `HostLink.none`
without `allowNoLink`, a failed or late read — denies. The guarantee holds
for the declarations the link reports: a link forged by in-process code is
outside it, and so is a plugin that carries no manifest (RSK-BR-057).

**Source**: `packages/core/src/HookPoint.ts` *(Planned)* — the wake step
reads `declaredContributions` through the calling fiber's `HostLink`, admits
each declaration with `who`, consults `policy`, and applies `dormant` and
`onError`; `packages/core/src/Lazy.ts` — `declaredContributions`
reports the manifest entries of every registration that is not `active`.

**Implication**: making a veto plugin lazy, disabling it or letting it fail
cannot turn a closed decision into an open one without a trace; the record names every declaration and its
outcome.

**Verification** *(Planned)*: property test over generated registrations
(eager, lazy, loaded, dormant, load-failed), declarations, roles, rules and
policies, asserting that no dispatch ends `Allowed` while an admitted veto
declaration is neither run nor recorded "wake-failed", "wake-timeout",
"skipped-policy" or "declared-refused"; check 92.

**Related**: [BEH-BR-309](behaviors/31-hook-points.md), [BEH-BR-250](behaviors/27-manifest-and-lazy-activation.md), [BEH-BR-253](behaviors/27-manifest-and-lazy-activation.md), [ADR-BR-050](decisions/050-dormant-veto-and-hook-phases.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is dispatches against declared veto contributions of unloaded plugins
evidence: none
status: Planned
unchecked: no test citing this id asserts that a declared veto of an unloaded plugin is never passed over unrecorded
```

---

## INV-BR-047: A held triggering event is delivered at most once, only to the plugin it woke

An event that applied an `OnEvent` trigger is held for the plugin it moved
out of `dormant` and for no other; it is delivered at most once, with `emit`
semantics, only to that plugin's `on` listeners registered in the activation
the trigger started; it never delays the triggering dispatch; and when it is
not delivered its drop is logged and emitted as `held-event-dropped`.

**Source**: `packages/core/src/Lazy.ts` — the held value lives in
the registration that was woken, and is
released at delivery or drop; `packages/core/src/EventBus.ts` —
delivery filters listeners by owner activation, and reserves their leases
in the change that makes the plugin `active`, so no stop comes before it.

**Implication**: a lazy consumer receives the event it was loaded for, other
plugins never receive it twice, and a lost first event is visible.

**Verification** *(Planned)*: scenarios for each drop reason and for a plugin
registering zero, one and several listeners; a scan of records, events, logs
and snapshots for a sentinel argument value; check 96.

**Related**: [BEH-BR-251](behaviors/27-manifest-and-lazy-activation.md), [BEH-BR-141](behaviors/16-event-bus.md), [BEH-BR-245](behaviors/27-manifest-and-lazy-activation.md), [ADR-BR-050](decisions/050-dormant-veto-and-hook-phases.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is held triggering events by drop reason
evidence: none
status: Planned
unchecked: no test citing this id asserts at-most-once delivery of a held event or delivery only to the plugin it woke
```

---

## INV-BR-048: An atomic apply leaves the prior plugin set, or reports what it left

A `reconcile` with `atomic: true` that has changed something ends in exactly
one of three ways: every forward action completed, no listed plugin failed to
start, and the report is returned; every completed action
was undone by an attributed, gated, recorded opposite operation and the call
fails with `ApplyRolledBack`; or the call fails with `PartialApply` listing
every completed action that was not undone, with its reason. No completed
action is left applied without appearing in `PartialApply.notUndone`.

**Source**: `packages/core/src/Reconcile.ts` — with `atomic`, the call keeps
each completed action with what the plugin had before it, and undoes them in
reverse completion order before the parent terminal record is written.

**Implication**: an approved bundle is never left half-applied silently; the
scope is the host's plugin set, not external effects of plugin code.

**Verification**: `packages/core/test/atomic.test.ts` — a plugin that does not
start, a gate refusal, an undo refusal, a concurrent change, a parked drain, a
cleanup failure, a lost record and shutdown; the plugins after
`ApplyRolledBack` are compared with those before the call. *(Planned)*: a
property test over random lists; checks 99 and 100 in full.

**Related**: [BEH-BR-322](behaviors/32-generic-gate-and-plan.md), [BEH-BR-323](behaviors/32-generic-gate-and-plan.md), [BEH-BR-324](behaviors/32-generic-gate-and-plan.md), [BEH-BR-325](behaviors/32-generic-gate-and-plan.md), [BEH-BR-326](behaviors/32-generic-gate-and-plan.md), [ADR-BR-051](decisions/051-atomic-bundle-apply.md).

**Check**:

```yaml
predicate: none
scope: scenarios with a plugin that does not start, a refused change and undo, a change by another call, a parked and an undone stop, a cleanup failure, a lost record and shutdown; the plugins after a rollback are compared with those before
evidence:
  - packages/core/test/atomic.test.ts
status: Tested
unchecked: no failure is injected at every position of a list, and no random lists are applied
```

---

## INV-BR-049: A contract-checked registry holds only compatible contributions

Every contribution in the view of a registry made with a `contract` declared
a version and methods that satisfy the registry's range and, when the
version is not below the registry's contract, include every method name of
that contract; a contribution that does not was refused at `add` and was
never visible.

**Source**: `packages/core/src/ContributionRegistry.ts` — the
check runs on declarations before the id is reserved, with the comparison
functions of `packages/core/src/Contract.ts`.

**Implication**: a consumer that selects an implementation by range gets one
whose declared version is in that range; a declared version is still the
author's declaration (RSK-BR-025).

**Verification** *(Planned)*: scenarios with compatible, out-of-range,
method-missing and undeclared contributions; check 102.

**Related**: [BEH-BR-233](behaviors/26-versioned-contracts.md), [BEH-BR-163](behaviors/19-contribution-registry.md), [BEH-BR-165](behaviors/19-contribution-registry.md), [ADR-BR-052](decisions/052-typed-registries.md).

**Check**:

```yaml
predicate: none
scope: contributions checked against declared versions and methods
evidence: none
status: Planned
unchecked: a declared version is still the author's declaration (RSK-BR-025)
```

---

## INV-BR-050: A refused digest never enters starting

While a wired `RefusalList` refuses a digest, no registration whose
definition carries that digest enters `starting`, leaves `dormant` (for
`starting` or for `waiting`), has its code loaded or built, or has a
background fiber or `whenAvailable` run restarted, and every refusal outside an operator call
leaves one `start-refused` record (with a sink wired).

**Source**: `packages/core/src/RefusalList.ts`, asked in `packages/core/src/Builds.ts`,
`packages/core/src/Lazy.ts`, `packages/core/src/Children.ts` and
`packages/core/src/Oversight.ts` — the move into
`starting`, a trigger applied to a `dormant` plugin whether it would leave
for `starting` or for `waiting` (BEH-BR-245), the background restart, the `whenAvailable` re-run (BEH-BR-134) and the
child mount consult the list; step 4b of the call path.

**Implication**: revocation holds across system starts; a refused plugin is
visible as `disabled` with reason `refused-digest`.

**Verification** *(Planned)*: scenarios for each start route with a scripted
list; property test over random histories of list changes and starts;
check 104.

**Related**: [BEH-BR-267](behaviors/28-plugin-principal-and-mandatory-policy.md), [BEH-BR-245](behaviors/27-manifest-and-lazy-activation.md), [BEH-BR-033](behaviors/05-activation.md), [BEH-BR-090](behaviors/10-runtime-failure-and-health.md), [BEH-BR-071](behaviors/08-operation-legality.md), [ADR-BR-053](decisions/053-refusal-list.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is each start route against a scripted refusal list
evidence: none
status: Planned
unchecked: no test citing this id asserts that a refused digest never enters starting by any start route
```

---

## INV-BR-051: A call's correlation follows the work it causes

The `correlationId` a call resolves is the one its gate request, its records,
the system records it causes and the call-log entries of the calls made from
the code it runs carry; work the host starts with no caller behind it starts
without one.

**Source**: `packages/core/src/Attribution.ts` — resolution
order; `packages/core/src/Oversight.ts` — `CurrentCorrelation` set
around a call's work; `packages/core/src/CodeContext.ts` — reset at background entry
points.

**Implication**: one request can be followed through every record it caused.

**Verification** *(Planned)*: scenarios over command → hook → nested call
chains; check 106.

**Related**: [BEH-BR-187](behaviors/22-attributable-operations.md), [BEH-BR-199](behaviors/23-audit-sink-and-record.md), [BEH-BR-292](behaviors/30-operation-context-annotations.md), [BEH-BR-276](behaviors/29-capability-grants-and-call-log.md), [ADR-BR-054](decisions/054-correlation-in-the-fiber.md).

**Check**:

```yaml
predicate: none
scope: no evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises it yet; planned check is correlation ids along command, hook and nested call chains
evidence: none
status: Planned
unchecked: no test citing this id asserts that correlation ids follow the work along each chain
```

---

## INV-BR-052: Under "refuse", no Effect member delivers its outcome unless its entry was accepted

For a capture under the call-log policy "refuse", a member returning an
Effect delivers its outcome to the consumer only after `record` accepted its
entry; otherwise the call dies with `CallLogUnavailable`, and a member is
never run without a reserved queue slot.

**Source**: `packages/core/src/CallLogWriter.ts` (`reserve`) and
`packages/core/src/Calls.ts` — the slot is taken before the member runs, and
its outcome is held until `record` is done.

**Implication**: a fail-closed data-access log cannot be bypassed by a slow
or failing log for Effect members. A synchronous or Stream-returning member
is refused only at admission (no free slot) and delivers before `record`
returns; that residual is stated in RSK-BR-062 (BEH-BR-279, CCR-BR-029).

**Verification** *(Planned)*: scenarios with a failing, slow and full log;
check 107.

**Related**: [BEH-BR-279](behaviors/29-capability-grants-and-call-log.md), [BEH-BR-276](behaviors/29-capability-grants-and-call-log.md).

**Check**:

```yaml
predicate: none
scope: call-log slots under a failing, slow and full log
evidence: none
status: Planned
unchecked: the residual stated in RSK-BR-062 (BEH-BR-279, CCR-BR-029)
```
