// What a plugin acquires with a name, and what is told of it when it is not released (references/core behaviours 06 and 13).
import { expect } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber, Layer, Scope } from "effect"
import { Plugin } from "../src/index.js"
import { A, audit, by, entry, failureOf, fork, holding, id, installed, pass, service, settle, states, the, untyped } from "./support.js"
import { it, plants } from "./watched.js"

type Build = (runtime: Plugin.RuntimeShape) => Effect.Effect<unknown, string, Scope.Scope>
const owning = (build: Build, more: Partial<Plugin.Any> = {}): Plugin.Any => ({
  ...Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.as(Effect.flatMap(Plugin.Runtime, build), "a"))), ...more
})
/** Fails so many times, and says each time that it has run. */
const releasing = (log: Array<string>, name: string, failures = 0) => () => Effect.suspend(() => { log.push(name); return failures-- > 0 ? Effect.die(`${name} busy`) : Effect.void })

it.effect("BEH-BR-119: what is acquired with a name is listed until it is released, in the order of `acquireRelease`", () => Effect.gen(function* () {
  const log: Array<string> = [], inner = yield* Scope.make()
  let given: unknown, ends: unknown
  const { host } = yield* installed([owning(({ acquire }) => Effect.gen(function* () {
    given = yield* acquire("socket", Effect.succeed("secret value"), releasing(log, "socket"))
    yield* acquire("mail", Effect.void, releasing(log, "mail"), { irreversible: true })
    yield* Scope.provide(acquire("lock", Effect.void, (_, exit) => Effect.sync(() => { ends = exit })), inner)
  }))])
  const held = [{ label: "socket", state: "held" }, { label: "mail", irreversible: true, state: "held" }]
  expect(given).toBe("secret value")
  expect((yield* host.plugin("a").inspect).resources).toEqual([...held, { label: "lock", state: "held" }])
  yield* Scope.close(inner, Exit.fail("why"))
  expect(ends).toEqual(Exit.fail("why"))
  const inspection = yield* host.plugin("a").inspect
  expect(inspection.resources).toEqual(held)
  expect(JSON.stringify(inspection)).not.toContain("secret value")
  yield* host.plugin("a").disable()
  expect([log, (yield* host.plugin("a").inspect).resources]).toEqual([["mail", "socket"], []])
}))

it.effect("BEH-BR-119: an `acquire` that fails leaves nothing behind, and an option that nobody knows is refused", () => Effect.gen(function* () {
  const log: Array<string> = []
  const { host } = yield* installed([owning(({ acquire }) => Effect.andThen(acquire("fine", Effect.void, releasing(log, "fine")), acquire("socket", Effect.fail("refused"), releasing(log, "socket"))))])
  expect(yield* entry(host, "a")).toMatchObject({ state: "failed", failure: { phase: "build", message: "refused" } })
  expect([log, (yield* host.plugin("a").inspect).resources]).toEqual([["fine"], []])
  const misspelt = untyped<Plugin.AcquireOptions>({ irreversibel: true })
  const other = yield* installed([owning(({ acquire }) => acquire("socket", Effect.void, () => Effect.void, misspelt))])
  expect(yield* entry(other.host, "a")).toMatchObject({ failure: { message: `plugin a, acquire socket: the option "irreversibel" is none of irreversible` } })
}))

it.effect("BEH-BR-046, 074, 119: a release that fails is told of by its label, and stays listed until `retryCleanup` has released it", () => Effect.gen(function* () {
  const log: Array<string> = []
  const { host } = yield* installed([owning(({ acquire }) => Effect.gen(function* () {
    yield* acquire("socket", Effect.void, releasing(log, "socket", 2))
    yield* Effect.addFinalizer(releasing(log, "plain", 1))
    yield* acquire("file", Effect.void, releasing(log, "file", 1), { irreversible: true })
    yield* acquire("fine", Effect.void, releasing(log, "fine"))
  }))])
  const causes = [{ message: "file busy", label: "file" }, { message: "plain busy" }, { message: "socket busy", label: "socket" }]
  const error = yield* Effect.flip(host.plugin("a").restart())
  expect(error).toMatchObject({ _tag: "CleanupError", ...id("a"), message: "file busy" })
  expect(error).toHaveProperty("causes", causes)
  expect(yield* entry(host, "a")).toHaveProperty("failure.causes", causes)
  expect((yield* host.plugin("a").inspect).resources).toEqual([{ label: "socket", state: "release-failed" }, { label: "file", irreversible: true, state: "release-failed" }])
  log.length = 0
  expect(yield* Effect.flip(host.plugin("a").retryCleanup())).toHaveProperty("causes", [{ message: "socket busy", label: "socket" }])
  expect((yield* host.plugin("a").inspect).resources).toEqual([{ label: "socket", state: "release-failed" }])
  yield* host.plugin("a").retryCleanup()
  expect([log, (yield* host.plugin("a").inspect).resources]).toEqual([["file", "plain", "socket", "socket"], []])
}))

