// What becomes of the call log, and of whoever waits for it, when something that it relies on fails: the clock, the logger, the generator of identifiers (BEH-BR-279).
import { expect } from "@effect/vitest"
import { Clock, Deferred, Duration, Effect, Exit, Fiber, Logger, Scope } from "effect"
import { CallLog, CallLogUnavailable, IdGenerator, type CallEntry, type CallLogShape } from "../src/index.js"
import { makeCallLogWriter } from "../src/CallLogWriter.js"
import { Stock, stock, type StockShape } from "./calls.js"
import { based, changed, closable, failureOf, fork, pass, settle } from "./support.js"
import { it, plants } from "./watched.js"
import { alone } from "./world.js"

type Part = "time" | "sleep" | "logger"
/** Runs a test in which the next use of one part dies, once it is told to. */
const breaking = <E, R>(test: (breaks: (part: Part) => void) => Effect.Effect<void, E, R>) => Effect.gen(function* () {
  const real = yield* Clock.Clock
  let broken: Part | undefined
  const use = (part: Part) => {
    if (broken !== part) return
    broken = undefined
    throw new Error("out of order")
  }
  const after = <X>(part: Part, work: Effect.Effect<X>) => Effect.andThen(Effect.sync(() => { use(part) }), work)
  const clock = changed(real, { currentTimeMillis: after("time", real.currentTimeMillis), currentTimeMillisUnsafe: () => { use("time"); return real.currentTimeMillisUnsafe() }, sleep: (time) => after("sleep", real.sleep(time)) })
  yield* test((part) => { broken = part }).pipe(Effect.provideService(Clock.Clock, clock), Effect.provide(Logger.layer([Logger.make(() => { use("logger") })])))
  expect(broken, "nothing broke").toBeUndefined()
})
/** The application provides `Stock`. `service` is what a caller gets, who keeps it. */
const withStock = (log: Partial<CallLogShape> = {}, real?: StockShape) => Effect.gen(function* () {
  const entries: Array<CallEntry> = [], record: CallLogShape["record"] = (entry) => Effect.sync(() => { entries.push(entry) })
  const made = yield* Effect.provideService(closable({ base: based(Stock, real ?? stock()) }), CallLog, { select: () => true, onFailure: "refuse", record, ...log })
  return { ...made, entries, service: yield* made.host.use(Stock, Effect.succeed), counts: Effect.map(made.host.audit.controls, ({ callLog }) => callLog) }
})
const unavailable = (why: CallLogUnavailable["why"], member = "get") => new CallLogUnavailable({ serviceId: "test/Stock", member, why })
const refusal = { kind: "refusal", refusal: { stage: "resolve", reason: "no" }, consumer: { kind: "application", realm: "default" }, serviceId: "test/Stock", outcome: "refused", origin: "core" } as const

it.effect("BEH-BR-279: a call that dies once it has run, before there is an entry, gives its room back", () => breaking((breaks) => Effect.gen(function* () {
  const real = stock((item) => Effect.sync(() => { if (item === "bad") breaks("time"); return item }))
  const { entries, service } = yield* withStock({ queue: 1 }, changed(real, { get: real.get.bind(real), has: () => { breaks("time"); return true } }))
  // `has` is over in a step of its own.
  yield* plants("defects")
  for (const call of [Effect.asVoid(service.get("bad")), Effect.sync(() => { service.has("bad") })]) {
    expect(failureOf(yield* Effect.exit(call))).toMatchObject({ message: "out of order" })
    expect(yield* Effect.exit(service.get("good"))).toEqual(Exit.succeed("north:good"))
  }
  expect(entries.map(({ member }) => member)).toEqual(["get", "get"])
})))

it.effect("BEH-BR-279: an entry whose time limit breaks has failed, and the one after it is recorded", () => breaking((breaks) => Effect.gen(function* () {
  const { counts, entries, service } = yield* withStock()
  // The timer itself.
  yield* plants("defects")
  breaks("sleep")
  const first = yield* fork(service.get("a")), second = yield* fork(service.get("b"))
  expect([first.pollUnsafe() !== undefined, second.pollUnsafe()]).toEqual([true, Exit.succeed(Exit.succeed("north:b"))])
  expect(failureOf(yield* Fiber.join(first))).toEqual(unavailable("record-failed"))
  expect(yield* counts).toMatchObject({ failed: 1, refused: 1, dropped: 0 })
  expect(entries).toHaveLength(1)
})))

it.effect("BEH-BR-279: a logger that breaks keeps no entry from being recorded, and changes no call", () => breaking((breaks) => Effect.gen(function* () {
  let attempts = 0
  const { entries, service } = yield* withStock({ onFailure: "drop", queue: 1, record: (entry) => Effect.suspend(() => {
    if (++attempts === 1) { breaks("logger"); return Effect.die("full disk") }
    return Effect.sync(() => { entries.push(entry) })
  }) })
  yield* service.get("a")
  yield* settle
  yield* service.get("b")
  yield* settle
  expect(entries).toHaveLength(1)
})))

