# Spike 2: how long a dispatch waits for a listener

On main at 55c87972. Each run: `spike-2-table-main.txt`, `spike-2-table-spike.txt`.

## Verdict: KEEP, as `timeout` of the event

`Event.check("billing/posting", { timeout: "5 seconds" })`, and the same on `parallel`, `ask` and `waterfall`. Default: no limit, as today.

**Decided in review:** ADR-BR-057 rejects "`Event.check` with a time limit" in place of `Proposals.decide`. Its reasons are about what takes a decision and stand; this limit only protects the dispatcher. The ADR says so since CCR-BR-208.

## The rule, clause by clause

| Clause | Result |
|---|---|
| DROP if a caller can do the same with `Effect.timeout`, also with a listener that ignores interruption | **No.** With such a listener the caller stays stuck on all four dispatches. In a fiber of its own the caller gets free, but a `waterfall` then runs the operation after the caller was told that it failed |
| One meaning on all dispatches that wait | Yes: how long each listener may take for itself. Time inside `next` is not its own |
| An existing idea carries it | `timeout` of `Proposals` (for each one asked, one second of grace), `stepTimeout` (own time), `Annotation.Deadline` (the earlier counts). One function, `internal/ownTime.ts`, now serves the bus and `Extensible` |
| The default changes nothing | Without `timeout` the bus runs the same `invoke` as before |
| A `check` that ran out of time never passes | It is a defect. Tested for a listener that hangs, and for one that ignores interruption and ends well later |

## The table: who waits today

The participant hangs until a gate opens. The limit, where there is one, is 5 s. "Lets go" can be interrupted, "ignores" is `Effect.uninterruptible`. STUCK: still waiting after 20 s.

| Wait | Limit today | No limit asked, or its own | `Effect.timeout`, lets go | `Effect.timeout`, ignores | Own fiber, ignores |
|---|---|---|---|---|---|
| `parallel`, both kinds | none | STUCK | 5 s | **STUCK** | 5 s |
| `check` | none | STUCK | 5 s | **STUCK** | 5 s |
| `ask` | none | STUCK | 5 s | **STUCK** | 5 s |
| `waterfall`, hangs before `next` | none | STUCK | 5 s | **STUCK**, and the operation runs | 5 s, **and the operation runs later** |
| `waterfall`, hangs after `next` | none | STUCK | 5 s | **STUCK** | 5 s |
| `Host.use` | `timeout`, if given | STUCK; with it 5 s, or STUCK if it ignores | 5 s | STUCK | 5 s |
| `Extensible` | `stepTimeout`, if given | STUCK; with it 5 s, or **STUCK if it ignores** | 5 s | STUCK | 5 s |
| `Broker` | none | STUCK | 5 s | STUCK | 5 s |
| `Proposals.decide` | `timeout`, required | 5 s, or 6 s if it ignores; refused | 5 s | 6 s | 5 s |

- **The lease.** In every case the plugin is held until the call has really ended, and free at once after that. Nothing closes under a call.
- **A `check` never passes late.** With `Effect.timeout`, once the gate opens the caller still gets `TimeoutError`, and the action after the `check` does not run.
- **`Annotation.Deadline`** alone ends none of these waits. That is specified (BEH-BR-291): it only shortens a timeout that is there.
- **Who is told.** A `TimeoutError` names neither the listener nor its plugin, and the bus tells nobody.

With `timeout` on the event: 5 s, or 6 s when the listener ignores its interruption, in every row of the bus. The operation of a `waterfall` does not run afterwards. A caller that is itself interrupted gets free a second later.

## Bug in main

| Bug | Test | On main |
|---|---|---|
| `stepTimeout` does not end the call when the extension ignores its interruption. BEH-BR-168 says that the call MUST end | `safeguards.test.ts`, "an extension that ignores its interruption holds the caller for a second after its time, and its plugin until it ends" | the caller never gets free: `Test timed out in 5000ms` |

`Host.use` with a `timeout` is stuck in the same way, but BEH-BR-084 and 087 ask for that: it waits for the finalizers. Not changed.

The other new test in `safeguards.test.ts` guards against a mistake that I made on the way. It also fails on main, but only because the harness there counts a defect of the old race as unjoined. That is no bug that a user would see.

## Interface

```ts
interface WaitOptions { readonly timeout?: Duration.Input }   // exported; on parallel, check, ask, waterfall; not on emit
// internal/ownTime.ts
ownTime(limit, late: (allowed) => Effect<never>, work: (away: Away) => Effect<A, E, R>): Effect<A, E, R>
```

The defect: `event billing/posting: a listener of example/limits took more than 5s for itself`. It is logged, and told as `listener-failed` with the plugin.

## Decisions

