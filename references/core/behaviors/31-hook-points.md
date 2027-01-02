# 31 — Selecting an Implementation

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-BEH-31                                               |
> | Revision       | 0.22                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.22 (2027-01-02): BEH-BR-307: `Selector` and `NoImplementation` withdrawn (CCR-BR-226)<br>0.21 (2026-12-30): hook points withdrawn, BEH-BR-307 stays (CCR-BR-148)<br>0.20 (2026-12-29): BEH-BR-299: the bus orders by id as well (CCR-BR-121)<br>0.19 (2026-12-29): BEH-BR-307: a `Selector` beside the `Broker` of 19 (CCR-BR-116)<br>0.19 (2026-12-29): BEH-BR-299: a dispatch holds the plugins of its contributions, whose stop waits for it (CCR-BR-116)<br>0.18 (2026-12-29): `DeclaredContribution.owner` (CCR-BR-106)<br>0.17 (2026-12-27): BEH-BR-309 a declared veto of any plugin that is not active is decided, never absent; status "inactive"; Settled (5) closes URS gap G64 (CCR-BR-043)<br>0.16 (2026-11-22): BEH-BR-306: the dispatch input is deep-frozen for every phase (improvement report 06, S28)<br>0.15 (2026-11-22): BEH-BR-297 the roles a point serves are its type arguments, listed in the event catalog and checked at a `register` call (improvement report 05 R6)<br>0.14 (2026-11-22): BEH-BR-297 `allowSkipOnVeto`: a point with codes whose `onError` lets a veto fail open must state it; the option defaults table (improvement report 04, R5, EV-10)<br>0.13 (2026-11-11): Settled (2) the loader's kill switch removes a revoked plugin only when it is of its scope and reports it otherwise (loader BEH-LD-031) (CL3) (SPEC-AUDIT-08) (CCR-BR-040)<br>0.12 (2026-11-11): BEH-BR-298 Settled (2): the loader's kill switch removes a revoked plugin with `Host.remove`, not through `reconcile` (CL12) (SPEC-AUDIT-07) (CCR-BR-039)<br>0.11 (2026-11-11): BEH-BR-302 `settle` runs in a hook-point-supervised fiber that the dispatch never awaits; BEH-BR-303 Settled (4) (C8) (SPEC-AUDIT-05) (CCR-BR-037)<br>0.10 (2026-11-10): BEH-BR-306 a hook inherits `CurrentTransition` beside `HeldPlugins` (H1) (CCR-BR-035)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-beh-31) |

---

Several plugins can implement one contract: three suppliers behind one
ordering API, chosen per branch. One key has one provider
([ADR-BR-003](../decisions/003-one-provider-per-key-per-realm.md)), so the
provider is a registry, the implementations contribute to it, and the
caller or a `Broker` picks one for a call (BEH-BR-307).

This file used to specify hook points as well: a dispatch of its own for a
decision that several plugins take. They are withdrawn before any code
existed ([ADR-BR-057](../decisions/057-decisions-are-asked-of-a-registry.md)).
Such a decision is asked of a contract registry with `Proposals.decide`
([26 — Versioned Contracts](./26-versioned-contracts.md), BEH-BR-237). The
numbers BEH-BR-297–306 and BEH-BR-308–312 stay reserved, each with what
applies instead.

Source: `packages/core/src/ContributionRegistry.ts`, `packages/core/src/Broker.ts`. The required acceptance
check is 80 of BEH-BR-184 ([21 — Testing Host](./21-testing-host.md)).

## BEH-BR-297: A hook point is a helper over a registry, outside the Host

> **Withdrawn:** by CCR-BR-148; replaced by [BEH-BR-237](./26-versioned-contracts.md).
> **See:** [ADR-BR-057](../decisions/057-decisions-are-asked-of-a-registry.md)

```
REQUIREMENT: BEH-BR-297 is withdrawn. It MUST NOT be implemented, cited as a
             requirement or reused; BEH-BR-237 applies instead.
```

## BEH-BR-298: Registration declares a role and is admitted by the application's rule

> **Withdrawn:** by CCR-BR-148; replaced by [BEH-BR-264](./28-plugin-principal-and-mandatory-policy.md).
> **See:** [ADR-BR-057](../decisions/057-decisions-are-asked-of-a-registry.md)

```
REQUIREMENT: BEH-BR-298 is withdrawn. It MUST NOT be implemented, cited as a
             requirement or reused; BEH-BR-264 applies instead.
```

## BEH-BR-299: Order is priority then id, over the view at the start of the dispatch

> **Withdrawn:** by CCR-BR-148; replaced by [BEH-BR-236](./26-versioned-contracts.md).
> **See:** [ADR-BR-057](../decisions/057-decisions-are-asked-of-a-registry.md)

