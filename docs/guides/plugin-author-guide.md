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

Write each key as a class. Two keys made as constants with the same type of service are one to the
compiler, which then cannot say which of them `requires` lacks.

A key may do in one `yield*` what the guide does in two steps: `const { log } =
yield* Logger` gets the service and takes `log` out of it.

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
}, Effect.fnUntraced(function* () {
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
}, Effect.fnUntraced(function* () {
  const events = yield* Bridger.Events
  const { log } = yield* Logger
  yield* events.on(OrderPlaced, (order) => log(`order ${order.id}`)) // goes with the plugin
}))

// 4. You already have a Layer
export const database = Plugin.fromLayer({
  id: "example/database",
  provides: [Database]
}, () => Layer.effect(Database, Effect.acquireRelease(
    Effect.sync(() => ({ rows: new Map<string, string>() })),
    () => Console.log("database closed")
  )))
```

The first three are how a plugin is written. `Plugin.fromLayer` is for a layer
that exists already, from a library or composed of others. The function gets the configuration as `make` does:
`({ config }) => Pool.layer(config.url)`. Leave out `requires`
or `provides` when it is empty. It takes a list of
keys where `define` takes names, because a layer has its services by their
keys. A host cannot tell the two apart. Rules worth remembering:

- **Never cast a definition.** Every defined plugin fits wherever a host or a
  list accepts one (`Plugin.Any`).
- **Get your services in `make`, not in a method.** A method runs in the context
  of whoever calls it, where the services of the plugin are not. So a method
  with a `yield* Key` of its own does not compile, and `requires` does not help.
  Where the type of the service admits such a need, it compiles, and the call
  fails with `Service not found`.
- **Write `make` with `Effect.fnUntraced(function* …)`**, or with `Effect.fn("name")(function* …)` if it should have a span of its own.
  Both know the type of `config` and of the parameters of your methods, such as `message` above, and so does every function that Bridger
  takes, such as a listener. For a single expression an arrow is enough: `() => Effect.succeed({ … })`. Handle errors inside the generator:
  with a second argument, as in `Effect.fnUntraced(function* () { … }, Effect.orDie)`, TypeScript no longer knows those parameters.
  Nor does it for a method made by `Effect.fn` when `Contract.at(…)` or `range(…, { sometimes })` stands in the definition itself: give that a name first.
- **Do not change a service that you use.** It is the same object for everybody, so
  assigning to a member of it throws. Make a copy: `{ ...service, send: … }`.
- **One shape per definition.** If `provides` would depend on a run-time flag,
  write two definitions and install the one you need.
- **What `make` acquires is released when the plugin stops**, after all that
  depend on it. It may use `Effect.acquireRelease` and `Effect.addFinalizer`.
- **Give what matters to an operator a name.** `acquire("socket to the printer", open, close)` of `Plugin.Runtime` is
  `Effect.acquireRelease` with a name. `host.plugin(id).inspect` lists it under `resources` until it is released, and when
  its release fails, the error and the audit trail say which one it was. Say `{ irreversible: true }` of something that no release can
  take back. Keep secrets out of the name: it is shown, and the value never is.
- **Do not `Effect.provide` a layer that holds something open.** That closes the layer as soon as the effect it is given to has
  ended, so a service made from it works on a pool that is closed. Build it into the plugin:
  `const pool = Context.get(yield* Layer.build(PoolLive), Pool)`.
- **Return the work, not an effect of it, from `use`.** `use(Db, (db) => Effect.map(db.find(id), save))` succeeds with an effect that
  nobody has run: the call dies and says so. `Effect.flatMap` is what was meant.
- **Give a listener a `priority` when its place matters.** The lower runs first.
  Of equal priority, those of the application run first, then those of plugins
  by plugin id, whenever each plugin started.

### What `make` can use

| In `make` | You get | It has to be in |
| --------- | ------- | --------------- |
| `({ config, current, changes }) =>` | the configuration: at the start, now, and each change | `config` |
| `yield* Logger` | a service that is there as long as the plugin runs | `requires` |
| `yield* Plugin.Optional(Mailer)` | [a way to a service that comes and goes](#a-service-that-may-be-missing) | `optional` |
| `yield* Bridger.Events` | [the events](#events) of the host | `requires` |
| `yield* Bridger.Host` | the host itself, to install and inspect other plugins | `requires` |
| `yield* Plugin.Runtime` | [work of its own, health, children](#work-that-goes-on-beside-the-calls) | nothing |

`Plugin.Runtime` is about this plugin alone, so every plugin has it. The events
and the host reach others, so a definition says that it uses them.

These parts of a definition are optional too:

| Field | For |
| ----- | --- |
| `meta: { version, digest, description }` | telling two builds of one plugin apart, in a list and in a log |
| `declares: { contributions, … }` | what the plugin says of itself in its manifest: for [lazy plugins](./lazy-plugins.md), and lists of what a plugin adds. It needs a `meta.version` |
| `closeTimeout` | how long the plugin may take to clean up, if that is not the 30 seconds of the host |
| `volatile` | [settings that change without a restart](#configuration) |
| `listens`, `emits` | the keys of the events that it hears and sends. A [rule](#letting-other-plugins-refuse) must be in `listens`; for the others it lets the host [compare versions](#events) before the plugin starts |

A plugin that acts on the host does so on behalf of whoever called it. For work
that is its own, such as a nightly clean-up, wrap that in `asSelf` of
`Plugin.Runtime`: the audit trail then names the plugin.

### What the compiler says

| Mistake | The error on `make` ends with |
| ------- | ----------------------------- |
| a service that `requires` does not list | `"example/store: make uses example/Database, which requires does not list"` |
| `yield* Mailer` for a service that `optional` lists | `"example/audit: make uses example/Mailer, which is optional: get it with Plugin.Optional"` |
| a member is missing | `"example/mailer: make does not return example/Mailer as mailer: send is missing"` |
| a method gets a service by itself | `"example/store: make does not return example/Reader as reader: read uses example/Database, which a method does not have: get it in make"` |
| a method starts work that goes on after it returns | `"example/mailer: make does not return example/Mailer as mailer: send uses Scope.Scope, which a method does not have: acquire it in make, or for this call alone with Effect.scoped; work that goes on after the call is for Plugin.Runtime.start"` |
| a method has an error that the service does not declare | `"example/store: make does not return example/Reader as reader: read can fail with NotFound, which example/Reader does not declare"` |
| a method takes something else | the same, with `read takes other parameters` |
| a method returns something else, or a member has another type | the comparison of the compiler itself, which ends at the field that differs |
| `yield* Pay` where `sometimes` says that members may be missing | `"example/shop: make uses example/Pay@2, of which members may be missing: get it with the key that range gives"` |
| `background` or `whenAvailable` with work that can fail, and no `onFailure`; `start` without one says the same | `"it can fail: say in the options, with onFailure, what happens to the plugin then"` |
| a member of the type `any` | `"example/store: make returns reader with a type that is not known: say its type, or correct the other errors first"` |
| something in `make` has a type that is wrong or unknown | `"example/store: make has a type that is not known: correct the other errors first"` |
| two of `requires`, `optional` and `provides` name one service | no message: `install` refuses it, with `InvalidDefinition` |
| `provides: Mailer` or `provides: [Mailer]`, without a name for the service | `is not assignable to type 'ServicesByName'`: write `provides: { mailer: Mailer }` |
| `declares` without a version | `Property 'meta' is missing`: a manifest needs `meta: { version: "1.0.0" }` |
| the name of an optional member is misspelt | `"example/store: make returns reader with hnit, which example/Reader does not have, and without hint: correct the name, or give the value the type of the service"` |
| `requires: Mailer`, without brackets | `is missing the following properties from type 'readonly Key<unknown, unknown>[]'`: write `requires: [Mailer]` |
| a definition in a variable, with `volatile` | `Type 'string' is not assignable to type`, and the name of a field: write `volatile: ["retries"] as const`, or make the definition in a function |
| `host.plugin("mailer").replace(mailer)` for a plugin with a `config` | `Expected 2 arguments, but got 1`: say where the configuration comes from, `{ configFrom: "current" }` or another |
| `reconfigure({ host: "a" })` | `'host' does not exist in type …`: write `reconfigure({ config: { host: "a", retries: 1 } })` |
| no `provides` | `"example/mailer: make returns a value, but the definition has no provides"` |

**An effect that nobody runs does nothing.** The compiler refuses one that a method or a job gives as its
result, also when it is only sometimes there, as in `Effect.sync(() => ok ? save : undefined)`, and a Promise in
its place: use `Effect.tryPromise`, as the failure of one that nobody waits for ends the whole process. It does not see a statement:
`mailer.send("ada")` without `yield*` is lost without a word. The
[Effect language service](https://github.com/Effect-TS/language-service) reports these as you type; add
`{ "name": "@effect/language-service" }` to `plugins` in your `tsconfig.json`.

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
}, Effect.fnUntraced(function* () {
  const { whenAvailable } = yield* Plugin.Runtime
  yield* whenAvailable({ mailer: Mailer }, ({ mailer }) => Effect.andThen(
    Effect.addFinalizer(() => Console.log("mail is off")),
    Effect.flatMap(mailer.send("ada"), (text) => Console.log(`mail is on: ${text}`))
  ))
}))
```

