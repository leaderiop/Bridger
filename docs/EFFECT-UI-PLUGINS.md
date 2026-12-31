# `@bridger/effect-ui`: a UI built from plugins

Status: **proposal for review. It is not implemented or type-checked beyond the adapter seam of [EFFECT-UI-API.md](EFFECT-UI-API.md).** Date: 2026-12-01. It ports `docs/REACT-UI-PLUGINS.md` (2026-10-03, revised 2026-11-08, removed 2026-12-01) and the FoldKit widget contract of `docs/FOLDKIT-API.md` to Effect UI ([ADR-KT-006](../references/kit/decisions/006-ui-adapters-target-effect-ui.md)). Every `@bridger/effect-ui` name below is proposed. Effect UI names (`Html.component`, `Component.provide`, `Component.lazy`, `Query.StreamService`, `Command.Service`, `Mount`, `shares`/`reads`, `Story`/`Scene`/`Play`) are those of `@effect/ui` at commit `9a74c82`. Core behaviour is cited from `references/core` (behaviours 09, 13, 14, 15, 17, 19, 22, 27, 28). This document extends [EFFECT-UI-API.md](EFFECT-UI-API.md), which covers the host Layer, the snapshot query and service calls. Plugin components use that API.

## 1. Decision

In a Bridger Effect UI application **everything visible is contributed by plugins**: the app shell, header, menus, routes, pages, commands, message catalogs, the theme, and the business components inside pages. The entry module mounts exactly one component:

```ts
const Main = Layer.suspend(() => BrowserHost.mount(AppRoot, {}, document.getElementById("app")!))
  .pipe(Layer.provide(BridgerUi.layer({ plugins, host, ui })))
```

`AppRoot` renders the single winning entry of the `AppRoot` extension point (§2). Plugins do not only fill extension points. **They define new ones** for other plugins to fill: a Sales plugin opens an `OrderActions` slot on its order page, and an Invoicing plugin adds a button there. Removing, replacing or installing any plugin updates the mounted UI in place. The core's dependency ordering, leases and drain rules govern the teardown.

| Concern | Decision |
| --- | --- |
| Extension mechanism | Typed **extension points**, backed by `ContributionRegistry` ([behaviour 19](../references/core/behaviors/19-contribution-registry.md)). There is no second mechanism. |
| What a contribution is | An Effect UI component (`Html.component`) whose `props` Schema matches the extension point's props Schema. Data contributions (routes, menu items, catalogs, themes) are Schema-decoded values. |
| Who contributes | Plugins, from their scoped `build`. Contributions disappear when the plugin's activation scope, or a narrower scope, closes. |
| Who defines extension points | `@bridger/effect-ui` defines the generic ones (§2). Any plugin may define its own and export it. |
| Shell | An ordinary plugin that contributes to `AppRoot`. It can be swapped with `replace`, or overridden by a higher-priority contribution. |
| Mounted contributions | Each one renders inside a `PluginBoundary`: its renderer and a per-instance hold Layer. The boundary holds the owning plugin and the contribution against removal, isolates failures, and runs the closing handshake (§5). |
| Registries in the view | Each registry's `changes` is a `Query.StreamService` (`RegistryEntries`, args `{ registry }`), kept beside the Model like `HostSnapshots`. |
| Data inside components | The plugin's own `Query.Service` and `Query.StreamService` over its services, plus the `use` of [EFFECT-UI-API.md](EFFECT-UI-API.md) in its `Command.Service`s (§3.4). |
| Messages and theme | Two more extension points, `Messages` and `Theme`, read through the `I18nProvider` and `ThemeProvider` owners (`shares`) and the `Message`/`ThemeVariables` view functions (§3.5, §3.6). |
| First-party UI code | Runs in the page, loaded through the application's trusted loader ([ERP-BROWSER.md](ERP-BROWSER.md) §8: verified bytes evaluated from a `blob:` URL). It shares the page's single Effect instance, which contains `effect/ui`. |
| Partner UI code | Never evaluated in the page. It runs in a sandboxed iframe behind a proxy plugin, through `SandboxedSlot` (§3.7). |
| Rendering | Client-side only. Server rendering is out of scope ([EFFECT-UI-API.md](EFFECT-UI-API.md), "Boundaries"). |

```mermaid
flowchart TB
    subgraph Host[Bridger host]
        Shell[app/shell plugin]
        Router[app/router plugin]
        Sales[sales plugin]
        Inv[invoicing plugin]
        Regs[(Extension point registries)]
        Shell -->|AppRoot, ShellHeader, Theme| Regs
        Router -->|RouterOutlet| Regs
        Sales -->|routes, menu, Messages, OrderActions slot| Regs
        Inv -->|OrderActions entries| Regs
    end
    Regs -->|changes| Q[RegistryEntries query]
    Host -->|Host.changes| HS[HostSnapshots query]
    Q --> Slots[Slot / RouterOutlet / MenuView]
    HS --> Slots
    Slots --> Boundary[PluginBoundary per entry]
    Boundary -->|local Layer: Host.lease on owner + registry hold| Host
```

## 2. Extension points

An extension point is a typed token naming one `ContributionRegistry`. `@bridger/effect-ui` ships the tokens below. Applications and plugins define more with the same constructors.

| Token | Registry name | Kind | Value contributed | Rendered by |
| --- | --- | --- | --- | --- |
| `AppRoot` | `@bridger/ui/AppRoot` | `Slot.single(Schema.Struct({}))` | The root layout component | The `AppRoot` component |
| `ShellHeader`, `ShellFooter`, `StatusBar` | `@bridger/ui/ShellHeader`, … | `Slot.many(Schema.Struct({}))` | Components | The shell plugin |
| `Routes` | `@bridger/ui/Routes` | `Route.registry` | `{ path, component, title? }`, keyed by `path` | `RouterOutlet` |
| `MainMenu` | `@bridger/ui/MainMenu` | `Menu.define` | `{ id, label, to? \| command?, icon?, parent? }` | `MenuView` |
| `Commands` | `@bridger/ui/Commands` | `Palette.registry` | `{ id, title, key?, when?, run }`, where `run` is a `Command.Service` | Command palette, keybinding Subscription |
| `Settings` | `@bridger/ui/Settings` | `Slot.many(Schema.Struct({}))` | Settings panels | The settings page |
| `Messages` | `@bridger/ui/Messages` | `Messages.registry` | `MessageCatalog` (§3.5) | `I18nProvider` |
| `Theme` | `@bridger/ui/Theme` | `Theme.registry` (single winner) | `ThemeTokens` (§3.6) | `ThemeProvider` |

