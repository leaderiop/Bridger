# 01 — Plugin Definition

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-BEH-01                                               |
> | Revision       | 0.19                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.19 (2026-12-29): BEH-BR-001 and 002: the volatile fields are part of a definition's type and of `Plugin.Config`; BEH-BR-003: the list of `Bridger.base` obeys the same rules; BEH-BR-006: the key object counts for the base and for interceptions too (CCR-BR-110, CCR-BR-113, CCR-BR-115)<br>0.18 (2026-12-29): BEH-BR-003 (k): a key that the host itself gives to an activation cannot be listed (CCR-BR-082)<br>0.17 (2026-12-29): BEH-BR-001 and 002: the build may ask for `Plugin.Optional` of what `optional` lists (CCR-BR-080)<br>0.16 (2026-12-29): BEH-BR-001: a definition carries the encoded form of its configuration in its type (CCR-BR-076)<br>0.15 (2026-12-28): BEH-BR-001 (h) a `failureThreshold` is a positive integer (CCR-BR-064)<br>0.14 (2026-12-28): Source: `Plugin.group` exists (CCR-BR-063)<br>0.13 (2026-12-28): BEH-BR-001 a health check may use what the plugin provides (CCR-BR-053)<br>0.12 (2026-12-28): A plugin is named by one record, `PluginId`; the canonical key only where a companion needs one string (CCR-BR-047)<br>0.11 (2026-12-27): Source exists; `config` alone fixes `C`; `fromEffect` infers from its Effect (CCR-BR-045)<br>0.10 (2026-11-22): `define` is implemented generic in `C`: `volatile` is typed `readonly (keyof NoInfer<C> & string)[]`, so a name the config schema lacks, and `volatile` without `config`, are compile errors (improvement report 05 R7, DX-04)<br>0.10 (2026-11-22): `PluginDefinition.closeTimeout`, a per-plugin override of the close bound; it replaces the manifest override proposed in improvement report 03 (R1), since a manifest is data and the bound belongs to the code that owns the finalizers<br>0.9 (2026-11-11): BEH-BR-005 note: a plugin is named by the record `{ id, realm }` in structured fields and by the canonical key only where one string is required (C2) (SPEC-AUDIT-05) (CCR-BR-037)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-beh-01) |

---

This file specifies what a plugin *is* before any host sees it: the
`PluginDefinition` record, the compile-time bond between its declared keys and
its `build` Layer, how a service key is identified and versioned, and what a
dynamically loaded plugin entry may do when it is imported. It converts the
SPEC.md sections "Plugin definition" (except the activation paragraph, which
[05 — Activation](./05-activation.md) converts), its "Key identity and
versioning" paragraph, and "Dynamic code loading". This file owns
BEH-BR-001–008 and uses all eight.

Source: `packages/core/src/Plugin.ts`, with `Plugin.group` (14), and `src/internal/definition.ts` for
the run-time rules of BEH-BR-003. Rule (i) and the fields `manifest` and
`handoff` are not implemented. `definePlugin` of `@bridger/kit`
(`packages/kit/src/definePlugin.ts`) writes the same definition with a
function in place of a Layer; it is specified in
[references/kit](../../kit/README.md).

## BEH-BR-001: A plugin definition is an inert, declarative record

