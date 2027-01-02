// What surrounds a change (behaviours 22, 23 and 25), with changes that are plain effects: no host and no plugin.
import { alone, unlimited } from "./world.js"
import { expect, it } from "@effect/vitest"
import { Deferred, Duration, Effect, Exit, Fiber } from "effect"
import { makeAuditWriter } from "../src/AuditWriter.js"
import { GateRefused, Conflict, Superseded, type AuditRecord } from "../src/index.js"
import type { OperationGate } from "../src/OperationGate.js"
import { done, makeOversight } from "../src/Oversight.js"
import type { Outcome } from "../src/Registration.js"
import type { Life, Registry } from "../src/Resolver.js"
import { by, failureOf, fork, id, pass, settle, the } from "./support.js"

const make = ({ authorize = () => Effect.void, take = () => Effect.void }: { readonly authorize?: OperationGate["Service"]["authorize"]; readonly take?: (r: AuditRecord) => Effect.Effect<void> } = {}) => Effect.gen(function* () {
  const steps: Array<string> = [], records: Array<AuditRecord> = [], begun = yield* Deferred.make<void>()
  let ids = 0
  const registry: { life: Life; readonly catalog: Registry["catalog"] } = { catalog: new Map(), life: { state: "open", over: begun } }
  const nextId = Effect.sync(() => `id-${++ids}`)
  const audit = yield* makeAuditWriter({ hostId: "h", nextId, timeout: 10_000, sink: alone({ record: (r: AuditRecord) => Effect.andThen(take(r), Effect.sync(() => { records.push(r); steps.push(r.phase) })) }) })
  const oversight = makeOversight({
    attribution: {}, audit, gate: alone<OperationGate["Service"]>({ authorize: (request) => Effect.andThen(Effect.sync(() => { steps.push("gate") }), authorize(request)) }), fingerprinter: undefined, refusalList: undefined, withoutPorts: [], nextId, redacted: (_tag) => ({ _tag, message: "redacted" }),
    controls: { timeouts: { build: Duration.seconds(60), close: "forever", drain: "forever", shutdown: Duration.seconds(60), gate: Duration.seconds(60), audit: Duration.seconds(10), handoff: Duration.seconds(5), fingerprint: Duration.seconds(5), capability: Duration.seconds(5), callLog: Duration.seconds(1) } }, registry
  })
  const change = <E = never>(outcome: Outcome<string, E> = done("changed")) => () => Effect.sync(() => { steps.push("change"); return outcome })
  const close = Effect.suspend(() => { registry.life = { state: "closing", origin: { correlationId: "close", recordId: undefined }, limits: unlimited, wanted: new Set() }; return Deferred.succeed(begun, undefined) })
  return { audit, oversight, steps, records, change, close }
})
const conflict = new Conflict({ ...id("a"), pending: "remove" }), other = { correlationId: "other", recordId: "r-other" }

it.effect("BEH-BR-188: check, gate, request, change, outcome, in that order; the answer is the change's own", () => Effect.gen(function* () {
  const { change, oversight, records, steps } = yield* make()
  const answer = yield* oversight.byCaller(by("c-1", "why"))("restart", { target: id("a"), check: Effect.sync(() => { steps.push("check") }) }, change())
  yield* settle
  expect(answer).toBe("changed")
  expect(steps).toEqual(["check", "gate", "requested", "change", "completed"])
  expect(records).toMatchObject([1, 2].map(() => ({ operation: "restart", target: id("a"), actor: { id: "u-1" }, reason: "why", correlationId: "c-1" })))
}))

it.effect("BEH-BR-198: the outcome record says how the change ended, whichever way that is", () => Effect.gen(function* () {
  const { change, oversight, records } = yield* make()
  const superseded = Exit.fail(new Superseded(id("a")))
  const cases: ReadonlyArray<readonly [Outcome<string, unknown>, object]> = [
    [{ ...done("x"), how: { as: "noop" } }, { phase: "completed", noop: true }],
    [{ ...done("x"), resumes: "r-parked", configChange: { paths: ["port"] } }, { phase: "completed", resumes: "r-parked", configChange: { paths: ["port"] } }],
    [{ exit: Exit.fail(conflict), resumes: "r-parked" }, { phase: "failed", resumes: "r-parked", error: { _tag: "Conflict", message: conflict.message } }],
    [{ ...done("x"), how: { as: "joined", by: other } }, { phase: "joined", correlationId: "other", causationId: "c-1" }],
    [{ exit: superseded, how: { as: "joined", by: other } }, { phase: "joined", correlationId: "other", error: { _tag: "Superseded" } }],
    [{ exit: superseded, how: { as: "overtaken", by: other } }, { phase: "superseded", correlationId: "c-1", causationId: "r-other", error: { _tag: "Superseded" } }]
  ]
  for (const [outcome, expected] of cases) {
    records.length = 0
    expect(yield* Effect.exit(oversight.byCaller(by("c-1"))("reconfigure", {}, change(outcome)))).toEqual(outcome.exit)
    yield* settle
    expect(records[1]).toMatchObject(expected)
  }
}))

