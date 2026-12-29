# Spike 5: what "has come to rest" means to each waiter

**Verdict: drop the named question, and land the bug fix found on the way.** `restOf` asks for the first outcome of an activation, not for rest. A parked stop and a cleanup that runs again both come after that outcome, so a wait that begins in time meets neither. The second of the two waits did not begin in time. That is a real bug with three symptoms, one of which is a call that never returns.

Base: dba884c. Patches, each on its own against the base; apply one, not both:

- `5-rest-bugfix.patch`: the fix and its test.
- `5-rest.patch`: the same, plus the comment that replaces the named question, plus a test for a rule that nothing covered.

## Question

What should `Operations.restOf` mean for a parked plugin and for one whose cleanup runs again? Can that be one named, exhaustive question beside `isBusy`? Do the four waits on `changes` share something?

## What the spec requires

BEH-BR-049: `replace` with a rollback waits "for the new activation's first outcome". At `active`, `waiting`, `dormant` or `disabled` it completes; at `failed` it rolls back once and waits for "that activation's first outcome". `rollback` is "restored" when the previous definition is not `failed`.

- **Parked:** only a plugin that was up can park, so its outcome was `active`. The call must be over by then.
- **Cleanup runs again:** the plugin was `failed` before that. That was the outcome, and how the cleanup ends does not change it.
- **Discarded build:** no outcome yet. The spec does not say so in words; the code goes on waiting, and that is kept.

## The bug

The rollback was made, then its outcome was put on record, and only then did the second `restOf` begin. The record needs an identifier from the application's `IdGenerator`, which is an Effect and may take time. Whatever happened to the plugin meanwhile was taken for the first outcome. It needs an audit sink and an `IdGenerator` that takes longer than what follows the start.

| What follows the start of the old definition | Spec | Before | After |
|---|---|---|---|
| A `remove` whose stop parks | "restored" | **the call does not return** until somebody takes the stop up | "restored" |
| It breaks while it runs | "restored" | "failed", with the runtime failure | "restored" |
| It did not start and leaked; `retryCleanup` then succeeds | "failed" | **"restored"**, for a definition that never ran | "failed" |

While the first one hangs, the plugin's fallback also stays held, and with it its reserved services.

The fix: the wait begins in the step that makes the swap, and is joined after the record. The records and their order do not change.

## What did not break

The first wait begins in the step of the swap already. It gave the right answer in all of these:

- remove, disable and restart, each begun 0 to 39 turns after the start, from the caller, from an event and from a snapshot, with a child in use and a drain of 1 ms, so that the cascade parks too;
- a background task that fails 0 to 39 turns after it began;
- each of the first 25 identifiers held back in turn;
- a caller with `MaxOpsBeforeYield` 3 and 10. With 1 the probe gave no usable output.

A `remove` during the build can make the call wait for up to `drainTimeout`, if a child of that build is in use. It ends by itself.

## Why the question is dropped

- It has one caller. After the fix, the wait met these states in the core suite: queued, building, clearing, active, closing, waiting, disabled, broken, leaked. Never draining, parked or cleaning.
- Two mutants, "parked ends the wait" and "cleaning goes on waiting", pass all tests. No probe reached those cases after the fix either, so a function that lists them would describe states that do not occur.
- The comment says it in one line: "It never meets a parked stop or a cleanup that runs again: the plugin was up or had failed before, and that has ended the wait."

So the kill rule is met.

## The four waits on `changes`

| Wait | Reads | Over when | Then |
|---|---|---|---|
| `handleOf.awaitActive` | live state of one plugin | up, failed or gone; a stop is still pending | fails with why |
| `awaitIdle` | the snapshot itself | nothing moves in it | yields that snapshot |
| `restOf` | live state, and whose definition it is | first outcome, or no longer its own | yields the failure |
| `dismiss` | live state and fate | gone, stays, or the closing host is through | nothing; may begin again |

No shared wait is worth having. What they share is taking a stream until a condition holds, which is one line. The conditions differ because the questions do.

## Measured

| | Before | After (`5-rest.patch`) |
|---|---|---|
| Lines in `src`, added / removed | | 7 / 4 |
| Named questions in `Registration.ts` | | none added |
| Symptoms of the bug | 3 | 0 |
| Tests (full run) | 1,510 | 1,512 |
| `pnpm check` | not run on the base | green, first run, 6 of 6 tasks, none cached |

The number of tests before is the one after, less the two new ones. No existing test changed.

## Mutations

| Broken rule | New tests | Old suite |
|---|---|---|
| The wait begins after the record (the bug) | caught | **survives** |
| A stop ends the wait (a discarded build counts as an outcome) | caught | **survives** |
| The wait is a child of the step's fiber | no | caught, 5 tests |
| A build ends the wait | caught, 2 | caught, 19 |
| Another definition does not end the wait | no | caught, 1 |
| Removal does not end the wait | no | caught, 2 |
| The failure of the rollback is not told | caught | caught, 1 |
| Parked ends the wait | survives | survives: not reached |
| Cleaning goes on waiting | survives | survives: not reached |

## Where the review card was wrong

- It took `restOf` for a third answer to the question of `isBusy`. It asks something else: what came first, not what is so now. The name and the old comment ("comes to rest") invite that; the fix rewrites the comment.
- It put the problem in the unexplained cases. The problem was when the wait begins.
- "Speculative" was right for the question, but there was a bug beneath it.

## Risks

- The wait still reads live state, once for each revision. It is right because the host wakes it before anybody who waits for the lock can make the next change. That was tested, not proven.
- The second `restOf` runs in a detached fiber now. It ends with the outcome, with another definition, with the plugin, or with the host's last revision.

## Spec files to touch

`behaviors/07` needs no new rule for the fix. It could say that a discarded build is no outcome. A change record goes in `README.md` and `CHANGES.md`.

## Conflicts with the other four

Judged from their questions, not from their patches.

- **1 (scheduler): real.** It touches the guard's waits in `Operations.ts`. Land the fix first; the scheduler must then wrap the wait inside the step.
- **4 (waits that never end): small.** It edits `Operations.ts` and `Children.ts`, not these lines. A parked rollback is no case for it.
- **2 (facts once): small**, in `Operations.ts` only.
- **3 (installation):** none.

## Not checked

- Whether the bug can occur with the default `IdGenerator`. It did not in the runs with a sink: 20 timings for the parked case, one for the runtime failure.
- `dormant`: not tried.
- `5-rest-bugfix.patch` alone had the type check and the new test, not a full `pnpm check`; the full check ran on `5-rest.patch`, which contains it.
- `prototypes/host-core` was not looked at.
