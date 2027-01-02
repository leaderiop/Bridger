# ADR-BR-008: Schema.TaggedError taxonomy carrying identifiers only

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-ADR-008                                              |
> | Revision       | 0.55                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Proposed                                                     |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Architecture Decision Record                                 |
> | Change History | 0.55 (2027-01-01): `FamilyMemberUnavailable.why` and the typed `error` of `FamilyEvictionError` (CCR-BR-218)<br>0.54 (2026-12-31): `IncompatibleEvent`; fields and messages of `DuplicatePlugin`, `ReplaceRolledBack` and `RuleMissing` (CCR-BR-172)<br>0.53 (2026-12-31): `NotActive` of `install` (CCR-BR-171)<br>0.52 (2026-12-31): `RealmRetiring`, `RemovalHeldBack`; `waited` of `NotActive`; `holders` of `DrainTimeout` (CCR-BR-170)<br>0.51 (2026-12-30): `ListNotApplied` for `EntriesRejected` (CCR-BR-168)<br>0.50 (2026-12-31): `RealmMismatch` for `DuplicateRealm`; `RemoveAllFailed` is gone; `RealmInUse` has reasons (CCR-BR-167)<br>0.49 (2026-12-30): `Conflict` says what to do (CCR-BR-162)<br>0.48 (2026-12-30): `awaitSettled` is gone (CCR-BR-161)<br>0.47 (2026-12-30): `ServiceUnavailable` names the realm; `ContributionUnavailable` what was chosen (CCR-BR-160)<br>0.46 (2026-12-30): `NotOwned`; `timedOut` of `NotActive` (CCR-BR-159)<br>0.45 (2026-12-30): `ReplaceError` is gone; groups of errors (CCR-BR-158)<br>0.44 (2026-12-30): `RemoveAllFailed` and `ServiceEnded`; `IdleTimeout` is gone (CCR-BR-157)<br>0.43 (2026-12-30): `ConfigInvalid.reason`; a service of another version (CCR-BR-156)<br>0.42 (2026-12-30): what a broker does with `ContributionUnavailable` (CCR-BR-155)<br>0.41 (2026-12-30): `DefinitionError` in place of `InstallError` (CCR-BR-154)<br>0.40 (2026-12-30): `EntriesRejected` (CCR-BR-149)<br>0.39 (2026-12-30): decisions with `Proposals.decide` in place of hook points (CCR-BR-148)<br>0.38 (2026-12-30): `PluginRemoved` and `WaitTimeout` go (CCR-BR-146)<br>0.37 (2026-12-30): `ConfigInvalid` from `install` (CCR-BR-144)<br>0.36 (2026-12-29): `interceptions`, `mandatoryInterceptions`, `interceptionCatalog`, `mandatoryInterceptionIds` (CCR-BR-136)<br>0.35 (2026-12-29): `DuplicateContribution.owner` (CCR-BR-134)<br>0.34 (2026-12-29): `RuleMissing` (CCR-BR-129)<br>0.33 (2026-12-29): `NotActive` (CCR-BR-128)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-adr-008) |

---

## Context

Bridger's errors cross several boundaries. Callers narrow them with `Effect.catchTag`. Adapters render them. An audit record carries `error: { _tag, message }` (and who refused, for an `OperationRejected`), and a sink may persist it and re-read it in another process. An error that crosses those boundaries must be encodable, and it must not carry anything that should not leave the core: configuration values (which may be secrets), `Context` keys, fibers or raw `Cause`s.

A second distinction matters as much as the encoding: which outcomes are errors at all. A plugin whose build fails is a plugin in state `failed`, whoever caused it; only so are failures that happen later, with no caller, not lost. A call that waited for that build tells of it as well, with one error, `NotActive`, and changes nothing about the state (CCR-BR-171).

## Decision

