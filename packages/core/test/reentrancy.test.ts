// What counts against a caller that waits, where the waits differ: its leases, the plugin whose code it runs, or both (BEH-BR-088).
import { expect } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { Bridger, Plugin } from "../src/index.js"
import { A, B, broken, errorOf, id, installed, service } from "./support.js"
import { it } from "./watched.js"

/** Runs `call` in the build of plugin p. */
const building = (call: (inside: Bridger.Host) => Effect.Effect<unknown, unknown>) => Plugin.define({ id: "p", requires: [Bridger.Host], provides: [], build: Layer.effectDiscard(Effect.flatMap(Bridger.Host, call)) })

it.effect("awaitIdle names the plugin whose code calls, not one that it uses", () => Effect.gen(function* () {
  // Names whose order in a set differs: an answer that depends on it is wrong for one of them.
  const { host } = yield* installed([service("a", A, []), service("b", B, [])]), named: Array<unknown> = []
  yield* host.install(building((inside) => Effect.gen(function* () {
    named.push(yield* errorOf(inside.use(A, () => inside.awaitIdle())), yield* errorOf(inside.use(B, () => inside.awaitIdle())))
  })))
  yield* host.awaitIdle()
  expect(named).toMatchObject([{ _tag: "WouldDeadlock", ...id("p") }, { _tag: "WouldDeadlock", ...id("p") }])
}))

it.effect("a replace with a rollback waits for a place to build in, which no lease takes", () => Effect.gen(function* () {
  const before = service("b", B, []), { host } = yield* installed([service("a", A, []), before])
  expect(yield* host.use(A, () => errorOf(host.replace(broken("b"), { onFailure: { rollback: before } })))).toMatchObject({ _tag: "ReplaceRolledBack", rollback: { state: "restored" } })
}))
