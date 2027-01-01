# Spike 1: how deep a fiber is

On main at 5f2535ee. Patch: `spike-1-depth.patch`, `packages/` only. Failures on main: `spike-1-main-failures.log`.

## Verdict: DROP the module, KEEP the fix

There is no module that owns the guards. The three limits stay where they are. What is kept is one correct way for depth to travel, and it fixes eleven cases that fail on main.

| Clause of the rule | Result |
|---|---|
| One module owns all guards | No, and it should not. One counts a chain to a configured cap and names it. One counts each member to 1,000. One refuses a registry the second time. Each has its own message. A shared `enter(kind, ...)` would be three functions behind one name. |
| No list of names in a regex | Met for depth: `DEPTHS` is gone. `KEPT`, which lists Effect's own References, stays (BEH-BR-036). |
| What each kind of work carries is written once | Met: two fields of `Sees` in `CodeContext.ts`, which the compiler asks for in each kind of run. |
| Every mixed loop ends | Not met in full. Each loop inside awaited code or `emit` ends. Loops that start a new run each time do not, as on main (see "Loops"). |
| DROP if they share only how they travel, or need a mode per guard | Both are true. |

They do not even all travel alike. The chain of events goes on through an `emit`, which nobody waits for. The other two must not. So there are two facts, not one: **what has led to this**, and **who waits for this**.

`listeners`, the second half of the old chain, is not depth. It is the second fact: who would wait for itself. That the two were one value is the cause of bug 10.

## Table: guard x kind of work

Measured on main by putting a mark in each guard and reading it in the code that runs. K kept, - lost or afresh. "members" is the old `Inside`, "registries" the old `Collecting`.

| Work | Main: events | listeners | registries | members | Now: events | the other three | Meant |
|---|---|---|---|---|---|---|---|
| listener, awaited | K | K | - | - | K | K | the dispatcher waits for it |
| listener of `emit`, observer | K | K | - | - | K | afresh | 144 wants the chain; nobody waits |
| `final` of a waterfall | K, the dispatcher's | the dispatcher's | K | K | as on main | K, with the listeners around it | 143: those listeners wait for it |
| participant of a round | - | - | K | - | K | K | the caller waits |
| configuration, for a call | - | - | - | - | K | K | the caller waits |
| gate, policy, fingerprinter | K | K | K | K | K | K | the caller waits |
| told: audit, call log, `onClose`, `changes` | K, of whoever made the host | same | same | same | afresh | afresh | one loop serves all; its maker is long done |
| build, and the configuration for it | - | - | - | - | afresh | afresh | part of the change, which several may share |
| finalizers | - | - | - | - | afresh | afresh | part of the stop |
| `background`, `start`, `whenAvailable` | - | - | - | - | afresh | afresh | outlives the call |
| health check | - | - | - | - | afresh | afresh | the host's own timer |
| held event of a woken plugin | starts at 1 | - | - | - | K | afresh | 251: "with the semantics of `emit`" |
| Broker, Extensible, `optional`, streams | K | K | K | K | K | K | they run in the caller's context |

The rows for participants and held events come from the tests, not from the mark. Broker and `optional` were read, not run with a mark. All other rows are now pinned in `code-context.test.ts`.

## Bugs

All in `packages/core/test/depth.test.ts`. All 11 fail on main's source.

| # | Bug | Test | On main |
|---|---|---|---|
| 1 | event -> round -> same event has no end | 144: "a round of proposals inside a dispatch counts on" | 61 rounds (the test stops it), expected 3 |
| 2 | A registry is asked again through a listener that its participant waits for; 236 wants a "defect" | 236: "is not asked again by a listener" | `failures: []` |
| 3 | round -> `emit` -> round has no end | 236: "that no participant waits for" | 14 rounds and going, expected 4 |
| 4 | member -> round -> event -> member has no end, for methods and streams | 144, 168: "a loop through a member" | 61, expected 17. Main stops at the method, so the stream was not seen to fail |
| 5 | The chain is lost in code that gives a configuration | 144: "the code that gives a configuration" | "done" in place of the refusal |
| 6 | The chain starts anew for the event that woke a plugin | 144, 251: "the event that woke a plugin" | nothing reported |
| 7 | A participant closes the scope of the listener that waits for it: that waits for itself | 140: "that a participant closes the scope of" | no answer before the clock moves |
| 8 | The same from `final` of a waterfall | 140, 143: "by what it runs with `next`" | timed out, also after 1 minute of test time |
| 9 | A listener registered inside another cannot end itself: its finalizer saw who waited at registration | 140: "registered in another one" | timed out, as 8 |
| 10 | A listener is NOT waited for when one it only told closes its scope: the scope closes under running work | 140: "one that it has told" | "scope closed" at once |
| 11 | A host made inside a round has an audit sink that may never ask that registry | 192: "what a host tells an audit sink" | "is asked by one that it is asking" |

10 is the worst: resources close while they are in use. 8 and 9 look like a wait with no end: the drain time of 30 s had passed, and then the code interrupts the call that it runs in and waits for it. 11 is rare.

