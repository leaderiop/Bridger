# 32 — Generic Gate and Plan

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-BEH-32                                               |
> | Revision       | 0.45                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.45 (2027-01-02): BEH-BR-317, 318: `from`; BEH-BR-320: a plan that is applied after a restart (CCR-BR-228)<br>0.44 (2027-01-02): BEH-BR-323: the undo has the state that the plugin has exported (CCR-BR-224)<br>0.43 (2027-01-02): `cold` of the plan and of `expect` is no longer planned (CCR-BR-220)<br>0.42 (2027-01-02): *Source*: an undo hands state on as any `replace` (CCR-BR-219)<br>0.41 (2027-01-01): BEH-BR-317, 319: a plan says and compares `pruneAcknowledgeLeaks`; BEH-BR-326: a forward removal that leaks may leave nothing (CCR-BR-217)<br>0.40 (2027-01-01): BEH-BR-313 to 316, 321: `Gate`, `Draft` and the adapters exist; who asks is seen; a deadline shortens the wait; what is no decision refuses; a version may fail to be read (CCR-BR-216)<br>0.39 (2027-01-01): BEH-BR-319, 320, 328: `expect` exists; "skip" compares too; the place of an entry among those of both plans; what makes an irreversible removal go first, and the wait before it (CCR-BR-215)<br>0.38 (2027-01-01): BEH-BR-317, 318, 327: `Host.plan` exists; `ListOptions`, `onFailure`, a resolved `drain`, `RealmRetiring`; a plan is of one revision (CCR-BR-214)<br>0.37 (2027-01-01): BEH-BR-317: a refused entry keeps its place for the others (CCR-BR-209)<br>0.36 (2027-01-01): Source: `Plan.ts` has the diff; BEH-BR-318, 319: `retryFailed`, `retry` and three more errors (CCR-BR-206)<br>0.35 (2027-01-01): BEH-BR-322: a list that is taken back waits for its own realm only (CCR-BR-201)<br>0.34 (2027-01-01): BEH-BR-322: one that is removed during the wait, and one that waits after the undo (CCR-BR-189)<br>0.33 (2026-12-31): BEH-BR-322: when it is decided what an undo starts again (CCR-BR-182)<br>0.32 (2026-12-31): BEH-BR-322: the same of an undo, which also names what has failed (CCR-BR-175)<br>0.31 (2026-12-31): BEH-BR-322: the same of an undo (CCR-BR-174)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-beh-32) |

---

The `OperationGate` port ([25 — Operation Gate](./25-operation-gate.md))
answers one question for one kind of request: may this host lifecycle
operation run now. Applications ask the same question of their own requests
— a command, a tool call an agent wants to make, a batch of changes — and
often the honest answer is neither yes nor no but "not yet: hold this until
someone approves it". This file generalises the gate into `Gate<Req>`, whose
decision is `Allow`, `Refuse` or `Defer` with a draft; re-expresses
`OperationGate` as one instance of it without changing its behaviour or its
records; gives drafts the expected versions that let a stale draft be
detected and re-planned; and adds `Host.plan`, a dry run of `reconcile` that
returns the diff with no effect, so that an agent can propose a plugin set,
show what would change and ask for approval before anything happens. It has
no SPEC.md source section. Of it, `packages/core/src/Plan.ts` has the
diff, `packages/core/src/ReconcilePlan.ts` has `Host.plan` and the reversibility of its entries (BEH-BR-317, 318, 327),
and `packages/core/src/Reconcile.ts` the options `expect` (BEH-BR-319, 320) and `onFailure: "undo"` (BEH-BR-322 to 326, 328);
`packages/core/src/Gate.ts` has `Gate<Req>` and drafts (BEH-BR-313, 314, 316, 321), and `packages/core/src/OperationGate.ts` the two adapters (BEH-BR-315) ([ADR-BR-047](../decisions/047-generic-gate-and-plan.md),
building on [ADR-BR-032](../decisions/032-operation-gate.md) and
[ADR-BR-023](../decisions/023-desired-state-reconcile.md)). This file owns
BEH-BR-313–328 and uses all of them.

> **What core does not do — and who does**
>
> Core ships no gate implementation, stores no draft, records no approval and
> runs no approval workflow. A deferred request is held, shown, approved and
> re-submitted by the consumer or a companion. `Host.plan` describes what
> `reconcile` would do; it reserves nothing, so the host can change between a
> plan and its application — which is what expected versions detect, not
> prevent.

Source: `packages/core/src/Gate.ts`, which asks by `packages/core/src/Port.ts` as the host asks its own gate; `packages/core/src/Plan.ts`, which holds the diff
that `plan` and `reconcile` share and its order (BEH-BR-328), `packages/core/src/ReconcilePlan.ts`, which tells it as data and compares two plans, `packages/core/src/Reconcile.ts` for `expect`, `packages/core/src/Oversight.ts` for the
`reversibility` of a gate request, and `packages/core/src/Aftermath.ts`, which says what a call has broken.

## BEH-BR-313: Gate<Req> and its three decisions

