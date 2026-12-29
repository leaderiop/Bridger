# 16 — Event Bus

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-BEH-16                                               |
> | Revision       | 0.29                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.29 (2026-12-29): `OnEvent` triggers and held events exist (CCR-BR-106)<br>0.28 (2026-12-29): BEH-BR-137, 138, 141 and 143: one named payload, and one constructor for each dispatch mode (CCR-BR-077)<br>0.27 (2026-12-28): Source: `CodeContext.ts` (CCR-BR-070)<br>0.26 (2026-12-28): Source: `defineRealm` exists (CCR-BR-067)<br>0.25 (2026-12-28): BEH-BR-141 whose failure a removed listener is (CCR-BR-064)<br>0.24 (2026-12-28): BEH-BR-140: whether a listener may be called is decided in the step that takes its lease (CCR-BR-062)<br>0.23 (2026-12-28): Source: exists without access policies, `OnEvent` triggers and `CurrentPlugin`; the bus keeps its own lists and a running listener is a lease on its plugin, not a use of a `ContributionRegistry`; a plugin hears events exactly while it is starting or active; a listener that ends itself; the interface shows modes, roles and options; `final` runs as the dispatcher (CCR-BR-061)<br>0.22 (2026-12-28): `listener-failed` and `listener-overflow` name the owner by `plugin` (CCR-BR-047)<br>0.21 (2026-11-22): BEH-BR-141 `inspect` lists the cumulative drops of each listener (improvement report 04, R4)<br>0.20 (2026-11-22): a decision table for choosing between `emit`, `serial`, `waterfall`, a hook point and the `OperationGate`; the failure policy of a listener stated in one place; BEH-BR-140 priority and `prepend` precedence and why there is no global option, the bus being shared by all realms (improvement report 04, R5, EV-11)<br>0.19 (2026-11-22): BEH-BR-138 every event declared in the repository is listed in the generated event catalog, which the documentation gate checks (improvement report 04, R2)<br>0.18 (2026-11-22): BEH-BR-141 `listener-failed` and `listener-overflow` carry the listener's identifier and its owning plugin (improvement report 04, R6)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-beh-16) |

---

Plugins need to tell each other things — an invoice was posted, a document
was signed — without requiring each other's services. This file converts
SPEC.md "Typed events and hooks": the `Bridger.Events` base service, typed
`EventKey`s, listener registration and order, the four dispatch modes, the
context listeners run in, and the absence of veto hooks over host
operations. This file owns BEH-BR-137–144 and uses all eight.

Source: `packages/core/src/EventBus.ts`, with `packages/core/src/Lease.ts` for the
lease of a running listener, `packages/core/src/CodeContext.ts` for what it sees and
`packages/core/src/Host.ts`, which makes the
bus, reports its events and lists listeners in `inspect`. Not implemented, as
what they concern does not exist: the `AccessPolicy` and `CurrentPlugin`.

Lifecycle observation is not on this bus; it is `Host.events`
([13 — Observability and Diagnostics](./13-observability-and-diagnostics.md)).

**Which mechanism.** Four mechanisms let code take part in something another
part of the system does. They differ in what the participant may change, who
is told when it fails, and what is recorded, and an author chooses by the
first row that fits:

| The author needs | Use | A failing participant | Recorded |
| --- | --- | --- | --- |
| to tell others something happened, and not care who hears | `emit` | reported as `listener-failed`; the emitter never sees it (BEH-BR-141) | host event only |
| the first answer of several, or all answers | `serial`; `parallel` | fails the dispatch (BEH-BR-142) | nothing |
| to wrap an operation: observe it, adapt its result | `waterfall` with `observe` | fails the dispatch; a skipped `next` is repaired and reported (BEH-BR-143) | host event on a skip |
| to answer for an operation without running it | `waterfall` with `decide` | fails the dispatch | nothing |
| a decision with registration rules, a deadline, a failure policy and a record of who decided | a hook point ([31](./31-hook-points.md)) | by the point's `onError` (BEH-BR-302, BEH-BR-310) | the decision record (BEH-BR-305) |
| to permit or refuse a host lifecycle operation | the `OperationGate` port ([25](./25-operation-gate.md)) | fails closed: a defect, a timeout or a malformed answer refuses (BEH-BR-221) | the operation's audit record |

