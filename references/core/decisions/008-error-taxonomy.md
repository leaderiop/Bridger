# ADR-BR-008: Schema.TaggedError taxonomy carrying identifiers only

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-ADR-008                                              |
> | Revision       | 0.25                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Proposed                                                     |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Architecture Decision Record                                 |
> | Change History | 0.25 (2026-12-29): `UnknownRealm`: who raises it (CCR-BR-086)<br>0.24 (2026-12-29): an audit record tells who refused (CCR-BR-083)<br>0.23 (2026-12-29): `GateRefused`; `failure`, `rollback` and `refusal` each one union (CCR-BR-081)<br>0.22 (2026-12-29): `unmount` belongs to the handle of a child (CCR-BR-078)<br>0.21 (2026-12-29): `ConfigInvalid` and `ConfigFingerprintUnavailable` also from `replace` (CCR-BR-076)<br>0.20 (2026-12-28): `ReplaceRolledBack` carries the realm (CCR-BR-052)<br>0.19 (2026-12-28): `ReplaceError` carries the realm (CCR-BR-050)<br>0.18 (2026-12-28): Errors that name a plugin carry `id` and `realm`; `DuplicateProvider.provider`; `ActivationFailed.code` (CCR-BR-047)<br>0.17 (2026-12-27): `ProposalsFailed` (CCR-BR-042)<br>0.16 (2026-11-11): `Conflict` lists `reason?` ("cold-mismatch") (CL5) (SPEC-AUDIT-09) (CCR-BR-041)<br>0.15 (2026-11-11): `WouldDeadlock` row: `unmount` also refuses on `CurrentTransition` (CL5); `CleanupError` row: raised by `Plugin.Runtime.unmount` when the child's cleanup fails (C3); `HostClosed` row: `unmount` only once the host has closed (CL11) (SPEC-AUDIT-08) (CCR-BR-040)<br>0.14 (2026-11-11): `WouldDeadlock` row: `Plugin.Runtime.unmount` raises it whenever the caller holds a lease in the child's removal set (H1, C1) (SPEC-AUDIT-07) (CCR-BR-039)<br>0.13 (2026-11-11): The `WouldDeadlock` row names `Plugin.Runtime.unmount` and states that a sub-scope finalizer never raises it (C3); the `ChildNotAllowed` row names parent and child as `{ id, realm }` (C5); the `drain-timeout` event carries `realm` and `target` as a record (CL2) (SPEC-AUDIT-06) (CCR-BR-038)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-adr-008) |

---

## Context

Bridger's errors cross several boundaries. Callers narrow them with `Effect.catchTag`. Adapters render them. An audit record carries `error: { _tag, message }` (and who refused, for an `OperationRejected`), and a sink may persist it and re-read it in another process. An error that crosses those boundaries must be encodable, and it must not carry anything that should not leave the core: configuration values (which may be secrets), `Context` keys, fibers or raw `Cause`s.

A second distinction matters as much as the encoding: which outcomes are errors at all. A plugin whose build fails has not made `install` fail; it is a plugin in state `failed`. Mixing the two would make `install` non-total and would lose failures that happen later, with no caller.

## Decision

