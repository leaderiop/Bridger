# Proposed `@bridger/effect-ui` API

> **Prototype (2026-12-01).** `layer`, `layerOver`, `provide`, `HostSnapshots`, `use`, `Snapshot`, `pluginState` and `isAvailable` exist in `prototypes/host-core/src/effect-ui.ts`. `test/effect-ui.test.ts` runs the ten scenarios of [kit appendix C](../references/kit/appendices/c-ui-adapter-scenarios.md) through them. It also mounts a real `Html.component` on Effect UI's `TestHost` with happy-dom and no browser. That component's view follows install and removal through the snapshot query, and a `Command.Service` reaches a plugin through `use`. The rest of this document is a proposal.
>
> **Dependency.** Effect UI is part of the `effect` package since 4.2.0, as `effect/ui`; the examples here import it so. The prototype still runs on the snapshot it was written for: `@effect/ui` at commit `9a74c82`, by URL from pkg.pr.new, on effect 4.1.5.
>
> **Platforms.** The adapter is the same in the browser and on native: it imports only `effect`, `effect/ui` and `@bridger/core`. Only a component's `view` differs (`Html.component` from `effect/ui/html`, `Native.component` from `@effect/ui-native`). The examples here show the browser. [ADR-KT-006](../references/kit/decisions/006-ui-adapters-target-effect-ui.md) records the decision, what was checked and what is open.

Status: API design for review. It was checked against `@effect/ui` at commit `9a74c82`: its `LLMS.md`, the `ai-docs/` examples and the `.d.ts` of the snapshot. Examples reuse `Audit`, `audit` and `logger` from the core's [worked example](../references/core/overview.md#worked-example), exported from an application-owned `./plugins` module.

The adapter connects a Bridger host to Effect UI. In Effect UI each component is an Elm Architecture program: Schemas, a pure `update` and a `view`. Commands, Subscriptions and queries run as Effects on Layers. Plugins keep their ordinary `@bridger/core` definitions. The Model holds only what the user did. Host state is a query result kept beside the Model, and live services and scopes stay in Layers.

This replaces the former `@bridger/react` and `@bridger/foldkit` adapters (`docs/REACT-API.md` and `docs/FOLDKIT-API.md`, both removed 2026-12-01). Effect UI is the successor to FoldKit (FoldKit 0.x gets critical fixes until Effect UI ships an upgrade guide), and it renders without React. Building the UI itself from plugins is specified in [EFFECT-UI-PLUGINS.md](EFFECT-UI-PLUGINS.md): the shell, menus, routes, pages and plugin-defined slots.

## Modules and seams

```mermaid
flowchart LR
    subgraph App[Effect UI application]
        View[view]
        Update[update]
        Model[Model]
        Queries[queries: host]
        Commands[Command.Service]
    end
    subgraph Adapter[@bridger/effect-ui]
        Layer[layer / layerOver]
        Snap[HostSnapshots query]
        Use[use]
    end
    Host[Bridger host]
    Plugins[Plugin activation scopes]

    View -->|Messages| Update
    Update --> Model
    Model --> View
    Queries -->|AsyncResult beside the Model| View
    Update -->|$.run| Commands
    Commands --> Use
    Use -->|leases a service| Host
    Commands -->|result Messages| Update
    Layer -->|owns or borrows| Host
    Host -->|Host.changes| Snap
    Snap --> Queries
    Host -->|starts and closes| Plugins
```

| API | Responsibility |
| --- | --- |
| `BridgerEffectUi.layer({ plugins, host? })` | A Layer that owns a host for its scope. It registers the initial plugins, awaits the transitions that can run, and fails with `ActivationFailed` when an initial activation fails. |
| `BridgerEffectUi.layerOver(host)` | A Layer over a host the application owns. It observes and calls that host, and never installs into it or shuts it down. |
| `BridgerEffectUi.provide(bridger)` | Adds `HostSnapshots.layer` and the query cache (`Query.layer()`) to either Layer. |
| `HostSnapshots` | A `Query.StreamService` over `Host.changes` that yields data-only `Snapshot`s. All watchers share one open stream. |
| `BridgerEffectUi.client` | The host's client, read once by a `Command.Service` or `Query.Service` layer when it is built. Its `use(key, run)` is a leased call for the body. |
| `Snapshot` | The Schema of what a component reads about the host. |
| `pluginState(result, id)`, `isAvailable(result, serviceId)` | Pure selectors that take the query's `AsyncResult` or an `Option`. |

There is no adapter-specific Command type. An app's operations are its own `Command.Service`s, kept in the file of the component that runs them, as Effect UI asks.

## 1. Attach Bridger

