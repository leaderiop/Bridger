# ADR-BR-020: A typed event bus as a base service

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-ADR-020                                              |
> | Revision       | 0.22                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Proposed — amended by ADR-BR-032                             |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Architecture Decision Record                                 |
> | Change History | 0.22 (2027-01-01): calls left behind are limited (CCR-BR-211)<br>0.21 (2027-01-01): an event may limit its listeners (CCR-BR-208)<br>0.20 (2027-01-01): The chain of events goes on through what a listener waits for (CCR-BR-202)<br>0.19 (2027-01-01): a dispatch asks again for whom it waits (CCR-BR-194)<br>0.18 (2026-12-31): A rule that is installed is missed; events are part of a definition (CCR-BR-172)<br>0.17 (2026-12-30): a rule is waited for while its plugin restarts (CCR-BR-160)<br>0.16 (2026-12-30): a dispatch that waits asks a plugin that sleeps too (CCR-BR-159)<br>0.15 (2026-12-30): two keys of one id that say what they carry (CCR-BR-156)<br>0.14 (2026-12-30): decisions with `Proposals.decide` in place of hook points (CCR-BR-148)<br>0.13 (2026-12-30): a listener with another key fails alone under `emit` (CCR-BR-141)<br>0.12 (2026-12-29): a `check` event may name the plugins whose rules it requires (CCR-BR-129)<br>0.11 (2026-12-29): Listeners of equal priority are ordered by plugin id (CCR-BR-121)<br>0.10 (2026-12-29): Another key object of the same identifier is refused while somebody listens (CCR-BR-118)<br>0.9 (2026-12-29): `check` and `ask` in place of `serial`; `observe` in place of roles; an event may state its realm (CCR-BR-111)<br>0.8 (2026-12-29): One named payload, and one constructor for each dispatch mode (CCR-BR-077)<br>0.7 (2026-12-28): The bus keeps its own listener lists; a running listener is a lease on its plugin (CCR-BR-061)<br>0.6 (2026-11-22): An event key carries its one dispatch mode; a listener or dispatch of another mode is refused at compile time and, for an untyped caller, at run time (improvement report 04, R1)<br>0.5 (2026-11-10): Status names ADR-BR-032, which amends this ADR, as its References already did (C22) (CCR-BR-034)<br>0.4 (2026-11-09): The bus is a host-owned base service: no realm can isolate it (C-02) (CCR-BR-032)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-adr-020) |
---

## Context

`Host.events` is lifecycle observation: the host produces it, it is bounded and lossy (a sliding `PubSub` whose loss shows as a gap in `seq`), and its audience is diagnostics. It is not a channel through which one plugin tells another that an invoice was posted. Plugin systems without a first-class event mechanism grow one per application, and the recurring defect in those home-grown buses is lifetime: a listener registered by a plugin outlives the plugin, and the next dispatch calls into a closed service.

Cordis, the parity reference ([ADR-BR-010](../decisions/010-cordis-parity.md)), offers `ctx.on`, `emit`, `parallel`, `serial`, `bail` and `waterfall`, typed through declaration merging of a global event map. Bridger needs the same capability with Effect's typed results and errors and with listener lifetime tied to the scope that registered it.

## Decision

The core provides a typed event bus as a **base service**, `Bridger.Events` (identifier `@bridger/core/Events`), supplied by `Bridger.layer`. Plugins list it in `requires` like any other service; because it is a host-owned base service, no plugin can replace it and no realm can isolate it, so every realm shares the one bus, and an event may say which realm a dispatch concerns ([02 — Host construction](../behaviors/02-host-construction.md), BEH-BR-012; CCR-BR-032, CCR-BR-111).

```ts
// illustrative — not type-checked
const InvoicePosted = Event.emit<{ readonly invoiceId: string }>("billing/invoice-posted")
yield* bus.on(InvoicePosted, ({ invoiceId }) => notify(invoiceId))   // removed when the scope closes
yield* bus.emit(InvoicePosted, { invoiceId: "INV-1" })
```