The registry names changed from `@bridger/react/...` to `@bridger/ui/...`. A lazy plugin's manifest that lists the old names must be re-issued (§3.8). A plugin-defined slot `Slot.many("sales/order.actions", OrderActionsProps)` names the registry `@bridger/ui/slot:sales/order.actions`. Registry names matter in three places: `inspect` shows them (BEH-BR-168), a wired `AccessPolicy` receives them in `contribute` requests (BEH-BR-264), and a lazy plugin's manifest lists them in `contributions` (§3.8). The palette's token is `Palette`, so it does not clash with Effect UI's `Command`.

```ts
namespace Slot {
  // Every entry renders, ordered by priority ascending, then by ID (the registry order).
  function many<P extends Schema.Top>(id: string, props: P): SlotToken<P, "many">
  // Only the last entry in registry order renders: the highest priority wins, and the ID breaks ties.
  function single<P extends Schema.Top>(id: string, props: P): SlotToken<P, "single">
}
```

The props are a Schema, not just a type. An entry whose component's `props` Schema does not match the token's fails with `InvalidContribution` at `ui.slot` and registers nothing. `single` is resolved in the adapter over the registry view, because the core has no notion of a winner. When the winning entry is withdrawn, the next one renders. So a higher-priority shell overrides the default shell, and removing it restores the default. `Theme` uses the same rule.

Contribution IDs are unique per registry and **must be prefixed with the contributing plugin's ID** (`invoicing/create`). A collision fails the contributing plugin's activation with `DuplicateContribution` (BEH-BR-163). Routes are keyed by `path`, so two plugins cannot claim the same path. To override another plugin's page, replace that plugin, or have the owner expose a `Slot.single` for the page body.

**Typed extension points.** The tokens above hold components and data. Some plugin-defined extension points hold *service implementations* instead, for example a set of exporters behind one interface. Declare those over a contract registry, `ContributionRegistry.make({ contract, range })` (core K3, BEH-BR-162, BEH-BR-233). `Extension.registry({ contract, range? })` is the proposed token for that case.

## 3. API

### 3.1 The `Ui` service

```ts
class Ui extends Context.Service<Ui, {
  readonly slot:     <P extends Schema.Top>(point: SlotToken<P, any>, id: string, component: Contributed<P>,
                         options?: ContributeOptions) => Effect.Effect<void, DuplicateContribution | InvalidContribution, Scope.Scope>
  readonly route:    (route: RouteDef, options?: ContributeOptions) => Effect.Effect<void, DuplicateContribution, Scope.Scope>
  readonly menu:     (menu: MenuToken, item: MenuItem, options?: ContributeOptions) => Effect.Effect<void, DuplicateContribution, Scope.Scope>
  readonly command:  (command: PaletteDef) => Effect.Effect<void, DuplicateContribution, Scope.Scope>
  readonly messages: (catalog: MessageCatalog, options?: { readonly priority?: number }) =>
                       Effect.Effect<void, DuplicateContribution | InvalidContribution, Scope.Scope>
  readonly theme:    (tokens: ThemeTokens, options?: { readonly priority?: number }) =>
                       Effect.Effect<void, DuplicateContribution | InvalidContribution, Scope.Scope>
}>()("@bridger/ui/Ui") {}

// An Effect UI component with these props and the closing contract of §5 (a `closing` prop and a `Closed` event),
// or a `Component.lazy` of one.
type Contributed<P extends Schema.Top> = Component.Any & { readonly props: P }

interface ContributeOptions {
  readonly priority?: number
  // Service keys the mounted component may still call while it closes. The boundary holds them with Host.lease
  // while it is mounted (§5.1). Default: the owning plugin's `provides`, when the host registered that definition.
  readonly holds?: readonly Context.Key<any, any>[]
}

function contribute(body: (ui: Ui["Service"]) => Generator<...>, defaults?: ContributeOptions): Layer.Layer<never, DuplicateContribution | InvalidContribution, Ui>
```

`Ui` is a stable base service of the host that `BridgerUi.layer` builds. It holds one registry per extension point and creates registries lazily for plugin-defined tokens. Every method takes the caller's activation `Scope`, so contributions are withdrawn last-in-first-out when the plugin stops (BEH-BR-164). `component` may be a `Component.lazy(...)`, and its `fallback` shows while the chunk loads.

**Owner.** Every `RegistryView` entry carries the contributing plugin as `owner { pluginId, realm }` (BEH-BR-163, BEH-BR-165). The boundary takes the owner from the view entry, whether or not the registry was written through `Ui`. It uses the owner to report diagnostics, resolve the owner's realm and take the owner lease (§5.1). An entry without `owner` was added by the application, and its boundary takes no owner lease. Core's `owner` is diagnostic attribution and authorizes nothing (BEH-BR-165).

**Access policy.** The registries are made in the host's environment, so a wired `AccessPolicy` is consulted on every contribution with `{ kind: "contribute", registry, id }` (BEH-BR-163, BEH-BR-264). A refusal registers nothing and fails the contributing plugin's activation (`AccessDenied`). With `AccessPolicy.declaredOnly` (BEH-BR-268), a plugin that has a manifest must list each UI contribution in `contributions`. An unwired policy changes nothing (BEH-BR-266), and a policy is never authorization for what a user may see (§6).

### 3.2 Components and view functions

| Name | Kind | Purpose |
| --- | --- | --- |
| `AppRoot` | component | Renders the winning `AppRoot` entry in a `PluginBoundary` (§5.1). Shows `fallback` while the slot is empty. |
| `Slot(h, { of, props, fallback? })` | view function | Renders a slot's entries, each one keyed by contribution id, with its hold Layer, kept until it emits `Closed` (§5.1). |
| `RouterOutlet` | component | Matches the location against `Routes`. A path served by a plugin that has since left renders `unavailable`, not `notFound`. A path declared by a lazy plugin that is not loaded yet renders `loading` and wakes it (§3.8). |
| `MenuView` | component | The menu tree built from `parent` links, in registry order. |
| `Palette` | component | The command palette over `Commands`. The router plugin binds keybindings with `HtmlSubscription.shortcuts`. |
| `ContributionProvider` | owner (`shares`) | Inside a boundary: `{ pluginId, contributionId, realm }`, read with `reads: { contribution: ContributionProvider }`. |
| `I18nProvider`, `Message(h, id, values?)` | owner, view function | The locale and its chain, and resolved message text (§3.5). |
| `ThemeProvider`, `ThemeVariables(h)` | owner, view function | The winning theme and token lookup, and CSS custom properties on a wrapper element (§3.6). |
| `SandboxedSlot` | component | Renders a partner UI bundle in a sandboxed iframe behind a proxy plugin (§3.7). |

### 3.3 Router

Routing is itself a plugin (`app/router`). Effect UI's `Router` keeps the location, with `BrowserRouter` in the browser and `Router.memory` in tests, behind one catch-all route. `RouterOutlet` matches the location's path against the `Routes` registry itself, because the route table is registry data, not a static `Route` union. The plugin also provides a `Navigation` service (`navigate`, `location`, `params`) whose operations are silent `Command.Service`s. An application can replace that plugin with one over another router, because route definitions are data.