1. **On the key, not on the call.** The owner of the event knows what is long, as for `concurrency`, `failure` and `requiredFrom`. No dispatcher can forget it.
2. **For each listener, not for the whole.** The whole is the caller's budget: `Annotation.Deadline`, which now counts for such an event. It is read as the turn of each listener begins. Once it is past, no further listener is called, and the dispatch ends with the defect.
3. **A defect, not an error of the event.** It is a fault of the listener, as with `stepTimeout`. A caller that has to handle it as a refusal uses `Proposals.decide`.
4. **Grace of one second, no option.** The constant of `Proposals`, now shared.
5. **The operation of a `waterfall` is never left behind.** While `next` runs, no clock of the listener runs, also not that of the grace.
6. **After it is given up, `next` runs nothing.** Otherwise an invoice is posted after the caller was told that it was not.
7. **`stepTimeout` got the same rules**, thus also the deadline. An application that has both a `stepTimeout` and a deadline may see calls end earlier.
8. **Not done:** a limit for `Broker` and `use`, a default for the whole host, a breaker. The rule is about dispatches, and nobody has asked.

## Specification changes

| File | Change |
|---|---|
| `behaviors/16`, BEH-BR-138 | `EventKey` gets `timeout`. "The constructor of every mode but `emit` MUST accept `timeout`, and MUST throw unless it is positive and finite." |
| 16, BEH-BR-142 | add: "With `timeout`, a listener that has taken longer than that for itself in one dispatch, not counting the time inside `next`, MUST be interrupted, and the dispatch MUST end with a defect that names the event and its plugin. A `check` MUST NOT pass then. The dispatch MUST end at most one second later, or one second after the dispatcher's own interruption, even when the listener ignores it. Such a listener keeps its lease until it ends." |
| 16, BEH-BR-143 | add: "The grace MUST NOT run while `next` runs. Once the listener is given up, its `next` MUST run nothing." Settled (4) calls an answer in place of `next` "unbounded": add "unless the event has a `timeout`" |
| 16, Source | add `internal/ownTime.ts` |
| `behaviors/19`, BEH-BR-168 (line 858) | add: "at most one second later, even when the extension ignores it; it keeps its plugin until it ends" |
| `behaviors/30`, BEH-BR-291 | add to the list: the `timeout` of an event and `stepTimeout`, for each listener or extension as its turn begins, with the defect of that timeout |
| `decisions/020` | consequence: an event may limit its listeners; line 80 says "the bus itself is unchanged" |
| `decisions/056` (line 56) | one that ignores its interruption is left behind |
| `decisions/057` | the rejected alternative: "in place of `decide`. An event may have a `timeout` since, which protects the caller and takes no decision" |

`formal/`: `MemberCall.tla` stands for `invoke`, `blamed` and `memberCalls`, and `DispatchWait.tla` for `check`. Both still stand: neither has time in it, a listener that is late is one that crashes, and `invoke` and `blamed` are unchanged. `check-formal-drift.ts HEAD`: 15 models, 0 failures. It compares with HEAD, and nothing is committed, so run it again after the commit. No model covers leaving a call behind.

## Text for the guide

For `plugin-author-guide.md`, after "With no listener at all, every kind succeeds":

> **A listener that hangs holds up whoever dispatches**, for every kind but `emit`. Give the event a `timeout` to limit what each listener may take for itself; the time inside `next` does not count. Then the dispatch ends with a defect that names the plugin, and a `check` lets nothing pass. `Effect.timeout` around the dispatch is enough only while every listener can be interrupted: one that cannot keeps you waiting until it ends. With a `timeout` on the event you wait a second longer at most.

If the bus part is dropped, what a caller can do today for `parallel`, `check` and `ask`, as run in the column "Own fiber":

```ts
const atMost = <A, E>(limit: Duration.Input, dispatch: Effect.Effect<A, E>) => Effect.flatMap(Effect.forkDetach(dispatch, { startImmediately: true }), (fiber) =>
  Effect.ensuring(Effect.timeout(Fiber.join(fiber), limit), Effect.forkDetach(Fiber.interrupt(fiber))))
```

Not for a `waterfall`: a listener that is left behind can still run the operation.

## Checks

- **Mutations:** 10, each caught. "The left-behind listener can still run `next`" first survived, so it got a test of its own.
- **Gates:** `typecheck`, `lint` (0 errors), `circular`, `types` (114 tests) pass.
- **Tests:** 24 files with one worker: 457 passed, 1 failed. That was `unknown-options.test.ts`, which spells out the option names of `check`; `timeout` is added there, and the file passes.
- **Counts:** src +94 -50 in 6 files. 22 new tests: 20 in the new `awaited.test.ts`, 2 in `safeguards.test.ts`.

## Not checked

- The whole suite, and time measurements. Without `timeout` a call costs one comparison more.
- **Listeners that pile up.** Each dispatch to a stuck listener leaves one more call behind, with its lease. `Proposals` has the same, and no breaker (ADR-BR-057).
- **The wait before the list is taken.** A dispatch also waits for plugins that start or restart (`listenersUp`). `timeout` does not limit that.
- The event catalog and other `references/` scripts, as nothing there was edited.
