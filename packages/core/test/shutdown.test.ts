// Closing a host and what it reports (references/core behaviour 12). The order of the stops themselves is in removal.test.ts.
import { expect } from "@effect/vitest"
import { type Context, Cause, Deferred, Effect, Exit, Fiber, Layer, ManagedRuntime, Schema, Stream } from "effect"
import { Bridger, CloseReport, IdGenerator, Plugin } from "../src/index.js"
import { A, B, C, chain, closable, D, entry, failureOf, holding, id, installed, logged, service, settle, pass, the, based } from "./support.js"
import { it, plants } from "./watched.js"

const leaky = <I>(name: string, key: Context.Key<I, string>, message = "busy") => service(name, key, [], [], Effect.die(message))

it.effect("BEH-BR-105, 106, 109: shutdown stops everything and reports it; a later call gets the same report, every other one HostClosed", () => Effect.gen(function* () {
  const log: Array<string> = []
  const { close, host } = yield* installed([...chain(log), service("waits", C, [D])])
  yield* host.install(service("off", D, []), { disabled: true })
  const report = yield* host.shutdown()
  expect(report).toEqual({ stopped: [id("b"), id("a")], failed: [], forced: [], durationMs: 0, audit: { state: "unwired" } })
  expect(yield* Schema.decodeUnknownEffect(CloseReport)(JSON.parse(JSON.stringify(report)))).toEqual(report)
  expect(log).toEqual(["b closed before a", "a closed"])
  expect((yield* host.snapshot).plugins).toEqual([])
  expect(yield* Effect.flip(host.install(service("late", A, [])))).toMatchObject({ _tag: "HostClosed" })
  expect(yield* Effect.flip(host.plugin("a").inspect)).toMatchObject({ _tag: "HostClosed" })
  expect(yield* host.shutdown({ timeout: 1 })).toBe(report)
  yield* close
  expect(yield* host.shutdown()).toBe(report)
  expect((yield* Stream.runCollect(host.events)).at(-1)).toMatchObject({ type: "closed" })
}))

it.effect("BEH-BR-105: an install that a close has overtaken on its way installs nothing", () => Effect.gen(function* () {
  let ids = 0, slow = false
  const held = yield* Deferred.make<void>(), next = Effect.suspend(() => { const id = `id-${++ids}`; return slow ? Effect.as(Deferred.await(held), id) : Effect.succeed(id) })
  const { close, host } = yield* Effect.provideService(closable(), IdGenerator, { next })
  slow = true
  const late = yield* Effect.forkChild(Effect.flip(host.install(service("late", A, []))))
  yield* settle
  slow = false
  yield* close
  yield* Deferred.succeed(held, undefined)
  expect(yield* Fiber.join(late)).toMatchObject({ _tag: "HostClosed" })
  expect((yield* host.snapshot).plugins).toEqual([])
}))

it.effect("BEH-BR-106, 107: who needed more than the drain limit, whose callers were interrupted, and what leaked, now or before", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, []), service("slow", B, []), leaky("leaks", C), leaky("old", D, "stuck")], { timeouts: { drain: "5 seconds" } })
  yield* Effect.exit(host.plugin("old").disable())
  const gate = yield* Deferred.make<void>()
  const using = [yield* holding(host, A, yield* Deferred.make<void>()), yield* holding(host, B, gate)]
  yield* settle
  const closing = yield* Effect.forkChild(host.shutdown({ timeout: "40 seconds" }))
  yield* settle
  yield* pass("4999 millis")
  yield* pass("1 millis")
  yield* Deferred.succeed(gate, undefined)
  yield* pass("14999 millis")
  expect(the(using[0]).pollUnsafe()).toBeUndefined()
  yield* pass("1 millis")
  expect(failureOf(yield* Fiber.join(the(using[0])))).toMatchObject({ _tag: "LeaseRevoked" })
  const report = yield* Fiber.join(closing), late = (key: string) => `1 still in use after 5000 ms (the application, which uses test/${key})`
  expect(report).toEqual({
    stopped: [id("slow"), id("a")], forced: [id("a")], durationMs: 20_000, audit: { state: "unwired" },
    failed: [{ ...id("a"), cause: "drain", message: late("A") }, { ...id("slow"), cause: "drain", message: late("B") }, { ...id("leaks"), cause: "cleanup", message: "busy" }, { ...id("old"), cause: "cleanup", message: "stuck" }]
  })
  // The last snapshot shows exactly the leaks.
  expect((yield* host.snapshot).plugins.map((p) => p.id)).toEqual(["leaks", "old"])
}))

