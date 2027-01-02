# Models of what `packages/core` does at the same time

`StopProtocol.tla` states in TLA+ how leases, stops and calls of `packages/core` act on each other (`Lease.ts`,
`Stops.ts`, `Children.ts`, `Operations.ts`, `Builds.ts`, `Close.ts`). TLC goes through every order in which that can happen, for a few
plugins and calls.

    pnpm formal:check

This needs Java 11 or later, and the first run downloads TLC. It is not part of `pnpm check`; CI runs it as two
jobs of its own: `bash formal/check.sh stop-protocol`, and `smaller` for the smaller models below.

## What it checks

| Property | Statement | Source |
| --- | --- | --- |
| `NoCloseUnderLease` | No plugin closes while a lease on it is in use, the finalizers of that work included | INV-BR-006 |
| `DependentsCloseFirst` | No plugin closes before all that captured it has closed | INV-BR-005 |
| `ActiveHasProviders` | What is active has all that it uses, also after a stop was undone | BEH-BR-074 |
| `FinalStaysFinal` | A stop that is final is neither undone nor parked | BEH-BR-074, 079 |
| `AdmittedOnlyWhenActive` | A lease is granted only while all that it is on is active | BEH-BR-081 |
| `WaitingIsPending` | A call that waits is the operation in flight on its plugin | BEH-BR-073 |
| `ChildrenGoFirst` | Nothing of a parent closes before its children are gone, and none outlives its run | BEH-BR-121, 125 |
| `ParkedHasCause` | A stop stays parked only for a call about that plugin, or while something it needs is not back | BEH-BR-074, 080 |
| `RemovalsEnd` | Whoever unmounts a child, or closes the scope it was mounted in, sees it gone, unless its parent is left parked | BEH-BR-121 |
| `CallsEndUnlessStuck` | The same of a call, with a lease that never ends: only a stop that was never its own, and that is final, can keep it waiting | BEH-BR-074 |
| `CallsEnd`, `EndingEnds`, `HostRests` | Every call ends, so does every stop that is final, and a host that closes comes to rest | INV-BR-017, 030 |

| Case | Plugins | Calls |
| --- | --- | --- |
| `chain.cfg` | C uses B, B uses A; two runs each | Two, each on any plugin, with any of `remove`, `restart`, `replace` and any `onDrainTimeout` |
| `diamond.cfg` | B and C use A, D uses both; one run each | Two, `replace` |
| `pair.cfg` | B uses A; two runs each | As the chain |
| `liveness.cfg` | B uses A; two runs each | Two, `replace` |
| `family.cfg` | P mounts K, and both use A; one run each | Two, `replace` |
| `used.cfg` | P mounts K, and U, which is no child, uses K; one run each | One, any |
| `nested.cfg` | P mounts M, and M mounts K; one run each | One, any |
| `family-liveness.cfg` | As the family | One, `replace` |
| `deaths.cfg`, `family-deaths.cfg` | As the pair and the family, with one run each for the family; up to two steps of the host die | One, `replace` |
| `deaths-liveness.cfg` | P mounts K; one step dies | One, `replace` |
| `endless.cfg` | B uses A, one run each; the lease from outside never ends (`Endless`) | Two, `replace` |

Each of the first four cases has two leases that are taken again and again: one of a caller from outside on the first and the last plugin
at once, and one that the code of the last plugin holds on the first. With children both are on K: one of a caller from outside, and, in `family.cfg`
and `used.cfg`, one that the code of its parent holds. A parent may mount its child at any time while it builds or runs, and
unmount it at any time; the end of a sub-scope does the same. Any plugin may fail to build or break, and the
host may close, at any time.

A step of the host may die at any moment: a stop, the wait of a call for what it stops, the clearing of a build, the close of a
scope, or the wait for a child that is being removed. `used.cfg` and `family-deaths.cfg` together show that every action happens.

