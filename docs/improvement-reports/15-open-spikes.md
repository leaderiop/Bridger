# 15 What round 14 left open

`packages/core`, 1 January 2027, on main at 55c87972. Each open point of [round 14](14-core-deepening-spikes.md) was tried in a worktree of its own, with a rule set beforehand ([rules](15-open-spikes/rules.md)).

## Decisions

| Spike | Decision | Why |
|---|---|---|
| [1 loops](15-open-spikes/spike-1-loops.md) | Drop, say it in the guide | A loop of new runs and a supervisor whose upstream is down are the same code with the same events. Every guard that sees the one reports the other |
| [2 awaited](15-open-spikes/spike-2-awaited.md) | Adopt `timeout` of an event (CCR-BR-208) | `Effect.timeout` does not free the dispatcher from a listener that ignores its interruption |
| [3 chain](15-open-spikes/spike-3-chain.md) | Adopt | To plan a chain of 400 took 2.4 s and takes 0.07 s. To replace one of 80 on a host took 8.4 s; one of 100 takes 0.4 s, one of 400 3.7 s |
| [4 refused](15-open-spikes/spike-4-refused.md) | Drop, keep a test (CCR-BR-209) | Who comes in place of a refused entry would stay after the refusal, so what runs would depend on when the list was applied |

## Bug in main

`stepTimeout` of `Extensible` never ended the call of an extension that ignores its interruption, though BEH-BR-168 says that it must.

## What behaves otherwise now

- An earlier `Annotation.Deadline` of the caller shortens `stepTimeout`.
- An extension that ignores its interruption is left behind a second after its `stepTimeout`. It holds its plugin until it ends.

## Left open, and closed since

| Point | Now |
|---|---|
| Work that causes its next round through an event kept memory for each round | Fixed (CCR-BR-210). Such work knows its cause by trace id and span id alone |
| `start` with a new name each time kept every finished entry | Fixed (CCR-BR-212). It is forgotten once it is over |
| Each dispatch to a listener that never ends left one more call behind | Limited (CCR-BR-211), also for `Extensible` and `Proposals`: once `limits.listenerConcurrency` of them still run, the next call fails at once |
| Three tests could pass their limit of 5 s on a busy machine | Their limit is 30 s. The others keep 5 s |

Heap in MB after each 1,000 rounds, one run each:

| Loop | Before | After |
|---|---|---|
| build, event, restart | 47.3, 51.2, 55.3, 60.5, 65.4, 70.4 | 42.5, 41.4, 40.7, 40.7, 40.8, 40.9 |
| background, event, restart | 47.2, 51.1, 55.1, 60.4, 65.0, 70.0 | 42.4, 41.5, 40.5, 40.8, 40.8, 40.9 |
| `start`, event, `start`, one name | 39.3, 40.1, 40.7, 41.4, 42.1, 42.9 | 38.6, 38.7, 38.6, 38.6, 38.7, 38.7 |
| `start`, event, `start`, a name each | 39.4, 40.3, 41.1, 41.8, 42.6, 43.5 | 38.7, 38.7, 38.6, 38.7, 38.7, 38.7 |

A restart takes as long as before: 4.5 to 4.9 ms a round for both, three pairs of runs side by side.
