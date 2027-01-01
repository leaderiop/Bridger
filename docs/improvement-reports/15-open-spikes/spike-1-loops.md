# Spike 1: loops that begin a new run each time

On main at 55c87972. No patch: nothing in `packages/` or `docs/` changes.

## Verdict: DROP. There is no guard that meets the rule.

A loop and a supervisor whose upstream is down are the same code, and give the host the same events in the same order. They differ only in whether the outside world ends them. So whatever reports the loop after k rounds also reports a supervisor in an outage of k rounds. What is left is a number that somebody must guess. The text for the guide and the specification is below.

Two things came out of it that are not guards:

1. **`timeouts.build` ends each stuck build, but not the loop** of "build -> awaited event -> install of another". It goes on, and leaves about 4 failed plugins per build limit.
2. **Long-lived work that goes round through an event keeps memory for every round**, legitimate work too. It is the trace: each round is a span below the one before. BEH-BR-116 asks for that, so I did not change it. It needs a decision (see "Found").

## The rule, clause by clause

| Clause | Result |
|---|---|
| Refuses or reports no legitimate long-lived work | Not met by any guard that sees the loops (table 2) |
| Needs no number that an author must guess | Not met. Each needs a count, a rate or a length of time |
| One question in one place | Could be met: a count of causes is 8 lines in 3 files. That does not save it |
| Else drop, and write it down with the case | Below |

## Table 1: the loops, run on main

Each ran until the probe stopped it at 1,000 rounds, or until nothing moved for longer than the build limit (3 s here, in place of 60). "No end" means that it reached 1,000, and up to 8,000 where memory was measured.

| Loop | Listener told (`emit`) | Listener awaited (`parallel`) | Left per round |
|---|---|---|---|
| build -> event -> `restart` or `replace` | no end | ends at 1: `WouldDeadlock` | 4 audit records, 5 host events, about 4.6 KB |
| finalizer -> event -> `restart` | no end | ends at 1: `WouldDeadlock` | the same records and events |
| `background` -> event -> `restart` | no end | **no end**: the stop interrupts the listener, and the restart that it asked for goes on | 4 records, 5 events, about 4.6 KB |
| health check -> event -> `restart` | no end, at the pace of the check | refused with `WouldDeadlock` at each check; the plugin runs on | 4 records; refused: 2 |
| build -> event -> `install` of another | no end | **no end**, in waves (below) | 3 records, 4 events, 1 plugin, 11 to 13 KB |
| `start` -> event -> `start` | no end | no end | no record, no event, 0.7 KB |

**Who is told: nobody.** No warning in any row, but for the builds that run out of time. Other fibers went on in all of them. A round took 0.1 ms (`start`) to 10 ms at a load of 31 to 93, so read those times as rough.

**What already shows it**

| | Shows |
|---|---|
| Audit trail | Build and finalizer loops: all records have one `correlationId` (3,999 of 3,999). Loops through `background` or a health check: a new one each round. `start`: no record at all |
| `Host.events` | Restarts and installs, like those of an operator. `start`: nothing |
| `activation` in the snapshot | The number of runs: 1,000 after 1,000 rounds |
| `stallWarning` | Nothing. It looks after a plugin that stays in one state, and these never do |
| `build-flapping` | Nothing. It counts builds that fail and are discarded |

### Build -> awaited event -> install of another

Nobody had run this. With `concurrency: 4` and a build limit of 3 s:

- 4 builds wait for the 5th plugin, which waits for a place.
- After 3 s all 4 fail with `BuildTimeout`. That frees 4 places, the 5th builds, installs the 6th, and so on.
- After 25 s or so: 41 plugins, 36 of them `failed`, 5 `starting`, and still going.
- So at the defaults it should leave about 4 failed plugins a minute (not run with 60 s).
- Somebody is told here: one warning and one failed plugin for each build.
- With `concurrency: "unbounded"` nothing waits for a place. It reached 1,000 plugins; 809 had failed by time when it was stopped.

