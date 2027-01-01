# Spike 4: what a reference to a plugin means

**Verdict: KEEP**, with one limit: code that holds the registry can still look a plugin up by its bare name (see "What is left").

| Clause of the rule | Answer |
|---|---|
| One module answers it for handle, id, realm and host | Yes: `packages/core/src/Reference.ts`, 79 lines |
| Tested without a host | Yes: `reference.test.ts`, 10 tests on plain data |
| No caller can leave out the check of a retired realm | Yes for whoever goes through a reference: `isThere` is gone, and each `find` checks by itself. Not for code that calls `Resolver.find` with a name |
| DROP: needs more than it hides | No. It gets three things, all data: `plugins`, `realms`, `link`. No callbacks (the wiring module of report 09 took 22) |
| DROP: only moves closures | No. Six differences are gone, each a wrong answer that a test shows on main |

The rule inside is one comparison: what is found for a name of this realm must have this very `Realm` object. One that is retired has no plugins, so a later realm of the same id never matches. No caller has to ask whether the realm is there.

## The rules, and where each was

| Rule | On main | Now |
|---|---|---|
| A handle is its installation | `meantBy`; not asked by `idleIn` | `meant` |
| A handle of another host throws | `refIn` | `meant` |
| The handle of a realm reaches no other realm | `refIn`, `Target.reaches` | `meant` of `fromRealm` |
| A retired realm's handle finds nothing | only `plugin`, by `isThere()` | inside `named`, `meant`, `covers` |
| A bare id is one of this realm | `refIn`, `installs`, and `idOf` of `TestHost.ts` | `nameIn` |
| How a call fails when the realm is gone | built twice, in `realmHandle` and `hostIn` | `fromRealm`, `fromHost` |

`Children.ts`, `ChildHandle` and `Installing.ts` were right: they use the registration itself, or look the realm up at each step.

## What the questions of the brief came to

"Next realm" means: the realm was retired during the call, and another of the same id was opened with a plugin of the same id.

| Member | Result | Test in `overtaken.test.ts` |
|---|---|---|
| `requireActive` of a realm | **Bug.** Succeeds because the plugin of the next realm runs | "`requireActive` of a realm never says…" |
| `reconcile` of a realm | **Bug.** Succeeds for a plugin that was removed, because the next realm's runs. It could also call the next realm's plugin "not for the list to change" | "a list of a realm takes nothing…" |
| `wake` of a realm | **Bug.** Starts a sleeping plugin of the next realm | "`wake` of a realm starts nothing…" |
| `install`, its records | **Bug.** The call fails rightly with `UnknownRealm`, but its records give the state of the next realm's plugin as `after`, and as `before` if the realm was replaced before the request was written | "the records of an `install`…" |
| `awaitIdle({ plugins: [handle] })` | **Bug against BEH-BR-024.** Waits for a later installation of that id | "`awaitIdle` with a handle…" |
| `awaitIdle` of a `Host` that a plugin of a retired realm has kept | **Bug.** Waits for the next realm | "the host that code of a retired realm has kept…" |
| `awaitIdle({ plugins })` of a `RealmHandle` | Refuted: always `UnknownRealm` in the end, as it checks again | |
| `install`, its find after the call | Refuted: it used the new handle, which is bound | |
| `plugin(id)` and its members | Refuted: already right | |
| `reconcile` with "undo" | Not shown. A test of it passed on main, so I removed it. It is bound now all the same | |

All six tests were seen to fail on the source of main, each at its own assertion, and pass with the change.

**How likely.** The records, the handle in `awaitIdle` and the kept host go wrong every time the situation arises. The first three are races. A normal wait sees the moment in which the realm is empty, and answers rightly. They go wrong when the caller's fiber gives way at the wrong step, which Effect does by itself after some number of steps. The tests stop the fiber at every fifth step, with a scheduler of their own and a yield after each step. With that, `requireActive` was wrong at 91 of its first 95 steps on main. In practice this needs a realm that is retired and opened again at once.

## Interface

```ts
interface Named { id: PluginId; find: () => Registration | undefined }   // was in Wanted.ts
interface Standpoint<E> { id; realm: Effect<Realm, E>; gone; named(id); meant(ref); covers(pluginId) }
makeReferences({ plugins, realms, link }): { of(registration); mark(named); fromRealm(realm); fromHost(realm) }
nameIn(realmId, ref): PluginId            // also for TestHost
namedIn({ plugins }, realm, id): Named    // also for Reconcile
```

