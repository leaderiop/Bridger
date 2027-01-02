# Error catalog

Status: **checked by `references/kit/scripts/verify-errors.sh`** against the table and the sources. This page is the human-facing form of
[kit BEH-KT-052](../../references/kit/behaviors/07-error-catalog.md#beh-kt-052-the-catalog-v01). When the kit exists it will be generated from
`ErrorCatalog.entries`; until then it is maintained from that table, and the script fails on drift. Every error carries identifiers and a
message, never a configuration value ([ADR-BR-008](../../references/core/decisions/008-error-taxonomy.md)).

Kinds: **error** — a typed error a caller can catch with `Effect.catchTag`; **port-error** — the error of a port you implement, never seen by an operation caller; **record-only** — appears only in an audit record; **defect** — a programming error, not a typed error.

Origin `event-delivery` is the companion package `@bridger/durable-bus` (its name is intent, not a claim).

**If you use `@bridger/core`, these are all the errors that you can meet:**
[`AccessDenied`](#accessdenied), [`AccessRefused`](#accessrefused), [`ActivationFailed`](#activationfailed), [`AdmissionClosed`](#admissionclosed), [`ApplyRolledBack`](#applyrolledback), [`AuditUnavailable`](#auditunavailable), [`AuditWriteFailed`](#auditwritefailed), [`CallLogUnavailable`](#calllogunavailable), [`CapabilityDenied`](#capabilitydenied), [`ChildNotAllowed`](#childnotallowed), [`CleanupError`](#cleanuperror), [`ConfigFingerprintFailed`](#configfingerprintfailed), [`ConfigFingerprintUnavailable`](#configfingerprintunavailable), [`ConfigInvalid`](#configinvalid), [`Conflict`](#conflict), [`ContributionUnavailable`](#contributionunavailable), [`DependencyCycle`](#dependencycycle), [`DigestRefused`](#digestrefused), [`DrainTimeout`](#draintimeout), [`DuplicateAnnotationKey`](#duplicateannotationkey), [`DuplicateContribution`](#duplicatecontribution), [`DuplicatePlugin`](#duplicateplugin), [`DuplicateProvider`](#duplicateprovider), [`GateRefused`](#gaterefused), [`GenerationDrainTimeout`](#generationdraintimeout), [`HostClosed`](#hostclosed), [`IncompatibleContract`](#incompatiblecontract), [`IncompatibleEvent`](#incompatibleevent), [`IncompatibleEngine`](#incompatibleengine), [`Interrupted`](#interrupted), [`InvalidCallEntry`](#invalidcallentry), [`InvalidDefinition`](#invaliddefinition), [`InvalidRealm`](#invalidrealm), [`KeyMismatch`](#keymismatch), [`LeaseRevoked`](#leaserevoked), [`LeaseTimeout`](#leasetimeout), [`ListNotApplied`](#listnotapplied), [`LoadFailed`](#loadfailed), [`ManifestMismatch`](#manifestmismatch), [`MonotonicAnnotation`](#monotonicannotation), [`NoPluginPrincipal`](#nopluginprincipal), [`NotActive`](#notactive), [`NotOwned`](#notowned), [`OperationRejected`](#operationrejected), [`PartialApply`](#partialapply), [`PlanStale`](#planstale), [`PolicyMismatch`](#policymismatch), [`PrincipalForged, PrincipalRetired`](#principalforged-principalretired), [`ProposalsFailed`](#proposalsfailed), [`RealmInUse`](#realminuse), [`RealmMismatch`](#realmmismatch), [`ReasonRequired`](#reasonrequired), [`ReplaceRolledBack`](#replacerolledback), [`ResolutionRefused`](#resolutionrefused), [`RuleMissing`](#rulemissing), [`ServiceEnded`](#serviceended), [`ServiceUnavailable`](#serviceunavailable), [`SettleTimeout`](#settletimeout), [`Superseded`](#superseded), [`Unattributed`](#unattributed), [`UnknownPlugin`](#unknownplugin), [`UnknownRealm`](#unknownrealm), [`WouldDeadlock`](#woulddeadlock).

An entry that is not in this list, and everything from [Companions](#companions) on, is specified and not released.

To treat errors as a group, use `Effect.catchIf(isRefusal, …)` for a change that was not allowed, and `isDefinitionError` for a
definition that was not taken.

## Core

### DuplicatePlugin

*error* · origin: core · raised by: `install`

- **Cause.** A plugin with this id is already registered in the realm. When that one has failed, `failure` says why: an `install` that fails with `NotActive` leaves the plugin installed.
- **Example.** `host.install(logger)` twice in the default realm.
- **Fix.** `replace` it, `remove` it first, or install into another realm. To try a failed one again, call `retry` of its handle, `host.plugin(id)`, and not `install`.

### NotOwned

*error* · origin: core/18 · raised by: in `rejected` of the report of `reconcile`, and in `failed` of `ApplyRolledBack`

- **Cause.** The list names a plugin that no list of this name has installed: `owner` says whether `install`, another list or a parent brought it.
- **Example.** `host.install(db)`, then `host.reconcile("app", [{ plugin: db }])`: "plugin db is not for the list app to change: a call of `install` brought it, so remove it first, or leave it out of the list".
- **Fix.** Let one of them own the plugin: remove it and give it to the list, or leave it out of the list.

### DuplicateProvider

*error* · origin: core · raised by: `install`, `replace`, `enable`

- **Cause.** Another plugin (or the base) already holds the provider slot for the key in this resolution scope (`provider`: its `{ id, realm }`, or "base").
- **Example.** Two plugins both list `Logger` in `provides` in the same realm.
- **Fix.** Remove or disable the other provider, isolate the key in a realm, or for several implementations use a registry and selector (BEH-BR-307).

### DependencyCycle

*error* · origin: core · raised by: `install`, `replace`, `enable`, child install; `reconcile` (per entry)

- **Cause.** The definition would close a cycle of `requires` (`path` lists it, each plugin as `{ id, realm }`); in `reconcile`, edges on a cycle are ignored for the order and the desired-list entry that closes the cycle is rejected with it (BEH-BR-156).
- **Example.** `a` requires `B` provided by `b`, which requires `A` provided by `a`; `path` is `[{ id: "a", realm: "default" }, { id: "b", realm: "default" }, { id: "a", realm: "default" }]`.
- **Fix.** Break the cycle: move the shared part into its own plugin, or make one edge `optional`.

### InvalidDefinition

*error; error (cause)* · origin: core · raised by: `install`, `replace`, `enable`; as the cause of a lazy plugin's failure in phase "load"

- **Cause.** The definition is malformed (`id`, `reason`): bad id, duplicate key, key both required and provided, an invalid contract, or a manifest that does not agree with it (`reason` begins "manifest:"). Or it is in the wrong realm: it provides a service that its realm does not isolate ("non-isolated-provide-in-realm:"), or means a service of the default realm that `BridgerOptions.shared` does not list ("not-shared:"). In a list for `reconcile`, an entry has a field that nobody reads, such as `disable` for `disabled` (CCR-BR-131). So has the definition itself, such as `require` for `requires` (CCR-BR-149). For a lazy plugin, the loaded definition broke a rule that a manifest cannot carry — `volatile`, `health` or `handoff` — so the plugin is `failed` with phase "load" and the loaded definition is discarded (core BEH-BR-246, BEH-BR-346).
- **Example.** A hand-written definition with `id: ""`; a lazily loaded definition whose `handoff` has an empty `version`.
- **Fix.** Use `Plugin.define`, which reports most of these at compile time. For a load failure, fix the loaded definition, then `replace` or `retry`. For the wrong realm, install it through the handle of the right one, or add the service to that realm's `isolate`, or to `shared` if every tenant is to have it.

### UnknownRealm

*error* · origin: core · raised by: `realms.get`, `wake`, `Plugin.Runtime.mount`; `install`, `use`, `useAll`, `lease` of a `RealmHandle`

- **Cause.** The realm was never defined, or was retired.
- **Example.** `host.realms.get("tenant-a")` before `host.realms.open("tenant-a", …)`.
- **Fix.** Call `realms.open` first; it gives the realm also when it is there.

### ReplaceRolledBack

*error* · origin: core · raised by: `replace` with `rollback` (BEH-BR-049)

- **Cause.** The new build failed, or the new version waits for a service that nobody is about to bring, or it runs and a plugin that ran before cannot run with it, and the rollback `replace` ran; the error carries `id`, `realm`, the `failure` and `rollback`: `restored` when the previous definition is running again and so is what it broke, or `failed` with a `message`. `failure.state` is "active" when the new version did start; `broke` names the others.
- **Example.** `host.plugin("mail").replace(broken, { rollback: working })` where `broken`'s build fails: the old plugin runs again and the call fails with this tag.
- **Fix.** Fix the new definition's build, or install what it waits for; read `rollback.state` to know whether the old one is serving.

### SettleTimeout

*error* · origin: core · raised by: `awaitIdle` (BEH-BR-040)

- **Cause.** The plugins in `ids` still started or stopped when the timeout ended.
- **Example.** `host.awaitIdle({ plugins: ["example/db"], timeout: "1 second" })` while the build of that plugin still runs.
- **Fix.** Inspect the plugins in `ids` (`inspect`), provide what they wait for, or raise the timeout.

### RuleMissing

*error* · origin: core · raised by: `check` of an event (BEH-BR-142)

- **Cause.** A plugin that lists the event in its `listens`, or that the event names in `requiredFrom`, has no listener that hears this dispatch, or one for a version that does not fit. Nobody was asked. `plugins` says of each why.
- **Example.** `events.check(Posting, invoice)`: "event billing/posting lacks a rule that has to be heard: plugin limits waits for app/Rates, which nobody provides".
- **Fix.** Do what the message asks for. A plugin that "is starting" is on its way: try again. To go on without its rule, `disable` or remove the plugin; one in `requiredFrom` has to be there. One that "is not installed" although it was may have been stopped by the close of the host: nothing is allowed from then on.

### NotActive

*error* · origin: core · raised by: `requireActive` of the host (BEH-BR-040) and of a handle; `install`, `replace`, `restart`, `reconfigure`, `enable` and `retry` (BEH-BR-068); in `failed` of `ApplyRolledBack` and `PartialApply`

- **Cause.** Not all of the named plugins run, or one that ran before a change does not run after it. `plugins` holds each one that does not, with why.
- **Example.** `host.requireActive(["tasks", "mail"])`: "plugin tasks waits for app/Store, whose provider plugin store failed: no disk; plugin mail is not installed".
- **Fix.** Do what the message asks for. A `dormant` plugin has to be woken first. `waited` says why the call waited no longer: with "timeout" one was still on its way, so wait longer; with "deadlock" it waits for what the caller holds, so make the call from outside of that. After an `install`, a `replace` or another change that change stays made: repair it, or name a `rollback` of the `replace`. The handle of a plugin whose `install` failed is `host.plugin(id)`.

### ListNotApplied

*error* · origin: core · raised by: `reconcile` (BEH-BR-157)

- **Cause.** The list was not applied as a whole: some entries were refused, or a listed plugin does not run. `report` has all that was changed, which stays, and in `rejected` each refused entry with its reason; such a plugin may still run, as it was before. `inactive` has each listed plugin that does not run, with why. `waited` says why the call waited no longer: "settled", "timeout" or "deadlock".
- **Example.** An upgrade whose new definition is not valid: "the list shop was not applied as a whole: plugin mail: …; what was changed stays: removed plugin old", while the old mail plugin serves on.
- **Fix.** Do what each reason asks for and reconcile again. With `onFailure: "undo"` the call takes back what it changed, and with "report" it does not fail. With "deadlock" the caller holds what a plugin waits for: make the call from outside of that.

### RemovalHeldBack

*error* · origin: core/18 · raised by: `reconcile`, in `rejected` of its report (BEH-BR-156)

- **Cause.** The list no longer names the plugin, but the entry that was to provide its service instead is refused ("refused"), or a plugin that stays needs it ("still there"). `because` names that one. So the plugin runs on.
- **Example.** A list that swaps `mail-smtp` for `mail-api`, whose configuration does not decode: `mail-smtp` serves on.
- **Fix.** Repair the entry that was refused, and reconcile again.

### UnknownPlugin

*error* · origin: core · raised by: every operation on a ref; `bridger.host.inspect` (mcp/04)

- **Cause.** No plugin with this id in this realm.
- **Example.** `host.plugin("example/loger").remove()` (typo).
- **Fix.** Check the id and realm (`"id"` means the default realm).

### Conflict

*error* · origin: core · raised by: illegal operation pairs; `abort`; `retryCleanup`; child install after parent stop began

- **Cause.** Another operation on the plugin is pending and this pair is illegal (ADR-BR-013), or the call would join it with a different `cold` (BEH-BR-353; `reason` "cold-mismatch", absent otherwise). `abort` (BEH-BR-074) raises it for a plugin that is not parked: `pending` is "not-parked", "dependency-loss", "provider-stopping", "remove" (its parent removes it) or the operation in flight. `retryCleanup` raises it with "not-cleanup-failed" for a plugin whose cleanup did not fail.
- **Example.** `host.enable("x")` while a `remove("x")` is still pending; `restart("x", { cold: true })` while a warm `restart("x")` is in flight.
- **Fix.** Wait for the pending operation (`inspect(...).pending`) and retry; on "cold-mismatch", join with the `cold` that `inspect(...).pending.cold` shows, or wait.

### Superseded

*error* · origin: core · raised by: an earlier caller

- **Cause.** A later operation on the same plugin overtook this call.
- **Example.** A `restart("x")` overtaken by a later `remove("x")`.
- **Fix.** Usually expected; re-read state and decide again.

### HostClosed

*error* · origin: core · raised by: every operation once shutdown begins (`Realm.ephemeral` creation included); a `reconcile` without "undo" cut by shutdown; `ChildHandle.unmount` once the host has closed

- **Cause.** The host is shutting down or closed. A `reconcile` without "undo" that shutdown cuts issues no further action and fails with it; the entry actions already completed stay applied and recorded (BEH-BR-157). `ChildHandle.unmount` fails with it only once the host has closed; called during shutdown, it waits for the child's removal under shutdown's limits (BEH-BR-126).
- **Example.** A background fiber calls `host.install(...)` after the scope closed. `host.use` fails with it too.
- **Fix.** Do not call the host after `shutdown`; in tests, check scope boundaries. After a cut `reconcile`, run it again on the next host.

### ConfigInvalid

*error* · origin: core · raised by: `install` with config, also of a child; `reconfigure`; `replace` with config; activation failure cause

- **Cause.** The configuration did not decode, or the definition of `rollback` does not take the one that the plugin has; `reason` names paths and expected forms.
- **Example.** `host.plugin("example/mailer").reconfigure({ config: { retries: "three" } })`; message: `the configuration of plugin example/mailer is refused: retries: Expected number`.
- **Fix.** Correct the paths named; values are never shown. When no configuration was given at all, give one as `config`, or in the host's `config` source.

### CleanupError

*error* · origin: core · raised by: `remove`, `replace`, `restart`, `disable`, `reconfigure`; `ChildHandle.unmount`

- **Cause.** A finalizer failed while the plugin (`id`, `realm`) stopped; it ended `failed` (cleanup). Outside shutdown, a child whose cleanup fails in its removal by the system (its parent's stop, its sub-scope close, `unmount`, a take-over), and a plugin whose cleanup fails in a prune `remove` with `pruneAcknowledgeLeaks` (the prune of a family's or ephemeral realm's eviction, `reset` or teardown), is recorded `failed` (cleanup) and then unregistered by the system acknowledgement of core BEH-BR-047 (no cleanup re-run, a warning log, a `leak-acknowledged` record by `Actor.system`); `unmount` then fails with this error (its records kept), a prune lists the entry in `rejected` with it, a sub-scope close logs `{ id, realm }` at error level, and a later mount or member creation succeeds (BEH-BR-121, BEH-BR-155, BEH-BR-333); under shutdown the plugin stays registered (BEH-BR-105).
- **Example.** A plugin whose finalizer closes a socket that throws. `causes` has one entry for each finalizer that failed; its `label` names the resource when the plugin acquired it with `Plugin.Runtime.acquire`.
- **Fix.** Fix the finalizer; the resource may be leaked. A plugin `failed` in cleanup accepts only `retryCleanup` and `remove` (every other operation is a `Conflict`, BEH-BR-071): `retryCleanup` runs again what failed; `remove` acknowledges the leak, and then the fixed version can be installed; a plugin the system acknowledged needs no `remove`: review its `leak-acknowledged` record and recover the resource.

### DrainTimeout

*error* · origin: core · raised by: `remove`, `replace`, `restart`, `disable`, `reconfigure`; per entry for `reconcile`

- **Cause.** The plugin that `id` and `realm` name was still in use when the limit passed (`leases`; 0 while it was still building or closing for another call). `holders` names who has it: a plugin, the application, or a listener of its own that still runs. `target`, the named plugin as `{ id, realm }`, is set when it is another one, such as a dependent. Nothing has closed. `stop` says what became of the stop. "undone": the plugin and everything that would have stopped with it run on as before. "parked": it stays closed to callers, and `because` says why: "asked" (`onDrainTimeout: "park"`), "provider-stopping", "remove" (its parent removes it), or "still-in-use" (`onDrainTimeout: "revoke"`, and a holder that was interrupted has not ended).
- **Example.** `remove("example/db", { drain: "5 seconds" })` while a report query holds a lease for a minute.
- **Fix.** Look at `holders` for the long call, then ask again with a longer `drain`, or with `onDrainTimeout: "revoke"`, which interrupts the callers. One that is parked waits for that too, or for an `abort`.

### GenerationDrainTimeout

*error* · origin: core · raised by: `Generation.awaitDrained`, `Retired.drain`

- **Cause.** A value of the generation `name` still had `leases` when the limit passed. They keep it.
- **Example.** `retired.drain({ timeout: "5 seconds" })` after `publish`, while a request that began with the old value still runs.
- **Fix.** Call the drain again, or with `force`, knowing the holders are interrupted.

### WouldDeadlock

*error* · origin: core · raised by: stopping operations, `reconcile`, `retry`, `enable`, `awaitIdle`, `requireActive`; `shutdown` from a build, `load` or finalizer fiber (BEH-BR-105); `ChildHandle.unmount` (BEH-BR-126)

- **Cause.** The call would wait for something its own lease or transition blocks (ADR-BR-016); the error names the plugin by `id` and `realm`. `reconcile` fails with it, and changes nothing, when another list has its turn and waits for a plugin that the caller holds; with `onFailure: "undo"` also when the list itself would stop such a plugin. A `shutdown` called from a fiber running a plugin's `build` or `load`, or a finalizer of its activation scope (or a fiber such a fiber awaits), fails at once naming that plugin, begins nothing and writes no record (BEH-BR-105). `ChildHandle.unmount` fails at the call, before any wait and writing no record, whenever the calling fiber holds a lease — its own or inherited from the fiber that forked it — on the child or on a plugin the child's removal stops first (its dependents, transitively), or runs a build, `load` or finalizer step of such a plugin (`CurrentTransition`), whatever removal is under way; the child's removal is left to whatever began it (BEH-BR-126). A sub-scope finalizer never raises it: with such a lease it does not wait and logs a warning (BEH-BR-121).
- **Example.** Inside `host.use(Logger, …)`, the callback calls `host.plugin("example/logger").remove()`.
- **Fix.** Do not stop your own provider from inside a call to it; a fiber forked from the call carries its lease too (BEH-BR-088). Run the operation from a fiber that holds no lease on that plugin — the application's, or `Plugin.Runtime.background` of another plugin. Call `shutdown` from the application, never from a plugin's build, `load` or finalizer.

### ServiceUnavailable

*error* · origin: core · raised by: `use`, `useAll`, `lease`

- **Cause.** No active provider for the key. `provider` is the plugin that would provide it, when one is installed, and why it is not active: its `state`, its `failure`, or what it `waitsFor` in the end. With `state: "other-version"` one is active, in a version (`provided`) that the key does not accept (`required`).
- **Example.** `host.use(Greeter, …)`: "example/Greeter is not available: plugin example/greeter, which provides it, waits for example/Logger, which nobody provides". For a tenant it says "in realm acme".
- **Fix.** Do what the message asks for: install, enable or repair the plugin that it names last. One that "is starting" is on its way: give the call `waitFor`, or call `requireActive` first.

### ServiceEnded

*defect* · origin: core · raised by: a call of a service whose plugin has stopped (BEH-BR-081)

- **Cause.** The service was kept, in a variable or in an effect that ran later, and the plugin that provided it (`provider`) has stopped or was replaced.
- **Example.** `const { send } = yield* host.use(Mailer, Effect.succeed)`, and `send("ada")` after `host.plugin("example/mailer").restart()`.
- **Fix.** Call the service inside the callback of `use`, each time, or hold it with `lease`. A `Stream` that you read elsewhere holds the lease itself: `Stream.unwrap(Effect.map(host.lease({ orders: Orders }), ({ orders }) => orders.changes))`.

### LeaseRevoked

*error* · origin: core · raised by: `use`, `useAll` of a host or a registry, `Generation.use`

- **Cause.** What the callback used had to go, so the callback was interrupted. `of` says what: its `kind` ("service", "contribution" or "generation") and `id`.
- **Example.** `remove("example/db", { onDrainTimeout: "revoke" })` while a call is inside the database.
- **Fix.** Expected under `onDrainTimeout: "revoke"`, a runtime failure and a shutdown; make the callback's external write atomic.

### LeaseTimeout

*error* · origin: core · raised by: the same calls, with a `timeout` or under a deadline

- **Cause.** The callback exceeded its `timeout`, in milliseconds. `of` is what it asked for first.
- **Example.** `host.use(Search, f, { timeout: "2 seconds" })` with a slow `f`.
- **Fix.** Raise the timeout or make the call shorter.

### KeyMismatch

*error; error (cause)* · origin: core · raised by: `use`, `useAll`, `lease`; activation failure cause

- **Cause.** The provider, a plugin or the base, declares the service under another key object of the same `ServiceId` than the one it is used, required or intercepted with.
- **Example.** Two copies of a contract package each create their own `Logger` key with the id `"example/Logger"`.
- **Fix.** Usually two copies of a package; run `bridger check`.

### AdmissionClosed

*error* · origin: core · raised by: `Generation.acquire`, `Generation.use`

- **Cause.** The generation's owner closed admission.
- **Example.** `generation.acquire` after the owning plugin began to stop.
- **Fix.** Acquire before closing, or from the new generation.

### ActivationFailed

*error* · origin: core · raised by: in `failed` of `ApplyRolledBack` and `PartialApply`; the record of a start that failed

- **Cause.** The plugin ended `failed` (`failure`: `phase`, `code`, `message`).
- **Example.** A `reconcile` with `onFailure: "undo"` and a plugin whose build fails.
- **Fix.** Read `message`; fix and `retry`.

### PluginRemoved

*error* · origin: core · raised by: the prototype only; `@bridger/core` says `NotActive`

- **Cause.** The plugin was removed while awaited.
- **Example.** Awaiting activation of a plugin that another caller removed.
- **Fix.** Expected if another caller removed it.

### RealmMismatch

*error* · origin: core · raised by: `realms.open`

- **Cause.** The realm is there already, with other options. `differs` names them.
- **Example.** `host.realms.open("tenant-a", { isolate: [Db] })`, and later the same with `isolate: [Db, Mail]`; or a `config` function that is written inside of the code that opens the realm, and so is another one each time.
- **Fix.** Give the same options, with functions kept outside; or take the realm as it is with `realms.get`.

### RealmRetiring

*error* · origin: core/33 · raised by: `install`, `reconcile`, `realms.open`, and a mount from another realm (BEH-BR-335)

- **Cause.** Somebody is taking the realm down with `retire`, so nothing new comes in. That is so too when the `retire` has failed.
- **Example.** A job that applies the list of tenant "acme" every minute, while another call retires it.
- **Fix.** Bring the `retire` to its end by calling it again; `realms.open` then makes a new realm of that name.

### DuplicateRealm

*error* · origin: core · raised by: the prototype only; `@bridger/core` says `RealmMismatch`

- **Cause.** The realm already exists.
- **Example.** `defineRealm("tenant-a")` called twice on the prototype.
- **Fix.** Define each realm once.

### InvalidRealm

*error* · origin: core · raised by: `realms.open`, and through it `Realm.ephemeral`; `Realm.ephemeral` itself

- **Cause.** The id is empty or has whitespace around it, or the realm's `isolate` lists a host-owned key, `Bridger.Host` or `Bridger.Events`. `reason` says which. Nothing is registered. From `Realm.ephemeral` also, before any host call: the segment (given, or drawn from `IdGenerator`) is empty or contains "/", or the owner's actor is `Actor.system`, `Actor.unattributed` or has an id beginning with "bridger:", so `Actor.narrow` would refuse it (BEH-BR-336). `reason` names the rule broken; nothing is defined or recorded.
- **Example.** `host.realms.open("tenant-a", { isolate: [Bridger.Events] })`; `Realm.ephemeral(host, { segment: "a/b", ... })`.
- **Fix.** Give the realm a name, or remove the host-owned key from `isolate`. Every realm resolves the one host and the one event bus. For an ephemeral realm, pass a segment without "/" (or provide an `IdGenerator` whose values contain none) and an attributed owner actor.

### DuplicateContribution

*error* · origin: core · raised by: `ContributionRegistry.add`

- **Cause.** A contribution with this id exists in the registry, for the same realm or for all; `owner` names its plugin, and is absent when the application added it.
- **Example.** Two plugins add a menu entry with id `"menu/settings"` to one registry. In two tenants the same id is fine, unless the default realm has it too.
- **Fix.** Use a unique id per contribution.

### ContributionUnavailable

*error* · origin: core · raised by: `ContributionRegistry.use`, `acquire`; a call of a `Broker`

- **Cause.** The contribution is gone or not yet added.
- **Example.** Using a contribution whose plugin was just removed.
- **Fix.** Re-read the registry view.

### Unattributed

*error* · origin: core · raised by: every mutating operation

- **Cause.** `attribution.require` is set and no actor was supplied.
- **Example.** `host.install(p)` with no `context` on a host built with `attribution: { require: true }`.
- **Fix.** Pass `{ context: { actor } }`.

### ReasonRequired

*error* · origin: core · raised by: operations in `requireReason`; `audit.acknowledge`

- **Cause.** A reason is required for this operation.
- **Example.** `host.plugin("x").remove({ context: { actor } })` when `requireReason` includes `remove`.
- **Fix.** Pass `context.reason`.

### AuditUnavailable

*error* · origin: core · raised by: every mutating operation except `shutdown`

- **Cause.** The `requested` record could not be written, or the audit latch is set.
- **Example.** Any operation while the audit sink is down and the latch is set.
- **Fix.** Restore the sink; an operator acknowledges with `host.audit.acknowledge`.

### AuditWriteFailed

*port-error* · origin: core · raised by: `AuditSink.record`

- **Cause.** The sink failed one write; never reaches an operation caller.
- **Example.** A sink whose database connection dropped; seen only by the host.
- **Fix.** Fix the sink; the host maps it to `AuditUnavailable` or the latch.

### OperationRejected

*error* · origin: core · raised by: every mutating operation except `shutdown` (per entry for `reconcile`)

- **Cause.** `refusal` tells who refused, and why: the `gate`; the `host`, when the gate gave no usable answer ("gate-timeout", "gate-defect") or its approval was for another definition or configuration; or the `refusal-list`.
- **Example.** `host.plugin("batch").replace(newBatchModule)` without the approval the gate checks for.
- **Fix.** By the gate: obtain the approval it requires. By the host: look at the gate, then ask again.

### GateRefused

*port-error* · origin: core · raised by: `OperationGate.authorize`

- **Cause.** The gate refused (`reason`); a caller gets it as `OperationRejected`.
- **Example.** A gate that finds no signed ticket: `new GateRefused({ reason: "CC-7 is not signed" })`.
- **Fix.** Obtain the approval the gate requires.

### ConfigFingerprintUnavailable

*error* · origin: core · raised by: `install` or `replace` with config, `reconfigure` with a value

- **Cause.** The wired `ConfigFingerprinter` failed, timed out or answered malformed.
- **Example.** `host.plugin("x").reconfigure({ config: { apiKey } })` while the fingerprinter times out.
- **Fix.** Fix the fingerprinter; nothing was changed or recorded.

### ConfigFingerprintFailed

*port-error* · origin: core · raised by: `ConfigFingerprinter.forChange` and what it gives

- **Cause.** The port's own failure; never reaches a caller.
- **Example.** The fingerprinter cannot reach its key store; seen only by the host.
- **Fix.** Fix the port.

### Interrupted

*record-only* · origin: core · raised by: `AuditRecord.error` only

- **Cause.** The caller was interrupted after its `requested` record and before its intent.
- **Example.** An HTTP handler calling `remove` is cancelled just after the `requested` record was queued.
- **Fix.** No action; the call changed nothing.

## Core seams (files 26–34)

### IncompatibleContract

*error* · origin: core/26 · raised by: `install`, `replace`, `enable`, `ContributionRegistry.add` (contract registries), `Extensible` `add` (with a contract)

- **Cause.** A dependent's range is not satisfied by its provider's provision, or methods are missing or have schemas that do not fit (BEH-BR-228): `mismatchedMethods` names those. A later version may add an optional field to a payload and any field to a success, and nothing else; an `add` to a contract registry whose contribution lacks `implements`, is below the registry's range or misses a method (BEH-BR-233); or an extension whose `extends` has other schemas for a method that it changes (BEH-BR-168). The error names both sides: `dependent` is a `PluginId` or `{ registry }`, `provider` a `PluginId`, "base" or "application".
- **Example.** A dependent requires `Audit.range("^2.3")`; the installed provider provides 2.1.0.
- **Fix.** Install a provider of a satisfying version, or widen the dependent's range only if it truly works with the older version. For a mismatched method, take back the change or release it under a new major; two copies of one version have to be the same.

### IncompatibleEvent

*error* · origin: core/16 · raised by: `install`, `replace`, `enable` (BEH-BR-138)

- **Cause.** Two plugins list the event in `listens` or `emits`, each with a version and schemas, and these do not fit: one is of another major, or the later version did more than add optional fields.
- **Example.** `ledger` was built with version 1.0.0 of `example/paid`, and `shop` sends version 1.1.0, in which `sum` became required.
- **Fix.** Bring the plugin with the older version up to date. For a change that does not fit, give the event a new id, and send both for a while.

### ProposalsFailed

*error* · origin: core/26 · raised by: `Proposals.collect`

- **Cause.** At least one participant gave no usable proposal, or a required one is absent. A veto that the manifest of an installed plugin declares is required while that plugin does not run. `failures` names each by contribution id and reason: "absent", "unsupported", "failed", "defect", "timeout", "withdrawn" or "invalid". No proposal was returned, so there is nothing to write (BEH-BR-236).
- **Example.** An order is reviewed by three plugins and the budget plugin crashes.
- **Fix.** Fix or remove the named participant and collect again. Use `onFailure: "report"` only when the operation is right without it.

### IncompatibleEngine

*error* · origin: core/27 · raised by: `install`, `replace`, `enable` (definition checks)

- **Cause.** The manifest's `engines["@bridger/core"]` range is not satisfied by this host's `Bridger.version` (`id`, `engine`, `range`, `actual`).
- **Example.** A manifest requiring `^2.0` installed on a 1.x host.
- **Fix.** Use a core version inside the range, or rebuild the plugin against this core.
### NoPluginPrincipal

*error* · origin: core/28 · raised by: `CurrentPlugin.require`

- **Cause.** Called outside plugin code.
- **Example.** `CurrentPlugin.require` called from application code outside any plugin.
- **Fix.** Call it only from plugin code, or use the non-failing form.

### ChildNotAllowed

*error* · origin: core/28 · raised by: `Plugin.Runtime.mount`

- **Cause.** `allowChildren: false`, the parent's manifest has a list `mounts` without the child ("undeclared child"), the `AccessPolicy` refused, or a wired `RefusalList` refused the child's digest (`reason` "refused-digest: …"); the error names the parent as `parentId` and the child as `childId`, each a `{ id, realm }` record (the child's prefixed id and realm), with a `reason`.
- **Example.** A plugin calls `Plugin.Runtime.mount(child)` though the integrator set `allowChildren: false`.
- **Fix.** Add the child to `mounts`, or ask the integrator to allow children for this plugin; for "refused-digest", mount a child whose digest is not revoked.

### PrincipalForged, PrincipalRetired

*defect* · origin: core/28 · raised by: acting with a principal

- **Cause.** A principal value the host did not mint, or from an ended activation.
- **Example.** Keeping the principal value from an old activation and acting with it after a restart.
- **Fix.** Never store or construct principals.

### ResolutionRefused

*error* · origin: core/29 · raised by: `use`, `useAll`, `lease`

- **Cause.** The `CapabilityPolicy` refused the resolution (`reason`), or gave no usable answer: "policy-defect", "policy-timeout" or "malformed grant".
- **Example.** A plugin without a grant for `Payments` calls `host.use(Payments, …)` with a capability policy wired.
- **Fix.** Ask for a grant for this key; for the three reasons of core, mend the policy.

### CapabilityDenied

*defect* · origin: core/29 · raised by: calling an ungranted member

- **Cause.** The grant names members and this one is not among them.
- **Example.** `Grant.of(Storage, { methods: ["read"] })`; the plugin calls `write`.
- **Fix.** Ask for a grant that includes the member.

### HookRegistrationRefused

*error* · origin: core · raised by: the prototype only; hook points are withdrawn (core CCR-BR-148)

- **Cause.** The hook was refused at registration. Nothing is registered.
- **Example.** Registering a veto hook from code the application does not allow to veto.
- **Fix.** Add a rule to a contract registry and ask it with `Proposals.decide`: [Take one decision with several plugins](./cookbook/02-decision.md).


### NoImplementation

*error* · origin: core/31 · raised by: `Selector.use`

- **Cause.** No id the selector chose is in the registry's view, or the chosen id left the view before its hold was taken (BEH-BR-307); `run` did not run and no other id was tried.
- **Example.** The selector for a site finds no implementation in the registry, or the one it chose is removed at that moment.
- **Fix.** Install an implementation, or change the selector; when the chosen one was being removed, call again.

### LoadFailed

*error (cause)* · origin: core/27 · raised by: activation of a lazy plugin, phase "load"

- **Cause.** The lazy plugin's `load` failed, died or timed out (`id`, `message`); the plugin is `failed` with phase "load" and published nothing.
- **Example.** A loader that cannot fetch the package when the first trigger fires.
- **Fix.** Fix the code source or the loader, then `retry` (which loads again).

### ManifestMismatch

*error (cause)* · origin: core/27 · raised by: activation of a lazy plugin, phase "load"

- **Cause.** The loaded definition differs from the registered manifest in `field` (id, version, digest, keys or contract references).
- **Example.** The package was rebuilt with another `provides` list after its manifest was registered.
- **Fix.** Register the matching manifest (`replace`) or load the code the manifest describes.

### AccessDenied

*defect* · origin: core/28 · raised by: bus listen or emit, registry contribute

- **Cause.** A wired `AccessPolicy` denied the request (`kind`, `subject`, `principal`, `reason`), or a plugin that declares a local contract or a withheld key contributed to a registry with a proposal contract (BEH-BR-235); nothing was registered.
- **Example.** A plugin emits an event the policy reserves for another plugin.
- **Fix.** Ask the integrator to allow the access, or do not attempt it; for a proposal contract, remove the named key from the plugin.

### DuplicateAnnotationKey

*defect* · origin: core/30 · raised by: `Annotations.add`

- **Cause.** Two annotation key objects with the same `id` in one bag, or a `bridger:` id not defined by core.
- **Example.** Two companions both define `app:tenant`.
- **Fix.** Give each key a unique, namespaced id.

### MonotonicAnnotation

*defect* · origin: core/30 · raised by: `Annotation.replace`

- **Cause.** The key is declared `monotonic: true` (for example `Annotation.Taint`); its value can only be combined, never replaced (`id`).
- **Example.** Code tries to clear the taint set of a context.
- **Fix.** Start new work from a fresh context only where the key's owner allows it; never strip a monotonic label.

### PlanStale

*error* · origin: core/32 · raised by: `reconcile(list, desired, { expect: plan })`

- **Cause.** The host or the desired list changed since `Host.plan` produced the plan (`mismatches`) — an entry's action, its `incoming` version or digest, its `consentDiff`, or a compared option, `pruneAcknowledgeLeaks` and `cold` included (BEH-BR-319) — at the call or at its intent; nothing was applied.
- **Example.** Another operator replaced a plugin between plan and approval; or the resolver now returns another digest for an entry.
- **Fix.** Run `Host.plan` again, have it approved, and apply the new plan.

### RealmInUse

*error* · origin: core/33 · raised by: `retire` of a `RealmHandle` (BEH-BR-335)

- **Cause.** Some plugins could not be removed, or came meanwhile. The realm stays, `retiring`: nothing new comes in. `plugins` has each with its `reason`, and all others are gone. A call from code that holds one of the plugins fails before anything has changed, with `WouldDeadlock` as `reason`. "default" can never be retired. With `plugins: "refuse"` it names what is in the realm, without a `reason`, and the realm stays open.
- **Example.** A call that holds `example/db` for longer than the `drain` of the call.
- **Fix.** Do what each `reason` asks for, and call `retire` again: it goes on with those that are left.

### FamilyMemberUnavailable

*error* · origin: core/33 · raised by: `Realm.family` use; `Realm.ephemeral` creation (`family` "ephemeral", `key` the segment)

- **Cause.** The realm of that key is not there with its plugins running. `why.reason` says how: "invalid-key", "closed" (the family's scope), "options-changed" (`realm(key)` says something else than what the realm has), "rejected" (a plugin did not get in), "failed" (one has failed), or "not-ready" (one has not started in time, or waits for a service that nobody brings). All but the first two carry the typed `error`.
- **Example.** A plugin of the key failed to build. Each `use` fails until somebody has had it start by `retry`, or has called `reset`.
- **Fix.** "not-ready": call again, as the next call goes on waiting. "failed" and "rejected": mend what `why.error` names, then `retry` the plugin or `reset` the key. "options-changed": make the functions in the options once and keep them.

### FamilyEvictionError

*error* · origin: core/33 · raised by: `family.evict`, `family.reset`

- **Cause.** The member was not taken out as a whole. `error` is that of the step that stopped it: a `ListNotApplied` names each plugin that is still there and why (`DrainTimeout`, a gate that refused), and after a `RealmInUse` the member is gone and its realm stays for the plugins of somebody else.
- **Example.** A long lease on a member's provider outlasts the drain limit; or a plugin the family does not own is installed in the member's realm.
- **Fix.** Act on the carried error: wait for the lease to end, get the operation approved, or remove the foreign plugin, then evict again; eviction never forces and never bypasses the gate or the latch.

### HandoffError

*error (plugin)* · origin: core/34 · raised by: a definition's handoff `export`, `upgrade`, `import`

- **Cause.** The plugin's own handoff step failed (`message`); export or decode failures give a cold start, an import failure fails the activation.
- **Example.** `import` rejects a state its new version cannot read.
- **Fix.** Fix the handoff schema or `upgrade`; the `handoff` record names the lost step.

### HandoffExportFailed, HandoffVersionUnaccepted, HandoffUpgradeFailed, HandoffDecodeFailed, HandoffImportFailed, HandoffAbandoned

*record-only* · origin: core/34 · raised by: the `error` of a `handoff` system record only (BEH-BR-350)

- **Cause.** A state handoff on `replace`, `restart` or `reconfigure` was lost at the step the tag names: the old activation's export, a state version the new definition does not accept, `upgrade`, decoding, import; or abandoned because the new build failed or timed out, went `waiting`, was removed, disabled or replaced again, or shutdown began. A `handoff-lost` event names the plugin and the tag; none is ever a call's error.
- **Example.** `replace` of an active plugin whose old definition's `handoff.version` is "2" while the new definition's `accepts` does not list "2": the host abandons the handoff, publishes the new activation cold and writes the `handoff` system record, its `causationId` naming the `replace`'s `requested` record and its `error._tag` "HandoffVersionUnaccepted", before the `system-start` record; a `handoff-lost` event names the plugin and the tag (BEH-BR-349, BEH-BR-350).
- **Fix.** No action on the record. After an export, version, upgrade or decode loss the new activation started cold (BEH-BR-347, BEH-BR-349); after `HandoffImportFailed` the activation failed and the host neither retries the import nor starts it cold, so an operator's `retry` starts it cold (BEH-BR-349); for `HandoffAbandoned`, fix what stopped the new activation (BEH-BR-351). Fix the step named: the handoff `schema`, `accepts`, `upgrade` or `import`.

### PolicyMismatch

*error* · origin: core/18 · raised by: `reconcile`, `Host.plan` (in `rejected`)

- **Cause.** A desired entry's `mandatoryInterceptionIds` or `allowChildren` differ from the installed registration (`id`, `realm`, `fields`); no action is taken for it and it is never retried.
- **Example.** A manifest adds a mandatory interception to a plugin that is already installed without it.
- **Fix.** Remove the plugin and install it with the new policy (a `replace` keeps the old one), or restore the desired entry.

### AccessRefused

*error* · origin: core/28 · raised by: `AccessPolicy.ask`, `on`, `subscribe`, `add`, event delivery by companions

- **Cause.** The `AccessPolicy` refused a listen, subscribe, publish or contribute request (`kind`, `subject`, `reason`), including "principal-retired".
- **Example.** A plugin without `listens` in its manifest subscribes under `AccessPolicy.declaredOnly`
- **Fix.** Declare the listener or contribution in the manifest, or ask the integrator to change the policy.

### DigestRefused

*record-only* · origin: core/28 · raised by: `AuditRecord.error` of a `start-refused` record

- **Cause.** A system start of a digest the `RefusalList` refuses; the plugin lands in `disabled` with reason "refused-digest".
- **Example.** A dependency returns and its dependent's revoked digest would start again.
- **Fix.** Install a release whose digest is not refused; check the revocation source.

### CallLogUnavailable

*error* · origin: core/29 · raised by: service calls under the "refuse" call-log policy (a defect there), `audit.offerCallEntry`

- **Cause.** The call-log entry could not be delivered under "refuse": the queue was full, or `record` failed, died or timed out (`serviceId`, `member`, `why`); no value reached the consumer.
- **Example.** A data-access log backend is down while a service is configured to refuse unlogged calls.
- **Fix.** Restore the log backend; choose "drop" for services where an unlogged call is acceptable.

### InvalidCallEntry

*error* · origin: core/29 · raised by: `audit.offerCallEntry`

- **Cause.** An offered call-log entry is malformed (`message`): empty `companion`, a missing or extra info field for its `kind`, an empty `dispatch.command`, or a dispatch whose outcome is "denied" or "refused".
- **Example.** A companion offers a "crossing" entry without `crossing`
- **Fix.** Fill the entry as BEH-BR-280 states.

### ApplyRolledBack

*error* · origin: core/32 · raised by: `reconcile` with `onFailure: "undo"`

- **Cause.** An entry failed, or its plugin waits for a service that nobody provides (`failed`), and every applied entry was undone (`undone`); also when the apply stopped — for any cause, the latch, an unwritten `requested` record or shutdown included — before any action completed, with `undone` empty (BEH-BR-324).
- **Example.** The third of four entries fails to activate; the first two are undone in reverse.
- **Fix.** Fix the failed entry's cause and run again; nothing stayed applied, and what ran before runs again when the call fails.

### PartialApply

*error* · origin: core/32 · raised by: `reconcile` with `onFailure: "undo"`

- **Cause.** An entry failed and some undo actions could not run (`notUndone`, never retried); `reconcile-partial` is published.
- **Example.** An undo `replace` is refused by the gate.
- **Fix.** Resolve each `notUndone` entry by an operator call; read the reasons (`ChangedSinceApply`, `DrainTimeout`, gate, audit).

## Companions

### PackageMalformed

*error* · origin: loader · raised by: loading

- **Cause.** Package paths or parts break BEH-LD-001.
- **Example.** A package containing the path `../escape.js`.
- **Fix.** Rebuild with `bridger pack`.

### IncompatiblePeer

*error* · origin: federation/03 · raised by: link skew handshake

- **Cause.** No federation protocol version common to both sides inside the window, or not a declared peer.
- **Example.** A host two versions behind its peer.
- **Fix.** Upgrade one side into the N/N−1 window.

### DialFailed

*port-error* · origin: federation/03 · raised by: `LinkDialer.dial`

- **Cause.** The application's dialer could not open a physical connection to a peer's address; the link is not up.
- **Example.** An import of the applied manifest names peer "plant-b" in `from`, and `LinkDialer.dial` for its `ManifestPeer` cannot open a connection to the peer's `address`; the outgoing link to "plant-b" is not up (BEH-FD-017).
- **Fix.** Check the peer's `address` in the manifest and the network path to it. The federation plugin opens and retries the link in its own fibers, and backs redials off with jitter; no host transition waits for it (BEH-FD-017, BEH-FD-021).

### ListenFailed

*port-error* · origin: federation/03 · raised by: `LinkListener.accept`

- **Cause.** The application's listener failed while accepting incoming connections; no incoming link is accepted through it.
- **Example.** A host whose applied manifest names exports, wired with the `listener` option (required then, BEH-FD-009), has the `LinkListener.accept` stream fail; no peer that an export names in `to` can open a link to it (BEH-FD-017).
- **Fix.** Fix the application's `LinkListener`, wired as the `listener` option (BEH-FD-009).

### RemoteUnavailable

*error* · origin: remote/03 · raised by: calls through a link

- **Cause.** No open session (ended, hold mode, an escaped reference); outcome not-executed.
- **Example.** Calling a remote service while its guest is restarting in hold mode.
- **Fix.** Wait for the session or use withdraw mode so dependents wait.

### RemoteTimeout

*error* · origin: remote/03 · raised by: calls through a link

- **Cause.** The call's deadline expired; outcome unknown or not-executed.
- **Example.** A guest that hangs past the per-call deadline.
- **Fix.** Treat an unknown outcome as unknown; never retry blindly.

### SessionLost

*error* · origin: remote/03 · raised by: calls through a link

- **Cause.** The session ended with the call in flight; outcome unknown or not-executed.
- **Example.** The worker process crashes mid-call.
- **Fix.** Reconcile the effect with the remote side before retrying.

### StaleEpoch

*error* · origin: remote/03 · raised by: frames of another epoch

- **Cause.** A frame carried another session's epoch; refused, outcome not-executed.
- **Example.** A late reply from a previous session.
- **Fix.** None needed; the frame was discarded.

### RemoteRevoked

*error* · origin: remote/03 · raised by: calls through a revoked link

- **Cause.** The link was revoked at the boundary.
- **Example.** The loader's revocation of the guest's digest.
- **Fix.** Expected after revocation; remove or replace the link.

### RemoteBusy

*error* · origin: remote/03 · raised by: calls through a link

- **Cause.** `maxInFlight` reached; outcome not-executed.
- **Example.** A burst of calls above the link's limit.
- **Fix.** Retry later or raise `maxInFlight`.

### WireDecodeError

*error* · origin: remote/01 · raised by: calls through a link

- **Cause.** A payload or reply does not decode with the contract.
- **Example.** A guest built against an incompatible copy of the contract.
- **Fix.** Align contract versions; run conformance.

### RemoteDefect

*error* · origin: remote/03 · raised by: calls through a link

- **Cause.** The guest handler died or failed outside the contract; outcome executed.
- **Example.** An uncaught exception in a guest handler.
- **Fix.** Fix the guest; the call may have had effects.

### TokenInvalid

*error* · origin: remote/06 · raised by: guest callbacks

- **Cause.** The call token is unknown, of another call or of another epoch.
- **Example.** A guest reuses a token after its call ended.
- **Fix.** Use only the token of the call in progress.

### TokenExpired

*error* · origin: remote/06 · raised by: guest callbacks

- **Cause.** The call token's call has ended or its expiry passed.
- **Example.** A callback issued after the call returned.
- **Fix.** Make callbacks within the call.

### TransportError

*port-error* · origin: remote/07 · raised by: transport adapters

- **Cause.** The adapter failed (`adapter`, `message`).
- **Example.** A worker thread cannot be spawned.
- **Fix.** Fix the adapter or its environment.

### TransportClosed

*port-error* · origin: remote/07 · raised by: transport adapters

- **Cause.** The adapter's channel closed (`adapter`, `reason`).
- **Example.** The guest process exited.
- **Fix.** Expected on shutdown; otherwise a partition handled by the link.

### GuestTransportError

*error* · origin: remote/05, remote/07, remote/09 · raised by: `Guest.serve`; `GuestTransport.accept`

- **Cause.** The guest's transport could not accept connections, or `Guest.serve` refused to start (`reason`: "accept-failed", or "no-dedupe" — a per-call transport with neither a `DedupeStore` nor "idempotent-handlers"; `message`).
- **Example.** `Guest.serve` on a transport with `liveness: "per-call"`, given neither a `DedupeStore` nor "idempotent-handlers" as `dedupe`, fails to start with `GuestTransportError { reason: "no-dedupe" }` (BEH-RM-067).
- **Fix.** Fix the guest transport; on a per-call transport, give `Guest.serve` a `DedupeStore` or declare "idempotent-handlers".

### ManifestRejected

*error* · origin: federation/01 · raised by: manifest apply

- **Cause.** A received host manifest is not applied: signature refused, wrong host or authority, revision regressed, undecodable.
- **Example.** A replayed older signed manifest.
- **Fix.** Nothing to do locally; the host keeps its applied state; check the authority.

### ResolveFailed

*port-error* · origin: federation/01 · raised by: `PluginResolver.resolve` (the application's port; it may back it with the loader's catalog)

- **Cause.** A manifest entry's digest could not be resolved to a definition; the entry is dropped from the desired list with its reason and reported, and the other entries are applied. With `reason` "revocation-stale" — a load refused because the revocation set is older than the loader's `maxAge` — the entry is also listed pending and retried at every sync and on each newer set. A dropped entry the scope already owns keeps the definition last resolved for it, whatever the reason (BEH-FD-002, BEH-FD-005, BEH-FD-008).
- **Example.** After a process restart without network, `PluginResolver.resolve({ id, digest, version })` for a manifest entry whose digest the resolver cannot resolve from local, content-addressed storage; the entry is dropped with its reason and not run, and the other entries are applied (BEH-FD-005).
- **Fix.** Make the package for that digest available to the resolver, or correct the manifest. A deployment that must run offline after a restart needs a resolver that keeps every digest of the highest verified manifest in local, content-addressed storage the application provides; on "revocation-stale", deliver a fresh revocation set (BEH-FD-005).

### ManifestUnavailable

*error* · origin: federation/02 · raised by: manifest source

- **Cause.** The authority could not be reached; never fatal.
- **Example.** Offline host.
- **Fix.** None; the host runs its last confirmed state within the offline cap.

### ExportConflict

*error* · origin: federation/04 · raised by: single-owner exports

- **Cause.** Two owners present the same fence for one export.
- **Example.** A split-brain after a partition.
- **Fix.** Let the authority issue a new fence; reconcile effects.

### StaleExport

*error* · origin: federation/04 · raised by: single-owner export calls

- **Cause.** An owner presents a fence lower than the highest the importer has seen.
- **Example.** A deposed owner still answering.
- **Fix.** Route to the current owner.

### ResyncRequired

*error* · origin: federation/02 · raised by: manifest sync

- **Cause.** The authority or the offline cap demands a snapshot re-bootstrap.
- **Example.** A host offline beyond the cap.
- **Fix.** Re-bootstrap from a snapshot.

### EncodeFailed

*error* · origin: event-delivery/02 · raised by: `publish`

- **Cause.** The payload does not encode with the event's schema (`type`, `issue`).
- **Example.** A field of the wrong type.
- **Fix.** Fix the payload.

### OutboxWriteFailed

*error* · origin: event-delivery/02 · raised by: `publish`

- **Cause.** The adapter could not write in the caller's transaction, which fails with it.
- **Example.** The storage transaction is closed.
- **Fix.** Fix the storage adapter or the transaction use.

### DeliveryFailed

*error* · origin: event-delivery/03 · raised by: relay

- **Cause.** A batch could not be delivered; retried by the relay.
- **Example.** The receiving host is unreachable.
- **Fix.** None; delivery is retried.

### EnvelopeConflict

*error* · origin: event-delivery/03 · raised by: inbox

- **Cause.** One (origin, stream, sequence) seen with two event ids; parked.
- **Example.** A restored origin reusing sequences without a new incarnation.
- **Fix.** Investigate the origin; give a restored store a new incarnation.

### CommitConflict

*error* · origin: event-delivery/03 · raised by: `InboxStore.transaction`, `DurableBus.receive`

- **Cause.** The engine refused the commit because a concurrent transaction conflicted with it (`reason`). A handler attempt is retried in a new transaction under `maxAttempts`; when the attempts end on a conflict, the (origin, stream) halts and nothing is parked. A `receive` stores and acknowledges nothing, and the sender resends.
- **Example.** A serialization failure at commit on the inbox tables.
- **Fix.** None for a single conflict. For repeated ones, reduce contention on the inbox tables. Adapters must report a commit conflict as `CommitConflict`, never as `StoreUnavailable`.

### UnknownEventVersion

*error* · origin: event-delivery/01 · raised by: inbox decode

- **Cause.** The envelope's version is newer than known, or older than the upcasters reach.
- **Example.** A receiver older than the sender.
- **Fix.** Upgrade the receiver or add upcasters.

### UpcastFailed

*error* · origin: event-delivery/01 · raised by: inbox decode

- **Cause.** An upcaster failed (`type`, `from`); parked.
- **Example.** An upcaster that rejects an old payload.
- **Fix.** Fix the upcaster and replay the parked envelope.

### DecodeFailed

*error* · origin: event-delivery/03 · raised by: inbox decode

- **Cause.** A payload does not decode after upcasting; parked.
- **Example.** A schema change that broke the add-only rule.
- **Fix.** Fix the schema or upcaster and replay.

### SnapshotRequired

*error* · origin: event-delivery/03 · raised by: subscription

- **Cause.** A subscriber's cursor predates the source's retained history.
- **Example.** A subscriber offline longer than the replay horizon.
- **Fix.** Re-bootstrap the subscriber from a snapshot.

### SnapshotFailed

*error* · origin: event-delivery/06 (BEH-DB-044, BEH-DB-048) · raised by: `SnapshotProvider.restore`; `OutboxSettlement.install`

- **Cause.** The snapshot could not be installed (`reason`): "outbox-touched" — the restore or an in-store install changed an outbox envelope or the highest outbox sequence, so the transaction rolled back; "prepare-failed" — a participant registered with `DurableBus.onStoreSwap` failed its `prepare` before a whole-store install, so nothing was replaced or raised; "apply-failed" — a participant's `apply` failed on the store `run` left, its own writes rolled back, after the raise (a failed "codec" `apply`, the keyring's, defers every "data" one): the bus still records the incarnation and switches to the new origin, then holds `apply-pending` — writes refused with `OutboxFrozen`, every subscription and `follow` paused, `settle` refused with "store-swap-pending" — and retries the failed and deferred `apply` steps, "codec" ones first, until they commit, emitting the `OriginChange` and resuming readers only then (BEH-DB-048); or the application's `SnapshotProvider` failed with its own reason.
- **Example.** A snapshot restore that truncates the outbox table.
- **Fix.** Install snapshots that leave the outbox alone; fix the failing store-swap participant (its `prepare` or `apply`) and run the install again; on "apply-failed", restore what the participant's `apply` needs (its store) so the bus's retry commits.

### MalformedBatch

*error* · origin: event-delivery/03 (BEH-DB-018) · raised by: `DurableBus.receive`

- **Cause.** A received batch holds an element whose `origin`, `stream` or `sequence` does not decode (`destination`); nothing is stored and the relay treats it as `DeliveryFailed`.
- **Example.** A sender built against another envelope layout.
- **Fix.** Fix the sending side; the batch is resent as a whole.

### UnknownEnvelopeFormat

*error* · origin: event-delivery/01 (BEH-DB-002) · raised by: inbox

- **Cause.** An element's `envelope` format is not 1 while its origin, stream and sequence decode (`origin`, `stream`, `sequence`, `envelope`); that (origin, stream) stops at the inbox.
- **Example.** A newer sender writing envelope format 2.
- **Fix.** Upgrade the receiver, then release the stream.

### ClockSkewExceeded

*error (reported)* · origin: event-delivery overview · raised by: inbox

- **Cause.** A received hybrid logical clock is ahead of the local clock by more than `maxDrift`; the envelope is still received.
- **Example.** An unsynchronised sender clock.
- **Fix.** Synchronise clocks.

### FetchFailed

*error* · origin: loader/02 · raised by: `fetch`

- **Cause.** The package could not be fetched (or timed out).
- **Example.** The registry is unreachable.
- **Fix.** Retry later or fix the source.

### UnsupportedDigestAlgorithm

*error* · origin: loader/01 · raised by: digest check

- **Cause.** The digest names an algorithm the loader does not accept; only SHA-256 is accepted.
- **Example.** A package digested with SHA-512.
- **Fix.** Repack with a SHA-256 digest.

### DigestMismatch

*error* · origin: loader/01 · raised by: digest check before evaluation

- **Cause.** The computed digest of a `part` differs from the expected one.
- **Example.** A package altered after signing.
- **Fix.** Do not load it; obtain the published package.

### PackageManifestMismatch

*error* · origin: loader/01 · raised by: package checks, `Loader.stampRemote`

- **Cause.** The package's manifest disagrees with the evaluated definition, or a proxy's id or version disagrees with the guest manifest (`field`, `manifest`, `definition`). Renamed from the loader's `ManifestMismatch`, so that `catchTag` tells it apart from core's `ManifestMismatch`.
- **Example.** A catalog entry pointing at a different build.
- **Fix.** Republish a consistent package, or build the proxy from the guest's manifest.

### PackageRefused

*error* · origin: loader/01, loader/08 · raised by: acceptance rule; data-pack load

- **Cause.** A package predicate refused the package (`predicate`, `reason`); for a data pack, predicate "schema-id", "rollback" (a lower version) or "equivocation" (the same version with a different digest).
- **Example.** A file outside the declared layout; a second data pack "price-list" 3.1.0 with other bytes.
- **Fix.** Rebuild the package within the rules; publish a data-pack correction as a new version.

### SignatureRejected

*error* · origin: loader/02, loader/07 · raised by: `SignaturePolicy.verify` (loads, catalog, data packs, other statements)

- **Cause.** The signatures do not satisfy the statement type's rule, the verifier timed out, or the type has no rule ("no-rule"; always for "revocation-list", which only the revocation source verifies).
- **Example.** Only the publisher signed where a reviewer is also required.
- **Fix.** Obtain the missing signatures (`bridger countersign`), or configure a rule for the type; hand revocation lists to `RevocationSource.offer`.

### SignatureInvalid

*port-error* · origin: loader/03 · raised by: `SignatureVerifier.verify`

- **Cause.** The signature does not verify against exactly one trusted signer of the verifier's scheme; it counts for nothing (`ignored` of `SignatureRejected`), and the policy decides.
- **Example.** The Ed25519 adapter's `verify` for a signature made with a key that is not among the `trusted` signers of its scheme passed to it; the load's `SignatureRejected` counts it in `ignored` (BEH-LD-018).
- **Fix.** Sign with a key or identity the policy pins for that scheme; a key or identity carried in the signature itself is never trusted (BEH-LD-018).

### Revoked

*error* · origin: loader/02 · raised by: revocation check of a package

- **Cause.** The digest, the package statement's digest or a signer is in the revocation set (`by`: digest, statement-digest, signer; other statement types report `StatementRevoked`).
- **Example.** Loading a release revoked after a defect.
- **Fix.** Use a non-revoked release.

### RevocationUnavailable

*error* · origin: loader/04 · raised by: revocation source

- **Cause.** The revocation set could not be read.
- **Example.** The revocation channel is unreachable.
- **Fix.** Restore the channel; new loads wait or are refused by policy.

### RevocationListMalformed

*error* · origin: loader/04 · raised by: `RevocationSet.decode` (inside `offer`)

- **Cause.** A verified revocation-list payload is not the `bridger-revocation-set/v1` shape, has a non-positive revision or repeated keys; the offer is `Rejected` ("malformed").
- **Example.** An issuer that signs a list written by hand rather than by `RevocationSet.encode`.
- **Fix.** Ask the list issuer to re-issue the list with `RevocationSet.encode`.

### RevocationStoreFailed

*port-error* · origin: loader/04 · raised by: `RevocationStore.load`, `RevocationStore.save`; `RevocationSource.offer`, `RevocationSource.verified` (construction)

- **Cause.** The application's revocation store failed; an unsaved list is not published. Federation reports the failure and offers the list again when it is next received (federation BEH-FD-041).
- **Example.** The federation plugin hands a list of a higher revision from a kill frame to `RevocationSource.offer(list, "peer:plant-b")`, and `RevocationStore.save` fails: the list is not published on `changes`, and the plugin reports the failure and offers the list again when it next receives it (BEH-LD-026, federation BEH-FD-041).
- **Fix.** Fix the store; the held list stays in force until a newer list is saved (BEH-LD-026).

### RevocationStale

*error* · origin: loader/02 · raised by: revocation check

- **Cause.** The revocation set is older than `maxAge`; new loads are refused.
- **Example.** A device offline for weeks.
- **Fix.** Refresh the revocation set.

### UnknownKillSwitchRun

*error* · origin: loader/04 · raised by: `KillSwitch.release`

- **Cause.** The run id (`run`) was never issued by this start of the kill switch; run ids ("<startId>-<n>", `startId` drawn from `IdGenerator.next` once per start) are unique across restarts, so a run of an earlier start is unknown. Nothing is released.
- **Example.** An operator reviews held run "1762819200000-3", the kill switch restarts, and `release("1762819200000-3")` is called afterwards.
- **Fix.** Read `KillSwitch.status`, review the run it now lists in `held`, and release that run.

### EvaluationFailed

*error* · origin: loader/02 · raised by: evaluation after verification

- **Cause.** The verified module failed to evaluate, or one of its imports names no file of the package and nothing in `externals` (`reason`).
- **Example.** A top-level exception in the plugin module, or `import "left-pad"` in a package that does not bundle it.
- **Fix.** Fix the module; bundle every dependency into the package or have the application supply it through `externals`.

### AnchorFailed

*port-error* · origin: audit-chain/02 · raised by: `Anchor.publish`

- **Cause.** The anchor adapter failed (`anchor`, `message`).
- **Example.** The anchor service is down.
- **Fix.** Restore the anchor; records keep being chained.

### ReceiptStoreFailed

*port-error* · origin: audit-chain/02 · raised by: `ReceiptStore.put`

- **Cause.** Storing an anchor receipt failed.
- **Example.** The receipt store is full.
- **Fix.** Fix the receipt store.

### EntitlementUnavailable

*port-error* · origin: entitlement/01 · raised by: the application's `EntitlementAdapter` (`check`, `watch`), served by the `Entitlement` service

- **Cause.** The entitlement service could not answer for the subject's plugin (`pluginId` and, when the subject has one, `realm`, core BEH-BR-147; `message`); handled by the configured unavailability policy.
- **Example.** The licence server is down.
- **Fix.** Restore the service; essential uses still pass.

### NotEntitled

*error* · origin: entitlement/02 · raised by: `Entitlement.guard`

- **Cause.** The plugin's mode (`mode`, read from `entitled` of the activation's `Plugin.Runtime` passed to `guard` as `runtime`, whose principal names the plugin by `pluginId` and `realm`) does not allow this use, and the use carries no essential label (the application's list given to `Entitlement.layer`, plus any `options.essential`). Mode "unknown": no state arrived within `guard`'s `checkTimeout` (default 4 seconds), or "last-known" has never known an answer. Mode "unmetered": no `EntitlementView` is wired in the host.
- **Example.** A paid feature after a licence lapse.
- **Fix.** Renew, or label the use essential if it must always run. Under "unmetered" renewing does not help: wire the entitlement port. Under "unknown", find why the port has not answered (`EntitlementUnavailable`), or raise `checkTimeout`.

### BudgetExhausted

*error* · origin: entitlement/03 · raised by: `Budget.reserve`

- **Cause.** A budget limit would be exceeded.
- **Example.** Quota of model calls used up.
- **Fix.** Wait for the window, raise the limit, or release reservations.

### BudgetUnavailable

*error* · origin: entitlement/03 · raised by: `Budget.reserve`

- **Cause.** The budget ledger could not be read.
- **Example.** The ledger store is unreachable.
- **Fix.** Restore the ledger.

### LedgerUnavailable

*port-error* · origin: entitlement/03 (BEH-EN-022) · raised by: `BudgetLedger.reserve`, `commit`, `release`

- **Cause.** The application's budget ledger failed; `onLedgerUnavailable` decides: "refuse" fails the reservation with `BudgetUnavailable`, "local" accounts in process and counts the reservation "unreconciled"; essential reservations succeed under both.
- **Example.** The ledger database is down during a reservation.
- **Fix.** Restore the ledger; review reservations counted "unreconciled".

### CallbackDenied

*error* · origin: remote/06 · raised by: guest callbacks

- **Cause.** The callback was refused at the host boundary (`link`, `contract`, `method`, `reason`: not-granted, local-contract, invocation-ended, call-log-unavailable, or the admission's reason); for every reason but call-log-unavailable nothing was resolved; with call-log-unavailable the host service ran and its result was withheld because the call log could not record it (BEH-RM-046).
- **Example.** A guest calls back a contract its call token does not grant.
- **Fix.** Make the callback within the call, or ask the integrator for a grant or an admission rule that covers it; for call-log-unavailable, restore the call log, and do not retry a non-idempotent callback without checking whether its effect happened.

### MethodNotServed

*error* · origin: remote/03 · raised by: calls through a link

- **Cause.** The far end serves the contract but not this method (`link`, `method`); outcome not-executed.
- **Example.** A host calls a method added in a minor version the peer has not deployed.
- **Fix.** Align contract versions, or serve the method on the far end.

### NotAPluginDefinition

*error* · origin: loader/02 · raised by: evaluation after verification

- **Cause.** The export the manifest names is missing or is not a plugin definition.
- **Example.** A package whose entry file exports `default` while the manifest names `plugin`.
- **Fix.** Export the definition under the name the manifest gives.

### LoadLogFailed

*error* · origin: loader/02 · raised by: load pipeline

- **Cause.** A wired `LoadLog` could not record the `accepted` record; the code is not evaluated.
- **Example.** The load-log store is full when a package is accepted.
- **Fix.** Restore the load log; then load again.

### CatalogEntryRejected

*error* · origin: loader/05 · raised by: catalog entry verification

- **Cause.** A catalog entry failed verification (carries the cause's tag: `DigestMismatch`, `SignatureRejected`, `PublisherMismatch`, `Revoked`, `RevocationStale`, `RevocationUnavailable`, or a manifest decode error).
- **Example.** A catalog feed lists a package whose digest does not match the published bytes.
- **Fix.** Act on the carried cause; the entry is not offered.

### NoMatchingEntry

*error* · origin: loader/05 · raised by: catalog `resolve`

- **Cause.** No verified entry satisfies the id and range, or two entries share an id and version with different digests ("ambiguous").
- **Example.** Resolving `example/greeter` at `^2` when only 1.x entries are verified.
- **Fix.** Publish a matching version, or remove the duplicate entry from the feed.

### NotFirstParty

*error* · origin: loader/09 · raised by: `Loader.lazy`

- **Cause.** The verified catalog entry is not marked first-party (`id`, `version`, `digest`): no "first-party" statement for its digest is accepted, so its code may not be evaluated in the host's process.
- **Example.** An application passes a partner's catalog entry to `Loader.lazy`.
- **Fix.** Run it as a guest with `LoaderRemote.link`. Mark it first-party (`bridger countersign --statement first-party`) only if it is the application's own code.

### GuestEntryInvalid

*error* · origin: loader/09 · raised by: `LoaderRemote.link`, `Loader.stampRemote`

- **Cause.** The guest manifest does not have the guest shape, or its one `provides` reference does not match the link's contract (`id`, `reason` names the first offending field).
- **Example.** A partner manifest that declares its callbacks in `requires`.
- **Fix.** Republish the guest with one `provides` reference to the served contract, callbacks in `requested.capabilities`, and empty `requires`, `optional`, `activation`, `contributions` and `listens`; or link it with the contract it provides.

### EntitlementConfigError

*error* · origin: entitlement/01, entitlement/02, entitlement/04 · raised by: `Entitlement.layer`, `EntitlementGate.piece`, `EntitlementGate.layer`, `Entitlement.capabilityPolicy`, `ReadOnly.fromContracts`, `ReadOnly.fromServices`

- **Cause.** A construction rule of the entitlement package is broken (`component`, `reason`): `onUnavailable` absent, or "last-known" without `staleAfter` (`Entitlement.layer`, BEH-EN-001); `checkTimeout` not shorter than the piece's `timeout`, the stated `gateTimeout` or the host's `resolutionTimeout`; `readOnly`, `onUnclassified` or `onNone` missing; a classified name that is not a method of its contract, or a contract or key listed twice.
- **Example.** `Entitlement.layer({ onUnavailable: "last-known" })` without `staleAfter`.
- **Fix.** Correct what `reason` names: state `onUnavailable` (and `staleAfter` with "last-known"), shorten `checkTimeout`, state the missing option, or fix the classification.

### HistoryUnavailable

*error* · origin: event-delivery/06 · raised by: history read

- **Cause.** A history read could not be served (`source`, `cause`); the follower backs off.
- **Example.** The event store is unreachable while a follower replays.
- **Fix.** Restore the history source; the follower retries.

### KeyedHashFailed

*port-error (also error)* · origin: audit-chain/01 · raised by: `KeyedHasher.mac`; a generic `ChainSink.append` (audit-chain/04)

- **Cause.** The keyed-hash adapter failed (`keyId`, `permanent`). The audit sink maps it to `AuditWriteFailed` before the inner store is called, so nothing is appended for the attempt; a generic series' `append` fails with it. `permanent: true` (the key was revoked, retired or destroyed) fails every later write until the sink is rebuilt with another key.
- **Example.** The hardware module holding the MAC key is offline; or the key was retired while a sink still writes with it.
- **Fix.** Restore the hardware module or key service behind the port; after a permanent failure, rebuild the sink with another key.

### DeliveryImportRefused

*error* · origin: federation/02 · raised by: the federation plugin's build (BEH-FD-014)

- **Cause.** An entry of `FederationOptions.deliveryImports` is not an import id (`reason` "not-an-import-id"). Dependents of a delivery import are not checked at build: the projection drops a manifest plugin that requires its key ("delivery-import-dependent"), and re-bootstrap step 1 blocks on a hand-installed one (`RebootstrapBlocked`).
- **Example.** `deliveryImports: ["Orders@1"]` names a serviceId instead of `"import:hq:Orders@1"`.
- **Fix.** Name delivery imports by import id.

### RebootstrapFailed

*error* · origin: federation/02 · raised by: the application's `Rebootstrap.fetch` (step 2) and `Rebootstrap.install` (step 3a, through `OutboxSettlement.install`)

- **Cause.** The re-bootstrap from a snapshot failed (`reason`); the applied manifest stays in force; reported `rebootstrap-failed` with the step. By step and attempt: from step 2 (fetch), links resume only when no install has begun in this re-bootstrap (the marker's `installAttempted` false, e.g. a first attempt) and stay suspended when one has; from step 3a (install), links stay suspended, since local state may be half replaced, and `installAttempted` stays true until the re-bootstrap completes, so no later failure or restart resumes links early. Every case is retried from step 1 on the re-bootstrap's own backoff (from `syncEvery`, doubling up to `rebootstrapRetryMax`), not at each sync; a retry with links suspended opens only the `delivery-only` links of `deliveryImports` in step 1 (BEH-FD-014, BEH-FD-048).
- **Example.** The authority's snapshot cannot be fetched on a first attempt (links resume); or an install fails half way and the host keeps its links suspended through every retry until an install completes.
- **Fix.** None locally; the re-bootstrap retries on its backoff. Check the authority's snapshot and the application's `install`, which must be re-runnable over a partly installed state.

### CommandNotFound

*error* · origin: command/02 · raised by: dispatch

- **Cause.** No command with this `id` in the catalog.
- **Example.** A typo or a removed plugin.
- **Fix.** Check the catalog.

### CommandInputInvalid

*error* · origin: command/02 · raised by: dispatch

- **Cause.** The input does not decode with the command's schema (`issues`).
- **Example.** A missing required field.
- **Fix.** Fix the input.

### CommandOutputInvalid

*error* · origin: command/02 · raised by: dispatch

- **Cause.** The handler's output does not match the command's schema.
- **Example.** A handler returning an extra shape.
- **Fix.** Fix the handler.

### CommandRefused

*error* · origin: command/02 · raised by: dispatch

- **Cause.** The effective gate (`CommandGate` and its wrappers) refused (`reason`), or the taint floor withheld an automatic allow of a command not declared `readOnly` with no draft source wired (`reason` "tainted-session"), or a gate or draft source failed ("gate-defect", "gate-timeout"), or the receipt store failed, or `receiptPartition` threw or returned an invalid partition ("receipts-unavailable", command BEH-CM-041), or a batch draft or version reader is missing ("no-batch-draft-source", "no-version-reader"), or a `long` command was put in `Commands.batch` ("long-in-batch", command BEH-CM-049), or an admission policy refused (`reason` chosen by the policy, for example "budget-exhausted"), or its `admit` died, exceeded `gateTimeout` or returned an empty, over-long or non-printable reason ("admission-unavailable", command BEH-CM-044).
- **Example.** An unapproved regulated command; a tainted agent call on a catalog built without `drafts`.
- **Fix.** Obtain the approval the gate requires.

### CommandDeferred

*error* · origin: command/02 · raised by: dispatch

- **Cause.** The gate deferred, or the taint floor turned an automatic allow of a command not declared `readOnly` into a draft from the configured draft source; carries `draftId` for approval.
- **Example.** A tainted agent session proposing a write.
- **Fix.** Approve the draft and dispatch again with the approval reference.

### CommandVetoed

*error* · origin: command/02 · raised by: dispatch

- **Cause.** Rules of plugins are against the command. `refusals` has each that refuses, with its `code`, and each that did not answer, with the `reason`.
- **Example.** A rule forbids the command outside opening hours.
- **Fix.** Act on each refusal: a code is a decision; "absent", "failed" or "timeout" is an outage. The plugin of a sleeping rule is awake by the next dispatch.


### CommandTimeout

*error* · origin: command/02 · raised by: dispatch

- **Cause.** The handler exceeded its timeout (`after`).
- **Example.** A slow handler.
- **Fix.** Make the handler shorter or raise the timeout.

### CommandSchemaNotProjectable

*error* · origin: command/01 · raised by: command registration

- **Cause.** The command's schema cannot be projected to JSON Schema 2020-12.
- **Example.** A schema using a transformation with no JSON form.
- **Fix.** Use a projectable schema.

### ToolNotInToolset

*error* · origin: command/02 · raised by: dispatch from a pinned toolset

- **Cause.** The command is not in the caller's pinned toolset (`toolsetRevision`).
- **Example.** An agent calls a tool it was not offered.
- **Fix.** Use only offered tools.

### ToolChanged

*error* · origin: command/02 · raised by: dispatch from a pinned toolset or with `expectDigest` (an MCP call checks the digest the session listed); re-dispatch with an `ApprovalRef`

- **Cause.** The command's digest changed since the toolset was pinned, the session listed it, or the draft was made (`expected`, `actual`).
- **Example.** A plugin replaced during an agent turn.
- **Fix.** Re-pin or list again; re-plan a draft.

### ApprovalMismatch

*error* · origin: command/02 · raised by: re-dispatch with an `ApprovalRef`

- **Cause.** The approval reference was made for another input (`expected`, `actual` input digests); checked before the gate.
- **Example.** A draft approved for a quantity of 10, re-dispatched with a quantity of 10000.
- **Fix.** Dispatch exactly the input that was approved, or have the new input approved.

### McpSessionRefused

*error* · origin: mcp/01 · raised by: MCP server session

- **Cause.** The server refused the session (`reason`).
- **Example.** An unauthenticated client.
- **Fix.** Authenticate the client as the application requires.

### JsonSchemaUnsupported

*error* · origin: mcp/03 · raised by: `McpClient.import` (per tool)

- **Cause.** An external tool's schema could not be compiled, declares a dialect other than 2020-12, or has a non-object root (`tool`, `reason`); the tool is excluded.
- **Example.** An imported server declares a draft-07 `$schema` for one tool.
- **Fix.** Ask the server's owner for a 2020-12 object schema, or serve the tool through your own reviewed command.

### ImportedToolFailed

*error* · origin: mcp/03 · raised by: an imported command's handler

- **Cause.** The external server answered the call with an error (`tool`, `message`, untrusted text).
- **Example.** `docs.search` returns `isError: true` with "index unavailable".
- **Fix.** Read the message as data; retry only if the external tool is known to be safe to repeat.

### DefinitionUnresolved

*error* · origin: mcp/04 · raised by: `bridger.host.reconcile-plan`, `reconcile-apply`

- **Cause.** The application's `DefinitionResolver` could not resolve a desired entry (`id`, `realm`, `reason`).
- **Example.** A desired entry names `example/greeter` at a version the resolver's table does not hold.
- **Fix.** Use a name and version the resolver knows, or add it to the resolver.

### PlanUnknown

*error* · origin: mcp/04 · raised by: `bridger.host.reconcile-apply`

- **Cause.** The `planId` was never issued by this host-tools activation, expired, was evicted, or was forgotten by a restart (`reason`).
- **Example.** An approved apply re-dispatched two days after the plan, past the default 24-hour `planTtl`.
- **Fix.** Run `reconcile-plan` again and have the new plan approved.

### PlanAffectsCaller

*error* · origin: mcp/04 · raised by: `bridger.host.reconcile-apply`

- **Cause.** An entry action of the stored plan would remove, replace, restart, disable or reconfigure a plugin on the apply's own call path (`planId`, `plugins`): the host-tools plugin, the plugin acting on the caller's behalf, the plugins the handler holds, a subagent's ancestor loops (annotation "@bridger/agent/spawned-by"), or a provider or the parent of one of them, transitively; `reconcile` was not called.
- **Example.** An agent's tool call runs `bridger.host.reconcile-apply` for a stored plan with an entry action that replaces the agent loop's plugin, the plugin named by `HandlerContext.onBehalfOf`: `PlanAffectsCaller { planId, plugins }`, `plugins` naming it as the record `{ id, realm }`, and `reconcile` is not called (BEH-MC-029).
- **Fix.** Apply the plan from an operator, or from a dispatch whose call path the plan does not cross.

### ModelError

*port-error* · origin: agent/01 · raised by: model adapter

- **Cause.** The model call failed (`kind`: unavailable, rate-limited, invalid-request, timeout, other).
- **Example.** Rate limit from the model provider.
- **Fix.** Back off or fix the request.

### AgentStepLimit

*error* · origin: agent/01 · raised by: `AgentLoop` (task outcome)

- **Cause.** A turn reached `maxSteps` (`steps`); the task is `failed`.
- **Example.** A model that keeps calling the same read tool for 20 steps.
- **Fix.** Split the work, raise `maxSteps` deliberately, or fix a looping prompt.

### ToolRefused

*error* · origin: agent/01 · raised by: `AgentLoop` (the tool outcome of a reserved spawn call; never raised by dispatch)

- **Cause.** The loop refused a tool call that is not a command and ran nothing (`tool`, `reason`): "tainted-session" — the session is tainted, and the spawn call, under the taint floor of a command not declared `readOnly`, carries no approval and no draft source drafts it; "input-invalid" — the input does not decode against the tool's schema (`issues`). The call's outcome is `Failed` with this tag, its message the reason, followed for "input-invalid" by the issues (agent BEH-AG-003).
- **Example.** A session that read an imported tool's output asks for a subagent: the spawn call's outcome is `Failed` `ToolRefused` "tainted-session", whatever the gate and the draft source, and no realm is created.
- **Fix.** For "tainted-session", nothing passes it in that session, since taint never clears: do the work through commands a person approves, or in a new session. For "input-invalid", fix the input the model sent.

### SessionNotFound

*error* · origin: agent/01 · raised by: `SessionStore.read`

- **Cause.** No session with this id in the store (`sessionId`).
- **Example.** Resuming `s-1` after the in-memory test store was discarded.
- **Fix.** Check the id; `AgentLoop.start` with an unknown id starts a new session (BEH-AG-004).

### StoreError

*port-error* · origin: agent/01 · raised by: `SessionStore`, `MemoryStore`

- **Cause.** The application's store failed (`store`, `message`).
- **Example.** The session database is unreachable when a message is appended.
- **Fix.** Fix the store; nothing was appended.

### TaskNotFound

*error* · origin: agent/02 · raised by: `Tasks`, `AgentLoop.resume`, `cancel`

- **Cause.** No task with this id (`taskId`); tasks live for the host's life.
- **Example.** `tasks.await("t-9")` after a host restart.
- **Fix.** Check the id; a task does not survive a restart in v0.1.

### TaskNotResumable

*error* · origin: agent/02 · raised by: `AgentLoop.resume`, task events

- **Cause.** The event does not apply to the task's state (`taskId`, `state`), or the `AgentLoop` provider that received the resume did not register the task: another loop owns it, and no snapshot field names the owning loop.
- **Example.** An approval arriving for a task that was cancelled.
- **Fix.** Re-read the task; resume through the provider that started it; start a new one if it ended.

### LoopStopped

*error* · origin: agent/02 · raised by: `AgentLoop` (task outcome, BEH-AG-011)

- **Cause.** The activation of the loop that registered the task ended — its plugin was stopped, replaced, restarted or removed, or its realm removed — while the task was not terminal; the task is `failed` with message "loop-stopped", and a pending draft was reported for withdrawal (BEH-AG-016) — except a subagent's draft pending on its parent, which ends "handed-to-parent" and calls nothing, the draft staying the parent task's to report.
- **Example.** An operator replaces the `AgentLoop` plugin while a task waits in `awaiting-approval`: the task ends `failed` "LoopStopped" and its terminal snapshot carries the withdrawal's outcome.
- **Fix.** Start a new task on the loop now installed; a replacement loop does not take over the old one's tasks. Act on a "not-withdrawn" draft by hand.

### TaskAwaitTimeout

*error* · origin: agent/02 · raised by: `Tasks.await`

- **Cause.** No requested state was reached within the timeout (`taskId`, `last`); the task is unaffected.
- **Example.** Awaiting `awaiting-approval` for 30 seconds on a long research turn.
- **Fix.** Await again, or raise the timeout.

### DraftWithdrawalFailed

*port-error* · origin: agent/02 · raised by: `DraftWithdrawal.withdraw`

- **Cause.** The application's draft flow could not withdraw the draft of a task that ended with a pending draft (BEH-AG-016) (`draftId`, `message`). The task still ends; its terminal snapshot says "not-withdrawn" and the loop logs it at error level.
- **Example.** The approval store is unreachable when a person cancels the task; or the loop was built with `DraftWithdrawal.none`.
- **Fix.** Withdraw the draft in the approval store by hand before anyone approves it; then fix the draft flow.

### TaintDraftStoreError

*port-error* · origin: agent/03 · raised by: `TaintDraftStore.create`

- **Cause.** The application's approval store could not record a draft (`message`); the tainted call is refused with "gate-defect".
- **Example.** The approval store's database is read-only during maintenance.
- **Fix.** Fix the approval store.

### SubagentFailed

*error* · origin: agent/04 · raised by: `SubagentHandle.result`

- **Cause.** The subagent did not finish (`taskId`, `reason`: parent-ended — the parent turn's scope closed first; cancelled — another cancel reached the subagent's task first; failed — the subagent's task failed, its `error` carried; needs-input — the subagent asked for input, which only its parent could give, and was cancelled).
- **Example.** The parent turn ended while its subagent was still running.
- **Fix.** Read the subagent's task; re-spawn in a new turn if needed.

### SubagentToolNotInParent

*error* · origin: agent/04 · raised by: `Agent.spawnSubagent`

- **Cause.** A requested tool is not in the parent's pinned toolset (`tool`); no realm was created.
- **Example.** Spawning a subagent with `tools: ["catalog.rename-item"]` from a read-only turn.
- **Fix.** Request only tools the parent turn holds.

### SubagentParentUnattributed

*error* · origin: agent/04 · raised by: `Agent.spawnSubagent`

- **Cause.** The parent actor is unattributed, the system actor or a reserved id, which `Actor.narrow` refuses (`actorKind`).
- **Example.** A background job without an actor spawns a subagent.
- **Fix.** Run the parent under a named actor.

### ReplayDiverged

*error* · origin: agent/05 · raised by: `ReplayModel` on `TestHost`; the loop for a reserved spawn call during replay

- **Cause.** A replayed run differed from its recording at element `index` (`expected`, `actual` digests), or a reserved spawn call found no outcome recorded for its `callId`, one of another tool, or one that differs from the loop's own `ToolRefused` by tag and message, or a recorded `ToolRefused` where the loop refuses nothing; a spawn call runs no subagent during replay (agent BEH-AG-035).
- **Example.** A gate change makes the third tool call deferred instead of allowed.
- **Fix.** Inspect the change at that call; re-record only if the change is intended.

### ScriptMismatch

*error* · origin: agent/05 · raised by: recorded by `ScriptedModel` and `ReplayModel`, never raised (the call fails with `ModelError { kind: "other" }`)

- **Cause.** A scripted model step or a replayed request did not match (`step`, `reason`: expect-failed, script-exhausted). The `generate` call fails with `ModelError { kind: "other" }` naming the step, and the mismatch is recorded for the test to read (BEH-AG-033, BEH-AG-034).
- **Example.** The agent called a tool the script did not expect.
- **Fix.** Read the recorded mismatch in the test; fix the agent, the script or the transcript.

### UnreachableViolation

*error* · origin: agent/05 · raised by: `AgentTest.assertUnreachable`

- **Cause.** An excluded command is in the toolset the selector yields for a given principal (`principal`, `command`).
- **Example.** `AgentTest.assertUnreachable({ principals: [supportAgent], excluded: ["billing/refund"] })` while the selector's toolset for that principal contains `billing/refund`: `UnreachableViolation { principal, command: "billing/refund" }` (BEH-AG-037).
- **Fix.** Change the toolset so the command is not offered to that principal, or drop it from `excluded` if it should be offered. The check shows only that a command is not offered to the model; whether a call of it is refused is the gate's, tested by dispatching it (BEH-AG-037).

### IdempotencyConflict

*error* · origin: command/06 · raised by: dispatch with `idempotencyKey`

- **Cause.** The key's receipt was made by another actor, for another input or another definition digest, in the other mode (value vs task), a dispatch under the key is still running, or no `CommandReceipts` is wired (`reason`: actor-differs, input-differs, definition-differs, mode-differs, in-flight, no-receipts).
- **Example.** A retry reuses a key with a changed amount.
- **Fix.** Use a new key for new data or after the definition changed; retry later for in-flight; wire receipts or drop the key.

### TaskStoreUnavailable

*error* · origin: command/07 · raised by: `CommandTaskStore` port

- **Cause.** The task store failed; a `put` failure is logged and changes no outcome, a failure while reading at layer build fails the layer.
- **Example.** The application's task table is unreachable when the catalog layer is built.
- **Fix.** Check the application's store.

### TaskLost

*error* · origin: command/07 · raised by: failed task (BEH-CM-054)

- **Cause.** A task was found running when the catalog layer was built; its work was cut off by a restart.
- **Example.** A long export interrupted by a process restart.
- **Fix.** Retry with the same key to run it again.

### CommandBreakerOpen

*error* · origin: command/06 · raised by: dispatch

- **Cause.** The breaker for the command or its providing plugin is open (`scope`, `key`); no handler ran.
- **Example.** A handler's backend timed out five times within a minute.
- **Fix.** Wait for the cooldown; fix the failing handler or backend.

### CommandWrapperFailed

*error* · origin: command/06 · raised by: dispatch (step 7)

- **Cause.** A handler wrapper failed, did not call `run`, or the receipt could not be completed (`wrapper`, `message`).
- **Example.** A transaction wrapper's commit fails.
- **Fix.** Fix the wrapper or its store; a transaction wrapper rolled back.

### CommandDraftStale

*error* · origin: command/07 · raised by: re-dispatch or batch with an approval carrying expected versions

- **Cause.** `Draft.check` found versions that moved (`draftId`, `mismatches`); nothing ran.
- **Example.** A record changed between approval and execution.
- **Fix.** Re-plan and have the new draft approved.

### CommandBatchRejected

*error* · origin: command/07 · raised by: `Commands.batch`

- **Cause.** An item failed admission (`batchId`, `index`, `error`); no handler ran.
- **Example.** The third item's input does not decode.
- **Fix.** Fix or remove the item.

### CommandBatchRolledBack

*error* · origin: command/07 · raised by: `Commands.batch`

- **Cause.** An item failed after earlier items ran; every earlier item was undone by an atomic wrapper or compensation (`failed`, `undone`).
- **Example.** The second item fails and the first is compensated.
- **Fix.** Fix the failing item and submit the batch again.

### CommandBatchPartial

*error* · origin: command/07 · raised by: `Commands.batch`

- **Cause.** An item failed and some earlier items could not be undone (`failed`, `undone`, `notUndone`); never retried.
- **Example.** A compensation is refused by the gate.
- **Fix.** Resolve each `notUndone` item by hand or with its compensation.

### CommandTaskNotFound

*error* · origin: command/07 · raised by: `CommandTasks`

- **Cause.** No task with this id (`taskId`); terminal tasks beyond `tasks.retain` are forgotten and tasks do not survive the process.
- **Example.** Reading a long command's task after a restart.
- **Fix.** Check the id.

### CommandTaskAwaitTimeout

*error* · origin: command/07 · raised by: `CommandTasks.await`

- **Cause.** The task did not end within the timeout (`taskId`, `last`); the task is unaffected.
- **Example.** Awaiting a report generation for 5 seconds.
- **Fix.** Await again, or raise the timeout.

### ReceiptsUnavailable

*port-error* · origin: command/06 · raised by: `CommandReceipts`

- **Cause.** The application's receipt store failed (`message`); a failed claim refuses the dispatch ("receipts-unavailable").
- **Example.** The receipts table is locked.
- **Fix.** Fix the store.

### WrapperError

*port-error* · origin: command/06 · raised by: a handler or batch wrapper

- **Cause.** The application's wrapper reported a failure (`message`); surfaced as `CommandWrapperFailed`.
- **Example.** A wrapper cannot open its transaction.
- **Fix.** Fix the wrapper.

### PublisherMismatch

*error* · origin: loader/07 · raised by: `SignaturePolicy.verify`, loads, catalog entries, data packs

- **Cause.** The manifest's `publisher` is matched by no verified signer's configured `publishers` or `identity`; nothing is evaluated.
- **Example.** A package signed by `acme-publisher` declares `publisher: "Other Corp"`
- **Fix.** Sign with a key configured for that publisher, or correct the manifest's `publisher`.

### StatementRevoked

*error* · origin: loader/07 · raised by: `SignaturePolicy.verify` (statement types other than "package"), among them a load's "first-party" statement at step 4 (loader BEH-LD-065), `Revocation.check`, `DataPacks`

- **Cause.** The statement's subject digest, statement digest or a signer it depended on is revoked (`by`, `revision`); for a load, nothing is evaluated, and the package may still run as a guest.
- **Example.** A host manifest whose statement digest appears in revocation list revision 42; or a `load` whose "first-party" statement was revoked by a signer.
- **Fix.** Obtain a statement that is not revoked (a new issuance or release); a package's "package" statement reports `Revoked` instead.

### SigningFailed

*port-error* · origin: loader/07 · raised by: `StatementSigner.sign`; `bridger publish`, `bridger countersign`

- **Cause.** The signing adapter (KMS, hardware token, keyless flow) failed; no signature was added.
- **Example.** The KMS adapter's credentials expired during `bridger countersign`
- **Fix.** Fix the signer adapter or its access; the package and its digest are unchanged.

### DataPackStale

*error (also a report)* · origin: loader/08 · raised by: `DataPacks.status` (reported), `DataPacks.requireFresh` (failure)

- **Cause.** The pack is older than its `maxAge` since `issuedAt` ("max-age"), or past `effectiveUntil` ("expired").
- **Example.** A `price-list` pack with `maxAge: "30 days"` read 31 days after `issuedAt`
- **Fix.** Load a newer pack; whether stale data may be used is the application's decision.

### DataPackStoreFailed

*port-error* · origin: loader/08 · raised by: `DataPackStore`

- **Cause.** The application's data-pack store failed (`operation`: highest, save, load); an unsaved pack is not published.
- **Example.** The store's disk is full when saving a new pack.
- **Fix.** Fix the store; the current pack is unchanged.

### SeriesConfigInvalid

*error* · origin: audit-chain/04 · raised by: `ChainSink.make` (construction)

- **Cause.** A series spec is refused (`reason`: series-id-syntax, canonicaliser-id-syntax, continues-from-self, resume-and-continue, resume-mismatch).
- **Example.** A series id containing a space; a `resumeFrom` that differs from the head the store reports.
- **Fix.** Correct the series id, canonicaliser id, `continuesFrom` or `resumeFrom` (use the store's head).

### BundleExportFailed

*error* · origin: audit-chain/05 · raised by: `exportBundle`; the `ReceiptReader` read by gxp `verifySeals` and `exportTrail`

- **Cause.** The chain store or receipt store could not be read, the series is unknown, or the range is invalid (`reason`); no partial bundle is produced. Gxp `verifySeals` fails with it; gxp `exportTrail` fails with `ExportFailed`.
- **Example.** `exportBundle` for a series id the store does not know.
- **Fix.** Fix the store access or the requested range and export again.

### AnchorUnconfirmed

*port-error* · origin: audit-chain/03 (BEH-AC-020) · raised by: `AnchorVerifier.confirm`

- **Cause.** The anchor service did not confirm the statement for the receipt (a timestamp token or inclusion proof that does not check against the authority); `confirmAnchors` lists the pair as unconfirmed with its reason and does not pass it to `verifyChain`.
- **Example.** `confirmAnchors` passes a pair to the `AnchorVerifier` named by the receipt's `anchor`, whose `confirm` checks the receipt's timestamp token against the authority's certificate and fails; the pair is listed in `unconfirmed` with its `statementHash` and `reason` and is not passed to `verifyChain` (BEH-AC-020).
- **Fix.** Check the receipt with the anchor service; a statement read from your own `ReceiptStore` and not confirmed proves nothing against someone who can write that store.

### PlacementRefused

*error* · origin: remote/09 (also federation/06, event-delivery/02) · raised by: `Remote.define` (link build), served calls, imports and exports, event destinations

- **Cause.** A required residency label is not offered by the transport, route or inbox (`subject`, `required`, `offered`, `reason`).
- **Example.** A plugin whose manifest says `residency: "eu"` behind a transport that offers only `"us"`
- **Fix.** Use a transport, route or inbox that offers the label, or correct the manifest; the label is compared as a string and proves nothing about where code runs.

### LocalContractRefused

*error* · origin: remote/01 (also federation/02, kit/03, kit/05) · raised by: `Remote.define` (link build), `Remote.serve`, `Guest.serve`, `Federation.plugin` (build), `Conformance.verify`, `bridger sdk generate`

- **Cause.** A local contract (core `Contract.local`) was given where it would cross a host boundary (`serviceId`, `site`). Nothing is opened, served, sent or written. A guest callback to one is refused as `CallbackDenied` "local-contract".
- **Example.** `Remote.define(EventStore, …)`, where `EventStore` was made with `Contract.local`.
- **Fix.** Use the contract in-process only. To cross a boundary, declare a `Contract.make` contract under a new major (core BEH-BR-225).

### OutboundRefused

*error* · origin: remote/09 · raised by: the outbound broker, called back by a guest

- **Cause.** No rule of the link allows the request (`reason`: "origin", "path", "method", "header" or "size"); nothing was sent (BEH-RM-075).
- **Example.** A supplier connector allowed to POST to `/orders/` asks for `/admin`.
- **Fix.** Correct the request, or ask the application to add a rule for it.

### OutboundUnknown

*error* · origin: remote/09 · raised by: the outbound broker, called back by a guest

- **Cause.** The request was sent and no usable answer came back in time or within the size limit; the far end may have acted on it (BEH-RM-075).
- **Example.** The supplier's server accepts an order and the connection drops before its answer.
- **Fix.** Ask the far end what it recorded before sending again, or use an idempotency key it honours.

### UpdateRefused

*error* · origin: loader/10 · raised by: updates at the next start, `prepare`

- **Cause.** The release was not kept (`reason`: "malformed", "signature", "revoked", "not-newer", "failed-before" or "trial"; `detail`); the running release and its data are untouched (BEH-LD-074).
- **Example.** A release whose database change fails on a copy of the customer's data.
- **Fix.** Publish a corrected release under a higher version, signed for the statement type "release".

### StartRefused

*error* · origin: loader/10 · raised by: updates at the next start, when the application starts

- **Cause.** Nothing may be started (`reason`): "already-running", another copy holds the data; "no-release", none was installed; "damaged", the release or the copy of the data is not what was kept; "data-missing", the data folder is not there; "disk", there is no room to bring the saved data back (BEH-LD-075).
- **Example.** A person opens the application twice.
- **Fix.** Use the copy already open, bring the data folder back, free some room, or install the same release again; the data is left as it is.

### RemoteBudgetExceeded

*error* · origin: remote/09 · raised by: calls through a link

- **Cause.** `PrincipalBudget.admit` refused, or failed (`link`, `reason`); outcome not-executed, no frame sent, a "refusal" call-log entry offered.
- **Example.** A partner principal exceeds its hourly call budget.
- **Fix.** Wait for the budget window, or raise the principal's budget.

### DedupeUnavailable

*port-error* · origin: remote/09 · raised by: `DedupeStore.claim`, `DedupeStore.complete`

- **Cause.** The guest deployment's dedupe store could not be reached. From `claim`, the call is answered `Refused` "busy" and the handler does not run (the host sees `RemoteBusy`); from `complete`, the result is still sent and the failure logged.
- **Example.** A guest on a per-call transport calls `DedupeStore.claim({ link, epoch, callId }, retention)` and the store cannot be reached: the guest answers a `Refused` exit, reason "busy", without running the handler, and the host's call fails with `RemoteBusy`, outcome "not-executed" (BEH-RM-067, BEH-RM-020).
- **Fix.** Restore the dedupe store; its atomicity and retention are the deployment's (BEH-RM-067). A call refused this way did not run (outcome "not-executed").

### RevocationListStale

*error* · origin: federation/06 · raised by: `kill` frame handling

- **Cause.** A revocation list in a `kill` frame is not newer than the held list: `RevocationSource.offer` answered `NotNewer` (`revision`, `held`, `from`); not applied, not relayed; `revocation-stale` event. A list `offer` answers `Rejected` is reported as the status event `revocation-rejected`, not as this tag. Distinct from the loader's `RevocationStale`.
- **Example.** A relay forwards revision 41 to a host that holds 42.
- **Fix.** No action for a duplicate; investigate a peer that keeps sending older lists.

### RevocationSourceMissing

*error* · origin: federation/06 · raised by: the federation plugin's build (BEH-FD-041)

- **Cause.** `FederationOptions.revocation` is not wired (an untyped options object); the build fails before it reads the `ManifestStore`, and nothing is applied, imported or served.
- **Example.** A JavaScript caller omits `revocation` from `Federation.plugin({ … })`.
- **Fix.** Wire the loader's `RevocationSource` key, or its explicit `RevocationSource.constant` when there is no revocation channel.

### SignaturePolicyMissing

*error* · origin: federation/01 · raised by: the federation plugin's build (BEH-FD-002)

- **Cause.** `FederationOptions.signatures` is not wired (an untyped options object); the build fails before it reads the `ManifestStore`, and nothing is applied, imported or served. The plugin holds no default `SignaturePolicy`, permissive or otherwise.
- **Example.** A JavaScript caller omits `signatures` from `Federation.plugin({ … })`.
- **Fix.** Wire a loader `SignaturePolicy` key whose rules hold a "host-manifest" rule.

### RebootstrapBlocked

*error* · origin: federation/02 (raised by event-delivery `rebootstrapOutbox().settle`, and by the federation plugin itself) · raised by: re-bootstrap step 1 (`RebootstrapOutbox.settle`; the federation plugin for "no-outbox-port" and "delivery-import-dependents")

- **Cause.** The outbox could neither push nor keep local facts (`pending`, `reason`: outbox-unsettled, outbox-unavailable), no outbox port was available when step 1 resolved it (`reason`: no-outbox-port, `pending` 0), the settlement was refused (`reason`: kept-needs-in-store for "pushed-or-kept" with a whole-store install, no-incarnation-source for a whole-store install without an `IncarnationSource`, store-swap-pending while a store-swap participant's `apply` from an earlier install has not yet committed or its raised incarnation is not yet recorded, the swap being unfinished until then; event-delivery/06, BEH-DB-048), or a delivery import has a local dependent, a plugin installed by hand that requires its key (`reason`: delivery-import-dependents, `pending` 0; federation/02, BEH-FD-014). Nothing is fetched or installed and status is `rebootstrap-blocked`. By attempt: on an attempt in which no install has begun (a first attempt), no link was suspended and links stay up; on an attempt that started with links suspended (a retry after a failed install, or a restart after one), links stay suspended and each `delivery-only` link returns to `suspended`. Retried from step 1 on the re-bootstrap's own backoff, not at each sync. `OutboxSettlement.install` never fails with it.
- **Example.** A terminal with 300 unsent envelopes cannot reach the hub when a snapshot is due. Or a retry after a failed install, on a deployment that carries the outbox's delivery over a peer link through an import not named in `FederationOptions.deliveryImports`, stays blocked "outbox-unsettled" under `require` "pushed": with links suspended, nothing can push.
- **Fix.** Restore delivery so the outbox settles; wire an outbox port if none is configured; for a whole-store install, wire an `IncarnationSource` or install in store; on "store-swap-pending", let the pending `apply` or record commit — the bus retries both on its own, and the re-bootstrap's step 1 succeeds on its backoff once the hold lifts — or restore what the failing `apply` or record needs (BEH-FD-014). A deployment whose outbox delivery runs through an import must name that import by its import id ("import:" + from + ":" + K + "@" + M) in `deliveryImports`, and the relay's transport must reach it through an optional key at each send, never `requires` it; on "delivery-import-dependents", remove the hand-installed dependent (no apply reinstalls it).

### OutboxFrozen

*error* · origin: event-delivery/06 (BEH-DB-048) · raised by: `publish`, `DurableBus.fence(tx)`, `DurableBus.fenceRead(tx)` (which event-store `readIn` maps to `StoreSwapInProgress` "fence-refused"); every event-store write (`Stream.append`, `Aggregate.handle`, `run`, `record`, `recordFact`, the handlers of `receive` and `receiveVerbatim`); the keyring's joining forms `Keyring.shredIn`, `keyIn`, `encryptIn`, `rotateIn` and `rewrapIn`, given the caller's transaction on an outbox-sharing `KeyStore` (keyring BEH-KR-002, BEH-KR-017)

- **Cause.** A whole-store re-bootstrap holds the outbox frozen from the end of its first drain phase until the settlement's scope closes (`reason`), or while the raised incarnation is not yet recorded, or while a store-swap participant's failed `apply` is retried (`apply-pending`); `DurableBus.fence(tx)` checks this inside the write transaction; nothing is written and the caller's transaction fails with it. Event-store writes fail with it whether or not their types are published. While the raised incarnation cannot be recorded, or a failed `apply` has not yet committed, it persists after the scope closes (`origin-unrecorded`, `apply-pending`). A `fence` admission is bound to the write transaction it is given and ends when that transaction commits or rolls back, on every exit (through `StoreTransaction.onEnd`, whose functions the storage adapter runs given the outcome, BEH-DB-009); the keyring's `KeyStore` writes on the outbox's database take the same fence and retry it under bounded backoff, so it reaches a keyring caller only from a joining form (`Keyring.shredIn`, `keyIn`, `encryptIn`, `rotateIn`, `rewrapIn`) given the caller's own transaction on that database as its argument, which writes nothing; the plain forms open their own transactions and never return it (keyring BEH-KR-017); setting the freeze first refuses new admissions, then waits for the admitted ones, and a repeated `fence` on a transaction already admitted succeeds, `publish` fencing before it encodes; `publish` also checks the freeze and the holds itself before `fence`, so it fails with it inside a transaction admitted before the freeze and inside a store-swap `apply` transaction too (BEH-DB-048, BEH-DB-054). While the raised incarnation is unrecorded the bus retries `recordIncarnation` under bounded backoff until it commits. A subscription handler that fails with it is not counted toward `maxAttempts` and never halts or parks its stream: subscriptions are paused while a whole-store settlement's scope is open and while `origin-unrecorded` or `apply-pending` holds (BEH-DB-021, BEH-DB-048).
- **Example.** A terminal records a sale while it installs a fresh snapshot from the hub.
- **Fix.** Retry the write after the re-bootstrap ends; on `origin-unrecorded`, restore the store so the bus's retry of `recordIncarnation` commits; on `apply-pending`, restore what the failing participant's `apply` needs.

### IncarnationUnavailable

*port-error* · origin: event-delivery/01 (BEH-DB-004) · raised by: `IncarnationSource.current`, `IncarnationSource.raise`; a whole-store `OutboxSettlement.install`

- **Cause.** The application's incarnation source could not be read or raised (`cause`). A whole-store install that cannot raise it fails before `run`, so nothing is raised or replaced; federation reports it at step 3a as `rebootstrap-failed` and retries from step 1.
- **Example.** The file that keeps the incarnation number outside the database is not writable.
- **Fix.** Fix the incarnation source's storage, which lives outside the store's backups.

**Federation status events (not error tags).** `revocation-rejected` (a kill frame's list that `RevocationSource.offer` answered `Rejected`), `kill-held` (a revision that would disable more owned plugins than `maxDisabledPerRevision` allows, held until `releaseRevocation`) and `rebootstrap-revision-mismatch` (the installed snapshot's revision differs from the applied manifest's) are reported on the federation status feed (federation BEH-FD-015). Remote `WireExit.InProgress` (BEH-RM-020) is not a tag: a call that reaches its deadline after it fails with `RemoteTimeout`, outcome "unknown".

### DowncastRefused

*error* · origin: event-delivery/04 · raised by: `publish` under `publishVersion`

- **Cause.** A value at N does not survive the N→N−1→N round trip (`type`, `from`, `reason`); nothing is written.
- **Example.** A field added in version 3 is set while writers still publish version 2.
- **Fix.** Leave the new field empty until readers are upgraded, or raise `publishVersion` once reports show no reader below N.

### PayloadEncodeFailed

*error* · origin: event-delivery/01 · raised by: `publish`, event-store `append`

- **Cause.** The `PayloadCodec` could not encode the payload; no outbox row or event is written (a key the keyring's codec created in the caller's transaction before the failure is the keyring's write, kept if the caller catches the error and commits, BEH-DB-008, BEH-DB-009). The keyring codec also fails with it naming `OutboxFrozen` when its fence refuses the `tx` it is passed by a caller that did not fence it first, never inside `publish` or an event-store write, which pass their own fenced transaction (keyring BEH-KR-017).
- **Example.** The keyring codec refuses to encode for a shredded subject.
- **Fix.** Fix the codec's dependency (for example the key store), or stop publishing for that subject.

### PayloadDecodeFailed

*error* · origin: event-delivery/01 · raised by: reading envelopes, event-store reads; the keyring field codec's decode

- **Cause.** The `PayloadCodec` could not decode the payload, or the reader lacks the envelope's `codec`; handled under the subscription's `onPoison` (event-store: the read ends, BEH-ES-032). The keyring codec also fails with it, naming `KeyStoreUnavailable`, when the key store cannot be read: a subscription under `onPoison: "halt"` stops before the envelope until `resume` (keyring BEH-KR-012).
- **Example.** A reader without the keyring codec receives an encrypted envelope.
- **Fix.** Wire the codec named in `Envelope.codec` on the reader; for a key-store cause, restore the key store and `resume`.

### PayloadUnreadable

*error* · origin: event-delivery/01 · raised by: reading envelopes

- **Cause.** The codec can no longer read the payload: with the keyring's field codec, an `Encrypted` form whose key is absent from the key store without a tombstone (a shredded subject decodes as a `Shredded` marker instead, and a key store that cannot be read gives `PayloadDecodeFailed`; keyring BEH-KR-012). Handled under the subscription's `onUnreadable`: "park", the default, parks the envelope for that subscription and the stream goes on; "halt" stops that (origin, stream) until `resume` (BEH-DB-008, BEH-DB-021).
- **Example.** An envelope whose every encrypted field's key is gone without a tombstone.
- **Fix.** Not expected after a shred: find why the key is gone without a tombstone and restore it from the key store's backup; then `unpark` the envelope or `resume` the stream.

### WrongExpectedVersion

*error* · origin: event-store/01, event-store/05 · raised by: `Stream.append`, `Aggregate.handle`, sequence `next()`

- **Cause.** The stream's version was not the expected one (`stream`, `expected`, `actual`; "unknown" when the adapter detects the conflict only at commit); nothing is written.
- **Example.** Two terminals append to one stream from version 7.
- **Fix.** Read the stream again and decide again; `Aggregate.run` retries.

### DuplicateEventType

*error* · origin: event-store/01 · raised by: `EventStore.register`

- **Cause.** An event type with this id is already registered with the store (`type`).
- **Example.** Registering one `DurableEvent` twice.
- **Fix.** Register each event type once.

### UnregisteredEventType

*error* · origin: event-store/01 · raised by: `Stream.append`

- **Cause.** The event's type was not registered with the store (`type`); nothing is written.
- **Example.** Appending an event declared after the store was built.
- **Fix.** Register the type with `EventStore.register` first.

### StoreWriteFailed

*error* · origin: event-store/05 · raised by: `Stream.append`, checkpoint writes, the `EventStoreAdapter`

- **Cause.** The storage adapter could not write (`message`); the transaction rolls back.
- **Example.** The database rejects the insert because the disk is full.
- **Fix.** Fix the storage; nothing was appended.

### StoreUnavailable

*error* · origin: event-store/05 (also federation/02) · raised by: `Stream.read`, `EventStore` `read`, `readAll`, `readIn` and `readForSwap`, `EventStoreAdapter.transaction`, `readStream`; the federation store port

- **Cause.** The storage adapter could not be reached or read (`message`).
- **Example.** The database connection pool is exhausted.
- **Fix.** Restore the storage and retry.

### StoreSwapInProgress

*error* · origin: event-store/05 (BEH-ES-034) · raised by: `Stream.read`, `EventStore` `read` and `readAll` ("page-interrupted"); `EventStore` `readIn`, and through it the loads of `Stream.append`, `Aggregate.handle`, `run`, `record` and `recordFact`, the `receive` handlers and follower batches ("fence-refused")

- **Cause.** A read refused by a whole-store re-bootstrap install or its holds (durable-bus BEH-DB-048); `read` names the way. "page-interrupted": outside a store transaction, the page in flight was interrupted when the freeze's second step began (`DurableBus.guardRead`), its rows neither decoded nor emitted. "fence-refused": inside a store transaction, `DurableBus.fenceRead(tx)` refused the transaction during the freeze, `apply-pending` or `origin-unrecorded`. A follower's batch refused with it rolls back without counting toward `maxAttempts`. `readForSwap`, which a store-swap step reads through with its `SwapStep`, never fails with it, and a `read` or `readAll` made from a running store-swap step, or a fiber it forked, does not fail with it either: it dies at once with a defect naming the participant and the step instead of waiting for the install (durable-bus BEH-DB-048); read through `readForSwap` there.
- **Example.** A projection rebuild was reading while a re-bootstrap began replacing the database.
- **Fix.** Retry once `DurableBus.whenReadable` completes, outside any transaction you hold.

### StoreContention

*error* · origin: event-store/02 · raised by: `Aggregate.record`, `Aggregate.run`

- **Cause.** Appends kept conflicting past `retries`; an operational error, never a refusal of a fact.
- **Example.** Many terminals record facts on one hot stream at once.
- **Fix.** Retry later; split the stream if it is hot by design.

### ProjectionFailed

*port-error* · origin: event-store/03 · raised by: a projection's `apply` or `reset`

- **Cause.** The application's projection failed; the batch rolls back, is retried with backoff and then the projection halts at that position, never skipping.
- **Example.** A read model's unique index rejects a row.
- **Fix.** Fix the projection or its table; the follower resumes from the checkpoint.

### EvolveFailed

*defect* · origin: event-store/02 (BEH-ES-010) · raised by: loading a stream, `Aggregate.handle`, `Aggregate.run`

- **Cause.** `evolve` threw or died on a stored event (`stream`, `streamVersion`, `type`); the load fails, never skipping the event or returning partial state.
- **Example.** An `evolve` that throws on an event type it does not expect.
- **Fix.** Make `evolve` pure and total: a stored event happened and must fold.

### UpcasterRemoved

*error* · origin: event-store/04 (BEH-ES-027) · raised by: registering a `DurableEvent` with the store

- **Cause.** The event's `minVersion` is above the lowest version still stored for its type (`type`, `storedFrom`, `minVersion`).
- **Example.** A release drops the 1→2 upcaster while version-1 events are still stored.
- **Fix.** Keep the upcaster for as long as events at that version are stored.

### NotOwner

*error* · origin: sequence/01 · raised by: `Sequence.open`, `next`, `close` (and the `Series` handle over them)

- **Cause.** The series' origin is not the durable bus's current origin (`origin`, `current`). Nothing is written, and there is no exception.
- **Example.** A host opens a series of another terminal; a handle opened before a whole-store re-bootstrap calls `next`.
- **Fix.** Open series only for the host's own origin; after a re-bootstrap, open the series again under the new origin.

### SupersessionPending

*error* · origin: sequence/01 (BEH-SQ-009) · raised by: `Sequence.open`, `next`, `close`

- **Cause.** The durable-bus origin changed and the supersession step for it has not committed yet (`origin`). Nothing is written.
- **Example.** A call right after a whole-store re-bootstrap.
- **Fix.** Retry. The step is retried with backoff until it commits.

### SeriesNameInvalid

*error* · origin: sequence/01 · raised by: `Series.open`

- **Cause.** The series name is outside the grammar (`name`).
- **Example.** A name containing a space.
- **Fix.** Use a name that matches the grammar.

### SeriesClosed

*error* · origin: sequence/01 · raised by: `next()`, `close`

- **Cause.** The series is closed (`seriesId`, `last`); no number is issued after closure (also the name of the closing event).
- **Example.** Issuing a number after the series was closed for a restore.
- **Fix.** Open the series of the current incarnation.

### KeyShredded

*error* · origin: keyring/01 · raised by: `Keyring.key`, `keyIn`, `encrypt`, `encryptIn`, `decrypt`, `rotate`, `rotateIn`, the field codec's encode; `KeyStore.create`, `addVersion`, `replaceWrapped`

- **Cause.** The subject has a tombstone; no key is given out and nothing is encrypted for it.
- **Example.** Encrypting a new record for a customer whose data was removed.
- **Fix.** Stop writing personal data for that subject; reads yield `Shredded` markers.

### KeyStoreUnavailable

*error* · origin: keyring/01 · raised by: `Keyring.key`, `encrypt`, `decrypt`, `rotate`, `rewrap`, `shred` and their joining forms (`keyIn`, `encryptIn`, `rotateIn`, `rewrapIn`, `shredIn`); the `KeyStore` port's methods, `wrappedUnder` and `replaceWrapped` included; the `KeyWrapper` port (`kekId`, `wrap`, `unwrap`, `rewrap`)

- **Cause.** The application's key store or key wrapper could not be used (`message`). On a host receiving a shred notice, it halts the keyring's applying subscription; the notice is applied when the plugin starts again or `DurableBus.resume` is called (BEH-KR-020).
- **Example.** The key vault is down.
- **Fix.** Restore the key store or wrapper; nothing was encrypted or destroyed. A `rewrap` that failed on the key store keeps the versions it already replaced, and running `rewrap(kekId)` again completes the rest; a wrapper failure for one version does not fail `rewrap`, which lists that version in `RewrapReport.failed` (BEH-KR-005, BEH-KR-006).

### WrappedKeyChanged

*port-error* · origin: keyring/01 (BEH-KR-004) · raised by: `KeyStore.replaceWrapped`

- **Cause.** The compare-and-set found the version's stored wrapped key no longer equal to `expected`, or the version absent (`subject`, `version`); nothing was changed. `Keyring.rewrap` skips that version (BEH-KR-006), so its caller never sees this tag.
- **Example.** `rewrap("kek-2024")` reads a version with `wrappedUnder("kek-2024")` while a concurrent `rewrap` replaces the same version first; its own `replaceWrapped(subject, version, expected, next)` fails with `WrappedKeyChanged { subject, version }` and the version is skipped (BEH-KR-004, BEH-KR-006).
- **Fix.** None for `rewrap`. A `KeyStore` adapter must make the comparison and the replacement one atomic step, checking the tombstone in it too (`KeyShredded` for a tombstoned subject).

### SubjectInvalid

*error* · origin: keyring/01 · raised by: `Keyring.key`, `keyIn`, `rotate`, `rotateIn`, `shred`, `shredIn`

- **Cause.** The subject id is not 1–128 characters of `[A-Za-z0-9._:/-]` (`reason`); or a `shred` was given a blank `reason` (BEH-KR-017).
- **Example.** A subject id containing a name with spaces.
- **Fix.** Use an opaque id; the subject id stays readable after a shred. Give every shred a reason that carries no personal data.

### KeyVersionLimit

*error* · origin: keyring/01 (BEH-KR-005, BEH-KR-006) · raised by: `Keyring.rotate`

- **Cause.** A subject already holds `maxKeyVersions` key versions (`subject`); no version is added.
- **Example.** A plugin granted `rotate` calling it in a loop.
- **Fix.** Shred the subject where the law allows, or raise `maxKeyVersions` deliberately.

### AppendRefused

*error* · origin: event-store/01, 05 (BEH-ES-001, BEH-ES-029) · raised by: `EventStore.append`, `read`

- **Cause.** The access policy refused the stream, or `append` named a stream beginning "rx:" (`stream`); nothing was written.
- **Example.** A plugin appending to `rx:origin:orders`, which only the receive path writes.
- **Fix.** Use the receive path for received facts, or have the policy allow the stream.

### VersionConflict

*error* · origin: event-store/01 (BEH-ES-001) · raised by: `EventStore.append`

- **Cause.** The stream's version is not the `expected` one (`expected`, `actual`); nothing was written.
- **Example.** Two writers deciding from the same version.
- **Fix.** Reload the stream, decide again and retry with the current version.

### ShredRefused

*error* · origin: keyring/03 (BEH-KR-017, BEH-KR-020) · raised by: `Keyring.shred`, `shredIn`; the keyring's handler of a received shred notice

- **Cause.** The mandatory `shredGate` refused, deferred, timed out or failed (`reason`); nothing was written. A received notice the gate does not allow stays unapplied and unacknowledged.
- **Example.** An approval gate with no ticket for the shred request.
- **Fix.** Obtain the approval the gate requires, or have the application's gate allow the request.

### ShredUnattributed

*error* · origin: keyring/03 (BEH-KR-017, BEH-KR-020) · raised by: `Keyring.shred`, `shredIn`; the keyring's handler of a received shred notice

- **Cause.** The shred's resolved actor is `Actor.unattributed`, `Actor.system`, a "bridger:" actor or blank (`subject`); nothing is written, whatever core's `attribution.require` says. A received notice whose actor would be refused, or whose `reason` is blank, is neither applied nor acknowledged and is parked by the keyring's refusal subscription; no other notice is parked (BEH-KR-020).
- **Example.** A shred run from a background job with no actor.
- **Fix.** Run the shred under an attributed actor; for a parked notice, shred again at its origin under an attributed actor with a reason.

### DecryptFailed

*error* · origin: keyring/01 · raised by: `decrypt`; the field codec's decode (as `PayloadDecodeFailed`)

- **Cause.** The ciphertext, nonce, key id or authenticated data does not match.
- **Example.** An encrypted field copied into another event type.
- **Fix.** Do not move ciphertext between fields, types or subjects; check the stored form.

### RedactionFailed

*port-error* · origin: keyring/03 · raised by: a callback registered with `Keyring.onShred`

- **Cause.** The application's redaction of plaintext copies failed; the shred stays pending for that callback.
- **Example.** A read model's delete statement fails.
- **Fix.** Fix the callback; it is retried from its own cursor.

### DuplicateCallback

*error* · origin: keyring/03 · raised by: `Keyring.onShred`

- **Cause.** A redaction callback with this name is already registered.
- **Example.** Two plugins register `customer-view` callbacks.
- **Fix.** Give each callback a unique name.

### SubjectFromEncryptedField

*defect* · origin: keyring/02 · raised by: `Keyring.fields` (construction)

- **Cause.** A `FieldSpec`'s subject function reads a path listed for encryption.
- **Example.** The subject is read from the `customerId` field that is also encrypted.
- **Fix.** Read the subject from an unencrypted field.

### KeyringConfigError

*error* · origin: keyring/01 (BEH-KR-008) · raised by: `Keyring.plugin` (build)

- **Cause.** The plugin was given neither `store.transaction` nor `noticeTransaction`, so it has no transaction in which to publish the local shred notice (`reason`); received notices are applied in their subscription's own transaction (BEH-KR-017, BEH-KR-020).
- **Example.** A deployment wires a `KeyStore` adapter without a transaction combinator and passes no `noticeTransaction`.
- **Fix.** Give the `KeyStore` a `transaction`, or pass `noticeTransaction` to `Keyring.plugin`.

### GxpLayerInvalid

*error* · origin: gxp/01 (BEH-GX-004) · raised by: `GxpLayer.make`; `approvalGate`, `hmacFingerprinter`, `trailGate`, `recordHighWater`

- **Cause.** The options are refused (`section`, and a `message` naming the section and member, never a value): a port value lacks a method; a blank `scope`; an invalid approval policy (BEH-GX-064); a `requireFingerprints` rule with `fingerprints` "not-used" or no eligibility entry; an invalid eligibility list; a high-water `schedule` outside 1 second to 1 hour; a `trailGate` refusing on nothing; `trail.sealing.gate` configured while `anchoring` is "unanchored" (BEH-GX-175); or, in section "gatePieces", a piece with a blank `name`, a `name` equal to another piece's or to "trail", "chain" or "approval", or a `timeout` that is not a finite duration (BEH-GX-178).
- **Example.** `GxpLayer.make({ scope: "", … })` fails with `GxpLayerInvalid { section: "scope", message }` (BEH-GX-004).
- **Fix.** Correct the section and member the message names; give a section that is not used as "not-used".

### GxpPlatformUnsupported

*error* · origin: gxp/01 (BEH-GX-002) · raised by: `GxpLayer.make`

- **Cause.** Neither WebCrypto nor `node:crypto` is available (`missing`: "sha256" or "hmac-sha256"); the companion never falls back to a weaker implementation.
- **Example.** Building `GxpLayer` on a runtime that offers neither WebCrypto nor `node:crypto`: `GxpPlatformUnsupported { missing: "sha256" }` (BEH-GX-002).
- **Fix.** Run on a runtime that provides WebCrypto or `node:crypto`.

### GxpCoreVersionUnsupported

*error* · origin: gxp/01 (BEH-GX-007) · raised by: `GxpLayer.make`

- **Cause.** The installed core's `Bridger.version` (`found`) lies outside the core range the companion supports (`supported`).
- **Example.** `GxpLayer.make` reads `Bridger.version` from `@bridger/core` and finds a version outside the companion's peer range: `GxpCoreVersionUnsupported { found, supported }`, `found` the installed version and `supported` the range of BEH-GX-001 (BEH-GX-007).
- **Fix.** Install a core version in the supported range, or a companion release that supports yours.

### CanonicalisationFailed

*error* · origin: gxp/01 (BEH-GX-002) · raised by: the companion's canonicalisation, outside the trail sink

- **Cause.** A value RFC 8785 cannot represent exactly — a non-finite number, a lone surrogate, `undefined` in an array, a `bigint`, a `Date` or a non-plain object — at `path`, which never contains the value. A trail record is never refused: the sink writes an escaped encoding and marks the entry.
- **Example.** Canonicalising, outside the trail sink, a value that holds a `bigint`: `CanonicalisationFailed { path }`, `path` naming the `bigint`'s position and never its value. The same value in a trail record is stored as the escaped encoding and marked (BEH-GX-002, BEH-GX-018).
- **Fix.** Convert the value to plain I-JSON (for example strings for dates and big integers).

### TrailWriteFailed

*port-error* · origin: gxp/02 (BEH-GX-009) · raised by: `TrailStore.append`

- **Cause.** The trail store adapter did not store the entry (`reason`: unavailable, too-large, rejected; "conflict" is withdrawn, a collision is stored); the trail sink answers core with `AuditWriteFailed`.
- **Example.** `TrailStore.append` of an entry whose `canonical` exceeds `manifest.maxEntryBytes`: `TrailWriteFailed { reason: "too-large" }`, nothing written; the sink answers core with `AuditWriteFailed` "record exceeds the trail store's entry size limit (<adapter>)" (BEH-GX-009, BEH-GX-019).
- **Fix.** Restore the store: core retries the same record in place until it is stored, and its audit-degraded latch makes a lasting failure visible (BEH-GX-019; core BEH-BR-205). A "too-large" record fails on every retry until the store accepts larger entries (`maxEntryBytes`, at least 65536).

### TrailReadFailed

*port-error* · origin: gxp/02 (BEH-GX-009) · raised by: `TrailStore.read`, `TrailStore.hosts`; `checkStoredTrail`, `checkHighWater`, `checkApprovals`, `linkApprovals`, `verifySeals`

- **Cause.** The trail store could not be read (`reason`: unavailable, rejected); a check fails rather than report the part it read.
- **Example.** `checkStoredTrail` reads a host's entries through `store.read`, and the store drops the connection after some pages: the stream fails with `TrailReadFailed { reason: "unavailable" }` and no report is produced for the part read (BEH-GX-014, BEH-GX-035).
- **Fix.** Restore read access to the store and run the check again.

### CheckCapacityExceeded

*error* · origin: gxp/05 (BEH-GX-037), gxp/18, gxp/21 · raised by: `checkStoredTrail`, `checkApprovals`, `linkApprovals`, `exportTrail`, `readArchive`, `verifySeals`

- **Cause.** A configured memory bound would be exceeded (`hostId`, `auditSeq`): open requests beyond `maxOpenRequests`, or entries beyond `maxEntries` (default 1,000,000); the check fails rather than drop data or report part of a range.
- **Example.** `checkStoredTrail` over a range that holds more open `requested` records than `maxOpenRequests` (default 100000): `CheckCapacityExceeded { hostId, auditSeq }` (BEH-GX-035).
- **Fix.** Raise the bound for this host, or, where the function takes a range, use a smaller one.

### AnchorWriteFailed

*port-error* · origin: gxp/06 (BEH-GX-041) · raised by: `AnchorStore.put`; `HighWaterRecorder.recordClose`

- **Cause.** The anchor store did not store a high-water mark (`reason`: unavailable, rejected); `recordHighWater` counts consecutive failures in its status.
- **Example.** `recordHighWater` finds that `auditPosition.lastWritten` moved and calls `AnchorStore.put`, which fails with `AnchorWriteFailed { reason: "unavailable" }`: the host is not affected, the failure is logged (at error level from the third in a row), `status.consecutiveFailures` grows, and the recorder tries again at the next tick with the position then current (BEH-GX-043).
- **Fix.** Restore the anchor store; until marks are written again, the entries no mark covers are reported as `unanchoredTail`.

### AnchorReadFailed

*port-error* · origin: gxp/06 (BEH-GX-045) · raised by: `AnchorStore.list`, `AnchorStore.latest`; `checkHighWater`, `verifySeals`

- **Cause.** The anchor store could not be read (`reason`: unavailable, rejected); the comparison of marks and entries is not reported as done.
- **Example.** `checkHighWater({ hostId })` when `AnchorStore.list` for the host fails: the check fails with `AnchorReadFailed { reason: "unavailable" }` and does not report the comparison as done (BEH-GX-045).
- **Fix.** Restore read access to the anchor store and run the check again.

### TicketWriteFailed

*port-error* · origin: gxp/09 (BEH-GX-068) · raised by: `TicketStore.append`; `issueTicket`, `revokeTicket`; the approval gate

- **Cause.** The ticket store did not store the event (`reason`: unavailable, rejected); the gate refuses with "ticket-store-unavailable" and does not retry, since the append may have taken effect.
- **Example.** The approval gate appends the `consumed` event for a binding, and `TicketStore.append` fails with `TicketWriteFailed { reason: "unavailable" }`: the gate refuses the request "ticket-store-unavailable" and does not retry the append (BEH-GX-093).
- **Fix.** Restore the ticket store. The append may have taken effect, so check whether the refused request's binding was consumed before submitting it again; a consumed binding stays consumed, and the change then needs a new ticket (BEH-GX-071, BEH-GX-093).

### TicketReadFailed

*port-error* · origin: gxp/09 (BEH-GX-068) · raised by: `TicketStore.ticket`, `TicketStore.events`; the approval gate, `checkApprovals`, `linkApprovals`, `listConsumptions`, `staleTickets`

- **Cause.** The ticket store could not be read (`reason`: unavailable, rejected); the gate refuses with "ticket-store-unavailable" and a check fails.
- **Example.** The approval gate reads the ticket a request cites with `TicketStore.ticket(ticketId)` while the ticket store is down (`TicketReadFailed { reason: "unavailable" }`): the request is refused "ticket-store-unavailable" (BEH-GX-091).
- **Fix.** Restore read access to the ticket store.

### TicketVersionConflict

*port-error* · origin: gxp/09 (BEH-GX-068) · raised by: `TicketStore.append`; `issueTicket`, `revokeTicket`

- **Cause.** A compare-and-set lost to a concurrent event on the same ticket (`ticketId`, `expectedVersion`); nothing was stored. The gate and `revokeTicket` re-read and retry at most three times.
- **Example.** The gates of two hosts sharing one ticket store consume bindings of the same ticket at once: both append `consumed` with the same `expectedVersion`, one is stored and the other fails with `TicketVersionConflict { ticketId, expectedVersion }`; that gate re-reads the ticket and repeats its checks on the new events (BEH-GX-068, BEH-GX-093).
- **Fix.** None for an occasional conflict: the gate and `revokeTicket` re-read and retry at most three times, and the gate's third conflict refuses "ticket-store-unavailable" (BEH-GX-070, BEH-GX-093). `issueTicket` does not retry; issue a new ticket.

### IssueRefused

*error* · origin: gxp/09 (BEH-GX-069) · raised by: `issueTicket`

- **Cause.** The policy does not allow the ticket: requests under different "ticket" rules or under an "exempt" rule, a window longer than the rule's `validity` or with `notAfter` not later than `notBefore`, or a request lacking what its rule binds (`reason`, `definition.digest`, a fingerprint per path); `message` names the rule `id` and the field only.
- **Example.** `issueTicket` for a `reconfigure` request under a rule with `requireFingerprints` whose proposed request carries no fingerprint for one of its paths: `IssueRefused`, `message` naming the rule `id` and the field only (BEH-GX-069).
- **Fix.** Supply what the rule requires, split the requests by rule, or shorten the window.

### RevokeRefused

*error* · origin: gxp/09 (BEH-GX-070) · raised by: `revokeTicket`

- **Cause.** The revocation is refused (`ticketId`, `reason`): a reserved actor ("reserved-actor"), a blank `reason` ("blank-reason"), an unknown ticket ("unknown-ticket"), or a ticket already `consumed`, `expired` or `revoked` ("not-open").
- **Example.** `revokeTicket({ ticketId, by, reason })` for a ticket whose bindings the gate has already consumed (state `consumed`): `RevokeRefused { ticketId, reason: "not-open" }`, nothing appended (BEH-GX-070).
- **Fix.** Revoke under an attributed actor with a reason; a ticket that is no longer open needs no revocation.

### SignatureDeclined

*port-error* · origin: gxp/10 (BEH-GX-077) · raised by: `SignatureCapture.capture`; `issueTicket`, `signEvidencePack`

- **Cause.** The signer refused to sign (`ticketId`, `meaning`); no signature is recorded and the ticket stays `issued`, unusable until it expires or is revoked.
- **Example.** During `issueTicket`, the signer refuses at the signature port: `SignatureDeclined { ticketId, meaning }`; `issueTicket` stops, the ticket stays `issued` and the signatures already recorded stay recorded (BEH-GX-069, BEH-GX-077).
- **Fix.** A decision, not a fault. The companion offers no way to resume signing that ticket; if the change is still wanted, it needs a new ticket (BEH-GX-069).

### SignatureCaptureFailed

*port-error* · origin: gxp/10 (BEH-GX-077, BEH-GX-078) · raised by: `SignatureCapture.capture`; `issueTicket`, `signEvidencePack`

- **Cause.** The capture failed (`ticketId`, `reason`: unavailable, malformed, timeout after `captureTimeout`, default 10 minutes); "malformed" also when the signer is the requester, an earlier signer of the ticket or a reserved actor. No signature is recorded; the ticket stays `issued` and cannot be signed later.
- **Example.** The requester of a ticket signs it: the companion refuses the `CapturedSignature` because its `signer.id` equals the requester's `id`, and the capture fails with `SignatureCaptureFailed { ticketId, reason: "malformed" }` (BEH-GX-078).
- **Fix.** Fix the signature port or have a different person sign, under a new ticket.

### GateAttachFailed

*error* · origin: gxp/12 (BEH-GX-089, BEH-GX-094) · raised by: `ApprovalGateLink.attach`

- **Cause.** The approval gate could not attach to the host (`reason`): "already-attached" to another `hostId`; "deadline-required" — the host's `timeouts.gate` is "forever" and no `deadline` was given; "deadline-too-long" — the deadline leaves less than 1 second of the gate's budget; "ticket-store-unavailable". Until attached, the gate refuses every request.
- **Example.** `ApprovalGateLink.attach(host)` on a host built with `timeouts: { gate: "forever" }` and an `approvalGate` with no `deadline`: `GateAttachFailed { reason: "deadline-required" }`; the gate stays unattached and refuses every request (BEH-GX-089, BEH-GX-094).
- **Fix.** Attach once per host; give a `deadline`, or a finite `timeouts.gate` that leaves room for it.

### FingerprintProposalFailed

*error* · origin: gxp/13 (BEH-GX-102) · raised by: `proposeFingerprints`

- **Cause.** The fingerprints the call will carry could not be computed (`reason`: decode-failed, path-not-found, value-outside-domain, key-unavailable, key-id-invalid); the message names no path, value or key id.
- **Example.** `proposeFingerprints` for a `reconfigure` (form "decoded") whose `paths` name a path with no value in the decoded value: `FingerprintProposalFailed { reason: "path-not-found" }`, its `message` a fixed template naming no path (BEH-GX-102).
- **Fix.** Pass the value and paths the call will carry; for "key-unavailable", restore the key provider.

### FingerprintKeyUnavailable

*port-error* · origin: gxp/14 (BEH-GX-105) · raised by: `FingerprintKeyProvider.current`, `FingerprintKeyProvider.byId`; `matchesFingerprint`

- **Cause.** The key provider failed (`keyId`, `reason`: unavailable, timeout, malformed — a key that is not HMAC-SHA-256 for "sign", or a missing or invalid key id); `message` is a fixed template. The fingerprinter answers core with `ConfigFingerprintFailed`.
- **Example.** `FingerprintKeyProvider.current` answers a `CryptoKey` whose algorithm is not HMAC with SHA-256: the companion treats it as `FingerprintKeyUnavailable { reason: "malformed" }`, and the fingerprinter answers core with `ConfigFingerprintFailed` (BEH-GX-105).
- **Fix.** Restore the key provider; hand out non-extractable HMAC-SHA-256 keys with valid key ids.

### FingerprintMalformed

*error* · origin: gxp/14 (BEH-GX-110) · raised by: `matchesFingerprint`

- **Cause.** The fingerprint string is not in the `fp1` format.
- **Example.** `matchesFingerprint` given a `fingerprint` that `parseFingerprint` cannot parse, such as one copied from a record with its key id cut off: `FingerprintMalformed` (BEH-GX-110).
- **Fix.** Pass the fingerprint exactly as the record's `configChange.fingerprints` carries it.

### FingerprintCompareRefused

*error* · origin: gxp/14 (BEH-GX-110) · raised by: `matchesFingerprint`

- **Cause.** The comparison is refused (`reason`): "path-not-eligible" — no eligibility entry admits the plugin, path and form in any realm; "value-outside-domain" — the candidate is outside the canonical domain (BEH-GX-100).
- **Example.** `matchesFingerprint({ pluginId, path, form, … })` for a path that no eligibility entry admits for that plugin and form in any realm: `FingerprintCompareRefused { reason: "path-not-eligible" }` (BEH-GX-110).
- **Fix.** Compare only eligible paths, with a candidate in the canonical domain.

### RunnerOutputUnreadable

*error* · origin: gxp/16 (BEH-GX-122) · raised by: `collectOqEvidence`

- **Cause.** A test-runner output file does not parse, is truncated, lacks its format's end marker, or holds two tests with the same identity (`path`, `reason`: unparseable, truncated, no-end-marker, duplicate-test); no report is produced from any file.
- **Example.** `collectOqEvidence` given a JUnit XML file without its closing `testsuites` element: `RunnerOutputUnreadable { path, reason: "no-end-marker" }`, and no report from the other files (BEH-GX-122).
- **Fix.** Collect complete runner output, each file with its format's end marker and no test identity twice, and collect again.

### EvidenceWriteFailed

*error* · origin: gxp/17 (BEH-GX-129) · raised by: `buildEvidencePack`, `assessDeviation`, `signEvidencePack`

- **Cause.** A file of the evidence pack could not be written (`path`, `reason`); `buildEvidencePack` leaves nothing under `outDir`.
- **Example.** `buildEvidencePack` cannot write one of the pack's files because the disk is full: `EvidenceWriteFailed { path, reason: "ENOSPC" }`, and nothing is left under `outDir` (BEH-GX-129).
- **Fix.** Fix the output location (space, permissions) and run again.

### EvidenceReadFailed

*error* · origin: gxp/17 (BEH-GX-135, BEH-GX-136) · raised by: `signEvidencePack`, `diffPacks`

- **Cause.** A pack could not be read ("unreadable"), or does not match its manifest ("manifest-mismatch") (`path`, `reason`).
- **Example.** `diffPacks(prev, next)` where a file of `next` was edited after the pack was built and no longer matches its manifest: `EvidenceReadFailed { path, reason: "manifest-mismatch" }` (BEH-GX-136).
- **Fix.** Rebuild the pack, or find out what changed its files.

### AssessmentRefused

*error* · origin: gxp/17 (BEH-GX-133) · raised by: `assessDeviation`

- **Cause.** The assessment is refused (`deviationId`, `reason`): an unknown deviation id ("unknown-deviation"), a reserved actor ("reserved-actor") or a blank assessment ("blank-assessment"); no file is changed.
- **Example.** `assessDeviation(packDir, { deviationId, by, assessment })` with a `deviationId` that is not in `deviations.json`: `AssessmentRefused { deviationId, reason: "unknown-deviation" }`, and no file is changed (BEH-GX-133).
- **Fix.** Use a deviation id from `deviations.json`, an attributed actor and a non-blank text.

### ExportFailed

*error* · origin: gxp/18 (BEH-GX-137, BEH-GX-139) · raised by: `exportTrail`

- **Cause.** The archive could not be written (`reason`): a store read failed ("read-failed"), audit-chain's `exportBundle` failed for a sealed export ("bundle-export-failed"), a file could not be written ("write-failed"), or an entry's canonical text holds a raw line feed (`reason` "entry-not-canonical", `auditSeq`); the archive is renamed into place only when complete.
- **Example.** `exportTrail` reads a stored entry whose `canonical` holds a raw line feed: `ExportFailed { reason: "entry-not-canonical", auditSeq, message }`, and the temporary archive is not renamed into place (BEH-GX-137, BEH-GX-139).
- **Fix.** Fix the store access and export again; investigate an entry that is not canonical.

### ArchiveUnreadable

*error* · origin: gxp/18 (BEH-GX-140) · raised by: `readArchive`

- **Cause.** The archive's manifest does not parse (`reason` "manifest-unparseable"), or its format is not "bridger-gx-archive/2" ("format-unsupported"); any other defect is reported as a finding, not raised.
- **Example.** `readArchive` on a directory whose `manifest.json` does not parse: `ArchiveUnreadable { reason: "manifest-unparseable" }` (BEH-GX-140).
- **Fix.** Check that the directory is an archive written by `exportTrail` and that its manifest is intact.

## Kit

### MissingProvision

*error* · origin: kit · raised by: `PluginTest.mount`

- **Cause.** The subject stayed `waiting`: `missingServiceIds` have no provision.
- **Example.** `PluginTest.mount(greeter)` with no `Logger` stub.
- **Fix.** Add a `PluginTest.stub` for each, or pass `allowWaiting`.

### StubNotImplemented

*defect* · origin: kit · raised by: a `PluginTest.partial` double

- **Cause.** The test reached a member the double does not implement.
- **Example.** `PluginTest.partial(Database, { query })`, and the subject calls `execute`.
- **Fix.** Implement the member in the partial, or use `PluginTest.stub`.

### CaseFailed

*error* · origin: kit · raised by: a conformance case

- **Cause.** One case's assertion failed.
- **Example.** Case `append-then-query` sees no entry after an append.
- **Fix.** Read the case id and message.

### ConformanceFailed

*error* · origin: kit · raised by: `Conformance.verify`

- **Cause.** At least one executed case failed (`failed` ids).
- **Example.** Two cases of suite 1.1.0 fail against a provider of 1.2.0.
- **Fix.** Fix the provider; the report is on the error.

### SuiteVersionMismatch

*error* · origin: kit · raised by: `Conformance.verify`

- **Cause.** No given suite matches the provided major, or the subject provides no version.
- **Example.** Passing only the 2.x suites to a provider of 1.4.0.
- **Fix.** Pass the suites of the provided major.

### DuplicateDependencyCopy

*error* · origin: kit · raised by: `bridger check`

- **Cause.** Two physical copies of `effect` or `@bridger/core` are reachable.
- **Example.** `effect` 4.0.0 hoisted and 4.0.1 nested under a contract package.
- **Fix.** Deduplicate dependencies (one version, hoisted).

### ContractBreakingChange

*error* · origin: kit · raised by: `bridger check`

- **Cause.** A change BEH-BR-230 forbids within a major.
- **Example.** Removing the field `locale` from `GreetRequest` and releasing 1.3.0.
- **Fix.** Release under a new major (new `ServiceId`) or revert the change.

### ContractVersionNotBumped

*error* · origin: kit · raised by: `bridger check`

- **Cause.** An additive change without a minor bump.
- **Example.** Adding a method and releasing the contract still as 1.2.0.
- **Fix.** Bump the minor version.

### SdkDecodeFailed

*error* · origin: kit · raised by: Promise SDK runtime

- **Cause.** A payload or a handler result does not match the contract schema (`side`).
- **Example.** A handler returns `{ txt: "hi" }` where the contract expects `{ text }`.
- **Fix.** Fix the caller's payload or the handler's result.

### SdkUndeclaredFailure

*error* · origin: kit · raised by: Promise SDK runtime

- **Cause.** A handler threw something other than a generated `ContractError`.
- **Example.** A handler throws `TypeError: cannot read properties of undefined`.
- **Fix.** Throw a declared error, or handle the exception; see `onUnexpected`.

### PublishFailed

*port-error* · origin: kit · raised by: `PublishTarget.upload`

- **Cause.** The registry adapter refused or failed.
- **Example.** The registry refuses an upload because the version already exists.
- **Fix.** Read the adapter's message; the package is unchanged.
### PlainCrossBoundaryKey

*error* · origin: kit · raised by: `bridger check`

- **Cause.** A manifest's `provides`, `requires` or `optional` names a plain key (no contract) not marked `internal: true` (`serviceId`, `path`).
- **Example.** A plugin provides `Logger` as a plain key and its manifest does not mark it internal.
- **Fix.** Use a contract key, or mark the key `internal: true` if it never crosses the package boundary.

### UndeclaredCallTimeUse

*error* · origin: kit · raised by: `bridger check` (BEH-KT-028)

- **Cause.** A function that `make` returns does `yield*` of a key the definition lists in neither `requires` nor `optional`; the compiler cannot see the closure's requirement (`pluginId`, `serviceId`).
- **Example.** `make` returns `{ send: () => Effect.gen(function* () { yield* Mail }) }` with `requires: []`.
- **Fix.** List it in `requires`, or in `optional` and reach it through `Plugin.Optional`.

## Adapters (outside this specification)

Tags of adapters documented in `docs/`, not in a companion tree; proposed, not specified.

### InvalidContribution

*error* · origin: @bridger/effect-ui (proposed; docs/EFFECT-UI-PLUGINS.md) · raised by: `Ui.slot`, `Ui.messages`, `Ui.theme`

- **Cause.** A contributed component's props Schema did not match the slot's, or a message catalog or theme token set did not decode (non-string values, malformed locale tag); nothing was registered.
- **Example.** `ui.messages({ id: "sales/fr", locale: "fr", messages: { "sales/orders": 3 } })`
- **Fix.** Match the slot's props Schema; contribute string values and a BCP 47 locale tag.

Missing a tag? The kit treats an uncatalogued tag as a failure of its own catalog test ([BEH-KT-051](../../references/kit/behaviors/07-error-catalog.md#beh-kt-051-the-catalog-is-checked-against-the-specifications)).

Change log: 2026-12-31 — `IncompatibleEvent`; `RuleMissing` of any `check`; `failure` of `DuplicatePlugin`; what a change breaks, in `NotActive` and `ReplaceRolledBack` (core CCR-BR-172; CCR-KT-049). 2026-12-31 — `NotActive` of `install` (core CCR-BR-171; CCR-KT-048). 2026-11-08, round 2 — entries for the core tags `PolicyMismatch`, `AccessRefused`, `DigestRefused`, `CallLogUnavailable`, `InvalidCallEntry`, `ApplyRolledBack`, `PartialApply`; the command, loader, audit-chain, remote, federation, event delivery, event-store, sequence and keyring tags of round 2; the React adapter's `InvalidContribution`; `CommandVetoed`, `ToolChanged`, `CommandRefused`, `SignatureRejected`, `Revoked` and `EntitlementConfigError` updated (CCR-BR-027).

Change log: 2026-11-08, round-2 agent review — entries `RevocationListMalformed`, `TaskStoreUnavailable`, `TaskLost`; `IdempotencyConflict` ("definition-differs", "mode-differs"), `CommandRefused` ("long-in-batch") and the taint-floor wording of `CommandRefused`/`CommandDeferred` (commands not declared `readOnly`) updated; `PackageRefused` (data-pack "rollback" and "equivocation"), `SignatureRejected` ("revocation-list" verified only by the revocation source), `Revoked` (statement-digest revocation) and `SeriesConfigInvalid` ("resume-and-continue", "resume-mismatch") updated (CCR-BR-029).

Change log: 2026-11-08, round-2 integration — entries `OutboxFrozen` and `IncarnationUnavailable`; `RebootstrapBlocked` gains "kept-needs-in-store" and "no-incarnation-source"; `RevocationListStale` raised on an `offer` answer `NotNewer`; a note on the federation status events `revocation-rejected`, `kill-held`, `rebootstrap-revision-mismatch` and remote `WireExit.InProgress` (CCR-BR-029).

Change log: 2026-11-09, audit — the loader's `ManifestMismatch` renamed `PackageManifestMismatch`; entries `NotFirstParty`, `GuestEntryInvalid` (CCR-KT-004), `DraftWithdrawalFailed` (CCR-AG-004) and `InvalidRealm` (core's CCR-BR-032, entry under CCR-KT-004); entries `CommitConflict` (CCR-DB-004), `SupersessionPending` (CCR-SQ-003) and `ShredUnattributed` (CCR-KR-003), `NotOwner` aligned and `CommandRefused` admission refusals and `receiptPartition` failures (CCR-CM-004), entries under CCR-KT-004; entries `SnapshotFailed`, `MalformedBatch`, `UnknownEnvelopeFormat`, `EvolveFailed`, `UpcasterRemoved` and `LedgerUnavailable`, missing before this audit (CCR-KT-004); `InvalidDefinition` raised by `enable` and as a phase "load" cause, entry `LocalContractRefused` and `CallbackDenied` reason "local-contract" (core CCR-BR-033, entries under CCR-KT-004).

Change log: 2026-11-10, audit round 2 — catalog completed (H11): entries for the 27 GxP companion tags, audit-chain `AnchorUnconfirmed`, mcp `PlanAffectsCaller`, agent `UnreachableViolation`, loader `SignatureInvalid` and `RevocationStoreFailed`, remote `GuestTransportError` and `DedupeUnavailable`, federation `ResolveFailed`, `DialFailed` and `ListenFailed`, and core's record-only handoff loss tags; `DependencyCycle`, `HostClosed`, `WouldDeadlock`, `NoImplementation`, `PlanStale`, `ApplyRolledBack`, `KeyedHashFailed`, `BundleExportFailed`, `EntitlementConfigError`, `RebootstrapBlocked`, `OutboxFrozen`, `IncarnationUnavailable`, `PayloadDecodeFailed`, `KeyShredded`, `KeyStoreUnavailable`, `SubjectInvalid` and `ShredUnattributed` updated (CCR-BR-034; kit entries under CCR-KT-005). Follow-up the same day: the Example lines of those 44 entries rewritten from placeholders into the calls and situations their defining behaviours describe, with the errors' declared fields; Fix lines aligned with the specification's stated remedy (the handoff loss tags — an import failure fails the activation rather than starting cold — `DialFailed`, `ListenFailed`, `ResolveFailed`, `SignatureInvalid`, `RevocationStoreFailed`, `UnreachableViolation`, `DedupeUnavailable`, `TrailWriteFailed`, `TicketWriteFailed`, `TicketVersionConflict`, `SignatureDeclined`, `FingerprintMalformed`, `RunnerOutputUnreadable`); GxP causes name the fields declared since; entry `WrappedKeyChanged`; `KeyShredded` and `KeyStoreUnavailable` raised by the `KeyStore` port; `GuestTransportError` cause names the fields remote declares (`reason` "accept-failed" or "no-dedupe", `message`; remote CCR-RM-005) (CCR-BR-034; kit entries under CCR-KT-005).

Change log: 2026-11-10, audit round 3 — no tag added or removed; entries aligned with the round's fixes: `UnknownRealm` raised by `wake`; `EntitlementUnavailable` raised by the application's `EntitlementAdapter`; `PayloadUnreadable` handled under `onUnreadable` and not expected after a shred (a shredded subject decodes as `Shredded`); `KeyStoreUnavailable` covers the `KeyWrapper` port and the halted shred-notice subscription; `WrappedKeyChanged` (`rewrap` lists once) and `ShredUnattributed` (parked by the refusal subscription only); `SessionNotFound` (BEH-AG-004), `ScriptMismatch` (`ReplayModel`), `UnsupportedDigestAlgorithm` (SHA-256 only); `CallbackDenied` reason "call-log-unavailable", for which the host service ran and its result was withheld (remote BEH-RM-046); `OutboxFrozen` raised by `DurableBus.fence(tx)` and while the raised incarnation is not yet recorded (durable-bus BEH-DB-048); `GxpLayerInvalid` section "gatePieces" (BEH-GX-178); `WouldDeadlock` for `shutdown` from a build, `load` or finalizer fiber, and its fix no longer advises forking, since a forked fiber carries the lease (BEH-BR-088); `ScriptMismatch` is recorded, never raised (CCR-KT-006).

Change log: 2026-11-10, audit round 4 — `KeyringConfigError` added; entries aligned with the round's fixes: `CleanupError`'s fix is `remove` (a plugin `failed` in cleanup accepts nothing else); `WouldDeadlock` names the plugin by `id` and `realm`; `FamilyEvictionError` carries the eviction's `outcome`, the `step` that stopped it and that step's `error`; `NotEntitled` covers mode "unknown" after `guard`'s `checkTimeout` and mode "unmetered" (no `EntitlementView` wired, where renewing does not help); `DraftWithdrawalFailed` concerns a task that ended with a pending draft; `NotEntitled` reads the mode from the `runtime` passed to `guard`; `OutboxFrozen` covers the scoped `fence` and paused subscriptions; `KeyringConfigError` added; `FamilyMemberUnavailable` and `HostClosed` are raised by `Realm.ephemeral` creation, a rejected reconcile entry failing it with `FamilyMemberUnavailable` "rejected" (CL4) (CCR-KT-007).

Change log: 2026-11-11, audit round 5 (SPEC-AUDIT-05) — `DeliveryImportRefused` added (federation build refusal of a delivery import); `OutboxFrozen`: a `fence` admission is bound to its write transaction and ended by the adapter at commit or rollback, not by a `Scope` (H2, B1), and subscriptions stay paused while `origin-unrecorded` holds (B2); `StoreUnavailable` raised by `EventStoreAdapter.transaction`, not `transact`, and `KeyringConfigError`'s cause is the missing transaction for the local shred notice (PL14); `NotEntitled` names the plugin by `pluginId` and `realm` (PL15); `RebootstrapBlocked` and `RebootstrapFailed` restated by attempt and step, with "delivery-import-dependents" and the `deliveryImports` warning (H4, H6, F2, PL9) (CCR-DB-008, CCR-ES-007, CCR-KR-007, CCR-EN-008, CCR-FD-008; kit entries under CCR-KT-008); `LoopStopped` added: the task outcome when the loop that registered a task stops (H3, A1); `PlanAffectsCaller` names each plugin by the record `{ id, realm }` (PL2) (CCR-AG-008, CCR-MC-007; kit entries under CCR-KT-008). Core: `DrainTimeout` carries `realm` beside `id` (absent for a `Generation`) and `target` as `{ id, realm }`, `CleanupError` carries `realm`, `DuplicateProvider` carries `providerRealm`, and `DependencyCycle.path` lists `{ id, realm }` records (C2); `InvalidRealm` is also raised by `Realm.ephemeral` itself, before any host call, for a segment or owner actor `Actor.narrow` refuses (C7); `HookRegistrationRefused` lists every cause of 31 — Hook Points: empty `codes`, a disallowed `onError`, an undecodable or unexpected `target` (CL17); `NoImplementation` already named the chosen id leaving the view (CL18, ADR-BR-008 aligned) (CCR-BR-037).

Change log: 2026-11-11, audit round 6 (SPEC-AUDIT-06) — `WouldDeadlock` raised by `ChildHandle.unmount`, never by a sub-scope finalizer (core H1, H2, C1, C3, CCR-BR-038); `LoopStopped`: a subagent's draft pending on its parent ends "handed-to-parent" and calls nothing (agent PL22, CCR-AG-009).

Change log: 2026-11-11, audit round 6 (SPEC-AUDIT-06) — `IncompatibleContract`: raised also by `ContributionRegistry.add` of a contract registry, and both sides named by id and realm (core CL8, CCR-BR-038).

Change log: 2026-11-11, audit round 6 (SPEC-AUDIT-06) — `RevocationSourceMissing` added, replacing the federation build's `InvalidDefinition` (PL12); `DeliveryImportRefused` keeps only "not-an-import-id", dependents of a delivery import being dropped in the projection or blocking step 1 (H8); `RebootstrapBlocked` is also raised by the federation plugin itself, with `pending` 0, for "no-outbox-port" and "delivery-import-dependents" (PL11, H7) (CCR-FD-009).

Change log: 2026-11-11, audit round 6 (SPEC-AUDIT-06) — `KeyedHashFailed`: the audit sink maps it to `AuditWriteFailed` before the inner store is called (G5, audit-chain CCR-AC-008).

Change log: 2026-11-11, audit round 7 (SPEC-AUDIT-07) — `TaskNotResumable`: also raised when the `AgentLoop` provider that received the resume did not register the task; no snapshot field names the owning loop (PL2); `SubagentFailed`: "parent-ended" for the scope close's cancel, "cancelled" for any other (A1) (agent CCR-AG-010).

Change log: 2026-11-11, audit round 7 (SPEC-AUDIT-07) — `ChildNotAllowed`: the refused-digest cause and the `{ id, realm }` fields `parentId` and `childId` (PL4); `Conflict`: a join with a different `cold`; `PlanStale`: `cold` among the compared options (C7, C8) (CCR-BR-039).

Change log: 2026-11-11, audit round 7 (SPEC-AUDIT-07) — `SignaturePolicyMissing` added, replacing the federation build's `InvalidDefinition` "no-signature-policy" (PL16) (CCR-FD-010).

Change log: 2026-11-11, audit round 7 (SPEC-AUDIT-07 residual) — `SnapshotFailed`, `RebootstrapBlocked` and `OutboxFrozen`: a failed store-swap `apply` holds `apply-pending` (writes refused, readers paused) until the bus's retry commits, and `settle` fails "store-swap-pending" meanwhile and while the raised incarnation is unrecorded (SPEC-AUDIT-07 residual) (CCR-DB-010); `OutboxFrozen`: also raised by `Keyring.key`, `encrypt`, `rotate` and `rewrap` under a caller's transaction on an outbox-sharing `KeyStore` (CCR-KR-009).

Change log: 2026-11-11, audit round 8 (SPEC-AUDIT-08) — core: `WouldDeadlock` from `ChildHandle.unmount` also when the caller carries a plugin of the child's removal set in `CurrentTransition` (CL5); `CleanupError` raised by `ChildHandle.unmount` when the child's cleanup fails (C3); `HostClosed` from `unmount` only once the host has closed (CL11) (CCR-BR-040).

Change log: 2026-11-11, audit round 8 (SPEC-AUDIT-08) — `UnknownKillSwitchRun` added: `KillSwitch.release` of a run id this start never issued, run ids being unique across restarts (L4) (CCR-LD-011).

Change log: 2026-11-11, audit round 8 (SPEC-AUDIT-08) — `ResolveFailed`: `PluginResolver` is the application's port, "the loader companion's cache" dropped, `reason` "revocation-stale" listed pending and retried (F2, H2); `RebootstrapBlocked`: on "store-swap-pending" the bus retries the `apply` and the record on its own and step 1 succeeds once the hold lifts (F3, H4) (CCR-FD-011).

Change log: 2026-11-11, audit round 8 (SPEC-AUDIT-08) — `PlanAffectsCaller`: the parent of a call-path plugin, transitively, and a subagent's ancestor loops listed under "@bridger/agent/spawned-by" (PL1, A1) (mcp CCR-MC-009); `SubagentFailed`: reason "needs-input" and the `error` of "failed" (A3) (agent CCR-AG-011).

Change log: 2026-11-11, audit round 8 (SPEC-AUDIT-08) — `OutboxFrozen`: `publish` checks the freeze and the holds itself before `fence`, so it is refused inside a transaction admitted before the freeze and inside a store-swap `apply` transaction (B1); while the raised incarnation is unrecorded the bus retries `recordIncarnation` under bounded backoff, and the fix restores the store so that retry commits (H4); `onEnd` functions are given the outcome (PL20); `PayloadEncodeFailed`: no outbox row or event is written, a key the keyring's codec created is the keyring's write, and the keyring codec's `OutboxFrozen` cause is named (PL20) (CCR-DB-011).

Change log: 2026-11-11, audit round 9 (SPEC-AUDIT-09) — `UnknownKillSwitchRun`: run ids are "<startId>-<n>", `startId` drawn from `IdGenerator.next` once per start, never from `Clock` (L2) (CCR-LD-012).

Change log: 2026-11-11, audit round 9 (SPEC-AUDIT-09) — `ResolveFailed`: a dropped entry the scope already owns, "revocation-stale" included, keeps its last resolved definition (F2) (federation CCR-FD-012).

Change log: 2026-11-11, audit round 9 (SPEC-AUDIT-09) — `StoreUnavailable`: `message` "store-swap" for an event-store `read` or `readAll` refused by a whole-store install or its holds (a page in flight interrupted when the freeze's second step began, or a fence refused inside a store transaction), retried once `DurableBus.whenReadable` completes (H5, H6) (event-store CCR-ES-011). Second pass (cleanest design): "store-swap" withdrawn from `StoreUnavailable`; entry `StoreSwapInProgress` added ("page-interrupted" from `read` and `readAll`, "fence-refused" from `readIn`); `OutboxFrozen` names `DurableBus.fenceRead(tx)`; `SnapshotFailed`: a failed "codec" `apply` defers every "data" one; `OutboxFrozen`, `PayloadEncodeFailed`, `KeyShredded`, `KeyStoreUnavailable`, `SubjectInvalid` and `ShredUnattributed`: the keyring's joining forms `keyIn`, `encryptIn`, `rotateIn`, `rewrapIn` and `shredIn` take the caller's transaction as an argument and alone return `OutboxFrozen`, and the codec's `encode` is passed its transaction (event-store CCR-ES-011, durable-bus CCR-DB-012, keyring CCR-KR-011). Third pass: `StoreSwapInProgress` — a `read` or `readAll` from a running store-swap step dies at once naming the participant and the step (durable-bus CCR-DB-012, event-store CCR-ES-011).

Change log: 2026-11-11, audit round 9 (SPEC-AUDIT-09) — `ReplayDiverged`: raised for a reserved spawn call during replay, which runs no subagent and is answered with the outcome recorded for its `callId` (H3); `CommandRefused`: the tag of the `Failed` outcome an agent loop gives a reserved spawn call in a tainted session, "tainted-session" (A1) (agent CCR-AG-012). Second pass (cleanest design): `ToolRefused` added, the agent's own refusal of the spawn call ("tainted-session", "input-invalid"); the agent clause of `CommandRefused` withdrawn; `ReplayDiverged` compares the loop's `ToolRefused` with the recorded outcome (A1) (agent CCR-AG-012).

Change log: 2026-11-11, audit round 9 (SPEC-AUDIT-09) — core: `CleanupError`: a child whose cleanup fails outside shutdown is unregistered at once, the leak logged as acknowledged by the system, and a later mount succeeds; "a later mount fails with `DuplicatePlugin`" removed, so `DuplicatePlugin` stays raised by `install` only (R1, C4, C5, PL7); second pass (cleanest design): `CleanupError` cites the one system acknowledgement of core BEH-BR-047 — its `leak-acknowledged` record by `Actor.system` — which a prune with `pruneAcknowledgeLeaks` also makes, its entry in `rejected` (C11) (CCR-BR-041).

Change log: 2026-12-29 — `GenerationDrainTimeout` added; `DrainTimeout` says what became of the stop; `Conflict`, `ServiceUnavailable`, `LeaseRevoked`, `LeaseTimeout`, `KeyMismatch`, `CleanupError` and the examples follow `packages/core` (core CCR-BR-109, 107, 110, 113; CCR-KT-027).
