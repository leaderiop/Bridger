# Spike 6: guard the operation in flight like the state

## On main after PR #75

**Verdict: still do it. The derivation holds, and the case is slightly stronger.** Patch: `6-flight.v2.patch`, on top of 15dcda7 plus `stack-small.patch`. It replaces `6-flight.patch`; the sections below describe the first round.

**Does it hold?** Yes. The probe ran again over all 1,447 tests of the new base, before the port. While draining or parked, `pending` is always the stop's own `drive` (2,447 of 2,447 sightings). It differs only while a failed build is cleared (42) and for the stop of a discarded build (451, all closing); `awaitedBy` covers both. No plugin's own flight ever drove its stop without being `pending`.

**Is it still worth it?** Yes, for one source of truth, not for size:

- PR #75 left all 8 places in Host.ts that write `pending`. They go to 0, with 4 that write `awaitedBy`.
- PR #75 moved four of the places that read it into Ending.ts. Those verdicts depend on `pending` and `status` agreeing, and nothing enforces that.
- Its new tests show the risk: `ending.test.ts` and `legality.test.ts` pair `pending` with an unrelated `drive`, which a host never does. That cannot be written any more.

| | |
|---|---|
| `src` | +72 −54 (Host.ts +17 −26) |
| Tests | +49 −22, one new: 1,448 |
| Full gate | all 6 tasks pass, 37 type tests |
| Mutations | the four rules broken once each: 2, 31, 10 and 68 tests fail |

- **Test changes:** a helper `ask` in `world.ts` puts an operation in flight the way a host does. No expected verdict changed. In `ending.test.ts` one case now builds a fresh plugin for each state, as the operation no longer outlives a change of state.
- **Behaviour:** no known difference, as the bug fix is in the stack.
- **Order:** after 2, 3, 5 and the bug fix, before 4. Not tried together with 1.

---

## Verdict: do, but not as the card says

Do not guard `pending`. **Remove it.** For a plugin that stops, the field only repeats what the stop's `drive` says already. It can be derived, so the two can no longer disagree.

Land the bug fix below first; it is separate.

## The invariant

Measured with a temporary probe after every commit, over all 1,378 tests (about 51,000 registrations seen). Nothing broke it. "Own flight" is a flight whose target is the plugin itself.

| Status | `pending` | `drive` | Where it arises |
|---|---|---|---|
| waiting, queued, active, failed (all three), disabled | never | none | |
| building | none, or unsettled | none | an operation that waits for the build ("awaits build") |
| clearing | none, or unsettled | the host's, never `pending` | the same, once the build has failed |
| draining, `pending` set | unsettled | **is** `pending` | stops, resumes, overtakes |
| draining, none | | another plugin's flight, or the host's | cascade, runtime failure, unmount, close of the host |
| parked, `pending` set | settled | **is** `pending` | its drain ran out |
| parked, none | | another plugin's flight, settled | it stopped for a provider |
| closing, `pending` set, normal stop | unsettled | **is** `pending` | a stop that got through |
| closing, `pending` set, discarded build | unsettled | the host's | the operation waited for a build that nobody wants now |
| closing, none | | another's or the host's | |

- `system` is independent: an operation that resumes a stop of the host has `system: true` and its own flight.
- `pending.settled` is true only while parked.
- A stop driven by the plugin's own flight without `pending` never occurred. That makes the derivation safe.

## What was built

- `Registration.pending` is gone.
- `pendingOf(r)` answers the question. It switches over every state: the drive if that is the plugin's own flight, else `awaitedBy`.
- `awaitedBy` sits only on `Building`, `Clearing` and `Stopping`. It holds the one case that no drive tells: an operation that waits for a build.
- `awaitBuild(lock, …)` is the one way to set it on a build, with proof of the lock.
- `pendingIn(r, status)` asks the same of a state the plugin is about to enter. The `state-changed` event needs that.

### Rejected

