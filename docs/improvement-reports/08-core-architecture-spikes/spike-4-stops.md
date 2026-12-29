# Spike 4: take stopping out of the host

## On main after PR #75

**New verdict: it still works, but it is no longer urgent. Land it last, as one change, or leave it. Do not land Transitions alone.** PR #75 already took the best part, the decisions, out as pure functions. What is left to gain is locality: the waits and the limits of a stop in one file, away from the rest of the host. This section replaces the verdict below; the rest of the report describes the first base.

Base: 15dcda7 plus `stack-full.patch`. Patch: `4-stops.v2.patch`, which holds only this change and applies on that stack.

### Measured

| | Stack | Transitions alone | Transitions and Stops |
|---|---|---|---|
| `Host.ts`, lines | 1,334 | 1,280 | 992 |
| `makeHost`, lines | 1,121 | 1,069 | 782 |
| Lines in `src`, added / removed | | 108 / 64 | 492 / 377 |
| Tests | 1,451 | 1,451 | 1,455 |
| Full check | not rerun by me | green | green |

- `Transitions.ts` has 96 lines and `Stops.ts` has 357. The source as a whole grows by 115 lines, mostly the interfaces written out by hand.
- `Host.d.ts` and `index.d.ts` are identical to those of the stack.
- No existing test was changed. `test/world.ts` also returns its `plugins` map.
- Four direct tests in `test/stops.test.ts`. Each of four mutations failed at least one: no parking, a take-over that keeps the old drive, a provider that does not wait for its dependents, an undo that moves nothing.

### The interface now

| | First version | Now |
|---|---|---|
| Functions out | 11 | 12, and `told` for the close report |
| Pure exports | `stepOf`, `lostTo` | `stepOf` (`lostTo` is in `Ending.ts`) |
| Callbacks in | `fulfil` | `fulfil` |
| Shared mutable data in | `tally` | none: `Stops` owns it, the host reads `told` |

- **Out:** `alone`, `beginStop`, `resume`, `takeOver`, `undo`, `closeDown`, `clear`, `discard`, `awaitGone`, `ended`, `giveUpOn`, `cleanAgain`. `cleanAgain` is the new one. It came along because a cleanup that runs again also writes `stopped`; leaving it behind would bring the shared data back.
- **In:** `fulfil(w, r, verdict, unchecked?)` does what `verdictOnEnd` came to for the operation in flight. It is `changeFor`, with `unfit` first when the operation meets a state it was not checked against. `Transitions` has its own callback, `follows`.
- **`versionOf`** moved from `Oversight.ts` to `AuditWriter.ts`, next to `RecordDraft`. `HOST_DIED` moved to `Lifecycle.ts`.

Rules that a caller must keep and the types do not check:

1. `resume` takes only a parked stop, and `beginStop` only the present status of the plugin.
2. `closeDown` runs after the host is marked as closing and `closeBegun` is done.
3. `ended` and `giveUpOn` are only for the step that ends the run.
4. `makeStops` comes after `makeRevisions`.

### The questions

**How much is left to gain?** Less than before (judgement). The rules are already tested as pure functions. The gain is that `makeHost` loses 30% of its lines and that parking, take-over and the order of closing can be tested without a host. Against it: twelve functions are a wide interface for 357 lines, nine of them have one call site in the host, and there is no second user.

**Did having 6 first make it smaller?** By one rule, not by functions. The first version needed "set `r.pending` in the same change as `beginStop` or `takeOver`". `pendingOf` derives it, so the rule is gone, and so is the line that kept it in the direct tests.

**Is Transitions alone worth landing?** No. It takes 54 lines out of the host, adds 44 to the source, needs a callback, and the host takes all seven of its functions back in. It allows no test that was not possible before. It pays only as the first step of `Stops`.

### Not checked

- The four new tests cover parking, take-over, order and undo. `closeDown`, `giveUpOn` and `cleanAgain` are tested only through the host.
- No timing or load comparison was made.

---

