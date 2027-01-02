# Hosting plugins

Status: **runs.** The blocks of this page are the files of one program.
[`scripts/guides.test.ts`](../../scripts/guides.test.ts) compiles them against
`packages/core`, runs them, and compares what they print.

This guide is for whoever builds an application out of plugins and runs it. How to
write one is in the [plugin author guide](./plugin-author-guide.md).

Which call do you need?

| You want to | Call |
| ----------- | ---- |
| have exactly these plugins, now and after each change of the list | [`reconcile`](#bringing-a-host-to-a-list-of-plugins) |
| add a single plugin | `install` |
| change, restart, inspect or remove a single plugin | `host.plugin(id)`, and on that [`replace`](#replacing-a-plugin-with-a-way-back), `reconfigure`, `restart`, `inspect`, `remove` |
| wait until some plugins run, or learn why they do not | `requireActive`; `reconcile` does it for its list |
| wait until nothing changes any more, whatever became of it | `awaitIdle` |
| use a service of a plugin | `use` for a call, `lease` for as long as a scope lasts |
| keep the application running until it is told to stop | [an application that stays up](#an-application-that-stays-up) |
| give each customer plugins of their own | [`realms.open`](#tenants) |
| see what is there, and why | [`snapshot`, `inspect`](#inspecting-a-host) |
| know what the host records, or let changes go on after records were lost | [`audit`](#attribution-and-audit) |

`host.plugin(id)` looks nothing up: it stands for whatever has the id when you use it. The handle that `install` gives
has the same calls, and stands for that installation alone, never for a later plugin of the same id.

**`install` waits until the plugin runs, and the order of several does not matter.** It fails when the plugin cannot be
installed, as when its id is taken, and with `NotActive` when it does not start. One that needs a service that nobody provides yet
waits for it, and `install` ends: **that it has succeeded does not say that the plugin runs.** Once all calls of `install` have ended, every
plugin that can run does. Whether one does is told by `requireActive`, of the host or of the handle that `install` gives. For plugins that belong together, `reconcile` checks that all of them run.
`host.plugin(mailer)`, with the definition in place of the id, lets the compiler check the configuration of a `reconfigure`; of an id it knows nothing.

### What each call waits for

| Call | Ends when |
| ---- | --------- |
| `install`, `enable` | the plugin runs, or waits for a service that nobody provides yet |
| `reconcile` | the listed plugins run |
| `replace`, `restart`, `reconfigure`, `retry` | the plugin runs, and those that need it have started again, or cannot |
| `remove`, `disable` | the plugin has stopped, and those that need it |

Each of these but `install`, `enable` and `retry` stops a plugin that ran, and what that had in memory is gone.

**When the plugin does not run afterwards, the call fails**: a list with `ListNotApplied`, the others with `NotActive`, which
names the plugin and says why. So it does when the plugin runs and another one, which ran just before the change was made (after any approval), cannot run with it. The change stays made. With `onFailure: "report"` the call ends as soon as the change is made
and says nothing of the builds: for code that the plugin itself waits for, or that looks later.

```ts product
// waiting.ts
import { Bridger } from "@bridger/core"
import { Console, Effect, References } from "effect"
import { Mailer, mailer } from "./plugins.js"

await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  const { reconfigure } = yield* host.install(mailer, { config: { host: "old.example", retries: 1 } })

  // `host` is not volatile, so this stops the plugin and starts it again
  yield* reconfigure({ config: { host: "new.example", retries: 1 } })
  yield* Console.log(yield* host.use(Mailer, ({ send }) => send("ada")))
})).pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

```text output of waiting.ts
to ada by new.example, 1 tries
```

With `onFailure: "report"`, what follows may come before the service does, and `use` fails with `ServiceUnavailable`.

**A request that must not see a replacement waits for the service itself:**
`host.use(Mailer, ({ send }) => send("ada"), { waitFor: "5 seconds" })`. It waits while the plugin is on its way, for so long at
most, and fails at once when its plugin has failed, is turned off or sleeps. When no plugin provides the service at all it waits too, as one may be on its way in. `useAll` and
`lease` take the same. The `timeout` of `use` is another limit: that of the callback, once it has the service.

**Do not keep a service beyond the callback of `use`.** The plugin may be replaced at any time, and a
call of what it had provided is then a defect, `ServiceEnded`. Call `use` each time, or hold the
service with `lease`.

## The plugins of the example

```ts product
// plugins.ts
import { Bridger, Event, Plugin } from "@bridger/core"
import { Console, Context, Effect, Schema } from "effect"

export class Logger extends Context.Service<Logger, { readonly log: (message: string) => Effect.Effect<void> }>()("example/Logger") {}
export class Database extends Context.Service<Database, { readonly rows: Map<string, string> }>()("example/Database") {}
export class Reader extends Context.Service<Reader, { readonly read: (id: string) => Effect.Effect<string | undefined> }>()("example/Reader") {}
export class Writer extends Context.Service<Writer, { readonly write: (id: string, text: string) => Effect.Effect<void> }>()("example/Writer") {}
export class Mailer extends Context.Service<Mailer, { readonly send: (to: string) => Effect.Effect<string> }>()("example/Mailer") {}
export const OrderPlaced = Event.parallel<{ readonly id: string }>("example/order-placed")

export const logger = Plugin.define({ id: "example/logger", provides: { logger: Logger } }, () =>
  Effect.succeed({ logger: { log: (message) => Console.log(`log: ${message}`) } }))

export const database = Plugin.define({ id: "example/database", provides: { database: Database } }, () =>
  Effect.acquireRelease(
    Effect.sync(() => ({ database: { rows: new Map<string, string>() } })),
    () => Console.log("database closed")
  ))

export const store = Plugin.define({ id: "example/store", requires: [Database], provides: { reader: Reader, writer: Writer } }, () =>
  Effect.map(Database, ({ rows }) => ({
    reader: { read: (id) => Effect.sync(() => rows.get(id)) },
    writer: { write: (id, text) => Effect.sync(() => { rows.set(id, text) }) }
  })))

export const audit = Plugin.define({ id: "example/order-audit", requires: [Bridger.Events, Logger] }, Effect.fnUntraced(function* () {
  const events = yield* Bridger.Events
  const { log } = yield* Logger
  yield* events.on(OrderPlaced, (order) => log(`order ${order.id}`))
}))

export const mailer = Plugin.define({
  id: "example/mailer",
  provides: { mailer: Mailer },
  config: Schema.Struct({ host: Schema.String, retries: Schema.Number }),
  volatile: ["retries"]
}, ({ config, current }) => Effect.succeed({
  mailer: { send: (to) => Effect.map(current, ({ retries }) => `to ${to} by ${config.host}, ${retries} tries`) }
}))

export const notifier = Plugin.define({ id: "example/notifier", optional: [Mailer] }, Effect.fnUntraced(function* () {
  const { whenAvailable } = yield* Plugin.Runtime
  yield* whenAvailable({ mailer: Mailer }, ({ mailer }) => Effect.andThen(
    Effect.addFinalizer(() => Console.log("mail is off")),
    Effect.flatMap(mailer.send("ada"), (text) => Console.log(`mail is on: ${text}`))
  ))
}))
```

## Bringing a host to a list of plugins

```ts product
// main.ts
import { Bridger, CurrentCorrelation, type Actor } from "@bridger/core"
import { Console, Effect, References } from "effect"
import { audit, database, logger, Mailer, mailer, notifier, OrderPlaced, Reader, store, Writer } from "./plugins.js"

const deployBot: Actor = { id: "deploy-bot", kind: "service" }

const program = Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make({ attribution: { require: true } })
  const context = { actor: deployBot, reason: "release 1.4" }

  // Every record of the run carries this correlation id
  const report = yield* host.reconcile("app", [
    { plugin: store },
    { plugin: database },
    { plugin: audit },
    { plugin: logger },
    { plugin: notifier },
    { plugin: mailer, config: { host: "smtp.example", retries: 2 } }
  ], { context }).pipe(CurrentCorrelation.with("release-1.4"))
  yield* Console.log(`${report.installed.length} installed`)

  yield* host.use(Writer, ({ write }) => write("a-1", "two chairs"))
  yield* Console.log(yield* host.use(Reader, ({ read }) => read("a-1")))
  yield* host.use(Bridger.Events, (events) => events.parallel(OrderPlaced, { id: "a-1" }))

  yield* host.plugin(mailer).reconfigure({ config: { host: "smtp.example", retries: 5 }, context })
  yield* Console.log(yield* host.use(Mailer, ({ send }) => send("bob")))

  yield* host.plugin("example/logger").remove({ context })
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
6 installed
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
if it can do without any setting. `reconfigure` and `replace` take `config` too, with all of the new
configuration. There the plugin may already have one of its own, and must
not lose it unnoticed, so without `config` the call has to say where it comes from:
`configFrom: "source"` goes back to the source. For `replace`, `configFrom: "current"` keeps
what the plugin has; when that does not fit the new version the call fails before
anything stops. `configFrom` of `inspect` says whether a plugin has one of its own.

### Where configuration comes from

A plugin that needs a setting and has none is installed all the same, and is then `failed` with
`ConfigInvalid`: **the compiler cannot tell that it is missing**, as it may come from the source of the host.
That is the option `config` of `Bridger.make`, asked for each plugin without a configuration of its own:

- **a function** gets `{ id, realm }`, and returns an effect of the settings, such as those of a file or of a tenant;
- **a `ConfigProvider`** of Effect, which is read under the id of the plugin.

```ts product
// source.ts
import { Bridger, type ConfigSource } from "@bridger/core"
import { ConfigProvider, Console, Effect, References } from "effect"
import { mailer, Mailer } from "./plugins.js"

const send = (config: ConfigSource) => Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make({ config })
  yield* host.install(mailer)
  yield* Console.log(yield* host.use(Mailer, ({ send }) => send("ada")))
}))

const settings: Record<string, unknown> = { "example/mailer": { host: "smtp.file", retries: 2 } }
await Effect.runPromise(send(({ id }) => Effect.succeed(settings[id])).pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))

// One variable for each setting: the id of the plugin, then the field, with "_" between them
const env = ConfigProvider.fromEnv({ env: { "example/mailer_host": "smtp.env", "example/mailer_retries": "3" } })
await Effect.runPromise(send(env).pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

```text output of source.ts
to ada by smtp.file, 2 tries
to ada by smtp.env, 3 tries
```

A shell cannot set a variable with a `/` in its name. Give the plugin an id without one, or read the
environment in a function, which can take the names that you like.

`reconcile` brings the host to a list: it installs what is missing, replaces
what changed, and removes only what the list of this name installed earlier. **Two parts of an
application that each apply a list give it a name each:** with one name for both, each removes what only the other names. The order
of the list does not matter for what starts when.

What happens when something is not as the list wants it is for `onFailure` to say:

| `onFailure` | The other changes | The call |
| ----------- | ----------------- | -------- |
| `"fail"`, the default | are made | waits until the listed plugins run, and fails when one does not |
| `"undo"` | are taken back | waits the same, and fails |
| `"report"` | are made | does not wait and does not fail; read `rejected` of the report |

It fails with `ListNotApplied`, which says all of it at once: in `report.rejected` the entries that were refused, in `inactive`
the plugins that do not run, each with why, as in "plugin example/mailer failed: no route to host", and in `report` all
that was changed and stays, also what was removed. What is disabled or lazy does not count. Do not ask `requireActive` in place of that:
**after a refused upgrade the old version still runs**, so that succeeds.
`timeout` limits the wait. Without it the call ends when none of the plugins changes by itself any more.

The same list again does not start a plugin that has failed: a loop that applies it
every minute would repeat the same failing build. With `retryFailed: true` it does.

`"undo"` is for a plugin that takes over from another, as when `sqlite-db` leaves the list and
`pg-db` comes. If one fails, had failed already, or needs a service that nobody provides, the call takes every change back, so the old provider and what needs it run
again, and it fails with `ApplyRolledBack`. `PartialApply` names what could not
be taken back. Plugins that had stopped start afresh, and what one has done
outside the program, such as a migration, stays done.

`"report"` is for a page or a loop that shows what is wrong and goes on. A plugin whose build fails is installed all the same, so it is in `installed`:
the report tells what was changed, not what runs.

## Showing a change before it is made

`host.plan` takes the same list and answers what `reconcile` would do with it now. It changes nothing, records nothing and asks no gate,
so a program can show the answer to a person, or store it until somebody agrees:

```ts product
// planning.ts
import { Bridger, ReconcilePlan } from "@bridger/core"
import { Console, Effect, References, Schema } from "effect"
import { database, logger, mailer, store } from "./plugins.js"

await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.reconcile("app", [{ plugin: database }, { plugin: logger }, { plugin: mailer, config: { host: "smtp.example", retries: 2 } }])

  const list = [{ plugin: database }, { plugin: store }, { plugin: mailer, config: { host: "smtp.example", retries: 5 } }]
  const plan = yield* host.plan("app", list)
  for (const { actions, configChange, target } of plan.entries) yield* Console.log(`${actions.join(", ")} ${target.id} ${configChange?.paths.join() ?? ""}`.trim())

  const stored = yield* Schema.encodeEffect(Schema.toCodecJson(ReconcilePlan))(plan)
  yield* Console.log(JSON.stringify(stored).includes("smtp.example") ? "it has a value" : "it has no value of a configuration")

  // Later, once somebody has agreed to it. Meanwhile somebody else has removed a plugin.
  yield* host.plugin(logger).remove()
  const agreed = yield* Schema.decodeUnknownEffect(Schema.toCodecJson(ReconcilePlan))(stored)
  yield* host.reconcile("app", list, { expect: agreed }).pipe(Effect.catchTag("PlanStale", (stale) => Console.log(stale.message)))
  yield* host.reconcile("app", list, { expect: yield* host.plan("app", list) })
  yield* Console.log("applied as planned")
})).pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

It prints:

```text output of planning.ts
remove example/logger
install example/store
reconfigure example/mailer retries
it has no value of a configuration
the plan is stale: plugin example/logger: was to be changed and is not in it
applied as planned
database closed
```

Each entry also says which version goes and which comes (`expected`, `incoming`), who stops with the plugin (`stops`), what a new manifest asks for besides
(`consentDiff`), and whether the change can be taken back (`reversibility`). `rejected` has what is already known to be wrong, and `reasonRequiredFor` the operations
for which the call will need a `reason`.

**Apply it with `expect`.** `reconcile` then does what the plan says or nothing: when it would do anything else by now, it fails with [`PlanStale`](./error-catalog.md#planstale),
which names every difference. Give it the same list and options as `plan`, and make a new plan to have that agreed to. What others do to plugins that the list does not touch makes no plan stale.

**A plan is no approval.** The [gate](#asking-for-approval) is still asked about each change, and a build can still fail. Two things a plan cannot see:

- **Other code under the same version.** It tells definitions apart by `meta.version` and `meta.digest`. Give each definition a digest, or have your gate refuse an `install` and a `replace` without one.
- **Another value in the same field.** A plan names the field of a configuration that changes, and never its value.

**After a restart a plan is stale,** as it is that of one run of the host. When approvals have to outlive a deployment, plan with `from`, the list that is in place, and store both lists with the plan. After the restart make
the plan again with the same two lists, and compare the two:

```ts product
// after-a-restart.ts
import { Bridger, mismatchesAcrossRuns, Plugin, type DesiredPlugin, type ReconcilePlan } from "@bridger/core"
import { Console, Effect, References, Schema } from "effect"

const greeter = Plugin.define({
  id: "example/greeter", requires: [], provides: {},
  config: Schema.Struct({ greeting: Schema.String }),
  meta: { version: "1.0.0", digest: "sha256-1f0c" }
}, () => Effect.void)
const greeting = (greeting: string): ReadonlyArray<DesiredPlugin> => [{ plugin: greeter, config: { greeting } }]
const from = greeting("Hello"), list = greeting("Good morning")

/** One run of the program, that brings back the list which is in place. */
const run = <A, E>(inPlace: ReadonlyArray<DesiredPlugin>, work: (host: Bridger.Host) => Effect.Effect<A, E>) => Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.reconcile("app", inPlace)
  return yield* work(host)
})).pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))

const agreed = await run(from, (host) => host.plan("app", list, { from }))
const applying = (agreed: ReconcilePlan) => Effect.fnUntraced(function* (host: Bridger.Host) {
  const now = yield* host.plan("app", list, { from }), differs = mismatchesAcrossRuns(agreed, now)
  if (differs.length > 0) return yield* Console.log(`not applied: ${differs.map(({ reason }) => reason).join("; ")}`)
  yield* host.reconcile("app", list, { expect: now })
  yield* Console.log("applied as agreed")
})
await run(from, applying(agreed))
// Another change was applied first: the same field would change, but not from what it was then.
await run(greeting("Hi"), applying(agreed))
```

It prints:

```text output of after-a-restart.ts
applied as agreed
not applied: the host is not as the list `from` says
```

With `from` the host says whether it is as that list says, values included, and that is what makes the two plans comparable. Each plugin that changes needs a `meta.digest`. Compare only once your plugins are
back: until then the list is not in place. [The order desk](../../examples/order-desk/src/changes.ts) stores its changes and applies them like this.

With `onFailure: "undo"`, what cannot be taken back (`irreversible`) goes last where the order is free, and only once all before it is seen to run.

## Replacing a plugin, with a way back

**A replacement starts empty, and so does the old version when it comes back.** What a plugin keeps in memory goes with each stop:
[keep it in a plugin of its own](./cookbook/06-keep-state.md).

`replace` stops the old version before it starts the new one. Should that fail,
the call fails with `NotActive`, the plugin is `failed` and the old version stays gone. Name what to go back to in `rollback`:

```ts product
// replacing.ts
import { Bridger, Plugin } from "@bridger/core"
import { Console, Effect, References, Schema } from "effect"
import { Database, Mailer } from "./plugins.js"

const mailer = (version: string, connect: Effect.Effect<void, Error>) => Plugin.define({
  id: "example/mailer",
  provides: { mailer: Mailer },
  config: Schema.Struct({ host: Schema.String }),
  meta: { version }
}, ({ config }) => Effect.as(connect, { mailer: { send: (to) => Effect.succeed(`${version} writes to ${to} by ${config.host}`) } }))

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
  const state = Effect.map(host.plugin("example/mailer").inspect, (mailer) => `the mailer is ${mailer.state}`)
  yield* host.install(old, { config: { host: "smtp.example" } })

  // The new version keeps the configuration. Waits for it, and puts the old one back when it fails
  yield* host.plugin("example/mailer").replace(broken, { configFrom: "current", rollback: old }).pipe(
    Effect.catchTag("ReplaceRolledBack", ({ message, rollback }) => Console.log(`${rollback.state}: ${message}`)))
  yield* Console.log(yield* host.use(Mailer, ({ send }) => send("ada")))

  // Without rollback the call fails too, and the plugin stays as it is
  yield* host.plugin("example/mailer").replace(broken, { configFrom: "current" }).pipe(
    Effect.catchTag("NotActive", ({ message }) => Console.log(message)))
  yield* Console.log(yield* state)

  // A version that needs what nobody provides does not start either
  yield* host.plugin("example/mailer").replace(old, { configFrom: "current" })
  yield* host.plugin("example/mailer").replace(unmet, { rollback: old }).pipe(
    Effect.catchTag("ReplaceRolledBack", ({ message }) => Console.log(message)))
  yield* Console.log(yield* state)
})).pipe(Effect.provideService(References.MinimumLogLevel, "None")))
```

```text output of replacing.ts
restored: plugin example/mailer failed and was rolled back: no route to host
1.0.0 writes to ada by smtp.example
plugin example/mailer failed: no route to host
the mailer is failed
plugin example/mailer did not start and was rolled back: it waits for example/Database, which nobody provides
the mailer is active
```

- **The call fails even when the way back worked.** `ReplaceRolledBack` says why
  the new version failed. Its `rollback.state` is `restored` when the old one
  runs again, or `failed`, with a `message`, when that could not be done.
- **The old version has its state back,** if it has a `handoff`: what it had in memory as it stopped. That holds as long as the new version has not
  run. Once it has, others have used it, and what goes back is what the new version hands on. `onFailure: "undo"` of a list does the same.
- **It covers a version that fails to start, and one that cannot.** If the new
  version requires a service that nobody provides, or whose provider has failed, the old one comes
  back too. The call waits for a provider that is still starting.
- **It covers what the new version breaks.** If it starts, but a plugin that ran before cannot run
  with it, the old version comes back and that plugin is started again. A plugin that had failed before stays as it was.
- **The old version starts afresh.** What it held in memory is gone ([keep it in
  a plugin of its own](./cookbook/06-keep-state.md)), and what the new one did
  outside the program, such as a migration, stays done.
- **The plugin's configuration comes back.** The old version gets what the
  plugin was configured with before the call, also when you build that version
  again. If its schema refuses that configuration, the call fails with
  `ConfigInvalid` and nothing stops.
- **Plugins that need this one are back too.** The call waits until each of them
  runs again, has failed, or waits for something else, so you can use them right
  after it. That none of them is left behind, also because the new version no longer provides what it
  needs, only `requireActive([mailer], { dependents: true })` says.

For several plugins that have to change together, use `reconcile` with
`onFailure: "undo"`, as above.

## Several plugins under one name

`Plugin.group` makes one plugin of several, to install, disable, restart and
remove together. Each member is an entry like those of a list, and may have
its `config`:

```ts product
// messaging.ts
import { Plugin } from "@bridger/core"
import { logger, mailer } from "./plugins.js"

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

## When a plugin does not stop

A plugin stops once nobody uses it any more. `remove`, `replace` and the others wait for that, 30 seconds unless
`timeouts.drain` or their `drain` says otherwise, and then fail with `DrainTimeout`. Its message and its `holders` name who still
has the plugin: another plugin, the application, or a listener of its own that still runs. `host.plugin(id).inspect` has the same
`holders` at any time. What becomes of the stop then is for `onDrainTimeout`:

| `onDrainTimeout` | When the time is up |
| ---------------- | ------------------- |
| `"abort"` | nothing has happened: the plugin goes on as before. The default |
| `"park"` | it takes no new calls, and waits for the next `remove`, `replace` or `abort` |
| `"revoke"` | the calls that still run are interrupted, and the plugin stops |

An interrupted call may take as long to end as a cleanup may, `timeouts.close`. One that does not, because it cannot be
interrupted, leaves the plugin parked, and the call fails with `DrainTimeout`: call again once that holder has ended.
The host never closes a plugin under somebody who uses it, except when it closes itself.

## Tenants

A **realm** is a part of the host with plugins of its own. `host.realms.open` makes one
for a tenant, and gives a handle with the operations of the host, for that realm
alone. `isolate` names the services of which the tenant has its own provider;
all others come from the "default" realm. An application without tenants does
all in the "default" realm and needs none of this.

```ts product
// tenants.ts
import { Bridger } from "@bridger/core"
import { Console, Effect, References } from "effect"
import { Database, database, Reader, store, Writer } from "./plugins.js"

const program = Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  const join = Effect.fnUntraced(function* (tenant: string) {
    const realm = yield* host.realms.open(tenant, { isolate: [Database, Reader, Writer] })
    yield* realm.reconcile("app", [{ plugin: database }, { plugin: store }])
    return realm
  })
  const acme = yield* join("acme"), globex = yield* join("globex")
  yield* acme.use(Writer, ({ write }) => write("a-1", "two chairs"))
  yield* Console.log(yield* acme.use(Reader, ({ read }) => read("a-1")))
  yield* Console.log((yield* globex.use(Reader, ({ read }) => read("a-1"))) ?? "nothing")

  // The tenant leaves, with all of its plugins
  yield* acme.retire()
  yield* Console.log((yield* host.snapshot).realms.map(({ id }) => id).join())
}))
await Effect.runPromise(program.pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

```text output of tenants.ts
two chairs
nothing
database closed
default,globex
database closed
```

`retire` removes all plugins at the same time, but each only after those that need
it, and then the realm. From when it begins nothing new comes in: `install`, `reconcile` and `realms.open` fail with `RealmRetiring`, and
the snapshot shows the realm as `retiring`. When some plugins cannot be removed the call goes on with the others and fails with `RealmInUse`, which names each and
why. The realm stays closed to anything new, as there is no way back: call `retire` again to go on. The handle ends with its realm: every later call on it fails with
`UnknownRealm`, also when another realm has the name since.

Code that knows only of its own plugins removes those and calls `retire({ plugins: "refuse" })`: the realm goes when it is empty, and else stays open for the others, with `RealmInUse`.
When it empties the realm by `reconcile("shop", [], …)` and nobody is there to look at a cleanup that fails, `pruneAcknowledgeLeaks: true` forgets such a plugin all the same. It is still in `rejected`, and its leak is in the log and on record.

**A call is for the tenant on whose handle you make it.** In `acme.use(…)` the rules, the implementations and the entries of acme count,
also in the shared services that are called from there, and also when a shared plugin such as a web server makes the call. `lease` cannot do that: a
service from `acme.lease(…)` is that of acme, but each call of it is for whoever makes it. Use `use` where the tenant counts.

**A tenant that comes with its first request** may come twice at the same time. `open` gives the realm that is there when it has
the same options, and the list changes nothing when it fits already, so the code is the same for every request:

```ts product
// on-demand.ts
import { Bridger } from "@bridger/core"
import { Console, Effect, References } from "effect"
import { Database, database, Reader, store, Writer } from "./plugins.js"

const visit = Effect.fnUntraced(function* (host: Bridger.Host, tenant: string) {
  const realm = yield* host.realms.open(tenant, { isolate: [Database, Reader, Writer] })
  yield* realm.reconcile("app", [{ plugin: database }, { plugin: store }], { timeout: "10 seconds", onUnchanged: "skip" })
  return yield* realm.use(Reader, ({ read }) => read("a-1"))
})

await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  const found = yield* Effect.all([visit(host, "acme"), visit(host, "acme")], { concurrency: 2 })
  yield* Console.log(found.map((text) => text ?? "nothing").join())
})).pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

```text output of on-demand.ts
nothing,nothing
database closed
```

### Realms that come and go

With many keys, most of them idle, a realm for each would stay for ever. `Realm.family` makes the realm of a key at its first use, and takes it out again once no call has used it for `idleAfter`:

```ts product
// family.ts
import { Bridger, Realm } from "@bridger/core"
import { Console, Effect, References } from "effect"
import { Database, database, Reader, store, Writer } from "./plugins.js"

await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  const workspaces = yield* Realm.family(host, {
    id: "workspace",
    realm: () => ({ isolate: [Database, Reader, Writer] }),
    plugins: () => [{ plugin: database }, { plugin: store }],
    context: { actor: { id: "workspaces", kind: "service" }, reason: "on demand" },
    idleAfter: "50 millis"
  })
  const there = Effect.flatMap(host.snapshot, ({ realms }) => Console.log(realms.map(({ id }) => id).join()))
  yield* workspaces.use("north", { reader: Reader }, ({ reader }) => reader.read("a-1"))
  yield* there
  yield* Effect.sleep("500 millis")
  yield* there
})).pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

