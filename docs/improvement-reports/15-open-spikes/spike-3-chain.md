# Spike 3: a chain of 400 plugins

On main at 55c87972. Patch: `spike-3-chain.patch`, `packages/` only. `Plan.ts` is not touched, so spike 4 has it to itself.

## Verdict: KEEP

| Clause of the rule | Result |
|---|---|
| Each answer is the same as before | Yes. 48,000 random worlds (4 seeds), old code beside new code: no difference. See below |
| To plan a chain of 400 takes under 100 ms | Yes, by the least of the runs: install 61 ms, replace 68 ms (main: 2,369 and 2,359). Remove 27 ms (main: 95). A first, cold plan took 68 to 81 ms in three of four rounds, and 166 and 192 ms in the one where the machine was busiest |
| Flat lists and a single install are not slower | Yes, see the table. A single install at the end of a chain is faster |
| No index that somebody has to remember to update | Yes. What is remembered lives inside one call of `waitsAmong` or `isComingBack` |
| DROP if it needs state that can disagree with the registrations | It needs none |

## Where the time went

The guess in the task was wrong. The checks of `Resolver.ts` took about 180 ms of a plan of 4,100 ms.

| Part of a plan on main, chain of 400, with the profiler on | Install | Replace |
|---|---|---|
| `waitsAmong` of `internal/ordered.ts`, called by `ordered` | 3,700 ms | 3,883 ms |
| `rehearsal` with all its checks | 177 ms | 176 ms |

`waitsAmong` asked for each plugin all that goes before it, and asked that anew for each. Each question looks through the whole list, so the work grew with the third power of the length.

## What was changed

1. `internal/ordered.ts`: `waitsAmong` only needs to know which items are on one cycle. One pass tells that for all (Tarjan), and it asks `before` once for each item. This is nearly all of the gain.
2. `Resolver.ts`, `cycleThrough`: the path was copied at each step down. It is now put together on the way back, and only if there is a cycle. 162 to 114 ms of the plan, with the profiler on.
3. `Observation.ts`, `isComingBack`, and its caller `changeOf` in `Aftermath.ts`: see the next section. This is no part of planning.

## The finding beside the plan: replacing a chain never ends in practice

The plan is not what makes `replace` of a chain slow on a real host. Before each change `changeOf` asks for all that needs the plugin whether it comes back. Each answer asked the same of its provider, with nothing remembered, and looked at the whole chain again at each step.

| Replace a chain of, whole call | 30 | 60 | 100 | 400 |
|---|---|---|---|---|
| Main | 87 ms | 846 ms | 14.7 s | not run; by the growth, more than an hour |
| Spike | 77 ms | 189 ms | 135 ms | 3.9 s |

A run with the profiler, with changes 1 and 2 but without this one, took 14.4 s, of which 13.1 in `changeOf`. This runs while a change is decided. The fix has the form that `isUnsettled` next to it has already: one answer for each plugin, until the next change. It can be left out of the patch without harm to the rest (`Observation.ts`, `Aftermath.ts`, one test in `aftermath.test.ts`), but then `replace` of a chain stays as it is.

## Measurements

To plan, in ms: least of 4 rounds, main and spike in turn, load 28 to 47. Flat: 60 runs a round. Chain: 1 run a round on main, 12 on the spike, so that the least favours the spike a little; the cold runs above are the fair comparison.

| | Main | Spike |
|---|---|---|
| Flat: remove; install; replace | 17.4; 5.9; 9.5 | 17.3; 6.0; 9.9 |
| Chain: remove; install; replace | 95; 2,369; 2,359 | 27; 61; 68 |
| `checkInstall` of one more, flat; at the end of a chain | 0.019; 0.362 | 0.018; 0.245 |

The whole call on a real host with 400 plugins, until it is idle, in ms: least of 3 rounds, load 43 to 58. The rounds differ up to fourfold, so read only large differences.

| | Main | Spike |
|---|---|---|
| Flat: install; replace; remove | 270; 553; 296 | 274; 550; 278 |
| Fan: install; replace; remove | 494; 823; 332 | 295; 578; 374 |
| Chain: install; replace; remove | 3,711; not run; 745 | 1,569; 3,941; 922 |

Plan and carrying out on the spike, 400 plugins, one run with the profiler, in ms. The profiler itself is in "whole". "Checks again" is what each operation checks when it is its turn, on the real registrations; for an install it contains the checks of the plan.

| | Whole | Plan | Checks again |
|---|---|---|---|
| Flat: install; replace; remove | 718; 1,090; 431 | 29; 28; 42 | 53; 67; 0 |
| Fan: install; replace; remove | 740; 693; 361 | 49; 50; 23 | 42; 50; 0 |
| Chain: install; replace; remove | 645; 1,935; 519 | 102; 84; 45 | 142; 171; 0 |