`check.sh` also leaves out one guard at a time (`Mutant`) and expects TLC to find what that breaks. A property that
passes whatever the model does would say nothing.

## What it takes for granted

- **The finalizers of leased work end**, but in `endless.cfg`. Work that never ends keeps its plugin from closing. A call with "revoke" gives
  up on it and parks the stop; a stop that nobody asked for, as after a plugin broke, waits, and so does a call that needs that stop to end first.
  Only work from outside is endless there: that of a plugin ends with the close of the plugin, which has a limit. Only a closing host gives up on
  such work after a time, and then closes the plugin under it: the model leaves that out, so `NoCloseUnderLease` says
  nothing of it.
- A build and a close end: `timeouts.build` and `timeouts.close` see to that.
- Every limit passes at some time. It may pass at any moment, so no duration is part of the model. `"forever"` is not covered.
- Nobody has to release a lease.
- Whoever makes a call, unmounts a child or closes its scope holds no plugin: that one gets `WouldDeadlock` (INV-BR-016).

## What it leaves out

Lazy plugins, optional services, cleanups that fail, the event bus, contributions, generations,
audit and gates, and realms. Of the steps that die: that of a call before it has decided anything, `dismiss` in `Children.ts`
(`packages/core/test/defects.test.ts` has that one), and the close of the host itself. A closing host also
gives up on a cleanup that takes too long: here it ends. `disable` and
`reconfigure` stop a plugin as `remove` and `restart` do. `reconcile` only makes ordinary calls.

## The smaller models

