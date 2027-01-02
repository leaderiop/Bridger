# 18 — Reconciliation and Confluence

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-BEH-18                                               |
> | Revision       | 0.51                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.51 (2027-01-01): Source: `expect` exists; `PlanStale` is in the type only with it (CCR-BR-215)<br>0.50 (2027-01-01): BEH-BR-156: what a group provides, entries that come in place of refused ones; BEH-BR-158: the `retry` of an undo; Source: `Plan.ts` (CCR-BR-206)<br>0.49 (2027-01-01): BEH-BR-156: a finalizer that runs again, and a list that waits for that (CCR-BR-190)<br>0.48 (2027-01-01): BEH-BR-159: when a list with "undo" is skipped (CCR-BR-189)<br>0.47 (2026-12-31): Source: `Wanted.ts` (CCR-BR-187)<br>0.46 (2026-12-31): BEH-BR-157: a lazy plugin that the list names, and one that has waited for what the list installs (CCR-BR-182)<br>0.45 (2026-12-31): BEH-BR-157: the same of a list (CCR-BR-175)<br>0.44 (2026-12-31): BEH-BR-157: the same of a list, for each change; Source: `Settling.ts` (CCR-BR-174)<br>0.43 (2026-12-31): BEH-BR-157: a list tells of what it has broken; BEH-BR-159: `onUnchanged` (CCR-BR-172)<br>0.42 (2026-12-31): BEH-BR-155: `configFrom` in place of `NextConfig` (CCR-BR-171)<br>0.41 (2026-12-31): BEH-BR-156: a plugin stays when what was to take its place is refused; BEH-BR-157: `waited` of `NotActive` (CCR-BR-170)<br>0.40 (2026-12-30): BEH-BR-156: a list that waits for its turn behind one that waits for its caller (CCR-BR-169)<br>0.39 (2026-12-30): BEH-BR-157: `ListNotApplied` has the whole report, and what does not run (CCR-BR-168)<br>0.38 (2026-12-31): BEH-BR-153, 155: a list has a name; BEH-BR-157: `onFailure`, and a list that is not applied fails; the two warnings are gone (CCR-BR-167)<br>0.37 (2026-12-30): BEH-BR-155: `NotOwned` in place of `DuplicatePlugin`; an empty list is told of (CCR-BR-159)<br>0.36 (2026-12-30): BEH-BR-154: a list that removes all that another left says so; `ReplaceError` is gone (CCR-BR-158)<br>0.35 (2026-12-30): BEH-BR-154, 157: words for a replacement without a version, and for a refused entry (CCR-BR-157)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-beh-18) |

---

Applications often keep the plugin set as data — a configuration file, a
database row set, an ERP module registry. `reconcile` makes the host match
such a list: a keyed diff over one realm, owned by a named scope, applied as ordinary host
operations, each of them attributed, gated and audited. This file converts
SPEC.md "Desired-state reconciliation" and "Confluence", plus the `reconcile`
signature in "Host interface". This file owns BEH-BR-153–160 and uses all
eight.

Source: `packages/core/src/Desired.ts` (the entries and `Desired.overlay`),
`packages/core/src/Plan.ts` (the diff: what each plugin needs and what takes it back, the
order, the validation and what is held back), `packages/core/src/Reconcile.ts` (the whole call:
its turn, the steps and the report), `packages/core/src/Host.ts` (`install`) and
`packages/core/src/Operations.ts` (the other operations that the steps are), `packages/core/src/Settling.ts` (the wait
for what they change), `packages/core/src/Wanted.ts` (whom that is about, and who falls short) and `packages/core/src/Aftermath.ts` (what they have broken). Not implemented: the options
`pruneAcknowledgeLeaks` and `cold` (34). Without
`pruneAcknowledgeLeaks`, a plugin whose cleanup failed in a prune stays
`failed` and the next run lets it go. The individual operations
`reconcile` issues are specified in [03 — Installation](./03-installation.md),
[06 — Removal](./06-removal.md),
[07 — Replacement and Reactivation](./07-replacement-and-reactivation.md) and
[11 — Configuration](./11-configuration.md); their legality in
[08 — Operation Legality](./08-operation-legality.md).

## BEH-BR-153: The desired list and its entries

