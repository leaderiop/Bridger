# 15 — Optional and Reactive Dependencies

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-BEH-15                                               |
> | Revision       | 0.26                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.26 (2027-01-02): BEH-BR-130: a service that was kept is the defect `ServiceEnded`, in place of `InactiveAccess`, once the activation of its provider has ended (CCR-BR-221)<br>0.25 (2027-01-01): BEH-BR-130, 131: the key object goes before the version; Source: `Fit.ts` (CCR-BR-195)<br>0.24 (2026-12-30): BEH-BR-132: `whenAvailable` takes the keys (CCR-BR-161)<br>0.23 (2026-12-30): BEH-BR-134: `schedule` and `resetAfter`; BEH-BR-131: a service of another version is told of, and so are two plugins that use each other without an end (CCR-BR-159)<br>0.22 (2026-12-30): BEH-BR-134: work that can fail says what happens then (CCR-BR-158)<br>0.21 (2026-12-30): BEH-BR-131: `attempt` (CCR-BR-156)<br>0.20 (2026-12-29): BEH-BR-130: an optional service looked up in the context is refused (CCR-BR-120)<br>0.19 (2026-12-29): BEH-BR-130, 131 and 134: a service under another key object is there, fails `use` with `KeyMismatch`, and is a failure of a `whenAvailable` run (CCR-BR-113); BEH-BR-133: what follows an expired drain, `StopOptions` in place of `force` (CCR-BR-110)<br>0.18 (2026-12-29): The `RefusalList` exists (CCR-BR-107)<br>0.17 (2026-12-29): Contract ranges and `dormant` providers exist (CCR-BR-106)<br>0.16 (2026-12-29): BEH-BR-130 to 132: an optional service is reached through `Plugin.Optional`, and an undeclared one does not compile (CCR-BR-080)<br>0.15 (2026-12-28): BEH-BR-132 keys and services are records with the same names (CCR-BR-072)<br>0.14 (2026-12-28): BEH-BR-132 a run asks for no service but its scope (CCR-BR-071)<br>0.13 (2026-12-28): Source: interceptions exist; BEH-BR-130 what `useOptional` and `whenAvailable` hand out is wrapped, as `optional` hands out nothing (CCR-BR-068)<br>0.12 (2026-12-28): Source: realms exist (CCR-BR-067)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-beh-15) |

---

`requires` is all-or-nothing: a plugin that requires a service does not run
without it, and stops when it leaves. Many dependencies are softer than that
— a metrics exporter used when present, a search index that enhances but is
not needed. This file converts SPEC.md "Optional and reactive dependencies":
the `optional` definition field, `Plugin.Optional`, which is the way to such a
service, and the reactive `whenAvailable`. This file owns BEH-BR-129–136 and uses all
eight.

Source: `packages/core/src/PluginRuntime.ts`, with `packages/core/src/Lease.ts` for the
leases and for when a provider starts leaving, `packages/core/src/Fit.ts` for whether
a provider will do, and `packages/core/src/Host.ts`
for `inspect`. What binds a service to the activation of its provider is `offered` in
`packages/core/src/Wrapping.ts`.

## BEH-BR-129: Optional dependencies never gate activation

