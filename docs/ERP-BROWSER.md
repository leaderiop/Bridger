# Bridger ERP: the browser UI (Effect UI), catalog and custom UI artifacts

Status: **proposal for review, not implemented or type-checked**. Date: 2026-10-02, revised 2026-12-01. `@bridger/erp-ui`, catalog schemas, endpoints and widget contracts are proposed. Effect UI facts (component Model/Message/`update`/`view`, `Command.Service`, Subscriptions and queries, Story/Scene/Play tests) are cited from [EFFECT-UI-API.md](EFFECT-UI-API.md) and [EFFECT-UI-PLUGINS.md](EFFECT-UI-PLUGINS.md), which were checked against `@effect/ui` at commit `9a74c82`; other facts from the [knowledge catalog](knowledge/README.md) entries E16, E42, O09–O10; nothing was run. Since 2026-12-01 the UI layer targets Effect UI ([ADR-KT-006](../references/kit/decisions/006-ui-adapters-target-effect-ui.md)); the earlier FoldKit and React renderers are withdrawn. awthaq client behavior is from reading `@awthaq/client`'s README *(inferred)*. Policy: all packages target the latest stable Effect 4.x (4.1 at the time of the 2026-11-08 revision; this replaces the earlier 4.0 target). This document refines [ERP-SPEC.md](ERP-SPEC.md) §8 and [ERP-TODO-WALKTHROUGH.md](ERP-TODO-WALKTHROUGH.md) §8.