> **See:** [ADR-BR-023](../decisions/023-desired-state-reconcile.md)
> **Satisfies:** [URS-BR-016](../urs.md#urs-br-016-drive-the-plugin-set-from-a-declarative-list)

```ts
// illustrative — not type-checked
interface DesiredPlugin {
  readonly plugin: Plugin.Any | LazyPluginDefinition   // any definition, no cast (01, BEH-BR-001); lazy (27, BEH-BR-244)
  readonly id?: never                    // the entry has the id of its plugin
  readonly config?: unknown              // the override the plugin should hold; absent = no override
  readonly disabled?: boolean            // default false
  readonly realm?: never                 // a list is that of the realm it is given to
  readonly mandatoryInterceptionIds?: readonly string[]  // ids in BridgerOptions.interceptionCatalog, in order; default []
  readonly allowChildren?: boolean       // default true (28, BEH-BR-263)
}

// Changes the entry of that id, whatever its plugin.
interface DesiredChange extends Omit<DesiredPlugin, "plugin" | "id"> {
  readonly id: string
  readonly plugin?: never
}
type DesiredPatch = DesiredPlugin | DesiredChange

// The application names the mandatory interceptions a desired list may cite.
interface NamedInterception<S> extends MandatoryInterception<S> {   // 28, BEH-BR-260
  readonly id: string                    // non-empty; unique within the catalog
}
interface BridgerOptions { /* ... */ readonly interceptionCatalog?: readonly NamedInterception<any>[] }   // default []

class PolicyMismatch extends Schema.TaggedError<PolicyMismatch>()("PolicyMismatch", {
  id: Schema.String,
  realm: Schema.String,
  fields: Schema.Array(Schema.Literal("mandatoryInterceptionIds", "allowChildren"))   // the fields that differ
}) {}

interface ReconcileOptions<Mode extends "fail" | "report" | "undo" = "fail"> extends StopOptions {   // `drain`, `onDrainTimeout`: for each plugin the list stops, whatever for (09, BEH-BR-085)
  readonly onFailure?: Mode              // what the call does about a plugin that is not as the list wants it; default "fail" (BEH-BR-157)
  readonly timeout?: Mode extends "report" ? never : Duration.Input   // for the wait until the listed plugins run
  readonly onUnchanged?: "record" | "skip"   // what a call leaves behind that has nothing to do; default "record" (BEH-BR-159)
  readonly prune?: boolean               // default true
  readonly retryFailed?: boolean         // also start those that have failed and are as the list wants them; default false
  readonly pruneAcknowledgeLeaks?: boolean   // a prune remove whose own target's cleanup fails ends in the
                                         // system acknowledgement (06, BEH-BR-047); default false
  readonly expect?: ReconcilePlan        // apply this plan or nothing (32, BEH-BR-319)
  readonly cold?: boolean                // skip a handoff in every replace and restarting reconfigure
                                         // the reconcile issues (34, BEH-BR-353); default false
}

// Every list names a plugin as { id, realm } (17, BEH-BR-147; CCR-BR-037).
interface ReconcileReport {
  readonly installed: readonly { readonly id: string; readonly realm: string }[]
  readonly replaced: readonly { readonly id: string; readonly realm: string }[]
  readonly reconfigured: readonly { readonly id: string; readonly realm: string }[]
  readonly enabled: readonly { readonly id: string; readonly realm: string }[]
  readonly disabled: readonly { readonly id: string; readonly realm: string }[]
  readonly removed: readonly { readonly id: string; readonly realm: string }[]
  readonly retried: readonly { readonly id: string; readonly realm: string }[]           // only with retryFailed
  readonly unchanged: readonly { readonly id: string; readonly realm: string }[]
  readonly expectedActive: readonly { readonly id: string; readonly realm: string }[]   // BEH-BR-157
  readonly rejected: readonly {
    readonly id: string
    readonly realm: string
    readonly reason:
      | DefinitionError | ConfigInvalid | ConfigFingerprintUnavailable | OperationRejected | PolicyMismatch
      // Settled here (BEH-BR-157): an entry action that passes step 6 of
      // BEH-BR-188 and then fails operationally is reported, never dropped.
      | UnknownPlugin | Conflict | Superseded | CleanupError | DrainTimeout | WouldDeadlock
      | RemovalHeldBack   // { id, realm, because: { is: "refused" | "still there", plugin } } (BEH-BR-156)
  }[]
}

interface Host {
  // also on a RealmHandle, whose union adds UnknownRealm (17, BEH-BR-147)
  // `list` is the name of the list (BEH-BR-155)
  reconcile<Mode = "fail">(list: string, desired: readonly DesiredPlugin[], options?: ReconcileOptions<Mode>):
    Effect.Effect<ReconcileReport,
      | Unattributed | ReasonRequired | AuditUnavailable | RealmRetiring | HostClosed
      | PlanStale                                            // only with `expect` (32, BEH-BR-319)
      | WouldDeadlock                                        // its turn would never come (BEH-BR-156)
      | ListNotApplied                                       // only with "fail" (BEH-BR-157)
      | ApplyRolledBack | PartialApply>                      // only with "undo" (32, BEH-BR-322, BEH-BR-324)
}

class ListNotApplied extends Schema.TaggedError<ListNotApplied>()("ListNotApplied", {
  list: Schema.String, realm: Schema.String,
  report: ReconcileReport,                                   // what the call would have given
  inactive: NotActive.fields.plugins,                        // may be empty; the listed plugins that do not run, and why
  waited: Schema.Literals(["settled", "timeout", "deadlock"])
}) {}

declare const Desired: {
  overlay(
    base: readonly DesiredPlugin[],
    patch: readonly DesiredPatch[]
  ): { readonly entries: readonly DesiredPlugin[]; readonly unmatched: readonly DesiredChange[] }
}
```

```
REQUIREMENT: A list is that of one realm, the one `reconcile` is called on:
             the default realm for `Host`, its own for a `RealmHandle` (17 —
             Realms and Interception, BEH-BR-147). An entry is addressed by
             `plugin.id` in that realm, written (id, realm) below. An entry
             that names a realm MUST NOT compile and, when a list comes with
             one all the same, as from a file, MUST be rejected with
             `InvalidDefinition`, also when it names the very realm of the
             call; the plugin of that id in the realm of the call MUST be
             left untouched and MUST NOT be pruned. It MUST NOT take an `id`
             of its own: one that has one MUST NOT compile, so that a name
             kept elsewhere, as in a row or a manifest, is not taken for
             that of the plugin. Whoever turns such a row into an entry MUST
             compare the two (CCR-BR-079).
```

```
REQUIREMENT: An entry with a field that is none of those above, and whose
             value is not `undefined`, MUST be rejected with
             `InvalidDefinition`, whose reason names the field, and the
             plugin of its id in the realm, if installed, MUST be left
             untouched and MUST NOT be pruned (CCR-BR-131).
```

```
REQUIREMENT: When two or more entries share one id, every one of
             them MUST be rejected with `InvalidDefinition`, and the plugin
             of that id in the realm, if installed, MUST be left untouched and
             MUST NOT be pruned.
```

```
REQUIREMENT: `reconcile` MUST NOT mutate `desired` and MUST NOT retain it
             after the call completes.
```

```
REQUIREMENT: `BridgerOptions.interceptionCatalog` MUST be fixed at construction.
             Construction MUST fail with a defect naming `interceptionCatalog`
             when an entry's `id` is empty or two entries share one, as for
             any other option outside its domain (02 — Host Construction,
             BEH-BR-011).
```

```
REQUIREMENT: An entry's `mandatoryInterceptionIds` MUST hold catalog ids only,
             never an interception value or a function. An entry that names
             an id absent from `interceptionCatalog`, or names one id twice,
             MUST be rejected with `InvalidDefinition { id, reason }`,
             `reason` naming the id, and MUST cause no action.
```

```
REQUIREMENT: An `install` issued for an entry MUST pass, as
             `InstallOptions.mandatoryInterceptions`, the catalog entries the entry names,
             in the entry's order, and as `InstallOptions.allowChildren` the
             entry's `allowChildren` (default true)
             ([28 — Plugin Principal and Mandatory Policy](./28-plugin-principal-and-mandatory-policy.md),
             BEH-BR-260, BEH-BR-263). The host MUST keep, for a plugin
             `reconcile` installed, the ids and the flag it was installed
             with, for as long as the registration lasts.
```

```
REQUIREMENT: `Desired.overlay(base, patch)` MUST be a pure function: it MUST
             perform no I/O, read no host, clock or identifier service, and
             MUST NOT mutate `base` or `patch`. It MUST apply the patches in
             array order, each to the entry of `base` with the same
             id, where the id of a `DesiredPlugin` is
             that of its plugin; when several patches address one
             entry, the later wins field by field. `config` MUST be merged
             deeply: plain-object values are merged key by key, recursively,
             and every other value (an array, a primitive) in a later patch
             replaces the earlier one. Every other field present in a patch
             MUST replace the entry's field. `entries` of the result MUST
             keep the order of `base`; a patch whose id addresses no entry
             MUST be appended to it, in patch order, when it is a
             `DesiredPlugin`, and MUST be returned in `unmatched` when it is
             a `DesiredChange`.
```

`Desired.overlay` is the building block for profiles, bundles and local
overrides: a shipped list, a site profile and an operator's patch are
combined before its `entries` are handed to `reconcile`. A change in
`unmatched` has a misspelt name, or is about a plugin that this list goes
without; only the application can tell, so the overlay reports it and fails
nothing. Keeping it pure means
the list `reconcile` receives depends only on its inputs, so convergence
(BEH-BR-159) holds for overlaid lists as for hand-written ones. It validates
nothing: two entries that share an id are rejected by `reconcile` (above),
not by the overlay.

`config` in an entry means "the override this plugin should hold". An entry
without `config` therefore asks for *no* override, so that the source
(`BridgerOptions.config`) applies — which is what makes the result depend only
on the list (BEH-BR-159).

`IncompatibleContract` and `IncompatibleEngine` reach `rejected` as members
of `DefinitionError` ([26 — Versioned Contracts](./26-versioned-contracts.md),
[27 — Manifest and Lazy Activation](./27-manifest-and-lazy-activation.md)). A
report carries the error object, so the union is enough; a plan carries
plain data and names each by its own `_tag`, never "DefinitionError"
([32 — Generic Gate and Plan](./32-generic-gate-and-plan.md), BEH-BR-318).
With `expect`, a diff that differs from the plan fails the call with
`PlanStale` ([32 — Generic Gate and Plan](./32-generic-gate-and-plan.md),
BEH-BR-319); a dry run is the read-only `Host.plan` (BEH-BR-317), never an
option of `reconcile`.

`reconcile` is the one mutating operation whose error union does not include
`OperationRejected`: the gate is consulted per entry action (BEH-BR-158), never
for the call as a whole, so a refusal is always an entry's outcome and lands
in `rejected`.

**Settled here.** (1) Duplicate keys in one list are rejected as a whole
rather than "last wins": a list that names one plugin twice is ambiguous, and
choosing one silently would hide the authoring error. (2) A `DefinitionError`
from an entry's `replace` is reported in `rejected` as it is. (3) SPEC.md
described `Desired.overlay` in prose only ("merges patches by `id` in order,
later wins, `config` merged deeply"). It is specified above: patches are
matched by id, as a list is that of one realm; a patch that addresses no entry
becomes a new entry only if it
is a `DesiredPlugin`, since a `DesiredChange` has nothing to install, and is
handed back otherwise (CCR-BR-112). (4) A desired list is
data — read from a file, a database or a federation authority, shown in a
plan, compared with `expect` — so an entry names its mandatory interceptions
by catalog id and never carries the `wrap` function itself. The functions
stay in the application's code, wired once at construction; a list can only
choose among them, which also means a list received from elsewhere cannot
bring a policy function of its own into the host. This closes the
desired-state half of gap G40; the gate request half is in
[25 — Operation Gate](./25-operation-gate.md) and
[28 — Plugin Principal and Mandatory Policy](./28-plugin-principal-and-mandatory-policy.md).

**Settled here (CCR-BR-112).** Entries used to name their realm, so one list
could speak for several. Then the one that a caller forgot to name ran in the
default realm, for everybody, and a list for one tenant could prune the
plugins of another. A list now speaks for the realm it is given to, and an
entry that says otherwise is refused rather than taken for one of this realm.

## BEH-BR-154: The keyed diff and the action sequence of one entry

> **Invariant:** [INV-BR-021](../invariants.md#inv-br-021-reconcile-is-idempotent)
> **See:** [ADR-BR-023](../decisions/023-desired-state-reconcile.md)
> **Satisfies:** [URS-BR-016](../urs.md#urs-br-016-drive-the-plugin-set-from-a-declarative-list), [URS-BR-028](../urs.md#urs-br-028-know-which-plugin-version-was-active-at-any-time)

```
REQUIREMENT: For each valid entry, `reconcile` MUST compare the entry with
             the plugin of the same (id, realm) and derive the actions:
             - not installed            → `install` with the entry's
                                          `config` and `disabled`, in the
                                          realm of the list;
             - different definition     → `replace`, and
             - only the override differs → `reconfigure`, each with the
                                          entry's `config`,
                                          or with
                                          `configFrom: "source"` when it has
                                          none (11, BEH-BR-101);
             - `disabled` differs       → `disable` or `enable`;
             - none of the above        → no action (`unchanged`).
             What an operation in flight on the plugin will still change
             counts too: a pending `replace`, `reconfigure` or `disable`
             that would leave something other than the entry asks for MUST
             be answered with the action that puts it right. A pending
             `replace` MUST always be answered with another, also when it
             would leave just what the entry asks for: no `reconfigure` is
             legal beside it, and one that is parked completes only so
             (08 — Operation Legality, BEH-BR-074; CCR-BR-075,
             CCR-BR-076). An entry
             whose plugin has a pending `remove` MUST be rejected with
             `Conflict` (CCR-BR-069).
             The `disabled` compared MUST be the operator's flag: a
             registration `disabled` with reason "refused-digest"
             ([28 — Plugin Principal and Mandatory Policy](./28-plugin-principal-and-mandatory-policy.md),
             BEH-BR-267) MUST count as `disabled: false`, so the diff never
             issues `enable` for it because of that reason (CCR-BR-029).
```

```
REQUIREMENT: Two definitions MUST be "the same definition" only when they are
             the same object, when both carry `meta.version` and
             `meta.digest` and both pairs are equal, or when both are groups
             (14 — Children and Groups, BEH-BR-127) that are the same by the
             next requirement. In every other case they MUST be treated as
             different. For a lazy definition, `version`
             and `digest` MUST be read from its identity `meta` — the
             manifest's `version` and the digest supplied to `Plugin.lazy`
             beside the manifest or, failing that, in it — and `reconcile`
             MUST NOT call its `load`
             ([27 — Manifest and Lazy Activation](./27-manifest-and-lazy-activation.md),
             BEH-BR-248).
```

```
REQUIREMENT: Two groups MUST be the same definition when `meta.version` and
             `meta.digest` of both are equal, or absent in both, and they
             have the same number of members, of which each pair in order is
             the same definition with structurally equal options. Equal
             `meta` alone MUST NOT make two groups the same, and a group
             MUST NOT be the same as a plugin that is none (CCR-BR-145).
```

```
REQUIREMENT: When an installed entry needs more than one action, they MUST be
             issued in this order, so that the plugin builds at most once:
             - target disabled: `disable`, then `replace` or
               `reconfigure`;
             - target enabled:  `replace` or `reconfigure`, then `enable`.
             Each action MUST complete before the next is issued.
```

```
REQUIREMENT: For an installed entry, `reconcile` MUST compare the entry's
             `mandatoryInterceptionIds` (absent = empty) with the ids the
             registration was installed with, as ordered lists, and the
             entry's `allowChildren` (absent = true) with the registration's
             flag. On any difference the entry MUST be rejected with
             `PolicyMismatch { id, realm, fields }` at validation, before
             any of its actions, and MUST cause no action. `reconcile` MUST
             NOT change a registration's mandatory interceptions or
             `allowChildren` by any action, and MUST NOT turn the difference
             into a `replace`, a removal or a reinstall.
```

```
REQUIREMENT: Overrides MUST be compared as raw values by structural equality.
             The decision whether a differing override restarts the plugin
             or is volatile-only belongs to `reconfigure` (BEH-BR-102 in
             11 — Configuration), not to `reconcile`.
```

```
REQUIREMENT: The values compared MUST NOT appear in the report, in events, in
             logs or in audit records. Only ids, and configuration paths
             where 23 — Audit Sink and Record allows them, may.
```

"Same object or equal version and digest" is deliberately strict. Two
definitions that carry the same `meta.version` but no digest might be two
builds of one release or two different code bodies under one label, and
`reconcile` cannot tell which. Treating them as different costs a restart;
treating them as the same could leave code running that nobody listed. A
consumer that re-imports definitions on every run and wants idempotence sets
both `version` and `digest`.

A group is compared by what it consists of, because all of that is there to
see: its members and their options. Its version alone would hide that a
member is given another configuration, which is data of the caller's and no
part of any release. Its members are held to the rule above, so one that is
built anew without a version and digest still makes the group a new one.

**Settled here.** (1) SPEC.md says "equal `meta.version` and `meta.digest`
when both are present"; this reads "both fields present on both
definitions". (2) SPEC.md lists the actions but not how they combine. `replace`
brings the entry's `config` itself, so nothing has to follow it and a `config`
the new definition refuses rejects the entry while the old one runs on
(CCR-BR-076); `replace` keeps a disabled plugin disabled, so disabling first
and enabling last avoids a build of a definition that is about to be stopped
or replaced. (3) A difference in mandatory interceptions or
`allowChildren` is a refusal, not an action, because no operation may change
them on a registration (28 — Plugin Principal and Mandatory Policy,
BEH-BR-260: they end only with `remove`). Turning the difference into a
removal and a fresh install would drop the plugin's activation, its
dependents and its children on the strength of a data edit, and an
approver reading "policy changed" would not see "plugin removed". An operator
who means it removes the entry (or the plugin) and lists it again: two
requests, each gated and recorded. This settles the second question of gap
G40.

```
REQUIREMENT: With `retryFailed`, an entry without an action whose plugin has failed
             otherwise than in its cleanup MUST have the action `retry`, which is
             listed in `retried`. With `onFailure: "undo"`, nothing has to be undone for it (CCR-BR-156).
```

Without it, a list that is applied every minute would repeat a failing build every
minute; with it, whoever applies the list decides when that is wanted.

```
REQUIREMENT: When an entry is replaced only because its definition is another object
             and lacks a `version` or a `digest`, the host MUST log one warning that
             says so (CCR-BR-157).
```

## BEH-BR-155: A reconcile scope owns what it installed, and prunes only that

> **Invariant:** [INV-BR-021](../invariants.md#inv-br-021-reconcile-is-idempotent)
> **See:** [ADR-BR-023](../decisions/023-desired-state-reconcile.md)
> **Satisfies:** [URS-BR-016](../urs.md#urs-br-016-drive-the-plugin-set-from-a-declarative-list)
> **Risk:** [RSK-BR-019](../gxp/03-risk-assessment.md#rsk-br-019)

```
REQUIREMENT: A plugin installed by `reconcile` MUST be recorded as owned by
             the list of that name, the first argument of the call, in the
             realm of the list for as long as it stays installed. A list of
             the same name in another realm is another list. The name MUST
             be given: there is no default (CCR-BR-167). Ownership MUST end when the plugin is removed by any
             means. The snapshot entry of an owned plugin MUST carry the
             name of the list in `scope`, set in the revision that registers the
             plugin and gone with the entry (04 — States and Snapshots,
             BEH-BR-027; CCR-BR-039).
```

```
REQUIREMENT: With `prune` (default true), every plugin owned by the list
             in the realm of the list and absent from `desired` MUST be removed. Without `prune`, such
             plugins MUST be left untouched.
```

```
REQUIREMENT: Each operation of the list that stops a plugin — a prune
             `remove`, a `disable`, a `replace` or a `reconfigure` — MUST
             use `options.drain` and `options.onDrainTimeout`, with the
             defaults of a direct call when they are absent (09 — Leases,
             BEH-BR-085). The limit counts anew for each operation, once for
             all that has to stop with its plugin. Each is gated and
             recorded exactly as a direct call with those options.
```

```
REQUIREMENT: An operation that runs out of time MUST be reported in
             `rejected` with its `DrainTimeout` like any other operational
             failure (BEH-BR-157). Under "abort", the default, everything
             that stopped for it is undone (08 — Operation Legality,
             BEH-BR-074); what earlier operations of the list have done MUST
             stay done and be reported. The next run of the list MUST ask
             for the same again.
```

```
REQUIREMENT: With `pruneAcknowledgeLeaks: true`, a prune `remove` — or an
             undo removal of an atomic apply
             ([32 — Generic Gate and Plan](./32-generic-gate-and-plan.md),
             BEH-BR-326) — whose own target's cleanup fails MUST end in the
             system acknowledgement of 06 — Removal, BEH-BR-047, made within
             that `remove`'s turn: the plugin is unregistered without its
             cleanup being run again, the leak logged at warning level as
             acknowledged by the system, and a `leak-acknowledged` record
             caused by that `remove`'s `requested` record. The `remove`
             still fails with `CleanupError` and its entry MUST be reported
             in `rejected` with that error, never in `removed`. Without the
             option, such a `remove` leaves the plugin registered `failed`
             with phase "cleanup" (06, BEH-BR-046). The option changes
             nothing else: a prune `remove` of a plugin already `failed`
             with phase "cleanup" is the operator acknowledgement of 06,
             BEH-BR-047, whatever the option, and the option MUST be
             ignored when `prune` is false, except by the undo removals.
             It is the option a realm family and an ephemeral realm pass to
             every prune that empties a realm (33 — Realm Families,
             BEH-BR-333, BEH-BR-336).
```

```
REQUIREMENT: `reconcile` MUST NOT issue any action against a plugin that it
             does not own under the name of the list: neither prune it, nor
             replace, reconfigure, disable or enable it. An entry that names
             such a plugin MUST be rejected with `NotOwned { id, realm, list, owner }`, where
             `owner` says whether `install`, another list or a parent
             brought it (CCR-BR-159).
             This MUST hold at each action, not only for the diff: a plugin
             that has left the list since, though another one has its
             name, is not found (`UnknownPlugin`) (CCR-BR-069).
```

This is what lets a profile and a manual override coexist: an operator who
installs a diagnostic plugin by hand cannot have it pruned by the next
scheduled reconcile, and two reconcile scopes (say, a base profile and a site
bundle) cannot fight over one plugin.

**Settled here.** SPEC.md says plugins installed by hand or by another scope
"are never touched", but not what happens when a desired entry names one. It
is rejected with `NotOwned`, which says who brought it, rather
than silently adopted. Adoption would let a list take over a plugin an
operator installed deliberately, which is the conflict ownership exists to
prevent.

**Settled here (CCR-BR-112).** The limits were those of prune removals only,
so a `replace` of the same list stopped its plugin under others. A plugin
drains for the same reason whatever stops it, so one pair of options serves
all. The list as a whole is not undone when one step runs out of time: its
steps are independent operations, and only `onFailure: "undo"` undoes one for another
(32 — Generic Gate and Plan). Since undoing leaves the plugin at work, a list
that has changed its mind by the next run finds nothing in its way.

**Settled here (CCR-BR-167).** The name was the option `scope`, "default" when it was left out, so
two parts of a program that each applied a list without one removed each other's plugins. Two warnings
guessed at that: an empty list, and a list that had nothing in common with the last one. With a name in
every call there is nothing left to guess, and both are gone.

## BEH-BR-156: Execution order, serialization and completion

> **See:** [ADR-BR-023](../decisions/023-desired-state-reconcile.md), [ADR-BR-012](../decisions/012-intent-and-linearization.md)
> **Risk:** [RSK-BR-019](../gxp/03-risk-assessment.md#rsk-br-019)

```
REQUIREMENT: `reconcile` MUST compute its diff against the host state at the
             moment its intent is recorded (below), and then act in two
             phases, each in a fixed order:
             1. Removal phase — the prune removals and the entries whose
                action sequence begins with `disable` (BEH-BR-154), with
                dependents first: an action on a plugin P MUST come after
                every action of this phase on a plugin that depends on P in
                the current state. Ties MUST be broken with prune removals
                before entries, prune removals by id in code-unit
                order, and entries in list order.
             2. Change phase — every other entry that has actions, with
                providers first: an entry D MUST come after an entry P when,
                in the state the list describes, P's definition provides a
                key that D's definition requires in D's resolution scope
                (`scopeOf`, 17 — Realms and Interception). Ties MUST be
                broken in list order. Edges that lie on a cycle of these
                edges MUST be ignored for the order, so the entries of a
                cycle keep list order among themselves.
             The diff MUST then, at validation and before any action, run
             the cycle check each entry's actions would meet in their
             direct calls (03 — Installation, BEH-BR-020), in this order,
             against the state the list describes up to that entry — the
             registered plugins, with the earlier entries' actions applied
             and the entries already rejected left out. An entry whose
             action would close a cycle MUST be a validation-stage
             rejection with `DependencyCycle { path }`: it MUST cause no
             action, and `Host.plan` MUST list it in `rejected`
             (BEH-BR-318), so that with `onFailure: "undo"` the call applies nothing
             (BEH-BR-322). The other checks that an `install`, `replace`
             or `enable` would meet (03 — Installation) MUST be made in the
             same pass and against the same state: the first of two entries
             that provide one key is accepted, and the second is rejected
             with `DuplicateProvider` (CCR-BR-069). The checks of the direct
             call stay in force as a safety net for a state that changed
             after the diff (CCR-BR-035).
             The diff computation, including this order, MUST be the one
             `Host.plan` uses
             ([32 — Generic Gate and Plan](./32-generic-gate-and-plan.md),
             BEH-BR-317).
```

```
REQUIREMENT: "Depends on" and "requires" in the order above MUST be read
             from `requires` declarations only — plain keys and contract
             references alike, `optional` keys excluded — and, for a lazy
             definition, from its manifest, without calling its `load`
             ([27 — Manifest and Lazy Activation](./27-manifest-and-lazy-activation.md),
             BEH-BR-242). The order MUST be a function of the list and of the
             registered definitions only, so that two runs of one list on one
             state issue the same operations in the same sequence.
```

```
REQUIREMENT: Calls to `reconcile` in one realm MUST be serialized in call
             order, whatever their scopes: a reconcile's intent is recorded
             only after the previous one in that realm has completed. Lists
             of different realms MUST NOT wait for each other. Other host operations are not blocked
             and interleave under the per-plugin linearization of
             08 — Operation Legality.
```

```
REQUIREMENT: A `reconcile` call's parent `requested` record MUST be enqueued
             once the call passes steps 1–3 of BEH-BR-188, and its intent
             MUST be recorded when that record has been written and its turn
             in the serialization above has begun (with no sink wired, when
             its turn begins). An interruption of the caller before the
             intent MUST be treated as 22 — Attributable Operations,
             BEH-BR-188 states for any call: no record while steps 1–3 run;
             a parent `failed` (`Interrupted`) terminal record once the
             parent `requested` record is enqueued; no change in either
             case. An interruption after the intent MUST end only the
             caller's wait: the remaining entry actions MUST still be
             issued, and the parent terminal record MUST still be written.
```

```
REQUIREMENT: `reconcile` MUST return its report only after every action it
             issued has completed or been rejected. It MUST NOT wait for
             activations to settle with `onFailure: "report"`: there, as for
             `install`, activation outcomes are state, read from snapshots.
             Else it does (BEH-BR-157, and 32, BEH-BR-322).
```

```
REQUIREMENT: An action issued by `reconcile` MUST be the same operation, with
             the same legality, joins, supersession and conflicts, as the
             corresponding direct Host call.
```

```
REQUIREMENT: While a `reconcile` waits for its turn, and the one whose turn it
             is waits for a plugin that the caller holds, or whose build or
             finalizer the caller is, the first MUST fail with
             `WouldDeadlock`, whatever its `onFailure`, and MUST have changed
             nothing. The other MUST go on. A finalizer that `retryCleanup` runs again
             MUST count while the other waits for that cleanup, to stop the plugin or to start it
             again after an undo, and MUST NOT while it only waits for plugins to come up (CCR-BR-190). A `reconcile` that only began
             that plugin and does not wait for it MUST NOT count. One that
             gives up its wait MUST NOT let a later one pass those before it
             (CCR-BR-169).
```

**Settled here (CCR-BR-169).** Under CCR-BR-069 neither was refused: a build or a finalizer waited until its own limit
had passed, and a caller with a lease, which has none, for ever. A turn also ends only once the outcome is on record,
so the records of two lists do not mix. `formal/ListTurns.tla` is a model of the turns.

A fixed order makes two runs of one list on one state issue the same
operations in the same sequence, which is what makes their audit records
comparable. Removals go first so that a provider moving from a dropped
plugin to a listed one frees its slot before the new one is installed; within
them dependents go first, as every stop does
([ADR-BR-038](../decisions/038-cross-plugin-stop-ordering.md)). Changes go
providers first so that a dependent which needs an upgraded provider meets
the upgrade already registered: the compatibility check of
[26 — Versioned Contracts](./26-versioned-contracts.md) (BEH-BR-228) runs
against the definitions registered when each action is linearized, so a list
that installs a dependent before the provider replacement it needs would
otherwise be refused with `IncompatibleContract` and converge only on the
next run.

**Settled here (CCR-BR-025).** Earlier revisions acted on the entries in
list order, which made the outcome depend on how the author happened to sort
the list (gap G36). The order is now derived from the declarations, with list
order kept only as the tie-break, so it stays deterministic and visible in
the plan. One case is not solved by any fixed order and is stated rather than
hidden: a `replace` that *narrows* a provider — a lower minor, fewer methods —
while a listed dependent's *current* definition still needs what is taken
away. Providers first refuses the provider's `replace`; the dependent's
replacement must be registered first, which is a separate run (or, with
`onFailure: "undo"`, an undo of the whole apply, 32 — Generic Gate and Plan,
BEH-BR-322). Ordering against the final state as a whole, rather than step
by step, would need every check to run against a staged set — the
alternative [ADR-BR-051](../decisions/051-atomic-bundle-apply.md) rejects.

**Settled here.** SPEC.md does not order the actions or say whether two
reconciles may overlap. Overlapping reconciles would each diff against a
state the other is changing; serializing them removes that race
without touching ordinary operations. It is per realm, since a list reads and
changes one realm only: a tenant whose list waits for an approval or a drain
does not hold up the others (CCR-BR-112).

**Settled here.** A `reconcile` has no linearization point of its own: it is
not addressed to one plugin, and each entry action meets the linearization
point of its plugin separately. Its intent — the diff, and the decision to
issue the actions it implies — is therefore recorded with its parent
`requested` record, once its turn begins. From then on it behaves like any
call whose intent is recorded (INV-BR-010): a caller that stops waiting does
not leave a batch half-issued and unexplained, because the remaining entries
still run and the parent terminal record still closes the batch in the trail.
The parent record cannot be ended early in its place: entry actions already
issued would then have no parent outcome, and the ones still to come would
be silently dropped.

```
REQUIREMENT: The prune removals of the removal phase MUST run at the same time, but
             each only after those of plugins that depend on its plugin have ended,
             however they ended. The order above is then that in which they may
             begin (CCR-BR-156).
```

```
REQUIREMENT: Before it changes anything, `reconcile` MUST look for entries that provide a service which
             a plugin that it would prune provides now. When such an entry will be refused, by the
             installed set, by its configuration or by the refusal list, the plugin MUST NOT be removed.
             Neither MUST one that a plugin which stays needs. Each MUST be in `rejected` with
             `RemovalHeldBack`, which names the entry or the plugin that keeps it. The other changes of
             the list MUST be made (CCR-BR-170).
```

```
REQUIREMENT: In the order and in the rule above, a plugin MUST count as providing what its children do,
             and a group that is to come what its members will, those that are disabled left out. An
             entry that can come only because another is refused MUST be asked about as that one was. An
             entry that was refused only for the sake of another that does not come, or for a plugin that
             goes, MUST be looked at again. A plugin that the refusal list keeps off MUST NOT count as
             providing anything because the list gives it another configuration (CCR-BR-206).
```

A list that names another provider for a service means a change of provider and not a loss. The old one was removed first, as
only one may provide a service, and the new one was refused afterwards: what had worked was gone. A refusal by the
`OperationGate` comes later and cannot be foreseen without asking for a change that is not made; for that, use `onFailure: "undo"`.

## BEH-BR-157: Errors are per entry, and the report accounts for every entry

> **See:** [ADR-BR-023](../decisions/023-desired-state-reconcile.md)
> **Satisfies:** [URS-BR-016](../urs.md#urs-br-016-drive-the-plugin-set-from-a-declarative-list), [URS-BR-004](../urs.md#urs-br-004-know-why-a-plugin-is-not-running)

```
REQUIREMENT: An entry whose action fails validation, fails configuration
             fingerprinting (step 4a of BEH-BR-188, with
             `ConfigFingerprintUnavailable`), is refused by the gate, or
             passes step 6 of BEH-BR-188 and then fails MUST be reported
             in `rejected` with the error, MUST receive no further actions in
             this call, and MUST NOT stop the other entries — except as
             stated below for audit unavailability, and with `onFailure: "undo"`, where
             the first rejection stops the apply and undoes it
             ([32 — Generic Gate and Plan](./32-generic-gate-and-plan.md),
             BEH-BR-322–326).
```

```
REQUIREMENT: Every valid entry and every pruned plugin MUST appear in the
             report: in the list of each action that completed for it, in
             `rejected` if an action did not, or in `unchanged` if no action
             was needed. An entry in `rejected` MAY also appear in the lists
             of actions that completed before the rejection.
```

```
REQUIREMENT: `expectedActive` MUST hold, once each, every plugin that the list
             names, unless its entry is `disabled` or its definition is
             lazy: whatever was changed for it, and also when its entry was
             rejected. It says what the list asks for, not what runs
             (CCR-BR-139).
```

```
REQUIREMENT: With `onFailure: "fail"`, the default, `reconcile` MUST make every
             change that is possible, and MUST then wait for the plugins of
             `expectedActive` as `requireActive` does (05, BEH-BR-040), also
             when an entry was rejected. It MUST fail with one error,
             `ListNotApplied`, when an entry was rejected or one of these
             plugins does not run. That MUST have the whole report, each
             plugin that does not run and why, and why the call waited no
             longer: "settled", "timeout", or "deadlock" when the caller is in
             the way of each one that is still on its way (08, BEH-BR-068; CCR-BR-175). Its message MUST name all of that and every
             change that was made (CCR-BR-168). What was changed MUST stay. With "report" it MUST NOT wait
             and MUST NOT fail for an entry or a plugin. With "undo", 32 —
             Generic Gate and Plan, BEH-BR-322, applies (CCR-BR-167).
```

```
REQUIREMENT: `timeout` MUST limit the wait of "fail" and of "undo", counted
             from the end of the changes: a plugin that is still on its way
             then counts as one that does not run, with "timeout" in `waited`,
             as in the `NotActive` of "undo". "report" MUST refuse the option, in its type and
             with a defect. The type of the call MUST name only the errors
             that its `onFailure` can have (CCR-BR-167).
```

A plugin whose upgrade was refused still runs, as the version it was. So
`requireActive(report.expectedActive)` succeeded after a deployment that had
not happened. Until CCR-BR-167 the call itself succeeded too, and the application
had to hand its report to `requireApplied` to learn of it; one that did not was told nothing.

```
REQUIREMENT: Activation failures after a completed `install`, `replace`,
             `reconfigure` or `enable` MUST NOT be reported as rejections
             in the report of a call without `onFailure: "undo"` (32, BEH-BR-322);
             they are plugin state (`failed`), exactly as for a direct call,
             and with "fail" they are in `inactive` of `ListNotApplied`.
```

```
REQUIREMENT: When an entry action's `requested` record cannot be written,
             that action MUST change nothing, `reconcile` MUST issue no
             further action, and the call MUST fail with `AuditUnavailable`.
             Entry actions already completed MUST remain applied and
             recorded; they are not rolled back. With `onFailure: "undo"`, the call
             MUST instead fail with `PartialApply` naming them
             (32 — Generic Gate and Plan, BEH-BR-326).
```

```
REQUIREMENT: When the audit-degraded latch becomes set while a `reconcile` is
             running (a terminal or system record could not be written),
             `reconcile` MUST issue no further action and MUST fail with
             `AuditUnavailable`, with the same treatment of completed actions.
```

```
REQUIREMENT: When host shutdown begins while a `reconcile` without `onFailure: "undo"`
             is running, `reconcile` MUST issue no further action and MUST
             fail with `HostClosed`. Entry actions already completed MUST
             remain applied and recorded; an action already issued ends as
             the direct call would under shutdown (08 — Operation Legality,
             BEH-BR-075). With a sink wired, the parent terminal record
             MUST be `failed` with `HostClosed`, written before the audit
             writer closes (12 — Shutdown and Hosting, BEH-BR-108). With
             `onFailure: "undo"`, 32 — Generic Gate and Plan, BEH-BR-326, applies.
```

The call-level errors are those that make the whole call impossible: the host
is closed, the call is unattributed or lacks a required reason (BEH-BR-189),
the latch is set when the call arrives, or a change can no longer be
recorded. Everything else is an entry's problem and is reported for that
entry.

**Settled here.** (1) SPEC.md says an invalid entry "does not stop the
others". For audit unavailability that rule is reversed: once one entry's
change cannot be recorded, continuing would only produce a run of further
refusals or, worse, a partially recorded batch. The completed actions are not
undone, because each is an ordinary operation with its own pair of records,
and an automatic reversal would itself be an unrequested change — which is
why reversal happens only when the caller asks for it with `onFailure: "undo"`, and even
then not once the trail can no longer record it (BEH-BR-326). A caller that
fails with `AuditUnavailable` reads the snapshot (and, once the sink is back,
the trail) to see how far the batch went. (2) The latch is checked once for
the call, but a latch that becomes set *during* the call also stops it:
continuing would issue operator-initiated changes while the host is in the
state
[INV-BR-029](../invariants.md#inv-br-029-the-audit-degraded-latch-blocks-operator-mutations)
exists to block. (3) An entry action that passes step 6 of BEH-BR-188 and then
fails operationally (`Conflict`, `Superseded`, `UnknownPlugin`,
`CleanupError`, `DrainTimeout`, `WouldDeadlock`) is reported in `rejected`
with that error; the `DefinitionError | ConfigInvalid |
ConfigFingerprintUnavailable | OperationRejected` union is extended by those
tags, because dropping such an entry from the report would hide a change
that was requested, recorded as `failed`, and not made. (4)
`ConfigFingerprintUnavailable` (CCR-BR-014) is the failure of step 4a of
BEH-BR-188 for an entry action that installs or replaces with `config` or reconfigures
with a value while a `ConfigFingerprinter` is wired
([ADR-BR-039](../decisions/039-config-fingerprint-port.md)). Like
`ConfigInvalid`, it comes before the gate: the entry is placed in
`rejected` with it, changes nothing and leaves no record of its own, and
does not stop the other entries.

```
REQUIREMENT: Each entry in `rejected` MUST also be logged as a warning (CCR-BR-157).
```

**Settled here (CCR-BR-168).** Under CCR-BR-167 the call failed at once with `EntriesRejected` when an entry was
rejected, and that named the entry alone. A list that had also removed one plugin and brought another down
said neither, so whoever corrected the entry missed the outage.

```
REQUIREMENT: With "fail", a plugin that the list does not name, that needs one that the list has changed, and that was
             `active` or on its way back when that change was decided (08, BEH-BR-068), MUST be in `inactive` when it is `failed` or `waiting`
             once nothing changes by itself any more. One that waits because the list has removed or disabled its
             provider, or for one that waits for that reason, MUST NOT (CCR-BR-172, CCR-BR-174).
```

```
REQUIREMENT: The same MUST hold for a lazy plugin that the list names and that ran, though the list asks of it no
             more than to be there; and for one that had waited for a plugin that the list installs, and has failed
             since. One that waited for a plugin whose stop is for good was not on its way back (CCR-BR-182).
```

**Settled here (CCR-BR-182).** A call on one plugin, a rollback and a list each worked out by themselves what they had broken.
A list passed over a lazy plugin that it names, and what failed beside a plugin that it had installed, where `install` told of
both.

## BEH-BR-158: Each entry action is gated and audited on its own

> **Invariant:** [INV-BR-022](../invariants.md#inv-br-022-one-requested-and-one-terminal-record-per-mutating-call), [INV-BR-027](../invariants.md#inv-br-027-a-refused-or-unauditable-mutation-changes-nothing)
> **See:** [ADR-BR-032](../decisions/032-operation-gate.md), [ADR-BR-030](../decisions/030-audit-sink-port.md), [ADR-BR-023](../decisions/023-desired-state-reconcile.md)
> **Satisfies:** [URS-BR-021](../urs.md#urs-br-021-know-who-changed-the-plugin-set-when-and-why), [URS-BR-024](../urs.md#urs-br-024-require-approval-before-a-regulated-change)
> **Risk:** [RSK-BR-014](../gxp/03-risk-assessment.md#rsk-br-014), [RSK-BR-004](../gxp/03-risk-assessment.md#rsk-br-004)
> **Regulatory:** supports 21 CFR 11.10(e), 11.10(g); EU GMP Annex 11 §9, §10; ALCOA+ Attributable, Complete

```
REQUIREMENT: The `reconcile` call MUST run steps 1–3 of BEH-BR-188 (host
             closed, attribution, latch) once for the whole call, failing the
             call with `HostClosed`, `Unattributed`, `ReasonRequired` or
             `AuditUnavailable`. The call as a whole MUST NOT be submitted to
             the gate.
```

```
REQUIREMENT: The attribution check of the call (step 2 of BEH-BR-188) MUST
             apply `requireReason` to `reconcile` and to every operation of
             a provisional diff computed against the host state at the
             call — with `onFailure: "undo"`, also to every operation the undo of that
             diff could issue (32 — Generic Gate and Plan, BEH-BR-323). When
             any of them requires a reason and the context has none, the
             call MUST fail with `ReasonRequired` and MUST write no record.
             A `retry` that an undo issues (32, BEH-BR-322) is none of these
             operations (CCR-BR-206).
```

```
REQUIREMENT: With `expect`, the diff computed at the call and the diff
             recomputed at the intent MUST also be compared with the plan;
             on a difference the call MUST fail with `PlanStale` as
             [32 — Generic Gate and Plan](./32-generic-gate-and-plan.md),
             BEH-BR-319, specifies, and no entry action MUST be issued.
```

```
REQUIREMENT: When the intent is recorded, the diff is recomputed
             (BEH-BR-156). When the recomputed diff issues an operation that
             is listed in `requireReason` and the provisional diff did not,
             and the context has no reason, the call MUST fail with
             `ReasonRequired`, MUST write a parent `failed` terminal record
             with that error (`children: 0`), and MUST issue no entry
             action.
```

```
REQUIREMENT: When an `AuditSink` is wired, `reconcile` MUST write a parent
             `requested` record before any entry action and a parent
             terminal record after the last, or when the call stops. Both
             MUST name the list by `list` `{ realm, scope }`
             (23 — Audit Sink and Record).
```

```
REQUIREMENT: Every entry action — each `install`, `replace`, `reconfigure`,
             `disable`, `enable` and prune `remove` — MUST run steps 4–8 of
             BEH-BR-188 on its own: validation, configuration fingerprints
             (step 4a, for an `install` or `replace` with `config` or a `reconfigure`
             with a value when a `ConfigFingerprinter` is wired), the gate
             (consulted once for that action when an `OperationGate` is
             wired), its own
             `requested` record, the transition, and its own terminal record
             — or a single `rejected` record when the gate refuses it.
```

```
REQUIREMENT: A gate refusal MUST change nothing for that entry and MUST place
             the entry in `rejected` with `OperationRejected`. The gate MUST
             NOT be consulted once for the batch in place of the per-action
             consultations.
```

```
REQUIREMENT: Every entry action MUST be attributed to the `reconcile` call's
             context — the same actor and reason — and MUST carry the
             call's `correlationId` (supplied by the caller, or generated
             once for the call when absent). The undo actions of an atomic
             apply MUST be attributed, gated and recorded by the same rules
             (32 — Generic Gate and Plan, BEH-BR-325).
```

The record structure — the parent pair, the per-entry pairs, how they are
linked by `correlationId` and `causationId`, and the parent's `children`
count — is specified in [23 — Audit Sink and Record](./23-audit-sink-and-record.md).
The gate's request shape and the rule that `reconcile` cannot be used to
bypass the gate are in [25 — Operation Gate](./25-operation-gate.md).

Gating per action rather than per batch matters because an approver who
approves "apply the March profile" has not, by that, approved each of the
eleven changes it turns out to contain. A companion that wants batch approval
can implement it on top — approve the batch once, then answer each entry
request from that approval — but core never collapses the decisions for it.

**Settled here.** Attribution is checked once for the call, so a
`requireReason` rule naming, say, `remove` would otherwise never be applied to
a prune. Applying it to every operation the diff would issue — computed
before any change — keeps the rule meaning the same whether a removal is
requested directly or through a list. The diff that is acted on is the one
computed at the intent, and the host may change between the call and the
intent (another operator's call, or the previous reconcile in the
serialization). The check at step 2 therefore runs on a provisional diff, so
that the common refusal leaves no record; and the recomputed diff is checked
again at the intent, where a newly needed reason fails the call with a
recorded `failed` (`ReasonRequired`) terminal record — the parent `requested`
record already exists and must be answered — before any entry runs (URS gap
G16, second review pass).

## BEH-BR-159: Reconcile is idempotent and convergent

> **Invariant:** [INV-BR-021](../invariants.md#inv-br-021-reconcile-is-idempotent)
> **See:** [ADR-BR-023](../decisions/023-desired-state-reconcile.md), [ADR-BR-005](../decisions/005-failure-is-sticky.md)
> **Satisfies:** [URS-BR-016](../urs.md#urs-br-016-drive-the-plugin-set-from-a-declarative-list)

```
REQUIREMENT: Running `reconcile(D, o)` and, after it completes with no
             entry in `rejected`, running `reconcile(D, o)` again MUST issue
             no action the second time: every entry is `unchanged` and
             nothing is pruned. An entry rejected by the first run — by the
             gate, or by the `RefusalList` (28, BEH-BR-267) — is attempted
             again by the second, and rejected again while the reason
             stands. A registration that the list moved to `disabled` with
             reason "refused-digest" outside a call issues no action, by the
             rule of BEH-BR-154 (CCR-BR-029).
```

```
REQUIREMENT: After `reconcile(D, o)` completes and the host is idle, the set
             of plugins owned by the list, their definitions, their
             overrides and their enabled flags MUST depend only on D — not on
             the edit history that led there — except as stated for failed
             plugins and refused digests in BEH-BR-160.
```

```
REQUIREMENT: When an `AuditSink` is wired, the second run of an idempotent
             pair MUST, unless it has `onUnchanged: "skip"`, still write its parent `requested` and terminal
             records; the terminal record MUST carry `noop: true` and
             `children: 0`.
```

Idempotence is a property of the *list*, so it holds only for definitions
that compare as "the same" (BEH-BR-154). A list built by re-importing
definitions without `meta.version` and `meta.digest` will replace them on
every run; that is the conservative outcome, not a violation.

A second run that changes nothing is still a request someone made, so it
still leaves a record. That keeps "who ran the profile, when" answerable
even when the answer is "and nothing changed".

```
REQUIREMENT: With `onUnchanged: "skip"`, `reconcile` MUST first compare the list with the
             host. When there is no action and no rejection, the realm is open, and each plugin of `expectedActive` runs, it MUST
             give its report without a request, a gate or a record. With `onFailure: "undo"` it MUST ask instead
             that no listed plugin, and no member of one, is in a state that counts there (32, BEH-BR-322), so that a lazy plugin
             that has failed is not passed over. In every other case it MUST do as
             without the option, with a comparison of its own (CCR-BR-172, CCR-BR-189).
```

An application that applies the list of a tenant with each request wrote two records for each, which say that nothing happened.
The default stays: a list that a person applies is a request that someone made. **Rejected:** a second method for it, which would
have had all the options of the first.

## BEH-BR-160: Confluence — the settled state does not depend on operation order

> **Invariant:** [INV-BR-007](../invariants.md#inv-br-007-failure-is-sticky), [INV-BR-021](../invariants.md#inv-br-021-reconcile-is-idempotent)
> **See:** [ADR-BR-005](../decisions/005-failure-is-sticky.md), [ADR-BR-023](../decisions/023-desired-state-reconcile.md)
> **Risk:** [RSK-BR-003](../gxp/03-risk-assessment.md#rsk-br-003)

```
REQUIREMENT: Once the host is idle, the set of active plugins MUST depend
             only on what is installed (definitions, overrides, enabled
             flags, realms) and on the base services — not on the order of
             the operations that produced it. Installing A then B, B then A,
             or installing, removing and installing again MUST yield the
             same active set.
```

```
REQUIREMENT: A trigger (27 — Manifest and Lazy Activation, BEH-BR-245) is
             history: two histories ending in the same installed set MAY
             differ in whether a registration of a lazy definition is
             loaded. For the comparison of this behaviour, the state of each
             such registration that rests in `dormant` MUST be read as the
             state that the function of the installed set gives it, `active`
             or `waiting`; every other state stands for itself. Read so, the
             states of all registrations MUST be equal once idle
             (CCR-BR-106: a woken plugin whose requirement is missing
             rests in `waiting`, one that nobody woke in `dormant`). The states of registrations of eager
             definitions MUST be equal without the map. For a lazy registration, its `lazy.loaded` flag, its
             principal and the services and contributions it publishes MUST
             NOT be compared (CCR-BR-028).
```

```
REQUIREMENT: The settled state MUST be the value of one function of the
             installed set, so that "depends only on what is installed" has
             a definition and not only a list of exclusions. With the
             installed set the registrations with their enabled flags and
             the realms with the services each isolates, a registration
             rests in `disabled` when its flag is off; in `active` when it is
             enabled and every service it requires has an `active` provider
             in the resolution scope of its realm (the provider's own realm
             for an isolated service, `default` otherwise); and in `waiting`
             otherwise, with `missingServiceIds` the required services that
             have none. `active` is the least set closed under that rule. A
             child exists exactly while its parent is `active`, in the
             parent's realm. The exceptions below (failure, the lazy class,
             the refusal list) are history and are not arguments of the
             function. The executable statement is `quiescent` in
             [the reference model](../appendices/formal-model.md).
```

```
REQUIREMENT: The one permitted exception is failure: two histories that
             differ in a past build, activation, runtime or cleanup failure
             MAY differ until that plugin is retried, restarted, replaced,
             reconfigured, disabled or removed. Core MUST NOT retry a failed
             plugin to restore confluence.
```

```
REQUIREMENT: The failure exception is bounded. For a history with injected
             build failures, once idle, the set of plugins in a state other
             than `failed` MUST equal that of a history without failures in
             which each failed plugin is `disabled`, and the failed set MUST
             be a subset of the plugins whose build was begun and failed in
             that history. A stale build's failure (05 — Activation,
             BEH-BR-039) is discarded and MUST NOT appear in the failed set
             (report 01, R2).
```

```
REQUIREMENT: A `RefusalList` answer is history in the same way (28 — Plugin
             Principal and Mandatory Policy, BEH-BR-267): the list stops no
             running plugin, so a registration `active` when its digest was
             listed stays `active`, while the same installed set built after
             the listing has it `disabled` with reason "refused-digest". For
             the comparison of this behaviour, a registration `disabled`
             with that reason MAY differ from the same registration in any
             other state until an operator call addresses it. Core MUST NOT
             stop a plugin, or start one, to restore confluence
             (CCR-BR-029).
```

Three properties carry confluence: dependents stop first and providers start
first; a `waiting` plugin starts by itself when its provider returns; and
`reconcile` is a function of its list. Failure is the deliberate exception
because an automatic retry would repeat whatever side effects the failed
`build` already performed, possibly in a loop — exactly the hidden behaviour
[ADR-BR-005](../decisions/005-failure-is-sticky.md) rules out. The refusal
list is the second exception for the same reason: making confluence hold
would mean the list stopping running plugins, a mutating operation with no
caller (BEH-BR-267, Settled 4); the loader companion's kill switch does
that with an attributed `remove` for the plugins of its own scope, only
reports those outside it (loader BEH-LD-031), and never reconciles or
disables for a revocation (loader BEH-LD-029).

The test suite checks confluence directly: two different histories ending in
the same installed set must produce equal snapshots once idle, modulo
revision numbers, timing and each entry's `scope` — ownership is history, as
`install(A)` and `reconcile([A])` reach the same installed set with different
owners — with lazy registrations compared under the map
above ([21 — Testing Host](./21-testing-host.md)). The map exists because a
wake is an operation: the host-core prototype's confluence property found
histories that differ only in a woken lazy plugin (finding G-P7, 27,
BEH-BR-252).

---

## Acceptance checks

These checks extend BEH-BR-184 (21 — Testing Host); their scenarios are
allocated in [traceability.md](../traceability.md) §5. Each will be a tagged
scenario once code exists; none has run.

| Scenario | Check | Behaviours |
| --- | --- | --- |
| REQ-BR-098 | A list that installs a dependent before the provider replacement it needs, in any list order, converges in one run; removals and disable-first entries run dependents first, other changes providers first, ties in list order; `Host.plan` lists the same order; no lazy `load` is called to compute it; an entry that would close a dependency cycle is a validation-stage rejection (`DependencyCycle`) in the plan's `rejected`, and with `onFailure: "undo"` nothing is applied | BEH-BR-156, BEH-BR-317 |
| REQ-BR-101 | An entry's `mandatoryInterceptionIds` reach `InstallOptions.mandatoryInterceptions` from `interceptionCatalog` in order, with `allowChildren`; unknown or repeated ids give `InvalidDefinition`; a policy difference on an installed entry gives `PolicyMismatch` and no action; a catalog with an empty or repeated id fails construction | BEH-BR-153, BEH-BR-154 |

_Previous: [17 — Realms and Interception](./17-realms-and-interception.md)_ · _Next: [19 — Contribution Registry](./19-contribution-registry.md)_
