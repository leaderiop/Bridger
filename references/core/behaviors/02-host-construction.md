# 02 — Host Construction

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-BEH-02                                               |
> | Revision       | 0.66                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.66 (2027-01-02): `plan` takes `from` (CCR-BR-228)<br>0.65 (2027-01-02): *Source*: `plan`, `wake` and `link` exist (CCR-BR-222)<br>0.64 (2027-01-02): `timeouts.handoff` exists (CCR-BR-219)<br>0.63 (2027-01-01): `retire` takes `RetireOptions` (CCR-BR-217)<br>0.62 (2027-01-01): `plan` takes `ListOptions` (CCR-BR-214)<br>0.61 (2027-01-01): BEH-BR-011: `listenerConcurrency` also limits the calls left behind (CCR-BR-211)<br>0.60 (2027-01-01): BEH-BR-011: what `drain` and `close` also count for (CCR-BR-203)<br>0.59 (2026-12-31): BEH-BR-015: which services the code of a port finds (CCR-BR-179)<br>0.58 (2026-12-31): BEH-BR-012: `Bridger.baseOf`; BEH-BR-013: `configFrom` in place of `NextConfig`, and `StartOptions` also of `install` (CCR-BR-171)<br>0.57 (2026-12-31): `RealmHandle.retire` and `realms.open` say when a realm is on its way out (CCR-BR-170)<br>0.56 (2026-12-30): BEH-BR-013: `reconcile` fails with `ListNotApplied` (CCR-BR-168)<br>0.55 (2026-12-31): BEH-BR-013: `plugin`, `realms` and `audit`; what is done with one plugin is on its handle (CCR-BR-167)<br>0.54 (2026-12-30): BEH-BR-015: a host without a gate or an audit sink says so (CCR-BR-162)<br>0.53 (2026-12-30): BEH-BR-011: `timeouts` and `limits` in groups; BEH-BR-013: `awaitIdle` is of one realm, and `awaitSettled` is gone (CCR-BR-161)<br>0.52 (2026-12-30): BEH-BR-013: `PluginRef` takes a definition; `requireActive` with `dependents`; `declaredContributions` is on `link` alone (CCR-BR-158)<br>0.51 (2026-12-30): BEH-BR-013: `awaitIdle` fails with `SettleTimeout`, and a `RealmHandle` has one (CCR-BR-157)<br>0.50 (2026-12-30): BEH-BR-011: `arrange`; BEH-BR-013: `config` is an option of `replace`, a `RealmHandle` has a snapshot (CCR-BR-156)<br>0.49 (2026-12-30): BEH-BR-013: `removeAll` (CCR-BR-155)<br>0.48 (2026-12-30): BEH-BR-013: `replace` gives a handle; `InstallError` is all that `install` fails with (CCR-BR-154)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-beh-02) |

---

This file specifies how a host comes into existence and what it exposes:
`Bridger.layer` and `Bridger.make`, `BridgerOptions`, the application's own
services as `Bridger.base` declares them, the service keys and context references the package
defines, the complete `Host` interface, and how every mutating method carries
an `OperationOptions` and the GxP errors. It converts the SPEC.md section
"Host interface" (its signatures, `BridgerOptions`, the base-service paragraph
and the service keys); the semantics of the individual operations are
specified in the files that own them, named beside each member. This file
owns BEH-BR-009–016 and uses all eight.

Source: `packages/core/src/Bridger.ts`, which implements BEH-BR-009, 012 and
016 and the options `base`, `shared`, `config`, `concurrency`, `buildTimeout`,
`closeTimeout`, `drainTimeout`, `shutdownTimeout`, `onClose`, `attribution`, `auditTimeout`, `auditMessage`, `gateTimeout`, `fingerprintTimeout`, `staleFailureLimit`,
`listenerConcurrency`, `emitDepthCap`, `eventBuffer`, `resolutionTimeout`, `callLogTimeout`, `handoffTimeout` and `stallWarning` of BEH-BR-011, and
`packages/core/src/Host.ts`, which implements `install`, `remove`, `replace`,
`reconfigure`, `restart`, `disable`, `enable`, `retry`, `abort`, `retryCleanup` and `inspect` of a handle, and `plugin`, `realms`, `audit`, `reconcile`, `plan`, `requireActive`, `wake`, `link`, `use`, `useAll`, `lease`, `snapshot`, `changes`, `events`, `shutdown` and `awaitIdle` of BEH-BR-013, with `OperationOptions` on
each that changes something. The
other members and options are not implemented, and `BridgerOptions` does not accept
an option before it has an effect (CCR-BR-047).

## BEH-BR-009: Bridger.layer is the primary constructor; Bridger.make is its body