`whenAvailable` runs its function each time the service comes, and releases
what it acquired when the service begins to leave.

For a single call, `yield* Plugin.Optional(Mailer)` gives the way to it, here `mailer`, and `mailer.attempt(...)` makes the call. It gives `Option.none()` when the
service is not there, still starts, leaves during the call, or takes longer than the `timeout`
that you give. It fails only as the call itself does. `mailer.use(...)` is the same
with those cases kept apart, as the errors `LeaseRevoked` and `LeaseTimeout`.

Do not use
`Effect.serviceOption(Mailer)`: the service comes and goes, so it is never in the
context of a plugin, and the build fails. In a method it does not fail: it tells whether whoever *calls* has
the service, which is another question.

This method uses the mailer if there is one:

```ts product
// inviter.ts
import { Plugin } from "@bridger/core"
import { Context, Effect, Option } from "effect"
import { Mailer } from "./services.js"

export class Inviter extends Context.Service<Inviter, { readonly invite: (to: string) => Effect.Effect<string> }>()("example/Inviter") {}

export const inviter = Plugin.define({
  id: "example/inviter",
  provides: { inviter: Inviter },
  optional: [Mailer]
}, Effect.fnUntraced(function* () {
  const mailer = yield* Plugin.Optional(Mailer)
  return {
    inviter: {
      invite: (to) => mailer.attempt(({ send }) => send(to), { timeout: "5 seconds" }).pipe(
        Effect.map(Option.getOrElse(() => `no mail to ${to}`))
      )
    }
  }
}))
```