## Table 2: what each guard would say

Measured with a throwaway prototype: a count of how often each event is among its own causes, carried also through what starts afresh, and limiting nothing. 200 rounds each.

| | Most requests in one correlation | Event among its own causes | Time between rounds, ms |
|---|---|---|---|
| LOOP build tells, listener restarts | 201 | 199 | 3.9 |
| LOOP the same, a build takes 10 ms | 201 | 199 | 14.1 |
| LOOP work tells, listener starts it again | 1 | 200 | 0.4 |
| ok: worker that emits for ever | 1 | 0 | 1.4 |
| ok: supervisor on `host.events`, restarts after each failure | 1 | 0 | 6.1 |
| ok: supervisor as a listener, build says the upstream is down | **201** | **199** | 4.5 |
| ok: the same, a try takes 10 ms | **201** | **199** | 14.5 |
| ok: the same, waits 10 ms before each try | **201** | **199** | 14.4 |
| ok: supervisor as a listener, a worker lost its upstream | 1 | **199** | 15.5 |
| ok: poller, the listener plans the next run | 1 | **200** | 11.2 |
| ok: queue, the listener starts the next of 200 | 1 | **200** | 0.6 |

Bold: legitimate work that the guard would report. The first two supervisors run the same function as the first two loops. That is the point, not a coincidence: in one the upstream comes back, in the other it does not. The order of their host events was the same.

| Guard | Why not |
|---|---|
| Causal chain, for diagnosis only | It does tell a worker and a supervisor on `host.events` from a loop. It reports every supervisor, poller and queue that goes through an event |
| Restarts of a registration caused by its own run | The same supervisors. It also misses the install loop (each is another plugin) and the `start` loop (no restart) |
| Records in one correlation | The same supervisors, and it misses loops through `background` and `start` |
| Only when it still goes on after `stallWarning` | An outage longer than that is reported. The supervisor runs here lasted 1 to 3 s, so a limit of 1 s would have reported them |
| Only when it goes round fast | Needs a rate. The queue has the pace of the loop: 0.6 and 0.4 ms. The host cannot see whether a listener has waited |

Telling once does not help: the one warning is still false for a supervisor, and comes for each event that is used so.

## Found, and not fixed

**1. A run that is caused by the last one keeps the memory of all before it.** The heap after each 1,000 rounds, collected, with nothing kept by the probe:

| | Heap, MB | Per round |
|---|---|---|
| `background` -> event -> `restart`, waits 1 ms | 47.2, 52.2, 55.9, 60.3, 65.1, 70.1 | 4.6 KB |
| `start` -> event -> `start`, waits 1 ms (a poller) | 39.3, 40.1, 40.8, 41.5, 42.1, 42.9 | 0.7 KB |
| the first kind of loop, listener cut off from the trace | 42.5, 42.6, 40.7, 40.9, 40.9, 41.0 | 0 |
| the second, cut off | 38.6, 38.7, 38.6, 38.6, 38.6, 38.6 | 0 |

- All of it is freed once the chain ends. A poller that goes round each second for ever would keep about 60 MB a day (worked out, not run).
- A heap snapshot shows why: span -> parent -> parent, one for each round, and beside it Effect's `CurrentStackFrame` -> parent. The fibers themselves are not kept.
- To cut it off, the listener needs both: `Effect.withSpan("round", { root: true })` and `Effect.provideService(References.CurrentStackFrame, undefined)`. With the first alone the `start` loop still grew by 0.5 KB a round.
- It is also one trace that never ends, for whoever exports them.
- BEH-BR-116 says that a background fiber and a listener MUST run "inside the span of the operation that started it", and BEH-BR-036 keeps Effect's references. So this is as specified. **To decide:** whether `background` and `start` should begin a trace of their own, with a link to the one that caused them. That changes what every application sees in its traces, and is no part of this rule.

