# Spike 5: one meaning for `awaitIdle`

**Verdict: drop the shared wait, keep a bug fix found on the way.** The full design was built: it is smaller and gives one meaning. But it makes one case wait for ever that ends today, it is slower with many waiters, and three existing tests fail with it. The rule names the first two as reasons to drop. The fix is one condition in `Host.ts`.

Base 5ef5f732. `spike-5-idle.patch` is the fix with its tests. The full design is at the end of this page.

## Against the rule

| Clause | Full design |
|---|---|
| The wait of Host.ts is gone | yes; `isMoving` of Snapshot.ts too |
| Both forms have one meaning | yes for "at rest". The refusal of a caller that holds a plugin stays apart: BEH-BR-040 and 088 require it, and so do tests in `removal`, `faults` and `host` |
| One sentence in the spec, no contradiction | only if the sentence of CCR-BR-157 changes: "A plugin of another realm MUST NOT hold it up" |
| No mode of its own in Settling | yes, none needed |
| No starvation, no wait that no longer ends | **no** |
| Not slower with 400 plugins | **no** with 20 waiters; with one, slower in most runs |
| No existing test weakened (general rule) | **no**: three fail, each time |

## The cases

"Whole" is `tenant.awaitIdle()` unless said otherwise. a is in "default", b in "tenant" needs a.

| Case | Main, whole | Main, `plugins` | Full design, whole | What it is |
|---|---|---|---|---|
| a builds, b waits for it | idle, b `waiting` | waits | waits | required by the letter of CCR-BR-157; the two forms disagree |
| The same, `everyRealm` | waits | waits | waits | no difference: a itself moves |
| a restarts every 1 s, b builds for 3 s | ends within 4 s | not in 20 s | **not in 20 s** | starvation |
| a restarts without a pause, builds 1 s | ends | not in 20 s | **not in 30 s** | starvation |
| a restarts every 5 s, b builds for 3 s | ends | ends | ends | |
| Another plugin of "default" builds | idle | idle | idle | |
| b also needs a service that nobody brings | idle | idle | idle | |
| a failed, is off, or has parked | idle | idle | idle | |
| A cleanup runs again | idle | idle | idle | shows as `failed` |
| The caller holds a, asks for "tenant" or `everyRealm` | `WouldDeadlock` at once | answers, unless one waits for the caller | `WouldDeadlock` at once | required by 040 and 088 |
| The host begins to close | **waits until the close is over** | `HostClosed` at once | `HostClosed` at once | **bug** (BEH-BR-109) |
| The limit passes during the close | **`SettleTimeout`** | `HostClosed` | `HostClosed` | **bug** |
| Empty realm | idle | idle | idle | |
| Realm retired during the wait | idle and empty once its last plugin is gone; later `UnknownRealm` | not run | the same | |
| Plugin installed during the wait | waited for | not by design: it follows the names | waited for | |
| `SettleTimeout.ids` while a builds | the plugins that move | b and what waits for b | b and what waits for b, not a | longer, and a is not named |
| a is held by a `SteppedHost` | idle | not run | waits until stepped | as the first row |

- **Groups:** a whole realm holds the members anyway. Not run as a case of its own; existing tests pass.
- **`lending`:** makes no difference. A build is refused before it waits.
- **Snapshot:** both give one in which nothing counted moves. Settling reads it under the lock; main filters the snapshot itself.

## Why starvation cannot be designed away

Main ends because it answers in a moment when b is `waiting` and a is on its way. That is the very answer that the idea calls wrong. One follows from the other, so this is a choice of meaning, not a defect of the design.

## Bugs

Both seen to fail on the original source and to pass with the patch, in `packages/core/test/idle.test.ts`:

- "BEH-BR-109: a wait for a whole realm ends when the host begins to close, and not once that is over"
- "BEH-BR-109: it says that the host closes, and not that the time is up, when its limit passes during the close"

Both are run on the host; a `RealmHandle` uses the same code. The other six tests there pass on main. They pin the table, the first row and the starvation included.

## The new shape (the patch)

