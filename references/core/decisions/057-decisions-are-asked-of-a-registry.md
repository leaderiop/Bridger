# ADR-BR-057: A decision of several plugins is asked of a registry; hook points are withdrawn

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-ADR-057                                              |
> | Revision       | 0.5                                                          |
> | Effective Date | — (pending approval)                                         |
> | Status         | Proposed — withdraws ADR-BR-046; amends ADR-BR-050           |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Architecture Decision Record                                 |
> | Change History | 0.5 (2027-01-02): `Selector` withdrawn as well (CCR-BR-226)<br>0.4 (2027-01-01): a rule that ignores its interruption is not asked without an end (CCR-BR-211)<br>0.3 (2027-01-01): `timeout` of an event is no decision (CCR-BR-208)<br>0.2 (2026-12-30): a code has details (CCR-BR-155)<br>0.1 (2026-12-30): Initial draft (CCR-BR-148) |

---

## Context

Hook points ([ADR-BR-046](./046-hook-points.md)) were specified for a decision that several plugins take: 75 requirements and 17 options, none of it built in `packages/core`. Meanwhile `Proposals.collect` ([ADR-BR-055](./055-proposal-contracts.md)) was built. It asks every contribution of a registry with a contract, copies what crosses, limits each call, and counts a declared veto that does not run as one that has not answered.

That is most of what a decision needs. Reviewers of the package who had to take one still wrote their own: `collect` gives answers and no verdict, and had no limit for the whole. Building hook points beside it would give module authors a second registry, a second way to declare a contribution and a second list of failures for the same need.

## Decision

- **`Proposals.decide`** asks every rule of a contract registry and gives `Allowed` or `Refused` with everybody who is against it ([26 — Versioned contracts](../behaviors/26-versioned-contracts.md), BEH-BR-237). It never fails.
- **A rule that does not answer is against it.** There is no option to let one fail open. What must not block is asked with `collect` and `onFailure: "report"`.
- **All rules are asked, at once.** The verdict names each refusal, so whoever shows it can say everything that is wrong.
- **A closed set of codes.** `Proposals.Answer(codes)` is the schema of an answer, never free text, as hook points had it. Each code has a schema for its details, such as the limit that was passed: whoever shows it still has the words, and now the numbers too (CCR-BR-155).
- **`deadline`** limits a whole collection or decision (BEH-BR-236).
- **Additions come first.** What plugins add is collected before and goes into the payload that the rules judge. This is the order that ADR-BR-050 gave to phases, written as two calls.
- **Who may add a rule** is for the `AccessPolicy` (BEH-BR-264), not for a rule of admission of its own.
- **Several implementations.** A contract that has them is one provider, a registry, with the implementations as contributions, without failover (BEH-BR-307). The `Selector` that this decision kept at first is withdrawn by CCR-BR-226: a registry has `view` and `use`, a `Broker` chooses by the arguments, and the example application needed no more.

## Alternatives considered

- **Build hook points as specified.** Rejected: see Context. Its options beyond this decision serve needs that no caller has shown.
- **`Event.check` with a time limit.** Rejected: a listener has no version, no copy of the payload and no name in the result, and `check` stops at the first refusal. This is about what takes a decision, and stands. An event may have a `timeout` since CCR-BR-208, which only keeps a listener that hangs from holding up the dispatcher.
- **An option that lets a rule fail open.** Rejected: whether an outage may block is a property of the list, so it is said by which function asks it. A flag per rule is easy to set and hard to see.

## Consequences

**Positive**:

- One registry, one contract and one list of failures for proposals and decisions.
- A decision never fails open because of an option.

**Negative**, given up with hook points:

- No breaker: a rule that hangs costs its `timeout` on every decision. One that also ignores its interruption refuses at once while too many of its calls are left behind (CCR-BR-211).
- No targets: a rule that concerns some operations answers `Allow` for the others, and its outage refuses those as well.
- No mix in one list: a plugin that must not block needs a list of its own.
- No `policy` and `settle` steps around each call, which the entitlement companion used for budgets of a hook.
- No feed of decisions: the caller records the verdict.
- The first decision after a cold start is refused while the plugin of a declared veto is woken; a hook point would have waited for it.

**Trade-off accepted**: less control over each contributor, in exchange for one small function that cannot be set up to allow what it should refuse.

## References

- Behaviours: [26 — Versioned contracts](../behaviors/26-versioned-contracts.md) (BEH-BR-236, BEH-BR-237), [31 — Selecting an implementation](../behaviors/31-hook-points.md) (BEH-BR-307), [27 — Manifest and lazy activation](../behaviors/27-manifest-and-lazy-activation.md) (BEH-BR-250)
- Invariants: [INV-BR-046](../invariants.md#inv-br-046-a-declared-veto-of-a-plugin-not-yet-loaded-is-never-passed-over-unrecorded)
- Requirements: [URS-BR-036](../urs.md#urs-br-036-let-several-plugins-take-part-in-one-decision-under-a-stated-failure-policy), [URS-BR-049](../urs.md#urs-br-049-keep-a-policy-decision-closed-while-a-contributor-to-it-is-not-yet-loaded)
- Risks: [RSK-BR-032](../gxp/03-risk-assessment.md#rsk-br-032), [RSK-BR-057](../gxp/03-risk-assessment.md#rsk-br-057)
- Decisions: [ADR-BR-003](./003-one-provider-per-key-per-realm.md), [ADR-BR-046](./046-hook-points.md), [ADR-BR-050](./050-dormant-veto-and-hook-phases.md), [ADR-BR-055](./055-proposal-contracts.md)
