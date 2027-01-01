# 13 Deeper modules in the core, second round

`packages/core`, 1 January 2027, on main at 5ef5f732. An architecture review proposed six modules to deepen. Each was built in a worktree of its own, with a rule set beforehand ([rules](13-core-deepening-spikes/rules.md)) for when to keep or drop it. What is kept was then put together, and adopted in CCR-BR-192 to 197.

## Decisions

| Spike | Decision | New module | What it hides |
|---|---|---|---|
| [1 delivery](13-core-deepening-spikes/spike-1-delivery.md) | Adopt | `Fit.ts` | whether a provider will do for a key and all that wraps it |
| [2 call log](13-core-deepening-spikes/spike-2-call-log.md) | Adopt | none, `CallLogWriter.ts` is deeper | room, identifier, caller, times and fate of an entry |
| [3 audience](13-core-deepening-spikes/spike-3-audience.md) | Adopt | `Audience.ts` | who hears an event or adds to a registry, who is waited for, whose rule is missing |
| [4 reference](13-core-deepening-spikes/spike-4-reference.md) | Adopt | `Reference.ts` | which installation a reference means, also once a realm is replaced |
| [5 idle](13-core-deepening-spikes/spike-5-idle.md) | Drop the shared wait, adopt the fix | none | |
| [6 arrange](13-core-deepening-spikes/spike-6-arrange.md) | Drop the module, adopt the fixes | none | |

- **5 is dropped** because a provider in another realm that keeps restarting could hold up a tenant for ever, because 20 waiters with 400 plugins took 1.7 to 2.3 s in place of 0.25 s, and because BEH-BR-040 says that a plugin of another realm must not hold the wait up. The review took that for an open question; it is not.
- **6 is dropped** because the source grew and each caller still had to say which levels it wants.

`combined.patch` is all that is adopted, on 5ef5f732. Of spike 6 only `spike-6-arrange-part.patch` is in it. The other patches are the spikes as they were alone.

## Bugs in main

Each has a test that was seen to fail on the source of main, and that passes with the patch.

| Bug | Spike |
|---|---|
| An optional service under another key object counts as absent when a version does not fit either: `whenAvailable` waits for ever, and a package that is bundled twice stays hidden | 1 |
| The warning about an optional service of another version leaves out the realm | 1 |
| A call that ends while the host closes loses its entry at once | 2 |
| An identifier that never comes stops the call log, and its call cannot be interrupted | 2 |
| A clock or logger that throws once stops the call log for good, loses room, ends a call, or leaves the loop running after the close | 2 |
| A dispatch misses a listener that restarts, or falls asleep, while it waits for another: `parallel` lacks its answer without a word | 3 |
| `ContributionRegistry.open(reader, "two")` starts the plugin with the trigger of its first entry | 3 |
| `awaitIdle` with a handle waits for a later installation of that id | 4 |
| The records of an `install` whose realm was replaced during the approval tell of the plugin in the next realm | 4 |
| `requireActive`, `wake`, `reconcile` and a kept `Host` of a retired realm can act on the next realm of that name | 4 |
| `awaitIdle` that waits as the host begins to close ends only after the close, or fails with `SettleTimeout` | 5 |
| A `before` or `after` that one `declared` leaves out comes back for the next | 6 |
| `declared` may give `NaN` as a priority, and one that throws does not say where | 6 |

**Found, not fixed:** `AuditWriter` has the fault that the call log had. When the sink fails once and the logger throws as that is told, its loop ends: no record is written any more. The trail says "degraded". Shown with a throwaway test on main. Fixed since, in CCR-BR-198.

## What was settled where the specification is open

1. Another key object goes before another version, for every caller: `KeyMismatch` (spike 1). A plugin whose `whenAvailable` waited in silence now follows its `onFailure`.
2. A handle given to `awaitIdle` stands for its installation (BEH-BR-024); BEH-BR-040 has to say so (spike 4).
3. A dispatch waits for each listener on its way, also for one that begins to restart meanwhile (spike 3; BEH-BR-142).
4. A call that is interrupted before it has an identifier has not begun, and has no entry (spike 2).

## All together

| | Main | Together |
|---|---|---|
| Tests | 2,718 pass | 2,809 pass |
| `Host.ts` | 619 lines | 586 |
| `packages/core/src` | | +607 −386 lines |
| Callbacks of `makeBus` | 6 | 3 |
| 400 installs; 500 `parallel`; 500 `check` | 206; 26; 33 ms | 207 to 211; 27; 32 ms |

`tsc`, `tstyche`, lint with house style and Effect diagnostics, `madge` and `spec:verify` are clean. A recorded call costs 1 to 2 µs more (spike 2).

3 and 4 met at one real place: `Audience` woke a plugin by the name of its realm. It now wakes in that very realm, and has a test for it that fails without.

## Adopted

| Spike | Record |
|---|---|
| 6, the fixes | CCR-BR-192 |
| 5, the fix | CCR-BR-193 |
| 3 | CCR-BR-194 |
| 1 | CCR-BR-195 |
| 4 | CCR-BR-196 |
| 2 | CCR-BR-197 |

No model in `formal/` has changed. Six name a function that has; the commits say why each still stands for it.

## Left open

- ~~While the host closes, a `check` passes without its rule (spike 3).~~ Fixed with CCR-BR-199.
- ~~No model covers the wait of a dispatch for its listeners, or a second realm of the same id during a list.~~ `DispatchWait` and `ListRealm` do since CCR-BR-201. Writing the second showed that a list which is taken back waited by name, also for the plugins of the next realm.