> **See:** [ADR-BR-047](../decisions/047-generic-gate-and-plan.md), [ADR-BR-032](../decisions/032-operation-gate.md)
> **Satisfies:** [URS-BR-037](../urs.md#urs-br-037-review-a-proposed-plugin-set-change-before-it-is-applied), [URS-BR-024](../urs.md#urs-br-024-require-approval-before-a-regulated-change)
> **Risk:** [RSK-BR-014](../gxp/03-risk-assessment.md#rsk-br-014)

```ts
// illustrative — not type-checked
type GateDecision<Req> =
  | { readonly _tag: "Allow" }
  | { readonly _tag: "Refuse"; readonly reason: string }
  | { readonly _tag: "Defer"; readonly draft: Draft<Req> }

interface Gate<Req> {
  readonly decide: (request: Req, context: GateContext) => Effect.Effect<GateDecision<Req>>
}
interface GateContext {
  readonly annotations: Annotations     // the caller's annotations whose key declares flow "gate" (30, BEH-BR-292)
}

declare const Gate: {
  // Consults a gate with the fail-closed rules of BEH-BR-314.
  run<Req>(gate: Gate<Req>, request: Req, options: {
    readonly name: string
    readonly timeout: Duration.Input | "forever"
  }): Effect.Effect<GateDecision<Req>>
}
```

```
REQUIREMENT: `Gate<Req>` MUST be a type and `Gate.run` a function. Core
             MUST NOT export any `Gate` implementation — no allow-all, no
             refuse-all, no "defer everything", no example — other than the
             scripted test fixture of 21 — Testing Host.
```

```
REQUIREMENT: `Allow` MUST mean the request may proceed now; `Refuse` MUST
             mean it MUST NOT proceed; `Defer` MUST mean it MUST NOT proceed
             now and that the gate has produced a draft describing what
             would be approved. A caller MUST treat `Defer` as not allowed.
```

```
REQUIREMENT: `Gate.run` MUST pass `decide` the calling fiber's annotations
             filtered to those whose key declares the flow "gate"
             (30 — Operation Context Annotations, BEH-BR-292). `decide` MUST
             run as the host runs its own gate (22, BEH-BR-192): it sees the
             caller's `CurrentActor`, correlation and "gate" annotations, and
             none of the caller's services (CCR-BR-216).
```

```
REQUIREMENT: Core MUST NOT interpret a `Req` or a `Refuse.reason`. A
             request is the application's value; core never inspects it.
```

The three outcomes are the ones a person or an agent actually meets. "Not
yet" is not a refusal — nothing is wrong with the request — and it is not an
approval. Giving it its own case with a draft lets the caller show the
operator exactly what is waiting, instead of a refusal whose message has to
be parsed for a ticket number.

## BEH-BR-314: Consulting a gate fails closed, once per request

> **See:** [ADR-BR-047](../decisions/047-generic-gate-and-plan.md), [ADR-BR-032](../decisions/032-operation-gate.md)
> **Satisfies:** [URS-BR-037](../urs.md#urs-br-037-review-a-proposed-plugin-set-change-before-it-is-applied)
> **Risk:** [RSK-BR-014](../gxp/03-risk-assessment.md#rsk-br-014)

```
REQUIREMENT: `Gate.run` MUST call `decide` exactly once. It MUST NOT cache,
             reuse or infer a decision; two identical requests MUST each be
             submitted.
```

```
REQUIREMENT: A `decide` that dies, or is interrupted by anything other than
             the caller, MUST yield `Refuse { reason: "gate-defect" }`. A
             `decide` that has not completed within `timeout` (measured with
             the `Clock` service) MUST be interrupted and MUST yield
             `Refuse { reason: "gate-timeout" }`. `timeout: "forever"` MUST
             be accepted only when stated. A `Deadline` among the "gate"
             annotations MUST shorten `timeout`, and no other label does. A
             `timeout` that is neither positive and finite nor "forever" MUST
             be a defect of the call, and of `Gate.all` (CCR-BR-216).
```

```
REQUIREMENT: When the caller is interrupted while `decide` runs, `decide`
             MUST be interrupted and `Gate.run` MUST end without a decision.
```

```
REQUIREMENT: A `Defer` whose draft is malformed (BEH-BR-316), and any value
             that is no decision, MUST yield `Refuse { reason: "gate-defect" }`,
             also through `OperationGate.fromGate` (CCR-BR-216).
```

These are the rules of BEH-BR-221, lifted out of the host so that every gate
an application builds fails the same way: a gate that cannot answer has not
allowed anything. `Gate.run` writes no audit record; a caller that records
its gated requests does so itself, as the host does for its own
(BEH-BR-315).

## BEH-BR-315: OperationGate is the Gate<OperationRequest> instance, with unchanged behaviour and records

> **Invariant:** [INV-BR-026](../invariants.md#inv-br-026-an-unwired-sink-or-gate-changes-nothing), [INV-BR-027](../invariants.md#inv-br-027-a-refused-or-unauditable-mutation-changes-nothing)
> **See:** [ADR-BR-047](../decisions/047-generic-gate-and-plan.md), [ADR-BR-032](../decisions/032-operation-gate.md)
> **Satisfies:** [URS-BR-024](../urs.md#urs-br-024-require-approval-before-a-regulated-change), [URS-BR-037](../urs.md#urs-br-037-review-a-proposed-plugin-set-change-before-it-is-applied)
> **Risk:** [RSK-BR-014](../gxp/03-risk-assessment.md#rsk-br-014)
> **Regulatory:** supports 21 CFR 11.10(f), 11.10(g)

```ts
// illustrative — not type-checked
declare const OperationGate: {
  // Adapts a generic gate to the port the host reads (25 — Operation Gate).
  fromGate(gate: Gate<OperationRequest>, options?: {
    readonly deferReason?: (draft: Draft<OperationRequest>) => string   // default: () => "deferred"
  }): OperationGateShape
  // Views a wired port as a generic gate (never yields Defer).
  asGate(port: OperationGateShape): Gate<OperationRequest>
}
```

```
REQUIREMENT: The host MUST keep reading the `OperationGate` port with the
             shape, position, timeout, failure rules and records of
             BEH-BR-217–224. Nothing in this file MUST change any of them.
```

```
REQUIREMENT: `OperationGate.fromGate(gate)` MUST map `Allow` to success,
             `Refuse { reason }` to `GateRefused { reason }`, and
             `Defer { draft }` to `GateRefused { reason }` where
             `reason` is `deferReason(draft)`. A deferred host operation
             MUST therefore change nothing and leave exactly the one
             `rejected` record of BEH-BR-220.
```

```
REQUIREMENT: The host MUST NOT hold a host lifecycle operation open while a
             deferred request awaits approval. An approved draft MUST be
             applied by issuing the operation again; that call MUST be gated
             again, as every call is (BEH-BR-218).
```

```
REQUIREMENT: `OperationGate.asGate(port)` MUST map success to `Allow` and
             `GateRefused { reason }` to `Refuse { reason }`; it MUST
             NOT yield `Defer`.
```

Re-expressing `OperationGate` as an instance means one vocabulary and one
set of failure rules for every gate in an application, while the host's own
port stays byte-for-byte what [ADR-BR-032](../decisions/032-operation-gate.md)
decided. `Defer` reaches the host as a refusal on purpose: BEH-BR-221 already
says approval is obtained *before* the call, not by holding the call open
while someone is paged, and a parked lifecycle operation waiting on a person
would hold its plugin's linearization point for as long as that takes.

**Settled here.** (1) No new audit phase for deferral: the `rejected` record,
whose message carries `deferReason(draft)`, already says "this request
reached the gate and did not proceed", and a reviewer finds the draft
through the reason and the call's `correlationId` in the companion's store.
The audit record schema is unchanged. (2) The default reason is the fixed
string "deferred", never text from the draft, so that the gate does not put
request content into the trail unless the consumer chooses to.

## BEH-BR-316: Drafts carry expected versions, and a stale draft is re-planned

> **Invariant:** [INV-BR-043](../invariants.md#inv-br-043-a-plan-changes-nothing-and-a-stale-plan-applies-nothing)
> **See:** [ADR-BR-047](../decisions/047-generic-gate-and-plan.md)
> **Satisfies:** [URS-BR-037](../urs.md#urs-br-037-review-a-proposed-plugin-set-change-before-it-is-applied)
> **Risk:** [RSK-BR-033](../gxp/03-risk-assessment.md#rsk-br-033)

```ts
// illustrative — not type-checked
interface Draft<Req> {
  readonly draftId: string                          // chosen by the gate, e.g. from IdGenerator
  readonly requests: readonly Req[]                 // one or more; applied together or not at all by the consumer
  readonly expected: readonly Expectation[]         // what must still hold when the draft is applied
}
interface Expectation { readonly key: string; readonly version: string }

type DraftCheck =
  | { readonly _tag: "Fresh" }
  | { readonly _tag: "Stale"; readonly mismatches: readonly {
      readonly key: string; readonly expected: string; readonly actual: Option.Option<string> }[] }

declare const Draft: {
  check<Req, E, R>(draft: Draft<Req>, read: (key: string) => Effect.Effect<Option.Option<string>, E, R>):
    Effect.Effect<DraftCheck, E, R>      // a version may be in a database, whose failure is the caller's to handle
}
```

```
REQUIREMENT: A draft MUST be well formed: a non-empty `draftId`, at least
             one request, and `expected` keys without duplicates. Versions
             MUST be compared as opaque strings.
```

```
REQUIREMENT: `Draft.check` MUST call `read` once per expectation and MUST
             return `Stale` listing every expectation whose current version
             differs or is absent, and `Fresh` otherwise. It MUST perform no
             other effect.
```

```
REQUIREMENT: Core documentation MUST state that an approved draft is applied
             only after a `Fresh` check, that a `Stale` draft MUST be
             re-planned and approved again rather than applied, and that a
             check followed by an apply is not atomic unless the apply
             itself re-checks — as `reconcile` with `expect` does for host
             changes (BEH-BR-319).
```

An approval is an approval of a change *to a particular state*. Approving
"replace the pricing plugin with 4.2" while 4.0 is installed does not
approve the same text applied after someone else installed 4.1. Expected
versions are how a draft says what it was planned against, so the party that
applies it can tell.

`draftId` is the handle the rest of the system uses for the deferred
request: a dispatcher returns it to its caller (a command catalog returns it
as `CommandDeferred.draftId`), the approval store keys the approval by it,
and the approved request is submitted again carrying a reference to it —
for example the command companion's `ApprovalRef { draftId, approvalId,
digest }` — so that the gate can recognise the approval when it is asked a
second time. Core defines no reference type and never reads one.

```
REQUIREMENT: `Gate.run` MUST return a `Defer`'s draft, including its
             `draftId`, to its caller unchanged.
```

**Settled here.** Core gives drafts a shape and a check, not a store or a
lifecycle: who may approve, how long a draft lives and where it is kept are
the consumer's. The versions are opaque strings so that any application —
an ERP's document revision, a command's aggregate version, the host's own
registration revision (BEH-BR-318) — can supply them.

## BEH-BR-317: Host.plan is a dry run of reconcile with no effect

> **Invariant:** [INV-BR-043](../invariants.md#inv-br-043-a-plan-changes-nothing-and-a-stale-plan-applies-nothing)
> **See:** [ADR-BR-047](../decisions/047-generic-gate-and-plan.md), [ADR-BR-023](../decisions/023-desired-state-reconcile.md)
> **Satisfies:** [URS-BR-037](../urs.md#urs-br-037-review-a-proposed-plugin-set-change-before-it-is-applied), [URS-BR-016](../urs.md#urs-br-016-drive-the-plugin-set-from-a-declarative-list)

```ts
// illustrative — not type-checked
interface Host {                 // also on a RealmHandle, whose union adds UnknownRealm (17, BEH-BR-147)
  plan(list: string, desired: readonly DesiredPlugin[], options?: PlanningOptions): Effect.Effect<ReconcilePlan, HostClosed | RealmRetiring>
}
// What of the options of `reconcile` decides about its changes. The others are about the call itself.
interface ListOptions {
  readonly drain?: Duration.Input | "forever"
  readonly onDrainTimeout?: "abort" | "park" | "revoke"
  readonly onFailure?: "fail" | "report" | "undo"
  readonly prune?: boolean
  readonly retryFailed?: boolean
  readonly pruneAcknowledgeLeaks?: boolean
}
interface PlanningOptions extends ListOptions {
  readonly from?: readonly DesiredPlugin[]   // the list in place, as the application knows it (CCR-BR-228)
}
```

```
REQUIREMENT: A plan is, like the list it is made from, of one realm:
             `Host.plan` plans `Host.reconcile`, for the realm "default", and
             `plan` of a `RealmHandle` its `reconcile` (18, BEH-BR-153;
             CCR-BR-112). `plan` MUST compute the diff `reconcile(list, desired, options)`
             would compute against the host state at one revision — entry
             validation, ownership, the keyed diff, the action order of one
             entry, pruning and the cycle check of the change phase
             (BEH-BR-153–156) — using the same code path,
             and MUST return it without performing any action.
```

```
REQUIREMENT: `plan` MUST be a read-only operation: it MUST NOT record an
             intent, take a turn at any linearization point, consult the
             `OperationGate` or the `ConfigFingerprinter`, write any audit
             record, emit any host event, expose a configuration value, or
             build, stop or reserve anything. It MUST compute a
             `reconfigure` entry's `configChange.paths`, and those of an
             `install` or a `replace` that brings `config`, as `reconcile` will
             record them, decoding the value with the loaded definition's
             schema, or for a `replace` that of the new one (CCR-BR-028,
             CCR-BR-076)
             (BEH-BR-197; for a registration not yet loaded, the top-level
             keys of the raw value, 27 — Manifest and Lazy Activation,
             BEH-BR-247); the decoded value MUST NOT leave the call. A value
             that does not decode MUST make the entry a validation
             rejection (`ConfigInvalid`), as it would in `reconcile`. It MUST NOT take an
             `OperationContext` and MUST NOT be attributed (BEH-BR-186).
```

```
REQUIREMENT: When a `RefusalList` is wired, `plan` — and `reconcile` at
             validation, step 4 of BEH-BR-188 — MUST call `refused` for each
             entry action that step 4b would submit (28 — Plugin Principal
             and Mandatory Policy, BEH-BR-267), with the definition step 4b
             would submit, and MUST list an entry with a refused action in
             `rejected` with `{ _tag: "OperationRejected", message:
             "refused-digest: <reason>" }` instead of in `entries`. Without
             `onFailure: "undo"`, `reconcile` MUST still issue that entry's actions in
             order, so that step 4b refuses the refused one and writes its
             `rejected` record (BEH-BR-267) and the entry receives no
             further action (BEH-BR-157); with `onFailure: "undo"`, it is a
             validation-stage rejection
             (BEH-BR-322). The plan's `rejected` set, compared by `expect`
             (BEH-BR-319), therefore goes stale when the list changes
             (CCR-BR-029). A refused entry MUST keep its place for the other
             entries: one that cannot come beside it MUST be rejected as it
             would be without the refusal (CCR-BR-209).
```

If another entry came in place of a refused one, it would stay once the refusal is lifted, and what runs would depend on when
the list was applied (INV-BR-021). Whoever wants it instead takes the refused one out of the list.

```
REQUIREMENT: `plan` MUST NOT mutate `desired` and MUST NOT retain it after
             the call completes. It MUST fail only where `reconcile` could
             not begin: with `HostClosed`, with `RealmRetiring`, and with
             `UnknownRealm` on a `RealmHandle`.
```

```
REQUIREMENT: The plan MUST be that of one revision, `revision`. What `plan`
             has to wait for, such as a configuration source, it MUST ask
             for without holding up any change. When an entry's actions or
             what it `expected` changed meanwhile, it MUST begin again.
```

```
REQUIREMENT: With `from`, the plan MUST say whether that list is in place, at
             the same revision: "in place" when `reconcile` of it with `prune`
             and without `retryFailed` would have no entry and reject none,
             and "not in place" otherwise. Nothing else of the plan MUST
             depend on `from`, and without it the plan MUST have no `from`
             (CCR-BR-228).
```

A list that is in place tells of every value in the host, as the host has compared them, and the plan still shows none.

A `reconfigure` is refused by the list only when it would restart the plugin: a value that the run can take over starts nothing.

**Settled here.** The architecture review wrote the dry run as
`reconcile(desired, { plan: true })`. It is a separate read-only method
instead. A flag that turns the one mutating batch operation into a read-only
one would split `reconcile` across the partition of BEH-BR-186 — attributed,
gated and audited on one value of an option, none of those on the other —
and a caller who forgot the flag, or a refactoring that dropped it, would
apply what was meant to be shown. Two methods sharing one diff computation
keep the property that matters — the plan is exactly what `reconcile` would
do against that state — without the hazard.

## BEH-BR-318: The ReconcilePlan, without values

> **Invariant:** [INV-BR-028](../invariants.md#inv-br-028-audit-records-carry-no-configuration-values), [INV-BR-013](../invariants.md#inv-br-013-configuration-values-are-never-observable)
> **See:** [ADR-BR-047](../decisions/047-generic-gate-and-plan.md), [ADR-BR-033](../decisions/033-no-config-values-in-audit.md)
> **Satisfies:** [URS-BR-037](../urs.md#urs-br-037-review-a-proposed-plugin-set-change-before-it-is-applied)
> **Risk:** [RSK-BR-033](../gxp/03-risk-assessment.md#rsk-br-033), [RSK-BR-008](../gxp/03-risk-assessment.md#rsk-br-008)

```ts
// illustrative — not type-checked
interface ReconcilePlan {
  readonly hostId: string
  readonly revision: number                          // HostSnapshot.revision the plan was computed at
  readonly realm: string                             // the realm of the list
  readonly scope: string
  readonly prune: boolean                            // this and the next two: the options the plan was computed with
  readonly drain: number | "forever"                 // milliseconds; the host's own when the options give none (18, BEH-BR-155); compared by `expect` (BEH-BR-319)
  readonly onDrainTimeout: "abort" | "park" | "revoke"
  readonly entries: readonly PlannedEntry[]          // in the order reconcile would act on them
  readonly unchanged: readonly { readonly id: string; readonly realm: string }[]
  readonly rejected: readonly {
    readonly id: string; readonly realm: string
    readonly reason: { readonly _tag: DefinitionError["_tag"]   // "DuplicatePlugin" | "DuplicateProvider" | "DependencyCycle"
                                                            // | "InvalidDefinition" | "IncompatibleContract" | "IncompatibleEvent"
                                                            // | "IncompatibleEngine" (03, BEH-BR-018)
                                     | "ConfigInvalid" | "PolicyMismatch" | "NotOwned" | "Conflict" | "RemovalHeldBack"   // (18, BEH-BR-156)
                                     | "OperationRejected"   // a RefusalList refusal only; message "refused-digest: <reason>"
                       readonly message: string }   // core-written; never a value, never a cause
  }[]                                                 // validation-stage rejections and RefusalList refusals only
  readonly from?: "in place" | "not in place"        // with the option `from` only (BEH-BR-317); not compared by `expect`
  readonly reasonRequiredFor: readonly Mutation[]    // of "reconcile" and the operations of the diff (and, with "undo", of its undo) those listed in requireReason
  readonly retryFailed: boolean                      // the option of 18, which adds "retry" actions; compared by `expect`
  readonly pruneAcknowledgeLeaks: boolean            // whether a leak is forgotten (18, BEH-BR-155); compared by `expect`
  readonly onFailure: "fail" | "report" | "undo"     // the option the plan was computed with (BEH-BR-322)
  readonly cold: boolean                             // the cold option the plan was computed with, false when absent
                                                     // (34, BEH-BR-353); compared by `expect` (BEH-BR-319, CCR-BR-039)
}

interface PlannedEntry {
  readonly target: { readonly id: string; readonly realm: string }
  readonly actions: readonly ("install" | "replace" | "reconfigure" | "disable" | "enable" | "remove" | "retry")[]
  readonly expected: { readonly installed: false }
                   | { readonly installed: true; readonly registeredAt: number;
                       readonly version?: string; readonly digest?: string }
  readonly incoming?: { readonly version?: string; readonly digest?: string }
  readonly configChange?: { readonly paths: readonly string[] }     // paths only, as BEH-BR-197
  readonly stops?: readonly { readonly id: string; readonly realm: string }[]   // dependents an action would stop
  readonly consentDiff?: ConsentDiff     // installed vs. incoming manifest, when both carry one (27, BEH-BR-243)
  readonly policy?: { readonly mandatoryInterceptionIds: readonly string[]; readonly allowChildren: boolean }
                                         // install entries only: catalog ids and flag (18, BEH-BR-153)
  readonly undo?: readonly ("install" | "replace" | "reconfigure" | "disable" | "enable" | "remove")[]
                                         // plans with "undo" only: the undo actions, in issue order (BEH-BR-323)
  readonly reversibility: "reversible" | "compensable" | "irreversible"   // (BEH-BR-327)
}
```

```
REQUIREMENT: For each installed plugin the host MUST track `registeredAt`:
             the `HostSnapshot.revision` in which its definition, override,
             `disabled` flag or reconcile ownership last changed. The
             `disabled` flag tracked is the operator's: a move to `disabled`
             with reason "refused-digest" (28, BEH-BR-267) MUST NOT change
             `registeredAt`, and an operator `disable` that clears that
             reason MUST. A configuration that a run takes over while it
             runs, or that is kept for the next start, is a change of the
             override: it MUST have a revision of its own (11, BEH-BR-102),
             or a plan made before it could not be told from one made after.
             The plan's
             `expected` MUST carry it for every entry whose plugin is
             installed, and `installed: false` otherwise.
```

```
REQUIREMENT: A plan MUST NOT contain a configuration value, a definition
             object, a key object, a service, a fiber or a cause. `incoming`
             MUST carry only the entry definition's `meta.version` and
             `meta.digest`, each absent when not declared; `configChange`
             MUST follow the path rule of BEH-BR-197 and MUST NOT carry
             fingerprints.
```

```
REQUIREMENT: A plan MUST be a plain serialisable value, so that it can be
             shown to a person, handed to an agent or stored by a companion.
             A rejection's `reason` MUST be the error's `_tag` and a message
             core writes from the tag and the identifiers involved, never
             the error object. `ReconcilePlan` is a Schema, whose JSON codec
             MUST give back an equal plan. The `_tag` MUST be the concrete tag of the
             error that rejected the entry: for a definition error, the
             tag of the `DefinitionError` member (03 — Installation,
             BEH-BR-018), never "DefinitionError", which names a union and is
             no error's tag, also for a `replace` entry, as `reconcile`
             reports it (18, BEH-BR-153).
```

```
REQUIREMENT: For an `install` or `replace` entry whose incoming definition
             carries a manifest — and, for `replace`, whose installed
             definition carries one — `consentDiff` MUST be the result of
             `consentDiff` (27 — Manifest and Lazy Activation, BEH-BR-243)
             between the installed manifest (none for `install`) and the
             incoming one. It MUST be computed from manifests only, without
             loading or evaluating code.
```

```
REQUIREMENT: `policy` MUST be present on every entry whose actions begin
             with `install`, carrying the entry's catalog ids in order and
             its `allowChildren`; it MUST NOT carry an interception value.
             When the plan is computed with `onFailure: "undo"`, `undo` MUST be
             present on every entry with actions and MUST list the undo
             actions BEH-BR-323 would issue if all the entry's actions
             completed, in the order they would be issued; it MUST be absent
             otherwise. `undo` is derived from `actions` and is not compared
             by `expect` on its own.
```

```
REQUIREMENT: `stops` MUST list the plugins that, against the planned state,
             would be stopped as dependents of the entry's actions, and not
             those that an earlier entry has stopped for good. It is absent
             when there are none. It is
             informational and MUST NOT be checked by `expect`
             (BEH-BR-319).
```

The plan answers the reviewer's questions — which plugins change, by which
actions, from which version to which, touching which configuration fields,
stopping which dependents — and nothing that would turn it into a channel
for secrets. `registeredAt` is the host's own expected version: an entry is
stale exactly when what the diff depends on has changed since the plan, and
not merely because something unrelated happened elsewhere in the host.

**Settled here.** (0) A plan's `rejected` and a `ReconcileReport`'s
`rejected` differ on purpose: the plan lists validation-stage rejections
and `RefusalList` refusals only (BEH-BR-317), as plain data with the realm; the report also lists entries that
passed validation and then failed operationally (BEH-BR-157), as error
values for the caller that made the call. (1) `registeredAt` is a revision number rather than a new
per-plugin counter, so that it can be correlated with snapshots and audit
records (`before.revision`). It is not added to `PluginSnapshot`; it appears
only in plans. (2) Plugin *state* (active, failed) is not an expectation:
the diff does not depend on it, and a plan that went stale every time a
plugin restarted would never be applicable on a busy host.

## BEH-BR-319: reconcile with expect applies a plan or nothing

> **Invariant:** [INV-BR-043](../invariants.md#inv-br-043-a-plan-changes-nothing-and-a-stale-plan-applies-nothing), [INV-BR-022](../invariants.md#inv-br-022-one-requested-and-one-terminal-record-per-mutating-call)
> **See:** [ADR-BR-047](../decisions/047-generic-gate-and-plan.md), [ADR-BR-023](../decisions/023-desired-state-reconcile.md)
> **Satisfies:** [URS-BR-037](../urs.md#urs-br-037-review-a-proposed-plugin-set-change-before-it-is-applied), [URS-BR-021](../urs.md#urs-br-021-know-who-changed-the-plugin-set-when-and-why)
> **Risk:** [RSK-BR-033](../gxp/03-risk-assessment.md#rsk-br-033)
> **Regulatory:** supports 21 CFR 11.10(f)

```ts
// illustrative — not type-checked
interface ReconcileOptions extends StopOptions {
  /* drain, onDrainTimeout, scope, prune, pruneAcknowledgeLeaks: 18, BEH-BR-155 */
  readonly expect?: ReconcilePlan          // apply only if the diff still equals this plan
  readonly onFailure?: OnListFailure       // "undo": all entries or none (BEH-BR-322)
  readonly cold?: boolean                  // skip a handoff in every replace and reconfigure issued (34, BEH-BR-353)
}

class PlanStale extends Schema.TaggedError<PlanStale>()("PlanStale", {
  mismatches: Schema.Array(Schema.Union([
    Schema.Struct({ id: Schema.String, realm: Schema.String, reason: Schema.String }),   // about one entry
    Schema.Struct({ reason: Schema.String })                                             // about the call
  ]))
}) {}

// reconcile's call-level error union gains PlanStale, in the type only for a call that gives `expect`
```

```
REQUIREMENT: With `expect`, `reconcile` MUST compare, at step 4 of BEH-BR-188
             (validation, once for the call), the diff it would compute with
             `expect`: same `hostId`, `realm` and `scope`, the same `prune`, `retryFailed`, `pruneAcknowledgeLeaks`, `drain`
             and `onDrainTimeout` (an absent option being its default; the
             last two count for whatever the call stops, BEH-BR-155;
             CCR-BR-110), the same entries with
             the same actions in the same order, each entry's
             `configChange.paths`, `policy`, `incoming` (version and digest,
             each compared present or absent) and `consentDiff` equal, the
             same `onFailure`, the same `cold` (an absent option being
             `false`; 34 — State Handoff, BEH-BR-353, CCR-BR-039), the
             same `unchanged` and
             validation `rejected` sets, and each entry's `expected` equal
             to the plugin's current registration. On any difference it MUST
             fail with `PlanStale` listing every mismatch, MUST change
             nothing and MUST write no record. A mismatch about one entry —
             an entry present on one side only, in a different set, at a
             different place in the order, or with a different action,
             `configChange.paths`, `policy`, `incoming`, `consentDiff` or
             `expected` — MUST carry that
             entry's `id` and `realm`. A mismatch not about one entry
             (`hostId`, `realm`, `scope`, `prune`, `retryFailed`, `pruneAcknowledgeLeaks`, `drain`,
             `onDrainTimeout`, `onFailure`, `cold`) MUST carry no `id`
             and no `realm`, and a `reason` naming the field (CCR-BR-028).
             The place of an entry is its place among the entries that both
             plans have, so that one that is gone is no mismatch of the
             others (CCR-BR-215).
```

```
REQUIREMENT: With `onUnchanged: "skip"` too, `reconcile` MUST compare the diff
             with `expect`, also when nothing is to be done, and MUST fail with
             `PlanStale` and write no record when they differ. The type of
             `reconcile` MUST name `PlanStale` only for a call that can have
             `expect` (CCR-BR-215).
```

```
REQUIREMENT: When the intent is recorded and the diff is recomputed
             (BEH-BR-156), `reconcile` MUST compare it with `expect` again.
             On any difference it MUST fail with `PlanStale`, MUST write the
             parent `failed` terminal record with that error
             (`children: 0`), and MUST issue no entry action.
```

```
REQUIREMENT: With `expect`, every entry action MUST still be gated, recorded
             and reported individually (BEH-BR-157, BEH-BR-158). An approved
             plan MUST NOT be a reason to skip or batch gate consultations.
```

```
REQUIREMENT: Without `expect`, `reconcile` MUST behave exactly as
             18 — Reconciliation and Confluence specifies.
```

The two comparisons mirror the `requireReason` rule of BEH-BR-158: a
provisional check before any record, so that the common case — someone
changed the host since the plan — leaves no trace and costs nothing; and a
final check at the intent, where the diff that will actually run is known,
answered with a recorded failure because the parent `requested` record
already exists. Between them, a plan is applied exactly as reviewed or not at
all — as far as a plan describes it. A plan carries configuration paths,
never values (BEH-BR-318), so `expect` cannot see a value that changed while
its paths stayed the same; with a `ConfigFingerprinter` wired, each entry
action's gate request carries the fingerprints of the values it will apply
(22, BEH-BR-188, step 4a), and binding those to the approval is the gate's
part (CCR-BR-034, audit finding H2).

```
REQUIREMENT: `expect` MUST be documented as binding an entry's code only
             through `incoming.digest`. For an `install` or `replace` entry
             whose definition declares no `meta.digest`, the plan carries
             no code identity: the diff compares definitions by object
             identity (18, BEH-BR-154) and `expect` compares only
             `meta.version`, so a different definition object with the same
             `meta.version` — different code — MUST NOT make the plan stale.
             Core MUST NOT claim that such an entry runs the code that was
             reviewed; an approver sees the gap as an `incoming` without
             `digest` (CCR-BR-035).
```

The guarantee is therefore narrower than "what was reviewed is what runs":
it holds for the plan's shape, versions, paths and policy, and for code only
where the definition declares a digest. A consumer that needs the code bound
too declares `meta.digest` on every definition it plans with (or its gate
refuses entries without one); core adds no error for the digest-less case.

**Settled here.** (1) Staleness fails the whole call, not the stale entries:
an approver approved a set of changes, and applying the part that still fits
is a different set nobody approved. (2) Entry-level outcomes after the check
— a gate refusal, an operational failure — remain per entry as today; the
plan describes what would be *attempted*, and the report says what happened.
With `onFailure: "undo"` an entry-level failure instead stops the apply and undoes
it (BEH-BR-322), so that the set is applied as approved or, failing that,
returned to where it was — or reported exactly as left (BEH-BR-324).

## BEH-BR-320: Propose, approve, apply

> **See:** [ADR-BR-047](../decisions/047-generic-gate-and-plan.md), [ADR-BR-032](../decisions/032-operation-gate.md)
> **Satisfies:** [URS-BR-037](../urs.md#urs-br-037-review-a-proposed-plugin-set-change-before-it-is-applied), [URS-BR-024](../urs.md#urs-br-024-require-approval-before-a-regulated-change)
> **Risk:** [RSK-BR-033](../gxp/03-risk-assessment.md#rsk-br-033), [RSK-BR-014](../gxp/03-risk-assessment.md#rsk-br-014)

```ts
// illustrative — not type-checked: an agent proposes a plugin set
const proposal = yield* host.plan("agent-tools", desired)
yield* approvals.request({ plan: proposal, requestedBy: agentActor })    // consumer / companion store
// ... later, after a person approves ...
yield* host.reconcile("agent-tools", desired, {
  expect: proposal,
  context: { actor: approver, reason: "approved change #42", correlationId: approvalId }
})
// Each entry action is gated; the consumer's gate answers from the recorded approval.
```

```
REQUIREMENT: Core documentation MUST describe this sequence as the way to
             make self-modification of a plugin set reviewable: `plan`,
             approval outside core, `reconcile` with `expect`, with each
             entry still gated. It MUST state that the sequence binds the
             reviewed code only through `meta.digest`: for a definition
             without one a plan binds its version, not its code
             (BEH-BR-319, INV-BR-043), so a consumer that needs the code
             bound declares `meta.digest` on every definition it plans
             with, or has its gate refuse entries without one.
```

```
REQUIREMENT: Core MUST NOT treat a plan, a draft or an approval as an
             authorisation. Only a wired `OperationGate` authorises host
             lifecycle operations (BEH-BR-222).
```

```ts
// illustrative — not type-checked: the process may have restarted since
const now = yield* host.plan("agent-tools", desired, { from })   // both lists as stored with the proposal, which was planned with the same `from`
const differs = mismatchesAcrossRuns(proposal, now)              // PlanStale["mismatches"]
if (differs.length === 0) yield* host.reconcile("agent-tools", desired, { expect: now, context })
```

```
REQUIREMENT: `expect` MUST NOT accept a plan of another run of the host
             (BEH-BR-319). `mismatchesAcrossRuns(agreed, now)` MUST tell what
             differs between two such plans. It MUST leave out `hostId` and
             `registeredAt`, which mean nothing in another run, and compare
             all else that `expect` compares. It MUST also report: a plan
             whose `from` is not "in place"; and each plugin that changes
             and whose `expected` or `incoming` has no `digest`. Of two plans
             of one run it MUST tell what `expect` would
             (CCR-BR-228).
```

Of what `registeredAt` tells, a value that has changed since is what the rest of a plan does not show: two approved changes of one
field look alike. Were it only left out, the first could be applied and, after a restart, the second too, though it was
stale before. With the list in place both times, the values are the ones that were there when the change was agreed to.

Three things stay with the application. It stores both lists with the proposal, and gives those and not the ones that it has by then. It
brings its plugins back before it compares, as a list that is not in place yet counts as another one. And a plan does not tell which code the plugins have that
it leaves alone.

A system that changes its own plugin set — an agent adding a tool, an update
service applying a bundle — is safe to the extent that each change is seen
before it happens and applied exactly as seen. `plan` gives the "seen";
`expect` gives the "exactly"; the gate, consulted per entry, remains the
one place that says yes, so an approval store that is wrong, or a plan that
was never approved, still meets the gate.

## BEH-BR-321: Several gate pieces combine: all must allow, the first refusal wins

> **See:** [ADR-BR-047](../decisions/047-generic-gate-and-plan.md), [ADR-BR-032](../decisions/032-operation-gate.md)
> **Satisfies:** [URS-BR-037](../urs.md#urs-br-037-review-a-proposed-plugin-set-change-before-it-is-applied), [URS-BR-024](../urs.md#urs-br-024-require-approval-before-a-regulated-change)
> **Risk:** [RSK-BR-014](../gxp/03-risk-assessment.md#rsk-br-014), [RSK-BR-033](../gxp/03-risk-assessment.md#rsk-br-033)

```ts
// illustrative — not type-checked
declare const Gate: {
  // ...run
  all<Req>(pieces: readonly { readonly name: string; readonly gate: Gate<Req>;
                               readonly timeout: Duration.Input | "forever" }[]): Gate<Req>
}

// One host gate assembled from companion pieces, in a fixed order.
const gate = OperationGate.fromGate(Gate.all([
  { name: "signature", gate: loaderGate, timeout: "2 seconds" },          // never defers
  { name: "entitlement", gate: entitlementGate, timeout: "2 seconds" },    // never defers
  { name: "approval", gate: approvalGate, timeout: "5 seconds" }           // may defer
]))
```

```
REQUIREMENT: `Gate.all(pieces)` MUST consult the pieces one at a time, in
             list order, each through the rules of `Gate.run`
             (BEH-BR-314) with the piece's own `name` and `timeout`, so that
             a piece that dies or exceeds its `timeout` is a refusal. The
             composite's own bound is the caller's: a host gate built with
             `OperationGate.fromGate` is still bounded by `gateTimeout`
             (25 — Operation Gate, BEH-BR-221), which ends the consultation
             as a refusal "gate-timeout" whichever piece is running. The first `Refuse` MUST end the consultation and be
             the result, its reason prefixed with the piece's `name`
             (`"<name>: <reason>"`); the remaining pieces MUST NOT be
             consulted.
```

```
REQUIREMENT: When no piece refuses, the result MUST be the first `Defer`
             returned, if any — the pieces after it are still consulted, so
             that a later refusal wins over an earlier deferral — and
             `Allow` only when every piece allowed. An empty list MUST be
             rejected as a defect at `Gate.all`.
```

```
REQUIREMENT: Core documentation MUST state that pieces which are controls
             without an approval step (signature and revocation checks,
             entitlement) never return `Defer`, and SHOULD be listed before
             pieces that may defer.
```

A deployment rarely has one gate. A loader's signature check, an
entitlement check and an approval workflow each have a say over the same
request, and the host reads one port. Combining them conjunctively, with the
first refusal winning, keeps the property each piece was written for: no
piece can be overruled by another's yes. Consulting the remaining pieces
after a deferral means an approver is never asked to approve a request that
a later piece would refuse anyway.

**Settled here.** Pieces are consulted sequentially, not concurrently, so
that the order — and therefore which refusal is reported — is a function of
the list, and so that a refused request is not shown to pieces after the
refusal.

## BEH-BR-322: reconcile with atomic applies every entry or undoes what it applied

> **Invariant:** [INV-BR-048](../invariants.md#inv-br-048-an-atomic-apply-leaves-the-prior-plugin-set-or-reports-what-it-left)
> **See:** [ADR-BR-051](../decisions/051-atomic-bundle-apply.md), [ADR-BR-023](../decisions/023-desired-state-reconcile.md), [ADR-BR-004](../decisions/004-replace-is-stop-then-start.md)
> **Satisfies:** [URS-BR-051](../urs.md#urs-br-051-apply-a-reviewed-plugin-set-change-as-a-whole-or-not-at-all), [URS-BR-016](../urs.md#urs-br-016-drive-the-plugin-set-from-a-declarative-list)
> **Risk:** [RSK-BR-059](../gxp/03-risk-assessment.md#rsk-br-059), [RSK-BR-033](../gxp/03-risk-assessment.md#rsk-br-033)

```ts
// illustrative — not type-checked: switch a terminal's bundle at a safe point, as approved
const plan = yield* host.plan("terminal", bundle, { onFailure: "undo" })
// ... approval outside core ...
yield* host.reconcile("terminal", bundle, {
  expect: plan, onFailure: "undo",
  context: { actor: operator, reason: "end-of-day bundle switch", correlationId: approvalId }
}).pipe(
  Effect.catchTag("ApplyRolledBack", (e) => report.rolledBack(e)),   // the previous set is registered again
  Effect.catchTag("PartialApply", (e) => report.needsOperator(e))    // e.notUndone says what stayed applied
)
```

```
REQUIREMENT: With `onFailure: "undo"`, after its last forward action
             `reconcile` MUST wait until no listed plugin, and no member of
             one, changes by itself any more (05 — Activation, as
             `awaitIdle` with `plugins` does), or `timeout` has passed: one
             that is still on its way then counts as one that did not start,
             with `waited` "timeout" (CCR-BR-167, CCR-BR-170). One that is then `failed`, `waiting`,
             `disabled` by the refusal list, or whose stop is parked, MUST count as a forward action that did not
             complete: the undo of this behaviour applies, it is in `failed`
             with `ActivationFailed` when it is `failed` and with
             `NotActive` otherwise, and the call ends `ApplyRolledBack` or
             `PartialApply`. One that is `active`, `dormant` or `disabled`
             by a call MUST NOT count, and neither MUST one that somebody
             else has removed during the wait (CCR-BR-189). One that was in its state before the
             call MUST count too, also when no action of the call has touched
             it (CCR-BR-122, CCR-BR-128, CCR-BR-139).
```

```
REQUIREMENT: `reconcile` with `onFailure: "undo"` MUST fail with `WouldDeadlock`
             and change nothing when the list would replace, disable or
             remove a plugin that cannot close before the caller lets go of
             what it holds: one that it holds, or whose build or finalizer
             it is, or that such a plugin uses. Any other list it MUST
             apply. When a listed plugin can come up only after the caller,
             the call MUST wait for the others, take everything back and name that plugin in
             `failed` with `WouldDeadlock`, beside each one that has failed (CCR-BR-175). The type of `reconcile` MUST name
             `ApplyRolledBack` and `PartialApply` only for a call that can
             have the option (CCR-BR-122, CCR-BR-169).
```

```
REQUIREMENT: `ReconcileOptions.onFailure` MUST default to "fail". Without "undo",
             `reconcile` MUST behave exactly as 18 — Reconciliation and
             Confluence and BEH-BR-319 specify.
```

```
REQUIREMENT: With `onFailure: "undo"`, `reconcile` MUST issue its forward actions
             in the order of BEH-BR-156 and MUST stop at the first forward
             action that does not complete — rejected at validation of that
             action, at configuration fingerprinting, by the `RefusalList`
             at step 4b (28 — Plugin Principal and Mandatory Policy,
             BEH-BR-267; reported in `failed` with `OperationRejected`, its
             `reason` "refused-digest: <reason>") or by the gate, or
             failing after step 6 of BEH-BR-188 (BEH-BR-157). It MUST then
             issue no further forward action and MUST undo, as BEH-BR-323
             specifies, every action of the call that completed, including
             the completed actions of the entry that failed.
```

```
REQUIREMENT: With `onFailure: "undo"`, a diff that holds a validation-stage
             rejection (the plan's `rejected`, BEH-BR-318, `PolicyMismatch`,
             a `DependencyCycle` found by the diff (18, BEH-BR-156) and a
             `RefusalList` refusal included) MUST apply nothing. The
             call MUST fail with `ApplyRolledBack` (`undone` empty), MUST
             write a parent `failed` terminal record with it (`children: 0`)
             and MUST issue no entry action.
```

```
REQUIREMENT: What `onFailure: "undo"` covers MUST be the host's plugin set as far as
             the diff addresses it: for each (id, realm) the call acts on,
             whether it is registered, its definition, its override, its
             `disabled` flag, its reconcile ownership, its mandatory
             interceptions and its `allowChildren`.
```

```
REQUIREMENT: Core documentation MUST state that an atomic apply is not a
             transaction: other host operations interleave with it
             (BEH-BR-156); the plugin set passes through every intermediate
             state, which snapshots, events and the trail show; external
             effects — writes, messages, anything a build, a finalizer or a
             served call did — and in-memory state outside a handoff are not
             undone; and an undo can itself fail (BEH-BR-324).
```

A bundle switch on a terminal is approved as one change. Before this
option, `reconcile` applied what it could and reported the rest, so a gate
refusal on the fifth of eight entries left four new plugins beside four old
ones — a set nobody approved, running until someone noticed. `onFailure: "undo"` makes
the outcome binary at the level of the plugin set: either every entry
completed, or the call issues, under the same call, the ordinary operations
that put back what it changed.

**Settled here.** (1) "Atomic" is scoped to registrations, the one thing the
host owns. A plugin that sent a message during its build has sent it; the
host cannot take it back and does not pretend to
([19 — Contribution Registry](./19-contribution-registry.md), BEH-BR-161).
(2) A plugin that does not start triggers the undo (CCR-BR-122). Earlier
revisions left that to a second option, `settle`, which meant nothing without
`onFailure: "undo"`; without it, a list that moved a service to a provider of another id
removed the old provider, reported success and left every dependent waiting
when the new one did not start. That is the very case for which a caller asks
for all or nothing. The objection was that `reconcile` does not wait for
activations (BEH-BR-156), so that the outcome would depend on build timing.
With the option it does wait, and so it does not. (3) Validation
rejections are known before any action, so an atomic apply refuses them up
front instead of applying entries only to undo them. A `RefusalList`
answer is one of them: the list is synchronous and pure, so the diff can
ask it before any action, and a bundle that still lists a revoked digest is
refused whole instead of applied and rolled back (CCR-BR-029, agent review
R1-07). A digest listed after that check is refused at step 4b of its
action, which stops the apply like any refused forward action (R1-12). (4) A
listed plugin that had failed before the call counts, though the list has not
caused that (CCR-BR-139). It used to be passed over, and then success did not
mean that the list runs. Who wants the rest applied leaves the plugin out,
disables it, or does without `onFailure: "undo"`.

```
REQUIREMENT: `ApplyRolledBack` and `PartialApply` MUST be told once no plugin that was active
             before the call or that ran when a change of it was decided (BEH-BR-157), or that the call has changed, is still on its way: whoever
             goes on after the failure finds them as they will stay (CCR-BR-159).
```

```
REQUIREMENT: A plugin that the list does not name, and that BEH-BR-157 counts as broken by it, MUST count as a forward action that did not complete.
```

```
REQUIREMENT: Once all is undone, the host MUST issue one `retry` for each plugin that needs one that the list had changed, that ran when that change was decided (BEH-BR-157) and that
             has `failed` during it, as a step of the undo (BEH-BR-325). One that has failed and does not depend on what
             the list changed MUST be left as it is. One that has then failed again MUST be in `notUndone`, with `action` "retry", so that the call
             ends with `PartialApply` (CCR-BR-172). One that then waits for another plugin MUST NOT be: it comes up by itself
             once that one runs (CCR-BR-189).
```

```
REQUIREMENT: Which these are MUST be decided once all that was undone is at rest. One that failed only while the list was
             taken back is one of them, also when the list had changed it itself. One that is in `notUndone` already
             MUST be left as it is (CCR-BR-182).
```

"Every plugin is again what it was before" did not hold for one that had failed while the new version of its provider stood: it stayed `failed`
under the old one, with which it had run.

```
REQUIREMENT: A list MUST mean the plugins of its own realm at each step, also while
             it waits and as it is taken back. Once that realm is gone, the list
             MUST NOT wait for a plugin of another realm that has its name by
             then, and MUST NOT have a list that waits for its turn refused for
             one (CCR-BR-201; 17, BEH-BR-147; 33, BEH-BR-335).
```

It waited by name. A list that was taken back because its realm had been retired went on only once the plugin of the
same id in the next realm of that name had come to rest, however long that took to build.

## BEH-BR-323: Undo runs in reverse and restores the previous registration

> **Invariant:** [INV-BR-048](../invariants.md#inv-br-048-an-atomic-apply-leaves-the-prior-plugin-set-or-reports-what-it-left), [INV-BR-013](../invariants.md#inv-br-013-configuration-values-are-never-observable)
> **See:** [ADR-BR-051](../decisions/051-atomic-bundle-apply.md), [ADR-BR-004](../decisions/004-replace-is-stop-then-start.md), [ADR-BR-049](../decisions/049-state-handoff-on-replace.md)
> **Satisfies:** [URS-BR-051](../urs.md#urs-br-051-apply-a-reviewed-plugin-set-change-as-a-whole-or-not-at-all)
> **Risk:** [RSK-BR-059](../gxp/03-risk-assessment.md#rsk-br-059), [RSK-BR-008](../gxp/03-risk-assessment.md#rsk-br-008)

```ts
// illustrative — not type-checked: the undo action of each completed action
//   install       → remove        (every undo action stops with the call's `drain` and `onDrainTimeout`)
//   replace       → replace       with the previous definition and the previous override, or with
//                                 none when there was none (handoff applies, 34)
//   reconfigure   → reconfigure   with the entry's previous override, or with none when there was none
//   disable       → enable
//   enable        → disable
//   remove        → install       the previous definition, with its previous override, `disabled`
//                                 flag, realm, mandatory interceptions, `allowChildren` and the
//                                 scope's ownership (a prune removal; a cold start)
```

```
REQUIREMENT: The undo MUST issue one undo action per completed action of
             the call, in the reverse of the order in which those actions
             completed, each completing or failing before the next is issued.
             Each MUST be checked, gated, recorded and reported as
             BEH-BR-325 states (CCR-BR-122).
```

```
REQUIREMENT: "Previous" MUST mean what the plugin had right before the
             action that is undone: its definition, override, `disabled`
             flag, policy and ownership. As the actions of an entry are
             undone in reverse, the plugin ends with what it had before the
             first of them.
```

```
REQUIREMENT: For the duration of an atomic call, the host MUST keep, for
             each plugin an action of the call changed, what its undo needs:
             the previous definition object, the previous override, the
             `disabled` flag, the realm, the catalog ids and `allowChildren`,
             and the ownership. It MUST keep them in memory only, MUST NOT
             expose them — the override is a configuration value
             (INV-BR-013) — and MUST drop them when the call ends. A
             plugin's exported handoff state it MUST keep for the undo as
             long as nothing else of the plugin has gone up (34 — State
             Handoff, BEH-BR-352).
```

```
REQUIREMENT: An undo action MUST be issued only for a plugin that is still
             as the action being undone left it: it is owned by the call's
             scope in the realm, and has that definition object, an equal
             override and that `disabled` flag; or, to undo a removal, the
             (id, realm) is not registered. This MUST be asked until the
             undo action is decided. When another call changed or removed
             the plugin in between, the undo action MUST change nothing and
             the change MUST be reported as not undone with
             `ChangedSinceApply` (CCR-BR-122).
```

```
REQUIREMENT: An undo action MUST be the same operation, with the same
             legality, joins, supersession, conflicts, leases and drain, as
             the corresponding direct Host call (18 — Reconciliation and
             Confluence, BEH-BR-156). The undo of a `replace` of an active
             plugin MUST attempt the handoff of 34 — State Handoff from the
             activation being undone to the previous definition, as any
             `replace` does (BEH-BR-346).
```

```
REQUIREMENT: An undo action that is refused or fails — at validation
             (`DuplicatePlugin`, `IncompatibleContract`, …), by the gate, or
             operationally (`Conflict`, `Superseded`, `DrainTimeout`,
             `CleanupError`, `WouldDeadlock`) — MUST be reported as not undone
             with its error's tag and MUST NOT stop the remaining undo
             actions, except as BEH-BR-326 states for audit unavailability
             and shutdown. Core MUST NOT retry an undo action.
```

The undo is made only of operations a person could have issued by hand, in
the order that reverses the forward ones: a provider installed first is
removed last, after the dependents that came with it. Nothing about it is
special to the host: it is checked, gated, drained and recorded like any
call. That is why [ADR-BR-004](../decisions/004-replace-is-stop-then-start.md)
still holds — no `replace` is rolled back by the host in place; the apply as a
whole issues the opposite operations, each a new stop-then-start.

**Settled here.** (1) The undo of a removal is a reinstall, and so a cold
start: the removed activation's in-memory state is gone, and what its
finalizers did stays done. (2) An undo never overwrites a change someone else
made after the forward action. The check before it is the expected
version of [BEH-BR-316](#beh-br-316-drafts-carry-expected-versions-and-a-stale-draft-is-re-planned)
applied to the undo: a plugin another operator replaced in the meantime is
reported, not reverted. What is compared is what an undo would overwrite, so a
plugin that another call has only restarted is still taken back. (3) The undo goes on after a failed undo action, so
that as much as possible is put back and the report lists exactly what was
not. Undo actions that depend on a failed one may fail in turn (an
`IncompatibleContract` on a provider not restored), and are listed with their
own reason. (4) Each undo action is compared with what the action it undoes had left. An
entry `[replace, enable]` is undone by `disable` and `replace`, and what the
first of these leaves is what the second expects. (5) The undo of a `replace` brings the override from before along, as a
`replace` can since CCR-BR-076; it took a second operation until then, which
could fail by itself and leave the definition back without its override (R1-01,
CCR-BR-122). (6) An undo cannot restore the reason
"refused-digest" (28, BEH-BR-267). The diff never issues `enable` for a
registration so disabled (18, BEH-BR-154), but it can `disable` or `replace`
one: the undo `enable` or `replace` is submitted to the `RefusalList` at
step 4b like any call and, while the digest is still listed, is refused
(`OperationRejected`, "refused-digest: …") and reported as not undone, which
leaves the plugin `disabled` by the operator's flag or with the incoming
definition (R1-12).

## BEH-BR-324: An atomic apply ends applied, rolled back, or partial

> **Invariant:** [INV-BR-048](../invariants.md#inv-br-048-an-atomic-apply-leaves-the-prior-plugin-set-or-reports-what-it-left)
> **See:** [ADR-BR-051](../decisions/051-atomic-bundle-apply.md), [ADR-BR-008](../decisions/008-error-taxonomy.md), [ADR-BR-005](../decisions/005-failure-is-sticky.md)
> **Satisfies:** [URS-BR-051](../urs.md#urs-br-051-apply-a-reviewed-plugin-set-change-as-a-whole-or-not-at-all), [URS-BR-004](../urs.md#urs-br-004-know-why-a-plugin-is-not-running)
> **Risk:** [RSK-BR-059](../gxp/03-risk-assessment.md#rsk-br-059)

```ts
// illustrative — not type-checked
const Plugin = { id: Schema.String, realm: Schema.String }
const Step = Schema.Struct({ ...Plugin, action: Schema.Literals(["install", "replace", "reconfigure", "enable", "disable", "remove"]) })
// EntryReason: the errors that `rejected` can hold (18, BEH-BR-153), the errors of the whole call,
// `ActivationFailed`, `NotActive` and `ChangedSinceApply`

class ApplyRolledBack extends Schema.TaggedError<ApplyRolledBack>()("ApplyRolledBack", {
  failed: Schema.Array(Schema.Struct({ ...Plugin, reason: EntryReason })),   // what stopped the apply
  undone: Schema.Array(Step)                                                 // in the order undone
}) {}

class PartialApply extends Schema.TaggedError<PartialApply>()("PartialApply", {
  failed: Schema.Array(Schema.Struct({ ...Plugin, reason: EntryReason })),
  undone: Schema.Array(Step),
  notUndone: Schema.Array(Schema.Struct({ ...Step.fields, reason: EntryReason }))   // left applied, with why
}) {}
```

```
REQUIREMENT: With `onFailure: "undo"`, when every forward action completed,
             `reconcile` MUST return its `ReconcileReport` as without the
             option, with `rejected` empty. When a forward action did not
             complete and every undo action completed, the call MUST fail
             with `ApplyRolledBack`. When at least one completed action was
             not undone, the call MUST fail with `PartialApply`, listing every
             such action in `notUndone` with its reason. `notUndone` of a
             `PartialApply` is never empty: when the apply stops — for any
             cause, including the latch, an unwritten `requested` record and
             shutdown (BEH-BR-326) — before any action completed and with no
             stop left parked, nothing needs undoing and the call MUST fail
             with `ApplyRolledBack` with `undone` empty.
```

```
REQUIREMENT: `failed` MUST name the plugin of the forward action that stopped
             the apply; for a validation-stage refusal (BEH-BR-322), every
             plugin that the diff rejects; and, when the forward actions all
             completed, every plugin that did not start. When the latch, an
             unwritten `requested` record or shutdown is what stops the
             forward actions (BEH-BR-326), it MUST name the plugin of the
             action that was in flight or, if none was, of the one the host
             would have issued next, or of the last one when all had
             completed, with reason `AuditUnavailable` or `HostClosed`, so
             that `failed` is never empty (CCR-BR-035). Each `reason` MUST be
             the tagged error that a report would have for it, never a cause
             or a configuration value, so that both errors can be encoded
             with their schemas (CCR-BR-122).
```

```
REQUIREMENT: A `PartialApply` MUST be logged at error level naming the scope,
             the `correlationId` and every (id, realm) in `notUndone`, and
             MUST be published as a `reconcile-partial { realm, scope,
             correlationId, notUndone }` host event carrying (id, realm, action) triples
             only.
```

```
REQUIREMENT: After `PartialApply` the host MUST NOT re-run the undo or retry
             any action. The plugins in `notUndone` MUST stay as the call
             left them, for an operator to resolve with ordinary calls
             (ADR-BR-005).
```

The three outcomes are the ones an operator has to tell apart, and each is
a value, not a log line: "applied", "nothing changed in the end", and "this
is what is still different". `PartialApply` is the honest name for the last;
the alternative — reporting success or rollback while a plugin quietly kept
its new definition — is the silent half-applied state the option exists to
prevent.

**Settled here.** `ApplyRolledBack` and `PartialApply` are errors of the
call, not fields of the report: a caller that asked for all-or-nothing and
did not get "all" must handle it, and Effect's error channel makes that a
compile-time obligation for a caller that matches tags exhaustively.

## BEH-BR-325: Attribution, gate and records of an atomic apply and its undo

> **Invariant:** [INV-BR-022](../invariants.md#inv-br-022-one-requested-and-one-terminal-record-per-mutating-call), [INV-BR-027](../invariants.md#inv-br-027-a-refused-or-unauditable-mutation-changes-nothing), [INV-BR-048](../invariants.md#inv-br-048-an-atomic-apply-leaves-the-prior-plugin-set-or-reports-what-it-left)
> **See:** [ADR-BR-051](../decisions/051-atomic-bundle-apply.md), [ADR-BR-032](../decisions/032-operation-gate.md), [ADR-BR-030](../decisions/030-audit-sink-port.md)
> **Satisfies:** [URS-BR-051](../urs.md#urs-br-051-apply-a-reviewed-plugin-set-change-as-a-whole-or-not-at-all), [URS-BR-021](../urs.md#urs-br-021-know-who-changed-the-plugin-set-when-and-why), [URS-BR-024](../urs.md#urs-br-024-require-approval-before-a-regulated-change)
> **Risk:** [RSK-BR-014](../gxp/03-risk-assessment.md#rsk-br-014), [RSK-BR-004](../gxp/03-risk-assessment.md#rsk-br-004), [RSK-BR-059](../gxp/03-risk-assessment.md#rsk-br-059)
> **Regulatory:** supports 21 CFR 11.10(e), 11.10(f), 11.10(g); EU GMP Annex 11 §9, §10; ALCOA+ Attributable, Complete

```
parent   requested  op=reconcile  corr=C                                  (no target)
 fwd 1   requested  op=install    corr=C  cause=<parent requested>
         completed  op=install    corr=C  cause=<parent requested>
 fwd 2   rejected   op=replace    corr=C  cause=<parent requested>        (gate refused)
 undo 1  requested  op=remove     corr=C  cause=<parent requested>  undoes=<fwd 1 requested>
         completed  op=remove     corr=C  cause=<parent requested>  undoes=<fwd 1 requested>
parent   failed     op=reconcile  corr=C  children=3  error=ApplyRolledBack
```

```
REQUIREMENT: Every undo action MUST be attributed to the `reconcile` call's
             context — the same actor, reason and `correlationId` as the
             forward actions (18 — Reconciliation and Confluence,
             BEH-BR-158) — and MUST carry the same `onBehalfOf` as they do
             (28 — Plugin Principal and Mandatory Policy, BEH-BR-259).
```

```
REQUIREMENT: Every undo action MUST run steps 4–8 of BEH-BR-188 on its own:
             validation, configuration fingerprints (for an undo
             `reconfigure` with a value, or an undo `install` with an
             override), the gate — consulted once for that undo action, with
             `OperationRequest.undo: true` (25 — Operation Gate) — its own
             `requested` record, the transition and its own terminal record,
             or a single `rejected` record when the gate refuses it. An
             atomic apply MUST NOT skip the gate for an undo action and MUST
             NOT consult it once for the undo as a whole.
```

```
REQUIREMENT: With a sink wired, the records of an undo action MUST carry
             `causationId` set to the `recordId` of the parent `requested`
             record (23 — Audit Sink and Record, BEH-BR-201) and `undoes` set
             to the `recordId` of the `requested` record of the action it
             undoes. The parent terminal record MUST be `completed` when the
             call returns a report and `failed` with `ApplyRolledBack` or
             `PartialApply` otherwise; its `children` MUST count every forward
             and undo action that wrote a record of its own (refused at step
             4b or at the gate, or passed both; BEH-BR-201).
```

```
REQUIREMENT: An undo action whose plugin was changed (`ChangedSinceApply`,
             BEH-BR-323) before its request is recorded MUST write no
             record; it MUST appear in `PartialApply.notUndone` only. Found
             out later, its terminal record MUST be `failed`.
```

An undo is an operator change like any other — a plugin removed, a version
put back — so it carries the operator's name and reason, meets the gate and
leaves its pair of records. `undoes` lets a reviewer read the trail as a
story: these changes were made, this one was refused, and these were the
opposite operations that followed, each pointing at the change it reversed.

An approval gate that answers from a recorded approval needs to recognise
the undo actions. The atomic plan lists them per entry (`PlannedEntry.undo`,
BEH-BR-318), so an approver approves the way back with the way forward, and
the gate matches each undo request by its `correlationId`, target, operation
and `undo` flag. A gate that refuses or defers undo actions makes every
failed atomic apply end in `PartialApply`, and the documentation of the
option states this.

**Settled here.** (1) No new audit phase and no new operation: an undo is
recorded as the operation it is, with `undoes` as its only mark. The record
schema stays `schemaVersion: 1` on the pre-release ground BEH-BR-195 gives
(its Settled 4 and 5). (2) The gate is never bypassed for an undo, even
though the undo restores a state that was itself approved once: the gate is
the one place that authorises a host change now (BEH-BR-320), and a host that
let "undo" through ungated would give any caller who can make a forward
action fail an ungated way to reinstall a definition.

## BEH-BR-326: Atomic apply with leases, drain, PlanStale, the legality table, the latch, interruption and shutdown

> **Invariant:** [INV-BR-029](../invariants.md#inv-br-029-the-audit-degraded-latch-blocks-operator-mutations), [INV-BR-017](../invariants.md#inv-br-017-every-drain-is-bounded-unless-declared-forever), [INV-BR-048](../invariants.md#inv-br-048-an-atomic-apply-leaves-the-prior-plugin-set-or-reports-what-it-left)
> **See:** [ADR-BR-051](../decisions/051-atomic-bundle-apply.md), [ADR-BR-013](../decisions/013-total-operation-legality.md), [ADR-BR-015](../decisions/015-leases-one-primitive.md)
> **Satisfies:** [URS-BR-051](../urs.md#urs-br-051-apply-a-reviewed-plugin-set-change-as-a-whole-or-not-at-all)
> **Risk:** [RSK-BR-059](../gxp/03-risk-assessment.md#rsk-br-059), [RSK-BR-015](../gxp/03-risk-assessment.md#rsk-br-015), [RSK-BR-019](../gxp/03-risk-assessment.md#rsk-br-019)

```
REQUIREMENT: An atomic apply MUST add no operation, plugin state or cell to
             the legality table of 08 — Operation Legality. Each forward and
             undo action MUST meet the linearization point of its plugin and
             the cell for that plugin's state, as the direct call does.
```

```
REQUIREMENT: Every forward and undo action that stops a plugin MUST use the
             `drain` and `onDrainTimeout` of the call (18 — Reconciliation
             and Confluence, BEH-BR-155), whatever `prune` is; `plan` and
             `expect` carry and compare them (BEH-BR-319). A forward action
             that fails with `DrainTimeout` does not complete, and the undo
             MUST run for the completed actions. Under "abort", the
             default, its own stop is undone (08 — Operation Legality,
             BEH-BR-074): nothing of it is left, and the outcome depends on
             the undo alone. Under "park" its stop stays parked with its
             intent, and the outcome MUST be `PartialApply` listing the
             parked action in `notUndone` with reason `DrainTimeout`,
             because its intent can still be resumed by a later call (08,
             BEH-BR-080). The same holds for a stop that parks under
             "abort" because it cannot be undone (BEH-BR-074), and for a
             forward action that fails with `CleanupError`, which leaves the
             plugin `failed` (CCR-BR-122), or gone with
             `pruneAcknowledgeLeaks` (CCR-BR-217). An undo action that fails with `DrainTimeout`
             leaves its forward action applied and MUST be listed in
             `notUndone` with that reason, parked or not (CCR-BR-109,
             CCR-BR-110).
```

```
REQUIREMENT: `PlanStale` MUST be decided before any action, as BEH-BR-319
             states; a stale atomic plan MUST apply nothing and MUST need no
             undo. Undo actions MUST NOT be compared with the plan's entries;
             they are derived from the forward actions that completed.
```

```
REQUIREMENT: When an entry action's `requested` record cannot be written,
             or the audit-degraded latch becomes set during an atomic apply,
             the host MUST issue no further forward action and no undo
             action — an undo is an operator mutation the latch blocks
             (INV-BR-029), and its records could not be written — and the
             call MUST fail with `PartialApply`, listing every completed
             action not yet undone in `notUndone` with reason
             `AuditUnavailable` (the latch can be set during the undo); when no
             forward action had completed, it MUST fail with
             `ApplyRolledBack` instead, as BEH-BR-324 states.
```

```
REQUIREMENT: An interruption of the caller after the intent MUST end only
             the caller's wait, as 18 — Reconciliation and Confluence,
             BEH-BR-156 states: the remaining forward actions, the undo and
             the parent terminal record MUST still be issued and written.
```

```
REQUIREMENT: When host shutdown begins during an atomic apply, the host
             MUST issue no further forward or undo action, and the call MUST
             fail with `PartialApply`, listing every completed action not yet
             undone in `notUndone` with reason `HostClosed`; when no forward
             action had completed, it MUST fail with `ApplyRolledBack`
             instead, as BEH-BR-324 states.
```

```
REQUIREMENT: The serialization of `reconcile` calls (BEH-BR-156) MUST cover
             the undo: the next `reconcile`'s intent MUST NOT be recorded
             before the undo of an atomic apply has ended.
```

Leases are the reason an atomic apply cannot promise more than it does: a
consumer holding a lease on a freshly installed provider keeps it alive
until the drain bound, and a removal that cannot drain is a removal that has
not happened. Rather than invent a forced path for undo, the apply uses the
drain options the caller already chose for its stops, and reports what did
not drain. The latch and shutdown cases follow the same rule: when the host
cannot record or can no longer act, it stops and says exactly where.

**Settled here.** (1) A forward action left parked makes the apply partial even
when every completed action was undone, because a parked intent is a change
that a later, unrelated call can still complete. (2) Shutdown does not try to
finish the undo: every plugin is about to be stopped, and on the next start the
application's own list decides what runs.

---

## BEH-BR-327: A plan entry and its gate request say whether an apply can take the operation back

> **Invariant:** [INV-BR-048](../invariants.md#inv-br-048-an-atomic-apply-leaves-the-prior-plugin-set-or-reports-what-it-left)
> **See:** [ADR-BR-051](../decisions/051-atomic-bundle-apply.md), [ADR-GX-012](../../gxp/decisions/012-binding-contents.md)
> **Satisfies:** [URS-BR-051](../urs.md#urs-br-051-apply-a-reviewed-plugin-set-change-as-a-whole-or-not-at-all)
> **Risk:** [RSK-BR-059](../gxp/03-risk-assessment.md#rsk-br-059)

```ts
// illustrative — not type-checked
type Reversibility = "reversible" | "compensable" | "irreversible"
interface PlannedEntry { /* … */ readonly reversibility: Reversibility }    // BEH-BR-318
interface OperationRequest { /* … */ readonly reversibility?: Reversibility }  // 25 — Operation Gate
```

```
REQUIREMENT: Every `PlannedEntry` MUST carry `reversibility`. Core MUST
             set it to "irreversible" for an entry that removes, disables or
             replaces a plugin whose activation holds a resource acquired
             with `irreversible: true` (13, BEH-BR-119), and to
             "reversible" for every other entry, whose undo is the one
             ADR-BR-051 and BEH-BR-323 define. Core MUST NOT set
             "compensable": that class is a companion's, for an operation it
             has planned a compensation for (command BEH-CM-050), and a
             companion that gates such an operation sets it on its own
             request.
```

```
REQUIREMENT: The `OperationRequest` of a `remove` or `replace` of a plugin
             holding such a resource MUST carry `reversibility:
             "irreversible"`; a request of core's for any other operation
             MUST NOT carry the field. A companion that binds approvals
             over the request binds the field when present (gxp BEH-GX-065),
             so an approver sees, and a ticket covers, the class. The
             `reversibility` of an entry MUST take part in `expect`'s
             comparison of entries (BEH-BR-319).
```

The class tells an approver reading a plan which entries an atomic apply cannot
undo. Core knows only what it can see: a resource a plugin acquired through
`Plugin.Runtime.acquire` as irreversible. A key shred, a sent message or a consumed
ticket belongs to its companion's own operation, which sets the class on its own
request; core does not turn them into plan entries.

## BEH-BR-328: An atomic apply runs what it cannot take back last

> **Invariant:** [INV-BR-048](../invariants.md#inv-br-048-an-atomic-apply-leaves-the-prior-plugin-set-or-reports-what-it-left)
> **See:** [ADR-BR-051](../decisions/051-atomic-bundle-apply.md), [ADR-BR-023](../decisions/023-desired-state-reconcile.md)
> **Satisfies:** [URS-BR-051](../urs.md#urs-br-051-apply-a-reviewed-plugin-set-change-as-a-whole-or-not-at-all)
> **Risk:** [RSK-BR-059](../gxp/03-risk-assessment.md#rsk-br-059)

```
REQUIREMENT: The order of BEH-BR-156 (removals dependents first, then
             changes providers first) MUST stay the order of every apply and
             of `Host.plan`, with one tie-break: among steps that order
             leaves free, an entry whose `reversibility` is "irreversible"
             MUST come after every entry that is not.
```

```
REQUIREMENT: In an atomic apply, a removal whose entry is irreversible MUST
             run after every change of the apply, unless a change replaces or
             reconfigures a provider of the removed plugin, or is to take the
             place that it or a child of it has as a provider, or a removal
             that stays in the removal phase is a provider of it, in which
             case BEH-BR-156 decides. When an entry could not come while such
             a plugin is still there for any other reason, as with a cycle
             through it, BEH-BR-156 decides about all of them (CCR-BR-215).
             Before an irreversible entry runs, the apply
             MUST have observed the first outcome of every
             forward action completed so far (BEH-BR-322), so an activation
             that fails stops the apply before the irreversible step.
             An irreversible step that never ran is not in the apply's
             `notUndone`.
```

```
REQUIREMENT: That wait is the one of BEH-BR-322, with its `timeout`, and a
             plugin that does not stand then MUST have everything taken back
             as it does at the end. It MUST NOT look at a plugin that a
             later step still changes. While a later step still brings
             something, a plugin that waits for another MUST NOT count: what
             it lacks may be what comes (CCR-BR-215).
```

```
REQUIREMENT: A plugin that holds such a resource also lets it go when a
             change of its provider restarts it. `stops` of that entry names
             it (BEH-BR-318); the order of this behaviour MUST NOT be taken
             as a protection from that (CCR-BR-215).
```

The rule is the output-commit ordering: an effect that crosses the system
boundary is withheld until what can still fail has not failed. It does not make
an irreversible entry safe, and a plan where a dependency forces it early still
says so by its class.

## Acceptance checks

These checks extend BEH-BR-184 (21 — Testing Host); their scenarios are
allocated in [traceability.md](../traceability.md) §5. Each will be a tagged
scenario once code exists; none has run.

| Scenario | Check | Behaviours |
| --- | --- | --- |
| REQ-BR-081 | `Gate.run` calls `decide` once with only "gate"-flow annotations, maps defects, timeouts and malformed drafts to `Refuse`, returns the draft and its `draftId` unchanged, and ends without a decision on caller interruption; `Gate.all` consults in order, the first refusal wins, a deferral yields to a later refusal; `Draft.check` reports every mismatch and nothing else | BEH-BR-313, BEH-BR-314, BEH-BR-316, BEH-BR-321 |
| REQ-BR-082 | `OperationGate.fromGate`: `Defer` reaches the host as `OperationRejected` with the defer reason and one `rejected` record; with and without the adapter, every host scenario of 25 — Operation Gate produces identical records | BEH-BR-315 |
| REQ-BR-083 | `Host.plan` equals the diff `reconcile` then applies, including the decoded `configChange.paths` of a `reconfigure` entry, writes no record, consults no gate or fingerprinter, emits no event and carries no value; `reconcile` with `expect` fails `PlanStale` with no record when stale at the call (including a changed incoming version, digest or consent diff), with a parent `failed` record when stale at the intent, with host-level mismatches carrying no `id` or `realm`, compares `realm`, `scope`, `prune`, `drain`, `onDrainTimeout` and `cold` (an absent option as its default), and otherwise gates every entry | BEH-BR-317, BEH-BR-318, BEH-BR-319, BEH-BR-320 |
| REQ-BR-099 | With `onFailure: "undo"`: actions in dependency order; the first refused or failed forward action stops the apply; completed actions are undone in reverse with the opposite operations, each attributed to the call, gated with `undo: true` and recorded with `undoes`; the call fails `ApplyRolledBack`; a validation-stage rejection applies nothing; a listed plugin that does not start begins the undo, and one that had failed before does not; the plan lists `undo` and `onFailure: "undo"`, and `expect` compares `onFailure: "undo"`; a multi-action entry is undone in full, each check against what the action undone had left; an undone `replace` gets its previous override back; undo removals use the call's `drain` and `onDrainTimeout` whatever `prune` is, and a forward action undone at its limit parks nothing; a refused digest in the diff applies nothing and one refused at step 4b stops the apply | BEH-BR-317, BEH-BR-318, BEH-BR-319, BEH-BR-322, BEH-BR-323, BEH-BR-324, BEH-BR-325, BEH-BR-326 |
| REQ-BR-100 | An undo refused by the gate, failing, or skipped by `ChangedSinceApply` yields `PartialApply` with every action left applied and a `reconcile-partial` event; a forward stop left parked (`onDrainTimeout: "park"`) yields `PartialApply`; a latch set mid-apply and shutdown each yield `PartialApply` with no further action once a forward action has completed, and `ApplyRolledBack` (`failed` naming the next forward action) before; caller interruption after the intent still completes the undo and the parent record; an undo `replace` hands off state as any replace; the next reconcile waits for the undo | BEH-BR-323, BEH-BR-324, BEH-BR-326, BEH-BR-353 |

---

_Previous: [31 — Selecting an Implementation](./31-hook-points.md)_ · _Next: [33 — Realm Families](./33-realm-families.md)_
