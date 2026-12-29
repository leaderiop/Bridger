// What counts against a caller that waits, where the waits differ: its leases, the plugin whose code it runs, or both (BEH-BR-088).
import { expect } from "@effect/vitest"
import { Effect, Layer, Result, Schema } from "effect"
import { Bridger, Plugin } from "../src/index.js"
import { A, B, broken, errorOf, id, installed, pass, service } from "./support.js"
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

const configured = (name: string) => Plugin.define({ id: name, requires: [], provides: [], config: Schema.String, build: Layer.empty })
/** Reads "x" for every plugin; once armed, it first makes a call to the host. */
const calling = () => {
  const at: { call?: Effect.Effect<unknown, unknown>; seen: Array<unknown> } = { seen: [] }
  const config = () => Effect.suspend(() => {
    const { call } = at
    delete at.call
    return call ? Effect.as(Effect.andThen(Effect.result(call), (result) => Effect.sync(() => { at.seen.push(Result.isFailure(result) ? result.failure : "done") })), "y") : Effect.succeed("x")
  })
  return { at, config }
}
const deadlock = (name: string) => ({ _tag: "WouldDeadlock", ...id(name) })

it.effect("BEH-BR-088: a source read for a lease holder's reconfigure cannot remove what that holder uses", () => Effect.gen(function* () {
  const { at, config } = calling(), { host } = yield* installed([service("a", A, []), configured("b")], { config })
  at.call = host.remove("a", { drain: "10 seconds" })
  yield* Effect.forkChild(Effect.exit(host.use(A, () => host.reconfigure("b", "source"))))
  yield* pass(0)
  expect(at.seen).toMatchObject([deadlock("a")])
}))

it.effect("BEH-BR-088: a source read for a build's reconfigure cannot restart the plugin that builds", () => Effect.gen(function* () {
  const { at, config } = calling(), { host } = yield* installed([configured("b")], { config })
  at.call = host.restart("p")
  yield* host.install(Plugin.define({ id: "p", requires: [Bridger.Host], provides: [], build: Layer.effectDiscard(Effect.flatMap(Bridger.Host, (inside) => inside.reconfigure("b", "source"))) }))
  yield* pass(0)
  expect(at.seen).toMatchObject([deadlock("p")])
}))
