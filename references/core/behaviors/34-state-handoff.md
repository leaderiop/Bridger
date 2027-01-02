# 34 — State Handoff

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-BEH-34                                               |
> | Revision       | 0.26                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.26 (2027-01-02): BEH-BR-345: `make` of `define` returns the steps of the handoff (CCR-BR-225)<br>0.25 (2027-01-02): BEH-BR-352: the definition that a call brings back has its state, if nothing else has gone up; BEH-BR-346, 348, 349, 351 follow (CCR-BR-224)<br>0.24 (2027-01-02): BEH-BR-353 is implemented. BEH-BR-351: a call with `cold: true` gives the state up when it is decided; until an export begins the operation that the stop is for by then decides; such a call also reaches a build that waits for its place. BEH-BR-353: `reconcile` gives `cold` to every `reconfigure`, and the fallback of a cold `replace` is cold (CCR-BR-220)<br>0.23 (2027-01-02): BEH-BR-345 to 352 are implemented for `replace`: `Plugin.handoff`, `upgrades` in place of `accepts` and `upgrade`, no `HandoffError`; a `replace` that overtakes the export takes the state over; no fixture shows the held value (CCR-BR-219)<br>0.22 (2026-12-31): `configFrom` in place of `NextConfig` (CCR-BR-171)<br>0.21 (2026-12-31): Examples: `fromLayer` with a function (CCR-BR-170)<br>0.20 (2026-12-29): Examples: `Plugin.fromLayer` (CCR-BR-124)<br>0.19 (2026-12-29): BEH-BR-347 and 353: `StopOptions`, `NextConfig` and `rollback`; a stop out of time is undone and exports nothing (CCR-BR-109, CCR-BR-110)<br>0.18 (2026-12-29): `ReplaceOptions` has no `realm` (CCR-BR-086)<br>0.17 (2026-12-29): `unmount` belongs to the handle of a child (CCR-BR-078)<br>0.16 (2026-12-29): signature of `reconfigure` (CCR-BR-076)<br>0.15 (2026-12-28): `CurrentTransition` holds a `PluginId` (CCR-BR-047)<br>0.14 (2026-12-27): `Lifecycle.ts` exists, without handoffs (CCR-BR-046)<br>0.14 (2026-11-22): `abort` of a parked stop causes no export and no handoff record; `replace` rollback is opt-in and carries no state (improvement report 01)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-beh-34) |

---

`replace` is stop-then-start with rollback only on request
(`rollback`, BEH-BR-049)
([ADR-BR-004](../decisions/004-replace-is-stop-then-start.md)): the old
activation's scope closes before the new build runs, so anything the plugin
held in memory — a cache it took an hour to warm, the open positions of a
session, a counter not yet flushed — is lost on every upgrade. Erlang solves
the same problem with `code_change`: the running process hands its state to
the new module, which converts it from the old version's shape. This file
adds the equivalent for one activation's in-memory state: a definition may
declare `handoff: Plugin.handoff({ version, schema, export, import })`; on a `replace` of an
active plugin whose old and new definitions both declare it, the old
activation exports its state after its leases have drained and before its
scope closes, the host holds the encoded value, and the new activation
imports it after its build and before it is published. When the state cannot
be carried across — the export fails, the new version cannot decode it — the
new activation starts cold, and the loss is recorded. When the new version does
not go up and the call brings the old one back, that one has its state again
(BEH-BR-352).
Stop-then-start and one provider per key are unchanged, and rollback stays
opt-in (`rollback`, BEH-BR-049): a rollback `replace` runs against a `failed`
plugin, so it exports nothing, imports nothing and the held value is already
dropped. It has
no SPEC.md source section
([ADR-BR-049](../decisions/049-state-handoff-on-replace.md), complementing
ADR-BR-004). This file owns BEH-BR-345–360 and uses BEH-BR-345–353;
numbers 354–360 of the block are reserved.

> **What core does not do — and who does**
>
> Handoff carries in-memory state between two activations in one host
> process. Core does not persist it, does not carry it across a process
> restart, does not keep it after the import, and does not reverse external
> effects. Core does not judge whether a state is correct for the new
> version: the definition's schema and import do. A plugin whose state must
> survive a crash keeps it in its own store.

Source: `packages/core/src/Handoff.ts` holds the state and runs the steps;
`packages/core/src/Ending.ts` decides who hands on and who may still take;
`packages/core/src/Stops.ts` exports, and `packages/core/src/Builds.ts`
imports; `packages/core/src/Plugin.ts` has `Plugin.handoff`, and
`packages/core/src/internal/definition.ts` its checks. Tests:
`packages/core/test/handoff.test.ts` and
`packages/core/test/types/handoff.tst.ts`; the protocol is modelled in
`formal/Handoff.tla`. `packages/core/src/Operations.ts` has a call with
`cold: true` give up a state that is on its way, and
`packages/core/src/Legality.ts` keeps such a call from joining another one
(BEH-BR-351, 353).

## BEH-BR-345: A definition may declare a handoff

