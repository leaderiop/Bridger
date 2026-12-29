# Spike 1: one scheduler for every step and wait

**Verdict: land.** Builds, stops and the waits of calls and cascades go through one internal interface of two functions, and the production adapter is one line. No existing assertion changed, and one race test now names its interleaving. The lock, the gate and the leases stay outside it, so the two race tests named first in the brief cannot be rewritten through it. Patch: `1-scheduler.patch`, against dba884c.

## Question

Can every build, stop and wait of BEH-BR-178 start through one internal interface, with a production adapter that runs each at once and a second one that holds each until it is stepped?

## What was built

- **`src/Scheduler.ts`** (15 lines). `begins(kind, plugin)`: until a build or a stop may begin. `waits(on, waiter, wait)`: runs a wait until its waiter may go on. `atOnce` is the production adapter. A `Context.Reference` that the package does not export brings another one in; `makeHost` reads it once and hands it to four modules.
- **`test/held.ts`** (61 lines). The holding adapter: `hold`, `pending`, `step(name?)`, `all`. A test sets its host up at full speed, then holds. The end of the test lets everything go.
- **`test/scheduler.test.ts`**, 10 tests. Two of them are the rewritten race.

It differs from the prototype in two ways:

- **It answers "you may go on" instead of taking the body of a step.** So `begins` sits inside the race that already ends an overtaken stop, and a stop that was overtaken before it began leaves the list by itself.
- **There is no `ready` function.** A step is always ready; a wait is ready once what it waits for has come. The adapter knows both.

### Which waits fit

| Wait | Through the seam |
|---|---|
| A stop, or a removal of a child, on a dependent (`awaitDependent`) | yes |
| A cascade that takes a parked stop up again | yes, as a wait that is ready at once |
| A stop on a child whose cleanup runs again | yes |
| A call on a stop, a cleanup or an earlier call (`decide`) | yes |
| The fallback of a `replace` on the new definition (`restOf`) | yes |
| `unmount`, or the end of a sub-scope, on the child (`dismiss`) | yes |
| A stop on its own leases | no: BEH-BR-178 calls this a suspension, which ends a step |
| A caller on its own or a joined result | no: it only hands the answer over, nothing is decided after it |
| The close on all plugins (`Close.stopAll`) | no: the host waits, and a `PendingStep` needs a plugin as `waiter` |
| `awaitIdle`, `awaitActive` | no: BEH-BR-178 wants a test that awaits them without stepping to wait for ever |
| A build on a place | no: it is on no plugin |
| The lock, the gate, the audit sink | no: they are not in BEH-BR-178 |

The waits fit because the code already looks at the state again after each one. Holding an answer back is then harmless.

## Numbers (measured)

| | Base | Patch |
|---|---|---|
| Calls of the scheduler in `src` | 0 | 7, in 4 modules: 2 for steps, 5 for waits |
| `src` lines added / removed | | 59 / 28 (15 of them the new file) |
| Existing test files touched | | 5, for one new input each |
| Existing assertions changed | | 0 |
| Branches in `src` on which adapter it is | | 0 |
| Tests | 1,510 | 1,520 |
| `pnpm check` | not run; the suite is green | green, 6 of 6 tasks |

### The race that was rewritten

The original is `faults.test.ts:42`, "a parked child whose removal has begun can only go, whenever the abort comes". An abort has to fall between the removal of the child and the moment that takes its parked stop up.

| | Original | Through the seam |
|---|---|---|
| How it finds the gap | tries 0, 1, 2 and 3 turns | holds "app waits for app/kid", then aborts |
| Turns that hit it, of 0 to 12 | 1 (turn 1), on base and patch | always |
| Four harmless turns added before the removal's change | **fails** | passes |
| The rule itself broken | fails | fails |

The tests in the brief are out of reach:

- **`gate.test.ts:144` and `:172`** race the caller or the close against the approval. While the gate decides, nothing is pending (measured: `pending` is `[]`). The race is over the lock and the audit record.
- **`faults.test.ts:18`** needs the shutdown to queue for the lock before the removal does. The seam does not order the lock (from reading).

### Mutations

Each rule was broken once and the whole suite was run.