The wait also ends on the first revision of a closing host. The check before the wait then did nothing and is gone: a mutant without it passed all tests. The comment of `awaitIdle` says that `plugins` or `everyRealm` waits for another realm's provider.

## The sentence for the spec

For the patch: "`awaitIdle` MUST return the first snapshot in which no plugin of its realm starts or stops; with `plugins`, the first in which none of those changes by itself any more, also by way of a provider in another realm."

Two meanings, said as two. BEH-BR-109 needs no change.

For the full design: "`awaitIdle` MUST return the first snapshot in which none of its plugins, those named or else all of its realm, changes by itself any more; a provider of another realm counts only while one of them waits for what it is about to bring."

## Measurements

| | Main | Patch | Full design |
|---|---|---|---|
| `src` lines | | +3 −3 | +16 −20 |
| `Host.ts` | 619 | 619 | 617 |
| Tests | 2,718 | 2,726 pass | 3 existing ones fail |

400 plugins in 4 chains of 100. Medians of 5, two runs of each build, in turn. Other spikes ran on the machine, so small differences mean nothing.

| ms until all are active | Main | Full design |
|---|---|---|
| Installs, nobody waits | 216, 186 | 206, 337 |
| Installs, 1 waits | 194, 185 | 248, 396 |
| Installs, 20 wait | 265, 252 | **1,737, 2,336** |
| A list, 1 asks again and again | 389, 551 | 540, 887 |
| A list, 20 ask again and again | 420, 546 | **1,244, 1,804** |
| One call on an idle host | 0.02 | 0.05 |

Each waiter asks about all 400 under the lock at every revision. An answer kept for each revision might help; it was not built.

The patch was compared once, on a busier machine: 20 waiters 397 ms on main and 407 with it. In the other rows it was not clearly slower.

## Existing tests that fail with the full design

- `drain.test.ts`: "BEH-BR-091: a plugin that broke while it was stopped breaks down once that is undone"
- `host.test.ts`: "BEH-BR-114, 115: every transition is told in order, also to a subscriber that comes after the close"
- `seams.test.ts`: "BEH-BR-074, 155: what a parked disable keeps closed, a later list that leaves it out removes"

In the second, two plugins that finish at the same time change state in the other order. The likely cause is that the waiter now takes the lock between two changes. With a pause added after the lease is taken, the first passes and the third still fails. I did not trace the third further.

## Mutants of the patch

Run on `idle` and six related test files; the fourth on `idle` and `realms`.

| Mutant | Caught by |
|---|---|
| A close does not end the wait | the 2 new tests; no old one of those files |
| No check for a closing host after the wait | 2 new, 1 old |
| No refusal of a caller that holds a plugin | 1 new, 5 old |
| Every realm counts | 2 new |
| A plugin here that waits for one that moves counts | 2 new |
| No check before the wait | survived, so the line was removed |

The full design was not mutated.

## For the maintainer

1. Should a realm count as idle while its plugins wait for a provider that another realm is starting? Today it does, by CCR-BR-157. An application that opens a tenant at startup may be misled by that. `tenant.awaitIdle({ plugins })`, `host.awaitIdle({ everyRealm: true })` and `requireActive` already wait.
2. If not, the full design does it. Its price: a wait without `timeout` does not end while a shared provider restarts faster than the tenant's plugin builds, as with `plugins` today. The three tests and the speed with many waiters have to be dealt with first.

## Risks of the patch

Small. A caller that relied on `awaitIdle` to outlast a shutdown now gets `HostClosed` earlier.

## Spec files to touch

- `behaviors/05-activation.md`: BEH-BR-040, the sentence, and that `plugins` and `everyRealm` wait for another realm. Its text on "missing provider" can say that this includes one on its way in another realm.
- `README.md` and `CHANGES.md`: a change record.
- `invariants.md`: none for the patch.
- For the full design also `behaviors/09-leases.md`, `behaviors/21-testing-host.md` and INV-BR-016.

## Checks, on the final state of the patch

`pnpm typecheck`, `npx tstyche`, `pnpm lint`, `pnpm circular`: clean. `npx vitest run --maxWorkers=3`: 2,726 pass. `check-formal-drift.ts 5ef5f732`: 0 failures, but it compares commits and nothing is committed; no model names the changed function.