it.effect("BEH-BR-198: a change that fails or dies outright is on record too", () => Effect.gen(function* () {
  const { oversight, records } = yield* make()
  expect(failureOf(yield* Effect.exit(oversight.byCaller(by("c-1"))("restart", {}, () => Effect.fail(conflict))))).toBe(conflict)
  yield* Effect.exit(oversight.byCaller(by("c-2"))("restart", {}, () => Effect.die("bug")))
  yield* settle
  expect(records.map(({ error, phase }) => [phase, error?._tag])).toEqual([["requested", undefined], ["failed", "Conflict"], ["requested", undefined], ["failed", "Defect"]])
}))

it.effect("BEH-BR-221: what the gate refuses is not changed, and is on record as rejected", () => Effect.gen(function* () {
  const { change, oversight, records, steps } = yield* make({ authorize: () => Effect.fail(new GateRefused({ reason: "no" })) })
  expect(yield* Effect.flip(oversight.byCaller(by("c-1"))("remove", { target: id("a") }, change()))).toMatchObject({ _tag: "OperationRejected", target: id("a"), refusal: { by: "gate", reason: "no" } })
  yield* settle
  expect(steps).toEqual(["gate", "rejected"])
  expect(records).toMatchObject([{ error: { message: "no" } }])
}))

it.effect("BEH-BR-203: no change before its request is written; one that is not in time refuses it", () => Effect.gen(function* () {
  const stored = yield* Deferred.make<void>(), { change, oversight, steps } = yield* make({ take: () => Deferred.await(stored) })
  const calling = yield* fork(oversight.byCaller(by("c-1"))("restart", {}, change()))
  expect(steps).toEqual(["gate"])
  yield* pass("10 seconds")
  expect(failureOf(yield* Fiber.join(calling))).toMatchObject({ _tag: "AuditUnavailable", operation: "restart" })
  expect(steps).toEqual(["gate"])
  yield* Deferred.succeed(stored, undefined)
  // The sink is tried again after a while.
  yield* pass("1 second")
  expect(steps).toEqual(["gate", "requested", "failed"])
}))

it.effect("BEH-BR-198: an interrupted caller ends a change that still waits, not one that is decided", () => Effect.gen(function* () {
  const { oversight, records } = yield* make(), gate = yield* Deferred.make<void>()
  const waiting = yield* Effect.forkChild(oversight.byCaller(by("c-1"))("restart", {}, ({ waits }) => Effect.as(waits(Deferred.await(gate)), done(1))))
  yield* settle
  yield* Fiber.interrupt(waiting)
  const decided = yield* Effect.forkChild(oversight.byCaller(by("c-2"))("restart", {}, () => Effect.as(Deferred.await(gate), done(2))))
  yield* settle
  yield* Fiber.interrupt(decided)
  yield* Deferred.succeed(gate, undefined)
  yield* settle
  expect(records.filter(({ phase }) => phase !== "requested")).toMatchObject([{ correlationId: "c-1", phase: "failed", error: { _tag: "Interrupted" } }, { correlationId: "c-2", phase: "completed" }])
}))

it.effect("BEH-BR-188: the outcome of a shutdown comes after those of all calls; a new call is refused", () => Effect.gen(function* () {
  const { change, close, oversight, records } = yield* make(), gate = yield* Deferred.make<void>()
  yield* fork(oversight.byCaller(by("c-1"))("restart", {}, () => Effect.as(Deferred.await(gate), done(1))))
  yield* close
  const ending = yield* fork(oversight.closing(change()))
  expect(records.map(({ operation, phase }) => `${operation} ${phase}`)).toEqual(["restart requested", "shutdown requested"])
  expect(yield* Effect.flip(oversight.byCaller(by("c-2"))("restart", {}, change()))).toMatchObject({ _tag: "HostClosed" })
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(ending)
  yield* settle
  expect(records.slice(2).map(({ operation, phase }) => `${operation} ${phase}`)).toEqual(["restart completed", "shutdown completed"])
}))

