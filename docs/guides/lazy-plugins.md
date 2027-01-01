# Lazy plugins

Status: **runs.** The blocks of this page are the files of one small program.
[`scripts/guides.test.ts`](../../scripts/guides.test.ts) compiles them against
`packages/core`, runs them, and compares what they print
with what this page says.

Read the [plugin author guide](./plugin-author-guide.md) first.

A **lazy plugin** is installed without its code. The host knows it by its
**manifest**, a description in data, and gets the code when something needs it.
Until then the plugin is `dormant`.

Use one when the code is big or slow to load and many runs never need it, such
as a report generator, or when an application lists many plugins and uses few.
For a small plugin that always runs it brings nothing but a manifest to keep up
to date.

## 1. Write the plugin as usual

```ts product
// services.ts
import { Event } from "@bridger/core"
import { Context, type Effect } from "effect"

export class Reports extends Context.Service<Reports, {
  readonly monthly: (month: string) => Effect.Effect<string>
}>()("example/Reports") {}

export const OrderPlaced = Event.emit<{ readonly id: string }>("example/order-placed")
```

```ts product
// reports.ts
import { Plugin } from "@bridger/core"
import { Console, Effect } from "effect"
import { Reports } from "./services.js"

export const reports = Plugin.define({
  id: "example/reports",
  provides: { reports: Reports },
  meta: { version: "1.0.0" }
}, Effect.fnUntraced(function* () {
  yield* Effect.acquireRelease(Console.log("reports: started"), () => Console.log("reports: stopped"))
  return {
    reports: { monthly: (month) => Effect.succeed(`report for ${month}`) }
  }
}))
```

```ts product
// receipts.ts
import { Bridger, Plugin } from "@bridger/core"
import { Console, Effect } from "effect"
import { OrderPlaced } from "./services.js"

export const receipts = Plugin.define({
  id: "example/receipts",
  requires: [Bridger.Events],
  meta: { version: "1.0.0" }
}, Effect.fnUntraced(function* () {
  const events = yield* Bridger.Events
  yield* events.on(OrderPlaced, ({ id }) => Console.log(`receipt for ${id}`))
}))
```

Only `meta.version` is new: the host compares it with the manifest.

## 2. Describe it in a manifest

```ts product
// lazy.ts
import { Plugin } from "@bridger/core"
import { Effect } from "effect"

export const lazyReports = Plugin.lazy({
  manifest: {
    manifestVersion: 1,
    id: "example/reports",
    version: "1.0.0",
    provides: [{ serviceId: "example/Reports" }],
    requires: []
  },
  load: Effect.tryPromise(async () => (await import("./reports.js")).reports),
  idle: "15 minutes"
})

export const lazyReceipts = Plugin.lazy({
  manifest: {
    manifestVersion: 1,
    id: "example/receipts",
    version: "1.0.0",
    provides: [],
    requires: [{ serviceId: "@bridger/core/Events" }],
    activation: [{ _tag: "OnEvent", eventId: "example/order-placed" }]
  },
  load: Effect.tryPromise(async () => (await import("./receipts.js")).receipts)
})
```

- **Import the code only inside `load`.** A normal `import` of `reports.ts`
  anywhere else in the application loads it at once. That is why the service
  keys are in a file of their own.
- **The manifest repeats the definition:** the same `id`, `version` and
  services. The host compares them when the code comes. The manifest may also be
  a JSON file that you import.
- **You need not write it by hand.** `Manifest.of(reports, { activation })`
  gives the manifest of a definition, with its contracts, as plain JSON. What only you know, such as
  `activation` and `contributions`, can also stand in the definition itself, under `declares`. Run it
  when you build the package and write the result to a file, or compare it with
  that file in a test. Do not call it where `load` is: it needs the code.
- **A `serviceId` is the `key` of the service,** the text in its class:
  `Reports.key`, or `Bridger.Events.key` for the events of the host. A wrong one
  in `requires` is no error: the plugin waits for a service that never comes.