**2. `start` with a name of its own for each piece of work lists all of them for ever.** After 8,000 such starts `inspect` shows 8,000 entries, 1 when the name is the same. Each start copies the list. The comment of `Plugin.Runtime.start` shows that use (`mail to ${to}`). The code means it ("gives way to the next of its name"); whether it should have a bound is open.

## Text for the guide

For `docs/guides/plugin-author-guide.md`, after "An event is not always the right tool". The listener was run with a plugin whose every build emits `Down`: 6 builds, and then it ends.

> **A loop through an event is yours to end.** Here a build says that something is wrong, a listener restarts the plugin, and the build says it again:
>
> ```ts
> yield* events.on(Down, ({ id }) => host.plugin(id).restart())
> ```
>
> The host stops a loop of events inside events (`limits.emitDepthCap`), but not this one. Each restart is a new run, and to the host it looks like a supervisor whose upstream is down. The same holds for a listener that installs another plugin, and for one that starts the work again which told it. Nobody is warned. You see it by the `activation` of the plugin, which keeps rising, and in the audit trail. Work that only starts itself again shows in neither.
>
> Wait between two tries, and give up at some point:
>
> ```ts
> const tries = new Map<string, number>()
> yield* events.on(Down, ({ id }) => Effect.suspend(() => {
>   const n = (tries.get(id) ?? 0) + 1
>   tries.set(id, n)
>   return n > 5 ? Effect.logError(`${id} is down, and 5 restarts did not help`)
>     : Effect.andThen(Effect.sleep(`${n} seconds`), host.plugin(id).restart())
> }))
> ```
>
> Forget the count once the plugin is well again. If only a part of the plugin has to run again, you need no event: use `background` with `onFailure: "restart"` and a `schedule`.
>
> Do not install a plugin from a listener that a build waits for. Each build keeps its place while it waits, so after `limits.concurrency` of them all stand still until `timeouts.build` fails them, and then the next ones begin.

## Specification changes needed

- `behaviors/16-event-bus.md`, BEH-BR-144, after the requirement on the chain (CCR-BR-202), as a note: "**Settled here.** A loop that begins a new run each time has no end, and the host does not tell of it: a listener that restarts or installs a plugin whose build, finalizer or work dispatches the event again, or that starts such work. To the host it is the same as a supervisor whose upstream is down, or a poller. Ending it is its author's part."
- `behaviors/05-activation.md`, BEH-BR-034, after the requirement on `concurrency`, as a note: "A build that waits for a listener which installs another plugin keeps its slot. Once such builds hold every slot they wait for each other until `buildTimeout` fails them. That ends each build, and not a chain in which every build asks for the next."
- `CHANGES.md` and the CCR row in `README.md`.
- Formal: none. No code changed.

## Decisions

1. A supervisor that listens to an event of the plugin counts as legitimate. The guide offers `host.events` for following plugins, but nothing forbids an event, and a plugin that is up and lost its upstream has no failure for `host.events` to show.
2. Nothing was kept of the prototype, also not as a field of a record. A count that nobody reads is not a guard.
3. The growth of memory is reported and not fixed, as the specification asks for what causes it.

## Counts

`packages/core/src`: +0 -0. Tests: none added or removed. No rule was added, so there was nothing to break on purpose. typecheck, lint, circular and types were not run on the worktree, as it is the same as main. The probes passed as tests, and the code for the guide compiles.

Beside this file: `spike-1-probe-loops.test.ts` (table 1 and memory), `-guards.test.ts` with `-causes.diff` (table 2), `-guide.test.ts`, `-chain.py` (the heap snapshot), and their output, `-1.txt` to `-4.txt`. They go into `packages/core/test` to run.

## Not checked

- The slot case with the default of 60 s, and with more than one realm.
- `reconfigure`, `disable` and `enable`, `whenAvailable`, and lazy plugins that an event wakes.
- `check`, `ask` and `waterfall` as the awaited event: only `parallel` was run.
- A host that closes during a loop.
- Memory of the finalizer, `replace` and health check loops.
- Whether cutting the trace in the host, in place of the listener, has other effects.