```
REQUIREMENT: BEH-BR-299 is withdrawn. It MUST NOT be implemented, cited as a
             requirement or reused; BEH-BR-236 applies instead.
```

## BEH-BR-300: The veto phase — the first admitted veto decides

> **Withdrawn:** by CCR-BR-148; replaced by [BEH-BR-237](./26-versioned-contracts.md).
> **See:** [ADR-BR-057](../decisions/057-decisions-are-asked-of-a-registry.md)

```
REQUIREMENT: BEH-BR-300 is withdrawn. It MUST NOT be implemented, cited as a
             requirement or reused; BEH-BR-237 applies instead.
```

## BEH-BR-301: Enrich and advise phases — namespaced, and unable to decide

> **Withdrawn:** by CCR-BR-148; replaced by [BEH-BR-236](./26-versioned-contracts.md).
> **See:** [ADR-BR-057](../decisions/057-decisions-are-asked-of-a-registry.md)

```
REQUIREMENT: BEH-BR-301 is withdrawn. It MUST NOT be implemented, cited as a
             requirement or reused; BEH-BR-236 applies instead.
```

## BEH-BR-302: Per-hook timeout and the failure policy

> **Withdrawn:** by CCR-BR-148; replaced by [BEH-BR-236](./26-versioned-contracts.md).
> **See:** [ADR-BR-057](../decisions/057-decisions-are-asked-of-a-registry.md)

```
REQUIREMENT: BEH-BR-302 is withdrawn. It MUST NOT be implemented, cited as a
             requirement or reused; BEH-BR-236 applies instead.
```

## BEH-BR-303: A per-dispatch deadline bounds the whole decision

> **Withdrawn:** by CCR-BR-148; replaced by [BEH-BR-236](./26-versioned-contracts.md).
> **See:** [ADR-BR-057](../decisions/057-decisions-are-asked-of-a-registry.md)

```
REQUIREMENT: BEH-BR-303 is withdrawn. It MUST NOT be implemented, cited as a
             requirement or reused; BEH-BR-236 applies instead.
```

## BEH-BR-304: A circuit breaker per contribution is hook-level state

> **Withdrawn:** by CCR-BR-148; nothing replaces it.
> **See:** [ADR-BR-057](../decisions/057-decisions-are-asked-of-a-registry.md)

```
REQUIREMENT: BEH-BR-304 is withdrawn. It MUST NOT be implemented, cited as a
             requirement or reused.
```

## BEH-BR-305: The decision record names the contribution that decided

> **Withdrawn:** by CCR-BR-148; replaced by [BEH-BR-237](./26-versioned-contracts.md).
> **See:** [ADR-BR-057](../decisions/057-decisions-are-asked-of-a-registry.md)

```
REQUIREMENT: BEH-BR-305 is withdrawn. It MUST NOT be implemented, cited as a
             requirement or reused; BEH-BR-237 applies instead.
```

## BEH-BR-306: The context a hook runs in

> **Withdrawn:** by CCR-BR-148; replaced by [BEH-BR-236](./26-versioned-contracts.md).
> **See:** [ADR-BR-057](../decisions/057-decisions-are-asked-of-a-registry.md)

```
REQUIREMENT: BEH-BR-306 is withdrawn. It MUST NOT be implemented, cited as a
             requirement or reused; BEH-BR-236 applies instead.
```

## BEH-BR-307: Several implementations of one contract are contributions to one registry

