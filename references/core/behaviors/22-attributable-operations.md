# 22 — Attributable Operations

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-BEH-22                                               |
> | Revision       | 0.49                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.49 (2027-01-02): BEH-BR-185: `Actor` is also its schema (CCR-BR-223)<br>0.48 (2027-01-01): Source: `Actor.narrow` exists (CCR-BR-217)<br>0.47 (2026-12-31): BEH-BR-187: the policy, the sinks and `onClose` find no correlation; `Port.ts` (CCR-BR-179)<br>0.46 (2026-12-31): `mount` of `Plugin.Runtime` (CCR-BR-172)<br>0.45 (2026-12-31): BEH-BR-188: `configFrom` in place of `NextConfig` (CCR-BR-171)<br>0.44 (2026-12-31): the operations have their places (ADR-BR-059) (CCR-BR-167)<br>0.43 (2026-12-30): `awaitSettled` is gone (CCR-BR-161)<br>0.42 (2026-12-30): BEH-BR-185, 187: `actor` of a context may be left out (CCR-BR-157)<br>0.41 (2026-12-30): decisions with `Proposals.decide` in place of hook points (CCR-BR-148)<br>0.40 (2026-12-30): `install` checks `config` (CCR-BR-144)<br>0.39 (2026-12-29): `interceptions`, `mandatoryInterceptions`, `interceptionCatalog`, `mandatoryInterceptionIds` (CCR-BR-136)<br>0.38 (2026-12-29): `requireActive` is read-only (CCR-BR-128)<br>0.37 (2026-12-29): BEH-BR-186: `StopOptions`, `ReplaceOptions.rollback` and `NextConfig`; BEH-BR-188: what the source has is decoded at step 4 too, and a clear by `replace` asks no port (CCR-BR-110, CCR-BR-114); BEH-BR-190: the cause of an `intent-ended` record of an undone operation (CCR-BR-109)<br>0.36 (2026-12-29): Source: `Operations.ts` (CCR-BR-094)<br>0.35 (2026-12-29): Source: `Configuration.ts` (CCR-BR-093)<br>0.34 (2026-12-29): BEH-BR-188: the port has one method, `forChange` (CCR-BR-088)<br>0.33 (2026-12-29): BEH-BR-186: no `realm` in the options (CCR-BR-086)<br>0.32 (2026-12-29): BEH-BR-186: the type of `acknowledgeAuditDegraded` asks for a `reason` (CCR-BR-084)<br>0.31 (2026-12-29): BEH-BR-191: `CloseReport.audit` (CCR-BR-081)<br>0.30 (2026-12-29): `unmount` belongs to the handle of a child (CCR-BR-078)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-beh-22) |

---

A regulated user of Bridger must be able to say, for every change to the
plugin set, *who* asked for it, *why*, and *what caused* the changes nobody
asked for directly. This file gives every mutating host operation an
attribution — an `Actor`, an optional reason and a correlation — fixes the
order in which a mutating call is checked, attributed, gated, recorded and
run, and attributes the host's own consequential transitions to the system
with a link to their cause. It has no SPEC.md source section: it is a GxP hook
added to the core design ([ADR-BR-028](../decisions/028-gxp-scope.md),
[ADR-BR-029](../decisions/029-attributable-mutations.md)). This file owns
BEH-BR-185–192 and uses all eight.

> **What core does not do — and who does**
>
> | Concern | Core | Responsible |
> | --- | --- | --- |
> | Authentication — proving the `Actor` is who it claims | Not done. The actor is taken as given. | Consumer (its identity provider and session handling) |
> | Storage of audit records | Not done. Records are handed to the `AuditSink` and not kept. | Consumer's sink, or the `@bridger/gxp` companion |
> | Retention and archiving | Not done. | Consumer / companion |
> | Durability | Not done. Core makes no durability claim. | Consumer's store / companion |
> | Review of the trail | Not done. | Consumer's procedures; companion tooling |
> | E-signature manifestation and record linking | Not done. The `OperationGate` is the seam. | Companion and consumer |
> | Tamper evidence | Not provided. `verifyAuditSequence` detects gaps and duplicates only. | Consumer's store / companion |
>
> The companion's part is specified as a Draft in [`references/gxp/`](../../gxp/README.md). Nothing in core
> makes a deployment compliant with any regulation; core provides hooks that
> *support* the consumer's controls.