`Host.ts` keeps the handles and the operations. `installs`, `operationsIn` and `idleIn` take a `Standpoint`. `Lazies.wake` takes the realm as an effect, asked for under the lock, in place of an id. `reconcile` checks the realm in the same step in which it compares the list with what is installed.

## Numbers

| | Main | Spike |
|---|---|---|
| `Host.ts` | 619 lines | 606 |
| `packages/core/src` | | +161 −93 (net +68, of which `Reference.ts` is 79) |
| Tests | 2,718 | 2,734, all pass |
| Changed tests | | `wanted.test.ts`, one import |
| Public types | | none changed |

## Mutants, by hand

Run against nine test files. Caught, 16 of 18: no look at the realm; a handle as its name; another host accepted; hosts compared by id; the handle of a realm reaching others; `covers` for a retired realm; a handle not held to the realm; the handle of an `install` by name; names of the host in a realm not bound; records by name; `wake` by realm id; idle by realm id; `awaitIdle` by name; the wait of a list by name; the realm checked before the look with plugins by name; the snapshot of a realm not checked at the end.

**Not caught, 2:** `toStand` by name ("undo"), and `heldAgainst` by name. I found no case in which they answer wrongly on main. They are changed so that `Reconcile.ts` has one way to look a plugin up.

## Decisions for the maintainer

1. **`awaitIdle` with a handle.** BEH-BR-024 says a handle means its installation alone, in any member. BEH-BR-040 says `awaitIdle` with `plugins` "MUST follow the names, not the installations". I took 024: a name follows the name, a handle its installation. 040 needs that sentence changed.
2. **`awaitIdle` of a kept `Host`** whose realm is gone now ends at once with the snapshot, as it did on main while no other realm had the name. Its other members are a defect then. It could be one too; I did not add a new failure.
3. **`requireActive` when the realm goes during the wait** still says `NotActive` with "uninstalled", and not `UnknownRealm`. Both are true; BEH-BR-147 can be read to want the second.

## Risks

- `Host.ts` and `Reconcile.ts` are also changed by spikes 3, 5 and 6. Spike 5 replaces `idleIn`: it should take `covers` and `meant` from here, or the bugs of `awaitIdle` come back.
- The three race tests depend on Effect's scheduler interface (`MixedScheduler`, `MaxOpsBeforeYield`). They take about 1.2 s together.

## What is left

`find(registry, name)` is still used by name in `Settling.inTheWayOf`, `Builds.ts`, `Observation.standingOf`, and through the last in `giveUp` of `Reconcile.ts`. Each runs within one step or inside a list. I did not test them with a realm that is replaced.

## Formal models

`check-formal-drift.ts` compares commits, and I made none. I ran its `driftOf` on the worktree instead. An adoption must change the model or write a `formal-exempt` line for:

- `RealmRetire`: `Host.ts: installs`
- `Wanted`: `Reconcile.ts: toRun, toStand`
- `ListTurns`: `Reconcile.ts: heldAgainst, applyWhole`
- `Aftermath`: `Reconcile.ts: applyWhole`

`RealmRetire` is the one to look at: it may be worth a second realm of the same id. For the others only the lookup changed.

## Spec files to touch

- `references/core/behaviors/03-installation.md`: Source; BEH-BR-024, `awaitIdle` with a handle
- `05-activation.md`: BEH-BR-040, the sentence about names; Source
- `17-realms-and-interception.md`: BEH-BR-147, a call in progress; Source
- `18-reconciliation-and-confluence.md`: a list whose realm is replaced
- `23-audit-sink-and-record.md`: what `before` and `after` say then
- `27-manifest-and-lazy-activation.md`: BEH-BR-245, `wake`
- `33-realm-families.md`: BEH-BR-335
- `traceability.md` (module and test files), `README.md` (change register), `CHANGES.md`

## Checks on the final state

Green: `pnpm typecheck`, `npx tstyche` (114), `pnpm lint`, `pnpm circular`, `npx vitest run --maxWorkers=3` (2,734), and `pnpm spec:verify` (0 failures; run just before a last edit of one test file).

Not run: `formal/check.sh`, coverage, and a measurement of speed. The new lookup adds one comparison. The patch was not tried together with those of the other spikes.
