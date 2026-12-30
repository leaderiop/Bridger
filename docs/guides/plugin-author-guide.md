# Plugin author guide

Status: **runs.** The blocks of this page are the files of one program, in the
order in which they appear. [`scripts/guides.test.ts`](../../scripts/guides.test.ts)
compiles them against `packages/core`, runs them, and
compares what they print. What the specification has and the packages do not
yet is on [its own page](./planned.md). Normative text:
[core behaviour 01](../../references/core/behaviors/01-plugin-definition.md) and
the [other core behaviours](../../references/core/README.md).

This guide is for first-party plugins: code you trust, running in the host's
process. Partner code does not belong here; see the
[partner SDK guide](./partner-sdk-guide.md).

## The services of the example

```ts product
// services.ts
import { Context, type Effect } from "effect"

export class Logger extends Context.Service<Logger, { readonly log: (message: string) => Effect.Effect<void> }>()("example/Logger") {}
export class Database extends Context.Service<Database, { readonly rows: Map<string, string> }>()("example/Database") {}
export class Reader extends Context.Service<Reader, { readonly read: (id: string) => Effect.Effect<string | undefined> }>()("example/Reader") {}
export class Writer extends Context.Service<Writer, { readonly write: (id: string, text: string) => Effect.Effect<void> }>()("example/Writer") {}
export class Mailer extends Context.Service<Mailer, { readonly send: (to: string) => Effect.Effect<string> }>()("example/Mailer") {}
```

## The shapes of a plugin

```ts product
// shapes.ts
import { Bridger, Event, Plugin } from "@bridger/core"
import { Console, Effect, Layer } from "effect"
import { Database, Logger, Reader, Writer } from "./services.js"

// 1. One service: provides gives it a name, and make returns it under that name
export const logger = Plugin.define({
  id: "example/logger",
  provides: { logger: Logger }
}, () => Effect.succeed({
  logger: { log: (message) => Console.log(`log: ${message}`) }
}))

// 2. Several services: the same, with several names
export const store = Plugin.define({
  id: "example/store",
  requires: [Database],
  provides: { reader: Reader, writer: Writer }
}, () => Effect.gen(function* () {
  const { rows } = yield* Database
  return {
    reader: { read: (id) => Effect.sync(() => rows.get(id)) },
    writer: { write: (id, text) => Effect.sync(() => { rows.set(id, text) }) }
  }
}))

// 3. No service: make registers listeners or starts work, and returns nothing
export const OrderPlaced = Event.parallel<{ readonly id: string }>("example/order-placed")
export const audit = Plugin.define({
  id: "example/order-audit",
  requires: [Bridger.Events, Logger]
}, () => Effect.gen(function* () {
  const events = yield* Bridger.Events
  const { log } = yield* Logger
  yield* events.on(OrderPlaced, (order) => log(`order ${order.id}`)) // goes with the plugin
}))

// 4. You already have a Layer
export const database = Plugin.fromLayer({
  id: "example/database",
  requires: [],
  provides: [Database],
  build: Layer.effect(Database, Effect.acquireRelease(
    Effect.sync(() => ({ rows: new Map<string, string>() })),
    () => Console.log("database closed")
  ))
})
```

The first three are how a plugin is written. `Plugin.fromLayer` is for a layer
that exists already, from a library or composed of others. It takes a list of
keys where `define` takes names, because a layer has its services by their
keys. A host cannot tell the two apart. Rules worth remembering:

- **Never cast a definition.** Every defined plugin fits wherever a host or a
  list accepts one (`Plugin.Any`).
- **Get your services in `make`, not in a method.** A method runs in the context
  of whoever calls it, where the services of the plugin are not. So a method
  with a `yield* Key` of its own does not compile, and `requires` does not help.
  Where the type of the service admits such a need, it compiles, and the call
  fails with `Service not found`.
- **One shape per definition.** If `provides` would depend on a run-time flag,
  write two definitions and install the one you need.
- **What `make` acquires is released when the plugin stops**, after all that
  depend on it. It may use `Effect.acquireRelease` and `Effect.addFinalizer`.
- **Give a listener a `priority` when its place matters.** The lower runs first.
  Of equal priority, those of the application run first, then those of plugins
  by plugin id, whenever each plugin started.

### What the compiler says

| Mistake | The error on `make` ends with |
| ------- | ----------------------------- |
| a service that `requires` does not list | `"example/store: make uses example/Database, which requires does not list"` |
| `yield* Mailer` for a service that `optional` lists | `"example/audit: make uses example/Mailer, which is optional: get it with Plugin.Optional"` |
| a member is missing | `"example/mailer: make does not return example/Mailer as mailer: send is missing"` |
| a method gets a service by itself | `"example/store: make does not return example/Reader as reader: read uses example/Database, which a method does not have: get it in make"` |
| a method starts work that goes on after it returns | `"example/mailer: make does not return example/Mailer as mailer: send uses Scope.Scope, which a method does not have: work that outlives the call is for Plugin.Runtime.start"` |
| a method has an error that the service does not declare | `"example/store: make does not return example/Reader as reader: read can fail with NotFound, which example/Reader does not declare"` |
| a method takes or returns something else | the same, with `read takes other parameters` or `read returns another type` |
| no `provides` | `"example/mailer: make returns a value, but the definition has no provides"` |

