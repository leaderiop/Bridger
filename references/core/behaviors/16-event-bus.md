# 16 — Event Bus

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-BEH-16                                               |
> | Revision       | 0.52                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.52 (2027-01-02): BEH-BR-142: a defect of a call that was interrupted is told (CCR-BR-227)<br>0.51 (2027-01-01): BEH-BR-142: no call begins while too many of the same listener are left behind (CCR-BR-211)<br>0.50 (2027-01-01): BEH-BR-138, 142, 143: `timeout` of an event limits what each listener takes for itself (CCR-BR-208)<br>0.49 (2027-01-01): BEH-BR-144: a loop that begins a new run each time has no end (CCR-BR-209)<br>0.48 (2027-01-01): BEH-BR-140: a call that does not end when it is interrupted holds the scope of its listener for a limited time (CCR-BR-203)<br>0.47 (2027-01-01): BEH-BR-140, 143, 144: what a listener waits for counts on, and what it does not wait for does not (CCR-BR-202)<br>0.46 (2027-01-01): BEH-BR-142: a close lets nothing pass (CCR-BR-199)<br>0.45 (2027-01-01): BEH-BR-142: a dispatch asks again for whom it waits; Source: `Audience.ts` (CCR-BR-194)<br>0.44 (2026-12-31): BEH-BR-142: a defect that goes through several listeners or extensions is told once (CCR-BR-180)<br>0.43 (2026-12-31): BEH-BR-138: `IncompatibleEvent`; BEH-BR-141, 142: a rule is part of the definition, and one that is installed is missed (CCR-BR-172)<br>0.42 (2026-12-30): BEH-BR-141, 142: a rule is waited for while its plugin is on its way back (CCR-BR-160)<br>0.41 (2026-12-30): BEH-BR-141: a dispatch that waits for its listeners starts those that sleep (CCR-BR-159)<br>0.40 (2026-12-30): BEH-BR-142: a crash of a listener is told as one of its plugin (CCR-BR-158)<br>0.39 (2026-12-30): BEH-BR-138: an event may say its version and its schemas (CCR-BR-156)<br>0.38 (2026-12-30): BEH-BR-142: a rule returns nothing (CCR-BR-149)<br>0.37 (2026-12-30): decisions with `Proposals.decide` in place of hook points (CCR-BR-148)<br>0.36 (2026-12-30): BEH-BR-138, 141: a listener with another key fails alone under `emit` (CCR-BR-141)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-beh-16) |

---

Plugins need to tell each other things — an invoice was posted, a document
was signed — without requiring each other's services. This file converts
SPEC.md "Typed events and hooks": the `Bridger.Events` base service, typed
`EventKey`s, listener registration and order, the five dispatch modes, the
context listeners run in, and the absence of veto hooks over host
operations. This file owns BEH-BR-137–144 and uses all eight.

Source: `packages/core/src/EventBus.ts`, with `packages/core/src/Lease.ts` for the
lease of a running listener, `packages/core/src/Audience.ts` for who listens, who is waited for and whose rule is missing, `packages/core/src/CodeContext.ts` for what it sees, `packages/core/src/internal/blame.ts` for whose a defect is, `packages/core/src/internal/ownTime.ts` for how long it may take, `packages/core/src/internal/diedOf.ts` for what whoever leaves gets, and
`packages/core/src/Host.ts`, which makes the
bus, reports its events and lists listeners in `inspect`.

Lifecycle observation is not on this bus; it is `Host.events`
([13 — Observability and Diagnostics](./13-observability-and-diagnostics.md)).

**Which mechanism.** Four mechanisms let code take part in something another
part of the system does. They differ in what the participant may change, who
is told when it fails, and what is recorded, and an author chooses by the
first row that fits:

| The author needs | Use | A failing participant | Recorded |
| --- | --- | --- | --- |
| to tell others something happened, and not care who hears | `emit` | reported as `listener-failed`; the emitter never sees it (BEH-BR-141) | host event only |
| to ask a rule of every listener, any of which may refuse | `check` | ends the dispatch with its failure (BEH-BR-142) | nothing |
| the first answer of several | `ask` | ends the dispatch with its failure (BEH-BR-142) | nothing |
| the answers of all | `parallel` | fails the dispatch (BEH-BR-142) | nothing |
| to take part in an operation: adapt its result, or answer in place of it | `waterfall` with `around` | fails the dispatch (BEH-BR-143) | nothing |
| to know how an operation ended, and change nothing | `waterfall` with `observe` | reported as `listener-failed`; nobody waits for it (BEH-BR-143) | host event only |
| a decision of several plugins, each named when it refuses, with a time limit for all | `Proposals.decide` ([26](./26-versioned-contracts.md)) | is against it (BEH-BR-237) | the caller records the verdict |
| to permit or refuse a host lifecycle operation | the `OperationGate` port ([25](./25-operation-gate.md)) | fails closed: a defect, a timeout or a malformed answer refuses (BEH-BR-221) | the operation's audit record |

Three failure vocabularies meet here and must not be confused: the **listener
failure policy** of this file (isolated, reported, never retried; it has no
options); `onFailure` of
`Proposals.collect` (`"refuse"` or `"report"`, [26](./26-versioned-contracts.md)); and `onFailure` of a forked runtime
fiber (`"fail-plugin"`, `"restart"` or `"ignore"`,
[10](./10-runtime-failure-and-health.md)). The
[glossary](../glossary.md) names each.

## BEH-BR-137: Bridger.Events is a base service

