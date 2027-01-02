import * as NodeRuntime from "@effect/platform-node/NodeRuntime"
import * as NodeServices from "@effect/platform-node/NodeServices"
import { Config, Effect, FileSystem } from "effect"
import { desk } from "./desk.ts"

// It ends with SIGINT or SIGTERM: the web server answers who is waiting, and then the shops close.
NodeRuntime.runMain(Effect.scoped(Effect.gen(function* () {
  const directory = yield* Config.String("DESK_DIRECTORY").pipe(Config.withDefault("data"))
  const port = yield* Config.Int("DESK_PORT").pipe(Config.withDefault(8080)) // and not `Config.Port`, which refuses 0
  const fs = yield* FileSystem.FileSystem
  yield* fs.makeDirectory(directory, { recursive: true })
  yield* desk({ directory, port })
  return yield* Effect.never
})).pipe(Effect.provide(NodeServices.layer)))
