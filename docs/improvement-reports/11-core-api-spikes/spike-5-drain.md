# Spike R6: what a stopping call leaves behind when its drain limit passes

**Verdict: land both commits.** "abort" can be the default: `DrainTimeout` now says whether the plugin runs or is parked, and why, and the undo is the one that `host.abort` already uses. The kill rule does not apply. The price is real: the plugin's own callers win over the operator, and dependents that had stopped are built again at each failed attempt. An owner who does not accept that price can take the first commit alone. It keeps today's default and still removes the guessing.

## Question

When `restart`, `remove`, `disable`, `replace` or `reconfigure` runs into its drain limit, should the plugin run on instead of refusing callers until an operator acts?

## What was built

**1. `ec11aa7`: the option and the answer. The default stays "park".**

- `onDrainTimeout` replaces `force` on every stopping call, and `pruneOnDrainTimeout` replaces `pruneForce` in `reconcile`.
- `DrainTimeout` and the `drain-timeout` event carry `stop`.
- `reconfigure` takes `RemoveOptions`. Before, it had no `drain` at all.

**2. `a78dc87`: "abort" is the default.** Two source lines, and the tests that study a parked stop now ask for one.

The undo is not a second step. `giveUp` parks its stops, asks `verdictOnReturn` (which `host.abort` asks too) and calls `undo` (which `host.abort` calls too) in one revision. Nobody ever sees the plugin parked in between.

## Final signatures

```ts
type OnDrainTimeout = "abort" | "park" | "revoke"

interface RemoveOptions extends OperationOptions {
  readonly drain?: Duration.Input
  /** Default: "abort". */
  readonly onDrainTimeout?: OnDrainTimeout
}

// DrainTimeout
{ id, realm?, leases, target?, stop: StopLeft }

type StopLeft =
  | { state: "undone" }
  | { state: "parked", because: "asked" | "child-removed" | "provider-stopping" | "remove" }

reconfigure(ref, to, options?: RemoveOptions)
reconcile(list, { pruneDrain?, pruneOnDrainTimeout? })
```

## Before and after

Both functions pass `pnpm typecheck` on this branch. `before` is the workaround of today, with today's behaviour asked for by name.

```ts
import { Effect } from "effect"
import type { Host } from "@bridger/core"

export const before = (host: Host) => host.restart("billing", { drain: "10 seconds", onDrainTimeout: "park" }).pipe(
  Effect.tapError((error) => error._tag === "DrainTimeout" ? Effect.ignore(host.abort("billing")) : Effect.void)
)

export const after = (host: Host) => host.restart("billing", { drain: "10 seconds" }).pipe(
  Effect.catchTag("DrainTimeout", ({ leases, stop }) => {
    switch (stop.state) {
      case "undone": return Effect.logWarning(`billing runs on: ${leases} callers were still at work`)
      case "parked": return Effect.logError(`billing refuses new callers (${stop.because}): repeat the call, or revoke`)
    }
  })
)
```

`before` hides a refused abort. It also does nothing when its fiber is interrupted, and then the plugin stays parked and nobody hears of it.

## The cases of the task

| Case | What happens with "abort" |
|---|---|
| A child of the plugin is already gone or closing | Parked, `child-removed`. Repeat the call or use "revoke" |
| The plugin's provider is stopping | Parked, `provider-stopping`. It goes with the provider, or comes back when that one is undone |
| The plugin is a child and its parent goes | Parked, `remove`. It goes with the parent |
| A dependent had already stopped | It starts again: one close and one build |
| A dependent is in its cleanup when the limit passes | It finishes that, then starts again. The named plugin closes last, so its own cleanup cannot have begun |
| A second call joins | It gets the same error with the same `stop`. Its own options are ignored, as before |
| A second call supersedes | The first gets `Superseded`, the second its own answer. If the second is undone, neither change happened |
| Two calls on a provider and its dependent end together | Both are undone, in either order |
| `reconcile` prunes | The plugin stays at work and is reported as rejected. The next run starts the removal again |
| Shutdown | Undoes nothing. The waiting call fails with `HostClosed` |
| Runtime failure, health, dependency loss without a caller, unmount | Unchanged: these stops are not calls, and still revoke at the limit |
| The plugin reported a failure while it drained | It is undone, and then breaks down for that failure. This is why the state is called "undone" and not "active" |
| The last lease ends just as the limit passes | One lock decides. Either the call succeeds, or it fails and the plugin is undone. In theory `leases` could then be 0; no order that was tried gave that |

**Audit trail of an undo:** `restart requested`, the stops of the dependents, `intent-ended` (with `endsIntentOf` and `causationId` of the request), `restart failed` with `stop: {"state":"undone"}`, then the new starts under the same cause. The gate is asked once, for the restart. There is no `abort` record, because nobody asked for one.

## The three designs

| | 1. Abort by default | 2. Park, and settle at the last lease | 3. Today, with a better error |
|---|---|---|---|
| New callers after the error | Served at once | Refused until the slow caller ends, which has no limit | Refused until an operator acts |
| The caller was interrupted | Plugin runs | Settles some day | Stays parked |
| Who changes the plugin later | Nobody | The host, unattended | An operator |
| New owner of the undo | None | A watcher of leases | None |
| Time already waited | Lost | Kept | Kept |
| Slow callers that keep coming | May never succeed without "park" or "revoke" | Succeeds | Succeeds when repeated |

