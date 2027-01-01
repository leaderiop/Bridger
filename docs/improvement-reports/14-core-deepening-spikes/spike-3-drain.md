# Spike 3: waiting for leases, then taking them back

On main at 5f2535ee. Patch: `spike-3-drain.patch`, `packages/` only. No new module.

## Verdict: DROP the shared form, keep the limit

| Clause of the rule | Result |
|---|---|
| The order and both limits are written once | The two halves were already: `endWithin` (wait) and `takeBack` (mark, interrupt on its own, wait, count), both in `Lease.ts`. Only the event bus did not use them. Now it does. |
| Each caller gets one result that it only translates | **No.** See below. |
| No wait is left without an end | Yes for the listener, which was the only one without. `Generation.drained` and the stop of an open host have none because the specification says so. |
| DROP if a caller needs an option of its own | **Yes, three.** So the shared form goes. |

I built the shared form (`drainWithin(held, { drain, revoke })`, kept as `spike-3-shared-form-dropped.patch`). It fails on three points:

1. `Generation.drain` without `force` has to stop between the two halves and fail.
2. `Generation.drain` with `force` must not be interruptible from the taking back until the notice is out (BEH-BR-174). The mask has to go round more than the shared part. The test "a caller that gives up while others are interrupted still has them told of" failed.
3. A listener whose plugin closes has to skip the first half.

It also cost 15 lines and saved 7. What two callers share is one line: wait, and if that was not enough, `takeBack`.

## Each place that waits and takes back

Run on main with drain 5 s, close or revoke 3 s, and a user that cannot be interrupted.

| Place | First limit | Second limit | Who is told | Main | Now |
|---|---|---|---|---|---|
| `ContributionRegistry.withdraw` | `drainTimeout` of the registry | `revokeTimeout` | log, `revocations` with `stuck` | 8 s | 8 s |
| `Generation`, its scope | `drainTimeout` of the generation | `revokeTimeout` | log, `revocations` with `stuck` | 8 s | 8 s |
| `Generation.drain` | of the call | `revokeTimeout`, only with `force` | the same, and `GenerationDrainTimeout` | | unchanged |
| Listener of the application | `timeouts.drain` | **none** | log, when it is interrupted | **never** | 8 s |
| Listener in a scope of its own, plugin active | `timeouts.drain` | **none** | log | **never** | 8 s |
| The same, after a removal with "revoke" was parked | `timeouts.drain`, skipped | **none** | nobody | **never** | 8 s |
| The same, while its plugin drains or is parked | **skipped**, though that can be undone | none | nobody | cut off at 0 s | gets its time |
| Listener of a build that fails | none, as specified | that of the build, then `close` | the plugin failure, with a wrong reason | 23 s | 3 s |
| Listener of a plugin, host closes | by the stop | `close` or its share | `CloseReport` | 14 s, the other finalizers of the plugin **never** run | 14 s, they run |
| A listener that closes its own scope | none | none | nobody | 0 s | 0 s |
| `Stops`, a call | `drain` of the call | `timeouts.close`, then parked | `DrainTimeout` with `holders` | 5 s | unchanged |
| `Stops`, a cascade or the close | the drive's | none on an open host; half and share on a closing one | `lease-revoked`, audit, `CloseReport` | | unchanged |

**Stops is not the same thing.** It may still undo or park, the drive can change hands while it waits, marking and reporting are one step under the lock, and on an open host it must not go on while a lease is held (INV-BR-006). It uses the same primitives, which is as much as it shares.

## Bugs in main

All in `packages/core/test/bus.test.ts`. Each was seen to fail on main's source.

| Bug | Test ("BEH-BR-140 ...") | On main |
|---|---|---|
| A call that does not end keeps the scope of its listener open for ever | "a call that does not end when it is interrupted holds its scope ..." | never ends: test timed out |
| The same in a plugin that runs on | "085: once its scope has given it up ..." | timed out |
| The same for a call that a removal has interrupted before | "the limit counts also for a call ..." | timed out |
| A failed build loses its reason: it says "the build took longer than 20000 ms" in place of "no", and only after that time | "046: a build that fails keeps its own failure ..." | state still "starting" |
| One stuck call keeps all other finalizers of its plugin from running when the host closes | "107: a host that closes over such a call ..." | timed out |
| A listener removed while its plugin drains, or is parked, is interrupted at once. The comment said a stop had waited for it by then; a drain that can be undone has not | "a listener that is removed while its plugin drains or is parked ..." | `["Failure"]`, closed at once |

A seventh test, that `close: "forever"` still waits, passes on main too.

## Decisions

