# ADR-BR-017: Three runtime failure signals and one transition

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-ADR-017                                              |
> | Revision       | 0.10                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Proposed — amended by ADR-BR-053                             |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Architecture Decision Record                                 |
> | Change History | 0.10 (2026-12-30): a health check is asked for in the build (CCR-BR-155)<br>0.9 (2026-12-29): A runtime failure cannot be undone, unlike the stop of a call (CCR-BR-109); `schedule` beside `onFailure: "restart"` (CCR-BR-115)<br>0.8 (2026-12-29): The restart schedule is part of `onFailure` (CCR-BR-076)<br>0.7 (2026-12-28): A check may use what the plugin provides (CCR-BR-053)<br>0.6 (2026-11-11): Exit from `failed` names shutdown's unregistration (CL4) (SPEC-AUDIT-05) (CCR-BR-037)<br>0.5 (2026-11-10): Amended by ADR-BR-053 marked: a refused background restart stops the plugin into `disabled` (C22) (CCR-BR-034)<br>0.4 (2026-10-03): An exhausted restart schedule fails the plugin; an in-flight health check never delays a drain (G17) (consistency pass) (CCR-BR-013)<br>0.3 (2026-10-02): Dependents' stops in a runtime failure are a cascade with no caller: they revoke and never park, and resume a parked stop; only stops under an operator's cascade park; second pass: an ended intent gets its `intent-ended` record, a wait on a build continues under `buildTimeout` (CCR-BR-008)<br>0.2 (2026-10-02): Consistency fixes from independent review (CCR-BR-002)<br>0.1 (2026-10-02): Initial draft (CCR-BR-001) |

---

## Context