### 3.4 Data in plugin components

A plugin component gets data the way any Effect UI component does:

- **A one-shot read** is a plugin-defined `Query.Service` whose fetcher calls `client.use(Key, (svc) => svc.get(id))` on the client its layer read from `BridgerEffectUi.client`. Its args hold the key's current provider (`provider: providerOf(h.queries.host, Key)`, read from a `Snapshot` widened with provider identities, BEH-BR-028). So a `replace`, seen on `Host.changes`, changes the args and refetches. The read does not react to the service's internal data.
- **Reactive domain data** is a `Query.StreamService` over a stream the service explicitly offers. It is the only way to make domain data reactive, because host observation alone cannot ([EFFECT-UI-API.md](EFFECT-UI-API.md), "Boundaries").
- **Writes** are the component's own `Command.Service`s.

**Calls while closing.** Inside a `PluginBoundary`, the boundary's local Layer provides `BoundaryCalls`, whose `use(key, run)` serves keys in the boundary's `holds` from the services its owner lease returned, instead of taking a new lease. Each call runs as a fiber in the boundary's **call set**, a `FiberSet` owned by that Layer and not by the Command run. So interrupting the Command, or the hold fiber, never interrupts the call. The owner lease is released only after the set has settled (§5.1, step 5). This lets a component that is closing call its owner's service while the owner is `stopping` and refusing new leases (BEH-BR-081). The set accepts calls until the boundary's release begins. A call made after that takes a new lease like any other, and while the owner is `stopping` it fails with `ServiceUnavailable`. Other keys go through the client from `BridgerEffectUi.client`.

### 3.5 Messages (i18n)

```ts
const MessageCatalog = Schema.Struct({
  id: Schema.String,                                   // contribution id: "<plugin id>/<locale>", e.g. "sales/fr"
  locale: Schema.String,                               // BCP 47 tag, checked: "fr", "ar-MA"
  direction: Schema.optionalKey(Schema.Literals(["ltr", "rtl"])),
  messages: Schema.Record(Schema.String, Schema.String) // message id -> message source, e.g. "sales/order.title": "Commande {n}"
})

interface I18nOptions {                                // BridgerUi.layer({ i18n })
  readonly locale: string                              // the initial locale
  readonly fallbackLocales?: readonly string[]         // default []; tried after the requested locale's own chain
  readonly formatter?: MessageFormatter                // default: `{name}` substitution only
}

// The I18nProvider owner shares { locale, direction, chain } and receives RequestedLocale({ locale }).
// The locale is application state in its Model, never a plugin operation.
const Message: <M>(h: Html.H<M> & { reads: { i18n: I18nShared } }, id: string, values?: Readonly<Record<string, unknown>>) => string
```

**Keys.** A catalog contributes many messages for one locale. Message ids are global strings and, by convention, carry the prefix of the plugin that defines them (`sales/order.title`). A translation plugin may contribute catalogs for another plugin's ids. Its contribution id still carries its own prefix.

**Fallback order.** With current locale `L`, the chain is `L`, then `L` with its last subtag removed, again and again (`ar-MA`, then `ar`), then each `fallbackLocales` entry truncated the same way, with no repeats. For each locale in the chain, the catalogs of that exact locale are searched in **reverse registry order** (highest priority first, ties broken by id). The first catalog that defines `id` wins. If no catalog in the chain defines it, `Message` returns `id` itself, and the provider reports one `message-missing` diagnostic per `(locale, id)`. A higher-priority catalog therefore overrides one message without replacing the whole catalog, and removing it restores the previous text. `Message` is pure: the chain and catalogs come from `h.reads.i18n` and the `Messages` registry query.

**Direction.** The direction is the `direction` of the highest-priority catalog of the first locale in the chain that declares one. Otherwise it is `Intl.Locale(...).getTextInfo?.().direction` where the runtime has it, and otherwise `"ltr"`. The shell sets `lang` and `dir` on its root element, or in the document head with `HtmlHead` from its `head` option. Components use logical CSS properties, so a change of direction needs no remount.

**Validation.** `ui.messages` decodes the catalog with the Schema. A catalog that does not decode fails with `InvalidContribution` and registers nothing. The formatter's parse errors become diagnostics and render the raw source. A message never fails a render.

**Not in scope.** Plural rules and date or number formatting belong to the formatter the application provides. Loading catalogs on demand per locale is open (§9, item 6b).

### 3.6 Theme

```ts
const ThemeTokens = Schema.Struct({
  id: Schema.String,                                    // contribution id, e.g. "app/shell.theme"
  tokens: Schema.Record(Schema.String, Schema.String),  // token name -> CSS value, e.g. "color.surface": "#fff"
  dark: Schema.optionalKey(Schema.Record(Schema.String, Schema.String))
})
// ThemeProvider shares { id, scheme, token(name) }. ThemeVariables(h) returns an `h.div` builder whose style holds
// `--bridger-<name>` for every resolved token, so the caller chains children onto it.
```

**Single winner.** As with `AppRoot`, the last entry in registry order wins. A branded theme contributed with `priority: 10` overrides the shell's default theme, and removing it restores the default. **Per-token fallback.** `token(name)` reads the winner, its `dark` map first when the scheme is dark. A name the winner does not define is looked up in the next entries in reverse registry order, so a theme may define only what it changes. A name no entry defines returns `undefined` and a `token-missing` diagnostic. `ThemeVariables` writes custom properties on its own element and never touches `document`. A theme is presentation only: it carries no code and no URLs that the adapter fetches.

### 3.7 Partner UI: `SandboxedSlot`

First-party UI plugins run in the page (§1). **Partner UI code never does.** A partner's UI bundle runs in an `<iframe>` whose `sandbox` attribute omits `allow-same-origin`. The host page holds a **proxy plugin** that stands in for it, connected over `@bridger/remote`'s `Transport.postMessage` in its opaque-origin mode ([remote companion](../references/remote/overview.md); [BEH-RM-070](../references/remote/behaviors/09-placement-budgets-and-adapters.md)).