```text output of family.ts
default,workspace/north
database closed
default
```

- Calls that come together share one creation. Each change is made in `context`, never in that of the visitor, and your gate and audit sink see it as any other.
- It never takes a plugin from who uses it. One that is in use for longer than `drain` runs on, and the family tries again later. Only when its scope closes are they interrupted.
- A key whose plugin has failed stays, so that somebody sees it: `retry` the plugin, or `reset` the key in your own name. `members` and `events` tell how all are.
- `realm(key)` is asked each time and has to say the same, so make interceptions once and keep them.
- A realm says which provider a service means, and no more. To keep the data of customers apart is the work of the services.

`Realm.ephemeral` is the same for one piece of work, such as that of an agent with tools of its own. The realm is there as long as the scope, and `context` has the actor for what the work itself changes:

```ts product
// ephemeral.ts
import { Bridger, Realm } from "@bridger/core"
import { Console, Effect, References } from "effect"
import { Database, database, Reader, store, Writer } from "./plugins.js"

await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* Effect.scoped(Effect.gen(function* () {
    const { context, realm } = yield* Realm.ephemeral(host, {
      segment: "task-7",
      realm: { isolate: [Database, Reader, Writer] },
      plugins: [{ plugin: database }, { plugin: store }],
      context: { actor: { id: "ann", kind: "user" } }
    })
    yield* Console.log(realm.id, context.actor?.id)
  }))
  yield* Console.log((yield* host.snapshot).realms.length)
})).pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

```text output of ephemeral.ts
ephemeral/task-7 ann/task-7
database closed
1
```

`onUnchanged: "skip"` is for a list that is applied again and again: when all of it is in place and runs, the call ends with its
report, asks no gate and writes nothing to the audit trail. Without it each request would leave its records there.

With other options `open` fails with `RealmMismatch`, which names them. A function, such as `config`, is the same only if it is the
same object: keep it outside of the code that opens the realm. `host.realms.get(id)` gives a realm to code that does not know its options.

On `host` itself, the operations are about the "default" realm alone. `snapshot`, `changes`, `events` and `shutdown` are about all
of them, and so is `awaitIdle({ everyRealm: true })`.

A handle also has the `snapshot` of its realm and the `changes` of that, for a page that
shows one tenant, and an `awaitIdle` that waits for no other tenant. A tenant whose plugins hang while they start does not keep those of
another from starting: at most four build at once, and one realm never takes the
last place while it holds another.

### One list for several tenants

A `ContributionRegistry` is a list that plugins add to, such as a menu. The
application makes one, and each tenant sees its own entries with the shared ones:

```ts product
// menu.ts
import { Bridger, ContributionRegistry, Plugin } from "@bridger/core"
import { Effect, References, Schema } from "effect"