## Work that goes on beside the calls

`Plugin.Runtime` has two ways to run work of the plugin. `background` is for
`make`: the work belongs to what `make` acquires, and is gone if the build
fails. `start` is for a method: the call returns at once, and the work goes on
until it ends or the plugin stops. If `make` calls such a method and then fails,
the work ends before anything is released.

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
}, Effect.fnUntraced(function* () {
  const { background, start } = yield* Plugin.Runtime
  yield* background("clean up", Effect.forever(Effect.andThen(Effect.sleep("1 hour"), Console.log("old digests are gone"))))
  return {
    digest: {
      prepare: (name) => start(`digest for ${name}`, Effect.andThen(Effect.sleep("1 minute"), Console.log(`the digest of ${name} is ready`)), { onFailure: "ignore" })
    }
  }
}))
```

When the work can fail, `onFailure` says what happens to the plugin, and the compiler asks for it: with `"fail-plugin"` it
fails too, and with `"ignore"` the failure is only logged. With `"restart"` the work begins again after 1, 2, 4, 8 and 16 seconds, and the
next failure is the plugin's; a run that has lasted a minute begins the count anew. `schedule` and `resetAfter` say otherwise.
`whenAvailable` asks for the same, and `start` always, as any work can crash. One failed job among many is seldom the end of the plugin. `host.plugin(id).inspect` lists all
of it. A bare fork has none of this. Do not wrap `background` in
`Effect.scoped` inside a method: that scope ends with the call, and the work
with it. The log then says that it was cut short.

### A build that takes long

What a build does to others happens at once, also when the build then fails: an event that says "the index is ready" would be wrong.
Give it to `afterPublish`, and it runs once the plugin is active, or never. And while a long build runs, somebody may remove the
plugin, or what it uses may break. The host lets the build end, and throws away what it made. `whenSuperseded` tells the build, which can then stop early:

```ts product
// search.ts
import { Bridger, Plugin } from "@bridger/core"
import { Console, Context, Effect } from "effect"

class Search extends Context.Service<Search, { readonly find: (text: string) => Effect.Effect<number> }>()("example/Search") {}