## Configuration

```ts product
// mailer.ts
import { Plugin } from "@bridger/core"
import { Effect, Schema } from "effect"
import { Mailer } from "./services.js"

export const mailer = Plugin.define({
  id: "example/mailer",
  provides: { mailer: Mailer },
  config: Schema.Struct({ host: Schema.String, retries: Schema.Number }),
  volatile: ["retries"] // may change without a restart
}, ({ config, current }) => Effect.succeed({
  mailer: { send: (to) => Effect.map(current, ({ retries }) => `to ${to} by ${config.host}, ${retries} tries`) }
}))
```

The host decodes the configuration before `make` runs. If that fails, the
plugin is `failed` with the code `ConfigInvalid`. The message names the paths,
never the values.

`config` is what the plugin started with. A change of a volatile field reaches
a running plugin through `current`, or through the stream `changes`; the type
of `config` therefore has no volatile fields. Any other change restarts the
plugin and all that depend on it.

## A service that may be missing

A plugin that can do without a service lists it in `optional`, and starts
whether it is there or not:

```ts product
// notifier.ts
import { Plugin } from "@bridger/core"
import { Console, Effect } from "effect"
import { Mailer } from "./services.js"

export const notifier = Plugin.define({
  id: "example/notifier",
  optional: [Mailer]
}, () => Effect.gen(function* () {
  const mailer = yield* Plugin.Optional(Mailer)
  const { whenAvailable } = yield* Plugin.Runtime
  yield* whenAvailable({ mailer }, ({ mailer }) => Effect.andThen(
    Effect.addFinalizer(() => Console.log("mail is off")),
    Effect.flatMap(mailer.send("ada"), (text) => Console.log(`mail is on: ${text}`))
  ))
}))
```

`whenAvailable` runs its function each time the service comes, and releases
what it acquired when the service begins to leave. For a single call,
`mailer.use(...)` gives `Option.none()` when the service is not there. It can
still fail with `LeaseRevoked` or `LeaseTimeout`, when the service leaves or takes
too long during the call, and with `KeyMismatch`, when two packages have a key of
their own for it. A method that calls it declares those errors or handles them.
Do not use
`Effect.serviceOption(Mailer)`: the service comes and goes, so it is never in the
context of a plugin, and the build fails. In a method it does not fail: it tells whether whoever *calls* has
the service, which is another question.

## Work that goes on beside the calls

`Plugin.Runtime` has two ways to run work of the plugin. `background` is for
`make`: the work belongs to what `make` acquires, and is gone if the build
fails. `start` is for a method: the call returns at once, and the work goes on
until it ends or the plugin stops.

```ts product
// digest.ts
import { Plugin } from "@bridger/core"
import { Console, Context, Effect } from "effect"

export class Digest extends Context.Service<Digest, {
  readonly prepare: (name: string) => Effect.Effect<void>
}>()("example/Digest") {}

export const digest = Plugin.define({
  id: "example/digest",
  provides: { digest: Digest }
}, () => Effect.gen(function* () {
  const { background, start } = yield* Plugin.Runtime
  yield* background("clean up", Effect.forever(Effect.andThen(Effect.sleep("1 hour"), Console.log("old digests are gone"))))
  return {
    digest: {
      prepare: (name) => start(`digest for ${name}`, Effect.andThen(Effect.sleep("1 minute"), Console.log(`the digest of ${name} is ready`)))
    }
  }
}))
```

When the work fails, the plugin fails. With `onFailure: "restart"` it begins
again, and with `"ignore"` the failure is only logged. `host.inspect` lists all
of it. A bare fork has none of this. Do not wrap `background` in
`Effect.scoped` inside a method: that scope ends with the call, and the work
with it.

### Telling whether the plugin is well

A plugin that can lose its connection says how to check it, in `health`:

```ts product
// link.ts
import { Bridger, Plugin } from "@bridger/core"
import { Cause, Context, Effect, References, Stream } from "effect"

class Link extends Context.Service<Link, {
  readonly ping: Effect.Effect<void, string>
  readonly corrupted: Effect.Effect<void>
}>()("example/Link") {}

const link = Plugin.define({
  id: "example/link",
  provides: { link: Link },
  health: {
    check: Effect.flatMap(Link, ({ ping }) => ping),
    every: "20 millis",
    timeout: "1 second",
    failureThreshold: 3
  }
}, () => Effect.gen(function* () {
  const { reportFailure } = yield* Plugin.Runtime
  let pings = 0
  return {
    link: {
      ping: Effect.suspend(() => ++pings < 3 ? Effect.void : Effect.fail("no answer")),
      corrupted: reportFailure(Cause.fail("the data is corrupted"))
    }
  }
}))

const program = Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install(link)
  yield* host.requireActive(["example/link"])
  const failed = yield* host.changes.pipe(
    Stream.flatMap(({ plugins }) => Stream.fromIterable(plugins)),
    Stream.filter((plugin) => plugin.state === "failed"),
    Stream.runHead
  )
  if (failed._tag === "Some") console.log(failed.value.failure.message)
}))
await Effect.runPromise(program.pipe(Effect.provideService(References.MinimumLogLevel, "None")))
```

