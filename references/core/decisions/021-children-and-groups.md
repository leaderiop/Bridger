# ADR-BR-021: Children and groups are scope-owned plugins

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-ADR-021                                              |
> | Revision       | 0.13                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Proposed — amended by ADR-BR-043                             |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Architecture Decision Record                                 |
> | Change History | 0.13 (2026-12-31): `mount` of `Plugin.Runtime` (CCR-BR-172)<br>0.12 (2026-12-30): a wait for a group names every member that does not run (CCR-BR-146)<br>0.11 (2026-12-30): a group has `meta`, and is compared by its members (CCR-BR-145)<br>0.10 (2026-12-29): Wording: any plugin with a `config` can install children (CCR-BR-124)<br>0.9 (2026-12-29): A group takes an entry for each member (CCR-BR-123)<br>0.8 (2026-12-29): A stop that is undone brings the children back (CCR-BR-109)<br>0.7 (2026-12-29): The handle of a child unmounts it (CCR-BR-078)<br>0.6 (2026-11-11): Amendments: a child whose cleanup fails outside shutdown is unregistered at once, the leak acknowledged by the system, so no child outlives the activation; a failed activation removes its children as the parent's stop (C5, C6); second pass (cleanest design): the child's unregistration is the system acknowledgement of BEH-BR-047, with its `leak-acknowledged` record (SPEC-AUDIT-09) (CCR-BR-041)<br>0.5 (2026-11-11): `parentId` is the parent's `{ id, realm }` (C5) (SPEC-AUDIT-06) (CCR-BR-038)<br>0.4 (2026-11-10): Status names ADR-BR-043, which amends this ADR (C22) (CCR-BR-034)<br>0.3 (2026-11-08): A child inherits every mandatory interception and may be refused by `allowChildren` or the `AccessPolicy` (CCR-BR-018)<br>0.2 (2026-10-03): Children removed as dependents before the parent's scope closes; unmount causation from the cascade root (consistency pass) (CCR-BR-013)<br>0.1 (2026-10-02): Initial draft (CCR-BR-001) |
---

## Context

A plugin often needs sub-plugins that exist only while it runs: a module that mounts its own page providers, a connector that installs one worker per configured endpoint. If the parent installs them through the ordinary `Host.install` and tries to remove them in a finalizer, three failures follow. A parent that fails mid-build leaves its children installed. A finalizer that calls `remove` on a child can deadlock against the drain the parent's own removal is waiting on. And nothing in the snapshot says the children belong to anything, so an operator cannot tell an orphan from a deliberate install.

Cordis disposes child plugins with their parent. Applications also want to treat several plugins as one unit (one switch for "the billing module"), which Cordis expresses with loader groups.

## Decision

**Children** are installed with `Plugin.Runtime.mount(child, options)`, which requires the parent's activation `Scope`. The child is an ordinary plugin with its own state, requirements, leases and failures, plus four rules:

- Its ID is prefixed with the parent's (`parent/child`) and its snapshot records `parentId`, the parent's `{ id, realm }`. It installs into the parent's realm and inherits the parent's interceptions unless `options` say otherwise.
- It is removed as a dependent of the parent when the parent stops, in reverse dependency order and before the parent's activation scope begins to close (BEH-BR-121). Removing, replacing, disabling or restarting the parent therefore removes its children, and the next activation mounts them again. A stop of the parent that is undone, because its drain ran out of time or by `abort`, brings its children back with it, in the same activation (BEH-BR-074; CCR-BR-109).
- A failing child does not fail its parent; the failure is visible in the snapshot. A parent that must not run without a child awaits `handle.requireActive` and reports the failure itself through `Plugin.Runtime.reportFailure`.
- A child may require services its parent provides. The parent publishes only after its `build` succeeds, so such a child waits until then, and dependents-first removal keeps the parent's services alive for the child's teardown.

**Groups** are `Plugin.group({ id, meta? }, members)`: a plugin that mounts `members` as children and provides nothing. Each member is an entry, `{ plugin, config?, disabled?, … }`, with the options of a mount (CCR-BR-123). The group is removed, disabled, enabled and restarted as one unit, and `requireActive` of its handle goes for every member. A group is sugar over children, not a second mechanism.

**Audit.** Mounting a child and removing it with its parent are consequences of the parent's activation, not operator decisions. With an `AuditSink` wired they are recorded as `system-start` and `system-stop` records whose target is the child and whose `causationId` is, for a mount, the record that began the parent's activation and, for an unmount, the cascade root's record (BEH-BR-126, BEH-BR-190); they are not gated, because approval of a child is approval of the parent's definition ([23 — Audit sink and record](../behaviors/23-audit-sink-and-record.md)).

`install` returns a `PluginHandle` (`state`, `changes`, `requireActive`, `remove`, `restart`) for children and top-level plugins alike. That of a child, a `ChildHandle`, also has `unmount({ context })`: the parent removes what it has mounted without guessing the name under which the host lists it, and never a later child of that name (CCR-BR-078). `PluginHandle.restart` has the same error union as `Host.restart`, including `DrainTimeout | WouldDeadlock` and the GxP errors; this corrects SPEC.md, which listed a narrower union for the handle.

