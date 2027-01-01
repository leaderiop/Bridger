// What becomes of a host whose own steps die (BEH-BR-116): the clock and the log fail at every place where the host uses them, once or for good.
import { expect } from "@effect/vitest"
import { Clock, Deferred, Effect, Exit, Fiber, Layer, Logger, Scope } from "effect"
import { Bridger, type ChildHandle, Plugin } from "../src/index.js"
import { D, A, ann, audit, B, broken, C, closable, failureOf, fork, holding, pass, service, settle, states, changed } from "./support.js"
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
  const here = changed(clock, { currentTimeMillis: using(clock.currentTimeMillis), monotonicTimeNanos: using(clock.monotonicTimeNanos) })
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
  const host = yield* Scope.provide(Bridger.make({ timeouts: { drain: "1 second", shutdown: "5 seconds" } }), scope)
  const parent = Plugin.fromLayer({ id: "b", requires: [A], provides: [B] }, () => Layer.effect(B, Effect.gen(function* () {
    yield* Effect.addFinalizer(() => Effect.sync(() => { log.push("b closed") }))
    yield* (yield* Plugin.Runtime).mount(service("kid", C, [], log))
    return "b"
  })))
  arm()
  const calls: Array<Fiber.Fiber<Exit.Exit<unknown, unknown>>> = [yield* fork(host.install(service("a", A, [], log))), yield* fork(host.install(parent))]
  yield* settle
  yield* holding(host, B, until, log)
  yield* settle
  calls.push(yield* fork(host.plugin("a").remove({ onDrainTimeout: "revoke" })))
  yield* pass("500 millis")
  return yield* over(host, scope, calls)
})

/** A cleanup that fails, is tried again, and fails once more; a build that fails; one that is replaced while it builds; all of it on record. */
const repairs = (arm: () => void, log: Array<string>) => Effect.gen(function* () {
  const scope = yield* Scope.make(), until = yield* Deferred.make<void>()
  let tries = 0
  const host = yield* audit().wired(Scope.provide(Bridger.make({ timeouts: { close: "1 second" }, limits: { concurrency: 1 } }), scope))
  arm()
  const calls: Array<Fiber.Fiber<Exit.Exit<unknown, unknown>>> = [
    yield* fork(host.install(service("a", A, [], log, Effect.suspend(() => ++tries < 3 ? Effect.die("busy") : Effect.void)))),
    yield* fork(host.plugin("a").disable()), yield* fork(host.plugin("a").retryCleanup()), yield* fork(host.plugin("a").retryCleanup()),
    yield* fork(host.install(broken("bad"))), yield* fork(host.plugin("bad").retry()),
    yield* fork(host.install(Plugin.fromLayer({ id: "slow", requires: [], provides: [B] }, () => Layer.effect(B, Effect.as(Deferred.await(until), "slow")))))
  ]
  calls.push(yield* fork(host.plugin("slow").replace(Plugin.fromLayer({ id: "slow", requires: [], provides: [B] }, () => Layer.succeed(B, "quick")))))
  yield* Deferred.succeed(until, undefined)
  return yield* over(host, scope, calls)
})

for (const { closes, failed, name, story } of [
  { name: "a removal beside a shutdown", story: removal, failed: "b drain", closes: ["kid closed", "callback interrupted", "b closed", "a closed"] },
  { name: "cleanups and builds that fail", story: repairs, failed: "", closes: ["a closed"] }
])
  for (const [how, forGood] of [["once", false], ["for good", true]] as const)
    // In parts, as each place takes a whole life of a host.
    for (const part of [1, 2, 3, 4]) it.effect(`BEH-BR-107, 116: wherever a step of the host dies ${how} in ${name}, every call and the close come to an end (${part} of 4)`, () => Effect.gen(function* () {
      yield* plants("defects")
      const { arm, here, heal, uses } = yield* failing, run = (at: number, log: Array<string>) => story(() => arm(at, forGood), log).pipe(here)
      const whole: Array<string> = [], { calls, ...rest } = yield* run(Infinity, whole)
      expect(calls).not.toContain(false)
      expect(rest).toEqual({ shutdown: failed, close: true })
      expect(whole).toEqual(closes)
      const places = uses(), stuck: Array<unknown> = []
      expect(places).toBeGreaterThan(10)
      for (let at = part; at <= places; at += 4) {
        const log: Array<string> = [], { calls, close, shutdown } = yield* run(at, log)
        heal()
        if (calls.includes(false) || !close || shutdown === undefined) stuck.push({ at, calls, close, shutdown })
        // Nothing closes twice, or under a user of it. A child uses nothing of its parent, and may outlive it when nothing works any more.
        const order = log.filter((x) => x !== "callback interrupted" && !(forGood && x === "kid closed"))
        expect(order, `at ${at}`).toEqual(closes.filter((x) => order.includes(x)))
      }
      expect(stuck).toEqual([])
    }), 20_000)

