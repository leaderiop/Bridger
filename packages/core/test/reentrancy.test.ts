// What counts against a caller that waits, where the waits differ: its leases, the plugin whose code it runs, or both (BEH-BR-088).
import { expect } from "@effect/vitest"
import { Deferred, Effect, Fiber, Layer, Result, Schema, type Scope } from "effect"
import { NotActive, Bridger, Plugin, type PluginHandle } from "../src/index.js"
import { A, B, broken, C, closable, D, errorOf, failureOf, fork, id, installed, pass, service, rising, settle, states } from "./support.js"
import { it } from "./watched.js"

/** Runs `call` in the build of plugin p. */
const building = (call: (inside: Bridger.Host) => Effect.Effect<unknown, unknown>) => Plugin.fromLayer({ id: "p", requires: [Bridger.Host], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Bridger.Host, call)))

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
  expect(yield* host.use(A, () => errorOf(host.plugin("b").replace(broken("b"), { configFrom: "source", rollback: before })))).toMatchObject({ _tag: "ReplaceRolledBack", rollback: { state: "restored" } })
}))

const configured = (name: string) => Plugin.fromLayer({ id: name, requires: [], provides: [], config: Schema.String }, () => Layer.empty)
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
  at.call = host.plugin("a").remove({ drain: "10 seconds" })
  yield* Effect.forkChild(Effect.exit(host.use(A, () => host.plugin("b").reconfigure({ configFrom: "source" }))))
  yield* pass(0)
  expect(at.seen).toMatchObject([deadlock("a")])
}))

it.effect("BEH-BR-088: a source read for a build's reconfigure cannot restart the plugin that builds", () => Effect.gen(function* () {
  const { at, config } = calling(), { host } = yield* installed([configured("b")], { config })
  at.call = host.plugin("p").restart()
  yield* host.install(Plugin.fromLayer({ id: "p", requires: [Bridger.Host], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Bridger.Host, (inside) => inside.plugin("b").reconfigure({ configFrom: "source" })))))
  yield* pass(0)
  expect(at.seen).toMatchObject([deadlock("p")])
}))

/** Provides D once `build` is done. */
const providing = (build: (runtime: Plugin.RuntimeShape) => Effect.Effect<unknown, unknown, Scope.Scope>) => Plugin.fromLayer({ id: "app", requires: [], provides: [D] }, () => Layer.effect(D, Effect.gen(function* () {
  yield* build(yield* Plugin.Runtime)
  return "app"
})))

it.effect("BEH-BR-088: a lease holder does not wait for a plugin whose stop waits for that lease, from when that stop begins", () => Effect.gen(function* () {
  const { host } = yield* installed([]), seen: Array<unknown> = []
  const a = yield* host.install(service("a", A, [])), user = yield* host.install(service("user", B, [A]))
  yield* host.awaitIdle()
  yield* fork(host.use(A, () => Effect.gen(function* () {
    // Both are up, which is no wait.
    yield* a.requireActive()
    yield* user.requireActive()
    yield* Effect.sleep("1 second")
    seen.push(yield* errorOf(a.requireActive()), yield* errorOf(user.requireActive()))
  })))
  yield* fork(host.plugin("a").restart({ drain: "30 seconds" }))
  yield* pass("1 second")
  // "user" stops first, which waits for no lease; it comes back only with "a".
  expect(seen).toMatchObject([deadlock("a"), deadlock("user")])
  expect(states(yield* host.awaitIdle())).toEqual({ a: "active", user: "active" })
}))

it.effect("BEH-BR-088: a wait that has begun is refused once it can no longer end", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, [])]), user = yield* host.install(service("user", B, [A, C]))
  yield* host.install(rising("c", C, Effect.never), { onFailure: "report" })
  yield* settle
  const waiting = yield* fork(host.use(A, () => user.requireActive()))
  yield* settle
  // For a service that is still on its way, which the lease does not hold up.
  expect(waiting.pollUnsafe()).toBeUndefined()
  yield* fork(host.plugin("a").restart({ drain: "30 seconds" }))
  yield* settle
  expect(failureOf(yield* Fiber.join(waiting))).toMatchObject(deadlock("user"))
}))