```ts
import { BrowserHost } from "effect/ui/html"
import { Effect, Layer } from "effect"
import { BridgerEffectUi } from "@bridger/effect-ui"
import { audit, logger } from "./plugins"
import { App } from "./App"

const Main = Layer.suspend(() =>
  BrowserHost.mount(App, {}, document.getElementById("app")!)
).pipe(Layer.provide(BridgerEffectUi.provide(BridgerEffectUi.layer({ plugins: [audit, logger] }))))

Layer.launch(Main).pipe(Effect.runFork)
```

`mount` returns a Layer, and the tree stays mounted while that Layer is built. The host Layer sits under the mount, so the host outlives every component and closes after the tree. `layer` registers the initial definitions and awaits the transitions that can run before the mount builds. A missing dependency leaves a plugin `waiting`. An invalid initial installation, or a failed initial activation, fails the Layer after cleanup. Later activation failures show in snapshots. The order of the initial plugins does not decide dependency order. `plugins` may hold lazy definitions (`Plugin.lazy`, [core 27](../references/core/behaviors/27-manifest-and-lazy-activation.md), BEH-BR-244). They register `dormant`, and readiness does not wait for them. Policy ports (`AccessPolicy`, `OperationGate`, `AuditSink`, `RefusalList`) are wired by the application in `host`, as for any host. The adapter implements none of them.

The host is state with a lifetime, so it is provided once, at the root, and the components below name it in their requirements. For a host the application already owns, pass `layerOver(host)` instead. The owner must outlive the mount and close the host after the mount's Layer is released. Borrowing does not transfer ownership.

## 2. Read the host in a component

```ts
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Schema } from "effect"
import { BridgerEffectUi, HostSnapshots } from "@bridger/effect-ui"

export const AuditPanelMessage = UiSchema.TaggedEnum({
  ClickedRecord: {},
  SucceededRecordAudit: {},
  FailedRecordAudit: { reason: Schema.String }
})

const AuditPanelDef = Html.component({
  name: "AuditPanel",
  model: Schema.Struct({ recording: Schema.Boolean, feedback: Schema.String }),
  message: AuditPanelMessage,
  queries: { host: { query: HostSnapshots, args: () => ({}) } }
})
```

`h.queries.host` in `view`, and `$.queries.host` in `update`, is an `AsyncResult<Snapshot>`. `Initial` means the first snapshot has not arrived, and the interface starts with actions unavailable. A received snapshot may hold zero plugins, which is different from not knowing yet. The Model keeps no copy of the snapshot. A new snapshot re-renders the component with no Message, by Effect UI's query rule. That replaces FoldKit's `ChangedPlugins` Message and React's `useSyncExternalStore`.

## 3. Call a service in a Command

```ts
import { Command } from "effect/ui"
import { Effect } from "effect"
import { BridgerEffectUi } from "@bridger/effect-ui"
import { Audit } from "./plugins"

export class RecordAudit extends Command.Service<RecordAudit>()("audit/RecordAudit", {
  args: { event: Schema.String },
  success: AuditPanelMessage
}) {
  static readonly layer = this.toLayer(Effect.map(BridgerEffectUi.client, (bridger) => ({ event }) =>
    bridger.use(Audit, (audit) => audit.record(event)).pipe(
      Effect.match({
        onSuccess: () => AuditPanelMessage.SucceededRecordAudit(),
        onFailure: (error) => AuditPanelMessage.FailedRecordAudit({ reason: error._tag })
      })
    )))
}
```

`use` has this signature:

```ts
client: Effect.Effect<Client, never, BridgerHost>
client.use<S, A, E>(key: Context.Key<any, S>, run: (service: S) => Effect.Effect<A, E>):
  Effect.Effect<A, E | UseError | HostClosed>   // core: ServiceUnavailable | KeyMismatch | LeaseRevoked | LeaseTimeout
```

The layer reads the client once. The body needs no `BridgerHost` and provides nothing again on each run.

Each run leases the provider that is available at that moment. It releases the lease only after the callback and its finalizers settle, and it never captures a plugin service when the Command is defined. A typed failure becomes a Message through `Effect.match`. A body that leaves a typed error is an unmatched Command, which `$.run` rejects. Defects stay on Effect UI's failure path, where the child's `onFailure` or `fallback` takes them. Interruption is not turned into a failure Message.

**Correlation.** A Command body that should carry one id across every host operation, gate request and audit record it causes wraps the call in `CurrentCorrelation.with(id)` ([core 22](../references/core/behaviors/22-attributable-operations.md), BEH-BR-187). It takes the id from its args, so the Model can show it. Effect UI's own trace has one span per Command run, which can be linked with `Command.withParentSpan`. That trace is separate from the correlation id and does not replace it.

