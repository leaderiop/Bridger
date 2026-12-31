# ADR-BR-058: An extension point is a versioned key

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-ADR-058                                              |
> | Revision       | 0.2                                                          |
> | Effective Date | — (pending approval)                                         |
> | Status         | Proposed — amends ADR-BR-024, ADR-BR-052 and ADR-BR-056      |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Architecture Decision Record                                 |
> | Change History | 0.2 (2026-12-31): A point takes only its own registry (CCR-BR-172)<br>0.1 (2026-12-30): Initial draft (CCR-BR-158)                 |

---

## Context

A place where plugins add something had up to three identities: the key under which its registry is provided, the `name` of the registry, and that name again as a string in manifests and arrangements. Nothing held them together. A misspelt string showed as a warning after 30 seconds, or not at all.

Its versions were checked late. A registry with a contract compared an implementation when `add` ran, in the build of the plugin that adds. By then `replace` had stopped the old owner, so a new owner that no longer fitted took the plugins that add to it down, one by one. A registry with a `schema` compared nothing but the values. The key of an extensible service was made up by each owner, so an extension fitted one application.

## Decision

- **An extension point is a contract** ([ADR-BR-040](./040-versioned-contracts-in-core.md)), so it is one key for the owner, for who adds and for who reads, with a version and a digest of what an entry is. `ContributionRegistry.point(id, { version, entry })` makes one.
- **Its id is the name of the registry.** `arrangement` and `contribution` of the point make what the application and a manifest say, so nobody writes the name.
- **Two points follow from something else:** that of the implementations of a contract, and that of the extensions of a service. Their ids follow from the key, so whoever adds needs only that.
- **The pair is compared as any other**, at `install`, `replace` and `enable`, before anything stops ([26 — Versioned contracts](../behaviors/26-versioned-contracts.md), BEH-BR-239).
- **The major decides.** A plugin that adds says nothing about the version of the owner. An owner that no longer takes what was built for an earlier version says so with `accepts`.
- `ContributionRegistry.make({ name })` stays, for a list inside one program.

## Alternatives considered

- **A field `contributes` in a definition.** Rejected: a second way to say what `requires` says, with its own rules for order and stops.
- **A range as for a consumer, `^` and the version of the copy.** Rejected: a plugin that was built with 1.4 of a menu would be refused by an owner of 1.3, which can show its entry all the same.
- **Compare when `add` runs, as before.** Rejected: see Context. What an implementation claims with `implements` is still checked there, as only then it is known.
- **`add` returns a handle to change the entry.** Rejected: a plugin that is one `add` would then return a value that it did not mean to. `update(id, value)` says the same.

## Consequences

**Positive**:

- A misspelt point does not compile, and an owner that does not fit is refused while the old one still runs.
- A `Broker` and an extensible service have a key that a package can rely on in every application.

**Negative**:

- An entry needs a schema. A part that is a function or a component is declared with `Schema.declare`, and is compared by nothing.
- The id carries a major, so a breaking change of an entry is a second point, and an owner that serves both provides both.
- A lazy owner's `accepts` is known only once it is loaded.

**Trade-off accepted**: a little more to write where a list is made, in exchange for nothing to write, and nothing to get wrong, where it is used.

**Amendments (2026-12-31, CCR-BR-172)**:

- The build of an owner has to provide the registry that `make` of the point gave. `ContributionRegistry.make` gives one that looks the same and checks nothing.

## References

- Behaviours: [26 — Versioned contracts](../behaviors/26-versioned-contracts.md) (BEH-BR-238, BEH-BR-239), [19 — Contribution registry](../behaviors/19-contribution-registry.md) (BEH-BR-161, BEH-BR-168)
- Requirements: [URS-BR-014](../urs.md#urs-br-014-contribute-to-a-shared-extension-point-safely), [URS-BR-029](../urs.md#urs-br-029-evolve-a-service-contract-without-breaking-its-consumers)
- Decisions: [ADR-BR-024](./024-shared-state-helpers.md), [ADR-BR-040](./040-versioned-contracts-in-core.md), [ADR-BR-052](./052-typed-registries.md), [ADR-BR-056](./056-extensible-services.md)