const Menu = ContributionRegistry.point("example/menu@1", { version: "1.0.0", entry: Schema.String })

const page = (id: string, title: string) => Plugin.define({ id, requires: [Menu] }, () =>
  Effect.flatMap(Menu, (menu) => menu.add("settings", title)))
const titles = (menu: ContributionRegistry.RegistryReader<string>) =>
  Effect.map(menu.view, ({ entries }) => entries.map(({ value }) => value))

const program = Effect.scoped(Effect.gen(function* () {
  const menu = yield* Menu.make()
  const host = yield* Bridger.make({ base: Bridger.baseOf([Menu, menu]) })
  const acme = yield* host.realms.open("acme", { isolate: [] })
  const globex = yield* host.realms.open("globex", { isolate: [] })
  yield* menu.add("home", "Home")
  yield* acme.reconcile("app", [{ plugin: page("example/page", "Settings of Acme") }])
  yield* globex.install(page("example/page", "Settings of Globex"))
  yield* host.awaitIdle({ everyRealm: true })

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
`host.plugin("db").remove()` in a plugin of `acme` is about `acme`, so one definition
works in an application with tenants and in one without. To act elsewhere, say
where: `host.plugin({ id: "db", realm: "default" })`, or the handle that `host.realms.get("default")` gives.

## Wrapping a service for every plugin

An interception gives each plugin its own view of a service. Give it to the
host once, and it reaches every plugin that uses the service:

```ts product
// labels.ts
import { Bridger, Interception, Plugin } from "@bridger/core"
import { Effect, References } from "effect"
import { Logger, logger } from "./plugins.js"

const labelled = Interception.make(Logger, ({ id }) => ({
  log: (next, message) => next(`[${id}] ${message}`)
}))

const hello = Plugin.define({ id: "example/hello", requires: [Logger] }, () =>
  Effect.flatMap(Logger, ({ log }) => log("hello")))

const program = Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make({ interceptions: [labelled] })
  yield* host.install(logger)
  yield* host.install(hello)
}))
await Effect.runPromise(program.pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

```text output of labels.ts
log: [example/hello] hello
```

You name only the members that you change; all others stay as they are. Each gets `next`,
the member as it was, and then the arguments of the call, and can be written with
`Effect.fnUntraced` or `Effect.fn`. A member that is itself an `Effect` or a `Stream` gets
only `next`. The function runs once for each plugin that uses the service, so what stands before the
`return` is that plugin's own: here each has ten calls.

```ts product
// limited.ts
import { Interception } from "@bridger/core"
import { Effect } from "effect"
import { Logger } from "./plugins.js"

export const limited = Interception.make(Logger, () => {
  let left = 10
  return { log: (next, message) => left-- > 0 ? next(message) : Effect.void }
})
```

| To change | Use |
|---|---|
| some members | `Interception.make(Key, (plugin, service) => ({ member: (next, ...args) => … }))` |
| all of them in one place, such as for a log of who uses the service | `Interception.every(Key, (next, { member, args, consumer }) => …)` |
| the whole service, or one that is a plain value | `Interception.replace(Key, (service, plugin) => other)` |

`every` also stands in front of members that the service gets later. It gives each caller what the
member gives, so it can wait, log, run `next` again or die, but not answer
something of its own; for a `Stream`, `next` is over when the stream begins. A service with a method that returns
no `Effect` and no `Stream` does not compile with it, as that call would be missed. In
`replace`, `{ ...service, log }` reads each getter once: prefer `make` to change a member.
The service itself cannot be changed: assigning to a member of it throws, as every plugin has the same one.

`realms.open` takes `interceptions` too, for the plugins of one tenant, and
`install` for one plugin. One given to `install` that turns out to wrap nothing is
named in the log. The host's are closest to the service, then
those of the realm, then those of the installation. The application's own
`host.use` gets the service without them. For a rule that nobody may go around,
use `MandatoryInterception`, with the same three functions, in `mandatoryInterceptions`: it is outside all of these and
reaches `host.use` too, so its `consumer` is a plugin or the application.

## Inspecting a host

- `host.snapshot` has every plugin with its state. A `waiting` one has
  `missingServiceIds`, a `failed` one has `failure`, and a `starting` one a `phase`:
  `queued` waits for one of the places of the builds.
- `host.plugin(id).inspect` has the details of one plugin: its leases, background
  work, children and listeners, and where its configuration is from.
- `host.changes` streams snapshots, and `host.events` what happens. The events
  are a diagnostic feed, not an audit trail.

## An application that stays up

A server runs until it is told to stop, and then lets its plugins finish. The scope of the host
does that: when it closes, the host stops all plugins, those that need others first.

```ts product
// server.ts
import { createServer } from "node:http"
import { Bridger, Plugin } from "@bridger/core"
import { Effect, FiberSet, Schema } from "effect"
import { Mailer, mailer } from "./plugins.js"

const web = Plugin.define({
  id: "example/web",
  requires: [Mailer],
  config: Schema.Struct({ port: Schema.Number })
}, Effect.fnUntraced(function* ({ config }) {
  const { send } = yield* Mailer
  // Runs what a callback of Node asks for with the logger and tracer of the application, and ends with the plugin
  const run = yield* FiberSet.makeRuntime<never>()
  const server = createServer((request, response) => {
    run(Effect.map(send(request.url ?? "nobody"), (text) => { response.end(text) }))
  })
  yield* Effect.acquireRelease(
    Effect.callback<void, Error>((resume) => {
      server.once("error", (error) => { resume(Effect.fail(error)) })
      server.listen(config.port, () => { resume(Effect.void) })
    }),
    // Takes no new requests, and waits for those that run
    () => Effect.callback<void>((resume) => { server.close(() => { resume(Effect.void) }) })
  )
}))

const app = Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make({ timeouts: { shutdown: "20 seconds" } })
  // When one of them does not run it ends here, and says why
  yield* host.reconcile("app", [
    { plugin: mailer, config: { host: "smtp.example", retries: 2 } },
    { plugin: web, config: { port: 8080 } }
  ])
  yield* Effect.never
}))

