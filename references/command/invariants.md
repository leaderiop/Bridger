# Runtime Invariants

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-CM-INV                                               |
> | Revision       | 0.8                                                          |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.8 (2026-12-30): core withdrew hook points (CCR-CM-017)<br>0.7 (2026-12-27): INV-CM-010; INV-CM-009 holds within one generation (CCR-CM-013)<br>0.6 (2026-12-27): INV-CM-009 (CCR-CM-012)<br>0.5 (2026-11-22): every invariant carries a Check block (improvement report 07, R8)<br>0.4 (2026-11-08): INV-CM-003 covers replayed receipts; INV-CM-006 scoped to commands not declared `readOnly` (retitled); INV-CM-007 compares actor, input and digest, and voided receipts; INV-CM-008 admission phases (round-2 agent review A-01, A-02, A-04, A-05) (CCR-CM-003)<br>0.3 (2026-11-08): INV-CM-001 and INV-CM-003 follow the new step numbers and `expectDigest`; INV-CM-007 (completed receipts) and INV-CM-008 (batch admission) added (CCR-CM-003, round 2: recheck items 1, 5, 6)<br>0.2 (2026-11-08): INV-CM-006 added (taint floor) (CCR-CM-002)<br>0.1 (2026-11-08): Initial draft (CCR-CM-001)                 |

---

Properties of `@bridger/command` that hold for every execution. The shape is
that of the [core invariants](../core/invariants.md): statement, **Source**,
**Implication**, **Verification**, **Related**. Nothing below is implemented;
every Source and Verification is *(Planned)*, and no invariant here may be
cited as evidence until a test that checks it has run
([ADR-BR-035](../core/decisions/035-evidence-from-executed-tests.md)).

## INV-CM-001: The catalog runs a handler only through dispatch

A handler contributed to the catalog is run by the package only at step 7 of
`Commands.dispatch` (directly, as a task, or as an item of a batch), after the
gate (when wired) has allowed that dispatch, no rule has
refused it and the admission of step 6 has passed.

**Source**: `packages/command/src/Commands.ts` *(Planned)* — the only call
site of a stored handler; `packages/command/src/CommandCatalog.ts`
*(Planned)* — the registry is private and views map entries to descriptors.

**Implication**: holding the catalog gives a caller descriptors, not a way
around the gate. The guarantee is about the package: in-process code that
holds the handler function itself (its author) can call it; plugins are
trusted code and no isolation is claimed.

**Verification** *(Planned)*: a runtime walk of every exported value and of
the catalog's views asserting no function reachable from them calls a
handler; per-step failure tests (acceptance check 5); mutation testing of the
gate call.

**Related**: BEH-CM-003, BEH-CM-004, BEH-CM-009, BEH-CM-011; ADR-CM-001.

**Check**:

```yaml
predicate: none
scope: No evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises whether a handler runs only at step 7 of dispatch.
evidence: none
status: Planned
unchecked: No prototype file citing this id checks it, so every path of the claim is unchecked, including the task and batch routes and the refusal of a rule.
```
## INV-CM-002: A toolset's order depends only on its contents

`Toolset.tools` is ordered by command id; two toolsets with the same
descriptors for the same principal and selector are equal element by element
and have the same fingerprint.

**Source**: `packages/command/src/Toolsets.ts` *(Planned)* — a sort by id at
build time; the fingerprint over the ordered digests.

**Implication**: activation order, contribution timing and registry priority
never reorder what a model or an MCP client is shown; a restart that
re-creates the same catalog shows the same list.

**Verification** *(Planned)*: a property test over random contribution,
activation and priority orders on `TestHost` (acceptance check 11).

**Related**: BEH-CM-017, BEH-CM-018, BEH-CM-020; ADR-CM-003.

**Check**:

```yaml
predicate: none
scope: No evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises toolset ordering by command id.
evidence: none
status: Planned
unchecked: No prototype file citing this id checks it, so every path of the claim is unchecked, including equal fingerprints for equal contents and ordering across principals and selectors.
```
## INV-CM-003: A pinned tool never runs a different definition

A dispatch made with a pinned toolset or an `expectDigest`, or after a gate
decision, runs the handler only if the catalog entry's digest equals the
digest the caller was shown and the gate decided on; otherwise it fails with a
typed error and runs nothing. A keyed dispatch is answered from a receipt
only when the receipt's digest equals the dispatch digest
(`IdempotencyConflict` "definition-differs" otherwise, BEH-CM-041), so a
replay never returns an outcome of another definition.

**Source**: `packages/command/src/Commands.ts` *(Planned)* — digest checks at
step 1 and again inside the contribution hold at step 7.

**Implication**: a tool removed and re-contributed with a different
description in the middle of a turn, or between approval and execution, is
never executed under the old description or the old approval.

**Verification** *(Planned)*: scenario tests of the remove-and-re-contribute
race with held `TestHost` steps (acceptance checks 9 and 10).