it.effect("BEH-BR-106: a host without a drain limit reports nobody as slow, and one that drains in time neither", () => Effect.gen(function* () {
  for (const drainTimeout of ["forever", "10 seconds"] as const) {
    const { host } = yield* installed([service("a", A, [])], { timeouts: { drain: drainTimeout } })
    const gate = yield* Deferred.make<void>()
    yield* holding(host, A, gate)
    yield* settle
    const closing = yield* Effect.forkChild(host.shutdown({ timeout: "3 minutes" }))
    yield* settle
    yield* pass(drainTimeout === "forever" ? "59 seconds" : "9 seconds")
    yield* Deferred.succeed(gate, undefined)
    expect(yield* Fiber.join(closing)).toMatchObject({ stopped: [id("a")], failed: [], forced: [] })
  }
}))

it.effect("BEH-BR-106: the report is about the close alone", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, []), service("c", C, [])], { timeouts: { drain: "5 seconds" } }), gate = yield* Deferred.make<void>()
  yield* holding(host, A, yield* Deferred.make<void>())
  yield* holding(host, C, gate)
  yield* settle
  const before = [yield* Effect.forkChild(host.plugin("a").restart({ drain: "1 second", onDrainTimeout: "revoke" })), yield* Effect.forkChild(host.plugin("c").restart({ drain: "forever" }))]
  yield* settle
  yield* pass("6 seconds")
  yield* Deferred.succeed(gate, undefined)
  for (const fiber of before) yield* Fiber.join(fiber)
  yield* host.install(Plugin.fromLayer({ id: "b", requires: [A], provides: [] }, () => Layer.effectDiscard(Effect.never)), { onFailure: "report" })
  yield* settle
  expect(yield* host.shutdown({ timeout: "6 seconds" })).toEqual({ stopped: [id("c"), id("a")], failed: [], forced: [], durationMs: 0, audit: { state: "unwired" } })
}))

it.effect("BEH-BR-105, 107: the close takes over the stop of a plugin that broke, and with it the limit", () => Effect.gen(function* () {
  let runtime!: Plugin.RuntimeShape
  const { host } = yield* installed([Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.map(Plugin.Runtime, (x) => { runtime = x; return "a" })))], { timeouts: { drain: "5 seconds" } })
  const using = yield* holding(host, A, yield* Deferred.make<void>())
  yield* settle
  yield* runtime.reportFailure(Cause.fail("lost"))
  yield* pass("4 seconds")
  const closing = yield* Effect.forkChild(host.shutdown({ timeout: "1 minute" }))
  yield* settle
  yield* pass("29 seconds")
  expect(using.pollUnsafe()).toBeUndefined()
  yield* pass("1 second")
  expect(yield* Fiber.join(closing)).toMatchObject({ stopped: [id("a")], forced: [id("a")], failed: [{ id: "a", cause: "drain" }] })
}))

it.effect("BEH-BR-105: a build that runs is interrupted at once, and releases what it has; one that will not be interrupted holds the close up for its limit alone", () => Effect.gen(function* () {
  const { host } = yield* closable(), log: Array<string> = []
  yield* host.install(Plugin.fromLayer({ id: "slow", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.andThen(Effect.addFinalizer(() => Effect.sync(() => { log.push("released") })), Effect.sleep("20 seconds")))), { onFailure: "report" })
  yield* settle
  expect(yield* host.shutdown()).toMatchObject({ stopped: [], failed: [], durationMs: 0 })
  expect(log).toEqual(["released"])
  const other = yield* closable()
  yield* other.host.install(Plugin.fromLayer({ id: "deaf", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.uninterruptible(Effect.sleep("20 seconds")))), { onFailure: "report" })
  yield* settle
  const closing = yield* Effect.forkChild(other.host.shutdown({ timeout: "10 seconds" }))
  yield* pass("5 seconds")
  expect(yield* Fiber.join(closing)).toMatchObject({ failed: [{ ...id("deaf"), cause: "cleanup" }], durationMs: 5000 })
}))

it.effect("BEH-BR-074, 106: a cleanup that is being tried again when the host closes counts by how that ends", () => Effect.gen(function* () {
  for (const fixed of [true, false]) {
    const again = yield* Deferred.make<void>()
    let tries = 0
    const { host } = yield* installed([service("a", A, [], [], Effect.suspend(() => ++tries === 1 ? Effect.die("busy") : Effect.andThen(Deferred.await(again), fixed ? Effect.void : Effect.die("still busy"))))])
    yield* Effect.exit(host.plugin("a").disable())
    const trying = yield* Effect.forkChild(Effect.exit(host.plugin("a").retryCleanup()))
    yield* settle
    const closing = yield* Effect.forkChild(host.shutdown())
    yield* settle
    yield* Deferred.succeed(again, undefined)
    expect(failureOf(yield* Fiber.join(trying))).toMatchObject({ _tag: "HostClosed" })
    expect(yield* Fiber.join(closing)).toMatchObject(fixed ? { stopped: [id("a")], failed: [] } : { stopped: [], failed: [{ id: "a", cause: "cleanup", message: "still busy" }] })
  }
}))

