// Who is waited for before somebody asks, as it comes and goes during the wait (references/core BEH-BR-140, 141, 142, 168, 245), against a host.
import { describe, expect } from "@effect/vitest"
import { Cause, Context, Deferred, Effect, Fiber, Layer } from "effect"
import { Bridger, ContributionRegistry, Event, Manifest, Plugin } from "../src/index.js"
import { installed, pass, recorder, settle, states } from "./support.js"
import { it } from "./watched.js"

const May = Event.check<number, string>("test/may"), Sum = Event.parallel<number, string>("test/sum"), Loud = Event.emit<number>("test/loud")
/** Answers both, once `ready` lets each of its builds go on. */
const answering = (name: string, ready: () => Effect.Effect<void> = () => Effect.void): Plugin.Any => Plugin.define({ id: name, requires: [Bridger.Events], listens: [May, Sum], meta: { version: "1.0.0" } }, () => Effect.gen(function* () {
  yield* ready()
  const events = yield* Bridger.Events
  yield* events.on(May, () => Effect.void)
  yield* events.on(Sum, () => Effect.succeed(name))
}))
const lazily = (code: Plugin.Any, options: Partial<Plugin.LazyOptions> = {}) => Plugin.lazy({ manifest: Manifest.of(code, { activation: [{ _tag: "OnEvent", eventId: May.id }, { _tag: "OnEvent", eventId: Sum.id }] }), load: Effect.succeed(code), ...options })
const ways = { check: (host: Bridger.Host) => host.use(Bridger.Events, (events) => Effect.as(events.check(May, 1), ["a", "b"])), parallel: (host: Bridger.Host) => host.use(Bridger.Events, (events) => events.parallel(Sum, 1)) }

describe("BEH-BR-141, 142: a dispatch waits for all who listen and are on their way when it takes the list", () => {
  /** `a` restarts, and a dispatch waits for it. */
  const waiting = (way: keyof typeof ways, b: Plugin.Installable, isAsleep = false) => Effect.gen(function* () {
    const go = yield* Deferred.make<void>(), { host } = yield* installed([answering("a")])
    let builds = 0
    yield* host.plugin("a").replace(answering("a", () => ++builds === 1 ? Effect.void : Deferred.await(go)), { configFrom: "source" })
    yield* host.install(b)
    if (!isAsleep) yield* ways[way](host)
    yield* Effect.forkChild(host.plugin("a").restart())
    yield* settle
    const asking = yield* Effect.forkChild(Effect.exit(ways[way](host)))
    yield* settle
    expect([asking.pollUnsafe(), states(yield* host.snapshot)]).toMatchObject([undefined, { a: "starting" }])
    return { asking, go, host }
  })
  it.effect.each(["check", "parallel"] as const)("also one that restarts only after the wait has begun: %s", (way) => Effect.gen(function* () {
    const until = yield* Deferred.make<void>()
    let builds = 0
    const { asking, go, host } = yield* waiting(way, answering("b", () => ++builds === 1 ? Effect.void : Deferred.await(until)))
    yield* Effect.forkChild(host.plugin("b").restart())
    yield* settle
    yield* Deferred.succeed(go, undefined)
    yield* settle
    expect(asking.pollUnsafe()).toBeUndefined()
    yield* Deferred.succeed(until, undefined)
    expect(yield* Effect.flatten(Fiber.join(asking))).toEqual(["a", "b"])
  }))
  it.effect.each([["check", false], ["parallel", false], ["check", true], ["parallel", true]] as const)("also one that falls asleep during it: %s, asleep at first: %s", ([way, isAsleep]) => Effect.gen(function* () {
    const { asking, go, host } = yield* waiting(way, lazily(answering("b"), { idle: "10 seconds" }), isAsleep)
    // It was woken for the dispatch, or for the one before.
    expect(states(yield* host.snapshot)).toMatchObject({ b: "active" })
    yield* pass("10 seconds")
    yield* pass("10 seconds")
    expect(states(yield* host.snapshot)).toMatchObject({ a: "starting", b: "dormant" })
    yield* Deferred.succeed(go, undefined)
    expect(yield* Effect.flatten(Fiber.join(asking))).toEqual(["a", "b"])
  }))
})

it.effect("BEH-BR-168, 248: `open` starts a plugin by the contribution that it asks for", () => Effect.gen(function* () {
  class Menu extends Context.Service<Menu, ContributionRegistry.Registry<string>>()("test/Menu") {}
  const menu = yield* ContributionRegistry.make<string>({ name: "test/menu" }), { host } = yield* installed([], { base: Bridger.base({ provides: [Menu], build: Layer.succeed(Menu, menu) }) })
  const code = Plugin.define({ id: "items", requires: [Menu], meta: { version: "1.0.0" } }, () => Effect.gen(function* () { const all = yield* Menu; yield* all.add("one", "1"); yield* all.add("two", "2") }))
  yield* host.install(Plugin.lazy({ manifest: Manifest.of(code, { contributions: [{ registry: "test/menu", id: "one" }, { registry: "test/menu", id: "two" }] }), load: Effect.succeed(code) }))
  const seen = yield* recorder(host)
  expect(yield* host.use(Menu, () => ContributionRegistry.open(menu, "two", Effect.succeed))).toBe("2")
  yield* settle
  expect(seen.flatMap((e) => e.type === "plugin-triggered" ? [e.trigger] : [])).toEqual([{ _tag: "OnContribution", registry: "test/menu", id: "two" }])
}))
it.effect("BEH-BR-140, 162: of a plugin that reports itself broken while it builds no listener is called, and what it has added stays until the build ends", () => Effect.gen(function* () {
  const until = yield* Deferred.make<void>(), menu = yield* ContributionRegistry.make<string>({ name: "test/menu" }), { host } = yield* installed([]), heard: Array<number> = []
  yield* host.install(Plugin.fromLayer({ id: "p", requires: [Bridger.Events], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
    yield* menu.add("one", "1")
    yield* (yield* Bridger.Events).on(Loud, (n) => Effect.sync(() => { heard.push(n) }))
    yield* (yield* Plugin.Runtime).reportFailure(Cause.fail("no"))
    yield* Deferred.await(until)
  }))), { onFailure: "report" })
  yield* settle
  yield* host.use(Bridger.Events, (events) => events.emit(Loud, 1))
  yield* settle
  expect([(yield* menu.view).entries.map((e) => e.id), heard]).toEqual([["one"], []])
  yield* Deferred.succeed(until, undefined)
  yield* settle
  expect((yield* menu.view).entries).toEqual([])
}))