A plugin can fail after it became `active`: a background consumer dies, a connection it depends on stops answering, or the plugin itself detects an unrecoverable condition. If the host does not see this, the plugin stays `active` in every snapshot while serving nothing ([RSK-BR-016](../gxp/03-risk-assessment.md#rsk-br-016)).

The ways a failure can be detected differ (a fiber exits, a probe stops succeeding, the plugin says so), but what must follow is the same: stop handing out the service, stop dependents, let in-flight calls finish within a bound, close the scope, and show the failure. Three signals with three different consequences would give adapters three failure models and operators three recovery rules.

There is also no caller. A runtime failure is not an operation; if draining its leases times out, there is nobody to receive `DrainTimeout`.

## Decision

**Three signals** (SPEC.md "Runtime failure and health"):

1. **Supervised background work.** `Plugin.Runtime.background(name, effect, options?)` forks `effect` into the activation scope (`Effect.forkIn`). `onFailure` is `"fail-plugin"` (default; reports through `reportFailure`), `"restart"` (retries that fiber without changing plugin state, on the `schedule` given beside it, or a bounded default; an exhausted schedule is handled as `"fail-plugin"`; no other `onFailure` takes a `schedule`, CCR-BR-115) or `"ignore"`. Fibers forked without `background` are not tracked. `whenAvailable` uses the same policy, without a `schedule`.
2. **Health check.** If the build asks for one with `checkHealth` (CCR-BR-155), `check` runs every `every`, bounded by `timeout`, only while the plugin is `active`, in its activation scope, against its captured services and those it provides (CCR-BR-053). A timeout counts as a failed check. `failureThreshold` consecutive failures is a runtime failure; fewer show `health: "degraded"`. A check is a short lease on the plugin itself, so the scope never closes under a running check; when a stop begins, or the plugin otherwise leaves `active`, an in-flight check is interrupted, its lease ends at once, and it is not counted (BEH-BR-092). Checks are not transitions; `awaitIdle` ignores them.
3. **`Plugin.Runtime.reportFailure(cause)`**: immediate runtime failure.

**One transition.** The plugin is marked failing (hidden from new consumers; new leases and dependents blocked), its dependents stop first, its leases drain under the normal drain limit, its scope closes, and it ends `failed` with `failure.phase = "runtime"`. If the drain limit expires, the host revokes the remaining leases (`LeaseRevoked`, event `lease-revoked`) and completes the transition, so a failing plugin cannot hold the host hostage. The transition can never be undone: where a stop that a call asks for first drains and can go back until everything has drained, this one begins past that point, as there is no working plugin to go back to ([08 — Operation legality](../behaviors/08-operation-legality.md), BEH-BR-074; CCR-BR-109).

**Dependents: a cascade with no caller.** The dependents' stops that a runtime failure requires are a cascade whose root has no caller ([ADR-BR-038](../decisions/038-cross-plugin-stop-ordering.md)). They drain under `BridgerOptions.drainTimeout` and, on expiry, revoke the remaining leases of the dependents too; they never park. Where such a cascade waits for a dependent's running build, an expiry continues the wait under `buildTimeout`. A dependent whose stop was already parked is resumed under the same limit and revoked on expiry, and a parked operator intent on it ends there, with an `intent-ended` record caused by the `runtime-failure` record, its reservations released and its override changes reverted ([08 — Operation legality](../behaviors/08-operation-legality.md), BEH-BR-080). The system records of these stops carry the `runtime-failure` record as `causationId` ([22 — Attributable operations](../behaviors/22-attributable-operations.md), BEH-BR-190). Revoking without a caller is safe to decide here only because nobody can be told `DrainTimeout`: a dependency-loss stop whose cascade root is an operator call drains under that call's options and on expiry is undone, parked or revoked, as they say (BEH-BR-074, BEH-BR-079), and an operator call that meets a running system stop waits for it before its intent, while one that meets a parked system stop resumes it or is refused (BEH-BR-073).

**Exit is explicit.** The plugin stays `failed` until `retry`, `restart`, `replace`, `reconfigure`, `disable` or `remove` ([ADR-BR-005](../decisions/005-failure-is-sticky.md)), or until shutdown unregisters it — the one exit that is not an operation ([10 — Runtime failure and health](../behaviors/10-runtime-failure-and-health.md), BEH-BR-096; [12 — Shutdown and hosting](../behaviors/12-shutdown-and-hosting.md), BEH-BR-105). SPEC.md's runtime-failure section omits `disable`; it is included here, consistent with SPEC.md's state rules.

**Attribution.** A runtime failure, a forced `lease-revoked` and a `health-degraded` change are system transitions: with an `AuditSink` wired they are audited with `Actor.system` and a `causationId`, or none for a root system record (a failure the plugin reports or a health check entering `degraded` has no cause in the trail), and they are never gated ([ADR-BR-029](../decisions/029-attributable-mutations.md), [ADR-BR-032](../decisions/032-operation-gate.md)).

## Alternatives considered

- **A distinct state or path per signal.** Rejected: three failure models for adapters and operators, with no behavioural difference worth the cost.
- **Restarting the plugin automatically on runtime failure.** Rejected: it is an automatic retry of `build` ([ADR-BR-005](../decisions/005-failure-is-sticky.md)).
- **Closing the scope immediately, without draining.** Rejected: a provider would close mid-call ([RSK-BR-001](../gxp/03-risk-assessment.md#rsk-br-001)).
- **Draining without a bound.** Rejected: the failing plugin's stuck callers would block the host indefinitely.
- **Counting an interrupted health check as a failure.** Rejected: a check interrupted because the plugin was being removed says nothing about health.

## Consequences

**Positive**:

- Every detected runtime failure produces the same visible, sticky state.
- A failing plugin, and every dependent its failure stops, is fully stopped in bounded time unless `drainTimeout` is declared `"forever"` (BEH-BR-095), given finalizers that return: the core does not bound a finalizer's running time.

**Negative**:

- Revocation at the drain limit can interrupt in-flight work of a failing plugin and of its dependents; external effects are not undone.
- A parked operator intent on a dependent is ended, not completed, by the failure's cascade; the operator re-issues it.
- Work forked outside `background` is invisible to the host.

**Trade-off accepted**: forced revocation of a failing plugin's callers at the drain limit, in exchange for a single failure model and a host that cannot be held hostage by a failing plugin.

**Amendments (2026-11-10)**:

- `"restart"` no longer always leaves plugin state unchanged. With a `RefusalList` wired and a digest declared, the list is consulted before each restart of the fiber; a refusal leaves the fiber stopped and stops the plugin into `disabled` with reason "refused-digest", dependents first and revoked at the drain limit as on a path with no caller ([ADR-BR-053](./053-refusal-list.md); [10 — Runtime failure and health](../behaviors/10-runtime-failure-and-health.md), BEH-BR-090; [28](../behaviors/28-plugin-principal-and-mandatory-policy.md), BEH-BR-267) (CCR-BR-034).

## References

- Behaviours: [10 — Runtime failure and health](../behaviors/10-runtime-failure-and-health.md), [09 — Leases](../behaviors/09-leases.md), [22 — Attributable operations](../behaviors/22-attributable-operations.md)
- Invariants: [INV-BR-005](../invariants.md#inv-br-005-dependents-stop-before-their-providers), [INV-BR-006](../invariants.md#inv-br-006-a-leased-provider-does-not-close-under-its-lease), [INV-BR-007](../invariants.md#inv-br-007-failure-is-sticky), [INV-BR-017](../invariants.md#inv-br-017-every-drain-is-bounded-unless-declared-forever)
- Requirements: [URS-BR-006](../urs.md#urs-br-006-recover-from-failure-explicitly-and-never-silently)
- Risks: [RSK-BR-016](../gxp/03-risk-assessment.md#rsk-br-016), [RSK-BR-015](../gxp/03-risk-assessment.md#rsk-br-015)
- Decisions: [ADR-BR-005](../decisions/005-failure-is-sticky.md), [ADR-BR-015](../decisions/015-leases-one-primitive.md), [ADR-BR-029](../decisions/029-attributable-mutations.md), [ADR-BR-038](../decisions/038-cross-plugin-stop-ordering.md)
- Source: `docs/SPEC.md` — "Runtime failure and health", "State and lifecycle"
- Amended by: [ADR-BR-053](./053-refusal-list.md) — a refused background restart stops the plugin into `disabled` (CCR-BR-026).
