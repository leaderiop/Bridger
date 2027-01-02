import * as NodeRuntime from "@effect/platform-node/NodeRuntime"
import { Effect } from "effect"
import { mkdirSync } from "node:fs"
import { desk } from "./desk.ts"

const directory = process.env["DESK_DIRECTORY"] ?? "data", port = Number(process.env["DESK_PORT"] ?? 8080)

// It ends with SIGINT or SIGTERM: the web server answers who is waiting, and then the shops close.
NodeRuntime.runMain(Effect.scoped(Effect.gen(function* () {
  mkdirSync(directory, { recursive: true })
  yield* desk({ directory, port })
  return yield* Effect.never
})))
