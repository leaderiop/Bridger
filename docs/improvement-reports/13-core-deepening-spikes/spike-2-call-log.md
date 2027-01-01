# Spike 2: the writer makes the record of a call

**Verdict: KEEP.** `CallLogWriter` owns room, identifier, caller, times and fate. A caller hands it the call and says what the end of it is called in the log.

| Clause of the rule | Result |
|---|---|
| `Slot`, `reserve`, `fill` leave the interface | Yes. So do `unavailable`, `callerOf`, `isoOf` and `Draft` |
| No caller can hold room without giving it back | Yes. Callers never see room. Ten ways for a call to end are tested, each followed by a count of the room |
| The synchronous path fits without a flag | Yes: a second method, `duringSync`. A call that turns out to have given an effect has no end, so no entry |
| The writer is tested directly | Yes, 18 tests without a host |
| DROP: it has to know of denial, defects or grants | No. `endOf(exit)` and the policy "drop" for a denied call stay in `Calls.ts` |
| DROP: the forms share less than they add | No. They share room, queue, loss, caller and times. Only the order of steps is written twice |

The cost: 33 more source lines, and 1 to 2 µs more per recorded call.

## What callers had to know

| Before | After |
|---|---|
| `reserve` gives a slot or a text | `during` fails, `duringSync` throws |
| A text goes through `unavailable`, which also counts | nothing |
| Fill or free, exactly once, on every path | nothing |
| Await `done`, interruptibly, only if filled | nothing |
| A fate other than "recorded" goes through `unavailable` again | nothing |
| Draw the identifier after the room and before the call | use the one that is handed in |
| Read the caller and two clocks, in four places | say `{ since }`, or what is known |
| Under "drop", none of this: `offer` | one argument |

`Calls.ts` turns the failure into a defect, `OfferCallEntry.ts` lets it through, the synchronous path throws it.

## Interface

    onFailure; selected(capture); counts()
    during(policy, of, call: (callId) => Effect, endOf: (exit) => CallEnd): Effect<Exit, CallLogUnavailable>
    duringSync(policy, of, call: () => A, endOf: (exit) => CallEnd | undefined): A
    offer(told, when?): Effect<void>
    insist(told, when?): Effect<void, CallLogUnavailable>

## Bugs in main

All in `call-log-faults.test.ts`, all seen to fail on the source of 5ef5f732 and to pass with the patch. Names start with "BEH-BR-279:".

| # | Bug | Test |
|---|---|---|
| 1 | The clock fails once after a call under "refuse" has run: its room is lost for good. With `queue: 1` every later call is refused. Both paths | a call that dies once it has run ... gives its room back |
| 2 | The timer of `record` fails once: the loop dies. Nothing is recorded any more, and callers under "refuse" wait for ever | an entry whose time limit breaks has failed ... |
| 3 | The logger throws once while a lost entry is logged: the same end of the loop | a logger that breaks keeps no entry from being recorded ... |
| 4 | The logger throws while an entry is dropped: the call dies, though "drop" must not change its outcome | a call keeps its outcome when its entry is dropped ... |
| 5 | The clock fails as the host closes: the close skips its wait and its clean-up, and the loop is left running | a close whose clock breaks once / for good (2 tests) |
| 6 | A call that had room ends while the host closes: the close waited only for the entry that was last when it began, and dropped this one at once. Needs no fault | a call that ends while the host closes gets its time ... |
| 7 | `IdGenerator.next` never answers for an entry without an identifier (synchronous call): the log stands still without a limit | an identifier that does not come holds up the log no longer ... |
| 8 | A call that waits for its identifier cannot be interrupted, and keeps its room | a call that waits for its identifier can be interrupted ... |

1 to 5 need a clock or logger that throws; `defects.test.ts` already holds the host to that (BEH-BR-107, 116). 7 and 8 need a generator that hangs; BEH-BR-210 speaks only of one that fails. For 5, the test on main adds the actor and times that the old `offer` wanted. On main, 8 fails by timing out.

**Refuted:** room is not leaked by an interruption. On main the region from `reserve` to `fill` cannot be interrupted, and the wait comes after. A generator that fails is no defect either: the default one steps in.

## Changes that are no bug fix

- A call that is interrupted while it waits for its identifier has not begun, and has no entry. Before, it had one: "interrupted". With a generator that answers at once nothing differs.
- Without a log, a denied effect no longer draws an identifier that nobody sees.
- `insist` takes room before it reads the fiber; before it was after. Nobody can see that.

## Measurements

| | Main | Spike |
|---|---|---|
| `CallLogWriter.ts` | | +128 −58 |
| `Calls.ts` | | +22 −56 |
| `Captures.ts`, `OfferCallEntry.ts` | | +11 −14 |
| Source in all | | +161 −128 |
| Tests | 2,718 | 2,745 (18 of the writer, 9 of faults), all pass |
| Effect, "drop" | 4.7 to 5.5 µs | 5.9 to 6.9 µs |
| Effect, "refuse" | 49 to 63 µs | 45 to 77 µs |
| Synchronous, "drop" | 1.8 to 1.9 µs | 2.7 to 2.8 µs |
| Synchronous, "refuse" | 1.8 to 2.0 µs | 2.7 to 3.6 µs |

Time per call, median of 9 rounds of 5,000 calls, range of 3 runs, `record` does nothing. Other spikes ran on the machine: "refuse" with an effect is too noisy to tell apart; the other rows are slower in every run.

Checks on the final state: typecheck, tstyche (114), lint with house style and Effect diagnostics, circular, vitest: clean. No existing test was touched.

## Mutants

26 by hand, run against `call-log*.test.ts` and `capability.test.ts`: 24 caught. Among them: no return of room (both forms), rooms of running calls not counted, room after the call, fate ignored, the call or the wait not interruptible, a denied call under "refuse", one wait only at close, no rescue at close.

Two survive:
- `enqueue` does not release the room itself: `ensuring` does so right after. It only matters if the fiber yields between the two, when one call too many could be refused.
- `insist` without its uninterruptible region: it has no step that waits before the entry is queued. The region guards against a yield there.

They were run before a last edit that puts `drafted` into one object literal; the code they change is the same.

## Risks

- Bug 6: each entry that comes during the close has a time of its own, so a close can take longer than one `timeouts.callLog` when calls with room keep ending. Only calls that had room before the close count, so it ends.
- A call whose own clock fails still dies, and its entry is missing without being counted. As on main.
- `endOf` is the caller's code in the region that cannot be interrupted. Today it is pure.

## Spec files that an adoption touches

- `references/core/behaviors/29-capability-grants-and-call-log.md`: BEH-BR-279 (the limit covers the identifier; each late entry has its time at close; a failing clock or logger; when a call begins) and the acceptance checks.
- `references/core/invariants.md`, INV-BR-052: its source names `reserve`.
- `references/core/traceability.md` (the two test files), `references/core/CHANGES.md` (a CCR), and the revision lists that go with one: `references/core/README.md`, `references/core/roadmap.md`, `references/gxp/README.md`, `references/gxp/appendices/core-interface-map.md`.
- ADR-BR-044 stays true. No model in `formal/` names these files.

## Not checked

- `check-formal-drift.ts` ran and says 0 failures, but it compares commits, and nothing is committed here. No model names the four files.
- `formal/check.sh` and the spec gates did not run.
- `AuditWriter.ts` has the same kind of loop and close. By reading, bugs 2, 3 and 5 may exist there; not tested.
- A logger that throws in the warning of `selected` still breaks that capture, as on main. By reading only.