**Isolation comes from the browser's iframe sandbox, never from Bridger.** An opaque-origin frame cannot read the host page's DOM, cookies or storage, because the browser enforces that under the sandbox flags and Content Security Policy the application chooses. Bridger, `@bridger/effect-ui` and `@bridger/remote` add no isolation of their own and claim none ([BEH-RM-053](../references/remote/behaviors/07-transports-and-adapters.md#beh-rm-053-isolation-comes-from-the-host-process-or-isolate-never-from-bridger)).

```ts
const PartnerWidget = Contract.make(PartnerWidgetKey, {
  version: "1.0.0",
  methods: {
    render:     Contract.method({ payload: WidgetProps, success: Schema.Void }),   // plain JSON props
    setContext: Contract.method({ payload: UiContext,   success: Schema.Void }),   // { locale, direction, theme tokens }
    resized:    Contract.method({ payload: Schema.Void, success: Size, stream: true })
  }
})

export const acmeWidget = PartnerUi.define({
  id: "acme/order-widget",
  contract: PartnerWidget,
  bundle: verifiedBundle,              // bytes verified by the loader companion (BEH-LD-039); never evaluated in the page
  point: OrderActions,
  grants: [Grant.of(SalesReadKey, { methods: ["get"] })],
  sandbox: ["allow-scripts"],          // default; "allow-same-origin" is rejected as a defect
  callTimeout: "5 seconds"
})

// In a view: SandboxedSlot(h, { key: "acme", props: { partner: acmeWidget, props: { orderId } }, fallback: () => PartnerUnavailable(h) })
```

`SandboxedSlot` draws the `h.iframe` and starts the channel with a `Mount.makeStream` on it (`OpenPartnerFrame`). The mount gets the host node, runs the handshake, and reports `Resized` and `Partitioned` results as Messages for as long as the element lives. Effect UI ends the mount when the element leaves the view.

| Rule | Statement |
| --- | --- |
| Frame | The iframe has `sandbox="allow-scripts"`, plus any flags the application lists but never `allow-same-origin`. It also has `allow=""` and `referrerpolicy="no-referrer"`. How the verified bytes reach the frame (`srcdoc`, a separate origin, a `blob:` URL) is the application's loader choice. |
| Channel | One `Transport.postMessage` connection per mounted frame, in the opaque-origin mode of BEH-RM-070 (`targetOrigin: "opaque"`). (1) A one-time nonce from `Transport.postMessage.nonce()` goes in the frame's `name` before it loads. (2) The frame's `ready` message is accepted only when `event.source === iframe.contentWindow` and it carries that unused nonce, and the nonce is then consumed. (3) A dedicated `MessagePort` is transferred once, posted with the nonce to `iframe.contentWindow` with `targetOrigin` `"*"`. (4) Afterwards messages go only on that port. `open` refuses a frame whose `sandbox` contains `allow-same-origin`. The nonce and the port bind the channel to one frame instance. They confine nothing. |
| Proxy plugin | `PartnerUi.define` returns a plugin group: a `Remote.define` link for `contract`, and a slot contribution. Each mounted frame is one session under the link. It is mounted as a child in the boundary's sub-scope, and removed with `Plugin.Runtime.unmount(child, { context })` when the frame unmounts (core 14, BEH-BR-121, BEH-BR-126). A refused digest refuses the mount (`ChildNotAllowed`, BEH-BR-267). |
| Teardown | The slot entry belongs to the proxy plugin, so the lease, drain and `PluginBoundary` rules of §5 apply unchanged. `SandboxedSlot` emits `Closed` as soon as it receives `closing`: nothing waits on the partner (BEH-RM-005). |
| Calls back | The frame reaches the host only through the contracts in `grants`, each call under a capability token and a core lease. Bridger hands it no host objects, no user identity and no cookies. What the frame's own network requests carry is decided by the application's cookie attributes and the CSP it sets for the frame, not by Bridger. |
| Props, locale, theme | Plain data only: `render(props)` and `setContext`. Live services and components never cross. |
| Failure | A frame that stops answering partitions its session (remote 04). `SandboxedSlot` shows `fallback`, and siblings and the shell are unaffected. |
| Size | The frame reports its size on `resized`, and the host clamps it to the slot's bounds. |

**Same-page evaluation stays first-party only.** The `blob:` import of [ERP-BROWSER.md](ERP-BROWSER.md) §8 shares the page's Effect instance, which contains `effect/ui`, and its origin. It is for first-party UI plugins the deployment approved. A partner bundle is never imported that way, whatever its signature.

### 3.8 Lazy UI plugins

A UI plugin registered with `Plugin.lazy({ manifest, load, digest })` ([behaviour 27](../references/core/behaviors/27-manifest-and-lazy-activation.md), BEH-BR-244) is `dormant` and has run none of its code. Its manifest lists its UI contributions as data, for example `contributions: [{ registry: "@bridger/ui/Routes", id: "/reports" }]`.

- `RouterOutlet` lists `DeclaredContributions` (a query over `host.declaredContributions("@bridger/ui/Routes")`, BEH-BR-250) for a location that no loaded route matches. A declared path with status `dormant`, `waking` or `idling` renders `loading`. For `dormant`, a `WakeForRoute` Command calls `host.wake({ _tag: "OnContribution", registry, id: path })` (BEH-BR-245). For `idling`, it waits for `dormant` on `Host.changes` and then wakes the plugin the same way. When the woken plugin contributes the route, the outlet renders it. Status `load-failed` or `refused` (BEH-BR-267) renders `unavailable` and wakes nothing.
- `Slot` renders a placeholder for each declared entry whose status is `dormant`, `waking` or `idling`. It wakes the plugin only with `wake: "on-mount"`. By default it shows nothing for declared entries, so a page does not load every plugin that might contribute to it.
- Menus show loaded entries only.
- A wake is a mutating call, recorded with the caller's principal as `onBehalfOf` (BEH-BR-253). A trigger applies only to a `dormant` plugin, so a repeated wake triggers nothing.
- An idle lazy plugin returns to `dormant` through a normal drain (BEH-BR-252). Its boundaries close as for any stop (§5.2).

A contributed component may itself be a `Component.lazy`. Its chunk loads on first render, separately from the plugin's `load`.

## 4. Worked example

### 4.1 Shell

```ts
const ShellLayout = Html.component({ name: "ShellLayout", props: ContributedProps(Schema.Struct({})), model: Schema.Struct({}), message: ShellMessage,
  events: Closing.events, reads: { i18n: I18nProvider } })
  .make({
    init: () => ({}),
    update: { RequestedClose: Closing.closed },        // no closing work: emit Closed at once
    subscriptions: ({ props }) => [Closing.subscription(props.closing, ShellMessage.RequestedClose())],
    view: (h) => ThemeVariables(h).attr("lang", h.reads.i18n.locale).attr("dir", h.reads.i18n.direction).children(
      h.header(Slot(h, { of: ShellHeader, props: {} })),
      h.nav(MenuView(h, { props: { of: MainMenu } })),
      h.main(RouterOutlet(h, { props: { unavailable: "ModuleUnavailable" } }))
    )
  })

export const shell = Plugin.fromLayer({
  id: "app/shell",
  requires: [Ui] as const,
  provides: [] as const,
  build: Ui.contribute(function* (ui) {
    yield* ui.theme({ id: "app/shell.theme", tokens: { "color.surface": "#ffffff", "color.text": "#1a1a1a" },
                      dark: { "color.surface": "#121212", "color.text": "#eeeeee" } })
    yield* ui.slot(AppRoot, "app/shell", ShellLayout)
  })
})
```

`ContributedProps(P)` adds the `closing: Schema.Boolean` prop of §5 to a slot's props. `Closing.events` is `UiSchema.TaggedEnum({ Closed: {} })`. A prop change dispatches no message in Effect UI, so `Closing.subscription(closing, message)` is a Subscription keyed on the prop that sends `message` once when `closing` turns true, and `Closing.closed` is the handler of a component with no closing work: it emits `Closed`. Each component's message union includes its own `RequestedClose`.

### 4.2 A business plugin with its own extension point

```ts
export const OrderActionsProps = Schema.Struct({ order: Order })
export const OrderActions = Slot.many("sales/order.actions", OrderActionsProps)

class GetOrder extends Query.Service<GetOrder>()("sales/GetOrder", { args: { id: Schema.String, provider: Schema.String }, success: Order }) {
  static readonly layer = this.toLayer(Effect.map(BridgerEffectUi.client, (bridger) => ({ id }) => bridger.use(Sales, (s) => s.get(id)).pipe(Effect.orDie)))
}

const OrderPage = Html.component({
  name: "OrderPage", props: ContributedProps(Schema.Struct({ id: Schema.String })), model: Schema.Struct({}), message: OrderPageMessage,
  events: Closing.events, reads: { i18n: I18nProvider },
  queries: {
    host: { query: HostSnapshots, args: () => ({}) },
    order: { query: GetOrder, args: ({ props, queries }) => ({ id: props.id, provider: providerOf(queries.host, Sales.key) }) }
  }
}).make({
  init: () => ({}),
  update: { RequestedClose: Closing.closed },
  subscriptions: ({ props }) => [Closing.subscription(props.closing, OrderPageMessage.RequestedClose())],
  view: (h) => AsyncResult.match(h.queries.order, {
    onInitial: () => h.p("…"),
    onFailure: () => h.p.attr("role", "alert").children(Message(h, "sales/order.unavailable")),
    onSuccess: ({ value: order }) => h.article(
      h.h1(Message(h, "sales/order.title", { n: order.id })),
      OrderForm(h, { props: { order } }),
      Slot(h, { of: OrderActions, props: { order } })
    )
  })
}).pipe(Component.provide(GetOrder.layer))

export const sales = Plugin.fromLayer({
  id: "sales",
  requires: [Ui, Api] as const,
  provides: [Sales] as const,
  build: Layer.merge(SalesLive, Ui.contribute(function* (ui) {
    yield* ui.messages({ id: "sales/en", locale: "en", messages: { "sales/orders": "Orders", "sales/order.title": "Order {n}" } })
    yield* ui.messages({ id: "sales/ar", locale: "ar", direction: "rtl", messages: { "sales/orders": "الطلبات" } })
    yield* ui.route({ path: "/sales/orders", component: OrderList, title: "sales/orders" })
    yield* ui.route({ path: "/sales/orders/:id", component: Component.lazy("OrderPage", () => import("./OrderPage.ts").then((m) => m.OrderPage)) })
    yield* ui.menu(MainMenu, { id: "sales", label: "sales/orders", to: "/sales/orders", icon: "cart" })
    yield* ui.command({ id: "sales/new-order", title: "New order", key: "mod+shift+o", run: NewOrder })
  }, { holds: [Sales] }))
})
```

With locale `ar-MA` and `fallbackLocales: ["en"]`, the chain is `ar-MA`, `ar`, `en`. "sales/orders" renders in Arabic, "sales/order.title" falls back to English, and `direction` is `rtl`, declared by the `ar` catalog.

### 4.3 A plugin extending another plugin's UI

```ts
export const invoicing = Plugin.fromLayer({
  id: "invoicing",
  requires: [Ui, Sales] as const,
  optional: [Pdf] as const,
  provides: [] as const,
  build: Ui.contribute(function* (ui) {
    yield* ui.slot(OrderActions, "invoicing/create", CreateInvoiceButton)
    // Present only while a PDF provider is available (whenAvailable, behaviour 15).
    const { whenAvailable } = yield* Plugin.Runtime, pdf = yield* Plugin.Optional(Pdf)
    yield* whenAvailable({ pdf }, () => ui.slot(OrderActions, "invoicing/pdf", DownloadPdf, { holds: [Pdf] }))
  })
})
```

### 4.4 Overriding the shell and the theme

```ts
export const kioskShell = Plugin.fromLayer({
  id: "kiosk/shell",
  requires: [Ui] as const,
  provides: [] as const,
  build: Ui.contribute(function* (ui) {
    yield* ui.slot(AppRoot, "kiosk/shell", KioskLayout, { priority: 10 })
    yield* ui.theme({ id: "kiosk/shell.theme", tokens: { "color.surface": "#000000" } }, { priority: 10 })
  })
})
```

A feature made of several plugins installs as one unit with `Plugin.group` ([behaviour 14](../references/core/behaviors/14-children-and-groups.md)).

## 5. Mounting and teardown

### 5.1 `PluginBoundary`

A `PluginBoundary` has two parts. The **renderer** (`AppRoot`, `Slot`, `RouterOutlet`, `MenuView`, `SandboxedSlot`) decides when an entry mounts, when it is asked to close and when it unmounts. The **hold** is a Layer that `Ui.slot` (and the other `Ui` methods) provide to every contributed component, built per instance from its props (`Component.provide((props) => BoundaryHold.layer(...))`), so its scope is the component's mounted life. The renderer keys each child by `registry/id`, so one entry is one instance. Every contributed component takes a `closing: boolean` prop and declares a `Closed` event.

1. **The renderer mounts an entry only when the owner is `active`.** An entry whose `owner` is not `active` in `HostSnapshots` (for example `starting`, because contributions made in `build` are in the view before activation completes) renders a `loading` placeholder until the owner is `active`. An entry without `owner` renders at once. This avoids the `ServiceUnavailable` that BEH-BR-081 returns for a lease on a provider that is not `active`. An entry whose owner is `stopping` is not in the view.
2. **The hold Layer holds the owner and the entry.** Its scope forks one **hold fiber**, which takes two holds:
   - an **owner lease**, `lease(keys)` of the owner's realm (`host.realms.get(owner.realm)`) (BEH-BR-083). `keys` are the keys of `holds` that the owner itself provides (default: all of the owner's `provides`, or none when the entry has no `owner`). The lease keeps the owner's services open while the component closes (BEH-BR-081, BEH-BR-085). If it fails with `ServiceUnavailable`, the build fails and the component's `onFailure` shows the fallback (§9, item 13);
   - a **registry hold**, `registry.use(id, () => Effect.never)` on the entry (BEH-BR-166), so the entry's own removal waits for the component. It holds the owner too, as any use of an entry does (BEH-BR-165).
   The same Layer provides `BoundaryCalls` and owns the call set (§3.4).
3. **The renderer starts closing on the first of two signals.** The signals are: the entry leaves the registry view, or `HostSnapshots` shows the owner no longer `active` (for example `stopping`). The renderer passes `closing: true`. If the owner becomes `active` again before the release (an `abort`, core BEH-BR-074), it passes `closing: false`. Both come at once when the owner begins to stop: the entry is out of the view as soon as its plugin stops, and back in it when that is undone (BEH-BR-167). The registry signal comes alone when a narrower scope closes while the owner stays active. **A renderer keeps every entry it mounted in its Model until that entry's component emits `Closed`**, because a hidden entry is already gone from the registry view while its component closes.
4. **The component closes itself.** In Effect UI a prop change dispatches no message, so `closing` reaches `update` through a Subscription keyed on it: `subscriptions: ({ props }) => [Closing.subscription(props.closing, Message.RequestedClose())]` sends one `RequestedClose` when `closing` turns true. On it, the component runs its closing work as Commands through `BoundaryCalls`, for example saving a draft to its owner's service, and emits `Closed` when the work is done. A component with nothing to do emits `Closed` from that `update` (`Closing.closed`). This handshake replaces React's cleanup ordering and FoldKit's `Shutdown`/`Closed` Ports.
5. **The holds are released after `Closed` and the call set.** On `Closed` the renderer drops the entry from its Model and stops rendering the component. Effect UI interrupts the component's Command runs on unmount, but a call made through `BoundaryCalls` is a fiber of the call set, not of the Command run, so it keeps running. Unmount closes the hold Layer. Its finalizer stops accepting calls into the set, awaits the set, bounded by the drain limit (§5.3), and only then interrupts the hold fiber. That releases the owner lease and the registry hold together. A component may therefore emit `Closed` before its closing call returns. A call still running at the drain limit is interrupted with the forced revocation, as any lease holder is (BEH-BR-086).
6. **Failures stay local.** A component that fails shows its per-contribution fallback through `onFailure` and `fallback`, and is reported as a diagnostic for the owning plugin. It never unmounts siblings or the shell. A failed component is treated as `Closed`.

**Prototype.** `prototypes/host-core/src/effect-ui-boundary.ts` implements the hold Layer, `BoundaryCalls` and `closing`, and `test/effect-ui-boundary.test.ts` runs them on a real host under a test renderer on Effect UI's `TestHost`: a closing call that succeeds while its owner is `stopping`, a call that outlives its component, a plugin that provides no key, a component that never emits `Closed` (with and without the prototype's `force`), shutdown, and a Command whose call holds a lease. Mutations that drop the `closing` Subscription, drop a leaving entry from the renderer, bypass the owner lease, release before the call set settles or run the call in the Command's fiber each fail a test. Not prototyped: the `Slot`/`RouterOutlet` API itself, failure isolation, `abort` back to `active`, and contract or owner resolution from `RegistryView` (the test registry carries the owner in its value).