Every named error is a `Schema.TaggedError` (the v4 constructor name, as SPEC.md writes it, is in the API smoke test of [ADR-BR-001](../decisions/001-effect-v4-as-effect-system.md)). Errors carry identifiers and messages only, and every one of them has a message for people (below). The table lists every error core defines: the rows from `IncompatibleContract` on were added by later decisions, and the rows whose "Raised by" begins "dies" are defects, never members of an error union. The [overview](../overview.md#errors) lists the same errors by group, and the full union of each host member is in its behaviour file:

| Error | Fields | Raised by |
| --- | --- | --- |
| `DuplicatePlugin` | `id`, `realm`, `failure?` (of the plugin that is there; CCR-BR-172) | `install` of a known ID in the realm |
| `DuplicateProvider` | `serviceId`, `provider` (its `{ id, realm }`, or `"base"`; CCR-BR-047) | `install`, `replace`, `enable` |
| `DependencyCycle` | `path` (plugins, each `{ id, realm }`; CCR-BR-037) | `install`, `replace`, `enable`; child install (`Plugin.Runtime.mount`, `path` beginning with the child) |
| `InvalidDefinition` | `id`, `reason` | `install`, `replace`, `enable` (BEH-BR-062); the cause of a lazy plugin's `load` failing with phase "load" when the loaded definition breaks a definition rule (BEH-BR-246) |
| `UnknownRealm` | `id` | `Host.realms.get` of an undefined realm; `Plugin.Runtime.mount` into one; `install`, `reconcile`, `awaitSettled`, `requireActive`, `use`, `useAll`, `lease` of a `RealmHandle` whose realm was retired (CCR-BR-086, CCR-BR-112) |
| `UnknownPlugin` | `id`, `realm` | every operation on an unknown ref |
| `Conflict` | `id`, `realm`, `pending` (what stands in the way: the operation in flight, or "disabled", "cleanup-failure", "dependency-loss", "runtime-failure", "not-parked", "provider-stopping", "not-cleanup-failed" or "activation-over"), `reason?` ("cold-mismatch" on a join with a different `cold`, BEH-BR-072; CCR-BR-041) | illegal pairs ([ADR-BR-013](../decisions/013-total-operation-legality.md)); child install (`Plugin.Runtime.mount`) once the parent's stop has begun |
| `Superseded` | `id`, `realm` | an earlier caller overtaken by a later operation |
| `HostClosed` | — | every operation once shutdown begins, child install (`Plugin.Runtime.mount`) and `Realm.ephemeral` (BEH-BR-336) included; `ChildHandle.unmount` only once the host has closed, an unmount during shutdown waiting under shutdown's limits ([14 — Children and groups](../behaviors/14-children-and-groups.md), BEH-BR-126; CCR-BR-040) |
| `ConfigInvalid` | `id`, `realm`, `reason` | `install`; `reconfigure`; `replace`; a mount; activation failure cause |
| `CleanupError` | `id`, `realm` (CCR-BR-037), `message` (that of the first cause), `causes` | `remove`, `replace`, `restart`, `disable`, `reconfigure`, `retryCleanup`; `ChildHandle.unmount`, when the child's cleanup fails ([14 — Children and groups](../behaviors/14-children-and-groups.md), BEH-BR-121, BEH-BR-126; CCR-BR-040) |
| `DrainTimeout` | `id`, `realm` (the plugin whose leases did not drain, or whose running transition step the call was waiting for), `leases`, `holders` (who has them; CCR-BR-170), `target?` (the plugin the call named, as `{ id, realm }`, present only when it is another one), `stop` (what became of the stop: `{ state: "undone" }`, or `{ state: "parked", because }` with "asked", "provider-stopping", "remove" or "still-in-use"; CCR-BR-109, CCR-BR-170) | `remove`, `replace`, `restart`, `disable`, `reconfigure` |
| `GenerationDrainTimeout` | `name`, `leases` | `Generation.drain`, and `awaitDrained` of a held value (CCR-BR-116) |
| `SettleTimeout` | `ids` (the plugins not settled at the limit) | `awaitIdle` ([05 — Activation](../behaviors/05-activation.md), BEH-BR-040) |
| `ReplaceRolledBack` | `id`, `realm` (CCR-BR-052), `failure` (of the new definition, or `{ state: "active", broke }` when it broke others; CCR-BR-172), `rollback` (`restored`, or `failed` with a `message`; CCR-BR-081) | `replace` with `rollback`: the new build failed and the way back was tried ([07 — Replacement and reactivation](../behaviors/07-replacement-and-reactivation.md), BEH-BR-049) |
| `WouldDeadlock` | `id`, `realm` (the refused plugin's identity; CCR-BR-036) | re-entrant waits ([ADR-BR-016](../decisions/016-reentrancy-detection.md)): `remove`, `replace`, `restart`, `disable`, `reconfigure`; `replace` with `rollback` from any build or finalizer, as it waits for the new build; `retry`, `enable` and `retryCleanup`, which can wait for a running system stop ([08 — Operation legality](../behaviors/08-operation-legality.md), BEH-BR-073); `awaitIdle` and `awaitSettled`; `requireActive` of a plugin that waits for the caller (CCR-BR-101); `shutdown` from a build, `load` or finalizer fiber, before its `requested` record ([12 — Shutdown and hosting](../behaviors/12-shutdown-and-hosting.md), BEH-BR-105); `ChildHandle.unmount`, at the call and writing no record, whenever the caller holds a lease in the child's removal set — the child or a plugin its removal stops first — or carries a plugin of that set in `CurrentTransition` ([14 — Children and groups](../behaviors/14-children-and-groups.md), BEH-BR-126; CCR-BR-038, CCR-BR-039, CCR-BR-040). A sub-scope finalizer never raises it (BEH-BR-121) |
| `ServiceEnded` (defect) | `serviceId`, `provider` | a call of a service that was kept after its plugin stopped (BEH-BR-081; CCR-BR-157) |
| `ServiceUnavailable` | `serviceId`, `realm?` (that of the call, unless it is "default"; CCR-BR-160), `provider?` (the plugin that would provide it, an `InactivePlugin`: `{ id, realm, state }`, with `failure` or `waitsFor`; CCR-BR-127; or, when it is there in a version that the key does not accept, `{ state: "other-version", of, required, provided? }`; CCR-BR-156; absent when none is installed, and when the host closes) | `use`, `useAll`, `lease` |
| `LeaseRevoked` | `of` (`{ kind, id }`: what the lease was on, `kind` being "service", "contribution", "generation", "listener" or "plugin"; CCR-BR-116) | a call that uses a service, a contribution or a `Generation`, whose lease was taken back |
| `LeaseTimeout` | `of?` (`{ kind, id }` of what the call asked for first; absent when it asked for no service, or for all contributions), `timeout` (in milliseconds) | per-call timeout |
| `KeyMismatch` | `serviceId` | `use`, `useAll`, `lease`, `OptionalService.use`; activation failure cause, for a required service or an interception of one (CCR-BR-113; [ADR-BR-011](../decisions/011-serviceid-is-key-identity.md)) |
| `AdmissionClosed` | `name` | `Generation.acquire`, `Generation.use` |
| `RuleMissing` | `event`, `plugins` (each an `InactivePlugin`, or `{ id, realm, state: "uninstalled" | "active" }`, CCR-BR-129; or "other-version" with `listensFor` and `dispatched`, CCR-BR-172) | `check` of an event ([16 — Event Bus](../behaviors/16-event-bus.md), BEH-BR-142) |
| `NotOwned` | `id`, `realm`, `list` (its name), `owner` (CCR-BR-159) | `reconcile`, per entry in `ReconcileReport.rejected`; in `failed` of `ApplyRolledBack` |
| `RealmRetiring` | `id` (of the realm) | `install`, `reconcile`, `realms.open`, and the mount of a child from another realm, once `retire` has begun ([33 — Realm families](../behaviors/33-realm-families.md), BEH-BR-335; CCR-BR-170) |
| `RemovalHeldBack` | `id`, `realm`, `because` (`{ is: "refused" | "still there", plugin }`) | `reconcile`, per entry in `ReconcileReport.rejected` ([18 — Reconciliation and Confluence](../behaviors/18-reconciliation-and-confluence.md), BEH-BR-156; CCR-BR-170) |
| `NotActive` | `waited` ("settled", "timeout" or "deadlock"; CCR-BR-170), `plugins` (each an `InactivePlugin`, or `{ id, realm, state: "uninstalled" }`; CCR-BR-128) | `requireActive` of the host and of a handle (CCR-BR-146); `replace`, `restart`, `reconfigure`, `enable` and `retry` (CCR-BR-170); `install` (CCR-BR-171); in `failed` of `ApplyRolledBack` and `PartialApply` ([05 — Activation](../behaviors/05-activation.md), BEH-BR-040) |
| `ListNotApplied` | `list`, `realm`, `report`, `inactive` (as `plugins` of `NotActive`), `waited` | `reconcile` with "fail" ([18 — Reconciliation and Confluence](../behaviors/18-reconciliation-and-confluence.md), BEH-BR-157; CCR-BR-168) |
| `ActivationFailed` | `id`, `realm`, `failure` (the plugin's; CCR-BR-081) | in `failed` of `ApplyRolledBack` and `PartialApply`; in the record of a start that failed |
| `RealmMismatch` | `id`, `differs` (the options) | `realms.open` of a realm that is there with other options (CCR-BR-167) |
| `InvalidRealm` | `id`, `reason` (names the host-owned `ServiceId` the realm would isolate, or the segment or owner-actor rule an ephemeral realm breaks) | `defineRealm`, and through it `Realm.ephemeral` ([17 — Realms and interception](../behaviors/17-realms-and-interception.md), BEH-BR-145); `Realm.ephemeral` itself, before any host call, for a segment or owner actor `Actor.narrow` would refuse ([33 — Realm families](../behaviors/33-realm-families.md), BEH-BR-336) |
| `DuplicateContribution` | `id`, `owner?` | `ContributionRegistry.add` |
| `ContributionUnavailable` | `id`, `chosen?` (of a `Broker`; CCR-BR-160) | `ContributionRegistry.use` and `acquire`; given to `unavailable` of a `Broker` |
| `Unattributed` | `operation` | every mutating operation, including `shutdown` and `reconcile` ([ADR-BR-029](../decisions/029-attributable-mutations.md)) |
| `ReasonRequired` | `operation` | every mutating operation listed in `attribution.requireReason`, including `shutdown` and `reconcile`; `acknowledgeAuditDegraded` always |
| `AuditUnavailable` | `operation`, `message` | every mutating operation except `shutdown` ([ADR-BR-031](../decisions/031-audit-failure-policy.md)) |
| `AuditWriteFailed` | `message` | `AuditSink.record` (the port's own error) |
| `GateRefused` | `reason` | `OperationGate.authorize` (the port's own error; CCR-BR-081) |
| `OperationRejected` | `operation`, `target` (`{ id, realm }`, as in `OperationRequest`), `refusal` (who refused, and why; CCR-BR-081) | every mutating operation except `shutdown` and `reconcile`; for `reconcile`, per entry in `ReconcileReport.rejected` ([ADR-BR-032](../decisions/032-operation-gate.md)) |
| `ConfigFingerprintUnavailable` | `operation`, `message` (written by core: `"configuration fingerprints unavailable: <why>"`, never the port's text) | `install` with `config`, `replace` and `reconfigure` with a value, when a wired `ConfigFingerprinter` fails, dies, exceeds `fingerprintTimeout` or answers malformed (step 4a of BEH-BR-188); for `reconcile`, per entry in `ReconcileReport.rejected` ([ADR-BR-039](../decisions/039-config-fingerprint-port.md)) |
| `ConfigFingerprintFailed` | `message` | `ConfigFingerprinter.forChange` and what it gives (the port's own error) |
| `IncompatibleContract` | `serviceId`, `dependent` (a `PluginId`, or `{ registry }`), `provider` (a `PluginId`, "base" or "application"), `required`, `provided?`, `missingMethods`, `mismatchedMethods` | `install`, `replace`, `enable` ([26 — Versioned contracts](../behaviors/26-versioned-contracts.md), BEH-BR-228; [ADR-BR-040](../decisions/040-versioned-contracts-in-core.md)); `ContributionRegistry.add` on a registry that declares a contract, with `dependent` `{ registry }` (BEH-BR-233; [ADR-BR-052](../decisions/052-typed-registries.md)) |
| `ProposalsFailed` | `registry`, `method`, `failures` (each `id`, `reason`, `tag?`; never a message or a value) | `Proposals.collect` when a participant gave no usable proposal or a required one is absent ([26 — Versioned contracts](../behaviors/26-versioned-contracts.md), BEH-BR-236; [ADR-BR-055](./055-proposal-contracts.md)) |
| `IncompatibleEngine` | `id`, `engine`, `range`, `actual` | `install`, `replace`, `enable` of a definition whose manifest's `engines["@bridger/core"]` range excludes `Bridger.version` ([27 — Manifest and lazy activation](../behaviors/27-manifest-and-lazy-activation.md), BEH-BR-242; [ADR-BR-041](../decisions/041-manifest-as-data.md)) |
| `LoadFailed` | `id`, `message` (written by core from the cause's kind) | activation failure cause, phase "load", when a lazy plugin's `load` fails, dies or exceeds `buildTimeout` (BEH-BR-246; [ADR-BR-042](../decisions/042-lazy-activation.md)) |
| `ManifestMismatch` | `id`, `field` (the first field that differs) | activation failure cause, phase "load", when the loaded definition does not match its manifest (BEH-BR-246) |
| `NoPluginPrincipal` | — | `CurrentPlugin.require` outside plugin code ([28 — Plugin principal and mandatory policy](../behaviors/28-plugin-principal-and-mandatory-policy.md), BEH-BR-257; [ADR-BR-043](../decisions/043-plugin-principal-and-mandatory-policy.md)) |
| `ChildNotAllowed` | `parentId` (the parent's `{ id, realm }`), `childId` (the `{ id, realm }` the child would have had: the prefixed id and its realm; CCR-BR-038), `reason` | child install (`Plugin.Runtime.mount`) under `allowChildren: false` (BEH-BR-263), on a wired `AccessPolicy`'s denial (BEH-BR-264) or on a refused digest (BEH-BR-267; [ADR-BR-053](../decisions/053-refusal-list.md)) |
| `AccessRefused` | `kind`, `subject`, `reason` | a companion's own API, on a denial by `AccessPolicy.ask` (BEH-BR-269); core itself never raises it |
| `ResolutionRefused` | `serviceId`, `consumer`, `reason` | `use`, `useAll`, `lease` when a wired `CapabilityPolicy` refuses ([29 — Capability grants and call log](../behaviors/29-capability-grants-and-call-log.md), BEH-BR-273, BEH-BR-274; [ADR-BR-044](../decisions/044-capability-policy-and-call-log-ports.md)); `CapabilityPolicy.resolve` (the port's own error) |
| `CallLogUnavailable` | `serviceId`, `member?`, `why` | `Host.audit.offerCallEntry` (BEH-BR-280); dies inside a recorded service call under the "refuse" failure policy (BEH-BR-279) |
| `InvalidCallEntry` | `message` | `Host.audit.offerCallEntry` with a malformed entry (BEH-BR-280) |
| `NoImplementation` | `registry` | `Selector.use` when no chosen id is in the registry's view, or when the chosen id leaves the view before its hold is taken (BEH-BR-307) |
| `PlanStale` | `mismatches` (each `id?`, `realm?`, `reason`) | `reconcile` with `expect` ([32 — Generic gate and plan](../behaviors/32-generic-gate-and-plan.md), BEH-BR-319; [ADR-BR-047](../decisions/047-generic-gate-and-plan.md)) |
| `PolicyMismatch` | `id`, `realm`, `fields` (`mandatoryInterceptionIds`, `allowChildren`) | `reconcile`, per entry in `ReconcileReport.rejected`, when an installed entry's policy fields differ ([18 — Reconciliation and confluence](../behaviors/18-reconciliation-and-confluence.md), BEH-BR-153, BEH-BR-154) |
| `ApplyRolledBack` | `failed`, `undone` | `reconcile` with `onFailure: "undo"` that undid every action it applied (BEH-BR-322, BEH-BR-324; [ADR-BR-051](../decisions/051-atomic-bundle-apply.md)) |
| `PartialApply` | `failed`, `undone`, `notUndone` | `reconcile` with `onFailure: "undo"` whose undo did not complete (BEH-BR-324) |
| `ChangedSinceApply` | `id`, `realm` | never a call's error: the `reason` in `PartialApply.notUndone` of a change that was not undone, since another call had changed the plugin (BEH-BR-323; CCR-BR-122) |
| `RealmInUse` | `id`, `plugins` (each `id`, `reason?`; CCR-BR-167) | `retire` of a realm in which a plugin is still installed ([33 — Realm families](../behaviors/33-realm-families.md), BEH-BR-335; [ADR-BR-048](../decisions/048-realm-families-and-retirement.md)) |
| `FamilyMemberUnavailable` | `family`, `key`, `why` (the `reason`, and the typed `error` that belongs to it; CCR-BR-218) | `RealmFamily.use` (BEH-BR-329); `Realm.ephemeral` with `family` "ephemeral" and `key` the segment (BEH-BR-336) |
| `FamilyEvictionError` | `family`, `key`, and the typed `error` of the step that stopped the eviction: a `ListNotApplied` with what was not removed, `RealmInUse`, or what `reconcile` or `retire` itself failed with (CCR-BR-218) | `RealmFamily.evict` (BEH-BR-333), `RealmFamily.reset` (BEH-BR-334) |
| `HandoffError` | `message` | a definition's handoff `export`, `import` and upgrade functions (their own error; [34 — State handoff](../behaviors/34-state-handoff.md), BEH-BR-345; [ADR-BR-049](../decisions/049-state-handoff-on-replace.md)); never a call error: a lost handoff is recorded under a record-only tag (BEH-BR-350) |
| `PrincipalForged` | `id` | dies: any read of a principal value the host did not mint (BEH-BR-257) |
| `PrincipalRetired` | `id` | dies: a mutating host call, an access decision or `Plugin.Runtime.asSelf` under a principal whose activation has ended (BEH-BR-257) |
| `AccessDenied` | `kind`, `subject`, `principal?`, `reason` | dies: a `listen`, `emit` or `contribute` denied by a wired `AccessPolicy` (BEH-BR-264) |
| `CapabilityDenied` | `serviceId`, `member`, `consumer` | dies (or is thrown): a call of a member the consumer's grant does not name (BEH-BR-275) |
| `DuplicateAnnotationKey` | `id` | dies: two key objects of one `id`, or an `id` that begins with "bridger:" and is not the host's ([30 — Operation context annotations](../behaviors/30-operation-context-annotations.md), BEH-BR-289; [ADR-BR-045](../decisions/045-operation-context-annotations.md)) |
| `MonotonicAnnotation` | `id` | dies: replacing or removing the value of a key declared `monotonic: true` (BEH-BR-289) |

- `DefinitionError = DuplicatePlugin | DuplicateProvider | DependencyCycle | InvalidDefinition | IncompatibleContract | IncompatibleEvent | IncompatibleEngine`, and `InstallError`, all that `install` can fail with (CCR-BR-154) ([03 — Installation](../behaviors/03-installation.md), BEH-BR-018). The full unions of every host member are those of [02 — Host construction](../behaviors/02-host-construction.md), BEH-BR-013, their single source (CCR-BR-032).
- `LeaseError = ServiceUnavailable | KeyMismatch`, why there is no lease, and `UseError = LeaseError | LeaseRevoked | LeaseTimeout`. `RemoveError` is what `remove` can fail with, and `StopError = RemoveError | Conflict | Superseded` what `restart` and `disable` can ([02 — Host construction](../behaviors/02-host-construction.md), BEH-BR-013).
- **Every error has a message.** `message` is written for people and names what the error is about: a plugin as "plugin X", or "plugin X of realm R" outside the default realm. Its text may change in any release; programs read `_tag` and the fields, and no fact stands in a message alone (CCR-BR-113). The messages of errors without a `message` field:

  | Error | Message |
  | --- | --- |
  | `Unattributed` | "<operation>: nobody is named for it, or the id of the actor is blank or reserved" |
  | `ReasonRequired` | "<operation>: a reason is required" |
  | `OperationRejected` | "<operation> of plugin X: refused by the gate: <reason>", or "by the host" |
  | `GateRefused` | "the gate refused: <reason>" |
  | `InvalidDefinition` | "the definition of plugin X is refused: <reason>" |
  | `DuplicatePlugin` | "plugin X is already installed", and of one that has failed ", and failed: <failure>. To try again, call `retry` of its handle" |
  | `DuplicateProvider` | "S is already provided by plugin Y", or "by the base of the host" |
  | `DependencyCycle` | "these need each other: plugin a -> plugin b -> plugin a" |
  | `IncompatibleContract` | "plugin X requires S <range>, but plugin Y provides <version>", with the methods that are missing or differ |
  | `UnknownPlugin` | "plugin X is not installed" |
  | `UnknownRealm`, `RealmMismatch`, `InvalidRealm` | "realm R is not defined", "is there already, with another <options>: `realms.get` gives it as it is", "is refused: <reason>" |
  | `ReplaceRolledBack` | "plugin X failed and was rolled back: <failure>", "plugin X broke others and was rolled back: plugin Y, which ran before, <why>", or "and could not be rolled back (<why>): <failure>" |
  | `Conflict` | "not possible for plugin X now: <what stands in the way, and what to call first> (<pending>)" |
  | `Superseded` | "a later operation on plugin X took this one over" |
  | `RealmRetiring` | "realm R is being retired: nothing new comes in, and once `retire` has succeeded its name is free" |
  | `RemovalHeldBack` | "plugin X was not removed: plugin Y, which was to take its place, is refused", or "plugin Y was not either, and needs it" |
  | `DrainTimeout` | "plugin X still had 2 leases (<who has them>) when the time was up: plugin Y goes on as before", or "is parked (<because>)"; with 0 leases "was still starting or stopping" |
  | `GenerationDrainTimeout` | "generation N still had 2 leases when the time was up" |
  | `ServiceUnavailable` | "S is not available: nobody provides it", or "S is not available in realm R", with a provider ": plugin P, which provides it, <why>": "is <state>", "failed: <failure>", or "waits for T, whose provider plugin Q <why>", "waits for T, which nobody provides" |
  | `KeyMismatch` | "S: the provider declares it under another key object of the same id than the one it is used or intercepted with; is a package bundled twice?" |
  | `LeaseRevoked` | "service S had to go, so the callback was interrupted" |
  | `LeaseTimeout` | "the callback with service S was interrupted after 500 ms" |
  | `DuplicateContribution` | "contribution C is there already, or is still being removed: it is of plugin X" |
  | `ContributionUnavailable` | "there is no contribution C now" |
  | `AdmissionClosed` | "generation N takes no callers now" |
  | `HostClosed` | "the host is closing or closed" |
  | `RuleMissing` | "event E lacks a rule that has to be heard: plugin X <why>; plugin Y does not listen" |
  | `NotOwned` | "plugin X is not for the list S to change: <who brought it, and what to do>" |
  | `NotActive` | "plugin X <why>; plugin Y is not installed", as for `ServiceUnavailable` |
  | `ActivationFailed` | "plugin X failed: <failure>" |
  | `SettleTimeout` | "not settled in time: plugin X, plugin Y" |
  | `WouldDeadlock` | "this would wait for plugin X, which waits for the caller" |
  | `ProposalsFailed` | "registry R, <method>: no proposal of <id> (<reason> <tag>)" |
  | `AccessDenied` | "may not contribute <registry>/<id>: <reason>" |
  | `DuplicateAnnotationKey` | "annotation A: another key has this id, or it is reserved for the host" |
  | `MonotonicAnnotation` | "annotation A can only be combined, never replaced or removed" |
- Every mutating operation's error union additionally includes `Unattributed | ReasonRequired | AuditUnavailable | OperationRejected`, with two exceptions. `shutdown` adds only `Unattributed | ReasonRequired`: it skips the latch, is not gated, and proceeds when its `requested` record cannot be written; its only other error is `WouldDeadlock` (BEH-BR-105). `reconcile` fails only with `Unattributed | ReasonRequired | AuditUnavailable | HostClosed`, and `PlanStale`, `ApplyRolledBack` and `PartialApply` from its plan and atomic options ([32 — Generic gate and plan](../behaviors/32-generic-gate-and-plan.md)); gate refusals are per entry and are reported in `ReconcileReport.rejected`, not as the call's error ([ADR-BR-023](../decisions/023-desired-state-reconcile.md)). `AuditWriteFailed` never reaches an operation's caller; the host maps it to `AuditUnavailable` or to the audit-degraded latch.
- **`ConfigFingerprintUnavailable` is a call error; `ConfigFingerprintFailed` is the port's.** The unions of `install`, `replace` and `reconfigure` also include `ConfigFingerprintUnavailable`; it is raised only when a `ConfigFingerprinter` is wired and the call supplies a new override value. `reconcile` reports it per entry in `ReconcileReport.rejected`, not as the call's error. `ConfigFingerprintFailed` never reaches an operation's caller; the host maps it, like a defect, a timeout or a malformed answer, to `ConfigFingerprintUnavailable`, and the call changes nothing and writes no record ([ADR-BR-039](../decisions/039-config-fingerprint-port.md)).
- **`DrainTimeout` names where the drain stuck, and what became of the stop.** `id` and `realm` are always those of the plugin whose leases did not drain, or whose running transition step the call was waiting for when its limit passed, and `leases` its count of leases still held — 0 when the call was waiting for a running step. `target`, the `{ id, realm }` of the plugin the call named, is present only when that is another one: the limit passed while a dependent still drained ([ADR-BR-038](../decisions/038-cross-plugin-stop-ordering.md)). `stop` says how that plugin was left: "undone", it runs on as if nobody had asked; "parked", it waits hidden for the next call, `because` the call asked for that, a provider stops, or its parent removes it ([08 — Operation legality](../behaviors/08-operation-legality.md), BEH-BR-074; CCR-BR-109). The `drain-timeout` event carries the same facts. A caller that catches `DrainTimeout` can therefore tell "my plugin is held" from "a dependent of my plugin is held", and whether anything is left to repair, without a second lookup.
- **Record-only tag `Interrupted`.** A call interrupted after its `requested` record was enqueued and before its intent was recorded ends with a `failed` record whose `error` is `{ _tag: "Interrupted", message: "caller interrupted before its intent was recorded" }` ([22 — Attributable operations](../behaviors/22-attributable-operations.md), BEH-BR-188). `Interrupted` has no fields and the fixed message above. It is not a `Schema.TaggedError` and never a member of any operation's error union, because the interrupted caller receives no error at all; it appears only in `AuditRecord.error`. A consumer's store that validates `error._tag` against this table must accept it as a record-only tag.
- **Record-only handoff loss tags.** `HandoffExportFailed`, `HandoffVersionUnaccepted`, `HandoffUpgradeFailed`, `HandoffDecodeFailed`, `HandoffImportFailed` and `HandoffAbandoned` appear only in the `error` of a `handoff` system record that ends in loss ([34 — State handoff](../behaviors/34-state-handoff.md), BEH-BR-350), each with a core-written message naming the step. Like `Interrupted`, none is a `Schema.TaggedError` or a member of any operation's error union; a consumer's store must accept them as record-only tags.
- **Record-only tag `DigestRefused`.** A start refused by the `RefusalList` outside step 4b writes a `start-refused` system record whose `error` is `{ _tag: "DigestRefused", message: "digest refused: <reason>" }` ([28 — Plugin principal and mandatory policy](../behaviors/28-plugin-principal-and-mandatory-policy.md), BEH-BR-267). Like `Interrupted`, it is not a `Schema.TaggedError` and never a member of any operation's error union.
- **Activation outcomes are state, not errors.** Missing requirements leave a plugin `waiting`; a build or activation failure leaves it `failed`. `KeyMismatch`, `ConfigInvalid` and the other activation failures appear as the `code` recorded in that failure, and `install` fails for them with `NotActive` alone, after the plugin is in (CCR-BR-171); it fails with `ConfigInvalid`, and brings nothing in, for a configuration that it is given itself and that does not fit (CCR-BR-144). The code is the host's own word: a kind of failure was once a prefix of the message, which a plugin's author could write as well (CCR-BR-047).
- **Consistency fixes to SPEC.md.** `PluginHandle.restart` has the same error union as `Host.restart` (SPEC.md omitted `DrainTimeout | WouldDeadlock`); `awaitIdle` and `inspect` also fail with `HostClosed`.
- **No values.** No field carries a configuration value, a key object, a fiber or a raw cause; full causes stay in the core's diagnostics. A `ConfigInvalid.reason` names paths and expected forms and omits the offending values ([ADR-BR-018](../decisions/018-configuration-decoded-before-build.md)). A `ConfigFingerprintUnavailable.message` is written by core and names only why the fingerprints are unavailable (`"ambiguous paths"`, `"malformed answer"`, `"timeout"`, `"definition changed"`, the port error's `_tag`, or `"defect"`); it never carries the port's own text, which could quote a value ([ADR-BR-039](../decisions/039-config-fingerprint-port.md)).

## Alternatives considered

- **`Data.TaggedError`.** Rejected: it has no schema, so the audit record and any adapter crossing a process boundary would need a second, hand-kept encoding of every error.
- **Plain `Error` subclasses with numeric codes.** Rejected: no `catchTag` narrowing, and hand-allocated codes collide (the precedent qadi ADR-QD-008 records).
- **One `BridgerError` with a `code` field.** Rejected: unions could not narrow per operation, so callers would handle impossible cases.
- **Carrying the raw `Cause` in errors.** Rejected: causes may embed configuration values or service objects, and they do not encode.

## Consequences

**Positive**:

- Every error is narrowable and encodable, and safe to log or audit as is.
- Each operation's union states exactly what can go wrong.

**Negative**:

- Error unions are wide once the four GxP errors are added to every mutating operation, even on hosts with no sink, gate or attribution requirement.
- Diagnosing a build failure needs `inspect` or logs; the error alone carries only a message.
- `LeaseRevoked` and `LeaseTimeout` name what they concern as `of: { kind, id }`, so a consumer has to look at `kind`. The earlier form, `serviceId` *or* `id`, cost more: a reader could not tell a contribution from a generation, and an adapter that rendered errors had to know every shape (CCR-BR-116).
- Core has to keep a message for every error. While most had none, a log or a rejected promise showed the bare tag, and each application wrote the sentences itself (CCR-BR-113).

**Trade-off accepted**: wider unions and thinner errors, in exchange for errors that can cross any boundary without leaking a value.
- `isRefusal` and `isDefinitionError` tell at run time whether an error is one of the `Refusal` or the `DefinitionError` group. `ReplaceError`, which only wrapped a `DefinitionError`, is gone: a caller handles the same mistake in one way for `install` and `replace` (CCR-BR-158).

## References

- Behaviours: [03 — Installation](../behaviors/03-installation.md), [08 — Operation legality](../behaviors/08-operation-legality.md), [09 — Leases](../behaviors/09-leases.md), [22 — Attributable operations](../behaviors/22-attributable-operations.md), [23 — Audit sink and record](../behaviors/23-audit-sink-and-record.md), [25 — Operation gate](../behaviors/25-operation-gate.md), [18 — Reconciliation and confluence](../behaviors/18-reconciliation-and-confluence.md), [26 — Versioned contracts](../behaviors/26-versioned-contracts.md), [27 — Manifest and lazy activation](../behaviors/27-manifest-and-lazy-activation.md), [28 — Plugin principal and mandatory policy](../behaviors/28-plugin-principal-and-mandatory-policy.md), [29 — Capability grants and call log](../behaviors/29-capability-grants-and-call-log.md), [30 — Operation context annotations](../behaviors/30-operation-context-annotations.md), [31 — Hook points](../behaviors/31-hook-points.md), [32 — Generic gate and plan](../behaviors/32-generic-gate-and-plan.md), [33 — Realm families](../behaviors/33-realm-families.md), [34 — State handoff](../behaviors/34-state-handoff.md)
- Invariants: [INV-BR-002](../invariants.md#inv-br-002-the-dependency-graph-is-acyclic-per-resolution-scope), [INV-BR-010](../invariants.md#inv-br-010-intent-survives-caller-interruption), [INV-BR-012](../invariants.md#inv-br-012-a-definition-error-registers-nothing), [INV-BR-013](../invariants.md#inv-br-013-configuration-values-are-never-observable), [INV-BR-028](../invariants.md#inv-br-028-audit-records-carry-no-configuration-values)
- Risks: [RSK-BR-008](../gxp/03-risk-assessment.md#rsk-br-008)
- Decisions: [ADR-BR-013](../decisions/013-total-operation-legality.md), [ADR-BR-038](../decisions/038-cross-plugin-stop-ordering.md), [ADR-BR-023](../decisions/023-desired-state-reconcile.md), [ADR-BR-029](../decisions/029-attributable-mutations.md), [ADR-BR-031](../decisions/031-audit-failure-policy.md), [ADR-BR-032](../decisions/032-operation-gate.md), [ADR-BR-039](../decisions/039-config-fingerprint-port.md)
- Source: `docs/SPEC.md` — "Errors", "Host interface", "API decisions" row 6
