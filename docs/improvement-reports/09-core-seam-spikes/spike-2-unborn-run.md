# Spike 2: give the end of an unborn run to Stops

**Verdict: land. It is small and passes the kill rule, but it gains less than the card promised.** The interface of `Stops` loses three members. The two ways a run ends are now side by side in one module, but they are still two.

Base: 32dbda8. Patch: `2-ending.patch`.

## The question

Can `Stops` own the end of a run that never became active, so that `clear`, `discard`, `ended` and `giveUpOn` leave its interface?

Yes. All four are private now, and one member replaces them:

```ts
endUnborn(r, running, how: Unborn)
Unborn = { kind: "built"; drive } | { kind: "failed"; drive; broken; unwanted: Unwanted | undefined } | { kind: "died" }
```

- `Builds` keeps the change that says how the build went, its events, `places.refill`, and the reading of the result.
- `Stops` clears the children, closes the scope, and decides what a leak means for a build that is unwanted.

## Measured

| | Before | After |
|---|---|---|
| Members of `Stops` | 13 | 10 |
| Members that `Builds` takes | 6 | 3 |
| Exported types of `Stops.ts` | 2 | 3 |
| Source lines added / removed | | 41 / 26 (net +15) |
| `Stops.ts` / `Builds.ts`, lines | 357 / 233 | 375 / 230 |
| Tests | 1,482 | 1,487 |
| Full check | | green |

- No existing test changed. No public type is in the diff.
- `test/unborn.test.ts` (70 lines) has five direct tests: failed, failed and unwanted, the same with a leak, built and unwanted, died.
- Six mutations, each failed one test: children not cleared; an unwanted build keeps its failure; its leak loses the failure; the reason is dropped; children go after the scope; nothing done for a step that died.

## Judgement

**Kill rule.** There is no boolean flag, and three members leave net. One point is close to a flag: `unwanted` on a failed build decides whether its failure counts. It is the `Unwanted` that `Ending` already yields, and its `why` is needed as well.

**What is better.** The rule “a discarded build has not failed its plugin; what it leaked has” moved to the module that ends runs, and can be tested without a build. `Builds` no longer has to keep the order clear, close, end.

**What is not.** `endUnborn` is a switch over three bodies. The code moved nearly as it was.

## Where the card was wrong

- **“One path ends a run.”** The two paths differ in ways that can be seen, so they were not merged:
  - Only a built run closes inside a `bridger.plugin.stop` span.
  - A failed build clears its children inside `BuildFailure.end`, and so within `partOfChange`. For a build that timed out, that keeps the time of the children out of the time of its finalizers.
- **“Who may give up stops being a rule for callers.”** It is still one. `Builds` can die before it hands the run over, so it has to be able to say `died`.
- Moving that rescue into `Stops` was considered and not built. If giving up itself died, both modules would rescue it, which can publish one more revision.

## Bugs found

None.

## Risks

- Low. Order of steps, limits, records and revisions are as before; ADR-BR-038 items 3 and 4 are untouched.
- `Stops.ts` now knows `BuildFailure` and `Unwanted`. It imported from both modules already.

## Spec files to touch

`spec:verify` passes as it is. The end of a failed or discarded build is now carried out in `Stops.ts`: check the Source notes of behaviours 05, 06, 07, 08, 10 and 12 (those that name either file), the matching rows of `traceability.md`, and `invariants.md`; add `unborn.test.ts` where test files are listed, and a change record.

## Conflicts with the other spikes

Not tried; from reading the code.

- **1 (child):** both edit the `Stops` interface around `awaitGone` and the final `return`. Small.
- **3 (core):** if the wiring of tests is shared, `unborn.test.ts` should use it. It has a fifth copy of `made`.
- **4 (record):** touches `ended`, which stays in place here. Small.
- **5 (close):** touches `told` and `closeDown`. Only the final `return` overlaps.

## Not checked

- `Unborn` in the wrong state: nothing refuses `built` for a run that is not `closing`. The types did not check that before either.
- A step that dies inside `endUnborn` is covered only by the whole-host tests in `defects.test.ts`.
- No timing was measured.
