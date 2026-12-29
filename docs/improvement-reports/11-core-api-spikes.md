# 11 The API for authors: seven spikes

`packages/core`, 29 December 2026, measured on main at 8d5fc28. A review of the API made fifteen recommendations. Each was built in a worktree of its own, with a rule set beforehand for when to drop it, and what holds was put together on `spike/api-all`.

## What came of it

| Recommendation | Verdict | What it became |
|---|---|---|
| 1. Lists and tenants | land, another shape | a list is that of one realm: `host.reconcile` for "default", `realm.reconcile` for the others |
| 2. A watcher that switches off a rule | land, another shape | only `Option.some` answers a `serial` event |
| 3. `replace` without a configuration | land | `replace(plugin, { config } \| "source")`, checked before anything stops |
| 4. Two copies of a key | land | `KeyMismatch` from `use`, `useAll`, `lease` and `Optional` |
| 5. Empty messages | land | every public error names what its fields hold |
| 6. A stop that runs out of time | land | `onDrainTimeout`, by default "abort"; the error says what became of the plugin |
| 7. Volatile fields that go stale | land, another shape | the build names them, and `value` lacks them |
| 8. Guides that do not run | land | both pages run as a test |
| 9. Typed configuration | a part | typed lists, unknown fields refused, `overlay` tells what is unmatched. No `Desired.entry`, no typed handle |
| 10. `definePlugin` | land | `@bridger/kit`, one signature |
| 11. Test host | #90 solves it | |
| 12. Did it start? | a part | `awaitSettled`, and the reason in `inspect`. No `host.plugin` |
| 13. Shared lists | #91 solves a part | an entry in use does not hold its plugin |
| 14. Versions | #93 solves it | but `IncompatibleContract` has no message |
| 15. Observers and decisions | a part | `events.observe`. A decision is a recipe of 17 lines |
| Events of one tenant | a part | the event says its realm; the host cannot find it out |

## What changed when they were put together

- **Limits of a list.** One spike had `prune: boolean | { drain, force }`, another `pruneDrain` and `pruneOnDrainTimeout`. Neither landed. `prune` is a boolean, and `reconcile` has the `drain` and `onDrainTimeout` of every other call that stops a plugin, for whatever the list stops one. So the reports 4 and 5 show options that are gone.
- **`DrainTimeout`** says in its message what became of the plugin.

## Open

- The specs still say what was before. Each report lists the texts to change.
- `pnpm-lock.yaml` has lines for the kit that were written by hand.
- `defects.test.ts` can reach its limit of 20 seconds on a busy machine, on main too.
- The branch is based on main without #90 to #93.
