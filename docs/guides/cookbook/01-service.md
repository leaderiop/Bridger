# Add a service plugin

Use this when: you have something other plugins should be able to call, such as a clock, a mailer or a repository.

```ts product
// greeter.ts
import { Bridger, Plugin } from "@bridger/core"
import { Console, Context, Effect, References } from "effect"

class Greeter extends Context.Service<Greeter, { readonly greet: (name: string) => Effect.Effect<string> }>()("example/Greeter") {}

const greeter = Plugin.define({
  id: "example/greeter",
  provides: { greeter: Greeter }
}, () => Effect.succeed({
  greeter: { greet: (name) => Effect.succeed(`Hello, ${name}!`) }
}))

const welcome = Plugin.define({
  id: "example/welcome",
  requires: [Greeter]
}, () => Effect.gen(function* () {
  const { greet } = yield* Greeter
  yield* Console.log(yield* greet("plugin"))
}))

await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.reconcile([{ plugin: welcome }, { plugin: greeter }])
  yield* host.requireActive(["example/greeter", "example/welcome"])
  yield* Console.log(yield* host.use(Greeter, ({ greet }) => greet("application")))
})).pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

```text output of greeter.ts
Hello, plugin!
Hello, application!
```

`provides` gives each service a name, and `make` returns it under that name.
Another plugin reaches it by listing the key in `requires`, the application
through `host.use`. The host starts a plugin when all that it requires is there,
so the order of the list does not matter.

More: [the shapes of a plugin](../plugin-author-guide.md#the-shapes-of-a-plugin),
[core 01](../../../references/core/behaviors/01-plugin-definition.md).
