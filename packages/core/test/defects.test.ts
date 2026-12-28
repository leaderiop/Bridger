// What becomes of a host whose own steps die (BEH-BR-116): the clock and the log fail at every place where the host uses them, once or for good.
import { expect } from "@effect/vitest"
import { Clock, Deferred, Effect, Exit, type Fiber, Layer, Logger, Scope } from "effect"
import { Bridger, Plugin } from "../src/index.js"
import { A, audit, B, broken, C, fork, holding, pass, service, settle } from "./support.js"
import { it, plants } from "./watched.js"

const failing = Effect.map(Clock.Clock, (clock) => {
  let left = Infinity, stays = false, uses = 0
  const use = () => {
    uses++
    if (--left > 0) return
    if (!stays) left = Infinity
    throw new Error("out of order")
  }
  const using = <X>(real: Effect.Effect<X>) => Effect.andThen(Effect.sync(use), real)
  const here: Clock.Clock = Object.assign(Object.create(clock), { currentTimeMillis: using(clock.currentTimeMillis), monotonicTimeNanos: using(clock.monotonicTimeNanos) })
  return {
    here: <X, E, R>(effect: Effect.Effect<X, E, R>) => effect.pipe(Effect.provideService(Clock.Clock, here), Effect.provide(Logger.layer([Logger.make(use)]))),
    arm: (at: number, forGood: boolean) => { left = at; stays = forGood; uses = 0 }, uses: () => uses, heal: () => { left = Infinity }
  }
})

/** Shuts the host down, and tells how each call ended. */
const over = (host: Bridger.Host, scope: Scope.Closeable, calls: ReadonlyArray<Fiber.Fiber<Exit.Exit<unknown, unknown>>>) => Effect.gen(function* () {
  const shutdown = yield* fork(host.shutdown())
  for (let i = 0; i < 12; i++) yield* pass("1 second")
  const close = yield* fork(Scope.close(scope, Exit.void))
  for (let i = 0; i < 12; i++) yield* pass("1 second")
  const polled = shutdown.pollUnsafe(), ended = polled && Exit.isSuccess(polled) ? polled : undefined
  const how = { calls: calls.map((x) => x.pollUnsafe() !== undefined), shutdown: ended ? Exit.match(ended.value, { onFailure: () => "defect", onSuccess: ({ failed }) => failed.map(({ cause, id }) => `${id} ${cause}`).join() }) : undefined, close: close.pollUnsafe() !== undefined }
  yield* Effect.forEach([...calls, shutdown, close], (x) => Effect.sync(() => { x.interruptUnsafe() }))
  return how
})

/** A provider, a user of it with a child, and a lease; then a removal, and a shutdown beside it. Tells how each call ended. */
const removal = (arm: () => void, log: Array<string>) => Effect.gen(function* () {
  const scope = yield* Scope.make(), until = yield* Deferred.make<void>()
  const host = yield* Scope.provide(Bridger.make({ drainTimeout: "1 second", shutdownTimeout: "5 seconds" }), scope)
  const parent = Plugin.define({ id: "b", requires: [A], provides: [B], build: Layer.effect(B, Effect.gen(function* () {
    yield* Effect.addFinalizer(() => Effect.sync(() => { log.push("b closed") }))
    yield* (yield* Plugin.Runtime).install(service("kid", C, [], log))
    return "b"
  })) })
  arm()
  const calls: Array<Fiber.Fiber<Exit.Exit<unknown, unknown>>> = [yield* fork(host.install(service("a", A, [], log))), yield* fork(host.install(parent))]
  yield* settle
  yield* holding(host, B, until, log)
  yield* settle
  calls.push(yield* fork(host.remove("a", { force: true })))
  yield* pass("500 millis")
  return yield* over(host, scope, calls)
})

/** A cleanup that fails, is tried again, and fails once more; a build that fails; one that is replaced while it builds; all of it on record. */
const repairs = (arm: () => void, log: Array<string>) => Effect.gen(function* () {
  const scope = yield* Scope.make(), until = yield* Deferred.make<void>()
  let tries = 0
  const host = yield* audit().wired(Scope.provide(Bridger.make({ concurrency: 1, closeTimeout: "1 second" }), scope))
  arm()
  const calls: Array<Fiber.Fiber<Exit.Exit<unknown, unknown>>> = [
    yield* fork(host.install(service("a", A, [], log, Effect.suspend(() => ++tries < 3 ? Effect.die("busy") : Effect.void)))),
    yield* fork(host.disable("a")), yield* fork(host.retryCleanup("a")), yield* fork(host.retryCleanup("a")),
    yield* fork(host.install(broken("bad"))), yield* fork(host.retry("bad")),
    yield* fork(host.install(Plugin.define({ id: "slow", requires: [], provides: [B], build: Layer.effect(B, Effect.as(Deferred.await(until), "slow")) })))
  ]
  calls.push(yield* fork(host.replace(Plugin.define({ id: "slow", requires: [], provides: [B], build: Layer.succeed(B, "quick") }))))
  yield* Deferred.succeed(until, undefined)
  return yield* over(host, scope, calls)
})

for (const { closes, failed, name, story } of [
  { name: "a removal beside a shutdown", story: removal, failed: "b drain", closes: ["kid closed", "callback interrupted", "b closed", "a closed"] },
  { name: "cleanups and builds that fail", story: repairs, failed: "", closes: ["a closed"] }
])
  for (const [how, forGood] of [["once", false], ["for good", true]] as const)
    it.effect(`BEH-BR-107, 116: wherever a step of the host dies ${how} in ${name}, every call and the close come to an end`, () => Effect.gen(function* () {
      yield* plants("defects")
      const { arm, here, heal, uses } = yield* failing, run = (at: number, log: Array<string>) => story(() => arm(at, forGood), log).pipe(here)
      const whole: Array<string> = [], { calls, ...rest } = yield* run(Infinity, whole)
      expect(calls).not.toContain(false)
      expect(rest).toEqual({ shutdown: failed, close: true })
      expect(whole).toEqual(closes)
      const places = uses(), stuck: Array<unknown> = []
      expect(places).toBeGreaterThan(10)
      for (let at = 1; at <= places; at++) {
        const log: Array<string> = [], { calls, close, shutdown } = yield* run(at, log)
        heal()
        if (calls.includes(false) || !close || shutdown === undefined) stuck.push({ at, calls, close, shutdown })
        // Nothing closes twice, or under a user of it. A child uses nothing of its parent, and may outlive it when nothing works any more.
        const order = log.filter((x) => x !== "callback interrupted" && !(forGood && x === "kid closed"))
        expect(order, `at ${at}`).toEqual(closes.filter((x) => order.includes(x)))
      }
      expect(stuck).toEqual([])
    }), 20_000)