Three failure vocabularies meet here and must not be confused: the **listener
failure policy** of this file (isolated, reported, never retried; it has no
options); `onError` of a hook point (`"deny"` or `"skip"`, per point and per
contribution, [31](./31-hook-points.md)); and `onFailure` of a forked runtime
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
  readonly on: <Args extends EventArgs, Result, E, Mode extends "emit" | "parallel" | "serial">(
    event: EventKey<Args, Result, E, Mode>,
    listener: (...args: Args) => Effect.Effect<Result, E>,
    options?: OnOptions[Mode]
  ) => Effect.Effect<void, never, Scope.Scope>
  readonly around: <Args extends EventArgs, Result, E>(          // waterfall listener (middleware)
    event: EventKey<Args, Result, E, "waterfall">,
    listener: (...args: [...Args, next: Effect.Effect<Result, E>]) => Effect.Effect<Result, E>,
    options: { readonly role: "observe" | "decide"; readonly priority?: number; readonly prepend?: boolean }
  ) => Effect.Effect<void, never, Scope.Scope>
  readonly emit: <Args extends EventArgs>(event: EventKey<Args, unknown, unknown, "emit">, ...args: Args) => Effect.Effect<void>
  readonly parallel: <Args extends EventArgs, R, E>(event: EventKey<Args, R, E, "parallel">, ...args: Args) => Effect.Effect<readonly R[], E>
  readonly serial: <Args extends EventArgs, R, E>(event: EventKey<Args, R, E, "serial">, ...args: Args) => Effect.Effect<Option.Option<Exclude<R, undefined | void>>, E>
  readonly waterfall: <Args extends EventArgs, R, E>(
    event: EventKey<Args, R, E, "waterfall">, ...args: Args) => (final: Effect.Effect<R, E>) => Effect.Effect<R, E>
}
interface OrderOptions { readonly priority?: number; readonly prepend?: boolean }
interface ListenerOptions extends OrderOptions { readonly maxInFlight?: number; readonly serialised?: boolean }   // BEH-BR-141
interface AwaitedOptions extends OrderOptions { readonly maxInFlight?: never; readonly serialised?: never }
interface OnOptions { readonly emit: ListenerOptions; readonly parallel: AwaitedOptions; readonly serial: AwaitedOptions }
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
(CCR-BR-032).

## BEH-BR-138: Events are typed keys