**Why both holds.** Core says a renderer that mounts contributed UI holds the owning plugin with a scoped lease (BEH-BR-166). That lease is what matters during removal: `remove` and `replace` drain it before the activation scope starts to close, and a forced revocation is a `lease-revoked` host event and an audited system transition (BEH-BR-086). The lease is not enough in two cases, and the registry hold covers both: (a) a plugin that provides no key (a shell, a pure UI plugin) has nothing to lease; (b) a contribution withdrawn while its owner stays `active`, such as a `whenAvailable` scope closing, involves no host drain, only the registry's.

**Why a handshake.** In React the boundary had to defer its release to a microtask after the cleanup pass, because cleanups run parent first. In Effect UI a component has no cleanup callback that can start work after it unmounts: unmount interrupts its Commands. The only correct place to start closing work is therefore before unmount, and the only signal that it has started is one the component sends. Props carry the request, a keyed Subscription turns it into a message, and events carry the answer, as Effect UI prescribes for a parent and child.

**Shutdown.** When the application's Layer closes, the mounted UI is released before the host it was built on (Layers close in reverse order), so the hold Layers release without delaying the host's drain. No `closing` is sent then: unmount interrupts the components' Commands, so closing work does not run at shutdown. An application that must save drafts on exit does it before it closes the Layer.