| Model | What it is about | Properties |
| --- | --- | --- |
| `ListTurns.tla` | Lists of one realm take turns while their callers hold plugins, and wait for what they have changed to come to rest (`inTurn`, `awaiting`, `heldAgainst`, `applyWhole` in `Reconcile.ts`; `rest` and `stuckOn` in `Settling.ts`). Other callers restart a plugin, and so does somebody who holds none. `turns.cfg` has three callers and one plugin, `turns-two.cfg` two of each, both with drains that have no limit; `turns-limited.cfg` is the second with a limit. What a caller holds, what its list stops and waits for, and whether it is applied as a whole is any. With two plugins, one holds something that no later start brings back | `CallsEnd`: with a limit every call ends (BEH-BR-156). `CallsEndUnlessCrossed`: without one, all but those of callers that wait for each other. `ToldAtRest`: a list tells only once no other than those that wait for its caller still moves (BEH-BR-068, 157, 322). `ForGoodLast`: one that is applied as a whole stops what it cannot bring back after all else, and only once that has come to rest (BEH-BR-328). `OneAtATime`. `WholeSeesItself`: a list that is applied as a whole does not find out halfway that its caller is in its way (BEH-BR-326). `RefusedChangesNothing`, `NoCloseUnderLease` |
| `BuildWork.tla` | The jobs that a build begins with `Plugin.Runtime.start`, against what it acquires (`internal/layerWork.ts`); `build-work.cfg` has three jobs and two resources | `JobsHaveWhatTheyUse`: no job runs on once anything is released (BEH-BR-090). `FailedBuildCloses` |
| `RealmRetire.tla` | Calls that retire a realm (`retire` in `Realms.ts`) while others install into it, mount children there, use it, remove from it and open its name again (`Installing.ts`, `open` in `Realms.ts`), and while the host closes. `retire.cfg` has one such call, one that takes the realm only when it is empty, and two installs, two plugins with a child of one, a child of a plugin elsewhere, and a name that is used twice; the check also runs it with two calls that remove the plugins; `retire-closing.cfg` has one install, and nobody has to let a plugin go | `NothingNew`: once `retire` has begun nothing comes in but children of the realm's own plugins. `NeverOpensAgain`. `NothingMissed`: a call that could remove all that it found fails only for a child of a plugin elsewhere. `RefusedStays`: a call that takes only an empty realm leaves one with a plugin in it as it is. `CallerSeenFirst`: a caller in its own way hears of it before anything has begun. `OwnRealmOnly`: an install meant for a realm that is gone does not reach the next one of that name. `RetiresEnd` (all BEH-BR-335). `GoneIsEmpty` (INV-BR-044). `ClosedStays`: no realm changes any more once the host has closed (BEH-BR-107). `ClosingEnds`: a host that closes ends each call, also with a holder that never ends (BEH-BR-107, 335) |
| `WayIn.tla` | One plugin comes in (`Installing.ts`), by an `install` or a mount, while others take its name or let it go, open and retire the realm, end the parent and close the host. `way-in.cfg` has a realm name that is used twice | `OnlyFitting`: a configuration that does not fit never comes in, whatever was in the way when it was looked at (BEH-BR-099). `OnlyWhenOpen`: what comes in could in that very step (BEH-BR-018, 121, 335). `ToldIsTrue`: the reason that is told is the first one then, and the configuration is told last. `Ends` |
| `PortCall.tla` | The host asks ports of the application that have to answer (`askPort` in `Port.ts`, `internal/detached.ts`, `ask` in `OperationGate.ts`), while callers leave and the host closes. A port may answer, die or never answer, and may not let itself be interrupted. `port-call.cfg` has one ask of the gate, with or without a limit, and one of another port | `Once`: an ask has one outcome, and a late answer is no other (BEH-BR-221, 274). `OnlyYes`: whatever is no yes refuses. `OnlyApproved`, `NoneOnceClosing`: nothing is changed without a yes, or once the host closes (BEH-BR-108, 218). `EndsInTime`, `LeavingEnds`: the limit and the caller each end the wait, whatever the port does (BEH-BR-188). `CloseEnds`: no gate keeps a host open. `PortsStop`: a port that nobody waits for is stopped, if it lets itself be |
| `MemberCall.tla` | One fiber that calls listeners and contributions, which call each other, while one of them is removed (`internal/memberCall.ts`, `internal/blame.ts`; `blamed` and `invoke` in `EventBus.ts`). `member-call.cfg` has one call from outside with two inside it and one crash, `member-again.cfg` two with one inside and two crashes of the same value | `NoOneElse`: of a defect nobody hears twice, nor anybody but the one in whose work it arose, and nobody of one that was removed. `SomebodyHears`: that one does, once it has left the work (both BEH-BR-142, 168). `HeldWhileItRuns` (BEH-BR-166, 168). `CallsEnd`: also of one that only calls itself (BEH-BR-168) |
| `LostDefect.tla` | One call in another, each with or without a limit, that is interrupted and breaks as it cleans up, or never ends (`internal/blame.ts`, `internal/ownTime.ts`, `internal/diedOf.ts`; `leasing` in `Lease.ts`; `awaited` in `EventBus.ts`). The inner one is of somebody else, a `use`, or what is behind `next` | `ToldOnce`, `OwnerHears`: whoever's work broke is told of it once, whether or not anybody still waits for the work, and nobody else is (BEH-BR-142, 168). `CallerGets`: what is of the caller gets to a caller that has left, for as long as they wait for the cleanup (BEH-BR-084). `GetsBack`: no cleanup keeps the caller of work with a limit |
| `PlanRestart.tla` | A change of one plugin that is planned with `from`, agreed to, and applied, with restarts, other code, other approved changes and the hand of an operator at any moment between (`mismatchesAcrossRuns` and `plan` in `ReconcilePlan.ts`) | `AsAgreed`: what is applied is what was agreed to, in place of what was there then (INV-BR-043). `Survives`: a restart that changed nothing costs no approval (BEH-BR-320) |
| `LateWarning.tla` | What the host tells of once `stallWarning` has passed (`LateWarnings.ts`). `late-plugins.cfg` has one id that is installed twice, with three status objects each: it waits, runs, stops, and comes back from a stop. `late-realms.cfg` has the host, and a realm name that is used twice, while providers come and go | `ToldIsTrue`: a warning is about what is there now, in the very stay or run that it was armed for, and lacks it now (BEH-BR-120, 151, 250, 265). `ToldOnce`: for a stall, for an activation whose stops were undone, for a realm. `NothingOnceClosing`. `TimersEnd`. `LastingIsTold`, `RealmsLookedAt`: what lasts is told of |
| `Aftermath.tla` | What a call or a list breaks among the plugins that need what it changes (`Aftermath.ts`; `guard` and `revive` in `Operations.ts`; `applyWhole` and `takeBack` in `Reconcile.ts`), while others restart, remove or disable a plugin, or one breaks. `aftermath.cfg` has a chain of three plugins and up to two changes, `aftermath-held.cfg` a plugin that the caller may hold | `NobodyMissed`: what ran when a change was decided, and is down once all is at rest, is told, unless it lacks what was taken away on purpose. `NobodyBlamed`: nobody else is. `InstallTells`: also what an `install` has brought up only to fail (BEH-BR-049, 068, 157, 322). `ToldAtRest`: that is told once only those still move that wait for the caller, and `CallsEnd` (BEH-BR-068). `UndoneRunsAgain`: after "rolled back" all that ran runs again (BEH-BR-049, 322) |
| `Wanted.tla` | What a call wants of the plugins that it names: whom it waits for and who falls short (`Wanted.ts`; `toRun` and `toStand` in `Reconcile.ts`), once its changes are made. `wanted.cfg` has a group with a member, a lazy plugin and one that needs the group, each anywhere at first, one step of somebody else, and any kind of call | `ToldAtRest`: the answer is about the state in which the wait ended (BEH-BR-040, 068, 157). `JudgedWasAwaited`: nobody is named that the call did not wait for. `OwnFault`: `requireActive` is refused only for what it asks for, and `OthersAside`: without `dependents` nobody hears of one that did not run before (BEH-BR-040, 157). `Agree`: "fail" and "undo" come to the same over one list, but for a lazy plugin that is down, and for one that others have turned off or removed meanwhile (BEH-BR-157, 322). `CallsEnd` |
| `DispatchWait.tla` | One `check` that wakes and waits for the plugins that have a rule, and sees whose is missing (`Audience.ts`; `begin` and `check` in `EventBus.ts`; `restOfFree` in `Settling.ts`), while they restart, fail, fall asleep, are removed or turned off, and while the host closes. `dispatch-wait.cfg` has two plugins, one of which can sleep, each anywhere at first and any of them held by the caller, and two changes by others | `NothingUnasked`: whoever has a rule and was neither removed nor turned off is asked, also once the host closes. `AllAnswered`. `OffIsNotMissed`. `MissedForCause`: of an open host none is missed that the wait could have brought. `Ends` (all BEH-BR-142) |
| `ListRealm.tla` | A list that is applied as a whole to a realm that is retired meanwhile, and whose name another realm then has, with the same ids (`applyWhole`, `perform`, `takeBack` and `awaiting` in `Reconcile.ts`; `Reference.ts`), and a second list that waits for its turn while its caller holds a plugin of the next realm. `list-realm.cfg` has two plugins | `OwnRealmOnly`: the list does nothing to the next realm (BEH-BR-147, 153, 335). `NothingNew`. `CallEnds`: whatever the next realm does (BEH-BR-322). `ToldAtRest`. `NotForTheNext`: nobody is refused for what they hold there (BEH-BR-156) |
| `RealmFamily.tla` | One key of a family of realms (`RealmFamily.ts`; `filled`, `whenReady` and `emptied` in `internal/ownRealm.ts`): two calls that use it, one of which may call again from inside, evictions by idleness and by two who ask, a lease from outside, and the close of the scope. In `realm-family-forever.cfg` no drain has a limit and nobody leases from outside | `OneCreation`: calls of one key share one creation (BEH-BR-331). `NoUseCut`, `IdleIsUnused` and `NeverForced`: an eviction neither takes a plugin from who uses it, nor begins by itself while a call holds the member (BEH-BR-332, 333). `RefusedStays`: a member that was rejected is not made again by a `use` (BEH-BR-334). `NothingLeft`: nothing is there after the close (BEH-BR-329). `UsesEnd`, `InsideEnds`, `EvictionsEnd`, `CloseEnds`: each wait ends |
| `Handoff.tla` | The state that a run hands to the next (`Handoff.ts`, and the steps of `Stops.ts` and `Builds.ts` that use it), while calls replace the plugin, start it anew or turn it off, with or without its state, what it requires comes and goes, builds and steps fail, and the host closes. `handoff.cfg` has four runs, four calls, and three definitions of which one has no handoff. In `handoff-back.cfg`, with two calls, a `replace` can name what it brings back: the new definition does not build or import, waits for a service, or goes up and has to go again, and the way back is refused or overtaken | `OneOutcome`: each export has one record (BEH-BR-350). `ImportedOnce`. `NotDiscarded`: a build that has begun to import is published, or fails (BEH-BR-349). `OnlyOnTheWay`: nothing is held but for a build that is on its way, and `LetGo`: it always ends (BEH-BR-351). `RestartKeeps`: a `restart` during the build loses nothing, unless it is to be cold. `ColdIsCold`: what a call with `cold` has given up reaches no run, whatever call comes after it, and `ColdExportsNothing` (BEH-BR-351, 353). `ComesBack`: a definition that comes back before anything else has gone up has the state, and `Newest`: no run gets one that is older than what another has served since (BEH-BR-352) |
| `OwnWait.tla` | One caller that holds plugins (by leases, or as a build, a finalizer or a cleanup that runs again) and waits for one to stop, to go or to come to rest (`callerHolding` in `Reentrancy.ts`; `dismissOnce` in `Children.ts`), while others stop plugins, and builds end or fail. `own-wait.cfg` has every graph of three plugins, `own-wait-four.cfg` those of four that three cannot show | `Sound`: no call that is let through waits for ever for its own caller (BEH-BR-088, 121, 126). `Precise`: none is refused that would have ended, but where another call may free what it waits for |

