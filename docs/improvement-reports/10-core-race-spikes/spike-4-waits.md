# Spike 4: one module that says whether a wait could ever end

**Verdict: a part.** The module works, but the kill rule removes it: four of its five cases have one caller each, and only one case holds a real rule. Land the tests and two comments. They pin four differences between the checks that no test covered. The spike also found a real gap, which the module would not have closed.

Base: dba884c. Patch to land: `4-waits.patch`. Not to land: `4-waits-full-prototype.patch` (the module) and `4-waits-gap.test.ts` (four tests that fail today).

## Question

Can the seven checks become one question that names the kind of wait and yields the plugin in the way, tested as a table without a host?

Yes, without a flag, a changed assertion or a changed public type. But it is a switch over five separate answers, not one rule.

## What was built

**The prototype.** `Reentrancy.ts` has `callerHere` (step and leases) and `inTheWay(registry, caller, wait)`. All 1,510 existing tests pass with it, plus 8 table rows.

| Wait | What counts | Named in the refusal | Call sites |
|---|---|---|---|
| `close` | step only | the step's plugin | 1 (`mayClose`, run twice) |
| `idle` | step, else a lease | the step's plugin first | 1 |
| `place` (replace with a rollback) | step only | the step's plugin | 1 |
| `configuration` of r | step, only if it is r | r | 1 |
| `end` of r | step and leases, through dependents | r, not the plugin held | 3 |

The `end` rule is already shared: it is `waitsFor(registry, yield* heldHere)`.

**The part to land.** No logic changes.

- A comment in `Host.ts` (`awaitIdle`) and one in `Operations.ts` (the configuration being read) say why these checks differ from the others.
- Three tests: two in the new `reentrancy.test.ts`, one in `operation-rounds.test.ts`.

## Measured

| | Before | Prototype | To land |
|---|---|---|---|
| Source lines added / removed | | 69 / 24 (net +45) | 2 / 0 |
| Places that decide what counts | 7 | 1 switch, 5 cases | 7 |
| Cases with more than one call site | | 1 of 5 | |
| Tests | 1,510 | 1,518 | 1,513 |
| Broken rules that the suite misses (of 14) | 4 | 0 | 0 |

### Mutations

The 14 rules and 5 call sites were broken one at a time in the prototype, each against the whole suite. "Old suite" is every test file but the new table.

| Broken rule | Table | Old suite | Tests to land |
|---|---|---|---|
| close: leases count too | fail | fail | |
| close: never refused | fail | fail | |
| idle: leases do not count | fail | fail | |
| idle: the step does not count | fail | fail | |
| **idle: names a lease before the step** | fail | **pass** | fail |
| place: never refused | fail | fail | |
| **place: leases count too** | fail | **pass** | fail |
| configuration: never refused | fail | fail | |
| **configuration: any step counts** | fail | **pass** | fail |
| **configuration: leases count too** | fail | **pass** | fail |
| end: the step does not count | fail | fail | |
| end: leases do not count | fail | fail | |
| end: dependents do not count | fail | fail | |
| end: names the plugin held | fail | fail | |
| Operations asks only for stops / only for waits / always | pass | fail | |
| `unmounted` never asks / `unmount` never asks | pass | fail | |

The four in bold were broken again in the original code, against the tests to land. The table cannot see the call sites, so it would not replace any host test.

## The smaller alternative: `awaitIdle` uses `heldHere`

**Drop.** It saves no line, and it changes which plugin the refusal names. Today that is the step's plugin, then a lease. In a set the hash decides: with ten sample names, the step came first in 45 of 90 pairs. The old suite does not notice; the new test does. The spec does not say which plugin to name when there are several.

## Every check against the spec

All seven agree with it.

| Check | Spec |
|---|---|
| `Host.ts` `mayClose` | BEH-BR-088 and 105: step only |
| `Host.ts` `awaitIdle` | BEH-BR-040 and 088: both references |
| `Operations.ts` rollback | CCR-BR-052: a build or finalizer, not a lease |
| `Operations.ts` configuration | CCR-BR-052: only the source read for that plugin |
| `Operations.ts` stops and waits | BEH-BR-088: both, through dependents |
| `Children.ts` `unmounted` | BEH-BR-121: does not wait, never fails |
| `Children.ts` `unmount` | BEH-BR-088 and 126: names the child |

