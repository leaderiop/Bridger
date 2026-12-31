// The scenarios of r11-test-host.test.ts without `@bridger/core/testing`, to count lines and see what is lost.
import { expect, it } from "@effect/vitest"
import { AuditSink, Bridger, GateRefused, OperationGate, Plugin, type AuditRecord } from "@bridger/core"
import { Cause, Effect, Exit, Fiber, Layer } from "effect"
import { TestClock } from "effect/testing"
import { Db, Invoices, invoices } from "./invoices.js"

const inserting: Db["Service"] = { insert: (row) => Effect.succeed(row.length) }
const base = Bridger.base({ provides: [Db], build: Layer.succeed(Db, inserting) })
const context = { actor: { id: "ada", kind: "user" as const }, correlationId: "c" }

it.effect("a fake dependency", () => Effect.gen(function* () {
  const host = yield* Bridger.make({ base })
  yield* host.install(invoices)
  yield* host.awaitIdle()
  expect(yield* host.use(Invoices, (x) => x.post("ada"))).toBe("INV-3")
}))

it.effect("a fake dependency that is itself a plugin, which leaves and comes back", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  const db = Plugin.fromLayer({ id: "db", requires: [], provides: [Db] }, () => Layer.succeed(Db, inserting))
  yield* host.install(invoices)
  yield* host.install(db)
  yield* host.awaitIdle()
  yield* host.plugin("db").remove()
  expect((yield* host.plugin("invoices").inspect).state).toBe("waiting")
}))

it.effect("a gate that wants a reason, and the trail of both answers", () => Effect.gen(function* () {
  const records: Array<AuditRecord> = []
  const gate = Layer.succeed(OperationGate, { authorize: ({ operation, reason }) => operation !== "remove" || reason ? Effect.void : Effect.fail(new GateRefused({ reason: "say why" })) })
  const sink = Layer.succeed(AuditSink, { record: (record) => Effect.sync(() => { records.push(record) }) })
  const host = yield* Bridger.make({ base }).pipe(Effect.provide(Layer.merge(gate, sink)))
  yield* host.install(invoices, { context })
  yield* host.awaitIdle()
  const refused = yield* Effect.flip(host.plugin("invoices").remove({ context }))
  expect(refused).toMatchObject({ _tag: "OperationRejected", refusal: { by: "gate", reason: "say why" } })
  yield* host.plugin("invoices").remove({ context: { ...context, reason: "replaced by billing" } })
  // The sink gets the end of a call after the call has returned: how many turns later is no part of the contract.
  yield* TestClock.adjust(0)
  expect(records.filter((x) => x.operation === "remove").map(({ actor, phase, reason }) => [actor.id, phase, reason])).toEqual([
    ["ada", "rejected", undefined], ["ada", "requested", "replaced by billing"], ["ada", "completed", "replaced by billing"]
  ])
}))

it.effect("a build that fails once", () => Effect.gen(function* () {
  let isBroken = true
  const host = yield* Bridger.make({ base })
  yield* host.install(Plugin.fromLayer({ ...invoices }, () => Layer.unwrap(Effect.suspend(() => isBroken ? Effect.fail(new Error("broken")) : Effect.succeed(invoices.build)))), { onFailure: "report" })
  yield* host.awaitIdle()
  expect((yield* host.snapshot).plugins).toMatchObject([{ id: "invoices", state: "failed", failure: { message: "broken" } }])
  isBroken = false
  yield* host.plugin("invoices").retry()
  yield* host.awaitIdle()
  expect((yield* host.plugin("invoices").inspect).state).toBe("active")
}))

it.effect("a slow caller at the drain limit, on the TestClock", () => Effect.gen(function* () {
  const host = yield* Bridger.make({ base, timeouts: { drain: "5 seconds" } })
  yield* host.install(invoices)
  yield* host.awaitIdle()
  const caller = yield* Effect.forkChild(host.use(Invoices, () => Effect.sleep("1 minute")))
  const removing = yield* Effect.forkChild(Effect.exit(host.plugin("invoices").remove()))
  yield* TestClock.adjust("5 seconds")
  const exit = yield* Fiber.join(removing)
  expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toMatchObject({ _tag: "DrainTimeout", id: "invoices", leases: 1 })
  yield* TestClock.adjust("1 minute")
  yield* Fiber.join(caller)
  yield* host.plugin("invoices").remove()
}))