> **See:** [ADR-BR-020](../decisions/020-typed-event-bus.md)
> **Satisfies:** [URS-BR-013](../urs.md#urs-br-013-exchange-typed-events-between-plugins)

```ts
// illustrative — not type-checked
// Bridger.Events: Context.Service with identifier "@bridger/core/Events"
interface EventBus {
  // Registers for the lifetime of the caller's Scope; closing the scope removes the listener.
  readonly on: <Args extends EventArgs, Result, E, Mode extends Exclude<EventMode, "waterfall">>(
    event: EventKey<Args, Result, E, Mode>,
    listener: (...args: Args) => Effect.Effect<Result, E>,
    options?: OnOptions[Mode]
  ) => Effect.Effect<void, never, Scope.Scope>
  readonly around: <Args extends EventArgs, Result, E>(          // takes part in the outcome of a waterfall
    event: EventKey<Args, Result, E, "waterfall">,
    listener: (...args: [...Args, next: Effect.Effect<Result, E>]) => Effect.Effect<Result, E>,
    options?: AwaitedOptions
  ) => Effect.Effect<void, never, Scope.Scope>
  readonly observe: <Args extends EventArgs, Result, E>(         // is told how a waterfall has ended
    event: EventKey<Args, Result, E, "waterfall">,
    listener: (...args: [...Args, exit: Exit.Exit<Result, E>]) => Effect.Effect<unknown, unknown>,
    options?: ListenerOptions
  ) => Effect.Effect<void, never, Scope.Scope>
  readonly emit: <Args extends EventArgs>(event: EventKey<Args, unknown, unknown, "emit">, ...args: Args) => Effect.Effect<void>
  readonly parallel: <Args extends EventArgs, R, E>(event: EventKey<Args, R, E, "parallel">, ...args: Args) => Effect.Effect<readonly R[], E>
  readonly check: <Args extends EventArgs, E>(event: EventKey<Args, unknown, E, "check">, ...args: Args) => Effect.Effect<void, E>
  readonly ask: <Args extends EventArgs, A, E>(event: EventKey<Args, Option.Option<A>, E, "ask">, ...args: Args) => Effect.Effect<Option.Option<A>, E>
  readonly waterfall: <Args extends EventArgs, R, E>(
    event: EventKey<Args, R, E, "waterfall">, ...args: Args) => (final: Effect.Effect<R, E>) => Effect.Effect<R, E>
}
interface OrderOptions { readonly priority?: number; readonly prepend?: boolean }
interface ListenerOptions extends OrderOptions { readonly maxInFlight?: number; readonly serialised?: boolean }   // BEH-BR-141
interface AwaitedOptions extends OrderOptions { readonly maxInFlight?: never; readonly serialised?: never }
interface OnOptions { readonly emit: ListenerOptions; readonly parallel: AwaitedOptions; readonly check: AwaitedOptions; readonly ask: AwaitedOptions }
```

```
REQUIREMENT: `Bridger.layer` MUST provide the event bus as the base service
             `Bridger.Events` (identifier `@bridger/core/Events`). Plugins
             MUST obtain it by listing it in `requires` like any service.
```

```
REQUIREMENT: Because it is a host-owned base service (02 — Host
             Construction, BEH-BR-012), a plugin MUST NOT be able to provide
             or replace `Bridger.Events` in any resolution scope; an attempt
             MUST fail at install with `DuplicateProvider`
             (`providerId: "base"`).
```

```
REQUIREMENT: A realm MUST NOT isolate `Bridger.Events`: `defineRealm` MUST
             refuse a realm whose `isolate` lists it with `InvalidRealm`
             (17 — Realms and Interception, BEH-BR-145), so that every
             plugin of every realm resolves the one bus of its host.
```

A bus that was an ordinary plugin could be removed, and every plugin
requiring it would cascade to `waiting` with it. A realm that isolated the
bus would let a plugin in it provide a second one, and plugins in different
realms would no longer share one bus, which INV-BR-020 states they do
(CCR-BR-032). Which realms hear one dispatch is a matter of its event
(BEH-BR-140).

## BEH-BR-138: Events are typed keys

> **See:** [ADR-BR-020](../decisions/020-typed-event-bus.md), [ADR-BR-011](../decisions/011-serviceid-is-key-identity.md)
> **Satisfies:** [URS-BR-013](../urs.md#urs-br-013-exchange-typed-events-between-plugins), [URS-BR-003](../urs.md#urs-br-003-catch-undeclared-dependencies-at-compile-time)
> **Risk:** [RSK-BR-010](../gxp/03-risk-assessment.md#rsk-br-010)

```ts
type EventMode = "emit" | "parallel" | "check" | "ask" | "waterfall"
type EventArgs = [] | [payload: unknown]                                   // one payload, or none
interface EventKey<Args extends EventArgs, Result, E, Mode extends EventMode> {
  readonly id: string; readonly mode: Mode
  readonly concurrency?: number; readonly failure?: "settle" | "fail-fast"   // `parallel` keys only (BEH-BR-142)
  readonly timeout?: Duration.Input                                        // not on `emit` keys (BEH-BR-142)
  readonly realm?: (...args: Args) => string                               // the realm a dispatch concerns (BEH-BR-140)
  readonly described?: { readonly version: string; readonly schemas: MethodSchemas }   // from `version` and the schemas (26, BEH-BR-225)
  readonly requiredFrom?: readonly [string, ...string[]]                   // `check` keys only (BEH-BR-142)
}

const InvoicePosted = Event.emit<{ readonly invoiceId: string }>("billing/invoice-posted")
const Priced = Event.parallel<{ readonly itemId: string }, number, PriceUnknown>("shop/priced", { concurrency: 4 })
//                            ^ payload                    ^ result ^ error of each listener and of the dispatch
const Posting = Event.check<{ readonly invoiceId: string }, PeriodClosed>("billing/posting")            // a rule: payload, error
const TaxRate = Event.ask<{ readonly country: string }, number>("tax/rate")                             // a question: payload, answer, error
const Shipped = Event.emit("shop/shipped", { version: "1.0.0", payload: Schema.Struct({ id: Schema.String }) })   // comparable (below)
const Paid = Event.emit<{ readonly tenant: string }>("billing/paid", { realm: ({ tenant }) => tenant }) // heard in that realm
```

```
REQUIREMENT: An event MUST be an `EventKey<Args, Result, E, Mode>` made by
             the constructor of its one dispatch mode, `Event.emit`,
             `Event.parallel`, `Event.check`, `Event.ask` or
             `Event.waterfall`. It MUST carry the type of its payload, one
             value or none, and, but for `emit`, that of the error of its
             listeners; those of `parallel` and `waterfall` also carry their
             result, and that of `ask` its answer (CCR-BR-077, CCR-BR-111). A listener whose signature does not
             match MUST be a compile error, and dispatch results and errors
             MUST be typed.
```

```
REQUIREMENT: The mode MUST be part of the key's type, so that registering a
             listener for a style of dispatch the event does not use, or
             dispatching an event with a dispatcher of another mode, is a
             compile error. For a caller that bypasses the types, the bus MUST
             fail the registration or dispatch with a defect naming the event
             identifier, and MUST remember the mode each identifier was first
             used with, so that a second key object sharing the identifier
             with a different mode is refused the same way.
```

```
REQUIREMENT: The key of an `emit` event MUST NOT state a result or an error
             of its listeners: a listener of `emit` may fail with anything,
             as no emitter ever sees it (BEH-BR-141; CCR-BR-077). The key of
             a `check` event MUST NOT state a result either: a listener of a
             rule returns nothing (BEH-BR-142; CCR-BR-111, CCR-BR-149).
```

```
REQUIREMENT: The constructor of every mode MUST accept, for an event with a
             payload, the option `realm`: a function that reads from the
             payload the id of the realm that a dispatch concerns
             (BEH-BR-140). For two key objects that share an identifier, of
             which only one has it, the bus MUST fail the registration or
             dispatch with a defect naming the event identifier, as it does
             for two modes (CCR-BR-111).
```

```
REQUIREMENT: While a listener of an event is heard (BEH-BR-140), the bus MUST
             fail every registration with another key object of the same
             identifier with a defect that names the event and whose
             listener it is, whether or not the keys look alike, unless both are described and fit (below). It MUST
             fail in the same way a dispatch that awaits its listeners when
             one of those that the dispatch concerns has another key object.
             Under `emit` it MUST report that listener as failed with this
             defect (BEH-BR-141), without calling it, and run the others.
             A listener that is not heard any more MUST NOT count, so that a
             plugin which is loaded anew can bring a key object of its own
             (CCR-BR-118, CCR-BR-141).
```

```
REQUIREMENT: A constructor of an event MUST throw, and a registration MUST
             fail with a defect, when its options have a name that is none
             of theirs. Each names the event and the option (CCR-BR-131).
```

```
REQUIREMENT: Events MUST NOT be declared by declaration merging. The owner of
             an event exports its key and consumers import it.
```

```
REQUIREMENT: Event identifiers SHOULD follow `domain/action`. A breaking
             change to an event's payload, result or error SHOULD use a new
             identifier carrying the major version.
```

```
REQUIREMENT: Every event key and `Host.events` tag declared in the
             repository MUST have a row in
             [the event catalog](../appendices/event-catalog.md), generated
             from the sources by `scripts/verify-events.sh`, which MUST fail
             on a declaration without a mode, on a call site that uses an
             event with a dispatcher or listener of another mode, on one
             identifier declared with two modes, on a `Host.events` tag that
             13 does not specify, and on a catalog that differs from what the
             sources declare.
```

**Settled here (CCR-BR-077).** An event has one payload, whose fields have
names, where it had a tuple of arguments: `emit(Moved, to, from)` compiled
when both were strings, and adding an argument moved the others.

**Settled here (CCR-BR-118).** The bus finds listeners by `EventKey.id` and
then compares the key object, as is done for a service (ADR-BR-011): types are
erased, so it cannot tell whether two keys of one identifier agree, and a
listener that expected another payload got `undefined` where it read a field.
It compares with the listeners there are, and not with the first key it ever
saw: that one would refuse every plugin whose code is loaded anew. So a
dispatch with one key and a later registration with another both succeed while
nobody listens, and the next dispatch finds it. The bus cannot tell which of
two keys is the right one. Under `emit`, where no listener matters to the
sender, the listener is therefore the one that fails (CCR-BR-141); a dispatch
that waits for an answer cannot go on without one of those it asks. Who
registers first still keeps the other from registering. A shape that changes under the
*same* key object cannot happen in one program; across versions of a package
the versioned identifier remains the mitigation
([RSK-BR-010](../gxp/03-risk-assessment.md#rsk-br-010)).

**Settled here.** The bus also records for an identifier, at its first
registration or dispatch, the *mode* and whether the key says which realm it
concerns, and refuses a key that disagrees, also while nobody listens
(improvement report 04, EV-01; CCR-BR-111). Cordis gives each event exactly one mode for the same
reason: a listener cannot then be registered for a style the emitter never
uses and be silently never called.

```
REQUIREMENT: Every constructor MUST also take `version` and the schema `payload`,
             together, and with them `success` and `error` where the mode has a
             result or an error, and `digest`. The types of the key are then those
             of the schemas. A `version` that is none, or one without the other, MUST
             throw (CCR-BR-156).
```

```
REQUIREMENT: Two key objects of one identifier and one mode MUST count as one event
             when both are described, their versions have the same major, and the
             payload of each fits the other by the rules for what a method takes of
             26 — Versioned Contracts, BEH-BR-230. What a listener answers, and what it
             fails with, MUST be the same in both (CCR-BR-156).
```

Packages that are released on their own each bring a copy of the key. That was
always a defect, as nothing told whether the copies mean the same; the schemas tell it
now. Either side may be the later one, and either may read an answer, so an answer
may not differ at all.

```
REQUIREMENT: When a definition that is installed, replaced or enabled lists an event in `listens` or
             `emits`, and another plugin of the host lists one of that identifier, in any realm, the two keys MUST be compared
             as above when both are described. When they do not fit, the call MUST fail with
             `IncompatibleEvent { id, realm, event, version, other, otherVersion }` and change nothing.
             Of keys without schemas, and of a listener that no list names, only the bus can tell (CCR-BR-172).
```

Before that a plugin with an old copy of a key was installed without a word, and each dispatch of the plugin that owns the
event then ended with a defect: whoever came last broke whoever was there.

## BEH-BR-139: Listener lifetime is the registering scope

> **See:** [ADR-BR-020](../decisions/020-typed-event-bus.md), [ADR-BR-024](../decisions/024-shared-state-helpers.md)
> **Satisfies:** [URS-BR-013](../urs.md#urs-br-013-exchange-typed-events-between-plugins)

```
REQUIREMENT: `on`, `around` and `observe` MUST register the listener for the
             lifetime of the caller's `Scope` and MUST remove it when that
             scope closes.
             There MUST be no separate unregistration API.
```

```
REQUIREMENT: `on` MUST accept only keys whose mode is `"emit"`, `"parallel"`,
             `"check"` or `"ask"`, and `around` and `observe` only keys whose
             mode is `"waterfall"` (BEH-BR-138).
```

```
REQUIREMENT: A listener registered in a plugin's activation scope MUST
             disappear when the plugin stops.
```

```
REQUIREMENT: A listener's environment MUST be `never`: it closes over the
             services of the plugin that registered it.
```

The recurring defect of home-grown buses is a listener that outlives its
plugin and is called into a closed service. Tying registration to the scope
removes the bookkeeping that defect comes from. `inspect` lists a listener
with the plugin whose activation registered it
([13 — Observability and Diagnostics](./13-observability-and-diagnostics.md)).
When an `AccessPolicy` is wired, registering a listener consults it first and
a refusal registers nothing
([28 — Plugin Principal and Mandatory Policy](./28-plugin-principal-and-mandatory-policy.md),
BEH-BR-264).

## BEH-BR-140: Listener order and the dispatch snapshot

> **See:** [ADR-BR-020](../decisions/020-typed-event-bus.md), [ADR-BR-024](../decisions/024-shared-state-helpers.md)
> **Satisfies:** [URS-BR-013](../urs.md#urs-br-013-exchange-typed-events-between-plugins)

```
REQUIREMENT: Listeners MUST be ordered by `priority` ascending (default 0).
             Of equal priority, those with `prepend` MUST come before those
             without it. Of what is still equal, those of the application
             MUST come first, then those of plugins by plugin id and then by
             realm id, both in code-unit order. The listeners of one plugin,
             or of the application, MUST be in the order in which they were
             registered, and those with `prepend` in the reverse of it. When
             a plugin was installed, built or started again MUST NOT affect
             its place among the others (CCR-BR-121). A `priority` that is
             not a finite number MUST be a defect.
```

```
REQUIREMENT: A dispatch of an event whose key states a `realm` MUST be heard
             only by the listeners of plugins of the realm that its payload
             names, of plugins of the realm "default", and of the
             application. A dispatch of any other event MUST be heard in
             every realm. The realm of whoever dispatches MUST NOT count. A
             payload that names a realm which is not defined MUST be a defect
             naming the event and the realm (CCR-BR-111).
```

```
REQUIREMENT: A listener that a plugin's code registered MUST be called only
             while that activation is `starting` or `active`: from its
             registration on, so that a plugin which listens before it reads
             a state misses no change of it, and no longer once the plugin
             stops or has reported itself broken. A stop that is aborted
             makes it heard again. This MUST hold too for a listener that
             the plugin registered in a scope which outlives it
             (CCR-BR-061).
```

```
REQUIREMENT: A running listener MUST count as a lease (09 — Leases) on the
             activation of the plugin that registered it, taken in the same
             step that finds the listener may be called: between two steps
             the plugin could close (CCR-BR-062). The stop of that
             plugin therefore waits for it before its scope closes, under
             the limit of the operation, and at that limit is undone, parks
             or revokes as it does for a `use` (BEH-BR-085; CCR-BR-061,
             CCR-BR-109).
```

```
REQUIREMENT: When the scope of a listener closes while its plugin runs on,
             or while a stop of its plugin still waits for its leases, or
             that of a listener outside any plugin, the close MUST wait
             for its running calls up to `BridgerOptions.drainTimeout` (02 —
             Host Construction), and then interrupt them. It MUST NOT wait
             first when the plugin's build has failed or its scope has begun
             to close, and MUST NOT wait at all when the scope is closed by
             code that a call of that very listener waits for, which could
             never end. Whoever dispatched does not wait for a listener of
             `emit`, or for one that observes (CCR-BR-061, CCR-BR-202,
             CCR-BR-203).
```

```
REQUIREMENT: The close MUST then wait for the calls that were interrupted, by
             it or by somebody else, and for their finalizers, up to
             `BridgerOptions.closeTimeout`, and MUST end when that has
             passed. A call that still runs MUST keep its lease on its
             plugin until it ends. It MUST be logged at warning level, with
             the event and the number of such calls; when the plugin's build
             has failed or its scope has begun to close, it MUST instead be a
             failure of that cleanup (06 — Removal, BEH-BR-046), as nobody
             waits for its lease any more (CCR-BR-203).
```

```
REQUIREMENT: A dispatch MUST use the listener list as of its start. A
             listener whose plugin is removed during a dispatch MUST either
             already have completed or be interrupted at the limit of that
             removal.
```

**Settled here.** (1) `priority` orders first, and `prepend` only orders
among listeners of equal priority: a listener that must run before every
other takes a lower priority, not `prepend`. Until CCR-BR-121 the time of
registration decided among equals. A plugin that started again then went
behind the others, and of plugins that build at the same time the faster one
came first, so the order in which rules ran could change with nobody having
changed it. The order of installation would not do either: a plugin that a
`reconcile` adds is last until the program starts again, and a child is
installed anew with each run of its parent. The id is what a contribution
registry ([19](./19-contribution-registry.md), BEH-BR-165) goes by as well. It
says nothing about who should be first: whoever cares says so with `priority`.
(2) The bus is one service
shared by every realm (BEH-BR-137), so an event is heard in all of them
unless its key says which realm a dispatch concerns. The owner of the event
says it once, and no listener has to remember a filter: one that forgot it
would act on the data of another tenant. The bus does not work the realm out
from the emitter, because a shared service, or a worker that reads a queue,
dispatches for a realm that is not its own, and there the guess is wrong
without a sign. The plugins of "default" hear all, as they serve every realm.
A listener has no option for it, so what one hears does not depend on what
its author wrote (CCR-BR-111).

(3) The bus keeps its lists itself. An earlier revision stored them in a
`ContributionRegistry` ([19](./19-contribution-registry.md)), whose removal
waits inside the closing scope: there a stop can no longer park, be aborted
or report who holds it, and its wait competes with `closeTimeout`. As a
lease, a running listener is waited for where every other user of the plugin
is, by the one mechanism that core has for it (CCR-BR-061). A dispatch that saw listeners added
mid-flight would make its results depend on timing.

(4) Until CCR-BR-203 the close awaited the finalizers of an interrupted call
without a limit, so one that could not be interrupted kept the scope open for
ever. The limit is the one that a stop with "revoke" gives such a holder.

## BEH-BR-141: emit is fire and forget

> **See:** [ADR-BR-020](../decisions/020-typed-event-bus.md), [ADR-BR-050](../decisions/050-dormant-veto-and-hook-phases.md)
> **Satisfies:** [URS-BR-013](../urs.md#urs-br-013-exchange-typed-events-between-plugins), [URS-BR-050](../urs.md#urs-br-050-let-a-plugin-started-by-an-event-receive-that-event)
> **Risk:** [RSK-BR-016](../gxp/03-risk-assessment.md#rsk-br-016), [RSK-BR-058](../gxp/03-risk-assessment.md#rsk-br-058)

```
REQUIREMENT: `emit` MUST accept only a key whose mode is `"emit"`; `parallel`,
             `check`, `ask` and `waterfall` likewise accept only their own
             mode (BEH-BR-138).
```

```
REQUIREMENT: `emit` MUST run each `on` listener in its own supervised fiber
             and MUST NOT let any listener failure or defect reach the
             emitter.
```

```
REQUIREMENT: Each listener failure under `emit` MUST be logged and reported
             as a `listener-failed` host event naming the event identifier.
             A listener that ends because its own plugin has to go has not
             failed, unless it failed on its own as it was interrupted. One
             that fails because a dispatch of its own lost a listener has
             (CCR-BR-064).
```

```
REQUIREMENT: A `listener-failed` or `listener-overflow` host event MUST carry
             `listenerId`, the identifier the bus gave the listener at
             registration and `inspect` lists under `listeners` (13 —
             Observability and Diagnostics, BEH-BR-119), and, when the
             listener was registered in a plugin's activation, that plugin's
             `PluginId` as the event's `plugin`. A listener registered
             outside any plugin carries no `plugin`. This holds for every
             report of a listener failure: `emit`, an observer
             (BEH-BR-143) and the failures `parallel` reports beside the one
             that fails the dispatch (BEH-BR-142).
```

An emitter that must know whether a listener failed uses `parallel`, `check`
or `ask`; `emit` is for notifications whose sender should not care. When an
`AccessPolicy` is wired, every dispatch consults it for the emitter before
any listener runs (28, BEH-BR-264). An `emit` applies the `OnEvent`
triggers of `dormant` plugins declaring the event at once, without delay;
only those of plugins that would hear it, when its key states a `realm`
(BEH-BR-140); the event is held for each plugin it wakes and delivered to that plugin once
it is `active`, and to no one else
([27 — Manifest and Lazy Activation](./27-manifest-and-lazy-activation.md),
BEH-BR-245, BEH-BR-251).

```
REQUIREMENT: A dispatch MUST apply `OnEvent` triggers only after the emit
             access decision (28 — Plugin Principal and Mandatory Policy,
             BEH-BR-264) has allowed it. A dispatch denied by a wired
             `AccessPolicy` MUST wake no plugin and hold no event.
```

```
REQUIREMENT: An `emit` that applies an `OnEvent` trigger MUST hand the
             event to the host to hold for the plugin it wakes (27 —
             Manifest and Lazy Activation, BEH-BR-251), and MUST read the
             emitter's principal for that plugin's `lazy-triggered` record
             (27, BEH-BR-253). When the woken plugin becomes `active`, the
             bus MUST deliver the held event once, with the semantics of
             `emit`, to the `on` listeners that plugin registered for the
             event during that activation, and to no other listener. The
             delivery MUST NOT be a second run of the triggering dispatch:
             listeners that received the event from the triggering dispatch
             MUST NOT receive it again.
```

```
REQUIREMENT: `maxInFlight` and `serialised` MUST be accepted only for a
             listener that nobody waits for: one of an `emit` event, or one
             that observes a `waterfall` (BEH-BR-143). The others hold up the
             dispatch, so that nothing piles up (CCR-BR-077, CCR-BR-111).
```

```
REQUIREMENT: The number of invocations of one such listener in flight,
             running or waiting for its turn, MUST be bounded by the
             listener's `maxInFlight`, which defaults to
             `BridgerOptions.listenerConcurrency` (default 64; 02 — Host
             Construction). An invocation that would exceed the bound MUST be
             dropped, not queued without limit, and MUST NOT reach the
             emitter as a failure.
```

```
REQUIREMENT: The first invocation dropped by a listener at its bound MUST
             be reported as a `listener-overflow` host event naming the event
             identifier, the listener's identifier and owning plugin, the
             bound and `dropped: 1`. Further drops while the listener stays
             at its bound MUST NOT produce further events; when the listener
             is back under its bound, one more `listener-overflow` event with
             `ended: true` MUST report the total dropped in that overflow
             episode.
```

```
REQUIREMENT: `emit` MUST give no guarantee about the order in which listener
             invocations finish, or about the order in which different
             listeners start across emits. A listener registered with
             `serialised: true` MUST have its invocations run one at a time,
             in the order the emits started them; the in-flight bound counts
             the invocations waiting for their turn.
```

```
REQUIREMENT: `inspect` MUST list, for each listener, `dropped`: the
             invocations it has dropped at its bound since it registered,
             across overflow episodes.
```

**Settled here.** (0) `emit` is lossy by design under overload and says so:
it is a notification for a sender that does not care, and the visible
`listener-overflow` event is the price of that. A listener that must not lose
an invocation is reached through `parallel`, `check` or `ask`, which await it,
or through the durable bus (`@bridger/durable-bus`, a separate contract). The
bound is per listener, so one slow listener cannot starve the others.
(1) `emit` completes once every listener fiber has been
started, not when they finish. (2) The listener fibers are supervised by the
bus, so they are interrupted when the host's scope closes, after the plugins
have stopped and for no longer than `closeTimeout`, and each running listener
holds its plugin as a `use` does (BEH-BR-140). A `shutdown` ends the
listeners of plugins; those of the application end with the scope they are
registered in, or the host's. A listener fiber does not
belong to the emitter, so interrupting the emitter does not interrupt the
listeners it started. (3) A listener interrupted because its plugin was
removed (BEH-BR-140) has not failed: it is not reported as `listener-failed`
(URS gap G23, CCR-BR-010).

```
REQUIREMENT: A `check`, `ask`, `parallel` or `waterfall` MUST apply the `OnEvent` triggers and
             then wait until each plugin that these name, and that would hear the event, is
             `active` or cannot be, before it takes the list of its listeners. It MUST
             hold no event. For these a plugin names the event also by `listens` of its manifest (CCR-BR-172). One that can start only after the caller has ended MUST be passed
             over with a warning (CCR-BR-159), but for a `check` it is missed (BEH-BR-142).
```

Before CCR-BR-159 no dispatch waited, so a rule in a plugin that slept let the first action
pass and refused the next. The sender of an `emit` still does not wait: nobody asks for an answer there.

## BEH-BR-142: parallel, check and ask

> **See:** [ADR-BR-020](../decisions/020-typed-event-bus.md)
> **Satisfies:** [URS-BR-013](../urs.md#urs-br-013-exchange-typed-events-between-plugins)

```
REQUIREMENT: `parallel` MUST run all `on` listeners, at most
             `concurrency` at once, await all, and return their results.
             `concurrency` is an option of the event key and defaults to
             `BridgerOptions.listenerConcurrency` (BEH-BR-138; 02 — Host
             Construction).
```

```
REQUIREMENT: The key of a `parallel` event MUST select what a listener failure
             does, with `failure`: `"settle"` (the default) MUST let every
             listener run to completion, fail the dispatch with the first
             failure in listener order, and report each other failure as a
             `listener-failed` host event; `"fail-fast"` MUST interrupt the
             remaining listeners at the first failure and fail the dispatch
             with that error. A listener interrupted under `"fail-fast"`
             can have performed a part of its side effect, and a listener of
             such an event MUST be written to be interruptible at any point.
```

```
REQUIREMENT: `check` MUST run `on` listeners one at a time in order, up to
             the first that fails. That failure MUST end the dispatch and be
             its result; when none fails the dispatch MUST succeed with
             nothing. A listener that succeeds with a value other than
             `undefined` MUST end the dispatch with a defect that names the
             event and whose rule it is, and the type of `on` MUST refuse one
             whose success is not `void` (CCR-BR-149, changing CCR-BR-111).
```

```
REQUIREMENT: `Event.check` MUST accept the option `requiredFrom`, the ids of
             one plugin or more. A dispatch of such an event MUST run no
             listener and MUST fail with `RuleMissing { event, plugins }`
             unless each of these plugins, of a realm that hears the
             dispatch (BEH-BR-140), has a listener that hears it.
             `plugins` MUST hold each one that has none: as an
             `InactivePlugin` (09, BEH-BR-081), as `{ id, realm, state:
             "active" }` when it runs and does not listen, or as `{ id,
             realm, state: "uninstalled" }`. The dispatch MUST wake
             `dormant` plugins as any other (27, BEH-BR-251). An empty list MUST be refused when
             the key is made, and for two key objects of one identifier, of
             which only one has the option, the bus MUST fail as it does for
             two modes (CCR-BR-129).
```

```
REQUIREMENT: `ask` MUST run `on` listeners one at a time in order, up to the
             first that answers or fails. A listener MUST return an `Option`
             of the answer: `Option.some(answer)` ends the dispatch with that
             answer, whatever it holds, and `Option.none()` passes the
             question on. When nobody answers the result MUST be
             `Option.none()` (CCR-BR-111).
```

```
REQUIREMENT: Cordis's `bail` MUST NOT be provided: Effect has no synchronous
             dispatch, and `ask` covers the first-answer pattern.
```

```
REQUIREMENT: When a listener of a `parallel`, `check`, `ask` or `waterfall`
             dispatch is interrupted because its plugin was removed during
             the dispatch (BEH-BR-140), or its registration has ended
             after the dispatch began and before the listener's turn, the
             dispatch MUST fail with a defect naming the event identifier.
             It MUST NOT skip the listener or substitute a result for it.
```

```
REQUIREMENT: The constructors of all modes but `emit` MUST accept the option
             `timeout` and MUST throw unless it is positive and finite. With it, a
             listener that the dispatch waits for and that has taken longer for itself
             in that dispatch, not counting the time inside `next`, MUST be
             interrupted, and the dispatch MUST end with a defect that names the event
             and the plugin. A `check` MUST NOT pass then. The dispatch
             MUST NOT wait longer than one second more for a listener that ignores
             its interruption, also when the dispatcher itself is interrupted. Such a
             listener keeps its lease until it ends. Without the option there is no
             limit (CCR-BR-208).
```

```
REQUIREMENT: While as many calls of one listener as `BridgerOptions.limits.listenerConcurrency`
             were given up in that way and still run, a dispatch of an event with a `timeout`
             MUST NOT call that listener, and MUST end at once with a defect that names
             the event and the plugin and says so. A `check` MUST NOT pass then. Once one of them has ended,
             the listener MUST be called again. A listener that is gone by its turn MUST be
             treated as without this rule (CCR-BR-211).
```

**Settled here (CCR-BR-208).** `Effect.timeout` around a dispatch frees the dispatcher only when the listener lets itself
be interrupted. A dispatch in a fiber of its own frees it always, but then a `waterfall` may run the
operation after its caller was told that it failed. So only the bus can limit this. The limit is on the key, as the owner of the event knows
what is long, and it is for each listener: a limit for the whole is the caller's `Deadline` (30, BEH-BR-291). It is a defect and no
refusal; a decision that has to count a late answer as one uses `Proposals.decide`.
**Settled here (CCR-BR-211).** Each call that is left behind keeps its plugin from stopping, and until then nothing limited their number. The limit is that on
calls of one listener under `emit`. It is not one call, as one payload that hangs would then
block the event for all others. Nobody sets it back: that one call ends is enough.
**Known limits:** a call counts from when it is given up, so those that run at the same moment can pass the limit together. The wait for plugins on
their way (below) is not limited.

**Settled here.** (0) The default is `settle` because the interrupted sibling
of `fail-fast` has no compensation rule: Bridger never rolls back a listener,
so a dispatch that cut one off mid-write has left it in an unknown state. A
caller that wants the first failure quickly, and accepts that, says so in
the key. (1) `parallel` returns results in listener order, not
completion order, so the result is deterministic. (2) A rule and a question
are two modes, because one that serves both must read an answer from what a
listener happens to return. A rule whose last effect returned a value would
end the chain, and the rules after it would never run. In `ask` only a
listener that says `Option.some` has answered
(CCR-BR-111). (3) A listener defect in `parallel`, `check` or `ask` propagates as a defect of the dispatch, as a callback
defect does under `use`. (4) A listener cut off by its plugin's removal is
treated the same way: its result is missing, and a dispatch that skipped it
would return a result that depends on when the removal happened (URS gap
G23, CCR-BR-010).

**Settled here (CCR-BR-149).** A rule that returns `false` most likely means to
refuse. Ignoring the value let the action pass with nobody told. It cannot
count as a refusal, as nothing says which error it stands for, so it is a
mistake in the rule, and the action does not happen. A type that hides the
value, such as an explicit `Effect<void>` around `Array.push`, leads to the
same defect: whoever writes the rule sees it at the first dispatch.

```
REQUIREMENT: `on` for a `check` event, called in the activation of a plugin whose
             definition does not have the event in `listens`, MUST be a defect that says so. A dispatch
             of `check` MUST run no listener and MUST fail with `RuleMissing`
             while a plugin that lists the event, of a realm that hears the
             dispatch, has no listener that hears it: it has
             `failed`, waits, is off by the refusal list, or runs and has not
             registered one. One that an operator has turned off, or that is being
             removed, MUST NOT be missed. A listener whose key does not fit the one of the dispatch MUST be
             in `plugins` with `state: "other-version"`, `listensFor` and `dispatched`.
             The error type of every `check` MUST include `RuleMissing` (CCR-BR-172).
```

```
REQUIREMENT: The close of the host MUST NOT let anything pass: from its begin on, and
             once it is over, a `check` MUST also miss each plugin that it would
             have missed or heard as the close began, and that has no listener that
             hears it now. One that is not installed any more MUST be in `plugins`
             with `state: "uninstalled"`. One that an operator had turned off or
             was removing by then MUST NOT be missed (CCR-BR-199).
```

The close unregisters plugins as they stop, so nobody was missed, and whoever still had the bus, such as a plugin in its
own cleanup, was told that all rules had let it pass. A plugin whose cleanup has to ask a rule requires a
service of the plugin that has it, which then stops after it.
**Rejected:** to fail every `check` of a closing host, since an event that nobody has a rule for forbids nothing.

**Settled here (CCR-BR-172).** Until now a rule whose plugin had failed let everything pass, unless the
owner of the event had thought of it. The host could not tell a rule that was never wanted from one that is
broken, as only the build of a plugin says what it listens to. Now the definition says it. A plugin that is
installed is wanted; whoever wants to go on without its rule turns it off, which leaves a record.
**Rejected:** to miss a plugin only because an earlier run of it had listened, since a rule that fails at the first start
has never been heard. **Known limit:** the rule of a child is not missed while its parent restarts, as the child is not installed then.

**Settled here (CCR-BR-129).** A `check` nobody listens to succeeds: most
rules are optional, and the owner of an event cannot know them. It does know
the ones without which it must not go on, and names them on the key, next to
the payload and the error, so that no dispatcher can forget to ask. They are
named by plugin and not counted, as "one rule or more" would be met by any
other. At first `check` did not wait for one that was on its way; it does since
CCR-BR-159 and CCR-BR-160.

```
REQUIREMENT: A defect of a listener of `check`, `ask`, `parallel` or `waterfall`, which
             the dispatcher gets, MUST also be logged once, and told as `listener-failed`,
             with the plugin that it is from. A failure is an answer and MUST NOT be
             told. A defect that comes out of `next` is not that of the listener
             around it (CCR-BR-158). Nor is one that has left the work of another
             listener, or of an extension (19, BEH-BR-168), inside it. The next
             dispatch that ends with the same value MUST be told again (CCR-BR-180).
```

```
REQUIREMENT: So MUST a defect with which a call of such a listener ends after it was
             interrupted, because it took too long, or because the dispatcher was
             interrupted: also when nobody waits for the call any more. A dispatcher
             that is interrupted MUST end with the defects with which the call has ended by then
             (CCR-BR-227).
```

Until then nobody heard of a listener that broke as it cleaned up, such as one that could not give back a
connection: whoever would have told of it had stopped to wait. It is now told of in the fiber of the call itself. What the dispatcher's
own code behind `next` breaks with is laid to nobody, as before. If that happens more than a second after the dispatcher was interrupted, nobody is there to get it.

```
REQUIREMENT: A `check`, `ask`, `parallel` or `waterfall` MUST also wait for each plugin that has
             listened to the event in an earlier run and is on its way to run again: it
             restarts, is being replaced, or waits for a provider that does. It MUST NOT
             wait for one that is `failed`, turned off, removed, or stopped with a
             provider that goes (CCR-BR-160).
```

Before that a rule let everything pass between the stop of its plugin and the next start, and nobody
heard of it.

```
REQUIREMENT: A dispatch that waits for its listeners MUST ask again, after each
             change, for whom it has to wait, until none of them is on its way:
             also for one that begins to restart, or falls asleep, while it waits
             for another. It MUST wake a plugin at most twice (CCR-BR-194).
```

It asked only once, as it began. A `parallel` then came back without the answer of a plugin that restarted
meanwhile, and nobody was told. Without the bound, two plugins with a very short `idle` could take turns for ever.

## BEH-BR-143: waterfall composes around listeners

> **See:** [ADR-BR-020](../decisions/020-typed-event-bus.md)
> **Satisfies:** [URS-BR-013](../urs.md#urs-br-013-exchange-typed-events-between-plugins)

```
REQUIREMENT: `waterfall(event, payload)(final)` MUST compose the event's
             `around` listeners in order over `final`: each receives the
             payload, if the event has one, and a `next` that runs the rest
             of the chain.
```

```
REQUIREMENT: An `around` listener MAY adapt the result of `next`. One that
             does not run `next` MUST short-circuit the chain: its result is
             the dispatch result.
```

```
REQUIREMENT: Each `observe` listener of the event MUST be told once, after the
             payload, the `Exit` with which the dispatch has ended for the
             dispatcher: the outcome of the whole chain, be it a failure, a
             defect or an interruption. The dispatch MUST NOT wait for it,
             and nothing it does MUST change the outcome. It MUST run as a
             listener of `emit` does (BEH-BR-141): in a fiber of the host,
             within its `maxInFlight`, with its failures reported as
             `listener-failed` and its drops as `listener-overflow`
             (CCR-BR-111).
```

```
REQUIREMENT: `next` MUST run the rest of the chain at most once per listener
             invocation. A second run, sequential or concurrent, MUST NOT run
             the tail again and MUST fail the dispatch with a defect naming
             the event identifier, also when the listener has caught what
             the second run failed with. A `next` that is run after the
             listener has returned MUST fail the same way (CCR-BR-061).
```

```
REQUIREMENT: While `next` runs, neither the `timeout` of the event nor the second
             after it MUST run for the listener around it. Once a listener is given up
             (BEH-BR-142), its `next` MUST run nothing (CCR-BR-208).
```

```
REQUIREMENT: `final` MUST run in the dispatcher's own context, its actor
             and services included, with the plugins of the listeners around
             it added to `HeldPlugins`: it is the dispatcher's code, and
             those listeners wait for it (CCR-BR-061). So when it closes the
             scope of one of them, that close MUST NOT wait for that
             listener (CCR-BR-202).
```

**Settled here.** (1) `waterfall` runs only `around` and `observe` listeners,
and `emit`, `parallel`, `check` and `ask` run only `on` listeners; a listener is
registered for one style of dispatch, which the key's mode fixes (BEH-BR-138).
(2) Taking part and watching are two functions, not two roles of one. Cordis
admits that "not calling `next` vetoes" is right for a policy and a bug for an
observer; `observe` has no `next`, so an observer can neither veto by accident
nor slow the dispatch, and it sees what the dispatcher sees rather than the
result at its own place in the chain (CCR-BR-111). (3) `next` is once-only rather than memoised: handing the
second caller the first result would hide a listener that believes it re-ran
the tail. (4) A decision that must be attributed, timed or refused to some
owners is not for an `around` listener but for `Proposals.decide`
([26 — Versioned Contracts](./26-versioned-contracts.md), BEH-BR-237), which has
a deadline and names who refused; an answer in place of `next` is
unrecorded, and unbounded unless the event has a `timeout`, a convenience for middleware. Host operations are not events and
stay under BEH-BR-144.

`waterfall` is for middleware. A decision that needs a
deadline or the names of those who refused uses `Proposals.decide`
([26 — Versioned Contracts](./26-versioned-contracts.md), BEH-BR-237).

## BEH-BR-144: Dispatch context, and no veto over host operations

> **Invariant:** [INV-BR-016](../invariants.md#inv-br-016-a-re-entrant-wait-fails-fast)
> **See:** [ADR-BR-020](../decisions/020-typed-event-bus.md), [ADR-BR-032](../decisions/032-operation-gate.md)
> **Satisfies:** [URS-BR-013](../urs.md#urs-br-013-exchange-typed-events-between-plugins), [URS-BR-024](../urs.md#urs-br-024-require-approval-before-a-regulated-change)
> **Risk:** [RSK-BR-014](../gxp/03-risk-assessment.md#rsk-br-014)

```
REQUIREMENT: `parallel`, `check`, `ask` and the `around` listeners of
             `waterfall` MUST run in the dispatcher's fiber context — tracing span, log annotations,
             `@bridger/core/HeldPlugins` and `@bridger/core/CurrentTransition`
             (09 — Leases, BEH-BR-088). The listeners of `emit`, and those
             that observe, MUST run in fibers that inherit the same, except
             `CurrentTransition`: nobody awaits them (BEH-BR-141,
             BEH-BR-143), so they carry no plugin in it. The
             one exception: every listener MUST
             run with `@bridger/core/CurrentActor` reset to
             `Actor.unattributed` (22 — Attributable Operations,
             BEH-BR-187), with `CurrentPlugin` set to the listener owner's
             principal (28 — Plugin Principal and Mandatory Policy,
             BEH-BR-258) and `CurrentAnnotations` filtered to flow "events"
             (30 — Operation Context Annotations, BEH-BR-292). Each listener
             MUST run with the dispatcher's `CurrentCorrelation`, taken when
             the dispatch starts (22 — Attributable Operations, BEH-BR-187).
             The listener's own plugin MUST be added to `HeldPlugins`, as it
             holds it (BEH-BR-140), and `@bridger/core/ActivePlugin` MUST
             name that plugin. Nothing else of the dispatcher's context
             than Effect's own references MUST be visible to a listener: a
             service of the caller would be reachable without being declared
             (05, BEH-BR-036; CCR-BR-061).
```

```
REQUIREMENT: The bus MUST carry, in the running fiber's context, the chain of
             events whose listeners it is inside. A dispatch started while
             that chain holds `emitDepthCap` events
             (`BridgerOptions.emitDepthCap`, default 16; 02) MUST fail with a
             defect naming the chain, from the outermost event to the refused
             one. In a listener that nobody awaits the defect ends that listener and is reported
             as `listener-failed` like any listener defect (BEH-BR-141).
```

```
REQUIREMENT: The chain MUST go on through an `emit`, and through whatever a
             listener waits for: a round of proposals, a configuration that a
             call reads, the gate, the capability policy and the
             fingerprinter. A build, a finalizer, `background`, `start`,
             `whenAvailable`, a health check and what the host only tells,
             such as an audit sink, MUST start with an empty chain: they may
             outlive whoever caused them, and would be refused legitimate
             work for as long as they live (CCR-BR-202).
```

**Settled here (CCR-BR-209).** A loop that begins a new run each time has no end, and the host tells nobody of it: a listener that
restarts or installs a plugin whose build, finalizer or work dispatches the event again, or that starts such work. To the host it
is the same as a supervisor whose upstream is down, or a poller: the same code, with the same events in the same order. To end it is
its author's part. **Rejected:** a warning once an event is among its own causes, as it is false for each such supervisor,
poller and queue, and one by count or by rate, as nobody knows the number.

```
REQUIREMENT: The bus MUST NOT offer any hook through which a listener can
             veto, delay or rewrite a host operation. Lifecycle observation
             MUST stay on `Host.events`.
```

```
REQUIREMENT: Authorisation of host lifecycle operations MUST go through the
             `OperationGate` port only (behaviour 25), never through an
             event. Application events MUST keep no veto over the host.
```

Inheriting `HeldPlugins` means a listener that, under a dispatcher holding a
lease, tries to remove that dispatcher's provider fails with `WouldDeadlock`
rather than hanging; inheriting `CurrentTransition` does the same for a
listener a build or finalizer awaits. `CurrentActor` is not inherited because a listener is
plugin code: an operator's identity carried into it would let a host call the
listener makes be recorded as that operator's action. A listener that mutates
the host states its own actor.

SPEC.md says veto-style hooks over host operations are not provided.
[ADR-BR-032](../decisions/032-operation-gate.md) amends that for **host
lifecycle operations only**, by adding one dedicated port rather than a veto
event: a decision that can refuse a regulated change must be one accountable
call, recorded as such, which a prioritised list of listeners — any of which
could be removed, fail silently under `emit`, or belong to the plugin being
changed — cannot be.

---

_Previous: [15 — Optional and Reactive Dependencies](./15-optional-and-reactive.md)_ · _Next: [17 — Realms and Interception](./17-realms-and-interception.md)_
