# 19 — Contribution Registry

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-BEH-19                                               |
> | Revision       | 0.18                                                          |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.18 (2026-12-29): The `AccessPolicy` exists (CCR-BR-107)<br>0.17 (2026-12-29): `acquire`; contract registries and `Broker` exist; a stream is held until it has ended (CCR-BR-105)<br>0.16 (2026-12-29): The registry exists, without contracts, `Broker` and policy; `owner` is a `PluginId`; what ends with its scope; errors name a contribution by `id` (CCR-BR-103)<br>0.15 (2026-12-28): The event bus does not use registries, so `Options.report` is gone (CCR-BR-061)<br>0.14 (2026-12-27): `Options` of a contract registry gains `withheld`, for proposal contracts (26, BEH-BR-235) (CCR-BR-042)<br>0.13 (2026-12-01): UI adapter references follow the Effect UI adapter (ADR-KT-006, CCR-KT-013)<br>0.12 (2026-11-22): BEH-BR-164 a contribution's removal is ordered with the scope's other finalizers by acquisition; BEH-BR-166 plain references are not holds, no freeze option (improvement report 03, T8, T9, R7)<br>0.11 (2026-11-22): BEH-BR-161 core never verifies a finalizer is the inverse of its acquisition (improvement report 03, R4)<br>0.10 (2026-11-22): BEH-BR-167 `Options.revokeTimeout` bounds the wait for revoked holders' finalizers, `HoldRevoked.stuck` (improvement report 03, T2)<br>0.9 (2026-11-22): BEH-BR-168 `Broker.make`, a stable facade that leases each call on a contribution of a contract registry, so a provider swap restarts no dependent (report 02 R3, D-03, D-12)<br>0.8 (2026-11-11): BEH-BR-162 `Options.report` (default true); BEH-BR-163 a registry made with `report: false` reports nothing (CL4); BEH-BR-168 excepts such registries (C4); BEH-BR-163 `ActivePlugin` also gives an `IncompatibleContract` its `providerRealm` (CL7) (SPEC-AUDIT-06) (CCR-BR-038)<br>0.7 (2026-11-11): BEH-BR-163 a registry the event bus keeps a listener list in reports nothing (CL9); `ActivePlugin` may also give an `IncompatibleContract` its `providerId` (CL10) (SPEC-AUDIT-05) (CCR-BR-037)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-beh-19) |

---

Effect's `Scope` cleans up *within* one plugin, and Bridger orders cleanup
*between* plugins. Neither proves that two plugins' changes to one shared
object can be undone independently. `ContributionRegistry` is the small helper
for the common case where they can: an extension point that plugins add
uniquely identified values to for the lifetime of a scope, and that removes
each value cleanly when its scope closes. This file converts SPEC.md
"Revertibility and shared state", including the `ContributionRegistry`
namespace and its rules. This file owns BEH-BR-161–168 and uses all eight.

Source: `packages/core/src/ContributionRegistry.ts`, on the leases of
`packages/core/src/Lease.ts`, and `packages/core/src/Broker.ts`. Not
implemented, as what it needs does not exist: what
a broker tells the call log (29). The
event bus keeps its listeners itself
([16 — Event Bus](./16-event-bus.md), BEH-BR-140; CCR-BR-061); `Generation`, the second helper, is in
[20 — Generation](./20-generation.md).

## BEH-BR-161: What revertibility covers, and what it does not

