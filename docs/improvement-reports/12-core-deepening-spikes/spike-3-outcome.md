# Spike 3: judge what a call wanted in one module

**Verdict: KEEP PART.** The five calls that name plugins and judge them (install and its kind, `requireActive`, a list with "fail", with
"undo", and `onUnchanged: "skip"`) no longer pass whom to wait for and whom to judge: they say what is good enough, and `Wanted.ts` derives
both. Two callers still pass a set and a judge to `Settling.rest`: `giveUp` (Reconcile) and `guard` (Operations). They judge what *ran*, not
what was *named*, over different sets. They now share "rest, revive what failed, look again" (`revive`). `awaitIdle` with `plugins` judges
nothing and stays on `Settling`.

Against the rule: the differences in the table are nearly all required, so the judges could not be merged. A caller picks one of 3 values of
`enough` and one of 3 of `dependents` (5 of the 9 pairs are used). Before, it picked among 9 helpers (`withThoseAfter`, `standingOf`, `withMembers`,
`isAsListed`, `isIn`, `inactiveIn`, `inactiveAmong`, `inactiveOf`, `isHeldUp`) and `onStuck`. The price: 66 more lines in `src` in all.

## The table (runs in `packages/core/test/wanted.test.ts`, on the real functions)

`ok`/`no`: good enough or not. `+`: it still moves, so the call waits for it first. The named plugin:

| State | install, enable | restart, replace, reconfigure, retry | "undo" | "fail", `requireActive`, "skip" | `requireActive` + `dependents` |
| --- | --- | --- | --- | --- | --- |
| active | ok | ok | ok | ok | ok |
| dormant | ok | ok | ok | **no** | **no** |
| disabled by operator | ok | ok | ok | **no** | **no** |
| disabled by refusal list | no | no | no | no | no |
| waiting, provider coming | ok+ | no+ | no+ | no+ | no+ |
| waiting for nobody | **ok** | no | no | no | no |
| starting / stopping | no+ | no+ | no+ | no+ | no+ |
| parked / failed | no | no | no | no | no |
| uninstalled | no | no | **no, but the caller passes over it** | no | no |

"skip" judges in the same way and waits for nobody.

A member of a named group: as above, but one that an operator disabled is ok for all, and one that is gone is not looked for. A dormant member
cannot be: `mount` takes no lazy plugin. If the group itself does not run, "fail" names the group alone and "undo" each member too.
What needs a named plugin: ok for all but `dependents`, which judges it unless it is dormant, disabled by an operator or gone. All but
"undo" wait for it. For install, restart, "fail" and "undo", `Aftermath` judges besides, and waits for, what *ran* when the change was decided.

| Difference | Required? |
| --- | --- |
| install/enable accept `waiting` | Yes, 068: "Of `install` and `enable`, a plugin that is `waiting` ... MUST NOT fail the call" |
| restart etc. accept dormant and off | Yes, 068: "is neither `dormant` nor turned off" |
| `requireActive` does not | Yes, 040: "a `dormant` plugin is not `active`" |
| "fail" does not | Yes, 157: fails when "one of these plugins does not run"; `expectedActive` leaves out lazy and `disabled` entries |
| "undo" accepts dormant and off | Yes, 322: "One that is `active`, `dormant` or `disabled` by a call MUST NOT count" |
| "undo" does not wait for dependents that did not run | Yes, 322: "until no listed plugin, and no member of one, changes by itself" |
| "fail" waits for them without judging | Yes, 157 ("as `requireActive` does") and 040 |
| `requireActive` ends at once at one that waits for the caller; a call that changed something waits for the others | Yes, 040, and 068 (CCR-BR-175) |
| "undo" passes over one that is **gone** | **Unexplained.** 322 is silent. "fail" says `uninstalled` |
| a group that is down: named alone, or with its members | 322 wants each member; 040 is silent |
| "undo" with "skip" succeeds where "undo" alone does not | 159 says so to the letter; it is at odds with 322 |

**Can one list end differently with "fail" and "undo"? Yes, both ways, reproduced through a real host:**

- "fail" succeeds, "undo" rolls back: the list names a lazy plugin that had failed (or waits) before.
- "undo" succeeds, "fail" fails: somebody disables a listed plugin during the wait (required), or removes it (322 is silent).

For the owner to decide, nothing changed: (1) should "undo" succeed when a listed plugin has been removed meanwhile? (2) should
"skip" ask of a list with "undo" what "undo" asks? Today a failed lazy plugin is skipped as in place.

## Interface

```ts
/** What a call names, by its name or by its installation. */
export interface Named { readonly id: PluginId; readonly find: () => Registration | undefined }
/** What is good enough for a plugin, once it is settled. */
export type Enough =
  /** It runs, and of a group all members but those that somebody turned off. */
  | "runs"
  /** It and its members run, or stay off or asleep as they were asked to. */
  | "in place"
  /** The same, or it waits for what may come after it. */
  | "in place or waits"
export interface Wanted {
  readonly named: ReadonlyArray<Named>
  readonly enough: Enough
  /**
   * What needs one of them to run, unless somebody turned that off or it sleeps.
   * "judged": the same is wanted of it. "awaited": whoever goes on finds it as it will stay, however that is. "left alone": the call does not look at it.
   */
  readonly dependents: "judged" | "awaited" | "left alone"
}
/** The changes of one call, and what has become of what it wanted. */
export interface Wants extends Pick<Aftermath, "of" | "ran" | "broken"> {
  /** Waits until neither those that count for `wanted` nor what ran before the changes move any more, or can before the caller has ended. Also tells what the changes have broken. */
  readonly met: (wanted: Wanted, timeout?: Duration.Input) => Effect.Effect<Rest<Told>, HostClosed>
}
export interface Wanting {
  /** For a call that changes nothing: tells who falls short. It ends at once when one that is judged waits for the caller, and does not wait for any other that does. */
  readonly met: (wanted: Wanted, timeout?: Duration.Input) => Effect.Effect<Rest<NotActive["plugins"]>, HostClosed>
  /** For one call that makes changes. */
  readonly ofCall: () => Wants
}
export const makeWanting: (of: { registry: Registry; settling: Pick<Settling, "rest"> }) => Wanting
// Pure, about one revision. `awaitedOf` is exported for its tests alone.
awaitedOf(registry, wanted): ReadonlyArray<Registration>
shortOf(registry, wanted): NotActive["plugins"]
// Operations.ts, for `guard` and `giveUp`: `look` waits, and tells of that same moment.
revive(ask, look: Effect<ReadonlyArray<Down>, HostClosed>): Effect<ReadonlyArray<Down>, HostClosed>
```