const running = Effect.runFork(app)
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => { running.interruptUnsafe() })
```

- **`NodeRuntime.runMain(app)`** of `@effect/platform-node` does what the last two lines do, and also
  ends the process with an error code when `app` fails. Take it if you have that package.
- **With layers,** provide `Bridger.layer(…)` and start the program with `Layer.launch`.
- **`timeouts.shutdown` limits the whole end.** Set it below the time after which your platform kills the
  process, often 30 seconds. `host.shutdown()` ends the host earlier, with a reason for the audit trail.
- **A plugin that still starts is interrupted when the host closes,** and what it has acquired is released. `remove`, `disable` and
  `replace` wait for such a build to end, for `timeouts.build` at most; with `{ drain: "5 seconds", onDrainTimeout: "revoke" }` it is interrupted
  after that time. So a new version that hangs does not hold up the way back.
- **A plugin that fails later does not end the application.** Follow `host.events`, or look at
  `host.snapshot` where your platform asks whether the process is well.

### A front that all tenants share

A web server that serves every tenant uses their plugins through `Bridger.Host`. The host does not know of that, and stops all at the same time when it closes: a request that the server has taken,
and that has not used a plugin yet, finds none any more. So take the front away first. Give it a list of its own, and apply an empty one right before the host closes:

```ts product
// closing-the-front.ts
import { Bridger, Plugin } from "@bridger/core"
import { Console, Effect, References } from "effect"
import { Database, database, Reader, store, Writer } from "./plugins.js"