```text output of link.ts
health check failed (3 in a row): no answer
```

The check may use what the plugin requires and what it provides, and nothing
else that `make` holds. After the first failure the plugin is `degraded` in the
snapshot and goes on; after `failureThreshold` in a row it stops, with all that
depend on it, and is `failed` until somebody calls `retry`. A plugin that finds
out by itself that it can't go on calls `reportFailure`, which does the same at
once.

### Plugins that a plugin starts

A plugin can bring plugins of its own, such as one for each device it finds.
`install` of `Plugin.Runtime` starts one, and it is gone when its parent stops:

```ts product
// devices.ts
import { Bridger, Plugin } from "@bridger/core"
import { Console, Effect, References } from "effect"

const device = (name: string) => Plugin.define({ id: name }, () =>
  Effect.acquireRelease(Console.log(`${name} is on`), () => Console.log(`${name} is off`)))

const devices = Plugin.define({ id: "devices" }, () => Effect.gen(function* () {
  const { install } = yield* Plugin.Runtime
  yield* install(device("lamp"))
}))

const program = Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install(devices)
  yield* host.requireActive(["devices", "devices/lamp"])
  yield* host.remove("devices")
}))
await Effect.runPromise(program.pipe(Effect.provideService(References.MinimumLogLevel, "Error")))
```

```text output of devices.ts
lamp is on
lamp is off
```

The host knows the child as `devices/lamp`. If it fails, only the child is
`failed`. It may require what its parent provides, and then starts once the parent
is active, so `make` must not wait for it.

## Versions of a service

A service that others use from packages of their own needs a version. A
`Contract` gives it one, and says what each method takes and gives. Here the
provider is at 2.1.0, and the consumer was built with the contract of 2.0.0:

```ts product
// versions.ts
import { Bridger, Contract, Plugin } from "@bridger/core"
import { Console, Context, Effect, References, Schema } from "effect"

// The contract as the consumer has it. The id ends with the major version
class Pay extends Context.Service<Pay, {
  readonly charge: (order: { readonly cents: number }) => Effect.Effect<string>
}>()("example/Pay@2") {}
const PayContract = Contract.make(Pay, {
  version: "2.0.0",
  methods: { charge: Contract.method({ payload: Schema.Struct({ cents: Schema.Number }), success: Schema.String }) }
})
const shop = Plugin.define({ id: "example/shop", requires: [PayContract.range("^2.0")] }, () => Effect.gen(function* () {
  const { charge } = yield* Pay
  yield* Console.log(yield* charge({ cents: 500 }))
}))

// The contract as the provider has it: `note` is new, and nobody has to give it
class NewPay extends Context.Service<NewPay, {
  readonly charge: (order: { readonly cents: number; readonly note?: string }) => Effect.Effect<string>
}>()("example/Pay@2") {}
const NewPayContract = Contract.make(NewPay, {
  version: "2.1.0",
  methods: { charge: Contract.method({ payload: Schema.Struct({ cents: Schema.Number, note: Schema.optionalKey(Schema.String) }), success: Schema.String }) }
})
const pay = Plugin.define({ id: "example/pay", provides: { pay: NewPayContract } }, () => Effect.succeed({
  pay: { charge: ({ cents, note = "no note" }) => Effect.succeed(`${cents} cents, ${note}`) }
}))

// This one is wrong: `currency` is new, and required
class WrongPay extends Context.Service<WrongPay, {
  readonly charge: (order: { readonly cents: number; readonly currency: string }) => Effect.Effect<string>
}>()("example/Pay@2") {}
const WrongPayContract = Contract.make(WrongPay, {
  version: "2.2.0",
  methods: { charge: Contract.method({ payload: Schema.Struct({ cents: Schema.Number, currency: Schema.String }), success: Schema.String }) }
})
const wrongPay = Plugin.define({ id: "example/pay", provides: { pay: WrongPayContract } }, () => Effect.succeed({
  pay: { charge: ({ cents, currency }) => Effect.succeed(`${cents} ${currency}`) }
}))

await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.reconcile([{ plugin: pay }, { plugin: shop }])
  yield* host.requireActive(["example/pay", "example/shop"])
  yield* Console.log((yield* Effect.flip(host.replace(wrongPay))).message)
})).pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

```text output of versions.ts
500 cents, no note
plugin example/pay is not replaced: plugin example/shop requires example/Pay@2 ^2.0, but plugin example/pay provides 2.2.0, with another charge
```

The host compares the two contracts at `install` and `replace`, before anything
starts or stops. What a minor version may change:

| Change | Allowed |
| ------ | ------- |
| add a method | yes |
| add an optional field to what a method takes | yes |
| add any field to what a method returns | yes |
| remove a method | no |
| add a required field to what a method takes; remove a field, change its type or make it required | no |
| add a value to a fixed list, or change what a method fails with | no |

Everything else needs a new major version. That is a new service: its id ends
with `@3`, and one plugin may provide both. The host sees names and types, not meanings: euros in place of
cents are a break that it cannot find. The full rules are in
[core 26](../../references/core/behaviors/26-versioned-contracts.md).

## Hosting plugins in an application

```ts product
// main.ts
import { Bridger, CurrentCorrelation, NextConfig, type Actor } from "@bridger/core"
import { Console, Effect, References } from "effect"
import { mailer } from "./mailer.js"
import { notifier } from "./notifier.js"
import { Mailer, Reader, Writer } from "./services.js"
import { audit, database, logger, OrderPlaced, store } from "./shapes.js"

