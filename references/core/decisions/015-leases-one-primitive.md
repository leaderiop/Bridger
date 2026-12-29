# ADR-BR-015: Leases are one bounded primitive with a supervised child

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-ADR-015                                              |
> | Revision       | 0.10                                                          |
> | Effective Date | — (pending approval)                                         |
> | Status         | Proposed                                                     |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Architecture Decision Record                                 |
> | Change History | 0.10 (2026-12-29): one limit for the whole call, `onDrainTimeout` in place of `force`, and undoing as the default; an error says what its lease was on (CCR-BR-116) (CCR-BR-109)<br>0.9 (2026-12-29): the realm is that of the handle (CCR-BR-086)<br>0.8 (2026-12-29): `unmount` belongs to the handle of a child (CCR-BR-078)<br>0.7 (2026-12-28): `lease` takes and returns a record (CCR-BR-072)<br>0.6 (2026-11-11): Consequences: a sub-scope close or unmount follows the limits of the parent's stop or of shutdown from the revision either begins (C2) (SPEC-AUDIT-08) (CCR-BR-040)<br>0.5 (2026-11-11): the no-caller paths name a sub-scope close or unmount that takes over a stop begun outside the parent's stop, draining or parked, and the parent's stop has begun from the revision it becomes `stopping` (C3, C4) (SPEC-AUDIT-07) (CCR-BR-039)<br>0.4 (2026-11-11): The paths with no caller name the refused background restart and a child's sub-scope close or unmount (CL3); `DrainTimeout` carries `realm` (C2) (SPEC-AUDIT-05) (CCR-BR-037)<br>0.3 (2026-10-03): Scoped-lease revocation interrupts the acquiring fiber (G12, BEH-BR-086); paths with no caller revoke without `force` (consistency pass) (CCR-BR-013)<br>0.2 (2026-10-02): `DrainTimeout` fields and parking aligned with BEH-BR-074 and BEH-BR-085; second pass: `id` also names a dependent whose build the call waited for, every unsettled stop of a failing call parks, shutdown never parks (CCR-BR-008)<br>0.1 (2026-10-02): Initial draft (CCR-BR-001) |

---

## Context