Design 2 was judged from the code and the specs, not built. If the stop completes by itself, a removal happens after its caller was told that it failed, which BEH-BR-074 rules out. If it undoes itself, it needs a second owner and still refuses callers in the meantime.

**What repeating a call loses.** A parked stop admits nobody, so a repeated call only waits for the old leases. After an undo, callers that came in between count as well. The time that an old lease has already run is not lost.

## Measured

A provider with 21 direct dependents, one of them held by a slow caller. `restart` fails three times, 10 seconds each, then succeeds:

| | "abort" | "park" |
|---|---|---|
| Active plugins after each failure, of 22 | 22 | 0 |
| Builds of the 20 idle dependents, in all | 80 | 20 |
| Events | 512 | 166 |

During each drain, both have 0 of 22 active. An undo does not avoid that gap; it ends it.

| Lines added / removed | Source | Tests |
|---|---|---|
| Both commits | 85 / 52 | 424 / 103 |

Tests: 1536 before, 1554 after. 17 of the new ones are in `packages/core/test/drain.test.ts`, first written against the old code, where the first one failed.

## Existing assertions that changed

- `audit.test.ts`: the message of a parked call is `leases: 1, stop: {"state":"parked","because":"asked"}`, not `leases: 1`.
- `stops.test.ts`: two expected `DrainTimeout` values have the new `stop`.
- `steps.test.ts`: the expected options have the new name.

Setups changed, with the same assertions:

- `force: true` is "revoke" and `pruneForce: true` is `pruneOnDrainTimeout: "revoke"`.
- 78 tests failed when the default changed. All of them study a parked stop and now pass "park".
- `reconcile.test.ts`: two calls of `host.abort` after a failed run are gone, because that run is undone by itself.
- The random test of `removal.test.ts` now picks any of the three options. It got one new check: each `drain-timeout` event must agree with what the same revision did to the plugin.

## Mutations

Each ran against seven test files (`drain`, `resolver`, `legality`, `steps`, `telemetry`, `stops`, `reconcile`), not the whole suite.

| Broken rule | Failing tests |
|---|---|
| "abort" gives up without undoing | 16 |
| Says "undone" but undoes nothing | 14, and the random test |
| No `stop-parked` for what stays | 4 |
| "revoke" is ignored | 4 |
| The undo has another origin | 1 |
| A dependent with its own "abort" call never comes back | 1, and 1 more added later in `drain.test.ts` |
| One whose call said "park" comes back too | 1 |
| One that lost a child comes back too | 1 |
| Undone although the parent goes | 1 |
| Undone although the provider stops | 2 |
| Undone without its child | 2 |
| The default is "park" | 15 |
| `reconfigure` drops its options | 3 |
| `reconcile` drops the option | 2 |
| The metric has the wrong outcome | 1 |

## What the sketch got wrong

1. **The option alone is not enough.** Four cases cannot be undone, so the error has to say which of the two happened.
2. **`reconfigure` had no `drain`.** "Restart it with a longer drain" was the way to finish one. After an undo there is nothing left to finish, so it needs the same options as the others.
3. **Two calls that time out together** left a parked plugin that nobody had asked for. `returnsWith` now also brings back a dependent whose own call said "abort".
4. **"Active" would be a lie** for a plugin that broke while it drained.

## Risks

- **Plugins with children gain least.** Children close first. When one is gone and the parent still has a caller, the parent parks with `child-removed` even under "abort". To fix that, everything would have to drain before anything closes. That is a larger change, and not built.
- **A busy plugin may never stop.** If callers constantly hold leases for longer than `drain`, each attempt starts from zero. "park" or "revoke" is then the right choice.
- **An unattended retry loop costs builds**, as measured above.
- **A call that takes up a stop someone else parked on purpose** uses its own option. With the default, a second operator's timeout undoes the first one's "park".
- **`replace`, `reconfigure` and `disable` inside `reconcile`** always use the default. Only pruning has an option.

## Specs that landing would change

- **BEH-BR-074** (parking is one of two outcomes), **072, 073, 079, 080** (who resumes, under which option), **045** and **155, 157** (the removal, and `pruneForce`).
- **BEH-BR-085, 086** (`force`), **101** (`reconfigure` never forces and restarts complete it), **114, 117** (event and metric), **199, 200** (an intent that ends by its own call).
- **INV-BR-017** (how a drain ends).
- **ADR-BR-008** (error fields), **ADR-BR-015** items 3 and 4, **ADR-BR-038** items 4 and 5.
- The glossary entries "Parked" and "Drain, force, revocation", `docs/SPEC.md` and `docs/guides/error-catalog.md`.
- Many more texts only name `force` or `DrainTimeout`: a search finds them in about 80 BEH sections, not all of which would change.

## Checks

On `a78dc87`: 48 test files and 1554 tests pass, with coverage of 99.67 % of statements and 98.17 % of branches. Typecheck, 38 type tests, lint, circular imports and `spec:verify` are clean. The random test also passes with 1000 seeds.

`defects.test.ts` hit its 20 second limit once in an earlier full run, while the machine was heavily loaded. It passed alone and in every later run.

## Not checked

- Design 2 was not built.
- The mutations did not run against the whole suite.
- Nothing outside `packages/core` was run. The old prototypes under `spikes/` keep their own `force`.
