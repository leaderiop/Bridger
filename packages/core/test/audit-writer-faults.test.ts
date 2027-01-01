// What becomes of the audit trail, and of whoever waits for it, when the clock or the logger fails (BEH-BR-107, 202, 205 and 208). Without a host, which uses both in other places too.
import { expect } from "@effect/vitest"
import { Effect, Exit, Scope } from "effect"
import type { AuditRecord } from "../src/index.js"
import { makeAuditWriter, type RecordDraft } from "../src/AuditWriter.js"
import { breaking } from "./breaking.js"
import { ann, fork, id, pass, settle } from "./support.js"
import { it, plants } from "./watched.js"
import { alone } from "./world.js"

/** `take`: what the sink does with the attempt of that number, from 1, before it has the record. */
const made = (take: (attempt: number) => Effect.Effect<void>) => Effect.gen(function* () {
  const records: Array<AuditRecord> = [], scope = yield* Scope.make()
  let ids = 0, attempts = 0, losses = 0
  const writer = yield* Scope.provide(makeAuditWriter({ hostId: "h", nextId: Effect.sync(() => `id-${++ids}`), timeout: 1000, sink: alone({ record: (r: AuditRecord) => Effect.andThen(Effect.suspend(() => take(++attempts)), Effect.sync(() => { records.push(r) })) }) }), scope)
  writer.onLoss(Effect.sync(() => { losses++ }))
  const add = (phase: RecordDraft["phase"] = "completed") => writer.add(() => ({ actor: ann, correlationId: "c", operation: "remove", phase, target: id("a") }))
  return { add, end: Scope.close(scope, Exit.void), losses: () => losses, numbers: () => records.map(({ auditSeq }) => auditSeq), writer }
})
/** The sink refuses its first attempt. */
const onceFull = (attempt: number) => attempt === 1 ? Effect.die("full disk") : Effect.void

it.effect("BEH-BR-202: a logger that breaks as it is told of a failed write keeps no record from being written", () => breaking((breaks) => Effect.gen(function* () {
  const { add, end, numbers, writer } = yield* made(onceFull)
  // The sink itself.
  yield* plants("defects")
  breaks("logger")
  yield* add()
  yield* add()
  yield* pass("100 millis")
  expect(numbers()).toEqual([1, 2])
  expect(writer.trail()).toMatchObject({ state: "recording", lastNumbered: 2, lastWritten: 2 })
  yield* end
})))

it.effect.each([1, Infinity])("BEH-BR-202: a clock that cannot wait for the next attempt keeps no record from being written (%d times)", (times) => breaking((breaks) => Effect.gen(function* () {
  const { add, end, numbers } = yield* made((attempt) => Effect.andThen(Effect.sync(() => { if (attempt === 1) breaks("sleep", times) }), onceFull(attempt)))
  yield* plants("defects")
  yield* add("requested")
  // It waits by the clock of the machine then.
  yield* Effect.promise(() => new Promise((done) => { setTimeout(done, 250) }))
  yield* settle
  expect(numbers()).toEqual([1])
  yield* end
})))

it.effect("BEH-BR-205: a record whose time limit breaks sets the latch, as nobody can tell whether it was late, and is written all the same", () => breaking((breaks) => Effect.gen(function* () {
  const { add, end, losses, numbers, writer } = yield* made(() => Effect.sleep("10 millis"))
  yield* plants("defects")
  // While the sink has this one, only the time limit of the next begins.
  yield* add("requested")
  yield* settle
  breaks("sleep")
  const added = yield* add()
  yield* settle
  expect(writer.trail()).toMatchObject({ state: "degraded", why: "nobody can tell whether the completed record of remove a was written in time: the clock has failed" })
  expect(losses()).toBe(1)
  expect(added && (yield* added.written)).toBe(false)
  yield* pass("10 millis")
  yield* pass("10 millis")
  expect(numbers()).toEqual([1, 2])
  yield* end
})))