> **Invariant:** [INV-BR-019](../invariants.md#inv-br-019-optional-dependencies-never-gate-activation)
> **See:** [ADR-BR-022](../decisions/022-optional-and-reactive-dependencies.md)
> **Satisfies:** [URS-BR-012](../urs.md#urs-br-012-use-a-dependency-when-it-is-present-without-requiring-it)

```ts
// illustrative — not type-checked
// PluginDefinition field (behaviour 01)
readonly optional?: Keys   // services used if present
```

```
REQUIREMENT: Keys listed in `optional` MUST NOT gate activation, MUST NOT
             appear in `missingServiceIds`, and MUST NOT take part in
             dependency-cycle detection or start ordering.
```

```
REQUIREMENT: A provider of an optional key leaving MUST NOT stop, restart or
             otherwise change the state of the plugin that lists it as
             optional.
```

```
REQUIREMENT: A key listed in both `requires` and `optional` MUST be rejected
             at install with `InvalidDefinition`.
```

Because optional keys are invisible to ordering, two plugins may each list
the other's service as optional without forming a cycle, and either may
start first. The price is that an optional consumer has no guarantee the
service is present at any moment; that is what `OptionalService.use` and
`whenAvailable` address.

```
REQUIREMENT: For an optional contract key, a provider whose declared version
             does not satisfy the consumer's range MUST be treated as
             absent by `isThere`, `use` and `whenAvailable`, and
             MUST fail no operation
             ([26 — Versioned Contracts](./26-versioned-contracts.md),
             BEH-BR-229). An optional key MUST NOT trigger a `dormant`
             provider ([27 — Manifest and Lazy Activation](./27-manifest-and-lazy-activation.md),
             BEH-BR-245).
```

## BEH-BR-130: isThere is a point-in-time existence check

> **Invariant:** [INV-BR-019](../invariants.md#inv-br-019-optional-dependencies-never-gate-activation)
> **See:** [ADR-BR-022](../decisions/022-optional-and-reactive-dependencies.md)
> **Satisfies:** [URS-BR-012](../urs.md#urs-br-012-use-a-dependency-when-it-is-present-without-requiring-it)
> **Risk:** [RSK-BR-001](../gxp/03-risk-assessment.md#rsk-br-001)

```ts
// illustrative — not type-checked
// Plugin.Optional: <I, S>(key: Context.Key<I, S>) => Context.Key<Plugin.Optional<I>, OptionalService<S>>
// What `yield* Plugin.Optional(key)` gives in the build of a plugin that lists `key` in `optional`
interface OptionalService<S> {
  readonly key: Context.Key<unknown, S>
  readonly isThere: Effect.Effect<boolean>
  readonly use: ...                                   // BEH-BR-131
  readonly attempt: ...                               // BEH-BR-131
}
```

```
REQUIREMENT: `isThere` MUST be true when the key has an `active` provider in
             the plugin's resolution scope at the moment it is run, and false
             otherwise. It MUST NOT track later changes. The service is
             reachable only through `use`, inside its lease (report 01, R8).
             A service whose provider declares it under another key object of
             the same `ServiceId` MUST count as there (BEH-BR-131), also when a
             version does not fit either (CCR-BR-195).
```

```
REQUIREMENT: An `OptionalService` MUST NOT hand out the service outside a
             lease, so a reference to it cannot outlive its provider.
             Documentation MUST state that `isThere` is a point-in-time fact
             that can be false by the next step.
```

```
REQUIREMENT: Interceptions in scope for the consumer MUST apply to the
             service that `OptionalService.use` and `whenAvailable` give to `run`,
             as they do to required services. `isThere` gives none
             (17 — Realms and Interception, BEH-BR-151; CCR-BR-068).
```

```
REQUIREMENT: A service obtained from a provider plugin through `use`,
             `useAll`, `OptionalService.use`, `Host.use` or `Host.lease` MUST be
             bound to its provider's activation. Until that activation has
             ended, a reference kept past the call that obtained it keeps
             working; from then on its methods, including one taken from it
             earlier, and the effects and streams that it has or has given
             MUST be the defect `ServiceEnded`, naming the `ServiceId` and
             the provider (09, BEH-BR-081). A plain value that it holds stays
             readable. The binding is shallow, as grants are: a
             sub-object a member returns is not wrapped. Services of the
             base are not bound, as they have no activation (CCR-BR-221).
```

```
REQUIREMENT: The host MUST provide to a build, as `Plugin.Optional(key)`, an
             `OptionalService` for each key that the definition lists in
             `optional`, and for no other. The type of `build` MUST admit
             `Plugin.Optional(key)` for those keys only, so that a use of an
             undeclared optional service does not compile. A key listed only
             in `requires` is not declared here.
```

```
REQUIREMENT: A build that asks for `Plugin.Optional(key)` of an undeclared
             key all the same, as untyped code can, MUST fail with code
             `UndeclaredAccess` and a message that names the `ServiceId` and
             the field `optional`, as an undeclared requirement does
             (05 — Activation, BEH-BR-036; CCR-BR-080).
```

**Settled here (CCR-BR-080).** Until now an undeclared key counted as never
there: the plugin was `active`, the feature never ran, and one warning in the
log told why. The reason given was that to fail would turn a slip in the
declaration into a failure at run time of a plugin designed to work without
the service. For typed code that reason is gone, as the slip does not
compile. For untyped code the failure is the better answer: it comes at the
first build, whether the service is there or not, and names the key, where the
warning left a feature dark for good. A key in `requires` is not declared
here (CCR-BR-032): the build already has its service, held for the whole
activation, and a second way to it would lease it differently.

**Settled here (CCR-BR-221).** This text asked for a defect `InactiveAccess`,
and behaviour 09 for `ServiceEnded`, which is the one that is built: one fact
has one name. The defect comes when the activation has ended, and not as soon
as it stops. While a plugin drains its services have to work for those that
still hold a lease, and nothing tells their calls from those of somebody who
kept a reference.

**Settled here (CCR-BR-120).** `Effect.serviceOption(key)` in a build was
always `None`, also with the service there, and nothing said so. It cannot give
the service: an optional provider comes and goes, and what a build had taken
from its context would outlive it. For a key in `optional` the lookup is
therefore refused (05, BEH-BR-036). For a key the definition does not list it
is a warning and no failure: a library may ask for what it can do without, and
the answer must not depend on which other plugins are installed. So a provider
that is installed only after the build is not noticed. The host sees a lookup
because it makes the map that the context of the build reads from; a context
that the build's own code copies or makes is not watched.

## BEH-BR-131: use of an optional service leases when present

> **Invariant:** [INV-BR-006](../invariants.md#inv-br-006-a-leased-provider-does-not-close-under-its-lease)
> **See:** [ADR-BR-022](../decisions/022-optional-and-reactive-dependencies.md), [ADR-BR-015](../decisions/015-leases-one-primitive.md)
> **Satisfies:** [URS-BR-012](../urs.md#urs-br-012-use-a-dependency-when-it-is-present-without-requiring-it), [URS-BR-005](../urs.md#urs-br-005-never-lose-a-provider-in-the-middle-of-a-call)

```ts
// OptionalService<S>
readonly use: <A, E, R>(
  run: (service: S) => Effect.Effect<A, E, R>,
  options?: { readonly timeout?: Duration.Input }    // as Host.use (09, BEH-BR-087)
) => Effect.Effect<Option.Option<A>, E | KeyMismatch | LeaseRevoked | LeaseTimeout, R>
```

```
REQUIREMENT: `use(run)` MUST return `None` without running `run`
             when the service is unavailable, and otherwise MUST run `run`
             under a lease, through the same lease primitive and supervised
             child as `Host.use`, returning `Some` of its result.
             `options.timeout` MUST bound the callback as it bounds
             `Host.use`, failing with `LeaseTimeout`, and a deadline MUST
             shorten only a given timeout (09 — Leases, BEH-BR-087); without
             `options.timeout` the call MUST NOT fail with `LeaseTimeout`
             (CCR-BR-036).
```

```
REQUIREMENT: When the provider declares the service under another key object
             of the same `ServiceId` than the plugin, or than an interception
             that applies to it, `use` MUST fail with `KeyMismatch` and MUST
             NOT run `run` (01 — Plugin Definition, BEH-BR-006; CCR-BR-113).
```

```
REQUIREMENT: Whether a provider will do MUST be judged in one order, for `isThere`,
             `use`, `attempt`, `whenAvailable` and the calls of a host: first the key
             objects, that of the plugin and those of the interceptions that apply,
             and only then the versions (26, BEH-BR-229). So a `whenAvailable` run for
             a service under another key object MUST fail under its `onFailure`
             policy, and MUST NOT wait, whatever its version (CCR-BR-195).
```

A version that does not fit is as good as no service to whoever can do without it. A package that is bundled twice is a
mistake, and somebody has to be told. Where both were so, `use` failed while `isThere` was false and `whenAvailable` waited for ever.

```
REQUIREMENT: A lease taken by `OptionalService.use` MUST delay the provider's removal
             like any lease, and MUST NOT stop the optional consumer.
```

Unavailability is a normal outcome for an optional service, so it is `None`
rather than `ServiceUnavailable`. Revocation and timeout are not normal —
the service was present and was taken away mid-call — so they stay errors.
Neither is a second key object: the service is there, and `None` would hide a
package that is bundled twice behind a feature that never runs.

```
REQUIREMENT: `OptionalService.attempt(run, options)` MUST be `use`, but that it
             gives `None` where `use` fails with `LeaseRevoked` or `LeaseTimeout`,
             and dies with a `KeyMismatch`. It MUST fail only as `run` does; an error
             of `run` with one of those names is one of `run` (CCR-BR-156).
```

Nearly every method that uses an optional service wrote those lines itself, and a
method whose service declares no such errors could do nothing else.

```
REQUIREMENT: When an optional service is there in a version that the key does not
             accept, the host MUST log one warning for the activation that names both
             versions: to the plugin it looks as if nobody were there. A `use` or an
             `attempt` that calls itself again through the service, 1,000 times deep, MUST
             end with a defect that names the plugin and the service. An
             `attempt` that succeeds with an `Effect` MUST be told of (CCR-BR-159).
```

An optional edge is in no cycle that an install could refuse ([ADR-BR-022](../decisions/022-optional-and-reactive-dependencies.md)). Two plugins that
log through each other filled the memory, and no time limit of the caller could end it.

## BEH-BR-132: whenAvailable runs while all its keys are available

> **Invariant:** [INV-BR-019](../invariants.md#inv-br-019-optional-dependencies-never-gate-activation)
> **See:** [ADR-BR-022](../decisions/022-optional-and-reactive-dependencies.md)
> **Satisfies:** [URS-BR-012](../urs.md#urs-br-012-use-a-dependency-when-it-is-present-without-requiring-it)

```ts
readonly whenAvailable: <const K extends Readonly<Record<string, Context.Key<unknown, unknown>>>, A, E>(
  services: K,                                    // whenAvailable({ mailer: Mailer }, ({ mailer }) => …)
  run: (services: ServicesOf<K>) => Effect.Effect<A, E, Scope.Scope>,
  options?: { readonly name?: string; readonly onFailure?: "fail-plugin" | "restart" | "ignore" }
) => Effect.Effect<void, never, Scope.Scope>
```

```
REQUIREMENT: The type of `run` MUST NOT ask for any service but `Scope`: it
             gets the services it was registered for as its argument, each
             under the name it was given (09, BEH-BR-082; CCR-BR-072), and
             runs in a
             closed context otherwise (05, BEH-BR-036; CCR-BR-071).
```

```
REQUIREMENT: Inside a plugin's activation, `whenAvailable(services, run)`
             MUST, whenever the keys of all of them are available, take a scoped lease on them,
             open a child scope, and run `run` in it.
```

```
REQUIREMENT: When the provider of any of the keys starts leaving, the host
             MUST interrupt the run, close the child scope (running its
             finalizers) and then release the lease. When all keys are
             available again, it MUST run `run` again in a new child scope.
```

```
REQUIREMENT: The child scope and the lease MUST stay open after `run` has
             returned, until a provider starts leaving or the registration
             ends: a run that registers a listener and returns keeps it for
             as long as the keys are available. `run` MUST NOT be called
             again before that. The run counts as in progress meanwhile
             (BEH-BR-135; CCR-BR-062).
```

```
REQUIREMENT: A run, its completion and its interruption MUST NOT change the
             plugin's own state.
```

```
REQUIREMENT: A registration MUST end when the plugin's activation scope
             closes, and when the scope it was made in closes, if that is
             earlier; `inspect` then no longer lists it (CCR-BR-062).
```

```
REQUIREMENT: `whenAvailable` MUST take only keys that the definition lists in
             `optional`. Any other MUST not compile in a build, and MUST be a
             defect of the call that names its
             `ServiceId`: the plugin would use what its definition and
             `inspect` do not show (CCR-BR-080, CCR-BR-161).
```

`whenAvailable` is the reactive form (Cordis's `ctx.inject`): a plugin can
light up a feature when its dependencies arrive and dim it when they leave,
without itself going through `stopping`.

**Settled here.** A registration without `options.name` is named
`whenAvailable#n`, where `n` counts registrations in that activation from 1,
so that `inspect` never shows an anonymous entry.

## BEH-BR-133: A whenAvailable run is a dependent in removal ordering

> **Invariant:** [INV-BR-005](../invariants.md#inv-br-005-dependents-stop-before-their-providers), [INV-BR-006](../invariants.md#inv-br-006-a-leased-provider-does-not-close-under-its-lease)
> **See:** [ADR-BR-022](../decisions/022-optional-and-reactive-dependencies.md)
> **Satisfies:** [URS-BR-005](../urs.md#urs-br-005-never-lose-a-provider-in-the-middle-of-a-call)
> **Risk:** [RSK-BR-001](../gxp/03-risk-assessment.md#rsk-br-001)

```
REQUIREMENT: A registered `whenAvailable` MUST count as a dependent of each
             of its keys' providers in removal ordering: its child scope MUST
             close before the provider's scope closes.
```

```
REQUIREMENT: The run's interruption MUST begin as soon as the provider starts
             leaving, without waiting for the drain limit; the finalizers of
             its child scope MUST be awaited under the provider's drain limit,
             and on expiry like any lease (09 — Leases; 08 — Operation
             Legality, BEH-BR-074). When the provider's stop is then undone,
             the services are available again and `run` runs again
             (BEH-BR-132).
```

```
REQUIREMENT: In the provider P's stop, a `whenAvailable` run that holds a
             service of P MUST be treated as a lease on P: it is interrupted
             and its finalizers awaited as part of P's drain. P's stop MUST
             NOT wait for a transition step of the run's own plugin, and
             MUST NOT stop that plugin on account of the run (08 — Operation
             Legality, BEH-BR-078). The run's plugin MUST still be stopped,
             or removed, when it is otherwise a dependent or a child of P
             (06 — Removal, BEH-BR-043).
```

This is the guarded-withdrawal guarantee extended to the reactive form: a
`whenAvailable` run may use its services in its finalizers, because the
provider closes only after them.

**Settled here.** "Counts as a dependent" means it is closed before the
provider, not that it is a cascade: the run's plugin keeps its state
(BEH-BR-132), so P waits for the run as it waits for any lease, under its own
drain limit, and never for a build or stop of the run's plugin (CCR-BR-008).
The run alone does not make its plugin a dependent of P; a plugin that also
captured a service of P, or that is P's child, is stopped or removed for that
reason, as any dependent or child is.

## BEH-BR-134: whenAvailable failures follow the background policy

> **See:** [ADR-BR-022](../decisions/022-optional-and-reactive-dependencies.md), [ADR-BR-017](../decisions/017-runtime-failure-one-transition.md)
> **Satisfies:** [URS-BR-006](../urs.md#urs-br-006-recover-from-failure-explicitly-and-never-silently)
> **Risk:** [RSK-BR-016](../gxp/03-risk-assessment.md#rsk-br-016)

```
REQUIREMENT: A failure of `run` MUST be handled by `options.onFailure` with
             the same meanings as for `Plugin.Runtime.background`, default
             "fail-plugin" (behaviour 10).
```

```
REQUIREMENT: Under "restart", each re-run of a failed `run` MUST be preceded
             by the `RefusalList` consultation that precedes a `background`
             restart, and a refusal MUST leave the run stopped and stop the
             plugin into `disabled` with reason "refused-digest", as a
             refused background restart does (28 — Plugin Principal and
             Mandatory Policy, BEH-BR-267; 10, BEH-BR-090).
```

```
REQUIREMENT: An interruption of `run` caused by a provider leaving — the
             revocation at the drain limit of the run's lease on one of its
             keys included — or by the activation scope closing, MUST NOT
             be treated as a failure: the run exists only while its keys are
             available, and it is re-run when they return. The revocation
             of a scoped `lease(keys)` the run took on any other provider
             MUST be treated as for a `background` fiber, under the run's
             policy (10 — Runtime Failure and Health, BEH-BR-090;
             CCR-BR-041).
```

```
REQUIREMENT: An interception `wrap` that throws or dies when a run's
             services are captured MUST fail that run before `run` starts,
             with the lease released and the child scope closed, and the
             failure MUST be handled by `options.onFailure` like a failure
             of `run` (17 — Realms and Interception, BEH-BR-152). A
             `KeyMismatch` of one of the services MUST be handled in the same
             way (CCR-BR-113).
```

```
REQUIREMENT: After a failure under "ignore", `run` MUST NOT be called again
             before a provider has left and all keys are available again. A
             finalizer of the child scope that fails when the host ends a
             run MUST be logged as an error and MUST NOT change the plugin's
             state; when it is the plugin's own stop that ends the run, it
             MUST be a cleanup failure of that stop, as for `background`
             (10, BEH-BR-090; CCR-BR-062).
```

**Settled here.** `whenAvailable` takes `schedule` and `resetAfter` as
`background` does (CCR-BR-159). Under
"restart", a failed run is re-run (while its keys remain available) under the
same bounded, spaced default schedule that `background` uses when none is
given, and an exhausted schedule is handled as "fail-plugin". An immediate,
unbounded re-run would turn a deterministic failure into a busy loop.

```
REQUIREMENT: The type of `whenAvailable` MUST ask for `onFailure` when `run` can fail, as
             that of `Plugin.Runtime.start` does (CCR-BR-158).
```

## BEH-BR-135: Inspection shows optional and reactive use

> **See:** [ADR-BR-022](../decisions/022-optional-and-reactive-dependencies.md)
> **Satisfies:** [URS-BR-004](../urs.md#urs-br-004-know-why-a-plugin-is-not-running)

```
REQUIREMENT: `inspect` MUST list a plugin's `optional` keys by `ServiceId`,
             and each `whenAvailable` registration by name, keys and whether
             a run is in progress.
```

```
REQUIREMENT: The snapshot MUST NOT report an optional key as missing, and
             MUST NOT change the plugin's state when a `whenAvailable` run
             starts or stops.
```

Since optional and reactive dependencies are deliberately absent from
`missingServiceIds`, `inspect` is where an operator answers "why is this
feature not lit up": the registration is there, `running: false`, and its
keys say which provider is absent.

## BEH-BR-136: Re-entrancy and context apply inside optional and reactive use

> **Invariant:** [INV-BR-016](../invariants.md#inv-br-016-a-re-entrant-wait-fails-fast)
> **See:** [ADR-BR-016](../decisions/016-reentrancy-detection.md)
> **Satisfies:** [URS-BR-010](../urs.md#urs-br-010-detect-a-plugin-that-waits-forever)
> **Risk:** [RSK-BR-011](../gxp/03-risk-assessment.md#rsk-br-011)

```
REQUIREMENT: Fibers running a callback of `use` or a `whenAvailable` run
             MUST carry the leased providers' `PluginId`s in `@bridger/core/HeldPlugins`, so that the `WouldDeadlock` rules
             of behaviour 09 apply to them. A `whenAvailable` run is forked
             into the activation scope, so it MUST carry only the leases it
             holds in `HeldPlugins` — a scoped `lease(keys)` admitted to the
             forking fiber before the fork included, which it inherits
             (09, BEH-BR-083; CCR-BR-041) — and no plugin in
             `@bridger/core/CurrentTransition`, not
             the plugin whose build registered it (09 — Leases,
             BEH-BR-088).
```

```
REQUIREMENT: A `whenAvailable` run MUST carry the log annotations `plugin`
             and `realm` and run inside the span of its plugin's activation.
```

A `whenAvailable` run that tries to remove the provider it is running
against would otherwise wait for its own child scope to close — the same
self-wait that `WouldDeadlock` exists to turn into an error.

---

_Previous: [14 — Children and Groups](./14-children-and-groups.md)_ · _Next: [16 — Event Bus](./16-event-bus.md)_