# The first version, on 34eae9a

**Verdict: do it, but with a different cut from the card.** The section the card names (Host.ts:544-703) is not a deep module by itself. It becomes one when the end of a run moves with it, and when the shared writers move out first. That version is built: one callback into the host, and the full check is green.

Base: 34eae9a. Line numbers are those of the base unless stated.

## The dependency table (measured)

Names that the section takes from the rest of the closure:

| Name | Used at | Kind |
|---|---|---|
| `move` | 561, 565 | shared writer |
| `note`, `about`, `concerns` | 574, 580-581, 611-622 | shared writers; the last two are pure |
| `drop` | 554 | shared writer |
| `lostTo` | 556, 565 | pure |
| `ended` | 702 | callback: what the plugin becomes |
| `giveUpOn` | 689, 695 | callback: recovery |
| `registry`, `plugins`, `revisions` | throughout | modules and data |
| `telemetry.time`, `closeBegun`, two limits | 657-697 | data |
| `overran`, `forced` | 608, 664 | written for the close report |

Names that the rest takes from the section:

| Name | Used at |
|---|---|
| `settle` | 457, 485, 490 (the end of a run); 1178, 1185 (the close) |
| `beginStop` | 715, 819, 1006 |
| `resume` | 1020, 1179 |
| `takeOver` | 1016 |
| `clear` | 400, 419 |
| `stop` | 1175, 1182 |
| `closeStopped`, `stopEnded` | 400 |
| `endOf` | 1154 |
| `awaitDependent`, `untilClosing` | 816 |
| `stepOf` | 1062 |

So the end of a run (444-542) and stopping call each other in both directions: `ended` and `giveUpOn` one way, `settle` the other. They are one subject.

## The cuts compared

| Cut | Functions out | Callbacks in | Judgement |
|---|---|---|---|
| A. The section alone, as in the card | 12 | 5: `move`, `note`, `drop`, `ended`, `giveUpOn` | Shallow. Fails the kill rule. |
| B. Only the waiting (`within`, `stepOf`, `awaitDependent`, `alongside`) | about 4 | 3: `resume`, `giveUp`, `note` | Rejected. Waiting on a parked dependent resumes it, so the wait changes state. |
| C. A, after the writers have moved | 12 | 2: `ended`, `giveUpOn` | Passes, but the mutual calls stay. |
| **D. C, with the end of a run** | **11 + 2 pure** | **1: `fulfil`** | **Built.** |

A, B and C were counted from the table, not built.

## What was built

**`Transitions.ts` (88 lines).** How a plugin changes state, and what records and events say of it: `move`, `note`, `failed`, `shown`, `unregister`, `forget`, `drop`, and the pure `about`, `up`, `concerns`. It has one callback of behaviour, `follows`: what a plugin needs once it waits or is active (stall watch, health check). It also takes `redacted` and the current revision.

**`Endings.ts` (331 lines).** How a run ends: stop, drain, park, resume, take over, force, recovery, and what the plugin becomes.

- Out: `beginStop`, `resume`, `takeOver`, `undo`, `closeDown`, `clear`, `discard`, `awaitGone`, `ended`, `giveUpOn`, `alone`; pure: `stepOf`, `lostTo`.
- Callback into the host: `fulfil(w, r, request, isChecked)`, which does what the waiting operation wants of a plugin at rest.
- Also taken: registry, revisions, transitions, telemetry, options, `closeBegun`, and `tally` (three collections it writes for the close report).
- Now private: `settle`, `cascade`, `within`, `takeBack`, `giveUp`, `alongside`, `awaitDependent`, `stop`, `stopOnce`, `closeStopped`, `stopEnded`, `endOf`.

Rules a caller still has to know:

1. Set `r.pending` to the flight in the same change as `beginStop` or `takeOver`. `resume` does it itself.
2. Pass the status that is current, read under the lock.
3. `ended` follows the close of the scope; `giveUpOn` is only for the step that was to end the run.
4. Both modules are made after `revisions`, at the end of `makeHost`, like `revisions` itself.