> **See:** [ADR-BR-024](../decisions/024-shared-state-helpers.md), [ADR-BR-027](../decisions/027-core-exclusions.md)
> **Satisfies:** [URS-BR-014](../urs.md#urs-br-014-contribute-to-a-shared-extension-point-safely)
> **Risk:** [RSK-BR-009](../gxp/03-risk-assessment.md#rsk-br-009)

```
REQUIREMENT: Core MUST guarantee only the cleanup of tracked resources and
             registrations: scope finalizers within a plugin (last in, first
             out) and dependency-ordered cleanup between plugins. It MUST NOT
             claim that arbitrary mutations of a shared service commute or can
             be undone.
```

```
REQUIREMENT: Core MUST NOT claim to compensate external emissions — messages
             sent, transactions committed, writes another process has seen.
             Compensation is application-defined.
```

```
REQUIREMENT: Core MUST NOT claim that a finalizer is the inverse of its
             acquisition: it runs finalizers and reports their failures, it
             never verifies that a release undoes what was acquired. A
             resource whose effect the application cannot take back is marked
             `irreversible` (13 — Observability and Diagnostics, BEH-BR-119);
             the supported compensation pattern is declared one layer up
             (`compensatedBy`, command BEH-CM-050).
```

A plugin that pushes into a shared array, patches a shared map or registers a
global handler without a finalizer leaves that change behind when it stops,
and no amount of ordering fixes it. A plugin's acquired resource needs a
correct finalizer; an operation on shared state needs an independence
contract. `ContributionRegistry` *is* such a contract for one common shape —
keyed, independent additions — and the rest of this file specifies it.

## BEH-BR-162: A registry is a stable base service, independent of plugin state

> **See:** [ADR-BR-024](../decisions/024-shared-state-helpers.md)
> **Satisfies:** [URS-BR-014](../urs.md#urs-br-014-contribute-to-a-shared-extension-point-safely)

```ts
// illustrative — not type-checked
namespace ContributionRegistry {
  interface Registry<A> {
    readonly name: string
    readonly contract?: Contract<any, A>                          // of a contract registry
    readonly add: (id: string, value: A, options?: AddOptions) =>
      Effect.Effect<void, DuplicateContribution | IncompatibleContract, Scope.Scope>
                                                                  // IncompatibleContract: contract registries only
    readonly get: (id: string) => Effect.Effect<Option.Option<A>>
    readonly view: Effect.Effect<RegistryView<A>>                 // not protected by a lease
    readonly changes: Stream.Stream<RegistryView<A>>
    readonly use: <B, E, R>(id: string, run: (value: A) => Effect.Effect<B, E, R>,
      options?: { readonly timeout?: Duration.Input }) =>
      Effect.Effect<B, E | ContributionUnavailable | LeaseRevoked | LeaseTimeout, R>
    readonly useAll: <B, E, R>(run: (view: RegistryView<A>) => Effect.Effect<B, E, R>,
      options?: { readonly timeout?: Duration.Input }) =>
      Effect.Effect<B, E | LeaseRevoked | LeaseTimeout, R>
    readonly within: (range: ContractRange) =>
      Effect.Effect<RegistryReader<A>>                            // contract registries only (26, BEH-BR-233)
    readonly acquire: (id: string) =>                             // held until the scope closes (BEH-BR-166)
      Effect.Effect<A, ContributionUnavailable, Scope.Scope>
    readonly revocations: Stream.Stream<HoldRevoked>              // BEH-BR-167; a notification feed, not a log
  }
  interface HoldRevoked {
    readonly registry: string                       // Options.name
    readonly id: string                             // the contribution whose removal revoked its holders
    readonly owner?: PluginId                       // as on the view entry
    readonly holders: number                        // use / useAll callbacks interrupted with LeaseRevoked
    readonly stuck: number                          // of those, holders whose finalizers still ran at `revokeTimeout` (0 when all returned)
    readonly at: string                             // Clock, ISO-8601 UTC with ms
    readonly seq: number                            // per registry, from 1, gap-free (BEH-BR-167)
  }
  type RegistryReader<A> = Pick<Registry<A>, "get" | "view" | "changes" | "use" | "useAll" | "acquire">
  interface RegistryView<A> {
    readonly revision: number
    readonly entries: readonly {
      readonly id: string; readonly priority: number; readonly value: A
      readonly version?: ContractVersion            // contract registries only (26, BEH-BR-233)
      readonly methods?: readonly string[]          // contract registries only
      readonly owner?: PluginId                     // from ActivePlugin at add (13, BEH-BR-119): the contributing plugin
    }[]
  }
  interface AddOptions {
    readonly priority?: number
    readonly implements?: ContractVersion | { readonly version: ContractVersion; readonly methods: readonly string[] }
                                                    // required on, and only on, a contract registry
  }
  interface Options {
    readonly drainTimeout?: Duration.Input | "forever"   // default 30 seconds
    readonly revokeTimeout?: Duration.Input | "forever"  // wait for revoked holders' finalizers; default 30 seconds (BEH-BR-167)
    readonly name?: string                               // shown by inspect; default "registry"
  }
  function make<A>(options?: Options): Effect.Effect<Registry<A>, never, Scope.Scope>
  function make<Self, Shape, M extends Record<string, MethodSpec>>(options: Options & {
    readonly contract: Contract<Self, Shape, M>          // 26, BEH-BR-225
    readonly range?: ContractRange                       // default "^" + contract.version
    readonly withheld?: readonly Context.Key<any, any>[]  // proposal contracts only (26, BEH-BR-235)
  }): Effect.Effect<Registry<Shape>, never, Scope.Scope>
}

// Application setup: one registry, provided as a stable base service.
class Routes extends Context.Service<Routes, ContributionRegistry.Registry<Route>>()("example/Routes") {}
const routes = yield* ContributionRegistry.make<Route>()
const host = yield* Bridger.make({ base: Context.make(Routes, routes) })
```

```
REQUIREMENT: A registry MUST be independent of any plugin. It MUST NOT read
             or change plugin state, and its lifetime MUST be the scope given
             to `make`, not any plugin's activation. When that scope closes,
             `changes` and `revocations` MUST end, after what was told
             before; each contribution stays until the scope it was added in
             closes (CCR-BR-103).
```

```
REQUIREMENT: The registry MUST NOT interpret contributed values. Bridger MUST
             NOT define what a route, command, menu item or handler means.
```

A registry is normally provided as a base service, so every plugin that
requires its key resolves to the same instance and the registry outlives
every contributor.

**Settled here.** (1) `use` and `useAll` take an optional per-call
`timeout`. SPEC.md lists `LeaseTimeout` in their error unions but gives no way
to set a timeout, which would leave the error unreachable; the option mirrors
`Host.use`. (2) `Options.name` is added so that `PluginInspection.contributions[].registry`
(13 — Observability and Diagnostics) has something to show. (3) The `range` filter of
contract registries is a reader, `within(range)`, rather than an option on
each read, so that `view` and `changes` keep their shape for every existing
caller ([26 — Versioned Contracts](./26-versioned-contracts.md),
BEH-BR-233).

## BEH-BR-163: Registration is unique and scope-bound

> **See:** [ADR-BR-024](../decisions/024-shared-state-helpers.md)
> **Satisfies:** [URS-BR-014](../urs.md#urs-br-014-contribute-to-a-shared-extension-point-safely)

```
REQUIREMENT: `add(id, value)` MUST register `value` under `id` for the
             lifetime of the caller's `Scope`. When `id` is already
             registered — or is still being removed (BEH-BR-164) — `add` MUST
             fail with `DuplicateContribution { id }` and MUST register
             nothing.
```

```
REQUIREMENT: Two concurrent `add` calls with one `id` MUST result in exactly
             one registration; the other MUST fail with
             `DuplicateContribution`.
```

```
REQUIREMENT: A `priority` that is not a finite number MUST be rejected at
             `add` (as a defect) and MUST register nothing. The default
             priority is 0.
```

```
REQUIREMENT: When `add` is called inside a plugin's activation (the
             `@bridger/core/ActivePlugin` reference is set), the registry
             MUST report the contribution to the host for `inspect`, with
             its registry name and id, through that value and for the
             scope `add` runs in, so that the listing ends when the
             contribution is withdrawn (13 — Observability and
             Diagnostics, BEH-BR-119), and MUST carry the value's
             `pluginId` and `realm` as the entry's `owner` (BEH-BR-165).
             The registry reaches the host only through the
             value the calling fiber carries, never through a reference to
             a host, which it is built before. It MUST NOT use the
             reference for anything other than these, the `provider` of an
             `IncompatibleContract` it raises (26 — Versioned Contracts,
             BEH-BR-233) and the check of BEH-BR-235 (CCR-BR-036, CCR-BR-037).
```

```
REQUIREMENT: When an `AccessPolicy` was in the environment of `make`, `add`
             MUST consult it before reserving the id, and a refusal MUST
             register nothing
             ([28 — Plugin Principal and Mandatory Policy](./28-plugin-principal-and-mandatory-policy.md),
             BEH-BR-264).
```

```
REQUIREMENT: On a registry made with a `contract`, `add` MUST check the
             declared `implements` against the registry's contract and
             range after the `AccessPolicy` and before reserving the id, and
             an incompatible contribution MUST fail with
             `IncompatibleContract` and register nothing
             ([26 — Versioned Contracts](./26-versioned-contracts.md),
             BEH-BR-233). A registry made without a `contract` MUST behave
             as this file specifies without it.
```

A collision fails rather than replaces because two plugins contributing the
same id is a conflict between them, and "last one wins" would make the
outcome depend on activation order — the dependency on history that
[18 — Reconciliation and Confluence](./18-reconciliation-and-confluence.md)
exists to remove.

**Settled here.** SPEC.md does not say what a `NaN` or infinite priority does.
Either would make the ordering of BEH-BR-165 undefined (every comparison with
`NaN` is false), so it is refused at the boundary.

## BEH-BR-164: Removal on scope close is last-in-first-out and leaves others intact

> **See:** [ADR-BR-024](../decisions/024-shared-state-helpers.md)
> **Satisfies:** [URS-BR-014](../urs.md#urs-br-014-contribute-to-a-shared-extension-point-safely)

```
REQUIREMENT: When the scope a contribution was added in closes, that
             contribution MUST be removed. Contributions added in one scope
             MUST be removed in last-in-first-out order.
```

```
REQUIREMENT: A contribution's removal is a finalizer of the scope `add` ran in,
             and MUST be ordered with every other finalizer of that scope —
             a `Layer` resource, a `Runtime.acquire`, another contribution —
             by acquisition, last in first out. A contribution added after a
             resource it uses MUST therefore finish its removal, draining its
             holders (BEH-BR-167), before that resource is released.
```

```
REQUIREMENT: Removing one contribution MUST leave every other contribution
             intact, whoever added it.
```

```
REQUIREMENT: An id MUST stay reserved from the moment its contribution starts
             being removed until its removal completes (drained or revoked,
             BEH-BR-167). Only then MAY the id be added again.
```

**Settled here.** SPEC.md does not say when a removed id can be reused.
Reserving it until removal completes means a value and its successor are
never both reachable under one id — a `use` holder of the old value and a new
reader of the new one would otherwise disagree about what the id means. A
plugin restart is unaffected: its old activation scope closes, and its
contributions drain, before the new activation runs `add` again.

## BEH-BR-165: Views are ordered, revisioned and observable

> **Invariant:** [INV-BR-008](../invariants.md#inv-br-008-snapshot-revisions-never-regress)
> **See:** [ADR-BR-024](../decisions/024-shared-state-helpers.md), [ADR-BR-007](../decisions/007-observation-primitives.md)
> **Satisfies:** [URS-BR-014](../urs.md#urs-br-014-contribute-to-a-shared-extension-point-safely)

```
REQUIREMENT: `view` and `useAll` MUST present entries ordered by `priority`
             ascending, ties broken by `id` (code-unit order). The order of
             two entries MUST NOT change between revisions while both remain.
```

```
REQUIREMENT: On a contract registry each view entry MUST carry the version
             and method names its `add` declared; on any other registry both
             MUST be absent. A reader from `within(range)` MUST filter
             entries without changing `revision`, which stays the
             registry's (BEH-BR-233).
```

```
REQUIREMENT: Each view entry MUST carry `owner` — the plugin id and realm
             that `@bridger/core/ActivePlugin` held when its `add` was
             called — and MUST omit it when the reference was absent (a
             contribution made by the application). `owner` is diagnostic
             attribution (13, BEH-BR-119): core MUST NOT use it to
             authorize anything, and it is not the plugin principal
             (28, BEH-BR-257). A reader from `within(range)` MUST keep it.
```

```
REQUIREMENT: `RegistryView.revision` MUST start at 0 for an empty registry
             and MUST increase by exactly one each time an entry enters the
             view (add) or leaves it (removal begins). It MUST NOT change
             otherwise.
```

```
REQUIREMENT: `changes` MUST follow the rules of `Host.changes`: each
             subscriber first receives the current view, registers without a
             gap, and afterwards receives later views; a slow subscriber MAY
             skip intermediate revisions and receives the latest. Revisions
             MUST never regress.
```

`changes` is a state feed, not a log. A consumer that must see every add and
removal cannot rely on it, for the same reason `Host.changes` is not an audit
trail.

## BEH-BR-166: Leased use holds a contribution; reads do not

> **Invariant:** [INV-BR-006](../invariants.md#inv-br-006-a-leased-provider-does-not-close-under-its-lease)
> **See:** [ADR-BR-024](../decisions/024-shared-state-helpers.md), [ADR-BR-015](../decisions/015-leases-one-primitive.md)
> **Satisfies:** [URS-BR-005](../urs.md#urs-br-005-never-lose-a-provider-in-the-middle-of-a-call)
> **Risk:** [RSK-BR-001](../gxp/03-risk-assessment.md#rsk-br-001)

```
REQUIREMENT: `use(id, run)` MUST hold the contribution against removal for
             the duration of `run`, and MUST fail with
             `ContributionUnavailable { id }` without running `run` when the
             id is not in the view.
```

```
REQUIREMENT: `useAll(run)` MUST hold every contribution in the view it passes
             to `run` against removal for the duration of `run`.
```

```
REQUIREMENT: `use` and `useAll` MUST run `run` in a supervised child fiber,
             with the edge rules of `Host.use` (09 — Leases): caller
             interruption interrupts the child and awaits its finalizers
             before the hold is released; the child inherits the caller's
             fiber references; the caller's own fiber is never interrupted by
             the registry.
```

```
REQUIREMENT: `acquire(id)` MUST hold the contribution until the caller's
             `Scope` closes, and MUST fail as `use` does when the id is not
             in the view. When it is revoked, the fiber that called it MUST
             be interrupted, as by a scoped lease (09 — Leases)
             (CCR-BR-105).
```

```
REQUIREMENT: A value returned by `get` or `view` MUST be a plain reference
             with no hold. Core MUST NOT describe it as protected.
```

A renderer that reads the view and later calls a contributed handler has
read a value that may have been removed in between. A consumer that needs the
contribution to outlive a read uses `use` or `useAll`; a renderer that mounts
contributed UI holds both a scoped lease on the owning plugin's keys, which
the plugin's stop drains before its activation scope closes, and a `use`
hold on the entry, for contributions withdrawn while their owner stays
active (docs/EFFECT-UI-PLUGINS.md §5.1); it learns the owner from the entry's
`owner` (BEH-BR-165).

**Settled here (CCR-BR-103).** `LeaseRevoked` and `LeaseTimeout` name a
contribution by `id`, and a service by `serviceId`; a timeout of `useAll` names
nothing. The caller's `Annotation.Deadline` bounds a `timeout`, as for
`Host.use`. A callback that itself waits for the contribution to go, such as
one that stops the owning plugin, is not refused as a lease on a plugin's
service is (BEH-BR-088), since a registry knows nothing of its host: it is
revoked at `drainTimeout`, and with "forever" it waits for itself.

**Settled here.** A plain reference from `get` or `view` is not a hold (improvement
report 03, T9): the value it names may be removed and its resource released
while the reader still holds it, and only `use` and `useAll` keep it alive. Core
offers no option that freezes or poisons a withdrawn value; such a hook is
considered only when a second consumer shows renderers misusing plain
references, and until then this note is the documented limit.

## BEH-BR-167: Removal waits for holders, bounded by drainTimeout, then revokes

> **Invariant:** [INV-BR-017](../invariants.md#inv-br-017-every-drain-is-bounded-unless-declared-forever)
> **See:** [ADR-BR-024](../decisions/024-shared-state-helpers.md), [ADR-BR-015](../decisions/015-leases-one-primitive.md)
> **Satisfies:** [URS-BR-005](../urs.md#urs-br-005-never-lose-a-provider-in-the-middle-of-a-call)
> **Risk:** [RSK-BR-015](../gxp/03-risk-assessment.md#rsk-br-015)

```
REQUIREMENT: When a contribution's scope closes, the registry MUST first hide
             it — new `get` calls return `None`, new `view`s omit it, new
             `use` calls fail with `ContributionUnavailable`, new `useAll`
             calls receive a view without it — and only then wait for the
             `use` and `useAll` callbacks that hold it.
```

```
REQUIREMENT: The wait MUST be bounded by `Options.drainTimeout` (default
             30 seconds). When it expires, the callbacks still holding the
             contribution MUST be interrupted and MUST fail with
             `LeaseRevoked`; the registry MUST wait for their finalizers,
             bounded by `Options.revokeTimeout` (default 30 seconds), and
             then complete the removal. When `revokeTimeout` expires with a
             holder's finalizer still running, the registry MUST stop
             waiting, MUST NOT interrupt it, MUST complete the removal, and
             MUST count that holder in `HoldRevoked.stuck`. A callback that
             holds several contributions MUST be counted by the first of
             them that revokes it; the others wait for it all the same.
```

```
REQUIREMENT: When a removal revokes at least one holder, the registry MUST
             publish one `HoldRevoked` to every current subscriber of
             `revocations`, after the holders' finalizers ran and before
             the removal completes, and MUST log it at warning level naming
             the registry and the id. A removal that revoked no holder MUST
             publish nothing. `revocations` MUST follow the delivery rules
             of host events (13 — Observability and Diagnostics): a
             subscriber sees only notices published after it subscribed, a
             slow subscriber loses its own oldest notices, and publishing
             never waits. `seq` MUST start at 1 for each registry and
             increase by one for each notice published, so that a
             subscriber detects the notices it lost by a gap, as a host
             event's `seq` lets it (13, BEH-BR-115). The registry MUST NOT
             write an audit record for a
             revocation: it is not a host operation (23, BEH-BR-193).
```

```
REQUIREMENT: `drainTimeout: "forever"` and `revokeTimeout: "forever"` MUST be
             accepted only when stated explicitly; neither is ever a default.
```

The removal runs inside a scope finalizer, and a finalizer cannot fail. Without
a bound, one stuck callback holding a menu entry would block the stop of the
plugin that contributed it, and through dependents-first ordering possibly the
stop of the whole host. Revocation at the limit is therefore not a policy
choice but the only way a finalizer can end. A consumer whose `use` callbacks
perform regulated writes sets `drainTimeout` long enough for the longest
such write, because interruption does not undo a half-finished external
write.

**Settled here.** A forced revocation of a host lease is a host event
(`lease-revoked`, BEH-BR-086); a registry, which is independent of the host
(BEH-BR-162), reports its own revocations on its `revocations` feed instead
(CCR-BR-027). A renderer whose mounted UI was torn down by a revoked hold can
tell that from a normal withdrawal, and a deployment can count revocations;
neither needs an audit record, because a revocation changes no plugin state.
This closes URS gap G68.

## BEH-BR-168: A generic extension point that reports ownership

> **See:** [ADR-BR-024](../decisions/024-shared-state-helpers.md), [ADR-BR-003](../decisions/003-one-provider-per-key-per-realm.md)
> **Satisfies:** [URS-BR-014](../urs.md#urs-br-014-contribute-to-a-shared-extension-point-safely)

```
REQUIREMENT: Multiplexing — several implementations behind one service key —
             MUST be expressed as a registry the implementations contribute
             to, not as several providers of one key. A broker (below) MAY put one
             stable service over such a registry.
```

```ts
// illustrative — not type-checked
type Select<A> = "first" | ((view: RegistryView<A>, call: { method: string; args: readonly unknown[] }) => string | undefined)
interface Broker<Shape> {
  readonly registry: ContributionRegistry<Shape>   // a contract registry: `add(id, impl, { implements })`, BEH-BR-233
  readonly service: Shape                          // the stable facade, provided as one base service
}
declare const Broker: {
  make<Self, Shape>(contract: Contract<Self, Shape>, options?: {
    name?: string; range?: ContractRange; select?: Select<Shape>; drainTimeout?: Duration.Input | "forever"
  }): Effect.Effect<Broker<Shape>, never, Scope.Scope>
  byKey<A>(keyOf: (call: { method: string; args: readonly unknown[] }) => string | undefined): Select<A>
}
```

```
REQUIREMENT: `Broker.make(contract, options)` MUST make a contract registry
             (BEH-BR-233, `options.range` its range, `options.name` its
             name, the contract's `ServiceId` by default) and a facade
             object with one function member per method name of the
             contract. A plugin or the application provides the facade
             under the contract's key like any service; implementations
             contribute to the registry. A swap of one implementation for
             another is therefore a registry change (BEH-BR-164, 167) and
             restarts no dependent, which a `replace` of a provider of the
             key would (07, BEH-BR-050).
```

```
REQUIREMENT: Each call to a facade member MUST choose one contribution when
             the call is made — `"first"`: the first entry of the view
             (BEH-BR-165 order, so the lowest priority number); a function:
             the id it returns for the view and the call (`Broker.byKey`
             builds one from the call's arguments); `undefined` or an id
             not in the view: none — then run the member of that
             contribution under a lease (BEH-BR-166). The call MUST fail
             with `ContributionUnavailable` when no contribution is chosen.
             When the chosen contribution is withdrawn between the choice
             and the lease, the call MUST choose again once. A call on a
             withdrawing contribution completes on it (BEH-BR-167); a later
             call never reaches it.
```

```
REQUIREMENT: A call through a facade MUST name the chosen contribution to
             the call log: it MUST call `CurrentCall`'s `contributed(id)`
             when a call is being recorded, and the `CallEntry` MUST then
             carry `contribution: id` (29, BEH-BR-276, 277). The provider of
             the entry stays the facade's provider, so the audit shows both.
```

```
REQUIREMENT: A member of a contribution that is not a function MUST be a
             defect naming the broker and the member, as is one that returns
             no `Effect`, or no `Stream` where the method is declared
             `stream`. The lease of a stream MUST last until it has ended.
```

**Settled here (CCR-BR-105).** (1) A stream is held until it has ended, with
`acquire`: without that, the implementation could close under a stream that is
still read. When it has to go, the fiber that reads is interrupted. (2) What a
call can fail with because of the broker, `ContributionUnavailable` and
`LeaseRevoked`, is not in the type of `service`, which is that of the contract.
(3) An implementation that itself fails with `ContributionUnavailable` has
answered, and no other is asked.

**Porting from Cordis.** Cordis's accessor and mixin patterns (a service that
other plugins extend or swap behind one name) become a broker: declare the
contract once, provide the facade as the single service, and let each
extending plugin contribute an implementation with `implements` and a
priority. Selection moves from "the last mixin wins" to the declared
`select`.

```
REQUIREMENT: A registry MUST report each contribution's owning plugin and
             registry name to the host, through `ActivePlugin`
             (BEH-BR-163), so that `inspect` lists `{ registry, id }` for
             that plugin. It MUST
             report names and ids only, never values.
```

One provider per key ([ADR-BR-003](../decisions/003-one-provider-per-key-per-realm.md))
and a registry for everything that needs many are two halves of one design:
the provider is the unambiguous owner that removal ordering and leases need,
and the registry is where many plugins meet without any of them owning the
others. Selection among contributions per call site is `Selector`, and a
policied decision over contributions is a hook point
([31 — Hook Points](./31-hook-points.md), BEH-BR-307). When the
implementations behind a registry are versions of one contract, the registry
declares the contract and a selector can be limited to a range
([26 — Versioned Contracts](./26-versioned-contracts.md), BEH-BR-233).

---

_Previous: [18 — Reconciliation and Confluence](./18-reconciliation-and-confluence.md)_ · _Next: [20 — Generation](./20-generation.md)_
