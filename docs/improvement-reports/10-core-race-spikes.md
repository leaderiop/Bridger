# 10 Races, facts and waits: five spikes

`packages/core`, 29 December 2026, measured on main at dba884c. An architecture review named five places where a module could hide more. Each was built in a copy of its own, with a rule set beforehand for when to drop it.

## What came of it

| Spike | Verdict | Landed |
|---|---|---|
| [1. One scheduler for steps and waits](10-core-race-spikes/spike-1-scheduler.md) | land | `Scheduler.ts`, and a test adapter that holds steps |
| [2. Each fact passed once](10-core-race-spikes/spike-2-facts.md) | land | one input in place of two, three times |
| [3. A module for installation](10-core-race-spikes/spike-3-install.md) | a part | `register` in `Transitions`, and tests for five rules |
| [4. Whether a wait could ever end](10-core-race-spikes/spike-4-waits.md) | a part | three tests and two comments |
| [5. What "has come to rest" means](10-core-race-spikes/spike-5-rest.md) | drop | a comment, and the fix of a bug |

What landed is recorded in CCR-BR-098, 099 and 100.

## Two bugs found

- **The wait for a rollback began too late** (spike 5). A `replace` could wait for ever, or report the wrong outcome, when the record of the rollback took long. Corrected in CCR-BR-098.
- **A configuration source lost what its caller holds** (spike 4). A call that could not end was not refused. Corrected in CCR-BR-099. The report calls it a gap that is not fixed; it was fixed when the five were put together.

## What we learned

- **A module for installation does not pay.** A mount checks its parent and its definition between the steps that it shares with an install, so it needs a callback.
- **Nor does one question for all waits.** Four of its five cases have one caller each. The one real rule is `waitsFor` with `heldHere`, and it is shared already.
- **The scheduler does not reach races for the lock or the gate.** Those tests still count turns. Its main use is still to come: `TestHost`.

## Open

- BEH-BR-178 does not say whether a cleanup that runs again, and a build that waits for a place, are pending items (spike 1).
- BEH-BR-088 does not say whether `awaitActive` is refused when it waits for its own caller (spike 4).
- Further pairs of inputs that say one thing twice are listed in spike 2.

The reports were written before the five were put together, each against dba884c. The patches they name are not kept: `main` has the code of what landed.
