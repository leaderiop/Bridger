# ADR-BR-002: A plugin's build is an Effect Layer

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-ADR-002                                              |
> | Revision       | 0.7                                                          |
> | Effective Date | — (pending approval)                                         |
> | Status         | Proposed                                                     |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Architecture Decision Record                                 |
> | Change History | 0.7 (2027-01-02): `ServiceEnded` in place of `InactiveAccess` (CCR-BR-221)<br>0.6 (2026-12-30): a method does not reach what its plugin requires (CCR-BR-138)<br>0.5 (2026-12-29): `Plugin.define` takes a function and `Plugin.fromLayer` a layer; why there were two functions in two packages, and why there is now one normal way; `fromEffect` is withdrawn (CCR-BR-124)<br>0.4 (2026-11-22): The build and its fibers run in a closed context (improvement report 06, R1)<br>0.3 (2026-11-08): Heterogeneous lists use `Plugin.Any`; reference to ADR-KT-002 (CCR-BR-020)<br>0.2 (2026-10-02): Layer.effectContext and the memo-map behaviour confirmed (CCR-BR-003)<br>0.1 (2026-10-02): Initial draft (CCR-BR-001) |
---

## Context

A plugin has to construct the services it provides, acquire resources that must be released when it stops, state which services it needs, and let the compiler catch a requirement it forgot to declare. Effect authors already do all of this with `Layer`: `Layer.effect`, `Layer.provide`, `Layer.merge`, scoped acquisition, typed input (`RIn`) and output (`ROut`).

What a `Layer` does not do is wire itself at runtime. `Layer.provide` connects layers statically, when the program is composed; Bridger's plugins arrive and leave while the program runs. So the question (SPEC.md "API decisions", row 5) is whether a plugin's construction contract should be a `Layer`, with a runtime resolver supplying its input, or a bespoke contract.

A second, subtler question is memoization. Layers are memoized by reference in a memo map. If one memo map were shared across activations, a restart would find the previous build in it and reuse a build whose scope has already closed: the restarted plugin would receive released resources.

## Decision

A plugin's `build` is an ordinary Effect `Layer`:

`Layer<IdentifiersOf<Provides>, E, IdentifiersOf<Requires> | Plugin.Runtime | Plugin.Config<C>>`

- `Plugin.fromLayer` takes such a layer as it is, and infers `requires` and `provides` as `const` tuples. The layer's `RIn` may not exceed the declared requirements plus the host-provided `Plugin.Runtime` and `Plugin.Config`, and its `ROut` must cover every provided identifier; a mismatch is a compile error. This is the only type-level guarantee. Requirements hidden inside methods the layer returns are not tracked and remain an author contract.
- The runtime lists are still mandatory, because types are erased: the resolver needs `requires` and `provides` as values to wire plugins.
- Each activation builds the layer with `Layer.buildWithMemoMap(build, memoMap, activationScope)`, where `memoMap` is created **fresh for that activation** (`Layer.makeMemoMap`) and `activationScope` is `Scope.fork(hostScope, "sequential")`. Inside one activation, memoization applies as usual, so two sub-layers sharing a third build it once. The captured provider services, `Plugin.Runtime` and `Plugin.Config` are the layer's input.
- The provided services are published as one unit after the build succeeds; an omitted declared service is an activation failure and nothing is published.
- `Plugin.define(definition, make)` is the normal way to write a plugin (CCR-BR-124). `make` returns an Effect of the services, by name, and `define` lifts it with `Layer.effectContext`, confirmed to exist in effect 4.0.0 (prototype checks E2a–E2b, [ADR-BR-001](../decisions/001-effect-v4-as-effect-system.md)). The prototype also confirmed the memo-map trap this ADR avoids: one shared `MemoMap` reuses a build across activations, a fresh one rebuilds (E4a–E4b).
- The layer is built in a **closed context** (improvement report 06, R1). `Effect.provideContext` merges onto the fiber context of whoever started the build, and finalizers and forked fibers inherit that context, so a service in the install caller's environment would be reachable by `Effect.service` or a cast. Core replaces the context with the References of the caller's fiber plus the declared services; a lookup of anything else fails the activation as `UndeclaredAccess`. A service kept past its lease throws `ServiceEnded` once the activation it came from has ended.
- Bridger introduces no second resource abstraction beside `Scope` and `Layer`.

