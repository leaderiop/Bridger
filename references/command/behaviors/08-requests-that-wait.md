# 08 — Requests That Wait for the Authority

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-CM-BEH-08 |
> | Revision       | 0.1                                                          |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification |
> | Change History | 0.1 (2026-12-27): Initial draft (CCR-CM-012) |

---

A dispatch answers a caller that is present. This file adds a **request**: a
command asked for on one computer, possibly without a network, and decided
once by the **authority**, the one place entitled to run it. The sender keeps
a queue; the authority keeps the decisions. The package provides both sides
over stores and a channel the application supplies. This file owns
BEH-CM-057–064 and uses BEH-CM-057–063; 064 is reserved.

A fact that already happened is not a request: it is never refused, and
[`@bridger/durable-bus`](../../durable-bus/README.md) carries it.

Planned source: `packages/command/src/Requests.ts` *(Planned)*.

## BEH-CM-057: A request is a command, a version and an identifier, and names no actor

> **See:** [ADR-CM-008](../decisions/008-requests-wait-for-one-authority.md)
> **Core seam:** [22 — Attributable operations](../../core/behaviors/22-attributable-operations.md)

```ts
// illustrative — not type-checked
interface RequestEnvelope {
  readonly requestId: string                 // from core's IdGenerator, made by the sender
  readonly command: string
  readonly version: number                   // the sender's version of the command's input
  readonly input: Json                       // the encoded input
  readonly after: ReadonlyArray<string>      // earlier requests of the same author, BEH-CM-063
  readonly madeAt: number                    // the sender's clock: a claim
}
// Command.make's spec (01, BEH-CM-001) gains, optional:
//   request?: { version: number; minVersion?: number; upcast?: Record<number, (input: Json) => Json> }
```

```
REQUIREMENT: Only a command declared with `request` MAY be asked for this
             way. The envelope MUST carry no actor: the authority MUST take
             it from the connection it authenticated. `madeAt` MUST be kept
             and given to the application as the sender's claim, never used
             by the package to decide.
```

```
REQUIREMENT: An envelope outside these limits MUST be refused by `submit`
             and answered `Later` "malformed" by the authority: identifiers
             and command names of 1 to 200 characters, 100 entries in
             `after`, an input nested 100 levels deep, finite numbers.
```

## BEH-CM-058: The sender keeps a request on disk until it is decided