const search = (indexing: Effect.Effect<number>) => Plugin.define({
  id: "example/search",
  provides: { search: Search }
}, Effect.fnUntraced(function* () {
  const { afterPublish, whenSuperseded } = yield* Plugin.Runtime
  yield* afterPublish(Console.log("the index is ready"))
  const entries = yield* Effect.raceFirst(indexing, Effect.andThen(whenSuperseded, Effect.fail("nobody wants the index any more")))
  return { search: { find: () => Effect.succeed(entries) } }
}))

const program = Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install(search(Effect.succeed(3)))
  console.log(yield* host.use(Search, ({ find }) => find("apple")))
  yield* host.plugin("example/search").remove()
  // This one would never end by itself.
  yield* host.install(search(Effect.never), { onFailure: "report" }).pipe(Effect.forkScoped)
  yield* Effect.sleep("20 millis")
  yield* host.plugin("example/search").remove()
  console.log("gone")
}))

Effect.runFork(program)
```

A build that fails because it was superseded does not make its plugin `failed`. While a provider only waits for its calls to end, a build that needs it is
not superseded: that stop can still be undone.

### Telling whether the plugin is well

A plugin that can lose its connection says how to check it, with `checkHealth`:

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
  provides: { link: Link }
}, Effect.fnUntraced(function* () {
  const { checkHealth, reportFailure } = yield* Plugin.Runtime
  let pings = 0
  const ping = Effect.suspend(() => ++pings < 3 ? Effect.void : Effect.fail("no answer"))
  yield* checkHealth(ping, { every: "20 millis" })
  return {
    link: {
      ping,
      corrupted: reportFailure(Cause.fail("the data is corrupted"))
    }
  }
}))

const program = Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install(link)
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

The check can use whatever `make` holds. Without options it runs every 30
seconds and has 5 seconds to answer. After the first failure the plugin is `degraded` in the
snapshot and goes on; after three in a row (`failureThreshold`) it stops, with all that
depend on it, and is `failed` until somebody calls `retry`. A plugin that finds
out by itself that it can't go on calls `reportFailure`, which does the same at
once.

### Plugins that a plugin starts

A plugin can bring plugins of its own, such as one for each device it finds.
`mount` of `Plugin.Runtime` starts one, and it is gone when its parent stops:

```ts product
// devices.ts
import { Bridger, Plugin } from "@bridger/core"
import { Console, Effect, References } from "effect"

const device = (name: string) => Plugin.define({ id: name }, () =>
  Effect.acquireRelease(Console.log(`${name} is on`), () => Console.log(`${name} is off`)))

const devices = Plugin.define({ id: "devices" }, Effect.fnUntraced(function* () {
  const { mount } = yield* Plugin.Runtime
  yield* mount(device("lamp"))
}))

const program = Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install(devices)
  yield* host.requireActive(["devices", "devices/lamp"])
  yield* host.plugin("devices").remove()
}))
await Effect.runPromise(program.pipe(Effect.provideService(References.MinimumLogLevel, "Error")))
```

```text output of devices.ts
lamp is on
lamp is off
```

The host knows the child as `devices/lamp`. If it fails, only the child is
`failed`. It may require what its parent provides, and then starts once the parent
is active, so `make` must not wait for it. A parent whose [manifest](./lazy-plugins.md) lists children in `mounts` may mount
those and no others; without the list it may mount any.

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
const shop = Plugin.define({ id: "example/shop", requires: [PayContract.range("^2.0")] }, Effect.fnUntraced(function* () {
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
  yield* host.reconcile("app", [{ plugin: pay }, { plugin: shop }])
  yield* Console.log((yield* Effect.flip(host.plugin("example/pay").replace(wrongPay))).message)
})).pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

```text output of versions.ts
500 cents, no note
plugin example/shop requires example/Pay@2 ^2.0, but plugin example/pay provides 2.2.0, with another charge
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

When you use a method that came with 2.1, but can do without it, ask for the wider
range and name the method: `PayContract.range("^2.0", { sometimes: ["refund"] })`. Without `sometimes`, a provider
of 2.0 is refused at `install`.
The type then says that `refund` may be missing. Get the service with what
`range` gives, in place of `yield* Pay`.

Everything else needs a new major version. That is a new service: its id ends
with `@3`, and one plugin may provide both. The host sees names and types, not meanings: euros in place of
cents are a break that it cannot find. The full rules are in
[core 26](../../references/core/behaviors/26-versioned-contracts.md).

## Events

### Declaring an event

The plugin that dispatches an event exports its key, and those that listen import it.
When both are in one repository, the type of the payload is enough:
`Event.emit<Invoice>("billing/invoice-posted")`.

