# Contribute a page to a registry

Use this when: another module has a place for entries, such as routes, settings pages or a menu, and you add one.

```ts product
// pages.ts
import { Bridger, ContributionRegistry, Plugin } from "@bridger/core"
import { Console, Context, Effect, Layer, References } from "effect"

interface Page { readonly title: string; readonly path: string }
class Pages extends Context.Service<Pages, ContributionRegistry.Registry<Page>>()("example/Pages") {}

const settings = Plugin.define({ id: "billing/settings", requires: [Pages] }, () => Effect.gen(function* () {
  const pages = yield* Pages
  yield* pages.add("billing/settings", { title: "Billing", path: "/settings/billing" }, { priority: 10 })
}))

await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const pages = yield* ContributionRegistry.make<Page>({ name: "pages" })
  const host = yield* Bridger.make({ base: Bridger.base({ provides: [Pages], build: Layer.succeed(Pages, pages) }) })
  const show = Effect.flatMap(pages.view, ({ entries }) => Console.log(entries.map(({ value }) => value.title).join() || "no pages"))
  yield* host.install(settings)
  yield* host.requireActive(["billing/settings"])
  yield* show
  yield* host.remove("billing/settings")
  yield* show
})).pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

```text output of pages.ts
Billing
no pages
```

The application makes the registry and gives it to all plugins as a base
service. An entry goes with the plugin that added it. The lowest `priority` comes
first, then the order of the ids. Two entries with one id are refused with
`DuplicateContribution`. `host.inspect` lists the ids that a plugin has added,
never the values.

More: [one list for several tenants](../plugin-author-guide.md#one-list-for-several-tenants),
[core 19](../../../references/core/behaviors/19-contribution-registry.md).
