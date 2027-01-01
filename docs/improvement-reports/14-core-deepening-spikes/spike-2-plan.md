# Spike 2: what a list needs, apart from doing it

On main at 5f2535ee. Patch: `spike-2-plan.patch`, `packages/` only. New module: `packages/core/src/Plan.ts` (307 lines). `Host.plan` is not built.

## Verdict: KEEP

| Clause of the rule | Result |
|---|---|
| The plan is asked with registrations and a list, and no fake operation | Yes. `planOf(registry, list, { realm, scope }, { prune, retryFailed })`. 15 tests in `plan.test.ts`, none with a `Hosting`. |
| Reconcile loses it whole | Yes. 598 lines are now 361. Left there: turns, doing, taking back, reports. |
| What undoes a step is in one place | Yes. `opposite`, `shapedBy` and `isShape` are one function, `turned`, behind `undoOf` and `Step.undo`. |
| `Host.plan` could be built on it without changing it | Yes for 317 to 319, see the table. Not for 327 and 328: a class per entry and a tie-break in the order are work inside `Plan.ts`. |
| DROP if the interface is as wide as what it hides | 6 functions and their types, over 307 lines. Hidden: sameness, actions, order, rehearsal, what is held back, shapes. |
| DROP if it only moves code and no test gets simpler | Four tests moved with each assertion word for word, and lost the fake host. Seven bugs came out of the tabulation. |

**Spike 5 made `diff` private.** Then it had one caller, and 234 lines held the whole file. Now `undo` of a step has a second use (the reason that a list needs), the question "who takes whose place" has to be asked in rounds, and the cases below need 3 to 5 plugins each. They are one line each at the new seam. A fake host still works for what is carried out, and stays in `steps.test.ts`.

## What BEH-BR-317 to 319 need

| Needed | From the module | Still to write in `Host.plan` |
|---|---|---|
| one revision, same code path | `planOf` is synchronous and a function of its arguments | call it in `between`, and read the revision there |
| `entries` in order, `actions` | `steps[].target`, `steps[].actions` | names only |
| `undo` per entry | `steps[].undo`, in order | names only |
| `policy`, `incoming` | `steps[].leaves.policy`, `.def.meta` | pick the fields |
| `expected`, `consentDiff` | the target; the registry has the rest | `registeredAt` does not exist yet; `consentDiff` of the two manifests |
| `configChange.paths` | the `config` of the action | the comparison is in `Configuration.ts` |
| `ConfigInvalid` and refusal list in `rejected`, for every entry | option `refused`, and `refusedStart(step, realm, { refusal })` | ask for all entries, then plan again with `refused` |
| `unchanged`, `rejected` | the same names | turn each error into tag and message |
| `reasonRequiredFor` | `actions` and `undo` | compare with `requireReason` |
| `stops` | no | `relyingIn` of `Resolver.ts`; informational |
| compare with `expect` | the plan is equal when asked again (tested) | compare two plain values |

A plan of `reconcile` asks about successors only (`planAhead`). 317 wants every entry asked. That is a second caller of `planOf` with a fuller `refused`, not another mode.

## Bugs in main

Each was first seen on a running host. Each test failed on main's source and passes with the patch. 1 to 6 are in `reconcile.test.ts`, 7 in `atomic.test.ts`.

| # | Bug | Test | On main |
|---|---|---|---|
| 1 | Refused successors were asked about once. When one is refused, another entry may come in its place, which nobody asks about. The plugin that it replaces is removed, then it is refused: the service is gone | "an entry that may come only as another is refused is asked about too" | `removed` has b; expected `[]` |
| 2 | A group provides nothing itself, so its members were not seen. A plugin was kept, and the group that it needs was removed; or a group was removed although what was to replace its member is refused | "a group is kept for what its members provide" | expected `['b RemovalHeldBack', 'next ConfigInvalid']` to include `'a RemovalHeldBack'` |
| 3 | For the same reason a group went before a plugin that needs its member | "what needs a member of a group goes before the group" | `removed: ['a','b']`, expected `['b','a']` |
| 4 | An entry refused only because of another stayed refused when that other was refused too. The error names a plugin that is not there, on every run | "an entry that another kept out comes when that one does not" | `installed` `[]`, expected t |
| 5 | A plugin that the refusal list keeps off counted as providing once the list gave it another configuration. The same list twice gave two results (INV-BR-021) | "one that the refusal list keeps off is in nobody's way" | `rejected: ['y DuplicateProvider']`, expected `installed: ['y']` |
| 6 | One entry with a broken `provides`, as from a file, ended the whole list with a defect once a removal was planned | "a definition that is none is refused as that" | `TypeError: Cannot read properties of undefined (reading 'key')` |
| 7 | "undo" did not ask for a reason that only the way back needs (BEH-BR-158). A `remove` that needs a reason was done and recorded without one | "a reason that only taking it back needs" | `ApplyRolledBack`, expected `ReasonRequired` |

For 3, retiring a realm with such a group ends in the right order on main as well. Only the list was wrong.