it.effect("BEH-BR-105, 109: calls share one shutdown under the first limit, and none of them can stop it by leaving", () => Effect.gen(function* () {
  const { close, host } = yield* installed([service("a", A, [])])
  yield* holding(host, A, yield* Deferred.make<void>())
  yield* settle
  const first = yield* Effect.forkChild(host.shutdown({ timeout: "20 seconds" }))
  yield* settle
  const second = yield* Effect.forkChild(host.shutdown({ timeout: "1 second" })), scope = yield* Effect.forkChild(close)
  yield* settle
  yield* Fiber.interrupt(first)
  yield* pass("9 seconds")
  expect([second.pollUnsafe(), scope.pollUnsafe()]).toEqual([undefined, undefined])
  yield* pass("1 second")
  expect(yield* Fiber.join(second)).toMatchObject({ forced: [id("a")], durationMs: 10_000 })
  expect(scope.pollUnsafe()).toEqual(Exit.void)
}))

it.effect("BEH-BR-105: a build and a finalizer cannot shut down the host that waits for them; a caller with a lease can", () => Effect.gen(function* () {
  let host!: Bridger.Host
  const refused: Array<unknown> = [], attempt = Effect.suspend(() => Effect.flatMap(Effect.flip(host.shutdown()), (e) => Effect.sync(() => { refused.push(e) })))
  const { host: made } = yield* closable()
  host = made
  yield* host.install(Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.as(Effect.andThen(Effect.orDie(attempt), Effect.addFinalizer(() => Effect.orDie(attempt))), "a"))))
  yield* host.awaitIdle()
  expect(refused).toMatchObject([{ _tag: "WouldDeadlock", ...id("a") }])
  expect(yield* entry(host, "a")).toMatchObject({ state: "active" })
  const calling = yield* Effect.forkChild(Effect.exit(host.use(A, () => host.shutdown({ timeout: "1 second" }))))
  yield* settle
  yield* pass("1 second")
  expect(failureOf(yield* Fiber.join(calling))).toMatchObject({ _tag: "LeaseRevoked" })
  expect(yield* host.shutdown()).toMatchObject({ forced: [id("a")], stopped: [id("a")] })
  expect(refused).toHaveLength(2)
}))

it.effect("BEH-BR-108: onClose gets the report once, whoever began the close; only the scope waits for it, and logs what nobody else was told", () => {
  const { layer, lines } = logged()
  return Effect.gen(function* () {
    for (const explicit of [true, false]) {
      lines.length = 0
      const reports: Array<unknown> = [], gate = yield* Deferred.make<void>()
      let host!: Bridger.Host
      const { close, host: made } = yield* closable({ onClose: (report) => Effect.gen(function* () {
        reports.push(report, yield* Effect.orDie(host.shutdown()))
        yield* Deferred.await(gate)
      }) })
      host = made
      yield* host.install(leaky("a", A))
      yield* host.awaitIdle()
      const report = explicit ? yield* host.shutdown() : undefined
      const closing = yield* Effect.forkChild(close)
      yield* settle
      expect(closing.pollUnsafe()).toBeUndefined()
      yield* Deferred.succeed(gate, undefined)
      yield* Fiber.join(closing)
      expect(reports).toEqual([report ?? reports[0], reports[0]])
      expect(lines.filter((l) => l.includes("the host closed"))).toEqual(explicit ? [] : ["Error Bridger: the host closed, but plugin a did not clean up: busy"])
    }
  }).pipe(Effect.provide(layer))
})

it.effect("BEH-BR-108: an onClose that throws is logged, and the rest still closes", () => {
  const { layer, lines } = logged()
  return Effect.gen(function* () {
    let released = false
    const { close, host } = yield* closable({ onClose: () => { throw new Error("no") }, base: Bridger.base({ provides: [], build: Layer.effectDiscard(Effect.addFinalizer(() => Effect.sync(() => { released = true }))) }) })
    yield* host.shutdown()
    expect(released).toBe(false)
    yield* close
    expect(released).toBe(true)
    expect(lines.map((l) => l.split(",")[0])).toEqual(["Error Bridger: onClose failed"])
  }).pipe(Effect.provide(layer))
})

