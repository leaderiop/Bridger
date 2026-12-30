// Why a plugin does not run, for whoever waits for it (BEH-BR-024, 081 and 120).
import { Effect, Fiber, Layer, Logger, Stream } from "effect"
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
  const group = yield* host.install(Plugin.group({ id: "g" }, [{ plugin: service("a", A, []) }, { plugin: service("c", C, [B]) }, { plugin: service("d", D, [B]), disabled: true }]))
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

it.effect("BEH-BR-040: requireActive succeeds only when all of them run, and says of each other one why it does not", () => Effect.gen(function* () {
  const host = yield* Bridger.make(), acme = yield* host.defineRealm("acme", { isolate: [A] })
  yield* host.requireActive([])
  yield* host.reconcile([{ plugin: service("a", A, []) }, { plugin: broken("bad", "no disk") }, { plugin: service("c", C, [B]) }, { plugin: service("d", D, []), disabled: true }])
  yield* host.requireActive(["a"])
  const error = yield* Effect.flip(host.requireActive(["a", "bad", "c", "d", "nobody"]))
  expect(error).toMatchObject({ _tag: "NotActive", plugins: [{ ...id("bad"), state: "failed" }, { ...id("c"), state: "waiting" }, { ...id("d"), state: "disabled" }, { ...id("nobody"), state: "uninstalled" }] })
  expect(error.message).toBe("plugin bad failed: no disk; plugin c waits for test/B, which nobody provides; plugin d is disabled; plugin nobody is not installed")
  yield* acme.install(broken("a", "no tenant"))
  expect((yield* Effect.flip(acme.requireActive(["a"]))).message).toBe("plugin a of realm acme failed: no tenant")
}))

it.effect("BEH-BR-040: it waits for what is on its way, for members too, and with a timeout says what was still missing", () => Effect.gen(function* () {
  const host = yield* Bridger.make(), slow = Plugin.fromLayer({ id: "slow", requires: [], provides: [], build: Layer.effectDiscard(Effect.sleep("5 seconds")) })
  yield* host.install(Plugin.group({ id: "g" }, [{ plugin: slow }, { plugin: broken("off"), disabled: true }]))
  const limited = yield* Effect.forkChild(Effect.flip(host.requireActive(["g"], { timeout: "1 second" }))), open = yield* Effect.forkChild(host.requireActive(["g"]))
  yield* settle
  yield* TestClock.adjust("1 second")
  expect((yield* Fiber.join(limited)).message).toBe("plugin g/slow is starting")
  yield* TestClock.adjust("4 seconds")
  yield* Fiber.join(open)
}))
