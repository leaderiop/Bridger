# 12 Deeper modules in the core

`packages/core`, 31 December 2026, on main at 0f44d559. An architecture review proposed five modules to deepen. Each was built in a worktree of its own, with a rule set beforehand ([rules](12-core-deepening-spikes/rules.md)) for when to keep or drop it. Then all five were put together. All five are merged: #164 (spike 5), #165 (1), #166 (4), #167 (2) and #168 (3), as CCR-BR-183 to 187.

The patches beside this page are the spikes as they were before that, on 0f44d559, without the changes to `references/`.

## What came of it

| Spike | Verdict | New module | What it hides |
|---|---|---|---|
| [1 registry](12-core-deepening-spikes/spike-1-registry.md) | Keep | none, `internal/contributors.ts` is deeper | which plugin an entry acts for, and the realm of a reader |
| [2 admission](12-core-deepening-spikes/spike-2-admission.md) | Keep | `Installing.ts` | the one order of checks for `install` and `mount` |
| [3 outcome](12-core-deepening-spikes/spike-3-outcome.md) | Keep part | `Wanted.ts` | whom a call waits for, and who falls short |
| [4 waiting](12-core-deepening-spikes/spike-4-waiting.md) | Keep | `ServiceWait.ts` | when a call asks again, and when it gives up |
| [5 deadlock](12-core-deepening-spikes/spike-5-deadlock.md) | Keep part | `Reentrancy.ts` | whether a wait would be for the caller itself |

## Bugs in main

Each has a test that was seen to fail on the source of main, and that passes with the patch.

| Bug | Spike |
|---|---|
| In a realm with an arrangement, `Proposals.collect` runs a plugin's rule as the application: no `CurrentPlugin`, and `AccessPolicy` is asked for the application | 1 |
| `ContributionRegistry.open` on `forRealm(x).within(range)` looks for sleeping plugins in the realm of the call | 1 |
| `install` and `mount` can let in a plugin whose configuration nobody has checked, if what was in its way goes while they wait for the lock. Rare | 2 |
| `useAll` and `lease` with `waitFor` wait on when one of the services can never come | 4 |
| `unmount`, or the end of a scope, in a call that uses the parent while that drains: hangs. The end of a scope cannot be interrupted | 5 |
| `unmount` while the parent drains for a call that waits for the caller: hangs | 5 |
| `realm.retire` in that case leaves the realm "retiring" | 5 |
| `reconcile` with "undo" in that case changes things first, then rolls back, where it could refuse | 5 |
| `requireActive` of a plugin whose build has failed, by a user of its child: waits until the drain limit | 5 |
| A finalizer that `retryCleanup` runs again removes its parent: hangs until the close limit | 5 |
| A lease that ended during a wait still counts: `WouldDeadlock` without a deadlock | 5 |
| Two sources of configuration that each change the other's plugin: wait until the build limit | 5 |
| `shutdown` in a build is refused, but first logs that it waits | 5 |

Found and not fixed: a list that waits for its turn, called by a finalizer that runs again of a plugin that the list before it removes, waits until the close limit (spike 5). Fixed since, in CCR-BR-190.

## To decide

Decided in CCR-BR-189: 1 and 2 stay as they are, and BEH-BR-322 says so; in 3 the list is no longer skipped.

1. A plugin that the undo starts again, and that then waits because somebody else has turned off its provider: `ApplyRolledBack` (today, and what `Aftermath.tla` allows) or `PartialApply` (the letter of BEH-BR-322)?
2. A listed plugin that somebody removes during the wait: "undo" succeeds, "fail" fails. BEH-BR-322 is silent.
3. "undo" with `onUnchanged: "skip"` accepts a lazy plugin that has failed before, "undo" alone rolls back. 159 says so, 322 does not.

## All five together

| | Main | Together |
|---|---|---|
| Tests | 2,662 pass | 2,708 pass, 1 expected failure (question 1) |
| `Host.ts` | 668 lines | 619 |
| `packages/core/src` | | +684 −388 lines |

`tsc`, `tstyche`, `oxlint`, house style, `madge` and the Effect diagnostics are clean. The spikes met in imports, in lists of `check.sh`, and at one real place: 3 and 4 used `isHeldUp`, which 5 replaces, and now ask `callerIn(registry)`.

`formal/check.sh` has run as a whole on all five together, in its two parts: 137 checks, 0 failures. That is every model, old and new, and every mutant.

## Models

| Model | New | States, distinct | What it settled |
|---|---|---|---|
| `WayIn` | yes | 3,328 | the unchecked configuration of spike 2 |
| `Wanted` | yes | 610,568 | an answer is about the revision in which the wait ended |
| `WaitFor` | yes | 1,404 | the wait on a service that never comes; that there is no busy loop |
| `OwnWait` | yes | 1,063,034 and 302,907 | that the three questions of spike 5 are all needed: each one asked in place of another breaks `Sound` |

Spike 1 has none: it is about which object carries what, not about an order of steps.

## Left open

- Measured since, with up to 400 plugins (chains up to 100): installs, lists, mounts, `unmount`, the end of a scope, the stop of a parent and a refused restart take no longer than before the spikes; installs by list and `unmount` also for a caller that holds a plugin. Lists, and mounts of many children, took long before and after them, for another reason: CCR-BR-191. It brought 400 mounts from 1.8 s to 0.1 s.
- `Precise` of `OwnWait` is narrower than its name: some calls are refused that another call might have freed.