| Broken once | Failing in the new tests | In the old suite |
|---|---|---|
| Builds skip the seam | 3 | 0 |
| Stops skip it | 5 | 0 |
| An overtaken stop stays held | 1 | 0 |
| The wait for a dependent skips it | 2 | 0 |
| A parked stop is taken up without a turn | 1 | 0 |
| The wait for a cleaning child skips it | 1 | 0 |
| The waits of a call skip it | 1 | 0 |
| The fallback's wait skips it | 1 | 0 |
| The unmount's wait skips it | 1 | 0 |
| The host ignores the scheduler it is given | 9 | 0 |
| The package exports the scheduler | 1 | 0 |
| The production adapter does not wait | 0 | 115 |
| An abort of a child on its way out is allowed | 1 | 3 |

The old suite cannot see whether something goes through the seam, as expected: in production that changes nothing.

## The kill rule

- **(a) Production branches on the adapter:** no.
- **(b) Existing assertions change:** no.
- **(c) No race test gains:** one does. It is one, and not one of those named in the brief.

## What the review card got wrong

- "Stops: 6 places, Builds: 3": those are uses of `w.after`, which also carries signals, the stall watch and health checks. Of the steps, stops needed **one** place, inside `stopOnce`, and builds one. `w.after` did not change.
- "Operations and Children fork too": those forks are not steps. What matters there is their waits.
- "Whether every wait fits is unproven": all fit that a plugin has on a plugin. The table lists the rest.
- "Tests name an interleaving, not a delay": only for races between steps. Races for the lock or the gate still count turns.

## Bugs found

None in the source. One thing looked like a bug and is the spec: the same abort is refused with `remove` before the stop is taken up and with `dependency-loss` after it (BEH-BR-074). The original test accepts either, as long as `remove` comes up once.

## Risks

- **Two gaps in the spec.** A cleanup that runs again (`retryCleanup`) is neither a build nor a stop, so it goes on without a step. A build without a place is not in `pending`, though BEH-BR-178 says a transition that has begun must be listed.
- **What `TestHost` still needs.** `owner` and `correlationId` of a `PendingStep` are not passed: a build does not keep which operation made it ready. The order here is that of arrival at the scheduler; the spec orders by the arrival of the root call, then by realm and id.
- **A held step has already shown its state.** The snapshot says `starting` or `stopping`, and `build-started` is out, before the step is taken. Drain and build limits count from the step, not from the call (from reading).
- **Steps that change nothing.** The end of a child's sub-scope gives two waits with one name, one of which only enforces the limit.
- **A failing test can hang.** If an assertion fails while an uninterruptible wait is held, the test times out and vitest shows the timeout instead of the assertion (seen). `TestHost` should let go when the test fails.
- **A stop that dies and begins again asks for a second turn** (from reading).
- **The way in is ambient.** A host made by code that runs inside `Bridger.make` of a test host would get the same scheduler.

## Spec files to touch

- `behaviors/21-testing-host.md`: BEH-BR-177 can name `Scheduler.ts` as Source; BEH-BR-178 needs answers for `retryCleanup`, for queued builds, and for "a drain" as a wait, which it also calls a suspension.
- `traceability.md`, and a change record in `README.md`. `spec:verify` passes without them.

## Conflicts with the other spikes

Judged from their subjects; I have not seen their patches.

- **2 (each fact once):** the parameter lists of `makeBuilds` and the calls in `Host.ts`. Mechanical.
- **3 (installation module):** `Children.mount` and `Host.ts`; this patch touches `dismiss` and the wiring. Mechanical.
- **4 (re-entrant waits):** the closest. Both wrap the waits in `Operations.decide` and `Children.dismiss`. The order matters: a wait gives its place back outside, and is held inside.
- **5 (`restOf`):** the same line of the guard in `Operations`. If `restOf` moves, the `scheduler.waits` around it stays at the call.

## Checks

`pnpm check` on the final source: 6 of 6 tasks, 1,520 tests, no lint or type error, no circular import, coverage 99.66 % of statements and 98.1 % of branches. The patch applies to a clean dba884c.

## Not checked

The cost in production (one more effect for each step), a whole-suite run on the holding adapter, `confluence.test.ts` with a random order of steps, and the other four patches together with this one.