This is not a tiny interface. It is deep because of what is behind it: every wait, limit and hand-over of a stop.

## Numbers (measured)

| | Before | After |
|---|---|---|
| Host.ts lines | 1,405 | 1,073 |
| `makeHost` closure lines | 1,188 | 860 |
| Source lines added / removed | | 452 / 362 (net +90) |
| Test lines added / removed | | 111 / 1 |
| Direct tests of stopping | 0 | 4 |
| Places in Host.ts that write `pending` | 8 | 3 |

The net growth is imports, the two typed interfaces and comments; the logic moved almost verbatim. `Host.d.ts` and `index.d.ts` are identical to the base.

**Full `pnpm check`: green, first run.** 6 of 6 tasks, 1,382 tests (1,378 + 4), 37 type tests, no circular import. No existing test changed; `test/world.ts` only got a wider type for its map. `Transitions.ts` is 100% covered, `Endings.ts` 100% of lines and 96.7% of branches.

## Tests without a host: possible

`test/endings.test.ts` uses the real `makeRevisions`, the plain registrations of `world.ts`, real leases and a `fulfil` that only notes. Four tests: parking and resuming; take-over with its own limit; provider after dependent, parking together, force; taking a stop back. The file runs in 0.3 s including imports.

Each rule was broken once, and tests failed each time: no parking (2 failed), take-over keeps the old limits (1), a provider does not wait for its dependents (2), `undo` keeps `pending` (1).

## Where the card was wrong

- It named lines 544-703. The seam is 444-703 plus the shared writers.
- It feared too many callbacks. That is right for its own cut (5) and wrong for this one (1).
- `move` looked like the heart of the host. Only its last lines depend on the host.
- The abort loop and the per-plugin part of the shutdown belong to stopping too. Moving them hides `settle`, `stop` and `endOf`.

## Bugs found

None. The move showed no difference in behaviour in any test.

## Risks

- `Endings` and `Transitions` are typed by `ReturnType`. The house style (Places, Revisions) is a written interface with a comment for each member. The real change should do that: about 25 more lines.
- `tally` is shared mutable data, as before. It would be cleaner if `Endings` answered with it.
- `Transitions` imports `versionOf` from `Oversight`, which is an odd direction. A better home is `Audit.ts` or `Registration.ts`.
- The patch moves about 360 lines, so it conflicts with any open branch that touches Host.ts.
- Guess: state hand-off (behaviour 34) and lazy activation (27) will both change how a run ends, so they should gain from this. Not tested.

**Spec files to touch.** `spec:verify` passes without changes, but the source references would be out of date: behaviours 06, 07, 08, 10, 12, 13, 14 and 23; `traceability.md` (rows 04 to 14 and 23); the `Source` lines in `invariants.md` that name Host.ts for stops; the coverage tables if they list test files; and a change record in `README.md` and `CHANGES.md`. Check `references/gxp/traceability.md` too. ADR-BR-038 itself does not change.

## Conflicts with the other candidates

- **6 (pending): the strongest.** After this, 6 writes are in `Endings.ts` and 3 in `Host.ts` (lines 690, 693, 700 of the patched file). If `beginStop` and `takeOver` set `pending` themselves, as `resume` does, only "awaits build" is left. Do 4 first, then see whether 6 is still needed.
- **3 (partOfChange):** touches `closeStopped`, which has moved. Small; do 3 first.
- **1 (configuration):** `endOf` has moved. Small.
- **2 (audit latch):** nearly none.
- **5 (reconcile):** none in substance; both edit the end of `makeHost`.

## Next steps

1. Land 3, then this one as two commits: `Transitions` first, `Endings` second. The first is useful alone.
2. Write both interfaces out by hand, and let `beginStop` and `takeOver` set `pending`.
3. Move `versionOf`, update the spec sources, add the change record.
4. Decide 6 afterwards.

Patch: `4-stops.patch`, against 34eae9a.
