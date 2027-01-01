# Spike 5: one question for "would this wait for the caller?"

## Verdict: KEEP PART

Keep `packages/core/src/Reentrancy.ts` with three kinds of wait, the fixes and the model. Leave the checks that only look at the running step where they are: each has one site.

- For: the choice on main was wrong at four sites (`unmount`, end of a scope, `retire`, the look-ahead of a list), and the predicates had holes of their own. 11 tests fail on main and pass here.
- Against: the three kinds descend from the three predicates (`stopEndsAfter`, `closesAfter`, `isHeldUp`). It is more than renaming in two ways: "removal" now decides by the fate of the child, which no predicate did, and a caller no longer passes what is held.
- Not reached: the rule says a caller "cannot pick the wrong question". A caller names what it waits for, but nothing in the types stops `"stop"` where `"removal"` is meant. Tests and TLC mutants catch that at today's sites.
- Spike 4 (docs/improvement-reports/10-core-race-spikes/spike-4-waits.md) dropped a similar module because four of its five cases had one caller each. Here "stop" has 3 call sites, "rest" 6, "removal" 1 (used by `unmount` and by the end of a scope). "removal" is the weakest by that measure; it stays because that site was wrong.

## Sites on main (line numbers of main)

"Step" is `CurrentTransition`; "leases" is `HeldPlugins`.

| Site | About to | Question on main | Counts as held | Asked | Then | Difference |
|---|---|---|---|---|---|---|
| Operations 235 | stop, or wait for what runs | `stopEndsAfter` | step + leases | under lock, each round | fail | right |
| Realms 70-74 | stop all of a realm | `closesAfter` | step + leases | in the commit | fail `RealmInUse` | **wrong** (bug 3) |
| Reconcile 476 `heldAgainst` | stop what a list drops | `closesAfter` | step + leases | once, before | fail | **wrong** (bug 4) |
| Children 129 `unmount` | remove a child | `closesAfter` | step + leases | once, before the lock | fail | **wrong** (bugs 1, 2) |
| Children 120 end of a scope | remove a child | `closesAfter` | step + leases | once, before the lock | warn, detach (BEH-BR-121) | **wrong** (bug 1) |
| Settling 41, 61 | wait for rest; for a turn | `isHeldUp` | step + leases | each change | fail | right question, stale holds (bug 7) |
| Settling 42, Reconcile 527 | wait for rest | `isHeldUp` | step + leases | each change | pass over | deliberate: others still move |
| Host 402 | warn of what was passed over | `isHeldUp` | step + leases | after the wait | warn | deliberate |
| Host 411 | wait for what nobody named | `isHeldUp` | step + leases | each change | pass over | deliberate: BEH-BR-040 |
| Host 479 `prospectOf` | wait for a service | `isHeldUp` | step + leases | each change | "nobody brings it" | right |
| Operations 283 | wait for a start after `replace` | `isHeldUp` | step + leases | each change | pass over | right |
| Host 425 `mayClose` | shut down | is there a step | step only | before the request, and again | fail | deliberate: "Held leases do not count: the close takes them back in the end" |
| Host 436 `notHolding` | wait for idle | does it hold anything | step, then leases | once | fail | deliberate: idle needs all of them |
| Host 570 | warn at shutdown | does it hold anything | step + leases | once | warn | **wrong** for a step: that is refused (bug 9) |
| Operations 139 | replace with rollback | is there a step | step only | under lock | fail | deliberate: BEH-BR-049 |
| Operations 227 | read a configuration | is it its own source | innermost step only | under lock | fail | **wrong**: outer steps count too (bug 8) |

## Bugs on main

Each has a test in `packages/core/test/own-wait.test.ts` that fails on the source of main (run in a copy of HEAD) and passes here.

1. `unmount`, or the end of a scope, in a call that uses the parent while that drains: hangs. The end of a scope cannot be interrupted, and hangs also with `onDrainTimeout: "revoke"` (3 tests).
2. `unmount` while the parent drains for a call on a common provider that waits for the caller: hangs.
3. `realm.retire`, when a plugin of the realm drains for a call that waits for the caller: the realm stays "retiring" instead of open.
4. `reconcile` with "undo" in that case: `ApplyRolledBack` after it has begun, instead of `WouldDeadlock` before.
5. `requireActive` of a plugin whose build has failed, by a caller that uses its child: waits until the drain limit.
6. A finalizer that `retryCleanup` runs again removes the parent of its plugin: hangs until the close limit.
7. False refusal: what is held was read once, so a lease that ended during the wait still counted.
8. The source of a reconfigures b, whose source restarts a: waits until the build limit.
9. `shutdown` in a build is refused, but first logs that it waits.

**Not fixed (also failed on main):** a list that waits for its turn, called by the finalizer of a plugin in `cleaning` which the list before it removes, waits until the close limit. `stuckOn` asks "rest", and such a plugin is at rest. A fix needs `Turns.awaited` to say for what each list waits. The test is not in the suite.

## Interface

```ts
export type Wait = "stop" | "removal" | "rest"
export interface Caller {
  readonly holdsUp: (wait: Wait) => (r: Registration) => boolean
}
export const callerIn: (registry: Registry) => Effect<Caller>   // this fiber: its steps and leases
export const nobodyIn: (registry: Registry) => Caller           // detached work
export const callerHolding: (registry: Registry, holds: ReadonlyArray<Hold>) => Caller
```