- **`optional` and contracts belong in it, too.** A service with a contract
  also needs its `version` and `methods`, and its `range` where it is required. With `schemas`, which
  `Manifest.of` writes, one that does not fit is refused before it is loaded:
  [core 27](../../references/core/behaviors/27-manifest-and-lazy-activation.md).
- **A manifest is public.** Never put a configuration value into it.

## 3. Install it, and wake it

```ts product
// main.ts
import { Bridger } from "@bridger/core"
import { Console, Effect, References } from "effect"
import { lazyReceipts, lazyReports } from "./lazy.js"
import { OrderPlaced, Reports } from "./services.js"

const program = Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  const show = Effect.flatMap(host.snapshot, ({ plugins }) => Console.log(plugins.map(({ id, state }) => `${id} is ${state}`).join(", ")))
  const monthly = host.use(Reports, ({ monthly }) => monthly("May"))

  yield* host.install(lazyReports)
  yield* host.install(lazyReceipts)
  yield* show

  // A call does not wake it
  yield* Console.log(yield* monthly.pipe(Effect.catchTag("ServiceUnavailable", () => Effect.succeed("no reports yet"))))

  yield* host.wake({ _tag: "OnService", serviceId: Reports.key })
  yield* host.requireActive(["example/reports"])
  yield* Console.log(yield* monthly)

  // The event wakes receipts, which then gets this same event
  yield* host.use(Bridger.Events, (events) => events.emit(OrderPlaced, { id: "a-1" }))
  yield* host.requireActive(["example/receipts"])
  yield* host.plugin("example/receipts").remove() // waits for its listener to end
}))

// A host logs each step at the level "Info"
await Effect.runPromise(program.pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

It prints:

```text output of main.ts
example/reports is dormant, example/receipts is dormant
no reports yet
reports: started
report for May
receipt for a-1
reports: stopped
```

The last line comes from the end of the program, when the host closes.

## What wakes a plugin

| What happens | Wakes it? |
| ------------ | --------- |
| A plugin that is not dormant or disabled lists its service in `requires` | Yes, at once |
| An event of its `activation` is sent | Yes. With `emit` the sender goes on; with `check`, `ask`, `parallel` and `waterfall` it waits, and the plugin is asked too, also when the manifest has the event only in `listens` |
| `host.wake` names its service, an event of its `activation` or `listens`, or one of its `contributions` | Yes |
| `host.use`, `host.useAll` or `host.lease` asks for its service | No: `ServiceUnavailable` |
| A plugin lists its service in `optional` | No |
| `restart` or `retry` of its handle | No: nothing runs yet |

- **One normal plugin that requires it is enough to load it at the start.** A
  lazy plugin that requires it does so only once it is woken itself. A chain of
  lazy plugins loads as far as something needs it.
- **`host.wake` does not wait.** It returns the plugins that it woke. Wait with
  `requireActive`, as above, which fails with the reason when the plugin has
  failed.
- **`host.wake` looks in one realm.** That is "default" for the application, and
  the plugin's own for a plugin that requires `Bridger.Host`. For another tenant,
  use its handle: `acme.wake(trigger)`.
- **A helper wakes plugins with `HostLink`.** `yield* HostLink.reference` in code
  that a host runs gives an `Option` of the link to it, which has `wake`. It looks
  in the realm of the plugin that the code runs for.

### The event that woke it

For `emit`, the host keeps the one event that woke a plugin, and hands it to the plugin's
`on` listeners once the plugin is `active`. The sender does not wait for that.
From then on the plugin does not stop before those listeners have ended, which
is why `remove` above comes after the receipt.
There are limits:

- Events sent while the plugin starts are not kept. A plugin that must see
  every event should not be lazy.
- The event is dropped if the plugin fails, is not active within `holdTimeout`
  (60 seconds, unless you give another) or has no `on` listener for it. The
  host logs a warning and sends `held-event-dropped`.
- `around` and `observe` listeners do not get it.

## When nothing needs it any more

With `idle`, an active plugin that nothing has used for that time stops, runs
its finalizers and is `dormant` again. Calls, running listeners, children and
plugins that require it all count as use, and so does work that a method began with `start`, until it
ends. Work of `background` does not. Without `idle` it stays.

The next need gets the code with `load` again. JavaScript keeps a module that
was imported once, so `idle` gives back what the plugin acquired, such as
connections and caches, but not the memory of its code.

## Test the manifest

Nothing compares a manifest with its code before the plugin wakes. A test that
wakes it finds a manifest that is out of date:

```ts product
// lazy.test.ts
import { Bridger } from "@bridger/core"
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { TestClock } from "effect/testing"
import { lazyReports } from "./lazy.js"
import { Reports } from "./services.js"