for (const stops of ["unmount", "restart of the parent"] as const)
  it.effect(`BEH-BR-107, 126: a child whose repeated cleanup dies still goes when it has to: ${stops}`, () => {
    let armed = false
    const log = Logger.make(({ message }) => {
      if (!armed || !String(message).includes("a finalizer failed")) return
      armed = false
      throw new Error("out of order")
    })
    return Effect.gen(function* () {
      const { host } = yield* closable(), until = yield* Deferred.make<void>(), mounting = yield* Deferred.make<ChildHandle>()
      let closing: Effect.Effect<void> = Effect.die("busy")
      const child = service("kid", C, [], [], Effect.suspend(() => closing))
      yield* host.install(Plugin.fromLayer({ id: "app", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
        yield* Deferred.succeed(mounting, yield* (yield* Plugin.Runtime).mount(child))
      }))))
      yield* host.awaitIdle()
      const kid = yield* Deferred.await(mounting)
      yield* fork(host.plugin("app/kid").disable())
      closing = Effect.andThen(Deferred.await(until), Effect.die("busy"))
      armed = true
      const cleaning = yield* fork(host.plugin("app/kid").retryCleanup())
      const waiting = yield* fork(stops === "unmount" ? kid.unmount({ context: { actor: ann } }) : host.plugin("app").restart())
      yield* Deferred.succeed(until, undefined)
      yield* pass("1 minute")
      expect([armed, cleaning.pollUnsafe() !== undefined, waiting.pollUnsafe() !== undefined]).toEqual([false, true, true])
      expect(states(yield* host.awaitIdle())).toEqual(stops === "unmount" ? { app: "active" } : { app: "active", "app/kid": "active" })
      closing = Effect.void
    }).pipe(Effect.provide(Logger.layer([log])))
  })

it.effect("BEH-BR-074: whoever has a cleanup tried again is told that the host has closed, also when the step that did it dies", () => {
  let armed = false
  const log = Logger.make(() => {
    if (!armed) return
    armed = false
    throw new Error("out of order")
  })
  return Effect.gen(function* () {
    const { host } = yield* closable(), until = yield* Deferred.make<void>()
    let closing: Effect.Effect<void> = Effect.die("busy")
    yield* host.install(service("a", A, [], [], Effect.suspend(() => closing)))
    yield* host.awaitIdle()
    yield* fork(host.plugin("a").disable())
    closing = Effect.andThen(Deferred.await(until), Effect.die("busy"))
    const trying = yield* fork(host.plugin("a").retryCleanup()), shutdown = yield* fork(host.shutdown())
    armed = true
    yield* Deferred.succeed(until, undefined)
    expect(failureOf(yield* Fiber.join(trying))).toMatchObject({ _tag: "HostClosed" })
    expect(yield* Fiber.join(shutdown)).toMatchObject({ value: { failed: [{ id: "a", cause: "cleanup", message: "a step of the host died" }] } })
    expect(armed).toBe(false)
  }).pipe(Effect.provide(Logger.layer([log])))
})

