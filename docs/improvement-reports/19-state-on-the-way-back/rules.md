# Round 19: rules, fixed before anything is built (on main at 8bbe4e0c)

Findings 4, 5 and 6 of [report 17](../17-example-app-findings.md). What a model can answer is asked of TLC first, and each variant has a broken one beside it that TLC must refute.

## 1 back: the state of a version that comes back

`replace` with `rollback`, and a list with "undo", bring the old version back after the new one failed. Its state was exported, and is dropped.

Variants: **main** drops it. **Call** keeps it until the call ends, whatever happened meanwhile. **Unserved** keeps it while no other run has gone up since the export, and no longer than the call.

First a table of how the new version can fail: build, `upgrades`, `import`, a service that is missing, a plugin that breaks with it after it went up, another entry of the list.

KEEP one if, in the model (M) and in the code (C):
1. M: no run ever gets a state that is older than what a run has served since (`Newest`); two runs that went up never have the same state (`OneOwner`).
2. M: a version that comes back before anything else went up gets its state, unless its export failed or a call asked for `cold` (`ComesBack`). Main must fail this one, or the model does not show the problem.
3. M: each attempt has one outcome on record; nothing is held once the call is over.
4. C: `mayStillTake` still answers alone who can get it. No second place that holds state.
5. C: no test of the core changes but one that fixes the old answer, and the example keeps its baskets.

DROP if the import of a new version that failed can have spoiled the state for the old one in a way that its author cannot avoid.

## 2 own: state that is no service

KEEP a form in which `make` gives the state to the handoff alone if: the types refuse a handoff without it and name what is missing; a handoff over provided services goes on as it is, or there is one form and not two; a realm need not isolate it; and the example loses `BasketState`.
DROP if it needs two ways to say one thing.

## 3 Selector

Withdraw it if no document but core 31 requires it, and each use that the specification gives for it is written with `Broker` or `registry.use` in no more code.