That run was made before the last change to `waitsAmong`, with a small change in `Plan.ts` that had the same effect and is taken out again. Most of the rest is the snapshot after each change, and for the chain `relyingOn` (706 of the 1,935 ms).

## That the answers are the same

The old `Plan`, `Resolver`, `ordered`, `Observation` and `Aftermath` were copied beside the new ones and asked the same. Each world has up to 7 plugins in two realms, in every state, with no, one or two providers of a service, children, groups with members in another realm, disabled ones, and a `replace` in flight with something to fall back to.

| Asked | Compared | Seen among the answers |
|---|---|---|
| `checkInstall`, `checkAgain` | tag and all fields of the error | 11,335 cycles, paths of 1 to 6; 42,596 double providers |
| `planOf` | steps, actions, undo, `usersOf`, successors, rejected with reasons | 1,004 cycles; 5,436 removals held back; up to 10 steps |
| `waitsAmong`, `ordered`, `placed` | the whole result, in order | random graphs with cycles |
| `isComingBack`, `changeOf` | the answer, the names in order | 26,786 that come back |

In 63 cases `isComingBack` overflowed the stack in both: the generator also makes registered plugins that form a cycle, which a host refuses. Four wrong versions of the new code were each found by this comparison. It needs the old code, so it is not in the patch.

## Tests that stay

| Test | On main |
|---|---|
| `ordered.test.ts`: each waits for those before it but the ones on a cycle with it (400 random graphs, against `reachable`, which is the definition) | passes |
| `ordered.test.ts`: looks at each item of a chain as often in a long one as in a short one | `expected 250.5 to be 3` |
| `plan.test.ts`, BEH-BR-156: what each needs is not looked up again for all that come after it | `expected 41.6125 to be less than 17.92` |
| `resolver.test.ts`, BEH-BR-020: the path of a cycle is the first that leads back, without the ways that do not | passes |
| `aftermath.test.ts`, BEH-BR-068: counts all that comes back of a chain, and asks about each of them once | `expected 2092.5 to be less than 41.4` |

They count questions and not time, so a busy machine does not fail them. Mutations: three in `waitsAmong`, one in the path, and two in who comes back (nothing remembered; asked anew for each) were each caught by one of these. They were run just before the last edit of `waitsAmong` (it asks `before` once), which left the changed lines as they were.

## Decisions

- A list of the providers by service in `planOf` was built and taken out: once `waitsAmong` asks once, it changes nothing that can be measured.
- Nothing is remembered from one step of `rehearsal` to the next. It would save about 40 ms, and each step would have to say what it makes wrong.

## Specification

Nothing to change: no requirement says how long a plan takes, and no answer differs. `formal/Aftermath.tla` and `formal/DispatchWait.tla` name `changeOf` or `isComingBack`; both still stand for them, as only the repetition is gone.

## Counts and gates

- Source: +55 -27 lines in 4 files. Tests: 5 more, one new file.
- 27 test files of `packages/core` that concern the change, one worker: 1,290 pass.
- `pnpm typecheck`, `pnpm lint` (0 errors), `pnpm circular`: pass. `pnpm types` was not run, as no public type changed.

## Left open, not checked

- The plan still grows with the square of the length: about 0.4 s is to be expected for 1,000 in a chain. Not measured.
- `relyingOn` is now the largest part of replacing a chain.
- `waitsAmong` calls itself once for each plugin along a chain. `ordered` was fine with 6,000 in a chain in the worst order. `cycleThrough` and `place` did the same before.
- Main was not run with `replace` of 400 in a chain on a host.
- The whole suite was not run.

## Added in review: a third place, in the wait of a list

The times above were not what a plain `reconcile` takes: on a real host the replacement of 200 took 7.2 s on the spike, and 400 did not end in time. `awaitedOf` (`Wanted.ts`) asked for each plugin of the list for all that needs it, after each change. `relyingInTurn` (`Resolver.ts`) gives of each only what those before it have not led to, in one call and with nothing kept. `awaitedOf` and `shortOf` now share the function for it.

- Old and new side by side on 6,000 random worlds x 9 kinds of wait: the same plugins in the same order, the same who falls short.
- On a real host, all kept patches together, load 28 to 48, one run: 100, 200, 400 in a chain: install 0.2, 0.5, 1.0 s; replace 0.4, 1.1, 3.7 s; remove 0.1, 0.2, 0.4 s. Main for 80: replace 8.4 s.