## Alternatives considered

- **Children managed by application code through `Host.install` and finalizers.** Rejected for the three failures above: orphans on a failed build, re-entrant drains, and no ownership in the snapshot.
- **A failing child fails its parent.** Rejected: it couples an optional sub-feature to the parent's availability and turns one bad worker into a cascade. The parent opts into that coupling explicitly with `requireActive`.
- **Unprefixed child IDs.** Rejected: two parents mounting a child with the same local ID would collide (`DuplicatePlugin`), and the ID would not say who owns it.
- **A group with a schema of its own that maps to its members.** Rejected: a plugin with a `config` that calls `Plugin.Runtime.mount` does that already, and the group would no longer be sugar.
- **A group is the same as another by `meta.version` and `meta.digest` alone, like any plugin** (CCR-BR-145). Rejected: whoever changes the `config` of a member and forgets the digest would be told that nothing had changed. A group is compared by its members and by its `meta`.
- **Members given as plugins or as entries.** Rejected: one list with two forms, to save `{ plugin: … }`.
- **Groups as a separate transactional unit.** Rejected: a group with its own lifecycle machine would duplicate the plugin state machine and its operation table. Mounting members as children of a provider-less plugin reuses both.

## Consequences

**Positive**:

- A parent's teardown removes everything it mounted, in dependency order, with no bookkeeping in the parent.
- Ownership is visible: `parentId` in snapshots and `children` in `inspect`.
- One switch (remove, disable, enable, restart) acts on a whole group through the ordinary legality table ([ADR-BR-013](../decisions/013-total-operation-legality.md)).

**Negative**:

- A child's lifetime is bounded by the parent's activation: restarting the parent restarts every child, even an unaffected one.
- A child's private state does not survive the parent's restart; there is no migration of child state.
- Child mounts are driven by plugin code rather than by an operator call, so they are not in the `Operation` list and are not gated. How a child mount and its scope-driven removal appear in the audit trail is a consequence of the parent's operation and is settled by [23 — Audit sink and record](../behaviors/23-audit-sink-and-record.md); this ADR adds no operation.

**Trade-off accepted**: children restart with their parent, at the cost of unnecessary restarts of unaffected children, in exchange for a single ownership rule with no orphans and no re-entrant drains.

**Amendments (2026-11-08)**:

- A child inherits every mandatory interception and may be refused by `allowChildren` or the `AccessPolicy` ([ADR-BR-043](../decisions/043-plugin-principal-and-mandatory-policy.md)).

**Amendments (2026-11-11, CCR-BR-041)**:

- A child whose cleanup fails during a removal not under shutdown — its parent's stop, its sub-scope close, `unmount`, a take-over — is recorded `failed` (cleanup) and then unregistered at once by the system acknowledgement (BEH-BR-047) — no cleanup re-run, a warning log and a `leak-acknowledged` record by `Actor.system` — and still reported (`unmount` returns `CleanupError`, a sub-scope close logs it). No child therefore outlives its parent's activation, and the next activation's mount of the same id succeeds; under shutdown such a child stays registered in the final snapshot, and no activation follows (BEH-BR-105, BEH-BR-121). The cost is that the leak is acknowledged by the system rather than by an operator `remove`; the `leak-acknowledged` record keeps the two apart in the trail, and the regulated user reviews such records (RSK-BR-009).
- A failed activation of the parent (build failure, `buildTimeout`, a runtime failure while `starting`) removes the children it mounted as the parent's stop, on a path with no caller (`drainTimeout`, revoking), so a parent that fails mid-build leaves no child installed (BEH-BR-121, BEH-BR-125).

**Amendments (2026-12-31, CCR-BR-172)**:

- What a plugin does with its children is `mount` and `unmount`. Until now the first was `install`, the name of a method of the host that does something else: it is not bound to a scope, waits, and takes a context.

## References

- Behaviours: [14 — Children and groups](../behaviors/14-children-and-groups.md), [03 — Installation](../behaviors/03-installation.md), [06 — Removal](../behaviors/06-removal.md)
- Invariants: [INV-BR-005](../invariants.md#inv-br-005-dependents-stop-before-their-providers), [INV-BR-014](../invariants.md#inv-br-014-every-activation-gets-a-fresh-scope-and-memo-map)
- Requirements: [URS-BR-017](../urs.md#urs-br-017-bind-sub-plugins-to-the-lifetime-of-a-parent)
- Decisions: [ADR-BR-010](../decisions/010-cordis-parity.md), [ADR-BR-013](../decisions/013-total-operation-legality.md), [ADR-BR-019](../decisions/019-realms-are-resolution-namespaces.md), [ADR-BR-043](../decisions/043-plugin-principal-and-mandatory-policy.md)
- Source: `docs/SPEC.md` — "Plugin handles, children and groups"
