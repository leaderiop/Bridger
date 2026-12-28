# ADR-KT-006: Bridger's UI uses Effect UI only, in the browser and on native

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-KT-ADR-006                                           |
> | Revision       | 0.2                                                          |
> | Effective Date | — (pending approval)                                         |
> | Status         | Proposed                                                     |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Architecture Decision Record                                 |
> | Change History | 0.2 (2026-12-28): Native is a target beside the browser; Effect UI is released as `effect/ui` (CCR-KT-015)<br>0.1 (2026-12-01): Initial draft (CCR-KT-013)                 |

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
- Effect UI is the only UI framework, for the browser and for native apps
  (owner's decision of 2026-12-28). No Bridger package, example or tool
  imports React or a React component.
- `@bridger/effect-ui` is one package for every platform. It imports only
  `effect`, `effect/ui` and `@bridger/core`, never a host: no `effect/ui/html`
  and no `@effect/ui-native`. The host Layer, `HostSnapshots`, the Commands
  and a component's Schemas, `init` and `update` are written once. The `view`
  is written per platform: `Html.component` in the browser,
  `Native.component` on native.
- Native means what `@effect/ui-native` supports: iOS and Android, in Expo or
  a plain React Native app on the New Architecture, and macOS through
  `react-native-macos`. Windows and Linux desktop have no native host; there
  the browser host is the target.
- Dependency: Effect UI is part of the `effect` package since 4.2.0
  (`effect/ui`), and `@effect/ui-native` is on npm in lockstep with it (4.2.2
  on 2026-12-28, peers `effect ^4.2.2` and `react-native >=0.83.0`). Every
  module is marked experimental. The prototype still pins the snapshot of
  commit `9a74c82` on effect 4.1.5; new code imports `effect/ui`.

### What "without React" means on native

`@effect/ui-native` replaces React Native's renderer: it builds the Fabric
views itself, and its published code imports no `react` module. It does use
`react-native`, for the platform's views and native modules, and
`react-native` names `react` as its own peer. So `react` is still installed
in a native app's `node_modules`, and Effect's own Expo example lists it. No
Bridger or application code imports it.

### What was checked

On 2026-12-28 a trial outside the repository ran `packages/core` on effect
4.2.2 with `@effect/ui-native` 4.2.2. One component's Schemas, `update`,
Command and host query, with an HTML view and a native view, followed a
plugin's install, call and removal on Effect UI's `TestHost`: in the browser
host, and in the native host with `TestDevice` as iOS and as Android. It
passed with the `react` package deleted. No app was built, and nothing ran on
a device or simulator.

### Open on native

- **Plugin-contributed UI** ([`docs/EFFECT-UI-PLUGINS.md`](../../../docs/EFFECT-UI-PLUGINS.md))
  is specified for the browser. A contributed component has one platform's
  view, so a contribution has to say which platform it is for. Loading a UI
  plugin from verified bytes through a `blob:` URL, and the sandboxed iframe
  for partner UI, are browser mechanisms with no native counterpart decided.
  Until then a native app bundles its UI plugins.
- **`@bridger/erp-ui`** is designed for the browser only.

## Alternatives considered

- **Keep React and FoldKit.** Rejected: two adapters, two teardown contracts
  and two sets of examples for one seam. FoldKit is in maintenance by its own
  authors' account.
- **Vendor the `@effect/ui` source.** Rejected for now: a larger diff, and
  Bridger would maintain a UI framework. It remains the fallback if the
  snapshot URL stops resolving before a release.
- **Wait for a published release.** Rejected: it would leave the
  specification on two adapters its owner wants to drop. Effect UI has been
  released since, in effect 4.2.0.
- **React Native with React components, for native only.** Rejected: a second
  component model, and a second adapter over the same seam, for the part that
  Effect UI covers.
- **One adapter package per platform.** Rejected: the adapter has no
  platform-specific code, so the copies would differ only in name.

## Consequences

**Positive**: one adapter, one contract for plugin UI, and Effect end to end
(Schemas for props, Model, messages and snapshots; Layers for services). UI
tests run without a browser.

**Negative**: Effect UI is released but experimental, so its APIs can still
change between minor versions. A native app still depends on `react-native`
and its toolchain. Views are written once per platform. No product code
depends on any of it yet (`implementation: absent`).

**Trade-off accepted**: an experimental dependency, in exchange for not
specifying two frameworks. Exit plan: pin the last `effect` version that
works, or vendor its `ui` modules.

## References

- [Appendix C — UI adapter scenarios](../appendices/c-ui-adapter-scenarios.md)
- Core: [04 — States and snapshots](../../core/behaviors/04-states-and-snapshots.md) (BEH-BR-028, BEH-BR-030), [ADR-BR-027](../../core/decisions/027-core-exclusions.md) (no UI integration in core)
- Effect UI: [ui.effect.website](https://ui.effect.website), [`@effect/ui-native`](https://www.npmjs.com/package/@effect/ui-native)
- Prototype: `prototypes/host-core/src/effect-ui.ts`, `test/effect-ui.test.ts`
