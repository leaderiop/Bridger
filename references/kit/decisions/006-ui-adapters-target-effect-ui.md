# ADR-KT-006: Bridger's UI adapter targets Effect UI, not React or FoldKit

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-KT-ADR-006                                           |
> | Revision       | 0.1                                                          |
> | Effective Date | — (pending approval)                                         |
> | Status         | Proposed                                                     |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Architecture Decision Record                                 |
> | Change History | 0.1 (2026-12-01): Initial draft (CCR-KT-013)                 |

---

## Context

Bridger specified two UI adapters over the same host observation seam:
`@bridger/react` (`docs/REACT-API.md`, `docs/REACT-UI-PLUGINS.md`) and
`@bridger/foldkit` (`docs/FOLDKIT-API.md`). Both were prototyped and ran the
ten scenarios of [appendix C](../appendices/c-ui-adapter-scenarios.md). Two
adapters meant two documents, two teardown contracts for plugin-contributed
UI (React's `PluginBoundary`, FoldKit's `Runtime.embed` widgets with Ports),
and an ERP UI design that had to pick one.

Effect UI ([ui.effect.website](https://ui.effect.website),
`@effect/ui`) is an Elm Architecture framework for Effect v4 from the Effect
team. Each component has Schemas, a pure `update` and a `view`. Commands,
Subscriptions and queries run on Layers, and it renders without React. Its
authors call it FoldKit's successor: FoldKit 0.x gets critical fixes until
Effect UI ships an upgrade guide. Its test kinds (Story, Scene, Play on
`TestHost`) run in Node.

## Decision

- Bridger has one UI adapter, `@bridger/effect-ui`
  ([`docs/EFFECT-UI-API.md`](../../../docs/EFFECT-UI-API.md)). `@bridger/react`
  and `@bridger/foldkit` are withdrawn, and their documents are removed.
- Host state reaches components as a `Query.StreamService` over
  `Host.changes` (`HostSnapshots`), kept beside the Model and never copied
  into it. Service calls are the bodies of the app's own `Command.Service`s,
  through a leased `use`. The adapter runs appendix C.
- A UI built from plugins ([`docs/EFFECT-UI-PLUGINS.md`](../../../docs/EFFECT-UI-PLUGINS.md))
  contributes Effect UI components. Props carry data in, typed events carry
  data out, and the two holds and the drain limit of the former React and
  FoldKit contracts are kept.
- Dependency: Effect UI is not on npm, and its repository was archived on
  2026-12-01, pending a move into the Effect monorepo. The prototype pins the
  pkg.pr.new snapshot of commit `9a74c82` by URL, with the integrity hash in the lock file,
  and runs on effect 4.1.5 (its peer range is `^4.1.4`).

## Alternatives considered

- **Keep React and FoldKit.** Rejected: two adapters, two teardown contracts
  and two sets of examples for one seam. FoldKit is in maintenance by its own
  authors' account.
- **Vendor the `@effect/ui` source.** Rejected for now: a larger diff, and
  Bridger would maintain a UI framework. It remains the fallback if the
  snapshot URL stops resolving before a release.
- **Wait for a published release.** Rejected: it would leave the
  specification on two adapters its owner wants to drop.

## Consequences

**Positive**: one adapter, one contract for plugin UI, and Effect end to end
(Schemas for props, Model, messages and snapshots; Layers for services). UI
tests run without a browser.

**Negative**: the dependency is a public preview with no release. The
snapshot can disappear, and the APIs are still settling. Every install
re-checks the integrity hash, and no product code depends on it yet
(`implementation: absent`).

**Trade-off accepted**: an unreleased dependency in the prototype, in exchange
for not specifying two frameworks. Exit plan: move to the published package
when Effect publishes it, or vendor the pinned commit.

## References

- [Appendix C — UI adapter scenarios](../appendices/c-ui-adapter-scenarios.md)
- Core: [04 — States and snapshots](../../core/behaviors/04-states-and-snapshots.md) (BEH-BR-028, BEH-BR-030), [ADR-BR-027](../../core/decisions/027-core-exclusions.md) (no UI integration in core)
- Prototype: `prototypes/host-core/src/effect-ui.ts`, `test/effect-ui.test.ts`
