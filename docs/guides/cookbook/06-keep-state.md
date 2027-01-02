# Replace a plugin and keep its state

Use this when: you replace a running plugin with a new version, and what it holds in memory must stay.

## Hand it on

The plugin says how its state is taken out of the old version and put into the
new one:

```ts product
// handoff.ts
import { Bridger, Plugin } from "@bridger/core"
import { Console, Context, Effect, Ref, References, Schema } from "effect"

class Counter extends Context.Service<Counter, { readonly next: Effect.Effect<string> }>()("example/Counter") {}

const counter = (version: string) => Plugin.define({
  id: "example/counter",
  provides: { counter: Counter },
  meta: { version },
  // `version` is that of the form of the state. When that changes, so does this, and `upgrades` says how to read the old one
  handoff: { version: "1", schema: Schema.Finite }
}, () => Effect.map(Ref.make(0), (count) => ({
  counter: { next: Effect.map(Ref.updateAndGet(count, (n) => n + 1), (n) => `${version} counts ${n}`) },
  // For the host alone: no other plugin sees them
  handoff: { export: Ref.get(count), import: (n) => Ref.set(count, n) }
})))

await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  const next = Effect.flatMap(host.use(Counter, (counter) => counter.next), Console.log)
  yield* host.install(counter("1.0.0"))
  yield* next
  yield* next
  yield* host.plugin("example/counter").replace(counter("2.0.0"))
  yield* next
})).pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

```text output of handoff.ts
1.0.0 counts 1
1.0.0 counts 2
2.0.0 counts 3
```

The old version stops before the new one starts, and nobody uses either while
the state is on its way. If it cannot be carried over, the new version starts
empty, and the log, the event `handoff-lost` and a record of the audit trail say
so. If `import` fails the new version does not start, as it may have a part of
the state. Both versions need a `handoff`. A plugin of `Plugin.fromLayer` has nothing but services: there `handoff` is
`Plugin.handoff({ version, schema, export, import })`, whose steps use the services that it provides.

If the new version does not start, and the call brings the old one back, by `rollback` or by `onFailure: "undo"` of a list, the
old one has its state again. So let `import` write into what the plugin holds in memory alone: what it has
written elsewhere by the time it fails stays there. A `replace` that you make later yourself finds no state any more.

After a `restart` the plugin is empty, which is often what a restart is for. If it
should keep its state then too, and when a new configuration restarts it, the
handoff says so: `alsoOn: ["restart", "reconfigure"]`. A call can still ask for an
empty plugin, whatever the handoff says: `restart({ cold: true })`. `replace`,
`reconfigure` and `reconcile` take `cold` as well. The audit trail says that the
state was left behind, and for which call.

## Or keep it in a plugin of its own

This also keeps the state when the plugin is taken out and put back:

```ts product
// counter.ts
import { Bridger, Plugin } from "@bridger/core"
import { Console, Context, Effect, Ref, References } from "effect"

class Count extends Context.Service<Count, Ref.Ref<number>>()("example/Count") {}
class Counter extends Context.Service<Counter, { readonly next: Effect.Effect<string> }>()("example/Counter") {}

// The state: a plugin of its own, which rarely has a new version
const count = Plugin.define({ id: "example/count", provides: { count: Count } }, () => Effect.map(Ref.make(0), (count) => ({ count })))

// The code that works with it
const counter = (version: string) => Plugin.define({
  id: "example/counter",
  requires: [Count],
  provides: { counter: Counter },
  meta: { version }
}, Effect.fnUntraced(function* () {
  const count = yield* Count
  return { counter: { next: Effect.map(Ref.updateAndGet(count, (n) => n + 1), (n) => `${version} counts ${n}`) } }
}))

await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  const next = Effect.flatMap(host.use(Counter, (counter) => counter.next), Console.log)
  yield* host.reconcile("app", [{ plugin: count }, { plugin: counter("1.0.0") }])
  yield* next
  yield* next
  yield* host.plugin("example/counter").replace(counter("2.0.0"))
  yield* next
})).pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

```text output of counter.ts
1.0.0 counts 1
1.0.0 counts 2
2.0.0 counts 3
```

The state is in another plugin, which goes on running. It is lost when that
plugin restarts, and when the process ends: what must outlive those belongs in a
database.

More: [core 34](../../../references/core/behaviors/34-state-handoff.md),
[core 07](../../../references/core/behaviors/07-replacement-and-reactivation.md).
