# ADR-BR-016: Re-entrancy is detected through a carried reference

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-ADR-016                                              |
> | Revision       | 0.13                                                          |
> | Effective Date | — (pending approval)                                         |
> | Status         | Proposed                                                     |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Architecture Decision Record                                 |
> | Change History | 0.13 (2026-12-30): `requireActive` of a handle (CCR-BR-146)<br>0.12 (2026-12-29): a plugin that drains for a call that waits for the caller; who uses a contribution carries its plugin (CCR-BR-116) (CCR-BR-109)<br>0.11 (2026-12-29): `awaitActive` (CCR-BR-101)<br>0.10 (2026-12-29): `unmount` belongs to the handle of a child (CCR-BR-078)<br>0.9 (2026-12-28): The references hold `PluginId` records, not canonical-key strings (CCR-BR-047)<br>0.8 (2026-11-11): `background` and `whenAvailable` fibers inherit a scoped lease the forking fiber held (C8) (SPEC-AUDIT-09) (CCR-BR-041)<br>0.7 (2026-11-11): a scoped `lease(keys)` puts the provider in the acquiring fiber's `HeldPlugins` for the lease's scope (C5); `unmount` decides on either reference (CL5) (SPEC-AUDIT-08) (CCR-BR-040)<br>0.6 (2026-11-11): `Plugin.Runtime.unmount` raises `WouldDeadlock` whenever the caller holds a lease in the child's removal set (the child and its dependents, transitively), whatever removal is under way; the finalizer reads the same set from its own and inherited leases (H1, C1, CL7) (SPEC-AUDIT-07) (CCR-BR-039)<br>0.5 (2026-11-11): `Plugin.Runtime.unmount` raises `WouldDeadlock` at the call, before any wait; a sub-scope finalizer never raises it (C3, C1) (SPEC-AUDIT-06) (CCR-BR-038)<br>0.4 (2026-11-10): Plugins in `HeldPlugins` and `CurrentTransition` are named by the canonical key `JSON.stringify([realm, id])`, `WouldDeadlock` carries `realm` (C1); the claim that splitting the reference changes nothing names its exceptions, the `emit` listener and the record-less refused `shutdown` (CL8); the untracked forked fiber that keeps `CurrentTransition` is a stated limit (C2) (CCR-BR-036)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-adr-016) |

---

## Context

Bounded leases ([ADR-BR-015](../decisions/015-leases-one-primitive.md)) create a self-deadlock. A callback running under a lease on plugin *P* calls `remove(P)`. The removal waits for every lease on *P* to drain, including the one held by the very fiber that is waiting. The callback can never return. The drain limit eventually fails the call with `DrainTimeout`, but only after the full limit, with a misleading error, and never if the drain is `"forever"`.

The same happens indirectly: removing a provider *Q* that *P* depends on must stop *P* first, which drains *P*'s leases; and `awaitIdle` from inside the callback waits for transitions that wait for the callback.

A lease callback is not the only code that runs inside a plugin's transition and can call the host. *P*'s `build` runs inside *P*'s build step, and a finalizer of *P*'s activation scope runs inside *P*'s stop step. A `restart(P)` from the build, or a `remove(Q)` of a provider of *P* from a finalizer, waits for the very transition step that is waiting for the calling fiber (CCR-BR-008 review of [ADR-BR-038](../decisions/038-cross-plugin-stop-ordering.md)).

These waits are the caller's own fault and are fully determined at call time, if the host can know which plugins the calling fiber holds.

## Decision

