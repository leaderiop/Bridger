# 08 — Requests That Wait for the Authority

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-CM-BEH-08 |
> | Revision       | 0.3                                                          |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification |
> | Change History | 0.3 (2026-12-27): BEH-CM-065: an author takes a request back (CCR-CM-014)<br>0.2 (2026-12-27): BEH-CM-063: `prior`, dependencies on actions that are no request; BEH-CM-064: restore of the authority (CCR-CM-013)<br>0.1 (2026-12-27): Initial draft (CCR-CM-012) |

---

A dispatch answers a caller that is present. This file adds a **request**: a
command asked for on one computer, possibly without a network, and decided
once by the **authority**, the one place entitled to run it. The sender keeps
a queue; the authority keeps the decisions. The package provides both sides
over stores and a channel the application supplies. This file owns
BEH-CM-057–065.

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
  readonly after: ReadonlyArray<string>      // earlier requests or actions of the same author, BEH-CM-063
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
  readonly make: <Tx>(options: { store: OutboxStore<Tx>; send: (m: RequestMessage) => Effect<unknown, unknown>; timeout: Duration.Input
    generation: () => Effect<string, unknown>                                   // asks the authority, BEH-CM-064
    prior?: (tx: Tx, id: string, actorId: string) => Effect<boolean> }) => {    // BEH-CM-063
    readonly submit: (command: Command, input: unknown, by: { actorId: string; after?: ReadonlyArray<string>; tx?: Tx }) => Effect<string, SchemaError>
    readonly withdraw: (requestId: string, actorId: string) => Effect<boolean>   // BEH-CM-065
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
REQUIREMENT: Accepted and refused are final in the generation that decided
             them (BEH-CM-064): a later or slower answer of it MUST
             NOT change them, and the entry MUST NOT be sent to it again. The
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
  readonly make: <Tx>(options: { store: RequestStore<Tx, AuthorityRecord>
    generation: (tx: Tx) => Effect<{ id: string; restoring: boolean }>                          // BEH-CM-064
    prior?: (tx: Tx, id: string, actor: Actor) => Effect<"done" | "refused" | "waiting" | undefined> }) => {   // BEH-CM-063
    readonly receive: (message: unknown, actor: Actor) => Effect<RequestAnswer>
    readonly reconsider: (requestId: string, approval?: ApprovalRef, by?: Actor) => Effect<RequestAnswer>   // BEH-CM-061, 064
    readonly refuse: (requestId: string, reason: string, by: Actor) => Effect<RequestAnswer>    // BEH-CM-061
  }
}
```

```
REQUIREMENT: Once the generation is the current one (BEH-CM-064), `receive`
             MUST look the identifier up, before the version, the command
             or any rule. A record of the same author with the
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
             { output }`, `Refused { reason, detail? }`, `Held { draftId,
             restored? }` and `Later { reason }`. The first three MUST be recorded before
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

> **See:** [ADR-CM-008](../decisions/008-requests-wait-for-one-authority.md), [ADR-CM-009](../decisions/009-a-restored-authority-hears-its-senders.md)

```
REQUIREMENT: The authority MUST dispatch a request only when everything in
             `after` is done. An identifier it holds as a request is done
             once accepted. One it does not hold MUST be asked of the
             application's `prior`, in the same transaction, with the
             author: an action recorded by another route (a fact, a command
             of the application) is "done", "refused" or "waiting".
```

```
REQUIREMENT: While one is waiting, held, another author's, or known neither
             to the authority nor to `prior`, the answer MUST be `Later`
             "after-waiting". Once one is refused, whatever the others are,
             it MUST be `Refused` "after-refused", naming it.
```

```
REQUIREMENT: `submit` MUST accept in `after` only entries already in the same
             author's queue, and identifiers the sender's own `prior` knows
             as earlier actions of that author, so that no cycle can be made.
```

Without `prior`, an order for a site made offline would wait for ever when the
authority refuses the site: nothing would tell the order that its site will
never exist.

## BEH-CM-064: A restored authority asks its senders for what it lost

> **Invariant:** [INV-CM-010](../invariants.md#inv-cm-010-a-restore-loses-no-decision-a-sender-was-told-in-silence)
> **See:** [ADR-CM-009](../decisions/009-a-restored-authority-hears-its-senders.md)
> **Satisfies:** [URS-BR-043](../../core/urs.md#urs-br-043-deliver-business-events-across-hosts-and-outages-without-loss-or-duplication-of-effect)

A **generation** is the period between two restores of the authority's data. A
backup is older than the last decisions, and only the senders still know them.

```ts
// illustrative — not type-checked
interface RequestMessage extends RequestEnvelope {
  readonly generation: string                // the one the sender believes it speaks to
  readonly decided?: Accepted | Refused      // what an older generation told the sender: a claim
  readonly withdraw?: true                   // the author takes it back, BEH-CM-065
}
```

```
REQUIREMENT: The generation MUST be kept with the authority's data.
             Documentation MUST state that a restore must give it a new
             identifier and set `restoring` before the authority answers
             anyone, and that a restore that does not cannot be noticed.