> **Invariant:** [INV-BR-001](../invariants.md#inv-br-001-one-provider-per-service-key-per-realm), [INV-BR-006](../invariants.md#inv-br-006-a-leased-provider-does-not-close-under-its-lease)
> **See:** [ADR-BR-057](../decisions/057-decisions-are-asked-of-a-registry.md), [ADR-BR-003](../decisions/003-one-provider-per-key-per-realm.md)
> **Satisfies:** [URS-BR-014](../urs.md#urs-br-014-contribute-to-a-shared-extension-point-safely), [URS-BR-036](../urs.md#urs-br-036-let-several-plugins-take-part-in-one-decision-under-a-stated-failure-policy)

```ts
// illustrative — not type-checked
// The contract key has one provider: the registry. Implementations contribute to it.
const Wholesalers = ContributionRegistry.pointOf(Ordering)

// Who holds the registry chooses from its view, and uses that one
const order = (branch: string, asked: Order) => Effect.flatMap(wholesalers.view, (view) =>
  wholesalers.use(preferred(view, branch), (api) => api.placeOrder(asked), { timeout: "5 seconds" }))

// Who need not know that there are several takes a broker, which chooses by the arguments
const { registry, service } = yield* Broker.make(Wholesalers, { select: preferredFor, unavailable: Effect.die })
```

```
REQUIREMENT: A contract with several implementations MUST be expressed as
             one provider of the contract's key — a registry, provided as a
             base service or by one plugin — into which the implementations
             contribute. Core MUST NOT allow two providers of one key in one
             resolution scope to express it (ADR-BR-003).
```

```
REQUIREMENT: Core MUST NOT try another implementation when a call to the
             chosen one fails, times out or is revoked.
```

```
REQUIREMENT: Choosing, removing or adding an implementation MUST NOT stop,
             restart or rebind a plugin that uses the registry. Such a
             plugin captures the registry, never an implementation.
```

The provider is the registry, which removal ordering and leases need to be
unambiguous. Each implementation is a contribution, which can come and go
without restarting anyone. The choice is made for each call, so another
preference changes the next call and nothing else.

What holds the chosen one for the call is `use` of the registry
([BEH-BR-166](./19-contribution-registry.md)); it fails with
`ContributionUnavailable` when that one is not there, or has gone since the
choice. For a contract registry `within(range)` leaves out what is of another
version ([26](./26-versioned-contracts.md), BEH-BR-233). A consumer that need
not know that there are several takes a `Broker`
([BEH-BR-168](./19-contribution-registry.md#beh-br-168-a-generic-extension-point-that-reports-ownership)).

**Settled here.** (1) No automatic failover. A call that timed out against
one implementation may have taken effect there; sending it to a second
implementation could perform it twice. Whether a call is safe to repeat
elsewhere is a property of the contract, which only the application knows.
(2) There is no helper for the choice. Until CCR-BR-226 this behaviour had a
`Selector` with an error of its own, `NoImplementation`. Neither was built:
what it did is the two lines above, and the example application, whose
carriers are chosen for each shop, needed only a `Broker`. An application that wants plugins
to *advise* the choice asks them first with `Proposals.collect` (BEH-BR-236).

## BEH-BR-308: What a hook point is not

> **Withdrawn:** by CCR-BR-148; replaced by [BEH-BR-144](./16-event-bus.md).
> **See:** [ADR-BR-057](../decisions/057-decisions-are-asked-of-a-registry.md)

```
REQUIREMENT: BEH-BR-308 is withdrawn. It MUST NOT be implemented, cited as a
             requirement or reused; BEH-BR-144 applies instead.
```

## BEH-BR-309: A contribution declared by a plugin not yet loaded is woken or decides

> **Withdrawn:** by CCR-BR-148; replaced by [BEH-BR-236](./26-versioned-contracts.md).
> **See:** [ADR-BR-057](../decisions/057-decisions-are-asked-of-a-registry.md)

```
REQUIREMENT: BEH-BR-309 is withdrawn. It MUST NOT be implemented, cited as a
             requirement or reused; BEH-BR-236 applies instead.
```

## BEH-BR-310: A contribution's own failure policy, and a breaker per plugin

> **Withdrawn:** by CCR-BR-148; nothing replaces it.
> **See:** [ADR-BR-057](../decisions/057-decisions-are-asked-of-a-registry.md)

```
REQUIREMENT: BEH-BR-310 is withdrawn. It MUST NOT be implemented, cited as a
             requirement or reused.
```

## BEH-BR-311: The phases run in order: enrich, then veto, then advise

> **Withdrawn:** by CCR-BR-148; replaced by [BEH-BR-237](./26-versioned-contracts.md).
> **See:** [ADR-BR-057](../decisions/057-decisions-are-asked-of-a-registry.md)

```
REQUIREMENT: BEH-BR-311 is withdrawn. It MUST NOT be implemented, cited as a
             requirement or reused; BEH-BR-237 applies instead.
```

## BEH-BR-312: Admission sees the target, and the policy can deny

> **Withdrawn:** by CCR-BR-148; nothing replaces it.
> **See:** [ADR-BR-057](../decisions/057-decisions-are-asked-of-a-registry.md)

```
REQUIREMENT: BEH-BR-312 is withdrawn. It MUST NOT be implemented, cited as a
             requirement or reused.
```

## Acceptance checks

This check extends BEH-BR-184 (21 — Testing Host); its scenario is
allocated in [traceability.md](../traceability.md) §5. Its test is
`packages/core/test/one-of-several.test.ts`.

| Scenario | Check | Behaviours |
| --- | --- | --- |
| REQ-BR-080 | The implementation that is chosen from a registry is held for the call; when it fails no other is tried, and none that comes or goes restarts a plugin | BEH-BR-307 |

REQ-BR-077 to 079 and 093 to 095 are withdrawn with hook points (CCR-BR-148).

---

_Previous: [30 — Operation Context Annotations](./30-operation-context-annotations.md)_ · _Next: [32 — Generic Gate and Plan](./32-generic-gate-and-plan.md)_
