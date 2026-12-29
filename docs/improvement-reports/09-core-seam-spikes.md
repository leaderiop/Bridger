# 09 Core seams: five spikes

`packages/core`, 29 December 2026, measured on main at 32dbda8. An architecture review named five places where a module could hide more. Each was built in a copy of its own, with a rule set beforehand for when to drop it.

## What came of it

| Spike | Verdict | Landed |
|---|---|---|
| [1. The removal of a child](09-core-seam-spikes/spike-1-child-removal.md) | land | `verdictOnRemoval`, `Stops.seeOff` |
| [2. The end of a run that was never active](09-core-seam-spikes/spike-2-unborn-run.md) | land | `Stops.endUnborn`, in place of four members |
| [3. One module that wires the runtime](09-core-seam-spikes/spike-3-runtime-core.md) | a part | only the shared test setup, `test/wired.ts` |
| [4. A change and its record as one step](09-core-seam-spikes/spike-4-change-on-record.md) | a part | only that a build without a request has one of its own |
| [5. The close of the host](09-core-seam-spikes/spike-5-close.md) | land | `Close.ts` |

What landed is recorded in CCR-BR-097.

## What we learned

- **A module for the wiring does not pay.** It took 22 parameters and gave back 8 members, to hide about 20 lines.
- **A shared step for a change and its record does not pay either.** It fits three of four places, and saves fewer lines than it adds.
- **Only one of the four forms of "closing" was redundant.** `life`, who asked for the close, and the last revision each mean something else.
- **Three rules had no test:** a leaked child has to go, the lists get only what is left of the limit of a close, and the last change of a close. They have one now.
- **No bugs were found in the source.**

## Still open

- `breakDown` and `dismiss` have no test that fails when what follows loses its cause (spike 4).
- `removal.test.ts`, "a plugin that closes as an event reaches it does not hear it any more", can take longer than the 5 seconds that vitest allows when the machine is busy. It passes alone.

The reports were written before the five were put together, each against 32dbda8. The patches they name are not kept: `main` has the code of what landed.
