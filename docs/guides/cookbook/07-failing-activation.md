# Test a failing activation

Use this when: you want to know what your plugin and those that depend on it do when a build fails.

```ts product
// failing.ts
import { Plugin } from "@bridger/core"
import { Fault, TestHost } from "@bridger/core/testing"
import { Console, Context, Effect, References } from "effect"

class Store extends Context.Service<Store, { readonly name: string }>()("example/Store") {}
const store = Plugin.define({ id: "example/store", provides: { store: Store } }, () => Effect.succeed({ store: { name: "store" } }))
const orders = Plugin.define({ id: "example/orders", requires: [Store] }, () => Effect.gen(function* () {
  yield* Store
}))

await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const host = yield* TestHost.make()
  const show = Effect.flatMap(host.snapshot, ({ plugins }) => Console.log(plugins.map(({ id, state }) => `${id} is ${state}`).join(", ")))
  // The fault lasts as long as its scope
  yield* Effect.scoped(Effect.gen(function* () {
    yield* host.inject(Fault.buildFails("example/store"))
    const failure = yield* Effect.flip(host.reconcile("app", [{ plugin: store }, { plugin: orders }]))
    yield* show
    yield* Console.log(failure.message)
  }))
  yield* host.plugin("example/store").restart()
  yield* host.requireActive(["example/orders"])
  yield* show
})).pipe(Effect.provideService(References.MinimumLogLevel, "None")))
```

```text output of failing.ts
example/store is failed, example/orders is waiting
the list app was not applied as a whole: plugin example/store failed: injected fault: buildFails; plugin example/orders waits for example/Store, whose provider plugin example/store failed: injected fault: buildFails; what was changed stays: installed plugin example/store, plugin example/orders
example/store is active, example/orders is active
```

`TestHost` is a host with more to it: `inject` makes the build of one plugin
fail, without a change to the plugin. A plugin that depends on it waits, and
starts by itself once the provider runs again. A failed plugin is not tried again
until somebody calls `restart`, or replaces it.

When the order of things matters, take `SteppedHost` instead: there nothing goes on until
the test calls `step`, `stepPlugin` or `runUntilIdle`.

More: [core 21](../../../references/core/behaviors/21-testing-host.md).