- **Keys, not merged declarations.** An event is an `EventKey<Args, Result, E, Mode>` made by the constructor of its one dispatch mode (`Event.emit`, `parallel`, `check`, `ask`, `waterfall`), with one named payload or none (CCR-BR-077), as Cordis gives each event one `@mode`; its owner exports the key and consumers import it. While somebody listens with one key object, another of the same identifier is refused, as for services: the bus cannot tell whether their payloads agree (CCR-BR-118). Under `emit` only the listener with the other key fails, so that no plugin can keep another from sending (CCR-BR-141). A listener whose signature does not match is a compile error, and dispatch results and errors are typed.
- **Dispatch modes.** `emit` (fire and forget; each listener in a supervised fiber; failures become `listener-failed` events and never reach the emitter), `parallel` (all awaited; every listener runs to its end and the first failure in their order fails the dispatch, or, with `failure: "fail-fast"`, the first failure interrupts the rest), `check` (a rule: priority order, up to the first listener that fails; what they return counts for nothing), `ask` (a question: priority order, up to the first listener that answers with `Option.some`), `waterfall` (middleware over `final`). Cordis's `bail` is not adopted: Effect has no synchronous mode and `ask` covers the pattern.
- **Taking part, and watching.** An `around` listener takes part in a `waterfall`: it adapts the result of `next`, or answers in place of it. An `observe` listener is told how the dispatch ended for the dispatcher; nobody waits for it and it cannot change the outcome (BEH-BR-143; CCR-BR-111).
- **Realms.** The key of an event may read from the payload the realm that a dispatch concerns: `Event.emit<Paid>("billing/paid", { realm: ({ tenant }) => tenant })`. Then only the plugins of that realm hear it, with those of the "default" realm and the application. Without it every realm hears the event (BEH-BR-140; CCR-BR-111).
- **Order and lifetime.** Listeners are ordered by `priority` ascending; `prepend` puts a listener first among equals. Then the application goes first, and plugins follow by id, each with its own listeners in registration order (CCR-BR-121). A dispatch uses the list as of its start, and a running listener is a lease on its plugin, so that a stop waits for it as for any other user (BEH-BR-140; CCR-BR-061). There is no manual unregistration.
- **Environment.** A listener's environment is `never`: it closes over the services of the plugin that registered it. `parallel`, `check`, `ask` and `around` listeners run in the dispatcher's fiber context; those of `emit`, and those that observe, run in fibers of the host that inherit it — except that every listener runs with `@bridger/core/CurrentActor` reset to `Actor.unattributed` (BEH-BR-144).
- **No veto hooks over host operations.** Application events have no hook through which a listener can veto, delay or rewrite a host operation (Cordis's `internal/update` waterfall is not reproduced). Lifecycle observation stays on `Host.events`. [ADR-BR-032](../decisions/032-operation-gate.md) amends this for **host lifecycle operations only**, by adding a dedicated `OperationGate` port; it does not add a veto event, and application events keep no veto over the host.

## Alternatives considered

- **Declaration merging of a global event map (Cordis).** Rejected: an augmented global interface couples every plugin's types to every other's, and two bundled copies of one package collide. A key exported by its owner follows the same identity rules as service keys ([ADR-BR-011](../decisions/011-serviceid-is-key-identity.md)).
- **Reuse `Host.events` for application events.** Rejected: it is lossy by design and owned by the host. Making it lossless for application traffic would let a slow dashboard subscriber stall plugin communication.
- **A tuple of arguments, as in Cordis.** It was the rule until CCR-BR-077. Rejected: two arguments of one type can be swapped and still compile, a new argument moves the others, and `on` and `around` needed two shapes for the same thing.
- **One `serial` mode for rules and questions, as in Cordis.** It was the rule until CCR-BR-111. Rejected: the first defined result ended the chain, so a rule whose last effect happened to return a value silently ended it, and the rules after it never ran. `check` cannot be answered, and an answer to `ask` is said with `Option.some`.
- **Roles, `observe` or `decide`, of an `around` listener.** They were the rule until CCR-BR-111. Rejected: an observer still ran inside the dispatch and could change its result, the bus had to repair one that forgot `next`, and every piece of middleware had to state a role. A listener that watches has no use for `next`, so it does not get one.
- **Realms worked out by the bus from who dispatches.** Rejected: a shared service in "default" emits for the tenant that called it, and a worker for the tenant of the row it reads. The guess would be wrong there, without a sign. Only the payload knows, and the owner of the event knows how to read it.
- **An option of `on` to hear all realms, or one.** Rejected: whether data of another tenant arrives would depend on what the author of each listener remembered to write.
- **Registration order among all listeners of equal priority.** It was the rule until CCR-BR-121. Rejected: a plugin that restarted went to the end, and plugins that build at the same time were ordered by their speed. The order of installation was rejected as well: it changes when a list that `reconcile` has extended is installed from the start, and with each run of a plugin that mounts others.
- **An error type on `emit` events.** Rejected (CCR-BR-077): no emitter sees the error, so its owner would have to foresee what every listener may fail with, for nobody.
- **An untyped string-keyed emitter.** Rejected: listener mismatches would surface only at runtime, which defeats the reason for building on Effect.
- **The bus as an ordinary plugin.** Rejected: it could then be removed, and every plugin that requires it would cascade to `waiting` with it.
- **Veto-style hooks over host operations on the bus.** Rejected: any of many prioritised listeners could veto; a plugin's listener could block the removal of its own plugin; `emit` isolates listener failures, so a failing veto listener would be logged rather than obeyed; and a veto delivered by an event is not one accountable decision that can be recorded. Where a host operation must be authorised, a single port does it (ADR-BR-032).

## Consequences

**Positive**:

- Plugins exchange typed events without inventing a bus, and a removed plugin's listeners cannot be called after it stops.
- The bus reuses the host's leases for the removal of a plugin that is listening, rather than defining a second set of rules (CCR-BR-061).
- Lifecycle observation and application messaging stay separate, so neither audience's guarantees are weakened for the other.

**Negative**:

- A rule that nobody has installed is not missed, unless the event names its plugin in `requiredFrom` (CCR-BR-129). One that is installed is (CCR-BR-172).
- `emit` failures are visible only as `listener-failed` events; an emitter that must know a listener failed uses `parallel`, `check` or `ask`.
- `serial` and the roles of `around` cost those who used them a rewrite: each `serial` event is now a rule or a question, and an observer registers with `observe`. While they existed, a rule could be skipped without a sign.
- An event that concerns one realm and does not say so is heard in all of them: the core cannot see the omission.
- Event identifiers follow the `domain/action` convention by agreement only; the core does not enforce naming or ownership.
- Bus dispatches are not host operations: they are not attributed and produce no audit records. An application that treats an event as a regulated record must record it itself.

**Trade-off accepted**: a base service that cannot veto host operations, at the cost of re-adding authorisation later as a separate port, rather than a veto hook whose failure semantics (isolated, prioritised, plural) are wrong for an accountable decision.

**Amendments (2026-11-08)**:

- Listeners run with `CurrentPlugin` set to their owner's principal, and registration and dispatch consult a wired `AccessPolicy` ([ADR-BR-043](../decisions/043-plugin-principal-and-mandatory-policy.md)).
- A decision that needs a deadline or the names of those who refused uses `Proposals.decide`; the bus itself is unchanged ([ADR-BR-057](../decisions/057-decisions-are-asked-of-a-registry.md)).
- Companion `@bridger/durable-bus` is a separate contract, never a mode of this bus ([ADR-DB-001](../../durable-bus/decisions/001-a-separate-contract-from-the-core-bus.md)).
- An event may carry a version and schemas. Two packages that each declare it then hear each other when those fit; without them a second key object stays a defect (CCR-BR-156).
- A `check` starts a plugin that sleeps and names the event in its `activation`, and waits for it: else a rule would let the first action pass. The first dispatch of that event thus takes as long as the plugin does to start (CCR-BR-159).
- A dispatch that waits for its listeners also waits for a plugin that has listened before and is on its way back. So a restart of a rule holds the action up, for as long as the plugin takes, and lets nothing pass (CCR-BR-160).
- It asks again for whom it waits after each change, so a plugin that restarts again and again holds up each dispatch that needs it for as long as that goes on. An answer that is missing without a word is worse (CCR-BR-194).

**Amendments (2026-12-31, CCR-BR-172)**:

- A definition says which events it hears and sends, `listens` and `emits`, as it says which services it needs. For a rule this is not optional: only then does `check` know whom to miss when that plugin has failed. The cost is one more line for each plugin with a rule, and `RuleMissing` in the error of every `check`.
- Two plugins whose versions of an event do not fit are refused when the second is installed. **Rejected:** to leave the outdated listener out, as for a rule that would let the action pass, and to refuse only its registration, as who comes first is a matter of chance.
- The chain that `emitDepthCap` limits goes on through rounds of proposals, configurations and wakes, so an application that nests deeper than 16 that way has to raise it. Who waits is kept apart from it, as nobody waits for an `emit`. Work that starts a new run each time, such as a listener of an `emit` that restarts a plugin, is not counted and can go round without an end: to count it would refuse long-lived work what it may do (CCR-BR-202).
- An event may have a `timeout`, which limits what each listener takes for itself and protects the dispatcher from one that hangs. It takes no decision: whoever needs a late answer to count as a refusal uses `Proposals.decide` (CCR-BR-208). How many calls of a listener may be left behind is limited (CCR-BR-211).
- An event has no major in its name, as a contract has. A change that does not fit needs another identifier.

## References

- Behaviours: [16 — Event bus](../behaviors/16-event-bus.md), [19 — Contribution registry](../behaviors/19-contribution-registry.md), [13 — Observability and diagnostics](../behaviors/13-observability-and-diagnostics.md)
- Requirements: [URS-BR-013](../urs.md#urs-br-013-exchange-typed-events-between-plugins)
- Decisions: [ADR-BR-010](../decisions/010-cordis-parity.md), [ADR-BR-011](../decisions/011-serviceid-is-key-identity.md), [ADR-BR-024](../decisions/024-shared-state-helpers.md), [ADR-BR-032](../decisions/032-operation-gate.md) (amends this ADR for host lifecycle operations only), [ADR-BR-043](../decisions/043-plugin-principal-and-mandatory-policy.md), [ADR-BR-046](../decisions/046-hook-points.md), [ADR-DB-001](../../durable-bus/decisions/001-a-separate-contract-from-the-core-bus.md) (durable-bus companion)
- Source: `docs/SPEC.md` — "Typed events and hooks", "Comparison with Cordis"
- External: Cordis API reference (events), DeepSeek Harness documentation.