const deployBot: Actor = { id: "deploy-bot", kind: "service" }

const program = Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make({ attribution: { require: true } })
  const context = { actor: deployBot, reason: "release 1.4" }

  // Every record of the run carries this correlation id
  const report = yield* host.reconcile([
    { plugin: store },
    { plugin: database },
    { plugin: audit },
    { plugin: logger },
    { plugin: notifier },
    { plugin: mailer, config: { host: "smtp.example", retries: 2 } }
  ], { scope: "app", context }).pipe(CurrentCorrelation.with("release-1.4"))
  yield* host.requireApplied(report)
  yield* Console.log(`${report.installed.length} installed, ${report.rejected.length} rejected`)

  yield* host.use(Writer, ({ write }) => write("a-1", "two chairs"))
  yield* Console.log(yield* host.use(Reader, ({ read }) => read("a-1")))
  yield* host.use(Bridger.Events, (events) => events.parallel(OrderPlaced, { id: "a-1" }))

  yield* host.reconfigure("example/mailer", NextConfig.value({ host: "smtp.example", retries: 5 }), { context })
  yield* Console.log(yield* host.use(Mailer, ({ send }) => send("bob")))

  yield* host.remove("example/logger", { context })
  const { state, missingServiceIds } = yield* waiting(host)
  yield* Console.log(`order-audit is ${state} for ${missingServiceIds.join()}`)
}))

/** Why a plugin waits is in the snapshot. */
const waiting = (host: Bridger.Host) => Effect.flatMap(host.snapshot, ({ plugins }) => {
  const audit = plugins.find(({ id }) => id === "example/order-audit")
  return audit?.state === "waiting" ? Effect.succeed(audit) : Effect.die(new Error("it does not wait"))
})

