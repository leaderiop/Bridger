# 07 — Replacement and Reactivation

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-BEH-07                                               |
> | Revision       | 0.41                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.41 (2027-01-02): BEH-BR-049: the rollback has the state (CCR-BR-224)<br>0.40 (2027-01-02): *Source*: `cold` exists (CCR-BR-220)<br>0.39 (2026-12-31): BEH-BR-049: when it is decided what a rollback starts again (CCR-BR-182)<br>0.38 (2026-12-31): BEH-BR-049: what ran is read when the change is decided; Source: `Settling.ts` (CCR-BR-174)<br>0.37 (2026-12-31): BEH-BR-049: a rollback also when the new version breaks a plugin that ran (CCR-BR-172)<br>0.36 (2026-12-31): BEH-BR-049, 050, 054: `config`, or `configFrom`, in place of `NextConfig` (CCR-BR-171)<br>0.35 (2026-12-31): The calls that start a plugin wait for it, and fail when it does not run: BEH-BR-049, 053, 056, 058, 062 (CCR-BR-170)<br>0.34 (2026-12-31): BEH-BR-059: there is one `restart` (CCR-BR-167)<br>0.33 (2026-12-30): BEH-BR-049: a version that waits for what nobody brings is rolled back; BEH-BR-050: a refused definition fails with its own error (CCR-BR-158)<br>0.32 (2026-12-30): BEH-BR-049: a build that is rolled back is a warning (CCR-BR-157)<br>0.31 (2026-12-30): BEH-BR-049, 054: `config` is an option of `replace`, and `NextConfig.current` keeps what the plugin has (CCR-BR-156)<br>0.30 (2026-12-30): BEH-BR-049: `replace` gives the handle, and lists `ReplaceRolledBack` only with `rollback` (CCR-BR-154)<br>0.29 (2026-12-30): BEH-BR-049, 050, 054: a rollback keeps the configuration, and ends once the dependents are at rest (CCR-BR-150)<br>0.28 (2026-12-30): `requireActive` of a handle (CCR-BR-146)<br>0.27 (2026-12-29): `replace` names the next configuration by `NextConfig` and its fallback by `rollback`; BEH-BR-050: the source's configuration is checked too while the plugin runs; `StopOptions` (CCR-BR-110)<br>0.26 (2026-12-29): The `RefusalList` exists (CCR-BR-107)<br>0.25 (2026-12-29): Lazy definitions exist (CCR-BR-106)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-beh-07) |

---

This file specifies the operations that stop a plugin and start it again, or
keep it registered without running it: `replace` (a new definition under the
same ID), `retry` (after a failure), `restart` (the same definition again),
`disable` and `enable`. It converts the `replace` paragraphs of the SPEC.md
section "Host interface", decision 2 of "API decisions", the `retry` rules of
"State and lifecycle", and the section "Disable, enable and restart".
`reconfigure` is specified in [11 — Configuration](./11-configuration.md);
what every operation does in every state and against every in-flight
operation is tabulated in [08 — Operation Legality](./08-operation-legality.md),
which this file follows. This file owns BEH-BR-049–064; it uses 049–062, and
063–064 are reserved.

Source: `packages/core/src/Operations.ts` implements `replace`, `restart`,
`disable`, `enable` and `retry`, and `restart` on a handle;
`packages/core/src/Legality.ts` decides what each comes to; `packages/core/src/Builds.ts` has a
plugin start or wait (BEH-BR-057); `packages/core/src/Resolver.ts`
holds the checks and the reservations of BEH-BR-050, `packages/core/src/Settling.ts` waits for
what comes up after a replacement, and `packages/core/src/Aftermath.ts` says what that has broken (BEH-BR-049). The option `cold` is that of
[34 — State Handoff](./34-state-handoff.md) (BEH-BR-353).

Every operation in this file is a mutating operation. Each is attributed,
gated and audited as specified in
[22 — Attributable Operations](../behaviors/22-attributable-operations.md) and
[23 — Audit Sink and Record](../behaviors/23-audit-sink-and-record.md); those
rules are not repeated here.

## BEH-BR-049: replace is stop-then-start under the same ID, with rollback only on request

