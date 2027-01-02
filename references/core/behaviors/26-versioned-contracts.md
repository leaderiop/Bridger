# 26 — Versioned Contracts

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-BEH-26                                               |
> | Revision       | 0.42                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.42 (2027-01-02): BEH-BR-236: a participant that breaks once its time is up (CCR-BR-227)<br>0.41 (2027-01-02): BEH-BR-233: a range is that of `within` alone (CCR-BR-226)<br>0.40 (2027-01-01): BEH-BR-236, 237: a participant of which too many calls are left behind counts as late at once (CCR-BR-211)<br>0.39 (2027-01-01): BEH-BR-236: a participant that asks its own registry through code that it waits for (CCR-BR-202)<br>0.38 (2027-01-01): BEH-BR-229: an optional key that meets another key object; Source: `Fit.ts` (CCR-BR-195)<br>0.37 (2026-12-31): BEH-BR-228: `IncompatibleEvent` in `DefinitionError`; BEH-BR-238: a point takes only its own registry (CCR-BR-172)<br>0.36 (2026-12-31): Example: `fromLayer` with a function (CCR-BR-170)<br>0.35 (2026-12-30): BEH-BR-236, 237: a veto is missed by its plugin and id; `requiredFrom` (CCR-BR-169)<br>0.34 (2026-12-30): BEH-BR-227: a package can export a plugin that requires a range with `sometimes` (CCR-BR-168)<br>0.33 (2026-12-30): BEH-BR-225: a local contract says which methods return a `Stream` (CCR-BR-162)<br>0.32 (2026-12-30): BEH-BR-239: the members that an extension changes are compared before anything stops (CCR-BR-160)<br>0.31 (2026-12-30): BEH-BR-227, 228: a method that a provider lacks counts unless `sometimes` lists it; BEH-BR-235: `participants` (CCR-BR-159)<br>0.30 (2026-12-30): BEH-BR-238, 239 added: an extension point is a key with a version (CCR-BR-158)<br>0.29 (2026-12-30): BEH-BR-227: `sometimes` has a key of its own; BEH-BR-233: an earlier version is accepted (CCR-BR-157)<br>0.28 (2026-12-30): BEH-BR-227: `sometimes`; BEH-BR-236, 237: sleeping participants are started first (CCR-BR-156)<br>0.27 (2026-12-30): BEH-BR-237: a refusal has details (CCR-BR-155)<br>0.26 (2026-12-30): `DefinitionError` in place of `InstallError` (CCR-BR-154)<br>0.25 (2026-12-30): BEH-BR-236: a veto that a running plugin has not added (CCR-BR-149)<br>Earlier revisions: [CHANGES.md](../CHANGES.md#bridger-beh-26) |

---

A plain service key says *which* service a plugin wants, never *which version
of it*. [ADR-BR-011](../decisions/011-serviceid-is-key-identity.md) accepted
that, because a `Context.Service` carries no runtime description of its
methods, and left breaking changes to a naming convention
([01 — Plugin Definition](./01-plugin-definition.md), BEH-BR-007). This file
adds an opt-in kind of key that does carry one: a **contract**, a service key
with a version and a description of its methods in Effect Schema. Between two
contracts the host can do what it cannot do between two plain keys — tell
whether the provider's version satisfies the range the dependent asked for,
and whether every method the dependent knows is still there.

The decision is [ADR-BR-040](../decisions/040-versioned-contracts-in-core.md),
which amends [ADR-BR-027](../decisions/027-core-exclusions.md) ("the core
does not version") and [ADR-BR-011](../decisions/011-serviceid-is-key-identity.md)
(object identity between two copies of one key). It has no SPEC.md source
section. This file owns BEH-BR-225–240 and uses BEH-BR-225–239; 240 is
reserved.

> **What core does and does not do with versions**
>
> Core holds **identity and range matching only**: the version a contract
> declares, the range a dependent requires, the comparison of the two, and the
> comparison of method *names*. Core does **not** decode or encode contract
> payloads, choose a wire format, negotiate a version with a peer, diff two
> schemas, check that an implementation behaves as its version says, resolve
> package versions, or verify that loaded code carries the version it
> declares. Codecs, wire formats and negotiation policy belong to companions:
> `@bridger/remote` ([`references/remote/`](../../remote/README.md)), `@bridger/federation`
> ([`references/federation/`](../../federation/README.md)) and `@bridger/kit` ([`references/kit/`](../../kit/README.md)), which
> build on the seams of BEH-BR-232. A contract version is a declaration by
> its author, compared by core and trusted by nobody else on core's word
> ([RSK-BR-025](../gxp/03-risk-assessment.md#rsk-br-025)).

Source: `packages/core/src/Contract.ts`, and `packages/core/src/Fit.ts` (whether a provider will do for a key); the checks run in
`packages/core/src/Resolver.ts`, those of a registry in
`packages/core/src/ContributionRegistry.ts`. `packages/core/src/Proposals.ts`
has `Proposals`. The required acceptance checks
are 59–61, 102 and 118 of BEH-BR-184 ([21 — Testing Host](./21-testing-host.md)).

## BEH-BR-225: A contract is a service key with a version and a method description

> **Invariant:** [INV-BR-031](../invariants.md#inv-br-031-a-registered-contract-requirement-is-satisfied-by-its-registered-provider)
> **See:** [ADR-BR-040](../decisions/040-versioned-contracts-in-core.md), [ADR-BR-011](../decisions/011-serviceid-is-key-identity.md)
> **Satisfies:** [URS-BR-029](../urs.md#urs-br-029-evolve-a-service-contract-without-breaking-its-consumers)
> **Risk:** [RSK-BR-010](../gxp/03-risk-assessment.md#rsk-br-010), [RSK-BR-025](../gxp/03-risk-assessment.md#rsk-br-025)

```ts
// illustrative — not type-checked
class AuditKey extends Context.Service<AuditKey, AuditShape>()("example/Audit@2") {}

const Audit = Contract.make(AuditKey, {
  version: "2.3.0",
  methods: {
    append: Contract.method({ payload: AppendRequest, success: AppendResult, error: AuditRejected }),
    query:  Contract.method({ payload: QueryRequest,  success: Schema.Array(Entry) }),
    tail:   Contract.method({ payload: Schema.Void,   success: Entry, stream: true })
  }
})

// A local contract: members that run only in the caller's process — they take a transaction
// from the caller's environment, take an effect as argument, or are objects of functions —
// declared by name, without codecs (CCR-BR-033).
interface LedgerShape {
  readonly post: (entry: Entry) => Effect.Effect<void, LedgerRejected, LedgerTransaction>       // needs the caller's transaction
  readonly within: <A, E>(effect: Effect.Effect<A, E, LedgerTransaction>) =>
    Effect.Effect<A, E | LedgerUnavailable, LedgerTransaction>                                   // takes an effect
  readonly cursors: { readonly get: (name: string) => Effect.Effect<number>
                      readonly put: (name: string, at: number) => Effect.Effect<void> }          // an object of functions
}
class LedgerKey extends Context.Service<LedgerKey, LedgerShape>()("example/Ledger@1") {}
const Ledger = Contract.local(LedgerKey, {
  version: "1.0.0",
  members: ["post", "within", "cursors"]                       // every own key of LedgerShape; omitting one is a compile error
})

interface LocalMember { readonly local: true }

interface MethodSpec {
  readonly payload: Schema.Codec<any, any>
  readonly success: Schema.Codec<any, any>
  readonly error?: Schema.Codec<any, any>              // absent = never
  readonly stream?: boolean                            // true: the method returns a Stream of `success`
  readonly timeout?: Duration.Input                    // default bound of one remote call (BEH-BR-234); never enforced by core
  readonly digest?: string                             // in place of the computed schema digest; compared for equality alone (BEH-BR-228 clause 3b)
}

interface Contract<Self, Shape, M extends Record<string, MethodSpec> | Record<string, LocalMember>>
    extends Context.Key<Self, Shape> {
  // key: string — inherited from Context.Key: the ServiceId, "example/Audit@2" (CCR-BR-028)
  readonly serviceKey: Context.Key<Self, Shape>        // the Key passed to Contract.make
  readonly name: string                                // "example/Audit"
  readonly version: ContractVersion                    // "2.3.0"
  readonly methods: M                                  // MethodSpec per method; LocalMember per member when local
  readonly local: boolean                              // true exactly for Contract.local
  readonly descriptor: ContractDescriptor
  readonly invalid?: string                            // the rule it breaks
  range(range: string, options?: { readonly sometimes: readonly (keyof Shape)[] }): ContractRequirement<Self, Shape>   // BEH-BR-227; those members are optional in its Shape
}

interface ContractDescriptor {                         // plain data; JSON-serialisable
  readonly serviceId: ServiceId                        // "example/Audit@2"
  readonly name: string
  readonly version: ContractVersion
  readonly methods: readonly string[]                  // method (or member) names, sorted by code unit
  readonly timeouts: readonly { readonly method: string; readonly millis: number }[]
                                                       // declared method timeouts, sorted by method (BEH-BR-234); [] when local
  readonly schemas: readonly { readonly method: string; readonly digest: string; readonly shapes?: MethodShapes }[]
                                                       // per method, its encoded-side JSON Schemas and a stable hash of them (BEH-BR-228 clause 3b); a method without a digest is absent; `shapes` is absent when the method gave its own digest; [] when local
  readonly schemaVersion: ContractVersion              // the version of the copy that `schemas` are from; above `version` for a `Contract.at`
  readonly local: boolean                              // the contract's `local`
  readonly proposal?: true                             // `Contract.proposal` alone (BEH-BR-235)
}

interface MethodShapes {                               // JSON Schemas without titles, descriptions and examples
  readonly payload: Shape; readonly success: Shape
  readonly error?: Shape                               // absent = never
  readonly stream: boolean
}
interface Shape { readonly schema: Json; readonly definitions: JsonObject }

declare const Contract: {
  make<Self, Shape, M extends Record<string, MethodSpec>>(key: Context.Key<Self, Shape>,
    options: { readonly version: string; readonly methods: M }): Contract<Self, Shape, M>
  local<Self, Shape, const N extends readonly (keyof Shape & string)[]>(key: Context.Key<Self, Shape>,
    options: { readonly version: string; readonly members: N & Exhaustive<Shape, N> }): Contract<Self, Shape, Record<N[number], LocalMember>>
  // ...
}

// Unknown names are rejected by N's constraint; an omitted own key leaves `MissingMembers` to satisfy,
// which no array literal does, so the compile error names the missing keys.
type Exhaustive<Shape, N extends readonly PropertyKey[]> =
  [Exclude<keyof Shape & string, N[number]>] extends [never] ? unknown
    : MissingMembers<Exclude<keyof Shape & string, N[number]>>
interface MissingMembers<K extends string> { readonly missingMembers: K }
```

```
REQUIREMENT: `Contract.make(Key, { version, methods })` MUST return a
             `Contract` whose `ServiceId` is the `ServiceId` of `Key`. The
             `ServiceId` of a contract MUST have the form `<name>@<major>`,
             where `<major>` is the decimal major of `version`; `name` is the
             part before the last "@".
```

```
REQUIREMENT: As a `Context.Key`, a contract's `key` MUST be its `ServiceId`
             string, as for every key (01 — Plugin Definition, BEH-BR-006),
             and the key passed to `Contract.make` MUST be exposed as
             `serviceKey`. Every member of the interface above MUST read as
             stated even when the contract is built on a class key, whose
             own `name` is the class's. `ContractRequirement` and
             `ContractProvision` (BEH-BR-227) MUST follow the same rule:
             their `key` is the `ServiceId`, and the wrapped key is
             `contract.serviceKey`.
```

```
REQUIREMENT: The type of `Contract.make` MUST reject, as a compile error, a
             `Key` whose service shape is not the shape derived from
             `methods`: for each method, a function from the payload's
             decoded type to an `Effect` of the success type with the error
             type (or `never`), or to a `Stream` of them when `stream` is
             true.
```

```
REQUIREMENT: `Contract.makeUnchecked(Key, { version, methods })` MUST return
             the same contract as `Contract.make` with the same run-time
             checks, and MUST NOT apply the compile-time shape check. It is
             for tooling that builds a contract from data and for tests that
             drift a contract from its service on purpose; a plugin author
             MUST use `Contract.make`.
```

```
REQUIREMENT: `Contract.make`, `Contract.local` and `Contract.method` MUST
             be pure: they MUST NOT perform effects, register the contract
             anywhere or throw. `Contract.local` MAY remember of the key
             object, as long as that exists, that it has a local contract
             (BEH-BR-235).
             A contract whose `ServiceId` lacks the `@<major>` suffix, whose
             suffix differs from the major of `version`, whose `version`
             breaks the grammar of BEH-BR-226, or whose `methods` is empty,
             MUST be recorded as invalid on the value, and every `install`,
             `replace` or `enable` of a definition that names it MUST fail
             with `InvalidDefinition { id, reason }`, `reason` naming the
             contract's `ServiceId` and the rule broken.
```

```
REQUIREMENT: `Contract.local(Key, { version, members })` MUST return a
             *local* contract: a `Contract` whose `local` is true, whose
             `methods` holds one `LocalMember` per listed name, and whose
             `descriptor` has `local` true, the sorted member names as
             `methods` and no `timeouts`. `Contract.make` MUST give `local`
             false. The type of `Contract.local` MUST reject, as a compile
             error, a `members` list that names a key absent from the
             service shape or omits an own key of it, so that every member
             of the shape is listed. The validity rules of `Contract.make`
             apply — `ServiceId` suffix, major, version grammar, a
             non-empty list — and a list that names one member twice MUST
             also make the contract invalid.
```

```
REQUIREMENT: Every rule of this file other than those that read codecs or
             timeouts MUST apply to a local contract unchanged: versions and
             ranges (BEH-BR-226), references (BEH-BR-227), the pair check by
             member names (BEH-BR-228, BEH-BR-229), add-only evolution of
             member names (BEH-BR-230), registries (BEH-BR-233), and grants
             by member name (29 — Capability Grants and Call Log,
             BEH-BR-273). BEH-BR-231 and BEH-BR-234 MUST NOT apply: a local
             contract has no codecs and no remote call to bound.
```

```
REQUIREMENT: A local contract MUST NOT cross a host boundary. Core crosses
             none itself. Documentation of `Contract.local` MUST state that
             no companion may serve a local contract to another host,
             provide it from a peer (a remote, federation or MCP proxy), or
             derive a wire artifact from it (an `RpcGroup`, a JSON Schema, a
             generated client); a companion that would MUST refuse when the
             contract object it is given, or its `descriptor`, has `local`
             true (BEH-BR-232).
```

```
REQUIREMENT: A contract's locality MUST be fixed per major: every version of
             one `ServiceId` MUST be declared local, or every version not.
             Changing locality MUST take a new major. Core does not compare
             the locality of two contract objects, which a manifest's
             contract reference does not carry; a companion at a boundary
             MUST read `local` on every contract object it is given.
```

```
REQUIREMENT: `descriptor` MUST be derived from the contract alone and MUST
             be plain data: the `ServiceId`, the name, the version, the
             sorted method names, the declared method timeouts
             (BEH-BR-234) and `local`. It MUST NOT contain a schema, a key object or a
             function.
```

A contract changes nothing about how the host resolves services: resolution
is still by `ServiceId` ([01 — Plugin Definition](./01-plugin-definition.md),
BEH-BR-006), one provider per key per resolution scope
([ADR-BR-003](../decisions/003-one-provider-per-key-per-realm.md)). What it
adds is a runtime description the host can compare. The major in the
`ServiceId` is the convention of BEH-BR-007, made a rule for contracts: two
majors are two keys, so a host can carry a `@2` provider and a `@3` provider
side by side while consumers move across, without breaking the one-provider
rule.

**Settled here.** (1) The methods are described by core's own `MethodSpec`,
not by an `RpcGroup` from `effect/rpc`. That module is marked unstable in
Effect v4 ([ADR-BR-040](../decisions/040-versioned-contracts-in-core.md)),
and a contract is a core type every plugin author depends on; companions
derive an `RpcGroup` from a contract (BEH-BR-232). (2) An invalid contract
does not throw at import — a plugin entry has no import-time side effects
(BEH-BR-008) — and is refused at the first operation that would register it,
as any other definition error is (BEH-BR-018). (3) A contract made with
`Contract.make` describes request/response and streaming methods only. A
service with other members (synchronous getters, `SubscriptionRef`s) stays a
plain key, or, when it never crosses a host, is a local contract (5). (4) The key
passed to `Contract.make` is `serviceKey`, not `key` (CCR-BR-028). (5) A local
contract is declared by member names alone (CCR-BR-033). The event store and
sequence companions provide services whose members run in the caller's
`StoreTransaction` or take an effect as argument; such a member has no wire
form, so a `MethodSpec` for it would be a codec nobody could honour, and a
plain key would lose the version check and the member-level grants those
companions need. Declaring the members by name keeps every in-process rule,
and the `local` flag gives the boundary companions one fact to refuse on.
Locality is per major rather than per member: a service with one local member
cannot be served across a host whole, and a grant or a client that crossed
with the other members would present a service missing one. Revision
0.3 declared `key: Context.Key` on a type that extends `Context.Key`, whose
`key` is the `ServiceId` string that `Context.add` and `Context.get` read;
the two cannot both hold (host-core prototype finding G-P1).

```
REQUIREMENT: `Contract.local` MUST ask, in its type, for `streams` with the methods that return a
             `Stream`, when the service has any, and MUST NOT take it otherwise
             (CCR-BR-162).
```

What `Extensible.pointOf` gives has a type of its own, `Extensible.Point` or `Extensible.ContractPoint`:
a package that exports one could not emit its declarations before.

## BEH-BR-226: Versions and ranges

> **See:** [ADR-BR-040](../decisions/040-versioned-contracts-in-core.md)
> **Satisfies:** [URS-BR-029](../urs.md#urs-br-029-evolve-a-service-contract-without-breaking-its-consumers)

```ts
// illustrative — not type-checked
type ContractVersion = string      // "MAJOR.MINOR.PATCH"
type ContractRange   = string      // "^2", "^2.3", "^2.3.1", "~2.3", "~2.3.1", "2.3.1"

declare const Contract: {
  satisfies(version: ContractVersion, range: ContractRange): boolean
  maxSatisfying(versions: readonly ContractVersion[], range: ContractRange): Option.Option<ContractVersion>
  // ...
}
```

| Form | Matches |
| --- | --- |
| `M.m.p` | exactly `M.m.p` |
| `^M`, `^M.m`, `^M.m.p` with M ≥ 1 | `>= M.m.p` and `< (M+1).0.0` (missing parts are 0) |
| `^0.m`, `^0.m.p` | `>= 0.m.p` and `< 0.(m+1).0` |
| `~M.m`, `~M.m.p` | `>= M.m.p` and `< M.(m+1).0` |

```
REQUIREMENT: A `ContractVersion` MUST be three non-negative decimal integers
             joined by "." with no leading zeros (other than "0" itself) and
             no pre-release or build suffix. A `ContractRange` MUST be one of
             the forms in the table above; versions MUST be ordered
             numerically part by part.
```

```
REQUIREMENT: `Contract.satisfies` and `Contract.maxSatisfying` MUST be pure
             and total: they MUST perform no I/O, read no host, clock or
             identifier service, and MUST return `false` (or `None`) for a
             version or range outside the grammar rather than fail.
             `maxSatisfying` MUST return the highest version that satisfies
             the range.
```

```
REQUIREMENT: Every range a definition or manifest declares for a contract
             MUST lie within the major of that contract's `ServiceId`: the
             lowest version it matches MUST have that major, and so MUST
             every version it matches. A range outside the grammar, or that
             crosses or leaves the major, MUST make `install`, `replace` and
             `enable` fail with `InvalidDefinition`.
```

The grammar is a subset of npm's semver ranges in which every range
denotes one interval inside one major — including npm's reading of `^0.m`,
where the minor is the unit of compatibility — so that a range never spans
two `ServiceId`s and every comparison has one obvious answer. It departs from
npm in one form, deliberately: `^0.0.p` matches `>= 0.0.p` and `< 0.1.0`
here, where npm matches only `0.0.p` (`< 0.0.(p+1)`); a contract at `0.0.x`
treats the minor, not the patch, as its unit of compatibility, like every
other `0.m` contract. A companion mapping npm ranges onto these forms MUST
map npm's `^0.0.p` to the exact form `0.0.p`. Anything wider
(unions, hyphen ranges, pre-releases) is a distribution concern, for the
loader and federation companions to map onto these forms.

**Settled here.** Pre-release versions are excluded rather than given
semver's special ordering: a contract the host compares must have one
version, and a pre-release of a contract is better served by its own
`ServiceId` or by a plain key until it is released.

## BEH-BR-227: Contract references in requires, provides and optional

> **Invariant:** [INV-BR-031](../invariants.md#inv-br-031-a-registered-contract-requirement-is-satisfied-by-its-registered-provider)
> **See:** [ADR-BR-040](../decisions/040-versioned-contracts-in-core.md), [ADR-BR-002](../decisions/002-plugin-build-is-a-layer.md)
> **Satisfies:** [URS-BR-029](../urs.md#urs-br-029-evolve-a-service-contract-without-breaking-its-consumers)

```ts
// illustrative — not type-checked
interface ContractRequirement<Self, Shape> extends Context.Key<Self, Shape> {
  readonly contract: Contract<Self, Shape, any>
  readonly range: ContractRange
}
interface ContractProvision<Self, Shape> extends Context.Key<Self, Shape> {
  readonly contract: Contract<Self, Shape, any>
  readonly version: ContractVersion                    // <= contract.version, same major
  readonly methods: readonly string[]                  // subset of the contract's method names
}

declare const Contract: {
  at<Self, Shape>(contract: Contract<Self, Shape, any>, version: ContractVersion,
                  options: { readonly methods: readonly string[] }): ContractProvision<Self, Shape>
  // ...
}

const Writer = Plugin.fromLayer({
  id: "audit-writer",
  requires: [Audit.range("^2.1")],   // or [Audit], read as Audit.range("^2.3.0")
  provides: [Report]
}, () => /* ... */)
```

```
REQUIREMENT: `requires`, `provides` and `optional` MUST accept, beside plain
             keys, contract references: a `Contract`, a
             `ContractRequirement` (from `contract.range(r)`), and in
             `provides` only a `ContractProvision` (from `Contract.at`).
             `IdentifiersOf` MUST yield the same identifier for a contract
             reference as for the contract's `Key`, so the compile-time
             bound of BEH-BR-002 is unchanged.
```

```
REQUIREMENT: A bare `Contract` in `requires` or `optional` MUST be read as
             `contract.range("^" + contract.version)`. A bare `Contract` in
             `provides` MUST be read as a provision of `contract.version`
             with all of its methods. A `ContractRequirement` in `provides`,
             or a `ContractProvision` in `requires` or `optional`, MUST make
             `install` fail with `InvalidDefinition`.
```

```
REQUIREMENT: `Contract.at(contract, version, { methods })` MUST be accepted
             only when `version` has the contract's major, is not above
             `contract.version`, and `methods` is a non-empty subset of the
             contract's method names; otherwise the definition MUST fail
             with `InvalidDefinition` at `install`, `replace` or `enable`.
```

```
REQUIREMENT: A base service that implements a contract MUST be declared in
             `provides` of `Bridger.base({ provides, build })` as a plugin
             declares its own: by the `Contract`, or by `Contract.at` when
             it implements less. Construction MUST fail with a defect naming
             `BridgerOptions.base` when an entry is invalid (BEH-BR-225), or
             names a `ServiceId` that `build` does not make (02 — Host
             Construction, BEH-BR-011; CCR-BR-113).
```

A bare contract in `requires` asks for the version the dependent was compiled
against or a later one of the same major, which is what an author who has
not thought about ranges means. An explicit lower range — `Audit.range("^2.1")`
in a plugin compiled against 2.3 — is a promise by the author to call only
what 2.1 offered; core cannot see calls, so it cannot hold the author to it
(BEH-BR-230).

`Contract.at` is the hook for a provider that implements less than the copy
of the contract it was compiled against: a proxy whose remote side speaks 2.1
([`references/remote/`](../../remote/README.md)), or an adapter. It may claim less, never more.
A contribution to a registry says what it implements in the same way
(BEH-BR-233).

```
REQUIREMENT: `range(r, { sometimes })` MUST give a requirement in whose type the
             members named are optional. A pair in which the provision lacks a
             method of the dependent's contract MUST be incompatible, also when
             the provision is of an earlier version, unless `sometimes` names that
             method. A manifest MUST carry `sometimes` beside `range` (CCR-BR-156,
             CCR-BR-159).
```

A consumer built with 2.1 that takes `^2.0` may meet a provider without the methods of 2.1.
The type said that they are there; now the consumer can say that it knows.

```
REQUIREMENT: The identifier of a range with `sometimes` MUST be another than that of the
             contract, so that a build that lists it cannot get the service
             with the plain key, whose type says that every member is there
             (CCR-BR-157).
```

```
REQUIREMENT: The type that `range` gives with `sometimes` MUST be one that a package can name in the
             declarations it emits: core MUST export `Contract.Partly` (CCR-BR-168).
```

## BEH-BR-228: Compatibility is checked when a pair is registered

> **Invariant:** [INV-BR-031](../invariants.md#inv-br-031-a-registered-contract-requirement-is-satisfied-by-its-registered-provider), [INV-BR-012](../invariants.md#inv-br-012-a-definition-error-registers-nothing)
> **See:** [ADR-BR-040](../decisions/040-versioned-contracts-in-core.md), [ADR-BR-003](../decisions/003-one-provider-per-key-per-realm.md)
> **Satisfies:** [URS-BR-029](../urs.md#urs-br-029-evolve-a-service-contract-without-breaking-its-consumers)
> **Risk:** [RSK-BR-010](../gxp/03-risk-assessment.md#rsk-br-010), [RSK-BR-025](../gxp/03-risk-assessment.md#rsk-br-025)

```ts
// illustrative — not type-checked
class IncompatibleContract extends Schema.TaggedError<IncompatibleContract>()("IncompatibleContract", {
  serviceId: Schema.String,
  dependent: Schema.Union([PluginId, Schema.Struct({ registry: Schema.String })]),
  provider: Schema.Union([PluginId, Schema.Literals(["base", "application"])]),
  required: Schema.String,                        // the dependent's range
  provided: Schema.optional(Schema.String),       // the provision's version; absent when the provider declares no contract
  missingMethods: Schema.Array(Schema.String),    // sorted; empty unless only method names failed
  mismatchedMethods: Schema.Array(Schema.String)  // sorted; methods both sides name whose schemas do not fit (clause 3b)
}) {}

type DefinitionError = DuplicatePlugin | DuplicateProvider | DependencyCycle | InvalidDefinition
                  | IncompatibleContract | IncompatibleEvent            // IncompatibleEvent: 16, BEH-BR-138
                  | IncompatibleEngine                                 // 27, BEH-BR-242
```

A *registered pair* is a registered, non-`disabled` plugin D whose `requires`
holds a contract reference for `ServiceId` S, and the provider P of S in D's
resolution scope under `scopeOf` — a registered, non-`disabled` plugin, or the
base. The pair is *compatible* when:

1. P declares a provision for S (a contract reference in `provides`, its own
   or that of the base), and
2. the provision's version satisfies D's range (BEH-BR-226), and
3. when the provision's version is not below the version of D's contract
   object, every method name of D's contract object appears in the
   provision's methods, and
3b. every method named by both D's contract object and the provision, and
   fingerprinted on both sides, *fits*: it has the same schema digest in
   both, or the copy with the higher `schemaVersion` only added to the
   other's schemas what BEH-BR-230 lets a later version add.

```
REQUIREMENT: `install`, `replace` and `enable` MUST fail with
             `IncompatibleContract` when completing the call would leave an
             incompatible registered pair in which the plugin the call names
             is the dependent or the provider. The check MUST run against
             the definitions registered when the call is linearized — for
             `replace`, excluding the definition being replaced — and MUST
             register nothing when it fails. An `install` with
             `disabled: true` (03 — Installation, BEH-BR-023) forms no
             registered pair, so it MUST NOT fail with
             `IncompatibleContract`; nor does a `replace` that leaves the
             plugin disabled (07 — Replacement and Reactivation,
             BEH-BR-050). Their pairs are checked at `enable`
             (BEH-BR-062). While a `replace` is in flight, every definition
             that the plugin may still put in place counts, as it does for
             the provider slots (BEH-BR-050) (CCR-BR-105).
```

```
REQUIREMENT: `Contract.make` MUST give every method a *schema digest*: a
             stable hash of the encoded-side JSON Schema of its `payload`,
             `success` and `error` and of its `stream` flag, computed over
             sorted keys and ignoring the annotations `title`,
             `description` and `examples`, but no field of that name, so two
             separately built copies of one contract agree. The hash is
             FNV-1a, 64 bits: it tells versions apart and protects against
             nobody. A method
             whose codecs have no canonical JSON Schema MUST take
             `MethodSpec.digest` when given and otherwise carry no digest,
             and a method without a digest on either side MUST NOT be
             compared. `descriptor.schemas` MUST list the digests, sorted by
             method, with the JSON Schemas they were computed from. A pair failing 3b MUST fail with `IncompatibleContract`,
             `provided` the provision's version, `missingMethods` empty and
             `mismatchedMethods` the differing methods, sorted.
```

```
REQUIREMENT: Two digests that differ MUST NOT fit when both sides have one
             `schemaVersion`, or when either method has no `shapes`. Else the
             schema of the later copy MUST be that of the earlier, but for:
             - in `payload`, a property more that is not required;
             - in `success`, a property more, required or not;
             each only in an object that allows any other property, and also
             within the items of a list, the values of a record, a property,
             or the members of a union, which MUST stay as many and in their
             order. `error` and `stream` MUST be the same. A schema that is
             given by reference MUST be compared as what it refers to, also
             where it contains itself, so that its name does not count.
             Whatever else differs MUST NOT fit (CCR-BR-135).
```

```
REQUIREMENT: When several pairs are incompatible, the error MUST name the
             first: pairs where the named plugin is the dependent, in the
             order of its `requires`, then pairs where it is the provider,
             by dependent ID and then dependent realm, each in code-unit
             order.
```

```
REQUIREMENT: The definition checks of BEH-BR-018 MUST run in this order:
             `UnknownRealm`, `InvalidDefinition`, `IncompatibleEngine`,
             `DuplicatePlugin`, `DuplicateProvider`, `DependencyCycle`,
             `IncompatibleContract`.
```

```
REQUIREMENT: A requirement on a key that has no provider in the scope MUST
             NOT be checked; the dependent waits as before (05 — Activation,
             BEH-BR-033). The check MUST run when a provider is registered,
             replaced or enabled.
```

```
REQUIREMENT: The checks MUST read declarations only — contract references,
             provisions and manifests (27 — Manifest and Lazy Activation,
             BEH-BR-242). They MUST NOT build, resolve or call any service,
             and MUST NOT call a lazy plugin's `load`.
```

Checking at registration, like the provider-slot check of BEH-BR-019, puts
the failure on the call that would create the incompatibility, with both
plugins named, instead of on some later activation. Its cost is the same
install-order sensitivity [ADR-BR-003](../decisions/003-one-provider-per-key-per-realm.md)
already accepts: a provider replaced by a lower minor that a registered
dependent needs is refused; the dependent must be replaced or removed first.
That refusal is the point — it is what stops a `replace` from taking a method
away from a running consumer.

**Settled here.** (1) Compatibility is decided between *registered* plugins,
not only active ones, for the reason slots are reserved at registration: an
answer that depended on which plugin happened to be active would change with
timing. (2) The method check applies only when the provider is at least as
new as the dependent's copy of the contract. When the dependent's copy is
newer — it declared a lower range — its copy lists methods the provider is
allowed not to have. (3) A plain-key provider of a `ServiceId` a dependent
requires through a contract is incompatible (`provided` absent): an
unversioned provision cannot satisfy a range.

**Settled here (CCR-BR-135).** (1) It does not matter which side is ahead. A
consumer with the later copy says by its range that it does without what came
later, as it does for methods. (2) The version that decides is that of the copy
and not the one that is claimed: a provider that speaks 2.1 with
`Contract.at` still has the schemas of its own 2.4. (3) A field is refused as an
addition where every other name had a meaning already, as in a struct with a
record beside its fields: the older side would read it as one of those.

**Settled (CCR-BR-025).** Earlier revisions left open that `reconcile`
acted on entries in list order, so a list that upgrades a provider and
installs a dependent needing the upgrade converged only if the provider's
entry came first (gap G36). `reconcile` now orders its changes providers
first ([18 — Reconciliation and Confluence](./18-reconciliation-and-confluence.md),
BEH-BR-156), and an atomic apply undoes the whole list when a check still
refuses an entry ([32 — Generic Gate and Plan](./32-generic-gate-and-plan.md),
BEH-BR-322). A provider *narrowed* under a listed dependent's current
definition still needs two runs, as BEH-BR-156 states.

```
REQUIREMENT: When code that a lazy plugin has loaded does not fit a dependent, as its manifest had no schemas, the build
             of the dependent MUST fail with the code "IncompatibleContract" and the message of that error (CCR-BR-172).
```

## BEH-BR-229: Between two contract references, version checks replace the object check

> **Invariant:** [INV-BR-015](../invariants.md#inv-br-015-key-identity-is-checked-by-identifier-and-by-object), [INV-BR-031](../invariants.md#inv-br-031-a-registered-contract-requirement-is-satisfied-by-its-registered-provider)
> **See:** [ADR-BR-040](../decisions/040-versioned-contracts-in-core.md), [ADR-BR-011](../decisions/011-serviceid-is-key-identity.md)
> **Satisfies:** [URS-BR-029](../urs.md#urs-br-029-evolve-a-service-contract-without-breaking-its-consumers), [URS-BR-020](../urs.md#urs-br-020-load-plugin-definitions-dynamically-while-running)
> **Risk:** [RSK-BR-010](../gxp/03-risk-assessment.md#rsk-br-010)

```
REQUIREMENT: When a dependent's requirement and its provider's provision for
             one `ServiceId` are both contract references, the activation
             MUST NOT fail with `KeyMismatch` because they are different
             objects (05 — Activation, BEH-BR-038). Their compatibility is
             the registered-pair check of BEH-BR-228.
```

```
REQUIREMENT: When either side is a plain key, BEH-BR-038 MUST apply
             unchanged, comparing the plain key with the other side's
             `Contract.serviceKey`: the same object binds, a different object fails
             with `KeyMismatch`.
```

```
REQUIREMENT: For a key in `optional`, an incompatible provider MUST be
             treated as absent: `OptionalService.use` MUST return `None` and
             `whenAvailable` MUST NOT run for it, as if the key had no
             active provider (15 — Optional and Reactive Dependencies).
             An incompatible optional pair MUST NOT fail any operation.
             `Host.use`, `useAll` and `lease` with a contract reference
             MUST treat an incompatible provider as absent in the same way,
             and fail with `ServiceUnavailable` (CCR-BR-105). A provider that is also
             under another key object MUST be a `KeyMismatch`, and not absent
             (15, BEH-BR-131; CCR-BR-195).
```

Two separately bundled copies of a contract package are exactly the case
ADR-BR-011 had to refuse: identical identifiers, different objects, and no
way to tell whether the shapes agree. Two *contracts* carry the information
that was missing, so the refusal is replaced by a comparison. Two plain keys,
or a plain key against a contract, still carry nothing to compare, and keep
the strict rule.

**Settled here.** An optional dependency is used "if present". A provider
that is present but incompatible is, for that dependent, not a provider it
can use; treating it as absent keeps optional keys from ever failing an
operation (BEH-BR-129) and from ever binding to a version the dependent did
not accept.

## BEH-BR-230: Add-only evolution within a major

> **See:** [ADR-BR-040](../decisions/040-versioned-contracts-in-core.md)
> **Satisfies:** [URS-BR-029](../urs.md#urs-br-029-evolve-a-service-contract-without-breaking-its-consumers)
> **Risk:** [RSK-BR-025](../gxp/03-risk-assessment.md#rsk-br-025)

Within one major (one `ServiceId`), a later minor or patch of a contract may
only add. The rules, for majors ≥ 1 (for major 0 they apply within one
minor):

| Change | Allowed within a major |
| --- | --- |
| Add a method | Yes (minor) |
| Add an optional field to a payload | Yes (minor); the provider must accept its absence |
| Add a field to a success value | Yes (minor); dependents ignore what they do not know (BEH-BR-231) |
| Fix behaviour without changing the schemas | Yes (patch) |
| Remove or rename a method, field or literal member | No — new major |
| Add a required payload field, or make an optional one required | No — new major |
| Change a field's type, a unit, or the meaning of a value | No — new major |
| Add a member to an error union, or turn a non-stream method into a stream | No — new major |
| Change a method's declared `timeout` (BEH-BR-234) | Yes (patch); core does not compare it |

```
REQUIREMENT: Documentation MUST state these rules, and MUST state that core
             checks three of their consequences, when a pair is registered:
             the method names and the schemas of BEH-BR-228, and the major in
             the `ServiceId` (BEH-BR-225). It cannot check a unit, the meaning
             of a value, or that a provider accepts the absence of a field.
```

```
REQUIREMENT: The core MUST compare schemas only as BEH-BR-228 says, for a
             registered pair, and MUST NOT reject a contract by itself for a
             schema change. A schema diff of a release against the one
             before it, and whether its version was raised as it must be,
             belong to a companion (`@bridger/kit`'s contract check,
             `references/kit/`) (CCR-BR-135).
```

```
REQUIREMENT: Documentation MUST state that a dependent declaring a range
             below the version it was compiled against MUST call only the
             methods and fields of the range's lowest version, and that core
             cannot detect a call outside it.
```

The check catches what breaks a rule of this table on the wire at the call that
would expose it: a method removed, a field that became required, a type that
changed. It compares the JSON Schemas of the encoded side, so it needs no rules
about defaults and transformations, which are not on the wire. Until CCR-BR-135
core compared digests alone, and so refused the additions that this table allows.
Adding an error member is a
breaking change because an exhaustive `catchTags` in a dependent compiled
against the earlier error union would not handle it.

## BEH-BR-231: Decoding ignores unknown fields

> **See:** [ADR-BR-040](../decisions/040-versioned-contracts-in-core.md)
> **Satisfies:** [URS-BR-029](../urs.md#urs-br-029-evolve-a-service-contract-without-breaking-its-consumers)

```ts
// illustrative — not type-checked
declare const Contract: {
  readonly parseOptions: { readonly onExcessProperty: "ignore" }   // the only options a contract codec may use
  // ...
}
```

```
REQUIREMENT: The core MUST NOT decode or encode contract payloads. A call
             between two plugins in one host passes values directly, as for
             any service.
```

```
REQUIREMENT: Core documentation MUST state that every codec built from a
             contract's schemas — by a remote, federation, command or
             tooling companion — MUST decode with `Contract.parseOptions`:
             unknown properties are ignored, never an error and never
             preserved into the decoded value.
```

```
REQUIREMENT: `Contract.parseOptions` MUST be a frozen constant. The core
             MUST NOT read it itself.
```

Ignoring unknown fields is what lets a 2.3 provider answer a 2.1 dependent
across a boundary: the extra fields of the newer success value are dropped
by the older side's decoder instead of failing it. Core states the rule and
exports the one constant every companion uses, so that two companions cannot
make different choices about the same contract; in-process, a value with
extra properties is already harmless to code that does not read them.

## BEH-BR-232: Seams for negotiation, and what stays in companions

> **See:** [ADR-BR-040](../decisions/040-versioned-contracts-in-core.md), [ADR-BR-027](../decisions/027-core-exclusions.md)
> **Satisfies:** [URS-BR-029](../urs.md#urs-br-029-evolve-a-service-contract-without-breaking-its-consumers), [URS-BR-030](../urs.md#urs-br-030-know-what-a-plugin-declares-before-running-its-code)
> **Risk:** [RSK-BR-025](../gxp/03-risk-assessment.md#rsk-br-025)

```ts
// illustrative — not type-checked
interface PluginInspection {
  // ... (13 — Observability and Diagnostics)
  readonly contracts: {
    readonly requires: readonly { readonly serviceId: ServiceId; readonly range: ContractRange; readonly bound?: ContractVersion }[]
    readonly provides: readonly ContractDescriptor[]     // with the provision's version and methods
  }
}
```

```
REQUIREMENT: The core's negotiation seams MUST be exactly these: the
             `ContractDescriptor` of BEH-BR-225; `Contract.satisfies` and
             `Contract.maxSatisfying` of BEH-BR-226; `Contract.at` of
             BEH-BR-227; `IncompatibleContract` of BEH-BR-228, which a
             companion MAY use as the cause of an activation it fails;
             `PluginInspection.contracts`; and the declared method timeouts
             of BEH-BR-234. The core MUST NOT contain a
             negotiation protocol, a handshake, or a policy choosing among
             offered versions.
```

```
REQUIREMENT: `PluginInspection.contracts` MUST list each contract
             requirement with its range and, while the dependent is bound,
             the version of the provision it was bound to (`bound`), and
             each provision with its version and methods. Plain keys MUST
             NOT appear in it. Keys of `optional` are not listed: what is
             there changes while the plugin runs.
```

```
REQUIREMENT: The core MUST NOT depend on `effect/rpc`. Derivation of an
             `RpcGroup`, a JSON Schema or a Promise client from a contract
             belongs to companions.
```

```
REQUIREMENT: Whatever registers a provision of a contract at version V —
             a plugin, a remote or federation proxy, a session child —
             MUST deliver only an implementation that serves every method of
             V. A proxy that learns at run time which version a peer serves
             MUST provide the contract only while the peer serves a version
             v that satisfies the range `"^" + V`, decided with
             `Contract.satisfies` (for a major ≥ 1, the same major and
             v ≥ V; for major 0, the same minor and v ≥ V, the span
             add-only evolution covers, BEH-BR-230); it
             MUST NOT provide it, nor fail the host's checks, for any other
             peer. A proxy, server or generator MUST NOT be built for a local
             contract (BEH-BR-225).
```

```
REQUIREMENT: A contract's major is part of its `ServiceId` (BEH-BR-225), so
             a provision MUST NOT change major after registration. A
             companion that follows a peer across majors MUST register one
             provision (one proxy) per major; core MUST NOT offer a way to
             re-key a registered provision.
```

How a remote proxy uses these seams, as [`references/remote/`](../../remote/README.md)
specifies it: the proxy plugin is registered with a provision at the version
its manifest declares, and its build opens nothing — the link becomes
`active` whether or not the peer is reachable, and opens sessions in a
background fiber afterwards. When a session's guest offers the versions it
speaks, the proxy accepts the session only if one satisfies `"^" + V`; it
then mounts the session's child, which provides
the contract at V. A guest that serves no such version gets no session: the
contract stays unprovided, its dependents stay `waiting`, and the mismatch
is reported in the companion's status with an `IncompatibleContract` cause,
not as a failed activation. The host never negotiates — it sees a provision
fixed at registration and a provider that is present or absent. Federation's
skew handshake ([`references/federation/`](../../federation/README.md)) uses
the same seams with one import proxy per (peer, key, major): its handshake
accepts or refuses that import and never picks a major for a session; its
`IncompatiblePeer` error and N/N−1 window are its own. The kit's contract
check and generated clients ([`references/kit/`](../../kit/README.md)) use
them too.

**Settled here.** A provision is fixed at registration, never at build or at
session time. A version chosen later would make the registration-time check
of BEH-BR-228 meaningless and let a dependent bind to a version nobody
compared: a dependent requiring `^2.1` must never be served by a peer at
2.0.0 through a provision registered at 2.1.0. A proxy that cannot honour what
it declared provides nothing, visibly, instead.

## BEH-BR-233: A registry may declare a contract, and every contribution is checked against it

> **Invariant:** [INV-BR-049](../invariants.md#inv-br-049-a-contract-checked-registry-holds-only-compatible-contributions)
> **See:** [ADR-BR-052](../decisions/052-typed-registries.md), [ADR-BR-040](../decisions/040-versioned-contracts-in-core.md), [ADR-BR-024](../decisions/024-shared-state-helpers.md)
> **Satisfies:** [URS-BR-052](../urs.md#urs-br-052-rely-on-the-contract-version-of-every-implementation-in-an-extension-point), [URS-BR-029](../urs.md#urs-br-029-evolve-a-service-contract-without-breaking-its-consumers), [URS-BR-014](../urs.md#urs-br-014-contribute-to-a-shared-extension-point-safely)
> **Risk:** [RSK-BR-060](../gxp/03-risk-assessment.md#rsk-br-060), [RSK-BR-025](../gxp/03-risk-assessment.md#rsk-br-025)

```ts
// illustrative — not type-checked
const Ordering = Contract.make(OrderingKey, { version: "2.3.0", methods: { placeOrder, status, cancel } })

// The registry is the one provider of its key (31, BEH-BR-307); it now states what it accepts.
const wholesalers = yield* ContributionRegistry.make({ name: "wholesalers", contract: Ordering, range: "^2.1" })

yield* wholesalers.add("acme", acmeApi, { implements: Ordering })                    // all methods of 2.3.0
yield* wholesalers.add("beta", betaApi, { implements: Contract.at(Ordering, "2.1.4", { methods: ["placeOrder", "status"] }) })
yield* wholesalers.add("gamma", gammaApi, { implements: Shipping })   // does not compile; untyped: IncompatibleContract, `provided` absent

const newer = yield* wholesalers.within("^2.3")   // only "acme" is in it
```

```
REQUIREMENT: `ContributionRegistry.make` MUST accept an optional `contract`
             (a `Contract`, BEH-BR-225) and an optional `range` (default
             `"^" + contract.version`). With a `contract`, the registry's
             value type MUST be the contract's service shape, and `make` MUST
             die with a defect naming the registry when the contract is
             invalid (BEH-BR-225) or `range` breaks BEH-BR-226 or leaves the
             contract's major. A `range` without a `contract` MUST be such a
             defect too. `within(range)` MUST return an `Effect` and report
             a `range` that breaks BEH-BR-226 or leaves the contract's major
             as the same kind of defect, never as a synchronous throw. A
             registry without a `contract` MUST NOT have it.
```

```
REQUIREMENT: On a registry made with a `contract`, every `add` MUST declare
             what its value implements, with `implements`: a
             `ContractClaim`, which is what `provides` of a definition
             takes. That is the contributor's own copy of the contract, or
             `Contract.at(copy, version, { methods })` for one that speaks
             an earlier version. Its copy takes part in clause 3b of
             BEH-BR-228 method by method. The pair formed
             by the registry — as the dependent, with its `range` and its
             contract object — and the contribution — as the provision — MUST
             be compatible by the conditions of BEH-BR-228. A contribution
             without `implements`, or with a claim of another `ServiceId`,
             which only untyped code can make, MUST be incompatible, as a
             plain-key provider is (BEH-BR-228, Settled 3) (CCR-BR-116).
```

```
REQUIREMENT: An incompatible `add` MUST fail with `IncompatibleContract`,
             with `serviceId` the contract's `ServiceId`, `dependent`
             `{ registry: name }`, `provider` the contributing plugin (from
             `@bridger/core/ActivePlugin`), or `"application"` when no
             plugin is active, `required` the registry's `range`, `provided`
             the claimed version (absent without a claim of this
             `ServiceId`) and
             `missingMethods` as BEH-BR-228 defines it, and MUST register
             nothing. The check MUST run after a wired `AccessPolicy` allows
             the contribution and before the id is reserved
             (19 — Contribution Registry, BEH-BR-163).
```

```
REQUIREMENT: `implements` on a registry made without a `contract`, or one that
             contradicts itself — a version above that of its copy, or a
             method that the copy does not have (BEH-BR-227) — MUST be
             rejected at `add` as a defect and MUST register nothing.
```

```
REQUIREMENT: The check MUST read declarations only: the registry's contract
             and range and the contribution's `implements`. It MUST NOT
             inspect, call or decode the contributed value, and core MUST NOT
             describe a passing check as evidence that the value behaves as
             the declared version says.
```

```
REQUIREMENT: On a contract registry, `within(range)` MUST return a reader
             whose `get`, `view`, `changes`, `use`, `useAll` and `acquire`
             treat every
             entry whose declared version does not satisfy `range` as
             absent: `get` returns `None`, views omit it, `use` fails with
             `ContributionUnavailable`; the reader holds and drains exactly
             as the registry does (19 — Contribution Registry, BEH-BR-166,
             BEH-BR-167). A `range` that
             breaks BEH-BR-226 or leaves the registry contract's major MUST
             be a defect at the call.
```

Before this behaviour, the one place where several implementations of one
contract meet — a registry, as BEH-BR-307 requires — was also the one place
where nothing compared versions: a connector compiled against 2.0 could
contribute to a registry whose consumers call methods added in 2.3, and the
first sign would be a missing method at call time. The registry now plays
the part a dependent plays in BEH-BR-228: it states the range it accepts,
and each contribution states the version it implements, so the refusal lands
on the `add` that would create the mismatch, naming both sides.

**Settled here.** (1) The check reuses `IncompatibleContract` and the three
conditions of BEH-BR-228 rather than a registry-specific error, so that a
tool that explains one explains both. `dependent` is `{ registry }` there
because a registry is not a plugin. `implements` takes the same reference as
`provides` for the same reason: a contributor that names a version as text has
nothing whose schemas could be compared (CCR-BR-116). (2) Range filters
are per call: one registry can serve a consumer that needs 2.3 and another
that is content with 2.1, without two registries. (3) A contract registry
(31 — Selecting an Implementation, BEH-BR-307) is where several implementations of one
contract meet and are checked (CCR-BR-029, agent review R1-14).

```
REQUIREMENT: The type of `add` of a contract registry MUST accept the shape of the
             version that the contribution names with `Contract.at`, also when
             the registry has a later one (CCR-BR-157).
```

## BEH-BR-234: A contract method may declare a call timeout, which core does not enforce

> **See:** [ADR-BR-040](../decisions/040-versioned-contracts-in-core.md), [ADR-BR-027](../decisions/027-core-exclusions.md)
> **Satisfies:** [URS-BR-029](../urs.md#urs-br-029-evolve-a-service-contract-without-breaking-its-consumers), [URS-BR-010](../urs.md#urs-br-010-detect-a-plugin-that-waits-forever)
> **Risk:** [RSK-BR-025](../gxp/03-risk-assessment.md#rsk-br-025)

```ts
// illustrative — not type-checked
const Payments = Contract.make(PaymentsKey, {
  version: "1.2.0",
  methods: {
    authorize: Contract.method({ payload: AuthRequest, success: AuthResult, error: Declined, timeout: "20 seconds" }),
    status:    Contract.method({ payload: StatusRequest, success: Status, timeout: "2 seconds" })
  }
})
// Payments.descriptor.timeouts = [{ method: "authorize", millis: 20000 }, { method: "status", millis: 2000 }]
```

```
REQUIREMENT: `MethodSpec.timeout` MUST be optional. When present it MUST be
             a finite, positive duration; any other value MUST make the
             contract invalid (BEH-BR-225). `descriptor.timeouts` MUST list
             every declared timeout in milliseconds, sorted by method name in
             code-unit order, and MUST be empty when none is declared.
```

```
REQUIREMENT: Core MUST NOT enforce a method timeout: it MUST NOT bound,
             interrupt or fail a call between two plugins in one host because
             of it, and it MUST NOT compare timeouts in any compatibility
             check (BEH-BR-228, BEH-BR-233).
```

```
REQUIREMENT: Core documentation MUST state that a companion proxy serving a
             contract across a boundary (the remote and federation
             companions) reads `descriptor.timeouts` as the method's
             default call bound, that the bound it applies is the smallest of
             that value, its own per-link option and the remaining time of the
             caller's `Annotation.Deadline`
             ([30 — Operation Context Annotations](./30-operation-context-annotations.md),
             BEH-BR-291), and that a method without a declared timeout falls
             back to the companion's own default.
```

A method's expected duration is part of what the contract's author knows —
an authorisation that may wait on a card network is not a status lookup —
and every proxy of the contract needs it, so it belongs beside the method,
not in each proxy's options (gap G48). In one host a call is a function
call: core puts no clock on it and adds none here.

**Settled here.** (1) The timeout is a declaration carried as data, like the
method names; core reads it nowhere. (2) Changing it is allowed within a
major (BEH-BR-230): it changes no shape a dependent compiled against.

## BEH-BR-235: A proposal contract lets a plugin answer with data and gives it no way to write

> **See:** [ADR-BR-055](../decisions/055-proposal-contracts.md), [ADR-BR-040](../decisions/040-versioned-contracts-in-core.md), [ADR-BR-052](../decisions/052-typed-registries.md)
> **Satisfies:** [URS-BR-036](../urs.md#urs-br-036-let-several-plugins-take-part-in-one-decision-under-a-stated-failure-policy), [URS-BR-014](../urs.md#urs-br-014-contribute-to-a-shared-extension-point-safely)
> **Risk:** [RSK-BR-032](../gxp/03-risk-assessment.md#rsk-br-032)

```ts
// illustrative — not type-checked
const OrderReview = Contract.proposal(OrderReviewKey, {
  version: "1.0.0",
  methods: { review: Contract.method({ payload: Order, success: Schema.Array(Effects), error: ReviewError }) }
})
// OrderReview.descriptor.proposal = true

const reviews = yield* ContributionRegistry.make({ name: "order-reviews", contract: OrderReview, withheld: [Database] })
// in a plugin that declares neither Database nor a local contract:
yield* (yield* OrderReviews).add("transport", { review: (order) => Effect.succeed([addLine("transport", 900)]) }, { implements: OrderReview })
```

```
REQUIREMENT: `Contract.proposal(key, { version, methods })` MUST return a
             contract (BEH-BR-225) whose `descriptor.proposal` is `true`; the
             field MUST be absent from the descriptor of any other contract.
             A method declared with `stream`, or without a `payload` or a
             `success` schema, MUST make the contract invalid. A method
             whose Effect needs a service from its caller's environment MUST
             be a compile error.
```

```
REQUIREMENT: On a registry made with a proposal contract, an `add` made in a
             plugin's activation MUST die with `AccessDenied`, kind
             "contribute" and subject `<registry>/<id>`, and MUST register nothing, when the plugin's
             definition or that of any of its ancestors (14 — Children and
             Groups) lists in `requires` or `optional` a local contract, in
             any range or by its bare key, or a key listed in the registry's `withheld` option.
             The reason MUST name the declared keys. For a lazy plugin the
             loaded definition MUST be read. The check MUST run after a
             wired `AccessPolicy` and before the contract check of
             BEH-BR-233. An `add` made in an activation whose principal was
             cleared MUST be refused in the same way.
```

```
REQUIREMENT: `withheld` on a registry made without a proposal contract MUST
             be a defect of `make`. An `add` made outside any plugin, by the
             application, MUST NOT be subject to the check.
```

```
REQUIREMENT: Core documentation MUST state that the check reads
             declarations, that it bounds only what the host delivers
             (05 — Activation, BEH-BR-036), and that it does not confine code
             running in the same process.
```

A participant in a business operation should be able to say "add this line"
or "refuse, the budget is spent" without being able to save anything. A
local contract is refused because it exists to carry what cannot cross a
boundary, an open transaction first among them. A plain key says nothing
about what it gives, so the application names the ones that write.

**Settled here.** (1) The refusal is a defect, like every other access
refusal at `add` (28 — Plugin Principal and Mandatory Policy, BEH-BR-264):
the activation fails visibly and the other participants are unaffected.
(2) Ancestors count because a parent can hand a service it holds to the
child it mounts. (3) A plugin whose job is to write business tables is a
module of the application (ADR-BR-055).

```
REQUIREMENT: `Contract.proposal(key, { participants })` MUST say whether a plugin that declares a
             local contract may contribute: "closed", the default, that it may not, and
             "open" that it may. `withheld` MUST hold for both (CCR-BR-159).
```

A rule that reads a limit from the database had to be split into a plugin that reads
and one that judges. The one who writes the contract knows whether its answers lead to writes, so that one says it.

## BEH-BR-236: Proposals are collected from every participant, or the collection fails

> **See:** [ADR-BR-055](../decisions/055-proposal-contracts.md), [ADR-BR-024](../decisions/024-shared-state-helpers.md)
> **Satisfies:** [URS-BR-036](../urs.md#urs-br-036-let-several-plugins-take-part-in-one-decision-under-a-stated-failure-policy), [URS-BR-014](../urs.md#urs-br-014-contribute-to-a-shared-extension-point-safely)
> **Risk:** [RSK-BR-032](../gxp/03-risk-assessment.md#rsk-br-032)

```ts
// illustrative — not type-checked
declare const collect: <A, K extends keyof A>(
  registry: ContributionRegistry.Registry<A>, method: K, payload: PayloadOf<A[K]>,
  options: {
    readonly timeout: Duration.Input                 // per participant; no default
    readonly deadline?: Duration.Input               // for the whole collection; default none
    readonly required?: readonly string[]            // contribution ids that must take part
    readonly requiredFrom?: readonly string[]        // ids of plugins that must take part, whatever the ids of their contributions
    readonly onFailure?: "refuse" | "report"         // default "refuse"
    readonly concurrency?: number                    // default 8
  }
) => Effect.Effect<{
  readonly proposals: readonly { readonly id: string; readonly version: string; readonly value: SuccessOf<A[K]> }[]
  readonly failures: readonly ProposalFailure[]
}, ProposalsFailed>

interface ProposalFailure {
  readonly id: string                                // "any" for a plugin of `requiredFrom`
  readonly plugin?: PluginId                         // whose contribution is absent, when it has to be of that one
  readonly reason: "absent" | "unsupported" | "failed" | "defect" | "timeout" | "withdrawn" | "invalid"
  readonly tag?: string                              // the `_tag` of a participant's own error or defect
}

const { proposals } = yield* Proposals.collect(reviews, "review", order, { timeout: "2 seconds", required: ["budget"] })
yield* sql.withTransaction(checkStillCurrentThenWriteAll(order, proposals))   // the application's own transaction
```

```
REQUIREMENT: `Proposals.collect` MUST call the method on every contribution in
             the registry's view, each under a hold (19 — Contribution
             Registry, BEH-BR-166) bounded by `timeout`, with at most
             `concurrency` calls at once. It MUST NOT retry a call.
             `proposals` MUST be in the order of the registry's view
             whatever order the answers arrive in. The view is that of the
             realm of the call, or of the `forRealm` reader that is given
             instead of a registry, and stays so for the whole collection
             (19, BEH-BR-165; CCR-BR-134).
```

```
REQUIREMENT: Each participant MUST receive its own copy of the payload,
             encoded and decoded with the method's `payload` schema, and its
             answer MUST be copied through the `success` schema in the same
             way. An answer that does not encode, copy as data and decode
             MUST be the failure "invalid". Shared memory is not data. A
             payload that does not encode, or whose encoding throws, MUST be
             a defect of the caller that quotes no value.
```

```
REQUIREMENT: A participant's code MUST run in a closed context (05 —
             Activation, BEH-BR-036), under the principal its contribution
             was added with and with the caller's actor and active plugin
             reset, so that no service of the caller, an open transaction
             included, reaches it. It MUST keep what the caller holds
             (12 — Reentrancy, BEH-BR-088) and those of the caller's
             annotations that flow to listeners (30, BEH-BR-292), thus its
             deadline (CCR-BR-105). It MUST run in a fiber started without
             those services, and its answer MUST be encoded, copied and
             decoded in that fiber, since reading an answer may run the
             participant's code.
```

```
REQUIREMENT: `collect` MUST return at most one second after a participant's
             `timeout`, or after its own interruption, even when the
             participant ignores being interrupted. Such a participant keeps
             its hold until it ends, and its removal is bounded as in
             BEH-BR-167. While as many calls of one participant as
             `listenerConcurrency` of the host whose code asks (default 64
             without one) are left behind so, it MUST NOT be asked, and
             MUST be the failure "timeout" at once (16, BEH-BR-142;
             CCR-BR-211). A participant that collects, itself or through code
             that it waits for, from a registry it is being asked by MUST be
             a "defect". A listener of an `emit` is no such code
             (CCR-BR-202).
```

```
REQUIREMENT: A participant that has not answered in time MUST be "timeout", also
             when it breaks as it is interrupted. That defect MUST be logged
             once as a warning that names the contribution, its plugin when it
             has one, the registry and the method, whenever it comes. One with which a participant answers in time is in its
             failure, and MUST NOT be logged (CCR-BR-227).
```

```
REQUIREMENT: With `deadline`, the whole collection MUST be bounded by it or
             by the `Deadline` that the caller carries (30, BEH-BR-291),
             whichever is earlier. A participant that has not answered by
             then, or was not asked yet, MUST be the failure "timeout", and
             `collect` MUST return at most one second later. A `deadline`
             that is not positive and finite MUST be a defect (CCR-BR-148).
```

```
REQUIREMENT: The version returned MUST be that of the contribution asked. One
             replaced since the view was read MUST be the failure
             "withdrawn". One that ends its own fiber, throws, or returns no
             Effect MUST be a "defect".
```

```
REQUIREMENT: When any participant fails, or an id in `required` is not in
             the view, `collect` MUST fail with `ProposalsFailed { registry,
             method, failures }` and return no proposal; with `onFailure:
             "report"` it MUST return the proposals it has and the
             failures. A failure MUST carry the id, the reason and at most
             the error's `_tag`, and the plugin where one is named, never a message or a value. Interrupting
             the caller MUST interrupt the calls and MUST NOT be reported as
             a failure.
```

```
REQUIREMENT: `collect` MUST read the `HostLink` of its fiber (27 — Manifest
             and Lazy Activation, BEH-BR-250). Each contribution with
             `role: "veto"` that the link declares for the registry, whose
             owner is of the realm of the collection or of the default
             realm, whatever its status, "active" included (CCR-BR-149), and that is not in the view MUST be
             the failure "absent", as one in `required`; the declarations
             MUST be read before the view. Before it reads the view, `collect` MUST start each
             plugin that sleeps and declares a contribution to the registry,
             whatever its role, and wait for it, at most `timeout` and never past the
             deadline (19, BEH-BR-168; CCR-BR-156).
             Without a link it knows of none (CCR-BR-142).
```

```
REQUIREMENT: `Proposals` MUST NOT open, receive or commit a transaction. Core
             documentation MUST state that the caller writes after `collect`
             has returned, in one transaction of its own, and checks inside
             it that the data the proposals were based on is still current.
```

The default refuses because the caller of a business operation cannot know
what a silent participant would have said: a budget plugin that crashed may
have been about to refuse. A refusal by a participant is an ordinary answer,
expressed in the contract's own `success` schema, and is not a failure.

**Settled here.** (1) `timeout` has no default: how long an order may wait
is a business rule. (2) `required` names contribution ids rather than plugin
ids, as a registry does. An empty registry
with no `required` and no declared veto returns no proposals: the application
that needs a participant says so. A veto of a disabled or failed plugin counts
too, and one that its plugin has not added, as when the ids differ by a letter:
who wants the decision without it removes the plugin
([ADR-BR-050](../decisions/050-dormant-veto-and-hook-phases.md)). (3) Only the versions and ids of the participants are
returned with the values, so that the application can record who proposed
what.

```
REQUIREMENT: A declared veto MUST count as absent unless the view has a contribution of that id that the
             declaring plugin added. A plugin of `requiredFrom` that has no contribution in the view MUST
             be the failure "absent" too. Each of these failures MUST name the plugin (CCR-BR-169).
```

Two plugins may choose one id for their vetoes. The second then fails with `DuplicateContribution`, and until then its
veto was taken for the entry of the first: the decision was allowed although a declared rule was never asked.
`required` still names ids, which anybody can take; to rely on the rule of one plugin, name it in `requiredFrom`, as `Event.check` does.

## BEH-BR-237: A decision is asked of every rule, and names who is against it

> **Invariant:** [INV-BR-046](../invariants.md#inv-br-046-a-declared-veto-of-a-plugin-not-yet-loaded-is-never-passed-over-unrecorded)
> **See:** [ADR-BR-057](../decisions/057-decisions-are-asked-of-a-registry.md), [ADR-BR-055](../decisions/055-proposal-contracts.md)
> **Satisfies:** [URS-BR-036](../urs.md#urs-br-036-let-several-plugins-take-part-in-one-decision-under-a-stated-failure-policy), [URS-BR-049](../urs.md#urs-br-049-keep-a-policy-decision-closed-while-a-contributor-to-it-is-not-yet-loaded)
> **Risk:** [RSK-BR-032](../gxp/03-risk-assessment.md#rsk-br-032), [RSK-BR-057](../gxp/03-risk-assessment.md#rsk-br-057)

```ts
// illustrative — not type-checked
type Codes = Readonly<Record<string, object>>       // by code, its details
type Answer<C extends Codes> = { readonly _tag: "Allow" }
  | { [K in keyof C]: { readonly _tag: "Refuse"; readonly code: K; readonly details: C[K] } }[keyof C]
// Answer({ closed: {}, "over-limit": { limit: Schema.Number } })
declare const Answer: <const F extends Record<string, Record<string, Schema.Codec<unknown, unknown>>>>(codes: F) => Schema.Codec<Answer<DetailsOf<F>>, unknown>
declare const allow: Answer<never>
declare const refuse: (code: string, details?: object) => Answer<Codes>   // typed by its arguments

type Verdict<C extends Codes> =
  | { readonly _tag: "Allowed" }
  | { readonly _tag: "Refused"; readonly refusals: readonly [Refusal<C>, ...Refusal<C>[]] }
type Refusal<C extends Codes> =
  | { [K in keyof C]: { readonly _tag: "Refused"; readonly by: string; readonly code: K; readonly details: C[K] } }[keyof C]
  | { readonly _tag: "NoAnswer"; readonly by: string; readonly plugin?: PluginId; readonly reason: ProposalFailure["reason"]; readonly tag?: string }

// `method` is one whose answer is an `Answer`; the options are those of `collect` without `onFailure`
declare const decide: <A, K extends Judging<A>>(
  registry: ContributionRegistry.Registry<A>, method: K, payload: PayloadOf<A[K]>, options: AskOptions
) => Effect.Effect<Verdict<CodesOf<A[K]>>>
```

```
REQUIREMENT: `Proposals.decide` MUST ask every contribution of the registry
             as `collect` does (BEH-BR-236), with the same `timeout`,
             `deadline`, `required`, `requiredFrom` and `concurrency`. It MUST ask all of
             them, also when one has refused already.
```

```
REQUIREMENT: The verdict MUST be `Allowed` when every rule answers `Allow`
             and nobody fails to answer, and `Refused` otherwise. `refusals`
             MUST hold first each rule that refuses, in the order of the
             registry's view, with its code and details; then as "NoAnswer" each failure
             that `collect` would report, with its reason. `decide` MUST NOT
             fail: a rule that is absent, fails or is late is against it.
```

```
REQUIREMENT: A code that `Proposals.Answer` was not given, and details that do
             not fit those of the code, MUST be the failure "invalid". A method that does not give an `Answer` MUST NOT
             compile, and MUST be a defect at run time.
```

```
REQUIREMENT: Documentation MUST state that a registry with no rule, no
             `required` and no declared veto allows everything.
```

What plugins add to an operation, such as a discount, is asked with `collect`
before, and goes into the payload of `decide`, so a rule judges the operation as
it will be. The caller keeps the verdict in its own record: core neither
stores nor publishes it.

**Settled here.** (1) No option lets a rule fail open. A plugin whose outage
must not block is asked with `collect` and `onFailure: "report"`. (2) Who may add
a rule is for the `AccessPolicy` to say (28 — Plugin Principal and Mandatory
Policy, BEH-BR-264). (3) A rule for some operations answers `Allow` for the
others; its outage refuses those too. (4) A rule that hangs costs
its `timeout` on each decision. Only one that also ignores its interruption is no longer asked once too many of its calls are left behind, and then
refuses at once (CCR-BR-211): that protects the process, and no breaker opens because a rule fails. (5) `decide` starts
the plugins that sleep and waits for them, so the first decision is as good as the next. Until
CCR-BR-156 it did not wait, and refused the first with "absent"; and one that was no veto was not asked, without a word.

## BEH-BR-238: An extension point is one key with a version

> **See:** [ADR-BR-058](../decisions/058-an-extension-point-is-a-versioned-key.md), [ADR-BR-040](../decisions/040-versioned-contracts-in-core.md)
> **Satisfies:** [URS-BR-014](../urs.md#urs-br-014-contribute-to-a-shared-extension-point-safely), [URS-BR-029](../urs.md#urs-br-029-evolve-a-service-contract-without-breaking-its-consumers)

```ts
// illustrative — not type-checked
declare const ContributionRegistry: {
  // a key, for `provides` and `requires`; `make()` gives the registry to provide under it
  point<Id, A, Target>(id: `${string}@${number}`, options: {
    version: ContractVersion; entry: Schema.Codec<A, unknown>; target?: Schema.Codec<Target, unknown>; accepts?: ContractRange
  }): Point<Id, A, Target>
  // that of the implementations of a contract: "<name>/implementations@<major>"
  pointOf<Self, S>(contract: Contract<Self, S>, options?: { accepts?: ContractRange }): ImplementationPoint<Self, S>
}
declare const Extensible: { pointOf(keyOrContract): Point of its extensions }   // "<key>/extensions" or "<name>/extensions@<major>"
// each has: arrangement(arrange, { declared }), contribution({ id, target, priority, before, after })
```

```
REQUIREMENT: The `ServiceId` of an extension point MUST be the name of its registry, for
             manifests, arrangements, `inspect` and log lines. A point MUST be a
             contract as BEH-BR-225 has it, and break the same rules in the same way.
             Its descriptor MUST hold a digest of `entry`. A value that does not
             fit `entry` MUST be refused by `add` as BEH-BR-163 says of a
             `schema`.
```

```
REQUIREMENT: `arrangement` and `contribution` of a point MUST give what
             `BridgerOptions.arrange` and `contributions` of a manifest take, with
             the id of the point; a `target` is given decoded and is encoded with
             the schema of the point.
```

```
REQUIREMENT: `update(id, value)` of a registry MUST replace the value of an entry in one
             step, so that no view lacks the entry. Its place, its owner and its scope
             MUST stay as they are. It MUST check and arrange the value as
             `add` does, MUST be a defect for whoever did not add the entry, and MUST
             fail with `ContributionUnavailable` when there is none. A `use` that has
             begun MUST keep the value that it was given.
```

```
REQUIREMENT: A build that provides a point MUST give the registry that `make` of that point has made, or a copy of it.
             Any other MUST NOT compile, and MUST fail the activation with the code "NotProvided": it would
             take values that `entry` refuses (CCR-BR-172).
```

## BEH-BR-239: Both sides of an extension point are compared before anything stops

> **Invariant:** [INV-BR-031](../invariants.md#inv-br-031-a-registered-contract-requirement-is-satisfied-by-its-registered-provider)
> **See:** [ADR-BR-058](../decisions/058-an-extension-point-is-a-versioned-key.md)
> **Satisfies:** [URS-BR-029](../urs.md#urs-br-029-evolve-a-service-contract-without-breaking-its-consumers)

```
REQUIREMENT: A plugin that requires an extension point MUST be read as requiring all of
             its major, or below 1.0.0 all of its minor, whatever version its own
             copy has. The pair MUST be compared by BEH-BR-228, at `install`,
             `replace` and `enable`: the digests of `entry` MUST fit.
```

```
REQUIREMENT: With `accepts`, a pair MUST be incompatible unless the version of the
             copy of the plugin that adds is in that range. `IncompatibleContract` MUST then
             carry `accepts`, and its message MUST say it. `accepts` MUST be a
             range of the major of the point.
```

A plugin that adds is not a consumer of the owner: it gives values, and the owner
reads them. An owner of a later minor version knows every field of an earlier one, and
one of an earlier version ignores a field that it does not know, so the major alone
is the right default. A dependent that wanted `^1.4` of a point would be refused by
an owner of 1.3 for nothing. Which entries it no longer takes only the owner
knows, so the owner says it.

The manifest of a lazy owner does not carry `accepts`: that is compared once the
owner is loaded.

```
REQUIREMENT: The key of the extension point of a service with a contract MUST carry the schemas of the
             members that `pointOf(contract, { members })` names, all by default. At
             `install`, `replace` and `enable` a pair MUST be incompatible unless each of
             these has the same digest on both sides, or, without one, unless both are of
             one minor version (CCR-BR-160).
```

An extension both calls a member and answers for it, so what a minor version may add does not
fit it (ADR-BR-056). That was compared only by `add`, after the old owner had stopped.

---

## Acceptance checks

These checks extend BEH-BR-184 (21 — Testing Host); their scenarios are
allocated in [traceability.md](../traceability.md) §5. Each will be a tagged
scenario once code exists; none has run.

| Scenario | Check | Behaviours |
| --- | --- | --- |
| REQ-BR-102 | A contract registry refuses an `add` that claims nothing of its contract, a version below its range or too few methods with `IncompatibleContract` naming `{ registry }`, and registers nothing; a compatible `add` registers with its version in the view; `within(range)` hides out-of-range entries; `implements` on a plain registry is a defect; a method `timeout` appears in `descriptor.timeouts`, is never enforced in-process and never fails a check, and an invalid one makes the contract invalid | BEH-BR-163, BEH-BR-165, BEH-BR-225, BEH-BR-233, BEH-BR-234 |
| REQ-BR-118 | A proposal contract with a stream, a missing schema or a method needing its caller's environment is invalid or does not compile; a plugin declaring a local contract or a withheld key, itself, through a parent or in a lazily loaded definition, is refused with `AccessDenied` and registers nothing; collection returns every proposal in view order from copies, or fails with `ProposalsFailed` naming each participant that is absent, unsupported, failed, defective, late, withdrawn or invalid, so that nothing is written; no service of the caller reaches a participant; a `deadline` ends the whole collection and names who was late; a decision is allowed only when every rule says so, and else names each that refuses or has not answered | BEH-BR-235, BEH-BR-236, BEH-BR-237 |

_Previous: [25 — Operation Gate](./25-operation-gate.md)_ · _Next: [27 — Manifest and Lazy Activation](./27-manifest-and-lazy-activation.md)_