it.effect("BEH-BR-279: a call keeps its outcome when its entry is dropped and the logger breaks", () => breaking((breaks) => Effect.gen(function* () {
  const { counts, service } = yield* withStock({ onFailure: "drop", queue: 1, record: () => Effect.never })
  yield* service.get("a")
  breaks("logger")
  expect(yield* Effect.exit(service.get("b"))).toEqual(Exit.succeed("north:b"))
  expect(yield* counts).toMatchObject({ dropped: 1 })
})))

// The writer itself is asked: a host that closes uses the clock in other places too.
for (const forGood of [false, true]) it.effect(`BEH-BR-279: a close whose clock breaks ${forGood ? "for good" : "once"} ends, and leaves nothing behind`, () => Effect.gen(function* () {
  const real = yield* Clock.Clock, scope = yield* Scope.make()
  let breaks = 0
  const currentTimeMillisUnsafe = () => {
    if (breaks-- > 0) throw new Error("out of order")
    return real.currentTimeMillisUnsafe()
  }
  const clock = changed(real, { currentTimeMillisUnsafe, currentTimeMillis: Effect.sync(currentTimeMillisUnsafe) })
  const writer = yield* makeCallLogWriter({ log: alone({ select: () => true, record: () => Effect.sleep("400 millis") }), nextId: Effect.succeed("c-1"), timeout: Duration.seconds(1) }).pipe(Scope.provide(scope), Effect.provideService(Clock.Clock, clock))
  yield* writer.offer(refusal)
  yield* settle
  breaks = forGood ? Infinity : 1
  const closing = yield* fork(Scope.close(scope, Exit.void))
  // One that is broken for good gives no time to wait for.
  expect(closing.pollUnsafe()).toEqual(forGood ? Exit.succeed(Exit.void) : undefined)
  yield* pass("400 millis")
  expect(closing.pollUnsafe()).toEqual(Exit.succeed(Exit.void))
  expect(writer.counts()).toMatchObject({ dropped: forGood ? 1 : 0, failed: 0 })
}))

it.effect("BEH-BR-279: a call that ends while the host closes gets its time at the log too", () => Effect.gen(function* () {
  const until = yield* Deferred.make<void>()
  const { close, entries, service } = yield* withStock({ record: (entry) => Effect.andThen(Effect.sleep("400 millis"), Effect.sync(() => { entries.push(entry) })) }, stock((item) => item === "late" ? Effect.as(Deferred.await(until), item) : Effect.succeed(item)))
  const first = yield* fork(service.get("first")), late = yield* fork(service.get("late")), closing = yield* fork(close)
  yield* pass("100 millis")
  yield* Deferred.succeed(until, undefined)
  yield* pass("300 millis")
  expect([first.pollUnsafe() !== undefined, closing.pollUnsafe()]).toEqual([true, undefined])
  yield* pass("400 millis")
  expect(late.pollUnsafe()).toEqual(Exit.succeed(Exit.succeed("north:late")))
  expect([entries.length, closing.pollUnsafe() !== undefined]).toEqual([2, true])
}))

/** Gives identifiers until it is told to `stop`. */
const identifiers = Effect.gen(function* () {
  let isStopped = false, n = 0
  return { stop: () => { isStopped = true }, resume: () => { isStopped = false }, generator: { next: Effect.suspend(() => isStopped ? Effect.never : Effect.succeed(`id-${++n}`)) } }
})
it.effect("BEH-BR-279: an identifier that does not come holds up the log no longer than `record` may", () => Effect.gen(function* () {
  const { generator, resume, stop } = yield* identifiers
  const { counts, entries, service } = yield* Effect.provideService(withStock(), IdGenerator, generator)
  stop()
  // Nobody makes one for it before it is over.
  service.has("a")
  yield* settle
  resume()
  const next = yield* fork(service.get("b"))
  yield* pass("1 second")
  expect(next.pollUnsafe()).toEqual(Exit.succeed(Exit.succeed("north:b")))
  expect(entries).toHaveLength(1)
  expect(yield* counts).toMatchObject({ failed: 1 })
}))

it.effect("BEH-BR-279: a call that waits for its identifier can be interrupted, and gives its room back", () => Effect.gen(function* () {
  const { generator, resume, stop } = yield* identifiers
  const { entries, service } = yield* Effect.provideService(withStock({ queue: 1 }), IdGenerator, generator)
  stop()
  const call = yield* fork(service.get("a"))
  call.interruptUnsafe()
  yield* settle
  expect(call.pollUnsafe()).toBeDefined()
  resume()
  expect(yield* Effect.exit(service.get("b"))).toEqual(Exit.succeed("north:b"))
  expect(entries).toHaveLength(1)
}))