## 4. Keep update pure

```ts
export const AuditPanel = AuditPanelDef.make({
  init: () => ({ recording: false, feedback: "" }),
  update: ($, message) => AuditPanelMessage.match(message, {
    ClickedRecord: () =>
      !$.model.recording && BridgerEffectUi.isAvailable($.queries.host, Audit.key)
        ? $.evolve({ recording: true, feedback: "" }).run(RecordAudit.make({ event: "button.clicked" }))
        : $.model,
    SucceededRecordAudit: () => $.evolve({ recording: false, feedback: "Recorded" }),
    FailedRecordAudit: ({ reason }) => $.evolve({ recording: false, feedback: reason })
  }),
  view: (h, model) => h.div(
    h.button
      .disabled(model.recording || !BridgerEffectUi.isAvailable(h.queries.host, Audit.key))
      .on("click", AuditPanelMessage.ClickedRecord())
      .children(model.recording ? "Recording…" : "Record event"),
    model.feedback !== "" && h.p.attr("role", "status").children(model.feedback)
  )
}).pipe(Component.provide(RecordAudit.layer))
```

An availability check does not reserve a service. A removal can land before the Command runs, and then `use` fails with `ServiceUnavailable`, which becomes `FailedRecordAudit` and clears `recording`. A call that already holds a lease delays the provider's cleanup until it settles. Effect UI gives the same guard as a Command mode: `mode: "switch"` or `"queue"` on the `Command.Service` replaces the `recording` flag where the app wants it.

## 5. Observe plugin lifecycle

`pluginState($.queries.host, id)` returns one of the seven core states (`dormant`, `waiting`, `starting`, `active`, `stopping`, `failed`, `disabled`; [core 04](../references/core/behaviors/04-states-and-snapshots.md), BEH-BR-027, and [core 27](../references/core/behaviors/27-manifest-and-lazy-activation.md), BEH-BR-244). It returns `uninstalled` for an id the snapshot does not list, and for every id before the first snapshot. `Snapshot` keeps `missingServiceIds` for `waiting`. A component that shows failure phases, `dormant` triggers or `disabled` reasons widens `Snapshot` with those fields of `HostSnapshot` (BEH-BR-028), as data. A lazy plugin that idles returns to `dormant` (BEH-BR-252), and a component treats that as "available on demand". Lifecycle snapshots describe plugin availability, not domain data inside services. Live domain data is a service's own `Query.StreamService`.

## 6. Manage plugins from Commands

A management screen's Commands capture the host in `toLayer`. `BridgerHost` carries the whole host, so every operation is there. This Command runs in `prototypes/host-core/test/effect-ui.test.ts`, inside an `Admin` component whose view reads the new state from the snapshot query:

```ts
export class RemoveLogger extends Command.Service<RemoveLogger>()("admin/RemoveLogger", { success: AdminMessage }) {
  static readonly layer = this.toLayer(Effect.map(Effect.service(BridgerHost), ({ host }) => () =>
    host.plugin("example/logger").remove({ context: { actor: { id: "admin-ui", kind: "user" }, reason: "removed from the admin screen" } }).pipe(
      Effect.match({ onSuccess: () => AdminMessage.SucceededRemoveLogger(), onFailure: (e) => AdminMessage.FailedRemoveLogger({ reason: e._tag }) })
    )))
}
```

The snapshot query updates availability on its own. The Command's result says only that the removal finished. It must not write an assumed plugin state into the Model. Installing newly loaded code works the same way: the Command body composes the application's trusted loader with `host.install` and `host.awaitIdle`. An accepted installation does not mean the activation succeeded, so read the snapshot. Loading, validation and approval policy belong to the application. Shared service keys and one Effect v4 instance must resolve the same way across loaded modules. Sequential operations go in one Command body or in successive result-driven `update` steps. Two `$.run` calls do not fix an order between them.

```mermaid
sequenceDiagram
    participant UI as update
    participant Cmd as RemoveLogger
    participant Host as Bridger host
    participant Q as HostSnapshots
    UI->>Cmd: $.run(RemoveLogger.make())
    Cmd->>Host: remove logger
    Host-->>Q: affected services unavailable
    Q-->>UI: re-render (no Message)
    Note over Host: drain leases, close Audit before Logger
    Host-->>Q: Logger absent, Audit waiting
    Host-->>Cmd: removal completed
    Cmd-->>UI: SucceededRemoveLogger
```

## Snapshot and lifecycle contracts