No mismatch was found between what an action leaves and what its undo expects.

**Seen, not fixed.** A list that installs x, which the refusal list refuses, and then y with the same service: y is refused for x, which never comes. 317 says that the refusal list is asked about every entry, and also that `reconcile` still issues the action. It does not say whether such an entry is "left out" for the next one.

## Interface

```ts
planOf(registry, desired, domain, { prune, retryFailed, refused? }): Plan
planAhead(look, realm, { fits, refusal }): Effect<Plan, E>      // asks about successors, in rounds, each once
refusedStart(step, realm, { refusal }): OperationRejected | undefined
undoOf(action, registration | undefined): { back, isDue } | undefined
isStop(action); isPartOf(domain)
Plan = { steps, usersOf, successors, unidentified, unchanged, rejected, expectedActive }
Step = { target, actions, undo, leaves }
```

New in `Resolver.ts`: `needsIn`, what a plugin cannot do without, its parent included. `dependentsFirst` uses it too. No public type changes.

## Decisions

1. **Rounds start again with what stays.** A removal once held back stays so; every entry is looked at again. Each round holds one more back, so it ends. Entries that are refused whatever happens are followed first.
2. **A removal is held back also if a third entry would take its place.** 156 says so without exception.
3. **A group that is to come counts for its members, in their realms, unless disabled.** What other code mounts cannot be known.
4. **The reason covers the operations of BEH-BR-323 only.** An undo may also issue a `retry` (322). 158 cites 323, so that one is not asked for.
5. **The rehearsal leaves a plugin alone that is only reconfigured.** That changes nothing that it checks.
6. **Order of `rejected`:** entries first, then removals. It was mixed. Nothing specifies it.

## Specification changes

| File | Change |
|---|---|
| `behaviors/18`, Source (line 28) | add `Plan.ts`: the diff, its order, what is held back |
| 18, BEH-BR-156, order | add: "A plugin that depends on a child of P depends on P." |
| 18, BEH-BR-156, `RemovalHeldBack` | add: "A plugin provides what its children do, and a group that is to come what its members will. An entry that can come only because another is refused MUST be asked about too. An entry refused only for one that does not come MUST be looked at again." |
| 18, BEH-BR-158 | say whether the `retry` of an undo needs a reason |
| `behaviors/32`, Source (lines 31, 48, 50) | `Plan.ts` exists and has the diff; `Host.plan` is still planned |
| 32, BEH-BR-318 | `rejected` lacks `NotOwned`, `Conflict`, `RemovalHeldBack`; `actions` lacks "retry"; the plan lacks `retryFailed`, which changes the diff |
| 32, BEH-BR-319 | compare `retryFailed` |
| `invariants.md` (lines 1103, 1820, 2111, 2112, 2301) and `traceability.md` (61, 75) | Source: `Plan.ts`, no longer *(Planned)* |

`formal/`: `Aftermath.tla` and `ListRealm.tla` stand for `takeBack` and `applyWhole`, `ListTurns.tla` for `applyWhole`. Their steps and waits are the same; only where the undo comes from has changed. No model covers the plan. The drift check compares commits and was not run.

## Measurements

400 plugins, both versions in turn in one process, median of processor time in ms. In brackets the number of runs. The machine was very busy (load about 90).

| | main | spike |
|---|---|---|
| chain, remove all | 12,873 (1) | 183 (1) |
| chain, install all | 3,552 (3) | 2,942 (3) |
| chain, replace all | 2,445 (3) | 2,234 (3) |
| no needs, remove all | 30 (7) | 31 (7) |
| no needs, install all | 17 (7) | 20 (7) |
| no needs, replace all | 21 (7) | 24 (7) |
| nothing to do, no needs / chain | 2.7 / 0.9 (7) | 3.6 / 1.4 (7) |

Removing a long chain held the host's lock for many seconds: `waitsAmong` walked the same graph again for each pair. It now remembers. The small cases are 1 to 3 ms slower here. On this load that is not told apart from noise, so **"not slower" is shown for chains and not proven for flat lists**. Installing a chain still takes seconds, in the checks of `Resolver.ts`, as before.

## Counts

| | main | spike |
|---|---|---|
| `packages/core/src` | | +361 -274 |
| `Reconcile.ts` / `Plan.ts` | 598 / none | 361 / 307 |
| Tests | 2,827 | 2,845 |
| `steps.test.ts` | 9 | 5, and 4 moved |

All 20 lines with an assertion in the old `steps.test.ts` are still there, word for word.

Gate on the final state: typecheck, types (114), lint, circular, vitest (2,845 in 120 files) all pass. An earlier full run had one failure, a wrong expectation in a new test, since corrected.

Mutants: 19 by hand. 16 were caught at once. Two were not (asked twice; certain ones not first) and got a test. One could not be told apart (the shape between two actions of a step), so that code was removed.

## Not checked

- `pnpm coverage` and `spec:verify`.
- A group with a member that is no plugin at all, from untyped code: planning may end with a defect.
- Speed on a quiet machine, and with many children.