### 5.2 Removal sequence

```mermaid
sequenceDiagram
    participant App as Application
    participant Host as Bridger host
    participant Reg as Registry
    participant B as Renderer and hold Layer
    participant C as Contributed component
    App->>Host: remove("invoicing", { drain, onDrainTimeout })
    Host-->>B: HostSnapshots: invoicing stopping (new leases refused)
    Reg-->>B: changes: the entries are out of the view
    B->>C: closing = true (keyed Subscription sends RequestedClose)
    C->>C: closing Commands through BoundaryCalls (call set, owner lease)
    C-->>B: Closed
    B->>C: drops the entry, stops rendering it (unmount, its Command runs interrupted)
    B->>B: hold Layer finalizer: stop accepting calls, await the call set (bounded by the drain limit)
    B->>Host: hold fiber interrupted: owner lease released
    B->>Reg: registry hold released
    Host->>Host: lease drain complete, activation scope closes
    Host->>Reg: scope close withdraws entries (out of the view already; nothing held)
    Note over Host,B: at the drain limit: DrainTimeout, invoicing is active again and closing turns false.<br/>With onDrainTimeout "revoke": hold fiber interrupted (lease-revoked);<br/>the component stays mounted (§9, item 12).
```

The order is always the same: new leases refused, `closing`, the closing calls settled, `Closed`, the component unmounted, the holds released, the plugin scope closed, the entries withdrawn. The component's closing work therefore runs while the plugin's services are still available. Dependents close first (BEH-BR-043): removing `sales` hides the entries of both at once, waits until neither is held, and closes Invoicing before Sales. When a narrower scope closes while the owner stays active, the sequence starts at the registry: hide, `changes`, `closing`, `Closed`, registry hold released, removal complete.

### 5.3 Drain limits

| Hold | Bounded by | Default | At expiry |
| --- | --- | --- | --- |
| Owner lease | the `drain` option of `remove`, `replace`, `restart`, `disable` (BEH-BR-085) | `BridgerOptions.drainTimeout`, **30 s** | By default the call fails with `DrainTimeout`, and the plugin is `active` again (core BEH-BR-074). With `onDrainTimeout: "park"` it stays `stopping` until the stop is resumed or aborted. With "revoke" the hold fiber is interrupted, a `lease-revoked` event is emitted and, with a sink wired, audited (BEH-BR-086). |
| Registry hold | the same limit when the owner stops, as the hold is on the owner too; the `Ui` registries' `drainTimeout` when a narrower scope closes while the owner stays active (BEH-BR-167) | **30 s** | As the owner lease in the first case. In the second the hold is always revoked (`LeaseRevoked`). The registry publishes `HoldRevoked`, and the adapter reports it as a `ForcedTeardown` diagnostic (§7, row 5). |