// A host logs each step at the level "Info"
await Effect.runPromise(program.pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

It prints:

```text output of main.ts
6 installed, 0 rejected
mail is on: to ada by smtp.example, 2 tries
two chairs
log: order a-1
to bob by smtp.example, 5 tries
order-audit is waiting for example/Logger
mail is off
database closed
```

`install` takes the configuration itself, and refuses one that does not fit.
Without one the plugin gets what the configuration source has, or its defaults
if it can do without any setting. `replace` and `reconfigure` take a `NextConfig`,
because there the plugin may already have a configuration of its own, and must
not lose it unnoticed: `NextConfig.value({ … })` gives it a new one, and
`NextConfig.source` goes back to the source.

`reconcile` brings the host to a list: it installs what is missing, replaces
what changed, and removes only what this `scope` installed earlier. The order
of the list does not matter for what starts when. It reports a rejected entry
in `rejected` and goes on with the others.

A plugin whose build fails is installed all the same, so it is in `installed`.
`awaitIdle` does not tell you either: it succeeds with failed plugins. That is
what `requireApplied(report)` above is for: it succeeds when every entry was
taken and all that the list wants to run does run. That includes a plugin that
was replaced or left as it was; only disabled and lazy ones do not count.
It fails with `NotActive` when a plugin does not run, and the message says why,
as in "plugin example/mailer failed: no route to host". It fails with
`EntriesRejected` when an entry was refused. Do not ask `requireActive` instead:
**after a refused upgrade the old version still runs**, so that succeeds.

With `atomic: true` the list is applied as a whole or not at all. Use it when
one plugin takes over from another, as when `sqlite-db` leaves the list and
`pg-db` comes. The call waits until the listed plugins have started. If one
fails, had failed already, or needs a service that nobody provides, it takes every change back, so the old provider and what needs it run
again, and it fails with `ApplyRolledBack`. `PartialApply` names what could not
be taken back. Plugins that had stopped start afresh, and what one has done
outside the program, such as a migration, stays done.

### Replacing a plugin, with a way back

`replace` stops the old version before it starts the new one, and does not wait
for the new one. Should that fail, the plugin is `failed` and the old version
stays gone. Name what to go back to in `rollback`:

```ts product
// replacing.ts
import { Bridger, NextConfig, Plugin } from "@bridger/core"
import { Console, Effect, References } from "effect"
import { Database, Mailer } from "./services.js"

const mailer = (version: string, connect: Effect.Effect<void, Error>) => Plugin.define({
  id: "example/mailer",
  provides: { mailer: Mailer },
  meta: { version }
}, () => Effect.as(connect, { mailer: { send: (to) => Effect.succeed(`${version} writes to ${to}`) } }))

const old = mailer("1.0.0", Effect.void)
const broken = mailer("2.0.0", Effect.fail(new Error("no route to host")))
const unmet = Plugin.define({
  id: "example/mailer",
  requires: [Database],
  provides: { mailer: Mailer },
  meta: { version: "3.0.0" }
}, () => Effect.succeed({ mailer: { send: (to) => Effect.succeed(`3.0.0 writes to ${to}`) } }))

await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  const state = Effect.map(host.inspect("example/mailer"), (mailer) => `the mailer is ${mailer.state}`)
  yield* host.install(old)
  yield* host.requireActive(["example/mailer"])

  // Waits for the new version, and puts the old one back when that fails
  yield* host.replace(broken, NextConfig.source, { rollback: old }).pipe(
    Effect.catchTag("ReplaceRolledBack", ({ message, rollback }) => Console.log(`${rollback.state}: ${message}`)))
  yield* Console.log(yield* host.use(Mailer, ({ send }) => send("ada")))

  // Without rollback the call succeeds, and the plugin fails afterwards
  yield* host.replace(broken)
  yield* host.awaitIdle()
  yield* Console.log(yield* state)

  // A version that waits has not failed, so nothing is rolled back
  yield* host.replace(old)
  yield* host.requireActive(["example/mailer"])
  yield* host.replace(unmet, NextConfig.source, { rollback: old })
  yield* Console.log(yield* state)
})).pipe(Effect.provideService(References.MinimumLogLevel, "None")))
```

```text output of replacing.ts
restored: plugin example/mailer failed and was rolled back: no route to host
1.0.0 writes to ada
the mailer is failed
the mailer is waiting
```

- **The call fails even when the way back worked.** `ReplaceRolledBack` says why
  the new version failed. Its `rollback.state` is `restored` when the old one
  runs again, or `failed`, with a `message`, when that could not be done.
- **It covers a version that fails to start, not one that waits.** If the new
  version requires a service that nobody provides, the call succeeds and the
  plugin is `waiting`. Follow it with `requireActive` to find out.
- **The old version starts afresh.** What it held in memory is gone ([keep it in
  a plugin of its own](./cookbook/06-keep-state.md)), and what the new one did
  outside the program, such as a migration, stays done.
- **The plugin's configuration comes back.** The old version gets what the
  plugin was configured with before the call, also when you build that version
  again. If its schema refuses that configuration, the call fails with
  `ConfigInvalid` and nothing stops.
- **Plugins that need this one are back too.** The call waits until each of them
  runs again, has failed, or waits for something else, so you can use them right
  after it.

For several plugins that have to change together, use `reconcile` with
`atomic: true`, as above. That also takes back a version that waits.

### Several plugins under one name

`Plugin.group` makes one plugin of several, to install, disable, restart and
remove together. Each member is an entry like those of a list, and may have
its `config`:

```ts product
// messaging.ts
import { Plugin } from "@bridger/core"
import { mailer } from "./mailer.js"
import { logger } from "./shapes.js"

export const messaging = Plugin.group({ id: "messaging" }, [
  { plugin: mailer, config: { host: "smtp.example", retries: 2 } },
  { plugin: logger, disabled: true }
])
```

A function may build the group anew for every `reconcile`: it is unchanged as
long as its `meta`, its members and their options are. For that each member
needs a `version` and a `digest`, or has to be the same object.

That `config` holds wherever the group is installed. For settings that differ
from host to host or between tenants, leave it out: the member then asks the
configuration source under its own id, here `messaging/example/mailer`.

### Which kind of event

An event is declared by the one way in which it is dispatched. Choose by what
the caller needs back:

| The caller wants to | Declare | Listeners run | When a listener fails |
| ------------------- | ------- | ------------- | --------------------- |
| tell others, and go on | `Event.emit` | at the same time; nobody waits | it is reported to the host, and the caller does not notice |
| know whether anyone objects | `Event.check` | one after the other, up to the first that fails | the caller gets that failure |
| have the first answer | `Event.ask` | one after the other, up to the first answer | the caller gets that failure |
| have every answer, or wait until all are done | `Event.parallel` | at the same time | the caller gets the first failure, once all have ended |
| let others change an operation or its result | `Event.waterfall` | around the operation, each inside the one before | the operation fails |

This posts an invoice with one of each:

```ts product
// kinds.ts
import { Bridger, Event, Plugin } from "@bridger/core"
import { Console, Effect, Option, References } from "effect"

interface Invoice { readonly customer: string; readonly total: number }
const Posted = Event.emit<Invoice>("example/invoice-posted")
const MayPost = Event.check<Invoice, string>("example/may-post")
const DueIn = Event.ask<Invoice, number>("example/due-in")
const Links = Event.parallel<Invoice, string>("example/invoice-links")
const Post = Event.waterfall<Invoice, string>("example/post-invoice")

const listener = Plugin.define({ id: "example/listener", requires: [Bridger.Events] }, () => Effect.gen(function* () {
  const events = yield* Bridger.Events
  yield* events.on(MayPost, ({ total }) => total > 250 ? Effect.fail("over 250") : Effect.void)
  yield* events.on(DueIn, ({ customer }) => Effect.succeed(customer === "ada" ? Option.some(60) : Option.none()))
  yield* events.on(Links, ({ customer }) => Effect.succeed(`/customers/${customer}`))
  yield* events.on(Links, () => Effect.succeed("/ledger"))
  yield* events.around(Post, (_, next) => Effect.map(next, (number) => `2026-${number}`))
  yield* events.on(Posted, ({ customer }) => Effect.andThen(Effect.sleep("20 millis"), Console.log(`mail to ${customer}`)))
}))

const post = (host: Bridger.Host, invoice: Invoice) => host.use(Bridger.Events, (events) => Effect.gen(function* () {
  yield* events.check(MayPost, invoice)
  const days = Option.getOrElse(yield* events.ask(DueIn, invoice), () => 30) // the default when nobody answers
  const number = yield* Effect.succeed("0001").pipe(events.waterfall(Post, invoice))
  const links = yield* events.parallel(Links, invoice)
  yield* events.emit(Posted, invoice)
  return `${number}, due in ${days} days, see ${links.join(" and ")}`
})).pipe(Effect.catch((why) => Effect.succeed(`refused: ${String(why)}`)))

await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install(listener)
  yield* host.requireActive(["example/listener"])
  yield* Console.log(yield* post(host, { customer: "ada", total: 100 }))
  yield* Console.log(yield* post(host, { customer: "bob", total: 300 }))
})).pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

```text output of kinds.ts
2026-0001, due in 60 days, see /customers/ada and /ledger
refused: over 250
mail to ada
```

The mail comes last because nobody waited for it; the host did when it closed.

**With no listener at all, every kind succeeds.** `check` lets the action pass
(unless [`requiredFrom`](#letting-other-plugins-refuse) names who must be there),
`ask` answers `Option.none()`, `parallel` gives an empty list, and `waterfall`
runs the operation as it is.

An event is not always the right tool:

- **To know how an operation ended, and change nothing:** `events.observe` on a
  `waterfall` event.
- **To hear every objection, with names and a time limit:** `Proposals.decide`,
  in [Take one decision with several plugins](./cookbook/02-decision.md).
- **To change what one service does:** [an extension
  point](#letting-other-plugins-extend-a-service).
- **To follow plugins as they start, stop and fail:** `host.events`, which is
  not this bus.

### Letting other plugins refuse

A `check` event is a rule. Each plugin that listens lets the action pass, or
fails, and then it does not happen:

```ts product
// posting.ts
import { Effect, Layer, References } from "effect"
import { Bridger, Event, Plugin } from "@bridger/core"

export const Posting = Event.check<{ readonly total: number }, string>("example/posting", { requiredFrom: ["example/limits"] })

export const limits = Plugin.fromLayer({
  id: "example/limits",
  requires: [Bridger.Events],
  provides: [],
  build: Layer.effectDiscard(Effect.flatMap(Bridger.Events, (events) =>
    events.on(Posting, ({ total }) => total > 250 ? Effect.fail("over the limit of 250") : Effect.void)))
})

const post = (host: Bridger.Host, total: number) => host.use(Bridger.Events, (events) => events.check(Posting, { total })).pipe(
  Effect.match({ onSuccess: () => `${total} is posted`, onFailure: (why) => typeof why === "string" ? why : why.message }))

await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  console.log(yield* post(host, 100))
  yield* host.install(limits)
  yield* host.requireActive(["example/limits"])
  console.log(yield* post(host, 100))
  console.log(yield* post(host, 300))
})).pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

