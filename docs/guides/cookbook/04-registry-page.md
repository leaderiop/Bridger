# Contribute a page to a registry

Use this when: another module has a place for entries, such as routes, settings pages or a menu, and you add one.

```ts product
// pages.ts
import { Bridger, ContributionRegistry, Plugin } from "@bridger/core"
import { Console, Effect, Layer, References, Schema } from "effect"

// The owner of the list exports this: a key, with a version and what an entry is
const Pages = ContributionRegistry.point("example/pages@1", {
  version: "1.0.0",
  entry: Schema.Struct({ title: Schema.String, path: Schema.String })
})

const settings = Plugin.define({ id: "billing/settings", requires: [Pages] }, () => Effect.gen(function* () {
  const pages = yield* Pages
  yield* pages.add("billing/settings", { title: "Billing", path: "/settings/billing" }, { priority: 10 })
}))

await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make({ base: Bridger.base({ provides: [Pages], build: Layer.effect(Pages, Pages.make()) }) })
  const show = host.use(Pages, (pages) => Effect.flatMap(pages.view, ({ entries }) => Console.log(entries.map(({ value }) => value.title).join() || "no pages")))
  yield* host.install(settings)
  yield* host.requireActive(["billing/settings"])
  yield* show
  yield* host.plugin("billing/settings").remove()
  yield* show
})).pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

```text output of pages.ts
Billing
no pages
```

`Pages` is an **extension point**: one key for whoever makes the list, whoever adds to
it and whoever reads it. Here the application makes it with `Pages.make()` and gives it to all plugins as a base
service. A plugin can do that too, with `provides: { pages: Pages }`. But then to replace that plugin stops all
that add to the list, as it stops whoever requires it, and they start again after it. So let the application make the list, or a small plugin that does nothing else. An entry goes with the plugin that added it. The lowest `priority` comes
first, then the order of the ids. Two entries with one id are refused with
`DuplicateContribution`. `inspect` of its handle lists the ids that a plugin has added,
never the values.

- **To stand next to an entry that you know,** say so instead of guessing at a
  number: `{ after: ["billing/settings"] }` or `{ before: [...] }`. The entry moves there whatever
  its priority, and the others stay where they are. One that is not there counts for nothing; a circle is named in the log.
- **To rename, move or hide an entry of a plugin that you did not write,** give the host
  an arrangement. The application decides, and the plugin stays as it is, also when
  another plugin has made the registry:
  `Bridger.make({ arrange: [Pages.arrangement((entry) => entry.id === "billing/settings" ? Option.none() : Option.some(entry))] })`.
- **To give one tenant another list,** arrange it for its realm:
  `host.realms.open("acme", { isolate: [], arrange: [Pages.arrangement(…)] })`. That comes after the arrangement of the host, and is asked when somebody looks.
- **To change an entry of your own,** such as a badge that counts, use
  `pages.update(id, value)`. Nobody sees the entry gone in between.
- **An entry that does not fit** is refused where it is added, and
  the error says why. What an arrangement makes of an entry has to fit as well. For a part of an entry
  that is a function or a component, write `Schema.declare`.
- **When the plugins are packages of their own,** each brings a copy of `Pages`, perhaps of another version.
  The host compares them at `install` and `replace`, before anything stops. Everything of one
  major version fits: add only optional fields to `entry`, and for any other change make `example/pages@2`.
  An owner that no longer takes what was built for an earlier one says so with `accepts: "^1.4"`.
- **When an entry does not appear,** look at `host.plugin(id).inspect`: `contributions` of the plugin that adds
  it, and `registries` of the one that made the list. A plugin that has declared entries in its
  manifest and not added them is named in the log after 30 seconds. So are an arrangement and a sleeping plugin
  that name a registry which nobody has made.
- **To show the pages of [lazy plugins](../lazy-plugins.md) before they are loaded,**
  read `ContributionRegistry.listing(pages, Pages.target)` in place of `pages.changes`.
  Give the point a `target`, the schema of what stands there, and let each manifest say in `contributions`:
  `Pages.contribution({ id: "billing/settings", priority: 10, target: { title: "Billing" } })`. When somebody opens the page, `ContributionRegistry.open(pages, id, (page) => …)`
  starts its plugin, waits for it, and runs with the entry. `before` and `after` can stand in the manifest too, and `add` keeps the place that the manifest gives unless it says another. `declared` of an
  arrangement moves or hides what sleeps: `Pages.arrangement(arrange, { declared: … })`.
- **For a list inside one program** `ContributionRegistry.make<Page>({ name: "pages" })` makes one
  without a key, a version or a schema.

More: [one list for several tenants](../hosting-guide.md#one-list-for-several-tenants),
[core 19](../../../references/core/behaviors/19-contribution-registry.md).