> **See:** [ADR-BR-001](../decisions/001-effect-v4-as-effect-system.md), [ADR-BR-009](../decisions/009-managedruntime-hosting.md)
> **Satisfies:** [URS-BR-001](../urs.md#urs-br-001-install-plugins-at-runtime-without-ordering-providers), [URS-BR-018](../urs.md#urs-br-018-host-plugins-from-code-that-does-not-use-effect)

```ts
// illustrative — not type-checked
// Bridger.Host is a service key: Context.Service<Bridger.Host, Host>, identifier "@bridger/core/Host".
Bridger.layer<EBase = never, const Requires extends readonly Port[] = readonly []>(options?: BridgerOptions<EBase, Requires>):
  Layer.Layer<Bridger.Host, EBase, IdentifiersOf<Requires>>
Bridger.make<EBase = never, const Requires extends readonly Port[] = readonly []>(options?: BridgerOptions<EBase, Requires>):
  Effect.Effect<Host, EBase, Scope.Scope | IdentifiersOf<Requires>>
```

```
REQUIREMENT: `Bridger.layer` MUST be the primary constructor of a host, and
             `Bridger.make` MUST be its body for code that already holds a
             `Scope`. Both MUST produce a host with identical behaviour.
```

```
REQUIREMENT: Closing the owning scope, or releasing the layer, MUST close
             every installed plugin through the shutdown path of
             12 — Shutdown and Hosting.
```

```
REQUIREMENT: Constructing a host MUST NOT install, build or start any
             plugin. A new host has an empty plugin set.
```

```
REQUIREMENT: When the layer of `base` fails to build, `Bridger.layer` and
             `Bridger.make` MUST fail with that failure, and no host MUST
             exist.
```

A layer is the Effect-native way to give a service a lifetime, so the host is
one: an application composes `Bridger.layer(...)` into its own layer graph,
or holds it through `ManagedRuntime` when it is not an Effect program
([12 — Shutdown and Hosting](./12-shutdown-and-hosting.md)). `make` exists for
scoped code and tests that do not want a layer.

**Settled here.** SPEC.md typed `Bridger.layer` as `Layer.Layer<Bridger.Host>`
with no error channel, while also requiring that "a base build failure fails
`Bridger.layer`". This specification gives both constructors the base
layer's error type `EBase` (default `never`), so the failure the SPEC.md
requires is representable in the type rather than surfacing as a defect.

## BEH-BR-010: Service keys and context references

> **See:** [ADR-BR-001](../decisions/001-effect-v4-as-effect-system.md)

```ts
// illustrative — not type-checked
// Context.Service keys (identifiers are exact)
Bridger.Host       // "@bridger/core/Host"            — the host, provided by Bridger.layer
Plugin.Runtime     // "@bridger/core/Plugin.Runtime"  — per activation, input of `build` (10)
Plugin.Config      // "@bridger/core/Plugin.Config"   — per activation, input of `build` (11)
                   //   shape { value: C without its volatile fields; current: Effect<C>; changes: Stream<C> }
Bridger.Events     // "@bridger/core/Events"          — typed event bus, a base service (16)

// Context.Reference values (identifiers and defaults are exact)
HeldPlugins        // "@bridger/core/HeldPlugins"   ReadonlyArray<Hold> ({ plugin: PluginId, isOver }), default: none (09, BEH-BR-088; leases)
CurrentTransition  // "@bridger/core/CurrentTransition"  Option<PluginId>, default: none (09, BEH-BR-088; builds, `load`, finalizers; exported for hand-offs like HeldPlugins)
ActivePlugin       // "@bridger/core/ActivePlugin"  Option<ActivePlugin> ({ pluginId, realm, report }), default: none (13, BEH-BR-119)
CurrentActor       // "@bridger/core/CurrentActor"  default: Actor.unattributed (22)
CurrentCorrelation // "@bridger/core/CurrentCorrelation"  default: none (22, BEH-BR-187)
HostLink           // "@bridger/core/HostLink"      Option<HostLink>, default: none (27, BEH-BR-250; set by the host in every fiber it runs plugin or callback code in)
```

```
REQUIREMENT: Each service key and context reference above MUST use exactly
             the identifier shown, and each reference MUST have exactly the
             default shown.
```

```
REQUIREMENT: `Plugin.Runtime` and `Plugin.Config` MUST be provided by the
             host to each `build` as part of its input, afresh for each
             activation. They MUST NOT appear in the host's static
             environment.
```

```
REQUIREMENT: `Bridger.Events` MUST be available to every plugin as a base
             service of the host, so that a plugin may list it in
             `requires` like any other key.
```

Fixed string identifiers are what make keys work across bundles
([01 — Plugin Definition](./01-plugin-definition.md), BEH-BR-006); a second
copy of `@bridger/core` loaded by a plugin must name the same services. The
references are read by the core for re-entrancy detection, ownership
reporting and attribution; their semantics are specified in the files named
beside them.

## BEH-BR-011: BridgerOptions and their defaults

> **See:** [ADR-BR-025](../decisions/025-deterministic-time-and-ids.md)
> **Satisfies:** [URS-BR-021](../urs.md#urs-br-021-know-who-changed-the-plugin-set-when-and-why)

```ts
// illustrative — not type-checked
interface BridgerOptions<EBase = never, Requires extends readonly Port[] = readonly []> {
  readonly requires?: Requires                         // the ports that must be there; default: none
  readonly base?: Base<EBase>                          // stable application services; default: none (BEH-BR-012)
  readonly shared?: readonly Context.Key<any, any>[]   // what plugins may provide in the default realm; default: anything (17, BEH-BR-146)
  readonly config?: ConfigSource                       // default: the ambient ConfigProvider (11)
  readonly timeouts?: {
    readonly build?: Duration.Input                    // buildTimeout: per build; default 60 seconds (05)
    readonly drain?: Duration.Input | "forever"        // drainTimeout: lease drain on stop, and the calls of a listener whose scope closes (16); default 30 seconds (09)
    readonly close?: Duration.Input | "forever"        // closeTimeout: closing one activation scope, and what an interrupted holder or call of a listener gets to end (16); default 30 seconds (06, BEH-BR-046)
    readonly shutdown?: Duration.Input                 // shutdownTimeout: host close; default 60 seconds (12)
    readonly audit?: Duration.Input                    // auditTimeout: per audit write; default 10 seconds (23)
    readonly gate?: Duration.Input | "forever"         // gateTimeout: per OperationGate.authorize; default 60 seconds (25)
    readonly fingerprint?: Duration.Input              // fingerprintTimeout: per ConfigFingerprinter call; default 5 seconds (22)
    readonly capability?: Duration.Input               // resolutionTimeout: per CapabilityPolicy decision; default 5 seconds (29)
    readonly callLog?: Duration.Input                  // callLogTimeout: per CallLog.record; default 1 second (29)
    readonly handoff?: Duration.Input                  // handoffTimeout: per handoff export, upgrade and import; default 5 seconds (34)
  }
  readonly limits?: {                                  // what an application seldom has to change
    readonly concurrency?: number | "unbounded"        // concurrent builds only; stops take no slot; default 4 (05, 06)
    readonly staleFailureLimit?: number                // consecutive discarded stale build failures that raise `build-flapping`; default 3 (05, BEH-BR-039)
    readonly listenerConcurrency?: number              // default bound on one listener's invocations in flight, on `parallel` fan-out, and on the calls of one listener, extension or rule that are left behind; default 64 (16, BEH-BR-141, 142)
    readonly emitDepthCap?: number                     // the deepest nest of listener re-dispatches; default 16 (16, BEH-BR-144)
    readonly eventBuffer?: number                      // events PubSub capacity; default 1024 (13)
    readonly stallWarning?: Duration.Input | "never"   // waiting-too-long report; default 30 seconds (13)
  }
  readonly arrange?: readonly Arrangement[]            // what the application makes of the entries of registries (19, BEH-BR-163)
  readonly onClose?: (report: CloseReport) => Effect.Effect<void>   // (12)
  readonly attribution?: {                             // (22)
    readonly require?: boolean                         // default false
    readonly requireReason?: readonly Operation[]      // default []
  }
  readonly interceptions?: readonly Interception<any>[]                // for every plugin of every realm; default [] (17, BEH-BR-151)
  readonly mandatoryInterceptions?: readonly MandatoryInterception<any>[]          // host-wide mandatory interceptions; default [] (28)
  readonly interceptionCatalog?: readonly NamedInterception<any>[]  // interceptions a desired list names by id; default [] (18, BEH-BR-153)
}

// The only way to a Base: branded, so that no literal passes for one.
Bridger.base<const Provides extends Keys, E = never>(given: {
  readonly provides: Provides                          // the key of each service, plain or with a contract version (26)
  readonly build: Layer.Layer<IdentifiersOf<Provides>, E>
}): Base<E>

type ConfigSource = ConfigProvider.ConfigProvider | ((plugin: PluginId) => Effect.Effect<unknown, unknown>)
```

```
REQUIREMENT: An omitted option MUST take exactly the default shown. A host
             constructed with no options MUST behave as if every default
             were given explicitly.
```

```
REQUIREMENT: Construction MUST reject an option value outside its domain —
             a `concurrency` that is not a positive integer or "unbounded";
             a `staleFailureLimit`, `eventBuffer`, `listenerConcurrency` or `emitDepthCap` that is not a positive integer; a
             `buildTimeout`, `shutdownTimeout`, `auditTimeout`,
             `fingerprintTimeout`, `resolutionTimeout`, `callLogTimeout` or
             `handoffTimeout` that is not a positive finite duration ("forever" is
             accepted by none of them); a `base` whose `provides` breaks a
             rule for a list of keys (01 — Plugin Definition, BEH-BR-003
             (b), (c), (j) and (k)); a
             `drainTimeout`, `closeTimeout`, `gateTimeout` or `stallWarning` that is
             neither a positive finite duration nor its named keyword; a
             `interceptionCatalog` entry with an empty id, or two entries with
             one id (18 — Reconciliation and Confluence, BEH-BR-153) — by failing with a defect that names the option, before
             the layer of `base` is built. A service that `provides` lists
             and `build` did not yield can be found only once the base is
             built: construction MUST then fail with a defect that names
             the option and the `ServiceId`, before the host is provided
             and before any plugin is installed.
```

```
REQUIREMENT: Construction MUST fail with a defect that names the option when
             `BridgerOptions`, or its `attribution`, `timeouts` or `limits`, has a name that is not
             shown above. A name whose value is `undefined` MUST count as
             absent (CCR-BR-131).
```

```
REQUIREMENT: `requires` MUST take the keys of ports that the host reads
             (BEH-BR-015), and only those. Each MUST be in the requirements
             of `Bridger.layer` and `Bridger.make`. For a caller that
             bypasses the types, construction MUST fail with a defect that
             names the key when the environment does not have it, or when
             it is no such port, before the layer of `base` is built
             (CCR-BR-130).
```

```
REQUIREMENT: `drainTimeout: "forever"`, `closeTimeout: "forever"` and
             `gateTimeout: "forever"` MUST be accepted only when stated
             explicitly; no default and no
             computed value may produce either.
```

The names in the comments, such as `buildTimeout` for `timeouts.build`, are those that the
other files of this specification and of its companions use for the same value. Until
CCR-BR-161 each was an option of its own, and nine time limits stood between what an
application has to decide.

Each option bounds something that could otherwise hang or grow without limit,
and each is specified where it acts. Rejecting an out-of-domain value at
construction matters because the failure modes are silent otherwise: a
`concurrency` of `0` would let no plugin ever build, a `NaN` timeout would
compare false and never fire, and either would surface as a host that simply
never becomes idle.

**Settled here.** SPEC.md gave defaults but no rule for invalid values. This
specification rejects them at construction with a defect rather than clamping
them, because a clamped value is a configuration the operator did not ask
for, and because a misconfigured host is a programming error, not a
recoverable condition. `attribution`, `auditTimeout`, `gateTimeout` and
`fingerprintTimeout` are new options from the GxP hooks
([22](../behaviors/22-attributable-operations.md),
[23](../behaviors/23-audit-sink-and-record.md),
[25](./25-operation-gate.md)); a gate that times out is treated as a refusal,
so approvals are meant to be obtained before the call, not by holding it open.
`fingerprintTimeout` (CCR-BR-014) bounds the `ConfigFingerprinter` at step 4a
of [22](../behaviors/22-attributable-operations.md) (BEH-BR-188); it has no
"forever", because a fingerprint is computed by the consumer's own code and a
port that does not answer within a bounded time fails the call closed.
`mandatoryInterceptions`, `resolutionTimeout` and `callLogTimeout` (CCR-BR-018,
[28](./28-plugin-principal-and-mandatory-policy.md),
[29](./29-capability-grants-and-call-log.md)) and `handoffTimeout`
(CCR-BR-019, [34](./34-state-handoff.md)) follow the same rule: none of the
timeouts has "forever". `interceptionCatalog` (CCR-BR-025,
[18](./18-reconciliation-and-confluence.md)) names mandatory interceptions by
id so that a desired list can cite them as data.

## BEH-BR-012: Base services are declared as those of a plugin are

> **Invariant:** [INV-BR-001](../invariants.md#inv-br-001-one-provider-per-service-key-per-realm)
> **See:** [ADR-BR-003](../decisions/003-one-provider-per-key-per-realm.md)
> **Satisfies:** [URS-BR-001](../urs.md#urs-br-001-install-plugins-at-runtime-without-ordering-providers)

```
REQUIREMENT: Services supplied through `base` MUST be available to every
             plugin in the default realm's resolution scope from the moment
             the host exists, and MUST be listed in
             `HostSnapshot.availableServiceIds`.
```

```
REQUIREMENT: A plugin MUST NOT provide a key K that `base` provides when K
             resolves, for that plugin, in the default realm's resolution
             scope — scopeOf(R, K) = "default" for its realm R
             (17 — Realms and Interception, BEH-BR-146). `install` MUST
             reject such a definition with
             `DuplicateProvider { serviceId, provider: "base" }`.
```

```
REQUIREMENT: A plugin installed in a realm R that isolates a key K that
             `base` provides MAY provide K. It occupies R's own provider
             slot for K; the base service stays the default realm's
             provider of K and is invisible inside R (BEH-BR-146).
```

```
REQUIREMENT: The host-owned keys `Bridger.Host` and `Bridger.Events`
             (BEH-BR-010) MUST be base services of every host and of every
             resolution scope. A plugin MUST NOT provide them in any scope,
             and a realm MUST NOT isolate them: `defineRealm` MUST refuse such
             a realm with `InvalidRealm` (17 — Realms and Interception,
             BEH-BR-145).
```

```
REQUIREMENT: `base` MUST be made with `Bridger.base({ provides, build })`,
             whose type MUST reject, as a compile error, a `build` that does
             not yield every service in `provides`. A base service MUST
             follow the rules for the services of a plugin: a consumer that
             asks with another key object of the same `ServiceId` gets a
             `KeyMismatch` (01 — Plugin Definition, BEH-BR-006), and one
             that requires a contract is installed only when the version
             that `provides` states fits (26 — Versioned Contracts).
```

```
REQUIREMENT: Only the services that `provides` lists are base services. What
             `build` yields besides MUST be out of reach of every plugin and
             of `use`, `useAll` and `lease`, and the host MUST log a warning
             that names it.
```

```
REQUIREMENT: The layer of `base` MUST be built in the host scope before any
             plugin starts, and MUST be released only after every plugin has
             stopped. The host MUST NOT finalise what the layer only holds,
             as one made with `Layer.succeed` does: that stays the caller's
             to release.
```

Base services are the stable part of the application: a database pool, a
logger, a `ContributionRegistry` many plugins contribute to. They cannot be
replaced by a plugin because dependents capture one provider identity and
removal ordering needs an unambiguous owner; a base service has no plugin to
order.

**Settled here (CCR-BR-032).** The rule against providing a base key is a
rule of one resolution scope, not of the host. A realm that isolates a key
has its own provider slot for it, and that is how a tenant realm gets its
own `Database` while the default realm keeps the application's
(17 — Realms and Interception, BEH-BR-146, Settled (2)). Before CCR-BR-032
this behaviour forbade it outright and so contradicted file 17. Two keys are
not the application's to divide: the host itself and its event bus. A realm
that isolated `Bridger.Events` would let a plugin in it provide a second bus,
and one that isolated `Bridger.Host` would let a plugin in it provide a host
of its own; both break [INV-BR-020](../invariants.md#inv-br-020-a-realm-changes-resolution-only)
(one host scope, one event bus), so `defineRealm` refuses them.

The base is a layer for its lifecycle: it is acquired before the first plugin
needs it and released after the last plugin that used it has stopped, so no
plugin's finalizer ever runs against a closed base resource. An application
that holds its services already wraps them in `Layer.succeed`, and goes on
managing them itself.

**Settled here (CCR-BR-113).** An Effect `Context` keeps the identifier of a
service and not its key object. A base that is only a context or a layer can
therefore not tell the host which key it meant, and a second copy of a key
would be served a service of a shape nobody compared. So the base says what it
provides, in the same words as a plugin: `provides` and `build`. That list is
also where a base states the contract versions it has, so no second option is
needed for them. A service that is built but not listed is a warning and not a
defect: it is often the inner part of a larger layer.

```
REQUIREMENT: `Bridger.baseOf([key, service], …)` MUST make a base of services that are
             there already, each under the key object, or the contract, that it is given with; a service
             that does not have the shape of its key MUST be a compile error. The host MUST
             NOT release them (CCR-BR-171).
```

## BEH-BR-013: The Host interface

> **See:** [ADR-BR-008](../decisions/008-error-taxonomy.md), [ADR-BR-012](../decisions/012-intent-and-linearization.md)
> **Satisfies:** [URS-BR-001](../urs.md#urs-br-001-install-plugins-at-runtime-without-ordering-providers), [URS-BR-002](../urs.md#urs-br-002-remove-or-replace-a-plugin-safely-while-it-is-in-use)

```ts
// illustrative — not type-checked
// G abbreviates the GxP errors every mutating operation adds (BEH-BR-014):
//   Unattributed | ReasonRequired | AuditUnavailable | OperationRejected
interface Host {
  // — mutating operations —
  install<Raw>(plugin: Plugin.Configured<Raw>, options?: InstallOptions<NoInfer<Raw>>):
    Effect.Effect<PluginHandle, InstallError>     // 03
  install(plugin: Plugin.Any | LazyPluginDefinition, options?: InstallOptions):
    Effect.Effect<PluginHandle, InstallError>     // 01, 27
  plugin<Raw = unknown>(ref: PluginRef | Plugin.Configured<Raw>): PluginHandle<Raw>              // 03, BEH-BR-024; asks and changes nothing
  reconcile<Mode extends "fail" | "report" | "undo" = "fail">(list: string, desired: readonly DesiredPlugin[],
      options?: ReconcileOptions<Mode>):                                      // for one realm: here the "default" one
    Effect.Effect<ReconcileReport, Unattributed | ReasonRequired | AuditUnavailable | PlanStale | HostClosed
      | (Mode extends "fail" ? ListNotApplied : never)
      | (Mode extends "undo" ? ApplyRolledBack | PartialApply | WouldDeadlock : never)>          // 18, 32; gate refusals are per entry
  readonly realms: {
    open(id: string, options: RealmOptions, operation?: OperationOptions):                       // the operation "defineRealm"
      Effect.Effect<RealmHandle, InvalidRealm | RealmMismatch | RealmRetiring | HostClosed | G>                  // 17, BEH-BR-145
    get(id: string): Effect.Effect<RealmHandle, UnknownRealm>                                    // 17, BEH-BR-147; not mutating
  }
  readonly audit: {
    acknowledge(options: { readonly context: OperationContext & { readonly reason: string } }):  // the operation "acknowledgeAuditDegraded"
      Effect.Effect<void, HostClosed | G>                                                        // 23
    offerCallEntry(entry: OfferedCallEntry, options?: { readonly onFailure?: "drop" | "refuse" }):
      Effect.Effect<void, CallLogUnavailable | InvalidCallEntry>                                 // 29; not mutating
    }
  shutdown(options?: OperationOptions & { readonly timeout?: Duration.Input }):
    Effect.Effect<CloseReport, Unattributed | ReasonRequired | WouldDeadlock>   // 12; never gated, never blocked by the
                                                                 // latch or by an unwritable record

  // — observation and diagnostics (not mutating) —
  readonly snapshot: Effect.Effect<HostSnapshot>                                                 // 04
  readonly changes: Stream.Stream<HostSnapshot>                                                  // 04
  readonly events: Stream.Stream<HostEvent>                                                      // 13
  awaitIdle(options?: { readonly timeout?: Duration.Input; readonly plugins?: readonly PluginRef[]; readonly everyRealm?: boolean }):
    Effect.Effect<HostSnapshot, SettleTimeout | WouldDeadlock | HostClosed>                      // 05, BEH-BR-040
  requireActive(refs: readonly PluginRef[], options?: { readonly timeout?: Duration.Input; readonly dependents?: boolean }):
    Effect.Effect<void, NotActive | WouldDeadlock | HostClosed>                                  // 05, BEH-BR-040
  plan(list: string, desired: readonly DesiredPlugin[], options?: PlanningOptions):
    Effect.Effect<ReconcilePlan, HostClosed | RealmRetiring>                                     // 32; read-only
  wake(trigger: LazyTrigger, options?: { readonly context?: { readonly correlationId?: string } }):
    Effect.Effect<WakeReport, HostClosed>                                                        // 27
  readonly link: HostLink                                                                        // 27, BEH-BR-250

  // — leases (not mutating) —
  use<Service, A, E, R>(key: Context.Key<any, Service>, run: (service: Service) => Effect.Effect<A, E, R>,
    options?: { readonly timeout?: Duration.Input }):
    Effect.Effect<A, E | ServiceUnavailable | KeyMismatch | LeaseRevoked | LeaseTimeout
      | ResolutionRefused, R>                                                                    // 09, 29
  useAll<Ks extends Readonly<Record<string, Context.Key<any, any>>>, A, E, R>(keys: Ks,
    run: (services: ServicesOf<Ks>) => Effect.Effect<A, E, R>,
    options?: { readonly timeout?: Duration.Input }):
    Effect.Effect<A, E | ServiceUnavailable | KeyMismatch | LeaseRevoked | LeaseTimeout
      | ResolutionRefused, R>                                                                    // 09, 29
  lease<Ks extends Readonly<Record<string, Context.Key<any, any>>>>(keys: Ks):
    Effect.Effect<ServicesOf<Ks>, ServiceUnavailable | KeyMismatch | ResolutionRefused,
      Scope.Scope>                                                                               // 09, 29
}

// One realm of the host (17, BEH-BR-147). Its members are those of Host with the same names, for the plugins and
// services of that realm: a bare string means that realm, and a PluginId of another one is a defect. Those that need the realm to be there, `install`, `reconcile`,
// `requireActive`, `use`, `useAll` and `lease`, also fail with UnknownRealm. `install`, `reconcile` and `realms.open` fail with RealmRetiring once `retire` has begun.
interface RealmHandle extends Pick<Host, "install" | "plugin" | "reconcile" | "requireActive" | "wake" | "use" | "useAll" | "lease"> {
  readonly id: string
  readonly snapshot: Effect.Effect<RealmSnapshot, UnknownRealm>   // 17, BEH-BR-149
  readonly changes: Stream.Stream<RealmSnapshot>
  awaitIdle(options?: { readonly timeout?: Duration.Input; readonly plugins?: readonly PluginRef[] }):   // 05, BEH-BR-040: of the plugins of this realm
    Effect.Effect<RealmSnapshot, SettleTimeout | WouldDeadlock | HostClosed | UnknownRealm>
  retire(options?: RetireOptions): Effect.Effect<void, UnknownRealm | RealmInUse | HostClosed | G>         // 33, BEH-BR-335; the operation "retireRealm"
}

// The one name of a plugin (17, BEH-BR-147). A Schema.
interface PluginId { readonly id: string; readonly realm: string }
// An id, or what has one, such as a definition. Without a realm: that which is asked, "default" for the host (CCR-BR-158).
type PluginRef = string | { readonly id: string; readonly realm?: string }

interface OperationOptions { readonly context?: OperationContext }                              // 22

// What a call does when `drain` has passed and leases are still held (08, BEH-BR-074).
//   "abort":  the stop is undone, with all that stopped for the call; only where a provider or the parent stops too it is parked
//   "park":   the plugin stays "stopping" and refuses new callers
//   "revoke": whoever still holds a lease is interrupted, and the call goes on; when one of them does not end in time, the plugin is parked
// The first two fail with DrainTimeout, and interrupt nobody. The third fails with it only for a holder that does not end.
type OnDrainTimeout = "abort" | "park" | "revoke"

interface StopOptions extends OperationOptions {
  readonly drain?: Duration.Input | "forever"   // once for the whole call (default: BridgerOptions.drainTimeout) (06, 09)
  readonly onDrainTimeout?: OnDrainTimeout      // default "abort"
}

// What a plugin is configured with from now on (11, BEH-BR-101).
interface OwnConfig<Raw = unknown> { readonly config: Raw; readonly configFrom?: never }                     // all of the new one, in the encoded form
interface ConfigFrom<Place extends "source" | "current"> { readonly configFrom: Place; readonly config?: never }   // what the host's ConfigSource has, or what the plugin has now
type ReconfigureOptions<Raw = unknown> = (OwnConfig<Raw> | ConfigFrom<"source">) & StopOptions & StartOptions

// Of a call after which the plugin is to run: `install`, `replace`, `restart`, `reconfigure`, `enable` and `retry` (08, BEH-BR-068).
interface StartOptions { readonly onFailure?: "fail" | "report" }   // default "fail"

interface ReplaceOptions extends StopOptions, StartOptions {        // `onFailure` not with `rollback`
  readonly rollback?: Plugin.Any                // put in place, once, should the new definition fail to start; the call then waits for the build and for the dependents (07, BEH-BR-049)
  readonly cold?: boolean                       // skip a handoff (34, BEH-BR-353); default false
}

interface HandoffCallOptions { readonly cold?: boolean }  // 34, BEH-BR-353; default false
// ReconcileOptions (18, BEH-BR-153) also carries `cold?: boolean`, applied to every
// replace and restarting reconfigure the reconcile issues (34, BEH-BR-353)

type ServicesOf<Ks extends Readonly<Record<string, Context.Key<any, any>>>> =
  { readonly [N in keyof Ks]: Ks[N] extends Context.Key<any, infer S> ? S : never }
```

```
REQUIREMENT: The host MUST expose exactly the members above, with the error
             unions shown. The semantics of each member are those of the
             behaviour file named in its trailing comment.
```

```
REQUIREMENT: This behaviour MUST be the single source of every `Host`
             member's parameters and error union, and 03 — Installation,
             BEH-BR-024, that of every `PluginHandle` member. A signature
             repeated in another behaviour file MUST equal the one there;
             where one differs, the source governs and the copy is a defect
             of that file.
```

```
REQUIREMENT: What can be done with one plugin MUST be a member of its handle alone, and neither of
             `Host` nor of `RealmHandle` (ADR-BR-059). Where a text of this package or of a companion says
             `Host.<operation>` or `host.<operation>(ref, …)` of `remove`, `replace`, `reconfigure`,
             `restart`, `disable`, `enable`, `retry`, `abort`, `retryCleanup` or `inspect`, it means that
             operation of `host.plugin(ref)`; `Host.controls` and `Host.offerCallEntry` are members of `Host.audit`.
             `defineRealm`, `retireRealm` and `acknowledgeAuditDegraded` are the names of the operations
             of `realms.open`, `RealmHandle.retire` and `audit.acknowledge` in approvals, records and
             `requireReason`. A `reconcile` that a companion writes with a
             `scope` is one of the list of that name, and it means `onFailure: "undo"` where it says
             `atomic`, and else "report". The defect of an option that does not exist MUST name the member
             (CCR-BR-167).
```

```
REQUIREMENT: Every member of `Host` that names a plugin MUST take a
             `PluginRef`. A bare string MUST mean the plugin of that ID in
             the "default" realm, and on a `RealmHandle` the one in its
             realm (CCR-BR-086). Two plugins with the same ID in different realms MUST be
             distinct plugins for every operation, and for every check that
             names plugins, `WouldDeadlock` included (09 — Leases,
             BEH-BR-088; CCR-BR-036).
```

```
REQUIREMENT: An error that names a plugin of the host by `id` MUST carry its
             `realm` beside it, also where a table or an excerpt of another
             file shows `id` alone. `InvalidDefinition` is the exception: it
             names a definition, which has no realm.
```

```
REQUIREMENT: `Bridger.Host` MUST name both the service key and the interface
             above, so that a function can take a `host: Bridger.Host`.
```

```
REQUIREMENT: Every named error MUST be a `Schema.TaggedError` that carries
             identifiers and messages only — never configuration values,
             keys, fibers or raw causes.
```

`InstallOptions`, `PluginHandle`, `InstallError` and `DefinitionError` are specified in
[03 — Installation](./03-installation.md); `HostSnapshot`, `PluginSnapshot` and
`PluginState` in [04 — States and Snapshots](./04-states-and-snapshots.md).
The library's leverage sits behind `install`, `remove` and `replace`: callers
never order providers, dependents or finalizers themselves. `use`, `useAll`
and `lease` carry no `HostClosed`: after shutdown begins every provider is
stopping or gone, and they fail with `ServiceUnavailable`
([09 — Leases](./09-leases.md)).

`replace` and `reconfigure` name the next configuration in the same words, so
that no call says it by leaving something out: a replacement ends the plugin's
own configuration, and a caller who forgot that would put the source's values
in place unseen. Only a plugin that is known to have no schema needs no second
argument.

**Settled here.** The error unions differ from SPEC.md in eight places, each to
make a reachable outcome representable rather than leave it to a defect or to
a silent success:

1. `replace` adds `UnknownPlugin` (replacing an ID that is not installed has
   no other error to report; the settled legality table of
   [08 — Operation Legality](./08-operation-legality.md) requires it).
2. `restart`, `disable` and `reconfigure` add `Superseded`, because the
   settled legality table lets a later `remove` (and, for `restart` and
   `reconfigure`, a later `replace` or `disable`, and for `reconfigure` a
   later `reconfigure` with a different value) supersede them.
3. `replace`, `restart`, `disable` and `reconfigure` add `CleanupError`:
   each stops an activation, and when that stop's cleanup fails the plugin
   ends `failed` with phase `cleanup` ([07 — Replacement and
   Reactivation](./07-replacement-and-reactivation.md)). Reporting success to
   a caller whose stop leaked a resource would hide the leak (RSK-BR-009).
4. `reconfigure` adds `DrainTimeout` and `WouldDeadlock`, as
   [11 — Configuration](./11-configuration.md) also settles.
5. `awaitIdle` and `inspect` add `HostClosed`; `use`, `useAll` and `lease`
   of a `RealmHandle` add `UnknownRealm` for a realm that is gone; `retry`, `enable`,
   `reconfigure` and `defineRealm` gain a parameter that extends
   `OperationOptions`, and so do `reconcile`'s `ReconcileOptions`, with
   the union fixed by [18 — Reconciliation and
   Confluence](./18-reconciliation-and-confluence.md) (gate refusals are
   reported per entry in `ReconcileReport.rejected`, never as an error of the
   call); every other mutating operation adds the GxP errors (BEH-BR-014).
6. `retry` and `enable` add `WouldDeadlock` (CCR-BR-008): either can wait
   for a running system stop of the plugin it names (08 — Operation
   Legality, BEH-BR-073), and a call from a fiber that holds that plugin
   would wait for itself ([09 — Leases](./09-leases.md), BEH-BR-088).
7. `install`, `replace` and `reconfigure` add `ConfigFingerprintUnavailable`
   (CCR-BR-014): when a `ConfigFingerprinter` is wired, `install` with
   `config`, and `replace` and `reconfigure` with a value, ask it for fingerprints before the
   gate, and a port that fails, times out or answers outside its contract
   fails the call closed ([22 — Attributable
   Operations](../behaviors/22-attributable-operations.md), BEH-BR-188, step
   4a; [ADR-BR-039](../decisions/039-config-fingerprint-port.md)). For
   `reconcile` it is a per-entry failure reported in the report, not an error
   of the call ([18 — Reconciliation and
   Confluence](./18-reconciliation-and-confluence.md)). The host also gains
   `controls`, a read-only observation of its wiring, its GxP limits and
   its audit position ([24 — Time, Identifiers and
   Sequence](./24-time-ids-and-sequence.md), BEH-BR-212); it has no error,
   and it stays readable after the host has closed.
8. The host gains `offerCallEntry` (CCR-BR-026): a companion's way to put an
   entry of its own — a remote crossing, a boundary refusal, a revocation —
   into the wired `CallLog` under the same queue and failure policy as
   core's entries ([29 — Capability Grants and Call
   Log](./29-capability-grants-and-call-log.md), BEH-BR-280). It is not a
   mutating operation: it changes no plugin and writes no audit record.
   No error union of a mutating operation changes for the `RefusalList`
   ([28 — Plugin Principal and Mandatory
   Policy](./28-plugin-principal-and-mandatory-policy.md), BEH-BR-267),
   whose refusals are reported as `OperationRejected`.

**Settled here (CCR-BR-032).** The owning files had drifted from this
interface in six places, so that `cold: true` could not be passed through
the interface that called itself canonical. The interface now carries what
the owning files had added: `restart` and `reconfigure` take
`HandoffCallOptions` (34 — State Handoff, BEH-BR-353), and so does
`PluginHandle.restart`; `reconcile` adds `ApplyRolledBack` and
`PartialApply`, raised only with `onFailure: "undo"` (32 — Generic Gate and Plan,
BEH-BR-324). The owning files now carry what only this interface had:
`install` adds `ConfigFingerprintUnavailable` in 03 and `reconfigure` in 11
(item 7 above), and `use`, `useAll` and `lease` add `ResolutionRefused` in
09 (29 — Capability Grants and Call Log, BEH-BR-274). `defineRealm` adds
`InvalidRealm` for a realm that isolates a host-owned key (BEH-BR-012;
17 — Realms and Interception, BEH-BR-145).

**Settled here (CCR-BR-047, CCR-BR-048).** `snapshot` and `controls` were
functions without parameters beside `changes` and `events`, which are values. An Effect is already a
description of a read, so it is a value too.

## BEH-BR-014: Every mutating operation takes OperationOptions and reports the GxP errors

> **Invariant:** [INV-BR-025](../invariants.md#inv-br-025-no-mutation-proceeds-without-required-attribution), [INV-BR-027](../invariants.md#inv-br-027-a-refused-or-unauditable-mutation-changes-nothing)
> **See:** [ADR-BR-029](../decisions/029-attributable-mutations.md), [ADR-BR-030](../decisions/030-audit-sink-port.md), [ADR-BR-032](../decisions/032-operation-gate.md)
> **Satisfies:** [URS-BR-021](../urs.md#urs-br-021-know-who-changed-the-plugin-set-when-and-why), [URS-BR-023](../urs.md#urs-br-023-prevent-a-change-that-cannot-be-recorded), [URS-BR-024](../urs.md#urs-br-024-require-approval-before-a-regulated-change)
> **Risk:** [RSK-BR-004](../gxp/03-risk-assessment.md#rsk-br-004), [RSK-BR-005](../gxp/03-risk-assessment.md#rsk-br-005), [RSK-BR-014](../gxp/03-risk-assessment.md#rsk-br-014)

```ts
// illustrative — not type-checked
type Operation =
  | "install" | "remove" | "replace" | "retry" | "reconfigure" | "restart"
  | "disable" | "enable" | "reconcile" | "defineRealm" | "retireRealm" | "shutdown"
  | "acknowledgeAuditDegraded" | "abort" | "retryCleanup"

interface Actor { readonly id: string; readonly kind: "user" | "service" | "system"; readonly display?: string }
interface OperationContext {
  readonly actor: Actor
  readonly reason?: string
  readonly correlationId?: string
  readonly annotations?: Annotations   // typed labels (30 — Operation Context Annotations, BEH-BR-289)
}
interface OperationOptions { readonly context?: OperationContext }
```

```
REQUIREMENT: The Host method of every `Operation` MUST accept an
             `OperationContext`, either through options that extend
             `OperationOptions` or through a trailing `OperationOptions`
             parameter, as shown in BEH-BR-013.
```

```
REQUIREMENT: The error union of every mutating operation MUST include
             `Unattributed | ReasonRequired | AuditUnavailable |
             OperationRejected`, except `reconcile`, whose union is fixed by
             18 — Reconciliation and Confluence, and `shutdown`, whose
             union is `Unattributed | ReasonRequired | WouldDeadlock`
             because it MUST NOT be gated or blocked by the audit latch or
             by an unwritable audit record, and fails `WouldDeadlock` only
             from a build, `load` or finalizer fiber (12 — Shutdown and
             Hosting, BEH-BR-105).
```

```
REQUIREMENT: `snapshot`, `changes`, `events`, `awaitIdle`,
             `requireActive`, `inspect`, `controls`, `plan`, `offerCallEntry`,
             `use`, `useAll` and `lease` are not mutating operations. They
             MUST NOT require attribution, consult the `OperationGate`, or
             write audit records.
```

```
REQUIREMENT: `wake` is neither mutating nor read-only: it MUST NOT require
             attribution, take an `OperationContext` or consult the
             `OperationGate`, and it writes no record of its own; the
             transitions it causes are system transitions, recorded as
             `lazy-triggered` roots carrying the `correlationId` of its
             options when one is given (27 — Manifest and Lazy Activation,
             BEH-BR-248; 22 — Attributable Operations, BEH-BR-190).
```

```
REQUIREMENT: A call that takes options MUST fail with a defect that names
             the call and the option when they have a name that this call
             does not read, before anything else is done for it: nothing is
             asked, recorded or changed. `drain` given to `enable` is such a
             name. This holds for the calls of `Host`, `RealmHandle`,
             `PluginHandle`, `Plugin.Runtime` and `ContributionRegistry`, and
             a name whose value is `undefined` MUST count as absent
             (CCR-BR-131).
```

**Settled here (CCR-BR-131).** It is a defect and not a typed error, as for an
option outside its domain (BEH-BR-011): the program is wrong, and no caller
can do anything about it at run time. An entry of a list is data and is
rejected instead (18, BEH-BR-153).

The rules these hooks enforce — the order of the attribution, latch, gate and
`requested`-record checks, the one-terminal-record rule, and what each GxP
error means — are specified in
[22 — Attributable Operations](../behaviors/22-attributable-operations.md),
[23 — Audit Sink and Record](../behaviors/23-audit-sink-and-record.md) and
[25 — Operation Gate](./25-operation-gate.md), and are not repeated in this
or any other lifecycle file. When a caller supplies no `correlationId`, the
host generates one with `IdGenerator`, so every audit record carries one
([22](../behaviors/22-attributable-operations.md)). What this file fixes is the surface: there is no
mutating method that cannot be attributed, and no mutating method whose type
hides that it can be refused for an attribution, audit or approval reason.

## BEH-BR-015: Optional GxP ports are resolved once, at construction

> **Invariant:** [INV-BR-026](../invariants.md#inv-br-026-an-unwired-sink-or-gate-changes-nothing)
> **See:** [ADR-BR-030](../decisions/030-audit-sink-port.md), [ADR-BR-032](../decisions/032-operation-gate.md), [ADR-BR-025](../decisions/025-deterministic-time-and-ids.md), [ADR-BR-039](../decisions/039-config-fingerprint-port.md)
> **Risk:** [RSK-BR-014](../gxp/03-risk-assessment.md#rsk-br-014), [RSK-BR-006](../gxp/03-risk-assessment.md#rsk-br-006)

```
REQUIREMENT: The host MUST read `AuditSink`, `OperationGate`,
             `ConfigFingerprinter`, `AccessPolicy`
             (`@bridger/core/AccessPolicy`), `RefusalList`
             (`@bridger/core/RefusalList`), `CapabilityPolicy`
             (`@bridger/core/CapabilityPolicy`), `CallLog`
             (`@bridger/core/CallLog`) and `EntitlementView`
             (`@bridger/core/EntitlementView`) with `Effect.serviceOption`
             from the environment in which `Bridger.layer` or `Bridger.make`
             runs, once, at construction. It MUST NOT re-resolve them for
             the lifetime of the host, and none of them MAY appear in the
             requirements of `Bridger.layer` or `Bridger.make` unless
             `requires` names it (BEH-BR-011). The
             `CallLog` fields `onFailure` and `queue` MUST be read and
             checked at the same moment (29 — Capability Grants and Call
             Log, BEH-BR-279).
```

```
REQUIREMENT: The code of `AuditSink`, `OperationGate`, `ConfigFingerprinter`,
             `CapabilityPolicy`, `CallLog` and `onClose` MUST find the
             services of that environment, without those of the ports
             that this host alone reads, and MUST NOT find a service of
             whoever caused it to run (CCR-BR-179).
```

Until then such code ran with the services of its caller, so a gate could work for one caller and die for the next.

```
REQUIREMENT: The context references `CurrentPlugin`
             (`@bridger/core/CurrentPlugin`; its key is not exported for
             providing; default none), `CurrentAnnotations`
             (`@bridger/core/CurrentAnnotations`; default
             `Annotations.empty`) and `CurrentCall`
             (`@bridger/core/CurrentCall`; default none) are set only by the
             host (28 — Plugin Principal and Mandatory Policy, BEH-BR-257;
             29 — Capability Grants and Call Log, BEH-BR-277;
             30 — Operation Context Annotations, BEH-BR-292).
             `CurrentCorrelation` (`@bridger/core/CurrentCorrelation`;
             default none) is set by the host for the work of a call and by
             any code through `CurrentCorrelation.with` (22 — Attributable
             Operations, BEH-BR-187).
```

```
REQUIREMENT: The host MUST obtain identifiers from the `IdGenerator` service
             and time from Effect's `Clock`, as resolved at construction
             (24 — Time, Identifiers and Sequence).
```

```
REQUIREMENT: `HostSnapshot.audit.state` MUST be "unwired" when no `AuditSink`
             was resolved, and never otherwise, for the host's whole lifetime.
```

```
REQUIREMENT: A host constructed without an `AuditSink`, without an
             `OperationGate` or without a `ConfigFingerprinter` MUST behave,
             in every lifecycle respect, exactly as a host for which those
             ports do not exist. Without a `ConfigFingerprinter`, step 4a
             of BEH-BR-188 MUST be skipped and `configChange` MUST carry
             paths only (22 — Attributable Operations).
```

**Settled here.** SPEC.md predates the GxP ports and so says nothing about
when they are read. This specification reads them once, at construction.
Resolving them per call would let a host be audited for part of its life and
not for the rest, with nothing in the record showing where the gap began
(RSK-BR-006); and a gate that could appear or vanish between calls would make
"cannot be bypassed through the Host it guards" untestable (RSK-BR-014). A
host's wiring is therefore a fixed fact of that host, reported in its
snapshot. The `ConfigFingerprinter` (CCR-BR-014,
[ADR-BR-039](../decisions/039-config-fingerprint-port.md)) is read under the
same rule, for the same reason: fingerprints that appeared on some changes
and not on others would leave approvals bound to some values and not to
others with nothing showing why. Which ports are wired is also reported by
`Host.audit.controls` (24 — Time, Identifiers and Sequence, BEH-BR-212). The
policy ports of [28](./28-plugin-principal-and-mandatory-policy.md) and
[29](./29-capability-grants-and-call-log.md) (CCR-BR-018) and the
`EntitlementView` of [10](./10-runtime-failure-and-health.md), BEH-BR-089
(CCR-BR-020), are read under the same rule.

```
REQUIREMENT: A host that is made without an `OperationGate` or an `AuditSink` MUST say so in one
             line of the log, at the level of information: one that the application has provided beside it
             does not reach it, and only `requires` has the compiler see that (CCR-BR-162).
```

## BEH-BR-016: Each host has a distinct hostId

> **Invariant:** [INV-BR-024](../invariants.md#inv-br-024-time-and-identifiers-come-only-from-services)
> **See:** [ADR-BR-025](../decisions/025-deterministic-time-and-ids.md)
> **Satisfies:** [URS-BR-027](../urs.md#urs-br-027-reproduce-time-and-identifiers-during-validation)
> **Risk:** [RSK-BR-007](../gxp/03-risk-assessment.md#rsk-br-007)

```
REQUIREMENT: A host MUST obtain its `hostId` from `IdGenerator` once, at
             construction, and MUST keep it for its whole lifetime. The
             `hostId` MUST differ from that of every other host whose
             records, events or snapshots reach a common store; it does
             when the generator keeps the uniqueness rule of 24 — Time,
             Identifiers and Sequence (BEH-BR-210).
```

```
REQUIREMENT: The `hostId` MUST appear in every `HostSnapshot`, every host
             event and every audit record the host produces.
```

Several hosts can run in one process (one per test, one per tenant
application) and several processes can write to one audit store. The host ID
is what keeps their snapshots, events and records apart. Taking it from
`IdGenerator` rather than from `crypto.randomUUID()` directly means a test host
produces the same ID on every run.

**Settled here.** SPEC.md shows `hostId` in `HostSnapshot` without saying
where it comes from. It comes from `IdGenerator`, under the same rule as every
other identifier ([24 — Time, Identifiers and
Sequence](./24-time-ids-and-sequence.md)), uniqueness included (CCR-BR-033):
core takes the generator's value and checks no other host's, so the
distinctness this behaviour's title states rests on the generator.

---

_Previous: [01 — Plugin Definition](./01-plugin-definition.md)_ · _Next: [03 — Installation](./03-installation.md)_