```text output of posting.ts
event example/posting lacks a rule that it requires: plugin example/limits is not installed
100 is posted
over the limit of 250
```

**A rule refuses by failing, and returns nothing.** One that returns a value, such
as `Effect.succeed(total <= 250)`, does not compile. In code that is not typed it
ends the `check` with a defect, so nothing passes by mistake.

`requiredFrom` names the plugins that the event cannot do without. **Leave it
out and a rule that is not running lets everything pass:** `check` succeeds
when nobody objects. For rules that may or may not be installed that is right.

When you need every objection at once, a time limit, or rules with a version of
their own, ask them with `Proposals.decide`: [Take one decision with several
plugins](./cookbook/02-decision.md).

### Letting other plugins extend a service

A plugin can let others change what its service does. It wraps the service with
`Extensible.make`, and provides the extension point beside it:

```ts product
// prices.ts
import { Context, Effect, References } from "effect"
import { Bridger, Extensible, Plugin } from "@bridger/core"

interface PricesShape {
  readonly priceOf: (item: string) => Effect.Effect<number>
}
class Prices extends Context.Service<Prices, PricesShape>()("example/Prices") {}
class PricesExtensions extends Context.Service<PricesExtensions, Extensible.Extensions<PricesShape>>()("example/PricesExtensions") {}

const prices = Plugin.define({ id: "example/prices", provides: { prices: Prices, extensions: PricesExtensions } }, () =>
  Effect.gen(function* () {
    const { registry, service } = yield* Extensible.make(Prices, { priceOf: () => Effect.succeed(100) })
    return { prices: service, extensions: registry }
  }))

const discount = Plugin.define({ id: "example/discount", requires: [PricesExtensions] }, () =>
  Effect.gen(function* () {
    const extensions = yield* PricesExtensions
    yield* extensions.add("discount", { priceOf: (next, item) => Effect.map(next(item), (price) => price * 0.9) })
  }))

await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.reconcile([{ plugin: prices }, { plugin: discount }])
  yield* host.requireActive(["example/prices", "example/discount"])
  const price = host.use(Prices, (service) => service.priceOf("book"))
  console.log(yield* price)
  yield* host.remove("example/discount")
  console.log(yield* price)
})).pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

```text output of prices.ts
90
100
```

`next` is the method as it was: call it with the same arguments or others, or not
at all. The lowest `priority` sees a call first. Extensions come and go without a
restart of the plugins that use the service, and one in a tenant changes only that
tenant's calls. A plugin cannot extend a service whose owner does not offer this:
there, the application decides, with `interceptions`.

When an extension has a bug, the caller gets that error as if it were the service's.
The log says whose it is: `extension discount of example/Prices, from plugin
example/discount, failed in priceOf`.

If the plugins come from packages of their own, give `Extensible.make` the
[contract](#versions-of-a-service) in place of the key, and provide the extension
point as `Extensible.ContractExtensions`. An extension then says what it was
written for, with `add(id, extension, { extends: PricesContract })`, and is
refused with `IncompatibleContract` if a method that it changes has other
schemas now.

### One list for several tenants

A `ContributionRegistry` is a list that plugins add to, such as a menu. The
application makes one, and each tenant sees its own entries with the shared ones:

```ts product
// menu.ts
import { Bridger, ContributionRegistry, Plugin } from "@bridger/core"
import { Context, Effect, Layer, References } from "effect"