An application gets 30 s for both unless it says otherwise. The ERP widgets' 5 s ([ERP-BROWSER.md](ERP-BROWSER.md) §9 item 4) is a setting of `@bridger/erp-ui`, not a default. Set it with `BridgerUi.layer({ host: { drainTimeout: "5 seconds" }, ui: { drainTimeout: "5 seconds" } })`, or per call with `remove(id, { drain, onDrainTimeout })`. `"forever"` is accepted only when written explicitly (BEH-BR-167, INV-BR-017). A component that never emits `Closed` is the usual way to reach a limit. When its holds are revoked there, nothing tells the renderer, so the component stays mounted over a plugin that has gone (§9, item 12).

### 5.4 Runtime behaviour

| Operation | Effect on the mounted UI |
| --- | --- |
| `install(invoicing)` | "Create invoice" appears on every mounted order page. |
| `remove("invoicing")` | The button closes (§5.2). Sales is unaffected. |
| `remove("sales")` | Invoicing becomes `waiting`. Sales' routes, menu item, command and catalogs disappear. An open `/sales/...` location renders `unavailable`, and its messages fall back along the chain or show their ids. |
| `replace(salesV2)` | Old entries are withdrawn and new ones contributed (replace is stop-then-start, [ADR 004](../references/core/decisions/004-replace-is-stop-then-start.md)). The location is kept, and `GetOrder` refetches because its `provider` arg changed. |
| `install(kioskShell)` | `AppRoot` switches to `KioskLayout`, and the kiosk theme wins. Removing it restores the default shell and theme. |
| `Pdf` provider leaves | Only `invoicing/pdf` is withdrawn, on the registry hold path. Invoicing stays `active`. |
| Navigation to a lazy plugin's declared route | `loading`, then `wake`, then the route renders (§3.8). |
| A partner frame stops answering | Its `SandboxedSlot` shows `fallback`, and the proxy plugin stays installed (§3.7). |

### 5.5 Keep-alive and re-keying

Never write a `PluginBoundary`, or a contributed component, inside `h.keepAlive`. A kept child keeps its Commands and Subscriptions running while it is out of the view, so it would hold work against an owner that is stopping, and its props would be stale (no `closing`). A view that hides a contribution temporarily should stop rendering it and let the boundary close. A change of the boundary's key, for example after the registry re-contributes an entry under a new revision, mounts a fresh boundary with fresh holds. The old one closes as in §5.2. Effect UI has no double mount in development, so no hold is taken twice.

## 6. Rules

- **Contributions are components and data.** A plugin never mutates another plugin's contributions or view. It can only add entries to an extension point it can resolve.
- **Extension point tokens are code-level contracts.** A plugin that defines a token exports it from a stable module, and consumers import the token, not the plugin. Changing a token's props Schema is a breaking change for that plugin's contributors.
- **Visible UI is not authorization.** Hiding a menu or route does not protect an operation, because the server enforces access ([ERP-ACCESS.md](ERP-ACCESS.md) §8). An `AccessPolicy` that refuses a contribution decides which plugin may extend which point, not what a user may do.
- **Dynamic code**: first-party entries have no import-time side effects, are loaded only through the application's trusted loader, and share the page's single Effect instance, which contains `effect/ui`. **Partner code is never loaded into the page.** It runs in a sandboxed iframe through `SandboxedSlot` (§3.7).
- **No live services in props or the Model.** Contributed components receive Schema-encodable props and reach services through queries and Commands under leases.
- **No isolation claim.** Realms are resolution namespaces, not boundaries. Nothing Bridger does confines in-page code. A partner frame is confined only by the browser's sandbox and the flags the application set.

## 7. What the core must provide

| # | Need | Status |
| --- | --- | --- |
| 1 | `ContributionRegistry` with `changes`, `use` holds, hide-then-drain removal; contract registries | Specified ([behaviour 19](../references/core/behaviors/19-contribution-registry.md), BEH-BR-161–168; contracts BEH-BR-233). Prototyped in `prototypes/host-core/src/registry.ts`, without contracts. |
| 2 | Owning plugin on each `RegistryView` entry | Closed in core 19 (G67, CCR-BR-027): `owner { pluginId, realm }`, diagnostic only (BEH-BR-163, BEH-BR-165). Specified, not prototyped. |
| 3 | `Host.changes` for `HostSnapshots`, provider changes for refetching queries, and the boundary's closing signal | Specified (04, BEH-BR-030). Prototyped: `changes` in `prototypes/host-core/src/host.ts`, and `HostSnapshots` in `src/effect-ui.ts`. |
| 4 | `whenAvailable` for conditional contributions | Specified ([behaviour 15](../references/core/behaviors/15-optional-and-reactive.md)) and prototyped. |
| 5 | A forced-teardown diagnostic when a hold is revoked | Owner leases: `lease-revoked` (13, BEH-BR-086). Registry holds: `HoldRevoked` on `Registry.revocations` (BEH-BR-167; G68, CCR-BR-027). The adapter reports `ForcedTeardown` from it. Specified, not prototyped. |
| 6 | Scoped `Host.lease` on keys, revoked by interrupting the acquiring fiber | Specified (09, BEH-BR-083, BEH-BR-086). The boundary's hold fiber is that acquiring fiber. |
| 7 | The owner's principal at contribution time | Specified: `CurrentPlugin.get` ([behaviour 28](../references/core/behaviors/28-plugin-principal-and-mandatory-policy.md), BEH-BR-257). |
| 8 | Declared contributions and `wake` for lazy UI plugins | Specified: `Host.declaredContributions`, `Host.wake` ([behaviour 27](../references/core/behaviors/27-manifest-and-lazy-activation.md), BEH-BR-245, BEH-BR-250). |
| 9 | Theme and message registries | No new core need: plain registries (19) and an adapter-side winner. |
| 10 | A postMessage transport and a proxy plugin for partner frames | Not core: `@bridger/remote` (`Remote.define`, `Transport.postMessage`, BEH-RM-070). |

## 8. Testing

`@bridger/effect-ui/testing` provides the host Layer over a testing host ([behaviour 21](../references/core/behaviors/21-testing-host.md)) beneath Effect UI's `TestHost.layer()`, so each Play step settles the host's fibers as well as the tree. The step results expose `install`, `remove`, `replace`, `wake` and `awaitIdle`. A **Story** of a contributed component checks its closing logic: `closing` leads to its closing Commands and then `Closed`. `Story.explore` searches the orders of `closing`, Command results and `abort`. A **Play** checks the boundary with the real host. Acceptance scenarios:

- Installing and removing a plugin adds and removes its slot entries, routes, menu items, catalogs and theme without remounting siblings or the shell.
- A component whose closing work calls its plugin's service succeeds during removal: the call runs through `BoundaryCalls` on the owner lease. A call made after the release begins fails with `ServiceUnavailable`.
- An entry contributed while its owner is `starting` renders only after the owner is `active`. A lease that fails with `ServiceUnavailable` shows the fallback and is retried on the next `active`.
- A UI-only plugin's entry is held by the registry hold alone, and its removal completes once the boundary releases.
- A `whenAvailable` contribution withdrawn while its owner stays active closes before the registry removal completes.
- A component that never emits `Closed`: `remove` fails with `DrainTimeout`, and the owner is `active` again with its entries back in the view. With `onDrainTimeout: "revoke"` the holds are revoked at the drain limit with a `lease-revoked` event. When a narrower scope closes, a registry hold is revoked at the registry's limit, with one `HoldRevoked` and a `ForcedTeardown` diagnostic.
- A component that fails shows its fallback, and its siblings stay mounted.
- A higher-priority `AppRoot` or `Theme` overrides the default, and removing it restores the default. A token the winner omits falls back to the next entry.
- `Message` follows the chain `ar-MA`, `ar`, then the fallback locales. A missing id renders the id and one `message-missing` diagnostic, and `direction` follows the catalog metadata.
- A declared route of a dormant plugin renders `loading`, wakes the plugin once and renders the route after activation.
- A `SandboxedSlot` frame has no `allow-same-origin`. The port is transferred once, to that frame's window only, and a reply from another `source` or without the nonce is ignored. Removing the proxy plugin removes the frame, and a silent frame shows `fallback`.
- A key change of a boundary mounts a fresh hold and closes the old one, and no hold leaks.

These are design acceptance scenarios. The adapter seam is tested in `prototypes/host-core/test/effect-ui.test.ts`, and the boundary scenarios on the owner lease, the call set, the registry hold, the drain limit and shutdown run in `test/effect-ui-boundary.test.ts` (§5.1, "Prototype"). The others have not run.

## 9. Decisions and open items

| # | Item | Decision |
| --- | --- | --- |
| 1 | Mechanism | **Extension points over `ContributionRegistry`.** There is no separate component registry. |
| 2 | Single-winner slots | **Resolved in the adapter** by registry order. The core stays winner-agnostic, and `Theme` uses the same rule. |
| 3 | Route conflicts | **Fail with `DuplicateContribution`.** Overrides go through `replace` or an owner-provided `Slot.single`. |
| 4 | Mount hold | **`Host.lease` on the owner's keys plus a registry hold, in one hold fiber owned by the boundary's local Layer, released after `Closed` and the call set** (§5.1). The React design released on a microtask after the cleanup pass, and FoldKit used `Shutdown`/`Closed` over Ports. Effect UI uses the `closing` prop, a Subscription keyed on it and the `Closed` event, prototyped (§5.1). **Open:** a lease does not report which plugin provides each key, so when a realm interception (behaviour 17) makes another plugin the provider of a key the owner declares, the owner lease holds that provider instead. |
| 5 | Framework | **Effect UI only** ([ADR-KT-006](../references/kit/decisions/006-ui-adapters-target-effect-ui.md)). React and FoldKit parity is no longer a goal. |
| 6 | Theme and i18n | `Messages` (many catalogs per locale, per-message priority, BCP 47 truncation then `fallbackLocales`, direction metadata) and `Theme` (single winner, per-token fallback, CSS custom properties), §3.5–3.6. Both are read through owners with `shares`. **6b open:** catalogs loaded on demand per locale. |
| 7 | Server rendering | **Out of scope.** Effect UI supports it, but a host per request and the hydration of `HostSnapshots` are not specified. |
| 8 | Default drain limit | **30 s for both holds.** `@bridger/erp-ui` sets 5 s (§5.3). |
| 9 | Partner UI | **Sandboxed iframe behind a proxy plugin**, through `SandboxedSlot` with an `OpenPartnerFrame` mount (§3.7). Same-page `blob:` evaluation is for first-party UI plugins only, and isolation is the browser's. **Open:** one frame per mounted instance (chosen), or one shared frame per proxy. |
| 10 | Lazy UI plugins | **Routes and opt-in slot placeholders from `declaredContributions`, woken by `OnContribution`** (§3.8). Menus show loaded entries only. |
| 11 | Router | **Open:** a catch-all `Route` with registry matching (§3.3) has to be checked against Effect UI's `Router` (history restore, `Router.props`) before implementation. |
| 12 | Forced teardown in the view | **Open.** When the drain limit revokes a hold, nothing tells the renderer, and a component that never emitted `Closed` stays mounted over a plugin that has gone (prototype: `test/effect-ui-boundary.test.ts`). The renderer could read `HoldRevoked` and `lease-revoked` and drop the entry. |
| 13 | A hold that fails to build | **Open.** The prototype turns a failed hold into a defect, because its renderer mounts only entries of `active` owners. A real renderer needs the `onFailure` message and a retry when the owner is `active` again. |
| 14 | A leaving entry's component | **Open.** A renderer keeps a leaving entry in its Model until `Closed`, but a component is not Schema data, so it cannot be kept in a Model as it is. The prototype keeps a data `kind` and maps it to a component. A real `Slot` needs a component table per extension point, or a renderer-side cache outside the Model. |
| 15 | Native | **Open.** This document covers the browser. On native, a contribution has to name the platform of its view, and the `blob:` import and the partner iframe (§3.7) have no counterpart; until that is decided a native app bundles its UI plugins ([ADR-KT-006](../references/kit/decisions/006-ui-adapters-target-effect-ui.md)). |

Change log: 2026-12-29: §5 follows core's stop in two phases: undone by default at the drain limit, entries out of the view as soon as the owner stops, a registry hold holds the owner (core CCR-BR-109, CCR-BR-110, CCR-BR-116). 2026-12-28: open item for native; Effect UI is part of the `effect` package (CCR-KT-015). 2026-12-01, §5 revised after the boundary prototype: a Subscription keyed on `closing`, the hold as a per-instance Layer, the renderer keeping leaving entries, calls that outlive the component, shutdown, items 12–14. 2026-12-01, created from `REACT-UI-PLUGINS.md` and the widget contract of `FOLDKIT-API.md`, which it replaces (ADR-KT-006). Components replace React components and FoldKit widgets. The registries and host state are stream queries, and the closing handshake (`closing` prop, `Closed` event) replaces React's deferred release and FoldKit's Ports. The holds, drain limits, partner frames, lazy plugins, i18n and theme rules are unchanged, apart from the registry names (`@bridger/react/…` becomes `@bridger/ui/…`).