## Waits that begin without a check

| Wait | Does the spec want a check? | Today |
|---|---|---|
| A call from a configuration source, itself read for a `reconfigure` by a lease holder or a build | **Yes** | **Gap**, see below |
| `awaitActive` inside a lease on that plugin, or in its own build | Unclear | Waits. Reproduced twice |
| `reconcile` from a build or finalizer that another `reconcile` waits for | No: behaviour 18 says it is not refused | Ends with `buildTimeout` or `closeTimeout` (from reading) |
| The gate and the audit trail, in every call | No: each has its own limit | From reading |
| `use`, `useAll`, `lease`, `abort` | No: they must stay allowed, or wait for nothing | |
| `awaitSettled` | Yes | It is not implemented |

`awaitActive` is unclear because BEH-BR-088 says "any call that would wait for P", but its list leaves this one out, its error type in behaviour 03 has no `WouldDeadlock`, and behaviour 14 leaves the case of a parent's build to `buildTimeout`.

## Bugs found

**1. A configuration source loses what its caller holds.** `CodeContext.ts` gives the run kind `config` the step of the plugin being configured, and no leases. But the source runs while its caller waits for it.

- `host.use(A, () => host.reconfigure("b", "source"))`, where the source calls `host.remove("a")`: the removal waits for the lease of the caller. It fails with `DrainTimeout` after the full drain limit, and `a` stays `stopping`. It should be refused at once with `WouldDeadlock`.
- The same from the build of `p`, with a source that calls `host.restart("p")`: `p` stays `starting` until `buildTimeout`, 60 seconds by default.

BEH-BR-088 asks for the refusal: every fiber that a lease holder forks must carry the lease, and so must every fiber that a build forks and awaits.

A probe that passes the caller's step and leases on as `held` turned both tests green, and the other 1,513 tests still passed. It is one line in `CodeContext.ts`, and is in neither patch.

## What the card got wrong

- "Each combine what the calling fiber runs and holds": three of the seven do, through `heldHere`. Three read only the step. `awaitIdle` reads both, in order.
- "`awaitIdle` works out `heldHere` again by hand": it does not. It keeps an order that `heldHere` loses.
- "New waits must state their kind": nothing makes a new wait ask. The gap above is in what a fiber carries, before any check.

## Risks

- To land: almost none. The configuration test sets `configuring` by hand, as a host reaches that state only in a narrow case.
- The seven checks stay in three files. A new wait can still be added without one.

## Spec files to touch

None for the patch. Fixing the gap needs a change record (`README.md`, `CHANGES.md`), and a word on configuration sources in BEH-BR-088 and INV-BR-016. BEH-BR-088 should also say whether `awaitActive` is meant.

## Conflicts with the other spikes

Tried with `git apply` on dba884c, against the patches as they were at the time:

| Spike | Patch to land | Prototype |
|---|---|---|
| 1 (scheduler) | `Operations.ts`: one comment above a line that it changes | `Operations.ts`, `Children.ts` |
| 2 (facts) | none | `Host.ts` |
| 3 (install, `3-install.patch`) | none | `Children.ts` |
| 5 (rest, and its bug fix) | none | none |

## Checks

Full `pnpm check` green on the patch to land: 6 of 6 tasks, 1,513 tests, 37 type tests, statement coverage 99.66%.

An earlier full check failed, at a machine load of about 108. Two tests timed out ("INV-BR-005, 006, 009" and "BEH-BR-107, 116"), and one new test had a type error, now fixed. The second test also timed out alone in one of two runs under that load, with no logic changed. Both passed in the final run.

**Not checked:** the prototype with the full check (its tests, types, lint and circular imports pass; coverage and `spec:verify` were not run), timing, `prototypes/host-core`, a source that a finalizer's `reconfigure` reads, and whether anybody relies on a source that sees no leases.