## Loops, run on both

| Loop | Listener awaited | Listener told (`emit`) |
|---|---|---|
| configuration -> event -> `reconfigure` | `WouldDeadlock` | main: no end. Now: ends at 16 |
| build -> event -> `restart` | `WouldDeadlock` | no end, both |
| finalizer -> event -> `restart` | `WouldDeadlock` | no end, both |
| build -> event -> `install` of another | stuck after 5: each build slot waits for the next. Both. `timeouts.build` should end it; not run | no end, both |
| `start` -> event -> `start` | no end, both | no end, both |

Those without an end begin a new run each time. I left them: to count them, a worker would carry the depth of the call that started it for as long as it lives, and be refused legitimate work. This is the same as a plugin that runs `Effect.forever`. The install loop does add a plugin each time.

## Interface (internal)

```ts
// internal/inside.ts
CurrentDispatchChain: Reference<ReadonlyArray<string>>      // what has led to this
interface Waiters { listeners; registries; members }        // who cannot end before this does
CurrentWaiters: Reference<Waiters>;  nobodyWaits
```

`CodeContext` has `startsAfresh` and `asDeepAsCaller`. `HeldEvent` has a `chain`. `closedContext.ts` loses `DEPTHS`. No public type or option changes.

## Decisions

1. **An `emit` keeps the chain and drops who waits.** A listener nobody waits for may ask the registry again. Main allows it too; the cap ends a loop.
2. **An awaited listener of a participant may not ask that registry.** Main allowed it. This can now refuse code that worked because it ended by its data. 236 says "MUST be a defect", and says it of a direct call already.
3. **Builds, finalizers, background work, health checks and what is told start afresh.**
4. **`final` does not count its own waterfall in the chain.** It is the dispatcher's code, so a walk down a tree of 20 is fine. But its waiters include the listeners around it.
5. **The cap now counts through rounds, configuration and wakes.** An app with more than 16 dispatches nested that way is newly refused. `emitDepthCap` raises it.

**Leaks.** Plugin code that reads its raw context by private id can see these values, now also in participants: ids of events, registries, listeners of the caller. Main shows the same to listeners and ports. In-process code is not isolated (ADR-BR-027), so I did not hide them.

## Specification changes needed

- `behaviors/16-event-bus.md`
  - BEH-BR-144, add: "The chain MUST go on through whatever a listener waits for: a round of proposals, a configuration that a call reads, the gate, the capability policy and the fingerprinter; and through an `emit`. A build, a finalizer, `background`, `start`, `whenAvailable`, a health check and what the host only tells MUST start with an empty chain."
  - BEH-BR-140, in place of "from within a call of that very listener": "by code that a call of that very listener waits for. A listener of `emit`, or one that observes, is not waited for by whoever dispatched."
  - BEH-BR-143, add to `final`: "A close of the scope of a listener around it MUST NOT wait for that listener."
- `behaviors/26-versioned-contracts.md`, BEH-BR-236, in place of "A participant that collects from": "A participant that collects, itself or through code that it waits for, from a registry it is being asked by MUST be a "defect". A listener of an `emit` is no such code."
- `behaviors/27-manifest-and-lazy-activation.md`, BEH-BR-251: the held event also has the chain of the dispatch, and is delivered with it.
- `behaviors/22` (BEH-BR-192) or where `told` is described: it carries no depth of whoever made the host.
- `decisions/020-typed-event-bus.md`: an amendment. `CHANGES.md`, `README.md` (the CCR row), `traceability.md`.
Formal: two models name code that changed. The list comes from `driftOf` of the repository. None needs a new state, by my reading; TLC was not run.
- `DispatchWait` (`EventBus.ts: begin`): only what the dispatch carries changed, not the wait.
- `MemberCall` (`internal/nested.ts: nested, nestedStream`; `EventBus.ts: invoke`): the limit per member and its place are the same.

## Counts

| | |
|---|---|
| `packages/core/src` | +71 -50 |
| Tests | 2,827 to 2,838. None removed. `code-context.test.ts` shows two more facts per run; the old ones are unchanged |
| Mutants | 19 by hand, all caught |
| Gate | typecheck, types (114), lint, circular, vitest (120 files): all pass |

Speed, best of 3 runs of a noisy machine, spike and main in µs: `parallel` to 5 listeners 62 and 66; `emit` 58 and 68; `collect` from 5 participants 161 and 170; a member with 5 extensions 123 and 146. This only rules out a large loss.

**Repeated runs.** At 13:33 `git stash` mixed the files of spike 3 into this worktree for a short time. After that I restored my source from my own stash commit and compared it with `RECOVER-spike-1-src.patch`: same lines. The failures on main, the mutants and the speed were run again after that; the gate ran only after it. The table of marks and the loops ran before, when the source was mine.

## Not checked

- `formal/check.sh`, coverage, `spec:verify`.
- A host that closes during any of these loops.
- This patch and spike 3 both edit the finalizer of `register` in `EventBus.ts`, so they will conflict there.