it.effect("BEH-BR-109: `closed` stays the last event, for a late subscriber too, whatever still ends afterwards", () => Effect.gen(function* () {
  const { host } = yield* closable({ base: based(A, "base"), limits: { eventBuffer: 1 } })
  yield* Effect.forkChild(Effect.exit(host.use(A, () => Effect.never, { timeout: "5 seconds" })))
  yield* settle
  yield* host.shutdown()
  yield* pass("5 seconds")
  expect((yield* Stream.runCollect(host.events)).map((e) => e.type)).toEqual(["closed"])
}))

it("BEH-BR-111: a program without Effect gets the report before it disposes of the runtime", async () => {
  const runtime = ManagedRuntime.make(Bridger.layer())
  await runtime.context()
  await runtime.runPromise(Effect.flatMap(Bridger.Host, (host) => Effect.andThen(host.install(service("a", A, [])), host.awaitIdle())))
  const report = await runtime.runPromise(Effect.flatMap(Bridger.Host, (host) => host.shutdown()))
  expect(report).toMatchObject({ stopped: [id("a")], failed: [] })
  await runtime.dispose()
})

it.effect("BEH-BR-105, 107: the time of a shutdown bounds all of it: builds, calls and cleanups that hang, one after the other", () => Effect.gen(function* () {
  yield* plants("fibers")
  const { close, host } = yield* installed([
    // Each cleans up only after those that need it.
    service("a", A, [], [], Effect.never), service("b", B, [A], [], Effect.never), service("c", C, [B], [], Effect.never)
  ], { timeouts: { shutdown: "10 seconds", close: "forever" } })
  yield* host.install(Plugin.fromLayer({ id: "hangs" }, () => Layer.effectDiscard(Effect.never)), { onFailure: "report" })
  yield* host.install(Plugin.fromLayer({ id: "stubborn" }, () => Layer.effectDiscard(Effect.uninterruptible(Effect.never))), { onFailure: "report" })
  // It cannot be interrupted either.
  yield* Effect.forkDetach(host.use(C, () => Effect.uninterruptible(Effect.never)))
  yield* settle
  const closing = yield* Effect.forkChild(host.shutdown())
  yield* pass("5 seconds")
  expect((yield* host.snapshot).plugins.map((p) => p.id)).toEqual(["a", "b", "c", "stubborn"])
  // Half of what is left for each: the call, then the cleanups of "c", "b" and "a".
  yield* pass("4 seconds")
  expect(closing.pollUnsafe()).toBeUndefined()
  yield* pass("1 second")
  const report = yield* Fiber.join(closing), message = "a finalizer is still running, and the shutdown has to go on"
  expect(report).toMatchObject({ stopped: [], forced: [id("c")] })
  expect(report.durationMs).toBeGreaterThan(9000)
  expect(report.durationMs).toBeLessThan(10_000)
  expect(report.failed.map((x) => [x.id, x.cause, x.message])).toEqual([["c", "drain", "1 still in use, though interrupted (the application, which uses test/C)"], ...["a", "b", "c"].map((name) => [name, "cleanup", message]), ["stubborn", "cleanup", `the host closed before it was done; then its cleanup failed: ${message}`]])
  yield* close
}))

it.effect("BEH-BR-107: a cleanup that hangs leaves time for that of its provider", () => Effect.gen(function* () {
  yield* plants("fibers")
  const log: Array<string> = []
  const { host } = yield* installed([service("a", A, [], log, Effect.sleep("2 seconds")), service("b", B, [A], [], Effect.never)], { timeouts: { shutdown: "10 seconds" } })
  const closing = yield* Effect.forkChild(host.shutdown())
  yield* pass("10 seconds")
  expect(yield* Fiber.join(closing)).toMatchObject({ stopped: [id("a")], failed: [{ id: "b", cause: "cleanup" }], durationMs: 7000 })
  expect(log).toEqual(["a closed"])
}))

it.effect("BEH-BR-105: a build, a load and a source of configuration that hang are cut short at once", () => Effect.gen(function* () {
  const { layer, lines } = logged()
  yield* Effect.gen(function* () {
    const { host } = yield* installed([], { config: () => Effect.never, timeouts: { shutdown: "10 seconds" } })
    yield* host.install(Plugin.define({ id: "configured", config: Schema.Struct({ n: Schema.Number }) }, () => Effect.void), { onFailure: "report" })
    const lazy = Plugin.lazy({ manifest: { manifestVersion: 1, id: "lazy", version: "1.0.0", requires: [], provides: [{ serviceId: A.key }] }, load: Effect.never })
    yield* host.install(lazy)
    yield* host.install(service("user", B, [A]), { onFailure: "report" })
    yield* settle
    expect(yield* host.shutdown()).toMatchObject({ stopped: [], failed: [], durationMs: 0 })
  }).pipe(Effect.provide(layer))
  expect(lines.filter((line) => line.includes("did not start"))).toEqual([])
}))
