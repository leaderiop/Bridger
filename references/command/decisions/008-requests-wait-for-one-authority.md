# ADR-CM-008: A request waits until one authority decides it, once

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-CM-ADR-008 |
> | Revision       | 0.2                                                          |
> | Effective Date | — (pending approval)                                         |
> | Status         | Proposed |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Architecture Decision Record |
> | Change History | 0.2 (2026-12-30): core withdrew hook points (CCR-CM-017)<br>0.1 (2026-12-27): Initial draft (CCR-CM-012) |

---

## Context

An application that works without a network makes two kinds of record. A
**fact** happened: goods were received, hours were worked. It is recorded and
never refused, and `@bridger/durable-bus` carries it. A **request** would
commit the company: an order, an invoice, an approval. Two computers apart can
each make a valid one, and both together be wrong. One place must decide.

Dispatch (02) already refuses, defers to a person and recognises a retried key,
but for a caller that is present. A deferral ends the call and nothing keeps
the request. The caller may be away for weeks, may never hear the answer, and
may return with an older version of the command.

## Decision

- **A request is a record with its own identifier.** It is on the sender's
  disk before the screen says so, and it is waiting, held, accepted or refused
  (BEH-CM-057, BEH-CM-058).
- **The authority decides by dispatching the command.** There is no second way
  to a handler: gate, rules and wrappers are those of 02 (BEH-CM-059).
- **The decision and its effect are one transaction**, and the record, not the
  message, is the answer. A repeated request reads it (BEH-CM-059).
- **Four answers.** Accepted, Refused and Held are recorded before they are
  told. `Later` is not recorded and promises nothing. A failure that is not a
  decision is always `Later` (BEH-CM-060).
- **A held request is dispatched again, whole, once a person approves**, since
  the state may have changed (BEH-CM-061).
- **Old versions are converted by the authority**; the record keeps what was
  sent (BEH-CM-062). A request may name earlier ones it depends on
  (BEH-CM-063).

## Alternatives considered

- **Receipts alone (BEH-CM-041).** Rejected: a receipt keeps a success or a
  handler's error. It keeps no refusal of the gate and no deferral, so a
  duplicate of a refused request could be accepted after its author was told no.
- **Merging both sides' records.** Rejected: a merge has no way to say that the
  second of two valid orders is one too many.
- **A workflow engine.** Rejected: one request, one decision and one
  table on each side need none.
- **Refusing every old version.** Rejected: weeks of work done without a
  network would be lost on return.

## Consequences

**Positive**:

- The same path serves a connected application and one alone on a computer,
  where `send` calls the authority directly.
- Nobody is told of a decision that a crash could undo.
- Plugins take part by contributing commands, or proposals to a handler
  ([ADR-BR-055](../../core/decisions/055-proposal-contracts.md)).

**Negative**:

- The author learns the outcome at the next exchange. Until then the screen
  must say "waiting".
- The authority keeps every record for as long as a sender may return. A
  record removed too early lets an old duplicate run again.
- A refusal is final. Asking again is a new request.
- An effect outside the database (a message to a supplier) is not covered. It
  goes through the transactional outbox of `@bridger/durable-bus`.

**Trade-off accepted**: one place decides and others wait, in exchange for no
double commitment.

## References

- Behaviours: [08](../behaviors/08-requests-that-wait.md), [02](../behaviors/02-dispatch.md) (BEH-CM-011), [06](../behaviors/06-receipts-wrappers-and-breakers.md) (BEH-CM-041, BEH-CM-042)
- Invariant: [INV-CM-009](../invariants.md#inv-cm-009-a-request-is-decided-once-and-only-a-recorded-decision-is-told)
- Decisions: [ADR-CM-002](./002-catalog-not-rules.md), [ADR-DB-005](../../durable-bus/decisions/005-versioned-events-and-pure-upcasters.md)
