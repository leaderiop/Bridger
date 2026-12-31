// How a run ends that was never active, from the outcome that its build reports (BEH-BR-037, 039, 046, 125), without a host.
import { expect } from "@effect/vitest"
import { Deferred, Effect, Scope } from "effect"
import type { Unwanted } from "../src/Ending.js"
import { HOST_DIED, type BuildFailure } from "../src/Lifecycle.js"
import { become, runOf } from "../src/Registration.js"
import type { Unborn } from "../src/Stops.js"
import { A, B, the } from "./support.js"
import { it } from "./watched.js"
import { wired } from "./wired.js"
import { drive, origin, PUT, stopForGood, unlocked } from "./world.js"

const made = Effect.gen(function* () {
  const { add, log, stops } = yield* wired()
  /** Ends the run of a parent that has a child. `log` also tells when each scope closes; `leaks` has that of the parent fail. */
  const end = (how: Unborn, { leaks = false } = {}) => Effect.gen(function* () {
    const parent = add("app", A), kid = add("kid", B, [], { parent }), running = the(runOf(parent))
    for (const r of [parent, kid]) yield* Scope.addFinalizer(the(runOf(r)).scope, Effect.suspend(() => {
      log.push(`${r.def.id} closed`)
      return leaks && r === parent ? Effect.die("stuck") : Effect.void
    }))
    if (how.kind === "built") stopForGood(parent, how.drive, { system: true, phase: "closing" })
    else become(unlocked, parent, PUT.clearing(parent))
    yield* stops.endUnborn(parent, running, how)
    expect(yield* Deferred.isDone(running.ended)).toBe(true)
    return parent.status
  })
  return { end, log }
})
const failure = { phase: "build", code: "BuildFailed", message: "no route" } as const
const broken: BuildFailure = { message: failure.message, failure, end: (clear) => Effect.as(clear, []) }
const unwanted: Unwanted = { why: { trigger: "operator" }, system: false, under: { kind: "own", origin } }
/** The child goes, for this reason, before the scope of its parent closes. */
const inOrder = (why: string) => [`active>stopping kid ${why}`, "kid closed", "plugin-removed kid", "app closed"]

it.effect("BEH-BR-037, 125: a build that failed ends its children, then its scope, and fails its plugin", () => Effect.gen(function* () {
  const { end, log } = yield* made
  expect(yield* end({ kind: "failed", drive: drive(), broken, unwanted: undefined })).toMatchObject({ state: "failed", phase: "broken", failure })
  expect(log).toEqual([...inOrder("system"), "starting>failed app system"])
}))
it.effect("BEH-BR-039: one that is unwanted besides leaves its plugin as why it is unwanted says, and only its leak counts", () => Effect.gen(function* () {
  const { end, log } = yield* made
  expect(yield* end({ kind: "failed", drive: drive(), broken, unwanted })).toMatchObject({ state: "waiting" })
  expect(log.at(-1)).toBe("starting>waiting app operator")
}))
it.effect("BEH-BR-039, 046: what an unwanted build that failed has leaked fails its plugin all the same", () => Effect.gen(function* () {
  const { end } = yield* made
  expect(yield* end({ kind: "failed", drive: drive(), broken, unwanted }, { leaks: true })).toMatchObject({ state: "failed", phase: "leaked", failure: { message: "no route; then its cleanup failed: stuck" } })
}))
it.effect("BEH-BR-039, 125: a build that nobody wants ends its children, then its scope, and has not failed", () => Effect.gen(function* () {
  const { end, log } = yield* made
  expect(yield* end({ kind: "built", drive: drive() })).toMatchObject({ state: "waiting" })
  expect(log).toEqual([...inOrder("dependency-loss"), "stopping>waiting app system"])
}))
it.effect("BEH-BR-107, 125: a run whose step has died fails with what it may still hold: its children go, and its own scope is not closed", () => Effect.gen(function* () {
  const { end, log } = yield* made
  expect(yield* end({ kind: "died" })).toMatchObject({ state: "failed", phase: "leaked", failure: { message: HOST_DIED } })
  expect(log).toEqual([...inOrder("system").filter((x) => x !== "app closed"), "starting>failed app system"])
}))