When they are packages that are released on their own, each may bring another copy
of the key. Give the event a version and schemas, as you give a service a
[contract](#versions-of-a-service):

```ts product
// paid.ts
import { Bridger, Event, Plugin } from "@bridger/core"
import { Console, Effect, References, Schema } from "effect"

// As the package that listens has it
const Paid = Event.parallel("example/paid", { version: "1.0.0", payload: Schema.Struct({ id: Schema.String }) })
const ledger = Plugin.define({ id: "example/ledger", requires: [Bridger.Events] }, Effect.fnUntraced(function* () {
  const events = yield* Bridger.Events
  yield* events.on(Paid, ({ id }) => Console.log(`${id} is paid`))
}))

// As the package that dispatches has it: a later version, with a field that may be missing
const NewPaid = Event.parallel("example/paid", {
  version: "1.1.0",
  payload: Schema.Struct({ id: Schema.String, note: Schema.optionalKey(Schema.String) })
})

await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install(ledger)
  yield* host.use(Bridger.Events, (events) => events.parallel(NewPaid, { id: "a-1", note: "thank you" }))
})).pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

```text output of paid.ts
a-1 is paid
```

Two keys of one id hear each other when their schemas fit; the rules are those of the
table [above](#versions-of-a-service), but what a listener answers must be the same on both
sides. Without a version, or when the schemas do not fit, two keys of one id are a
mistake that the host reports.

Let both say so in their definitions, the one with `listens: [Paid]` and the other with
`emits: [NewPaid]`. A version that does not fit is then refused with `IncompatibleEvent` when the
second is installed, and not found by whoever sends the event. For a change that does not fit, give the event a new id.

### Which kind of event

An event is declared by the one way in which it is dispatched. Choose by what
the caller needs back:

| The caller wants to | Declare | Listeners run | When a listener fails |
| ------------------- | ------- | ------------- | --------------------- |
| tell others, and go on | `Event.emit` | at the same time; nobody waits | it is reported to the host, and the caller does not notice |
| know whether anyone objects | `Event.check` | one after the other, up to the first that fails | the caller gets that failure |
| have the first answer | `Event.ask` | one after the other, up to the first answer | the caller gets that failure |
| have every answer, or wait until all are done | `Event.parallel` | at the same time | the caller gets the first failure, once all have ended |
| let others do something around an operation, stop it, or change its result; what was dispatched stays as it is | `Event.waterfall` | around the operation, each inside the one before | the operation fails |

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

const listener = Plugin.define({ id: "example/listener", requires: [Bridger.Events], listens: [MayPost] }, Effect.fnUntraced(function* () {
  const events = yield* Bridger.Events
  yield* events.on(MayPost, ({ total }) => total > 250 ? Effect.fail("over 250") : Effect.void)
  yield* events.on(DueIn, ({ customer }) => Effect.succeed(customer === "ada" ? Option.some(60) : Option.none()))
  yield* events.on(Links, ({ customer }) => Effect.succeed(`/customers/${customer}`))
  yield* events.on(Links, () => Effect.succeed("/ledger"))
  yield* events.around(Post, (_, next) => Effect.map(next, (number) => `2026-${number}`))
  yield* events.on(Posted, ({ customer }) => Effect.andThen(Effect.sleep("20 millis"), Console.log(`mail to ${customer}`)))
}))

const post = (host: Bridger.Host, invoice: Invoice) => host.use(Bridger.Events, Effect.fnUntraced(function* (events) {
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
(unless [a rule is missing](#letting-other-plugins-refuse)),
`ask` answers `Option.none()`, `parallel` gives an empty list, and `waterfall`
runs the operation as it is.

**A listener that hangs holds up whoever dispatches**, for every kind but `emit`.
Give the event a `timeout`, such as `Event.check("billing/posting", { timeout: "5 seconds" })`,
to limit what each listener may take for itself; the time inside `next` does not
count. Then the dispatch ends with a defect that names the plugin, and a `check`
lets nothing pass. `Effect.timeout` around the dispatch is enough only while every
listener can be interrupted: one that cannot keeps you waiting until it ends. With
a `timeout` on the event you wait a second longer at most. The call you left
behind runs on and holds its plugin. Once 64 calls of one listener do so
(`limits.listenerConcurrency`), the next dispatch fails at once, until one ends.

An event is not always the right tool:

- **To know how an operation ended, and change nothing:** `events.observe` on a
  `waterfall` event.
- **To hear every objection, with names and a time limit:** `Proposals.decide`,
  in [Take one decision with several plugins](./cookbook/02-decision.md).
- **To change what one service does:** [an extension
  point](#letting-other-plugins-extend-a-service).
- **To follow plugins as they start, stop and fail:** `host.events`, which is
  not this bus.

**A loop through an event is yours to end.** A build says that something is wrong,
a listener restarts the plugin, and the build says it again. The host stops a loop
of events inside events (`limits.emitDepthCap`), but not this one: each restart is
a new run, and looks like that of a supervisor whose upstream is down. The same
holds for a listener that installs another plugin, or starts the work again that
told it. Nobody is warned. Restarts show in the `activation` of the plugin, which
keeps rising, and in the audit trail; work that only starts itself again shows in
neither. So wait between two tries, and give up at some point:

```ts product
// supervisor.ts
import { Bridger, Event, Plugin } from "@bridger/core"
import { Effect } from "effect"

/** Another plugin says that it cannot go on. */
export const Down = Event.emit<{ readonly id: string }>("example/down")

export const supervisor = Plugin.define({
  id: "example/supervisor",
  requires: [Bridger.Events, Bridger.Host]
}, Effect.fnUntraced(function* () {
  const events = yield* Bridger.Events
  const host = yield* Bridger.Host
  const tries = new Map<string, number>()
  yield* events.on(Down, ({ id }) => Effect.suspend(() => {
    const n = (tries.get(id) ?? 0) + 1
    tries.set(id, n)
    return n > 5 ? Effect.logError(`${id} is down, and 5 restarts did not help`)
      : Effect.andThen(Effect.sleep(`${n} seconds`), host.plugin(id).restart())
  }))
}))
```

Forget the count once the plugin is well again. If only a part of the plugin has to
run again, you need no event: use `background` with `onFailure: "restart"` and a
`schedule`.

**Background work, `start` and a listener of `emit` have no current span at first:**
they stay in the trace of their cause, but hold only its ids. `Effect.withSpan`
around the work gives it a span for `Effect.annotateCurrentSpan` and for its log lines.

And do not install a plugin from a listener that a build waits for: the
build keeps its place meanwhile, and once `limits.concurrency` of them do so, all
stand still until `timeouts.build` fails them.

### Letting other plugins refuse

A `check` event is a rule. Each plugin that listens lets the action pass, or
fails, and then it does not happen:

```ts product
// posting.ts
import { Effect, References } from "effect"
import { Bridger, Event, Plugin } from "@bridger/core"

export const Posting = Event.check<{ readonly total: number }, string>("example/posting", { requiredFrom: ["example/limits"] })

export const limits = Plugin.define({
  id: "example/limits",
  requires: [Bridger.Events],
  listens: [Posting]
}, () => Effect.flatMap(Bridger.Events, (events) =>
  events.on(Posting, ({ total }) => total > 250 ? Effect.fail("over the limit of 250") : Effect.void)))

const post = (host: Bridger.Host, total: number) => host.use(Bridger.Events, (events) => events.check(Posting, { total })).pipe(
  Effect.match({ onSuccess: () => `${total} is posted`, onFailure: (why) => typeof why === "string" ? why : why.message }))

await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  console.log(yield* post(host, 100))
  yield* host.install(limits)
  console.log(yield* post(host, 100))
  console.log(yield* post(host, 300))
})).pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

