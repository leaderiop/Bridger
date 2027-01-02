// The order in which a change becomes visible (behaviours 04 and 13), without a host and without a plugin.
import { expect, it } from "@effect/vitest"
import { Cause, Clock, Deferred, Effect, Exit, Fiber, Stream } from "effect"
import type { RecordDraft } from "../src/AuditWriter.js"
import type { HostSnapshot } from "../src/index.js"
import { become, OFF } from "../src/Registration.js"
import { makeRevisions, type Locked, type Revisions, type Writer } from "../src/Revisions.js"
import { A, failureOf, id, settle, changed } from "./support.js"
import { world } from "./world.js"

const installed = (name: string) => ({ type: "plugin-installed", plugin: id(name), state: "waiting" } as const)
const removed = (name: string) => ({ type: "plugin-removed", plugin: id(name) } as const)
const made = (complete: (w: Writer) => Effect.Effect<void> = () => Effect.void) => Effect.gen(function* () {
  const log: Array<string> = []
  const revisions: Revisions = yield* makeRevisions({
    hostId: "h", eventBuffer: 16, complete,
    audit: { add: (make) => Effect.sync(() => { log.push(`record ${make().target?.id}`); return undefined }) },
    snapshotAt: (revision): HostSnapshot => { log.push(`snapshot ${revision}`); return { hostId: "h", revision, plugins: [], availableServiceIds: [], realms: [], audit: { state: "recording", dropped: 0 } } },
    observe: (event) => Effect.sync(() => { log.push(`event ${event.seq} ${event.type} in ${event.revision}`) })
  })
  log.length = 0
  return { log, revisions }
})
const record = (name: string): RecordDraft => ({ actor: { id: "x", kind: "system" }, correlationId: "c", operation: "system-start", phase: "system", target: id(name) })

it.effect("a change shows its records, then the snapshot, then its events, then starts what follows", () => Effect.gen(function* () {
  const { log, revisions } = yield* made((w) => Effect.sync(() => { w.event(removed("completed")) }))
  let state = "before"
  yield* revisions.commit((w) => Effect.sync(() => {
    w.after(Effect.sync(() => { log.push("after") }))
    w.event(installed("a"))
    w.record(() => record(state))
    state = "made"
  }))
  yield* settle
  expect(log).toEqual(["record made", "snapshot 1", "event 1 plugin-installed in 1", "event 2 plugin-removed in 1", "after"])
}))

it.effect("a report has no revision of its own, and nothing is completed for it", () => Effect.gen(function* () {
  const { log, revisions } = yield* made(() => Effect.die("not for a report"))
  yield* revisions.report((w) => { w.event(installed("a")) })
  expect([log, revisions.current()]).toEqual([["event 1 plugin-installed in 0"], 0])
}))

it.effect("a change that fails publishes nothing, then or with the next one", () => Effect.gen(function* () {
  const { log, revisions } = yield* made()
  expect(yield* Effect.flip(revisions.commit((w) => {
    w.event(installed("lost"))
    w.record(() => record("lost"))
    w.after(Effect.sync(() => { log.push("lost") }))
    return Effect.fail("no")
  }))).toBe("no")
  yield* revisions.commit((w) => Effect.sync(() => { w.event(installed("a")) }))
  yield* settle
  expect(log).toEqual(["snapshot 1", "event 2 plugin-installed in 1"])
}))

it.effect("a writer that outlives its change throws", () => Effect.gen(function* () {
  const { revisions } = yield* made()
  const kept = yield* revisions.commit((w) => Effect.succeed(w))
  expect(() => kept.event(installed("a"))).toThrow()
  expect(() => kept.record(() => record("a"))).toThrow()
  expect(() => kept.after(Effect.void)).toThrow()
}))

it.effect("BEH-BR-107: when telling of a change dies, what it began goes on, and the next one tells of both", () => Effect.gen(function* () {
  const { log, revisions } = yield* made(), clock = yield* Clock.Clock
  const broken = changed(clock, { currentTimeMillis: Effect.die("out of order") })
  const exit = yield* Effect.exit(Effect.provideService(revisions.commit((w) => Effect.sync(() => {
    w.event(installed("a"))
    w.after(Effect.sync(() => { log.push("after") }))
  })), Clock.Clock, broken))
  yield* settle
  expect([failureOf(exit), log.splice(0)]).toEqual(["out of order", ["snapshot 1", "after"]])
  yield* revisions.commit((w) => Effect.sync(() => { w.event(installed("b")) }))
  expect(log).toEqual(["snapshot 2", "event 1 plugin-installed in 2", "event 2 plugin-installed in 2"])
}))

