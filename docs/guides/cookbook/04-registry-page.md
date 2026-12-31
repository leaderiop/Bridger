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
service. A plugin can make one too, and provide it. An entry goes with the plugin that added it. The lowest `priority` comes
first, then the order of the ids. Two entries with one id are refused with
`DuplicateContribution`. `host.inspect` lists the ids that a plugin has added,
never the values.

- **To stand next to an entry that you know,** say so instead of guessing at a
  number: `{ after: ["billing/settings"] }` or `{ before: [...] }`. The entry moves there whatever
  its priority, and the others stay where they are. One that is not there counts for nothing; a circle is named in the log.
- **To rename, move or hide an entry of a plugin that you did not write,** give the host
  an arrangement. The application decides, and the plugin stays as it is, also when
  another plugin has made the registry:
  `Bridger.make({ arrange: [ContributionRegistry.arrangement<Page>("pages", (entry) => entry.id === "billing/settings" ? Option.none() : Option.some(entry))] })`.
- **When the plugins are packages of their own,** give `make` a `schema` of the
  entries. An entry that does not fit is then refused where it is added, and
  the error says why. What an arrangement makes of an entry has to fit as well.
- **When an entry does not appear,** look at `host.inspect`: `contributions` of the plugin that adds
  it, and `registries` of the one that made the list. A plugin that has declared entries in its
  manifest and not added them is named in the log after 30 seconds. So are an arrangement and a sleeping plugin
  that name a registry which nobody has made.
- **To show the pages of [lazy plugins](../lazy-plugins.md) before they are loaded,**
  read `ContributionRegistry.listing(pages, Target)` in place of `pages.changes`.
  Each manifest says in `contributions` what stands there: `{ registry: "pages",
  id: "billing/settings", priority: 10, target: { title: "Billing" } }`. `Target` is
  the schema of that `target`. When somebody opens the page, `ContributionRegistry.open(pages, id, (page) => …)`
  starts its plugin, waits for it, and runs with the entry. `before` and `after` can stand in the manifest too, and `declared` of an
  arrangement moves or hides what sleeps: `arrangement("pages", arrange, { declared: … })`.
- **When two bundles have their own copy of the key,** give `Pages` a version with
  `Contract.local`: the host then finds a mismatch when it installs the plugin.

More: [one list for several tenants](../hosting-guide.md#one-list-for-several-tenants),
[core 19](../../../references/core/behaviors/19-contribution-registry.md).