> **See:** [ADR-BR-004](../decisions/004-replace-is-stop-then-start.md), [ADR-BR-049](../decisions/049-state-handoff-on-replace.md)
> **Satisfies:** [URS-BR-002](../urs.md#urs-br-002-remove-or-replace-a-plugin-safely-while-it-is-in-use)
> **Risk:** [RSK-BR-004](../gxp/03-risk-assessment.md#rsk-br-004)

```ts
// illustrative — not type-checked
replace<Raw>(plugin: Plugin.Configured<Raw>, options: ReplaceOptions & (OwnConfig<NoInfer<Raw>> | ConfigFrom<"source" | "current">)):
  Effect.Effect<PluginHandle,
    | NotActive | DefinitionError | ConfigInvalid | ConfigFingerprintUnavailable | ReplaceRolledBack | UnknownPlugin | Conflict | Superseded | CleanupError | DrainTimeout | WouldDeadlock | HostClosed
    | Unattributed | ReasonRequired | AuditUnavailable | OperationRejected>
// and, as in 02 — Host Construction (BEH-BR-013), the overload for a plugin without a schema:
replace(plugin: Plugin.Configured<never>, options?: ReplaceOptions & Partial<ConfigFrom<"source" | "current">>):
  Effect.Effect<PluginHandle,
    | NotActive | DefinitionError | ConfigInvalid | ConfigFingerprintUnavailable | ReplaceRolledBack | UnknownPlugin | Conflict | Superseded | CleanupError | DrainTimeout | WouldDeadlock | HostClosed
    | Unattributed | ReasonRequired | AuditUnavailable | OperationRejected>

// config: the configuration from now on, of the form the new definition decodes (11, BEH-BR-101; BEH-BR-054):
//   `config` is all of the new one; `configFrom` says where it comes from without it: "source", what the host's ConfigSource has, or "current", what the plugin has now
interface ReplaceOptions extends StopOptions, StartOptions {   // StartOptions: `onFailure`, not with `rollback` (08, BEH-BR-068)
  readonly rollback?: Plugin.Any | LazyPluginDefinition   // put in place, once, should the new definition fail to start
  readonly cold?: boolean   // skip a handoff (34, BEH-BR-353); default false
}
```

```
REQUIREMENT: `replace` MUST address the plugin whose ID is `plugin.id` in
             the realm it is called on (17 — Realms and Interception,
             BEH-BR-147), and MUST fail with `UnknownPlugin` when no such plugin is installed, also when
             the realm is not defined (CCR-BR-067).
```

```
REQUIREMENT: For a plugin with a live activation, `replace` MUST stop it
             through the stop path of 06 — Removal (dependents first, leases
             drained, scope closed), then swap the definition under the same
             ID, then let the new definition start when its requirements are
             met.
```

```
REQUIREMENT: `replace` MUST have made its change once the new definition is registered
             and the plugin has entered `starting` or `waiting`, `dormant`
             (a lazy definition, 27 — Manifest and Lazy Activation,
             BEH-BR-247) or `disabled` (a plugin disabled by an operator; or
             a start a wired `RefusalList` refuses after step 4b, with
             reason "refused-digest", BEH-BR-057) — the state it lands in
             (08 — Operation Legality, BEH-BR-068). What it then waits for
             is said there, and with `rollback` below.
```

```
REQUIREMENT: With `rollback`, `replace` MUST, once the swap
             has completed, wait for the new activation's first outcome,
             bounded by `buildTimeout`. While it is `waiting` and every service
             that it lacks is on its way, it MUST wait on. At `active`,
             `dormant` or `disabled` it MUST complete, and so
             it MUST when the plugin comes up only to stop with a provider
             whose stop can still be undone (05, BEH-BR-039). At
             `failed`, and at `waiting` for a service that nobody is about to
             bring (CCR-BR-158), it MUST issue one `replace(rollback)` as a system step
             of the same call: attributed to the call's actor and
             correlation, with its `requested` record's `undoes` naming the
             forward `replace`'s `requested` record (32, BEH-BR-325), and
             MUST wait for that activation's first outcome: what becomes of
             the plugin after it, also while its record is still being
             written, MUST NOT count (CCR-BR-098). It MUST then fail
             with `ReplaceRolledBack { id, realm, failure, rollback }`, `failure`
             being that of the new definition (04, BEH-BR-027) or
             `{ state: "waiting", waitsFor }`, and
             `rollback` `{ state: "restored" }` when the previous
             definition is not `failed`, with the state that it has exported
             if it declares a `handoff` (34, BEH-BR-352), otherwise `{ state: "failed",
             message }`, leaving the plugin `failed` (CCR-BR-081). It MUST NOT roll back a second time. Dependents restart
             by the normal rule (report 01, L4, R4).
```

```
REQUIREMENT: On success `replace` MUST give the handle (03, BEH-BR-017) of
             the installation that it changed, which is the one that
             `install` gave the handle of: a `replace` begins no new one. The
             type of a call that names no `rollback` MUST NOT list
             `ReplaceRolledBack` (CCR-BR-154).
```

```
REQUIREMENT: When the plugin runs after that outcome, that of the new
             definition or that of the rollback, the call MUST NOT end while
             a member of the plugin, or a plugin that requires a service of
             it, directly or through others, is still on its way to another
             state (05 — Activation, BEH-BR-040). How that ends
             MUST NOT change what the call ends with. The wait MUST end when
             that activation does, and MUST leave out what comes up only once
             the caller lets go of a plugin that it holds (09 — Leases,
             BEH-BR-088; CCR-BR-150).
```

```
REQUIREMENT: Once the forward `replace` has recorded its intent, the wait and
             the rollback MUST run in the host's own fibers: interrupting
             the caller ends only its wait (BEH-BR-067). A rollback MUST be
             made only while the plugin is still as it was found and what the call
             put in place still stands. When another `replace`, also one by
             the same definition, has taken its place, or the plugin was
             removed, before the outcome, the call MUST complete
             successfully, and what the later `replace` says of a failure
             counts (CCR-BR-075); when another
             call has moved it since the failure, the rollback MUST leave it
             alone and the call MUST fail with `ReplaceRolledBack`,
             `rollback` "failed". A new activation that ends `failed` with
             phase "cleanup" MUST NOT be rolled back over what it leaked
             (BEH-BR-071): `rollback` is "failed" as well. A call overtaken
             by shutdown MUST fail with `HostClosed` (CCR-BR-052).
```

```
REQUIREMENT: The rollback MUST run steps 4 to 8 of BEH-BR-188 on its own: it
             is submitted to a wired gate with `undo: true` and the
             definition it brings (25 — Operation Gate), and has records of
             its own (23 — Audit Sink and Record, BEH-BR-201). The latch
             (step 3) MUST NOT stop it. When it is refused, or its request
             cannot be recorded, the plugin MUST stay `failed` and the call
             MUST fail with `ReplaceRolledBack`, `rollback` "failed" with
             the message of that error as its `message`. A plugin that another
             call has changed by step 4 MUST NOT be submitted or recorded
             (CCR-BR-058). A build that a rollback answers MUST be logged as a
             warning and not as an error (CCR-BR-157).
```

Otherwise a `replace` whose new definition fails on purpose would bring in,
as its fallback, a definition that no gate has seen.

```
REQUIREMENT: A `replace` with `rollback` called from a fiber
             that runs a plugin's build or finalizer MUST fail with
             `WouldDeadlock` naming that plugin: the new build may need the
             build slot that the caller holds (CCR-BR-052).
```

```
REQUIREMENT: The old definition MUST NOT be retained or restored after a
             replace has passed validation, except by a `rollback`
             the caller named. Without it, a caller wanting rollback
             MUST issue `replace(previous)` itself.
```

Keeping the old activation alive while the new one builds would need two
providers of one key — which [ADR-BR-003](../decisions/003-one-provider-per-key-per-realm.md)
forbids — and would still force every dependent to stop and recapture.
Rollback across external effects is an application concern; layers that need
to switch behaviour without a gap use `Generation`
([20 — Generation](./20-generation.md)), which publishes the new value before
draining the old. `replace` is not a transaction over external effects, and
a rollback is a second `replace` that runs the previous definition's build
side effects again: it is not compensation (BEH-BR-048). Without
`rollback` the plugin stays `failed`, and the call says so.

**Settled here (CCR-BR-150).** Until now only the very object that the plugin
had been installed with brought its override back. A program that makes the old
version again, from a function or another module, lost it: the rollback failed
for want of a configuration, or ran with that of the source. Whether two
objects are one version cannot be told in general, but whether a configuration
fits a schema can, and before anything stops. The call also ended while the
plugins that need this one were still starting, so that the first call after
"restored" could fail. It already waits for a build, so it waits for them too.
A plugin that must keep in-memory state across `replace` declares a handoff
([34 — State Handoff](./34-state-handoff.md), BEH-BR-345); stop-then-start is
unchanged.

```
REQUIREMENT: With `rollback`, a new definition that comes up MUST count as failed when, once nothing that
             needs the plugin changes by itself any more, one that was `active`, or on its way back, when the change
             was decided (08, BEH-BR-068) is `failed` or `waiting`. One that was removed or turned off meanwhile MUST NOT count, nor one that is held
             up by the caller; for a child, the one that its parent has mounted again under that name MUST count
             in its place. `failure` MUST then be `{ state: "active", broke }`, with each of them.
```

```
REQUIREMENT: Once the previous definition runs again, the host MUST issue one `retry` for each plugin
             that ran before and has `failed` since, as a system step of the same call, gated and recorded as the
             rollback is. Which these are MUST be decided once nothing that needs the plugin changes by itself any
             more, so that one that fails only beside the previous definition is one of them (CCR-BR-182).
             It MUST NOT do so for any other, nor a second time. When one of them does not run
             then, `rollback` MUST be "failed" with a `message` that names it (CCR-BR-172).
```

**Settled here (CCR-BR-172).** A version that starts and that the others cannot work with is no
better than one that does not start, and whoever named a way back meant it for both. Until
now the call succeeded, or put the old version back and left the others `failed`, since a failure is sticky
([ADR-BR-005](../decisions/005-failure-is-sticky.md)). What failed under a change that the host itself takes back
failed for a reason that is gone.

## BEH-BR-050: replace checks the new definition before anything stops

> **Invariant:** [INV-BR-012](../invariants.md#inv-br-012-a-definition-error-registers-nothing)
> **See:** [ADR-BR-004](../decisions/004-replace-is-stop-then-start.md)
> **Satisfies:** [URS-BR-002](../urs.md#urs-br-002-remove-or-replace-a-plugin-safely-while-it-is-in-use)

```
REQUIREMENT: `replace` MUST check the new definition with the `install`
             checks (03 — Installation) against the installed set excluding
             the definition currently registered under that ID, before
             anything is stopped.
```

```
REQUIREMENT: A `replace` that leaves the plugin `disabled` — the plugin is
             disabled by an operator (BEH-BR-061; 08 — Operation Legality,
             BEH-BR-071) — MUST instead run only the checks of a disabled
             installation, `InvalidDefinition` and `IncompatibleEngine`, in
             the order of BEH-BR-018 (03 — Installation, BEH-BR-023), MUST
             NOT reserve a provider slot or a dependency edge for either
             definition, and MUST defer `DuplicateProvider`,
             `DependencyCycle` and `IncompatibleContract` to `enable`
             (BEH-BR-062). A `replace` of a plugin disabled with reason
             "refused-digest" that the `RefusalList` does not refuse leaves
             it able to start, so it MUST run every `install` check and
             reserve as the next requirement states (28 — Plugin Principal
             and Mandatory Policy, BEH-BR-267).
```

```
REQUIREMENT: A definition that fails a check MUST fail the call with
             the `DefinitionError` itself (CCR-BR-158), and MUST leave the running plugin, its
             definition, its override and its dependents untouched.
```

```
REQUIREMENT: A `replace` with a `config` MUST decode that value with
             the new definition's schema before anything is stopped, wired
             ports or not. A `replace` with `configFrom: "source"` MUST read the
             configuration source and decode what it holds in the same way
             while the plugin has a run that the call would end; the build
             reads the source again. Without such a run nothing would be
             lost, and the source MUST be read at the next start only, by
             when what the source itself needs may be there. A
             configuration that cannot be read or does not decode MUST fail
             the call with
             `ConfigInvalid`, MUST emit `config-rejected`, and MUST leave
             all of that untouched. For a lazy definition not loaded, whose
             schema is in code not loaded, the value MUST be stored
             undecoded, as `install` stores it (27 — Manifest and Lazy
             Activation, BEH-BR-247; CCR-BR-076).
```

```
REQUIREMENT: From the moment a replace is accepted until it completes or
             its intent is ended (08 — Operation Legality, BEH-BR-080), the
             host MUST reserve both the old and the new definition's provider
             slots and dependency edges — except for a `replace` that leaves
             the plugin `disabled`, which reserves nothing — so that a
             concurrent `install`,
             `enable` or `replace` that would conflict with either fails its
             own checks. A parked `replace` (BEH-BR-074) MUST keep its
             reservations while it is parked.
```

```
REQUIREMENT: The definition of `rollback` MUST be checked like
             the new one, before anything is stopped, and MUST have the
             plugin's ID: otherwise the call fails with the
             `DefinitionError`, `InvalidDefinition` for the ID. Its provider slots and
             dependency edges MUST be reserved until the call completes, so
             that no `install` during the new build can make the rollback
             impossible (CCR-BR-052).
```

```
REQUIREMENT: When the plugin has a configuration override, and the definition
             of `rollback` is neither the one that the plugin has nor a lazy
             one not loaded, the host MUST decode that override with the
             schema of that definition before anything is stopped. If it does
             not fit, the call MUST fail with `ConfigInvalid`, whose message
             says that it is about the definition to roll back to, MUST emit
             `config-rejected`, and MUST leave all of that untouched
             (CCR-BR-150).
```

```
REQUIREMENT: When a cascade, whatever its root, shutdown, or — for a child
             whose stop was parked outside its parent's stop, before the
             parent's stop has begun — the close of its sub-scope or its
             `ChildHandle.unmount` ends a parked
             `replace`'s intent (08 — Operation Legality, BEH-BR-080;
             12 — Shutdown and Hosting, BEH-BR-105; 14 — Children and
             Groups, BEH-BR-121), the reservations of the
             new definition MUST be released in the same revision in which
             the intent ends, the revision of its `intent-ended` record
             (23 — Audit Sink and Record); the definition registered under
             the ID MUST stay the old one, and the swap MUST NOT happen.
```

Checking first is what makes a rejected replace harmless: a typo in the new
definition's `provides` does not cost the running plugin its activation. The
old definition is excluded so that the new one does not collide with the slots
it is about to take over.

**Settled here.** SPEC.md checks the new definition at the call but stops the
old activation afterwards, which can take up to the drain limit. Without a
reservation, another `install` could claim a key the new definition provides
during that window, and the replace would then publish a duplicate provider or
fail at a point where the old activation is already gone. Reserving both sets
of slots for the window closes it; the reservation of the old set ends with the
swap. When the window ends without a swap — a cascade ends a parked `replace`
(CCR-BR-008) — the new set's reservation ends at once, in the same revision,
so that no slot stays held for a definition that will never be registered.

## BEH-BR-051: Changed provides: dropped keys strand dependents, added keys are checked

> **Invariant:** [INV-BR-001](../invariants.md#inv-br-001-one-provider-per-service-key-per-realm), [INV-BR-005](../invariants.md#inv-br-005-dependents-stop-before-their-providers)
> **Satisfies:** [URS-BR-002](../urs.md#urs-br-002-remove-or-replace-a-plugin-safely-while-it-is-in-use), [URS-BR-004](../urs.md#urs-br-004-know-why-a-plugin-is-not-running)

```
REQUIREMENT: A key the old definition provided and the new one does not
             MUST become unavailable when the swap is applied: each of its
             dependents MUST end `waiting` with that key in
             `missingServiceIds`, except where the dependent's own stop
             ends otherwise, as 06 — Removal, BEH-BR-041, states.
```

```
REQUIREMENT: A key the new definition adds MUST be subject to
             `DuplicateProvider` exactly as in `install`.
```

```
REQUIREMENT: Dependents of a key both definitions provide MUST be stopped
             before the old activation and MUST start again against the new
             one once it is `active` (05 — Activation).
```

`replace` may change `requires` and `provides`; nothing about the ID ties a
plugin's surface down. Dependents do not survive a replace even when the key
is kept, because they captured the old activation's service objects
([05 — Activation](./05-activation.md), BEH-BR-035).

## BEH-BR-052: Changed requires are evaluated afresh

> **Invariant:** [INV-BR-002](../invariants.md#inv-br-002-the-dependency-graph-is-acyclic-per-resolution-scope)
> **Satisfies:** [URS-BR-001](../urs.md#urs-br-001-install-plugins-at-runtime-without-ordering-providers)

```
REQUIREMENT: After the swap, the new definition's `requires` MUST be
             evaluated against the providers then active: the plugin MUST
             enter `starting` when all are available and `waiting`
             otherwise — except as BEH-BR-057 states for a lazy definition
             and a refused digest.
```

```
REQUIREMENT: A new `requires` that would close a dependency cycle MUST be
             rejected by the check of BEH-BR-050 with
             `DependencyCycle`.
```

## BEH-BR-053: A failed new build leaves the new definition failed

> **Invariant:** [INV-BR-007](../invariants.md#inv-br-007-failure-is-sticky)
> **See:** [ADR-BR-004](../decisions/004-replace-is-stop-then-start.md), [ADR-BR-005](../decisions/005-failure-is-sticky.md)
> **Satisfies:** [URS-BR-006](../urs.md#urs-br-006-recover-from-failure-explicitly-and-never-silently)
> **Risk:** [RSK-BR-003](../gxp/03-risk-assessment.md#rsk-br-003)

```
REQUIREMENT: When the new definition's build fails, the plugin MUST be
             `failed` with the new definition registered. The host MUST NOT
             restore the old definition or retry the new one.
```

`replace` then fails with `NotActive`, which has the failure of the new definition (08, BEH-BR-068); with `onFailure:
"report"` the caller learns the outcome from the snapshot or
from a handle's `requireActive`. The snapshot's `meta` shows the new
version and digest, so an operator sees which definition failed.

## BEH-BR-054: replace drops the override and follows the plugin's state

> **Satisfies:** [URS-BR-002](../urs.md#urs-br-002-remove-or-replace-a-plugin-safely-while-it-is-in-use), [URS-BR-007](../urs.md#urs-br-007-configure-plugins-safely-including-secrets-and-live-changes)

```
REQUIREMENT: With `configFrom: "current"`, `replace` MUST keep the plugin's
             configuration override, or that it has none, and MUST fail with
             `ConfigInvalid` before anything stops when the new definition
             does not take it (CCR-BR-156). Otherwise it MUST drop the override. With
             `config`, that value MUST be the new override, stored
             when the plugin lands, as the definition is; with
             `configFrom: "source"`, the new definition's first activation MUST
             read the configuration source (11 — Configuration;
             CCR-BR-076). The choice MUST be given for every definition with
             a schema; it MAY be left out only for one that is known to have
             none. A rollback (BEH-BR-049) MUST bring
             the dropped override back, whichever definition it names, and
             MUST read the source when there was none (CCR-BR-150, changing
             CCR-BR-052).
```

```
REQUIREMENT: `replace` MUST, by state:
             - `dormant`: swap the definition, nothing having been loaded,
               and enter `dormant` (a lazy definition, its triggers
               applied again) or `starting` or `waiting` (an eager one)
               (27 — Manifest and Lazy Activation, BEH-BR-247);
             - `waiting` or `failed` (other than phase "cleanup"): swap the
               definition and enter `starting` or `waiting`;
             - `starting`: let a running build settle, discard its result,
               swap, and enter `starting` or `waiting`;
             - `active`: stop as in BEH-BR-049, swap, and enter `starting`
               or `waiting`;
             - `disabled` by an operator: swap the definition and stay
               `disabled`;
             - `disabled` with reason "refused-digest": fail with
               `OperationRejected` at step 4b when the list refuses the
               incoming digest; otherwise swap, clear the reason and enter
               `starting` or `waiting` (28 — Plugin Principal and
               Mandatory Policy, BEH-BR-267);
             - `failed` with phase "cleanup": fail with
               `Conflict { pending: "cleanup-failure" }`.
             Where this list says `starting` or `waiting`, the plugin lands
             as BEH-BR-057 states, including its two other landings:
             `dormant` for a lazy definition not loaded, and `disabled`
             with reason "refused-digest" for a start the list refuses
             after step 4b.
```

The override is dropped because the new definition may declare a different
schema: an old override decoded against it would fail, or decode into
something nobody intended. That reason does not hold for a rollback: it names
the way back to what ran before, and its definition is checked against the
override before anything stops (BEH-BR-050). A definition whose schema asks for
another configuration is given it by the call that brings it: `replace` and
then `reconfigure` would first build it with a configuration it refuses. The
call names the source as well as a value, because a caller that forgot the
override would otherwise put the source's values in its place unseen. A disabled plugin stays disabled because disabling
was a decision about the plugin, not about one version of its code.

## BEH-BR-055: A stop that fails its cleanup ends in failed(cleanup) and reports CleanupError

> **Invariant:** [INV-BR-007](../invariants.md#inv-br-007-failure-is-sticky)
> **Satisfies:** [URS-BR-006](../urs.md#urs-br-006-recover-from-failure-explicitly-and-never-silently)
> **Risk:** [RSK-BR-009](../gxp/03-risk-assessment.md#rsk-br-009)

```
REQUIREMENT: When the cleanup of the plugin's own activation fails during
             `replace`, `restart`, `disable` or `reconfigure`, the plugin
             MUST end `failed` with phase "cleanup", the operation MUST NOT
             proceed past the stop, and the caller MUST receive
             `CleanupError { id, realm, message, causes }`.
```

```
REQUIREMENT: In that case `replace` MUST NOT swap the definition: the
             definition whose cleanup failed MUST remain registered.
```

**Settled here.** SPEC.md gave `CleanupError` only to `remove`, although
`replace`, `restart`, `disable` and `reconfigure` stop an activation through
the same path and can fail the same way. Completing them successfully would
tell the caller the change happened while a resource leaked (RSK-BR-009);
continuing to start the new activation would build over the leak.
`CleanupError` is added to each of their unions
([02 — Host Construction](./02-host-construction.md)), the stop halts in phase
"cleanup", and — for `replace` — the old definition stays registered, so the
snapshot names the code that leaked rather than code that never ran.

## BEH-BR-056: retry restarts a failed plugin, and only on request

> **Invariant:** [INV-BR-007](../invariants.md#inv-br-007-failure-is-sticky)
> **See:** [ADR-BR-005](../decisions/005-failure-is-sticky.md)
> **Satisfies:** [URS-BR-006](../urs.md#urs-br-006-recover-from-failure-explicitly-and-never-silently)
> **Risk:** [RSK-BR-003](../gxp/03-risk-assessment.md#rsk-br-003)

```ts
// illustrative — not type-checked
retry(ref: PluginRef, options?: OperationOptions & StartOptions):
  Effect.Effect<void,
    | NotActive | UnknownPlugin | Conflict | WouldDeadlock | HostClosed
    | Unattributed | ReasonRequired | AuditUnavailable | OperationRejected>
```

```
REQUIREMENT: `retry` of a plugin `failed` with phase "load", "build",
             "activation" or "runtime" MUST move it to `starting` when its
             requirements are available and to `waiting` otherwise — or to
             `disabled` with reason "refused-digest" when a wired
             `RefusalList` refuses the start after step 4b (BEH-BR-057) —
             and MUST complete as BEH-BR-068 says.
```

```
REQUIREMENT: `retry` MUST be a no-op success on a `dormant`, `waiting`,
             `starting` or `active` plugin; MUST fail with `Conflict { pending:
             "cleanup-failure" }` on a plugin failed with phase "cleanup";
             and MUST fail with `Conflict { pending: "disabled" }` on a
             `disabled` plugin.
```

```
REQUIREMENT: `retry` on a `stopping` plugin whose system stop is parked MUST
             fail with `Conflict { id, pending: "dependency-loss" }`; on a
             running system stop it MUST wait for the stop to settle; if
             that stop parks while it waits, it MUST fail with
             `Conflict { id, pending: "dependency-loss" }`; otherwise it is
             decided against the state the plugin landed in (08 — Operation
             Legality, BEH-BR-073). A `retry` from a fiber that holds the
             plugin MUST fail with `WouldDeadlock` instead of waiting
             (09 — Leases, BEH-BR-088).
```

```
REQUIREMENT: The host MUST NEVER issue a retry by itself.
```

`retry` is deliberately narrow: it acts only on a failure, so a script that
retries everything cannot accidentally restart healthy plugins. A failure is
sticky because automatic retries hide repeated side effects of `build` and can
loop; an application that wants a retry policy builds it on `changes` and
`retry`, where it is visible and audited. The retried activation reads the
configuration source afresh, keeping any override
([11 — Configuration](./11-configuration.md)).

## BEH-BR-057: Reactivating operations land by requirement availability

> **Satisfies:** [URS-BR-004](../urs.md#urs-br-004-know-why-a-plugin-is-not-running), [URS-BR-006](../urs.md#urs-br-006-recover-from-failure-explicitly-and-never-silently)

```
REQUIREMENT: Every operation that starts a plugin again — `retry`,
             `restart`, `replace`, `reconfigure`, `enable` — MUST land it in
             `starting` when every required key has an active provider in
             its resolution scope, and in `waiting` otherwise, in the same
             revision in which the operation's stop (if any) completes.
             Two cases land elsewhere in that revision: a registration that
             is lazy and not loaded — a `replace` with a lazy definition, an
             `enable` of a lazy registration not yet loaded — lands in
             `dormant` as 27 — Manifest and Lazy Activation, BEH-BR-247,
             states, its triggers then applied; and a start that a wired
             `RefusalList` refuses after step 4b lands in `disabled` with
             reason "refused-digest" (28 — Plugin Principal and Mandatory
             Policy, BEH-BR-267).
```

```
REQUIREMENT: Each such activation MUST be a fresh activation: a new scope, a
             new memo map, freshly captured providers and freshly read
             configuration (05 — Activation).
```

A failed plugin whose requirements have meanwhile disappeared is a common case
after a cascade; `retry` then lands it in `waiting` rather than failing,
which is what the `missingServiceIds` kept on `failed` entries lets an operator
predict ([04 — States and Snapshots](./04-states-and-snapshots.md)).

## BEH-BR-058: restart runs the same definition again

> **Invariant:** [INV-BR-014](../invariants.md#inv-br-014-every-activation-gets-a-fresh-scope-and-memo-map)
> **See:** [ADR-BR-004](../decisions/004-replace-is-stop-then-start.md)
> **Satisfies:** [URS-BR-002](../urs.md#urs-br-002-remove-or-replace-a-plugin-safely-while-it-is-in-use), [URS-BR-006](../urs.md#urs-br-006-recover-from-failure-explicitly-and-never-silently)

```ts
// illustrative — not type-checked
restart(ref: PluginRef, options?: StopOptions & StartOptions & HandoffCallOptions):   // HandoffCallOptions: 34, BEH-BR-353
  Effect.Effect<void,
    | NotActive | UnknownPlugin | Conflict | Superseded | CleanupError | DrainTimeout | WouldDeadlock | HostClosed
    | Unattributed | ReasonRequired | AuditUnavailable | OperationRejected>
```

```
REQUIREMENT: `restart` of an `active` plugin MUST stop it and its dependents
             through the stop path of 06 — Removal (with `reason`
             "restart"), keep its definition and its configuration override,
             and start it again as a fresh activation; its dependents MUST
             start again once it is `active`.
```

```
REQUIREMENT: `restart` MUST, by state:
             - `dormant` or `waiting`: succeed as a no-op;
             - `starting`: supersede the in-flight build — let it settle,
               discard its result, and build again;
             - `failed` (phase "load", "build", "activation" or "runtime"):
               behave exactly as `retry`;
             - `failed` with phase "cleanup": fail with
               `Conflict { pending: "cleanup-failure" }`;
             - `disabled`, for either reason: fail with
               `Conflict { pending: "disabled" }`.
```

```
REQUIREMENT: `restart` MUST have made its change once the plugin has re-entered
             `starting` or `waiting`, or `disabled` with reason
             "refused-digest" when a wired `RefusalList` refuses the start
             after step 4b (BEH-BR-057), and MUST complete as BEH-BR-068 says.
```

`restart` is the hot-reload primitive for a development adapter whose plugin's
external state changed but whose definition did not; a changed definition uses
`replace`. When the definition's `handoff.alsoOn` lists "restart", the
restart hands off state as a replace does; `cold: true` skips a handoff the
definition admits ([34 — State Handoff](./34-state-handoff.md), BEH-BR-353). Because every activation gets a fresh memo map, the layer really is
built again rather than served from memo
([INV-BR-014](../invariants.md#inv-br-014-every-activation-gets-a-fresh-scope-and-memo-map)).
Children of the plugin are removed with the old activation and mounted again
by the new one ([14 — Children and Groups](./14-children-and-groups.md)).

**Settled here.** SPEC.md gave `restart` rules for `failed`, `waiting` and
`disabled` only, none for a `starting` plugin or after a cleanup failure. A
restart of a
`starting` plugin supersedes the build in flight — the caller asked for a
fresh build, and the one running began before the request. A restart after a
cleanup failure is refused like every restarting operation, because the
resource the old activation held may still be held.

## BEH-BR-059: PluginHandle.restart is Host.restart

> **See:** [ADR-BR-021](../decisions/021-children-and-groups.md)

```ts
// illustrative — not type-checked
interface PluginHandle {
  // ...
  readonly restart: (options?: StopOptions & HandoffCallOptions) => Effect.Effect<void,   // HandoffCallOptions: 34, BEH-BR-353
    | UnknownPlugin | Conflict | Superseded | CleanupError | DrainTimeout | WouldDeadlock | HostClosed
    | Unattributed | ReasonRequired | AuditUnavailable | OperationRejected>
}
```

```
REQUIREMENT: `PluginHandle.restart` is the one `restart` there is (02, BEH-BR-013; CCR-BR-167). It MUST be a function taking
             `StopOptions & HandoffCallOptions` (`StopOptions` extend
             `OperationOptions`), exactly the options of `Host.restart`
             (02 — Host Construction, BEH-BR-013), and MUST have exactly the
             error union, legality, completion point, handoff and audit
             behaviour of `Host.restart` for the handle's installation.
```

**Settled here.** SPEC.md typed `PluginHandle.restart` as a bare
`Effect<void, UnknownPlugin | Conflict | HostClosed>`. The handle's restart is
the host's restart, which drains leases and can be re-entrant, so its union
must include `DrainTimeout` and `WouldDeadlock` (and, as settled here,
`Superseded` and `CleanupError`, plus the GxP errors); a narrower type would
let those failures escape as defects. Making it a function lets it carry
`drain`, `onDrainTimeout` and an `OperationContext`, without which a handle-initiated
restart could not be attributed except through the ambient `CurrentActor`.

## BEH-BR-060: disable stops a plugin but keeps it registered

> **See:** [ADR-BR-003](../decisions/003-one-provider-per-key-per-realm.md)
> **Satisfies:** [URS-BR-002](../urs.md#urs-br-002-remove-or-replace-a-plugin-safely-while-it-is-in-use)

```ts
// illustrative — not type-checked
disable(ref: PluginRef, options?: StopOptions):
  Effect.Effect<void,
    | UnknownPlugin | Conflict | Superseded | CleanupError | DrainTimeout | WouldDeadlock | HostClosed
    | Unattributed | ReasonRequired | AuditUnavailable | OperationRejected>
```

```
REQUIREMENT: `disable` MUST stop the plugin through the same
             dependents-first path as `remove`, under the same options, MUST keep
             its definition and configuration override, and MUST end in
             `disabled`. It MUST complete once the plugin is `disabled`.
```

```
REQUIREMENT: `disable` MUST, by state:
             - `dormant`, `waiting` or `failed` (phase "load", "build",
               "activation" or "runtime"): move to `disabled` at once;
             - `starting`: let a running build settle, discard its result,
               and move to `disabled`;
             - `disabled` by an operator: succeed as a no-op;
             - `disabled` with reason "refused-digest": proceed with no stop
               — the plugin stays `disabled`, now by the operator, and the
               reason is cleared in that revision (28 — Plugin Principal and
               Mandatory Policy, BEH-BR-267). This is a change, not a no-op:
               its terminal record is `completed` without `noop`
               (23 — Audit Sink and Record, BEH-BR-200), and it changes
               `registeredAt` (32 — Generic Gate and Plan, BEH-BR-318);
             - `failed` with phase "cleanup": fail with
               `Conflict { pending: "cleanup-failure" }`.
```

```
REQUIREMENT: A disabled plugin MUST be skipped by shutdown's stop sequence
             and reports, since there is nothing to stop; shutdown
             unregisters it in the revision in which it begins
             (12 — Shutdown and Hosting, BEH-BR-105).
```

Disabling is for "not now, but keep it": a feature switched off without losing
its definition or its configuration. Leaving `failed` through `disable` is
allowed for every non-cleanup phase; it clears the failure, which the audit
record of the call makes attributable.

## BEH-BR-061: A disabled plugin provides nothing and reserves no slot

> **Invariant:** [INV-BR-001](../invariants.md#inv-br-001-one-provider-per-service-key-per-realm)
> **See:** [ADR-BR-003](../decisions/003-one-provider-per-key-per-realm.md)

```
REQUIREMENT: A `disabled` plugin MUST publish nothing, MUST NOT occupy a
             provider slot, and MUST NOT contribute edges to cycle
             detection. Its former dependents MUST end `waiting`, except
             where a dependent's own stop ends otherwise, as 06 — Removal,
             BEH-BR-041, states.
```

```
REQUIREMENT: Another plugin MAY provide a key the disabled plugin provides
             while it stays disabled.
```

```
REQUIREMENT: `reconfigure` of a disabled plugin MUST store or clear the
             override for the next `enable` and MUST NOT start it.
             `replace` of a disabled plugin MUST keep it disabled, with the
             checks and without the reservations of BEH-BR-050 (except a
             plugin disabled with reason "refused-digest", 28 — Plugin
             Principal and Mandatory Policy, BEH-BR-267).
```

Freeing the slot is what makes disable useful for switching implementations:
disable the old provider, install or enable another of the same key. The price
is that `enable` must check again (BEH-BR-062).

## BEH-BR-062: enable checks again, then starts

> **Invariant:** [INV-BR-001](../invariants.md#inv-br-001-one-provider-per-service-key-per-realm), [INV-BR-002](../invariants.md#inv-br-002-the-dependency-graph-is-acyclic-per-resolution-scope)
> **Satisfies:** [URS-BR-002](../urs.md#urs-br-002-remove-or-replace-a-plugin-safely-while-it-is-in-use)

```ts
// illustrative — not type-checked
enable(ref: PluginRef, options?: OperationOptions & StartOptions):
  Effect.Effect<void,
    | NotActive | UnknownPlugin | Conflict | DefinitionError | WouldDeadlock | HostClosed
    | Unattributed | ReasonRequired | AuditUnavailable | OperationRejected>
```

```
REQUIREMENT: `enable` of a `disabled` plugin MUST check its definition
             against the installed set, excluding itself, with every
             `install` check that does not concern its identity, in the
             order of 03 — Installation, BEH-BR-018: `InvalidDefinition`
             (manifest agreement, 27 — Manifest and Lazy Activation,
             BEH-BR-242), `IncompatibleEngine` (BEH-BR-242),
             `DuplicateProvider` (BEH-BR-019), `DependencyCycle`
             (BEH-BR-020) and `IncompatibleContract` (26 — Versioned
             Contracts, BEH-BR-228). When more than one would fail it MUST
             report the first. On failure it MUST fail with that
             `DefinitionError` and leave the plugin `disabled` and unchanged.
```

```
REQUIREMENT: These checks MUST run at step 4 of the call order
             (22 — Attributable Operations, BEH-BR-188) — after
             `HostClosed`, `UnknownPlugin` and the attribution and latch
             checks, before the refusal list (step 4b) and the gate — and
             again at the linearization point against the installed set of
             that moment (08 — Operation Legality, BEH-BR-065).
```

```
REQUIREMENT: On success, `enable` MUST reserve the plugin's provider slots
             and move it to `starting` or `waiting`, or to `dormant` or
             `disabled` ("refused-digest") as BEH-BR-057 states, and MUST
             complete as BEH-BR-068 says.
```

```
REQUIREMENT: `enable` MUST be a no-op success on a `dormant`, `waiting`,
             `starting`, `active` or `failed` (phase "load", "build",
             "activation" or "runtime") plugin, and MUST fail with
             `Conflict { pending: "cleanup-failure" }` on a plugin failed
             with phase "cleanup".
```

```
REQUIREMENT: `enable` on a `stopping` plugin whose system stop is parked
             MUST fail with `Conflict { id, pending: "dependency-loss" }`; on
             a running system stop it MUST wait for the stop to settle; if
             that stop parks while it waits, it MUST fail with
             `Conflict { id, pending: "dependency-loss" }`; otherwise it is
             decided against the state the plugin landed in (08 — Operation
             Legality, BEH-BR-073). An `enable` from a fiber that holds the
             plugin MUST fail with `WouldDeadlock` instead of waiting
             (09 — Leases, BEH-BR-088).
```

**Settled here (CCR-BR-032).** Revision 0.5 named only `DuplicateProvider`
and `DependencyCycle`, while files 26 and 27 also made `enable` fail with
`IncompatibleContract`, `IncompatibleEngine` and `InvalidDefinition`, and no
order was stated, so the error reported for a definition that broke two
checks was not determined. `enable` now runs the `install` checks other than
`UnknownRealm` and `DuplicatePlugin`, which concern an identity the
registration already holds, in `install`'s order. `InvalidDefinition` and
`IncompatibleEngine` cannot fail for a definition that passed them at
`install` or at a `replace` that left it disabled (03 — Installation,
BEH-BR-023), since neither the definition nor `Bridger.version` changes
while it is disabled; they are listed so that every route that names them
holds and the order is one order.

A competing provider may have appeared while the plugin was disabled — that is
what disabling permits. Enabling over it would create two providers of one
key, so the check runs again and the plugin stays disabled until the conflict
is resolved. `enable` on a `failed` plugin does not clear the failure; that is
`retry`'s job, and keeping the two apart means "enable everything" never
silently retries a failure.

**Settled here.** `retry` and `enable` start a plugin that is not running;
neither carries a `drain` that could resume a parked system stop,
and resuming one only to leave the plugin where the dependency loss puts it
would not be what either asked for. On a parked system stop they therefore
fail with `Conflict { pending: "dependency-loss" }` (CCR-BR-008), and so does
one that was waiting for a running system stop that then parked; `remove`,
`replace`, `restart`, `disable` and `reconfigure` are the calls that resume it.
`Conflict` is already a member of their unions. Waiting for a running system
stop is a wait for that plugin's transition step, so a `retry` or `enable`
issued from that plugin's own lease, build or finalizer would wait for itself;
their unions therefore gain `WouldDeadlock`.

---

_Previous: [06 — Removal](./06-removal.md)_ · _Next: [08 — Operation Legality](./08-operation-legality.md)_
