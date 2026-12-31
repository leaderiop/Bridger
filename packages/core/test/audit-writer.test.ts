// The latch and the counts of the audit writer (ADR-BR-031, behaviour 23), without a host.
import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Exit, Scope } from "effect"
import type { AuditRecord } from "../src/index.js"
import { makeAuditWriter, type RecordDraft } from "../src/AuditWriter.js"
import { ann, id, logged, pass, settle, the } from "./support.js"
import { alone } from "./world.js"

/** A sink that takes nothing until `open`, and a writer that lives until `end`. */
const make = Effect.gen(function* () {
  const records: Array<AuditRecord> = [], gate = yield* Deferred.make<void>(), scope = yield* Scope.make()
  let ids = 0, losses = 0
  const writer = yield* Scope.provide(makeAuditWriter({ hostId: "h", nextId: Effect.sync(() => `id-${++ids}`), timeout: 1000, sink: alone({ record: (r: AuditRecord) => Effect.andThen(Deferred.await(gate), Effect.sync(() => { records.push(r) })) }) }), scope)
  writer.onLoss(Effect.sync(() => { losses++ }))
  const add = (operation: RecordDraft["operation"], phase: RecordDraft["phase"]) => writer.add(() => ({ actor: ann, correlationId: "c", operation, phase, target: id("a") }))
  /** Until the sink, which is tried again after a while, has taken all that waits. */
  const open = Effect.andThen(Deferred.succeed(gate, undefined), pass("2 seconds"))
  return { writer, records, add, open, end: Scope.close(scope, Exit.void), losses: () => losses }
})
const acknowledge = "acknowledgeAuditDegraded"

it.effect("ADR-BR-031: a record of what has happened that is late sets the latch, with the first reason; the request of a change does not, that of a shutdown does", () => Effect.gen(function* () {
  for (const [operation, phase, latches] of [
    ["remove", "requested", false], ["shutdown", "requested", true], ["remove", "completed", true], ["remove", "failed", true],
    ["remove", "superseded", true], ["remove", "joined", true], ["remove", "rejected", true], ["system-stop", "system", true]
  ] as const) {
    const { add, end, losses, writer } = yield* make
    yield* add(operation, phase)
    yield* pass("999 millis")
    expect([writer.trail().state, losses()]).toEqual(["recording", 0])
    yield* add("restart", "completed")
    yield* pass("1 milli")
    expect(writer.trail()).toEqual({ dropped: 0, lastNumbered: 1, lastWritten: 0, ...(latches ? { state: "degraded", why: `the ${phase} record of ${operation} a was not written in 1000 ms` } : { state: "recording" }) })
    yield* pass("1 second")
    expect(writer.trail()).toMatchObject({ state: "degraded", why: `the ${latches ? `${phase} record of ${operation}` : "completed record of restart"} a was not written in 1000 ms` })
    // Each is told of, also when the latch is set already: the count may be another.
    expect(losses()).toBe(latches ? 2 : 1)
    yield* Effect.forkChild(end)
    yield* pass("1 second")
  }
}))

it.effect("INV-BR-029, BEH-BR-205: the latch outlives the trouble, until somebody acknowledges it; what is lost later sets it again", () => Effect.gen(function* () {
  const { add, end, open, records, writer } = yield* make
  yield* add("remove", "completed")
  yield* pass("1 second")
  yield* open
  expect(records).toHaveLength(1)
  expect(writer.trail()).toMatchObject({ state: "degraded", lastWritten: 1 })
  yield* add(acknowledge, "requested")
  yield* settle
  writer.acknowledge()
  expect(writer.trail()).toEqual({ state: "recording", dropped: 0, lastNumbered: 2, lastWritten: 2 })
  yield* writer.lose("another")
  yield* writer.lose("a third")
  expect(writer.trail()).toMatchObject({ state: "degraded", why: "another" })
  yield* end
}))

it.effect.each([true, false])("BEH-BR-206: an acknowledgement clears what was lost before it was asked for, not what was lost since (lost before: %o)", (before) => Effect.gen(function* () {
  const { add, end, open, writer } = yield* make
  yield* open
  if (before) yield* writer.lose("the first")
  yield* add(acknowledge, "requested")
  yield* writer.lose("the second")
  expect(writer.trail()).toMatchObject({ state: "degraded", why: before ? "the first" : "the second" })
  writer.acknowledge()
  expect(writer.trail()).toMatchObject({ state: "degraded", why: "the second" })
  yield* add(acknowledge, "requested")
  writer.acknowledge()
  expect(writer.trail()).toMatchObject({ state: "recording" })
  yield* end
}))

it.effect("BEH-BR-108: whoever loses a record that never came here says so, and it is told like any other loss", () => Effect.gen(function* () {
  const { end, losses, writer } = yield* make
  yield* writer.lose("a list was cut short")
  yield* settle
  expect([writer.trail(), losses()]).toEqual([{ state: "degraded", why: "a list was cut short", dropped: 0, lastNumbered: 0, lastWritten: 0 }, 1])
  yield* end
}))

it.effect("BEH-BR-202, 206: an acknowledgement tells what was dropped since the last one, and settles it only once its own outcome has a place", () => Effect.gen(function* () {
  const { layer } = logged()
  yield* Effect.gen(function* () {
    const { add, end, open, records, writer } = yield* make
    /** One is with the sink, and 1024 wait. */
    yield* Effect.forEach(Array.from({ length: 1025 }), () => add("remove", "completed"), { discard: true })
    expect(writer.trail()).toMatchObject({ state: "recording", dropped: 0 })
    expect(yield* add("remove", "completed")).toBeUndefined()
    expect(writer.trail()).toMatchObject({ state: "degraded", why: "the completed record of remove a was dropped, as 1024 others wait for the sink", dropped: 1 })
    // The outcome of the acknowledgement is lost itself: that is one more, and none is settled.
    expect(yield* add(acknowledge, "completed")).toBeUndefined()
    expect(writer.trail()).toMatchObject({ state: "degraded", dropped: 2 })
    yield* open
    records.length = 0
    for (const phase of ["requested", "failed", "requested", "completed", "requested", "completed"] as const) yield* add(acknowledge, phase)
    yield* add("remove", "completed")
    yield* settle
    expect(records.map(({ auditDropped, droppedSinceAck }) => [droppedSinceAck, auditDropped])).toEqual([[2, 2], [2, 2], [2, 2], [2, 2], [0, 2], [0, 2], [undefined, 2]])
    expect(the(records.at(-1))).not.toHaveProperty("droppedSinceAck")
    yield* end
  }).pipe(Effect.provide(layer))
}))

it.effect("BEH-BR-205: what is unwritten when the writer ends sets the latch, and nobody is told", () => Effect.gen(function* () {
  const { add, end, losses, writer } = yield* make
  yield* add("remove", "requested")
  yield* Effect.forkChild(end)
  yield* pass("1 second")
  expect([writer.trail(), losses()]).toEqual([{ state: "degraded", why: "records were lost as the host closed", dropped: 0, lastNumbered: 1, lastWritten: 0 }, 0])
}))