> **See:** [ADR-BR-049](../decisions/049-state-handoff-on-replace.md), [ADR-BR-002](../decisions/002-plugin-build-is-a-layer.md)
> **Satisfies:** [URS-BR-040](../urs.md#urs-br-040-keep-a-plugins-state-across-a-replacement)

```ts
// illustrative — not type-checked
// With `define`: the form here, and the steps from `make`, as `handoff` beside the services
interface HandoffForm<S> { version; schema; upgrades?; alsoOn? }                       // each as below
interface HandoffSteps<S> {
  readonly export: Effect.Effect<S, unknown>
  readonly import: (state: S) => Effect.Effect<void, unknown>
}
const basket = Plugin.define({
  id: "shop/basket",
  provides: { basket: Basket },
  handoff: { version: "1", schema: Baskets }
}, () => Effect.map(Ref.make(none), (state) => ({
  basket: basketOver(state),
  handoff: { export: Ref.get(state), import: (baskets) => Ref.set(state, baskets) }
})))

// With `fromLayer`, whose layer has nothing but services
Plugin.handoff<S, RE = never, RI = never>(spec: {
  readonly version: string                                   // the handoff format this definition writes
  readonly schema: Schema.Codec<S, unknown>                  // what the state is; the host keeps it as JSON (`Schema.toCodecJson`)
  readonly export: Effect.Effect<S, unknown, RE>             // runs in the old activation
  readonly import: (state: S) => Effect.Effect<void, unknown, RI>   // runs in the new one
  readonly upgrades?: {                                      // code_change: an older format it reads → the state of this one
    readonly [version: string]: (old: Schema.Json) => Effect.Effect<S, unknown>
  }
  readonly alsoOn?: readonly ("restart" | "reconfigure")[]   // the calls that hand the state on too (BEH-BR-353)
}): Handoff<RE | RI>
interface Handoff<R> { /* branded: only `Plugin.handoff` makes one; R is what its steps use */ }

const counter = Plugin.fromLayer({
  id: "metrics/counter",
  provides: [Counter],
  handoff: Plugin.handoff({                                  // Handoff<Counter>: the field takes only what `provides` lists
    version: "2",
    schema: Schema.Struct({ counts: Schema.Record(Schema.String, Schema.Number) }),
    export: Effect.flatMap(Counter, (c) => c.snapshot),
    import: (s) => Effect.flatMap(Counter, (c) => c.restore(s)),
    upgrades: { "1": (old) => Effect.map(Schema.decodeUnknownEffect(V1)(old), fromV1) }
  })
}, () => CounterLive)
```

```
REQUIREMENT: `handoff` MUST be optional on a plugin definition. A definition
             without it MUST behave exactly as files 01–20 and 22–33 specify, and
             `replace` to or from such a definition MUST NOT attempt a
             handoff, except to keep the state for the definition that the
             call may bring back (BEH-BR-352).
```

```
REQUIREMENT: With `define`, `make` MUST return `export` and `import` as
             `handoff`, if and only if the definition has one, and they MUST
             need no service. Anything else MUST NOT compile, and the
             message MUST name what is missing. Without types, an activation
             whose `make` has not returned both MUST fail with the code
             "NotProvided" (01, BEH-BR-004). The host MUST show the steps to
             no other plugin, in no snapshot and in no warning
             (CCR-BR-225).
```

```
REQUIREMENT: With `fromLayer`, `export` and `import` MUST have as their only
             requirements the services the definition provides
             (`Provided`); the host MUST run them against the activation's
             own built services. They MUST NOT be able to require another
             plugin's services.
```

```
REQUIREMENT: `version` MUST be a non-empty string, `upgrades`, when given,
             MUST hold functions by version and none for `version` itself,
             and `alsoOn`, when given, MUST hold only "restart" and
             "reconfigure" without repetition. The host MUST keep the state
             in the JSON form of the schema, so that it is plain data
             whatever the schema is. A definition that breaks these MUST fail the
             definition checks of `install` and `replace` with
             `InvalidDefinition` (03 — Installation).
```

The form of the state is static, part of the definition, so that it can be
checked before anything stops. The steps belong to an activation: `make`
returns them over what it has made — a counter, a cache, a session table —
and with a layer they reach that through the services it provides. The host
runs `export` of the old activation and `import` of the new one. This keeps the
build a plain `Layer` ([ADR-BR-002](../decisions/002-plugin-build-is-a-layer.md))
with no handoff API to call from inside it.

**Settled here.** (1) The format `version` is separate from `meta.version`:
many releases of a plugin keep one state format, and a release can change the
format without a version label at all. (2) `upgrades` is the
`code_change` of the new version: the *new* definition decides what it can
read, because only it knows its own shape. One map says both which older
versions it reads and how, where a list `accepts` beside one function
`upgrade` could disagree (CCR-BR-219). An upgrade yields the state itself and
not its encoded form, so the compiler checks it. (3) The steps may fail with
anything: the host never shows what, and nobody can catch it, so there is no
error class for it (CCR-BR-219). (4) Until CCR-BR-225 the steps of `define`
too used the services that the plugin provides. A plugin whose state is
private to its build then had to provide a key for it that nobody should use,
one for each form of the state, and each realm had to isolate it. There is
one way for each kind of definition: `define` takes no `Plugin.handoff`.

## BEH-BR-346: Handoff applies only to replace of an active plugin, and where BEH-BR-353 admits it

> **See:** [ADR-BR-049](../decisions/049-state-handoff-on-replace.md), [ADR-BR-004](../decisions/004-replace-is-stop-then-start.md)
> **Satisfies:** [URS-BR-040](../urs.md#urs-br-040-keep-a-plugins-state-across-a-replacement), [URS-BR-002](../urs.md#urs-br-002-remove-or-replace-a-plugin-safely-while-it-is-in-use)

```
REQUIREMENT: A handoff MUST be attempted only for a `replace` (including a
             `reconcile` entry action `replace` and the undo `replace` of an
             atomic apply, 32 — Generic Gate and Plan, BEH-BR-323) of a
             plugin that is `active` when its stop begins, whose definition
             declares `handoff`, and where the new definition declares one
             too or the one that the call may bring back does (BEH-BR-352),
             unless the call passes
             `cold: true` (BEH-BR-353), and for the `restart` and restarting
             `reconfigure` that BEH-BR-353 admits.
```

```
REQUIREMENT: No other stop — `remove`, `disable`, a `replace` with
             `cold: true`, a `restart` or `reconfigure` that BEH-BR-353 does
             not admit, a runtime failure, dependency loss, shutdown — and no `replace` of a
             plugin in any other state MUST export, hold or import state.
```

```
REQUIREMENT: For a registration made from a lazy definition (27 — Manifest
             and Lazy Activation, BEH-BR-244), the old side of a handoff
             MUST be the loaded definition's `handoff`, and only while that
             definition is loaded: a registration not yet loaded, or whose
             loaded definition an idle return released (BEH-BR-252), has no
             old side and MUST NOT hand off. A `LazyPluginDefinition`
             declares no `handoff` of its own. A loaded definition's
             `handoff` MUST be checked against BEH-BR-345 when it is loaded,
             and one that breaks it fails the load (27, BEH-BR-246), so an
             invalid declaration never becomes the old side.
```

```
REQUIREMENT: Handoff MUST NOT change the stop-then-start order of
             BEH-BR-049: the old activation MUST stop, dependents first,
             before the new definition is swapped in and built; the two
             activations MUST NEVER provide the plugin's keys at the same
             time.
```

Limiting handoff to `replace` keeps it the answer to one question — "carry
my state to the new code" — and keeps every other stop exactly as it is.
A lazy registration declares only a manifest until it loads, so `install` and
`replace` of it cannot see a `handoff`; the declaration that runs is the
loaded one, and the load is where it is checked (CCR-BR-033).
`restart` and `reconfigure` run the same definition, and hand off only when
the definition asks for it (BEH-BR-353); a plugin that wants its state
across a process restart is asking for persistence, which is its own store's
job.

## BEH-BR-347: Export runs after the drain and before the scope closes

> **Invariant:** [INV-BR-006](../invariants.md#inv-br-006-a-leased-provider-does-not-close-under-its-lease), [INV-BR-005](../invariants.md#inv-br-005-dependents-stop-before-their-providers)
> **See:** [ADR-BR-049](../decisions/049-state-handoff-on-replace.md)
> **Satisfies:** [URS-BR-040](../urs.md#urs-br-040-keep-a-plugins-state-across-a-replacement)
> **Risk:** [RSK-BR-035](../gxp/03-risk-assessment.md#rsk-br-035)

```ts
// illustrative — not type-checked
interface BridgerOptions {
  // ...
  readonly timeouts?: { readonly handoff?: Duration.Input }   // `handoffTimeout` below: default 5 seconds; bounds export, upgrade, decoding and import each
}
```

```
REQUIREMENT: In the stop of an operation that attempts a handoff — a
             `replace`, or a `restart` or `reconfigure` that BEH-BR-353
             admits — the host MUST run the old definition's `export` after
             the dependents have stopped and the old activation's leases
             have drained (or been taken back under `onDrainTimeout:
             "revoke"`), and before its
             scope begins to close, as the stop's final step: in the same
             transition step that closes the scope and, for a `replace`,
             swaps the definition.
```

```
REQUIREMENT: The exported value MUST be encoded with the old definition's
             `schema` at once. `export` and encoding together MUST be
             bounded by `handoffTimeout`, measured with the `Clock`
             service.
```

```
REQUIREMENT: When `export` fails, dies, times out or produces a value that
             does not encode, the host MUST drop the handoff, MUST continue
             the stop — scope close, the swap of a `replace`, and new build — as if no handoff
             had been declared, and MUST record the loss (BEH-BR-350). An
             export failure MUST NOT fail the `replace`, the stop or the old
             activation. The log MUST say which step failed and how long it
             was given, or the name of the error, and never its message,
             which may quote the state.
```

```
REQUIREMENT: From when `export` begins the stop is its own to end: a call
             that overtakes the `replace` meanwhile (08 — Operation
             Legality, BEH-BR-072) MUST wait for it as for a scope that
             closes. Another `replace` with a `handoff` on the definition
             that it brings MUST take the exported state over, whose record
             keeps the cause of the call that attempted it; any other call
             abandons it (BEH-BR-351). A host that begins to close MUST
             interrupt `export`, and the handoff is abandoned (CCR-BR-219).
```

```
REQUIREMENT: `export` MUST run as a finalizer of the old activation does,
             whatever the fiber of the call that caused the stop carries:
             under the old activation's principal (28 — Plugin Principal and
             Mandatory Policy, BEH-BR-258), with
             `@bridger/core/CurrentActor` set to `Actor.unattributed`
             (22 — Attributable Operations, BEH-BR-187),
             `@bridger/core/CurrentAnnotations` set to `Annotations.empty`
             (30 — Operation Context Annotations, BEH-BR-292),
             `@bridger/core/CurrentCorrelation` set to the correlation of
             the stop it runs in (BEH-BR-187), and the plugin's canonical
             key in `@bridger/core/CurrentTransition` (BEH-BR-088).
```

Exporting after the drain means the state is quiescent: no admitted call is
still changing it. Exporting before the scope closes means the services that
hold it still exist. A stop that runs out of time
has not reached the export. By default it is undone, and the plugin runs on in
the same activation, as after an `abort` (08 — Operation Legality,
BEH-BR-074): no export, no handoff record and no `HandoffAbandoned`; no value
is held. When it parks instead (`onDrainTimeout: "park"`), the export runs when
the stop resumes and its drain completes.

**Settled here.** (1) An export that fails cannot hold up the stop: the old
activation is already unavailable to new consumers, and a stop that waited
on a broken export would trade a lost cache for an outage. (2) Under
`onDrainTimeout: "revoke"`, the export sees the state as the interrupted calls left it; the
plugin's `import` decides whether that is usable. (3) The export runs inside
an operator's call, but it is the plugin's code run for the plugin, like a
finalizer, so it takes the plugin's principal and an empty annotation bag,
never the caller's identity or labels; only the correlation follows the
call, as a finalizer's does, so that a host call the export makes belongs to
the change that caused it (CCR-BR-033).

## BEH-BR-348: The held state is never observable, and is released at once

> **Invariant:** [INV-BR-045](../invariants.md#inv-br-045-handed-off-state-is-never-observable-and-its-loss-is-recorded), [INV-BR-013](../invariants.md#inv-br-013-configuration-values-are-never-observable)
> **See:** [ADR-BR-049](../decisions/049-state-handoff-on-replace.md), [ADR-BR-033](../decisions/033-no-config-values-in-audit.md)
> **Satisfies:** [URS-BR-040](../urs.md#urs-br-040-keep-a-plugins-state-across-a-replacement)
> **Risk:** [RSK-BR-035](../gxp/03-risk-assessment.md#rsk-br-035), [RSK-BR-008](../gxp/03-risk-assessment.md#rsk-br-008)

```
REQUIREMENT: Between export and import the host MUST hold only the encoded
             value and the old `version`, in memory. It MUST NOT write
             them to any store, the `AuditSink`, the gate, events, logs,
             snapshots, `inspect` or any error message.
```

```
REQUIREMENT: The host MUST drop its reference to the held value as soon as
             the run that has imported it is published or the handoff is abandoned
             (BEH-BR-350, BEH-BR-351). While a build imports it, only that
             build MUST have it.
```

```
REQUIREMENT: No fixture of `@bridger/core/testing` shows the held value
             either: a test sees the state where the plugin does, in
             `import` (CCR-BR-219).
```

State can be as sensitive as configuration — tokens, personal data in a
session — so it is treated the same way: it crosses from one activation to
the next and goes nowhere else.

## BEH-BR-349: Import runs after the build, before publication

> **Invariant:** [INV-BR-003](../invariants.md#inv-br-003-publication-is-atomic), [INV-BR-007](../invariants.md#inv-br-007-failure-is-sticky)
> **See:** [ADR-BR-049](../decisions/049-state-handoff-on-replace.md), [ADR-BR-005](../decisions/005-failure-is-sticky.md)
> **Satisfies:** [URS-BR-040](../urs.md#urs-br-040-keep-a-plugins-state-across-a-replacement)
> **Risk:** [RSK-BR-035](../gxp/03-risk-assessment.md#rsk-br-035)

```
REQUIREMENT: The held value MUST be imported only into a build that will be
             published, unless its `import` fails. When the new build settles, the host MUST first
             decide whether it is stale (05 — Activation, BEH-BR-039). A
             stale build MUST NOT receive the value: it MUST be discarded as
             BEH-BR-039 requires, without `upgrade`, decoding or `import`,
             and the value MUST stay held for the next build of the
             registration, unless the change that made the build stale
             abandons the handoff (BEH-BR-351).
```

```
REQUIREMENT: Once the host has begun the steps below for a build that is not
             stale, that build MUST be published or fail as this behaviour
             says: the steps are the last part of its build step, and a
             change of the plugin's target while they run — an operator
             call, a captured provider beginning to stop — MUST NOT make it
             stale. If by then a captured provider has begun to stop for
             good, or the child is being removed, the activation MUST be
             published and its stop MUST begin in the same revision
             (CCR-BR-219). An operator call that reaches its linearization point
             while they run MUST wait, before its intent is recorded, until
             the build step has ended, and MUST then be decided by
             BEH-BR-071 against the state the plugin landed in (`active`, or
             `failed` when the import failed), as a call that meets a
             running system stop is (08 — Operation Legality, BEH-BR-073);
             the wait is before the intent, so interrupting the caller
             during it ends the call as BEH-BR-067 says. A cascade waits for
             the build step as for any build (BEH-BR-079) and then stops the
             plugin. A removal of a child by its sub-scope close or by
             `ChildHandle.unmount` (14 — Children and Groups, BEH-BR-121,
             BEH-BR-126) that meets these steps running waits for the build
             step as a cascade does — the build already holds its slot, so
             the wait is bounded by `handoffTimeout` for each step — and
             then removes the child. A take-over by such a removal never
             waits for them: it waits only for the owning operation's stop
             step — the drain under `drainTimeout` and, when that step has
             one, the export after it under `handoffTimeout` (BEH-BR-347) —
             and in the revision that step ends begins the child's removal,
             so the owning operation begins no build, no `upgrade`,
             decoding or `import` runs, and a held value is abandoned as for
             a plugin removed before the new activation is published
             (BEH-BR-351) (CCR-BR-041). Shutdown is the one exception: a build whose steps are
             running when shutdown begins settles and is discarded (12 —
             Shutdown and Hosting, BEH-BR-105), and the handoff is
             abandoned.
```

```
REQUIREMENT: When the new build succeeds, is not stale and a held value
             exists, the host MUST, before publishing the new activation
             (BEH-BR-037):
             - when the old `version` is the new `version`: decode the value
               with the new `schema`, ignoring fields the schema does not
               declare;
             - when it is another one: run the function that the new
               definition's `upgrades` has for it, which yields the state,
               or abandon the handoff if there is none;
             - run the new definition's `import` with the decoded state.
             Each step MUST be bounded by `handoffTimeout`.
```

```
REQUIREMENT: When the version is not accepted, `upgrade` fails, dies or
             times out, or decoding fails, the host MUST abandon the handoff,
             MUST publish the new activation without importing (a cold
             start), and MUST record the loss (BEH-BR-350).
```

```
REQUIREMENT: When `import` fails, dies or times out, the activation MUST
             fail with phase "activation" and code "HandoffFailed" and publish nothing, as a failure
             around the build does (05 — Activation), and the loss MUST be
             recorded. The held value MUST be dropped, unless the call may
             still bring another definition back (BEH-BR-352). The host MUST
             NOT retry the import or restart the plugin cold.
```

```
REQUIREMENT: `upgrade` and `import` MUST run as the new activation's build
             does: under the new activation's principal (28, BEH-BR-258),
             with `@bridger/core/CurrentActor` set to `Actor.unattributed`,
             `@bridger/core/CurrentAnnotations` set to `Annotations.empty`,
             `@bridger/core/CurrentCorrelation` set to the build's
             correlation (22, BEH-BR-187; 30, BEH-BR-292), and the plugin's
             `PluginId` in `@bridger/core/CurrentTransition`
             (BEH-BR-088).
```

Decoding failure leads to a cold start because nothing has been applied yet:
the new activation is whole, it only lacks the old state. Import failure is
different: `import` may have written part of the state into the new
services, and an activation in that condition is not the one anyone
approved. Failing it is the conservative reading, and
[ADR-BR-005](../decisions/005-failure-is-sticky.md) then applies: an
operator's `retry` starts it again — cold, because the held value is gone.
The value itself cannot have been changed by that import: the host holds JSON
and decodes it anew for each build. What an import has written *outside* the
plugin stays, so an `import` should write into the services of the plugin and
nowhere else.

**Settled here.** (1) Unknown fields are ignored when decoding, so that a newer
old version exporting an extra field does not force a cold start on a
version that does not need it; this is the add-only evolution rule of
[26 — Versioned Contracts](./26-versioned-contracts.md) applied to state.
(2) Staleness is decided before the import, and the import then commits the
build (CCR-BR-033). Revision 0.4 ran the import "before publishing" and
dropped the value "as soon as the import completes", so a build superseded
after it settled could import the state and then be discarded, losing it.
Deciding first means a superseded build never sees the value. Committing the
build once the import begins is the other half: an import may already have
written part of the state into the new services, so discarding that build
would lose the state as surely. A call that arrives during the import waits
for a bounded time (`handoffTimeout` for each step) and then applies to the
published activation, exactly as it would had it arrived a moment later; a
provider that begins to stop meanwhile is still open, because its own stop
waits for this dependent's (06 — Removal, BEH-BR-043), so publishing the
build exposes no closed service. Shutdown discards instead, because nothing
may start once it has begun (BEH-BR-105).

## BEH-BR-350: A lost handoff is recorded

> **Invariant:** [INV-BR-045](../invariants.md#inv-br-045-handed-off-state-is-never-observable-and-its-loss-is-recorded), [INV-BR-022](../invariants.md#inv-br-022-one-requested-and-one-terminal-record-per-mutating-call)
> **See:** [ADR-BR-049](../decisions/049-state-handoff-on-replace.md), [ADR-BR-030](../decisions/030-audit-sink-port.md)
> **Satisfies:** [URS-BR-040](../urs.md#urs-br-040-keep-a-plugins-state-across-a-replacement), [URS-BR-028](../urs.md#urs-br-028-know-which-plugin-version-was-active-at-any-time)
> **Risk:** [RSK-BR-035](../gxp/03-risk-assessment.md#rsk-br-035)
> **Regulatory:** supports 21 CFR 11.10(e); ALCOA+ Complete

```ts
// illustrative — not type-checked
// SystemTransition gains "handoff" (22 — Attributable Operations, BEH-BR-185).
// error._tag values of a handoff record that ends in loss — record-only tags, like "Interrupted"
// (ADR-BR-008): never Schema.TaggedError classes, never in any operation's error union:
type HandoffLoss =
  | "HandoffExportFailed" | "HandoffVersionUnaccepted" | "HandoffUpgradeFailed"
  | "HandoffDecodeFailed" | "HandoffImportFailed" | "HandoffAbandoned"
```

```
REQUIREMENT: With a sink wired, each attempted handoff MUST produce exactly
             one system record with `operation: "handoff"`, phase
             `system`, actor `Actor.system`, the plugin as `target`, and a
             `causationId` naming the `requested` record of the `replace`,
             `restart` or `reconfigure` that attempted it
             (BEH-BR-190). When the state was imported, the record MUST
             carry no `error`; when it was lost, `error` MUST carry one of
             the `HandoffLoss` tags and a core-written message naming the
             step, never the plugin's text or any state.
```

```
REQUIREMENT: With a sink wired, a handoff that would have been attempted
             but is skipped because the call passed `cold: true`
             (BEH-BR-353) MUST produce exactly one such `handoff` record,
             with the same fields, carrying `cold: true` and no `error`, so
             that a requested cold start is in the trail as an outcome of
             its own (CCR-BR-038). A handoff that a call with `cold: true`
             abandons by superseding (BEH-BR-351) MUST produce this skip
             record as its one record, in place of a loss record, with a
             `causationId` naming the superseding call's `requested`
             record (CCR-BR-039).
```

```
REQUIREMENT: A skip record MUST NOT be reported as a host event: the
             `handoff-imported` and `handoff-lost` events mirror the
             imported and lost outcomes of the record, and a requested cold
             start is neither (CCR-BR-039).
```

```
REQUIREMENT: The handoff record MUST be written before the `system-start`
             record of the new activation, so that a reviewer reads "state
             carried", "cold start" or "skipped cold" before "active".
```

```
REQUIREMENT: A lost handoff MUST also be reported as a `handoff-lost` host
             event naming the plugin and the tag, and logged at warning
             level. An imported handoff MUST be reported as a
             `handoff-imported` host event.
```

```
REQUIREMENT: A handoff record that cannot be written MUST set the
             audit-degraded latch, as every system record does
             (BEH-BR-205); it MUST NOT block or undo the activation.
```

A cold start that nobody can see is the silent loss the review warned of:
an upgraded plugin that quietly forgot its open sessions looks healthy and
behaves wrongly. One record per attempt makes the outcome part of the
plugin's history, next to the version that became active.

**Settled here.** (1) One `SystemTransition` value with an optional `error`,
not two values: BEH-BR-196 already says a system record carries `error`
exactly when its transition ended in failure. (2) The record schema stays
`schemaVersion: 1` on the pre-release ground BEH-BR-195 (Settled 3 and 4)
gives; after a release, the new value would need a new `schemaVersion`.

## BEH-BR-351: Handoff and the rest of the lifecycle

> **Invariant:** [INV-BR-045](../invariants.md#inv-br-045-handed-off-state-is-never-observable-and-its-loss-is-recorded), [INV-BR-009](../invariants.md#inv-br-009-at-most-one-transition-in-flight-per-plugin)
> **See:** [ADR-BR-049](../decisions/049-state-handoff-on-replace.md), [ADR-BR-038](../decisions/038-cross-plugin-stop-ordering.md)
> **Satisfies:** [URS-BR-040](../urs.md#urs-br-040-keep-a-plugins-state-across-a-replacement), [URS-BR-019](../urs.md#urs-br-019-test-plugin-lifecycles-deterministically-with-injected-faults)
> **Risk:** [RSK-BR-035](../gxp/03-risk-assessment.md#rsk-br-035)

```
REQUIREMENT: The handoff MUST be abandoned, with tag `HandoffAbandoned`,
             when the held value can no longer reach an import into a build
             that will be published: the new build fails or times out; the
             new definition's requirements are missing, so the plugin
             enters `waiting`; the plugin is removed, disabled or replaced
             again before the new activation is published; the run breaks
             while it imports; or shutdown begins — unless the superseding call passes `cold: true`, which
             abandons it with the skip record instead (below), or the call
             that attempted the handoff may still bring another definition
             back (BEH-BR-352).
```

```
REQUIREMENT: A `restart` or `reconfigure` that supersedes the new build
             (08 — Operation Legality, BEH-BR-071, row `starting`) MUST NOT
             abandon the handoff, unless the superseding call passes
             `cold: true` (below): the superseded build MUST be discarded
             without the value (BEH-BR-349), the value MUST stay held, and
             the next build of the registration MUST receive it under
             BEH-BR-349. The handoff keeps its one record, written for the
             build that imports or loses it, with the `causationId` of the
             call that attempted it (BEH-BR-350). The superseding call
             attempts no handoff of its own: the plugin was not `active`
             when it began (BEH-BR-346, BEH-BR-353).
```

```
REQUIREMENT: A call with `cold: true` that supersedes an operation in flight
             whose handoff is attempted (08 — Operation Legality,
             BEH-BR-072), or supersedes a build for which a value is held
             (BEH-BR-071, row `starting`), MUST abandon that handoff: an
             `export` not yet run MUST NOT run, a held value MUST be dropped
             without an import, and the handoff's one record MUST be the
             skip record of BEH-BR-350 (`cold: true`, no `error`, caused by
             the superseding call's `requested` record), written when the
             value is dropped or the export is cancelled and before any
             later `system-start` of the registration. A call without
             `cold` that supersedes such a call gets nothing either: the
             state is gone (CCR-BR-039). The host MUST do this when the
             superseding call is decided, and not when the value would be
             used, so that no later call can come between (CCR-BR-220).
```

```
REQUIREMENT: Until an `export` begins nothing is given up: the operation that
             the stop is for when its drain completes MUST decide whether
             the state is handed on, skipped or neither, whatever `cold`
             those that it has superseded had. An `export` that runs when a
             call with `cold: true` supersedes its operation MUST be left to
             end, its result MUST be dropped, and nothing more of it MUST be
             recorded (CCR-BR-220).
```

```
REQUIREMENT: A `restart` with `cold: true`, and a `reconfigure` with
             `cold: true` that changes the configuration, MUST give up a
             value that is held for a build which still waits for its place,
             although such a call stops nothing there: the build to come is
             the cold start that it asks for. One that is refused, or that
             changes nothing, MUST leave the value (CCR-BR-220).
```

```
REQUIREMENT: A `replace` whose new definition is lazy, so that the plugin
             lands in `dormant` (27 — Manifest and Lazy Activation,
             BEH-BR-244), MUST NOT attempt a handoff: the old definition's
             `export` MUST NOT run and no `handoff` record MUST be written.
             A dormant plugin has run none of its code, so nothing could
             import the state, and holding it until a trigger would give it
             an unbounded lifetime.
```

```
REQUIREMENT: A cascade, an `abort` or shutdown that ends a parked
             `replace`'s intent before the
             export (08 — Operation Legality, BEH-BR-080) MUST cause no
             export and no handoff record.
```

```
REQUIREMENT: `TestHost` MUST let a test fail, delay or hang `export`,
             `upgrade` and `import` of a named plugin through its fault
             entry points (21 — Testing Host, BEH-BR-180).
```

A held value waits for exactly one thing — the next successful build that
will be published, of the new definition or of the one that the call brings
back in its place — and is dropped, with a record, by
anything that means no such build will come. A `restart` or `reconfigure`
of the plugin while it is `starting` is not such a thing: it discards the
build in flight and builds the same registration again, and the value goes
to that build (CCR-BR-033; revision 0.4 listed neither, leaving a superseded
build free to consume the value). Holding it until the plugin's requirements
return would make the state outlive the replacement by an unbounded time,
and a later start from it would not be the start the replace caused.

**Settled here.** (1) A replace into `dormant` is decided at validation —
the new definition is known to be lazy before the stop begins — so it is
treated as "no handoff declared" rather than as a loss. (2) `waiting` abandons the handoff. A new definition whose
requirements are missing has no activation to import into, and keeping the
value until some provider arrives would turn handoff into a hidden store
with no bound on its lifetime (NFR-BR-007).

## BEH-BR-352: What handoff is not

> **See:** [ADR-BR-049](../decisions/049-state-handoff-on-replace.md), [ADR-BR-004](../decisions/004-replace-is-stop-then-start.md), [ADR-BR-027](../decisions/027-core-exclusions.md)
> **Satisfies:** [URS-BR-040](../urs.md#urs-br-040-keep-a-plugins-state-across-a-replacement)
> **Risk:** [RSK-BR-035](../gxp/03-risk-assessment.md#rsk-br-035)

```
REQUIREMENT: Core documentation MUST state that handoff is not rollback
             (a failed new build leaves the plugin `failed` unless the caller
             asked for `rollback: oldPlugin`, BEH-BR-049, BEH-BR-053), not persistence (state does not survive a process
             restart), not a transaction over external effects, and not a
             way to run two versions at once.
```

```
REQUIREMENT: While a call may still bring a definition back — a `replace`
             with `rollback` until it ends (BEH-BR-049), a `reconcile` with
             `onFailure: "undo"` until it ends (32 — Generic Gate and Plan,
             BEH-BR-323) — and that definition declares a `handoff`, the
             host MUST keep the held value although the new definition
             fails to build, fails to import, breaks while it imports or is
             `waiting`, and MUST give it to the build of the definition that
             comes back, under BEH-BR-349 (CCR-BR-224).
```

```
REQUIREMENT: The host MUST abandon that value (BEH-BR-351) as soon as
             another activation of the plugin is published, whether it has
             imported the value or not, and at the latest when the call
             ends. A `replace` by another definition than the one that the
             call would bring back MUST abandon it too, and a call with
             `cold: true` as BEH-BR-351 says. A definition that is lazy, or
             that a later call puts back, MUST get nothing (CCR-BR-224).
```

```
REQUIREMENT: Each build that has been given the value, or for which it was
             abandoned, MUST have a handoff record of its own
             (BEH-BR-350): that of a failed import says what was lost there,
             and that of the definition that came back says whether it has
             the state. Both name the `requested` record of the call that
             attempted the handoff (CCR-BR-224).
```

Handoff narrows the cost of an upgrade; it does not change what an upgrade
is. The replaced plugin is still stopped before the new one starts, the
dependents still restart, and a failed upgrade is still a visible failure
that an operator answers with `replace(current, previous)` — which starts the
previous version cold, because after the call nothing is kept for it.

**Settled here (CCR-BR-224).** (1) Until then core dropped the state as the new
definition failed, also when the same call brought the old one back: an
operator read "undone", and every open session was gone. To give a run back
what it has exported itself needs no conversion. (2) The value is not kept
beside a run that is up. Others have used the plugin by then, and an old
version that got its export back would take back what they did; the model
refutes it. When such a run is replaced by the way back, it hands on what *it*
has, like any other, if the old definition reads that. (3) A new definition
without a `handoff` has its predecessor export all the same when the call names
a way back. (4) A list keeps the state for each `replace` that it makes until
the whole list stands, so a large state costs memory for that time.

## BEH-BR-353: Handoff on restart and on a restarting reconfigure, when the definition asks for it

> **Invariant:** [INV-BR-045](../invariants.md#inv-br-045-handed-off-state-is-never-observable-and-its-loss-is-recorded), [INV-BR-014](../invariants.md#inv-br-014-every-activation-gets-a-fresh-scope-and-memo-map)
> **See:** [ADR-BR-049](../decisions/049-state-handoff-on-replace.md), [ADR-BR-004](../decisions/004-replace-is-stop-then-start.md), [ADR-BR-018](../decisions/018-configuration-decoded-before-build.md)
> **Satisfies:** [URS-BR-040](../urs.md#urs-br-040-keep-a-plugins-state-across-a-replacement), [URS-BR-007](../urs.md#urs-br-007-configure-plugins-safely-including-secrets-and-live-changes)
> **Risk:** [RSK-BR-035](../gxp/03-risk-assessment.md#rsk-br-035)

```ts
// illustrative — not type-checked
interface HandoffCallOptions { readonly cold?: boolean }        // default false: hand off when admitted; a part of ReplaceOptions, ReconfigureOptions and the options of `restart`
interface ReconcileOptions extends StopOptions { /* scope, prune, ... */ readonly cold?: boolean }   // default false; every replace
                                                                   // and restarting reconfigure it issues
// replace(plugin, next?, options?: ReplaceOptions)                      (07, BEH-BR-049)
// reconcile(desired, options?: ReconcileOptions)                        (18, BEH-BR-153)
// restart(ref, options?: StopOptions & HandoffCallOptions)              (07, BEH-BR-058)
// PluginHandle.restart(options?: StopOptions & HandoffCallOptions)      (07, BEH-BR-059)
// every signature: 02 — Host Construction, BEH-BR-013
// reconfigure(ref, options: ReconfigureOptions & HandoffCallOptions)   (11, BEH-BR-101)
// each of them is a method of the plugin's handle

const sessions = Plugin.fromLayer({
  id: "pos/sessions",
  provides: [Sessions],
  config: SessionsConfig,
  handoff: Plugin.handoff({ version: "1", schema: SessionTable, export: exportTable, import: importTable,
                            alsoOn: ["restart", "reconfigure"] })
}, () => SessionsLive)
```

```
REQUIREMENT: A handoff MUST also be attempted for a `restart` of a plugin
             that is `active` when its stop begins (07 — Replacement and
             Reactivation, BEH-BR-058), and for a `reconfigure` that
             restarts a plugin that is `active` when its stop begins (a
             change to a non-volatile field, 11 — Configuration, BEH-BR-101,
             BEH-BR-102), when the definition's `handoff.alsoOn` lists that
             operation and the call does not pass `cold: true`. Both calls
             issued by `reconcile` — an entry action or an undo action —
             MUST follow the same rule.
```

```
REQUIREMENT: `ReplaceOptions.cold` and `ReconcileOptions.cold` MUST skip a
             handoff as `HandoffCallOptions.cold` does: a `replace` with
             `cold: true` MUST NOT run `export`, MUST write, where a handoff
             would otherwise have been attempted, the `handoff` record of a
             skip (`cold: true`, BEH-BR-350), and the new activation starts
             cold as if a definition declared no `handoff`. `ReconcileOptions.cold: true` MUST be
             passed as `cold: true` to every `replace` and every
             `reconfigure` the reconcile issues, entry actions and undo
             actions alike (32 — Generic Gate and Plan, BEH-BR-323). The
             fallback of a `replace` with `cold: true` MUST be cold too, and
             its request and records MUST say so (07, BEH-BR-049;
             CCR-BR-220).
```

```
REQUIREMENT: In such a handoff the old and new definitions MUST be the same
             definition: the format versions are equal, `upgrade` MUST NOT
             run, and the export, hold, decode, import, failure and record
             rules of BEH-BR-347–351 MUST apply unchanged. For a
             `reconfigure`, `import` MUST run in the activation built with
             the new configuration; whether the state suits it is the
             plugin's `import` to decide.
```

```
REQUIREMENT: A `reconfigure` confined to volatile fields (BEH-BR-102) MUST
             NOT attempt a handoff and MUST write no `handoff` record: the
             activation does not stop, so its state stays where it is.
```

```
REQUIREMENT: A `restart` or `reconfigure` with `cold: true`, or of a
             definition whose `alsoOn` does not list the operation, MUST NOT
             run `export`. With `cold: true`, where this behaviour would
             otherwise admit the handoff, it MUST write the `handoff` record
             of a skip (`cold: true`, BEH-BR-350); otherwise it MUST write
             no `handoff` record. A `restart` of
             a plugin in any state other than `active` — `starting`,
             `waiting`, `failed` — MUST NOT attempt a handoff. Dependents
             stopped and started again by the restart MUST NOT hand off
             (BEH-BR-346).
```

```
REQUIREMENT: `cold` is part of the operation it is passed to, `cold` absent
             being `cold: false`. A call that by the table of 08 —
             Operation Legality, BEH-BR-072, would join an operation in
             flight — or resume a parked one by joining it (BEH-BR-074) —
             MUST join only when both carry the same `cold`; with a
             different `cold` it MUST fail with
             `Conflict { id, pending, reason: "cold-mismatch" }`, `pending`
             naming the operation in flight, as a `Conflict` cell does (no
             step 4b submission, BEH-BR-072), and the operation in flight
             MUST be unaffected; `inspect(ref).pending.cold` shows the
             operation's `cold` (13 — Observability and Diagnostics,
             BEH-BR-118) (CCR-BR-039, CCR-BR-040).
```

```
REQUIREMENT: Apart from the join and supersede outcomes above and in
             BEH-BR-351, `cold` MUST NOT change any other behaviour of
             `replace`, `restart`, `reconfigure` or `reconcile`, nor the
             diff a reconcile computes; a `ReconcilePlan` carries the
             `cold` it was computed with and `expect` compares it (32 —
             Generic Gate and Plan, BEH-BR-318, BEH-BR-319). It MUST be
             accepted on a definition without `handoff`, where it skips
             nothing and causes no `handoff` record. A call that passes
             `cold: true` MUST carry `cold: true` on its `OperationRequest`
             (25 — Operation Gate, BEH-BR-219) and on its `requested`,
             terminal and `rejected` records (23 — Audit Sink and Record,
             BEH-BR-195), and a `reconcile` that passes it MUST carry it the
             same way on those of every `replace` and `reconfigure` it
             issues; no other request or record carries
             `cold`, except the `handoff` record of a skip it causes
             (BEH-BR-350) (CCR-BR-038, CCR-BR-039).
```

The case for this is the one the review of gap G44 described: a plugin
reconfigured with a new upstream address, or restarted by an operator to
pick up a rotated certificate, loses its open sessions although nothing
about its code or its state format changed. The same machinery that carries
state across a `replace` carries it across these stops, with the same bound,
the same record and the same cold start when it fails.

**Settled here.** (1) Opt-in per definition, and per call through `cold`,
which `replace` and `reconcile` take too (CCR-BR-037), so that a development
reload (`bridger dev --cold`) can skip a handoff the definitions declare
without changing the definition, and therefore without changing its digest.
`restart` is also the way to *clear* state — a development adapter restarts
a plugin because its external world changed (BEH-BR-058) — so handing off by
default would turn a reset into a no-op. A `restart` that joins a
`reconfigure` in flight goes the way of that one, as any join does; whoever
needs an empty plugin says `cold: true`, which then is a `Conflict` and no
silent surprise. (2) A volatile-only `reconfigure`
needs no handoff: its activation keeps running and its state with it. (3) The
handoff stays in memory and in one process; it is not persistence, and a
crash still loses the state (BEH-BR-352). This closes gap G44.

---

## Acceptance checks

These checks extend BEH-BR-184 (21 — Testing Host); their scenarios are
allocated in [traceability.md](../traceability.md) §5. Each will be a tagged
scenario; none has been run as one.

| Scenario | Check | Behaviours |
| --- | --- | --- |
| REQ-BR-087 | A replace of an active plugin with handoff on both sides — or a `restart` or restarting `reconfigure` under `alsoOn` — exports after the drain and before scope close, as the stop's final step, under the old activation's principal; upgrades through `upgrades` and imports before publication under the new activation's principal, each step with `Actor.unattributed` and an empty annotation bag whatever the caller carries; and writes one `handoff` record before `system-start`; no other operation or state hands off; a lazy registration hands off only from its loaded definition, and a loaded definition with an invalid `handoff` fails phase "load"; keys are never provided twice; the held value appears in no record, event, log, snapshot or error | BEH-BR-345, BEH-BR-346, BEH-BR-347, BEH-BR-348, BEH-BR-349 |
| REQ-BR-088 | Export failure, unaccepted version, upgrade or decode failure each give a cold start with the matching loss record and event; import failure fails the activation with no retry; new-build failure, `waiting`, removal and shutdown abandon the handoff with a record, except that a definition that the same call brings back before another activation is published gets the state; a `restart` or `reconfigure` that supersedes the new build, unless it passes `cold: true` (REQ-BR-103), discards it without importing and the next build imports the value, with one record caused by the original call; an operator call arriving during the import waits and is decided against the published or failed plugin; a sub-scope close or `unmount` meeting the import steps waits for them and then removes the child, and a take-over waits only for the owning operation's stop step and its export, so the held value is abandoned with a record; a cascade-ended parked replace, and a replace into `dormant`, export nothing and write no record | BEH-BR-347, BEH-BR-349, BEH-BR-350, BEH-BR-351, BEH-BR-352 |
| REQ-BR-103 | With `alsoOn`, an active plugin's `restart` and restarting `reconfigure` export after the drain and import into the new activation (built with the new configuration) with one `handoff` record caused by that call; `cold: true` hands nothing off and, where the handoff would otherwise run, writes one `handoff` record with `cold: true` and no `error`; an unlisted operation, a non-active plugin, its dependents and a volatile-only `reconfigure` hand nothing off and write no record; a `replace` with `cold: true`, and a `reconcile` with `cold: true` in each `replace` and restarting `reconfigure` it issues, hand nothing off and write the `cold: true` skip record where a handoff would otherwise run; `cold: true` is on the gate request and the `requested`, terminal and `rejected` records of each such call; a call joining one with a different `cold` fails `Conflict` with `reason` "cold-mismatch", and `inspect(...).pending.cold` shows the `cold` of the operation in flight; a `cold: true` call superseding an attempted handoff drops it (no export, or the held value dropped) with the skip record caused by that call, and a skip emits no host event; a plan carries `cold` and `expect` fails `PlanStale` on a different `cold`; loss paths as for replace | BEH-BR-346, BEH-BR-350, BEH-BR-351, BEH-BR-353 |

---

_Previous: [33 — Realm Families](./33-realm-families.md)_ · _Next: [Invariants](../invariants.md)_
