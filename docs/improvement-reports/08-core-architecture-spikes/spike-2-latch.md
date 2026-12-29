# Spike 2: the audit writer owns its latch

**Verdict: do.** The candidate holds. The whole latch moved into `AuditWriter`, more completely than the card expected, for 21 more lines of source.
Patch: `2-latch.patch` (uncommitted in the worktree). Separately, the spike proved one small fault that is there today: `2-latch-bug.test.ts`.

## What was built

`AuditWriter` now offers `add` (as before) and:

| Member | Means |
|---|---|
| `trail()` | Where the trail stands: `{ state: "recording" }` or `{ state: "degraded", why }`, plus `dropped`, `lastNumbered`, `lastWritten` |
| `lose(why)` | A record was lost that never reached the writer. Sets the latch and tells the host |
| `acknowledge()` | Clears the latch. Called inside the host's commit |
| `onLoss(work)` | What to run when records may be missing |

The writer also stamps `droppedSinceAck` itself and settles that count when the `completed` record of an acknowledgement gets its place. `RecordDraft` no longer has the field, so no caller can fill it in. Oversight lost its `told` bookkeeping.

### Should latch, reason and counts be one union?

Latch and reason: yes, and they are now. "Recording with a reason" cannot be written. The counts: no. They are valid in both states and survive an acknowledgement, so they stay beside the state.

### Rejected on paper, not built

- **A latch module of its own, handed to the writer.** Two objects to pass around, and the count still depends on what `add` decides. It adds a seam with nothing varying across it.
- **One `acknowledging(...)` in the writer that does the whole call.** BEH-BR-206 puts the gate, both records and the host's commit in between, so the writer would have to know Oversight's order.
- **A `SubscriptionRef` in place of `onLoss`.** Removes the late callback, but adds a fiber and changes when a snapshot appears.

## Measured

| | Before | After |
|---|---|---|
| Mutable fields on the interface | 6 | 0 |
| Modules that write `degraded` | 3 (AuditWriter, Oversight, Host) | 1 |
| Modules that write `sinceAck` | 2 (AuditWriter, Oversight) | 1 |
| Modules that write `changed` | 1 (Host, after construction) | 0 (`onLoss` call instead) |
| Direct tests of the writer | 0 | 5 |

- Source: +67 −46 lines in AuditWriter (+37 −24), Host (+15 −8), Oversight (+9 −12), Bridger (+6 −2). Revisions needed no change.
- Tests: +95 lines in the new `audit-writer.test.ts`; `oversight.test.ts` +2 −2.
- Full `pnpm check`, one run: 6 of 6 tasks pass. 1383 tests (1378 + 5), 37 type tests. AuditWriter and Oversight at 100% coverage.
- Seven mutations of the writer were tried; each fails at least one new test.
- **Existing test changed:** two assertions in `oversight.test.ts` read `audit.degraded` directly. They now read `trail()` and check the same state and text. No other existing test changed.

## The questions asked

- **Can the latch be cleared while the count is not?** Yes, briefly, and by design: BEH-BR-206 wants the latch cleared before the `completed` record. If that record then finds no room, the latch is set again and the count stays. Tested.
- **Can a loss between the two disappear?** No. It sets the latch again and the `completed` record counts it. But the *next* acknowledgement then says 0 for it. Unchanged by the refactor.
- **Could two acknowledgements lower the count twice?** Before, only if the fiber yielded between reading and subtracting (reasoned, not reproduced). Now both happen in one synchronous step.
- **Can a notice be missed because `changed` was assigned late?** No, from reading: nothing is added before the host runs. The interface now says so in one line. The compiler does not enforce it.
- **Oversight set `degraded` without calling `changed`.** Harmless today: `endLists` runs after the host's last revision, when the notice does nothing. `lose` now always tells, so nobody has to know that.

## Fault found (there before the spike, not fixed in the patch)

**An acknowledgement can clear a degradation that began after it was asked for, and nobody sees it.** `Host.ts:1372` clears whatever the latch holds when it gets the lock. If a record becomes late while the acknowledgement waits for that lock, the latch is set and cleared with no snapshot and no `audit-degraded` event. BEH-BR-205 requires both.

- **Evidence:** `2-latch-bug.test.ts` fails on the untouched code (expected `degraded` and one `audit-degraded` event; got `recording` and none) and fails the same way after the refactor.
- **How likely:** low. The test needs a slow `IdGenerator` to hold the lock while a write times out.
- **Fix tried and removed:** remember the latch when the acknowledgement's `requested` record is added, and clear only that one. Three lines, all in the writer. The bug test and all audit and oversight tests passed. Two of the new writer tests failed, because they call `acknowledge()` without a request first; they would need one.

## Wrong or missing in the card

- "The count depends on the outcome record being accepted, so some coordination stays outside" is wrong. The writer decides that itself. Only the moment of clearing stays with the host.
- The card left out `lastNumbered` and `lastWritten`, which were exposed too.
- "Latch rules get direct tests" is true, but they were already covered through a host. The gain is tests of the writer alone, not new coverage.

## Risks

- **Key order in two records.** `droppedSinceAck` now comes after `phase` in the `requested` and `rejected` records of an acknowledgement. The fields and values are the same. It matters only to a sink that hashes the JSON text without sorting keys.
- The writer now knows the name `acknowledgeAuditDegraded`. It already knew `shutdown`.
- If the logger itself dies, the behaviour is as before: the latch is set, but the host is not told.

## Spec and docs for the real change (none edited here)

- `references/core/invariants.md`, INV-BR-029: "the latch is a field of the writer" is no longer true.
- `references/core/behaviors/23-audit-sink-and-record.md`: the Source note, on who fills `droppedSinceAck`.
- `references/core/traceability.md`: probably the new test file.
- A CCR entry in the README and CHANGES. The fault needs one of its own; `references/gxp/appendices/core-interface-map.md` was not checked in detail.

## Conflicts with the other candidates

From reading, not from merging the patches. All touch different logic; the only shared file is `Host.ts`.

- **4 (stopping)** is the likeliest text conflict, if it moves `stopAll`: two lines there changed.
- **1, 3, 5, 6:** none expected. 5 keeps using `endLists` as it is.

## Next steps

1. Take the patch as one change, with the spec edits above.
2. Fix the fault in a second change, with the test from `2-latch-bug.test.ts`.
3. Decide whether the next acknowledgement should also count a loss that the previous `completed` record already told. The spec does not say.
