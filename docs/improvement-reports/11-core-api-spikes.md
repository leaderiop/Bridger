# 11 The API for authors

`packages/core` and `packages/kit`, 29 December 2026, on `core/author-api`: the work of the spikes on main at e70a7ba, thus with lazy plugins, principals, policies, grants and the call log (#90 to #96). A review of the API made fifteen recommendations. Each was built in a worktree of its own, with a rule set beforehand for when to drop it. What held was put together, and then given the cleanest shape instead of the smallest change.

The seven reports beside this page describe the single spikes. Where one shows another shape than this page, this page counts.

## What came of it

| Recommendation | What it became |
|---|---|
| 1. Lists and tenants | A list is that of one realm: `reconcile` of its handle. An entry that names a realm is refused |
| 2. A watcher that switches off a rule | `Event.check` for rules, whose results nobody reads, and `Event.ask` for questions, whose listeners give an `Option`. `serial` is gone |
| 3. `replace` without a configuration | `replace(plugin, NextConfig.value(…))` or `NextConfig.source`, checked before anything stops |
| 4. Two copies of a key | `KeyMismatch`, wherever a key is used, also for the services of the base and for interceptions |
| 5. Empty messages | Every public error says what its fields hold |
| 6. A stop that runs out of time | It is undone as a whole, with its dependents and children. `onDrainTimeout`: "abort", "park" or "revoke" |
| 7. Volatile fields that go stale | `value` lacks them, in the type and at run time |
| 8. Guides that do not run | Every example is compiled and run by a test |
| 9. Typed configuration | Typed lists, unknown fields refused, `Desired.overlay` tells what is unmatched |
| 10. `definePlugin` | `@bridger/kit`, one form |
| 11. Test host | #90, and faults that reach every plugin |
| 12. Did it start? | `awaitSettled(refs)`, and the reason in `inspect` |
| 13. Shared lists | #91, and whoever uses an entry holds its plugin |
| 14. Versions | #93, with a message, and `Bridger.base` in place of a second list |
| 15. Observers and decisions | `events.observe`. A decision of several plugins is a recipe of 17 lines |
| Events of one tenant | The event says its realm; without that it is for all, as before |

Dropped: `host.plugin`, `Desired.entry`, typed handles, an API for decisions.

## The rule behind the shapes

One option has one meaning and one type. So there is no `boolean | {…}`, no text that stands for a value (`"source"`, `"stay-failed"`), and no second list beside the first (`baseContracts`). What a caller has to decide has a name: `NextConfig`, `StopOptions`, `rollback`.

## Faults that putting it together brought to light

- **A parent closed under its child.** A build that failed did not wait for its child when a plugin that used the child was draining for a call that itself waited for the build. That was taken for a deadlock. The two-phase stop had brought it in; one random run in several thousand showed it. `closesAfter` and `stopEndsAfter` are now two questions.
- **A rule that was skipped.** A listener of `serial` that returned a value by accident ended the dispatch.
- **A plugin left `failed`** because one of its contributions was in use for longer than the drain limit.
- **The wrong tenant.** An untyped list entry with a `realm` was installed in the realm of the call.
- **A clear that named nothing.** After the same configuration had been given twice, the record of dropping it had no fields.

## Where main and this work met

- **Who wakes.** An event that says its realm wakes only the dormant plugins that would hear it.
- **What a key is checked against.** The key of the caller and those of all wrappers, ordinary and mandatory, in the one place that admits a call.
- **What a lazy plugin says of its configuration.** `replace` asks for the next one as for any plugin. As long as nobody can know whether the code takes one, the trail says "unknown".
- **Kills.** Core undoes a removal that runs out of time. A kill therefore disables and parks first, in the federation spec by manifest as by revocation list.

`packages/core/test/seams.test.ts` holds a test for each.

## Measured

A stop of one provider with 600 dependents, each in use, on a busy laptop: 2.5 s, as before the change (2.2 to 2.5 s). The first version of the two-phase stop took 3.8 to 5.1 s, as it looked for dependents anew for each plugin after each lease that ended.

The random test of removals passed 15,500 seeds that it had never run (from 800000 to 2200999), after the fault above was fixed, and 2,100 more (from 3100000) on the merged code.

## Open

- Not measured: anything but the time of a stop.
- Not tried: the packages as they are published, outside this workspace.
