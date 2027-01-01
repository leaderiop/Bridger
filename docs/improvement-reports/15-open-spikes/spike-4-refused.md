# Spike 4: an entry that the refusal list refuses

**Verdict: drop.** `main` behaves as it should. One test is kept, which holds that, and one sentence is due in BEH-BR-317.

## Rule
| Clause | Result |
|---|---|
| The second run gives what the first did (INV-BR-021) | **Fails.** 1st run: `x OperationRejected`, `y` comes in. 2nd run: `x DuplicateProvider` |
| The refused entry has its own record (BEH-BR-267) | **Fails** on the 2nd run: a definition error is found in step 4 of BEH-BR-188, before the refusal list in step 4b, and writes no record |
| `Plan.ts` decides it in one place | Holds for the plan. But with the refusal first, the plan says `OperationRejected` and the operation says `DuplicateProvider` |

To hold all three, the refusal list would have to come before validation in every operation.

## What decides it
The list is [x, y], both bring the same service, and x is revoked for a time.

| Source | Applied while x is revoked | Applied after that |
|---|---|---|
| main | nobody comes in, both rejected | x runs, y rejected |
| changed | y comes in | **y runs, x rejected** |
| either, if never applied while x was revoked | | x runs, y rejected |

So with the change, what runs depends on when the list was applied.

Cases run on both: 8 lists (same service before and after, replacement, prune, cycle, a need) x `report`, `fail`, `undo` x two runs.

## Left as it is
- Without `x` the list is valid and `y` comes in: whoever wants a fallback for a revoked plugin takes that out of the list.
- A plugin that is there and was turned off by the refusal list has no service (BEH-BR-154), so another can come in its place. That does depend on history already, and was decided before.

## Specification
BEH-BR-317, after "goes stale when the list changes": an entry that is refused MUST keep its place for the other entries: one that cannot come beside it is rejected as it would be without the refusal.