- A fiber that holds a lease on a plugin carries the held plugins in a `Context.Reference<HashSet<PluginId>>` with identifier `@bridger/core/HeldPlugins` (default: the empty set), each named by its record `{ id, realm }` (the default realm spelled "default"; a JSON string until CCR-BR-047, which every reader had to parse), since a plugin's identity is the pair (id, realm) ([17 — Realms and interception](../behaviors/17-realms-and-interception.md), BEH-BR-147; CCR-BR-036). Forked fibers inherit it, and the supervised child of `use`/`useAll` inherits it from the caller; a scoped `lease(keys)` adds the provider to the acquiring fiber's reference for the life of the lease's scope, restored when that scope closes, so fibers it forks afterwards inherit it ([09 — Leases](../behaviors/09-leases.md), BEH-BR-083; CCR-BR-040). A fiber that uses an entry of a `ContributionRegistry` carries the plugin that added it (CCR-BR-116).
- A call from such a fiber that would wait for a held plugin *P* to drain fails immediately with `WouldDeadlock { id, realm }`; checks compare both fields, so a lease on `repo` in one realm never refuses an operation on `repo` in another. This covers `remove`, `replace`, `restart`, `reconfigure` and `disable` of *P*; `retry` and `enable` of *P* while a system stop of *P* runs, which they wait for ([08 — Operation legality](../behaviors/08-operation-legality.md), BEH-BR-073); the same stopping operations on any provider whose stop must first stop *P* (because *P* depends on it, directly or transitively); the same operations on a plugin that drains for a call about such a provider or about *P*, since nothing of that call closes before *P* has drained (CCR-BR-109); `awaitIdle`; and `ChildHandle.unmount` of a child whose removal set — the child and every plugin its removal stops first, its dependents transitively, the set guarded for the stopping calls — holds *P* — in either reference (CCR-BR-040) — decided at the call before any wait and writing no record, whatever removal is under way or would begin ([14 — Children and groups](../behaviors/14-children-and-groups.md), BEH-BR-126; CCR-BR-038, CCR-BR-039). A sub-scope finalizer, which can neither fail nor be interrupted, never raises it: with such a lease, its own or inherited from the fiber that forked it, it does not wait for the child's removal (BEH-BR-121).
- A fiber running *P*'s `build` or `load`, or one of *P*'s finalizers, carries *P*'s `PluginId` in a reference of its own, `Context.Reference<Option<PluginId>>` with identifier `@bridger/core/CurrentTransition` (default: none; set by core, and exported only so that a companion can carry it across a hand-off on the rules that apply to `HeldPlugins`), and so does every fiber it forks and awaits before returning. `HeldPlugins` keeps leases only. Fibers forked into the activation scope (`background`, `whenAvailable`) carry no plugin in `CurrentTransition` and only the leases they hold in `HeldPlugins` — a scoped `lease(keys)` admitted to the forking fiber before the fork included, which they inherit (BEH-BR-083; CCR-BR-041): they outlive the build and are not part of its transition step. A mutating call from a fiber carrying *P* in either reference that would wait for *P* to drain or for a transition step of *P* fails with `WouldDeadlock { id, realm }` in the same way, so for every call but `shutdown` the two references are read together and what is refused is what one reference refused before (CCR-BR-035) — with one exception: an `emit` listener, which the dispatcher does not await, inherits `HeldPlugins` but carries no plugin in `CurrentTransition` ([16 — Event bus](../behaviors/16-event-bus.md), BEH-BR-144), so a listener of an event emitted from *P*'s build, `load` or finalizer is no longer refused for *P*; it does not hold up *P*'s step, so its call waits without a cycle.
- **`shutdown` reads `CurrentTransition` only.** A `shutdown` from a fiber carrying *P* in `CurrentTransition` fails at once with `WouldDeadlock { id, realm }` naming *P*, after attribution and before its `requested` record: it writes no record, begins nothing and does not join a shutdown in progress ([12 — Shutdown and Hosting](../behaviors/12-shutdown-and-hosting.md), BEH-BR-105; [22 — Attributable Operations](../behaviors/22-attributable-operations.md), BEH-BR-188). A lease holder's `shutdown` is not refused: the overall shutdown limit takes its lease back and ends its wait.
- **When it is checked.** For every mutating call but `shutdown`, the check runs at step 7 of BEH-BR-188, before the call waits for anything, and again at the linearization point immediately before the intent is recorded, because whether the call joins or supersedes an operation in flight — and so waits for that operation's stop — is known only there. `shutdown`'s check depends on the calling fiber alone and runs before its `requested` record, as above.
- **`requireActive`** fails in the same way once the awaited plugin can become `active` only after the caller is done: because its own build or stop, or that of a provider it waits for, needs *P* to be let go. It is checked when the call is made and after every change, since the stop that closes the cycle can begin during the wait (CCR-BR-101).
- `use` of other services remains allowed.
- **Limit.** The check follows the carried references only. A fiber a build, `load` or finalizer forks without awaiting it, outside `background` and `whenAvailable` (`forkScoped`, `forkDaemon`), keeps *P* in `CurrentTransition` for life, since the host does not track it; its guarded calls on *P*, its `awaitIdle` and its `shutdown` are refused after the step has returned, a false positive stated as a limit ([09 — Leases](../behaviors/09-leases.md), BEH-BR-088; CCR-BR-036). A wait that goes through another fiber that does not inherit the reference (a callback, build or finalizer that hands work to a queue worker which then calls `remove`, or awaits a fiber started elsewhere) cannot be detected. Such a cycle can be closed only by code that runs inside a lease, a build or a finalizer and calls the host; within the fiber tree the reference catches it, and a hand-off to another fiber remains the residual of [RSK-BR-011](../gxp/03-risk-assessment.md#rsk-br-011), bounded by the drain limits and `buildTimeout`, exactly as for any stuck lease or build.

## Alternatives considered

- **A host-wide wait-for graph with cycle detection.** Rejected: it would have to track every await across every fiber, which Effect does not expose, and would cost on every call.
- **Tracking fiber IDs instead of a reference.** Rejected: forked fibers have new IDs, so a callback that forks and awaits would escape the check; an inherited reference follows the fiber tree naturally.
- **No detection; rely on `DrainTimeout`.** Rejected: the failure arrives late, names the wrong cause, and never arrives under `drain: "forever"`.
- **Carry the reference only in lease callbacks** (the first version of this decision). Rejected: a build or a finalizer that calls the host closes the same cycle, and would be caught only by `buildTimeout` or a drain limit, late and under the wrong error.
- **Check only once, at step 7.** Rejected: a call that turns out to join an operation in flight on a held plugin would wait for that operation's stop, and the join is decided only at the linearization point.
- **One reference for leases and transition steps** (this decision until CCR-BR-035). Rejected: `shutdown` must refuse a build, `load` or finalizer and allow a lease callback, and one set cannot tell the two apart. Every other guarded call treats both alike, so splitting the reference changes nothing for them, except for an `emit` listener, which carries `HeldPlugins` but not `CurrentTransition` and is no longer refused for the plugin whose step emitted; and a refused `shutdown` now writes no record, where a call refused at step 7 writes a `requested` and a `failed` record.
- **Decide `shutdown`'s `WouldDeadlock` at step 7, after its `requested` record, like the others.** Rejected: at step 7 a shutdown on a closing host joins the one in progress, and a refused shutdown must not wait for it; the answer depends on the calling fiber only, so nothing is gained by deciding it later.

## Consequences

**Positive**:

- The common self-deadlock fails at once, with an error naming the plugin, whether it starts in a lease callback, a build, a `load` or a finalizer.
- The same carried-reference pattern serves `@bridger/core/ActivePlugin` and `@bridger/core/CurrentActor`.

**Negative**:

- Detection is incomplete by design: cross-fiber hand-offs are invisible to it.
- `awaitIdle` cannot be called from inside a lease callback, a build, a `load` or a finalizer; `shutdown` cannot be called from a build, a `load` or a finalizer.

**Trade-off accepted**: detection limited to the fiber tree, with `DrainTimeout` and `buildTimeout` as the backstops, in exchange for a check that is cheap and exact for the cases it covers.

## References

- Behaviours: [09 — Leases](../behaviors/09-leases.md), [08 — Operation legality](../behaviors/08-operation-legality.md), [12 — Shutdown and hosting](../behaviors/12-shutdown-and-hosting.md), [22 — Attributable operations](../behaviors/22-attributable-operations.md)
- Invariants: [INV-BR-016](../invariants.md#inv-br-016-a-re-entrant-wait-fails-fast), [INV-BR-017](../invariants.md#inv-br-017-every-drain-is-bounded-unless-declared-forever)
- Risks: [RSK-BR-011](../gxp/03-risk-assessment.md#rsk-br-011)
- Decisions: [ADR-BR-015](../decisions/015-leases-one-primitive.md), [ADR-BR-008](../decisions/008-error-taxonomy.md), [ADR-BR-038](../decisions/038-cross-plugin-stop-ordering.md)
- Source: `docs/SPEC.md` — "Leases: limits, supervision and re-entrancy" (Re-entrancy)
