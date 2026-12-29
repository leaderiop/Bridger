# Spike 1: Stops sees a child off

**Verdict: land.** It passes the kill rule, but the gain is smaller than the card said. `Stops` keeps 13 members, and `Children` goes from four steps to two, not one. The best result is the table test: it covers a rule that no test checked.

Base: 32dbda8. Patch: `1-child.patch`.

## Question

Can the removal of a child be a verdict that `Stops` carries out in one step, while the bond, the record and the wait stay in `Children`?

Yes, with three arguments: the writer, the child and its drive. No flag and no callback.

## What was built

- **`verdictOnRemoval(status)`** in `Registration.ts`, beside `verdictOnClose`: `forgets`, `stops`, `waits` or `lets end`, by an exhaustive switch.
- **`Stops.seeOff(w, child, drive)`** carries it out and replaces `awaitGone`.
- **`Children.dismiss`** sets the bond, writes the record, calls `seeOff` and waits. Its switch on states is gone.

The drive is still the child's own, from `alone`: it never parks, and takes leases back after `drainTimeout` (ADR-BR-038, items 4 and 5). Nothing became a cascade.

## Measured

| | Before | After |
|---|---|---|
| Source lines added / removed | | 35 / 18 (net +17, limit 25) |
| Members of `Stops` | 13 | 13 (`seeOff` for `awaitGone`) |
| Steps that `Children` takes to stop a child | 4: `alone`, `beginStop`, `awaitGone`, `drop` | 2: `alone`, `seeOff` |
| Switches on `status.state` in `dismiss` | 1 | 0 |
| New tests | | 14: 12 table rows, 2 of `seeOff` |

No existing assertion and no public type changed.

### Mutations

| Broken rule | New tests | `children.test.ts` (57) | Original suite without `ending` and `stops` (1,432) |
|---|---|---|---|
| A leaked child is left alone | fail | pass | **pass** |
| A build is not waited for | fail | pass | **pass** |
| `waits` does nothing | fail | fail | not run |
| An active child is not stopped | fail | fail | not run |
| A child at rest is not dropped | fail | fail | not run |

- **Leaked:** a real gap. Such a child would stay installed, and its removal would wait for ever (from reading).
- **Build:** perhaps no gap. A build has no leases to take back and is discarded when it ends, so a host may never show the difference.

## Can `cascade` share it?

No, only the question. `cascade` drops children at rest by `isAtRest`, gives `dependency-loss` as the reason, and leaves the waiting to `alongside`. Sharing the step would need a reason and a flag, which the kill rule forbids. The table test now also asserts that `forgets` and `isAtRest` agree in all 12 standings.

## What the card got wrong

- "Children takes one step, not four": two. The bond holds the drive, so `Children` has to make the drive first. Moving that into `seeOff` would need `by` as a fourth argument.
- It suggested `Ending.ts`. The verdict reads only the status, so it belongs beside `verdictOnClose`.

## Smaller alternative, not built

Use `isAtRest` in `dismiss` and keep the rest of the switch there. That removes the repeated check for fewer lines, but leaves the states without a table test.

## Bugs found

None.

## Risks

- `seeOff` needs the bond set first, since events read their reason from it. The interface comment says so; the types do not.
- `verdictOnRemoval` spells out what `isAtRest` answers. Only the test ties them.

## Spec files to touch

A change record (`README.md`, `CHANGES.md`), and a look at the Source lines of behaviour 14, `traceability.md` (BEH-BR-121 to 128) and `invariants.md`. They name whole files, and those still hold.

## Conflicts with the other spikes

From the files each candidate names, not from their patches:

- **2 (ending):** the same interface and return line in `Stops.ts`. Small.
- **3 (core):** tests that wire `Stops` by hand. Small.
- **4 (record):** the same lines of `dismiss`. Land this first.
- **5 (close):** the `Stops` interface, if `told` goes.

## Checks

Full check green: all parts, 1,496 tests. An earlier run failed because the mutation script was still editing the same files; it was thrown away.

**Not checked:** timing, `prototypes/host-core`, and whether the build mutation can be seen in a host.
