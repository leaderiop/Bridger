# Bridger in 5 minutes

Status: **runs.** The blocks of this page are the files of one small program.
[`scripts/guides.test.ts`](../../scripts/guides.test.ts) compiles them against
`packages/core`, runs them, and compares what they print
with what this page says. Nothing is left out: what you read is all there is.
The commands were run by hand in an empty folder, with Node.js 26.

Bridger composes an application from **plugins**. A plugin declares the
services it **requires** and **provides**; a **host** starts each plugin when
what it requires is available, stops dependents before their providers, and
never closes a provider under a call in flight.

## Before you start

You need Node.js 22.18 or later, npm, git and pnpm 10. You also need to have
seen some Effect: `Effect.gen`, `yield*`, services and scopes. The
[Effect documentation](https://effect.website/docs) explains them.
 `@bridger/core` is not on
npm yet, so build it once from a clone of this repository, in the folder where
you keep your projects:

```sh
git clone https://github.com/leaderiop/Bridger.git bridger
cd bridger
pnpm install
pnpm exec tsc -b
pnpm --filter @bridger/core pack --pack-destination ..
cd ..
```

That leaves `bridger-core-0.0.0.tgz` beside the clone. Now make a project that
uses it:

```sh
mkdir hello-bridger && cd hello-bridger && mkdir src
npm init -y
npm pkg set type=module
npm install effect@4.2.1 ../bridger-core-0.0.0.tgz
npm install --save-dev typescript@5.9 vitest@5.1.0 @effect/vitest@4.2.1 @effect/language-service
```

`effect` has to be version 4: Bridger does not work with version 3. Put this in
`tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2023",
    "module": "NodeNext",
    "strict": true,
    "skipLibCheck": true,
    "plugins": [{ "name": "@effect/language-service" }],
    "rootDir": "src",
    "outDir": "out"
  },
  "include": ["src"]
}
```

The [Effect language service](https://github.com/Effect-TS/language-service) in `plugins` has your editor show an
effect that you forgot to run. Without it such a line does nothing, and nobody tells you. Have the editor use the TypeScript of the project.

Each block below begins with the name of its file. All of them go in `src/`.

## 1. Declare two services

```ts product
// services.ts
import { Context, type Effect } from "effect"

export class Logger extends Context.Service<Logger, {
  readonly log: (message: string) => Effect.Effect<void>
}>()("example/Logger") {}

export class Greeter extends Context.Service<Greeter, {
  readonly greet: (name: string) => Effect.Effect<string>
}>()("example/Greeter") {}
```

A service key is a value (`Logger`) with a stable identifier
(`"example/Logger"`). Plugins meet through keys, never through imports of each
other.

## 2. Write two plugins

```ts product
// plugins.ts
import { Plugin } from "@bridger/core"
import { Console, Effect, Schema } from "effect"
import { Greeter, Logger } from "./services.js"

export const logger = Plugin.define({
  id: "example/logger",
  provides: { logger: Logger }
}, () => Effect.succeed({
  logger: { log: (message) => Console.log(`log: ${message}`) }
}))

export const greeter = Plugin.define({
  id: "example/greeter",
  requires: [Logger],
  provides: { greeter: Greeter },
  config: Schema.Struct({ greeting: Schema.String })
}, Effect.fnUntraced(function* ({ config }) {
  const { log } = yield* Logger
  return {
    greeter: { greet: (name) => log(`greeting ${name}`).pipe(Effect.as(`${config.greeting}, ${name}!`)) }
  }
}))
```

The first argument says what the plugin is. The second, `make`, is a function
that returns an Effect of what the plugin provides, under the names that
`provides` gives. `Plugin.define` turns it into the Effect `Layer` that a host
builds.

If `make` uses a service that `requires` does not list, the compiler says so.
Without `requires: [Logger],` the second plugin does not compile, and the error
ends with:

```text error without requires: [Logger],
"example/greeter: make uses example/Logger, which requires does not list"
```

## 3. Run them in a host

```ts product
// main.ts
import { Bridger } from "@bridger/core"
import { Console, Effect, References } from "effect"
import { greeter, logger } from "./plugins.js"
import { Greeter } from "./services.js"

const program = Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  const state = Effect.map(host.plugin("example/greeter").inspect, (greeter) => `greeter is ${greeter.state}`)

  yield* host.install(greeter, { config: { greeting: "Hello" } })
  yield* Console.log(yield* state) // there is no Logger yet

  yield* host.install(logger) // logger has started, and then greeter
  yield* Console.log(yield* host.use(Greeter, ({ greet }) => greet("Ada")))

  yield* host.plugin("example/logger").remove() // greeter stops first, while its Logger still works
  yield* Console.log(yield* state)
}))

// A host logs each step at the level "Info"
await Effect.runPromise(program.pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

Compile it and run it:

```sh
npx tsc && node out/main.js
```

It prints:

```text output of main.ts
greeter is waiting
log: greeting Ada
Hello, Ada!
greeter is waiting
```

`install` waits until the plugin runs, and fails when it does not start. A
plugin that waits for a service that nobody provides yet is no failure: the
first `install` ended with `greeter` waiting, and the second one when both ran.
To learn whether a plugin runs, and if not why, ask
`host.requireActive(["example/greeter"])`.

Order did not matter: `greeter` waited until there was a `Logger`. When the
`Logger` left, `greeter` stayed installed and waits for another one. At the end
of the program the scope closes, and with it the host and every plugin.

## 4. Test one plugin

A plugin needs only a host and what it requires. Give a stand-in for that as a
service of the application, in `base`:

```ts product
// greeter.test.ts
import { Bridger } from "@bridger/core"
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { greeter } from "./plugins.js"
import { Greeter, Logger } from "./services.js"

it.effect("greets with the configured greeting, and logs it", () => Effect.scoped(Effect.gen(function* () {
  const logged: Array<string> = []
  const log = (message: string) => Effect.sync(() => { logged.push(message) })
  const host = yield* Bridger.make({
    base: Bridger.baseOf([Logger, { log }])
  })
  yield* host.install(greeter, { config: { greeting: "Good day" } })

  expect(yield* host.use(Greeter, ({ greet }) => greet("Ada"))).toBe("Good day, Ada!")
  expect(logged).toEqual(["greeting Ada"])
})))
```

Run it with:

```sh
npx vitest run --dir src
```

Without `--dir src`, vitest also runs the copy that `tsc` has put in `out/`.

**Under `it.effect` the clock stands still.** A plugin that sleeps, retries on a
schedule or has a timeout goes on only when the test moves the time, with `TestClock.adjust("1 minute")`
of `effect/testing`. If it does so while it starts, `install` waits for ever: fork it, or give it `onFailure: "report"`. `it.live` takes the real clock.

Most tests need no more than this. `TestHost` of `@bridger/core/testing` is for a
test that [makes a plugin fail](./cookbook/07-failing-activation.md), and `SteppedHost` for one that
decides itself in which order things happen: there nothing goes on
until the test calls `step` or `runUntilIdle`: [core 21](../../references/core/behaviors/21-testing-host.md).

## Where next

- Writing plugins: [plugin author guide](./plugin-author-guide.md)
- Telling other plugins that something happened, or asking them: [which kind of
  event](./plugin-author-guide.md#which-kind-of-event)
- Replacing a plugin while the application runs: [with a way
  back](./hosting-guide.md#replacing-a-plugin-with-a-way-back)
- What the specification has and the packages do not yet: [planned](./planned.md)

Change log: 2026-12-29 — rewritten against `packages/core` and `packages/kit`; the page was written for the prototype. `bridger dev` and the kit's test harness moved to [planned](./planned.md). 2026-12-29 — `Plugin.define` in place of the kit's `definePlugin` (CCR-BR-124). 2026-12-30 — what to install, and how to run the program and its test. 2026-12-31 — `install` waits, and `Bridger.baseOf` (CCR-BR-171).
