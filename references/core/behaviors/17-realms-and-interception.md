# 17 — Realms and Interception

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-BEH-17                                               |
> | Revision       | 0.50                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.50 (2027-01-02): BEH-BR-145: the handle of a realm says what a call is about, whoever makes it, and the host names no realm (CCR-BR-223)<br>0.49 (2027-01-01): BEH-BR-147: a call whose realm is replaced meanwhile; Source: `Reference.ts` (CCR-BR-196)<br>0.48 (2027-01-01): BEH-BR-152: another key object goes before another version (CCR-BR-195)<br>0.47 (2026-12-31): BEH-BR-151: an activation whose stop is undone is not told of again (CCR-BR-181)<br>0.46 (2026-12-31): BEH-BR-151: `Interception.make` names the members that it changes, `every` stands in front of all, `replace` gives another service (CCR-BR-177)<br>0.45 (2026-12-31): BEH-BR-151: the warning also for mandatory interceptions of an installation (CCR-BR-172)<br>0.44 (2026-12-31): BEH-BR-145: `realms.open` of a realm that is retiring (CCR-BR-170)<br>0.43 (2026-12-30): BEH-BR-145: `RealmMismatch` says what counts as the same (CCR-BR-168)<br>0.42 (2026-12-31): BEH-BR-145: `realms.open` gives the realm that is there, `RealmMismatch`; BEH-BR-147: `realms.get`, `plugin` (CCR-BR-167)<br>0.41 (2026-12-30): BEH-BR-147: `awaitSettled` is gone (CCR-BR-161)<br>0.40 (2026-12-30): BEH-BR-145: `CurrentRealm`; BEH-BR-151: a wrapper adds no member (CCR-BR-160)<br>0.39 (2026-12-30): BEH-BR-145: `arrange` of a realm (CCR-BR-159)<br>0.38 (2026-12-30): BEH-BR-147: `PluginRef` takes a definition (CCR-BR-158)<br>0.37 (2026-12-30): BEH-BR-146: refusals say what to do; BEH-BR-147: a handle ends with its realm; BEH-BR-151: a service cannot be changed (CCR-BR-157)<br>0.36 (2026-12-30): BEH-BR-149: the snapshot of one realm; BEH-BR-151: an interception that wraps nothing (CCR-BR-156)<br>0.35 (2026-12-30): BEH-BR-145: the id of a realm is a name, and each of the two options of `defineRealm` is checked by itself (CCR-BR-153)<br>0.34 (2026-12-30): BEH-BR-151: a copy of what `wrap` is given is complete (CCR-BR-151)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-beh-17) |

---

The core rule is one provider per service key. Some applications need the same
plugin twice — once per tenant, once per database — and each copy must see its
own provider of a key while sharing everything else. A realm is the answer: a
named service-resolution namespace that makes the rule "one provider per key
**per realm**". An interception is the companion mechanism that decorates a
service for the consumers in its scope. This file converts SPEC.md "Realms and
interception", and the realm parts of "Host interface" (`PluginRef`,
`RealmHandle`, `InstallOptions.interceptions`, `HostSnapshot.realms`).
This file owns BEH-BR-145–152 and uses all eight.

Source: `packages/core/src/Realm.ts` (what a realm is, `scopeOf` and the
canonical key), `packages/core/src/Resolver.ts` (the provider of a service, the
slots and the cycle check) and `packages/core/src/Host.ts` (`defineRealm`,
`realm`, `RealmHandle` and the snapshot) implement BEH-BR-145 to 150, with
`packages/core/src/Reference.ts` for what a reference to a plugin means in a realm.
`packages/core/src/Interception.ts` (the type), `packages/core/src/Wrapping.ts`
(what applies to a plugin, and in which order),
`packages/core/src/Lifecycle.ts` (required services) and
`packages/core/src/PluginRuntime.ts` (optional ones) implement BEH-BR-151, with
`packages/core/src/LateWarnings.ts` for its warning, and
152. How `defineRealm` is attributed, gated and audited is in
[22 — Attributable Operations](./22-attributable-operations.md),
[23 — Audit Sink and Record](./23-audit-sink-and-record.md) and
[25 — Operation Gate](./25-operation-gate.md).

## BEH-BR-145: A realm is a named resolution namespace, and "default" always exists

