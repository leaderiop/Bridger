# Spike 5: make Reconcile the whole reconcile

**Verdict: do.** Low risk and small. The gain is a clear seam and tests without a host. It is not less code.
Patch: `5-reconcile.patch`, against 34eae9a, uncommitted.

## Interface built

`makeReconcile(hosting)` returns `(desired, options) => Effect<ReconcileReport, ReconcileError>`. It holds the turn between lists, the plan, carrying out, the ownership check at each action, and the report. The host hands in five things:

| Given by the host | Why |
|---|---|
| `registry` | read at each call; a function, because the host makes the registry later |
| `between` | reads between two changes. Not `locked`: Reconcile then cannot commit |
| `byList` | attribution and records of the list (Oversight) |
| `install` | needs the scope and the caller's `ask`, which the public `install` does not take |
| `operate` | every other operation; the host's existing `asked` fits unchanged |

Only `lendingHere` stays outside, wrapped around the call in the host: it concerns the place of a build, not the list.

## Interfaces rejected

- **One "carry out this action" function.** Four inputs instead of five, but `Action` and `Step` stay in the interface, and the host keeps both the mapping to operations and the ownership rule of BEH-BR-155. That leaves the job cut in half.
- **The public `Host` operations.** They cannot take `ask` (whose record a change belongs to), the scope, or a `find` that is asked again. It would change the records.
- **`diff` still exported for tests.** Not needed: with fake operations, the calls are the steps, and `unchanged` and `rejected` are in the report. Only `leaves` is not visible, and only the rehearsal reads it. So `diff` is private, and its tests go through the one interface.

## Numbers (measured)

| | Before | After |
|---|---|---|
| `Host.ts` | 1,405 lines | 1,362 |
| `Reconcile.ts` | 168 | 234 |
| Internal exports of Reconcile (`index.ts` exports none of them) | 4: `diff`, `Diff`, `Step`, `Action` | 2: `makeReconcile`, `Hosting` |
| Public exports | 4 types | the same 4 |
| src lines | | +94 / -69 |
| test lines | | +162 / -2 |
| Tests | 1,378 | 1,388 |

New tests:
- `test/steps.test.ts`: 9 tests with plain registrations and fake operations. Its tests take about 30 ms in all.
- One test on a real host in `reconcile.test.ts`.
- `world.ts` can now set a `scope`.
- 11 mutations of the rules were tried; each made one of the 9 fail.

**Full `pnpm check`: 6 of 6 tasks pass.** 1,388 tests, 37 type tests, no circular imports. Reconcile.ts has 100% of lines and 99.12% of branches covered. No existing test was changed.

## What surprised us, and what the card had wrong

- "`Diff`, `Step` and `Action` are interface only because the job is cut in half": **true**. All three became private.
- "It is only 47 lines": true, but the host also loses four imported names of Reconcile, `Semaphore` and `ListCall`.
- The host's helper `ownConfig` copied each value again. The list is already copied at the call, so Reconcile now shares one small `overrideOf` with its comparison, and there is one copy instead of two.
- `providersAmong` can reuse Resolver's `isRequiredBy`; only its parameter type had to be widened. The slot rule is then written once. **It costs time:** a list of 200 plugins in one chain took 218 ms instead of 80 ms, 100 took 32 instead of 17, and 50 took 12 instead of 8 (one run each). This runs under the host's lock. Both versions grow faster than the list does.

## Is reading `pending` directly a bug? No.

`changeFor` counts a `replace` in flight during a stop of the host's own; `incoming` (and so `held`) does not. Both are right:
- `incoming` asks what is **reserved now**. Such a `replace` reserves nothing before it is decided (BEH-BR-074).
- `changeFor` asks what is **still to come**. BEH-BR-154 says a pending `replace` MUST always be answered with another.

Shown twice: by a table of seven operations with and without a system stop, and on a real host, where the listed `replace` supersedes the other and the next run reports `unchanged`. The patch adds the comment that CLAUDE.md asks for.

**Bugs found: none.**

Known limit, already pinned by an existing test: with a parked `disable`, a list that wants the plugin on gets `Conflict` every time, until somebody aborts it or carries the `disable` through.

## Risks

- `locked` became `between`. The only difference is that `between` can be interrupted. By reading the code, this step runs where interruption is off, so nothing changes; the existing interruption tests pass.
- A guess: lists of several hundred chained plugins may hold the lock noticeably long. If that matters, keep the old map in `providersAmong`, or compute what each plugin reaches once.

## What the real change must touch in references/core

- `invariants.md`, INV-BR-021 "Source": it names `Host.ts` as the place where actions are issued. Reconcile now issues them through operations of the host.
- A change record in `CHANGES.md`, and the matching rows in `README.md` and `roadmap.md`, as earlier changes have. The commit message may need a `prototype-exempt` line, as recent ones have.
- No behaviour, ADR, event or error text changes. ADR-BR-023 holds.

## Conflicts with the other candidates

- **1, configuration:** `overrideOf`, `isSameConfig` and `configOf` in Reconcile would move there. Easy in either order.
- **2, latch / 3, steps / 4, stops:** no shared logic. Textual conflicts only in the imports of `Host.ts`.
- **6, operation in flight:** Reconcile reads `pending` in two functions; a renamed or guarded field touches them.
- If oversight changes `Ask` or `ListCall`, `Hosting` follows.

## Recommended next steps

1. Take the patch as it is, with the reference updates above.
2. Decide on `providersAmong`: one rule (as built) or speed for long chains.
3. Do it before 1 and 6, as it is the smaller change and moves their call sites out of the host.