it.effect("BEH-BR-088, 124: a build does not wait for itself, nor for what needs its services, however far", () => Effect.gen(function* () {
  const { host } = yield* installed([]), own = yield* Deferred.make<PluginHandle>(), seen: Array<unknown> = []
  const far = yield* host.install(service("far", B, [A])), group = yield* host.install(Plugin.group({ id: "suite" }, [{ plugin: service("one", C, [D]) }]))
  yield* host.install(service("near", A, [D]))
  yield* Deferred.succeed(own, yield* host.install(providing((runtime) => Effect.gen(function* () {
    const kid = yield* runtime.install(Plugin.fromLayer({ id: "kid", requires: [D], provides: [] }, () => Layer.empty))
    for (const handle of [yield* Deferred.await(own), kid, far, group]) seen.push(yield* errorOf(handle.requireActive({ timeout: "1 second" })))
  })), { onFailure: "report" }))
  yield* settle
  expect(seen).toMatchObject([deadlock("app"), deadlock("app/kid"), deadlock("far"), deadlock("suite/one")])
  expect(states(yield* host.awaitIdle())).toMatchObject({ app: "active", far: "active", near: "active", "suite/one": "active" })
}))

it.effect("BEH-BR-024: code that is done before what it waits for still waits: beside the plugin, and for what the caller does not hold up", () => Effect.gen(function* () {
  const { host } = yield* installed([]), log: Array<unknown> = []
  const needs = yield* host.install(service("needs", A, [D])), other = yield* host.install(rising("other", B, Effect.never), { onFailure: "report" })
  yield* host.install(providing((runtime) => Effect.gen(function* () {
    yield* runtime.background("waits", Effect.andThen(needs.requireActive(), Effect.sync(() => { log.push("needs is up") })), { onFailure: "fail-plugin" })
    // It takes long, which has nothing to do with this build.
    log.push(yield* errorOf(other.requireActive({ timeout: "1 second" })))
  })), { onFailure: "report" })
  yield* settle
  expect(log).toEqual([])
  yield* pass("1 second")
  expect(log).toEqual([new NotActive({ plugins: [{ ...id("other"), state: "starting" }], waited: "timeout" }), "needs is up"])
}))

it.effect("BEH-BR-088: a finalizer does not wait for a plugin that goes and comes back with its own", () => Effect.gen(function* () {
  const { host } = yield* installed([]), handles: Array<PluginHandle> = [], seen: Array<unknown> = []
  const ending = Plugin.fromLayer({ id: "app", requires: [], provides: [D] }, () => Layer.effect(D, Effect.as(Effect.addFinalizer(() => Effect.forEach(handles.splice(0), (handle) => Effect.map(Effect.orDie(errorOf(handle.requireActive({ timeout: "1 second" }))), (error) => { seen.push(error) }))), "app")))
  handles.push(yield* host.install(ending), yield* host.install(service("user", A, [D])))
  yield* host.awaitIdle()
  yield* fork(host.plugin("app").restart())
  yield* settle
  expect(seen).toMatchObject([deadlock("app"), deadlock("user")])
  expect(states(yield* host.awaitIdle())).toEqual({ app: "active", user: "active" })
}))

it.effect("BEH-BR-124: a build that waits for another plugin gives its place back", () => Effect.gen(function* () {
  const { host } = yield* closable({ limits: { concurrency: 1 } })
  yield* host.install(providing(() => Effect.flatMap(host.install(service("a", A, [])), (a) => a.requireActive())))
  yield* settle
  expect(states(yield* host.snapshot)).toEqual({ app: "active", a: "active" })
}))
