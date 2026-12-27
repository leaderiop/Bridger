# ADR-CM-009: A restored authority hears its senders before it decides anything new

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-CM-ADR-009 |
> | Revision       | 0.1                                                          |
> | Effective Date | — (pending approval)                                         |
> | Status         | Proposed |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Architecture Decision Record |
> | Change History | 0.1 (2026-12-27): Initial draft (CCR-CM-013) |

---

## Context

ADR-CM-008 makes a decision final and keeps it in the authority's records. A
backup is older than the last decisions. Once it is restored, an order accepted
since is gone from the authority, its author's screen still says "accepted",
and the sender never asks again, because accepted is final. The next order gets
the same number. Nobody notices: reproduced with the prototype in one test.

The same records are also the only thing a dependency is checked against, so a
request that depends on an action of the application waits for ever when that
action is refused.

## Decision

- **The authority's data carries a generation**, changed by every restore.
  Every message names the generation it is for (BEH-CM-064).
- **Final means final in one generation.** Under a new one, a sender tells
  again what it was told, as a claim.
- **A lost refusal stands; a lost acceptance goes to a person.** The authority
  cannot know what left for a supplier in the lost period.
- **Only a person ends it.** A rule that says no leaves the request held.
- **Nothing new is decided until the restore is ended**, so that lost numbers
  and quantities are not given to others.
- **Dependencies are asked of the application** when they are no request
  (BEH-CM-063).

## Alternatives considered

- **Accepting again automatically.** Rejected: it trusts the sender's word, so
  a changed program could invent an acceptance, and it may order twice.
- **Dispatching a lost request as a new one.** Rejected: it gets another number,
  and may be refused although the supplier has it.
- **Comparing revisions or clocks to notice a restore.** Rejected: a restored
  authority that has worked since looks newer than the sender.
- **Replicating the authority so that nothing is ever lost.** It reduces the
  need and does not remove it: a mistake is replicated too, and is what most
  restores are for.
- **Making every action of the application a request.** Rejected: a fact is
  never refused by a gate, and the application already records it.

## Consequences

**Positive**:

- What an author was told is never taken back in silence.
- The restore procedure has a visible end, and says which orders to check.

**Negative**:

- One more exchange at each `flush`.
- A restore stops new decisions until a person ends it. A computer that stays
  away can make that wait long; ending without it is the person's choice.
- A restore that does not change the generation is not noticed.
- Senders keep decided entries for as long as an older backup may be used.

**Trade-off accepted**: a person looks at each lost acceptance, in exchange for
no lost and no doubled commitment.

## References

- Behaviours: [08](../behaviors/08-requests-that-wait.md) (BEH-CM-058, BEH-CM-061, BEH-CM-063, BEH-CM-064)
- Invariant: [INV-CM-010](../invariants.md#inv-cm-010-a-restore-loses-no-decision-a-sender-was-told-in-silence)
- Decision: [ADR-CM-008](./008-requests-wait-for-one-authority.md)
