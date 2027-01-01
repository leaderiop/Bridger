# 19 — Contribution Registry

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-BEH-19                                               |
> | Revision       | 0.41                                                        |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.41 (2027-01-01): BEH-BR-168: no call begins while too many of the same extension are left behind (CCR-BR-211)<br>0.40 (2027-01-01): BEH-BR-168: `stepTimeout` also ends the call of an extension that ignores its interruption (CCR-BR-208)<br>0.39 (2027-01-01): BEH-BR-168: `requiredFrom` names the plugins that must have an extension (CCR-BR-207)<br>0.38 (2027-01-01): BEH-BR-168: a required extension that goes before its turn is missed (CCR-BR-205)<br>0.37 (2027-01-01): BEH-BR-168: the trigger of `open` (CCR-BR-194)<br>0.36 (2027-01-01): BEH-BR-163: what `declared` of an arrangement may give (CCR-BR-192)<br>0.35 (2026-12-31): BEH-BR-163: an arrangement of a host that closes, or of a realm that is being retired, is not told of (CCR-BR-181)<br>0.34 (2026-12-31): BEH-BR-168: the same, also for an implementation; a stream that comes back to itself (CCR-BR-180)<br>0.33 (2026-12-30): BEH-BR-168: what a `Broker` can send; BEH-BR-238: the points of a service have a type that a package can name (CCR-BR-162)<br>0.32 (2026-12-30): BEH-BR-161: one name in one realm; BEH-BR-168: a required extension (CCR-BR-160)<br>0.31 (2026-12-30): BEH-BR-163: a realm arranges, and an entry keeps the place that its manifest gives; BEH-BR-168: a broker chooses by the realm; the owner calls its service as it is extended (CCR-BR-159)<br>0.30 (2026-12-30): BEH-BR-168: a broker takes a point, and what it does not cover is said; limits of an extension (CCR-BR-158)<br>0.29 (2026-12-30): BEH-BR-163: what is said of an arrangement; BEH-BR-165: an entry moves itself; BEH-BR-168: `open` (CCR-BR-157)<br>0.28 (2026-12-30): BEH-BR-163: `schema`, and an arrangement by the application; BEH-BR-165: `before` and `after`; BEH-BR-168: `Extensible.opening`, and sleeping contributors come first (CCR-BR-156)<br>0.27 (2026-12-30): BEH-BR-163: `arrange`; BEH-BR-168: a call fails only with what its service declares (CCR-BR-155)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-beh-19) |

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
`packages/core/src/Lease.ts`, `packages/core/src/Broker.ts`, and
`packages/core/src/Extensible.ts`, which share `packages/core/src/internal/memberCall.ts`. The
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

```
REQUIREMENT: Making a registry whose name another live one of the same host and realm has MUST be a
             defect: arrangements and manifests go by the name (CCR-BR-160).
```

## BEH-BR-162: A registry is a stable base service, independent of plugin state