`OwnWait` has no limit on a drain, no parked stop and none that is taken back, no groups and no realms. It asks its questions of the caller's own wait only: callers that wait for each other are in `ListTurns`.

`ListTurns` takes for granted that a caller lets go once its call has ended. It leaves out what a list installs, builds that call `reconcile`, and a
call that is interrupted: `packages/core/test/in-force.test.ts` has these. What needs a plugin that starts again is no plugin of its own there: a
list waits for the one that starts. A call on one plugin waits in the end as a list does that is not applied as a whole.

Callers can wait for each other for ever when a drain has no limit: one holds x, and its call waits for y to come back; another holds y and
restarts x with `drain: "forever"`. The host sees only that a caller is in its own way (BEH-BR-088). `check.sh` has TLC show such a circle, so that
this stays true or is changed here. With a limit the restart gives up, and both calls end. In
`BuildWork` the end of all jobs is one step, and a job that begins another while it ends is left out: the code asks again until none is left.

`RealmRetire` takes for granted that whoever uses a plugin lets it go at some time, though no limit has to pass; in `retire-closing.cfg` only that the close of the host takes a plugin from who still uses it. The removal of a plugin with its
children is one step in it, as `StopProtocol` has what happens within. It leaves out the order in which the plugins go, "park", approvals that are
refused, and cleanups that fail. A list is no more in it than the installs that it makes, also those that take it back.