> **Invariant:** [INV-BR-020](../invariants.md#inv-br-020-a-realm-changes-resolution-only)
> **See:** [ADR-BR-019](../decisions/019-realms-are-resolution-namespaces.md), [ADR-BR-003](../decisions/003-one-provider-per-key-per-realm.md), [ADR-BR-048](../decisions/048-realm-families-and-retirement.md)
> **Satisfies:** [URS-BR-011](../urs.md#urs-br-011-run-the-same-plugin-once-per-tenant-or-database)

```ts
// illustrative — not type-checked
interface RealmOptions {
  readonly isolate: readonly Context.Key<any, any>[]     // keys that resolve inside this realm
  readonly interceptions?: readonly Interception<any>[]   // applied to every plugin installed in the realm
  readonly mandatoryInterceptions?: readonly MandatoryInterception<any>[]   // cannot be replaced or removed (28, BEH-BR-260)
  readonly provideNonIsolated?: "allow" | "refuse"       // default "refuse" (BEH-BR-146)
  readonly config?: ConfigSource                         // default: the host's source (11, BEH-BR-098)
  readonly arrange?: readonly Arrangement[]              // what whoever asks from the realm sees of a registry (19, BEH-BR-163)
}

interface Host {
  readonly realms: {
    open(id: string, options: RealmOptions, operation?: OperationOptions):   // the operation "defineRealm"
      Effect.Effect<
        RealmHandle,
        | InvalidRealm | RealmMismatch | RealmRetiring | HostClosed   // RealmRetiring: 33, BEH-BR-335
        | Unattributed | ReasonRequired | AuditUnavailable | OperationRejected
      >
    get(id: string): Effect.Effect<RealmHandle, UnknownRealm>
  }
}

class RealmMismatch extends Schema.TaggedError<RealmMismatch>()("RealmMismatch",
  { id: Schema.String, differs: Schema.Array(Schema.String) }) {}   // the options that differ

class InvalidRealm extends Schema.TaggedError<InvalidRealm>()("InvalidRealm",
  { id: Schema.String, reason: Schema.String }) {}               // reason names the host-owned ServiceId the realm would
                                                                 // isolate, or the segment or owner-actor rule a
                                                                 // Realm.ephemeral id breaks (33, BEH-BR-336)

const tenantA = yield* host.realms.open("tenant-a", { isolate: [Database] })
yield* tenantA.install(repository)
```

```
REQUIREMENT: Every host MUST have a realm with id "default" from construction
             until close. It isolates no key and needs no `realms.open` call.
```

```
REQUIREMENT: `realms.open(id, options)` MUST register a realm with the given
             options. When a realm of that id exists, "default" included,
             the call MUST change nothing: with the same options it MUST
             give a handle for that realm, and ask no gate and record
             nothing; with others it MUST fail with `RealmMismatch { id,
             differs }`, which names the options that differ. When another
             call defines the realm while this one waits for its approval,
             the same MUST hold, and its record says that it changed nothing.
             `isolate` MUST be compared by service id, in any order; a
             function, and each member of `interceptions`, `mandatoryInterceptions`
             and `arrange`, by identity; an option that is absent counts as
             its default (CCR-BR-167). When one of those that are compared by
             identity differs, the message MUST say that it has to be made
             once and kept (CCR-BR-168).
```

```
REQUIREMENT: `defineRealm` MUST fail with `InvalidRealm { id, reason }`,
             registering nothing, when `options.isolate` lists a host-owned
             key — `Bridger.Host` or `Bridger.Events` (02 — Host
             Construction, BEH-BR-012) — with `reason` naming its
             `ServiceId`. When both errors apply, `InvalidRealm` MUST be
             reported, as `InvalidDefinition` precedes `DuplicatePlugin` for
             `install` (03 — Installation, BEH-BR-018).
```

```
REQUIREMENT: A realm's `isolate`, `interceptions`, `mandatoryInterceptions` and `config`
             MUST be fixed when it is defined, as they were when `defineRealm` was
             called: a later change of the caller's list changes nothing
             (CCR-BR-067). No operation changes a realm. A realm
             lives until its host closes or until `retire` of its handle
             takes it out
             ([33 — Realm Families](./33-realm-families.md), BEH-BR-335).
```

```
REQUIREMENT: The id of a realm MUST obey the rule for that of a plugin (01,
             BEH-BR-003): a string that is not empty and has no whitespace
             around it. `defineRealm` MUST refuse any other with
             `InvalidRealm`, before the checks above. A field of `options`
             or of `operation` that the parameter does not have MUST be a
             defect that names it, also when the other one has a field of that
             name: nothing is defined (CCR-BR-153).
```

```
REQUIREMENT: Whoever gets `Bridger.Host` for a realm — a plugin installed in
             it, by any route, or code in `use`, `useAll` or `lease` of its
             handle — MUST get a host whose operations on plugins and
             services are those of that realm, where a string names a plugin
             of it. A reference `{ id, realm }` and `Host.realms.get(id)` MUST
             reach any realm. What does not depend on a realm, such as
             `snapshot`, `changes` and `shutdown`, MUST be the same for all
             (CCR-BR-140).
```

```
REQUIREMENT: `defineRealm` is a mutating host operation. It MUST follow the
             call order of BEH-BR-188 (attribution, latch, validation, gate,
             audit) like every other mutating operation; `InvalidRealm` and
             `RealmMismatch` are its validation step.
```

A realm only decides *which provider a key resolves to*. `retire` of its handle
removes the plugins in it, each as `remove` does, and then the realm (33, BEH-BR-335).

`realms.open` takes its attribution as a third parameter rather than inside
`RealmOptions`, because `RealmOptions` describes the realm and is the same
value whoever defines it.

**Settled here.** (1) Opening `"default"` with other options fails with `RealmMismatch`,
like any existing id; SPEC.md says only that the default realm "always
exists". (2) Realm definitions are immutable; SPEC.md gives no operation that
changes one, and an operation that silently re-resolved every installed
plugin would be a lifecycle change nobody asked for. (3) A realm cannot
isolate the host or its bus (CCR-BR-032): plugins of every realm share one
host scope and one event bus (BEH-BR-150, INV-BR-020), and a realm that
isolated either would let a plugin installed in it provide its own. (4) The
host follows the plugin that has it and not whoever calls (CCR-BR-140): a
shared service that was built with the host of the default realm keeps to that
realm when a tenant's plugin calls it. (5) Until CCR-BR-153 any string was a
realm's id, so that a tenant whose name was missing got the realm "", and a
`context` among the realm's own options was passed over: the record said that
nobody had asked for the realm. (6) Until CCR-BR-167 a second definition failed with
`DuplicateRealm`, whatever its options. A tenant that comes with its first request comes twice at
once, so every application wrote the same retry around it.

```
REQUIREMENT: `CurrentRealm.get` MUST give the realm on whose handle the call was made: inside `use` and
             `useAll` of a `RealmHandle`, the innermost if there are several, whoever acts. Else it MUST
             give the realm of the plugin on whose behalf the fiber runs, and "default" when there is
             none. `use` and `useAll` of a host name no realm and MUST leave it as it is. What asks for
             the caller's realm, such as a registry, a broker, `Proposals.decide`, and `wake` and
             `awaitContributors` without a `realm`, MUST get the same answer (CCR-BR-223).
```

```
REQUIREMENT: Code that the host runs for a plugin (a build, a finalizer, a listener, work of `start`),
             and what runs in `asSelf`, MUST be for the realm of that plugin, whatever the call that led
             to it was about. The realm that a handle names MUST NOT change who acts (BEH-BR-258)
             (CCR-BR-223).
```

A service in "default" that keeps the data of tenants apart could not tell for whom the application
called it: `CurrentPlugin` has nothing to say there.

**Settled here (CCR-BR-223).** (1) Until then the realm of a plugin that called went before that of the
handle. A web server of "default" that called a service of a tenant with `acme.use` so got the rules
and the implementations of no tenant, and nobody was told: a veto of acme did not count. The
same call by the application did get them, so that no test found it that called from outside. (2) The host names no realm,
also not its own. If it did, a shared service would forget for whom it was called as soon as it
used the host that it was built with. (3) A service from `lease` is called after `lease` has
returned, and by itself, so the handle says nothing of that call: it is for whoever makes it. To wrap each
leased service for that would cost every call, and `use` is there.

## BEH-BR-146: A key resolves inside a realm only when the realm isolates it

> **Invariant:** [INV-BR-020](../invariants.md#inv-br-020-a-realm-changes-resolution-only)
> **See:** [ADR-BR-019](../decisions/019-realms-are-resolution-namespaces.md)
> **Satisfies:** [URS-BR-011](../urs.md#urs-br-011-run-the-same-plugin-once-per-tenant-or-database)

```ts
// The resolution scope of a key K for a plugin installed in realm R:
//   scopeOf(R, K) = K ∈ isolate(R) ? R : "default"
```

```
REQUIREMENT: For a plugin installed in realm R, each required or optional
             key K MUST resolve only against providers in the resolution
             scope scopeOf(R, K): providers installed in R when R isolates K,
             and providers in the default realm (including base services)
             otherwise.
```

```
REQUIREMENT: A key isolated by realm R MUST NOT resolve, for any consumer
             outside R, to a provider installed in R. Isolated keys never
             leak out of their realm.
```

```
REQUIREMENT: A key K provided by a plugin installed in realm R MUST occupy
             the provider slot of scopeOf(R, K): R's own slot when R
             isolates K, otherwise the default realm's slot.
```

```
REQUIREMENT: When R isolates a key that `base` also
             provides, plugins in R MUST NOT resolve that key to the base
             service; inside R only providers installed in R count.
```

```
REQUIREMENT: A realm defined without `provideNonIsolated: "allow"` MUST refuse
             the install, `enable` and `replace` of a plugin in it that
             provides a key the realm does not isolate, with
             `InvalidDefinition { reason: "non-isolated-provide-in-realm:
             <ServiceId>: <what to do>" }`, naming the first such key,
             and MUST register nothing, so the default slot is never
             touched. With `"allow"` the behaviour above holds. The
             `default` realm is always `"allow"` (CCR-BR-085).
```

```
REQUIREMENT: On a host made with `BridgerOptions.shared`, a key K that is not
             listed there and that `base` does not provide MUST NOT have a
             provider in the default realm, nor be waited for there. The
             install, `enable` and `replace`, in any realm R, and the mount
             of a child, of a plugin that provides or requires such a K with
             scopeOf(R, K) = "default" MUST fail with
             `InvalidDefinition { reason: "not-shared: <ServiceId>: <what to do>" }`,
             naming the first such key, provided ones first, and MUST
             register nothing. The check follows that of
             `provideNonIsolated`. An optional key MUST NOT be refused.
             Without `shared` every key is allowed (CCR-BR-087).
```

A forgotten `isolate` entry is the classic tenant-leak mistake (the first
tenant's data service becomes visible to everyone); the default, `"refuse"`, turns it into an
install-time error, and a realm that means to serve all others says so. Realm families (33, BEH-BR-329) define every member realm
with `"refuse"`.

The resolution scope is the one concept the rest of the core uses: provider
slots, `DuplicateProvider`, dependency-cycle detection, lease admission and
removal ordering all work "per resolution scope", and `scopeOf` defines it.

**Settled here (CCR-BR-087).** Whether an application has tenants is its own
choice. One that has them says with `shared` what they have in common, and then
nothing meant for a tenant can end up in the default realm by a forgotten realm:
not an install on the host itself, not an entry of a desired list, not a realm
that says "allow". `shared: []` refuses every provider there, and leaves `base`
as the one thing in common. It is a list and not a switch because a service that
tenants share could otherwise be no plugin: it would have to move into `base`,
where nothing can replace it. The keys a plugin requires count too: one that can
never have a provider would wait for ever. Two things it does not see: a plugin
that means no tenant's service, which nothing tells from a shared one, and an
optional service, whose absence is no mistake. A call such as `host.use(Ledger)`
then fails with `ServiceUnavailable`, since the default realm has no Ledger. It
is no security boundary either (BEH-BR-150).

**Settled here.** (1) SPEC.md states the resolution rule for *consumers* but
not where a non-isolated key provided from inside a realm is published. It is
published into the default realm's slot. This is the only reading that keeps
SPEC.md decision 4 true — "a definition that must run twice is installed into
two realms **that isolate its keys**": without isolation, the second install
collides with the first in the default slot (`DuplicateProvider`). (2) A
realm may isolate a key that is also a base service; inside that realm the
base service is invisible. This is how a tenant realm gets its own
`Database` while the default realm keeps the application's: a plugin
installed in that realm provides `Database` into the realm's own slot, and
the base rule of 02 — Host Construction, BEH-BR-012, which forbids a plugin
to provide a base key, applies only where the key resolves in the default
realm's scope (CCR-BR-032). The host-owned keys `Bridger.Host` and
`Bridger.Events` are the exception: no realm may isolate them
(BEH-BR-145).

## BEH-BR-147: Plugin ids and provider slots are unique per realm

> **Invariant:** [INV-BR-001](../invariants.md#inv-br-001-one-provider-per-service-key-per-realm)
> **See:** [ADR-BR-006](../decisions/006-one-instance-per-id-per-realm.md), [ADR-BR-003](../decisions/003-one-provider-per-key-per-realm.md)
> **Satisfies:** [URS-BR-011](../urs.md#urs-br-011-run-the-same-plugin-once-per-tenant-or-database)

```ts
interface PluginId { readonly id: string; readonly realm: string }
type PluginRef = string | { readonly id: string; readonly realm?: string }   // without a realm: "default"

// host.realms.get("tenant-a"): Effect.Effect<RealmHandle, UnknownRealm>; RealmHandle: 02 — Host Construction, BEH-BR-013

interface InstallOptions<Raw = unknown> extends OperationOptions {   // 03 — Installation, BEH-BR-022
  readonly config?: Raw
  readonly disabled?: boolean
  readonly interceptions?: readonly Interception<any>[]
}
```

```
REQUIREMENT: A plugin's identity MUST be the pair (id, realm). Installing an
             id already installed in the same realm MUST fail with
             `DuplicatePlugin`; installing it into a different realm MUST be
             allowed. These structured fields of errors, reports and
             snapshots MUST name a plugin with both strings. A value that is
             about one plugin (its snapshot entry, its inspection, an error
             of a call on it) has `id` and `realm` fields; every reference
             to a plugin is the record `PluginId`, one shape in the whole
             package (CCR-BR-047): `WouldDeadlock`, `DrainTimeout` (and its `target`),
             `CleanupError`, `DuplicateProvider.provider`,
             `HostEvent.plugin`, `PluginHandle.plugin`,
             `DependencyCycle.path`, the entries of
             `CloseReport` and `ReconcileReport`,
             `PluginSnapshot.providerIds` and the `TestHost`'s
             `PendingStep.waiter` (CCR-BR-037); a field added later that
             names a plugin other than the call's own target MUST do the
             same.
             `@bridger/core/HeldPlugins` and
             `@bridger/core/CurrentTransition` hold `PluginId`s.
             Only where one string is required — a key of a record, of a
             JavaScript `Map` or of stored data — MUST the canonical key
             `JSON.stringify([realm, id])` be used, with the default realm
             spelled "default", never the bare id
             nor a separator join, since neither a realm id nor a plugin id
             has a grammar that would keep a separator out (CCR-BR-036).
```

```
REQUIREMENT: An interface of a behaviour not yet implemented that names a
             plugin by `pluginId` beside `realm` — `ActivePlugin` (13),
             the owners of 31, the steps of 21 — MUST change to a `PluginId` in the step that implements
             it, together with the companions that read it (CCR-BR-047).
```

```
REQUIREMENT: `realms.open(R)`, once it has succeeded, and `Host.realms.get(R)`
             MUST give a `RealmHandle` for R. `Host.realms.get` MUST fail with
             `UnknownRealm { id }` when R is not defined; it is a read: it
             changes, asks and records nothing. "default" is a realm like
             any other for it. A handle names its realm and holds nothing of
             it: each call looks the realm up again (CCR-BR-086).
```

```
REQUIREMENT: `Plugin.Runtime.mount` with a `realm` that has not been
             defined MUST fail with `UnknownRealm { id }` and MUST register
             nothing. Its `realm` defaults to that of the
             parent (14, BEH-BR-122).
```

```
REQUIREMENT: `plugin` and every other member of `Host` that names plugins MUST take a
             `PluginRef`; a bare string MUST mean the plugin of that id in
             the default realm. The members of a `RealmHandle` MUST act as
             those of `Host` do, on the plugin of that id in its realm: they
             take a `PluginRef` too, whose bare string means that realm, and a
             `PluginId` of another realm MUST be a defect that names the
             plugin and both realms, before anything is asked, recorded or
             changed (CCR-BR-133); `plugin` MUST throw it at the call
             (CCR-BR-167).
             `install` and `reconcile` MUST act in the default
             realm when called on `Host`, and in the handle's realm when
             called on a `RealmHandle`; `use`, `useAll` and `lease` MUST
             resolve their keys with scopeOf of that same realm. None of the
             five takes a `realm` option (CCR-BR-086), nor does an entry of
             the list that `reconcile` takes name a realm (18 —
             Reconciliation and Confluence, BEH-BR-153; CCR-BR-112).
```

```
REQUIREMENT: On a `RealmHandle` whose realm is no longer defined (33 —
             Realm Families, BEH-BR-335), `install`, `reconcile`,
             `requireActive`, `wake`,
             `use`, `useAll` and `lease` MUST fail with
             `UnknownRealm { id }`, registering nothing, admitting no lease and running no callback;
             `UnknownRealm` is part of their error unions there, and not on
             `Host`, whose default realm is always defined.
```

```
REQUIREMENT: Base services MUST belong to the default realm.
```

This is the proper replacement for SPEC.md's "factory with distinct IDs and
keys" workaround: the same definition object can be installed into
`tenant-a` and `tenant-b`, each copy publishing its isolated keys into its own
realm's slot.

**Settled here (CCR-BR-086).** Until then the realm was an option of `install`,
`replace`, `use`, `useAll` and `lease`, and part of the reference elsewhere. A
call that forgot it acted on the default realm without a word: `remove("ledger")`,
meant for a tenant, removed the default ledger. With a handle there is nothing to
forget: code that serves one tenant is given that tenant's handle, not the host.
A desired list follows the same rule (CCR-BR-112): it is the list of one realm,
that of the handle it is given to, so a tenant's list cannot reach another
tenant. Data still names realms by id: a snapshot's plugins, and the `PluginId`
that `Host` takes, which is what a snapshot or an event says. The helper that is about one realm only, `Plugin.Runtime.mount`, keeps its
option: its default is the parent's realm, not "default".

```
REQUIREMENT: A `RealmHandle` MUST be bound to the definition of the realm that it was
             given for. Once that is retired each of its members MUST fail with
             `UnknownRealm`, also when a realm of that id is defined again
             (CCR-BR-157).
```

```
REQUIREMENT: That MUST hold at each step of a call, and not only when it begins: a
             `requireActive`, a `wake` or a `reconcile` whose realm is retired
             meanwhile MUST NOT start, change, wait for or answer by a plugin of a
             later realm of that id. The same MUST hold for a `Host` that code of a
             retired realm has kept (CCR-BR-196). A `requireActive` that was waiting
             then MAY say so with `NotActive`, whose plugins are "uninstalled".
```

## BEH-BR-148: Duplicate-provider and cycle checks run per resolution scope

> **Invariant:** [INV-BR-002](../invariants.md#inv-br-002-the-dependency-graph-is-acyclic-per-resolution-scope)
> **See:** [ADR-BR-003](../decisions/003-one-provider-per-key-per-realm.md)

```
REQUIREMENT: `DuplicateProvider` MUST be decided against the provider slot of
             scopeOf(R, K) for each provided key K, and against nothing else.
```

```
REQUIREMENT: Dependency-cycle detection MUST run over the graph whose edges
             join a consumer to the provider its key resolves to under
             scopeOf. A cycle that exists only across two realms' isolated
             slots is not a cycle unless resolution actually connects it.
```

```
REQUIREMENT: Removal ordering, lease admission and dependents-first stopping
             MUST follow the same resolved edges, so a provider in the
             default realm that serves consumers in several realms stops only
             after all of those consumers.
```

Because a non-isolated key provided from inside a realm lands in the default
slot (BEH-BR-146), the graph can cross realms. Running every check over the
*resolved* graph, not over a per-realm partition, is what keeps the ordering
guarantees true across that crossing.

## BEH-BR-149: Snapshots record realm membership

> **See:** [ADR-BR-014](../decisions/014-discriminated-plugin-snapshot.md)
> **Satisfies:** [URS-BR-004](../urs.md#urs-br-004-know-why-a-plugin-is-not-running)

```ts
interface HostSnapshot {
  // ...
  readonly availableServiceIds: readonly ServiceId[]   // the default realm's list, including base services
  readonly realms: readonly {
    readonly id: string
    readonly isolatedServiceIds: readonly ServiceId[]
    readonly availableServiceIds: readonly ServiceId[]
  }[]
}
// PluginCommon.realm: "default" unless installed into a realm
```

```
REQUIREMENT: Every `PluginSnapshot` MUST carry its realm. `HostSnapshot.realms`
             MUST list every defined realm, including "default", with its
             isolated service ids and the service ids available in it.
```

```
REQUIREMENT: The top-level `HostSnapshot.availableServiceIds` MUST remain the
             default realm's list, so that an adapter written before realms
             existed keeps its meaning.
```

```
REQUIREMENT: A realm's `availableServiceIds` MUST be computed with scopeOf:
             the keys it isolates that have an active provider in it, plus
             the default realm's available keys that it does not isolate.
```

Snapshots hold service identifiers, never keys (SPEC.md "Host interface").
`RealmOptions.isolate` holds key objects; the snapshot shows their `key.key`.

```
REQUIREMENT: A `RealmHandle` MUST have the `snapshot` of its realm: its `id`, isolated and
             available service ids, the revision of the host and the plugins of the
             realm. It MUST fail with `UnknownRealm` once the realm is gone. `changes`
             MUST give it now and after each change of what it shows, and MUST end
             with the realm or the host (CCR-BR-156).
```

## BEH-BR-150: A realm is not a security boundary

> **Invariant:** [INV-BR-020](../invariants.md#inv-br-020-a-realm-changes-resolution-only)
> **See:** [ADR-BR-019](../decisions/019-realms-are-resolution-namespaces.md), [ADR-BR-027](../decisions/027-core-exclusions.md)
> **Risk:** [RSK-BR-013](../gxp/03-risk-assessment.md#rsk-br-013)

```
REQUIREMENT: A realm MUST change service resolution only. It MUST NOT be
             described, in documentation, types, errors or events, as
             isolation, sandboxing, tenancy enforcement or access control.
```

```
REQUIREMENT: Plugins in different realms share one process, one host scope,
             one event bus and one heap. Core MUST NOT claim otherwise.
```

```
REQUIREMENT: Events MUST NOT stay in a realm by themselves: every realm hears
             a dispatch, unless the key of the event says which realm a
             dispatch concerns (16 — Event Bus, BEH-BR-140; CCR-BR-111).
```

The failure this prevents is a tenant-separation argument built on the word
"isolate". A plugin in `tenant-a` can import a module that holds
`tenant-b`'s database handle, read a global, or simply be handed the other
service by a wrapper, and an event that names no realm reaches the plugins of
every tenant. A consumer that needs tenant data separation must build
it in the services themselves (separate credentials, separate connections),
and in a regulated deployment must justify it in its own risk assessment. The
word `isolate` in `RealmOptions` names the resolution rule, nothing more.

## BEH-BR-151: An interception wraps a service per consumer at capture

> **See:** [ADR-BR-019](../decisions/019-realms-are-resolution-namespaces.md), [ADR-BR-010](../decisions/010-cordis-parity.md), [ADR-BR-043](../decisions/043-plugin-principal-and-mandatory-policy.md)

```ts
interface Interception<S> {
  readonly id?: string                       // names it in `inspect` (13, BEH-BR-118); an id only
  readonly key: Context.Key<any, S>
  wrap(service: S, consumer: PluginId): S   // a method, so that one list can hold those of several keys
}   // branded in the types only: the three functions below are the only ways to have one
type InterceptionOptions = { readonly id?: string }
// Changes<S>: each member that is a method, an Effect, a Stream or a group of those, with what stands in front of it:
//   (next: Member, ...args) => what the member gives. Simplified: a misfit is told as one line of text
declare const Interception: {
  readonly make: <S>(key: Context.Key<any, S>, changes: (consumer: PluginId, service: S) => Changes<S>, options?: InterceptionOptions) => Interception<S>
  readonly every: <S>(key: Context.Key<any, S>, middleware: Middleware<PluginId>, options?: InterceptionOptions) => Interception<S>
  readonly replace: <S>(key: Context.Key<any, S>, other: (service: S, consumer: PluginId) => NoInfer<S>, options?: InterceptionOptions) => Interception<S>
}
interface MemberCall<For> { readonly member: string; readonly args: ReadonlyArray<unknown>; readonly consumer: For }
// OfNext: what `next` succeeds or fails with, opaque, so that a caller gets what the member gives
type Middleware<For> = (next: Effect<OfNext<"success">, OfNext<"failure">>, call: MemberCall<For>) => Effect<OfNext<"success">, OfNext<"failure">>
```

```
REQUIREMENT: When the host captures a provider's service for a consumer
             plugin that is in scope of an interception for that key, the
             consumer MUST receive `wrap(service, consumer)` instead of the
             service. This applies to every capture made for that consumer:
             required keys at activation, for its build and its health
             check alike, and optional keys at each `OptionalService.use` and each
             run of `whenAvailable`. `OptionalService.isThere` hands out no
             service (15, BEH-BR-130), so it captures and wraps nothing
             (CCR-BR-068); a `CapabilityPolicy` is asked all the same (29,
             BEH-BR-274).
```

```
REQUIREMENT: The service that a function of an interception is given, by an ordinary or a mandatory
             interception, MUST have every member of the service (29,
             BEH-BR-275) as an enumerable property of its own, whoever
             provides the service and whatever wrapped it before, except
             one that the object itself defines as not enumerable. So
             `{ ...service, get }` MUST keep all other members, and a method
             of the copy MUST run on the service itself (CCR-BR-151).
```

```
REQUIREMENT: In this file `wrap` is what the host calls, whichever of the three
             functions made the interception. `make` MUST change the members
             that `changes` names and no other: those MUST stay as they are,
             a getter being read each time that it is used. What stands in
             front of a member MUST get `next`, the member as it was, and
             then the arguments of the call; for a member that is an
             `Effect` or a `Stream`, `next` alone. `changes` MUST be called
             once per `wrap`, so what it keeps is the consumer's own. A
             member of a group is changed under the name of the group, and a
             name for an optional member that is not there changes nothing
             (CCR-BR-177).
```

```
REQUIREMENT: `every` MUST put the middleware in front of each call of a method
             and each run of an `Effect` or a `Stream` of the service, also
             of a group, whose `member` is then "group.name", and of a
             service that is itself a function, whose `member` is "". It MUST
             NOT leave one out in silence. A service with a method that gives
             neither an `Effect` nor a `Stream`, or with an object that does
             something and is no group, MUST NOT compile. Where the types did
             not tell, the call MUST throw, and `wrap` for such an object. For
             a `Stream`, `next` MUST be over before the first element.
             A middleware MUST NOT compile when it succeeds or fails with
             anything but what `next` does (CCR-BR-177).
```

```
REQUIREMENT: `replace` MUST give the consumer what its function returns, also for
             a service that is a plain value. `make` and `every` of such a
             service MUST NOT compile, and `wrap` MUST throw (CCR-BR-177).
```

```
REQUIREMENT: What `make` cannot change MUST NOT compile, and the message MUST be
             one line that names the member and says why: no member of the
             service, a value that nobody calls, or work that nobody would
             run. When the service is another object than its type says, so
             that a change would not be reached, `wrap` MUST throw
             (CCR-BR-177).
```

```
REQUIREMENT: An `Interception` MUST be made by one of these functions, which
             check at compile time that what they are given fits the
             service of `key`. An object that did not go through it MUST NOT
             be assignable to one: a list holds interceptions of several
             keys, where that check is no longer possible (CCR-BR-076).
```

```
REQUIREMENT: The `key` of an interception MUST be compared with the one under
             which the provider, a plugin or `base`, declares the service,
             like the consumer's own (01 — Plugin Definition, BEH-BR-006).
             Under another key object of the same `ServiceId`, or for a
             contract version that the provider does not have, `wrap` MUST
             NOT be called and the consumer MUST NOT get the service, wrapped
             or not (BEH-BR-152; CCR-BR-113).
```

```
REQUIREMENT: Every plugin of a host is in scope of the interceptions in
             `BridgerOptions.interceptions`, whatever its realm, whoever
             mounted it and whatever its own `interceptions` say. They MUST be
             read at construction and stay as they were (CCR-BR-126).
```

```
REQUIREMENT: A consumer is in scope of an interception set by its realm's
             `interceptions`, by its own `InstallOptions.interceptions`, or
             inherited from its parent plugin. A child inherits the
             interceptions its parent inherited and those of the parent's
             own `InstallOptions.interceptions`, as they were when the parent
             was installed — never the parent's realm
             interceptions, which reach a child only through the child's own
             realm — unless the child's install options set `interceptions`,
             which then replaces the inherited interceptions. A child's own
             `interceptions` never replace a mandatory interception (BEH-BR-260).
```

```
REQUIREMENT: When several interceptions apply to one key, they MUST compose
             in this fixed order, each wrapping the result of the previous:
             the host's interceptions (in list order), then the realm's
             (in list order), then the consumer's
             inherited interceptions or, when it has them, those of its own
             `InstallOptions.interceptions` (in list order). The wider the
             reach, the closer to the service. Mandatory
             interceptions and the capability layers compose outside these,
             in the order of BEH-BR-261.
```

```
REQUIREMENT: Ordinary interception is an adaptation seam, not an access
             control: a caller that goes through `Host.use`, `useAll` or
             `lease` is never intercepted by it. A restriction that must
             hold for every caller MUST be written as a mandatory
             interception (28, BEH-BR-262), which also covers those calls.
```

An interception is the application's to give. A plugin that wants to change what
the service of another does adds an extension, when the owner of that service
offers it (19, BEH-BR-168; [ADR-BR-056](../decisions/056-extensible-services.md)).

```
REQUIREMENT: `wrap` MUST be applied once per capture per activation. A
             restart captures again and therefore wraps again. The
             interceptions belong to the installation: they are those that
             `interceptions` listed at the call, and a `replace`, like any
             other operation, keeps them (CCR-BR-068).
```

```
REQUIREMENT: Interception MUST NOT apply to `Host.use`, `useAll` or `lease`,
             whoever calls them — application code or code running in a
             plugin activation; those callers receive the provider's
             service unwrapped (CCR-BR-036) — except
             mandatory interceptions, which apply to these calls as
             [28 — Plugin Principal and Mandatory Policy](./28-plugin-principal-and-mandatory-policy.md),
             BEH-BR-262, specifies.
```

Typical uses are a per-plugin logger with annotations, a rate-limiting
wrapper and tracing. The `consumer` argument carries the plugin id and realm
so a wrapper can label what it wraps without a per-plugin service.

**Settled here.** (1) SPEC.md lists three sources of interception but no
composition order; the order above is fixed so that a wrapped service is the
same for the same configuration on every host. (2) SPEC.md does not say
whether optional and reactive captures are intercepted; they are, because a
service reached optionally is still that consumer's view of the provider.
(3) Application callers of `Host.use` are not "consumers" in SPEC.md's sense
(a consumer is a plugin) and are not wrapped; a plugin's own `Host.use` call
is not a capture and is not wrapped by ordinary interceptions either (28,
BEH-BR-262). (4) Revision 0.1 composed
"realm, then inherited, then own", but BEH-BR-122 lets a child's own
`interceptions` replace what it inherits, so the two middle terms never applied
together, and it did not say whether a parent's realm interceptions were
inherited. They are not: a child in another realm would otherwise carry the
first realm's decoration into the second (URS gap G24, CCR-BR-010). (5) `wrap`
is given the service itself, so an interception from a second copy of a
package is as unsafe as a plugin from one. To leave it out in silence would
be worse: the limit or the label it adds would be missing, and nothing would
say so (CCR-BR-113). (6) Until CCR-BR-126 an ordinary interception for all
plugins could be given to a realm only, and the "default" realm takes none,
as it is not defined by anybody. So an application without realms had to
repeat `interceptions` with every installation, or to use `mandatoryInterceptions`, which is
outside everything else and also reaches `Host.use`. The option is of the
host, and not of the "default" realm, because `config` and `mandatoryInterceptions` of the
host reach every realm too. (8) Until CCR-BR-177 there was one function, whose `wrap` returned the
whole service. To change one member it returned `{ ...service, save }`, which reads each getter once: a plugin saw the
size of a store as it was at its start. `make` leaves nothing to copy. A single function with a middleware
would lose the types of the arguments, and one with named members does not cover a member that is added later, so both are there.
`next` comes before the arguments, as for an extension (19, BEH-BR-168), as a caller can leave optional ones out.
**Known limits:** the compiler does not see that a change of a generic method answers with another type than it was asked for, and
an object with methods that is no group, such as an amount of a class `Money`, is told by `every` when the plugin starts and not by
the compiler. (7) Until CCR-BR-151 `{ ...service, get }`
lost what the class of the service gives it, as a copy takes only what an
object has itself. The compiler does not see that when the service has an
interface for its type, so the plugin found out at its first call. A getter is
read once for a copy, as with any object, which concerns `replace` alone (CCR-BR-177).

```
REQUIREMENT: When a plugin has been active for `stallWarning` and was given an
             interception of `InstallOptions.interceptions` or `mandatoryInterceptions` for a key that neither it nor a child of it
             uses, the host MUST log one warning that names the plugin and the key
             (CCR-BR-156, CCR-BR-172). One that its parent passes on to it MUST NOT count. An
             activation whose stop is undone MUST NOT be told of again (CCR-BR-181).
```

```
REQUIREMENT: What a consumer, `use` or `wrap` is given MUST NOT be writable: to
             assign to a member, or to add one, MUST throw an error that says to make
             a copy. A setter of the service's own class MUST still work
             (CCR-BR-157).
```

A member that one plugin replaced was replaced for every plugin, until the provider
started again.

```
REQUIREMENT: A `replace` that gives a member which the service does not have MUST NOT compile: it
             would change nothing, and a misspelt one protects nothing (CCR-BR-160).
```

## BEH-BR-152: An interception changes neither leases nor other consumers

> **Invariant:** [INV-BR-006](../invariants.md#inv-br-006-a-leased-provider-does-not-close-under-its-lease)
> **See:** [ADR-BR-019](../decisions/019-realms-are-resolution-namespaces.md)
> **Risk:** [RSK-BR-013](../gxp/03-risk-assessment.md#rsk-br-013)

```
REQUIREMENT: Leases, drain and removal ordering MUST be on the provider, not
             on the wrapper. Wrapping a service MUST NOT create, extend or
             shorten a lease.
```

```
REQUIREMENT: A wrapper MUST be created per consumer. It MUST NOT be shared
             with, and MUST NOT be able to change what is delivered to, any
             other consumer of the same provider.
```

```
REQUIREMENT: A `wrap` that throws or dies on a capture made at activation —
             a required key — MUST fail the consumer's activation with phase
             `activation` and code "InterceptionFailed", the message naming
             the `ServiceId`; the consumer MUST NOT be published and the
             provider MUST be unaffected (CCR-BR-068). An interception whose
             `key` is another key object than the provider's MUST fail it
             with code "KeyMismatch", and one for a contract version that
             the provider does not have with code "InterceptionFailed"
             (CCR-BR-113).
```

```
REQUIREMENT: A `wrap` that throws or dies on an optional or reactive
             capture (BEH-BR-151) MUST NOT deliver the service, wrapped or
             not, and MUST leave the provider and the consumer's state
             unaffected:
             - `OptionalService.use` MUST release its lease, MUST NOT run `run`,
               and MUST die with the wrap's defect;
             - a `whenAvailable` run MUST fail before `run` starts, with its
               lease released and its child scope closed, and the failure
               MUST be handled by the registration's `onFailure` policy
               (15 — Optional and Reactive Dependencies, BEH-BR-134).
             A capture made by code the consumer's `build` runs fails that
             build as any defect in it does.
```

```
REQUIREMENT: On an optional or reactive capture, an interception under
             another key object than the provider's MUST make `use` fail with
             `KeyMismatch` and a `whenAvailable` run fail under its
             `onFailure` policy; with one for a contract version that the
             provider does not have, the service MUST count as not there
             (15, BEH-BR-131, BEH-BR-134; CCR-BR-113). When both are so, the key
             object decides (CCR-BR-195).
```

```
REQUIREMENT: An authorization or rate-limiting wrapper MUST NOT be described
             as an access-control boundary: a wrapper that leaks the
             underlying object, and code that reaches the provider by another
             route, are outside what core can prevent.
```

A wrapper is ordinary code that holds a reference to the real service, so
whatever it returns can expose that reference. That is the author's
responsibility, exactly as for any service. Core's promise is narrower and
checkable: the right wrapper reaches the right consumer, once per activation,
and the provider's lifecycle does not notice it.

**Settled here.** SPEC.md does not say what happens when `wrap` fails. Failing
the consumer's activation (phase `activation`) is the conservative choice: a
consumer that would otherwise receive an unwrapped service has lost the
decoration its configuration asked for (perhaps a rate limit), and running it
anyway would hide that.

**Settled here (CCR-BR-032).** The rule above could not apply to a capture
made after activation, when the consumer is already `active`; such a
capture had no outcome. It now fails the call that made it, as the same
failure of a mandatory wrap fails `Host.use` (28 — Plugin Principal and
Mandatory Policy, BEH-BR-262): a throwing `wrap` is a programming defect,
so it is a defect of the call, not a typed error every caller of `OptionalService.use`
would have to handle, and the service is never handed over without the
decoration its configuration asked for. A `whenAvailable` run has no caller,
so its failure goes to the policy the registration chose.

---

_Previous: [16 — Event Bus](./16-event-bus.md)_ · _Next: [18 — Reconciliation and Confluence](./18-reconciliation-and-confluence.md)_
