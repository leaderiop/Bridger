// A call that waits for its service while that is on its way (references/core behaviour 09, BEH-BR-081).
import { describe, expect } from "@effect/vitest"
import { Deferred, Effect, Fiber, Layer, type Exit } from "effect"
import { Annotation, Plugin, type Bridger } from "../src/index.js"
import { A, B, errorOf, fork, installed, pass, service, settle } from "./support.js"
import { it } from "./watched.js"

/** What the fiber of `fork` came to. */
const joined = <A, E>(fiber: Fiber.Fiber<Exit.Exit<A, E>>) => Effect.flatten(Fiber.join(fiber))
const slow = (text: string, delay = 1) => Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.delay(Effect.succeed(text), `${delay} seconds`)))
const ask = (host: Bridger.Host, waitFor: "5 seconds" | "500 millis" = "5 seconds") => host.use(A, Effect.succeed, { waitFor })

describe("BEH-BR-081: waitFor", () => {
  it.effect("a call sees nothing of a replacement but its time", () => Effect.gen(function* () {
    const { host } = yield* installed([])
    yield* host.install(slow("old"), { onFailure: "report" })
    const first = yield* fork(ask(host))
    yield* pass("1 second")
    expect(yield* joined(first)).toBe("old")
    yield* fork(host.plugin("a").replace(slow("new")))
    yield* settle
    expect(yield* errorOf(host.use(A, Effect.succeed))).toMatchObject({ _tag: "ServiceUnavailable" })
    const all = yield* fork(Effect.all([ask(host), host.useAll({ a: A }, ({ a }) => Effect.succeed(a), { waitFor: "5 seconds" }), Effect.scoped(Effect.map(host.lease({ a: A }, { waitFor: "5 seconds" }), ({ a }) => a))], { concurrency: 3 }))
    yield* pass("1 second")
    expect(yield* joined(all)).toEqual(["new", "new", "new"])
  }))
  it.effect("a stop that is taken back brings the service back too", () => Effect.gen(function* () {
    const { host } = yield* installed([service("a", A, [])]), done = yield* Deferred.make<void>()
    const long = yield* fork(host.use(A, () => Deferred.await(done)))
    yield* settle
    const removal = yield* fork(Effect.flip(host.plugin("a").remove({ drain: "1 second" })))
    yield* settle
    const call = yield* fork(ask(host))
    yield* pass("1 second")
    expect((yield* joined(removal))._tag).toBe("DrainTimeout")
    yield* joined(call)
    yield* Deferred.succeed(done, undefined)
    yield* joined(long)
  }))
  it.effect("waits also for one that nobody has installed yet, and no longer than it was told, nor than the deadline of the caller", () => Effect.gen(function* () {
    const { host } = yield* installed([])
    const call = yield* fork(ask(host))
    yield* settle
    yield* host.install(service("a", A, []))
    yield* joined(call)
    yield* host.plugin("a").replace(slow("new", 60), { onFailure: "report" })
    for (const late of [ask(host, "500 millis"), ask(host).pipe(Annotation.add(Annotation.Deadline, { at: 500 }))]) {
      const fiber = yield* fork(errorOf(late))
      yield* pass("500 millis")
      expect(yield* joined(fiber)).toMatchObject({ _tag: "ServiceUnavailable", provider: { state: "starting" } })
    }
  }))
  it.effect("fails at once when nobody brings it by itself, or the caller is in its way", () => Effect.gen(function* () {
    const broken = Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.fail("no"))), { host } = yield* installed([broken])
    expect(yield* errorOf(ask(host))).toMatchObject({ provider: { state: "failed" } })
    yield* host.plugin("a").replace(service("a", A, [B]), { configFrom: "source", onFailure: "report" })
    yield* host.awaitIdle()
    expect(yield* errorOf(ask(host))).toMatchObject({ provider: { state: "waiting" } })
    yield* host.install(service("b", B, []))
    yield* host.awaitIdle()
    const removal = yield* Deferred.make<void>()
    yield* fork(Effect.andThen(Deferred.await(removal), host.plugin("a").restart({ onFailure: "report" })))
    expect(yield* host.use(A, () => Effect.andThen(Effect.andThen(Deferred.succeed(removal, undefined), settle), errorOf(ask(host))))).toMatchObject({ provider: { state: "stopping" } })
  }))
  it.effect("fails at once when one of several is brought by nobody, whichever is missed first", () => Effect.gen(function* () {
    const { host } = yield* installed([]), broken = Plugin.fromLayer({ id: "b", requires: [], provides: [B] }, () => Layer.effect(B, Effect.fail("no")))
    yield* host.install(broken, { onFailure: "report" })
    yield* host.install(slow("a", 3), { onFailure: "report" })
    const calls = yield* fork(Effect.all([errorOf(host.useAll({ a: A, b: B }, Effect.succeed, { waitFor: "5 seconds" })), errorOf(Effect.scoped(host.lease({ a: A, b: B }, { waitFor: "5 seconds" })))], { concurrency: 2 }))
    yield* settle
    expect(calls.pollUnsafe()).toBeDefined()
    expect(yield* joined(calls)).toMatchObject([{ _tag: "ServiceUnavailable" }, { _tag: "ServiceUnavailable" }])
  }))
  it.effect("does not begin the work again when that lacks a service", () => Effect.gen(function* () {
    let runs = 0
    const { host } = yield* installed([service("a", A, [])])
    expect(yield* errorOf(host.use(A, () => { runs++; return host.use(B, Effect.succeed) }, { waitFor: "5 seconds" }))).toMatchObject({ _tag: "ServiceUnavailable", serviceId: "test/B" })
    expect(runs).toBe(1)
  }))
  it.effect("a closing host ends the wait", () => Effect.gen(function* () {
    const { host } = yield* installed([]), call = yield* fork(errorOf(ask(host)))
    yield* settle
    yield* host.shutdown()
    expect(yield* joined(call)).toMatchObject({ _tag: "HostClosed" })
  }))
})
