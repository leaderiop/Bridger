# Spike 3: let a build and a close say what they are part of

**Verdict: do.** It is small, changes no behaviour, and takes a rule that five calls had to remember out of the host.
The gain is prevention: no missing wrapping was found today.

## What was built: shape (a)

`partOfChange` is private to `Lifecycle.ts`. `build`, `close` and `closeAgain` wrap themselves.
A new `closeFailed(r, running, failure, clear, limit)` owns the order "end what is left of a failed build, then close".
The host still passes `clear`, because removing children is its job, and still sets the origin with `following`.

The two wrappings of a failed build stay separate (end, then close), as before. `clear` runs inside the first one. That is
safe: the children it stops have registrations, and so correlation fields, of their own.

### Rejected

- **(b) The step brings the correlation of its caller, through the fiber.** Tried as a mutation of `runAs({ kind: "build" })`:
  6 tests fail. Finalizers show the correlation of the *build* (`two` where `three` is expected), and a fiber that outlives the
  build keeps it (`request-1` where `nothing` is expected). Effect hands a finalizer the context of its build, so the value must be
  looked up when it is asked for, in a place that build and stop share. BEH-BR-187 and ADR-BR-054 require both results.
- **(b2) The field moves from `Registration` to `Activation`.** Not built, judged from the types. `closeAgain` runs after the
  activation is over: a `Leaked` status holds only its leaks. It would have to carry the activation just for this.
- **Hiding `BuildFailure.end` completely.** Not built. The host makes one `BuildFailure` itself (`brokeWhileBuilding`), for a
  plugin that reports itself broken during its build.

## Numbers (measured)

| | Before | After |
|---|---|---|
| Host calls that must remember the wrapping | 5 | 0 |
| Host mentions of `partOfChange` | 6 | 0 |
| Functions and types exported by Lifecycle | `partOfChange` out, `closeFailed` in | same count |
| Public exports (`index.ts`) | | unchanged |
| `Host.ts` | | +7 -9 |
| `Lifecycle.ts` | | +17 -11 |
| `attribution.test.ts` | | +15 -1, one new test |

Source grows by 4 lines net. This does not shrink the code; it moves a rule.

## The five removals (measured on the untouched code)

| Wrapping removed | Result |
|---|---|
| build, Host.ts:429 | caught, 7 tests |
| **end a failed build, Host.ts:419** | **missed: all 1378 tests pass** |
| close a failed build, Host.ts:420 | caught, 2 tests |
| close a stopped plugin, Host.ts:697 | caught, 5 tests |
| close again, Host.ts:901 | caught, 1 test |

New test: "BEH-BR-187: also what still runs of a build that took too long, and is told to end". It passes on the old code, and
fails on the old code without the wrapping at 419. After the change, removing any of the four wrappings in Lifecycle, or the
reset at the end of a step, fails at least one test.

## Full check

`pnpm check` exits 0: 1379 tests, 37 type tests, no lint errors, no circular imports, `spec:verify` passes.
Coverage is as in the baseline for all files (99.52 / 97.84 / 99.82 / 99.81).

## What was wrong in the original card

- "No new tests needed" was wrong: one of the five wrappings had no test.
- "Five call sites get simpler" is true but slight. The source gets 4 lines longer.
- The card did not say why the field is on the registration. The comment in Lifecycle now does.

## Bugs found

None.

## Risks and limits

- `registration.correlation` is still a plain mutable field. It now has one writer, private to Lifecycle, but nothing in the
  types stops another. (Fact.)
- A finalizer that runs past its limit finds no correlation, and would find that of a later step of the same registration, such
  as `retryCleanup`. It was so before. (The second half is read from the code, not tested.)
- `closeFailed` and `close` can be confused. Calling `close` after a failed build would skip `end`. The host has one such call.

## What the real change must touch

- Code and test: the three files of the patch.
- `references/core`: no behaviour, ADR or invariant text names `partOfChange` or the field, and `spec:verify` passes unchanged.
  Not checked: whether the process rules want a change record (CCR) and a revision entry for the added test.

## Conflicts with the other candidates

(Judged from the original line ranges, not from their patches.)

- **4, stopping:** touches `closeStopped` (Host.ts:697). Do 3 first: the stop module then takes a plain `close`.
- **1, configuration:** edits other parts of `Lifecycle.ts` and the same import line of the host. Easy to merge.
- **2, 5, 6:** none expected, beyond possible import lines.
- The planned state handoff (BEH-BR-345 to 353) adds `export`, `upgrade` and `import` steps, which BEH-BR-187 says must see the
  correlation too. That is where a self-wrapping Lifecycle pays off. (Expectation.)

## Recommended next steps

1. Apply the patch as one small change, before candidate 4.
2. If it is not applied, still take the new test: it covers existing behaviour that nothing checks today.
