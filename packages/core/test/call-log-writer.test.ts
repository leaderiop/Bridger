// The writer of the call log without a host: who gets room, when an entry is there, and what whoever made the call is told (BEH-BR-276, 279 and 280).
import { expect, it } from "@effect/vitest"
import { Deferred, Duration, Effect, Exit, Scope } from "effect"
import { CallLogUnavailable, CurrentActor, CurrentCorrelation, type CallEntry, type CallLogShape } from "../src/index.js"
import { makeCallLogWriter, type CallEnd, type CallLogWriter, type CallSubject } from "../src/CallLogWriter.js"
import { ann, failureOf, fork, pass, settle } from "./support.js"
import { alone } from "./world.js"

const of: CallSubject = { kind: "call", consumer: { kind: "application", realm: "default" }, serviceId: "stock", provider: { kind: "base" }, member: "get", origin: "core" }
const told = { ...of, outcome: "success" } as const
const endOf = (exit: Exit.Exit<unknown, unknown>): CallEnd => ({ outcome: Exit.isSuccess(exit) ? "success" : "failure" })
const unavailable = (why: CallLogUnavailable["why"]) => new CallLogUnavailable({ serviceId: "stock", member: "get", why })

/** A writer that lives until `close`. `steps` has the identifiers as they are made, and what the test adds. `open` lets `record` go on. */
const make = (log: Partial<CallLogShape> = {}) => Effect.gen(function* () {
  const entries: Array<CallEntry> = [], steps: Array<string> = [], gate = yield* Deferred.make<void>(), scope = yield* Scope.make()
  let ids = 0
  const writer = yield* Scope.provide(makeCallLogWriter({
    log: alone({ select: () => true, record: (entry) => Effect.andThen(Deferred.await(gate), Effect.sync(() => { entries.push(entry) })), ...log }),
    nextId: Effect.sync(() => { steps.push("identifier"); return `c-${++ids}` }), timeout: Duration.seconds(1)
  }), scope)
  return { writer, entries, steps, open: Effect.andThen(Deferred.succeed(gate, undefined), settle), close: Scope.close(scope, Exit.void) }
})
const at = (ms: number) => new Date(ms).toISOString()

it.effect("BEH-BR-279: under \"refuse\" there is room, then an identifier, then the call, then its entry, and then what it gave", () => Effect.gen(function* () {
  const { entries, open, steps, writer } = yield* make({ queue: 1 }), until = yield* Deferred.make<void>()
  const call = (callId: string) => Effect.andThen(Effect.sync(() => { steps.push(`runs ${callId}`) }), Effect.as(Deferred.await(until), 7))
  const first = yield* fork(writer.during("refuse", of, call, endOf))
  // Its room is taken while it runs, and while its entry waits.
  const refused = () => Effect.gen(function* () {
    expect(yield* Effect.flip(writer.during("refuse", of, call, endOf))).toEqual(unavailable("queue-full"))
    expect(() => writer.duringSync("refuse", of, () => steps.push("runs"), endOf)).toThrow(unavailable("queue-full"))
    expect(yield* Effect.flip(writer.insist(told))).toEqual(unavailable("queue-full"))
  })
  yield* refused()
  yield* pass("20 millis")
  yield* Deferred.succeed(until, undefined)
  yield* refused()
  expect([steps, first.pollUnsafe()]).toEqual([["identifier", "runs c-1"], undefined])
  yield* open
  expect(first.pollUnsafe()).toEqual(Exit.succeed(Exit.succeed(Exit.succeed(7))))
  expect(entries).toEqual([{ ...told, callId: "c-1", actor: { id: "bridger:unattributed", kind: "system", display: "Unattributed" }, startedAt: at(0), durationMs: 20 }])
  expect(writer.counts()).toEqual({ failed: 0, dropped: 0, refused: 6, onFailure: "drop", queue: 1 })
}))