it.effect("reports matches its manifest, and goes when it is idle", () => Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  const state = Effect.map(host.plugin("example/reports").inspect, ({ state }) => state)
  const { requireActive } = yield* host.install(lazyReports)
  expect(yield* state).toBe("dormant")

  yield* host.wake({ _tag: "OnService", serviceId: Reports.key })
  yield* requireActive() // fails when the code does not come, or is not what the manifest says

  yield* TestClock.adjust("15 minutes")
  yield* host.awaitIdle()
  expect(yield* state).toBe("dormant")
})))
```

## When it goes wrong

A plugin whose code does not come is `failed`, with the phase "load". One whose
code came and then failed has the phase "build" or "activation", like any other.

| `failure.message` | What to do |
| ----------------- | ---------- |
| `the load failed`, or `died` | Run `load` by itself to see why. The host does not repeat the error, which may hold a secret. |
| `the load took longer than … ms` | It shares `timeouts.build` of the host with the build. Give it more time, or load less. |
| `the loaded definition is not what its manifest says: version` | The last word names the field that differs. Correct the manifest, or the code. |

`host.plugin(id).retry()` runs `load` again. `host.wake` does not, as the plugin is no
longer dormant.

**Configuration is checked late.** The compiler compares `host.install(lazyReports, { config })` with
what `load` gives. The host cannot, because the schema is in the code: a value that is wrong all the same, as one
from a file, makes the plugin `failed` when it wakes.

**Say in the manifest what the code takes part in.** `listens` has to name the same events as the definition. A listener or an entry
that the manifest leaves out is passed over while the plugin sleeps: an entry has to be in `contributions`, and an event in `activation` or `listens`. An event that is
sent with `emit` wakes the plugin only from `activation`. The log names each entry and each event that the manifest leaves out when the plugin has started, but for those sent with `emit`.

**The host does not check where code comes from.** Loaded code runs with all the
rights of the process. If it is not your own, check it in `load` before you
evaluate it, and give `Plugin.lazy` its `digest`.

## When it adds to something

Say in `contributions` of the manifest what the plugin adds, to which registry and
under which id. Then a call that depends on it does not miss it: before an
extended service, a broker or `Proposals` asks what is in its registry, it starts the
sleeping plugins that declare something for it, and waits for them.

A manifest that lists such a point in `requires` or `optional` and does not say what it adds there is
refused when it is installed: the rule of a plugin that sleeps would be passed over, and nobody would know.
If the plugin only asks the point, as one that takes the decision does, name it in `asks`, as in
`asks: [CheckoutRules.key]`. For a registry with a name of your own the host cannot tell before the plugin has run once; then it warns.

An ordinary registry, such as a menu, does not start anybody; there,
[`ContributionRegistry.listing`](./cookbook/04-registry-page.md) shows what is declared.

## In a list

A lazy plugin goes into `reconcile` like any other: `{ plugin: lazyReports }`.
The list loads nothing. `reconcile` replaces the plugin when its `version` or
`digest` is another one, so change the version with the code. Two limits: a lazy plugin cannot
be the child of another plugin or a member of a `Plugin.group`.

## Where next

- All rules: [core 27](../../references/core/behaviors/27-manifest-and-lazy-activation.md)
- What the specification has and the packages do not yet: [planned](./planned.md)

Change log: 2026-12-29 — new. 2026-12-30 — the example waits for its plugin and not for a fixed time. A section on what a lazy plugin adds. 2027-01-01 — `listens` is enough to be woken by a sender that waits.
