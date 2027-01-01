# 14 Deeper modules in the core, third round

`packages/core`, 1 January 2027, on main at 5f2535ee. An architecture review proposed five modules to deepen. Each was built in a worktree of its own, with a rule set beforehand ([rules](14-core-deepening-spikes/rules.md)) for when to keep or drop it. What is kept was then put together, as CCR-BR-202 to 206.

## Decisions

| Spike | Decision | New module | Why |
|---|---|---|---|
| [1 depth](14-core-deepening-spikes/spike-1-depth.md) | Drop the module, adopt the fix | none; `internal/inside.ts` holds two values | The three guards have three limits, and do not even travel alike: one goes on through an `emit`, the others must not |
| [2 plan](14-core-deepening-spikes/spike-2-plan.md) | Adopt | `Plan.ts` | It hides what a list changes, in which order, what is held back, and what takes each step back. It is asked without a fake host |
| [3 drain](14-core-deepening-spikes/spike-3-drain.md) | Drop the shared form, adopt the limit | none | Built, and it broke a test of `Generation`: three callers need something of their own |
| [4 hears](14-core-deepening-spikes/spike-4-hears.md) | Adopt the fix | none | `Audience.ts` of round 13 has the question already; a few places did not ask it |
| [5 required](14-core-deepening-spikes/spike-5-required.md) | Drop the shared module, adopt the fix | none | The three callers share a filter of one line |

## Bugs in main

Each has a test that was seen to fail on the source of main, and that passes now. The reports list all of them.

| Bug | Spike |
|---|---|
| A loop from an event through a round of proposals, a configuration or a plugin that wakes, back to that event, has no end | 1 |
| The scope of a listener closes under a running call, when one that it has only told closes it | 1 |
| A listener waits for itself when a participant, or the `final` of a waterfall, closes its scope | 1 |
| A list removes a plugin for an entry that is then refused, as nobody asked about that one | 2 |
| The members of a group are not seen: the group goes although they are needed, or before who needs them | 2 |
| The same list twice gives two results, when the refusal list keeps a plugin off | 2 |
| "undo" does not ask for a reason that only the way back needs | 2 |
| A call of a listener that does not end keeps its scope open for ever, hides why a build failed, and keeps the other finalizers of a closing plugin from running | 3 |
| A listener is interrupted at once while its plugin drains or is parked, though both can be undone | 3 |
| An event in `listens` does not count as a trigger in a warning, in `Plugin.lazy` and in a snapshot | 4 |
| A call succeeds without a `required` extension that goes before its turn | 5 |

## What behaves otherwise now

1. `emitDepthCap` also counts through rounds, configurations and wakes. An application that nests deeper than 16 that way has to raise it.
2. A participant may not have its own registry asked again by a listener that it awaits.
3. A list holds more removals back, and with "undo" it can fail with `ReasonRequired` where it ran before.
4. A call that has begun can die when a required extension goes. What those in front of it have done by then is not undone.
5. A plugin with an `emit` event in `listens` and no other trigger sleeps; `Plugin.lazy` refused it before.
6. When a build has failed or the host closes, the resources of a plugin are released under a call that has not ended after its time. That is told as a failed cleanup.

## All together

| | Main | Together |
|---|---|---|
| Tests | 2,827 pass | 2,878 pass |
| `Reconcile.ts` | 598 lines | 361, and `Plan.ts` 307 |
| To plan the removal of a chain of 400 | 16 to 26 s | 0.2 s |
| To plan 400 without needs, least of 60 runs: remove; install; replace | 19; 6; 11 ms | 19; 8; 16 ms |

Both speeds were measured while other programs kept the machine busy. The least time of each is given, as the medians vary twofold for one source. Flat lists are 2 to 5 ms slower.

1 and 3 met at one place, the finalizer of a listener in `EventBus.ts`, and were joined by hand.

Five models in `formal/` name a function that has changed, and each still stands for it: `Aftermath`, `ListRealm` and `ListTurns` (where the undo comes from), `DispatchWait` (what a dispatch carries), `MemberCall` (where the depth of a member is kept).

## Left open

- Loops that begin a new run each time, such as a listener of an `emit` that restarts a plugin, have no end. To count them would refuse long-lived work what it may do.
- ~~An id says nothing of who has added it: when `tax` goes, another plugin can add a `tax` of its own.~~ `Extensible` has `requiredFrom` for that since CCR-BR-207.
- A list that installs a plugin which the refusal list refuses still keeps a later entry with the same service out. BEH-BR-317 does not say which is meant.
- Whoever awaits a stuck listener, as `parallel` and `check` do, still waits without a limit.
- To install or replace a chain of 400 plugins still takes seconds, in the checks of `Resolver.ts`.

All of these were taken up in [round 15](15-open-spikes.md).
