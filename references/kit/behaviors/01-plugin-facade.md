# 01 — Plugin Facade

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-KT-BEH-01                                            |
> | Revision       | 0.11                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Withdrawn                                                    |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.11 (2026-12-29): Withdrawn: `Plugin.define` of core is what `definePlugin` was (CCR-KT-028)<br>0.10 (2026-12-29): one form, `definePlugin(definition, make)`, which `packages/kit` has: BEH-KT-001 (`provides` is always a record, `make` always a function), 003 (messages are string literal types; no `use` and `useOptional`), 004 (core's `Any`), 005 (no check of its own), 006 (CCR-KT-027) (CCR-BR-115)<br>0.9 (2026-12-29): `ctx.useOptional` behaves as core `OptionalService.use` (CCR-KT-018)<br>0.8 (2026-12-29): A definition carries the encoded form of its configuration (CCR-KT-016)<br>0.7 (2026-12-01): BEH-KT-003: `current` and `changes` on the same object, typed as `config`, so a volatile field is read without a cast (API usage report)<br>0.6 (2026-11-22): BEH-KT-003: `use` and `useOptional` on the object `make` and `run` receive, bound to `requires` and `optional`, close the call-time gap (improvement report 05 R8, DX-05)<br>0.5 (2026-11-22): prototype `prototypes/host-core/src/kit.ts` implements the four forms of BEH-KT-001 over `define`; BEH-KT-002, BEH-KT-003 (undeclared use, key both required and provided, volatile name, non-literal id, `provides` not returned) are evidenced by compile-time assertions in `test/dx-kit.test.ts`; the guide's "never write `as const`" rule is deleted, the inference making it redundant (improvement report 05 R1, DX-01, DX-12)<br>0.4 (2026-11-11): BEH-KT-004: `Plugin.Any` is core's type (core 01, BEH-BR-001; CCR-BR-020), no longer a requested amendment (PL18) (SPEC-AUDIT-05) (CCR-KT-008)<br>0.3 (2026-11-10): BEH-KT-001: every form takes `manifest` and `handoff` and passes them through unchanged; BEH-KT-004: the `PluginAny` copy carries both, as core 01 does (L3) (SPEC-AUDIT-04) (CCR-KT-007)<br>0.2 (2026-11-08): Integration — core seams cited by link; names aligned with core (CCR-KT-001)<br>0.1 (2026-11-08): Initial draft (CCR-KT-001)                 |

---

This file is withdrawn. It specified `definePlugin`, which wrote a core
definition from a function that returns the services. Core has that function
now as `Plugin.define` (core CCR-BR-124), so the kit has no way of its own to
write a plugin. The identifiers BEH-KT-001–008 stay reserved, and are not
reused. The text is in
[core 01 — Plugin definition](../../core/behaviors/01-plugin-definition.md);
the reasons are in [ADR-BR-002](../../core/decisions/002-plugin-build-is-a-layer.md)
and [ADR-KT-001](../decisions/001-kit-is-sugar-and-tools-over-core.md).

## BEH-KT-001: definePlugin returns a core definition and nothing more

**Withdrawn** (CCR-KT-028). `Plugin.define` returns what `Plugin.fromLayer` returns: BEH-BR-004.

## BEH-KT-002: requires and provides are inferred as tuples, without as const

**Withdrawn** (CCR-KT-028). Inference without `as const`: BEH-BR-001. An omitted `requires` is `[]`: BEH-BR-004.

## BEH-KT-003: The keys a build uses are checked against requires, with a readable error

**Withdrawn** (CCR-KT-028). What `make` may use, and the one-line messages: BEH-BR-004. What a returned method reaches at call time is not seen by the compiler: BEH-BR-002.

## BEH-KT-004: Plugin.Any accepts every definition and only definitions

**Withdrawn** (CCR-KT-028). `Plugin.Any`: BEH-BR-001.

## BEH-KT-005: A data-dependent key list is two definitions

**Withdrawn** (CCR-KT-028). One definition for each shape: BEH-BR-004.

## BEH-KT-006: The facade accepts contracts wherever core does

**Withdrawn** (CCR-KT-028). Contracts in `requires`, `optional` and `provides`: BEH-BR-004 and [26 — Versioned contracts](../../core/behaviors/26-versioned-contracts.md) (BEH-BR-227).

---

_Previous: [Overview](../overview.md)_ · _Next: [02 — Plugin test harness](./02-plugin-test.md)_