`closesAfter`, `stopEndsAfter`, `isHeldUp` and `heldHere` are gone. `unmount` and the end of a scope now ask inside the locked step that decides.

## Model: `formal/OwnWait.tla`

TLC 1.7.4, 2 workers. `Sound`: a call let through can always go on without its caller. `Precise`: a refused call would not have ended.

| Run | Result | States generated / distinct |
|---|---|---|
| own-wait.cfg (all graphs of 3, 2 stops) | pass, 10-20 s | 2,631,101 / 1,063,034 |
| own-wait-four.cfg (some graphs of 4, 1 stop) | pass, 14 s | 838,209 / 302,907 |
| stop-asks-closes | Sound broken | 17,349 / 13,536 |
| stop-asks-removal | Sound broken | 31,057 / 21,865 |
| stop-asks-rest | Sound broken | 1,546 / 1,463 |
| removal-asks-closes | Sound broken | 17,329 / 13,519 |
| removal-asks-stop | Sound broken | 49,336 / 33,570 |
| removal-asks-rest | Sound broken | 2,199 / 2,015 |
| rest-asks-closes | Sound broken | 5,345 / 4,712 |
| rest-asks-stop | Sound broken | 5,377 / 4,739 |
| rest-asks-removal | Sound broken | 5,351 / 4,717 |
| steps-only | Sound broken | 1,546 / 1,463 |
| no-cleanup | Sound broken | 5,315 / 4,686 |
| no-clearing | Sound broken | 15,682 / 12,568 |
| no-end (four) | Sound broken | 98,226 / 50,892 |
| stale | Precise broken | 1,190,948 / 505,521 |
| drain-as-close | Precise broken | 165,335 / 91,187 |

All actions happen in own-wait.cfg. So all three questions are needed.

`Precise` is weaker than its name. TLC broke my first versions of it, and I narrowed it rather than the code where the refusal depends on what others may still do:
- After a refusal no build fails and nobody stops anything else.
- For "rest" it says only that the plugin is not up.
- It says nothing where another call may take along what drains for the caller, or where a build whose child is being cleaned up may still end well. **The code refuses there, and some of those calls would have ended.**
- Nobody else removes a child by its name, and no call is decided between a close and what it takes along.

`Sound` was not narrowed. TLC also changed the code: a drain does not wait for a child in `cleaning` unless its parent closes or builds (`drains` against `closes`), and "removal" looks at the drain of the parent, not at its close.

## Checks

| Check | Result |
|---|---|
| `npx vitest run --maxWorkers=3` | 104 files, 2679 tests pass (main: 103, 2662) |
| `tsc -b tsconfig.json`, `tsc -p tsconfig.test.json` | pass |
| `npx tstyche` | 114 tests, 564 assertions pass |
| `lint` | exit 0, 0 errors; 19 oxlint warnings, all in files this does not touch |
| `circular` | none |
| `spec:verify` | 0 failures |
| coverage | no threshold error; Reentrancy.ts 96% statements, 87% branches |
| Code mutants (14: question swapped, holds read once, parts left out) | each fails a test for its behaviour. Four survived at first; four tests were added |

No test was removed or weakened. `resolver.test.ts` changes more than an import: two local adapters give the old names to "removal" and "stop"; its assertions are as they were.

## Not verified

- `formal/check.sh` as a whole, as told. Its new lines pass `bash -n`; I ran the same models and mutants by hand.
- That the model matches the code: by reading, and by the drift check, which compares names only.
- A cleanup that runs again below a parent that builds: in the model only. Below one that closes: model and a test on plain data, not on a host.
- Reentrancy.ts 59 ("rest" of a provider that is dormant, failed or disabled is not for the caller): moved as it was, and no test reaches it.
- Realms, groups, parked stops, drain limits and stops that are taken back are not in the model.
- Cost: each question walks the graph of dependents. Not measured.

## Left to do if merged

- BEH-BR-088, 121 and 126 describe the removal set as child + dependents, and miss the parent that drains. The behaviour specs and CHANGES.md are untouched; only `references/core/invariants.md` follows the moved functions.
- The unfixed bug above.

## git diff --stat

```
 formal/Aftermath.tla                  |  6 ++++--
 formal/README.md                      |  3 +++
 formal/RealmRetire.tla                |  2 +-
 formal/check.sh                       | 11 +++++++++--
 packages/core/src/Children.ts         | 34 ++++++++++++++++++++--------------
 packages/core/src/CodeContext.ts      | 17 ++++++++++++-----
 packages/core/src/Host.ts             | 25 +++++++++++++------------
 packages/core/src/Observation.ts      | 22 +---------------------
 packages/core/src/Operations.ts       | 35 +++++++++++++++++++----------------
 packages/core/src/Realms.ts           |  8 ++++----
 packages/core/src/Reconcile.ts        | 15 ++++++---------
 packages/core/src/Resolver.ts         | 22 +++-------------------
 packages/core/src/Settling.ts         | 20 ++++++++++----------
 packages/core/src/internal/rescued.ts |  2 +-
 packages/core/test/resolver.test.ts   |  6 +++++-
 references/core/invariants.md         |  6 +++---
 16 files changed, 114 insertions(+), 120 deletions(-)

New files (lines):
     198 formal/OwnWait.tla
       8 formal/own-wait.cfg
       8 formal/own-wait-four.cfg
      80 packages/core/src/Reentrancy.ts
     235 packages/core/test/own-wait.test.ts
     529 total
```