> **See:** [ADR-BR-020](../decisions/020-typed-event-bus.md), [ADR-BR-011](../decisions/011-serviceid-is-key-identity.md)
> **Satisfies:** [URS-BR-013](../urs.md#urs-br-013-exchange-typed-events-between-plugins), [URS-BR-003](../urs.md#urs-br-003-catch-undeclared-dependencies-at-compile-time)
> **Risk:** [RSK-BR-010](../gxp/03-risk-assessment.md#rsk-br-010)

```ts
type EventMode = "emit" | "parallel" | "serial" | "waterfall"
type EventArgs = [] | [payload: unknown]                                   // one payload, or none
interface EventKey<Args extends EventArgs, Result, E, Mode extends EventMode> {
  readonly id: string; readonly mode: Mode
  readonly concurrency?: number; readonly failure?: "settle" | "fail-fast"   // `parallel` keys only (BEH-BR-142)
}

const InvoicePosted = Event.emit<{ readonly invoiceId: string }>("billing/invoice-posted")
const Priced = Event.parallel<{ readonly itemId: string }, number, PriceUnknown>("shop/priced", { concurrency: 4 })
//                            ^ payload                    ^ result ^ error of each listener and of the dispatch
```

```
REQUIREMENT: An event MUST be an `EventKey<Args, Result, E, Mode>` made by
             the constructor of its one dispatch mode, `Event.emit`,
             `Event.parallel`, `Event.serial` or `Event.waterfall`. It MUST
             carry the type of its payload, one value or none, and, but for
             `emit`, those of the result and the error of its listeners
             (CCR-BR-077). A listener whose signature does not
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
             as no emitter ever sees it (BEH-BR-141; CCR-BR-077).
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
REQUIREMENT: Every event key, hook point and `Host.events` tag declared in the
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

**Settled here.** The bus matches listeners to dispatches by `EventKey.id`.
Unlike service keys, there is no activation at which two key objects could
be compared, so the bus does not fail on two key objects that share an `id`;
it cannot detect a changed shape under an unchanged identifier, exactly as
the core cannot for services ([RSK-BR-010](../gxp/03-risk-assessment.md#rsk-br-010)).
The versioned-identifier convention is the mitigation. The one thing it does
detect is a changed *mode*: the bus records the mode of an identifier at its
first registration or dispatch and refuses a key that disagrees (improvement
report 04, EV-01). Cordis gives each event exactly one mode for the same
reason: a listener cannot then be registered for a style the emitter never
uses and be silently never called.

## BEH-BR-139: Listener lifetime is the registering scope

> **See:** [ADR-BR-020](../decisions/020-typed-event-bus.md), [ADR-BR-024](../decisions/024-shared-state-helpers.md)
> **Satisfies:** [URS-BR-013](../urs.md#urs-br-013-exchange-typed-events-between-plugins)

```
REQUIREMENT: `on` and `around` MUST register the listener for the lifetime of
             the caller's `Scope` and MUST remove it when that scope closes.
             There MUST be no separate unregistration API.
```

```
REQUIREMENT: `on` MUST accept only keys whose mode is `"emit"`, `"parallel"`
             or `"serial"`, and `around` only keys whose mode is
             `"waterfall"` (BEH-BR-138).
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
removes the bookkeeping that defect comes from. Ownership is reported to
`inspect` through the `report` operation of `@bridger/core/ActivePlugin`
([13 — Observability and Diagnostics](./13-observability-and-diagnostics.md)).
When an `AccessPolicy` is wired, registering a listener consults it first and
a refusal registers nothing
([28 — Plugin Principal and Mandatory Policy](./28-plugin-principal-and-mandatory-policy.md),
BEH-BR-264).

## BEH-BR-140: Listener order and the dispatch snapshot

> **See:** [ADR-BR-020](../decisions/020-typed-event-bus.md), [ADR-BR-024](../decisions/024-shared-state-helpers.md)
> **Satisfies:** [URS-BR-013](../urs.md#urs-br-013-exchange-typed-events-between-plugins)

```
REQUIREMENT: Listeners MUST be ordered by `priority` ascending (default 0),
             then by registration order. `prepend` MUST place a listener
             first among listeners of equal priority.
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
             the limits of the operation, and parks, reports or revokes as
             it does for a `use` (BEH-BR-085; CCR-BR-061).
```

```
REQUIREMENT: When the scope of a listener closes while its plugin runs on,
             or that of a listener outside any plugin, the close MUST wait
             for its running calls up to `BridgerOptions.drainTimeout` (02 —
             Host Construction), and then interrupt them and await their
             finalizers. It MUST NOT wait first when the plugin's build has
             failed, and MUST NOT wait at all when the scope is closed from
             within a call of that very listener, which could never end
             (CCR-BR-061).
```

```
REQUIREMENT: A dispatch MUST use the listener list as of its start. A
             listener whose plugin is removed during a dispatch MUST either
             already have completed or be interrupted at the limit of that
             removal.
```

**Settled here.** (1) `priority` orders first, and `prepend` only orders
among listeners of equal priority: a listener that must run before every
other takes a lower priority, not `prepend`. (2) There is no global option:
the bus is one service shared by every realm (BEH-BR-137), so a listener
registered by any plugin hears every dispatch whatever realm the emitter is
in, and realms do not partition listeners (INV-BR-020 concerns resolution of
keys, which BEH-BR-146 defines, not the bus). An application that wants a
listener to hear only some emitters filters on the payload, or on
`CurrentPlugin` (BEH-BR-144).

(3) The bus keeps its lists itself. An earlier revision stored them in a
`ContributionRegistry` ([19](./19-contribution-registry.md)), whose removal
waits inside the closing scope: there a stop can no longer park, be aborted
or report who holds it, and its wait competes with `closeTimeout`. As a
lease, a running listener is waited for where every other user of the plugin
is, by the one mechanism that core has for it (CCR-BR-061). A dispatch that saw listeners added
mid-flight would make its results depend on timing.

## BEH-BR-141: emit is fire and forget

> **See:** [ADR-BR-020](../decisions/020-typed-event-bus.md), [ADR-BR-050](../decisions/050-dormant-veto-and-hook-phases.md)
> **Satisfies:** [URS-BR-013](../urs.md#urs-br-013-exchange-typed-events-between-plugins), [URS-BR-050](../urs.md#urs-br-050-let-a-plugin-started-by-an-event-receive-that-event)
> **Risk:** [RSK-BR-016](../gxp/03-risk-assessment.md#rsk-br-016), [RSK-BR-058](../gxp/03-risk-assessment.md#rsk-br-058)

```
REQUIREMENT: `emit` MUST accept only a key whose mode is `"emit"`; `parallel`,
             `serial` and `waterfall` likewise accept only their own mode
             (BEH-BR-138).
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
             report of a listener failure: `emit`, a skipped `next`
             (BEH-BR-143) and the failures `parallel` reports beside the one
             that fails the dispatch (BEH-BR-142).
```

An emitter that must know whether a listener failed uses `parallel` or
`serial`; `emit` is for notifications whose sender should not care. When an
`AccessPolicy` is wired, every dispatch consults it for the emitter before
any listener runs (28, BEH-BR-264). A dispatch applies the `OnEvent`
triggers of `dormant` plugins declaring the event at once, without delay;
the event is held for each plugin it wakes and delivered to that plugin once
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
REQUIREMENT: A dispatch that applies an `OnEvent` trigger MUST hand the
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
REQUIREMENT: `maxInFlight` and `serialised` MUST be accepted for a listener of
             an `emit` event only: the other dispatches wait for their
             listeners, and have no use for them (CCR-BR-077).
```

```
REQUIREMENT: The number of invocations of one `on` listener in flight under
             `emit`, running or waiting for its turn, MUST be bounded by the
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
an invocation is reached through `parallel` or `serial`, which await it, or
through the durable bus (`@bridger/durable-bus`, a separate contract). The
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

## BEH-BR-142: parallel and serial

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
REQUIREMENT: `serial` MUST run `on` listeners one at a time in order. The
             first listener that returns a defined result MUST end the chain
             with `Option.some(result)`; if none does, the result MUST be
             `Option.none()`. A typed failure MUST end the chain and fail the
             dispatch.
```

```
REQUIREMENT: Cordis's `bail` MUST NOT be provided: Effect has no synchronous
             dispatch, and `serial` covers the first-answer pattern.
```

```
REQUIREMENT: When a listener of a `parallel`, `serial` or `waterfall`
             dispatch is interrupted because its plugin was removed during
             the dispatch (BEH-BR-140), or its contribution was withdrawn
             after the dispatch began and before the listener's turn, the
             dispatch MUST fail with a defect naming the event identifier.
             It MUST NOT skip the listener or substitute a result for it.
```

**Settled here.** (0) The default is `settle` because the interrupted sibling
of `fail-fast` has no compensation rule: Bridger never rolls back a listener,
so a dispatch that cut one off mid-write has left it in an unknown state. A
caller that wants the first failure quickly, and accepts that, says so in
the key. (1) `parallel` returns results in listener order, not
completion order, so the result is deterministic. (2) "Defined" in `serial`
means not `undefined`; `null` is a result. (3) A listener defect in
`parallel` or `serial` propagates as a defect of the dispatch, as a callback
defect does under `use`. (4) A listener cut off by its plugin's removal is
treated the same way: its result is missing, and a dispatch that skipped it
would return a result that depends on when the removal happened (URS gap
G23, CCR-BR-010).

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
REQUIREMENT: Every `around` listener MUST declare a role in its options:
             `"observe"` or `"decide"`. Registering one without a role MUST be
             a compile error.
```

```
REQUIREMENT: A `decide` listener that does not run `next` MUST short-circuit
             the chain; its result is the dispatch result. An `observe`
             listener MUST run `next` and MAY transform its result.
```

```
REQUIREMENT: When an `observe` listener returns without having run `next`,
             the bus MUST run the rest of the chain itself, MUST use the
             tail's result as the dispatch result, and MUST report a
             `listener-failed` host event with the message "observer skipped
             next". An observer's failure before `next` ends the dispatch
             like any listener failure (BEH-BR-142).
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
REQUIREMENT: `final` MUST run in the dispatcher's own context, its actor
             and services included, with the plugins of the listeners around
             it added to `HeldPlugins`: it is the dispatcher's code, and
             those listeners wait for it (CCR-BR-061).
```

**Settled here.** (1) `waterfall` runs only `around` listeners, and `emit`,
`parallel` and `serial` run only `on` listeners; a listener is registered
for one style of dispatch, which the key's mode fixes (BEH-BR-138). (2) The
role replaces the convention "observers should run `next`". Cordis admits
that "not calling `next` vetoes" is right for a policy and a bug for an
observer; here the observer cannot veto by accident, and a policy says so by
declaring `decide`. (3) `next` is once-only rather than memoised: handing the
second caller the first result would hide a listener that believes it re-ran
the tail. (4) A decision that must be attributed, timed or refused to some
owners is not a `decide` listener but a hook point
([31 — Hook Points](./31-hook-points.md), BEH-BR-308), which keeps the
deadline, breaker and decision record; `decide` is unrecorded and
unbounded, a convenience for middleware. Host operations are not events and
stay under BEH-BR-144.

`waterfall` is for middleware. A dispatch that needs registration rules, a
deadline or a record of who decided uses a hook point
([31 — Hook Points](./31-hook-points.md)).

## BEH-BR-144: Dispatch context, and no veto over host operations

> **Invariant:** [INV-BR-016](../invariants.md#inv-br-016-a-re-entrant-wait-fails-fast)
> **See:** [ADR-BR-020](../decisions/020-typed-event-bus.md), [ADR-BR-032](../decisions/032-operation-gate.md)
> **Satisfies:** [URS-BR-013](../urs.md#urs-br-013-exchange-typed-events-between-plugins), [URS-BR-024](../urs.md#urs-br-024-require-approval-before-a-regulated-change)
> **Risk:** [RSK-BR-014](../gxp/03-risk-assessment.md#rsk-br-014)

```
REQUIREMENT: `serial`, `parallel` and `waterfall` MUST run listeners in the
             dispatcher's fiber context — tracing span, log annotations,
             `@bridger/core/HeldPlugins` and `@bridger/core/CurrentTransition`
             (09 — Leases, BEH-BR-088). `emit` MUST run them in child fibers
             that inherit the same, except `CurrentTransition`: `emit` does
             not await them (BEH-BR-141), so they carry no plugin in it. The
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
             one. Under `emit` the defect ends that listener and is reported
             as `listener-failed` like any listener defect (BEH-BR-141).
```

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