```text output of posting.ts
event example/posting lacks a rule that has to be heard: plugin example/limits is not installed
100 is posted
over the limit of 250
```

**A rule refuses by failing, and returns nothing.** One that returns a value, such
as `Effect.succeed(total <= 250)`, does not compile. In code that is not typed it
ends the `check` with a defect, so nothing passes by mistake.

**A rule that is installed is never passed over.** `listens` of the definition says
that the plugin has one; without it the rule is refused. While that plugin has failed, or waits
for something, `check` fails with `RuleMissing`, which names it and says why. A
[lazy](./lazy-plugins.md) plugin is started and asked first. When an operator removes the plugin or
turns it off, its rule no longer counts. The close of the host is no such request: from then on
`check` fails with `RuleMissing` for each rule that has stopped. If your cleanup has to ask a rule, require
a service of the plugin that has it, so that it stops after yours.

`requiredFrom` names the plugins that the event cannot do without, installed or
not. Leave it out for rules that an application may or may not have: `check`
succeeds when nobody has one.

When you need every objection at once, a time limit, or rules with a version of
their own, ask them with `Proposals.decide`: [Take one decision with several
plugins](./cookbook/02-decision.md).

## How one plugin works with another

| You want | Use |
| -------- | --- |
| to call what another plugin does | its service: `requires`, or `optional` when you can do without |
| to tell others that something has happened | an event with [`emit`](#which-kind-of-event) |
| to let others refuse an action | a `check` event; [`Proposals.decide`](./cookbook/02-decision.md) for packages of others, all reasons at once and a time limit |
| to let others add to a list, such as a menu | a [registry](./cookbook/04-registry-page.md) |
| to let others change what your service does | [`Extensible`](#letting-other-plugins-extend-a-service) |
| one of several implementations for each call | [`Broker`](./cookbook/03-contract-adapter.md) |
| to change a service for the plugins of your application, whatever its owner wants | an [interception](./hosting-guide.md#wrapping-a-service-for-every-plugin), which only the application gives |
| to let others wrap one step of your own, and get its result | a `waterfall` event |

Begin with the first that fits. The later ones do more, and ask more of whoever uses them.

## Letting other plugins extend a service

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
// The key of the extension point follows from that of the service
const PricesExtensions = Extensible.pointOf(Prices)

const prices = Plugin.define({ id: "example/prices", provides: { prices: Prices, extensions: PricesExtensions } }, Effect.fnUntraced(function* () {
  const { registry, service } = yield* Extensible.make(Prices, () => ({ priceOf: () => Effect.succeed(100) }))
  return { prices: service, extensions: registry }
}))

const discount = Plugin.define({ id: "example/discount", requires: [PricesExtensions] }, Effect.fnUntraced(function* () {
  const extensions = yield* PricesExtensions
  yield* extensions.add("discount", { priceOf: (next, item) => Effect.map(next(item), (price) => price * 0.9) })
}))

await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.reconcile("shop", [{ plugin: prices }, { plugin: discount }])
  const price = host.use(Prices, (service) => service.priceOf("book"))
  console.log(yield* price)
  yield* host.plugin("example/discount").remove()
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
tenant's calls.

**A method that calls another of its own service** gets that as it was, without the extensions. To get it as it is extended, call it on
what `Extensible.make` hands you: `Extensible.make(Prices, (prices) => ({ priceOf, totalOf: (items) => sumOf(items, prices().priceOf) }))`. Else a discount shows in
the price and not in the total.

When the owner of the service does not offer this, the application can. `Extensible.opening(Prices)`
gives an `interception` for `mandatoryInterceptions` of the host, and the `registry`, which
the application provides in its `base` under `Extensible.pointOf(Prices)`. For the plugins that extend, it is all the same, but that the
owner's own calls between its methods stay without them. A
plugin alone cannot open the service of another.

When an extension has a bug, the caller gets that error as if it were the service's.
The log says whose it is: `extension discount of example/Prices, from plugin
example/discount, failed in priceOf`. One that hangs holds up its callers. Give
`Extensible.make` a `stepTimeout` to limit what each may take for itself; the time
inside `next` does not count.

If the plugins come from packages of their own, give `Extensible.make` the
[contract](#versions-of-a-service) in place of the key, and `Extensible.pointOf` too: the
extension point then has the version of the contract. An extension then says what it was
written for, with `add(id, extension, { extends: PricesContract })`, and is
refused with `IncompatibleContract` if a method that it changes has other
schemas now. Name these methods in the key too, `Extensible.pointOf(PricesContract, { members: ["priceOf"] })`: the host then
compares them before anything stops, when the owner is replaced by a newer version.

An extension that must not be missing, such as a tax, is named by the owner: `Extensible.make(Prices, own, { required: ["tax"] })`. Any plugin can add one with that id; to rely on one plugin, name that: `{ requiredFrom: ["example/taxes"] }`.
While it is not there, every call is a defect that says so.

## For which tenant

A service that serves several [tenants](./hosting-guide.md#tenants) asks for whom it is called: `yield* CurrentRealm.get`
inside the method. It is "acme" for everything that runs in `acme.use(Orders, …)`, whoever makes that call, and else the realm of the
plugin that calls. Without tenants it is "default". Registries, brokers and `Proposals.decide` go by the same realm: the rules of acme count for it.
Work that a plugin does for itself, in `start`, a listener or `asSelf`, is for its own realm. `CurrentPlugin.get` says which plugin calls, and nothing for the application.

## Adding to a list

A menu, a set of routes or a list of settings pages is a `ContributionRegistry`:
[Contribute a page to a registry](./cookbook/04-registry-page.md).

## Installing it

How an application installs, configures, replaces and watches plugins is in
[Hosting plugins](./hosting-guide.md).

## Seeing a method in a trace

The host makes a span, `bridger.lease`, for each use of a service. It names the service and not
the method. Give a method that takes several steps a span of its own with `Effect.fn`:

```ts product
// traced.ts
import { Bridger, Plugin } from "@bridger/core"
import { Console, Context, Effect, Option, References, Tracer } from "effect"

class Orders extends Context.Service<Orders, {
  readonly place: (id: string) => Effect.Effect<string>
}>()("example/Orders") {}

const orders = Plugin.define({ id: "example/orders", provides: { orders: Orders } }, () => Effect.succeed({
  orders: {
    place: Effect.fn("Orders.place")(function* (id) {
      yield* Effect.withSpan(Effect.void, "sql")
      return `order ${id}`
    })
  }
}))

// Instead of this, an application has the tracer of its platform
const spans: Array<Tracer.Span> = []
const tracer = Tracer.make({
  span: (options) => {
    const span = new Tracer.NativeSpan(options)
    spans.push(span)
    return span
  }
})
const pathOf = (span: Tracer.AnySpan): string => span._tag === "ExternalSpan" ? span.spanId
  : Option.match(span.parent, { onNone: () => span.name, onSome: (parent) => `${pathOf(parent)} > ${span.name}` })

await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install(orders)
  yield* Effect.withTracer(host.use(Orders, ({ place }) => place("a-1")), tracer)
  yield* Console.log(spans.map(pathOf).join("\n"))
})).pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

```text output of traced.ts
bridger.lease
bridger.lease > Orders.place
bridger.lease > Orders.place > sql
```

A method of one line needs none: the span of the host says enough.

## Testing

Test a plugin in a host of its own, with a `base` that provides what it
requires; write a small plugin for that only when it has to come and go in the test. [Bridger in 5 minutes](./bridger-in-5-minutes.md#4-test-one-plugin)
has an example that runs. Under `it.effect` time stands still: move it with
`TestClock.adjust` when the plugin sleeps, retries or has a timeout.

A listener of an `emit` event runs beside whoever emits, and neither `emit` nor
`awaitIdle` waits for it. Let the test wait for what the listener does:

```ts product
// listener.test.ts
import { Bridger, Event } from "@bridger/core"
import { expect, it } from "@effect/vitest"
import { Deferred, Effect } from "effect"

const Added = Event.emit<{ readonly title: string }>("example/task-added")

it.effect("hears of a new task", () => Effect.scoped(Effect.gen(function* () {
  const heard = yield* Deferred.make<string>()
  const host = yield* Bridger.make()
  // It listens until the scope of the test ends
  yield* host.use(Bridger.Events, (events) => events.on(Added, ({ title }) => Deferred.succeed(heard, title)))
  yield* host.use(Bridger.Events, (events) => events.emit(Added, { title: "a" }))
  expect(yield* Deferred.await(heard)).toBe("a")
})))
```

## Big or rarely used plugins

A host can install a plugin without its code and load it when something needs
it: [lazy plugins](./lazy-plugins.md).

Change log: 2027-01-02 — `afterPublish` and `whenSuperseded` (CCR-BR-221). 2027-01-01 — `acquire` of `Plugin.Runtime` (CCR-BR-213). 2026-12-31 — the examples follow `install`, which waits, and `configFrom` (CCR-BR-171). 2026-12-29 — rewritten against `packages/core` and `packages/kit`; the page was written for the prototype. Contracts, lazy plugins, hook points, `host.plan`, `ctx.use`, the test harness and the command line moved to [planned](./planned.md). Older entries are in the history of this file. 2026-12-29 — `Plugin.define` in place of the kit's `definePlugin`, and `Plugin.fromLayer` for a layer (CCR-BR-124). 2026-12-30 — new sections on [replacing a plugin with a way back](./hosting-guide.md#replacing-a-plugin-with-a-way-back) and on [the kinds of event](#which-kind-of-event). 2026-12-30 — what an application does moved to [Hosting plugins](./hosting-guide.md); `checkHealth` in place of `health`.
