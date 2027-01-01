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

## Left open

- Work that causes its next round through an event keeps memory for each round, 0.7 KB for a `start` and 4.6 KB for a restart, until the chain ends: each round is a span below the one before, as BEH-BR-116 asks. Should `background` and `start` begin a trace of their own, linked to their cause?
- `start` with a new name each time keeps every finished entry for as long as the plugin runs, though its comment shows that use.
- Each dispatch to a listener that never ends leaves one more call behind, with its lease. There is no breaker.
- Two tests of `overtaken.test.ts` take 0.7 to 1.8 s alone, and can pass their limit of 5 s on a busy machine.
