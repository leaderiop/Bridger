# Spike 4: a system change and its record as one step

**Verdict: land a part.** Land the small fix that removes the hidden rule about `correlated` (`4-record.patch`, one expression). Do not land the shared step: it works, but the call sites do not get shorter, which the kill rule asks for.

Base: 32dbda8. The step was built as well and is kept in `4-record-with-step.patch`, which includes the fix.

## Question 1: can the four sites share one step?

**Three can, without an option. The call sites do not get shorter overall.** Built as `onRecord(nextRecordId)(change)` in `Attribution.ts`: it reserves the id, makes the Origin, and runs `change(from)` under it.

| Site | Fits? | Lines |
|---|---|---|
| `Builds.breakDown` | yes | -1 |
| `Children.mount` | yes, inside `following(cause)`: the mount belongs to the build, whatever id the plugin's own code has set | -1 |
| `Children.dismiss` | yes, when somebody asked; else it follows the mount record, so the body becomes a named function | +1 |
| `Stops.ended` | **no** | |

- `Stops.ended` means something else. Its change follows the *old* cause, read under the lock. Only the `drop` in the revision after it follows the new record.
- The step does not take over `note`. Each site still passes `from.recordId` itself, as the three causes differ: none, the build, the mount. So the slip that the card warns of, a record under another id, is still possible.
- Judgement: three sites with two lines saved, against a helper of three lines. Not worth a new name.

## Question 2: can the hidden rule go?

**Yes.** `Builds.startReady` said that a change which makes a plugin ready must be part of a request, or the build dies. Now a build without a request gets an id of its own, as a failure signal does already:

`w.after(Effect.updateContext(correlated(undefined, nextId)(activate(r, building)), () => madeReadyIn))`

**No path in the host breaks the rule today (measured for the suite).** A probe in `startReady`, over all 1,482 tests:

| Changes | Count |
|---|---|
| All passes through `startReady` | 18,686 |
| Without a correlation | 174 |
| Of those, that made a plugin ready | **0** |

Why, from reading:

- **Health recovery** does commit without a correlation, as `watchHealth` unsets it. It changes only `health`, so nothing becomes ready.
- **`places.refill`** can start a build that is already queued. That build uses the context stored in `madeReadyIn`, not the one of the refill.
- **`giveUpOn`** runs in the fiber of the stop or the build, which has a correlation. The recovery commit after a build that is up does too.
- **The commit of `audit.onLoss`** changes nothing itself. Every earlier change has started what it made ready.

So this is not a bug fix. It removes a rule that future callers and tests would have to know. When the rule was broken, the plugin ended as `failed`.

## Numbers (measured)

| | Base | Fix (recommended) | Fix and step |
|---|---|---|---|
| Source lines added / removed | | 2 / 3 | 15 / 14 |
| Test lines added / removed | | 12 / 5 | 19 / 5 |
| Rules that a caller of `commit` must know | 1 | 0 | 0 |
| Tests | 1,482 | 1,483 | 1,484 |
| Full check | | green | green |

The `add` helper of `builds.test.ts` needs no `correlated` any more. No assertion changed. `Builds`, `Stops` and `Children` keep their 6, 13 and 1 members.

## Mutations

| Broken | Caught by |
|---|---|
| The build gets no id of its own (the base) | all 7 tests of `builds.test.ts` |
| The build always gets a new id | the new test |
| `onRecord` does not run the change under its record | its own test and one in `children.test.ts`; no other of 1,484 |

The last row is worth knowing. Of the three sites, only the mount has a test that needs `following`. In `breakDown` and `dismiss` the drive also carries the origin, so most records come out right without it.

## Where the card was wrong

- It counted four equal sites. There are three, and one that only looks the same.
- It listed "pass the same id to `note`" as part of the shared step. That part cannot move without an option for the cause.

## Bugs and risks

No bugs found.

- A future change that forgets its request now builds under a new id, where it failed before. The build works, but its records are not linked to a request.
- Two plugins made ready by one such change would get two ids.

## Spec files to touch

Behaviour 05 (BEH-BR-034, `Source` and history) if the comment counts as part of it, and a change record. No BEH or INV text changes.

## Conflicts with the other four

2 and 3 also touch `Builds.ts` or its wiring, but the fix is one line. None with 1 and 5; the step would clash with 1 in `Children.dismiss`.

## Not checked

The counts cover only the paths that the suite reaches; the reasons come from reading. No timing was done.