/** In place of a web server: as it stops, it answers a request that it has taken already. */
const front = Plugin.define({ id: "example/front", requires: [Bridger.Host], provides: {} }, Effect.fnUntraced(function* () {
  const host = yield* Bridger.Host
  const answer = Effect.flatMap(host.realms.get("acme"), (acme) => acme.use(Reader, ({ read }) => read("a-1")))
  yield* Effect.addFinalizer(() => Effect.catch(Effect.flatMap(answer, (order) => Console.log(`200 ${order}`)), ({ _tag }) => Console.log(`503 ${_tag}`)))
}))

await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  // Right after `make`, so that it runs right before the host closes. That goes on, whatever comes of this.
  yield* Effect.addFinalizer(() => Effect.catch(host.reconcile("front", []), (error) => Effect.logWarning("the front stops with all others", error)))

  const acme = yield* host.realms.open("acme", { isolate: [Database, Reader, Writer] })
  yield* acme.reconcile("app", [{ plugin: database }, { plugin: store }])
  yield* acme.use(Writer, ({ write }) => write("a-1", "two chairs"))
  // Last, so that nobody is let in before the tenants are there.
  yield* host.reconcile("front", [{ plugin: front }])
})).pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

It prints:

```text output of closing-the-front.ts
200 two chairs
database closed
```