it.effect("whoever has the lock is told at once that a change of its own would wait for ever, and the lock is free again", () => Effect.gen(function* () {
  const { log, revisions } = yield* made(), inside = { commit: revisions.commit(() => Effect.void), report: revisions.report(() => {}), locked: revisions.locked(() => Effect.void), between: revisions.between(() => Effect.void) }
  for (const step of Object.values(inside)) {
    const exit = yield* Effect.exit(revisions.locked(() => step))
    expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true)
    expect(String(failureOf(exit))).toContain("a change inside another one")
  }
  yield* revisions.commit(() => Effect.void)
  expect(log).toEqual(["snapshot 1"])
}))

it.effect("what `locked` gives is of use only to the fiber that has the lock", () => Effect.gen(function* () {
  const { log, revisions } = yield* made(), under = yield* revisions.locked(Effect.succeed)
  for (const step of [under.commit(() => Effect.void), under.report(() => {})]) expect(String(failureOf(yield* Effect.exit(step)))).toContain("does not have the lock")
  expect(log).toEqual([])
}))

it.effect("the state of a plugin changes only in the fiber that has the lock, and only while it has it", () => Effect.gen(function* () {
  const { revisions } = yield* made(), { add } = world(), r = add("a", A), before = r.status
  const put = (lock: Locked) => Effect.sync(() => become(lock, r, OFF)), refused = (exit: Exit.Exit<void>) => expect(String(failureOf(exit))).toContain("does not have the lock")
  const kept = [yield* revisions.locked(Effect.succeed), yield* revisions.commit(Effect.succeed)]
  for (const lock of kept) refused(yield* Effect.exit(put(lock)))
  // The lock is held, but by another fiber.
  refused(yield* revisions.locked((lock) => Effect.flatMap(Effect.forkChild(put(lock)), Fiber.await)))
  expect(r.status).toBe(before)
  yield* revisions.locked(put)
  expect(r.status).toEqual(OFF)
}))

it.effect("changes are made one at a time, and one decision can make two of them", () => Effect.gen(function* () {
  const { log, revisions } = yield* made(), gate = yield* Deferred.make<void>()
  const first = yield* Effect.forkChild(revisions.locked(({ commit }) => Effect.andThen(commit(() => Deferred.await(gate)), commit(() => Effect.void))))
  yield* settle
  const second = yield* Effect.forkChild(revisions.commit((w) => Effect.sync(() => { w.event(installed("b")) })))
  yield* settle
  expect(log).toEqual([])
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.joinAll([first, second])
  expect(log).toEqual(["snapshot 1", "snapshot 2", "snapshot 3", "event 1 plugin-installed in 3"])
}))

it.effect("whoever reads waits for the change that is being made, and can be interrupted meanwhile", () => Effect.gen(function* () {
  const { revisions } = yield* made(), gate = yield* Deferred.make<void>()
  const changing = yield* Effect.forkChild(revisions.commit(() => Deferred.await(gate)))
  yield* settle
  const [reading, leaving] = [yield* Effect.forkChild(revisions.between(Effect.succeed)), yield* Effect.forkChild(revisions.between(Effect.succeed))]
  yield* settle
  yield* Fiber.interrupt(leaving)
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(changing)
  expect(yield* Fiber.join(reading)).toBe(1)
}))

it.effect("`closed` ends both feeds and stays the newest event; what is reported later is still on record", () => Effect.gen(function* () {
  const { log, revisions } = yield* made()
  yield* revisions.commit((w) => Effect.sync(() => { w.event({ type: "closed" }) }))
  yield* revisions.report((w) => { w.event(installed("late")); w.record(() => record("late")) })
  expect((yield* Stream.runCollect(revisions.events)).map(({ type }) => type)).toEqual(["closed"])
  expect((yield* Stream.runCollect(revisions.changes)).map(({ revision }) => revision)).toEqual([1])
  expect(log).toEqual(["snapshot 1", "event 1 closed in 1", "record late"])
}))

it.effect("BEH-BR-039: whoever waits for something is asked after each step, also one that publishes nothing, and no more once it is over or interrupted", () => Effect.gen(function* () {
  const { revisions } = yield* made(), asked: Array<string> = []
  let isSo = false
  const wait = (name: string) => Effect.forkChild(revisions.until(() => { asked.push(name); return isSo }), { startImmediately: true })
  const first = yield* wait("first"), second = yield* wait("second")
  yield* revisions.report(() => {})
  expect(asked).toEqual(["first", "second", "first", "second"])
  yield* Fiber.interrupt(second)
  isSo = true
  yield* revisions.locked(() => Effect.void)
  yield* Fiber.join(first)
  yield* revisions.locked(() => Effect.void)
  expect(asked).toEqual(["first", "second", "first", "second", "first"])
  // One that holds already waits for nothing.
  yield* revisions.until(() => true)
}))