`Snapshot` is a Schema projection of core `HostSnapshot` ([BEH-BR-028](../references/core/behaviors/04-states-and-snapshots.md#beh-br-028-hostsnapshot)): the revision, plugin ids, realms and states, missing service ids, and the available service ids, base services included. `isAvailable(result, serviceId)` checks `availableServiceIds`, so pass `key.key`. A snapshot holds no service implementations, Context keys, fibers, DOM nodes or raw causes. The query's stream subscribes to `Host.changes` (BEH-BR-030), which delivers the initial state and later revisions with no gap, and never polls `snapshot`. Intermediate revisions may be coalesced, but a revision never goes backwards within a live stream. Selectors are pure and never take a lease. Effect UI's history restore and hydration replay the Model and the query results only. They never reinstall plugins or undo external effects.

Shutdown: releasing the mount Layer unmounts the tree. Effect UI then requests interruption of every started Command run and cancels pending runs. A run keeps its lease until its interruption cleanup finishes. The host Layer is released after the mount Layer, so plugin scopes close last. This order follows from Layer composition. A test that removes a provider while a Command holds its lease is a design check below, and is not yet in the prototype.

A Command must not remove its own leased provider, or a dependency it needs: the core fails such a call at once with `WouldDeadlock` ([core 09](../references/core/behaviors/09-leases.md), BEH-BR-088). Keep management Commands outside service leases.

## Testing

Effect UI's test kinds map onto the adapter as follows. A **Story** drives `update`. It sends `ClickedRecord`, sees `RecordAudit` pending, and resolves it with `SucceededRecordAudit` or `FailedRecordAudit`. Its `given(model, { host })` sets the snapshot result. `Story.explore` searches the orders of clicks, removals and results. A **Scene** drives the view the same way. A **Play** mounts on `TestHost` over the real adapter Layer. `test/effect-ui.test.ts` does this, with the host Layer provided beneath `TestHost.layer()`, so each step settles the host's fibers too.

## Use by the ERP UI

`@bridger/erp-ui` ([ERP-BROWSER.md](ERP-BROWSER.md)) is built on this adapter. The UI core's pure machines become component logic (`Component.define(...).logic(...)`). Their effect descriptors run as `Command.Service`s. UI plugins are components contributed to a registry and mounted by the contract in [EFFECT-UI-PLUGINS.md](EFFECT-UI-PLUGINS.md) §5.

## Boundaries to preserve

- The host Layer is provided once, at the root or under the mount. A component never builds a host. `Component.provide(BridgerEffectUi.provide(...))` lower in the tree would build a second host for that subtree.
- Commands return data and Messages. Returning a live service or resource from a lease is unsupported.
- Reactive domain data needs a service's own stream query. Lifecycle observation alone cannot make service fields reactive.
- Rendering plugin-contributed components needs the contribution and teardown contract of [EFFECT-UI-PLUGINS.md](EFFECT-UI-PLUGINS.md) §5. A component registry alone cannot hold the owner's services open through a widget's cleanup.
- Server rendering needs a request-scoped host. Server and browser hosts share no live service objects. The browser host takes no snapshot from the server: `HostSnapshots` starts `Initial` after hydration until the browser host's first snapshot arrives.

## Design checks before implementation

- Dependency: move the prototype from the snapshot to `effect/ui` when it is upgraded to effect 4.2 (ADR-KT-006).
- Removal racing a running Command: **checked** in `test/effect-ui-boundary.test.ts`. A call in flight holds its lease, and the removal waits for the call to end before the plugin closes. Not checked: unmount during the run.
- Shutdown order: **checked** in `test/effect-ui-boundary.test.ts`. The UI is released before the host closes plugin scopes, so mounted components' holds never delay the host's drain. Closing work does not run at shutdown ([EFFECT-UI-PLUGINS.md](EFFECT-UI-PLUGINS.md) §5.1).
- `Component.provide` with a host Layer that fails: the `onFailure` Message path, rather than providing under the mount.
- `exactOptionalPropertyTypes`: **set** in the prototype's `tsconfig.json`, as Effect UI asks. Turning it on found only places that pass `undefined` to an optional field, which now say `| undefined`. No behaviour changed.

Change log: 2026-12-28: native is a target beside the browser, and the examples import the released `effect/ui` (CCR-KT-015). 2026-12-01: `BridgerHost` carries the whole host and `layerOver` takes one, so the §6 admin Command compiles; it runs in the prototype's tests. 2026-12-01: `BridgerEffectUi.client` replaces `BridgerEffectUi.use`, so a Command reads the client once and provides nothing per run. 2026-12-01: `exactOptionalPropertyTypes` set. 2026-12-01: two design checks run by the boundary prototype. 2026-12-01: created from `REACT-API.md` and `FOLDKIT-API.md`, which it replaces. Effect UI takes over from React and FoldKit for every Bridger UI, and ADR-KT-006 records the decision.
