# @bridger/core

Applications made of plugins that can be installed, replaced and removed while the
application runs. Built on [Effect](https://effect.website) version 4, which it needs as a
peer dependency; version 3 does not work.

```ts
import { Bridger, Plugin } from "@bridger/core"
import { Console, Context, Effect } from "effect"

class Greeter extends Context.Service<Greeter, {
  readonly greet: (name: string) => Effect.Effect<string>
}>()("example/Greeter") {}

const greeter = Plugin.define({ id: "example/greeter", provides: { greeter: Greeter } }, () =>
  Effect.succeed({ greeter: { greet: (name) => Effect.succeed(`Hello, ${name}!`) } }))

await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install(greeter)
  yield* host.requireActive(["example/greeter"]) // `install` does not wait for the plugin to start
  yield* Console.log(yield* host.use(Greeter, ({ greet }) => greet("Ada")))
})))
```

| You want to | Read |
| ----------- | ---- |
| see it work, with a test | [Bridger in 5 minutes](https://github.com/leaderiop/Bridger/blob/main/docs/guides/bridger-in-5-minutes.md) |
| write a plugin | [Plugin author guide](https://github.com/leaderiop/Bridger/blob/main/docs/guides/plugin-author-guide.md) |
| build an application out of plugins | [Hosting plugins](https://github.com/leaderiop/Bridger/blob/main/docs/guides/hosting-guide.md) |
| look up an error | [Error catalog](https://github.com/leaderiop/Bridger/blob/main/docs/guides/error-catalog.md) |

`@bridger/core/testing` has `TestHost`, a host for tests that injects faults, and
`SteppedHost`, which goes on one step at a time.