> **See:** [ADR-BR-002](../decisions/002-plugin-build-is-a-layer.md)
> **Satisfies:** [URS-BR-001](../urs.md#urs-br-001-install-plugins-at-runtime-without-ordering-providers)

```ts
// illustrative — not type-checked
type Keys = readonly (Context.Key<any, any> | ContractReference)[]
type ContractReference = Contract | ContractRequirement | ContractProvision   // 26 — Versioned Contracts, BEH-BR-227

type PluginDefinition<Requires extends Keys, Provides extends Keys, E, C = void, Raw = never, Optional extends Keys = readonly [], Volatile extends string = never> = {
  readonly id: string
  readonly requires: Requires                          // const tuple; the type-level source of truth
  readonly provides: Provides
  readonly config?: Schema.Codec<C, Raw>               // 11 — Configuration; Raw: the encoded form, which a caller gives
  readonly volatile?: readonly (Volatile & FieldOf<NoInfer<C>>)[]   // 11 — Configuration; FieldOf: the named top-level fields, none that an index signature covers
  readonly optional?: Optional                         // 15 — Optional and Reactive Dependencies
  readonly meta?: {
    readonly version?: string
    readonly digest?: string
    readonly description?: string
    readonly tags?: readonly string[]
  }                                                    // 11 — Configuration (meta)
  readonly health?: {                                  // 10 — Runtime Failure and Health
    readonly check: Effect.Effect<void, unknown, IdentifiersOf<Requires> | IdentifiersOf<Provides>>
    readonly every: Duration.Input
    readonly timeout: Duration.Input
    readonly failureThreshold: number
  }
  readonly manifest?: PluginManifest                   // 27 — Manifest and Lazy Activation, BEH-BR-242
  readonly handoff?: Handoff<any, any, any>            // 34 — State Handoff, BEH-BR-345
  readonly closeTimeout?: Duration.Input | "forever"   // this plugin's own bound on closing its scope; overrides BridgerOptions.closeTimeout (06, BEH-BR-046)
  readonly build: Layer.Layer<
    IdentifiersOf<Provides>,
    E,
    IdentifiersOf<Requires> | Plugin.Runtime | Plugin.Config<NoInfer<C>, NoInfer<Volatile>>   // `config` alone fixes C, and `volatile` alone fixes Volatile
    | OptionalsOf<Optional>                          // Plugin.Optional<I> for each key of `optional` (15)
  >
}

type IdentifiersOf<K extends Keys> =                       // union of key identifiers
  K[number] extends infer X ? (X extends Context.Key<infer I, any> ? I : never) : never

declare const PluginTypeId: unique symbol
type Plugin<Requires extends Keys, Provides extends Keys, E, C, Raw = never, Optional extends Keys = readonly [], Volatile extends string = never> =
  PluginDefinition<Requires, Provides, E, C, Raw, Optional, Volatile> & { readonly [PluginTypeId]: typeof PluginTypeId }   // phantom brand

Plugin.define<const Requires extends Keys, const Provides extends Keys, E, C = void, Raw = never, const Optional extends Keys = readonly [], const Volatile extends string = never>(
  definition: PluginDefinition<Requires, Provides, E, C, Raw, Optional, Volatile>
): Plugin<Requires, Provides, E, C, Raw, Optional, Volatile>

interface PluginAny {                       // exported as Plugin.Any
  readonly [PluginTypeId]: typeof PluginTypeId
  readonly id: string
  readonly requires: Keys
  readonly provides: Keys
  readonly optional?: Keys
  readonly config?: Schema.Codec<any, unknown>
  readonly volatile?: readonly string[]
  readonly meta?: PluginDefinition<any, any, any, any>["meta"]
  readonly manifest?: PluginManifest
  readonly handoff?: Handoff<any, any, any>
  readonly health?: unknown
  readonly closeTimeout?: Duration.Input | "forever"
  readonly group?: true                     // made by Plugin.group (14)
  readonly build: Layer.Layer<never, unknown, any>   // Layer is contravariant in ROut: never is the top
}
// What install and replace take: the configuration that the call gives is then of this plugin's Raw. never: it has no schema, so none can be given;
// unknown: only Plugin.Any is known, and the value is checked when it is decoded.
interface PluginConfigured<Raw> extends PluginAny { readonly config?: Schema.Codec<unknown, Raw> }   // exported as Plugin.Configured
```

`install` also accepts a `LazyPluginDefinition`, registered from its manifest
before its code is loaded ([27 — Manifest and Lazy
Activation](./27-manifest-and-lazy-activation.md), BEH-BR-244).

```
REQUIREMENT: A plugin MUST be described by a `PluginDefinition` carrying
             `id`, `requires`, `provides` and `build`. The fields `config`,
             `volatile`, `optional`, `meta`, `health`, `closeTimeout`,
             `manifest` and `handoff` are optional and are specified in the behaviour files
             named beside them above.
```

```
REQUIREMENT: `Plugin.define` MUST infer `requires` and `provides` as `const`
             tuples. It MUST NOT perform effects, allocate resources, run
             `build`, or register the definition anywhere.
```

```
REQUIREMENT: A definition MUST be inert data. Holding, passing or comparing a
             definition MUST NOT cause any of its services to be built; only
             a host activation builds it (05 — Activation).
```

```
REQUIREMENT: Core MUST export `Plugin.Any`, to which every value returned by
             `Plugin.define` is assignable without a cast, whatever its type
             arguments, including a definition that provides nothing. The
             brand MUST be phantom: `Plugin.define` MUST NOT add any property
             to the definition at run time. An object literal not produced by
             `Plugin.define` (or a companion helper documented as returning
             `Plugin`) MUST NOT be assignable to `Plugin.Any`.
```

A definition is a value a loader can produce, a reconcile list can hold and a
test can construct, so it must be safe to create and discard freely. Because
`build` is an Effect `Layer` — a description of construction, not the
construction itself — a definition that is never installed costs nothing and
leaks nothing. Everything an Effect author knows about `Layer.effect`,
`Layer.provide`, `Layer.merge` and scoped acquisition applies to `build`
unchanged; Bridger adds the runtime wiring that `Layer.provide` does
statically.

`Plugin.Runtime` and `Plugin.Config` are `Context.Service`s the host supplies
to `build` as part of its input; their identifiers are fixed in
[02 — Host Construction](./02-host-construction.md).

**Settled here (`Plugin.Any`, CCR-BR-020).** Effect v4 declares
`Layer<in ROut, …>`; `PluginDefinition<any, any, any, any>` gives `build` a
type a provides-nothing layer cannot be assigned to (prototype evidence:
[kit appendix A](../../kit/README.md), §3). `Plugin.Any` uses the
contravariant top `never`, and the phantom brand prevents literals that
bypass `define`'s coverage check from being accepted
([ADR-KT-002](../../kit/decisions/002-plugin-any-is-the-contravariant-top.md)).
Heterogeneous lists — `install`, `replace`, group members, child installs and
`DesiredPlugin.plugin` — accept `Plugin.Any` (03, 14, 18), and every generic
overload — `Host.install`, `Host.replace` and `Plugin.Runtime.install` — takes
the branded `Plugin<R, P, E, C>`, so that no install surface accepts a literal
that bypassed `define` (CCR-BR-022). This is a compatibility change: an
unbranded `PluginDefinition` literal is refused in every install position,
including group members and the generic overloads that accepted one before
CCR-BR-020. Re-checked in round 2 (CCR-BR-029, host-core prototype finding
G-P15): effect 4.0.0 declares `Layer<in ROut, out E, out RIn>`, and a
compile check confirms that `Layer<never, unknown, any>` accepts the build of
a definition that provides nothing and of one that provides keys. What fails
is `Layer<any, any, any>` (`any` is not assignable to `never`), which this
type does not use. A type that erases `build` altogether, as the prototype
does, also meets the requirement above; the declared type is kept because it
still rejects a `build` that is not a `Layer`.

## BEH-BR-002: The build Layer is bounded by the declared keys at compile time

> **See:** [ADR-BR-002](../decisions/002-plugin-build-is-a-layer.md)
> **Satisfies:** [URS-BR-003](../urs.md#urs-br-003-catch-undeclared-dependencies-at-compile-time)

```
REQUIREMENT: The type of `Plugin.define` MUST reject, as a compile error, a
             `build` whose input (`RIn`) exceeds
             `IdentifiersOf<Requires> | Plugin.Runtime |
             Plugin.Config<C, Volatile>`, and `Plugin.Optional<I>` for each
             key of `optional` (15, BEH-BR-130; CCR-BR-080). `C` is the
             decoded type of `config` and `Volatile` the names that
             `volatile` lists: a build that asks for the configuration with
             another type, or with more or fewer volatile fields, MUST NOT
             compile.
```

```
REQUIREMENT: The type of `Plugin.define` MUST reject, as a compile error, a
             `build` whose output (`ROut`) does not cover every identifier in
             `IdentifiersOf<Provides>`.
```

```
REQUIREMENT: `IdentifiersOf` MUST distribute over the members of the tuple,
             so that an empty tuple yields `never`. A plugin that provides
             nothing MUST type-check with a `build` of `Layer<never, …>`.
```

The non-distributive form `K[number] extends Context.Key<infer I, any> ? I :
never`, which SPEC.md used, yields `unknown` for an empty tuple: `K[number]`
is `never`, the check is not distributed, and `I` is inferred as `unknown`. A
plugin with `provides: []` would then have to build a layer providing
`unknown`. The prototype's compiler found this (prototype finding G10,
`prototypes/host-core`).

```
REQUIREMENT: A service that `build` does not need but that a method it
             returns reaches at call time MUST still be declared in
             `requires` by the author. Documentation MUST state that the
             type-level check does not see such a requirement.
```

This is the only type-level guarantee Bridger offers, and it is stated
narrowly so that nobody reads more into it. The constraint follows `RIn` and
`ROut` of the Layer: a plugin that yields a key in `build` without declaring
it fails to compile. A requirement hidden inside a returned method — a closure
that calls `yield* Mailer` only when invoked — is invisible to the Layer's
types. If the author omits it from `requires`, the plugin may start without
its dependency and fail later inside a caller's operation. That is an author
contract, and the specification says so rather than implying coverage it does
not have.

## BEH-BR-003: Runtime key lists are required and must be well-formed

> **Invariant:** [INV-BR-012](../invariants.md#inv-br-012-a-definition-error-registers-nothing)
> **Satisfies:** [URS-BR-001](../urs.md#urs-br-001-install-plugins-at-runtime-without-ordering-providers)

```
REQUIREMENT: `requires` and `provides` MUST be present at runtime as lists of
             Context keys. The host MUST resolve plugins from these lists,
             never from the Layer's types, which do not exist at runtime.
```

```
REQUIREMENT: `install` (and `replace`, and `enable` where it re-checks) MUST
             reject a definition with `InvalidDefinition { id, reason }`
             when any of the following holds:
             (a) `id` is not a non-empty string, or has leading or trailing
                 whitespace;
             (b) an element of `requires`, `provides` or `optional` is not a
                 Context key with a string identifier;
             (c) one `ServiceId` appears twice within `requires`, within
                 `provides`, or within `optional`;
             (d) one `ServiceId` appears in both `requires` and `provides`;
             (e) one `ServiceId` appears in both `requires` and `optional`;
             (f) one `ServiceId` appears in both `provides` and `optional`;
             (g) `volatile` is declared without `config`, or names
                 something that is not a top-level field of the `config`
                 schema (11 — Configuration);
             (h) `health` is declared with a `failureThreshold` that is
                 not a positive integer, or with an `every` or `timeout` that is not a positive
                 finite duration (10 — Runtime Failure and Health);
             (i) `handoff` breaks a rule of BEH-BR-345 (34 — State
                 Handoff);
             (j) a contract named in `requires`, `provides` or `optional`
                 is invalid or placed against the rules of 26 — Versioned
                 Contracts (BEH-BR-225, BEH-BR-226, BEH-BR-227);
             (k) `requires`, `provides` or `optional` lists a key that the
                 host itself gives to each activation: `Plugin.Runtime`,
                 `Plugin.Config` or a `Plugin.Optional`.
```

The type erasure is the reason the lists exist at all: the resolver wires
plugins dynamically while the program runs, and it can only read values. The
Layer's types and the lists must agree, which BEH-BR-002 enforces at compile
time for the common case; the runtime checks catch what a type cannot, such as
a definition produced by an untyped loader. `reason` names which rule failed;
it carries identifiers only (see [ADR-BR-008](../decisions/008-error-taxonomy.md)).

The list of keys that `Bridger.base` takes obeys rules (b), (c), (j) and (k)
as well. No operation is there to refuse it, so a list that breaks one is a
defect of `Bridger.make` ([02 — Host Construction](./02-host-construction.md),
BEH-BR-011).

A rejected definition registers nothing — that rule belongs to `install` and
is specified in [03 — Installation](./03-installation.md).

**Settled here.** SPEC.md said `InvalidDefinition` covers "malformed `id`,
`requires` or `provides`, a plugin that requires a key it also provides, or a
key listed in both `requires` and `optional`", without defining "malformed".
This specification defines it as rules (a)–(c) and adds (f): a plugin that
lists a key it provides as optional would resolve against itself, which is the
same self-dependency rule (d) forbids for `requires`. Rules (g) and (h) are
the install-time checks that [11 — Configuration](./11-configuration.md) and
[10 — Runtime Failure and Health](./10-runtime-failure-and-health.md) settle,
listed here, with (i) and (j), so that the causes can be found from one
place; a definition's `manifest` and a lazy definition's `idle` add the
causes that 27 — Manifest and Lazy Activation states (BEH-BR-241,
BEH-BR-242, BEH-BR-244, BEH-BR-252). Rule (k)
(CCR-BR-082) is there because no plugin can provide such a key: with
`requires: [Plugin.Optional(Db)]`, where `optional: [Db]` was meant, the
plugin would be `waiting` for good, and nothing would say why. The rules are
deliberately strict; relaxing one later is compatible, tightening one after
release would not be.

## BEH-BR-004: Plugin.fromEffect is sugar, not a second mechanism

> **See:** [ADR-BR-002](../decisions/002-plugin-build-is-a-layer.md)

```ts
// illustrative — not type-checked
// For authors who prefer an Effect that returns a Context
// (built with Layer.effectContext or equivalent).
Plugin.fromEffect<A, E, R>(
  build: Effect.Effect<Context.Context<A>, E, R>
): Layer.Layer<A, E, Exclude<R, Scope.Scope>>   // `define` checks A and R against the key lists
```

```
REQUIREMENT: `Plugin.fromEffect` MUST return an ordinary `Layer` equivalent
             to `Layer.effectContext` over the given Effect. A plugin built
             this way MUST be activated, published and stopped by exactly
             the same rules as any other `build`.
```

**Settled here (CCR-BR-045).** The signature takes the types of the Effect,
not the key lists: a key list cannot be inferred from the union of its
identifiers, so the earlier form needed both lists written again at every
call. `Plugin.define` checks the result as it checks any `build`. For the same
reason `C` is inferred from `config` only, and the volatile names from
`volatile` only: a `build` that reads a configuration the definition does not
declare is a compile error.

One activation path means one set of guarantees to test. The sugar exists for
readability only; it must never become a route around fresh memo maps,
forked scopes or atomic publication ([05 — Activation](./05-activation.md)).

## BEH-BR-005: A plugin's identity is its ID within a realm

> **See:** [ADR-BR-006](../decisions/006-one-instance-per-id-per-realm.md)
> **Satisfies:** [URS-BR-011](../urs.md#urs-br-011-run-the-same-plugin-once-per-tenant-or-database)

```
REQUIREMENT: A plugin ID MUST be stable within one host and realm. The pair
             (realm, `id`) MUST be the plugin's instance identity; `install`
             MUST NOT accept a separate instance key.
```

```
REQUIREMENT: A second installation of an ID already known in the same realm
             MUST fail with `DuplicatePlugin` (03 — Installation). The same
             definition MAY be installed into two different realms
             (17 — Realms and Interception).
```

With one provider per key per realm
([ADR-BR-003](../decisions/003-one-provider-per-key-per-realm.md)), a second
instance in the same resolution scope could not publish its services anyway.
Making the ID-within-realm the identity lets every operation, snapshot entry,
report, audit record and the errors that name a plugin other than the call's
own target name it unambiguously with two strings: the record `{ id, realm }`
(or `id` and `realm` side by side) in a structured field, and the canonical
key `JSON.stringify([realm, id])` only where one string is required, as in a
stored key ([17 — Realms and Interception](./17-realms-and-interception.md),
BEH-BR-147; CCR-BR-037).

## BEH-BR-006: Service keys are matched by ServiceId

> **Invariant:** [INV-BR-015](../invariants.md#inv-br-015-key-identity-is-checked-by-identifier-and-by-object)
> **See:** [ADR-BR-011](../decisions/011-serviceid-is-key-identity.md)

```ts
// illustrative — not type-checked
type ServiceId = string // the key's identifier: `key.key` of a Context.Service
```

```
REQUIREMENT: The host MUST match a required key to a provider by its
             `ServiceId`, the key's own string identifier (`key.key`). For
             a contract key the `ServiceId` ends in `@<major>`
             (26 — Versioned Contracts, BEH-BR-225).
```

```
REQUIREMENT: When a required key and the active provider's key share a
             `ServiceId` but are different key objects, the host MUST NOT
             assume their shapes agree; the activation MUST fail with
             `KeyMismatch` as specified in 05 — Activation — except between
             two contract references, which are compared by version and
             method names instead (26 — Versioned Contracts, BEH-BR-229).
             The provider's key is the one its definition lists or, for a
             base service, the one `Bridger.base` lists: both MUST be held
             to the same rule.
```

```
REQUIREMENT: The rule MUST hold wherever the host hands a service out: to a
             build, to `use`, `useAll` and `lease`, to an optional service
             (15) and to an interception, whose `wrap` is given the service
             too (17, BEH-BR-151).
```

```
REQUIREMENT: Snapshots, events, errors, inspection results and audit
             records MUST identify services by `ServiceId`, never by key
             object.
```

Matching by identifier is what lets keys work across separately bundled
plugins, where the same package can be loaded twice and produce two key
objects. Matching by identifier alone, though, would silently wire a consumer
to a service of whatever shape the other copy of the package defines. The
second check — same identifier, different object, fail — turns that silent
mismatch into a visible activation failure. Both checks together are the
invariant.

## BEH-BR-007: A changed service shape needs a new ServiceId

> **See:** [ADR-BR-011](../decisions/011-serviceid-is-key-identity.md), [ADR-BR-040](../decisions/040-versioned-contracts-in-core.md)
> **Risk:** [RSK-BR-010](../gxp/03-risk-assessment.md#rsk-br-010), [RSK-BR-025](../gxp/03-risk-assessment.md#rsk-br-025)

```
REQUIREMENT: Documentation MUST state that the core cannot detect a changed
             service shape under an unchanged `ServiceId`.
```

```
REQUIREMENT: An author who makes a breaking change to a service SHOULD give
             it a new identifier carrying the major version (for example
             `example/Audit@2`). For a contract, the major in the
             identifier is a rule, not a convention (26 — Versioned
             Contracts, BEH-BR-225).
```

```
REQUIREMENT: The core MUST NOT perform API-version checks on plain service
             keys. For contract keys, the core matches declared versions
             against declared ranges and compares method names
             (26 — Versioned Contracts, BEH-BR-228); it MUST NOT compare
             schemas or verify that an implementation follows its declared
             version.
```

The `KeyMismatch` check catches two *objects* with one identifier; it cannot
catch one identifier whose meaning changed between releases when only one copy
is loaded. Nothing at runtime carries the shape. The residual risk is
recorded as RSK-BR-010, and the mitigation is a naming convention plus the
manifest-level checks a distribution layer may add: core compares declared
contract versions and manifests
([26 — Versioned Contracts](./26-versioned-contracts.md),
[27 — Manifest and Lazy Activation](./27-manifest-and-lazy-activation.md)),
and signing, registries and loading are the loader companion's
([references/loader/](../../loader/README.md)). For plain keys the core
claims nothing beyond identifier and object identity.

## BEH-BR-008: A plugin entry has no import-time side effects

> **See:** [ADR-BR-027](../decisions/027-core-exclusions.md)
> **Satisfies:** [URS-BR-020](../urs.md#urs-br-020-load-plugin-definitions-dynamically-while-running)
> **Risk:** [RSK-BR-017](../gxp/03-risk-assessment.md#rsk-br-017)

```ts
// illustrative — not type-checked
const { plugin } = await import(pluginEntryUrl)
await Effect.runPromise(host.install(plugin))
```

```
REQUIREMENT: A host that is not closed MUST accept a `PluginDefinition` at
             any time, including one produced by a dynamic `import()` while
             the host is running.
```

```
REQUIREMENT: The core MUST NOT fetch, verify or sandbox plugin packages,
             and MUST NOT read or modify any module cache. These belong to
             an optional loader companion, `@bridger/loader`.
```

```
REQUIREMENT: A plugin entry module MUST have no import-time side effects;
             its runtime work MUST be performed in the scoped `build`. This
             is an author obligation that the core cannot enforce, and
             documentation MUST say so.
```

```
REQUIREMENT: Documentation MUST NOT claim that `remove` or `replace`
             reclaims imported code from the JavaScript runtime. They
             deactivate behaviour and release tracked resources only.
```

Work done at import time happens before any host exists to scope it: it runs
once per import, is never finalised, and survives every `remove`. Keeping all
runtime work in `build` is what makes a definition removable at all.

A lazy definition's code is obtained by the `load` Effect its creator
supplies ([27 — Manifest and Lazy
Activation](./27-manifest-and-lazy-activation.md), BEH-BR-246); the core runs
it and does not know where it gets its code. The loader companion
([references/loader/](../../loader/README.md)) is specified to fetch and
verify packages before evaluation.

The core performs no integrity check on loaded code. `meta.digest` is opaque
to it except where [11 — Configuration](./11-configuration.md), BEH-BR-104,
names an exception — `reconcile`'s comparison, a plan and its `expect`, the
manifest and lazy-load checks, and the `RefusalList` subject — each of which
compares the label as given; the core neither computes nor verifies it. Verifying what was loaded — signature, digest, provenance —
is the loader companion's and the consumer's responsibility (RSK-BR-017), and
nothing in this specification should be read as Bridger performing it.

---

_Previous: [Invariants](../invariants.md)_ · _Next: [02 — Host Construction](./02-host-construction.md)_