`WayIn` takes for granted that a configuration stays what it was read as, and that reading it ends (`buildTimeout`). It leaves out what does not change with time, such as a definition that is invalid,
and what a policy or the refusal list says, which is asked once, in the last step.

`PortCall` takes for granted that every limit passes at some time, and that nobody has to answer, to leave or to close. It leaves out what the
code of a port sees (`packages/core/test/code-context.test.ts` has that), the record of an ask, a policy that changes its mind, the sinks, which are told and not asked, and
the close of a plugin whose caller waits for a policy.

`MemberCall` is one fiber: what is told follows from the order of the calls, so only the removal happens at the same time as something else. It takes for
granted that a work which has seen a value, and meets an equal one again, sees the same defect: the code cannot tell them apart. It leaves out what
`emit` and the later listeners of a `parallel` tell, which is all that they fail with, and plugins: each entry stands for its own.

`LostDefect` takes for granted that what a defect is told to ends, and that an interruption gets through to work that is not cleaning up. It leaves out the caller's own code that breaks behind `next` after the grace: nobody is
there to get that any more. Who is told when nothing is interrupted, and values that are equal, are for `MemberCall`.

`PlanRestart` takes for granted that the application gives the `from` that it has stored with the plan, and that a digest tells code apart. It leaves out the other plugins: a plan does not tell which code those have that it leaves alone.