- **`host.shutdown()` does not do this.** Where you call it yourself, take the front away before.
- **Limit how long the front waits for its requests,** as its `timeouts.close` does not count for `timeouts.shutdown`: the two add up, and both have to be over before your platform kills the process.
- **With `attribution: { require: true }`** the list needs a `context`, and a gate has to let it through.

## Attribution and audit

Every change to a host can carry an `OperationContext`: an actor, and
optionally a reason and a correlation id. With `attribution: { require: true }`
a change without an actor fails with `Unattributed`. `CurrentActor` and
`CurrentCorrelation` give both to a whole request at once; what the context of a call says goes before them.

For an agent or a task that works for somebody, `Actor.narrow(ada, "task-7")` gives the actor `u-1/task-7`, so that each record tells for whom the change was made. It gives and takes no right: that is for a gate
or a capability policy, which can ask `Actor.isWithin(actor, ada)`, such as to refuse an approval by whoever asked or by an agent of theirs. Keep "/" out of your own ids: to `isWithin`, `acme/alice` works for `acme`.

With an `AuditSink`, the changes yield records in a sequence, so that gaps can
be detected. With an `OperationGate`, the gate can refuse a change before it
happens. Both are services that the program provides to `Bridger.make`.

### Asking for approval

A gate answers at once, and nobody is there to approve at once. So it can also answer "not yet": a `Gate` allows, refuses or defers with a draft, which says what
would be approved. `OperationGate.fromGate` makes it the gate of a host. To the host a deferred change is refused: nothing waits for the approval. Once it is given, make the call again.