1. **The second limit is `timeouts.close`.** A stop with "revoke" already gives an interrupted holder exactly that (BEH-BR-045; `Stops.drain`). No new option. "forever" means for ever, as the application has said so. `closeTimeout` of a plugin's definition does not count, as it does not in `Stops`.
2. **A call that is still stuck keeps its lease** on its plugin. Its plugin does not close under it on an open host: `inspect` counts it, `DrainTimeout.holders` names it, and "revoke" parks. Only a closing host goes on without it, as it does for every lease.
3. **Who is told.** While the plugin runs on, or there is none: a second warning in the log. No host event, as that would be a new public type.
4. **When the plugin itself is closing, the finalizer fails.** Nobody waits for the leases of a build that has failed. Going on in silence would call the plugin clean and let it start again beside the old call. So it is a leak: `failed`, phase "cleanup", and `retryCleanup` succeeds once the call has ended.
5. **In that case the resources of the plugin are released under the stuck call**, which has been interrupted and has had its time. Registries do the same. Main kept them, and every later finalizer with them.
6. **A new question, `isHeldOpen(owner)`** in `Registration.ts`: whether the scope of this run stays open for its leases. `isOver` answers another one, and was the cause of the sixth bug.
7. **A dispatcher that awaits the stuck call goes on waiting**, as a caller of `use` does. The limit is for the scope of the listener.

## Interface

No public type changes. Two doc comments of `Timeouts` say what else `drain` and `close` count for. `makeBus` takes `closeTimeout` too, which the host already passes.

## Changes that the specification needs

**`references/core/behaviors/16-event-bus.md`, BEH-BR-140**, in place of the requirement that begins "When the scope of a listener closes while its plugin runs on":

```
REQUIREMENT: When the scope of a listener closes while its plugin runs on,
             or while a stop of its plugin still waits for its leases, or
             that of a listener outside any plugin, the close MUST wait
             for its running calls up to `BridgerOptions.drainTimeout` (02 —
             Host Construction), and then interrupt them. It MUST NOT wait
             first when the plugin's build has failed or its scope has begun
             to close, and MUST NOT wait at all when the scope is closed from
             within a call of that very listener, which could never end
             (CCR-BR-061, CCR-BR-NNN).
```

```
REQUIREMENT: The close MUST then wait for the calls that were interrupted, by
             it or by somebody else, and for their finalizers, up to
             `BridgerOptions.closeTimeout`, and MUST end when that has
             passed. A call that still runs MUST keep its lease on its
             plugin until it ends. It MUST be logged at warning level, with
             the event and the number of such calls; when the plugin's build
             has failed or its scope has begun to close, it MUST instead be a
             failure of that cleanup (06 — Removal, BEH-BR-046), as nobody
             waits for its lease any more (CCR-BR-NNN).
```

- **Same file, "Settled here"**, add: "(4) Until CCR-BR-NNN the close awaited the finalizers of an interrupted call without a limit, so one that could not be interrupted kept the scope open for ever. The limit is the one that a stop with "revoke" gives such a holder."
- **`02-host-construction.md`**, comments of the options: `drain`: "lease drain on stop, and the calls of a listener whose scope closes (16)"; `close`: "closing one activation scope, and what an interrupted holder or call of a listener gets to end (06, 16)".
- **`invariants.md`, INV-BR-006**, add: "When a build has failed, or the host closes and its limit has passed, a call of a listener that has not ended `closeTimeout` after its interruption no longer keeps the scope of its plugin from closing. That is reported as a failed cleanup." The closing host was an exception before.
- **Records:** the change history of 16, `CHANGES.md`, `README.md` (a new CCR), and the row REQ-BR-025 of `traceability.md` if it lists tests.

**`formal/`:** no model stands for code that changed. `StopProtocol.tla` names `isOver`, `noLeases` and `revoke`, `DispatchWait.tla` names `admits`, `begin`, `check`; all are untouched. No model covers the removal of one listener.

## Counts and checks

| | Main | Spike |
|---|---|---|
| `packages/core/src` | | +33 -16 (`EventBus.ts` +19 -14, `Registration.ts` +12, `Bridger.ts` +2 -2, comments) |
| Tests | 2,827 | 2,834 |

Typecheck, tstyche (114), lint, circular and vitest (119 files) are clean. No existing test was changed.

Nine mutants by hand, all caught: the wrong second limit; the failure of a cleanup left out; the second warning left out; the first wait never skipped; a listener that ends itself waits; a failed build not noticed; `isHeldOpen` wrong for a stop that drains, parks or ends, for "parked" alone, and for "closing". The last one lived until the test of the closing host was written.

**Runs during the stash mix-up.** At about 13:33 `git stash pop` put the source of spike 1 into this worktree. Only a count of tests ran in that time, and it is not used here. The gate, the last mutant and "fails on main" were all run again after it, on this spike's own source.

## Not checked

- `spec:verify` and the formal models: nothing they read has changed.
- A clock that fails during these waits. The finalizer then dies, as it did on main in the first wait.
- A scope inside a build that closes with a failure which the plugin then recovers from: its listener counts as one of a failed build, as on main. If a call is stuck there, the build now sees a defect, where main waited for ever.
- While a host closes, the failure of decision 4 can come after the host has given that cleanup up. The report then has the general text and the holder, and the late failure is not logged, as for any finalizer that fails late.
- A registry entry of a build that failed, with a stuck user: the plugin is not marked as leaked, only `HoldRevoked.stuck` and the log say so. Read in the source, not run, and left as it is.