it.effect("BEH-BR-279: under \"refuse\" nobody gets what a call gave without its entry, and is told why", () => Effect.gen(function* () {
  for (const [record, why] of [[() => Effect.die("full disk"), "record-failed"], [() => Effect.interrupt, "record-failed"], [() => Effect.never, "record-timeout"]] as const) {
    const { writer } = yield* make({ record })
    const call = yield* fork(writer.during("refuse", of, () => Effect.succeed(7), endOf)), offer = yield* fork(writer.insist(told))
    yield* pass("2 seconds")
    for (const x of [call, offer]) expect(x.pollUnsafe()).toEqual(Exit.succeed(Exit.fail(unavailable(why))))
    expect(writer.counts()).toMatchObject({ failed: 2, refused: 2, dropped: 0 })
  }
}))

it.effect("BEH-BR-279: under \"drop\" nobody waits, and what finds no room is counted", () => Effect.gen(function* () {
  const { entries, open, writer } = yield* make({ queue: 1 })
  // Only its entry needs room, and not the call: two can run at once.
  const until = yield* Deferred.make<void>(), calls = yield* Effect.forEach([1, 2], (x) => fork(writer.during("drop", of, () => Effect.as(Deferred.await(until), x), endOf)))
  yield* Deferred.succeed(until, undefined)
  yield* settle
  expect(calls.map((x) => x.pollUnsafe())).toEqual([1, 2].map((x) => Exit.succeed(Exit.succeed(Exit.succeed(x)))))
  expect(writer.duringSync("drop", of, () => 3, endOf)).toBe(3)
  yield* writer.offer(told)
  yield* open
  expect([entries.length, writer.counts()]).toMatchObject([1, { dropped: 3, refused: 0 }])
}))

const oops = new Error("oops"), fails = (): never => { throw oops }
/** Each way in which a call can come to an end, and the outcomes that are recorded for it. */
const ways: ReadonlyArray<readonly [name: string, call: (writer: CallLogWriter) => Effect.Effect<unknown, unknown>, recorded: ReadonlyArray<string>, isInterrupted?: true]> = [
  ["it gives something", (w) => w.during("refuse", of, () => Effect.succeed(1), endOf), ["success"]],
  ["it dies", (w) => w.during("refuse", of, fails, endOf), ["failure"]],
  ["it is interrupted as it runs", (w) => w.during("refuse", of, () => Effect.never, endOf), ["failure"], true],
  ["nobody can say how it ended", (w) => w.during("refuse", of, () => Effect.void, fails), []],
  ["it returns", (w) => Effect.sync(() => w.duringSync("refuse", of, () => 1, endOf)), ["success"]],
  ["it throws", (w) => Effect.sync(() => w.duringSync("refuse", of, fails, endOf)), ["failure"]],
  ["it returns what is no end", (w) => Effect.sync(() => w.duringSync("refuse", of, () => 1, () => undefined)), []],
  ["it returns, and nobody can say how it ended", (w) => Effect.sync(() => w.duringSync("refuse", of, () => 1, fails)), []],
  ["an entry by itself", (w) => w.insist(told), ["success"]],
  ["an entry by itself whose time is none", (w) => w.insist(told, { since: NaN }), []]
]
it.effect.each(ways)("BEH-BR-279: no room is kept, and none is given back twice: %s", ([, call, recorded, isInterrupted]) => Effect.gen(function* () {
  const { entries, open, writer } = yield* make({ queue: 2 })
  yield* open
  const running = yield* fork(call(writer))
  if (isInterrupted) running.interruptUnsafe()
  yield* settle
  expect(running.pollUnsafe()).toBeDefined()
  expect(entries.splice(0).map(({ outcome }) => outcome)).toEqual(recorded)
  const until = yield* Deferred.make<void>(), others = yield* Effect.forEach([1, 2, 3], () => fork(writer.during("refuse", of, () => Deferred.await(until), endOf)))
  expect(others.map((x) => x.pollUnsafe() !== undefined)).toEqual([false, false, true])
  yield* Deferred.succeed(until, undefined)
  yield* settle
  expect(entries).toHaveLength(2)
}))