/** A parent with a child that is up, while the parent is still being built. `ends` has the build end. */
const family = (log: Array<string>, last: Effect.Effect<string>) => Effect.gen(function* () {
  const scope = yield* Scope.make(), ends = yield* Deferred.make<void>()
  const host = yield* Scope.provide(Bridger.make({ timeouts: { drain: "1 second", shutdown: "5 seconds" } }), scope)
  yield* fork(host.install(Plugin.fromLayer({ id: "b", requires: [], provides: [D] }, () => Layer.effect(D, Effect.gen(function* () {
    yield* Effect.addFinalizer(() => Effect.sync(() => { log.push("b closed") }))
    yield* (yield* (yield* Plugin.Runtime).mount(service("kid", C, [], log))).requireActive()
    yield* Deferred.await(ends)
    return yield* last
  })))))
  yield* settle
  return { host, scope, ends }
})
/** Its layer fails, so Effect closes what it has, the scope of the child too. */
const fails = (arm: () => void, log: Array<string>) => Effect.gen(function* () {
  const { ends, host, scope } = yield* family(log, Effect.die("no luck"))
  arm()
  yield* Deferred.succeed(ends, undefined)
  for (let i = 0; i < 5; i++) yield* pass("1 second")
  const went = [...log]
  yield* over(host, scope, [])
  return went
})
/** Nobody wants it any more by the time it is done. */
const discarded = (arm: () => void, log: Array<string>) => Effect.gen(function* () {
  const { ends, host, scope } = yield* family(log, Effect.succeed("b")), disabling = yield* fork(host.plugin("b").disable())
  arm()
  yield* Deferred.succeed(ends, undefined)
  for (let i = 0; i < 5; i++) yield* pass("1 second")
  const went = [...log]
  yield* over(host, scope, [disabling])
  return went
})
/** The scope of a child closes while a call has the child drain, and would park it. */
const unmounted = (arm: () => void, log: Array<string>) => Effect.gen(function* () {
  const scope = yield* Scope.make(), own = yield* Scope.make(), until = yield* Deferred.make<void>()
  const host = yield* Scope.provide(Bridger.make({ timeouts: { drain: "1 second", shutdown: "5 seconds" } }), scope)
  let runtime!: Plugin.RuntimeShape
  yield* fork(host.install(Plugin.fromLayer({ id: "b", requires: [], provides: [D] }, () => Layer.effect(D, Effect.map(Plugin.Runtime, (x) => { runtime = x; return "b" })))))
  yield* Effect.orDie(Scope.provide(runtime.mount(service("kid", C, [], log)), own))
  yield* settle
  yield* holding(host, C, until)
  yield* settle
  const restarting = yield* fork(host.plugin("b/kid").restart({ onDrainTimeout: "park", drain: "3 seconds" }))
  arm()
  const closing = yield* fork(Effect.andThen(Scope.close(own, Exit.void), Effect.sync(() => { log.push("scope closed") })))
  for (let i = 0; i < 8; i++) yield* pass("1 second")
  const went = [...log]
  closing.interruptUnsafe()
  yield* over(host, scope, [restarting])
  return went
})
for (const { closes, name, story } of [
  { name: "a build with a child fails", story: fails, closes: ["kid closed", "b closed"] },
  { name: "a build with a child is discarded", story: discarded, closes: ["kid closed", "b closed"] },
  { name: "the scope of a child closes that drains for a call", story: unmounted, closes: ["kid closed", "scope closed"] }
]) it.effect(`BEH-BR-107, 121, 125: wherever a step of the host dies once while ${name}, the child goes first`, () => Effect.gen(function* () {
  yield* plants("defects")
  const { arm, here, heal, uses } = yield* failing, run = (at: number) => story(() => arm(at, false), []).pipe(here)
  expect(yield* run(Infinity)).toEqual(closes)
  const places = uses(), wrong: Array<unknown> = []
  expect(places).toBeGreaterThan(5)
  for (let at = 1; at <= places; at++) {
    const went = yield* run(at)
    heal()
    // The parent's own scope is not closed when the step that was to close it has died: that is reported.
    if (went[0] !== closes[0] || (story !== discarded && went.length < 2)) wrong.push({ at, went })
  }
  expect(wrong).toEqual([])
}), 20_000)

for (const how of ["remove", "shutdown"] as const) it.effect(`BEH-BR-107: wherever the clock fails once in a ${how}, a provider waits for the finalizers of what uses it`, () => Effect.gen(function* () {
  const clock = yield* Clock.Clock
  const story = (at: number) => Effect.gen(function* () {
    const log: Array<string> = [], gate = yield* Deferred.make<void>()
    let uses = -Infinity
    const sleep: typeof clock.sleep = (time) => Effect.suspend(() => {
      if (++uses === at) throw new Error("out of order")
      return clock.sleep(time)
    })
    return yield* Effect.gen(function* () {
      const { host } = yield* closable()
      yield* host.install(service("a", A, [], log))
      yield* host.install(service("b", B, [A], log, Deferred.await(gate)))
      uses = 0
      yield* fork<unknown, unknown, never>(how === "remove" ? host.plugin("a").remove() : host.shutdown())
      yield* pass("1 second")
      const early = [...log]
      yield* Deferred.succeed(gate, undefined)
      yield* settle
      return { early, log, uses }
    }).pipe(Effect.provideService(Clock.Clock, changed(clock, { sleep })))
  })
  // One of these failures is in a fiber that nobody joins.
  if (how === "remove") yield* plants("defects")
  const { uses } = yield* story(Infinity)
  expect(uses).toBeGreaterThan(0)
  for (let at = 1; at <= uses; at++) expect(yield* story(at), `at ${at}`).toMatchObject({ early: [], log: ["b closed before a", "a closed"] })
}))