**Related**: BEH-CM-005, BEH-CM-013, BEH-CM-019; ADR-CM-003.

**Check**:

```yaml
predicate: none
scope: No evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises digest pinning of a dispatched definition.
evidence: none
status: Planned
unchecked: No prototype file citing this id checks it, so every path of the claim is unchecked, including expectDigest, a changed definition after a gate decision and the receipt digest comparison (definition-differs).
```
## INV-CM-004: Projection and digest are deterministic

Projecting a command's schemas, and computing its descriptor digest, yields
the same canonical bytes in every process for the same definition.

**Source**: `packages/command/src/JsonSchema.ts` *(Planned)* — fixed generator
options, path-derived `$defs` names, RFC 8785 canonicalisation; SHA-256 of the
canonical form.

**Implication**: digests, fingerprints and list-changed decisions do not
change on restart; a generated SDK can compute the same digest.

**Verification** *(Planned)*: a test that projects a fixed set of schemas in
two processes and compares bytes (acceptance check 12); golden files.

**Related**: BEH-CM-001, BEH-CM-005, BEH-CM-025, BEH-CM-027; ADR-CM-004.

**Check**:

```yaml
predicate: none
scope: No evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises deterministic projection or descriptor digests.
evidence: none
status: Planned
unchecked: No prototype file citing this id checks it, so every path of the claim is unchecked, including byte equality across processes, which a single run could not show anyway.
```
## INV-CM-005: Toolset membership grants nothing

Every dispatch of a command that is in a toolset passes the same steps,
including the gate, as a dispatch of a command that is in none.

**Source**: `packages/command/src/Commands.ts` *(Planned)* — the toolset is
checked at step 1 only to refuse; it is not an input to the gate decision.

**Implication**: there is one decision point for what is allowed. A selector
that offers too much does not let anything run that the gate refuses.

**Verification** *(Planned)*: a test in which the gate refuses a toolset
member (acceptance check 11); static review that no code path reads toolset
membership after step 1.

**Related**: BEH-CM-011, BEH-CM-021, BEH-CM-022; ADR-CM-002.

**Check**:

```yaml
predicate: none
scope: No evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises whether toolset membership changes the dispatch path.
evidence: none
status: Planned
unchecked: No prototype file citing this id checks it, so every path of the claim is unchecked, including gate parity between listed and unlisted commands.
```
## INV-CM-006: A tainted dispatch not declared read-only never runs on an automatic allow

A dispatch whose resolved annotations carry a non-empty core
`Annotation.Taint` set, of a command whose descriptor does not declare
`readOnly` (or of any command when the catalog was built with
`taintFloor.readOnly: "floor"`), runs its handler only when an effective gate is wired,
that gate allowed the request, and the request carries an `ApprovalRef` bound
by dispatch to the same descriptor digest and the same `inputDigest`. Every
other path ends in `CommandDeferred` or `CommandRefused`.

**Source**: `packages/command/src/Commands.ts` *(Planned)* — the taint floor
at step 4, after the effective gate and the approval-binding checks of steps
1 and 2; `packages/command/src/CommandCatalog.ts` *(Planned)* — wrappers fixed
when the layer is built.

**Implication**: a session steered by untrusted text can propose a change but
cannot make one happen on an automatic decision, whatever gate (or none) the
application wired, and a nested dispatch inherits the taint (BEH-CM-003). The
guarantee is about the package's dispatch path: in-process code that holds a
handler function can still call it (INV-CM-001), and whether an approval is
genuine is the application gate's check. A declared read keeps the gate's
decision and its taint; the exemption is as sound as the author's
`readOnly` declaration, which is not enforced (BEH-CM-006).

**Verification** *(Planned)*: a property test over taint, gate decision,
approval and draft source (acceptance check 13); a nested-dispatch scenario
(acceptance check 3); mutation testing of the floor table.

**Related**: BEH-CM-003, BEH-CM-011, BEH-CM-016; ADR-CM-005.

**Check**:

```yaml
predicate: none
scope: No evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises the taint floor on dispatch.
evidence: none
status: Planned
unchecked: No prototype file citing this id checks it, so every path of the claim is unchecked, including the readOnly declaration (taken on trust, not enforced), the floor option and the ApprovalRef digest binding.
```
## INV-CM-007: A completed receipt never runs its handler again

A dispatch carrying an idempotency key for which the wired `CommandReceipts`
port answers `Completed` never reaches step 7: it returns the stored outcome
(or, for a task, its handle) when the actor, the input digest, the dispatch
digest and the mode match, and fails with `IdempotencyConflict` otherwise. A
key with no port wired never runs a handler. A receipt whose effect a batch
undid is voided, and then no longer counts as completed.

**Source**: `packages/command/src/Receipts.ts` *(Planned)* — the claim at
step 6, the completion of a success innermost in the handler wrappers and of
a failure after them, the release and the expiry of claims.

