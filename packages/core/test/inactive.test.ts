// Why a plugin does not run, for whoever waits for it (BEH-BR-024, 081 and 120).
import { Effect, Fiber, Logger, Stream } from "effect"
import { TestClock } from "effect/testing"
import { expect } from "vitest"
import { Bridger, Plugin } from "../src/index.js"
import { A, B, broken, C, D, id, service, settle } from "./support.js"
import { it } from "./watched.js"

it.effect("BEH-BR-024: a wait that ran out of time says what the plugin waits for in the end, once for each service", () => Effect.gen(function* () {
  const host = yield* Bridger.make(), late = (what: string) => Effect.gen(function* () {
    const wait = yield* Effect.forkChild(Effect.flip(d.awaitActive({ timeout: "200 millis" })))
    yield* settle
    yield* TestClock.adjust("200 millis")
    const error = yield* Fiber.join(wait)
    expect(error.message).toBe(`plugin d was not active after 200 ms: plugin d ${what}`)
    return error
  })
  // d needs b and c, and both of them a.
  const d = yield* host.install(service("d", D, [B, C]))
  expect(yield* late("waits for test/B, which nobody provides; and for test/C, which nobody provides")).toMatchObject({ _tag: "WaitTimeout", inactive: [{ ...id("d"), state: "waiting", waitsFor: [{ serviceId: "test/B" }, { serviceId: "test/C" }] }] })
  yield* host.install(service("b", B, [A]))
  yield* host.install(service("c", C, [A]))
  yield* late("waits for test/A, which nobody provides")
  yield* host.install({ ...broken("a", "no disk"), provides: [A] })
  yield* host.awaitIdle()
  yield* late("waits for test/A, whose provider plugin a failed: no disk")
  yield* host.disable("a")
  yield* late("waits for test/A, whose provider plugin a is disabled")
  yield* host.disable("d")
  yield* late("is disabled")
}))

it.effect("BEH-BR-024: a wait for a group that ran out of time names its members that are not active", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  const group = yield* host.install(Plugin.group("g", [{ plugin: service("a", A, []) }, { plugin: service("c", C, [B]) }, { plugin: service("d", D, [B]), disabled: true }]))
  yield* host.awaitIdle()
  const wait = yield* Effect.forkChild(Effect.flip(group.awaitActive({ timeout: "1 second" })))
  yield* settle
  yield* TestClock.adjust("1 second")
  expect((yield* Fiber.join(wait)).message).toBe("plugin g was not active after 1000 ms: plugin g/c waits for test/B, which nobody provides")
}))

it.effect("BEH-BR-120: a plugin that waits too long is also in the log, with the reason", () => Effect.gen(function* () {
  const lines: Array<string> = [], logger = Logger.make(({ logLevel, message }) => { if (logLevel === "Warn") lines.push(String(message)) })
  yield* Effect.gen(function* () {
    const host = yield* Bridger.make({ stallWarning: "10 seconds" })
    yield* host.install(service("c", C, [B]))
    yield* host.install(service("b", B, [A]))
    yield* host.awaitIdle()
    yield* TestClock.adjust("10 seconds")
    yield* host.events.pipe(Stream.filter((e) => e.type === "plugin-stalled"), Stream.take(2), Stream.runDrain)
  }).pipe(Effect.provide(Logger.layer([logger])))
  expect(lines).toEqual(["c", "b"].map((name) => `Bridger: plugin ${name} still waits for test/A, which nobody provides`))
}))
