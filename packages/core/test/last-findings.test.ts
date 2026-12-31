// What an operator, a package and a source of settings ran into (references/core BEH-BR-040, 045, 081, 090, 098, 168).
import { expect } from "@effect/vitest"
import { Context, Effect, Fiber, Layer, Schema, Stream, type Exit } from "effect"
import { ConfigProvider } from "effect"
import { Broker, Contract, ContributionRegistry, Plugin } from "../src/index.js"
import { A, B, containing, errorOf, fork, installed, logged, pass, service, settle, states } from "./support.js"
import { it } from "./watched.js"

const joined = <X, E>(fiber: Fiber.Fiber<Exit.Exit<X, E>>) => Effect.flatten(Fiber.join(fiber))

it.effect("BEH-BR-045: with \"revoke\" a build that hangs is interrupted once the time to drain has passed, whoever asked first", () => Effect.gen(function* () {
  const log: Array<string> = [], hangs = Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.andThen(Effect.addFinalizer(() => Effect.sync(() => { log.push("released") })), Effect.never)))
  const limits = { drain: "1 second", onDrainTimeout: "revoke" } as const
  for (const how of ["remove", "joined", "disable", "replace"] as const) {
    const { host } = yield* installed([])
    yield* host.install(hangs, { onFailure: "report" })
    yield* settle
    if (how === "joined") yield* fork(host.plugin("a").remove())
    yield* settle
    const call = yield* fork(how === "disable" ? host.plugin("a").disable(limits) : how === "replace" ? host.plugin("a").replace(service("a", A, []), { configFrom: "source", ...limits }) : host.plugin("a").remove(limits))
    yield* pass("999 millis")
    expect(call.pollUnsafe()).toBeUndefined()
    yield* pass("1 millis")
    yield* joined(call)
    expect(log.splice(0)).toEqual(["released"])
    yield* host.awaitIdle()
    expect(states(yield* host.snapshot)).toEqual(how === "disable" ? { a: "disabled" } : how === "replace" ? { a: "active" } : {})
  }
}))

it.effect("BEH-BR-098: a field of the source that the plugin does not know is ignored, and told", () => Effect.gen(function* () {
  const config = Schema.Struct({ port: Schema.Number, host: Schema.optionalKey(Schema.String) })
  const told = (source: ConfigProvider.ConfigProvider | (() => Effect.Effect<unknown>)) => Effect.gen(function* () {
    const { layer, lines } = logged()
    yield* Effect.gen(function* () {
      const { host } = yield* installed([], { config: source })
      yield* host.install(Plugin.define({ id: "web", config }, () => Effect.void))
      yield* host.requireActive(["web"])
    }).pipe(Effect.provide(layer))
    return lines.filter((line) => line.includes("which it does not know")).length
  })
  expect(yield* told(() => Effect.succeed({ port: 1, hots: "prod" }))).toBe(1)
  expect(yield* told(ConfigProvider.fromUnknown({ web: { port: 1, hots: "prod" } }))).toBe(1)
  expect(yield* told(() => Effect.succeed({ port: 1, host: "prod" }))).toBe(0)
  expect(yield* told(ConfigProvider.fromUnknown({ web: { port: 1 } }))).toBe(0)
}))

it.effect("BEH-BR-040: who waits for a plugin waits for those that came back after it", () => Effect.gen(function* () {
  const slow = (id: string) => Plugin.fromLayer({ id, requires: [A], provides: [B] }, () => Layer.effect(B, Effect.delay(Effect.succeed(id), "1 second")))
  const { host } = yield* installed([service("a", A, [])])
  yield* host.install(slow("b"), { onFailure: "report" })
  yield* pass("1 second")
  yield* host.plugin("a").restart({ onFailure: "report" })
  const ready = yield* fork(Effect.andThen(host.requireActive(["a"]), host.use(B, Effect.succeed)))
  yield* pass("1 second")
  expect(yield* joined(ready)).toBe("b")
  // One that waits for what nobody brings is not asked for.
  yield* host.install(Plugin.fromLayer({ id: "c", requires: [A, Context.Service<string, string>("test/Nobody")], provides: [] }, () => Layer.empty))
  yield* host.requireActive(["a"])
}))

it.effect("BEH-BR-081: the hint to wait is there whenever waiting is all there is to do", () => Effect.gen(function* () {
  const { host } = yield* installed([])
  yield* host.install(Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.never)), { onFailure: "report" })
  yield* host.install(service("b", B, [A]), { onFailure: "report" })
  expect(yield* errorOf(host.use(B, Effect.succeed))).toMatchObject({ message: containing("is starting: give the call `waitFor`") })
}))

interface Clock { readonly ticks: () => Stream.Stream<number>; readonly now: () => Effect.Effect<number> }
class Ticking extends Context.Service<Ticking, Clock>()("test/Ticking@1") {}
it.effect("BEH-BR-168: a broker of a local contract sends its streams to an implementation too", () => Effect.gen(function* () {
  const contract = Contract.local(Ticking, { version: "1.0.0", members: ["ticks", "now"], streams: ["ticks"] })
  const { registry, service } = yield* Broker.make(ContributionRegistry.pointOf(contract), { unavailable: Effect.die })
  yield* registry.add("one", { ticks: () => Stream.make(1, 2), now: () => Effect.succeed(3) }, { implements: contract })
  expect([yield* Stream.runCollect(service.ticks()), yield* service.now()]).toEqual([[1, 2], 3])
}))
it("BEH-BR-168: what a broker cannot send anywhere does not compile", () => {
  class Sized extends Context.Service<Sized, { readonly size: Effect.Effect<number>; readonly go: () => Effect.Effect<void> }>()("test/Sized@1") {}
  const sized = Contract.local(Sized, { version: "1.0.0", members: ["size", "go"] })
  // @ts-expect-error size is no method that returns an Effect or a Stream
  Broker.make(ContributionRegistry.pointOf(sized), { unavailable: Effect.die })
  // @ts-expect-error it does not say that ticks returns a Stream
  Contract.local(Ticking, { version: "1.0.0", members: ["ticks", "now"] })
})