Every named error is a `Schema.TaggedError` (the v4 constructor name, as SPEC.md writes it, is in the API smoke test of [ADR-BR-001](../decisions/001-effect-v4-as-effect-system.md)). Errors carry identifiers and messages only. The table lists every error core defines: the rows from `IncompatibleContract` on were added by later decisions, and the rows whose "Raised by" begins "dies" are defects, never members of an error union. The [overview](../overview.md#errors) lists the same errors by group, and the full union of each host member is in its behaviour file:

| Error | Fields | Raised by |
| --- | --- | --- |
| `DuplicatePlugin` | `id`, `realm` | `install` of a known ID in the realm |
| `DuplicateProvider` | `serviceId`, `provider` (its `{ id, realm }`, or `"base"`; CCR-BR-047) | `install`, `replace`, `enable` |
| `DependencyCycle` | `path` (plugins, each `{ id, realm }`; CCR-BR-037) | `install`, `replace`, `enable`; child install (`Plugin.Runtime.install`, `path` beginning with the child) |
| `InvalidDefinition` | `id`, `reason` | `install`, `replace`, `enable` (BEH-BR-062); the cause of a lazy plugin's `load` failing with phase "load" when the loaded definition breaks a definition rule (BEH-BR-246) |
| `UnknownRealm` | `id` | `Host.realm` of an undefined realm; `Plugin.Runtime.install` into one; `install`, `use`, `useAll`, `lease` of a `RealmHandle` whose realm was retired (CCR-BR-086) |
| `ReplaceError` | `id`, `realm` (CCR-BR-050), `cause: InstallError` | `replace` |
| `UnknownPlugin` | `id`, `realm` | every operation on an unknown ref |
| `Conflict` | `id`, `realm`, `pending`, `reason?` ("cold-mismatch" on a join with a different `cold`, BEH-BR-072; CCR-BR-041) | illegal pairs ([ADR-BR-013](../decisions/013-total-operation-legality.md)); child install (`Plugin.Runtime.install`) once the parent's stop has begun |
| `Superseded` | `id`, `realm` | an earlier caller overtaken by a later operation |
| `HostClosed` | — | every operation once shutdown begins, child install (`Plugin.Runtime.install`) and `Realm.ephemeral` (BEH-BR-336) included; `ChildHandle.unmount` only once the host has closed, an unmount during shutdown waiting under shutdown's limits ([14 — Children and groups](../behaviors/14-children-and-groups.md), BEH-BR-126; CCR-BR-040) |
| `ConfigInvalid` | `id`, `realm`, `message` | `reconfigure`; `replace` with `config`; activation failure cause |
| `CleanupError` | `id`, `realm` (CCR-BR-037), `message` | `remove`, `replace`, `restart`, `disable`, `reconfigure`; `ChildHandle.unmount`, when the child's cleanup fails ([14 — Children and groups](../behaviors/14-children-and-groups.md), BEH-BR-121, BEH-BR-126; CCR-BR-040) |
| `DrainTimeout` | `id` (the plugin, or `Generation` name, whose leases did not drain, or whose running transition step the call was waiting for), `realm?` (that plugin's realm; absent for a `Generation`; CCR-BR-037), `leases`, `target?` (the plugin the call named, as `{ id, realm }`, present only when it differs from the plugin `id` and `realm` name, as when a cascade's drain limit expired on a dependent) | `remove`, `replace`, `restart`, `disable`, `reconfigure`, `Generation` |
| `SettleTimeout` | `ids` (the plugins not settled at the limit) | `awaitSettled` ([05 — Activation](../behaviors/05-activation.md), BEH-BR-040) |
| `ReplaceRolledBack` | `id`, `realm` (CCR-BR-052), `failure` (of the new definition), `rollback` (`restored`, or `failed` with a `message`; CCR-BR-081) | `replace` with `onFailure: { rollback }`: the new build failed and the rollback ran ([07 — Replacement and reactivation](../behaviors/07-replacement-and-reactivation.md), BEH-BR-049) |
| `WouldDeadlock` | `id`, `realm` (the refused plugin's identity; CCR-BR-036) | re-entrant waits ([ADR-BR-016](../decisions/016-reentrancy-detection.md)): `remove`, `replace`, `restart`, `disable`, `reconfigure`; `retry` and `enable`, which can wait for a running system stop ([08 — Operation legality](../behaviors/08-operation-legality.md), BEH-BR-073); `awaitIdle` and `awaitSettled`; `shutdown` from a build, `load` or finalizer fiber, before its `requested` record ([12 — Shutdown and hosting](../behaviors/12-shutdown-and-hosting.md), BEH-BR-105); `ChildHandle.unmount`, at the call and writing no record, whenever the caller holds a lease in the child's removal set — the child or a plugin its removal stops first — or carries a plugin of that set in `CurrentTransition` ([14 — Children and groups](../behaviors/14-children-and-groups.md), BEH-BR-126; CCR-BR-038, CCR-BR-039, CCR-BR-040). A sub-scope finalizer never raises it (BEH-BR-121) |
| `IdleTimeout` | `snapshot` | `awaitIdle` |
| `ServiceUnavailable` | `serviceId` | `use`, `useAll`, `lease` |
| `LeaseRevoked` | `serviceId` or `id` | forced revocation |
| `LeaseTimeout` | `serviceId`, `timeout` | per-call timeout |
| `KeyMismatch` | `serviceId` | activation failure cause ([ADR-BR-011](../decisions/011-serviceid-is-key-identity.md)) |
| `AdmissionClosed` | `name` | `Generation.acquire`, `Generation.use` |
| `ActivationFailed` | `id`, `realm`, `failure` (the plugin's; CCR-BR-081) | `PluginHandle.awaitActive` |
| `PluginRemoved` | `id`, `realm` | `PluginHandle.awaitActive` |
| `WaitTimeout` | `id`, `realm`, `timeout` | `PluginHandle.awaitActive` |
| `DuplicateRealm` | `id` | `defineRealm` |
| `InvalidRealm` | `id`, `reason` (names the host-owned `ServiceId` the realm would isolate, or the segment or owner-actor rule an ephemeral realm breaks) | `defineRealm`, and through it `Realm.ephemeral` ([17 — Realms and interception](../behaviors/17-realms-and-interception.md), BEH-BR-145); `Realm.ephemeral` itself, before any host call, for a segment or owner actor `Actor.narrow` would refuse ([33 — Realm families](../behaviors/33-realm-families.md), BEH-BR-336) |
| `DuplicateContribution` | `id` | `ContributionRegistry.add` |
| `ContributionUnavailable` | `id` | `ContributionRegistry.use` |
| `Unattributed` | `operation` | every mutating operation, including `shutdown` and `reconcile` ([ADR-BR-029](../decisions/029-attributable-mutations.md)) |
| `ReasonRequired` | `operation` | every mutating operation listed in `attribution.requireReason`, including `shutdown` and `reconcile`; `acknowledgeAuditDegraded` always |
| `AuditUnavailable` | `operation`, `message` | every mutating operation except `shutdown` ([ADR-BR-031](../decisions/031-audit-failure-policy.md)) |
| `AuditWriteFailed` | `message` | `AuditSink.record` (the port's own error) |
| `GateRefused` | `reason` | `OperationGate.authorize` (the port's own error; CCR-BR-081) |
| `OperationRejected` | `operation`, `target` (`{ id, realm }`, as in `OperationRequest`), `refusal` (who refused, and why; CCR-BR-081) | every mutating operation except `shutdown` and `reconcile`; for `reconcile`, per entry in `ReconcileReport.rejected` ([ADR-BR-032](../decisions/032-operation-gate.md)) |
| `ConfigFingerprintUnavailable` | `operation`, `message` (written by core: `"configuration fingerprints unavailable: <why>"`, never the port's text) | `install` or `replace` with `config` and `reconfigure` with a value, when a wired `ConfigFingerprinter` fails, dies, exceeds `fingerprintTimeout`, selects outside the changed paths or answers malformed (step 4a of BEH-BR-188); for `reconcile`, per entry in `ReconcileReport.rejected` ([ADR-BR-039](../decisions/039-config-fingerprint-port.md)) |
| `ConfigFingerprintFailed` | `message` | `ConfigFingerprinter.fingerprint` (the port's own error) |
| `IncompatibleContract` | `serviceId`, `dependentId`, `dependentRealm?`, `providerId`, `providerRealm?`, `required`, `provided?`, `missingMethods`, `mismatchedMethods` | `install`, `replace`, `enable` ([26 — Versioned contracts](../behaviors/26-versioned-contracts.md), BEH-BR-228; [ADR-BR-040](../decisions/040-versioned-contracts-in-core.md)); `ContributionRegistry.add` on a registry that declares a contract, with `dependentId` `"registry:<name>"` (BEH-BR-233; [ADR-BR-052](../decisions/052-typed-registries.md)) |
| `ProposalsFailed` | `registry`, `method`, `failures` (each `id`, `reason`, `tag?`; never a message or a value) | `Proposals.collect` when a participant gave no usable proposal or a required one is absent ([26 — Versioned contracts](../behaviors/26-versioned-contracts.md), BEH-BR-236; [ADR-BR-055](./055-proposal-contracts.md)) |
| `IncompatibleEngine` | `id`, `engine`, `range`, `actual` | `install`, `replace`, `enable` of a definition whose manifest's `engines["@bridger/core"]` range excludes `Bridger.version` ([27 — Manifest and lazy activation](../behaviors/27-manifest-and-lazy-activation.md), BEH-BR-242; [ADR-BR-041](../decisions/041-manifest-as-data.md)) |
| `LoadFailed` | `id`, `message` (written by core from the cause's kind) | activation failure cause, phase "load", when a lazy plugin's `load` fails, dies or exceeds `buildTimeout` (BEH-BR-246; [ADR-BR-042](../decisions/042-lazy-activation.md)) |
| `ManifestMismatch` | `id`, `field` (the first field that differs) | activation failure cause, phase "load", when the loaded definition does not match its manifest (BEH-BR-246) |
| `NoPluginPrincipal` | — | `CurrentPlugin.require` outside plugin code ([28 — Plugin principal and mandatory policy](../behaviors/28-plugin-principal-and-mandatory-policy.md), BEH-BR-257; [ADR-BR-043](../decisions/043-plugin-principal-and-mandatory-policy.md)) |
| `ChildNotAllowed` | `parentId` (the parent's `{ id, realm }`), `childId` (the `{ id, realm }` the child would have had: the prefixed id and its realm; CCR-BR-038), `reason` | child install (`Plugin.Runtime.install`) under `allowChildren: false` (BEH-BR-263), on a wired `AccessPolicy`'s denial (BEH-BR-264) or on a refused digest (BEH-BR-267; [ADR-BR-053](../decisions/053-refusal-list.md)) |
| `AccessRefused` | `kind`, `subject`, `reason` | a companion's own API, on a denial by `AccessPolicy.ask` (BEH-BR-269); core itself never raises it |
| `ResolutionRefused` | `serviceId`, `consumer`, `reason` | `use`, `useAll`, `lease` when a wired `CapabilityPolicy` refuses ([29 — Capability grants and call log](../behaviors/29-capability-grants-and-call-log.md), BEH-BR-273, BEH-BR-274; [ADR-BR-044](../decisions/044-capability-policy-and-call-log-ports.md)); `CapabilityPolicy.resolve` (the port's own error) |
| `CallLogUnavailable` | `serviceId`, `member?`, `why` | `Host.offerCallEntry` (BEH-BR-280); dies inside a recorded service call under the "refuse" failure policy (BEH-BR-279) |
| `InvalidCallEntry` | `message` | `Host.offerCallEntry` with a malformed entry (BEH-BR-280) |
| `HookRegistrationRefused` | `hookPoint`, `id`, `role` | a hook point's `register` when the application's admission rule refuses, fails or dies; when `role: "veto"` is asked of a point with empty `codes`; when the `onError` option is not allowed by the point, or is "deny" on an enrich or advisory contribution; when the `target` option does not decode with `targets.selector`, or is given on a point without `targets` ([31 — Hook points](../behaviors/31-hook-points.md), BEH-BR-297, BEH-BR-298, BEH-BR-310, BEH-BR-312; [ADR-BR-046](../decisions/046-hook-points.md)) |
| `NoImplementation` | `registry` | `Selector.use` when no chosen id is in the registry's view, or when the chosen id leaves the view before its hold is taken (BEH-BR-307) |
| `PlanStale` | `mismatches` (each `id?`, `realm?`, `reason`) | `reconcile` with `expect` ([32 — Generic gate and plan](../behaviors/32-generic-gate-and-plan.md), BEH-BR-319; [ADR-BR-047](../decisions/047-generic-gate-and-plan.md)) |
| `PolicyMismatch` | `id`, `realm`, `fields` (`mandatoryInterceptions`, `allowChildren`) | `reconcile`, per entry in `ReconcileReport.rejected`, when an installed entry's policy fields differ ([18 — Reconciliation and confluence](../behaviors/18-reconciliation-and-confluence.md), BEH-BR-153, BEH-BR-154) |
| `ApplyRolledBack` | `failed`, `undone` | `reconcile` with `atomic: true` that undid every action it applied (BEH-BR-322, BEH-BR-324; [ADR-BR-051](../decisions/051-atomic-bundle-apply.md)) |
| `PartialApply` | `failed`, `undone`, `notUndone` | `reconcile` with `atomic: true` whose undo did not complete (BEH-BR-324) |
| `RealmInUse` | `id`, `plugins` | `retireRealm` of a realm in which a plugin is installed ([33 — Realm families](../behaviors/33-realm-families.md), BEH-BR-335; [ADR-BR-048](../decisions/048-realm-families-and-retirement.md)) |
| `FamilyMemberUnavailable` | `family`, `key`, `reason` | `RealmFamily.use` (BEH-BR-329); `Realm.ephemeral` with `family` "ephemeral" and `key` the segment (BEH-BR-336) |
| `FamilyEvictionError` | `family`, `key`, the eviction's `outcome` ("incomplete", "refused", "realm-kept"), the `step` (`reconcile` or `retireRealm`) and the error of the step that stopped the eviction — a `DrainTimeout`, a reconcile rejection, an error of `reconcile` itself or of `retireRealm`, `RealmInUse` among them (CCR-BR-036) | `RealmFamily.evict` (BEH-BR-333), `RealmFamily.reset` (BEH-BR-334) |
| `HandoffError` | `message` | a definition's handoff `export`, `import` and upgrade functions (their own error; [34 — State handoff](../behaviors/34-state-handoff.md), BEH-BR-345; [ADR-BR-049](../decisions/049-state-handoff-on-replace.md)); never a call error: a lost handoff is recorded under a record-only tag (BEH-BR-350) |
| `PrincipalForged` | `id` | dies: any read of a principal value the host did not mint (BEH-BR-257) |
| `PrincipalRetired` | `id` | dies: a mutating host call, an access decision or `Plugin.Runtime.asSelf` under a principal whose activation has ended (BEH-BR-257) |
| `AccessDenied` | `kind`, `subject`, `principal?`, `reason` | dies: a `listen`, `emit` or `contribute` denied by a wired `AccessPolicy` (BEH-BR-264) |
| `CapabilityDenied` | `serviceId`, `member`, `consumer` | dies (or is thrown): a call of a member the consumer's grant does not name (BEH-BR-275) |
| `DuplicateAnnotationKey` | `id` | dies: `Annotations.add` with two key objects of one `id` ([30 — Operation context annotations](../behaviors/30-operation-context-annotations.md), BEH-BR-289; [ADR-BR-045](../decisions/045-operation-context-annotations.md)) |
| `MonotonicAnnotation` | `id` | dies: `Annotation.replace` for a key declared `monotonic: true` (BEH-BR-289) |

- `InstallError = DuplicatePlugin | DuplicateProvider | DependencyCycle | InvalidDefinition | UnknownRealm | IncompatibleContract | IncompatibleEngine` ([03 — Installation](../behaviors/03-installation.md), BEH-BR-018). The full unions of every host member are those of [02 — Host construction](../behaviors/02-host-construction.md), BEH-BR-013, their single source (CCR-BR-032).
- Every mutating operation's error union additionally includes `Unattributed | ReasonRequired | AuditUnavailable | OperationRejected`, with two exceptions. `shutdown` adds only `Unattributed | ReasonRequired`: it skips the latch, is not gated, and proceeds when its `requested` record cannot be written; its only other error is `WouldDeadlock` (BEH-BR-105). `reconcile` fails only with `Unattributed | ReasonRequired | AuditUnavailable | HostClosed`, and `PlanStale`, `ApplyRolledBack` and `PartialApply` from its plan and atomic options ([32 — Generic gate and plan](../behaviors/32-generic-gate-and-plan.md)); gate refusals are per entry and are reported in `ReconcileReport.rejected`, not as the call's error ([ADR-BR-023](../decisions/023-desired-state-reconcile.md)). `AuditWriteFailed` never reaches an operation's caller; the host maps it to `AuditUnavailable` or to the audit-degraded latch.
- **`ConfigFingerprintUnavailable` is a call error; `ConfigFingerprintFailed` is the port's.** The unions of `install`, `replace` and `reconfigure` also include `ConfigFingerprintUnavailable`; it is raised only when a `ConfigFingerprinter` is wired and the call supplies a new override value. `reconcile` reports it per entry in `ReconcileReport.rejected`, not as the call's error. `ConfigFingerprintFailed` never reaches an operation's caller; the host maps it, like a defect, a timeout, a selection outside the changed paths or a malformed answer, to `ConfigFingerprintUnavailable`, and the call changes nothing and writes no record ([ADR-BR-039](../decisions/039-config-fingerprint-port.md)).
- **`DrainTimeout` names where the drain stuck.** `id` is always the plugin (or `Generation` name) whose leases did not drain, or whose running transition step the call was waiting for when its drain limit expired, and `leases` its count of leases still held — 0 when the call was waiting for a running build step; `realm` is that plugin's realm (absent for a `Generation`), and `target`, the record `{ id, realm }` of the plugin the call named, is present only when `id` and `realm` do not name it — a cascade whose drain limit expired while it waited on a dependent ([ADR-BR-038](../decisions/038-cross-plugin-stop-ordering.md)). The `drain-timeout` event carries `plugin` = `id` and `realm` and, as `target`, the record `{ id, realm }` of the plugin the call named. A caller that catches `DrainTimeout` can therefore tell "my plugin is held" from "a dependent of my plugin is held" without a second lookup.
- **Record-only tag `Interrupted`.** A call interrupted after its `requested` record was enqueued and before its intent was recorded ends with a `failed` record whose `error` is `{ _tag: "Interrupted", message: "caller interrupted before its intent was recorded" }` ([22 — Attributable operations](../behaviors/22-attributable-operations.md), BEH-BR-188). `Interrupted` has no fields and the fixed message above. It is not a `Schema.TaggedError` and never a member of any operation's error union, because the interrupted caller receives no error at all; it appears only in `AuditRecord.error`. A consumer's store that validates `error._tag` against this table must accept it as a record-only tag.
- **Record-only handoff loss tags.** `HandoffExportFailed`, `HandoffVersionUnaccepted`, `HandoffUpgradeFailed`, `HandoffDecodeFailed`, `HandoffImportFailed` and `HandoffAbandoned` appear only in the `error` of a `handoff` system record that ends in loss ([34 — State handoff](../behaviors/34-state-handoff.md), BEH-BR-350), each with a core-written message naming the step. Like `Interrupted`, none is a `Schema.TaggedError` or a member of any operation's error union; a consumer's store must accept them as record-only tags.
- **Record-only tag `DigestRefused`.** A start refused by the `RefusalList` outside step 4b writes a `start-refused` system record whose `error` is `{ _tag: "DigestRefused", message: "digest refused: <reason>" }` ([28 — Plugin principal and mandatory policy](../behaviors/28-plugin-principal-and-mandatory-policy.md), BEH-BR-267). Like `Interrupted`, it is not a `Schema.TaggedError` and never a member of any operation's error union.
- **Activation outcomes are state, not errors.** Missing requirements leave a plugin `waiting`; a build or activation failure leaves it `failed`. `KeyMismatch`, `ConfigInvalid` and the other activation failures appear as the `code` recorded in that failure, and `install` does not fail for them. The code is the host's own word: a kind of failure was once a prefix of the message, which a plugin's author could write as well (CCR-BR-047).
- **Consistency fixes to SPEC.md.** `PluginHandle.restart` has the same error union as `Host.restart` (SPEC.md omitted `DrainTimeout | WouldDeadlock`); `awaitIdle` and `inspect` also fail with `HostClosed`.
- **No values.** No field carries a configuration value, a key object, a fiber or a raw cause; full causes stay in the core's diagnostics. A `ConfigInvalid.message` names paths and expected forms and omits the offending values ([ADR-BR-018](../decisions/018-configuration-decoded-before-build.md)). A `ConfigFingerprintUnavailable.message` is written by core and names only why the fingerprints are unavailable (`"selection outside the changed paths"`, `"malformed answer"`, `"timeout"`, the port error's `_tag`, or `"defect"`); it never carries the port's own text, which could quote a value ([ADR-BR-039](../decisions/039-config-fingerprint-port.md)).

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
- `LeaseRevoked` carries `serviceId` *or* `id` (a plugin's or a generation's), so consumers must branch on which field is present.

**Trade-off accepted**: wider unions and thinner errors, in exchange for errors that can cross any boundary without leaking a value.

## References

- Behaviours: [03 — Installation](../behaviors/03-installation.md), [08 — Operation legality](../behaviors/08-operation-legality.md), [09 — Leases](../behaviors/09-leases.md), [22 — Attributable operations](../behaviors/22-attributable-operations.md), [23 — Audit sink and record](../behaviors/23-audit-sink-and-record.md), [25 — Operation gate](../behaviors/25-operation-gate.md), [18 — Reconciliation and confluence](../behaviors/18-reconciliation-and-confluence.md), [26 — Versioned contracts](../behaviors/26-versioned-contracts.md), [27 — Manifest and lazy activation](../behaviors/27-manifest-and-lazy-activation.md), [28 — Plugin principal and mandatory policy](../behaviors/28-plugin-principal-and-mandatory-policy.md), [29 — Capability grants and call log](../behaviors/29-capability-grants-and-call-log.md), [30 — Operation context annotations](../behaviors/30-operation-context-annotations.md), [31 — Hook points](../behaviors/31-hook-points.md), [32 — Generic gate and plan](../behaviors/32-generic-gate-and-plan.md), [33 — Realm families](../behaviors/33-realm-families.md), [34 — State handoff](../behaviors/34-state-handoff.md)
- Invariants: [INV-BR-002](../invariants.md#inv-br-002-the-dependency-graph-is-acyclic-per-resolution-scope), [INV-BR-010](../invariants.md#inv-br-010-intent-survives-caller-interruption), [INV-BR-012](../invariants.md#inv-br-012-a-definition-error-registers-nothing), [INV-BR-013](../invariants.md#inv-br-013-configuration-values-are-never-observable), [INV-BR-028](../invariants.md#inv-br-028-audit-records-carry-no-configuration-values)
- Risks: [RSK-BR-008](../gxp/03-risk-assessment.md#rsk-br-008)
- Decisions: [ADR-BR-013](../decisions/013-total-operation-legality.md), [ADR-BR-038](../decisions/038-cross-plugin-stop-ordering.md), [ADR-BR-023](../decisions/023-desired-state-reconcile.md), [ADR-BR-029](../decisions/029-attributable-mutations.md), [ADR-BR-031](../decisions/031-audit-failure-policy.md), [ADR-BR-032](../decisions/032-operation-gate.md), [ADR-BR-039](../decisions/039-config-fingerprint-port.md)
- Source: `docs/SPEC.md` — "Errors", "Host interface", "API decisions" row 6
