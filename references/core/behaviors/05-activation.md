# 05 — Activation

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-BEH-05                                               |
> | Revision       | 0.50                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.50 (2027-01-02): `afterPublish`, `superseded` and `whenSuperseded` are implemented. BEH-BR-037: what is queued is work of the plugin, as that of `start` is. BEH-BR-039: `superseded` is true once the build is certain to be discarded, and stays so (CCR-BR-221)<br>0.49 (2027-01-01): BEH-BR-036: work that may outlive its cause gets the current span by its ids (CCR-BR-210)<br>0.48 (2027-01-01): BEH-BR-034: builds that wait for a listener which installs a plugin (CCR-BR-209)<br>0.47 (2027-01-01): BEH-BR-040: a handle stands for its installation (CCR-BR-196)<br>0.46 (2027-01-01): Source: `Fit.ts` (CCR-BR-195)<br>0.45 (2027-01-01): BEH-BR-040: a wait ends when the host begins to close (CCR-BR-193)<br>0.44 (2026-12-31): Source: `Wanted.ts` (CCR-BR-187)<br>0.43 (2026-12-31): BEH-BR-040: `requireActive` is not refused for a plugin that nobody asked for (CCR-BR-176)<br>0.42 (2026-12-31): Source: `Settling.ts` (CCR-BR-174)<br>0.41 (2026-12-31): BEH-BR-040: `NotActive` says why the call waited no longer (CCR-BR-170)<br>0.40 (2026-12-30): BEH-BR-040: `dependents` counts those that a replacement left without a service (CCR-BR-169)<br>0.39 (2026-12-30): BEH-BR-040: `requireActive` waits for what comes back after the plugin; BEH-BR-039: "revoke" ends a build (CCR-BR-162)<br>0.38 (2026-12-30): BEH-BR-040: `awaitIdle` is of one realm, and waits for named plugins in place of `awaitSettled` (CCR-BR-161)<br>0.37 (2026-12-30): BEH-BR-039: a shutdown interrupts a build; BEH-BR-040: `timedOut` (CCR-BR-159)<br>0.36 (2026-12-30): BEH-BR-040: `requireActive` with `dependents` (CCR-BR-158)<br>0.35 (2026-12-30): BEH-BR-040: `SettleTimeout` in place of `IdleTimeout`, and `awaitIdle` of a realm (CCR-BR-157)<br>0.34 (2026-12-30): BEH-BR-034: one realm does not take every build slot (CCR-BR-156)<br>0.33 (2026-12-29): BEH-BR-040: `requireActive` (CCR-BR-128)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-beh-05) |

---

This file specifies how a registered plugin becomes `active`: when it is ready,
in what order ready plugins build and how many at once, how its providers are
captured, how its `build` Layer is run in a fresh scope with a fresh memo map,
how its services are published as one unit, how a key mismatch and a stale
build are handled, the build timeout, and what "idle" means. It converts the
SPEC.md sections "Install and activation flow" and "Concurrency and
scheduling", the activation paragraph and the `KeyMismatch` rule of "Plugin
definition", and rules 2, 3 and 5 of "State and lifecycle". This file owns
BEH-BR-033–040 and uses all eight.

Source: `packages/core/src/Lifecycle.ts`, `packages/core/src/Builds.ts` (when a build
begins, and what becomes of it),
`packages/core/src/Resolver.ts`, `packages/core/src/Fit.ts` (whether a provider will do), `packages/core/src/Places.ts` (the limit on
builds) and `packages/core/src/CodeContext.ts` (what a plugin's code sees of whoever
started it, BEH-BR-036). A build becomes stale by an operation, the
stop of a provider or the close of the host (BEH-BR-039). `awaitIdle` with `plugins` and `requireActive` are in
`packages/core/src/Host.ts`, `packages/core/src/Wanted.ts` says whom they wait for and who falls short, and `packages/core/src/Settling.ts` waits for them until nothing changes by itself any more. `afterPublish` is in `packages/core/src/PluginRuntime.ts`, and whether a build is
superseded is for `isSuperseded` of `packages/core/src/Ending.ts` to say.

An activation that starts because a provider appeared is a system transition,
not an operator call; it is audited as `system-start` with `Actor.system`, as
specified in [22 — Attributable Operations](../behaviors/22-attributable-operations.md)
and [23 — Audit Sink and Record](../behaviors/23-audit-sink-and-record.md).
Activations caused by an operator call belong to that call's records.

The example from SPEC.md is used throughout: `audit` requires `Logger`,
`logger` provides it.