```ts product
// approving.ts
import { Bridger, Gate, OperationGate, type OperationRequest } from "@bridger/core"
import { Console, Effect, References } from "effect"
import { database, store } from "./plugins.js"

/** Where a program keeps what was approved: a table, in a real one. */
const approvals = new Set<string>()
const approval: Gate<OperationRequest> = {
  decide: (request) => Effect.sync(() => approvals.has(request.correlationId)
    ? { _tag: "Allow" }
    : { _tag: "Defer", draft: { draftId: request.correlationId, requests: [request], expected: [] } })
}
const named: Gate<OperationRequest> = {
  decide: ({ actor }) => Effect.succeed(actor.kind === "user" ? { _tag: "Allow" } : { _tag: "Refuse", reason: "only a person may change this host" })
}
const gate = OperationGate.fromGate(Gate.all([
  { name: "person", gate: named, timeout: "1 second" },
  { name: "approval", gate: approval, timeout: "5 seconds" }
]), { deferReason: ({ draftId }) => `waits for the approval of ${draftId}` })

await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make({ requires: [OperationGate] }), list = [{ plugin: database }, { plugin: store }]
  const plan = yield* host.plan("app", list, { onFailure: "undo" })
  const apply = host.reconcile("app", list, { expect: plan, onFailure: "undo", context: { actor: { id: "u-1", kind: "user" }, correlationId: "change-42" } })

  yield* apply.pipe(Effect.catchTag("ApplyRolledBack", ({ failed }) => Effect.forEach(failed, ({ id, reason }) => Console.log(`${id}: ${reason.message}`))))
  approvals.add("change-42")
  const { installed } = yield* apply
  yield* Console.log(`installed ${installed.map(({ id }) => id).join(", ")}`)
})).pipe(Effect.provideService(OperationGate, gate), Effect.provideService(References.MinimumLogLevel, "Warn")))
```

