# ADR-BR-055: Plugins propose, the application writes

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-ADR-055                                              |
> | Revision       | 0.3                                                          |
> | Effective Date | — (pending approval)                                         |
> | Status         | Proposed                                                     |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Architecture Decision Record                                 |
> | Change History | 0.3 (2026-12-30): `participants`: a rule may read (CCR-BR-159)<br>0.2 (2026-12-30): a note on hook points (CCR-BR-148)<br>0.1 (2026-12-27): Initial draft (CCR-BR-042) |

---

## Context

Some business operations need several plugins to add to one change that must be saved whole or not at all: an order that a transport plugin, a tax plugin and a budget plugin each complete. Bridger had two ways to let them. Each plugin could write through a service of its own, so a failure after the first write left a half-saved order. Or the application could hand its open transaction to the plugins, so any of them could write any table, hold the transaction open while waiting on a network, or keep the handle after the operation ended. Hook points ([ADR-BR-046](./046-hook-points.md)) cover one decision with vetoes and enrichment; they do not say what a participant may hold, nor how a set of answers becomes one write. (They were withdrawn later, [ADR-BR-057](./057-decisions-are-asked-of-a-registry.md).)

## Decision

- **A plugin proposes; the application writes.** Participants receive data and return data. The application reads every proposal, decides, and writes everything in one transaction of its own, opened after the last proposal has arrived.
- **`Contract.proposal`** is a contract whose methods each take one payload and return one answer, both described by schemas. A streamed method makes it invalid, and a method that needs its caller's environment does not compile ([26 — Versioned contracts](../behaviors/26-versioned-contracts.md), BEH-BR-235).
- **A participant declares no way to write.** A registry made with a proposal contract refuses a contribution from a plugin that declares, itself or through a parent, a local contract or a key the application listed in `withheld`. The host already delivers only declared services, so the declaration bounds what the host hands over.
- **`Proposals.collect`** asks every participant under a hold, with a copy of the payload, a closed context and a time limit, and returns the proposals in registry order. One failure fails the whole collection unless the caller asks for a report (BEH-BR-236).
- **A plugin that must write business tables is a module of the application**, reviewed and released with it, not a plugin.

## Alternatives considered

- **Pass the open transaction to plugins.** Rejected: every participant gains the whole database, and the time the transaction stays open depends on the slowest plugin.
- **Each plugin writes, with compensation on failure.** Rejected: compensation can itself fail, and other readers see the half-saved state in between.
- **Two-phase commit across plugins.** Rejected: the participants live in one process beside one database; one writer needs no protocol.
- **A new hook-point role.** Rejected: hook points run for vetoes, enrichment and advice with a failure policy per point. A set of answers with a version each fits a contract registry, which already checks versions and holds contributions.
- **Core runs the transaction.** Rejected: core has no database and would have to choose one ([ADR-BR-027](./027-core-exclusions.md)).

## Consequences

**Positive**:

- A failing, slow or missing participant leaves nothing to undo, because nothing has been written.
- The transaction is as short as the writes; no plugin code runs inside it.
- The same contract can later be served from another process, since only data crosses it.

**Negative**:

- The data a participant read may be out of date when the application writes. The application must check it again inside its transaction.
- What a plugin proposes is limited to what the contract's schema can say. A new kind of effect needs a new contract version.
- The refusal reads declarations. Code in the same process can still open its own connection, import a module or receive a handle through a value in its closure. This is a design rule with a check, not isolation ([19 — Contribution registry](../behaviors/19-contribution-registry.md), [RSK-BR-032](../gxp/03-risk-assessment.md#rsk-br-032)).

**Trade-off accepted**: plugins lose direct writes, and the application re-checks what it read, in exchange for a change that is saved whole or not at all.
- A rule of `Proposals.decide` often reads what it judges by. Its contract can say `participants: "open"`; that such a plugin does not write is then its own word, and `withheld` still names what it may not declare (CCR-BR-159).

## References

- Behaviours: [26 — Versioned contracts](../behaviors/26-versioned-contracts.md) (BEH-BR-235, BEH-BR-236), [19 — Contribution registry](../behaviors/19-contribution-registry.md) (BEH-BR-163, BEH-BR-166), [05 — Activation](../behaviors/05-activation.md) (BEH-BR-036)
- Requirements: [URS-BR-014](../urs.md#urs-br-014-contribute-to-a-shared-extension-point-safely), [URS-BR-036](../urs.md#urs-br-036-let-several-plugins-take-part-in-one-decision-under-a-stated-failure-policy)
- Risks: [RSK-BR-032](../gxp/03-risk-assessment.md#rsk-br-032)
- Decisions: [ADR-BR-024](./024-shared-state-helpers.md), [ADR-BR-027](./027-core-exclusions.md), [ADR-BR-040](./040-versioned-contracts-in-core.md), [ADR-BR-046](./046-hook-points.md), [ADR-BR-052](./052-typed-registries.md)