it.effect("BEH-BR-279: an interruption ends only the wait for an entry, which keeps its room until `record` has it", () => Effect.gen(function* () {
  for (const call of [(w: CallLogWriter) => w.during("refuse", of, () => Effect.succeed(7), endOf), (w: CallLogWriter) => w.insist(told)]) {
    const { entries, open, writer } = yield* make({ queue: 1 }), waiting = yield* fork(call(writer))
    waiting.interruptUnsafe()
    yield* settle
    expect(waiting.pollUnsafe()).toBeDefined()
    expect(yield* Effect.flip(writer.insist(told))).toEqual(unavailable("queue-full"))
    yield* open
    expect(entries).toHaveLength(1)
    yield* writer.insist(told)
  }
}))

it.effect("BEH-BR-279: what is over as it returns is given or thrown as it is, without a wait, and its identifier is made later", () => Effect.gen(function* () {
  const { entries, open, steps, writer } = yield* make()
  expect(writer.duringSync("refuse", of, () => 7, endOf)).toBe(7)
  expect(failureOf(yield* Effect.exit(Effect.sync(() => writer.duringSync("refuse", of, fails, endOf))))).toBe(oops)
  yield* Effect.sync(() => writer.duringSync("refuse", of, () => 7, endOf)).pipe(Effect.provideService(CurrentActor, ann), CurrentCorrelation.with("req-1"))
  expect([steps, entries]).toEqual([[], []])
  yield* open
  expect(entries).toMatchObject([{ callId: "c-1", outcome: "success" }, { callId: "c-2", outcome: "failure" }, { callId: "c-3", actor: ann, correlationId: "req-1" }])
  const broken = yield* make({ record: () => Effect.die("full disk") })
  broken.writer.duringSync("refuse", of, () => 7, endOf)
  yield* settle
  expect(broken.writer.counts()).toMatchObject({ failed: 1, refused: 0 })
}))

it.effect("BEH-BR-280: an entry by itself is of now, unless it says more", () => Effect.gen(function* () {
  const { entries, open, writer } = yield* make()
  yield* open
  yield* pass("50 millis")
  for (const add of [writer.offer, writer.insist]) {
    yield* add(told)
    yield* add({ ...told, callId: "own" }, { startedAt: at(5), durationMs: 3 })
    yield* add(told, { since: 10 })
    yield* settle
    expect(entries.splice(0).map(({ callId, durationMs, startedAt }) => [callId === "own", startedAt, durationMs])).toEqual([[false, at(50), 0], [true, at(5), 3], [false, at(10), 40]])
  }
}))

it.effect("BEH-BR-279: a call that had its room before the host closed, and ends after, is told; nothing else begins", () => Effect.gen(function* () {
  const { close, writer } = yield* make(), until = yield* Deferred.make<void>()
  const call = yield* fork(writer.during("refuse", of, () => Deferred.await(until), endOf))
  // Nothing is queued, so there is nothing to wait for.
  yield* close
  let ran = false
  expect(yield* Effect.flip(writer.during("refuse", of, () => Effect.sync(() => { ran = true }), endOf))).toEqual(unavailable("host-closing"))
  expect(ran).toBe(false)
  yield* Deferred.succeed(until, undefined)
  yield* settle
  expect(call.pollUnsafe()).toEqual(Exit.succeed(Exit.fail(unavailable("host-closing"))))
  yield* writer.offer(told)
  expect(writer.counts()).toEqual({ failed: 0, dropped: 2, refused: 2, onFailure: "drop", queue: 1024 })
}))

it.effect("BEH-BR-276, 279: `select` says what becomes of a call, by name or as the log does", () => Effect.gen(function* () {
  for (const [answer, policy] of [[true, "refuse"], ["drop", "drop"], ["refuse", "refuse"], [false, undefined]] as const) {
    const { writer } = yield* make({ onFailure: "refuse", select: () => answer })
    expect(yield* writer.selected({ consumer: { kind: "application", realm: "default" }, serviceId: "stock", provider: { kind: "base" }, route: "use" })).toBe(policy)
  }
}))