> **See:** [ADR-BR-024](../decisions/024-shared-state-helpers.md)
> **Satisfies:** [URS-BR-014](../urs.md#urs-br-014-contribute-to-a-shared-extension-point-safely)

```ts
// illustrative — not type-checked
namespace ContributionRegistry {
  interface RegistryReader<A, Entry = RegistryEntry<A>> {
    readonly get: (id: string) => Effect.Effect<Option.Option<A>>
    readonly view: Effect.Effect<RegistryView<A, Entry>>          // not protected by a lease
    readonly changes: Stream.Stream<RegistryView<A, Entry>>
    readonly use: <B, E, R>(id: string, run: (value: A) => Effect.Effect<B, E, R>,
      options?: { readonly timeout?: Duration.Input }) =>
      Effect.Effect<B, E | ContributionUnavailable | LeaseRevoked | LeaseTimeout, R>
    readonly useAll: <B, E, R>(run: (view: RegistryView<A, Entry>) => Effect.Effect<B, E, R>,
      options?: { readonly timeout?: Duration.Input }) =>
      Effect.Effect<B, E | LeaseRevoked | LeaseTimeout, R>
    readonly acquire: (id: string) =>                             // held until the scope closes (BEH-BR-166)
      Effect.Effect<A, ContributionUnavailable, Scope.Scope>
  }
  interface Registry<A> extends RegistryReader<A> {
    readonly name: string
    readonly revocations: Stream.Stream<HoldRevoked>              // BEH-BR-167; a notification feed, not a log
    readonly add: (id: string, value: A, options?: AddOptions) =>
      Effect.Effect<void, DuplicateContribution, Scope.Scope>
    readonly forRealm: (realm: string) => RegistryReader<A>       // BEH-BR-165
  }
  interface ContractReader<A> extends RegistryReader<A, ImplementationEntry<A>> {   // 26, BEH-BR-233
    readonly name: string
    readonly contract: Contract<unknown, A>
    readonly within: (range: ContractRange) => Effect.Effect<RegistryReader<A, ImplementationEntry<A>>>
  }
  interface ContractRegistry<A> extends ContractReader<A> {
    readonly revocations: Stream.Stream<HoldRevoked>
    readonly add: (id: string, value: A, options: ImplementationOptions<A>) =>
      Effect.Effect<void, DuplicateContribution | IncompatibleContract, Scope.Scope>
    readonly forRealm: (realm: string) => ContractReader<A>
  }
  interface HoldRevoked {
    readonly registry: string                       // RegistryOptions.name
    readonly id: string                             // the contribution whose removal revoked its holders
    readonly owner?: PluginId                       // as on the view entry
    readonly holders: number                        // use / useAll callbacks interrupted with LeaseRevoked
    readonly stuck: number                          // of those, holders whose finalizers still ran at `revokeTimeout` (0 when all returned)
    readonly at: string                             // Clock, ISO-8601 UTC with ms
    readonly seq: number                            // per registry, from 1, gap-free (BEH-BR-167)
  }
  interface RegistryView<A, Entry = RegistryEntry<A>> { readonly revision: number; readonly entries: readonly Entry[] }
  interface RegistryEntry<A> {
    readonly id: string; readonly priority: number; readonly value: A
    readonly owner?: PluginId                       // from ActivePlugin at add (13, BEH-BR-119): the contributing plugin
  }
  interface ImplementationEntry<A> extends RegistryEntry<A> {
    readonly version: ContractVersion               // what `implements` claimed (26, BEH-BR-233)
    readonly methods: readonly string[]
  }
  interface AddOptions { readonly priority?: number; readonly before?: readonly string[]; readonly after?: readonly string[] }   // BEH-BR-165
  interface ImplementationOptions<A> extends AddOptions {
    readonly implements: ContractClaim<unknown, A>  // the contract, or `Contract.at(contract, version, { methods })`
  }
  interface RegistryOptions {
    readonly drainTimeout?: Duration.Input | "forever"   // default 30 seconds
    readonly revokeTimeout?: Duration.Input | "forever"  // wait for revoked holders' finalizers; default 30 seconds (BEH-BR-167)
    readonly name?: string                               // shown by inspect; required without a contract, whose default is that of `pointOf`
  }
  interface ContractOptions<Self, Shape> extends RegistryOptions {
    readonly contract: Contract<Self, Shape>             // 26, BEH-BR-225
    readonly range?: ContractRange                       // default: all of the major, or of the minor below 1.0.0 (BEH-BR-239)
    readonly withheld?: readonly Context.Key<unknown, unknown>[]  // proposal contracts only (26, BEH-BR-235)
  }
  // schema: what a value has to be; arrange: BEH-BR-163
  function make<A>(options?: RegistryOptions & { readonly schema?: Schema.Codec<A, unknown>; readonly arrange?: Arrange<A> }): Effect.Effect<Registry<A>, never, Scope.Scope>
  function make<Self, Shape>(options: ContractOptions<Self, Shape>): Effect.Effect<ContractRegistry<Shape>, never, Scope.Scope>
  function arrangement<A>(registry: string, arrange: Arrange<A>): Arrangement<A>   // for BridgerOptions.arrange
}

// Application setup: one registry, provided as a stable base service.
class Routes extends Context.Service<Routes, ContributionRegistry.Registry<Route>>()("example/Routes") {}
const routes = yield* ContributionRegistry.make<Route>()
const host = yield* Bridger.make({ base: Bridger.base({ provides: [Routes], build: Layer.succeed(Routes, routes) }) })
```

```
REQUIREMENT: A registry MUST belong to no plugin. It MUST NOT change plugin
             state, and all it reads of it is whether the plugin that made a
             contribution has begun to stop (BEH-BR-164); its lifetime MUST be the scope given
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
`Host.use`. (2) `RegistryOptions.name` is added so that `PluginInspection.contributions[].registry`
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
             lifetime of the caller's `Scope`, for the realm of the entry's
             `owner`; one without an owner is of the default realm. When `id`
             is already registered where a reader could see both — or is
             still being removed there (BEH-BR-164) — `add` MUST fail with
             `DuplicateContribution { id, owner? }`, whose `owner` is that of
             the one in the way, and MUST register nothing. So an id is
             unique within a realm together with the default realm, and two
             other realms MAY each have it (CCR-BR-134).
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
             MUST list the contribution with that activation, with its
             registry name and id, for the scope `add` runs in, so that
             `inspect` shows it until it is withdrawn (13 — Observability and
             Diagnostics, BEH-BR-119), and MUST carry the value's
             `pluginId` and `realm` as the entry's `owner` (BEH-BR-165).
             The registry reaches the host only through the
             value the calling fiber carries, never through a reference to
             a host, which it is built before. It MUST NOT use the
             reference for anything other than these, what the stop of that
             plugin does with the contribution (BEH-BR-164, BEH-BR-166), the `provider` of an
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
             claim `implements` against the registry's contract and
             range after the `AccessPolicy` and before reserving the id, and
             an incompatible contribution MUST fail with
             `IncompatibleContract` and register nothing
             ([26 — Versioned Contracts](./26-versioned-contracts.md),
             BEH-BR-233). On a registry made without a `contract`, an
             `implements` that untyped code passes MUST be a defect, as MUST
             be `range` or `withheld` at `make`.
```

A collision fails rather than replaces because two plugins contributing the
same id is a conflict between them, and "last one wins" would make the
outcome depend on activation order — the dependency on history that
[18 — Reconciliation and Confluence](./18-reconciliation-and-confluence.md)
exists to remove.

**Settled here.** SPEC.md does not say what a `NaN` or infinite priority does.
Either would make the ordering of BEH-BR-165 undefined (every comparison with
`NaN` is false), so it is refused at the boundary.

```
REQUIREMENT: `ContributionRegistry.make` MUST accept `arrange`, a function of an
             entry that gives the value and priority with which the registry
             shows it, or `Option.none()`. It MUST be called once for each
             entry, when that is added. An entry for which it gives none MUST
             be in no view, and MUST NOT be found by `get`, `use` or
             `acquire`; its id MUST stay taken until its scope closes. A
             priority that is not finite MUST be a defect of `add`
             (CCR-BR-155).
```

An application so renames, moves or hides what a plugin adds, without a change of
that plugin. Only whoever makes the registry can, and the application: a plugin that could change the
entries of another would make the list depend on who came first.

```
REQUIREMENT: The host MUST apply each `Arrangement` of `BridgerOptions.arrange` to
             what plugins add to a registry of that name, whoever has made it, after the `arrange` of the
             registry and in the order given (CCR-BR-156).
```

```
REQUIREMENT: With `schema`, `add` MUST check that the value is one of the schema, as
             it is and without decoding it, and one that does not fit MUST be a
             defect that names the registry, the id and why. The id of an entry and
             the name of a registry MUST be a non-empty string without surrounding
             whitespace (CCR-BR-156).
```

```
REQUIREMENT: What an arrangement makes of a value MUST fit the `schema` of the
             registry, and the error MUST name the arrangement when it does not fit
             or when the arrangement throws. An arrangement MAY have `declared`, for
             the entries that manifests declare. After `stallWarning` the host MUST
             log one warning for an arrangement, and for a dormant plugin that declares
             a contribution, whose registry nobody has made (CCR-BR-157),
             unless it has begun to close, or to retire the realm of the
             arrangement, by then (CCR-BR-181).
```

```
REQUIREMENT: What the `declared` of an arrangement gives MUST be held to what
             `arrange` is: a priority that is not finite, or an error that it
             throws, MUST be a defect of whoever asks for the list, which names the
             registry and the entry, and says that the `declared` of an arrangement
             is at fault. A `before` or an `after` that it leaves out MUST be
             gone, for the next arrangement too (CCR-BR-192).
```

One that came back for the arrangement of the realm had the realm list an entry in another place than the host
did, and the entry moved when its plugin woke.

```
REQUIREMENT: The `arrange` of a realm MUST apply to what whoever asks for that realm sees,
             gets, uses and lists, after that of the registry and of the host, and MUST
             change nothing for another realm. It MUST be asked once for each value of an
             entry. An entry that it hides MUST be unavailable to that realm.
```

```
REQUIREMENT: `add` without `priority`, `before` or `after` MUST take what the manifest of the
             plugin declares for that entry, so that it does not move when its plugin wakes
             (CCR-BR-159).
```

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
REQUIREMENT: The contributions of a plugin MUST leave the view when the plugin
             begins to stop, all in one change, and not only when its scope
             closes. When that stop is undone they MUST come back the same
             way, with the same values (07 — Remove and Replace;
             CCR-BR-116). Their ids stay taken all the while.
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

**Settled here (CCR-BR-116).** A stop waits for its users before it closes
anything, and can still be undone while it waits. A contribution that stayed in
sight until the scope closed would gain new users all that time, whose drain
then had to begin again inside a finalizer, where it can neither be undone nor
parked. So a contribution goes out of sight when the services of its plugin do.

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
REQUIREMENT: `get`, `view`, `changes`, `use`, `useAll` and `acquire` MUST be
             about one realm, and MUST act as if there were only the
             contributions of that realm and those of the default realm.
             The realm MUST be that of the plugin on whose behalf the
             calling fiber runs (28, BEH-BR-257). For the application's own
             code it MUST be the one from which the innermost `use` or
             `useAll` around it took a service, and "default" outside of
             any. `changes` keeps the realm it was subscribed with
             (CCR-BR-134).
```

```
REQUIREMENT: `forRealm(R)` MUST give a reader that is about R whoever
             calls it. A registry knows no host, so an R that is not defined
             MUST give what is there for all, and no error. A reader from
             `within` of it MUST be about R too. `revision` MUST stay the
             registry's, and so counts what belongs to other realms
             (CCR-BR-134).
```

**Settled here (CCR-BR-134).** The rule is that of services: what a name means
depends on the realm that asks. A plugin that adds an entry sees it, whatever
its realm, and nobody has to remember to filter. A service that the application
got with `lease`, or a fiber that it started outside of `use`, carries no realm:
there `forRealm` says it. That an entry of a tenant can stand in the way of one
that is for all is the price of one meaning per id: hiding the shared one
instead would let a tenant's plugin replace it without a word.

```
REQUIREMENT: `view` and `useAll` MUST present entries ordered by `priority`
             ascending, ties broken by `id` (code-unit order). An entry with
             `before` or `after` MUST then move to where these are met, and
             the others MUST stay where they are. A name of no entry counts
             for nothing. Entries on a circle do not wait for each other, and
             one warning MUST name them (CCR-BR-156, CCR-BR-157). While no entry has either, the order of
             two entries MUST NOT change between revisions while both remain.
```

```
REQUIREMENT: Each view entry of a contract registry MUST be an
             `ImplementationEntry`, with the version and method names its
             `add` claimed; an entry of any other registry has neither. A reader from `within(range)` MUST filter
             entries without changing `revision`, which stays the
             registry's (BEH-BR-233).
```

```
REQUIREMENT: Each view entry MUST carry `owner` — the plugin id and realm
             that `@bridger/core/ActivePlugin` held when its `add` was
             called — and MUST omit it when the reference was absent (a
             contribution made by the application). `owner` is diagnostic
             attribution (13, BEH-BR-119) and says for which realm the entry
             is: core MUST NOT use it to authorize anything, and it is not the plugin principal
             (28, BEH-BR-257). A reader from `within(range)` MUST keep it.
```

```
REQUIREMENT: `RegistryView.revision` MUST start at 0 for an empty registry
             and MUST increase by exactly one with each change of the view: an
             `add`, the begin of a removal, and the stop of a plugin or the
             undoing of it, however many entries the plugin has. It MUST NOT
             change otherwise (CCR-BR-116).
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
REQUIREMENT: Whoever holds a contribution of a plugin, by `use`, `useAll` or
             `acquire`, MUST hold that plugin's activation too, as a caller
             of `Host.use` does (09 — Leases). The stop of the plugin MUST
             wait for it under the limit of that stop, and at the limit MUST
             be undone, park or revoke as for any lease; it fails with
             `DrainTimeout`, whose `leases` name the contribution
             (CCR-BR-116).
```

```
REQUIREMENT: A `use` or `useAll` callback that asks to stop the plugin whose
             contribution it holds MUST fail at once with `WouldDeadlock`
             (BEH-BR-088; CCR-BR-116).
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
contributed UI holds the entry, with `use` or `acquire`: that holds the owning
plugin as well, and covers a contribution withdrawn while its owner stays
active (docs/EFFECT-UI-PLUGINS.md §5.1).

**Settled here (CCR-BR-103, CCR-BR-116).** `LeaseRevoked` and `LeaseTimeout` say
with `of: { kind: "contribution", id }` which contribution it was; a timeout of
`useAll` names nothing. The caller's `Annotation.Deadline` bounds a `timeout`,
as for `Host.use`. A callback that closes the scope of the contribution it holds,
while the plugin runs on, is not refused: it waits for itself, is revoked at the
registry's `drainTimeout`, and with "forever" never ends.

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
             it, unless the stop of its plugin has done so already
             (BEH-BR-164) — new `get` calls return `None`, new `view`s omit it, new
             `use` calls fail with `ContributionUnavailable`, new `useAll`
             calls receive a view without it — and only then wait for the
             `use` and `useAll` callbacks that hold it.
```

```
REQUIREMENT: The wait MUST be bounded by `RegistryOptions.drainTimeout`
             (default 30 seconds). When it expires, the callbacks still holding the
             contribution MUST be interrupted and MUST fail with
             `LeaseRevoked`; the registry MUST wait for their finalizers,
             bounded by `RegistryOptions.revokeTimeout` (default 30 seconds), and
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

These limits are those of a contribution whose own scope closes: one that a
plugin withdraws while it runs on, or one of the application. The stop of a
plugin has waited for the users of its contributions before its scope closes,
under its own limit (BEH-BR-166; CCR-BR-116).

The removal runs inside a scope finalizer, and a finalizer cannot fail. Without
a bound, one stuck callback holding a menu entry would hold up for ever whoever
closes that scope. Revocation at the limit is therefore not a policy
choice but the only way a finalizer can end. A consumer whose `use` callbacks
perform regulated writes sets `drainTimeout` long enough for the longest
such write, because interruption does not undo a half-finished external
write.

**Settled here.** A forced revocation of a host lease is a host event
(`lease-revoked`, BEH-BR-086), also for the user of a contribution whose plugin
stops; a registry, which belongs to no host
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
type Select<A> = (view: RegistryView<A, ImplementationEntry<A>>, call: { method: string; args: readonly unknown[] }) => string | undefined
interface Broker<Shape> {
  readonly registry: ContractRegistry<Shape>       // `add(id, impl, { implements })`, BEH-BR-233
  readonly service: Shape                          // the stable facade, provided as one base service
  readonly coverage: Stream.Stream<readonly { method: string; ids: readonly string[] }[]>   // which implementations have each method
}
declare const Broker: {
  make<Self, Shape>(point: ImplementationPoint<Self, Shape>, options: {   // ContributionRegistry.pointOf(contract), BEH-BR-238
    select?: Select<Shape>; drainTimeout?: Duration.Input | "forever"
    // what a call does that nobody answers: an error that every method declares, or a defect
    unavailable: (why: ContributionUnavailable | LeaseRevoked, call: Call) => Effect.Effect<never, ErrorOfAll<Shape>>   // Call = { method, args, realm }, the realm that of the caller
  }): Effect.Effect<Broker<Shape>, never, Scope.Scope>
  readonly first: Select<unknown>                  // the default
  byKey<A>(keyOf: (call: Call) => string | undefined): Select<A>
  // type Select<A> = (view, call: Call) => Effect.Effect<Option.Option<string>>, so that it can read a setting of the tenant (CCR-BR-159)
}
```

```
REQUIREMENT: `Broker.make(point, options)` MUST make the contract registry
             of that point (BEH-BR-233, BEH-BR-238) and a facade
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
             the call is made — `Broker.first`, the default: the first entry of the view
             (BEH-BR-165 order, so the lowest priority number); any other function:
             the id it returns for the view and the call (`Broker.byKey`
             builds one from the call's arguments); `undefined` or an id
             not in the view: none — then run the member of that
             contribution under a lease (BEH-BR-166). The call MUST end
             as `unavailable` says, given `ContributionUnavailable`, when no
             contribution is chosen, and given `LeaseRevoked`, when the
             contribution had to go. It MUST NOT fail with either error of
             its own accord (CCR-BR-155).
             When the chosen contribution is withdrawn between the choice
             and the lease, the call MUST choose again once. A call on a
             withdrawing contribution completes on it (BEH-BR-167); a later
             call never reaches it. The view is that of the realm of the
             call (BEH-BR-165), so a realm's implementation answers only
             calls made in that realm (CCR-BR-134).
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
             A defect of an implementation MUST be logged as one of an
             extension is (below; CCR-BR-180).
```

**Settled here (CCR-BR-105).** (1) A stream is held until it has ended, with
`acquire`: without that, the implementation could close under a stream that is
still read. When it has to go, the fiber that reads is interrupted. (2) A
call fails only with what the contract declares. The errors of the broker once
came through although no type said so, and nobody could handle them. The owner now
turns them into an error of the contract, or into a defect (CCR-BR-155). An
extended service has no such option: that an extension goes in the middle of a call is
rare, and is a defect.
(3) An implementation that itself fails with `ContributionUnavailable` has
answered, and no other is asked.

**Porting from Cordis.** Cordis's accessor and mixin patterns (a service that
other plugins extend or swap behind one name) become a broker: declare the
contract once, provide the facade as the single service, and let each
extending plugin contribute an implementation with `implements` and a
priority. Selection moves from "the last mixin wins" to the declared
`select`.

**Extending a service (CCR-BR-137, [ADR-BR-056](../decisions/056-extensible-services.md)).**
A broker chooses one of several implementations. When there is one service, and
other plugins change what it does, its owner makes it extensible.

```ts
// illustrative — not type-checked
type Extension<S> = { [K in methods and effects of S]?: (next: S[K], ...args) => ReturnType<S[K]> }
interface Extensible<S> {
  readonly registry: Registry<Extension<S>>        // for the owner to provide under a key of its own
  readonly service: S                              // for the owner to provide in place of the plain one
}
declare const Extensible: {
  // type Own<S> = (extended: () => S) => S: a method that calls `extended().priceOf(x)` gets it as it is extended (CCR-BR-159)
  make<I, S>(key: Context.Key<I, S>, own: Own<S>, options?: Options): Effect.Effect<Extensible<S>, never, Scope.Scope>
  // `add(id, extension, { extends })`, where `extends` is the extender's own copy of the contract
  make<Self, S>(contract: Contract<Self, S>, own: Own<S>, options?: Options): Effect.Effect<Extensible<S, ContractExtensions<S>>, never, Scope.Scope>
}
```

```
REQUIREMENT: `Extensible.make` MUST give a registry, named as
             `Extensible.pointOf(key)` is by default (BEH-BR-238), and a view of the service. A call of a
             method that returns an `Effect` or a `Stream`, and a run of a
             member that is an `Effect`, MUST go through each extension of
             that member which the registry shows for the realm of the call
             (BEH-BR-165) when the work begins, the first of the view
             outermost. Any other member MUST be left as it is.
```

```
REQUIREMENT: An extension MUST get `next`, the member behind it, before the
             arguments of the call, and MAY call it with others, repeatedly
             or not at all. The call MUST hold an extension, and thus its
             plugin, while it runs that extension, a stream until it has
             ended (BEH-BR-166, 167). An extension that is withdrawn after
             the call began and before the call reached it MUST be passed
             over, unless `required` names it or `requiredFrom` its plugin
             (below). A coming or going extension MUST NOT restart a dependent
             of the service.
```

```
REQUIREMENT: `add` of that registry MUST be a defect for an extension of no
             member, of one that the service does not have or that does no
             work, or that is no function. An answer that is no `Effect`, or
             no `Stream` where the member gives one, MUST be a defect naming
             the member and the extension.
```

```
REQUIREMENT: A defect of an extension MUST reach the caller as it is, and MUST
             be logged as a warning that names the registry, the extension,
             its plugin when it has one, and the member. One that came to the
             extension out of `next` is not its own and MUST NOT be laid to
             it (CCR-BR-154). When calls are nested, through extensions of
             other services or listeners of events (16, BEH-BR-142), it MUST
             be logged once in each outermost call, for the innermost whose
             work it leaves, also when somebody on its way catches it and
             dies with it again. That an extension had to go MUST NOT be
             laid to anybody (CCR-BR-180).
```

```
REQUIREMENT: `Extensible.make` with a contract MUST give a registry whose
             `add` takes `extends`, a contract or what `Contract.at` gives.
             `add` MUST fail with `IncompatibleContract`, adding nothing,
             when `extends` is absent or of another `ServiceId`, or when a
             member that the extension changes is not in it, has another
             schema digest than in the owner's contract, or has no schemas
             on either side and the two versions differ in more than the
             patch. The error MUST name those members in
             `mismatchedMethods`. With a plain key nothing is compared
             (CCR-BR-143).
```

What a minor version may add (26, BEH-BR-228) is safe for one side of a call.
An extension is on both: it takes what a caller gives, and gives `next` what the
service takes. So here the schemas must be the same, but only those of the
members that it changes.

The service calls its own methods without extensions. A method is called once
outside the extensions, to see whether it gives an `Effect` or a `Stream`, so it
must do its work when that runs and not before. An extension that calls the
extended service itself, and not `next`, comes back to itself.

```
REQUIREMENT: `inspect` of a plugin MUST list `{ registry, id }` of each
             contribution made in its activation (BEH-BR-163): names and
             ids only, never values.
```

One provider per key ([ADR-BR-003](../decisions/003-one-provider-per-key-per-realm.md))
and a registry for everything that needs many are two halves of one design:
the provider is the unambiguous owner that removal ordering and leases need,
and the registry is where many plugins meet without any of them owning the
others. A broker and a `Selector` both choose one
contribution for a call. With a broker the consumer does not know that there are
several: it calls the service, and the choice follows from the arguments. With a
`Selector` the consumer holds the registry and says for which site it asks, which
also serves a registry without a contract. A decision over
contributions is `Proposals.decide`
([26 — Versioned Contracts](./26-versioned-contracts.md), BEH-BR-237). When the
implementations behind a registry are versions of one contract, the registry
declares the contract and a selector can be limited to a range
([26 — Versioned Contracts](./26-versioned-contracts.md), BEH-BR-233).

```
REQUIREMENT: Before a `Broker` chooses, an extensible service looks for extensions,
             or `Proposals` asks, the plugins that sleep and declare a contribution
             to that registry for the realm of the call MUST be started and awaited,
             unless they wait for the caller itself (27, BEH-BR-250). A `Broker` MUST choose only among
             implementations that have the method (CCR-BR-156).
```

```
REQUIREMENT: `Extensible.opening(key, options)` MUST give the registry of
             `Extensible.make` and, in place of the service, a mandatory interception
             that puts the extensions around whatever service the host gives under
             that key. An extension of a member that the service turns out not to
             have MUST be logged as a warning, once, and passed over
             (CCR-BR-156).
```

The owner of a service decides whether plugins may extend it. The application, which
installs them all, may decide it in the owner's place.

```
REQUIREMENT: `ContributionRegistry.open(reader, id, run, options)` MUST start the plugin
             that declares the contribution when it sleeps, wait for it, and then do
             what `use` of the registry does (CCR-BR-157). The trigger that is told
             and recorded MUST name that contribution (CCR-BR-194).
```

```
REQUIREMENT: When a call of a `Broker` finds implementations and none that has the
             method, one warning for each method MUST name them with their
             versions. `coverage` MUST give, for the realm of whoever asks, which
             implementations have each method (CCR-BR-158).
```

```
REQUIREMENT: With `stepTimeout`, an extension that has taken longer than that in one call,
             for itself and not inside `next`, MUST be interrupted, and the call MUST
             end with a defect of that extension, at most one second later when it ignores
             the interruption; it then keeps its plugin until it ends (CCR-BR-208). While as many of
             its calls as `listenerConcurrency` of the host whose code makes the call (default 64
             without one) are left behind so, the next MUST NOT begin, and MUST end with
             such a defect at once (16, BEH-BR-142; CCR-BR-211). An extension, or an implementation of a
             `Broker`, that comes back to itself without an end, also in a stream, MUST end
             with a defect that names it (CCR-BR-158, CCR-BR-180).
```

```
REQUIREMENT: `Extensible.make` MUST hand the owner's function a way to the service as it is
             extended. One that is called before the service is there MUST be a defect. With
             `opening`, the calls of the owner's own methods to each other stay as they were:
             the application wraps the service, and has no place inside it (CCR-BR-159).
```

```
REQUIREMENT: When an extension that `required` of `Extensible.make` or `opening` names is not there for the
             realm of a call as the call begins, or at its turn in a member that it extended then, the
             call MUST end with a defect that names it, before the work behind it runs. At its turn one
             whose plugin sleeps again MUST be started and awaited first, and one that has been replaced
             counts as it is now. That defect MUST NOT be laid to anybody (CCR-BR-205). A
             `ContributionUnavailable` of a `Broker` MUST name the implementation that
             `select` chose, when it chose one (CCR-BR-160).
```

```
REQUIREMENT: `Extensible.make` and `opening` MUST accept the option `requiredFrom`, the ids of plugins. When
             one of them has no extension for the realm of a call as the call begins, whatever the ids of
             those that are there, the call MUST end with a defect that names the plugin. Each extension
             that such a plugin has then MUST be treated at its turn as one that `required` names, and
             MUST be missed when that plugin no longer has one of that id: one that another plugin or the
             application has added under it MUST NOT be run in its place. The defect MUST NOT be laid to
             anybody (CCR-BR-207).
```

`required` names ids, which anybody can take; to rely on one plugin, name it in `requiredFrom`, as `Event.check` (16,
BEH-BR-142) and `Proposals` (26, BEH-BR-236) do. `required` stays for what the application adds, as that has no plugin to name.

What the extensions in front of it have done by then is not undone. A member that
does no work of its own, such as a plain value, asks for nobody.

```
REQUIREMENT: The type of `Broker.make` MUST refuse a service that has a member which is no method that
             returns an `Effect` or a `Stream`: such a member would have to be there before an
             implementation is chosen (CCR-BR-162).
```

---

_Previous: [18 — Reconciliation and Confluence](./18-reconciliation-and-confluence.md)_ · _Next: [20 — Generation](./20-generation.md)_
