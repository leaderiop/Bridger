# Spike: do #90 and #91 solve the author's problem, and what must versioned contracts do?

**Verdict.**

| | Verdict | Before merge |
|---|---|---|
| R11 TestHost, #90 | **Solves it**, for its scenarios; not shorter than by hand | Add `run`, and keep a failing assertion from becoming a timeout |
| R13 ContributionRegistry, #91 | **Partly.** Both problems of the review are solved, but whoever runs an entry does not hold the plugin that added it | Hold it; recommend a plugin as the owner, not the application |
| R14 versioned contracts | Not built; 13 acceptance tests are ready | Versions and ranges first; member names next; nothing else |

Base: c4c06b8 (#92 on #91 on #90). Nothing in `packages/core/src` is changed. All use is in `packages/core/test/api-spike/` and imports only `@bridger/core`, `@bridger/core/testing`, `effect` and `@effect/vitest`.
A gap is a test with `it.effect.fails`: it states what an author expects, and turns red once that is true.

## R11: TestHost

All six scenarios work, everything is importable and typed, no cast was needed. Two plugin faults and the ports are one line each.

| Scenario | TestHost, lines | By hand, lines |
|---|---|---|
| fake dependency (in `base`) | 6 | 6 |
| fake dependency as a plugin | 9 | 9 |
| gate and audit trail | 13 | 16 |
| build that fails once | 12 | 11 |
| slow caller at the drain limit | 15 | 13 |
| **Together** | **55** | **55** |
| slow caller through `Fault.holdLease` | 15 | not written |

The left column also uses the 8-line helper `run.ts`. So the gain is not length. It is control over the order of steps, and a trail that is complete when it is read: by hand the "completed" record is not there yet when `remove` returns, and the first version of that test failed for it.

Gaps, ranked:

1. **A failing assertion can be lost.** While a caller made with `Effect.forkChild` sleeps on the `TestClock` and holds a lease, the end of the scope waits for that lease, on a clock that nobody moves. Vitest then reports "Test timed out in 5000ms" and "Hook timed out in 10000ms", and never the assertion. `Bridger.make` does the same. #90 states the limit in the comment of `TestHost`, but its summary says that a failing test "reports its assertion, not a timeout": true for a held call (measured), not for a held lease. With `Effect.forkScoped` after the host, the assertion is reported. **Ask:** that advice in the comment, or a close of `TestHost` that takes leases back without the clock.
2. **Every call that waits must be forked, stepped and joined.** `yield* host.remove("x")` and `yield* handle.awaitActive()` are what everybody writes first; both end in a bare timeout. **Ask:** `readonly run: <A, E, R>(call: Effect<A, E, R>) => Effect<A, E, R>`. `run.ts` is that function in 8 lines. When steps are not enough it says: `the call waits for the clock or for a lease; pending: nothing; plugins: invoices stopping`.
3. **A fault for an id that is never installed does nothing**, without a word (test: "gap: a fault for a plugin that nobody installs"). **Ask:** say so when its scope closes.
4. **Faults do not reach children**, so members of a `Plugin.group` cannot be made to fail (test: "gap: a fault reaches a plugin that another one mounts"). It is documented. Can wait.

## R13: ContributionRegistry

Order, the feed, duplicates, `owner`, `inspect` and removal with the contributor all work.

**Problem 1, an entry that runs while its contributor goes: solved through `use`.** The database stays open, the removal waits. It is still there for who runs a value taken from `view`, `get` or `changes`. That is documented, and any registry that shows values has it.

**Problem 2, a restart of the list rebuilds its contributors: solved**, by three arrangements that all work today:

- The registry is in `base` (what the PR says).
- The registry is a plugin of its own. The renderer restarts, the contributors do not.
- A contributor takes the menu as `optional` and adds in `whenAvailable`. Then even a restart of the registry does not rebuild it.

Gaps, ranked:

1. **The drain is not the host's.** An entry holds the contribution, not the plugin. So the wait happens inside the close of the plugin, under its `closeTimeout`:
   - With all defaults (30 seconds for both), removing a plugin whose entry runs for 40 seconds fails with `CleanupError: a finalizer is still running after 30000 ms`, and the plugin stays `failed` as if it had leaked.
   - `remove(..., { drain: "2 minutes" })` does not help. `{ drain: "5 seconds" }` never gives `DrainTimeout`. `abort` is refused with `Conflict`. `inspect` shows `leases: 0`.
2. **"Uninstall me" from a menu waits for itself.** An entry that removes its own plugin hangs until the limit and leaves the plugin `failed`. A listener of the event bus that does the same gets `WouldDeadlock` at once.
3. **A registry in `base` is one for all tenants.** The same plugin in two realms: the second one fails with `DuplicateContribution`, and each tenant sees the entries of the other. With the registry as a plugin in an isolated realm nothing is shared.
4. **The failure does not say which id.** The snapshot has `message: "DuplicateContribution"` and nothing else. **Ask:** a `message` with the id, and the registry.

### The fix for 1 and 2

Tried in a copy of the package, not here: `use` also takes its lease on the run of the contributing plugin, as a listener does.

```diff
@@ -3,8 +3,9 @@
 import { ContributionUnavailable, DuplicateContribution, type LeaseRevoked, type LeaseTimeout } from "./Errors.js"
 import { checkLimits, limitOf } from "./internal/duration.js"
 import { makeLatest, makeNotices, type Numbered } from "./internal/feeds.js"
-import { endWithin, leasing, runWithin, takeBack, type Leasing, type UseOptions } from "./Lease.js"
-import { ActivePlugin, nameOf, type Held } from "./Registration.js"
+import { endWithin, HeldPlugins, leasing, runWithin, takeBack, type Leasing, type UseOptions } from "./Lease.js"
+import { ActivePlugin, isOver, nameOf, type Held, type Owner } from "./Registration.js"
+import { HashSet } from "effect"
 import type { PluginId } from "./Snapshot.js"
 
 export interface RegistryEntry<A> {
@@ -77,7 +78,16 @@
   readonly entry: RegistryEntry<A>
   /** "leaving": out of sight, while its id is still taken. */
   state: "there" | "leaving"
+  readonly plugin: Owner | undefined
 }
+/** Whoever uses an entry holds its plugin too, like a caller of `Host.use`: so the limits, `force` and `abort` of the host apply. */
+const heldBy = (all: ReadonlyArray<Contribution<any>>) => new Map<Held, { readonly serviceId: string }>(all.flatMap((x) => {
+  const named = { serviceId: x.entry.id }
+  return x.plugin ? [[x, named], [x.plugin.running, named]] as const : [[x, named]] as const
+}))
+const holding = <A, E, R>(all: ReadonlyArray<Contribution<any>>, run: Effect.Effect<A, E, R>) => Effect.flatMap(HeldPlugins, (held) =>
+  Effect.provideService(run, HeldPlugins, all.reduce((set, { plugin }) => plugin ? HashSet.add(set, nameOf(plugin.registration)) : set, held)))
+const isThere = ({ plugin, state }: Contribution<any>) => state === "there" && !(plugin && isOver(plugin))
 const inOrder = (a: RegistryEntry<unknown>, b: RegistryEntry<unknown>) => a.priority - b.priority || (a.id < b.id ? -1 : 1)
 
 /** Lives as long as the scope. What was added stays until its own scope closes. */
@@ -89,9 +99,9 @@
 
   const there = (id: string) => {
     const found = contributions.get(id)
-    return found?.state === "there" ? found : undefined
+    return found && isThere(found) ? found : undefined
   }
-  const allThere = () => Array.from(contributions.values()).filter(({ state }) => state === "there")
+  const allThere = () => Array.from(contributions.values()).filter(isThere)
   const show = Effect.suspend(() => views.set({ revision: views.get().revision + 1, entries: allThere().map(({ entry }) => entry).sort(inOrder) }))
   const withdraw = (contribution: Contribution<A>) => Effect.gen(function* () {
     const { entry: { id, owner } } = contribution
@@ -110,7 +120,7 @@
       if (!Number.isFinite(priority)) throw new Error(`registry ${name}: the priority of ${id} must be a finite number`)
       const plugin = Option.getOrUndefined(yield* ActivePlugin)
       if (contributions.has(id)) return yield* Effect.fail(new DuplicateContribution({ id }))
-      const contribution: Contribution<A> = { entry: { id, priority, value, ...(plugin && { owner: nameOf(plugin.registration) }) }, state: "there", leases: new Set() }
+      const contribution: Contribution<A> = { entry: { id, priority, value, ...(plugin && { owner: nameOf(plugin.registration) }) }, state: "there", leases: new Set(), plugin }
       const listed = { registry: name, id }
       contributions.set(id, contribution)
       plugin?.running.contributions.add(listed)
@@ -123,11 +133,11 @@
     use: <B, E, R>(id: string, run: (value: A) => Effect.Effect<B, E, R>, { timeout }: UseOptions = {}) => leasing((): Leasing<B, E | ContributionUnavailable | LeaseRevoked | LeaseTimeout, R> | Effect.Effect<never, ContributionUnavailable> => {
       const contribution = there(id)
       if (!contribution) return Effect.fail(new ContributionUnavailable({ id }))
-      return { on: new Map([[contribution, { serviceId: id }]]), use: (leased) => runWithin(leased, Effect.suspend(() => run(contribution.entry.value)), { timeout, first: id, named: (id) => ({ id }) }) }
+      return { on: heldBy([contribution]), use: (leased) => runWithin(leased, holding([contribution], Effect.suspend(() => run(contribution.entry.value))), { timeout, first: id, named: (id) => ({ id }) }) }
     }),
     useAll: (run, { timeout } = {}) => leasing(() => {
-      const view = views.get()
-      return { on: new Map(allThere().map((x) => [x, { serviceId: x.entry.id }])), use: (leased) => runWithin(leased, Effect.suspend(() => run(view)), { timeout, named: (id) => ({ id }) }) }
+      const all = allThere(), view = { ...views.get(), entries: all.map(({ entry }) => entry).sort(inOrder) }
+      return { on: heldBy(all), use: (leased) => runWithin(leased, holding(all, Effect.suspend(() => run(view))), { timeout, named: (id) => ({ id }) }) }
     }),
     revocations: notices.stream
   }
```

With it the three tests of gaps 1 and 2 pass. Two tests of #91 fail, and both state the present decision: one expects `LeaseRevoked` where there is now `WouldDeadlock`, one expects entries to go out of sight before the drain. The two tests here that begin with "today" fail too, as they should. All other core tests pass.
Its cost: while the host drains, `view` still shows an entry that `use` already refuses. A real version should publish a view when the plugin begins to stop.

### Which ownership is better

| | registry in `base` (PR) | registry as a plugin | points owned by the host (review sketch, not built: judged) |
|---|---|---|---|
| Renderer restarts | contributors stay | contributors stay | contributors stay |
| Comes with a plugin at run time | no, `base` is fixed | yes | yes |
| Tenants | shared, ids collide | separate with `isolate` | shared, unless points learn realms |
| Contributor without a list | waits, or `optional` | waits, or `optional` | runs |
| New API | none | none | a second bus |

**Keep the registry as a service; drop the sketch.** Its real advantage was that the host knows who uses what, and the fix above gives that without new API. But the recommendation should be the second column:

```ts
export class Menu extends Context.Service<Menu, ContributionRegistry.Registry<MenuItem>>()("shell/Menu") {}
export const menu = Plugin.define({
  id: "menu", requires: [], provides: [Menu],
  build: Layer.effect(Menu, ContributionRegistry.make<MenuItem>({ name: "menu" }))
})
```

The comment on `Registry` ("belongs to no plugin: make one for the application, and give it to plugins as a base service"), BEH-BR-162 and ADR-BR-024 say otherwise, and give no warning about tenants.

## R14: versioned contracts

`r14-contracts.test.ts` holds two tests of today and 13 skipped ones with exact results. They compile against a sketch of `Contract.local` from BEH-BR-225; they have never run.

**Today:** with one shared key object both plugins become active and the call dies with `TypeError: x.refund is not a function`. With two copies of the key the consumer fails with `KeyMismatch`, even when the versions fit.

| Test | Expected |
|---|---|
| 1, 2 | `install` of either side fails with `IncompatibleContract`, whatever the order; nothing is registered |
| 3 | `checkout requires shop/Pay@2 ^2.1, but pay provides 2.0.0` |
| 4 | A provider that is new enough binds, though its key is another object; `inspect` shows `bound: "2.1.0"` |
| 5 | `replace` with an older provider: `ReplaceError` with that cause, before anything stops |
| 6 | A disabled plugin is checked at `enable` |
| 7 | Optional: an older provider counts as absent and fails nothing; a newer one is then used |
| 8 | Realms: only the provider that the consumer would get counts; both realms are named |
| 9 | `base`: named "base"; without a declared version: `..., but base provides it without a version` |
| 10 | `reconcile` upgrades the provider first, whatever the order of the list |
| 11, 12 | Ranges outside the major or the grammar; what each range matches |
| 13 | A provider that says 2.1 without `refund` is refused by the name of the member |

**Where the smallest useful part ends: after test 12.** That is a version on a key, the range, the check at `install`, `replace` and `enable`, optional as absent, `baseContracts`, the relaxed object check, and the message. Member names (13) only catch a provider whose declared version is wrong; they are cheap and may come along.
**Leave out:** `Contract.make` with codecs, schema digests (clause 3b), `parseOptions`, method timeouts, `Contract.at`, contract registries, proposals.

Two things to settle:

- BEH-BR-228 gives `IncompatibleContract` no `message`. Like `DuplicateContribution`, it would then be printed as its bare name. Test 3 asks for one.
- If the smallest part ships first, `Contract.local` is an odd name for the usual case.

## Checks

| Check | #90 + #91 + #92 as built | With the files of this spike |
|---|---|---|
| `vitest run` | 1,599 passed, with coverage 99.88% lines, 98.16% branches | 1,625 passed, 6 expected to fail, 13 skipped |
| `pnpm typecheck` | passed | passed |
| `pnpm lint` | passed | passed |
| `pnpm types` | 37 tests passed | not run again |
| `pnpm circular`, `pnpm spec:verify` | passed, 0 failures | not run again |

In one run on the busy machine `defects.test.ts` ("BEH-BR-107, 116") hit its limit of 20 seconds. It passed in the runs before and after.

## Specs that the recommendations would change

- #90: BEH-BR-178 and ADR-BR-026 (`run`, the end of a scope with a held lease).
- #91: BEH-BR-162, 164, 166, 167 and ADR-BR-024 (owner of a registry, the lease on the plugin), and the texts of `DuplicateContribution`.
- R14: BEH-BR-228 (`message`), ADR-BR-040 (what comes first).

## Not checked

- #92 (Generation) was only in the full checks. Its known limit, that only its owner's fiber may publish, was not tried from outside.
- `force` with the trial fix, and the trial fix under #91's own mutation tests.
- The skipped tests of R14 have only been compiled.