> **Satisfies:** [URS-BR-043](../../core/urs.md#urs-br-043-deliver-business-events-across-hosts-and-outages-without-loss-or-duplication-of-effect)
> **See:** [ADR-CM-008](../decisions/008-requests-wait-for-one-authority.md)

```ts
// illustrative — not type-checked
declare const RequestOutbox: {
  readonly make: <Tx>(options: { store: OutboxStore<Tx>; send: (e: RequestEnvelope) => Effect<unknown, unknown>; timeout: Duration.Input }) => {
    readonly submit: (command: Command, input: unknown, by: { actorId: string; after?: ReadonlyArray<string>; tx?: Tx }) => Effect<string, SchemaError>
    readonly flush: (actorId: string) => Effect<void>
    readonly entries: (actorId: string) => Effect<ReadonlyArray<OutboxEntry>>   // state: waiting | held | accepted | refused
  }
}
```

```
REQUIREMENT: `submit` MUST encode the input with the command's schema, fail
             with a `SchemaError` when it does not encode or the result is
             not JSON (a field given as undefined is absent), and return
             only once the entry is
             committed, or written in the caller's transaction `tx`.
```

```
REQUIREMENT: `flush` MUST send the undecided entries of the given author
             only, oldest first, held ones included, each with its original
             identifier and content. Silence, a failure, a defect, an
             exchange interrupted by anyone but the caller of `flush`, or an
             answer that does not decode MUST leave the entry as it was, with the
             problem noted. One entry that gets no answer MUST NOT stop the
             next; three in a row MUST end the round.
```

```
REQUIREMENT: Accepted and refused are final: a later or slower answer MUST
             NOT change them, and the entry MUST NOT be sent again. The
             package MUST NOT remove an entry; a refused one stays, with its
             reason, until the application removes it.
```

Sending only the present author's entries matters on a shared computer: the
connection authenticates one person, and another's request would be recorded
under the wrong name.

## BEH-CM-059: The authority decides a request once, in one transaction with its effect

> **Invariant:** [INV-CM-009](../invariants.md#inv-cm-009-a-request-is-decided-once-and-only-a-recorded-decision-is-told)
> **See:** [ADR-CM-008](../decisions/008-requests-wait-for-one-authority.md)
> **Satisfies:** [URS-BR-043](../../core/urs.md#urs-br-043-deliver-business-events-across-hosts-and-outages-without-loss-or-duplication-of-effect)

```ts
// illustrative — not type-checked
interface RequestStore<Tx, R> {
  readonly transaction: <A, E>(body: (tx: Tx) => Effect<A, E>) => Effect<A, E>   // commits on success, undoes otherwise
  readonly get: (tx: Tx, requestId: string) => Effect<R | undefined>
  readonly save: (tx: Tx, record: R, expected: number) => Effect<boolean>        // only at this revision; 0: none yet
}
declare const RequestAuthority: {
  readonly make: <Tx>(options: { store: RequestStore<Tx, AuthorityRecord> }) => {
    readonly receive: (envelope: unknown, actor: Actor) => Effect<RequestAnswer>
    readonly reconsider: (requestId: string, approval?: ApprovalRef) => Effect<RequestAnswer>   // BEH-CM-061
    readonly refuse: (requestId: string, reason: string, by: Actor) => Effect<RequestAnswer>    // BEH-CM-061
  }
}
```

```
REQUIREMENT: `receive` MUST look the identifier up first, before the version,
             the command or any rule. A record of the same author with the
             same command, version, input and `after` MUST be answered from
             the record, and nothing dispatched. Any other record under that
             identifier MUST be answered `Later` "id-in-use", which says
             nothing of the record.
```

```
REQUIREMENT: Otherwise the authority MUST dispatch the command (02,
             BEH-CM-009) with the author as actor and the transaction in
             `DispatchOptions.services` (06, BEH-CM-041), and MUST write the
             acceptance in that same transaction. The package MUST NOT reach
             a handler by any other route.
```

```
REQUIREMENT: Any end other than success MUST undo the transaction, whatever
             the handler had written. A refusal or a deferral MUST then be
             recorded in a second transaction before it is answered; if that
             fails, the answer is `Later`.
```

```
REQUIREMENT: Two copies decided at the same moment MUST end with one effect:
             the one whose `save` is refused MUST be undone and MUST answer
             from the other's record.
```

```
REQUIREMENT: Documentation MUST state that the handler's writes must join the
             transaction it is given, that an effect outside that store
             belongs in the transactional outbox of `@bridger/durable-bus`,
             and that a record must be kept for as long as any sender may
             still send its request.
```

## BEH-CM-060: Four answers, and a failure is not a refusal

> **Invariant:** [INV-CM-009](../invariants.md#inv-cm-009-a-request-is-decided-once-and-only-a-recorded-decision-is-told)
> **See:** [ADR-CM-008](../decisions/008-requests-wait-for-one-authority.md)

```
REQUIREMENT: The authority MUST answer with exactly one of `Accepted
             { output }`, `Refused { reason, detail? }`, `Held { draftId }`
             and `Later { reason }`. The first three MUST be recorded before
             they are answered; `Later` MUST record nothing.
```

```
REQUIREMENT: The ends of a dispatch (02, BEH-CM-014) MUST map so:
             - success: `Accepted`;
             - `CommandVetoed`, a typed error of the handler not listed in
               `retryable`, and `CommandRefused`: `Refused`;
             - `CommandDeferred`: `Held`;
             - `CommandRefused` with "gate-defect", "gate-timeout" or
               "receipts-unavailable", an error listed in `retryable`, and
               every other error or defect: `Later`.
             An end this list does not name MUST be `Later`, an interruption
             of the dispatch itself included.
```

```
REQUIREMENT: An output MUST be reduced to what JSON keeps before it is
             recorded and answered, so that every copy of the request reads
             the same answer. An output JSON cannot hold MUST undo the
             transaction and be `Later` "output-invalid". A refusal whose
             error JSON cannot hold MUST be recorded without its detail.
```

A person told "refused" stops asking. That word is kept for a rule that said
no; a database that was locked, or a plugin that was absent, is never one.

## BEH-CM-061: A held request is dispatched again, whole, when a person decides

> **Satisfies:** [URS-BR-024](../../core/urs.md#urs-br-024-require-approval-before-a-regulated-change)
> **See:** [ADR-CM-008](../decisions/008-requests-wait-for-one-authority.md), [ADR-CM-002](../decisions/002-catalog-not-rules.md)

```
REQUIREMENT: `reconsider` with an `ApprovalRef` MUST dispatch the recorded
             request again, every step included, with its author as actor and
             the approval in `options.approval` (02, BEH-CM-011), and record
             an acceptance or a refusal with the approval's identifier; one
             that led to another hold decided nothing and is not kept. An approval of a
             draft other than the one held MUST decide nothing. Without an
             approval, `reconsider` MUST dispatch again, so that the gate can
             make a fresh draft, for example after `ToolChanged`.
```

```
REQUIREMENT: `refuse` MUST require a reason and a person (an actor of kind
             "user"), neither blank, and record both.
```

```
REQUIREMENT: The first decision counts. Deciding a request that is no longer
             held MUST change nothing and MUST answer with the recorded
             decision, also when two people decide at the same moment.
```

Whether an approval is genuine, and whether its giver may approve this amount
or their own request, is the application gate's check, as in BEH-CM-011.

## BEH-CM-062: The authority reads old versions, and waits for what it cannot read

> **See:** [ADR-CM-008](../decisions/008-requests-wait-for-one-authority.md), [ADR-DB-005](../../durable-bus/decisions/005-versioned-events-and-pure-upcasters.md)

```
REQUIREMENT: An input of version v below the command's version N MUST be
             converted by `upcast[v]` to `upcast[N−1]`, pure functions as in
             durable-bus BEH-DB-027, then decoded once. The record MUST keep
             the envelope as it was sent, whatever a converter or a handler
             does to the value it is given.
```

```
REQUIREMENT: A version below `minVersion` MUST be `Refused`
             "version-too-old" with the oldest version read. A version above
             N, or a command not in the catalog, MUST be `Later`. An input
             that fails to convert, or to decode after conversion, MUST be
             `Later` "converter-failed"; one of version N that does not
             decode MUST be `Refused` "input-invalid". A decoder that
             crashes is a defect, and `Later`.
```

A converter that fails is the authority's defect. Refusing for it would lose
the author's work for good; waiting lets the corrected converter accept it.

## BEH-CM-063: A request may depend on earlier ones of the same author

> **See:** [ADR-CM-008](../decisions/008-requests-wait-for-one-authority.md)

```
REQUIREMENT: The authority MUST dispatch a request only when every request in
             `after` was accepted. While one is unknown, held or another
             author's, the answer MUST be `Later` "after-waiting"; once one
             is refused, whatever the others are, it MUST be `Refused`
             "after-refused", naming it.
             `submit` MUST accept in `after` only entries already in the same
             author's queue, so that no cycle can be made.
```

**Settled here.** (1) The version a request was based on (of an item, a
price) belongs in its input, where the handler's rule reads it. (2) Rights are
judged when the request is decided, not when it was made. (3) An output changes
by addition only: an older sender may read it.

**Open.** Withdrawing a request before it is decided. A command that takes
minutes (07, BEH-CM-052) cannot be a request at this revision.

---

_Previous: [07 — Batches and long commands](./07-batches-and-long-commands.md)_