```

```
REQUIREMENT: `flush` MUST ask for the generation first, and send nothing when
             it gets none. It MUST then send, beside the undecided entries,
             each entry decided by another generation, with the decision it
             was told in `decided`. That decision MUST stay on the entry,
             through any hold, until the present generation decides.
```

```
REQUIREMENT: A message for another generation than the present one MUST be
             answered `Later` "generation-changed", before anything else is
             read. While `restoring`, a request that carries no `decided`
             and has no record MUST be `Later` "restoring".
```

```
REQUIREMENT: A request with `decided` that has no record, or a record that is
             still held, MUST be recorded with the claim, and not
             dispatched: a refusal as it was, an acceptance as `Held` with
             `restored`. A record that is accepted or refused MUST stay as
             it is; a claim that differs from it MUST be kept beside it.
```

```
REQUIREMENT: Deciding a request held with `restored` MUST need a person (an
             actor of kind "user"), and record them. `reconsider` MUST give the
             dispatch the claimed output, so that a handler can keep the
             number it had given. A rule that refuses it MUST leave it held,
             answered `Later` with the rule's reason: only `refuse` ends it.
```

```
REQUIREMENT: While `restoring`, `reconsider` and `refuse` MUST answer `Later`
             "restoring" for a held request that carries no claim: its author
             may have been told a decision the backup does not hold.
```

```
REQUIREMENT: Documentation MUST state that:
             - `restoring` ends by a person's decision, once the senders
               were heard; one heard later is still treated as above, but
               rules have meanwhile decided without it;
             - numbers given after a restore must start above any the lost
               period can have given;
             - messages must not leave the authority while `restoring`;
             - a sender must keep a decided entry for as long as a backup
               older than it may be restored;
             - an acceptance no sender was told of is lost, and its request,
               still waiting, is decided anew under the same identifier.
```

The claim is the sender's word. An invented acceptance therefore gives nothing
but a question to a person, who can compare it with what the supplier holds.

## BEH-CM-065: An author may take back a request nobody has decided

> **Invariant:** [INV-CM-009](../invariants.md#inv-cm-009-a-request-is-decided-once-and-only-a-recorded-decision-is-told)
> **See:** [ADR-CM-008](../decisions/008-requests-wait-for-one-authority.md)

```
REQUIREMENT: `withdraw` MUST mark the entry, on disk, when it is waiting or
             held and its author asks, and answer true. For an entry
             decided in any generation it MUST change nothing and answer
             false. It MUST die for another author's request.
```

```
REQUIREMENT: The mark decides nothing: the entry MUST stay undecided until the
             authority answers. `flush` MUST send it with `withdraw` and its
             original identifier and content.
```

```
REQUIREMENT: The authority MUST record a withdrawn request of the same author
             as `Refused` "withdrawn", without dispatching, when it has no
             record of it or holds it. When it has decided it, it MUST
             answer that decision. While `restoring`, the answer MUST be
             `Later` "restoring". A request with `decided`, or held with
             `restored`, MUST NOT be withdrawn (BEH-CM-064).
```

```
REQUIREMENT: Documentation MUST state that the screen says "withdrawal asked"
             until the authority answers, that an order may turn out to be
             accepted already, and that whatever depends on a withdrawn
             request is refused (BEH-CM-063).
```

A sender cannot know that a request never left: a program may stop between
sending it and noting so. Forgetting it on the sender alone would let a copy
still on its way be accepted. The record of the withdrawal stops that copy.

**Settled here.** (1) The version a request was based on (of an item, a
price) belongs in its input, where the handler's rule reads it. (2) Rights are
judged when the request is decided, not when it was made. (3) An output changes
by addition only: an older sender may read it.

**Open.** A command that takes
minutes (07, BEH-CM-052) cannot be a request at this revision.

---

_Previous: [07 — Batches and long commands](./07-batches-and-long-commands.md)_
