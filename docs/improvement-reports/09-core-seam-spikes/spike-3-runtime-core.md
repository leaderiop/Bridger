# Spike 3: wire the runtime core in one place

**Verdict: land a part.** Do not land the module in `src`: it fails the kill rule. Land the cheap part, one shared fixture for the tests and the two Reconcile thunks gone (`3-core.patch`, checked). The rejected module is kept as `3-core.full.patch`; both are against 32dbda8.

## Question

Can one module wire Revisions, Transitions, Stops, Builds, Operations and Children, which stay separate, for the host and for the four direct test files? And do the stand-ins in those tests hide a real difference?

## What was built

**A. `src/Core.ts`** (rejected). `makeCore` wires the six, with `register` and `lending`. `Host.ts` and one test fixture start it; the four tests lose their own `made`.

**B. `test/wired.ts`** (landable). Wires only what all four tests repeated: Revisions, Transitions, Stops and the plain-data world. Each test still says what comes above that (`complete`, `follows`, `fulfil`). Reconcile takes the registry and `between` directly.

## Numbers (measured)

| | Base | A. Core | B. Shared fixture |
|---|---|---|---|
| `Host.ts` lines | 464 | 438 | 464 |
| `src` lines added / removed | | 116 / 50 | 5 / 6 |
| `test` lines added / removed | | 76 / 124 | 57 / 72 |
| Parameters of the new module | | 22 | 3, all optional |
| Members it returns | | 8, six of them whole modules | 7 |
| Of 16 direct tests, changed expectations or setup steps | | 8 | 0 |
| Full check | | green, 1,482 tests | green, 1,482 tests |

### Mutations

Failing tests of the 16 direct ones; "–" was not run.

| Broken once | A | B |
|---|---|---|
| The end of a stop carries out no operation | 8, in 4 files | 3, in 1 file |
| The end of a stop names the wrong trigger | 4, in 3 files | 1 |
| No build begins after a change | 10 | – (the tests supply it) |
| Nothing follows a state (stall watch, health check) | **0** | – |
| No place is lent to a waiting build | **0** | – |
| A stop never parks | – | 2 |

The first row broke different code: in A the wiring in `Core.ts`, in B `Operations.fulfil`. Two wiring faults go unseen by the direct tests even with the real wiring.

## Why A fails the kill rule

- **As wide as what it hides (measured).** 22 parameters in and 8 members out, for about 20 lines of wiring in the host.
- **It cannot be narrowed (judgement).** The host needs about nine functions of it. The tests need others: `beginStop`, `resume`, `takeOver`, `undo`, `mount`. Serving both means returning the modules whole.
- **It costs isolation (measured).** One fault in how an operation ends fails tests of builds, stops and children alike.

## What the stand-ins hide

Each was replaced by the real thing (arm A). Eight tests failed at first.

| Stand-in | Difference from the host | Harm |
|---|---|---|
| `fulfil` in stops and builds | Moves with trigger `operator`; the host says `system` | The logs expect an event no host sends |
| `fulfil` in stops, for a `remove` | Leaves the plugin `disabled`; the host unregisters it | The end state is not a real one; the order it tests is right |
| `firstStatus` in child-removal | The child is up at once; really it builds first | None: a `settle` gives the same result |
| `land`, `put` in operation-rounds | No build runs | Hid a condition, see below |
| `lend`, `leave`, `complete`, `follows` | Do nothing | None seen |

**The hidden condition:** a change that makes a plugin ready must run under a correlation id. The `ask` of operation-rounds gives none. With real builds, the rollback's build died without a word and the call hung until the test timed out. Wrapped in `following(origin)`, it passes. The host always does this, so it is not a bug, but it confirms spike 4's concern with evidence.

## The other alternatives

- **Explicit parameters instead of `...options`:** built within A, not in B. The compiler already limits each module to the fields it declares, so this only lengthens three calls. Not worth landing.
- **The two thunks:** not needed. The registry and revisions exist before Reconcile is made, and the comment that explained them was out of date.

## What the review card got wrong

- "Stand-ins cannot drift" is true of A, but drift had cost only a wrong trigger and one unreal end state.
- "Host.ts keeps only its public interface": it loses 26 lines, and keeps the close, handles and snapshots.
- "One wiring, five callers": the callers do not want the same thing from it.

## Bugs and risks

- No bug found in the source.
- B is small: 15 fewer test lines, and `fulfil` still differs from the host in two tests. Correcting its trigger means changing three expected logs, so I left it.
- **Spec Source lines, for B:** none required; `spec:verify` passes. No file moves and no behaviour changes, so I would expect no change record.

## Conflicts with the other spikes

- **1, 2 and 4:** they edit the same four test files or the parameters of `makeStops`; B leaves one place to adapt. Land B first, or redo it after them: it is mechanical.
- **5:** a close module takes over `told` and `closeBegun`; one line of `wired.ts` changes.

## Not checked

The time A takes, the other spikes' patches together with this one, and whether later modules (state handoff, lazy activation) would change the balance for A.
