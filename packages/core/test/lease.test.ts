// Behaviour 09, seen through the one way to run work under a lease: no host, no plugin.
import { expect } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber } from "effect"
import { TestClock } from "effect/testing"
import { leasing, noLeases, revoke } from "../src/Lease.js"
import type { Held, Lease } from "../src/Registration.js"
import { failureOf, fork, settle } from "./support.js"
import { it } from "./watched.js"

const held = (): Held => ({ leases: new Set() })
const on = (...all: ReadonlyArray<Held>): Lease["on"] => new Map(all.map((x, i) => [x, { of: { kind: "service", id: `s${i}` } }]))

it.effect("the lease lasts on all it is held on until the work has ended, and its measurement ends once", () => Effect.gen(function* () {
  const a = held(), b = held(), open = yield* Deferred.make<string>(), log: Array<string> = []
  const using = yield* fork(leasing(() => ({ on: on(a, b), over: () => { log.push("over") }, use: (run) => run(Deferred.await(open), Fiber.await) })))
  const drained = yield* fork(Effect.andThen(noLeases(b), Effect.sync(() => { log.push("drained") })))
  expect([a.leases.size, b.leases.size, log]).toEqual([1, 1, []])
  yield* Deferred.succeed(open, "x")
  expect(yield* Fiber.join(using)).toMatchObject(Exit.succeed({ end: { state: "ended", exit: Exit.succeed("x") } }))
  yield* Fiber.join(drained)
  expect([a.leases.size, b.leases.size, log]).toEqual([0, 0, ["over", "drained"]])
}))

it.effect("a refusal takes no lease, and one that runs nothing under it ends it, also for a host that takes it back", () => Effect.gen(function* () {
  expect(yield* leasing(() => Effect.succeed("no"))).toBe("no")
  const a = held(), open = yield* Deferred.make<void>()
  const using = yield* fork(leasing(() => ({ on: on(a), use: () => Deferred.await(open) }))), taking = yield* fork(revoke(a).interrupt)
  expect([a.leases.size, taking.pollUnsafe()]).toEqual([1, undefined])
  yield* Deferred.succeed(open, undefined)
  yield* Fiber.join(using)
  yield* Fiber.join(taking)
  expect(a.leases.size).toBe(0)
}))

it.effect("BEH-BR-084: work that is taken back ends, finalizers included, before the lease does; what those fail with is told", () => Effect.gen(function* () {
  for (const own of [false, true]) {
    const a = held(), log: Array<number> = []
    const work = Effect.onInterrupt(Effect.never, () => Effect.andThen(Effect.sync(() => { log.push(a.leases.size) }), own ? Effect.die("own") : Effect.void))
    const using = yield* fork(leasing(() => ({ on: on(a), use: (run) => run(work, Fiber.await) })))
    const { count, interrupt } = revoke(a)
    yield* interrupt
    const { end } = Exit.getSuccess(yield* Fiber.join(using)).pipe((x) => x._tag === "Some" ? x.value : expect.unreachable())
    expect([count, log, a.leases.size]).toEqual([1, [1], 0])
    if (end.state === "ended") expect([own, failureOf(end.exit)]).toEqual([true, "own"])
    else expect([own, end.of.id]).toEqual([false, "s0"])
  }
}))

it.effect("work goes with whoever watches it: when the watch is over, and when the caller is interrupted", () => Effect.gen(function* () {
  const a = held(), log: Array<string> = [], work = Effect.onInterrupt(Effect.never, () => Effect.sync(() => { log.push(`ended with ${a.leases.size}`) }))
  const watching = yield* fork(leasing(() => ({ on: on(a), use: (run) => run(work, () => Effect.as(Effect.sleep("1 second"), "late")) })))
  yield* TestClock.adjust("1 second")
  expect(yield* Fiber.join(watching)).toMatchObject(Exit.succeed({ watched: "late", end: { state: "ended", exit: { _tag: "Failure" } } }))
  yield* Fiber.interrupt(yield* fork(leasing(() => ({ on: on(a), use: (run) => run(work, Fiber.await) }))))
  expect([log, a.leases.size]).toEqual([["ended with 1", "ended with 1"], 0])
}))

it.effect("a lease that is taken back at any moment ends its work, also before the child exists", () => Effect.gen(function* () {
  for (let turns = 0; turns < 12; turns++) {
    const a = held(), using = yield* Effect.forkChild(leasing(() => ({ on: on(a), use: (run) => Effect.andThen(Effect.andThen(Effect.yieldNow, Effect.yieldNow), run(Effect.never, Fiber.await)) })))
    while (a.leases.size === 0) yield* Effect.yieldNow
    for (let i = 0; i < turns; i++) yield* Effect.yieldNow
    yield* revoke(a).interrupt
    yield* settle
    expect((yield* Fiber.join(using)).end).toEqual({ state: "taken back", of: { kind: "service", id: "s0" } })
  }
}))