On the full design `tstyche` and `circular` passed. `typecheck` and `lint` did not: an unused import in the spike's test, and `lint` also read a build copy left for the timings. They were not run again after the verdict.

## Not checked

- `formal/check.sh`, coverage, `pnpm check` as a whole, `prototypes/`.
- More than 400 plugins; many realms.
- Whether a wait can miss the retirement of a realm whose name is taken again. Main compares the realm by name there. One attempt did not reach it.

## The full design, not in the patch

```diff
diff --git a/packages/core/src/Host.ts b/packages/core/src/Host.ts
index 1be5da98..2b9de476 100644
--- a/packages/core/src/Host.ts
+++ b/packages/core/src/Host.ts
@@ -64,7 +64,7 @@ import { makeSettling } from "./Settling.js"
 import { makeStops, type Stops } from "./Stops.js"
 import { identified, makeTelemetry } from "./Telemetry.js"
 import { makeTransitions, type Transitions } from "./Transitions.js"
-import { DEFAULT, isMoving, type CloseReport, type HostSnapshot, type PluginId, type PluginInspection, type PluginRef, type RealmSnapshot, snapshotOfRealm } from "./Snapshot.js"
+import { DEFAULT, type CloseReport, type HostSnapshot, type PluginId, type PluginInspection, type PluginRef, type RealmSnapshot, snapshotOfRealm } from "./Snapshot.js"
 import { makeWanting, type Enough, type Named } from "./Wanted.js"
 import { serviceIdsOf, toCaller, toPlugin } from "./Wrapping.js"
 
@@ -146,7 +146,7 @@ export interface RealmOperations<E> {
 
 export interface IdleOptions {
   readonly timeout?: Duration.Input
-  /** Only these, and the providers that they need: until none of them changes by itself any more. One that is not there is in no snapshot. */
+  /** Only these, with the members of a group, in place of all that are there. One that is not there is in no snapshot. Whoever holds a plugin has to name them. */
   readonly plugins?: ReadonlyArray<PluginRef>
 }
 const IDLE: Names<IdleOptions & { readonly everyRealm?: boolean }> = { ...TIMEOUT, plugins: true, everyRealm: true }
@@ -225,7 +225,8 @@ export interface Host extends RealmOperations<never> {
    */
   readonly shutdown: (options?: ShutdownOptions) => Effect.Effect<CloseReport, WouldDeadlock | Exclude<Refusal, AuditUnavailable>>
   /**
-   * The first snapshot in which nothing of this realm is starting or stopping. Plugins that wait for a missing provider, that have failed, and parked ones, do not
+   * The first snapshot in which none of the plugins of this realm, or of those that `plugins` names, changes by itself any more. One that waits for a service still does while a plugin is
+   * about to bring that, also one of another realm. Plugins that wait for a service which nobody is about to bring, that have failed, and parked ones, do not
    * count: whether all is well is for `requireActive`. Nor does what listeners of `emit` still do.
    */
   readonly awaitIdle: (options?: IdleOptions & { /** Of all realms, and not only of this one. */ readonly everyRealm?: boolean }) => Effect.Effect<HostSnapshot, SettleTimeout | WouldDeadlock | HostClosed>
@@ -416,15 +417,16 @@ export const makeHost = (options: HostConfig): Effect.Effect<Host, never, Scope.
   /** Held leases do not count: the close takes them back in the end. */
   const mayClose = Effect.flatMap(CurrentTransition, (step) => Option.isSome(step) ? Effect.fail(new WouldDeadlock(step.value)) : Effect.void)
 
-  const onceSettled = (ids: ReadonlyArray<PluginId>, timeout: Duration.Input | undefined) =>
-    Effect.flatMap(settling.rest(() => standingOf(registry, ids), revisions.snapshot, { timeout }), (rest): Effect.Effect<HostSnapshot, SettleTimeout | WouldDeadlock> => {
+  /** The first snapshot in which none of `these` changes by itself any more. */
+  const onceSettled = (these: () => ReadonlyArray<Registration>, timeout: Duration.Input | undefined) =>
+    Effect.flatMap(settling.rest(these, revisions.snapshot, { timeout }), (rest): Effect.Effect<HostSnapshot, SettleTimeout | WouldDeadlock> => {
       switch (rest.waited) {
         case "settled": return Effect.succeed(rest.told)
         case "timeout": return Effect.fail(new SettleTimeout({ ids: rest.moving }))
         case "deadlock": return Effect.fail(new WouldDeadlock(rest.stuck))
       }
     })
-  /** For a call that would wait for any plugin. */
+  /** For a call about all plugins: any of them may come to wait for the caller. */
   const notHolding = Effect.gen(function* () {
     // Any of them would do; the one whose code runs says most.
     const [waiting] = [...Option.toArray(yield* CurrentTransition), ...stillHeld(yield* HeldPlugins)]
@@ -487,17 +489,13 @@ export const makeHost = (options: HostConfig): Effect.Effect<Host, never, Scope.
       wake: (trigger, options) => withNames("wake", WAKE, options)(Effect.andThen(into.realm, Effect.catchTag(lazies.wake(trigger, { ...options, realm: into.id }), "UnknownRealm", into.gone)))
     }
   }
-  /** The first snapshot in which none of those plugins starts or stops. */
-  const idleIn = (realm: Realm, idOf: (ref: PluginRef) => PluginId): Host["awaitIdle"] => (options = {}) => withNames("awaitIdle", IDLE, options)(Effect.gen(function* () {
-    const { everyRealm = false, plugins: named, timeout } = options, isMeant = (plugin: PluginId) => everyRealm || plugin.realm === realm.id
-    if (named) return yield* onceSettled(named.map(idOf), timeout)
-    yield* notHolding
-    if (isClosing(registry)) return yield* new HostClosed()
-    const movingIn = ({ plugins }: HostSnapshot) => plugins.filter((x) => isMeant(x) && isMoving(x))
-    const idle = changes.pipe(Stream.filter((s) => movingIn(s).length === 0), Stream.runHead,
-      Effect.flatMap((s) => isClosing(registry) || Option.isNone(s) ? Effect.fail(new HostClosed()) : Effect.succeed(s.value)))
-    return yield* timeout === undefined ? idle
-      : Effect.timeoutOrElse(idle, { duration: timeout, orElse: () => Effect.flatMap(revisions.snapshot, (snapshot) => Effect.fail(new SettleTimeout({ ids: movingIn(snapshot).map(({ id, realm }) => ({ id, realm })) }))) })
+  const idleIn = (realm: Realm, idOf: (ref: PluginRef) => PluginId): Host["awaitIdle"] => (options = {}) => withNames("awaitIdle", IDLE, options)(Effect.suspend(() => {
+    const { everyRealm = false, plugins: named, timeout } = options
+    if (named) {
+      const ids = named.map(idOf)
+      return onceSettled(() => standingOf(registry, ids), timeout)
+    }
+    return Effect.andThen(notHolding, onceSettled(() => Array.from(plugins.values()).filter((r) => everyRealm || r.realm === realm), timeout))
   }))
   const realmHandle = (realm: Realm): RealmHandle => ({
     id: realm.id,
diff --git a/packages/core/src/Snapshot.ts b/packages/core/src/Snapshot.ts
index 0b72a750..56fd0e2f 100644
--- a/packages/core/src/Snapshot.ts
+++ b/packages/core/src/Snapshot.ts
@@ -159,8 +159,6 @@ export const PluginSnapshot = Schema.Union([
   Schema.Struct({ ...Common, state: Schema.Literal("disabled"), reason: Schema.optionalKey(Schema.Literal("refused-digest")) })
 ])
 export type PluginSnapshot = typeof PluginSnapshot.Type
-/** It is on its way to another state. A parked stop waits for a call, and a cleanup that runs again shows as `failed`. */
-export const isMoving = (x: PluginSnapshot) => x.state === "starting" || (x.state === "stopping" && !x.parked)
 
 export const HostSnapshot = Schema.Struct({
   hostId: Schema.String,
```