> **Status banner (2026-11-08): example application, not normative.** This document describes an example ERP application built on Bridger with a server CRUD design: a database row is the source of truth and one server transaction commits each write. It is **not normative** for `@bridger/core` or any companion package, and it is **not the domain layer for local-first or event-sourced systems**; its row-as-truth write path conflicts with event-sourced, offline-first write paths. Such systems build on the [core specification](../references/core/README.md) and the companion specs ([command](../references/command/README.md), [durable-bus](../references/durable-bus/README.md), [federation](../references/federation/README.md), [loader](../references/loader/README.md), [audit-chain](../references/audit-chain/README.md)), and on the event-sourcing companions ([event-store](../references/event-store/README.md), [sequence](../references/sequence/README.md), [keyring](../references/keyring/README.md); Drafts like the others). Where this document and a spec disagree, the spec governs; the [supersession table](ERP-INDEX.md#supersession-table) maps each ERP concept to the spec that now governs it. Nothing here is implemented.

## 1. Decision

The ERP browser UI is **one Effect UI application, `@bridger/erp-ui`, built on the Bridger adapter [`@bridger/effect-ui`](EFFECT-UI-API.md)** ([ADR-KT-006](../references/kit/decisions/006-ui-adapters-target-effect-ui.md)). Its screen logic has no view and no DOM, so it is written and tested once, without a browser.

| Layer | Package | Responsibility |
| --- | --- | --- |
| Typed client | `@bridger/erp/client` | HTTP access to the operation gateway (session, catalog, query, command), CSRF handling. Already framework-neutral. |
| **UI logic** | `@bridger/erp-ui` (new) | Everything except drawing: session and catalog stores, **pure component logic** (`Component.define(...).logic(...)`: Schemas, `init`, a pure `update`, no `view`) for navigation, list, form and settings, the filter model, intent and idempotency keys, context-generation handling, error mapping, widget descriptors, formatting and i18n, and the UI test fixtures. |
| **Views and Commands** | `@bridger/erp-ui` | Draw the built-in views and widgets as Effect UI components (`Html.component`) over that logic, and run its effect descriptors as `Command.Service`s. Built on [`@bridger/effect-ui`](EFFECT-UI-API.md) and the plugin UI contract of [EFFECT-UI-PLUGINS.md](EFFECT-UI-PLUGINS.md). |
| Browser plugin host | `@bridger/core` in the browser | Hosts **UI plugins** (custom widgets and view renderers) with the same lifecycle, lease and drain rules as server plugins (core [04 — States](../references/core/behaviors/04-states-and-snapshots.md), [06 — Removal](../references/core/behaviors/06-removal.md), [09 — Leases](../references/core/behaviors/09-leases.md)). |

| Concern | Decision |
| --- | --- |
| Rendering | Metadata-driven: catalog → views → widgets. Visible UI is a convenience, never authorization ([ERP-ACCESS.md](ERP-ACCESS.md) §8). |
| Data contracts | Public field schemas only. Policies, migrations and handlers never reach the browser ([ERP-SPEC.md](ERP-SPEC.md) §1). |
| Authentication | awthaq cookie session with CSRF; `@awthaq/client` ([ERP-IDENTITY.md](ERP-IDENTITY.md)). |
| Server contact | HTTP + JSON only. The browser's Effect copy never needs to match the server's. |
| Custom code | Approved, content-addressed **UI plugins** installed into the browser host; an Effect UI implementation (or a neutral one); torn down by the core's lease and drain rules (§9). UI plugins may also contribute routes, menu items, commands and slot entries ([EFFECT-UI-PLUGINS.md](EFFECT-UI-PLUGINS.md)). |
| UI framework | Effect UI only ([ADR-KT-006](../references/kit/decisions/006-ui-adapters-target-effect-ui.md)). The FoldKit and React renderers of the 2026-10-02 design are withdrawn. |

## 2. Modules and seams

```mermaid
flowchart TB
    Server[ERP gateway + awthaq]
    subgraph Browser
        Client[ErpClient + AuthClient]
        subgraph Core[UI logic: @bridger/erp-ui]
            Stores[Session and catalog stores]
            Machines[Pure logic: nav, list, form, settings]
        end
        subgraph Renderer[Effect UI components: @bridger/erp-ui]
            Runner[Command.Services]
            Views[Built-in views and widgets]
        end
        Host[Browser Bridger host: UI plugins]
        Reg[(FieldWidgets, ViewRenderers registries)]
    end
    Server <-->|HTTP, SSE| Client
    Client --> Runner
    Runner --> Machines
    Machines --> Stores
    Machines --> Views
    Views --> Reg
    Host -->|contributes| Reg
```

| Module | Small public interface | Owns |
| --- | --- | --- |
| UI logic | `Component.define(...).logic(...)`: Model and Message Schemas, `init`, `update` | All UI state transitions, as data (§3). |
| Commands | One `Command.Service` per `UiEffect` tag, run with `$.run(...)` | Executing the logic's effect descriptors against `ErpClient` and returning result Messages. |
| Widget registries | `FieldWidgets`, `ViewRenderers` (`ContributionRegistry`, core [19 — Contribution registry](../references/core/behaviors/19-contribution-registry.md), BEH-BR-161–168) | Mapping widget IDs and view kinds to Effect UI components, including UI plugins' contributions. |
| Browser host | `Host` from `@bridger/core` | Lifecycle of UI plugins. |

## 3. The UI logic: pure update and effect descriptors

All screen logic is written once as **Effect UI component logic with no view**: Model and Message Schemas, `init` and a pure `update`. `update` never performs I/O, timers or navigation itself. It returns the next Model and the Commands it wants run (`$.evolve(...).run(...)`). The views of §5 add only `view` to that logic. The Commands the logic can ask for are these descriptors, each one a `Command.Service`. Catalog revisions are not a Command: they arrive through a Subscription (below).

```ts
type UiEffect =
  | { _tag: "LoadSession" } | { _tag: "LoadCatalog" } | { _tag: "SelectCompany"; companyId: string }
  | { _tag: "RunQuery"; op: string; input: unknown; token: string; generation: number }
  | { _tag: "RunCommand"; op: string; input: unknown; idempotencyKey: string; token: string; generation: number }
  | { _tag: "Navigate"; to: string } | { _tag: "Schedule"; afterMs: number; event: unknown }

// For example, the form logic's save:
// ClickedSave: () => $.evolve({ phase: "submitting" }).run(RunCommand.make({ op, input, idempotencyKey, token, generation }))
```

- **Logic in the package:** `Session`, `Catalog`, `Navigation`, `List` (filters, sort, cursor pages), `Form` (§6), `Settings`, `Widget lifecycle` (§9).
- **Results come back as Messages** that echo the request's `token` and `generation`; the logic ignores any result whose token or generation is stale (§7).
- **The `Command.Service`s** are the only impure part. Each maps one `UiEffect` to `ErpClient`/`AuthClient` calls and returns the result Message through `Effect.match`. A superseded query is cancelled by token: its Command runs with `mode: "switch"`, and a stale result that still arrives is ignored.
- **Determinism.** Given the same Message sequence, the logic produces the same Models and Commands. Story tests replay recorded sequences against it (§11).

### How the logic runs in Effect UI

| Concern | `@bridger/erp-ui` |
| --- | --- |
| State | The logic's Model; events are Messages. Host state (`HostSnapshots`) and registry entries are queries kept beside the Model, never copied into it ([EFFECT-UI-API.md](EFFECT-UI-API.md) §2). |
| Update | The logic's pure `update`; a view component adds only `view`. |
| Effects | Each `UiEffect` is a `Command.Service`, run with `$.run(...)`. Catalog revisions arrive through a Subscription over `GET /erp/catalog/changes`. Unmount interrupts pending runs. |
| Application | `ErpUi.layer({ baseUrl, credentials, locale? })` provided under `BrowserHost.mount(ErpApp, {}, element)`, with the host Layer of [EFFECT-UI-API.md](EFFECT-UI-API.md) §1. |
| Routes | Effect UI's `Router` (`BrowserRouter` in the browser, `Router.memory` in tests) under `/app/...`. UI plugins add routes through the `Routes` extension point ([EFFECT-UI-PLUGINS.md](EFFECT-UI-PLUGINS.md) §3.3). |

Routes: `/` (landing: first navigation item), `/app/<viewId>` and `/app/<viewId>/<recordId>`, plus `/sign-in`, `/accept-invite`. UI routes use the `/app` prefix; `/erp/*` and `/auth/*` are reserved for the server API, so a view called `session` or `catalog` cannot collide. An unknown view ID shows an unavailable-module state after the next catalog refresh rather than an error.

The logic and its Messages are not extensible at run time: UI plugins add widgets and view renderers through registries, never new Messages ([§8](#8-custom-executable-ui-artifacts)).

## 4. Catalog

### Snapshot

```ts
interface Catalog {
  readonly revision: number                 // monotonic per tenant
  readonly generation: number               // context generation under which it was filtered
  readonly modules: readonly { id: string; version: string; apiVersion: string }[]
  readonly models: readonly CatalogModel[]
  readonly views: readonly CatalogView[]
  readonly navigation: readonly { label: LocalizedText; viewId: string; order: number }[]
  readonly widgets: readonly CatalogWidget[] // custom browser artifacts (§8)
}

interface CatalogModel {
  readonly id: string                       // todo.task
  readonly projection: string               // base or composed projection ID
  readonly fields: readonly {
    readonly id: string                     // qualified: planning.task.priority
    readonly path: readonly string[]        // transport path: ["extensions","planning.task","priority"]
    readonly label: LocalizedText
    readonly schema: SchemaRepresentation   // portable representation of the public schema
    readonly widget: string                 // widget ID from the widget catalog
    readonly required: boolean
    readonly readOnly: boolean
  }[]
  readonly operations: { list: OperationRef; get: OperationRef; create?: OperationRef; update?: OperationRef; delete?: OperationRef }
}

interface OperationRef {
  readonly id: string                       // operation ID, e.g. todo.task.create
  readonly apiVersion: string               // contract version the catalog was built from
  readonly digest?: string                  // command digest; sent as expectDigest (ERP-SPEC.md §5)
}

type LocalizedText = string | Readonly<Record<string, string>> // locale -> text
```

- The server builds the snapshot per request from the active registry generation, **filtering by the caller's grants and field policies** ([ERP-ACCESS.md](ERP-ACCESS.md) §8). It never includes live server values, policy code, handler functions, migration data or fields the caller cannot read. Operations the caller cannot perform are omitted so actions are hidden, but a hidden action is not a security control.
- Only supported codecs are serialized. A field whose schema needs a codec the shell does not know is delivered as `widget: "unsupported"`, read-only, and reported by the server in diagnostics; closures are never serialized.
- The snapshot is validated in the browser against the catalog schema before use. An invalid snapshot is rejected (`CatalogInvalid`) and the previous catalog stays in place.

### Endpoints

| Endpoint | Behavior |
| --- | --- |
| `GET /erp/catalog` | Returns the snapshot. `ETag` is the revision; `If-None-Match` returns 304. |
| `GET /erp/catalog/changes` | `text/event-stream`. Events `{ "revision": n }`. Heartbeat comment every 25 s. On reconnect, `Last-Event-ID` is honored; if the revision advanced while disconnected, a change event is sent immediately. |

The stream carries only revisions. On any change the shell fetches the full snapshot (small, filtered, cached by revision). If `EventSource` is unavailable or fails repeatedly, the shell polls `GET /erp/catalog` with `If-None-Match` every 30 s and shows `catalogStatus: "stale"` in the meantime. The server increments the revision on generation publish, module enable/disable, grant changes that alter visibility, and company changes (via the generation).

## 5. Collection renderer and widget catalog

`View.collection` descriptors ([ERP-SPEC.md](ERP-SPEC.md) §8) render a screen with: toolbar (new, refresh), table of the declared `columns`, cursor pagination (`nextCursor`; "load more" appends), sort on declared sortable fields, row actions (edit, delete), a create/edit form from `form`, delete confirmation, empty/loading/error states and revision-conflict refresh.

`View.settings` descriptors render a generic settings form from a settings schema ([ERP-RECORDS.md](ERP-RECORDS.md) §9): grouped fields, secret values masked, optimistic revision, and the same validation and error placement as record forms. Collection filters use the `Filter` language of [ERP-RECORDS.md](ERP-RECORDS.md) §5 (field-aware operators per widget kind), and decimal/money fields use the string-based decimal widget.

### Supported widgets

| Field kind (from schema metadata) | Input widget | Display widget |
| --- | --- | --- |
| text | Text input; multiline when `ui.multiline` | Text, truncated |
| boolean | Checkbox | Check/uncheck icon with label |
| literals / enum | Select | Label |
| integer | Number input | Right-aligned number |
| decimal (`BigDecimal`) | Decimal input held as a string with fixed scale; never a JS float | Locale-formatted with scale |
| instant (`DateTime`) | Date-time picker (UTC transport) | Locale-formatted |
| date only | Date picker | Locale-formatted date |
| relation (model reference) | Lookup: queries the related model's `list` with search | Linked label |
| unsupported | Read-only placeholder with error note | "Unsupported" marker |

Widgets are registered by ID; `Widget.register("money", …)` lets an application extend the catalog with built-in (not artifact) widgets before the application is mounted. Client-side validation uses the same portable schema representation as the server, so errors match; server validation remains authoritative. Normalization (for example `trim`) is applied on the client for UX and again on the server.

Accessibility and locale: labels come from `LocalizedText`; the shell supplies translated chrome for `en` and `ar` initially, RTL layout, keyboard-operable tables and forms, focus management on dialog open/close, and live regions for pending/error states. The shell locale comes from the `locale` option of `ErpUi.layer` or the session's preferred locale.

## 6. Form and command state

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> editing: open create/edit
    editing --> invalid: client validation fails
    invalid --> editing: input changed
    editing --> submitting: Save (new intent ID)
    submitting --> succeeded: command ok
    submitting --> failed: InvalidInput / Forbidden / ContractMismatch
    submitting --> conflict: RevisionConflict
    submitting --> ambiguous: timeout / network error
    submitting --> ambiguous: IdempotencyConflict in-flight
    submitting --> ambiguous: retryable: true
    ambiguous --> submitting: retry with same intent ID
    conflict --> editing: reload record, user reconciles
    failed --> editing: user edits (new intent on next Save)
    succeeded --> idle: list refreshes
```

- **Intent and idempotency key.** The key is generated when the user first presses Save (`crypto.randomUUID()`), stored in the form logic's Model and reused for every transport retry of the same input. Editing the input after a failure creates a new intent.
- **Ambiguous results.** A network failure or timeout after sending is *ambiguous* ([ERP-SPEC.md](ERP-SPEC.md) §10), not a failure: the UI shows "saving…", retries with the original key, and only reports failure after a definitive server answer. `IdempotencyConflict` with reason `in-flight` means the first request with this key is still running: the form stays `ambiguous` and retries later with the same key. A response marked `replayed` is the original answer and is handled exactly as if it had arrived the first time.
- **Retryable answers keep the intent.** A failed command response with `retryable: true` ([ERP-SPEC.md](ERP-SPEC.md) §5) stored no outcome: `ModuleUnavailable`, `InternalError` (from a released claim or a platform refusal) and `IdempotencyConflict` with reason `in-flight`. The form stays `ambiguous` and retries with the same key, with backoff, for a bounded number of attempts (after a `ModuleUnavailable` it first refreshes the catalog); when the attempts run out it shows the error and a Retry action that still reuses the key.
- **New intent after a definitive answer.** Every other answer is definitive and ends the intent: success, a replayed outcome, a typed failure (`retryable: false`), or `IdempotencyConflict` for another reason (`input-differs`, `actor-differs`, `definition-differs`). The next Save generates a new key; a key is never reused after a definitive answer.
- **Errors.** `InvalidInput` field paths (including `extensions[<id>][<field>]`) attach to the matching inputs. `Forbidden` shows a denial and does not retry. `RevisionConflict` reloads the record and presents the user's values beside the current ones. `ModuleUnavailable` / `ContractMismatch` refresh the catalog and preserve unsent input. `InternalError` shows the correlation ID.
- **Optimistic updates** are not applied: the list updates from the server result to keep revisions authoritative.

## 7. Session, company and context generation

- Startup: `LoadSession` → on success `LoadCatalog`; on `Unauthenticated` route to `/sign-in` preserving the return path.
- Company selector in the header lists `session.companies`. Choosing one runs `SelectCompany` (`POST /erp/session/company`, [ERP-IDENTITY.md](ERP-IDENTITY.md) §4). On success: `generation` is replaced by the server's value, all scoped screens reset, in-flight Commands are interrupted, the catalog is reloaded, and any response carrying a different generation is discarded.
- Every `/erp/query` and `/erp/command` request carries the header `X-Bridger-Context-Generation` with the session logic's current generation.
- A server `ContextChanged` error (another tab switched company) triggers a session reload and shows a notice.
- Session expiry: a 401 anywhere routes to sign-in and keeps the form logic's unsent input in memory only for the current tab.

### Authentication screens and CSRF

The shell includes minimal screens (sign-in using the methods the server reports from `GET /erp/session/methods`, sign-out, accept-invite, change company) built on `@awthaq/client`'s `AuthClient` (Effect `HttpApiClient` with its self-bootstrapping CSRF client middleware). A CSRF failure (403 with the CSRF error tag) triggers one token refresh and one retry; a second failure surfaces as an error. Native or third-party clients use bearer tokens and are outside the shell.

## 8. Custom executable UI artifacts

A module may ship browser code (manifest `entries.browser`, [ERP-DISTRIBUTION.md](ERP-DISTRIBUTION.md) §3). It is the only way module code runs in the browser. Each browser entry is a **UI plugin**: a `@bridger/core` plugin installed into the browser host.

### Manifest entry

```ts
interface BrowserEntry {
  readonly id: string                                     // plugin ID in the browser host
  readonly entry: string                                  // single-file ESM bundle
  readonly framework: "effect-ui" | "neutral"             // Effect UI components, or no framework code
  readonly contributes: readonly string[]                 // e.g. "fieldWidget:money", "viewRenderer:kanban"
  readonly requires?: readonly string[]                   // service IDs it needs from the host (e.g. ErpClient capability)
}
```

`effect-ui` entries contribute Effect UI components. `neutral` entries contain no framework code (for example pure value formatters or validators).

### Artifact rules

- A single self-contained ESM file per entry, content-addressed and served immutable from `GET /erp/artifacts/<digest>/<file>`.
- Externals come from an **import map the shell provides**: `effect` always, with its `effect/ui` modules; `@bridger/effect-ui` for `effect-ui` entries. Bundles that include their own copy of an external are rejected at publish. This keeps one Effect instance per page ([EFFECT-UI-PLUGINS.md](EFFECT-UI-PLUGINS.md) §6).
- The shell downloads the bytes, verifies SHA-256 with WebCrypto against the catalog digest and only then imports them (via a `Blob` URL, which is why entries are single-file). The deployment's Content Security Policy allows `script-src 'self' blob:` and nothing else for modules.
- Plugins get no ambient authority. They receive an `ErpClient` capability service scoped to the current context generation, plus whatever services the host provides; they cannot call the server another way.

### What a UI plugin contributes

A UI plugin's `build` registers contributions in the host's registries and returns:

```ts
// widget: framework-neutral descriptor + Effect UI component
FieldWidgets.add("money", {
  descriptor: { id: "money", valueSchema, supports: ["decimal", "money"] },     // neutral, used by the UI logic
  component: MoneyInput                                                         // Html.component({ props: WidgetProps, events: WidgetEvents, ... })
})
ViewRenderers.add("kanban", { descriptorSchema, component: KanbanView })

const WidgetProps = ContributedProps(Schema.Struct({                            // adds `closing` (EFFECT-UI-PLUGINS.md §4.1)
  value: Schema.Unknown, readOnly: Schema.Boolean, invalid: Schema.optionalKey(Schema.String),
  locale: Schema.String, field: FieldDescriptor
}))
const WidgetEvents = UiSchema.TaggedEnum({ Changed: { value: Schema.Unknown }, Closed: {} })
```

A UI plugin may also contribute to the extension points of [EFFECT-UI-PLUGINS.md](EFFECT-UI-PLUGINS.md) (`Routes`, `MainMenu`, `Commands`, and slots opened by built-in views); its manifest lists them in `contributes` (for example `route:/app/reports`, `slot:erp/record.actions`).

A widget takes data in through its props and answers with typed events: `Changed` carries a new value, and `Closed` ends the closing handshake. Its mount and teardown follow [EFFECT-UI-PLUGINS.md](EFFECT-UI-PLUGINS.md) §5. Widgets exchange only schema-validated data with the form logic; the form logic, not the widget, owns validity, errors, pending state and idempotency. The shell's logic and Message types are never modified at run time.

## 9. Teardown through the core's lease rules

A UI plugin is torn down with the same guarantees as a server plugin ([core 09 — Leases](../references/core/behaviors/09-leases.md)). The mount and teardown rules are those of [EFFECT-UI-PLUGINS.md](EFFECT-UI-PLUGINS.md) §5, which govern; this section states only what `@bridger/erp-ui` adds.

```mermaid
sequenceDiagram
    participant Cat as Catalog
    participant Shell as Shell (logic)
    participant Host as Browser Bridger host
    participant R as PluginBoundary
    participant W as Widget component
    participant Reg as Registries
    Cat->>Shell: widget plugin removed (revision)
    Shell->>Host: remove(pluginId, { drain, force })
    Host->>R: HostSnapshots: plugin stopping (new leases refused)
    R->>W: closing = true
    W->>W: closing Commands through BoundaryCalls
    W-->>R: Closed
    R->>R: stop rendering the widget, await its call set
    R-->>Host: owner lease released
    R-->>Reg: registry hold released
    Host->>Host: lease drain complete, activation scope closes
    Host->>Reg: scope close withdraws the plugin's contributions
    Note over Host,R: drain limit (5 s in @bridger/erp-ui) with force: hold fibers interrupted (lease-revoked), generic widget shown
```

1. **Instances hold the owner and the entry.** Mounting a widget or view renderer takes the two holds of [EFFECT-UI-PLUGINS.md](EFFECT-UI-PLUGINS.md) §5.1: an owner lease, `lease(keys)` of the owner's realm (`host.realms.get(owner.realm)`) on the service keys the UI plugin provides (`Host.lease` takes keys, not a plugin; a UI plugin that provides no key has no owner lease), and a registry hold on the instance's entry. An instance mounts only while its plugin is `active`.
2. **Removal.** A catalog revision that removes the plugin, or a module disable or upgrade, makes the shell call `host.plugin(pluginId).remove({ drain })`. The host refuses new leases and publishes the plugin as `stopping` on `Host.changes`; it waits for leases **before** it closes the plugin's activation scope, and the registries withdraw its contributions only when that scope closes (BEH-BR-167).
3. **Close on `stopping`, not on the registry.** The boundary sets `closing` on affected instances as soon as `HostSnapshots` shows the plugin no longer `active`, or when the entry leaves the registry view, whichever comes first, and clears it if the plugin returns to `active` (an `abort`, core BEH-BR-074). Waiting for the registry notification would hold the owner lease until the drain limit and force every removal. The form logic keeps the last value so the generic widget can take over.
   - The widget finishes its closing work through `BoundaryCalls` and emits `Closed`. The boundary then stops rendering it, awaits the calls it started and releases the holds last ([EFFECT-UI-PLUGINS.md](EFFECT-UI-PLUGINS.md) §5.1, steps 4–5). Effect UI interrupts a component's Command runs when it unmounts, so `Closed` is the barrier; at the drain limit the boundary stops rendering the widget without it.
   - Effect UI has no development double mount, so no hold is taken twice; a re-keyed boundary closes the old holds and takes fresh ones ([EFFECT-UI-PLUGINS.md](EFFECT-UI-PLUGINS.md) §5.5).
4. **Drain limit.** `@bridger/erp-ui` sets both limits to 5 seconds (`BridgerUi.layer({ host: { drainTimeout: "5 seconds" }, ui: { drainTimeout: "5 seconds" } })`, [EFFECT-UI-PLUGINS.md](EFFECT-UI-PLUGINS.md) §5.3); `@bridger/effect-ui` and the core default to 30 seconds. If instances do not emit `Closed` within it, `force` interrupts their hold fibers (a `lease-revoked` host event, BEH-BR-086), the generic widget replaces them, and a `ForcedTeardown` diagnostic is reported for administrators. The UI never blocks on a plugin.
5. **Server disable never waits for browsers.** Browsers hold no server leases; stale calls fail with `ModuleUnavailable` or `ContractMismatch`, the shell refreshes the catalog, and the process above runs locally.

## 10. Error and offline behavior

| Condition | Shell behavior |
| --- | --- |
| Catalog stream drops | `catalogStatus: "stale"`, backoff reconnect, fall back to polling; actions still work with the last catalog. |
| `ModuleUnavailable` on a call | Refresh catalog; hide the screen if the module is gone; keep unsent input. |
| `ContractMismatch` | Reload catalog; if a widget artifact is required, remount the newer one through §9. |
| Offline | Banner; reads show last page marked stale; submits are held with their intent ID and retried on reconnect (never silently dropped). |
| Unsupported field | Read-only placeholder; editing that field is disabled. |
| Widget load or digest failure | Falls back to the generic widget when available; otherwise a visible error; never evaluates unverified bytes. |

## 11. Testing

**Logic tests (Story, no DOM):** Effect UI Story tests replay recorded Message sequences against the logic: form transitions, duplicate-click suppression, stale token and generation discard, catalog refresh, widget lifecycle. `Story.explore` searches the orders of clicks, results and removals. These run in Node without a browser. **View tests (Scene and Play):** Scene tests drive the views with the same sequences; Play tests mount on `TestHost` with happy-dom over the real adapter Layer ([EFFECT-UI-API.md](EFFECT-UI-API.md), "Testing"). **UI plugin tests:** a fake widget exercises the lease-based teardown, including a widget that never emits `Closed` and a boundary that is re-keyed. Integration scenarios use the storage-backed test kit ([ERP-DX.md](ERP-DX.md)). UI stories do not prove authorization or accounting correctness.

## 12. Acceptance checks

- A newly enabled declarative module appears after a catalog revision without rebuilding the shell; a disabled one disappears and its screen shows unavailable.
- Catalog snapshots never contain fields the caller cannot read; policy and handler code are absent from the payload.
- Switching company discards stale responses (including ones that arrive after the switch) and cancels in-flight queries.
- A lost create response followed by retry produces one record (same intent key); changed input creates a new intent.
- `RevisionConflict` presents both versions without overwriting.
- A widget with a tampered bundle is never evaluated; a widget that does not emit `Closed` within the drain limit is forced out within the timeout and recorded; a re-keyed boundary leaks no hold.
- The same recorded Message sequence yields the same Models in Story tests and the same visible states in Scene tests.
- A module whose UI plugin fails to load or to verify falls back to generic widgets; the deployment never fails to render a form.
- Bundles that include their own Effect copy are rejected at publish.
- Offline submit is retried with its original key and never duplicated.
- The shell works with RTL and keyboard-only navigation for list and form flows.

These are design acceptance scenarios, not tests already executed.

## 13. Decisions and remaining items

| # | Item | Decision |
| --- | --- | --- |
| 1 | Sharing Effect, `effect/ui` included, with widgets | **Import map provided by the shell**, for evergreen browsers. A bundler-level approach (module federation) is the fallback if a supported browser fails the widget acceptance test. |
| 2 | View AST with named slots | **Superseded by [EFFECT-UI-PLUGINS.md](EFFECT-UI-PLUGINS.md)** (first for React on 2026-10-03, for Effect UI since 2026-12-01): the shell, menus, routes and view slots are plugin contributions to extension points, and built-in views may open named slots (for example record actions) that UI plugins fill. The shell's logic and Message types stay closed: contributions are components and descriptors, never new Messages. |
| 3 | SSR/SSG | **Out of scope.** Effect UI supports server rendering, but a host per request and the hydration of `HostSnapshots` are not specified ([EFFECT-UI-PLUGINS.md](EFFECT-UI-PLUGINS.md) §9, item 7). |
| 4 | Offline queue persistence | **In tab memory only.** Persisting intents beyond the tab could replay stale intent after a policy or grant change; the retry-with-same-key rule covers the tab lifetime. |
| 5 | Sign-in screens | **Fixed components per method type** (password, OAuth/OIDC, passkey later), shown according to `GET /erp/session/methods`, a Bridger endpoint that reports the methods enabled in the awthaq configuration. No generated forms. |
| 6 | UI framework | **Effect UI only, one package `@bridger/erp-ui`** ([ADR-KT-006](../references/kit/decisions/006-ui-adapters-target-effect-ui.md)). This replaces the 2026-10-02 decision of FoldKit or React per deployment on a shared UI core. |
| 7 | UI plugin teardown | **Core leases and drain** (§9). The `closing` prop and `Closed` event of [EFFECT-UI-PLUGINS.md](EFFECT-UI-PLUGINS.md) §5 only mark when a widget's closing work is done; the holds and the drain limit decide the teardown. Slot entries use the same rules through `PluginBoundary`. |
| 8 | Slots, shell contributions and view renderers | **Slots resolved 2026-12-01:** with one framework, every deployment renders slots and shell contributions ([EFFECT-UI-PLUGINS.md](EFFECT-UI-PLUGINS.md)), and the tests of §11 cover them. **Open:** a view renderer's data contract beyond the widget props and events of §8. |

One open item remains (8, view renderer data).

Change log: 2026-11-08, round-2 agent review fixes — §9 rewritten to the mount and teardown rule of REACT-UI-PLUGINS §5 (owner lease on keys plus registry hold; unmount when the plugin leaves `active`, before the registry withdraws its entries; release after React's cleanup pass; 5 s for both limits set by `@bridger/erp-react`); the pre-fix order (unmount on registry withdrawal, lease "on the plugin") is withdrawn. REACT-API.md's round-2 change log had claimed this alignment before §9 itself was changed (R5-11); status banner links the event-store, sequence and keyring companions (R5-20).

Change log: 2026-11-09, audit fixes — §6: `IdempotencyConflict` with reason `in-flight` keeps the form ambiguous and retries with the same key; a replayed answer is treated as the original; any other definitive answer starts a new intent; answers marked `retryable: true` (no stored outcome) keep the intent and retry with the same key (E-01). §4 defines `OperationRef` (E-01). §8 and §9 cite the FoldKit widget contract now specified in FOLDKIT-API.md (E-08). Citations of the superseded SPEC.md point to core 04, 06, 09 and 19 (E-04).

Change log: 2026-12-01, UI layer moved to Effect UI (ADR-KT-006) — one package `@bridger/erp-ui` replaces the UI core and the `@bridger/erp-foldkit` and `@bridger/erp-react` renderers; the pure machines become Effect UI component logic and their effect descriptors run as `Command.Service`s (§1–§3); browser entries declare `effect-ui` or `neutral` and share one Effect and one `@effect/ui` instance (§8); widgets and view renderers are Effect UI components mounted by EFFECT-UI-PLUGINS.md §5, with the `closing`/`Closed` handshake and the 5 s drain limit set by `@bridger/erp-ui` (§9); tests become Story, Scene and Play (§11, §12); §13 items 1, 2, 3, 6, 7 and 8 updated.