It prints:

```text output of approving.ts
example/database: install of plugin example/database: refused by the gate: waits for the approval of change-42
installed example/database, example/store
database closed
```

- **List the gates that never defer first,** such as the check of a signature. `Gate.all` asks one after the other, and the first that refuses ends it.
- **A gate that dies or takes too long refuses.** So does one that gives a draft without an id or a request.
- **For requests of your own,** ask with `Gate.run`. It records nothing. When you apply an approved draft later, `Draft.check` says whether what it was made for still holds.

What is recorded has a place of its own, `host.audit`: `controls` says how the host was set up, and `acknowledge` lets changes go on
after records may have gone missing, once a person has looked.

A plugin that requires `Bridger.Host` can be given less than all of it, by a `CapabilityPolicy`:
`Grant.of(Bridger.Host, { methods: ["snapshot", "plugin.restart"] })` lets it restart plugins, and neither remove nor replace one.

**Name the ones that you rely on in `requires`.** The host runs without them,
so a gate that is wired beside the host instead of into it refuses nothing. A
change that you ask for where that gate is provided dies and says so; a caller
that does not have the gate either is told nothing. With `requires` such a program does not compile:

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

Change log: 2026-12-31 — `install` waits; `config` and `configFrom` for `NextConfig`; `Bridger.baseOf` (CCR-BR-171). 2026-12-31 — one place for each operation: `host.plugin(id)`, `host.realms`, `host.audit`; `reconcile` waits, and fails by default (CCR-BR-167). 2026-12-30 — what each call waits for, and an application that stays up (CCR-BR-157). 2026-12-30 — made from the second half of the plugin author guide.