```mermaid
sequenceDiagram
    participant App as Application
    participant Host as Bridger Host
    participant Resolver as Dependency resolver
    participant Scope as Effect Scope
    participant Logger as Logger plugin
    participant Audit as Audit plugin

    App->>Host: install(audit)
    Host->>Resolver: resolve Audit.requires
    Resolver-->>Host: Logger missing
    Host-->>App: Audit = waiting
    App->>Host: install(logger)
    Host->>Scope: open Logger activation scope
    Scope->>Logger: run build
    Logger-->>Host: Context(Logger)
    Host->>Resolver: publish Logger, reevaluate waiters
    Resolver-->>Host: Audit requirements available
    Host->>Scope: open Audit activation scope
    Scope->>Audit: run build with Logger
    Audit-->>Host: Context(Audit)
    Host-->>App: awaitIdle → both active
```

## BEH-BR-033: Requirements gate activation

> **Invariant:** [INV-BR-003](../invariants.md#inv-br-003-publication-is-atomic)
> **See:** [ADR-BR-005](../decisions/005-failure-is-sticky.md)
> **Satisfies:** [URS-BR-001](../urs.md#urs-br-001-install-plugins-at-runtime-without-ordering-providers)

```
REQUIREMENT: A plugin MUST NOT begin its build before every key in its
             `requires` has an `active` provider, or a base service, in its
             resolution scope.
```

```
REQUIREMENT: A `waiting` plugin whose last missing requirement becomes
             available MUST move to `starting` by itself, in the same
             revision, unless shutdown has begun (12 — Shutdown and
             Hosting, BEH-BR-105). This is a normal start; it MUST NOT be
             treated or reported as a retry.
```

```
REQUIREMENT: Keys in `optional` MUST NOT gate activation
             (15 — Optional and Reactive Dependencies).
```

```
REQUIREMENT: When a `RefusalList` is wired, every move of a plugin into
             `starting` — the move above included — MUST first consult it
             for a definition that declares a digest. A refused plugin MUST
             NOT enter `starting`, MUST NOT take a build slot and MUST NOT
             have its code loaded or built; it MUST move to `disabled` with
             reason "refused-digest" in the same revision (28 — Plugin
             Principal and Mandatory Policy, BEH-BR-267).
```

A provider that is `starting` does not count: its services are not published
until its build succeeds (BEH-BR-037), and a dependent that built against it
earlier would capture nothing. This is what lets an application install
plugins in any order — the host, not the caller, orders provider before
dependent.

A dependent that lost its provider waits and starts again by itself when the
provider returns, because nothing went wrong with the dependent — unless its
digest has been refused meanwhile, in which case it is held in `disabled`
rather than started (CCR-BR-026). A plugin that
*failed* does not: failure is sticky
([INV-BR-007](../invariants.md#inv-br-007-failure-is-sticky)).

## BEH-BR-034: Ready plugins build in FIFO order, at most `concurrency` at once

> **See:** [ADR-BR-012](../decisions/012-intent-and-linearization.md)
> **Satisfies:** [URS-BR-001](../urs.md#urs-br-001-install-plugins-at-runtime-without-ordering-providers), [URS-BR-010](../urs.md#urs-br-010-detect-a-plugin-that-waits-forever)

```
REQUIREMENT: A plugin MUST be ready to build when it is `starting`, its
             requirements are available (BEH-BR-033), and no operation is
             pending on it. Ready plugins MUST begin their builds in FIFO
             order of becoming ready. Once shutdown has begun a build MUST NOT
             begin, and a queued build is cancelled, its plugin unregistered
             without a stop step (12 — Shutdown and Hosting, BEH-BR-105).
```

```
REQUIREMENT: Plugins that become ready in the same revision MUST be ordered
             by the order in which they were registered.
```

```
REQUIREMENT: At most `BridgerOptions.concurrency` builds (default 4) MUST run
             at once. "unbounded" MUST impose no limit. A plugin that is not
             ready MUST NOT occupy a build slot. A build that awaits a
             child (14 — Children and Groups, BEH-BR-124) MUST NOT occupy
             its slot while it waits.
```

```
REQUIREMENT: For a lazy registration whose code is not yet loaded, the build
             step MUST begin with its `load`, within the same slot and under
             the same `buildTimeout` (27 — Manifest and Lazy Activation,
             BEH-BR-246).
```

```
REQUIREMENT: `concurrency` MUST bound builds only. A stop MUST NOT take a
             slot and MUST NOT wait for one: stops of independent subtrees
             MUST run concurrently without limit (06 — Removal, BEH-BR-043;
             08 — Operation Legality, BEH-BR-078).
```

```
REQUIREMENT: A build MUST begin only once it holds a slot. A stop of a
             `starting` plugin whose build has not begun MUST cancel that
             build without waiting for a slot; the cancellation MUST NOT be
             recorded as a failure.
```

FIFO order and finite per-step timeouts mean no plugin starves another
indefinitely, and a plugin whose requirement never appears stays `waiting`
without consuming a slot. Stops follow their own ordering, reverse dependency
order with independent subtrees concurrent ([06 — Removal](./06-removal.md)),
and take no slot.

**Settled here.** A stop never waits for a build slot (CCR-BR-008). A stop
frees resources and lets a waiting cascade, call or shutdown proceed; making
it queue behind builds — which may wait on providers that are themselves
stopping — would add a wait that no drain limit bounds, and a stop limit of
its own would add a second queue whose order would need its own rules.
`concurrency` exists to bound the load of building, so it bounds builds.

**Settled here.** SPEC.md orders ready plugins "in FIFO order of becoming
ready" without a tie-break. Several plugins can become ready in one revision
(a provider is published and three dependents' last requirement appears at
once). Registration order breaks the tie, so the build order — and therefore
the order of events and audit records — is the same on every run with the same
inputs.

```
REQUIREMENT: When the host has more than one realm and `concurrency` is more than
             one, a realm whose plugins hold a slot MUST NOT take the last free one.
             A plugin that is passed over for this keeps its place in the queue, and
             FIFO order holds among those that may begin (CCR-BR-156).
```

**Settled here (CCR-BR-209).** A build that waits for a listener which installs another plugin, and that waits for it in turn, keeps its slot. Once such
builds hold every slot they stand still until `buildTimeout` fails them. That ends each build, and not a chain in which every build asks for the next.

Builds that hang in one realm so leave room for those of the others. It costs a realm that is alone at work one slot.

## BEH-BR-035: Provider identities are captured per activation

> **Invariant:** [INV-BR-005](../invariants.md#inv-br-005-dependents-stop-before-their-providers)
> **Satisfies:** [URS-BR-005](../urs.md#urs-br-005-never-lose-a-provider-in-the-middle-of-a-call)

```
REQUIREMENT: When a build begins, the host MUST capture, for each required
             key, the provider identity and service then active in the
             plugin's resolution scope, with any applicable interception
             applied (17 — Realms and Interception).
```

```
REQUIREMENT: The captured services MUST remain the activation's dependency
             view until the activation is stopped. A later change of
             provider MUST reach the plugin only through a stop and a new
             activation.
```

```
REQUIREMENT: When a `starting` plugin's build would begin and a key in its
             `requires` no longer has an `active` provider in its
             resolution scope — the provider began to stop, or an operation
             on the provider was linearized, after the plugin became
             `starting` — the build MUST NOT begin, the plugin MUST return to
             `waiting` in that revision, and no failure MUST be recorded. It
             starts again by itself when the requirement returns
             (BEH-BR-033).
```

This is Cordis's "committed view" rule. A dependent never sees its provider
change underneath it: a provider cannot be removed or replaced without first
stopping its dependents ([06 — Removal](./06-removal.md)), so the captured
view is never stale while the activation is alive.

**Settled here.** A plugin becomes `starting` when its requirements are
available, but captures its providers only when its build begins, and the two
moments can be apart: the build may wait for a slot, and an operation on a
provider hides the provider when it is linearized, before the provider's stop
reaches a dependent that has captured nothing yet. A requirement that is gone
at capture is not a failure of the plugin: nothing it did went wrong, and a
sticky failure there would make the settled state depend on scheduling, which
BEH-BR-160 rules out. The host-core prototype first recorded such a plugin as
`failed`, and its confluence property test, with racing operations, found the
difference (URS gap G25, CCR-BR-010).

## BEH-BR-036: Each activation builds its Layer with a fresh memo map in a forked scope

> **Invariant:** [INV-BR-014](../invariants.md#inv-br-014-every-activation-gets-a-fresh-scope-and-memo-map)
> **See:** [ADR-BR-002](../decisions/002-plugin-build-is-a-layer.md)

```ts
// illustrative — not type-checked
const activationScope = yield* Scope.fork(hostScope, "sequential")
const memoMap = yield* Layer.makeMemoMap
const context = yield* Layer.buildWithMemoMap(build, memoMap, activationScope).pipe(
  Effect.provide(Context.mergeAll(captured, pluginRuntime, pluginConfig))
)
```

```
REQUIREMENT: Every activation MUST run `build` with
             `Layer.buildWithMemoMap(build, memoMap, activationScope)`, where
             `memoMap` is created by `Layer.makeMemoMap` for that activation
             alone, and `activationScope` is
             `Scope.fork(hostScope, "sequential")` for that activation alone.
```

```
REQUIREMENT: The layer's input MUST be exactly the captured provider
             services, this activation's `Plugin.Runtime` and this
             activation's `Plugin.Config`.
```

```
REQUIREMENT: The build, the finalizers it registers, the fibers it forks
             (`Plugin.Runtime.background`, health checks, `whenAvailable`
             runs), and the listeners and hooks the plugin registers MUST
             run in a closed context. Of the fiber context of the call that
             started them, only References survive (Effect's own, such as
             `Clock`, which are those that the entry point `effect` exports,
             and the host's, such as `CurrentActor` and
             `HeldPlugins`), and the current span, below which the plugin's
             own belong (13, BEH-BR-116; CCR-BR-055), which work that may
             outlive its cause gets by its ids alone (CCR-BR-210); no other service
             does. A service of the install
             caller's or emitter's environment, host ports included, is
             therefore not reachable by `Effect.service`, by a cast or in a
             finalizer. A build that needs a service the plugin did not
             declare fails the activation with code "UndeclaredAccess", naming
             the plugin and the service id. The plugin's declared and optional
             requirements, its `Plugin.Runtime` and its `Plugin.Config`
             are the only services present.
```

```
REQUIREMENT: A lookup that can do without the service, such as
             `Effect.serviceOption`, MUST NOT hide a slip in the declaration.
             Of a service that the definition lists in `optional`, it MUST
             fail the activation with code "UndeclaredAccess" and a message
             that names `Plugin.Optional`, whether the service is there or
             not. Of any other service that the plugin does not declare or
             provide, and that the host has for its realm, be its provider
             active or not, it finds nothing, and the host MUST log one
             warning for the build that names the services (CCR-BR-120).
```

```
REQUIREMENT: What other modules of Effect keep in a Reference, such as the
             `Fetch` of `effect/http` and the `WebCrypto` of
             `effect/crypto`, MUST NOT survive: it is an ability, and a
             plugin that needs one requires it. Neither does the metadata of
             the caller's current attempt of a schedule or a plan, which
             says nothing about the plugin (CCR-BR-065).
```

```
REQUIREMENT: Resources the layer acquires MUST be released when the
             activation scope closes, in last-in-first-out order. The host
             MUST close every activation scope itself, in dependency order,
             before the host scope closes (12 — Shutdown and Hosting).
```

```
REQUIREMENT: Within one activation, layer memoization MUST apply as usual:
             two sub-layers that share a layer MUST build it once.
```

Layer memoization is by reference. Sharing one memo map across activations
would make a restart find the previous activation's build in the map and reuse
it — a build whose scope has already closed, whose resources are released. A
fresh map per activation is what makes `restart` actually rebuild. Inside an
activation, memoization is wanted: a plugin composing sub-layers should not
open its database pool twice.

The forked, sequential scope gives each activation its own finalizer stack, so
one plugin's cleanup is independent of another's, and closing it runs the
plugin's finalizers in reverse acquisition order. Bridger needs no resource
abstraction beside Effect's `Scope` and `Layer`. The configuration supplied as
`Plugin.Config` is read and decoded afresh for this activation before the
build runs ([11 — Configuration](./11-configuration.md)).

## BEH-BR-037: Publication is atomic, and a failed activation publishes nothing

> **Invariant:** [INV-BR-003](../invariants.md#inv-br-003-publication-is-atomic)
> **See:** [ADR-BR-005](../decisions/005-failure-is-sticky.md)
> **Satisfies:** [URS-BR-004](../urs.md#urs-br-004-know-why-a-plugin-is-not-running)
> **Risk:** [RSK-BR-016](../gxp/03-risk-assessment.md#rsk-br-016)

```
REQUIREMENT: The services a plugin provides MUST become visible together,
             in the same revision in which the plugin becomes `active`, and
             only after its build has succeeded.
```

```
REQUIREMENT: A build whose output lacks a service declared in `provides`
             MUST fail the activation with phase "activation" and code
             "NotProvided". Partial results MUST NEVER be published.
```

```
REQUIREMENT: A build whose output holds a service that `provides` does not
             list, and that is not one of the activation's own inputs, MUST
             be logged at warning level, naming the plugin and the services.
             It is not a failure.
```

```
REQUIREMENT: When an activation fails, the host MUST close the activation
             scope, publish nothing, and record the plugin `failed` with:
             phase "build" when the `build` Layer failed, died or exceeded
             `buildTimeout`; phase "activation" when a host step around the
             build failed — configuration could not be obtained or decoded
             (`ConfigInvalid`), a key mismatched (`KeyMismatch`), an
             interception threw or is for another version than its provider
             has (`InterceptionFailed`; 17, BEH-BR-152), or a
             provided service was missing — or when a runtime failure was
             signalled while the plugin was `starting`, by `reportFailure`
             or a `background` fiber (10 — Runtime Failure and Health,
             BEH-BR-091). Children the build mounted MUST be removed before
             that scope begins to close, as the parent's stop, on a path
             with no caller (14 — Children and Groups, BEH-BR-121,
             BEH-BR-125; CCR-BR-041).
```

```
REQUIREMENT: When closing the scope of a failed activation itself fails,
             the plugin MUST be recorded `failed` with phase "cleanup", and
             its message MUST name both the activation failure and the
             cleanup failure.
```

```
REQUIREMENT: A failed plugin MUST then wait for an explicit operation. The
             host MUST NOT retry it (04 — States and Snapshots).
```

```
REQUIREMENT: Publication is atomic; emission is not. An event emitted or an
             external call made during `build` MUST NOT be withheld, and
             nothing in the host MUST claim it was discarded with a stale or
             failed build. A build that needs its emissions to follow
             publication MUST use `Plugin.Runtime.afterPublish(effect)`: the
             effect is queued during the build and the host MUST run the queue
             in order, once, after the revision that published the activation
             and outside the host's lock, bounded each by `buildTimeout`. A
             queued effect MUST NOT run for an activation that fails, goes
             stale (BEH-BR-039) or has ended; one that fails, or whose lease is
             taken back, is logged at warning level and neither undoes the
             publication nor stops the rest. Called once the activation is
             published, it runs at once, beside what is still queued.
             Nobody waits for any of them: they are work of the plugin as that
             of `start` is (10, BEH-BR-090), so `inspect` lists it, a lazy
             plugin does not go dormant meanwhile, and the stop of the plugin
             interrupts it before anything closes (CCR-BR-221).
             The cross-process analogue is the transactional outbox of the
             event-store companion.
```

All-or-nothing publication is what lets a dependent rely on its whole set of
requirements: no dependent can start against half of a provider, and no
consumer can lease one service of a plugin whose other service failed to
build. The two activation phases separate "the plugin's own code failed" from
"the host could not set the plugin up", which point an operator at different
fixes.

**Settled here.** SPEC.md says an omitted provided service "is an activation
error" without a phase; it is phase "activation", since the build itself
succeeded. SPEC.md does not say what happens when the cleanup of a failed
activation also fails. The plugin is recorded with phase "cleanup": a leak is
the more severe fact, and only phase "cleanup" withholds `retry` until the
leak is acknowledged ([08 — Operation Legality](./08-operation-legality.md));
reporting phase "build" would let a retry run over a leaked resource.

**Settled here (CCR-BR-047).** A key forgotten in `provides` compiles, since a
`Layer` may yield more than is asked of it, and the only sign was a dependent
that waits for ever. The warning names the key. It is not an error because a
build may expose a service of its own on purpose.

**Settled here (CCR-BR-046).** Effect closes the scope of a layer that fails
inside the build itself, before the host sees the failure. A finalizer that
fails there is a failed cleanup as well: phase "cleanup", both messages. When
a build that exceeded `buildTimeout` does not end within the plugin's
`closeTimeout` after its interruption, the host stops waiting for it and
records phase "cleanup", so that a stuck finalizer cannot hold a build slot.

## BEH-BR-038: Same ServiceId, different key object: the activation fails with KeyMismatch

> **Invariant:** [INV-BR-015](../invariants.md#inv-br-015-key-identity-is-checked-by-identifier-and-by-object)
> **See:** [ADR-BR-011](../decisions/011-serviceid-is-key-identity.md), [ADR-BR-040](../decisions/040-versioned-contracts-in-core.md)
> **Risk:** [RSK-BR-010](../gxp/03-risk-assessment.md#rsk-br-010)

```
REQUIREMENT: Except between two contract references (26 — Versioned
             Contracts, BEH-BR-229), when a key in a plugin's `requires`
             and the key under which that `ServiceId` is supplied are
             different objects, the activation MUST fail
             before `build` runs, with phase "activation" and code
             "KeyMismatch", the message naming the `ServiceId`. The
             supplying key is the one in the provider plugin's `provides`
             or, for a service of the base, the one in the `provides` of
             `Bridger.base` (02 — Host Construction, BEH-BR-011).
```

```
REQUIREMENT: The same MUST hold for the key of an interception that applies
             to the activation (17 — Realms and Interception, BEH-BR-152):
             it is compared with the supplying key as well.
```

```
REQUIREMENT: The host MUST NOT compare shapes, coerce, or otherwise guess
             that two key objects with one identifier agree.
```

Two key objects with one identifier typically mean two bundled copies of one
package, which may be two versions of it. Wiring them together would succeed
at runtime and misbehave at the first call whose shape differs. Failing the
activation turns that into a visible state with the service named; the fix —
deduplicating the package — is the application's
([01 — Plugin Definition](./01-plugin-definition.md), BEH-BR-006).

**Settled here (CCR-BR-113).** The check covers the base because the base
declares the keys of its services. An Effect `Context` alone keeps the
identifier of a service and not the key object it was added with, so there
would be nothing to compare.

## BEH-BR-039: A stale build is never published

> **Invariant:** [INV-BR-004](../invariants.md#inv-br-004-no-stale-build-is-published)
> **Risk:** [RSK-BR-002](../gxp/03-risk-assessment.md#rsk-br-002)

```
REQUIREMENT: When the plugin's target changes while its build is running —
             an operation (remove, replace, restart, reconfigure, disable)
             is applied to it, the stop of one of its captured providers or
             of its parent can no longer be undone (08 — Operation Legality,
             BEH-BR-079) — the host MUST let the build settle,
             MUST NOT interrupt it for that reason, and MUST NOT publish its
             result. For a build that receives handed-off state, "while its
             build is running" ends when the host begins the handoff steps:
             staleness is decided before them, and a change during them,
             other than shutdown, applies after the build step has ended
             (34 — State Handoff, BEH-BR-349). Shutdown interrupts it (12, BEH-BR-105; CCR-BR-159).
```

```
REQUIREMENT: A build that succeeds while the stop of one of its captured
             providers, or of its parent, can still be undone is not stale:
             the plugin MUST become `active` and MUST, in the same revision,
             begin the stop that its provider's stop asks for (08,
             BEH-BR-079) — parked when that one is parked (08, BEH-BR-074).
             It then comes back with its provider, without another build, or
             closes with it. A build that fails then MUST be discarded like
             a stale one.
```

```
REQUIREMENT: Once the stale build has settled, the host MUST close its
             scope through `stopping` and then proceed toward the latest
             target.
```

```
REQUIREMENT: A stale build's outcome, success or failure, MUST be
             discarded whatever changed the target, and the operation, cascade
             or shutdown that changed it MUST proceed; under shutdown the
             plugin MUST end "gone" (12 — Shutdown and Hosting, BEH-BR-105).
             A stale build that failed MUST NOT make the plugin `failed`: the
             plugin goes to `waiting` or to the operator's destination, and
             the failure MUST be reported by a `build-finished` event with
             outcome "failure" and `stale: true`. The event MUST carry
             `discardedFailures`, the registration's count of consecutive
             discarded failed builds, reset by any build that is not
             discarded. When that count reaches `staleFailureLimit` (host
             option, default 3) the host MUST emit a `build-flapping` event
             carrying it, again at each further discarded failure, and a
             `waiting` plugin's snapshot MUST carry `flapping` while the
             count is at or above the limit.
```

```
REQUIREMENT: When both happened while the build ran — an operator operation
             changed the target and a captured provider stops — the
             operator operation MUST decide: the stale build's outcome,
             success or failure, MUST be discarded, and the operation MUST
             proceed, subject to the cascade rules of 08 — Operation
             Legality (BEH-BR-079), so that any build it then starts does
             not capture the stopping provider. Once shutdown has begun,
             shutdown decides in the same way, whatever else changed the
             target.
```

```
REQUIREMENT: `Plugin.Runtime` MUST give a build a cooperative signal of its
             own staleness: `superseded`, an effect that is `true` once the
             build will be discarded whatever it makes, and `whenSuperseded`,
             an effect that completes then. Once true it MUST stay true. It
             MUST be false while only a stop is under way that can still be
             undone, as the build may go up with that; for a build that has
             reported itself broken and nothing else, which fails for its own
             reason; while the build takes over the state of the run before
             (34, BEH-BR-349), unless the host closes; and for good once the
             activation has been published (CCR-BR-221).
             The host MUST NOT interrupt the build because of it; a build
             MAY poll or await the signal and fail fast, and any failure of a
             stale build is discarded under the rule above.
             The log MUST tell of such a failure at information level, as of
             a build that the close of the host interrupts.
```

A build captured its providers at its start (BEH-BR-035); if one of them is
certain to leave, a successful result is built on a service that is about to
close. Publishing it would let consumers lease a plugin whose dependency is gone —
the stale-publication hazard RSK-BR-002 names. While the provider's stop can
still be undone the result is worth keeping: the plugin comes up hidden, since
it stops in the revision in which it becomes `active`, so nobody can lease it. Letting the step settle rather
than interrupting it keeps the scope's finalizers in a known state; the build
is bounded by `buildTimeout` regardless (BEH-BR-040). A provider that stops
waits for this dependent's build, and for its scope to close, before
its own closes ([06 — Removal](./06-removal.md)).

**Settled here (CCR-BR-221).** `superseded` answers one question, whether the
build is certain to be discarded, and not the wider one whether it can still
publish. A build that fails fast because of it must not be blamed: a failure
counts unless the build is stale, so a signal that came for a stop which is
then undone would turn a healthy plugin into a `failed` one. For the same
reason it is no signal of the build's own `reportFailure`. A build that learns
of that here and fails would hide the reason it gave. An operation that waits
for a build makes no revision, so whoever waits for the signal is asked again
after every step that the host takes under its lock, and not only after a
revision.

**Settled here.** SPEC.md says "let that step settle, close its stale scope,
and reevaluate against the latest target" without saying what happens to a
stale build that *failed*. Whatever changed the target decides the
destination, and the old attempt's outcome is moot: a build whose captured
inputs are gone says nothing reliable about the plugin. Keeping the failure
sticky when only a provider left (the rule of CCR-BR-008) was reversed by
improvement report 01 (L1, L8): whether the plugin ended `failed` or `waiting`
would depend on whether the build's failure or the provider's stop was observed
first, the scheduling dependence BEH-BR-035 and BEH-BR-160 rule out. The hazard
RSK-BR-003 names, a failing build re-running unattended when the provider
returns, is bounded instead by `discardedFailures` on the event, so an operator
or sink can see a build that keeps failing across dependency flaps. If the
failure was real, the next activation reproduces it and fails visibly.

```
REQUIREMENT: An operation with `onDrainTimeout: "revoke"` that waits for a build of the plugin itself
             MUST interrupt that build once `drain` has passed since the call, also when it
             joins an earlier call (06, BEH-BR-045; CCR-BR-162).
```

## BEH-BR-040: Builds are bounded, and idle is defined

> **Invariant:** [INV-BR-016](../invariants.md#inv-br-016-a-re-entrant-wait-fails-fast)
> **Satisfies:** [URS-BR-010](../urs.md#urs-br-010-detect-a-plugin-that-waits-forever)
> **Risk:** [RSK-BR-011](../gxp/03-risk-assessment.md#rsk-br-011)

```ts
// illustrative — not type-checked
awaitIdle(options?: { readonly timeout?: Duration.Input }):
  Effect.Effect<HostSnapshot, SettleTimeout | WouldDeadlock | HostClosed>
```

```
REQUIREMENT: A build that runs longer than `BridgerOptions.buildTimeout`
             (default 60 seconds) MUST be interrupted, its scope closed, and
             the plugin recorded `failed` with phase "build" and a message
             stating the timeout.
```

```
REQUIREMENT: The host MUST be idle exactly when no transition is running or
             waiting to begin, and no plugin is ready to build. A transition
             step that has been requested and has not begun — a system stop
             of a cascade or an unmount included, and a step a `TestHost`
             holds until it is stepped (21 — Testing Host, BEH-BR-178) —
             MUST count as a transition. Plugins `waiting` for a missing
             provider, and `failed` or `disabled` plugins, MUST NOT prevent
             idleness. Health checks MUST NOT count as transitions.
```

```
REQUIREMENT: A parked stop of any kind — a parked operation or a parked
             system stop (08 — Operation Legality, BEH-BR-074) — MUST NOT
             count as a running transition. Parked stops (`parked` true,
             04 — States and Snapshots) MUST NOT prevent idleness.
```

```
REQUIREMENT: `awaitIdle` MUST return the snapshot of the first idle
             revision at or after the call. It MUST NOT wait for missing
             providers. With `timeout`, it MUST fail with
             `SettleTimeout { ids }` naming the plugins that still move when
             the host is not idle in time (CCR-BR-157).
```

```
REQUIREMENT: `awaitIdle` called from a fiber that carries a plugin's
             `PluginId` (09 — Leases, BEH-BR-088) in
             `@bridger/core/HeldPlugins` or `@bridger/core/CurrentTransition`
             — one that holds a lease, or runs a plugin's `build`, `load` or
             a finalizer of its activation scope — MUST
             fail at once with `WouldDeadlock` (09 — Leases, BEH-BR-088), and
             after shutdown has begun it MUST fail with `HostClosed`.
```

```
REQUIREMENT: An `awaitIdle` that waits when the host begins to close MUST end then,
             with `HostClosed`: not only once the host has closed, and not with
             `SettleTimeout` when its limit passes meanwhile (CCR-BR-193).
```

```
REQUIREMENT: `Host.awaitIdle` MUST be about the plugins of the realm that it is
             asked in, "default" for the application, and with `everyRealm`
             about those of all realms. That of a `RealmHandle` MUST be about
             its realm (CCR-BR-161).
```

```
REQUIREMENT: With `plugins`, `awaitIdle` MUST return the first snapshot in which
             none of the named plugins changes by itself
             any more: each is `active`, `failed`, `disabled` or `dormant`
             (nothing needs it, and a need would start it at once), its stop is
             parked (08, BEH-BR-074), or it is `waiting` for a service that
             nobody is about to bring. A provider that a named plugin needs,
             and that is itself still changing, MUST count; any other plugin
             MUST NOT, so unrelated churn, such as a background restart
             policy, cannot starve the call. For a group the members MUST be
             waited for as well. A name MUST stand for whatever has it at each
             moment, and a handle for its installation alone (03, BEH-BR-024;
             CCR-BR-196): one that is not installed holds nothing up, and is
             missing in the snapshot. `SettleTimeout` MUST name those that are not
             settled, and the call MUST fail with `WouldDeadlock` when one of them
             waits for the caller (09 — Leases, BEH-BR-088) (CCR-BR-161).
```

```ts
// illustrative — not type-checked
requireActive(refs: readonly PluginRef[], options?: { readonly timeout?: Duration.Input; readonly dependents?: boolean }):
  Effect.Effect<void, NotActive | WouldDeadlock | HostClosed>
```

```
REQUIREMENT: `requireActive` MUST wait as `awaitIdle` with `plugins` does, and MUST
             succeed only when every named plugin is then `active`, and of
             a group every member that nobody turned off. Otherwise it
             MUST fail with `NotActive { plugins }`, which holds each of
             the others, in the order of `refs`, as an `InactivePlugin`
             (09, BEH-BR-081) or as `{ id, realm, state: "uninstalled" }`.
             When `timeout` passes first it MUST answer in the same way by
             what is there then. It MUST start nothing, so a `dormant`
             plugin is not `active` (CCR-BR-128).
```

`awaitIdle` tells what has become of plugins and succeeds
whatever that is. A program that is about to say "I am ready" asks another
question, and one that forgets to read the answer must not go on: so
`requireActive` has its answer in the error.

`awaitIdle` is how a test or a startup sequence says "do everything that can
be done now". It reports `waiting` rather than hanging on a provider that may
never be installed, which is why plugins waiting for missing providers are
excluded. Because idleness depends on builds and drains finishing, both are
bounded by their own timeouts, so a host with a stuck build still becomes idle
— with that plugin `failed` — instead of never. A fiber holding a lease cannot
wait for idle, because idleness may require the provider it holds to drain;
nor can a build or a finalizer, because idleness requires its own step to
settle. A parked stop waits for an operator, not for time, so counting it
would make `awaitIdle` hang exactly when an operator must act; the snapshot's
`parked` flag shows it instead.

**Settled here.** SPEC.md's `awaitIdle` signature omitted `HostClosed`; it is
added, as [12 — Shutdown and Hosting](./12-shutdown-and-hosting.md) also
settles.

```
REQUIREMENT: `awaitIdle` of a `RealmHandle` MUST wait as that of the host does, but
             only for the plugins of its realm, and give the `RealmSnapshot`. A
             plugin of another realm MUST NOT hold it up (CCR-BR-157).
```

```
REQUIREMENT: With `dependents`, `requireActive` MUST also ask for the members of each
             named plugin and for every plugin that requires a service of it, directly
             or through others, except one that somebody turned off or that is
             `dormant`. `NotActive` MUST hold each plugin once (CCR-BR-158).
```

```
REQUIREMENT: `NotActive` MUST say in `waited` why the call waited no longer: "settled",
             none of the plugins changes by itself any more; "timeout", the limit
             has passed while one was still on its way; or "deadlock", one waits for
             what the caller holds (CCR-BR-159, CCR-BR-170).
```

```
REQUIREMENT: `requireActive` MUST also wait until those that need a named plugin do not change by
             themselves any more, but MUST NOT fail for one of them unless `dependents` is
             given. When the limit passes and only these still move, it MUST succeed
             (CCR-BR-162). Without `dependents` it MUST NOT wait for one of them that waits
             for the caller (09 — Leases, BEH-BR-088), and MUST NOT fail with `WouldDeadlock`
             for it: a plugin may ask in its own build for one that it needs (CCR-BR-176).
```

A `restart` stops the dependents too, and whoever had waited for the plugin alone found them still starting.

```
REQUIREMENT: A plugin whose last run got a service from a named plugin, or from one that counts
             because of it, and that lacks this service now since nobody provides it, MUST count as one
             that needs it: `requireActive` with `dependents` MUST fail for it until it runs or is gone
             (CCR-BR-169).
```

After a `replace` with a version that no longer provides a service, nothing required it of that plugin any more. So
the plugins that this had stopped for good were not among its dependents, and the check that everything was up again passed.

---

_Previous: [04 — States and Snapshots](./04-states-and-snapshots.md)_ · _Next: [06 — Removal](./06-removal.md)_