## Alternatives considered

- **A bespoke `Effect<Context>` contract as the primary form.** Rejected: it duplicates what `Layer` already gives (scoped construction, typed requirements, composition) and loses `RIn` checking for composed sub-layers. `Plugin.define` takes an Effect, but as a way to write the layer: what the host gets, activates and stops is the same `Layer`, and `Plugin.fromLayer` is there for composed sub-layers.
- **Two authoring functions in two packages** (until CCR-BR-124: `Plugin.define` with a `Layer` in core, `definePlugin` with a function in `@bridger/kit`). Rejected. They were apart because this decision made the `Layer` core's only form, and the easier form was taken for sugar that core should not carry. In use that put the function that everyone needs first into a second package under a second name, while the plain name, `Plugin.define`, belonged to the special case, with compiler errors of up to six lines. The guides had to teach both and say that they are the same. One package now has both, and the plain name is the normal way. No alias is kept: nothing was released.
- **One `define` that takes a function or a `Layer`.** Rejected: one argument with two meanings, `provides` in two forms in one signature, and an error that has to describe both.
- **`Plugin.fromEffect`, which gave a `Layer` for `build`.** Withdrawn: it was another name for `Layer.effectContext`, and beside `fromLayer`, which gives a plugin, its name would mislead.
- **A class or object with `start`/`stop` methods (Cordis-style).** Rejected: release order becomes the author's bookkeeping, and requirements are not typed through the construction.
- **One memo map per host.** Rejected: memoization by reference would make a restart reuse a build whose scope is closed.
- **One memo map per plugin, kept across activations.** Rejected for the same reason; the hazard is per activation, not per host.
- **Deriving `requires`/`provides` from the layer's types alone.** Rejected: types do not exist at runtime, so the resolver would have nothing to read.

## Consequences

**Positive**:

- Everything an Effect author knows about layers applies unchanged.
- An undeclared requirement of the layer itself fails to compile ([URS-BR-003](../urs.md#urs-br-003-catch-undeclared-dependencies-at-compile-time)).
- Restarting a plugin always runs its build again against fresh resources.

**Negative**:

- The runtime lists repeat information the types already carry. What they list is there for the build and not for a returned method, which runs in the context of its caller.
- A plugin cannot share a memoized sub-layer with another plugin or with its own previous activation; sharing goes through a provided service instead.

**Trade-off accepted**: reusing `Layer` costs a duplicated runtime key list, in exchange for no second construction model and a compile-time check on what the build uses.

**Amendments (2026-11-08)**:

- Heterogeneous lists use `Plugin.Any`, whose `build` is `Layer<never, unknown, any>` because `Layer` is contravariant in its output ([ADR-KT-002](../../kit/decisions/002-plugin-any-is-the-contravariant-top.md)).

- `fromLayer` follows the names of Effect, where `from…` makes a value out of another kind of value. `layer` would read as if it returned one (`Bridger.layer` does), and `make` is the name of the function that `define` takes (CCR-BR-124).

## References

- Behaviours: [01 — Plugin definition](../behaviors/01-plugin-definition.md), [05 — Activation](../behaviors/05-activation.md)
- Invariants: [INV-BR-003](../invariants.md#inv-br-003-publication-is-atomic), [INV-BR-014](../invariants.md#inv-br-014-every-activation-gets-a-fresh-scope-and-memo-map)
- Decisions: [ADR-BR-001](../decisions/001-effect-v4-as-effect-system.md), [ADR-BR-011](../decisions/011-serviceid-is-key-identity.md), [ADR-BR-018](../decisions/018-configuration-decoded-before-build.md), [ADR-KT-002](../../kit/decisions/002-plugin-any-is-the-contravariant-top.md) (kit companion)
- Source: `docs/SPEC.md` — "Plugin definition" (Activation paragraph), "The small public interface", "API decisions" row 5