Source: `packages/core/src/Attribution.ts`, `packages/core/src/Annotations.ts`,
`packages/core/src/Configuration.ts` (step 4, what a call changes in the
configuration), `packages/core/src/ConfigFingerprinter.ts` (step 4a), `packages/core/src/Oversight.ts` (the order of the steps, and the records
of a call), `packages/core/src/CodeContext.ts` (what a plugin's code, and that of a port, is part of), `packages/core/src/Port.ts` (how a port is asked), `packages/core/src/Operations.ts`
(what is checked in step 4 and asked again in step 7) and `packages/core/src/Host.ts`,
which implement BEH-BR-185, 186,
187, 189, 190 and 191 for the operations that exist, children and `reconcile` included, and BEH-BR-188
without step 4b. Without a sink the actor and the reason
are checked and go nowhere. The record
written for each step is in [23 — Audit Sink and Record](./23-audit-sink-and-record.md),
time and identifiers in [24 — Time, Identifiers and Sequence](./24-time-ids-and-sequence.md),
and the gate in [25 — Operation Gate](./25-operation-gate.md).

## BEH-BR-185: Actor and OperationContext

> **Invariant:** [INV-BR-025](../invariants.md#inv-br-025-no-mutation-proceeds-without-required-attribution)
> **See:** [ADR-BR-029](../decisions/029-attributable-mutations.md)
> **Satisfies:** [URS-BR-021](../urs.md#urs-br-021-know-who-changed-the-plugin-set-when-and-why)
> **Risk:** [RSK-BR-005](../gxp/03-risk-assessment.md#rsk-br-005)
> **Regulatory:** supports 21 CFR 11.10(e); EU GMP Annex 11 §12.4; ALCOA+ Attributable

```ts
// illustrative — not type-checked
interface Actor {
  readonly id: string
  readonly kind: "user" | "service" | "system"
  readonly display?: string
}
declare const Actor: Schema.Codec<Actor> & {   // also its schema (CCR-BR-223)
  readonly system: Actor        // { id: "bridger:system",       kind: "system", display: "Bridger host" }
  readonly unattributed: Actor  // { id: "bridger:unattributed", kind: "system", display: "Unattributed" }
}

interface OperationContext {
  readonly actor?: Actor   // CurrentActor when left out
  readonly reason?: string
  readonly correlationId?: string
  readonly annotations?: Annotations   // typed labels (30 — Operation Context Annotations)
}

type Operation =
  | "install" | "remove" | "replace" | "retry" | "reconfigure" | "restart"
  | "disable" | "enable" | "abort" | "retryCleanup" | "reconcile" | "defineRealm" | "retireRealm" | "shutdown"
  | "acknowledgeAuditDegraded"

type SystemTransition =
  | "system-start" | "system-stop" | "runtime-failure" | "lease-revoked" | "health-degraded"
  | "intent-ended" | "lazy-triggered" | "lazy-idle" | "handoff" | "start-refused" | "unmount-requested"
  | "leak-acknowledged"
```

```
REQUIREMENT: `Actor` MUST also be the schema of an actor, the one that a record has (23), so that an
             application can store who has asked or approved (CCR-BR-223).
```

`annotations` is the extensible bag of
[30 — Operation Context Annotations](./30-operation-context-annotations.md)
(BEH-BR-289); `retireRealm` is the operation of
[33 — Realm Families](./33-realm-families.md) (BEH-BR-335); `lazy-triggered`
is recorded when a lazy plugin leaves `dormant`
([27 — Manifest and Lazy Activation](./27-manifest-and-lazy-activation.md),
BEH-BR-248), `lazy-idle` when an idle loaded plugin returns to it (BEH-BR-252), `handoff` once per attempted state handoff, or skipped by
`cold: true` ([34 — State Handoff](./34-state-handoff.md), BEH-BR-350), and
`start-refused` when a wired `RefusalList` refuses a start that no operator
call asked for
([28 — Plugin Principal and Mandatory Policy](./28-plugin-principal-and-mandatory-policy.md),
BEH-BR-267), and `unmount-requested` when plugin code removes one of its
children on someone's request with `ChildHandle.unmount`
([14 — Children and Groups](./14-children-and-groups.md), BEH-BR-126).

```
REQUIREMENT: `Actor.system` and `Actor.unattributed` MUST be the only actors
             whose `id` begins with "bridger:". `Actor.system` MUST be used
             only for records the host originates (BEH-BR-190), except that
             a companion MAY attribute to `Actor.system`, in its own records
             and states, an end the host caused by stopping the companion's
             plugin or closing a layer it built — work that stop or close
             ended and that no caller asked to end — and MUST NOT use it
             for an end a caller asked for (CCR-BR-039).
             `Actor.unattributed` MUST be the actor of a call made with no
             context and no `CurrentActor`.
```

```
REQUIREMENT: An `Actor` MUST be a plain value: an `id`, a `kind` and an
             optional `display`. Core MUST NOT add fields to it, derive it, or
             interpret `id` beyond the checks of BEH-BR-189. `Actor.narrow`
             (33 — Realm Families, BEH-BR-337) is a pure function a caller
             invokes to derive a labelled actor; core never derives one on
             its own.
```

```
REQUIREMENT: `reason` and `correlationId` MUST be free text supplied by the
             caller. Core MUST NOT rewrite, trim or translate them; it MUST
             pass them unchanged to the gate and the sink, with the one
             exception below.
```

```
REQUIREMENT: At resolution (BEH-BR-187), core MUST replace each lone
             surrogate — a UTF-16 code unit in the range U+D800–U+DFFF that
             is not part of a valid surrogate pair — in the actor's `id` and
             `display`, the `reason` and the `correlationId` with U+FFFD,
             and nothing else. The gate and the sink MUST receive the
             replaced strings, and every record of the call — its
             `requested`, `rejected` and terminal records — MUST then carry
             `sanitized: true` (23 — Audit Sink and Record, BEH-BR-196). A
             system record the call causes MUST carry the replaced
             `correlationId`, and carries `sanitized: true` only when a
             string of that record is replaced as it is written
             (CCR-BR-028).
```

`kind` is descriptive. It lets a reviewer tell a person from a scheduled job
in a record, and lets a gate apply different rules to each; it confers
nothing. The reserved `bridger:` prefix keeps a consumer's own identifiers
from colliding with the two constants, so a record that says
`bridger:system` was written by the host and by nothing else.

**Settled here.** The concrete ids of the two constants are fixed here
(`bridger:system`, `bridger:unattributed`), with `kind: "system"` for both:
`Actor.unattributed` is not a person, and giving it `kind: "user"` would make
an unattributed change look like a human one at a glance.

## BEH-BR-186: Every mutating operation accepts an OperationContext

> **Invariant:** [INV-BR-025](../invariants.md#inv-br-025-no-mutation-proceeds-without-required-attribution)
> **See:** [ADR-BR-029](../decisions/029-attributable-mutations.md), [ADR-BR-008](../decisions/008-error-taxonomy.md)
> **Satisfies:** [URS-BR-021](../urs.md#urs-br-021-know-who-changed-the-plugin-set-when-and-why)
> **Risk:** [RSK-BR-005](../gxp/03-risk-assessment.md#rsk-br-005)
> **Regulatory:** supports 21 CFR 11.10(e); EU GMP Annex 11 §12.4; ALCOA+ Attributable

```ts
interface OperationOptions { readonly context?: OperationContext }

interface InstallOptions extends OperationOptions { /* config, disabled, interceptions */ }
interface StopOptions    extends OperationOptions { /* drain, onDrainTimeout */ }
interface ReplaceOptions extends StopOptions      { /* rollback */ }
interface ReconcileOptions extends StopOptions    { /* scope, prune */ }

// G = Unattributed | ReasonRequired | AuditUnavailable | OperationRejected
// Only the GxP additions are shown here. Full signatures and the complete
// error unions: 02 — Host Construction, BEH-BR-013 (canonical).
//
// how each method accepts an OperationContext       GxP errors it adds
// ----------------------------------------------    -----------------------------------
// install(plugin, options?: InstallOptions)          G
// remove(ref, options?: StopOptions)                 G
// replace(plugin, next, options?: ReplaceOptions & HandoffCallOptions)
//                                                    G
// restart(ref, options?: StopOptions & HandoffCallOptions)
//                                                    G
// disable(ref, options?: StopOptions)                G
// retry(ref, options?: OperationOptions)             G    (new OperationOptions parameter)
// enable(ref, options?: OperationOptions)            G    (new OperationOptions parameter)
// abort(ref, options?: OperationOptions)             G    (08 — Operation Legality)
// retryCleanup(ref, options?: OperationOptions)      G    (08 — Operation Legality)
// reconfigure(ref, next, options?: StopOptions & HandoffCallOptions)
//                                                    G
// defineRealm(id, options, operation?: OperationOptions)
//                                                    G    (new OperationOptions parameter)
// retireRealm(id, operation?: OperationOptions)      G    (33 — Realm Families, BEH-BR-335)
// reconcile(list, desired, options?: ReconcileOptions)
//                                                    Unattributed | ReasonRequired | AuditUnavailable
//                                                    (gate refusals are per entry; 18)
// shutdown(options?: { timeout? } & OperationOptions)
//                                                    Unattributed | ReasonRequired
//                                                    (its union also has WouldDeadlock; 12)
// acknowledgeAuditDegraded(options: { context: OperationContext & { reason: string } })
//                                                    G    (context and its reason mandatory)

interface PluginHandle {
  readonly remove:  (options?: StopOptions) => Effect<void, /* as Host.remove */>
  readonly restart: (options?: StopOptions & HandoffCallOptions) => Effect<void, /* as Host.restart */>
}
```

```
REQUIREMENT: Every mutating operation — the fifteen values of `Operation`,
             including `PluginHandle.remove` and `PluginHandle.restart` —
             MUST accept an `OperationContext` through its options, and its
             error union MUST include `Unattributed`, `ReasonRequired`,
             `AuditUnavailable` and `OperationRejected`, with exactly these
             exceptions: `reconcile` omits `OperationRejected` (refusals are
             per entry, 18 — Reconciliation and Confluence), and `shutdown`
             fails only with `Unattributed`, `ReasonRequired` or
             `WouldDeadlock` (it is neither latched nor gated, and audit
             failure never blocks it; `WouldDeadlock` only from a build,
             `load` or finalizer fiber, 12 — Shutdown and Hosting,
             BEH-BR-105).
```

```
REQUIREMENT: Read-only operations — `snapshot`, `changes`, `events`,
             `inspect`, `awaitIdle`, `requireActive`, `controls`, `plan`,
             `use`, `useAll`, `lease` —
             MUST NOT take an `OperationContext` and MUST NOT be attributed,
             gated or audited.
```

```
REQUIREMENT: `Host.wake` is a class of its own: it is not one of the
             fifteen mutating operations and not read-only. It MUST NOT
             take an `OperationContext` (its options carry only `realm` and
             an optional `correlationId`), MUST NOT be attributed or gated,
             and writes no record of its own; each plugin it moves out of
             `dormant` is a system transition recorded under BEH-BR-190 as
             a `lazy-triggered` root (27 — Manifest and Lazy Activation,
             BEH-BR-248). It reads the caller's principal for the records it
             causes (27 — Manifest and Lazy Activation, BEH-BR-253).
```

The full signatures and base error unions are those of
[02 — Host Construction](./02-host-construction.md) (BEH-BR-013, the
canonical `Host` interface) and
[08 — Operation Legality](./08-operation-legality.md); this file adds the GxP
errors and does not restate the rest, so that the two lists cannot drift
apart. `PluginHandle.restart` is a function taking `StopOptions`, not a
bare `Effect`, precisely so that a restart through a handle can carry a
context like any other call.

## BEH-BR-187: Resolving the context of a call

> **Invariant:** [INV-BR-025](../invariants.md#inv-br-025-no-mutation-proceeds-without-required-attribution)
> **See:** [ADR-BR-029](../decisions/029-attributable-mutations.md), [ADR-BR-016](../decisions/016-reentrancy-detection.md)
> **Satisfies:** [URS-BR-021](../urs.md#urs-br-021-know-who-changed-the-plugin-set-when-and-why)
> **Risk:** [RSK-BR-005](../gxp/03-risk-assessment.md#rsk-br-005)
> **Regulatory:** supports 21 CFR 11.10(e); EU GMP Annex 11 §12.4; ALCOA+ Attributable

```ts
// Context.Reference<Actor>, identifier "@bridger/core/CurrentActor", default Actor.unattributed
const program = host.plugin("billing/export").remove().pipe(
  Effect.provideService(CurrentActor, { id: "u-1042", kind: "user", display: "J. Rivera" })
)
// A per-call context wins over the reference:
host.plugin("billing/export").remove({ context: { actor: qaReviewer, reason: "CAPA-0193" } })

// Context.Reference<Option<string>>, identifier "@bridger/core/CurrentCorrelation", default Option.none()
declare const CurrentCorrelation: {
  readonly get: Effect.Effect<Option.Option<string>>
  readonly with: (correlationId: string) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
}
const handle = (request: Request) =>
  Effect.gen(function* () {
    yield* host.plugin("billing/export").restart()           // records carry request.id as correlationId
    yield* commands.dispatch("inventory.adjust")     // so do the gate requests, call entries and
  }).pipe(CurrentCorrelation.with(request.id))       // nested host calls it causes
```

```
REQUIREMENT: The context of a call MUST be resolved once, when the call is
             made: `options.context` when supplied; otherwise
             `{ actor: CurrentActor }` with no reason, where `CurrentActor`
             is the value of the `@bridger/core/CurrentActor` reference in
             the calling fiber (default `Actor.unattributed`).
```

```
REQUIREMENT: The `actor` of a supplied `options.context` MUST win over
             `CurrentActor`; a context without one MUST have `CurrentActor`,
             so that a call can give its `reason` alone (CCR-BR-157).
```

```
REQUIREMENT: The `correlationId` of a call MUST be resolved once, at
             resolution: the `correlationId` of `options.context` when
             supplied; otherwise the calling fiber's `CurrentCorrelation`
             when set; otherwise one generated with `IdGenerator`, so that
             every record of the call carries one.
```

```
REQUIREMENT: Core MUST set `CurrentCorrelation` (identifier
             `@bridger/core/CurrentCorrelation`, default none) to a call's
             `correlationId` for everything it runs on that call's behalf:
             the `OperationGate`'s `authorize`, the transitions of the call
             and the system transitions it causes, and the builds and
             finalizers of the activations and stops those transitions run,
             with the handoff steps they run (34 — State Handoff: `export`
             with its stop, `upgrade` and `import` with their build).
             A build or finalizer run by a system transition with no
             operator call at its root MUST see the `correlationId` of the
             root system record (23 — Audit Sink and Record, BEH-BR-199).
             Core MUST run the `ConfigFingerprinter`, the
             `CapabilityPolicy`, the `AuditSink`, the `CallLog` and
             `onClose` with `CurrentCorrelation` unset (BEH-BR-192): a
             record or an entry names the correlation itself
             (CCR-BR-179).
```

```
REQUIREMENT: Core MUST start `background` fibers and their restarts, health
             checks and `whenAvailable` runs with `CurrentCorrelation`
             unset, whatever fiber forked them. Event listeners MUST run
             with the dispatcher's `CurrentCorrelation`, taken when the
             dispatch starts (16 — Event Bus); a provider's method and a
             `use`/`useAll` callback inherit the caller's, as they inherit
             every other fiber reference. `CallerContext.serve` sets it for
             a served call (30 — Operation Context Annotations,
             BEH-BR-292).
```

```
REQUIREMENT: `CurrentCorrelation.with(id)` MUST be available to any code,
             as `CurrentActor` is: a correlation is a caller's claim, not
             an identity. An empty string MUST be treated as unset. The
             value MUST NOT appear in snapshots, `Host.events`, logs, spans
             or metrics, save the four exceptions BEH-BR-192 lists.
```

```
REQUIREMENT: Core MUST run every build, finalizer, handoff `export`,
             `upgrade` and `import` (34 — State Handoff, BEH-BR-347,
             BEH-BR-349), background fiber, health check, `whenAvailable`
             run and event listener with `CurrentActor` set to
             `Actor.unattributed`. The actor of the operation that
             caused an activation MUST NOT be visible to the plugin code it
             runs. This MUST also hold for a background fiber that a
             provider's method starts in its caller's fiber: the work
             outlives the call (CCR-BR-060).
```

```
REQUIREMENT: A `use`/`useAll` callback MUST inherit the caller's
             `CurrentActor`, as it inherits every other fiber reference
             (09 — Leases).
```

```
REQUIREMENT: The annotations of a call MUST be resolved with its context:
             the annotations of `options.context` when supplied, combined
             with the calling fiber's `CurrentAnnotations` as
             30 — Operation Context Annotations, BEH-BR-292, specifies
             (monotonic keys cannot be removed by a supplied context).
             Builds, finalizers, handoff `export`, `upgrade` and `import`,
             background fibers, health checks and `whenAvailable` runs MUST
             start with an empty bag.
```

`CurrentActor` exists for the common case of a request handler that knows the
user once and calls the host several times. The per-call context exists for
the case where a reason or a correlation belongs to one call.
`CurrentCorrelation` exists for the chain a reviewer follows from a request
to everything it caused: a command dispatched, a rule asked, a nested
host call made from served code, a service call logged — each carries the
request's correlation without every dispatcher passing it by hand
([ADR-BR-054](../decisions/054-correlation-in-the-fiber.md)).

**Settled here (CCR-BR-026).** (1) Builds and finalizers see the correlation
of what started or stopped them, because a host call they make (a child
mount, a contribution) is part of that change; background fibers, health
checks and `whenAvailable` runs start without one, for the reason
`CurrentActor` is reset there: work an hour later is not part of the install
that started the plugin. (2) Listeners follow the dispatcher, not the owner,
because the event they handle is part of the dispatcher's request; this is
the opposite of the principal (28, BEH-BR-258), which names the code's
owner. (3) A correlation stays out of the diagnostic channels, like the rest
of the attribution, so that the event feed is not mistaken for a trail. This
closes URS gap G58.

```
REQUIREMENT: A build that waited for its turn (05 — Activation) MUST see the
             `correlationId` of the change that let it begin, not of the one
             that made room for it. Once a build has ended whose plugin has
             to go (05 — Activation, BEH-BR-039), closing it and all that
             follows MUST be part of the change that wants it gone: the
             operation on the plugin, the stop of its provider, or the
             shutdown (CCR-BR-056).
```

```
REQUIREMENT: A finalizer MUST see the `correlationId` of the stop that runs
             it, not of the build that registered it, although Effect hands
             it the context of that build. What an activation leaves running
             after its build MUST find `CurrentCorrelation` unset
             (CCR-BR-056).
```

**Settled here (CCR-BR-056).** (1) A runtime failure is part of the request
in which the plugin found out, when it calls `reportFailure` while it serves
one, and otherwise gets a `correlationId` of its own (23 — Audit Sink and
Record, BEH-BR-199); so does the shutdown at the end of the host scope. The
stops that follow share it. (2) `CurrentCorrelation` applies the replacement
of lone surrogates of BEH-BR-185 when it is set.

Resetting `CurrentActor` inside plugin code is the rule that keeps identity
from leaking. Without it, a plugin activated by an operator's `install` would
run its background fibers carrying that operator's identity, and any host
call it later made — perhaps hours afterwards — would be recorded as that
operator's action. A plugin that mutates the host must therefore state an
actor itself, and under `attribution.require` it cannot mutate the host
without one.

## BEH-BR-188: The order of a mutating call

> **Invariant:** [INV-BR-022](../invariants.md#inv-br-022-one-requested-and-one-terminal-record-per-mutating-call), [INV-BR-027](../invariants.md#inv-br-027-a-refused-or-unauditable-mutation-changes-nothing), [INV-BR-010](../invariants.md#inv-br-010-intent-survives-caller-interruption)
> **See:** [ADR-BR-029](../decisions/029-attributable-mutations.md), [ADR-BR-031](../decisions/031-audit-failure-policy.md), [ADR-BR-032](../decisions/032-operation-gate.md), [ADR-BR-039](../decisions/039-config-fingerprint-port.md)
> **Satisfies:** [URS-BR-021](../urs.md#urs-br-021-know-who-changed-the-plugin-set-when-and-why), [URS-BR-023](../urs.md#urs-br-023-prevent-a-change-that-cannot-be-recorded), [URS-BR-024](../urs.md#urs-br-024-require-approval-before-a-regulated-change)
> **Risk:** [RSK-BR-004](../gxp/03-risk-assessment.md#rsk-br-004), [RSK-BR-014](../gxp/03-risk-assessment.md#rsk-br-014), [RSK-BR-024](../gxp/03-risk-assessment.md#rsk-br-024)
> **Regulatory:** supports 21 CFR 11.10(e), 11.10(f), 11.10(g); EU GMP Annex 11 §9; ALCOA+ Attributable, Complete

```
step  check / action                  failure                    records written
----  ------------------------------  -------------------------  --------------------------
 1    host closed?                    HostClosed                 none
 2    attribution                     Unattributed,              none
                                      ReasonRequired
 3    audit-degraded latch            AuditUnavailable           none
 4    validation (UnknownPlugin,      the validation error       none
      definition checks; for
      `reconfigure` and `replace`,
      decoding the next
      configuration)
 4a   configuration fingerprints      ConfigFingerprintUnavailable
      (when a ConfigFingerprinter                                none
      is wired and the call supplies
      a new override value)
 4b   refusal list (when a            OperationRejected          one `rejected`
      RefusalList is wired and the    ("refused-digest: ...")
      call would leave a digest-
      bearing definition able to
      start, by the outcome of 08
      that decides it, in the
      order BEH-BR-072 (an
      operation in flight), then
      BEH-BR-073 (a system stop),
      then BEH-BR-071 (the state);
      28, BEH-BR-267)
 5    OperationGate.authorize         OperationRejected          one `rejected`
      (when wired)                    (also "caller-interrupted");
                                      HostClosed ("host-closed")
 6    `requested` record              AuditUnavailable;          `requested`, or none yet
      (when a sink is wired)          Interrupted*               when the write failed
 7    WouldDeadlock check before any  WouldDeadlock, Conflict,   system records of the
      wait; turn at the plugin's      Superseded, DrainTimeout,  transition (23)
      linearization point; there:     Interrupted* (before the
      WouldDeadlock again,            intent), ...
      re-validation (after a gate
      also: still the definition
      and the configuration it was
      told of, 25),
      legality,
      joins, supersession,
      resumption; intent recorded;
      transition runs
 8    terminal record                 —                          one of `completed`,
      (when a sink is wired)                                     `failed`, `superseded`,
                                                                 `joined`

 * record-only tag: the caller's fiber is interrupted and receives no error;
   "Interrupted" appears only as `error._tag` of the call's `failed` record
   (ADR-BR-008).
```

Step 2 resolves the whole attribution of the call: the context, and with it
`onBehalfOf` for a call made from plugin code
([28 — Plugin Principal and Mandatory Policy](./28-plugin-principal-and-mandatory-policy.md),
BEH-BR-259) and the annotations (BEH-BR-292).

```
REQUIREMENT: Every mutating call MUST pass the steps above in this order.
             A call that fails at step 1, 2, 3, 4 or 4a MUST change nothing
             and MUST write no record. A call refused at step 4b or 5 MUST
             change nothing and MUST write exactly one `rejected` record
             (when a sink is wired); a call refused at step 4b MUST NOT
             reach step 5. A call whose step 6 fails because its
             `requested` record was not written within `auditTimeout` MUST
             change nothing and MUST fail with `AuditUnavailable`
             (23 — Audit Sink and Record, BEH-BR-203). A call whose
             `requested` record cannot be queued because the writer's queue
             is full MUST fail at once with `AuditUnavailable`, MUST change
             nothing and MUST receive no terminal record (BEH-BR-202).
```

```
REQUIREMENT: Every call that passes step 6 MUST reach step 8: exactly one
             terminal record MUST follow its `requested` record, whatever the
             outcome of step 7.
```

```
REQUIREMENT: A caller MAY be interrupted at any step, except in the passage
             below. The outcome MUST depend on where the interruption lands:
             - during steps 1–4b: the call ends with no change and no
               record (step 4b is synchronous and cannot be interrupted
               part-way);
             - during step 5, while the gate is deciding: the call ends with
               no change and, with a sink wired, the one `rejected` record
               ("caller-interrupted") of 25 — Operation Gate, BEH-BR-221;
             - after its `requested` record is enqueued and before its
               intent is recorded — including while it waits for that
               record to be written, for a running system stop on the
               plugin to settle (08 — Operation Legality, BEH-BR-073), or
               for its turn at the plugin's linearization point
               (BEH-BR-065) — the call changes nothing and ends with a
               `failed` terminal record whose `error._tag` is "Interrupted";
             - after its intent is recorded: only the caller's wait ends;
               the transition and its terminal record proceed (INV-BR-010).
               A call that waits for a running build after its intent is
               recorded (BEH-BR-071, `starting` row) is in this case.
             With no sink wired, an interruption before the intent changes
             nothing and writes nothing.
```

```
REQUIREMENT: The passage from the gate's approval — or from the end of step
             4b when no gate is wired — to the enqueue of the `requested`
             record MUST be uninterruptible, so that an approval is never
             consumed without a record. The passage MUST NOT wait for
             anything other than the enqueue itself.
```

```
REQUIREMENT: The `failed` (`Interrupted`) record MUST be written by the
             host's call path — an interruption finalizer of the call — and
             not by the reconciler, which has received no intent. It MUST be
             the call's only terminal record: the first terminal cause wins
             (23 — Audit Sink and Record, BEH-BR-203). A call interrupted
             while it waits for its `requested` record to be written MUST
             NOT also receive a `failed` (`AuditUnavailable`) record when
             that record is later written; a call whose `auditTimeout`
             expired before any interruption ends with `AuditUnavailable`
             as BEH-BR-203 states.
```

```
REQUIREMENT: A call that resumes a parked stop — by joining or superseding a
             parked operation, or as one of the calls that may resume a
             parked system stop (08 — Operation Legality, BEH-BR-072,
             BEH-BR-073, BEH-BR-074) — MUST record its intent when it
             resumes the stop and becomes its owner. An interruption after
             that MUST end only its wait.
```

**Settled here.** An earlier revision made step 6 and the start of step 7 one
uninterruptible unit. With per-plugin ordering
([ADR-BR-038](../decisions/038-cross-plugin-stop-ordering.md)), the span
between the `WouldDeadlock` check and the intent can include a wait for a
running system stop or for the plugin's turn, and that turn can be held
by a stop that waits for a drain. An uninterruptible wait as long as a drain
would make a caller's own timeout meaningless. The host-core prototype showed
the alternative is cheap: the call is still answered by exactly one terminal
record, and nothing changes because no intent was recorded (URS gap G14).

**Settled here.** The review of CCR-BR-003..007 (URS gap G16) found two
holes in that rule, closed here. (1) An interruption that landed between the
gate's approval and the enqueue of the `requested` record would have consumed
an approval with no record of the request it approved; that passage waits for
nothing but the enqueue, so making it uninterruptible costs nothing. (2) A
call interrupted while its `requested` record was still being retried could
have been answered twice — `Interrupted` from the call path and, later,
`AuditUnavailable` from BEH-BR-203. The first terminal cause wins, so the
"one requested, one terminal" rule holds on every path. The `Interrupted`
record comes from the call path because no intent reached the reconciler;
the tag is record-only, since the interrupted caller is no longer there to
receive an error.

```
REQUIREMENT: The configuration that a `reconfigure` or a `replace` brings
             (11 — Configuration, BEH-BR-101) MUST be decoded
             at step 4: for `reconfigure` with the installed definition's
             schema, for `replace` with that of the new definition (07 —
             Replacement and Reactivation, BEH-BR-050; CCR-BR-076).
             With `configFrom: "source"` it MUST be read from the source and decoded
             in the same way, except by a `replace` of a plugin that has no
             run which the call would cost it: then the source is read at
             the next start (CCR-BR-110). A registration not yet loaded is
             treated like `install` (27 — Manifest and Lazy Activation,
             BEH-BR-247). `install` MUST decode `options.config` at this
             step, unless the definition is lazy (03 — Installation,
             BEH-BR-022; CCR-BR-144).
```

**Step 4a — configuration fingerprints.** A consumer whose approvals must
name the configuration value they cover, and not only its path, wires the
optional `ConfigFingerprinter` port
([ADR-BR-039](../decisions/039-config-fingerprint-port.md)). Core ships no
implementation and computes no fingerprint itself; it asks the port, after
validation and before the gate, so that the gate's request and the call's
records carry the same fingerprints (23 — Audit Sink and Record,
BEH-BR-197; 25 — Operation Gate, BEH-BR-219).

```ts
// illustrative — not type-checked
interface FingerprintQuery {
  readonly operation: "install" | "replace" | "reconfigure"
  readonly target: { readonly id: string; readonly realm: string }
  readonly form: "raw" | "decoded"
}
/** Makes the fingerprint of one field from its value. */
type MakeFingerprint = (value: unknown) => Effect.Effect<string, ConfigFingerprintFailed>
class ConfigFingerprinter extends Context.Service<ConfigFingerprinter, {
  // what it answers with is asked for the path of each changed field; undefined: its value stays in the host
  readonly forChange: (q: FingerprintQuery) =>
    Effect.Effect<(path: string) => MakeFingerprint | undefined, ConfigFingerprintFailed>
}>()("@bridger/core/ConfigFingerprinter") {}

// ConfigFingerprintFailed { message }                — the port's error; never reaches a caller
// ConfigFingerprintUnavailable { operation, message } — the call's error (ADR-BR-008)
```

```
REQUIREMENT: Step 4a MUST run only when a `ConfigFingerprinter` is wired
             (02 — Host Construction, BEH-BR-015) and the call supplies a
             new override value:
             - `install` with `config`: form "raw", and as candidate paths
               the top-level keys of the supplied value, which is not
               decoded at the call (03 — Installation, BEH-BR-022);
             - `reconfigure` with a value: form "decoded", and as candidate
               paths the changed paths (23 — Audit Sink and Record,
               BEH-BR-197) — except on a registration not yet loaded,
               where the form is "raw" and the candidate paths are the
               top-level keys of the supplied value (27 — Manifest and
               Lazy Activation, BEH-BR-247);
             - `replace` with a value: as `reconfigure` with a value, the
               value being decoded with the new definition's schema; for a
               lazy definition not loaded, form "raw" and the top-level
               keys (CCR-BR-076);
             - a `reconcile` entry whose action is one of these three
               (18 — Reconciliation and Confluence).
             When the call has no candidate paths, the port MUST NOT be
             called. With no `ConfigFingerprinter` wired, step 4a MUST be
             skipped and the call MUST behave as if step 4a did not exist.
```

```
REQUIREMENT: Core MUST NOT call the `ConfigFingerprinter` for a
             `reconfigure` or a `replace` with `configFrom: "source"` (a
             clear), for the way back of a failed `replace`, for the revert of an
             override when an intent ends (`intent-ended`), for a call that
             resumes a parked operation, at activation, for values read
             from a configuration source or a default, or for any system
             transition.
```

```
REQUIREMENT: Core MUST call `forChange` once for the change, with the
             operation, the target and the form (the rule above), and with
             no value. It MUST then ask the function it answers with for
             each candidate path, once, before it hands over any value.
             A path for which that gives a function is selected; one for
             which it gives `undefined` is not. When no path is selected,
             `configChange` MUST carry no `fingerprints` (CCR-BR-088).
```

```
REQUIREMENT: Core MUST then call the function of each selected path once,
             with the value of that field and nothing else. It MUST start
             them all without waiting for one another, and MUST interrupt
             the others when one fails. It MUST NOT hand the port the value
             of a path that was not selected, and MUST NOT hand a value to
             anything other than the function of its own path (INV-BR-013).
```

```
REQUIREMENT: Core MUST NOT pass the actor, the reason, the correlationId or
             any other part of the call's attribution to the port
             (BEH-BR-192).
```

```
REQUIREMENT: Each fingerprint MUST match `^[A-Za-z0-9._:-]{1,200}$`; any
             other answer MUST fail step 4a with "malformed answer". Core
             MUST order the accepted fingerprints by the order of
             `configChange.paths` (the changed paths), whatever order they
             are ready in, and MUST NOT alter them.
```

```
REQUIREMENT: All that the port does for one change MUST be bounded by
             `fingerprintTimeout` (02 — Host Construction, BEH-BR-011;
             default 5 seconds). When it passes, the port's call MUST be
             interrupted and step 4a MUST fail with "timeout".
```

```
REQUIREMENT: When the port fails or dies at any of these steps, when
             `fingerprintTimeout` passes, or when an answer is refused as
             above, the call MUST fail with
             `ConfigFingerprintUnavailable { operation, message }`, MUST
             change nothing and MUST write no record, and the gate MUST NOT
             be called. The port's `ConfigFingerprintFailed` MUST NOT reach
             the caller.
```

```
REQUIREMENT: Core MUST write the message of `ConfigFingerprintUnavailable`
             itself, as "configuration fingerprints unavailable: <why>",
             where <why> is "ambiguous paths", "malformed answer", "timeout",
             "definition changed", "ConfigFingerprintFailed" when the port
             failed with that error, or "defect" for any other failure,
             whose `_tag` is as much the port's own text as its message
             (CCR-BR-059). It MUST NOT include the port's own text, which
             could quote a value. Core MUST log the failure at error level
             naming the operation and the target (`<operation> <id>@<realm>`)
             and MUST NOT log a value.
```

```
REQUIREMENT: A field whose name contains a dot can have the path of a nested
             one ("a.b"). When the port selects a path that stands for more
             than one changed field, step 4a MUST fail with "ambiguous
             paths", as a fingerprint could stand for either
             (CCR-BR-059).
```

```
REQUIREMENT: When a `reconfigure` with fingerprints finds, at step 7,
             another definition installed than the one its value was
             decoded for, it MUST change nothing and fail with
             `ConfigFingerprintUnavailable`, "definition changed" — or with
             `OperationRejected`, "definition-changed", when a gate approved
             it (25 — Operation Gate, BEH-BR-218): decoded anew, the value
             may be another than the fingerprints stand for (CCR-BR-059).
```

```
REQUIREMENT: Core MUST store a copy of the override value a call supplies,
             made at the call, and hand the port a copy of each selected
             value, so that neither the caller nor the port can change what
             was approved and recorded. Plain objects and arrays are copied
             in depth; an instance of a class is shared, and changing one
             after the call is outside this rule (CCR-BR-059).
```

```
REQUIREMENT: An interruption of the caller during step 4a MUST end the call
             as during steps 1–4: no change and no record.
```

```
REQUIREMENT: The fingerprints accepted at step 4a MUST be stored with the
             override they describe, and MUST be reused without calling the
             port: on the `intent-ended` record of a reverted override, the
             fingerprints stored with the override put back in place, for
             the reverted paths (23 — Audit Sink and Record, BEH-BR-199);
             and on the terminal record of a call that resumes a parked
             operation which stores an override (BEH-BR-200).
```

The port is asked in two steps so that values leave core only once a path
has been chosen: it answers a path with a function or with nothing, and a value
reaches only the function given for its own path. A consumer that fingerprints
only non-secret fields never receives a secret at all. Since the port names no
path in its answers, it cannot answer for a field it was not asked about, twice
for one, or for fewer than it selected, and core has no lists to match.
`forChange` is where a port reads what one change needs once, such as its key;
the fields are done at the same time so that a remote signer costs one wait,
and can be sent them in one request (CCR-BR-088). Core writes the
failure message itself because the port's own text could quote the value it
was given, and an error message reaches callers, logs and — for a refusal
recorded later — the trail. A port that cannot answer fails the call before
the gate, as a sink that cannot record fails it before the intent: an
approval that was meant to bind to a fingerprint is never asked for without
one ([RSK-BR-024](../gxp/03-risk-assessment.md#rsk-br-024)).

**Settled here.** A fingerprint stands for the override value the change
puts in place, so a change that puts no new value in place — a clear, a
revert, a resumption of somebody else's stored change — never calls the
port: a revert or a resumption reuses what was stored with the override, and
a clear has nothing to fingerprint. Fingerprinting the effective
configuration at activation was rejected (ADR-BR-039): it would hand source
values to the port on every activation, including values no operator
changed.

```
REQUIREMENT: Validation at step 4 MUST be repeated when the intent is
             recorded at step 7. A call whose validation passed at step 4 but
             fails at step 7 (another call changed the plugin set in between)
             MUST fail with that error and MUST be recorded with a `failed`
             terminal record.
```

```
REQUIREMENT: `shutdown` MUST skip step 3 and step 5. Its `requested` record
             MUST be attempted; when it cannot be written, shutdown MUST
             proceed anyway, set the audit-degraded latch, and report
             `CloseReport.audit.state` "degraded". A `shutdown` on a host that
             is already closing MUST join the shutdown in progress (and is
             recorded with a `joined` terminal record), unless it is refused
             with `WouldDeadlock` as the next requirement states.
```

```
REQUIREMENT: `shutdown` MUST make its `WouldDeadlock` check after step 2
             and before step 6, reading `@bridger/core/CurrentTransition`
             only (09 — Leases, BEH-BR-088; 12 — Shutdown and Hosting,
             BEH-BR-105), and MUST make no `WouldDeadlock` check at step 7.
             A `shutdown` refused there MUST change nothing, MUST write no
             record and MUST NOT join a shutdown in progress.
```

```
REQUIREMENT: A `shutdown` called after shutdown has completed MUST return
             the original `CloseReport` and MUST write no record: the audit
             writer has already closed.
```

```
REQUIREMENT: `acknowledgeAuditDegraded` MUST skip step 3. It passes every
             other step (23 — Audit Sink and Record).
```

The order is chosen so that each check runs only when the previous one has
established something it needs. Attribution comes before the latch, so that
even a refusal for audit unavailability is decided for a known caller.
Validation comes before the gate, so that an approver is never asked to
authorize a change that cannot happen (an unknown plugin, an undecodable
configuration of a `reconfigure` or `replace`) and the gate sees the
configuration paths the call changes and where the configuration comes from. Fingerprints (step 4a) come after validation, so that the port is
never handed the value of a call that cannot happen, and before the gate, so
that an approval can bind to them. The refusal list (step 4b) comes before
the gate, so that an approver is never asked about a start of a digest the
deployment has refused, and the refusal still leaves its `rejected` record.
The gate
comes before the `requested` record, so that a refused request leaves exactly
one record, `rejected`, rather than a `requested` record followed by a
refusal. And the `requested` record comes before the intent, so that no
change is ever made that the trail does not already announce.

`WouldDeadlock` and the legality outcomes of
[08 — Operation Legality](./08-operation-legality.md) — `Conflict`,
`Superseded`, joins and no-op successes — are decided at step 7, after the
`requested` record, because they depend on the activity on the plugin at the
moment the intent is recorded. They are therefore always recorded, with a
`failed`, `superseded`, `joined` or `completed` (`noop: true`) terminal
record. `WouldDeadlock` is checked twice within step 7: before the call waits
for anything — a running system stop, or its turn — and again at the
linearization point before the intent, because whether the call joins an
operation in flight, and so would wait for that operation's step, is known
only there ([09 — Leases](./09-leases.md), BEH-BR-088).

**Settled here (CCR-BR-035).** `shutdown` is the one exception. Its
`WouldDeadlock` depends only on the calling fiber — whether it runs a build,
`load` or finalizer step — and not on what is in flight, so it is decided
before the `requested` record and leaves no record, as a refusal for
attribution does. Deciding it at step 7 would have made a refused shutdown
join the one in progress, which is the wait the refusal exists to avoid.

`shutdown` is exempt from the latch and the gate, and from fail-closed audit,
because stopping is the safe direction: refusing to stop a host whose audit
sink has failed would keep running exactly the system whose changes can no
longer be recorded. An explicit `shutdown()` call is still attributed
(step 2) under `attribution`; only the host-originated `shutdown` performed
when the host scope closes is exempt from the attribution checks
(BEH-BR-189).

**Settled here.** A call that fails validation (step 4) leaves no record,
like one refused for attribution or by the latch: nothing was attempted
against the plugin set. The race in which validation passes and the
plugin set then changes before the intent is recorded is closed by
re-validating at step 7, where the failure *is* recorded, because by then a
`requested` record exists and must be answered by a terminal one.

## BEH-BR-189: Required attribution and required reasons

> **Invariant:** [INV-BR-025](../invariants.md#inv-br-025-no-mutation-proceeds-without-required-attribution)
> **See:** [ADR-BR-029](../decisions/029-attributable-mutations.md)
> **Satisfies:** [URS-BR-021](../urs.md#urs-br-021-know-who-changed-the-plugin-set-when-and-why)
> **Risk:** [RSK-BR-005](../gxp/03-risk-assessment.md#rsk-br-005)
> **Regulatory:** supports 21 CFR 11.10(e); EU GMP Annex 11 §12.4; ALCOA+ Attributable

```ts
interface BridgerOptions {
  // ...
  readonly attribution?: {
    readonly require?: boolean                     // default false
    readonly requireReason?: readonly Operation[]  // default []
  }
}
```

```
REQUIREMENT: With `attribution.require: true`, a mutating call whose resolved
             actor is `Actor.unattributed`, `Actor.system`, or any actor
             whose `id` begins with "bridger:" MUST fail with
             `Unattributed { operation }` at step 2.
```

```
REQUIREMENT: A mutating call whose resolved actor has an empty or
             whitespace-only `id` MUST fail with `Unattributed { operation }`
             at step 2, whatever `attribution.require` says.
```

```
REQUIREMENT: When the operation is listed in `attribution.requireReason` and
             the resolved context has no `reason`, or a `reason` that is empty
             or whitespace-only, the call MUST fail with
             `ReasonRequired { operation }` at step 2.
```

```
REQUIREMENT: `acknowledgeAuditDegraded` MUST require a non-blank `reason` and
             an actor other than the reserved ones, whatever `attribution`
             says.
```

```
REQUIREMENT: The defaults MUST change nothing: with `require: false` and an
             empty `requireReason`, no call made with a well-formed context,
             or with none, fails at step 2.
```

```
REQUIREMENT: Construction MUST refuse a `requireReason` that names anything
             but an `Operation`, as BEH-BR-011 refuses an option outside its
             domain: a misspelt name would switch the control off unnoticed
             (CCR-BR-056).
```

```
REQUIREMENT: The host-originated `shutdown` performed when the host scope
             closes (BEH-BR-190) MUST be exempt from `attribution.require`
             and `attribution.requireReason`, and MUST be attributed to
             `Actor.system` with no reason. An explicit `shutdown()` call
             MUST still be checked like any other mutating call.
```

A malformed actor (blank `id`) is refused even when attribution is not
required, because recording it would produce a record that names nobody
while looking as if it names someone — worse than the honest
`bridger:unattributed`.

Only a reason's *presence* is checked. Whether "fix" is an adequate reason
for removing a validated plugin is a procedural question for the consumer's
quality system, not something a library can judge.

**Settled here.** (1) Under `require`, the reserved actors are refused too: an
operator call that presents `Actor.system` would otherwise be recorded as a
host-originated change. (2) A blank `id` is refused unconditionally, as above.
(3) Closing the host scope is the one host-originated `shutdown`, and it is
exempt from both checks: it is attributed to `Actor.system`, which `require`
would refuse, and it carries no reason, which `requireReason: ["shutdown"]`
would refuse. Without the exemption, setting either option would make the
host's scope impossible to close — and refusing to stop is never the safe
direction (BEH-BR-188).

## BEH-BR-190: System transitions are attributed to the system, with a causation link

> **Invariant:** [INV-BR-022](../invariants.md#inv-br-022-one-requested-and-one-terminal-record-per-mutating-call)
> **See:** [ADR-BR-029](../decisions/029-attributable-mutations.md), [ADR-BR-017](../decisions/017-runtime-failure-one-transition.md), [ADR-BR-021](../decisions/021-children-and-groups.md)
> **Satisfies:** [URS-BR-021](../urs.md#urs-br-021-know-who-changed-the-plugin-set-when-and-why), [URS-BR-028](../urs.md#urs-br-028-know-which-plugin-version-was-active-at-any-time)
> **Risk:** [RSK-BR-004](../gxp/03-risk-assessment.md#rsk-br-004), [RSK-BR-016](../gxp/03-risk-assessment.md#rsk-br-016)
> **Regulatory:** supports 21 CFR 11.10(e); EU GMP Annex 11 §9; ALCOA+ Attributable, Complete

```
REQUIREMENT: A change the host makes as a consequence — not as the direct
             request of a caller — MUST be attributed to `Actor.system` and
             recorded as a system transition: `system-start`,
             `system-stop`, `runtime-failure`, `lease-revoked`,
             `health-degraded`, `intent-ended`, `lazy-triggered`,
             `lazy-idle`, `handoff`, `start-refused`, `unmount-requested` or
             `leak-acknowledged` (23 — Audit Sink and Record, BEH-BR-199). A
             `leak-acknowledged` record is caused as 06 — Removal,
             BEH-BR-047, specifies for the system acknowledgement. A `start-refused` record is
             caused as 28 — Plugin Principal and Mandatory Policy,
             BEH-BR-267, specifies: by the cause the refused start would
             have had, or a root. A
             `lazy-triggered` record is caused as BEH-BR-248 specifies: by
             the record of the operation or system transition that applied
             the trigger, or a root when a `Host.wake` call or an event
             dispatch applied it. A root `lazy-triggered` record carries the
             caller's principal as `onBehalfOf` (27, BEH-BR-253).
```

```
REQUIREMENT: A system record MUST carry `causationId`: the `recordId` of the
             `requested` record of the operator call that caused it, or the
             `recordId` of the system record that caused it. A system record
             with no cause in the trail — a runtime failure reported by the
             plugin, a health check crossing into `degraded` — is a root and
             MUST carry no `causationId`.
```

```
REQUIREMENT: In a cascade (08 — Operation Legality, BEH-BR-079), the cause
             of a system record MUST be taken from the cascade root:
             - root an operator call (the cascading call): that call's
               `requested` record;
             - root a runtime failure, shutdown or a refused background
               restart (a refused `whenAvailable` re-run included, 15 —
               Optional and Reactive, BEH-BR-134): the `recordId` of the
               record that began the root —
               the `runtime-failure` record, the `requested` record of
               `shutdown`, or the `start-refused` record (28 — Plugin
               Principal and Mandatory Policy, BEH-BR-267);
             - root a dependency-loss stop with no operator call at its
               root: the `causationId` that stop's own `system-stop` record
               carries, which leads back to one of the roots above.
             The `intent-ended` record of an operation that is undone — by
             `abort`, or because its own call ran out of time (BEH-BR-074)
             — MUST carry the `requested` record of the call that undoes it.
             The system records of a parked stop that a call resumes
             (BEH-BR-074) MUST carry the `recordId` of the resuming call's
             `requested` record; a parked stop resumed by a cascade follows
             the cascade root. The `intent-ended` record of a parked intent
             that a cascade or shutdown ends (23 — Audit Sink and Record,
             BEH-BR-199) MUST take its cause in the same way: the record of
             the cascade root, or the `requested` record of `shutdown`. A
             parked stop of a child resumed because its sub-scope closed or
             because `ChildHandle.unmount` was called for it
             (14 — Children and Groups, BEH-BR-126) is not a cascade: its
             records, and the `intent-ended` record of the parked intent it
             ends, MUST take as `causationId` the child's mount record for
             a sub-scope close, and the `unmount-requested` record for an
             unmount.
```

```
REQUIREMENT: Mounting a child through `Plugin.Runtime.mount` MUST be
             recorded as a `system-start` record whose `target` is the child
             and whose `causationId` is the record of the parent's
             triggering transition — the record that began the parent's
             activation. Removing a child with its parent is a
             cascade (08 — Operation Legality, BEH-BR-079): the child's
             `system-stop` record MUST have the child as `target` and MUST
             take its `causationId` from the cascade root as above — when
             the parent was stopped directly by an operator call, that
             call's `requested` record. A child removed because the
             sub-scope it was mounted under closed (14 — Children and
             Groups, BEH-BR-121, BEH-BR-126) is not a cascade: its
             `system-stop` record, and the `system-stop` records of the
             child's dependents that its removal stops first, MUST take as
             `causationId` the record id of the child's own mount record
             and share its `correlationId`. The mount and the removal MUST NOT
             be gated.
```

```
REQUIREMENT: A child removed with `ChildHandle.unmount` (14 — Children
             and Groups, BEH-BR-126) MUST first be recorded, when the
             unmount begins the child's removal or takes over a stop of it
             (BEH-BR-121), by one `unmount-requested` system record:
             actor `Actor.system`, `target` the child, `causationId` the
             child's mount record, `requestedBy` the actor and reason of the
             unmount's context, and the `correlationId` resolved for that
             context as BEH-BR-187 resolves a call's. The `system-stop`
             records of the child's dependents and of the child that the
             removal writes MUST take the `unmount-requested` record as
             their `causationId` and share its `correlationId`. The unmount
             MUST NOT be gated, and MUST NOT fail for missing attribution:
             it removes code, the safe direction, like `shutdown`. An
             unmount that fails before it begins or takes over a removal —
             with `WouldDeadlock`, `UnknownPlugin` or `HostClosed` — or that
             waits for a removal already begun by the parent's stop,
             shutdown, a sub-scope close or another unmount, MUST write no
             record (CCR-BR-039, CCR-BR-040); one that fails with
             `CleanupError` keeps the records its removal wrote.
```

```
REQUIREMENT: Closing the host's scope MUST perform `shutdown` attributed to
             `Actor.system` with no reason, recorded as operation `shutdown`
             with its own `requested` and terminal records. It is exempt
             from the attribution checks (BEH-BR-189).
```

```
REQUIREMENT: Core MUST NOT use the `@bridger/core/ActivePlugin` reference, a
             plugin id, `CurrentPlugin` (28 — Plugin Principal and
             Mandatory Policy) or any fiber property as an `Actor`.
```

A system record is how the trail answers "why did this plugin stop when
nobody stopped it?": the dependent's `system-stop` points at the provider's
removal, which points at the operator who requested it and the reason they
gave. Following `causationId` from any record leads to an operator's
`requested` record or to a root system record, never to nothing.

A child mount is a consequence because the child is part of the parent's code:
the decision that a reviewer could approve or refuse was the parent's
installation, with its version and digest, and that decision is the one
attributed to an operator and submitted to the gate.

**Settled here.** Root system records carry no `causationId`. Inventing one
would make the trail claim a cause it does not contain.

## BEH-BR-191: Core does not authenticate, and does not infer identity

> **See:** [ADR-BR-028](../decisions/028-gxp-scope.md), [ADR-BR-034](../decisions/034-gxp-companion-scope.md)
> **Satisfies:** [URS-BR-026](../urs.md#urs-br-026-know-which-compliance-obligations-remain-mine)
> **Risk:** [RSK-BR-005](../gxp/03-risk-assessment.md#rsk-br-005)
> **Regulatory:** supports the consumer's controls under 21 CFR 11.10(d) and 11.300; EU GMP Annex 11 §12.1 (by delimiting them — core implements neither)

```
REQUIREMENT: Core MUST NOT authenticate an actor, verify a credential, or
             check that an `Actor.id` belongs to a real person or service.
             It MUST record the actor exactly as given.
```

```
REQUIREMENT: Core MUST NOT infer an actor from the operating-system user, an
             environment variable, a fiber, a plugin, or the code location of
             a call.
```

```
REQUIREMENT: Core documentation MUST state that binding an `Actor` to an
             authenticated identity — and limiting who may call the host at
             all — is the consumer's responsibility.
```

An `Actor` is a claim made by the code that calls the host. If that code
accepts an unauthenticated HTTP request and passes `{ id: "admin" }`, the
trail will say `admin`. Part 11's access limits (§11.10(d)) and
identification-code controls (§11.300) belong to the system that knows who
its users are; core's part is to carry that system's answer faithfully and
never substitute a guess for it. A guessed identity is worse than none,
because it reads as evidence.

## BEH-BR-192: Attribution reaches the gate, the sink and (actor and correlation only) the call log, and defaults change nothing

> **Invariant:** [INV-BR-026](../invariants.md#inv-br-026-an-unwired-sink-or-gate-changes-nothing), [INV-BR-013](../invariants.md#inv-br-013-configuration-values-are-never-observable)
> **See:** [ADR-BR-029](../decisions/029-attributable-mutations.md), [ADR-BR-030](../decisions/030-audit-sink-port.md), [ADR-BR-039](../decisions/039-config-fingerprint-port.md)
> **Satisfies:** [URS-BR-021](../urs.md#urs-br-021-know-who-changed-the-plugin-set-when-and-why)
> **Risk:** [RSK-BR-008](../gxp/03-risk-assessment.md#rsk-br-008), [RSK-BR-012](../gxp/03-risk-assessment.md#rsk-br-012), [RSK-BR-024](../gxp/03-risk-assessment.md#rsk-br-024)
> **Regulatory:** supports ALCOA+ Attributable; 21 CFR 11.10(e)

```
REQUIREMENT: The actor, reason and correlation of a call MUST be passed to
             the `OperationGate` (as `OperationRequest`) and to the
             `AuditSink` (as `AuditRecord` fields), and — the calling
             fiber's `CurrentActor` and `CurrentCorrelation` only — to the
             `CallLog` (29 — Capability Grants and Call Log, BEH-BR-276);
             to nothing else, save the four exceptions for the
             `correlationId` below. They, `onBehalfOf` and the
             annotations MUST NOT appear in snapshots, `Host.events`, logs,
             spans or metrics, and MUST NOT reach the `ConfigFingerprinter`
             (BEH-BR-188, step 4a).
```

```
REQUIREMENT: The `correlationId` alone — never the actor, the reason,
             `onBehalfOf` or an annotation — is excepted in exactly three
             places: `inspect().pending` (13 — Observability and
             Diagnostics, BEH-BR-118); the error-level log and
             `reconcile-partial` host event of a `PartialApply` (32 —
             Generic Gate and Plan, BEH-BR-324); and
             the error-level log of a running `reconcile`'s parent terminal
             record lost at shutdown (12 — Shutdown and Hosting,
             BEH-BR-108; CCR-BR-037). No other snapshot, event, log, span or
             metric MAY carry it.
```

```
REQUIREMENT: With no `AuditSink`, no `OperationGate`, no
             `ConfigFingerprinter` and default `attribution`, every mutating
             call MUST behave exactly as specified in files 02–21 and 26–34: the same
             outcomes, errors, snapshots and events, and no additional
             waiting.
```

Keeping attribution out of the diagnostic channels has two reasons. An actor
id and a free-text reason are personal data in many deployments, and the
event feed and logs are not governed like an audit trail. And an actor that
appeared in `Host.events` would invite treating the event feed as an audit
trail — the confusion [23 — Audit Sink and Record](./23-audit-sink-and-record.md)
(BEH-BR-207) exists to prevent.

The fingerprinter is kept apart for a third reason. It is the one port that
sees configuration values; handing it who asked and why as well would let it
join values to people, which is exactly the record the audit trail declines
to keep. A fingerprint depends on the value alone, and the trail, not the
port, joins it to the actor through the record that carries both.

---

_Previous: [21 — Testing Host](./21-testing-host.md)_ · _Next: [23 — Audit Sink and Record](./23-audit-sink-and-record.md)_

```
REQUIREMENT: An operation or reconcile whose actor id starts "bridger:" MUST fail
             `Unattributed` unless the call is the scope-close path, whatever
             `attribution.require` says; the default actor is the only reserved
             actor that stands in for "no actor", and `require` refuses it too.
```

```
REQUIREMENT: A `shutdown` made while a plugin principal is acting MUST go through
             the gate as `operation: "shutdown"`; the scope-close path and the
             application's own call stay exempt. `Options.require` (`gate`, `audit`)
             MUST fail construction with `PortRequired` when a required port is
             not wired; it is opt-in, so an unwired host stays valid.
```