it.effect("BEH-BR-202, 205: a logger that breaks as a record is dropped does not end the call, and the loss is told of", () => breaking((breaks) => Effect.gen(function* () {
  const { add, end, losses, writer } = yield* made(() => Effect.never)
  // One is with the sink, and 1024 wait.
  yield* Effect.forEach(Array.from({ length: 1025 }), () => add("requested"), { discard: true })
  breaks("logger")
  expect(yield* Effect.exit(add())).toEqual(Exit.succeed(undefined))
  yield* settle
  expect([writer.trail().state, losses()]).toEqual(["degraded", 1])
  yield* fork(end)
  yield* pass("1 second")
})))

it.effect.each([1, Infinity])("BEH-BR-208: a close whose clock breaks ends, leaves nothing behind, and tells of what is lost (%d times)", (times) => breaking((breaks) => Effect.gen(function* () {
  const { add, end, numbers, writer } = yield* made(() => Effect.sleep("400 millis"))
  yield* plants("defects")
  yield* add("requested")
  yield* settle
  breaks("sleep", times)
  const closing = yield* fork(end), isForGood = times === Infinity
  // One that is broken for good gives no time to wait for.
  expect(closing.pollUnsafe()).toEqual(isForGood ? Exit.succeed(Exit.void) : undefined)
  yield* pass("400 millis")
  expect(closing.pollUnsafe()).toEqual(Exit.succeed(Exit.void))
  expect(numbers()).toEqual(isForGood ? [] : [1])
  expect(writer.trail().state).toBe(isForGood ? "degraded" : "recording")
})))

it.effect("BEH-BR-208: a logger that breaks as a lost record is told of does not end the close", () => breaking((breaks) => Effect.gen(function* () {
  const { add, end, writer } = yield* made(() => Effect.never)
  yield* add("requested")
  breaks("logger")
  const closing = yield* fork(end)
  yield* pass("1 second")
  expect(closing.pollUnsafe()).toEqual(Exit.succeed(Exit.void))
  expect(writer.trail().state).toBe("degraded")
})))

it.effect("BEH-BR-208: a record that comes while the writer empties its queue has its whole time, and no more", () => Effect.gen(function* () {
  for (const [takes, written, state] of [["850 millis", [1, 2], "recording"], ["1100 millis", [1], "degraded"]] as const) {
    const { add, end, numbers, writer } = yield* made((attempt) => Effect.sleep(attempt === 1 ? "600 millis" : takes))
    yield* add("requested")
    yield* settle
    const closing = yield* fork(end)
    yield* pass("500 millis")
    yield* add("requested")
    // The sink has the second from here on, which has been here for 100 ms.
    yield* pass("100 millis")
    yield* pass("800 millis")
    expect(closing.pollUnsafe()).toBeUndefined()
    yield* pass("100 millis")
    expect([numbers(), closing.pollUnsafe()]).toEqual([written, Exit.succeed(Exit.void)])
    expect(writer.trail().state).toBe(state)
  }
}))

it.effect("BEH-BR-205, 208: a record that comes once the writer has ended is not taken, and the trail says that it is missing", () => Effect.gen(function* () {
  const { add, end, writer } = yield* made(() => Effect.void)
  yield* end
  expect(writer.trail().state).toBe("recording")
  expect(yield* add()).toBeUndefined()
  expect(writer.trail()).toMatchObject({ state: "degraded", why: "the completed record of remove a came after the host had closed", dropped: 0 })
}))

it.effect("BEH-BR-208: the time of the last record runs from when it was queued, not from when the host began to close", () => Effect.gen(function* () {
  for (const [before, rest] of [["700 millis", "300 millis"], ["2 seconds", "0 millis"]] as const) {
    const { add, end } = yield* made(() => Effect.never)
    yield* add("requested")
    yield* pass(before)
    const closing = yield* fork(end)
    yield* pass(rest)
    expect(closing.pollUnsafe()).toEqual(Exit.succeed(Exit.void))
  }
}))
