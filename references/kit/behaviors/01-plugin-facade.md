# 01 — Plugin Facade

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-KT-BEH-01                                            |
> | Revision       | 0.10                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.10 (2026-12-29): one form, `definePlugin(definition, make)`, which `packages/kit` has: BEH-KT-001 (`provides` is always a record, `make` always a function), 003 (messages are string literal types; no `use` and `useOptional`), 004 (core's `Any`), 005 (no check of its own), 006 (CCR-KT-027) (CCR-BR-115)<br>0.9 (2026-12-29): `ctx.useOptional` behaves as core `OptionalService.use` (CCR-KT-018)<br>0.8 (2026-12-29): A definition carries the encoded form of its configuration (CCR-KT-016)<br>0.7 (2026-12-01): BEH-KT-003: `current` and `changes` on the same object, typed as `config`, so a volatile field is read without a cast (API usage report)<br>0.6 (2026-11-22): BEH-KT-003: `use` and `useOptional` on the object `make` and `run` receive, bound to `requires` and `optional`, close the call-time gap (improvement report 05 R8, DX-05)<br>0.5 (2026-11-22): prototype `prototypes/host-core/src/kit.ts` implements the four forms of BEH-KT-001 over `define`; BEH-KT-002, BEH-KT-003 (undeclared use, key both required and provided, volatile name, non-literal id, `provides` not returned) are evidenced by compile-time assertions in `test/dx-kit.test.ts`; the guide's "never write `as const`" rule is deleted, the inference making it redundant (improvement report 05 R1, DX-01, DX-12)<br>0.4 (2026-11-11): BEH-KT-004: `Plugin.Any` is core's type (core 01, BEH-BR-001; CCR-BR-020), no longer a requested amendment (PL18) (SPEC-AUDIT-05) (CCR-KT-008)<br>0.3 (2026-11-10): BEH-KT-001: every form takes `manifest` and `handoff` and passes them through unchanged; BEH-KT-004: the `PluginAny` copy carries both, as core 01 does (L3) (SPEC-AUDIT-04) (CCR-KT-007)<br>0.2 (2026-11-08): Integration — core seams cited by link; names aligned with core (CCR-KT-001)<br>0.1 (2026-11-08): Initial draft (CCR-KT-001)                 |

---

`definePlugin` is the authoring entry point of the kit. It produces exactly
what core's `Plugin.define` produces — an inert `PluginDefinition` — but the
author writes an `Effect` that returns a service implementation instead of a
`Layer`, never writes `as const`, and gets type errors that name the plugin
and the offending key. Its types are chosen from the evidence of
[appendix A](../appendices/a-cast-inventory.md): the prototype's 43 casts to
`AnyPlugin` trace to one variance mistake and to object literals that bypass
`define`. This file owns BEH-KT-001–008 and uses BEH-KT-001–006; 007 and 008
are reserved.

Source: `packages/kit/src/definePlugin.ts`; tests: `packages/kit/test/definePlugin.test.ts`, `packages/kit/test/errors.test.ts` and `packages/kit/test/types/definePlugin.tst.ts`.

## BEH-KT-001: definePlugin returns a core definition and nothing more

> **Invariant:** [INV-KT-001](../invariants.md#inv-kt-001-a-facade-plugin-behaves-as-its-core-equivalent)
> **See:** [ADR-KT-001](../decisions/001-kit-is-sugar-and-tools-over-core.md), [ADR-BR-002](../../core/decisions/002-plugin-build-is-a-layer.md)
> **Core seam:** [01 — Plugin definition](../../core/behaviors/01-plugin-definition.md) (BEH-BR-001, BEH-BR-002)

```ts
// packages/kit/src/definePlugin.ts, shortened
definePlugin(definition: {
  readonly id: string                                     // a literal; the messages of the compiler name it
  readonly requires?: readonly Key[]                      // default []
  readonly provides?: { readonly [name: string]: Key }    // each service under a name of your choice; default none
  // optional, config, volatile, meta, health and closeTimeout: as in core (01, BEH-BR-001)
}, make: (context: MakeContext) => Effect<{ readonly [name]: the service } | void, E, R>): Plugin<...>

interface MakeContext<C, V> {
  readonly config: Omit<C, V>                             // `Plugin.Config.value`: without the volatile fields V
  readonly current: Effect.Effect<C>                      // the latest configuration, all of it
  readonly changes: Stream.Stream<C>                      // the current value first, latest-wins
}
```

```
REQUIREMENT: `definePlugin(definition, make)` MUST return what
             `Plugin.define` returns for the same fields: `requires` `[]`
             when it is omitted, `provides` the list of the keys of the
             record in its order, every other field unchanged and absent when
             the definition omits it, and a `build` that is a
             `Layer.effectContext` which runs `make` once per activation and
             adds each service that it returns under its key. It MUST NOT add
             a field that core does not specify.
```

```
REQUIREMENT: `make` MUST be a function. It MUST receive `config`, `current`
             and `changes` of the `Plugin.Config` read inside the build,
             never a raw override. `config` MUST lack the fields that
             `volatile` lists, in the type and at run time, as core's `value`
             does (BEH-BR-102): these are read from `current` or `changes`.
```

```
REQUIREMENT: `definePlugin` MUST NOT perform effects, run `make` or
             register the definition anywhere. The returned value MUST pass
             core's `InvalidDefinition` checks exactly when the equivalent
             `Plugin.define` value would.
```

```
REQUIREMENT: A `make` that returns a record missing a name of `provides`, or
             carrying another one, and a `make` that returns a value where
             the definition has no `provides`, MUST be a compile error. A
             service that is missing at run time all the same MUST be left
             out, so that the host reports the activation with the failure
             code "NotProvided" (BEH-BR-035).
```

There is one form. A plugin with one service names it as one with several does;
a plugin that provides nothing omits `provides`, and its `make` returns nothing: it
registers listeners, contributions, background work or children. An author who has a
`Layer` already uses `Plugin.define`.

**Settled here.** `make` is the second argument and not a field: only then does the
compiler know what `provides` is while it reads `make`, so the parameters of the
methods that `make` returns need no type annotation. It is always a function, also
where it reads no configuration, so that nothing is built twice from one Effect value
and an Effect in its place is refused with a message of its own.

**Settled here.** The names in `provides` make the errors readable and allow several
services; a tuple of keys with a tuple of implementations is not accepted.

## BEH-KT-002: requires and provides are inferred as tuples, without as const

> **See:** [ADR-KT-001](../decisions/001-kit-is-sugar-and-tools-over-core.md)
> **Core seam:** [01 — Plugin definition](../../core/behaviors/01-plugin-definition.md) (BEH-BR-001)

```
REQUIREMENT: `requires`, `optional` and `provides` MUST be inferred through
             `const` type parameters, so that an array literal written
             without `as const` is typed as a readonly tuple of its keys.
             Documentation and generated code MUST NOT write `as const` on
             these fields.
```

```
REQUIREMENT: An omitted `requires` MUST be typed as `readonly []`, and the
             derived definition MUST carry `requires: []` at run time.
```

Appendix A records 81 `as const` annotations on `requires`/`provides` in the
prototype's tests and shows, by removing all of them, that the prototype's
`define` already inferred them through `const` type parameters. They are
habit, not need; the facade's documentation removes the habit.

## BEH-KT-003: The keys a build uses are checked against requires, with a readable error

> **Invariant:** [INV-KT-001](../invariants.md#inv-kt-001-a-facade-plugin-behaves-as-its-core-equivalent)
> **See:** [ADR-KT-001](../decisions/001-kit-is-sugar-and-tools-over-core.md)
> **Core seam:** [01 — Plugin definition](../../core/behaviors/01-plugin-definition.md) (BEH-BR-002)

```
REQUIREMENT: When `make` does not fit the definition, the compiler MUST
             report at the call of `definePlugin` one line of the form
             "Argument of type … is not assignable to parameter of type
             '<message>'", where the message is a string literal type that
             begins with the literal plugin id and says what is wrong:
             - "<id>: make uses <service id>, which requires does not list";
             - "<id>: make uses Plugin.Optional(<service id>), which optional
               does not list";
             - "<id>: make uses a Plugin.Config of another type than config
               decodes to, or with other fields than volatile lists";
             - "<id>: make does not return <service id> as <name>", followed
               by ": <member> is missing" or ": <member> has another type"
               when the service is there but does not fit;
             - "<id>: make returns <name>, which provides does not name";
             - "<id>: make returns a value, but the definition has no
               provides";
             - "<id>: make is not a function that returns an Effect".
             Two undeclared services give the union of the two messages.
```

```
REQUIREMENT: `make` MUST be able to use the services of `requires`,
             `Plugin.Optional` of a key of `optional`, `Plugin.Runtime`,
             `Plugin.Config` with the decoded type and the volatile fields of
             the definition, and `Scope.Scope`, and nothing else.
```

```
REQUIREMENT: Documentation MUST state that a service which only a returned
             method reaches, at call time, by `yield*` inside the method, is
             not seen by the check and MUST still be listed in `requires`
             (BEH-BR-002). `check` (04, BEH-KT-028) reports one that is not.
```

Core already rejects an undeclared requirement (BEH-BR-002), but the error a
user sees is a `Layer` assignability failure several lines long. The facade
does not check more than core; it checks the same thing and says what is wrong
in one line. The literal id is part of the message because plugins are often
defined side by side in one file.

**Settled here.** A `volatile` name that is not a top-level field of `config` has
the compiler's own message, which lists the fields there are, and so has reading a
volatile field from `config`. A key that is both required and provided, and an id that
core refuses, are for core's `InvalidDefinition` at `install` (BEH-BR-003): the types
do not check them. `make` gets no functions to use a service through: it captures what
`requires` lists with `yield*`, and an optional one with
`yield* Plugin.Optional(key)`, whose `use` and `isThere` are core's (BEH-BR-131).

**Open.** The rendering around the message differs between TypeScript versions;
the acceptance check (REQ-KT-003) compares the message.

## BEH-KT-004: Plugin.Any accepts every definition and only definitions

> **See:** [ADR-KT-002](../decisions/002-plugin-any-is-the-contravariant-top.md)
> **Core seam:** core's `Plugin.Any` (CCR-BR-020, as [ADR-KT-002](../decisions/002-plugin-any-is-the-contravariant-top.md) requested it), in [01 — Plugin definition](../../core/behaviors/01-plugin-definition.md) (BEH-BR-001), accepted by [03 — Installation](../../core/behaviors/03-installation.md), [14 — Children and groups](../../core/behaviors/14-children-and-groups.md), [18 — Reconciliation](../../core/behaviors/18-reconciliation-and-confluence.md)

```ts
// core's type, core 01, BEH-BR-001
interface Any extends Brand.Brand<"@bridger/core/Plugin"> {   // the brand exists in the types only
  readonly id: string
  readonly requires: Keys
  readonly provides: Keys
  readonly config?: Schema.Codec<unknown, unknown>
  readonly volatile?: ReadonlyArray<string>
  readonly optional?: Keys
  readonly meta?: Meta
  readonly health?: HealthCheck<unknown>
  readonly closeTimeout?: Duration.Input | "forever"
  readonly group?: true
  readonly build: Layer.Layer<never, unknown, unknown>        // `in ROut`: never is the top
}
```

```
REQUIREMENT: Every value returned by `definePlugin` (and by core's
             `Plugin.define`) MUST be assignable to
             `Plugin.Any` without a cast, whatever its `requires`,
             `provides`, error and configuration types, including a
             definition that provides nothing.
```

```
REQUIREMENT: An object literal that was not produced by `definePlugin` or
             `Plugin.define` MUST NOT be assignable to `Plugin.Any`. The
             brand MUST be phantom: no property, symbol or prototype is
             added to the definition at run time.
```

```
REQUIREMENT: Every kit API that accepts a heterogeneous plugin —
             `PluginTest.mount`'s `provide`, the `dev` desired list, group
             members — MUST accept `Plugin.Any`.
```

Effect v4 declares `Layer<in ROut, out E, out RIn>`: the output parameter is
contravariant. The prototype's `AnyPlugin = PluginDefinition<Keys, Keys,
unknown>` gives `build` the type `Layer<any, unknown, any>`, and a layer that
provides nothing (`Layer<never, …>`) is not assignable to it — TypeScript
reports "Type 'any' is not assignable to type 'never'". Core's own
`PluginDefinition<any, any, any, any>` (BEH-BR-127, BEH-BR-153) has the same
defect. The top of a contravariant parameter is `never`. Replacing that one
type in a scratch copy of the prototype removed 42 of its 43 `AnyPlugin`
casts with no other change (appendix A §3). The brand closes the hole the
wider type would otherwise open: with `build: Layer<never, …>` alone, a
literal claiming `provides: [Events]` with an empty build would type-check.

## BEH-KT-005: A data-dependent key list is two definitions

> **See:** [ADR-KT-002](../decisions/002-plugin-any-is-the-contravariant-top.md)

```
REQUIREMENT: Documentation MUST state that a definition whose `requires` or
             `provides` depends on a run-time value (for example
             `cond ? [Feature] : []`) is not supported by the type check, and
             MUST show the supported form: one definition per shape, chosen
             by the caller.
```

The one prototype cast that survived the `Plugin.Any` fix (`children.test.ts`,
appendix A family F3) is a definition whose `provides` is `[Feature]` or `[]`
depending on an option. No sound type for `build` exists for that union
without a run-time check, and adding one would give the facade semantics core
does not have.

**Open.** A typed `definePlugin.variants({ ... })` helper returning one
definition per named shape; deferred until a real plugin needs it.

## BEH-KT-006: The facade accepts contracts wherever core does

> **See:** [ADR-KT-001](../decisions/001-kit-is-sugar-and-tools-over-core.md)
> **Core seam:** [26 — Versioned contracts](../../core/behaviors/26-versioned-contracts.md) (BEH-BR-227)

```
REQUIREMENT: `requires`, `optional` and `provides` MUST accept every form
             core accepts there — plain keys, `Contract` objects and
             `contract.range(r)` requirements — and MUST pass them through
             unchanged. The facade MUST NOT interpret ranges or versions.
```

```
REQUIREMENT: When `provides` names a `Contract`, `make` MUST return the
             contract's service shape under that name, so that a missing
             method is a compile error naming the method.
```

Version semantics are core's (BEH-BR-226–229). The facade only makes the
service shape the target type of `make`, which is where an author first
notices a missing method.

---

_Previous: [Overview](../overview.md)_ · _Next: [02 — Plugin test harness](./02-plugin-test.md)_
