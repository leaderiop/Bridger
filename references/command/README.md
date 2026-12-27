# Bridger Command — Companion Specification

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-CM-00                                                |
> | Revision       | 0.16                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Companion Specification — Master Index                       |
> | Change History | 0.16 (2026-12-27): CCR-CM-013 registered (dependencies on other actions; restore of the authority) (CCR-CM-013)<br>0.15 (2026-12-27): CCR-CM-012 registered (requests that wait for the authority) (CCR-CM-012)<br>0.14 (2026-11-11): CCR-CM-011 registered (round 9 findings of the specification audit of 2026-11-11, third pass: explicit caller services replace `receiptContext` and the wrapper's environment lookup) (CCR-CM-011)<br>0.13 (2026-11-11): CCR-CM-010 registered (round 7 findings of the specification audit of 2026-11-11: PL1, command side) (CCR-CM-010)<br>0.12 (2026-11-11): CCR-CM-009 registered (round 6 findings of the specification audit of 2026-11-11: CM1) (CCR-CM-009)<br>0.11 (2026-11-11): CCR-CM-008 registered (round 5 findings of the specification audit of 2026-11-11: A3) (CCR-CM-008)<br>0.10 (2026-11-10): CCR-CM-007 registered (round 4 findings of the specification audit of 2026-11-10: T3) (CCR-CM-007)<br>0.9 (2026-11-10): CCR-CM-006 registered (round 3 findings of the specification audit of 2026-11-10: H5, M12) (CCR-CM-006)<br>0.8 (2026-11-10): CCR-CM-005 registered (round 2 findings of the specification audit of 2026-11-09: H9); follow-ups added to its row (CCR-CM-005)<br>0.7 (2026-11-09): CCR-CM-004 registered (specification audit of 2026-11-09: C-10, M-04 and the ERP alignment items); file 06 lists BEH-CM-044; receipt-scope open question restated with the partition (CCR-CM-004)<br>0.6 (2026-11-08): CCR-CM-003 extended with the resolutions of the round-2 agent review (A-01–A-18, command side); BEH-CM-054 listed; item 7 recorded as partly closed; open questions on task resumption and receipt scope (CCR-CM-003)<br>0.5 (2026-11-08): CCR-CM-003 extended: executed and replayed dispatches offered as call-log kind "dispatch" (core CCR-BR-027, G66 closed); open question closed (CCR-CM-003)<br>Earlier revisions: [CHANGES.md](CHANGES.md#bridger-cm-00) |

---

**implementation: absent**

This is the specification of `@bridger/command`, a companion package of
[`@bridger/core`](../core/README.md). It gives a host a **command catalog**:
typed commands, described with Effect Schema, contributed to a registry by
plugins, dispatched through one path that consults the gate and the hook
points of core, and projected into **toolsets** — ordered, per-principal,
atomically published lists of commands with JSON Schema 2020-12 descriptions
that an agent loop, an MCP server or a UI can offer.

The package provides the catalog, not the rules. What a command means, which
commands a given product treats as regulated, who may run them and whether a
draft needs a second person are decided by the application, through the gate
it wires and the selectors it passes. Bridger carries the labels and enforces
only that every dispatch passes the gate.

## Status: prospective

Nothing described here is implemented. Every document is a `Draft`, every
decision is `Proposed`, and every source or test path is marked *Planned*.
The line `implementation: absent` above has the meaning it has in core
([ADR-BR-036](../core/decisions/036-prospective-specification.md)): while it
says `absent`, no document here may call itself Effective and no decision may
call itself Accepted.

**This specification is not evidence that the package behaves as described.**
A requirement becomes evidence only when a test that exercises it has run and
passed ([ADR-BR-035](../core/decisions/035-evidence-from-executed-tests.md)).

## The honest-claims rule

The rule of the core specification applies unchanged
([core README](../core/README.md#the-honest-claims-rule)). In particular this
package makes **no** claim that a toolset is an authorization: a command that
is offered can still be refused by the gate, and a command that is not offered
is not thereby unreachable to in-process code that holds its handler. Plugins
in one process are trusted code
([ADR-BR-019](../core/decisions/019-realms-are-resolution-namespaces.md));
nothing here is an isolation boundary.

## Reading order

| Step | Document | Purpose |
| ---- | -------- | ------- |
| 1 | [Overview](./overview.md) | Mission, package boundary, public API surface, worked example |
| 2 | [Behaviours](./behaviors/01-command-definition.md) | What the package must do, as `BEH-CM` requirements |
| 3 | [Invariants](./invariants.md) | Properties that hold for every execution |
| 4 | [Decisions](./decisions/001-commands-are-contributions.md) | Why, as `ADR-CM` records |
| 5 | [Acceptance checks](./behaviors/05-required-acceptance-checks.md) | Required tests and their `REQ-CM` scenarios |

Readers should know core files 16, 19, 20, 22 and 25 first, and the core
seams this package depends on (below).

## Contents

### Behaviours

| # | File | Identifiers |
| - | ---- | ----------- |
| 01 | [Command definition](./behaviors/01-command-definition.md) | BEH-CM-001–006 |
| 02 | [Dispatch](./behaviors/02-dispatch.md) | BEH-CM-009–016 |
| 03 | [Toolsets](./behaviors/03-toolsets.md) | BEH-CM-017–022 |
| 04 | [JSON Schema projection](./behaviors/04-json-schema-projection.md) | BEH-CM-025–030 |
| 05 | [Required acceptance checks](./behaviors/05-required-acceptance-checks.md) | BEH-CM-033 |
| 06 | [Receipts, wrappers and breakers](./behaviors/06-receipts-wrappers-and-breakers.md) | BEH-CM-041–044 |
| 07 | [Batches and long commands](./behaviors/07-batches-and-long-commands.md) | BEH-CM-049–054 |
| 08 | [Requests that wait for the authority](./behaviors/08-requests-that-wait.md) | BEH-CM-057–064 |

Each file owns a block of eight identifiers; unused numbers at the end of a
block are reserved, not gaps (core
[identifier scheme](../core/process/requirement-id-scheme.md) §3).

### Decisions

| ADR | Title |
| --- | ----- |
| [ADR-CM-001](./decisions/001-commands-are-contributions.md) | Commands are registry contributions, not a core primitive |
| [ADR-CM-002](./decisions/002-catalog-not-rules.md) | The catalog carries labels; the application owns the rules |
| [ADR-CM-003](./decisions/003-toolset-is-a-generation.md) | A toolset is a generation per principal, pinned per turn |
| [ADR-CM-004](./decisions/004-json-schema-from-encoded-side.md) | JSON Schema 2020-12 is projected from the encoded side |
| [ADR-CM-005](./decisions/005-taint-floor-in-dispatch.md) | The taint floor is part of dispatch, not an interception |
| [ADR-CM-006](./decisions/006-receipts-and-wrappers-are-fixed-in-the-catalog-layer.md) | Receipts, handler wrappers and breakers are fixed in the catalog layer |
| [ADR-CM-007](./decisions/007-batches-are-admitted-whole-and-undone-by-compensation.md) | A batch is admitted whole and undone by compensation |
| [ADR-CM-008](./decisions/008-requests-wait-for-one-authority.md) | A request waits until one authority decides it, once |
| [ADR-CM-009](./decisions/009-a-restored-authority-hears-its-senders.md) | A restored authority hears its senders before it decides anything new |

## Core seams this package needs

| Seam | Core file | Defined by |
| ---- | --------- | ---------- |
| `ContributionRegistry` | [19 — Contribution registry](../core/behaviors/19-contribution-registry.md) | existing |
| `Generation`, `GenerationView`, `changes` | [20 — Generation](../core/behaviors/20-generation.md) | existing; view and feed CCR-BR-022 |
| `Actor`, `OperationContext`, `CurrentCorrelation` (correlation of a dispatch, its hooks, handler and nested calls) | [22 — Attributable operations](../core/behaviors/22-attributable-operations.md) | existing; `CurrentCorrelation` CCR-BR-026 |
| `OperationGate` (as model) | [25 — Operation gate](../core/behaviors/25-operation-gate.md) | existing |
| `Contract.make`, versions | [26 — Versioned contracts](../core/behaviors/26-versioned-contracts.md) | CCR-BR-017 |
| `CurrentPlugin`, `onBehalfOf`, registry access rules (mandatory interceptions do not reach the gate, BEH-CM-011) | [28 — Plugin principal and mandatory policy](../core/behaviors/28-plugin-principal-and-mandatory-policy.md) | CCR-BR-018 |
| `CapabilityPolicy`, `CallLog`, `Host.offerCallEntry` (refusal entries; executed and replayed dispatches as kind "dispatch", BEH-CM-015) | [29 — Capability grants and call log](../core/behaviors/29-capability-grants-and-call-log.md) | CCR-BR-018; entry kinds and `offerCallEntry` CCR-BR-026 |
| Annotation bag on `OperationContext`; `CallerContext` for served calls | [30 — Operation context annotations](../core/behaviors/30-operation-context-annotations.md) | CCR-BR-018; `CallerContext` CCR-BR-022 |
| `HookPoint`: phases enrich → veto → advise, targets, `policy`, `settle`, per-contribution `onError`, `breakerScope` | [31 — Hook points](../core/behaviors/31-hook-points.md) | CCR-BR-019; phases, targets, policy CCR-BR-024; `settle` CCR-BR-026 |
| `HostLink` (hook dispatches from any fiber see declared vetoes) | [27 — Manifest and lazy activation](../core/behaviors/27-manifest-and-lazy-activation.md) | CCR-BR-024 |
| `Gate<Req>` with Allow / Refuse / Defer, drafts of several requests, `Draft.check` | [32 — Generic gate and plan](../core/behaviors/32-generic-gate-and-plan.md) | CCR-BR-019 |

Where a seam's final signature differs from what a behaviour here assumes,
the core file wins and the behaviour here is amended under change control.

## Open questions

- **A call-log kind for a command dispatch** — closed. Core added kind
  "dispatch" with `DispatchInfo` (BEH-BR-280, URS gap G66, closed by
  CCR-BR-027); executed and replayed dispatches are offered under it and
  refused ones as refusals (BEH-CM-015). The correlation question of revision
  0.3 is closed: core's `CurrentCorrelation` (URS gap G58, closed by
  CCR-BR-026) carries it into nested dispatches and host calls.
- **Declared commands of plugins not yet loaded.** Core lists declared
  contributions per registry (`Host.declaredContributions`, BEH-BR-250); a
  manifest entry carries no schema, so a declared command cannot appear in a
  toolset. Whether dispatch of a declared-only id should wake its plugin is
  open.
- **Resuming a command task after a restart.** Task records survive a
  restart when the application wires a persistent `CommandTaskStore`
  (BEH-CM-054); the work does not, and a task cut off by a restart is
  reported `failed` with `TaskLost`. Resumption (handler checkpoints, or a
  re-dispatch policy per command) is open; recheck item 7 is therefore only
  partly closed.
- **Receipt scope.** Receipts are scoped by (partition, command, key), the
  partition computed by the application from the request, and compared
  actor first (BEH-CM-041); whether to scope them by actor as well, removing
  the "key in use" signal at the cost of letting two actors run one key, is
  open.

## Identifier scheme

| Prefix | Meaning |
| ------ | ------- |
| `BEH-CM-NNN` | Functional behaviour requirement |
| `INV-CM-NNN` | Runtime invariant |
| `ADR-CM-NNN` | Architecture decision |
| `REQ-CM-NNN` | Acceptance scenario (planned) |
| `CCR-CM-NNN` | Change control record |

The rules of the core [identifier scheme](../core/process/requirement-id-scheme.md)
apply with the infix `CM`. Changes follow core
[change control](../core/process/change-control.md).

## Document history

| CCR | Date | Change |
| --- | ---- | ------ |
| CCR-CM-001 | 2026-11-08 | Initial draft of the `@bridger/command` companion specification (gap analysis of 2026-11-08, item 11; roadmap step B6): command definition, dispatch through the gate and hook points, toolsets per principal published as generations and pinned per turn, JSON Schema 2020-12 projection, deterministic order.<br>**Impact (PROC-03 §3).** (1) Identifiers: BEH-CM-001–005, 009–015, 017–022, 025–028 and 033; INV-CM-001–005; ADR-CM-001–004; REQ-CM-001–012 added; nothing withdrawn. (2) Risk: no core risk re-scored; new risks proposed to core (toolset taken for authorization; dispatch path bypassed by a held handler) in the integration notes. (3) GxP impact: yes, indirectly — dispatch reports to the core `CallLog` port and consults a gate, so a regulated user may rely on it for attribution of command executions once implemented and tested; no core audit record changes. (4) Revalidation: nothing released or qualified (implementation absent); none. (5) Compatibility: new package; no core public type changes beyond the seams named above, which are registered by their own core CCRs. |
| CCR-CM-002 | 2026-11-08 | Resolutions of the agent review of 2026-11-08 (findings R5-01, R5-02, R5-03, R5-04, R5-06, R5-07, R5-09, R5-14, R5-18, R5-22; command side of R5-05, R5-08, R5-10, R5-13), aligned with core CCR-BR-022: taint floor in dispatch (BEH-CM-016, ADR-CM-005, INV-CM-006) with application gate wrappers and a draft source, replacing reliance on mandatory interceptions; handlers run as served calls with `CallerContext.serve` (BEH-CM-003) and nested dispatches inherit the correlation id; `ApprovalRef.inputDigest` and `ApprovalMismatch`; `Toolsets.forPrincipal` returns a `GenerationView` whose `changes` feed followers read; supplied JSON Schema (BEH-CM-029); `title` and `externalAnnotations` on descriptors and digests; `Annotations` type; core `TestHost.scriptedGateOf` in the checks.<br>**Impact (PROC-03 §3).** (1) Identifiers: BEH-CM-016, BEH-CM-029, INV-CM-006, ADR-CM-005, REQ-CM-013 added; BEH-CM-001, 003, 005, 009–011, 014, 018, 019, 022 and 033 amended; nothing withdrawn. (2) Risk: closes the gap behind the proposed "taint bypass" risk for dispatch; no core score changed. (3) GxP impact: indirect — the floor withholds automatic approval for tainted requests; no audit record changes. (4) Revalidation: none (implementation absent). (5) Compatibility: `CommandCatalog.layer` options widened; `ApprovalRef` gains a required field; `forPrincipal` returns a narrower type (the view). |
| CCR-CM-003 | 2026-11-08 | Round 2: recheck items 1–5, 7, 8 and 10 and contradictions X5 and X6 (Bridger recheck of 2026-11-08, §5 command items, §8), aligned with core round 2 (CCR-BR-024–026). Closed: (1) idempotency key end to end — `DispatchOptions.idempotencyKey` to request, hooks, handler and call log, `CommandReceipts` port, `IdempotencyConflict` (BEH-CM-041); (2) hook roles and targeting — `before` enrich and veto in core's phase order, `after` advisory, targets by command id, tag and tag prefix, application `who` with four arguments, `policy`/`settle`, `HostLink` through `CommandCatalog.attach`, `CommandVetoed.cause` (BEH-CM-012; X5); (3) typed, digested metadata `permission`, `compensatedBy`, `costClass`, `readOnly`, `long`, id grammar with mixed case and `_`, tag grammar with `.` and `:` (BEH-CM-001, 005, 006); (4) `handlerWrappers` fixed at layer build, adapters over one dispatch (BEH-CM-042); (5) batch dispatch admitted whole, compensation undo, batch drafts approved all or none, `Draft.check` with `CommandDraftStale` (BEH-CM-049–051; X6); (7) long commands as tasks, `Commands.start`, `CommandTasks` with progress, await and cancel (BEH-CM-052, 053); (8) untrusted output paths and `Command.envelope` with a size cap (BEH-CM-030); (10) breaker per command or provider, `CommandBreakerOpen` (BEH-CM-043). Also: core `CurrentCorrelation` replaces `DispatchCorrelation`; `expectDigest` (MCP item 6); refusals offered with `Host.offerCallEntry`.<br>**Impact (PROC-03 §3).** (1) Identifiers: BEH-CM-006, 030, 041–043, 049–053; INV-CM-007, 008; ADR-CM-006, 007; REQ-CM-014–018 added; BEH-CM-001, 003–005, 009–016, 028, 033 and INV-CM-001, 003 amended; `DispatchCorrelation` withdrawn. (2) Risk: no core score changed; proposed residual for the core register (a batch without an atomic wrapper or compensations can end partial; replayed outcomes depend on the application's receipt store) in the integration notes. (3) GxP impact: indirect — dispatch refusals now reach the core `CallLog` as offered entries, and the idempotency key reaches core call-log entries as an annotation; no audit record changes; executed dispatches await a core entry kind. Extended after integration: core added kind "dispatch" (`DispatchInfo`, CCR-BR-027, gap G66 closed), and BEH-CM-015 offers executed and replayed dispatches under it; the open question is closed. Extended by the round-2 agent review (findings A-01–A-05, A-08–A-16, command side): batch admission in three phases so no claim or probe slot outlives a refused, vetoed or deferred batch (A-01); `CommandReceipts.void` for undone items, replayed items never compensated (A-02); planned compensations bound by digest in the batch draft and approval, derived `ApprovalRef` for the undo of an approved batch, no floor drafts for batch items or compensations (A-03, A-11); receipts carry the digest (`definition-differs`, A-04) and a task id (`mode-differs`, a repeated task returns its handle, A-09), compared actor first (A-14); a typed failure completed outside the wrappers, release on any end other than the completed outcome, claim expiry with `receiptGrace` (A-10); one flow list for the key, no inherited key in nested dispatches (A-13); taint floor exempts commands declared `readOnly`, `taintFloor.readOnly: "floor"` removes the exemption (A-05; ADR-CM-005 amended); `long` items refused in a batch, string dispatch typed `unknown` and told apart by the descriptor (A-09, A-16); a step-7 end without a handler call offered as "refusal" (A-12); batch wording corrected (A-15); BEH-CM-054 `CommandTaskStore`, in memory by default, lost tasks reported (A-08). Item 7 is partly closed: task records can survive a restart, task work cannot (open question). Identifiers added: BEH-CM-054; amended: BEH-CM-006, 009, 011, 015, 016, 033, 041, 043, 049–052, INV-CM-003, 006 (retitled), 007, 008, ADR-CM-005–007. Risk: a command wrongly declared `readOnly` reaches its effect from a tainted session on an automatic decision — proposed for the core register (integration notes). Compatibility: Draft-level — `ReceiptState` and `ReceiptClaim` fields, `CommandReceipts.void`, `IdempotencyConflict` reasons, `CommandBatchRolledBack.undone.by` gains "read-only", string `dispatch` returns `unknown`. (4) Revalidation: none (implementation absent). (5) Compatibility: Draft-level breaking changes — `CommandVetoed` fields, `CommandHooks` roles and options, dispatch step numbering (6 admission, 7 run), descriptor gains required `readOnly`, `long`, `untrustedOutput`, `HandlerContext` gains required fields; new errors `IdempotencyConflict`, `CommandBreakerOpen`, `CommandWrapperFailed`, `CommandDraftStale`, `CommandBatchRejected`, `CommandBatchRolledBack`, `CommandBatchPartial`, `CommandTaskNotFound`, `CommandTaskAwaitTimeout`. |
| CCR-CM-004 | 2026-11-09 | Specification audit of 2026-11-09, findings C-10 (command side) and M-04, and three items raised while aligning the ERP storage document with BEH-CM-041. This is an agent review, not the independent review of PROC-03 §5. C-10: a per-command budget had no place in dispatch while the entitlement companion assigned it to this package; new BEH-CM-044 adds admission policies fixed in the catalog layer (`CommandCatalogOptions.admissions`), consulted at step 6 after the receipt claim and the breaker, refusing with `CommandRefused` (for example "budget-exhausted"; "admission-unavailable" when a policy fails) and settled exactly once after step 7, outside the handler wrappers, with the call-log outcome mapping or `NotRun`; refusals release the claim, return the probe slot and are never counted by a breaker; batches and tasks settle as BEH-CM-049, 050 and 052 state; the package still reads neither `costClass` nor `permission`. M-04: every `CommandReceipts` call receives `services` — the dispatching fiber's keys listed in `receiptContext`, and for a `Success` the wrapper chain's services — so a transaction reaches the port explicitly, never through fiber-local state; a dispatch from a durable-bus subscription handler joins the inbox's `StoreTransaction` with a key derived from `${subscription}:${eventId}`. ERP alignment: (1) the receipt scope gains a `partition` computed by `receiptPartition` from the request; (2) typed errors a retry may overturn are listed in the new command field `retryable` (descriptor and digest) and are released, never stored; the stored/released classification is stated; (3) the restore-epoch question is answered in the sequence companion (CCR-SQ-003). **Impact (PROC-03 §3).** (1) Identifiers: BEH-CM-044 and REQ-CM-019 added; BEH-CM-001, 004, 005, 006, 009, 011 (options `receiptPartition`, `receiptContext`, `admissions`), 033 (checks 14, 18 and 19), 041, 043, 049, 050, 052 and ADR-CM-006 amended; none withdrawn; BEH-CM-045–048 stay reserved. (2) Risk: closes the contradiction between the entitlement and command companions on budgets, and the case where a rolled-back inbox delivery left an `InFlight` receipt that refused its own retry; no core score changed. (3) GxP impact: indirect — a refused admission is offered to the core call log as a boundary refusal like any other; no audit record, gate decision or core type changes; no completeness or exactly-once claim is made. (4) Revalidation: none (implementation absent). (5) Compatibility: draft-to-draft; the `CommandReceipts` signatures gain a `services` argument and tickets a `partition`; `CommandCatalogOptions` gains `admissions`, `receiptPartition`, `receiptContext`; `CommandSpec` and `CommandDescriptor` gain `retryable`, digested only when non-empty, so existing digests are unchanged. |
| CCR-CM-005 | 2026-11-10 | Round 2 findings of the specification audit of 2026-11-09, command side. This is an agent review, not the independent review of PROC-03 §5. **Finding resolved.** H9 (dispatch call-log entries lost the caller's actor and annotations): core completes an offered entry's actor, correlation and "callLog" annotations from the calling fiber (core BEH-BR-280), and hooks read the calling fiber's annotations (core BEH-BR-306), but only the gate (step 4) and the handler (step 7) ran inside `CallerContext.serve`; a caller that gave its actor and taint only in `options.context` — the MCP server, the agent's `ToolRunner` — had its refusal and dispatch entries logged unattributed and untainted. Steps 4–8 now run inside `CallerContext.serve` with the resolved actor, annotations and correlation, replacing the narrower `CurrentCorrelation.with` rule (BEH-CM-010, BEH-CM-015); check 6 compares the logged actor and annotations, and the hooks' annotations, with `options.context`.<br>**Impact (PROC-03 §3).** (1) Identifiers: BEH-CM-010, BEH-CM-015 and BEH-CM-033 (check 6) amended; none added or withdrawn. (2) Risk: closes a path by which agent and MCP dispatches reached the call log unattributed and without taint, which bears on RSK-BR-014 (gate and approval controls fed by annotations); no score changed. (3) GxP impact: yes, indirectly — attribution of call-log entries for command executions; no audit record, gate decision or core type changes. (4) Revalidation: none (implementation absent); REQ-CM-006 covers the change. (5) Compatibility: no type change; behaviour change only for callers whose fiber context differed from `options.context`, whose entries and hooks now see the supplied context. **Follow-ups.** `DispatchRunError`, the error of a handler wrapper's `run`, was used and never defined; it is now `CommandOutputInvalid | CommandWrapperFailed` (the output encoding, and an inner wrapper's failure or the receipt completion of a `Success`), since a handler's typed error is a `Failure` outcome and the lease and dispatch timeout enclose the wrapper chain (06, BEH-CM-042; 02, step 7); no behaviour changed. |
| CCR-CM-006 | 2026-11-10 | Round 3 findings of the specification audit of 2026-11-10 (SPEC-AUDIT-03), command side. This is an agent review, not the independent review of PROC-03 §5. **Findings resolved.** H5 (wrappers and admissions had to run with "no plugin principal", which the package cannot arrange: core does not export the principal reference for providing): they run under the dispatching fiber's plugin principal, unchanged — none for application code, the dispatching plugin's otherwise — and the package sets, clears and imitates none; a host call a wrapper makes is recorded `onBehalfOf` and decided by the `AccessPolicy` for that plugin, stated plainly; no core seam added, since an API that drops a principal would let plugin code step out of its mandatory policy (BEH-CM-042, BEH-CM-044). M12 ("never a different handler under the same id" was false: `owner` is not in the digest): narrowed to "never a different definition" (INV-CM-003), with the identical-descriptor case stated (BEH-CM-019 prose). Checks 15 and 19 amended.<br>**Impact (PROC-03 §3).** (1) Identifiers: BEH-CM-042, BEH-CM-044, BEH-CM-019 (prose) and the checks of 05 (15, 19) amended; none added or withdrawn. (2) Risk: removes a claim the design did not deliver; no score changed. (3) GxP impact: yes — the `onBehalfOf` of host calls made by wrappers and admissions is the dispatching plugin's, as recorded; no record schema changes. (4) Revalidation: none (implementation absent); REQ-CM-015 and REQ-CM-019 cover the change. (5) Compatibility: no type change. |
| CCR-CM-007 | 2026-11-10 | Round 4 findings of the specification audit of 2026-11-10 (SPEC-AUDIT-04), command side. This is an agent review, not the independent review of PROC-03 §5. **Finding resolved.** T3 (a long command's steps run in a fiber forked into the catalog scope, which may outlive the dispatcher's activation, but wrappers were said to run "in the dispatching fiber"): the task's fiber carries the dispatching fiber's plugin principal unchanged (none for application code); the task is not tied to that activation and keeps running when it ends, a mutating host call, access decision or `asSelf` under the retired principal dies with `PrincipalRetired` (core BEH-BR-257), and the task then ends `failed` with error tag "PrincipalRetired" after its finalizers and admission settlements; wrappers of a task run in the task's fiber under that principal (BEH-CM-052, BEH-CM-042). Check 17 amended.<br>**Impact (PROC-03 §3).** (1) Identifiers: BEH-CM-042, BEH-CM-052 and check 17 of 05 amended; none added or withdrawn. (2) Risk: states an outcome that was undefined; no score changed. (3) GxP impact: no record schema changes; host calls of a task stay recorded `onBehalfOf` the dispatching plugin. (4) Revalidation: none (implementation absent); REQ-CM-017 covers the change. (5) Compatibility: no type change. |
| CCR-CM-008 | 2026-11-11 | Round 5 findings of the specification audit of 2026-11-11 (SPEC-AUDIT-05), command side. This is an agent review, not the independent review of PROC-03 §5. **Finding resolved.** A3 (BEH-CM-052 said the handler's host calls die with `PrincipalRetired` after the dispatcher's activation ends, but BEH-CM-003 keeps the handler under the contributor's principal): only a wrapper's or an admission settlement's mutating host call, access decision or `asSelf` under the retired dispatcher's principal dies, and the task then ends `failed` "PrincipalRetired" unless the wrapper recovers; the handler is not affected (BEH-CM-052). Check 17 amended. BEH-CM-042's history line did not repeat the claim and is unchanged.<br>**Impact (PROC-03 §3).** (1) Identifiers: BEH-CM-052 and check 17 of 05 amended; none added or withdrawn. (2) Risk: removes a contradiction; no score changed. (3) GxP impact: none; no record schema changes. (4) Revalidation: none (implementation absent); REQ-CM-017 covers the change. (5) Compatibility: no type change. |
| CCR-CM-009 | 2026-11-11 | Round 6 findings of the specification audit of 2026-11-11 (SPEC-AUDIT-06), command side. This is an agent review, not the independent review of PROC-03 §5. **Finding resolved.** CM1 (BEH-CM-052 and check 17 ended a long command's task `failed` when an admission's settlement died with `PrincipalRetired`, but BEH-CM-044 logs a settlement's death and never changes the outcome): only a wrapper's mutating host call, access decision or `asSelf` under the retired dispatcher's principal ends the task `failed` "PrincipalRetired"; a settlement that dies so is logged and changes no outcome (BEH-CM-052, BEH-CM-044). Check 17 amended.<br>**Impact (PROC-03 §3).** (1) Identifiers: BEH-CM-052 and check 17 of 05 amended; none added or withdrawn. (2) Risk: removes a contradiction; no score changed. (3) GxP impact: none; no record schema changes. (4) Revalidation: none (implementation absent); REQ-CM-017 covers the change. (5) Compatibility: no type change. |
| CCR-CM-010 | 2026-11-11 | Round 7 findings of the specification audit of 2026-11-11 (SPEC-AUDIT-07), command side. This is an agent review, not the independent review of PROC-03 §5. **Finding resolved.** PL1 (command side: the tasks a closing catalog layer cancels are published `by: Actor.system`, which core reserved for host-originated records): kept, and cited to core BEH-BR-185, which now permits a companion to attribute to `Actor.system` an end the host caused (core CCR-BR-039) (BEH-CM-052).<br>**Impact (PROC-03 §3).** (1) Identifiers: BEH-CM-052 amended (citation only); none added or withdrawn. (2) Risk: none; no score changed. (3) GxP impact: none; no record schema changes. (4) Revalidation: none (implementation absent). (5) Compatibility: no change. |
| CCR-CM-011 | 2026-11-11 | Round 9 findings of the specification audit of 2026-11-11 (SPEC-AUDIT-09), third pass, command side: a dispatch joins the caller's transaction only when the call says so. This is an agent review, not the independent review of PROC-03 §5. **Findings resolved.** The receipt port received the dispatching fiber's keys listed in the catalog option `receiptContext`, and the documented transaction wrapper looked for a `StoreTransaction` in the dispatching fiber (`Effect.serviceOption`) and joined it when found, so whether a dispatch joined a transaction was decided by what happened to be in the environment — a handler's nested dispatch, for one, joined the handler's transaction without saying so (the pattern this round removed from the delivery and keyring companions). `receiptContext` is withdrawn; `DispatchOptions.services` carries the caller services of one dispatch — never read from the dispatching fiber, never inherited by a nested dispatch, never part of the request, the digest or the receipt comparisons (02, BEH-CM-009; 06, BEH-CM-041). The port receives them for the claim, a release, a `void` and a `Failure`'s completion, and with the wrapper chain's services added over them for a `Success`'s; a task's fiber keeps the existing rule (only the wrapper chain's services, the caller services reaching the claim only). Each handler wrapper receives, as an argument of `wrap`, the services in force at its position (the caller services with the outer wrappers' services added over them; empty caller services in a task's fiber), and the documented transaction wrapper joins a transaction only when it finds one there and opens its own otherwise (BEH-CM-042). A subscription handler dispatches with `{ services: Context.make(StoreTransaction, tx) }`; the idempotency key rule and the rolled-back-delivery outcome are unchanged. Batches follow the same rule: `BatchOptions.services`, batch wrappers receive the services in force and pass services to `run`, which become the items' caller services inside the batch wrappers, so an atomic wrapper's transaction reaches the items as an argument; a compensation is dispatched with the batch's caller services; a task's steps 7 and 8 run with none (07, BEH-CM-049, BEH-CM-050, BEH-CM-052). Settled (9) and (10) of BEH-CM-041 walk the subscription-handler, HTTP/agent/job, task, nested and repeat cases through. ADR-CM-006 records `receiptContext` as a rejected alternative; checks 14 and 15 amended. The ERP storage document follows (docs/ERP-STORAGE.md §3.1 and §10, docs/ERP-SPEC.md §4).<br>**Impact (PROC-03 §3).** (1) Identifiers: BEH-CM-009 (`DispatchOptions.services`), BEH-CM-011 (option `receiptContext` withdrawn), BEH-CM-041, BEH-CM-042, BEH-CM-049, BEH-CM-050, BEH-CM-052, ADR-CM-006 and checks 14 and 15 of 05 amended; none added or withdrawn. (2) Risk: removes a path by which a receipt and a handler joined a transaction the caller did not name; no score changed. (3) GxP impact: none; no record schema, gate decision or audit record changes; the receipt and the domain write stay atomic only when the port writes through the transaction it is handed. (4) Revalidation: none (implementation absent); REQ-CM-014, REQ-CM-015 and REQ-CM-016 cover the change. (5) Compatibility: draft to draft — `CommandCatalogOptions.receiptContext` removed, `DispatchOptions` and `BatchOptions` gain `services`, `CommandHandlerWrapper.wrap` gains a `services` argument, `CommandBatchWrapper.wrap` gains one and its `run` takes services; a caller that relied on the fiber's transaction passes it in `services`. |
| CCR-CM-012 | 2026-12-27 | An action that commits the company can be asked for without a network and is decided once by one authority. **Added:** file 08 (BEH-CM-057–063), ADR-CM-008, INV-CM-009, check 20 (REQ-CM-020), the optional `request` field of a command. **Impact:** files 05 and 07 (link), invariants, overview. No existing requirement changes: a dispatch, its gate and its receipts behave as before. **Errors:** none added; answers are values. **GxP impact:** no (no audit record, gate or identifier source changes). **Revalidation:** none for existing scenarios. **Compatibility:** additive. Prototype: `src/requests.ts`, `test/requests.test.ts` (25 tests), with a small dispatcher in place of file 02's; evidence for no requirement. |
| CCR-CM-013 | 2026-12-27 | Two gaps found while applying file 08 to an ERP: a request could depend only on other requests, and an authority restored from a backup lost accepted requests in silence. **Added:** BEH-CM-064, ADR-CM-009, INV-CM-010; `prior` on both sides and `generation` (BEH-CM-058, 059, 063); `RequestMessage`; `Held.restored`; `by` in `reconsider` (BEH-CM-061). **Changed:** accepted and refused are final within one generation (BEH-CM-058, INV-CM-009). **Impact:** files 05 and 08, invariants, overview. **Errors:** none added; new `Later` reasons "generation-changed", "restoring", "needs-a-person". **GxP impact:** no (no audit record, gate or identifier source changes). **Revalidation:** none; check 20 is not run yet. **Compatibility:** a message needs a generation, which breaks senders and authorities of CCR-CM-012, never released. Prototype: `src/requests.ts`, `test/requests-restore.test.ts`; evidence for no requirement. |
