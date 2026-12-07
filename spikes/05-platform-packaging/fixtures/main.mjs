// Effect main run by NodeRuntime.runMain; prints markers so the parent can sync on them.
import { Effect } from "effect"
import { NodeRuntime } from "@effect/platform-node"
const mode = process.argv[2] ?? "never"
const program = Effect.gen(function*() {
  yield* Effect.addFinalizer(() => Effect.sync(() => console.log("FINALIZER_RAN")))
  console.log("READY")
  if (mode === "slow-finalizer") yield* Effect.addFinalizer(() => Effect.sleep("300 millis").pipe(Effect.andThen(Effect.sync(() => console.log("SLOW_FINALIZER_DONE")))))
  if (mode === "fail") return yield* Effect.fail("boom")
  if (mode === "ok") return
  return yield* Effect.never
}).pipe(Effect.scoped)
NodeRuntime.runMain(program)