`restOf` stays special, and `Settling.ts` is unchanged. `Aftermath.rest` stays below `Wanted`, as its tests call it.

## Numbers

| | Before | After |
| --- | --- | --- |
| Host.ts, lines | 668 | 658 |
| Observation.ts, lines / exports | 218 / 17 | 181 / 10 |
| Reconcile.ts / Operations.ts / Aftermath.ts, lines | 580 / 358 / 70 | 584 / 356 / 73 |
| Wanted.ts, lines | - | 108 |

```
 formal/Aftermath.tla             | 17 ++++++++------
 formal/README.md                 |  6 ++++-
 formal/check.sh                  | 19 +++++++++++++---
 packages/core/src/Aftermath.ts   |  5 ++++-
 packages/core/src/Host.ts        | 44 ++++++++++++++----------------------
 packages/core/src/Observation.ts | 41 ++--------------------------------
 packages/core/src/Operations.ts  | 32 +++++++++++++--------------
 packages/core/src/Reconcile.ts   | 48 ++++++++++++++++++++++------------------
 8 files changed, 95 insertions(+), 117 deletions(-)
```

New files are not in that: `Wanted.ts` 108, `wanted.test.ts` 168, `Wanted.tla` 143, `wanted.cfg` 7.

## Behaviour

- Meant to change: `guard` and `giveUp` judge in the revision in which the wait ended. On main they look after it, so a change by somebody
  else could get in between. The model shows it (`late-look`). I could **not** reproduce it through a host: 1000 interleavings of a competing `retry` or `restart` showed
  nothing. Read it as a guarantee gained, not as a bug proven in main.
- Everything else is the same. A temporary test compared the old helpers with the new functions over every state of a group, a member, a user
  and one behind it (over 20,000 worlds) and found no difference. It is deleted, as it needed a copy of the old file. The filter for
  what the caller holds was not in it; `wanted.test.ts` and the existing tests cover that.

## Open question (reported at first as a bug in main)

On review: the letter of 322 wants the plugin told, but `Aftermath.tla` lets off what others had their hands in (`UndoneRunsAgain`), and an existing test of `who-is-missed.test.ts`
wants "rolled back" for a plugin that is retried and waits as it did before the list. A fix was tried and broke that test; it was taken back. If the letter counts, only those
in `ranBefore` may be told. The owner decides.

BEH-BR-322: "One that does not run then either MUST be in `notUndone`". A plugin fails beside the new version, somebody disables another provider of it, and the
list is undone. The `retry` leaves it `waiting`, and the call says `ApplyRolledBack`, though it ran before and does not now. `giveUp` asks only for those that
are `failed`; `guard` also counts those that wait. Seen on unchanged main first. It is not fixed (the rule of the spikes); `wanted.test.ts` has it as
`it.effect.fails`. The fix belongs in `giveUp`: its second look has to count what was retried and waits.

## Models

| Model | Result | Generated / distinct | Time, 2 workers |
| --- | --- | --- | --- |
| `Wanted` (new), `wanted.cfg` | passes | 1,675,043 / 610,568 | 47 s |
| `Aftermath`, `aftermath.cfg` | passes | 172,303 / 99,541 | 6 s |
| `Aftermath`, `aftermath-held.cfg` | passes | 236,330 / 120,375 | 8 s |

Mutants of `Wanted`, each broken by TLC: `late-look`, `stops-at-stuck` (ToldAtRest); `names-only`, `unawaited-dependents` (JudgedWasAwaited);
`judges-all` (OthersAside); `held-dependents` (OwnFault); `refused-is-off`, `no-lazy`, `no-off`, `no-removed` (Agree); `waits-for-caller` (CallsEnd).
The three `no-...` each drop one exception from `Agree`, so each is a real difference. New in `Aftermath`: `late-look` (ToldAtRest).
Its 9 older mutants still break what they did. No action is idle in `aftermath.cfg` or `wanted.cfg`. `check.sh` and `formal/README.md` have the new lines.

`Agree` compares the two judges in each state at rest. It does not run the same list twice.

## Checks

| Check | Result |
| --- | --- |
| `npx vitest run --maxWorkers=3` | 104 files pass; 2670 tests pass, 1 expected failure (the bug above) |
| `tsc -b` and `tsc -p tsconfig.test.json` | clean |
| `npx tstyche` | 114 pass |
| `lint` | exit 0 |
| `circular` | none |
| `verify-traceability.sh --strict` | 0 failures |

No existing test was changed.

## Not verified

- `formal/check.sh` as a whole: only `bash -n`, and each touched model and mutant by itself.
- `check-formal-drift.ts` compares commits, so it was not run. `applyWhole` is also listed by `ListTurns.tla`, which did not change: a commit needs
  `formal-exempt: ListTurns: applyWhole waits for the same plugins, only who works them out has moved`.
- Coverage thresholds, and CI.
