# Replace a plugin and keep its state

Use this when: you replace a running plugin with a new version, and what it holds in memory must stay.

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
}, () => Effect.gen(function* () {
  const count = yield* Count
  return { counter: { next: Effect.map(Ref.updateAndGet(count, (n) => n + 1), (n) => `${version} counts ${n}`) } }
}))

await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  const next = Effect.flatMap(host.use(Counter, (counter) => counter.next), Console.log)
  yield* host.reconcile([{ plugin: count }, { plugin: counter("1.0.0") }])
  yield* host.requireActive(["example/count", "example/counter"])
  yield* next
  yield* next
  yield* host.replace(counter("2.0.0"))
  yield* host.requireActive(["example/counter"])
  yield* next
})).pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

```text output of counter.ts
1.0.0 counts 1
1.0.0 counts 2
2.0.0 counts 3
```

A replacement starts empty, so the state is in another plugin, which goes on
running. It is lost when that plugin restarts, and when the process ends: what
must outlive those belongs in a database.

A replacement that takes over the state of the plugin before it, `handoff`, is
[planned](../planned.md).

More: [core 07](../../../references/core/behaviors/07-replacement-and-reactivation.md).