it.effect("BEH-BR-119: two resources that fail with the same error are told apart", () => Effect.gen(function* () {
  const same = new Error("busy")
  const { host } = yield* installed([owning(({ acquire }) => Effect.andThen(acquire("one", Effect.void, () => Effect.die(same)), acquire("two", Effect.void, () => Effect.die(same))))])
  const error = yield* Effect.flip(host.plugin("a").remove())
  expect(error).toHaveProperty("causes", [{ message: "busy", label: "two" }, { message: "busy", label: "one" }])
}))

it.effect("BEH-BR-119: what a failed build, and work beside the plugin, could not release has its label too", () => Effect.gen(function* () {
  yield* plants("defects")
  const log: Array<string> = []
  const { host } = yield* installed([owning(({ acquire }) => Effect.andThen(acquire("socket", Effect.void, releasing(log, "socket", 1)), Effect.fail("no")))])
  expect(yield* entry(host, "a")).toHaveProperty("failure.causes", [{ message: "socket busy", label: "socket" }])
  expect((yield* host.plugin("a").inspect).resources).toEqual([{ label: "socket", state: "release-failed" }])
  const beside = yield* installed([owning(({ acquire, background }) => background("loop", Effect.andThen(acquire("queue", Effect.void, releasing(log, "queue", 1)), Effect.never)))])
  yield* settle
  expect((yield* beside.host.plugin("a").inspect).resources).toEqual([{ label: "queue", state: "held" }])
  expect(yield* Effect.flip(beside.host.plugin("a").remove())).toHaveProperty("causes", [{ message: "background loop: queue busy", label: "queue" }])
}))

it.effect("BEH-BR-119: a release that outlasts the limit is `held` until it is over", () => Effect.gen(function* () {
  const until = yield* Deferred.make<void>()
  const { host } = yield* installed([owning(({ acquire }) => acquire("socket", Effect.void, () => Deferred.await(until)), { closeTimeout: "1 second" })])
  const removing = yield* fork(host.plugin("a").remove())
  yield* pass("1 second")
  expect(failureOf(yield* Fiber.join(removing))).toMatchObject({ _tag: "CleanupError", message: "a finalizer is still running after 1000 ms" })
  expect((yield* host.plugin("a").inspect).resources).toEqual([{ label: "socket", state: "held" }])
  yield* Deferred.succeed(until, undefined)
  yield* settle
  expect((yield* host.plugin("a").inspect).resources).toEqual([])
}))

it.effect("BEH-BR-046, 119, 199: the record of an acknowledged leak has every cause and what was not released, in words that `auditMessage` has seen", () => Effect.gen(function* () {
  const { records, wired } = audit(), log: Array<string> = []
  let runtime!: Plugin.RuntimeShape
  const parent = Plugin.fromLayer({ id: "app", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.map(Plugin.Runtime, (x) => { runtime = x })))
  const { host } = yield* installed([parent], { auditMessage: (message) => message.replace("busy", "***") }).pipe(wired)
  const leaks = (kid: Plugin.Any) => Effect.gen(function* () {
    const handle = yield* runtime.mount(kid)
    yield* handle.requireActive()
    yield* Effect.flip(handle.unmount(by("x", "over")))
    yield* settle
    return the(records.findLast(({ operation }) => operation === "leak-acknowledged")).error
  })
  expect(yield* leaks(owning(({ acquire }) => Effect.gen(function* () {
    yield* acquire("mail", Effect.void, releasing(log, "mail", 1), { irreversible: true })
    yield* Effect.addFinalizer(releasing(log, "plain", 1))
  })))).toEqual({
    _tag: "CleanupError", message: "plain ***", causes: [{ message: "plain ***" }, { message: "mail ***", label: "mail" }],
    resources: [{ label: "mail", irreversible: true, state: "release-failed" }]
  })
  expect(yield* leaks(service("b", A, [], [], Effect.die("busy")))).toEqual({ _tag: "CleanupError", message: "***", causes: [{ message: "***" }] })
  expect(states(yield* host.snapshot)).toEqual({ app: "active" })
}))

it.effect("BEH-BR-119: `inspect` names the record of the request in flight, which is there only when somebody records", () => Effect.gen(function* () {
  for (const recorded of [true, false]) {
    const { records, wired } = audit(), { host } = yield* recorded ? wired(installed([service("a", A, [])])) : installed([service("a", A, [])]), until = yield* Deferred.make<void>()
    expect(yield* host.plugin("a").inspect).not.toHaveProperty("pending")
    yield* holding(host, A, until)
    yield* settle
    const removing = yield* fork(host.plugin("a").remove(by("r-1")))
    yield* settle
    const asked = records.find((r) => r.operation === "remove" && r.phase === "requested")
    expect(asked !== undefined).toBe(recorded)
    expect((yield* host.plugin("a").inspect).pending).toEqual({ operation: "remove", cold: false, correlationId: "r-1", ...(asked && { requestedRecordId: asked.recordId }) })
    yield* Deferred.succeed(until, undefined)
    yield* Fiber.join(removing)
  }
}))
