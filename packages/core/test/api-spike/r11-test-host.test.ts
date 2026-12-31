// R11 (#90): a module author tests an ordinary plugin with what the package exports, and nothing else.
import { expect, it } from "@effect/vitest"
import { Bridger, Plugin } from "@bridger/core"
import { Fault, SteppedHost, TestHost } from "@bridger/core/testing"
import { Cause, Effect, Exit, Fiber, Layer } from "effect"
import { TestClock } from "effect/testing"
import { Db, Invoices, invoices } from "./invoices.js"
import { run } from "./run.js"

const inserting: Db["Service"] = { insert: (row) => Effect.succeed(row.length) }
const base = Bridger.base({ provides: [Db], build: Layer.succeed(Db, inserting) })
const context = { actor: { id: "ada", kind: "user" as const }, correlationId: "c" }

it.effect("a fake dependency", () => Effect.gen(function* () {
  const host = yield* SteppedHost.make({ base })
  yield* host.install(invoices, { onFailure: "report" })
  yield* host.runUntilIdle
  expect(yield* host.use(Invoices, (x) => x.post("ada"))).toBe("INV-3")
}))

it.effect("a fake dependency that is itself a plugin, which leaves and comes back", () => Effect.gen(function* () {
  const host = yield* SteppedHost.make()
  const db = Plugin.fromLayer({ id: "db", requires: [], provides: [Db] }, () => Layer.succeed(Db, inserting))
  yield* host.install(invoices)
  yield* host.install(db, { onFailure: "report" })
  yield* host.runUntilIdle
  yield* run(host, host.plugin("db").remove())
  expect((yield* host.plugin("invoices").inspect).state).toBe("waiting")
}))

it.effect("a gate that wants a reason, and the trail of both answers", () => Effect.gen(function* () {
  const gate = yield* TestHost.scriptedGate(({ operation, reason }) => operation !== "remove" || reason ? "allow" : { refuse: "say why" })
  const sink = yield* TestHost.memoryAuditSink()
  const host = yield* SteppedHost.make({ base }).pipe(Effect.provide(Layer.merge(gate.layer, sink.layer)))
  yield* host.install(invoices, { context, onFailure: "report" })
  yield* host.runUntilIdle
  const refused = yield* Effect.flip(host.plugin("invoices").remove({ context }))
  expect(refused).toMatchObject({ _tag: "OperationRejected", refusal: { by: "gate", reason: "say why" } })
  yield* run(host, host.plugin("invoices").remove({ context: { ...context, reason: "replaced by billing" } }))
  expect((yield* sink.records).filter((x) => x.operation === "remove").map(({ actor, phase, reason }) => [actor.id, phase, reason])).toEqual([
    ["ada", "rejected", undefined], ["ada", "requested", "replaced by billing"], ["ada", "completed", "replaced by billing"]
  ])
}))

it.effect("a build that fails once", () => Effect.gen(function* () {
  const host = yield* SteppedHost.make({ base })
  yield* Effect.scoped(Effect.gen(function* () {
    yield* host.inject(Fault.buildFails("invoices"))
    yield* host.install(invoices, { onFailure: "report" })
    yield* host.runUntilIdle
  }))
  expect((yield* host.snapshot).plugins).toMatchObject([{ id: "invoices", state: "failed", failure: { message: "injected fault: buildFails" } }])
  yield* host.plugin("invoices").retry({ onFailure: "report" })
  yield* host.runUntilIdle
  expect((yield* host.plugin("invoices").inspect).state).toBe("active")
}))

it.effect("a slow caller at the drain limit, on the TestClock", () => Effect.gen(function* () {
  const host = yield* SteppedHost.make({ base, timeouts: { drain: "5 seconds" } })
  yield* host.install(invoices, { onFailure: "report" })
  yield* host.runUntilIdle
  const caller = yield* Effect.forkScoped(host.use(Invoices, () => Effect.sleep("1 minute")))
  const removing = yield* Effect.forkChild(Effect.exit(host.plugin("invoices").remove()))
  yield* host.runUntilIdle
  yield* TestClock.adjust("5 seconds")
  yield* host.runUntilIdle
  const exit = yield* Fiber.join(removing)
  expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toMatchObject({ _tag: "DrainTimeout", id: "invoices", leases: 1 })
  yield* TestClock.adjust("1 minute")
  yield* Fiber.join(caller)
  yield* run(host, host.plugin("invoices").remove())
}))

it.effect("the same through the fault, which needs no caller", () => Effect.gen(function* () {
  const host = yield* SteppedHost.make({ base, timeouts: { drain: "5 seconds" } })
  yield* host.install(invoices, { onFailure: "report" })
  yield* host.runUntilIdle
  yield* Effect.scoped(Effect.gen(function* () {
    yield* host.inject(Fault.holdLease("invoices"))
    yield* host.runUntilIdle
    const removing = yield* Effect.forkChild(Effect.flip(host.plugin("invoices").remove()))
    yield* host.runUntilIdle
    yield* TestClock.adjust("5 seconds")
    yield* host.runUntilIdle
    expect(yield* Fiber.join(removing)).toMatchObject({ _tag: "DrainTimeout", leases: 1 })
  }))
  yield* run(host, host.plugin("invoices").remove())
}))

// ---- readable failures
// Callers are forked with `forkScoped`, so that they end before the host closes: with `forkChild`, an assertion that fails while
// one sleeps on the TestClock is lost, and vitest reports two timeouts after 15 seconds instead.
it.effect("`run` says what holds a call up, where a bare call would only time out", () => Effect.gen(function* () {
  const host = yield* SteppedHost.make({ base })
  yield* host.install(invoices, { onFailure: "report" })
  yield* host.runUntilIdle
  const caller = yield* Effect.forkScoped(host.use(Invoices, () => Effect.sleep("1 minute")))
  const exit = yield* Effect.exit(run(host, host.plugin("invoices").remove()))
  expect(String(Exit.isFailure(exit) && Cause.squash(exit.cause))).toBe("Error: the call waits for the clock or for a lease; pending: nothing; plugins: invoices stopping")
  yield* TestClock.adjust("1 minute")
  yield* Fiber.join(caller)
}))
it.effect("a fault for a plugin that nobody installs is reported", () => Effect.gen(function* () {
  const host = yield* SteppedHost.make({ base }), exit = yield* Effect.exit(Effect.scoped(Effect.gen(function* () {
    yield* host.inject(Fault.buildFails("invoice"))
    yield* host.install(invoices, { onFailure: "report" })
    yield* host.runUntilIdle
  })))
  expect(Exit.isFailure(exit)).toBe(true)
}))
it.effect("a fault reaches a plugin that another one mounts", () => Effect.gen(function* () {
  const host = yield* SteppedHost.make({ base })
  yield* host.inject(Fault.buildFails("app/invoices"))
  yield* host.install(Plugin.group({ id: "app" }, [{ plugin: invoices }]), { onFailure: "report" })
  yield* host.runUntilIdle
  expect((yield* host.plugin("app/invoices").inspect).state).toBe("failed")
}))
