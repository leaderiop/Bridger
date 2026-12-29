# Spike 5: the close of the host in a module of its own

**Verdict: land it, but keep `told` in `Stops`.** The close fits in one module with four members and no callback into the host. Two rules that no test covered now have one. The gain is moderate: the host gets 47 lines shorter, the source 48 lines longer.

Base: 32dbda8. Patch: `5-close.patch`. The variant without `told`: `5-close-told-variant.patch` (instead of it, not on top).

## Question

Can one module own `life`, `closeBegun`, the join in `end`, the one time limit, the report and the `closed` step of `complete`? Can `told` then leave the interface of `Stops`? Are the four forms of "closing" redundant?

## What was built

`Close.ts`, made after `Stops`:

- **Out:** `shutdown` (begin or join), `reported` (the report, once there is one), `complete` (the step of every change that finds the host closed), `over` (after `onClose`).
- **In:** the registry with a `life` that only this module gets as writable, `commit`, `closeDown` and `told` of `Stops`, the trail, `drainTimeout`, `endLists` of `Oversight`, and the application's `onClose`.
- **`closeBegun` is gone as a thing of its own.** The open state of `Life` carries the signal for its end, and `untilClosing(registry)` in `Resolver` asks for it, next to `isClosing`. `Stops` loses a parameter.
- What stays in the host: who may ask (`mayClose`, `Oversight`), and the finalizer of its scope.

BEH-BR-105 is still one commit: marking the host as closing, the signal and every `closeDown` are one change, and a test pins that.

## The four forms of "closing"

| Form | Meaning | Result |
|---|---|---|
| `registry.life` | What the host is doing now, for every rule | stays, one writer |
| `closeBegun` | The same fact, to wait on | was redundant: now part of `life` |
| `end` | Somebody has asked, and where the answer comes. Set before `life` changes, and still needed after it is "closed" | stays, private to `Close` |
| `last` in `Revisions` | Which revision has the `closed` event, so that the streams end there | stays; follows from the event, not from `life` |

So one of the four was redundant, not three.

## Can `told` leave?

Yes, but it should not. In the variant, the closing state of `life` carries the three collections and `Stops` writes into it. It passes the 118 tests of the five files run. `Stops` goes from 13 members to 12, but:

- the shared mutable data that spike 4 of the last round removed comes back, with two modules around it;
- 5 test setups in 3 files no longer compile, as every closing host needs the collections;
- it saves nothing: one source line more than the chosen version.

A result per plugin from `closeDown` was considered, not built: the report lists plugins in the order in which they stopped, and that order would be lost.

## Measured

| | Before | After |
|---|---|---|
| `Host.ts`, lines | 464 | 417 |
| `Close.ts`, lines | | 95 |
| Lines in `src`, added / removed | | 121 / 73 (net +48) |
| Members of `Stops` | 13 | 13 |
| Parameters of `makeStops` | 9 | 8 |
| Members of `Close` | | 4 |
| Callbacks into the host | | 0 |
| Places that write `life` | 2, in the host | 2, in `Close` |
| Tests | 1,482 | 1,487 |

- Full check: green, first run. `Host.d.ts` and `index.d.ts` are identical to those built in another worktree of this round. No existing assertion changed. Setups changed in five test files: `closeBegun` left four, and the open `life` in `world.ts` has its signal.
- **Mutations: 8 of 8 caught.** By the direct tests: closing marked in a change of its own; lists get the whole limit; no join; busy plugins ignored; last word dropped; over before `onClose`; a death not told. By the host's tests: the begin is not signalled.
- **Two of these survived the whole old suite:** giving the lists the whole limit instead of what is left of it, and dropping the last commit after a plugin that ended without a word. The kill rule is therefore not met.

## What the card got wrong

- "Four forms" suggests duplication. Only `closeBegun` was.
- It counted `told` leaving as a win. It is a loss.
- "Decide after 3" is not needed: this does not depend on the wiring.
- It feared that this may only move code. Mostly true (judgement), but not for the signal and the two uncovered rules.

## Bugs found

None.

## Risks

- `Host.ts`, `Oversight` and `Close` are still bound late: `closeBegun` for `Oversight` and `close.complete` are closures over names made further down.
- `Close.ts` has 83% branch coverage alone (all lines); the overall figure is 98.1%.

## Spec files to touch

`behaviors/12` (Source: `Close.ts` for the close, the report and `onClose`), and wherever `traceability.md`, `invariants.md` and the GxP companion name `Host.ts` for the shutdown; a change record in `README.md` and `CHANGES.md`.

## Conflicts with the other four

- **3 (core): real.** Both edit the end of `makeHost` and `complete`. This one first makes 3 smaller.
- **1 and 2:** `Stops.ts` changes in its parameters and in `untilClosing`, now `orClosing`. Small.
- **1, 2, 3, 4:** their direct tests may still pass `closeBegun` to `makeStops`; drop it.
- **4 (record):** none.

## Not checked

No timing or load comparison. The variant had no full check. `prototypes/host-core` was not looked at.