**Implication**: a client that retries a call whose answer it lost does not
cause a second run once the first run's receipt is recorded. The guarantee is
about recorded receipts only; whether a run whose claim was released had
effects is the handler's and the wrappers' concern, and exactly-once effects
are not claimed.

**Verification** *(Planned)*: scenario tests over `Fresh`, `Completed`,
`InFlight`, actor, input, digest and mode mismatches, expiry, `void`, and a
missing port (acceptance check 14).

**Related**: BEH-CM-041, BEH-CM-042; ADR-CM-006.

**Check**:

```yaml
predicate: none
scope: No evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises receipt replay for idempotency keys.
evidence: none
status: Planned
unchecked: No prototype file citing this id checks it, so every path of the claim is unchecked, including the actor, input, dispatch and mode matching, IdempotencyConflict, no port wired and voided receipts after a batch undo.
```
## INV-CM-008: No handler of a batch runs before every item is admitted

`Commands.batch` runs step 7 for no item until steps 1–6 have passed for
every item; a rejection or a deferral of any item ends the batch with no
handler run, and a batch that ends before step 7 holds no receipt claim and
no breaker probe slot (steps 5 and 6 run only after every item passed steps
1–4 without deferral).

**Source**: `packages/command/src/Batch.ts` *(Planned)* — admission loop
before the execution loop.

**Implication**: a batch whose last item the gate refuses or defers changes
nothing. After admission the batch is all-or-nothing only as far as an atomic
batch wrapper or the compensating commands undo what ran; that residual is
reported (`CommandBatchPartial`), never hidden.

**Verification** *(Planned)*: a property test over item outcomes at each
step, with a handler spy (acceptance check 16).

**Related**: BEH-CM-049, BEH-CM-050, BEH-CM-051; ADR-CM-007.

**Check**:

```yaml
predicate: none
scope: No evidence is cited, so no prototype file names it, which does not rule out an uncited test that exercises batch admission before any handler runs.
evidence: none
status: Planned
unchecked: No prototype file citing this id checks it, so every path of the claim is unchecked, including rejection or deferral of one item and release of receipt claims and probe slots; the residual after a partial batch is reported as CommandBatchPartial, which is also unchecked.
```

## INV-CM-009: A request is decided once, and only a recorded decision is told

For one request identifier the authority commits at most one effect. An
`Accepted`, `Refused` or `Held` answer is given only when the record holding it
is committed, an acceptance in the same transaction as its effect; accepted and
refused never change afterwards, at the authority or at the sender, until a
restore starts another generation (INV-CM-010).

**Source**: `packages/command/src/Requests.ts` *(Planned)*.

**Implication**: a lost answer, a repeated request, two approvers or a crash
between any two steps cannot produce a second order, nor tell an author of a
decision that does not exist. It holds as far as the store's transaction does,
for writes that join it, and while the record is kept (BEH-CM-059).

**Verification** *(Planned)*: seeded runs over a lossy channel and a fault at
each write (acceptance check 20).

**Related**: BEH-CM-058, BEH-CM-059, BEH-CM-060, BEH-CM-061; ADR-CM-008.

**Check**:

```yaml
predicate: none
scope: The cited requests.test.ts runs both sides over real SQLite files, with races, failed writes, an interruption, two approvers and eight seeded runs over a lossy channel, and compares both sides' answers with the orders written.
evidence:
  - prototypes/host-core/src/requests.ts
  - prototypes/host-core/test/requests.test.ts
status: Tested
unchecked: The dispatcher of command 02 is replaced by a small one with a gate and a handler; two authority processes on one store, a power cut, and a store other than SQLite are not run.
```

## INV-CM-010: A restore loses no decision a sender was told, in silence

After the authority's data is put back to a backup, every decision a sender was
told and still holds is, once that sender is heard, a record again: a refusal
as it was, an acceptance as a question to a person. No rule and no program
turns that acceptance into a refusal, and nothing runs its effect again before
a person asks for it.

**Source**: `packages/command/src/Requests.ts` *(Planned)*.

**Implication**: an order placed after the backup is not forgotten by the
company while the supplier delivers it, and is not placed a second time by
itself. It holds when the restore changes the generation, for senders that
return with their queue, and not for an acceptance no sender was told of
(BEH-CM-064).

**Verification** *(Planned)*: seeded runs with restores at random moments
(acceptance check 20).

**Related**: BEH-CM-058, BEH-CM-061, BEH-CM-064; INV-CM-009; ADR-CM-009.

**Check**:

```yaml
predicate: none
scope: The cited requests-restore.test.ts restores copies of the authority's SQLite file, once and repeatedly, in twelve seeded runs of three senders over a lossy channel, and compares what each author was told with the orders and their numbers.
evidence:
  - prototypes/host-core/src/requests.ts
  - prototypes/host-core/test/requests-restore.test.ts
status: Tested
unchecked: A sender whose own data is also restored and a restore procedure that forgets to change the generation are not run.
```