`LateWarning` takes for granted that a plugin which has added what its manifest declares does not lack it later: the code arms no timer then. A look is
one step in it, as the code looks between two changes. It leaves out how long a timer runs, "never", and the warning that does not wait.

`Aftermath` takes for granted that a drain has a limit, or that whoever else uses a plugin lets it go; that a caller holds none that the call stops, for
which it gets `WouldDeadlock`; and that a build with the same providers ends in the same way. The retries after an undo are one step in it. It leaves out
turns, which `ListTurns` has, `timeout`, children and groups, lazy plugins but for the name of one in a list, parked stops, a `retry` or `enable` by others, and
a host that closes. Of an undo that is refused halfway it says nothing. Others do one thing in all, and at most two plugins are changed.

`Wanted` begins once all changes of the call are made, and takes for granted what `Aftermath` remembers of them. It leaves out what waits because its provider was
taken away on purpose, groups in groups, and what becomes of an undo. Any plugin may be anywhere at first, also where no call would have left it.

`DispatchWait` takes for granted that every build and every stop ends, but for the stop of a plugin that the caller holds. It leaves out listeners that are not rules, those of the
application, a listener that is registered before its plugin is active, `requiredFrom`, realms, versions of an event, children, and plugins that wait for a service: one on its way
just starts. `parallel` and `ask` wait in the same way, and miss nobody.

`ListRealm` takes for granted that what the list has begun in its own realm ends. It leaves out what a list replaces, turns off or removes, the retries after an undo, lists that are not
applied as a whole (they wait by the same references), and what both callers hold in their own realm, which `ListTurns` has.

`Handoff` takes for granted that a stop ends, which `StopProtocol` shows. It leaves out the time that each step has (one that is late has failed), what the steps do with the value, and the children of the plugin.

`RealmFamily` takes for granted that the host does what it is asked in one step, or says at the limit that it did not; `RealmRetire` and `ListTurns` have those steps. It leaves out a gate that refuses an eviction,
which ends as one whose time is up, and a realm that somebody else retires. An idle eviction never comes before whoever waited for the one before it: the time begins anew at its end.

## What a pass means

In the model, within these bounds, nothing goes wrong. It is no proof of the TypeScript, and evidences no requirement
(CCR-BR-004). Whoever changes a function that a model stands for has to change the model too. Each model lists those functions at its top, and
`node scripts/check-formal-drift.ts origin/main` fails when one of them has changed and its model has not; CI runs it on pull requests. Comments and
layout do not count, on either side. When the model still holds, a line in a commit message says why:

    formal-exempt: ListTurns: only the text of an error has changed

This shows that somebody has looked, not that the model is right. It sees nothing of a function that no list has: add those that a change brings in.

When TLC finds something, follow its trace in the code first. If the code does the same, begin with a test of it in
`packages/core/test/stops.test.ts`.
