# Add a volatile configuration field

Use this when: a setting should change without a restart of the plugin, such as a retry count or a log level.

```ts product
// mailer.ts
import { Bridger, NextConfig, Plugin } from "@bridger/core"
import { Console, Context, Effect, References, Schema } from "effect"

class Mailer extends Context.Service<Mailer, { readonly describe: Effect.Effect<string> }>()("example/Mailer") {}

const mailer = Plugin.define({
  id: "example/mailer",
  provides: { mailer: Mailer },
  config: Schema.Struct({ host: Schema.String, retries: Schema.Number }),
  volatile: ["retries"] // a change of `host` restarts the plugin
}, ({ config, current }) => Effect.gen(function* () {
  yield* Console.log("started")
  return { mailer: { describe: Effect.map(current, ({ retries }) => `${config.host}, ${retries} tries`) } }
}))

await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  const show = Effect.flatMap(host.use(Mailer, ({ describe }) => describe), Console.log)
  const change = (config: { readonly host: string; readonly retries: number }) => host.plugin("example/mailer").reconfigure(NextConfig.value(config))
  yield* host.install(mailer, { config: { host: "a.example", retries: 2 } })
  yield* host.requireActive(["example/mailer"])
  yield* show
  yield* change({ host: "a.example", retries: 5 })
  yield* show
  yield* change({ host: "b.example", retries: 5 })
  yield* host.requireActive(["example/mailer"])
  yield* show
})).pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

```text output of mailer.ts
started
a.example, 2 tries
a.example, 5 tries
started
b.example, 5 tries
```

`config` is what the plugin started with, and has no volatile fields. `current`
gives the configuration as it is now: read it each time you need it. The stream
`changes` tells you of each change. A change of any other field restarts the
plugin and all that depend on it.

More: [configuration](../plugin-author-guide.md#configuration),
[core 11](../../../references/core/behaviors/11-configuration.md).