it.effect("BEH-BR-049, 221: the host's own undo is asked about and names what it takes back", () => Effect.gen(function* () {
  const { change, oversight, records } = yield* make({ authorize: ({ undo }) => undo ? Effect.fail(new GateRefused({ reason: "not back" })) : Effect.void })
  const exit = yield* Effect.exit(oversight.byCaller(by("c-1"))("replace", {}, (call) => Effect.map(Effect.exit(oversight.undoing(call)("replace", {}, change())), (exit) => ({ exit }))))
  yield* settle
  expect(failureOf(exit)).toMatchObject({ refusal: { by: "gate", reason: "not back" } })
  expect(records).toMatchObject([{ phase: "requested" }, { phase: "rejected", undoes: the(records[0]).recordId, causationId: the(records[0]).recordId }, { phase: "failed" }])
}))

it.effect("BEH-BR-201: a list that fails is on record with whose plugins it was about too", () => Effect.gen(function* () {
  const { oversight, records } = yield* make(), list = { realm: "t", scope: "billing" }
  yield* Effect.exit(oversight.byList(by("c-1"), list, () => [], () => Effect.fail(conflict)))
  yield* settle
  expect(records).toMatchObject([{ phase: "requested", list }, { phase: "failed", list }])
}))

it.effect("BEH-BR-201: each change of a reconcile follows from it and is counted; one without any is a noop", () => Effect.gen(function* () {
  const { change, oversight, records, steps } = yield* make({ authorize: ({ operation }) => operation === "remove" ? Effect.fail(new GateRefused({ reason: "no" })) : Effect.void })
  yield* oversight.byList(by("c-1"), { realm: "default", scope: "default" }, () => [], ({ ask }) => Effect.gen(function* () {
    yield* ask("restart", { target: id("a") }, change())
    yield* Effect.exit(ask("remove", { target: id("b") }, change()))
    // Refused before it has a record, so it does not count.
    yield* Effect.exit(ask("enable", { check: Effect.fail(conflict) }, change()))
    return done("list")
  }))
  yield* settle
  const [list] = records
  expect(steps).toEqual(["requested", "gate", "requested", "change", "completed", "gate", "rejected", "completed"])
  expect(records.slice(1, -1).every(({ causationId, correlationId }) => causationId === the(list).recordId && correlationId === "c-1")).toBe(true)
  expect(records.at(-1)).toMatchObject({ operation: "reconcile", phase: "completed", children: 2 })
  expect(records.at(-1)).not.toHaveProperty("noop")
  yield* oversight.byList(by("c-2"), { realm: "default", scope: "default" }, () => [], () => Effect.succeed(done("list")))
  yield* settle
  expect(records.at(-1)).toMatchObject({ correlationId: "c-2", phase: "completed", children: 0, noop: true })
}))

it.effect("BEH-BR-108: a reconcile that outlives the close loses its outcome, and may change nothing more", () => Effect.gen(function* () {
  const { audit, close, oversight, records } = yield* make(), gate = yield* Deferred.make<void>()
  const listing = yield* fork(oversight.byList(by("c-1"), { realm: "default", scope: "default" }, () => [], ({ mayGoOn }) => Effect.andThen(Deferred.await(gate), Effect.as(mayGoOn, done("list")))))
  yield* close
  const ending = yield* fork(oversight.endLists(Duration.seconds(5)))
  yield* pass("4 seconds")
  expect(audit.trail().state).toBe("recording")
  yield* pass("1 second")
  yield* Fiber.join(ending)
  expect(audit.trail()).toMatchObject({ state: "degraded", why: "the host closed before a reconcile had ended" })
  yield* oversight.settledUp
  yield* Deferred.succeed(gate, undefined)
  expect(failureOf(yield* Fiber.join(listing))).toMatchObject({ _tag: "HostClosed" })
  yield* settle
  expect(records.map(({ phase }) => phase)).toEqual(["requested"])
}))