- **(a) Readonly `pending` with guarded setters.** About six lines. It proves the lock, which nobody violated, and still allows `pending` and `drive` to disagree. Not built.
- **(b, literally) `pending` on every variant that can have one.** It still repeats `drive` while draining and parked. Not built.
- **(c) Leave it, documented or asserted.** Safe, and the fallback if you do not want this change. The table above would be the comment.

## Numbers

| | Before | After |
|---|---|---|
| Places in Host.ts that write `pending` | 8 | 0 |
| Places that write what replaces it | | 4: two calls of `awaitBuild`, two that carry `awaitedBy` along |
| Host.ts | | +20 −28 |
| All of `src` | | +69 −51 |
| Tests | 1,378 | 1,379 (+32 −10 lines) |

So the code grows by 18 lines, mostly the helper and comments. The gain is one source of truth, not size.

Full `pnpm check`: 6 of 6 tasks pass, 1,379 tests, 37 type tests, 0 lint errors. The 2 lint warnings are in files this does not touch.

Mutations: breaking the take-over, the hand-over at a discard, the hand-over at a failed build, or the target check fails 2, 30, 9 and 67 tests.

## Bug found (it was there before)

After `remove` has ended, code of that run which still calls `Runtime.install` is told `Conflict { pending: "dependency-loss" }`. The spec (behaviour 14, CCR-BR-063) requires "activation-over". After `disable` and `restart` the answer is right.

- **Cause:** a plugin that is gone keeps the status `stopping` of its last stop, and `mount` reads that.
- **Proof:** a new test fails for `remove` on the untouched source and passes with a one-condition fix.
- **Patch:** `6-flight-bugfix.patch`. It applies to main and also on top of the refactor.

## The one difference in behaviour

In exactly that buggy case the refactor alone answers "remove" instead of "dependency-loss". Both are wrong. With the bug fix in first, there is no known difference.

## What the card had wrong, and surprises

- It called this prevention only, and proposed the same discipline as `status`. The field was mostly redundant.
- The tests for legality set `pending` beside an unrelated drive, which a host never does. Three places there and one in the resolver tests now build the real state. All assertions are unchanged.
- Clearing `pending` when the host closes had no visible effect: no test noticed when it was left out, and every reader asks about the closing host first. It is not carried over.
- A building status cannot be replaced by a copy, because the build itself writes to that object (`config`, `place`). So `awaitBuild` changes it in place.

## Other mutable fields

From reading, not by experiment.

| Field | Same treatment? |
|---|---|
| `def`, `override`, `fallback` | Not here. They change together in `changeFor`; look at them with candidate 1 |
| `bond` | Not needed: a union already, written at one place, inside a commit |
| `childGone`, `signal` | No: one write site each, both under the lock |
| `discardedFailures` | No: a counter |
| `configuring` | No: it is released outside the lock on purpose (`endTurn`) |

## Conflicts with the other candidates

- **4 (stops): strong overlap** in `beginStop`, `resume`, `takeOver` and `giveUpOn`. Do 6 first: stopping then no longer writes a field of the registration, which should make its interface smaller (a guess).
- **1 (configuration):** small overlap in `endOf` and Reconcile's `changeFor`.
- **3 (steps):** neighbouring lines in `clearFailed`.
- **2, 5:** none expected.

## Risks and documents

- `pendingOf` relies on two rules: only a flight has a target, and a plugin's own flight drives it only while it is in flight. The new test covers the second.
- Future behaviours that start a stop under a flight must give it the right target.
- `spec:verify` passes without a document change. The real change still needs a CCR entry in `references/core/CHANGES.md`, and "Source" notes where behaviours 04, 08 and 14 name `Registration.ts`. The GxP companion's pins probably need an update too (not checked).

## Next steps

1. Land `6-flight-bugfix.patch` with its CCR.
2. Land `6-flight.patch`, before candidate 4.

## Not checked

The prototype in `prototypes/host-core`, the formal model, and behaviour under real load.