class Menu extends Context.Service<Menu, ContributionRegistry.Registry<string>>()("example/Menu") {}

const page = (id: string, title: string) => Plugin.define({ id, requires: [Menu] }, () =>
  Effect.flatMap(Menu, (menu) => menu.add("settings", title)))
const titles = (menu: ContributionRegistry.RegistryReader<string>) =>
  Effect.map(menu.view, ({ entries }) => entries.map(({ value }) => value))

const program = Effect.scoped(Effect.gen(function* () {
  const menu = yield* ContributionRegistry.make<string>({ name: "menu" })
  const host = yield* Bridger.make({ base: Bridger.base({ provides: [Menu], build: Layer.succeed(Menu, menu) }) })
  const acme = yield* host.defineRealm("acme", { isolate: [] })
  const globex = yield* host.defineRealm("globex", { isolate: [] })
  yield* menu.add("home", "Home")
  yield* acme.requireApplied(yield* acme.reconcile([{ plugin: page("example/page", "Settings of Acme") }]))
  yield* globex.install(page("example/page", "Settings of Globex"))
  yield* host.awaitIdle()

  console.log(String(yield* acme.use(Menu, titles)))
  console.log(String(yield* titles(menu.forRealm("globex"))))
  console.log(String(yield* titles(menu)))
}))
await Effect.runPromise(program.pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

```text output of menu.ts
Home,Settings of Acme
Home,Settings of Globex
Home
```

A plugin sees what is there for its own realm, and code in `realm.use` what is
there for that realm. Everywhere else, such as in a web server that serves all
tenants, say it with `forRealm`. An id that the application or a plugin of the
default realm has is taken in every tenant. This keeps lists apart; it does not
protect one tenant from the code of another.

The same goes for a plugin that requires `Bridger.Host`: `host.use(Db)` or
`host.remove("db")` in a plugin of `acme` is about `acme`, so one definition
works in an application with tenants and in one without. To act elsewhere, say
where: `{ id: "db", realm: "default" }`, or the handle that `host.realm("default")` gives.

### Wrapping a service for every plugin

An interception gives each plugin its own view of a service. Give it to the
host once, and it reaches every plugin that uses the service:

```ts product
// labels.ts
import { Bridger, Interception, Plugin } from "@bridger/core"
import { Effect, References } from "effect"
import { Logger } from "./services.js"
import { logger } from "./shapes.js"

const labelled = Interception.make({
  key: Logger,
  wrap: ({ log }, plugin) => ({ log: (message) => log(`[${plugin.id}] ${message}`) })
})

const hello = Plugin.define({ id: "example/hello", requires: [Logger] }, () =>
  Effect.flatMap(Logger, ({ log }) => log("hello")))

const program = Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make({ interceptions: [labelled] })
  yield* host.install(logger)
  yield* host.install(hello)
  yield* host.awaitIdle()
}))
await Effect.runPromise(program.pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

```text output of labels.ts
log: [example/hello] hello
```

For a service with more members, `{ ...service, log: … }` changes one and keeps
the others, also when the service is an instance of a class. A getter is read once
for such a copy: write one of your own if its value changes.

`defineRealm` takes `interceptions` too, for the plugins of one tenant, and
`install` for one plugin. The host's are closest to the service, then
those of the realm, then those of the installation. The application's own
`host.use` gets the service without them. For a rule that nobody may go around,
use `Interception.mandatory` in `mandatoryInterceptions`: it is outside all of these and
reaches `host.use` too.

## Inspecting a host

- `host.snapshot` has every plugin with its state. A `waiting` one has
  `missingServiceIds`, and a `failed` one has `failure`.
- `host.inspect(id)` has the details of one plugin: its leases, background
  work, children and listeners.
- `host.changes` streams snapshots, and `host.events` what happens. The events
  are a diagnostic feed, not an audit trail.

## Attribution and audit

Every change to a host can carry an `OperationContext`: an actor, and
optionally a reason and a correlation id. With `attribution: { require: true }`
a change without an actor fails with `Unattributed`. `CurrentActor` and
`CurrentCorrelation` give both to a whole request at once.

With an `AuditSink`, the changes yield records in a sequence, so that gaps can
be detected. With an `OperationGate`, the gate can refuse a change before it
happens. Both are services that the program provides to `Bridger.make`.

**Name the ones that you rely on in `requires`.** The host runs without them,
so a gate that is wired beside the host instead of into it refuses nothing, and
nobody notices. With `requires` that program does not compile:

```ts product
// guarded.ts
import { Effect, Layer } from "effect"
import { Bridger, OperationGate } from "@bridger/core"

const gate = Layer.succeed(OperationGate, { authorize: () => Effect.void })

export const app: Layer.Layer<Bridger.Host> = Bridger.layer({ requires: [OperationGate] }).pipe(Layer.provide(gate))
```

`Layer.mergeAll(Bridger.layer({ requires: [OperationGate] }), gate)` still needs
an `OperationGate`, and the compiler says so.

What Bridger does **not** do: store records, establish who an actor is, sign
anything, or make a system compliant. Those obligations stay with a companion
and with you; the [compliance matrix](../../references/core/gxp/02-compliance-matrix.md)
lists them clause by clause.

## Testing

Test a plugin in a host of its own, beside small plugins that provide what it
requires. [Bridger in 5 minutes](./bridger-in-5-minutes.md#4-test-one-plugin)
has an example that runs.

A listener of an `emit` event runs beside whoever emits, and neither `emit` nor
`awaitIdle` waits for it. Let the test wait for what the listener does:

```ts product
// listener.test.ts
import { Bridger, Event, Plugin } from "@bridger/core"
import { expect, it } from "@effect/vitest"
import { Deferred, Effect } from "effect"

const Added = Event.emit<{ readonly title: string }>("example/task-added")

it.effect("hears of a new task", () => Effect.scoped(Effect.gen(function* () {
  const heard = yield* Deferred.make<string>()
  const host = yield* Bridger.make()
  yield* host.install(Plugin.define({ id: "test/log", requires: [Bridger.Events] }, () =>
    Effect.flatMap(Bridger.Events, (events) => events.on(Added, ({ title }) => Deferred.succeed(heard, title)))))
  yield* host.requireActive(["test/log"])
  yield* host.use(Bridger.Events, (events) => events.emit(Added, { title: "a" }))
  expect(yield* Deferred.await(heard)).toBe("a")
})))
```

## Big or rarely used plugins

A host can install a plugin without its code and load it when something needs
it: [lazy plugins](./lazy-plugins.md).

Change log: 2026-12-29 — rewritten against `packages/core` and `packages/kit`; the page was written for the prototype. Contracts, lazy plugins, hook points, `host.plan`, `ctx.use`, the test harness and the command line moved to [planned](./planned.md). Older entries are in the history of this file. 2026-12-29 — `Plugin.define` in place of the kit's `definePlugin`, and `Plugin.fromLayer` for a layer (CCR-BR-124). 2026-12-30 — new sections on [replacing a plugin with a way back](#replacing-a-plugin-with-a-way-back) and on [the kinds of event](#which-kind-of-event).