A caller that obtains a plugin's service and then calls it must not have the provider's scope closed in the middle of the call ([RSK-BR-001](../gxp/03-risk-assessment.md#rsk-br-001)). So removal must wait for in-flight calls: a lease. But a lease held by a stuck callback would then block removal, replacement and shutdown forever, so leases must be bounded, and a bound that is reached must be able to end the callback.

Ending a callback means interrupting a fiber. If the callback runs on the caller's own fiber, the host would interrupt the caller: a request handler, a UI action, a fiber with its own unrelated work and finalizers. The host must be able to stop the leased work without reaching into the caller.

SPEC.md also offers three entry points: `use` (one key, one callback), `useAll` (several keys, one callback) and `lease` (several keys, for the life of a `Scope`). If each had its own admission, drain and revocation logic, they would drift apart.

## Decision

1. **One primitive.** `lease(keys)`, of the host or of a `RealmHandle` (CCR-BR-086), is the primitive: all-or-nothing, it returns the services, each under the name the caller gave its key, for the lifetime of the caller's `Scope` and releases them when the scope closes; if any key is unavailable it fails with `ServiceUnavailable`, or with `KeyMismatch` when it is another key object than the provider's (CCR-BR-113), and holds nothing. `use` and `useAll` are `Effect.scoped(lease(keys))` plus a supervised child: the callback runs via `Effect.forkChild` and the caller joins it. There is one admission, drain and revocation path.
2. **Canonical order.** Multi-key leases are acquired in a canonical key order, so two concurrent `useAll` calls cannot deadlock each other.
3. **Bounded drain.** `remove`, `replace`, `restart`, `reconfigure` and `disable` wait up to `drain` (default the host's `drainTimeout`, 30 seconds), once for the whole call, until neither the plugin nor any plugin that has to stop with it is in use. Nothing closes before that ([ADR-BR-038](../decisions/038-cross-plugin-stop-ordering.md)), so at the limit everything can still be taken back. `drain: "forever"` is allowed only when written explicitly.
4. **The caller says what the limit means.** `onDrainTimeout` ([08 — Operation legality](../behaviors/08-operation-legality.md), BEH-BR-074) is one of:
   - "abort", the default: the plugin and all that stopped for the call run on, in the activations they had, and the call fails with `DrainTimeout`. Where a plugin cannot run on, because a provider or its parent stops too, it is parked;
   - "park": the plugin and all that stopped for the call stay `stopping`, hidden from new consumers, until a call, a cascade or shutdown resumes them, and the call fails with `DrainTimeout`. It is for the operator who means to repeat the call, which then has only the old callers to wait for;
   - "revoke": the host interrupts the remaining callbacks, waits for their finalizers, and goes on. Interrupted callbacks fail with `LeaseRevoked { of }`. A revocation is *reported* as a host event (`lease-revoked`); with an `AuditSink` wired it is *also* an audit record (system transition `lease-revoked`). (SPEC.md said "audited as a host event"; a host event is a diagnostic, not an audit record, so the wording is corrected.) Interruption does not undo external effects.

   `DrainTimeout { id, realm, leases, target?, stop }` names the plugin that held the call up (`leases` 0 when the call was waiting for its build), `target` the plugin the call named, as `{ id, realm }`, when that differs (CCR-BR-037), and `stop` what became of the stop. Paths with no caller revoke at the limit, since there is nobody to tell ([ADR-BR-017](../decisions/017-runtime-failure-one-transition.md)); shutdown revokes only once its overall limit has passed.
5. **Supervised child edge rules.** The host never interrupts the caller's own fiber. If the caller is interrupted while the callback runs, the host interrupts the child, awaits its finalizers, and only then releases the lease. The child inherits the caller's fiber references (span, log annotations, `@bridger/core/HeldPlugins`, `@bridger/core/CurrentActor`) and `R` environment. The callback's own failures and defects propagate unchanged; `LeaseRevoked` and `LeaseTimeout` appear only when the host interrupted the child. Fibers the callback forks outside the child's scope are not leased.
6. **Per-call timeout.** `options.timeout` bounds one callback; expiry interrupts the child and fails with `LeaseTimeout { of?, timeout }`, `of` naming what the lease was on by `{ kind, id }` as in `LeaseRevoked` (built on `Effect.timeoutOrElse` over the supervised child).
7. **Scoped leases** follow the same rules; the revocation of a scoped lease interrupts the fiber that acquired it, and with it the fibers forked under the lease (BEH-BR-086); a holder for whom that is unacceptable uses `use` or `useAll`.
8. **Who uses a contribution holds its plugin.** A use of a `ContributionRegistry` entry is a lease on the plugin that added it as well, so its stop waits for the use, and its undoing counts for both (CCR-BR-116; [09 — Leases](../behaviors/09-leases.md), BEH-BR-088).

## Alternatives considered

- **Reference counting on the caller's fiber, no child.** Rejected: a revocation would have to interrupt the caller's own fiber and everything else it was doing.
- **Unbounded drain by default.** Rejected: one stuck callback would hold removal and shutdown hostage ([INV-BR-017](../invariants.md#inv-br-017-every-drain-is-bounded-unless-declared-forever)).
- **Park at the limit, always** (this decision until CCR-BR-109). Rejected: see Consequences.
- **`force: boolean`** (until CCR-BR-110). Rejected: it could say "interrupt" and "do not", and the third answer, "leave it as it was", had no name.
- **No leases; trust callers.** Rejected: a provider could close mid-call, and nothing would show it.
- **Separate mechanisms for `use`/`useAll` and `lease`.** Rejected: two paths for admission, drain and revocation would diverge.

## Consequences

**Positive**:

- No provider closes under an admitted call unless the drain limit is reached and "revoke" was chosen, or the path has no caller (runtime failure, a refused background restart — a refused `whenAvailable` re-run included — a cascade with no caller, the overall shutdown limit, and a child's sub-scope close or `ChildHandle.unmount` that removes the child itself or takes over a stop of it begun outside its parent's stop, draining or parked; one that waits for a removal its parent's stop or shutdown began — from the revision in which the parent becomes `stopping` or shutdown begins — follows that stop's or shutdown's limits, BEH-BR-121).
- Every drain ends, either in success, `DrainTimeout`, or a reported revocation.
- A call that fails with `DrainTimeout` has interrupted nobody and closed nothing; unless it says otherwise it has changed nothing.

**Negative**:

- A service reference or task that escapes the callback is not protected; TypeScript cannot prevent it.
- Each `use` costs a child fiber.
- A revocation can interrupt a write halfway ([RSK-BR-015](../gxp/03-risk-assessment.md#rsk-br-015)); regulated consumers choose drain limits that make revoking exceptional, and make writes idempotent or transactional.
- A plugin that nobody uses stays open, hidden, until the last lease on any plugin of its set has ended.

**What the earlier choice cost**: until CCR-BR-109 a call that ran out of time left its plugin parked, hidden and out of service, until an operator noticed, and the dependents had closed for nothing by then, so that taking the stop back meant building them again, or was refused when a child had gone. The limit also counted anew for each plugin on the path, so a caller that wrote ten seconds could wait for a minute.

**Trade-off accepted**: an extra fiber per call and an unprotected escape hatch, in exchange for leases that are always bounded and a revocation that never reaches the caller's own fiber under `use` or `useAll`.

## References

- Behaviours: [09 — Leases](../behaviors/09-leases.md), [06 — Removal](../behaviors/06-removal.md), [10 — Runtime failure and health](../behaviors/10-runtime-failure-and-health.md)
- Invariants: [INV-BR-005](../invariants.md#inv-br-005-dependents-stop-before-their-providers), [INV-BR-006](../invariants.md#inv-br-006-a-leased-provider-does-not-close-under-its-lease), [INV-BR-017](../invariants.md#inv-br-017-every-drain-is-bounded-unless-declared-forever)
- Requirements: [URS-BR-005](../urs.md#urs-br-005-never-lose-a-provider-in-the-middle-of-a-call), [URS-BR-002](../urs.md#urs-br-002-remove-or-replace-a-plugin-safely-while-it-is-in-use)
- Risks: [RSK-BR-001](../gxp/03-risk-assessment.md#rsk-br-001), [RSK-BR-015](../gxp/03-risk-assessment.md#rsk-br-015)
- Decisions: [ADR-BR-016](../decisions/016-reentrancy-detection.md), [ADR-BR-017](../decisions/017-runtime-failure-one-transition.md), [ADR-BR-024](../decisions/024-shared-state-helpers.md)
- Source: `docs/SPEC.md` — "Leases: limits, supervision and re-entrancy", "Host interface" (`use`, `useAll`, `lease`)
