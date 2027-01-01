import { describe, expect } from "@effect/vitest"
import { Cause, Context, Deferred, Effect, Exit, Fiber, Layer, Logger, Option, References, Schema, Scope } from "effect"
import { TestClock } from "effect/testing"
import { Annotation, Bridger, CurrentActor, CurrentCorrelation, CurrentTransition, Event, type EventBus, HostEvent, type OrderOptions, Plugin } from "../src/index.js"
import { heldIds, A, B, brief, closable, entry, failureOf, id, installed, logged, pass, recorder, service, settle, states, the, loaded } from "./support.js"
import { it, plants } from "./watched.js"

const Told = Event.emit<number>("test/told")
const Asked = Event.parallel<number, string, string>("test/asked")
const Hasty = Event.parallel<number, string, string>("test/hasty", { failure: "fail-fast", concurrency: 2 })
const Found = Event.ask<number, string | null, string>("test/found")
const Wrapped = Event.waterfall<number, string, string>("test/wrapped")

/** A plugin that does `listen` while it builds. */
const listening = (name: string, listen: (events: EventBus) => Effect.Effect<unknown, unknown, Scope.Scope | Plugin.Runtime>, requires: Plugin.Keys = [], listens: NonNullable<Plugin.Any["listens"]> = []) => Plugin.fromLayer({
  id: name, requires: [Bridger.Events, ...requires], provides: [], listens
}, () => Layer.effectDiscard(Effect.flatMap(Bridger.Events, listen)))
/** What a plugin gets, for tests that dispatch and listen as the application. */
const bus = (options?: Bridger.BridgerOptions, plugins: ReadonlyArray<Plugin.Any> = []) => Effect.gen(function* () {
  const { close, host } = yield* installed(plugins, options)
  return { host, close, events: yield* host.use(Bridger.Events, Effect.succeed) }
})
const defect = (exit: Exit.Exit<unknown, unknown>) => Exit.isFailure(exit) && Cause.hasDies(exit.cause) ? String(failureOf(exit)) : "no defect"

// ---- the service and its keys
it.effect("BEH-BR-137: the bus is a base service that no plugin can provide", () => Effect.gen(function* () {
  const { host } = yield* bus()
  // @ts-expect-error it can do nothing that a bus does
  const mine: EventBus = {}
  expect(Bridger.Events.key).toBe("@bridger/core/Events")
  expect(yield* Effect.flip(host.install(Plugin.fromLayer({ id: "fake", requires: [], provides: [Bridger.Events] }, () => Layer.succeed(Bridger.Events, mine))))).toMatchObject({ _tag: "DuplicateProvider", provider: "base" })
  expect(yield* (yield* bus({ base: Bridger.base({ provides: [Bridger.Events], build: Layer.succeed(Bridger.Events, mine) }) })).host.use(Bridger.Events, Effect.succeed)).not.toBe(mine)
}))

it.effect("BEH-BR-138: an event has one mode, also for whoever goes around the types", () => Effect.gen(function* () {
  const { events } = yield* bus()
  const refused = (effect: Effect.Effect<unknown, unknown, Scope.Scope>) => Effect.map(Effect.exit(Effect.scoped(effect)), defect)
  // @ts-expect-error that mode is for `around`
  expect(yield* refused(events.on(Wrapped, () => Effect.void))).toContain(`event test/wrapped is of mode "waterfall", not for \`on\``)
  // @ts-expect-error that mode is for `on`
  expect(yield* refused(events.around(Told, () => Effect.void))).toContain("event test/told is of mode")
  // @ts-expect-error that mode is for `on`
  expect(yield* refused(events.observe(Told, () => Effect.void))).toContain("event test/told is of mode \"emit\", not for `observe`")
  // @ts-expect-error each is of another mode
  for (const [mode, key, wrong] of [["emit", Asked, events.emit(Asked, 1)], ["parallel", Found, events.parallel(Found, 1)], ["ask", Told, events.ask(Told, 1)], ["waterfall", Told, Effect.void.pipe(events.waterfall(Told, 1))]] as const)
    expect(yield* refused(wrong)).toContain(`event ${key.id} is of mode "${key.mode}", not for \`${mode}\``)
  // Refused uses count for nothing; the first that is accepted fixes the mode.
  yield* events.emit(Told, 1)
  expect(yield* refused(events.ask(Event.ask<void, string>("test/told")))).toContain(`event test/told is of mode "emit", not for \`ask\` with a key of mode "ask"`)
  expect(yield* refused(events.on(Event.check("test/told"), () => Effect.void))).toContain("not for `on` with a key of mode")
  for (const options of [{ priority: Number.NaN }, { maxInFlight: 0 }, { maxInFlight: 1.5 }]) expect(yield* refused(events.on(Told, () => Effect.void, options))).toContain("event test/told:")
  for (const concurrency of [0, 1.5]) expect(() => Event.parallel("x/y", { concurrency })).toThrow("event x/y: concurrency must be a positive integer")
  expect(Object.isFrozen(Told)).toBe(true)
}))

it.effect("BEH-BR-138: a second key of the same id is refused, also when only the payloads differ", () => Effect.gen(function* () {
  const heard: Array<unknown> = [], hear = (x: unknown) => Effect.sync(() => { heard.push(x) })
  const Other = Event.emit<{ readonly total: number }>("test/told"), OtherWrap = Event.waterfall<string, string, string>("test/wrapped")
  const { events, host } = yield* bus({}, [listening("p", (events) => Effect.andThen(events.on(Told, hear), events.around(Wrapped, (_, next) => next)))])
  const refused = (effect: Effect.Effect<unknown, unknown, Scope.Scope>) => Effect.map(Effect.exit(Effect.scoped(effect)), defect)
  const message = (event: string, whose: string) => `Error: event ${event} has two keys, which may differ in their payload: ${whose} listens with another one than this; is a package bundled twice?`
  expect(yield* refused(events.on(Other, hear))).toBe(message("test/told", "plugin p"))
  expect(yield* refused(events.around(OtherWrap, (_, next) => next))).toBe(message("test/wrapped", "plugin p"))
  expect(yield* refused(events.observe(OtherWrap, () => Effect.void))).toBe(message("test/wrapped", "plugin p"))
  expect(yield* refused(Effect.succeed("x").pipe(events.waterfall(OtherWrap, "y")))).toBe(message("test/wrapped", "plugin p"))
  yield* events.emit(Told, 1)
  yield* settle
  expect(heard).toEqual([1])
  // Nobody is left who could misread it: a plugin that is loaded anew brings a key of its own.
  yield* host.plugin("p").disable()
  yield* Effect.scoped(Effect.gen(function* () {
    yield* events.on(Other, hear)
    yield* events.emit(Other, { total: 2 })
    yield* settle
  }))
  yield* events.emit(Told, 4)
  yield* settle
  expect(heard).toEqual([1, { total: 2 }])
}))

it.effect("BEH-BR-138, 141: who listens to an `emit` with another key fails alone, and is reported", () => Effect.gen(function* () {
  const heard: Array<unknown> = [], Copy = Event.emit<{ readonly total: number }>("test/told"), hear = (x: unknown) => Effect.sync(() => { heard.push(x) })
  // Its key came first, and is still not the one that is sent.
  const { events, host } = yield* bus({}, [listening("third", (events) => events.on(Copy, hear))]), seen = yield* recorder(host)
  yield* events.emit(Told, 1)
  yield* settle
  expect(heard).toEqual([])
  expect(seen.filter(({ type }) => type === "listener-failed")).toMatchObject([{ event: "test/told", plugin: id("third"), message: "event test/told has two keys, which may differ in their payload: plugin third listens with another one than this; is a package bundled twice?" }])
  yield* events.emit(Copy, { total: 2 })
  yield* settle
  expect(heard).toEqual([{ total: 2 }])
}))

it.effect("BEH-BR-138: a listener with another key is in nobody's way in a realm that it does not hear", () => Effect.gen(function* () {
  const ofTenant = { realm: ({ tenant }: Tenant) => tenant }, Rule = Event.check<Tenant, string>("test/tenant-rule", ofTenant), Copy = Event.check<Tenant, string>("test/tenant-rule", ofTenant)
  const { events, host } = yield* bus()
  const globex = yield* host.realms.open("globex", { isolate: [] })
  yield* host.realms.open("acme", { isolate: [] })
  yield* globex.install(listening("rules", (events) => events.on(Copy, () => Effect.fail("no")), [], [Copy]))
  yield* host.awaitIdle({ everyRealm: true })
  yield* events.check(Rule, { tenant: "acme" })
  // It is never left out of a decision that it is part of.
  expect(defect(yield* Effect.exit(events.check(Rule, { tenant: "globex" })))).toContain("event test/tenant-rule has two keys")
}))

it.effect("BEH-BR-138: a plugin can be replaced by one that brings its own copy of the key", () => Effect.gen(function* () {
  const heard: Array<string> = [], version = (n: number) => {
    const Own = Event.emit<number>("test/own")
    return listening("p", (events) => Effect.andThen(events.on(Own, (x) => Effect.sync(() => { heard.push(`v${n}: ${x}`) })), events.emit(Own, n)))
  }
  const { host } = yield* bus({}, [version(1)])
  yield* settle
  yield* host.plugin("p").replace(version(2), { configFrom: "source" })
  yield* host.awaitIdle()
  yield* settle
  expect(heard).toEqual(["v1: 1", "v2: 2"])
}))

// ---- who listens, and in which order
it.effect("BEH-BR-139, 119: a listener lives as long as its scope, and inspect shows those of a plugin", () => Effect.gen(function* () {
  const heard: Array<string> = [], hear = (name: string) => (n: number) => Effect.sync(() => { heard.push(`${name}${n}`) })
  const { events, host } = yield* bus({}, [listening("p", (events) => Effect.andThen(events.on(Told, hear("p"), { priority: 2 }), events.observe(Wrapped, () => Effect.void)))])
  yield* Effect.scoped(Effect.gen(function* () {
    yield* events.on(Told, hear("app"))
    yield* events.emit(Told, 1)
    yield* settle
  }))
  yield* events.emit(Told, 2)
  yield* settle
  expect((yield* host.plugin("p").inspect).listeners).toMatchObject([{ event: "test/told", priority: 2, dropped: 0 }, { event: "test/wrapped", priority: 0, dropped: 0 }])
  yield* host.plugin("p").disable()
  expect((yield* host.plugin("p").inspect).listeners).toEqual([])
  yield* events.emit(Told, 3)
  yield* settle
  expect(heard).toEqual(["app1", "p1", "p2"])
  yield* host.plugin("p").enable()
  yield* host.awaitIdle()
  yield* events.emit(Told, 4)
  yield* settle
  expect(heard).toEqual(["app1", "p1", "p2", "p4"])
}))

it.effect("BEH-BR-140: by priority, then by registration, prepended ones first; a dispatch keeps the list it began with", () => Effect.gen(function* () {
  const { events } = yield* bus()
  yield* Effect.scoped(Effect.gen(function* () {
    const add = (name: string, options?: OrderOptions) => events.on(Asked, () => Effect.succeed(name), options)
    yield* add("a")
    yield* add("b")
    yield* add("late", { priority: 1 })
    yield* add("early", { priority: -1 })
    yield* add("c", { prepend: true })
    yield* add("d", { prepend: true })
    expect(yield* events.parallel(Asked, 1)).toEqual(["early", "d", "c", "a", "b", "late"])
    const scope = yield* Effect.scope
    yield* events.on(Found, () => Effect.as(Scope.provide(events.on(Found, () => Effect.succeedSome("new")), scope), Option.none()))
    expect(yield* events.ask(Found, 1)).toEqual(Option.none())
    expect(yield* events.ask(Found, 1)).toEqual(Option.some("new"))
  }))
  expect(yield* events.parallel(Asked, 1)).toEqual([])
}))

it.effect("BEH-BR-140: among equals the application goes first, then plugins by id, whenever each came or restarted", () => Effect.gen(function* () {
  const add = (events: EventBus, name: string, options?: OrderOptions) => events.on(Asked, () => Effect.succeed(name), options)
  const plugin = (name: string): Plugin.Any => listening(name, (events) => Effect.gen(function* () {
    yield* add(events, `${name}1`)
    yield* add(events, `${name}2`)
    yield* add(events, `${name}3`, { prepend: true })
    yield* add(events, `${name}4`, { prepend: true })
  }))
  const parent = Plugin.fromLayer({ id: "b", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
    const { mount } = yield* Plugin.Runtime
    yield* mount(plugin("y"))
    yield* mount(plugin("x"))
  })))
  const { events, host } = yield* bus({}, [plugin("c"), parent, plugin("a")])
  yield* (yield* host.realms.open("acme", { isolate: [] })).install(listening("a", (events) => add(events, "a of acme")))
  yield* add(events, "app")
  yield* host.awaitIdle({ everyRealm: true })
  const order = ["a4", "a3", "x4", "x3", "y4", "y3", "c4", "c3", "app", "a of acme", "a1", "a2", "x1", "x2", "y1", "y2", "c1", "c2"]
  expect(yield* events.parallel(Asked, 1)).toEqual(order)
  for (const name of ["a", "b", "c"]) {
    yield* host.plugin(name).restart()
    yield* host.awaitIdle({ everyRealm: true })
    expect(yield* events.parallel(Asked, 1), `after a restart of ${name}`).toEqual(order)
  }
  yield* host.plugin("a").replace(plugin("a"), { configFrom: "source" })
  yield* host.plugin("c").remove()
  yield* host.install(plugin("c"))
  yield* host.awaitIdle({ everyRealm: true })
  expect(yield* events.parallel(Asked, 1)).toEqual(order)
}))

it.effect("BEH-BR-140, 141: a plugin hears events from its build on; its stop waits for what it is hearing, like for a lease", () => Effect.gen(function* () {
  const log: Array<string> = [], built = yield* Deferred.make<void>(), gate = yield* Deferred.make<void>()
  const { events, host } = yield* bus({}, [service("a", A, [], log)])
  yield* host.install(listening("p", (events) => Effect.gen(function* () {
    yield* Effect.addFinalizer(() => Effect.sync(() => { log.push("p closed") }))
    yield* events.on(Told, (n) => n === 0 ? Effect.sync(() => { log.push("heard while building") }) : Effect.andThen(Deferred.await(gate), Effect.sync(() => { log.push(`heard ${n}`) })))
    yield* events.on(Asked, () => Effect.succeed("p"))
    yield* Deferred.await(built)
  }), [A]), { onFailure: "report" })
  yield* settle
  yield* events.emit(Told, 0)
  yield* Deferred.succeed(built, undefined)
  yield* host.awaitIdle()
  yield* settle
  yield* events.emit(Told, 1)
  // From the moment it is emitted.
  expect((yield* host.plugin("p").inspect).leases).toBe(1)
  yield* settle
  const removing = yield* Effect.forkChild(host.plugin("a").remove())
  yield* settle
  expect(states(yield* host.snapshot)).toMatchObject({ p: "stopping" })
  // It hears nothing new by now.
  yield* events.emit(Told, 2)
  expect(yield* events.parallel(Asked, 1)).toEqual([])
  yield* settle
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(removing)
  expect(log).toEqual(["heard while building", "heard 1", "p closed", "a closed"])
}))

it.effect("BEH-BR-140, 141: past the limit the listener is interrupted, which is nobody's failure", () => Effect.gen(function* () {
  const ends: Array<string> = []
  const { events, host } = yield* bus({}, [listening("p", (events) => events.on(Told, () => Effect.onInterrupt(Effect.never, () => Effect.sync(() => { ends.push("interrupted") }))))])
  const seen = yield* recorder(host)
  yield* events.emit(Told, 1)
  const removing = yield* Effect.forkChild(host.plugin("p").remove({ drain: "5 seconds", onDrainTimeout: "revoke" }))
  yield* settle
  expect(ends).toEqual([])
  yield* TestClock.adjust("5 seconds")
  yield* Fiber.join(removing)
  yield* settle
  expect(ends).toEqual(["interrupted"])
  expect(seen.map(brief)).toEqual(["active>stopping p operator", "lease-revoked p 1", "plugin-removed p"])
}))

it.effect("BEH-BR-140: a listener whose own scope closes is waited for, up to the host's drainTimeout", () => Effect.gen(function* () {
  const { layer, lines } = logged()
  for (const [drainTimeout, wait, end] of [["5 seconds", "2 seconds", "done"], ["5 seconds", "6 seconds", "interrupted"], ["forever", "1 hour", "done"]] as const) {
    const ends: Array<string> = []
    const { events } = yield* bus({ timeouts: { drain: drainTimeout } }), scope = yield* Scope.make()
    yield* Scope.provide(events.on(Told, () => Effect.onExit(Effect.sleep(wait), (exit) => Effect.sync(() => { ends.push(Exit.isSuccess(exit) ? "done" : "interrupted") }))), scope)
    yield* events.emit(Told, 1)
    yield* settle
    const closing = yield* Effect.forkChild(Effect.provide(Scope.close(scope, Exit.void), layer))
    yield* settle
    expect([ends, closing.pollUnsafe()]).toEqual([[], undefined])
    // It is no longer called.
    yield* events.emit(Told, 2)
    yield* TestClock.adjust("1 hour")
    yield* Fiber.join(closing)
    expect(ends).toEqual([end])
  }
  expect(lines).toEqual(["Warn Bridger: a listener of test/told is interrupted: it was removed, and still runs once the host's drain time has passed"])
}))

it.effect("BEH-BR-140: a listener may end itself, and a build that fails does not wait for one", () => Effect.gen(function* () {
  const { events, host } = yield* bus()
  const heard: Array<number> = [], scope = yield* Scope.make()
  yield* Scope.provide(events.on(Found, (n) => Effect.as(Effect.andThen(Effect.sync(() => { heard.push(n) }), Scope.close(scope, Exit.void)), Option.some("once"))), scope)
  expect(yield* events.ask(Found, 1)).toEqual(Option.some("once"))
  expect(yield* events.ask(Found, 2)).toEqual(Option.none())
  expect(heard).toEqual([1])
  const build = yield* Deferred.make<void>()
  for (const [name, end] of [["fails", () => Effect.andThen(Deferred.await(build), Effect.fail("no"))], ["breaks", () => Effect.andThen(Deferred.await(build), Effect.flatMap(Plugin.Runtime, (runtime) => runtime.reportFailure(Cause.fail("no"))))]] as const)
    yield* host.install(listening(name, (events) => Effect.andThen(events.on(Told, () => Effect.never), end())), { onFailure: "report" })
  yield* settle
  yield* events.emit(Told, 1)
  yield* settle
  yield* Deferred.succeed(build, undefined)
  yield* settle
  // Without the clock moving.
  expect(yield* entry(host, "fails")).toMatchObject({ state: "failed", failure: { phase: "build", message: "no" } })
  expect(yield* entry(host, "breaks")).toMatchObject({ state: "failed", failure: { phase: "activation", message: "no" } })
}))

it.effect("BEH-BR-140: a build that fails while its listener is already being interrupted closes nothing under it", () => Effect.gen(function* () {
  const log: Array<string> = [], build = yield* Deferred.make<void>()
  const { events, host } = yield* bus({}, [service("a", A, [], log)])
  yield* host.install(listening("p", (events) => Effect.gen(function* () {
    yield* Effect.addFinalizer(() => Effect.sync(() => { log.push("p closed") }))
    yield* events.on(Told, () => Effect.onInterrupt(Effect.never, () => Effect.andThen(Effect.sleep("1 second"), Effect.sync(() => { log.push("listener ended") }))))
    yield* Deferred.await(build)
    return yield* Effect.fail("no")
  }), [A]), { onFailure: "report" })
  yield* settle
  yield* events.emit(Told, 1)
  yield* settle
  const removing = yield* Effect.forkChild(host.plugin("a").remove({ drain: "5 seconds", onDrainTimeout: "revoke" }))
  yield* settle
  yield* TestClock.adjust("5 seconds")
  yield* Deferred.succeed(build, undefined)
  yield* settle
  expect(log).toEqual([])
  yield* TestClock.adjust("1 second")
  yield* Fiber.join(removing)
  expect(log).toEqual(["listener ended", "p closed", "a closed"])
}))

it.effect("BEH-BR-140, 123: a listener is not called any more once its build has failed, though the plugin still waits for a child", () => Effect.gen(function* () {
  const { events, host } = yield* bus(), until = yield* Deferred.make<void>(), heard: Array<number> = []
  // It promises A and builds nothing: that fails after the build itself, whose scope is still open while the child closes.
  yield* host.install(loaded({ id: "app", requires: [Bridger.Events], provides: [A], build: Layer.effectDiscard(Effect.gen(function* () {
    yield* (yield* Bridger.Events).on(Told, (n) => Effect.sync(() => { heard.push(n) }))
    yield* (yield* (yield* Plugin.Runtime).mount(service("kid", B, [], [], Deferred.await(until)))).requireActive()
  })) }), { onFailure: "report" })
  yield* settle
  expect(states(yield* host.snapshot)).toEqual({ app: "starting", "app/kid": "stopping" })
  yield* events.emit(Told, 1)
  yield* settle
  expect(heard).toEqual([])
  yield* Deferred.succeed(until, undefined)
  yield* settle
  expect(yield* entry(host, "app")).toMatchObject({ state: "failed", failure: { code: "NotProvided" } })
}))

it.effect("BEH-BR-140: a listener is not called any more once its plugin has reported itself broken, though the build goes on", () => Effect.gen(function* () {
  const { events, host } = yield* bus(), until = yield* Deferred.make<void>(), heard: Array<number> = []
  yield* host.install(listening("p", (events) => Effect.gen(function* () {
    yield* events.on(Told, (n) => Effect.sync(() => { heard.push(n) }))
    yield* events.emit(Told, 1)
    yield* (yield* Plugin.Runtime).reportFailure(Cause.fail("no"))
    yield* Deferred.await(until)
  })), { onFailure: "report" })
  yield* settle
  yield* events.emit(Told, 2)
  yield* settle
  expect(heard).toEqual([1])
  yield* Deferred.succeed(until, undefined)
  yield* settle
  expect(yield* entry(host, "p")).toMatchObject({ state: "failed", failure: { message: "no" } })
}))

it.effect("BEH-BR-139, 119: whatever part of a plugin registers a listener, it is the plugin's", () => Effect.gen(function* () {
  const { events, host } = yield* bus(), outside = yield* Scope.make(), again = yield* Deferred.make<void>(), heard: Array<string> = []
  const Later = (name: string) => Event.emit(`later/${name}`)
  let activation = 0, asked: Effect.Effect<void, never, Scope.Scope> = Effect.void
  yield* host.install(Plugin.fromLayer({
    id: "p", requires: [Bridger.Events], provides: []
  }, () => Layer.effectDiscard(Effect.gen(function* () {
      const events = yield* Bridger.Events, scope = yield* Effect.scope, n = ++activation
      yield* events.on(Told, () => Scope.provide(events.on(Later("listener"), () => Effect.void), scope))
      yield* (yield* Plugin.Runtime).background("work", Effect.andThen(Effect.scoped(Effect.andThen(events.on(Later("work"), () => Effect.void), Deferred.await(again))), Effect.never))
      const runtime = yield* Plugin.Runtime
      asked = runtime.background("asked", Effect.andThen(events.on(Later("asked"), () => Effect.void), Effect.never))
      // One that the plugin leaves behind falls silent with it.
      yield* Scope.provide(events.on(Found, () => Effect.sync(() => { heard.push(`run ${n}`); return Option.none() })), outside)
      yield* runtime.checkHealth(Scope.provide(events.on(Later("health"), () => Effect.void), outside), { every: "1 second", timeout: "1 second", failureThreshold: 1 })
    }))))
  yield* host.awaitIdle()
  yield* events.emit(Told, 1)
  yield* Scope.provide(asked, outside)
  yield* settle
  yield* TestClock.adjust("1 second")
  yield* settle
  const listed = Effect.map(host.plugin("p").inspect, ({ listeners }) => listeners.map((x) => x.event).sort())
  expect(yield* listed).toEqual(["later/asked", "later/health", "later/listener", "later/work", "test/found", "test/told"])
  yield* Deferred.succeed(again, undefined)
  yield* settle
  expect(yield* listed).toEqual(["later/asked", "later/health", "later/listener", "test/found", "test/told"])
  yield* events.ask(Found, 1)
  yield* host.plugin("p").restart()
  yield* host.awaitIdle()
  yield* events.ask(Found, 1)
  expect(heard).toEqual(["run 1", "run 2"])
  yield* Scope.close(outside, Exit.void)
}))

it.effect("BEH-BR-140: a listener that the build itself ends is waited for", () => Effect.gen(function* () {
  const { events, host } = yield* bus(), gate = yield* Deferred.make<void>(), ends: Array<string> = []
  yield* host.install(listening("p", (events) => Effect.scoped(Effect.andThen(events.on(Told, () => Effect.onExit(Effect.sleep("1 second"), (exit) => Effect.sync(() => { ends.push(exit._tag) }))), Deferred.await(gate)))), { onFailure: "report" })
  yield* settle
  yield* events.emit(Told, 1)
  yield* Deferred.succeed(gate, undefined)
  yield* settle
  expect(yield* entry(host, "p")).toMatchObject({ state: "starting" })
  yield* TestClock.adjust("1 second")
  yield* host.awaitIdle()
  expect(ends).toEqual(["Success"])
}))

// ---- emit
it.effect("BEH-BR-141: emit starts every listener, waits for none and hears of no failure; the host reports it", () => Effect.gen(function* () {
  const { layer, lines } = logged(), of: Array<unknown> = []
  yield* Effect.gen(function* () {
    const { events, host } = yield* bus({}, [listening("p", (events) => events.on(Told, () => Effect.die(new Error("bad"))))])
    const seen = yield* recorder(host), heard: Array<string> = [], gate = yield* Deferred.make<void>()
    yield* Effect.scoped(Effect.gen(function* () {
      yield* events.on(Told, () => Effect.andThen(Deferred.await(gate), Effect.sync(() => { heard.push("slow") })))
      yield* events.on(Told, () => Effect.interrupt)
      yield* events.on(Told, () => { throw new Error("thrown") })
      // The emitter leaves; the listeners stay.
      yield* Fiber.interrupt(yield* Effect.forkChild(Effect.andThen(events.emit(Told, 1), Effect.never), { startImmediately: true }))
      yield* settle
      expect(heard).toEqual([])
      yield* Deferred.succeed(gate, undefined)
      yield* settle
    }))
    expect(heard).toEqual(["slow"])
    const [p] = (yield* host.plugin("p").inspect).listeners
    const failures = seen.filter((e) => e.type === "listener-failed")
    expect(failures).toMatchObject([{ message: "it was interrupted" }, { message: "thrown" }, { event: "test/told", listenerId: the(p).id, plugin: id("p"), activation: 1, message: "bad" }])
    expect(failures[0]).not.toHaveProperty("plugin")
    expect(yield* Schema.decodeUnknownEffect(Schema.Array(HostEvent))(JSON.parse(JSON.stringify(seen)))).toEqual(seen)
  }).pipe(Effect.provide(Logger.layer([Logger.make(({ fiber, logLevel }) => { if (logLevel === "Warn") of.push(fiber.getRef(References.CurrentLogAnnotations).plugin) })], { mergeWithExisting: true })), Effect.provide(layer))
  expect(of).toEqual([undefined, undefined, "p"])
  expect(lines.filter((line) => line.startsWith("Warn")).map((line) => /^(.* failed: [^,]*)/.exec(line)?.[1])).toEqual(["test/told failed: it was interrupted", "test/told failed: thrown", "test/told, from plugin p, failed: bad"].map((m) => `Warn Bridger: a listener of ${m}`))
}))

it.effect("BEH-BR-141: calls beyond the bound are dropped, and told once when that begins and once when it ends", () => Effect.gen(function* () {
  const { events, host } = yield* bus({ limits: { listenerConcurrency: 3 } }, [listening("p", (events) => events.on(Told, (n) => Effect.sleep(n * 1000), { maxInFlight: 2 }))])
  const seen = yield* recorder(host), others: Array<number> = []
  yield* Effect.scoped(Effect.gen(function* () {
    yield* events.on(Told, (n) => Effect.andThen(Effect.sync(() => { others.push(n) }), Effect.sleep("1 hour")))
    for (const n of [1, 2, 3, 4, 5]) yield* events.emit(Told, n)
    yield* settle
    expect(others).toEqual([1, 2, 3])
    expect((yield* host.plugin("p").inspect).listeners).toMatchObject([{ dropped: 3 }])
    yield* TestClock.adjust("1 second")
    yield* TestClock.adjust("1 second")
    yield* settle
    for (const n of [6, 7, 8]) yield* events.emit(Told, n)
    yield* settle
    const [listener] = (yield* host.plugin("p").inspect).listeners
    expect(listener).toMatchObject({ dropped: 4 })
    expect(seen.flatMap((e) => e.type === "listener-overflow" && e.plugin ? [{ id: e.listenerId, bound: e.bound, dropped: e.dropped, ended: e.ended }] : [])).toEqual(
      [{ dropped: 1 }, { dropped: 3, ended: true }, { dropped: 1 }].map((x) => ({ ended: undefined, ...x, id: the(listener).id, bound: 2 })))
    expect(seen.filter((e) => e.type === "listener-overflow" && !e.plugin)).toMatchObject([{ event: "test/told", bound: 3, dropped: 1 }])
    yield* TestClock.adjust("1 hour")
  }))
}))

it.effect("BEH-BR-141: a serialised listener takes one call at a time, in the order of the emits, and goes on after a failure", () => Effect.gen(function* () {
  const { events } = yield* bus()
  const log: Array<string> = []
  yield* Effect.scoped(Effect.gen(function* () {
    yield* events.on(Told, (n) => Effect.gen(function* () {
      log.push(`${n} begins`)
      yield* Effect.sleep((4 - n) * 1000)
      log.push(`${n} ends`)
      if (n === 1) return yield* Effect.die("bad")
    }), { serialised: true, maxInFlight: 3 })
    for (const n of [1, 2, 3, 4]) yield* events.emit(Told, n)
    for (let i = 0; i < 6; i++) { yield* TestClock.adjust("1 second"); yield* settle }
  }))
  expect(log).toEqual(["1 begins", "1 ends", "2 begins", "2 ends", "3 begins", "3 ends"])
}))

it.effect("BEH-BR-141: the end of the host interrupts what emit started, and tells of no failure", () => Effect.gen(function* () {
  const { layer, lines } = logged()
  const ends: Array<string> = []
  yield* Effect.scoped(Effect.gen(function* () {
    const { close, events } = yield* bus()
    yield* events.on(Told, () => Effect.onInterrupt(Effect.never, () => Effect.sync(() => { ends.push("interrupted") })))
    yield* events.emit(Told, 1)
    yield* settle
    yield* close
    expect(ends).toEqual(["interrupted"])
  })).pipe(Effect.provide(layer))
  expect(lines).toEqual([])
}))

it.effect("BEH-BR-141: a listener that cannot be interrupted does not hold up the end of the host for ever", () => Effect.gen(function* () {
  yield* plants("fibers")
  const { host, close } = yield* closable({ timeouts: { close: "3 seconds" } })
  const events = yield* host.use(Bridger.Events, Effect.succeed), scope = yield* Scope.make()
  yield* Scope.provide(events.on(Told, () => Effect.uninterruptible(Effect.never)), scope)
  yield* events.emit(Told, 1)
  const closing = yield* Effect.forkChild(close)
  yield* settle
  expect(closing.pollUnsafe()).toBeUndefined()
  yield* TestClock.adjust("3 seconds")
  yield* Fiber.join(closing)
}))

// ---- parallel, check and ask
it.effect("BEH-BR-142: parallel gives every result in the order of the listeners, at most so many at once", () => Effect.gen(function* () {
  for (const [key, bound] of [[Asked, 3], [Hasty, 2]] as const) {
    const { events } = yield* bus({ limits: { listenerConcurrency: 3 } })
    yield* Effect.scoped(Effect.gen(function* () {
      let now = 0, most = 0
      for (const n of [5, 1, 3, 2, 4]) yield* events.on(key, (x) => Effect.gen(function* () {
        most = Math.max(most, ++now)
        yield* Effect.sleep(n * 1000)
        now--
        return `${x}-${n}`
      }))
      const asking = yield* Effect.forkChild(events.parallel(key, 7))
      yield* settle
      yield* TestClock.adjust("1 minute")
      expect(yield* Fiber.join(asking)).toEqual(["7-5", "7-1", "7-3", "7-2", "7-4"])
      expect(most).toBe(bound)
    }))
  }
}))

it.effect("BEH-BR-142: a failure lets the others finish, or interrupts them, as the event says", () => Effect.gen(function* () {
  for (const [key, ends, reported] of [[Asked, ["second", "first", "third"], ["second"]], [Hasty, ["second", "first cut"], []]] as const) {
    const { events, host } = yield* bus()
    const seen = yield* recorder(host), log: Array<string> = []
    yield* Effect.scoped(Effect.gen(function* () {
      const add = (name: string, seconds: number, fails: boolean) => events.on(key, () => Effect.onExit(Effect.andThen(Effect.sleep(seconds * 1000), fails ? Effect.fail(name) : Effect.succeed(name)), (exit) =>
        Effect.sync(() => { log.push(Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause) ? `${name} cut` : name) })))
      yield* add("first", 2, true)
      yield* add("second", 1, true)
      yield* add("third", 3, false)
      const asking = yield* Effect.forkChild(Effect.exit(events.parallel(key, 1)))
      yield* settle
      yield* TestClock.adjust("1 minute")
      expect(failureOf(yield* Fiber.join(asking))).toBe(key === Asked ? "first" : "second")
      yield* settle
    }))
    expect(log).toEqual(ends)
    expect(seen.flatMap((e) => e.type === "listener-failed" ? [e.message] : [])).toEqual(reported)
  }
}))

it.effect("BEH-BR-142: a question stops at the first answer or failure; only what says so is an answer", () => Effect.gen(function* () {
  const { events } = yield* bus()
  const answers = [Option.none(), Option.some(null), Option.some("never")], called: Array<number> = []
  yield* Effect.scoped(Effect.gen(function* () {
    for (const [i, answer] of answers.entries()) yield* events.on(Found, (n) => Effect.suspend(() => { called.push(i); return n === i ? Effect.fail("no") : Effect.succeed(answer) }))
    expect(yield* events.ask(Found, 9)).toEqual(Option.some(null))
    expect(called.splice(0)).toEqual([0, 1])
    expect(yield* Effect.flip(events.ask(Found, 0))).toBe("no")
    expect(called).toEqual([0])
  }))
  yield* Effect.scoped(Effect.gen(function* () {
    yield* events.on(Found, () => Effect.die("broken"))
    expect(defect(yield* Effect.exit(events.ask(Found, 9)))).toBe("broken")
  }))
}))

it.effect("BEH-BR-142: a rule runs every listener up to the first that fails", () => Effect.gen(function* () {
  const { events } = yield* bus(), seen: Array<number> = [], Rule = Event.check<number, string>("test/rule")
  const note = (n: number) => Effect.sync(() => { seen.push(n) })
  yield* Effect.scoped(Effect.gen(function* () {
    yield* events.on(Rule, note)
    yield* events.on(Rule, (n) => n > 1 ? Effect.fail("too much") : Effect.void)
    yield* events.check(Rule, 1)
    expect(yield* Effect.flip(events.check(Rule, 2))).toBe("too much")
  }))
  expect(seen).toEqual([1, 2])
}))

it.effect("BEH-BR-142: a rule that returns a value is a defect, and lets nothing pass", () => Effect.gen(function* () {
  // `false` where a refusal was meant. The type hides it, as code that is not typed would.
  const no = (): Effect.Effect<void> => Effect.succeed(false), Rule = Event.check<number, string>("test/rule")
  const { events } = yield* bus({}, [listening("limit", (events) => events.on(Rule, no), [], [Rule])])
  const exit = yield* Effect.exit(events.check(Rule, 1))
  expect(Exit.isFailure(exit) && String(Cause.squash(exit.cause))).toBe("Error: event test/rule: the rule of limit returned a value: a rule refuses by failing, and returns nothing")
}))

/** A call that nothing ends but `gate`. */
const stuckOn = (gate: Deferred.Deferred<void>, log: Array<string> = []) => Effect.uninterruptible(Effect.andThen(Deferred.await(gate), Effect.sync(() => { log.push("call ended") })))
const LIMITS = { drain: "5 seconds", close: "3 seconds" } as const
const INTERRUPTED = "Warn Bridger: a listener of test/told is interrupted: it was removed, and still runs once the host's drain time has passed"
const STUCK = "a listener of test/told was removed, and 1 of its calls still run 3000 ms after they were interrupted"

it.effect("BEH-BR-140: a call that does not end when it is interrupted holds its scope for the host's closeTimeout, and no longer", () => Effect.gen(function* () {
  const { layer, lines } = logged(), gate = yield* Deferred.make<void>()
  const { events } = yield* bus({ timeouts: LIMITS }), scope = yield* Scope.make()
  yield* Scope.provide(events.on(Told, () => stuckOn(gate)), scope)
  yield* events.emit(Told, 1)
  yield* settle
  const closing = yield* Effect.forkChild(Effect.provide(Scope.close(scope, Exit.void), layer))
  yield* pass("5 seconds")
  expect(lines).toEqual([INTERRUPTED])
  yield* pass("2 seconds")
  expect(closing.pollUnsafe()).toBeUndefined()
  yield* pass("1 second")
  expect(closing.pollUnsafe()).toEqual(Exit.void)
  expect(lines).toEqual([INTERRUPTED, `Warn Bridger: ${STUCK}`])
  yield* Deferred.succeed(gate, undefined)
}))

it.effect("BEH-BR-140: a closeTimeout of \"forever\" waits for such a call", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<void>(), { events } = yield* bus({ timeouts: { drain: "5 seconds", close: "forever" } }), scope = yield* Scope.make()
  yield* Scope.provide(events.on(Told, () => stuckOn(gate)), scope)
  yield* events.emit(Told, 1)
  yield* settle
  const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void))
  yield* pass("1 hour")
  expect(closing.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(closing)
}))

it.effect("BEH-BR-140, 085: once its scope has given it up, such a call still holds its plugin, which closes nothing under it", () => Effect.gen(function* () {
  const { layer, lines } = logged(), log: Array<string> = [], gate = yield* Deferred.make<void>(), scope = yield* Scope.make()
  const { events, host } = yield* bus({ timeouts: LIMITS }, [listening("p", (events) => Effect.gen(function* () {
    yield* Effect.addFinalizer(() => Effect.sync(() => { log.push("p closed") }))
    yield* Scope.provide(events.on(Told, () => stuckOn(gate, log)), scope)
  }))])
  yield* events.emit(Told, 1)
  yield* settle
  const closing = yield* Effect.forkChild(Effect.provide(Scope.close(scope, Exit.void), layer))
  yield* pass("8 seconds")
  expect(closing.pollUnsafe()).toEqual(Exit.void)
  expect(lines).toEqual([INTERRUPTED, `Warn Bridger: ${STUCK}: plugin p cannot stop before they end`])
  expect(yield* host.plugin("p").inspect).toMatchObject({ leases: 1, listeners: [] })
  const removing = yield* Effect.forkChild(Effect.exit(host.plugin("p").remove({ drain: "1 second" })))
  yield* pass("1 second")
  expect(failureOf(yield* Fiber.join(removing))).toMatchObject({ _tag: "DrainTimeout", holders: [{ of: { kind: "listener", id: "test/told" }, leases: 1 }] })
  const again = yield* Effect.forkChild(host.plugin("p").remove())
  yield* settle
  expect(log).toEqual([])
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(again)
  expect(log).toEqual(["call ended", "p closed"])
}))

it.effect("BEH-BR-140: the limit counts also for a call that a removal which ran out of time has interrupted before", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<void>(), scope = yield* Scope.make()
  const { events, host } = yield* bus({ timeouts: LIMITS }, [listening("p", (events) => Scope.provide(events.on(Told, () => stuckOn(gate)), scope))])
  yield* events.emit(Told, 1)
  yield* settle
  const removing = yield* Effect.forkChild(Effect.exit(host.plugin("p").remove({ drain: "1 second", onDrainTimeout: "revoke" })))
  yield* pass("1 second")
  yield* pass("3 seconds")
  expect(failureOf(yield* Fiber.join(removing))).toMatchObject({ stop: { state: "parked", because: "still-in-use" } })
  const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void))
  yield* pass("5 seconds")
  yield* pass("3 seconds")
  expect(closing.pollUnsafe()).toEqual(Exit.void)
  yield* Deferred.succeed(gate, undefined)
}))

it.effect("BEH-BR-140, 046: a build that fails keeps its own failure, and a call that is stuck then is what its cleanup leaves behind", () => Effect.gen(function* () {
  const build = yield* Deferred.make<void>(), gate = yield* Deferred.make<void>(), { events, host } = yield* bus({ timeouts: LIMITS })
  yield* host.install(listening("p", (events) => Effect.gen(function* () {
    yield* events.on(Told, () => stuckOn(gate))
    yield* Deferred.await(build)
    return yield* Effect.fail("no")
  })), { onFailure: "report" })
  yield* settle
  yield* events.emit(Told, 1)
  yield* settle
  yield* Deferred.succeed(build, undefined)
  yield* pass("3 seconds")
  expect(yield* entry(host, "p")).toMatchObject({ state: "failed", failure: { phase: "cleanup", message: `no; then its cleanup failed: ${STUCK}` } })
  yield* Deferred.succeed(gate, undefined)
  yield* settle
  // Once the call has ended, the same cleanup has nothing left to fail on.
  yield* host.plugin("p").retryCleanup()
  expect(yield* entry(host, "p")).not.toMatchObject({ failure: { phase: "cleanup" } })
}))

it.effect("BEH-BR-140, 107: a host that closes over such a call releases the rest of its plugin all the same", () => Effect.gen(function* () {
  // The host has reported this cleanup, and waits for it no longer, when that fails.
  yield* plants("defects")
  const log: Array<string> = [], gate = yield* Deferred.make<void>()
  const { close, events } = yield* bus({ timeouts: { ...LIMITS, shutdown: "12 seconds" } }, [listening("p", (events) => Effect.gen(function* () {
    yield* Effect.addFinalizer(() => Effect.sync(() => { log.push("p closed") }))
    yield* events.on(Told, () => stuckOn(gate, log))
  }))])
  yield* events.emit(Told, 1)
  yield* settle
  const closing = yield* Effect.forkChild(close)
  // Half of the time for the call to end, and half of what is left once it is interrupted. Then the scope closes.
  yield* pass("6 seconds")
  yield* pass("3 seconds")
  expect(log).toEqual([])
  yield* pass("3 seconds")
  expect(log).toEqual(["p closed"])
  yield* pass("3 seconds")
  expect(closing.pollUnsafe()).toEqual(Exit.void)
  yield* Deferred.succeed(gate, undefined)
}))

it.effect("BEH-BR-140: a listener that is removed while its plugin drains or is parked gets the time to end, as both can be undone", () => Effect.gen(function* () {
  for (const onDrainTimeout of ["abort", "park"] as const) {
    const ends: Array<string> = [], scope = yield* Scope.make(), limit = onDrainTimeout === "park" ? "1 second" : "4 seconds"
    const { events, host } = yield* bus({ timeouts: LIMITS }, [listening("p", (events) => Scope.provide(events.on(Told, () => Effect.onExit(Effect.sleep("3 seconds"), ({ _tag }) => Effect.sync(() => { ends.push(_tag) }))), scope))])
    yield* events.emit(Told, 1)
    yield* settle
    const removing = yield* Effect.forkChild(Effect.exit(host.plugin("p").remove({ drain: limit, onDrainTimeout })))
    yield* pass("1 second")
    const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void))
    yield* settle
    expect([ends, closing.pollUnsafe()]).toEqual([[], undefined])
    yield* pass("2 seconds")
    yield* Fiber.join(closing)
    expect(ends).toEqual(["Success"])
    yield* Fiber.join(removing)
  }
}))

it.effect("BEH-BR-142: a listener that has to go during a dispatch is missed, not skipped", () => Effect.gen(function* () {
  const missed = (name: string) => `Error: a listener of test/${name} was removed during the dispatch`
  const { events, host } = yield* bus({}, ["busy", "next"].map((name) => listening(name, (events) => Effect.all([
    events.on(Asked, () => name === "busy" ? Effect.never : Effect.succeed(name)), events.on(Found, () => name === "busy" ? Effect.as(Effect.sleep("1 second"), Option.none()) : Effect.succeedSome(name)), events.around(Wrapped, (_, next) => name === "busy" ? Effect.never : next)
  ]))))
  // Before its turn.
  const asking = yield* Effect.forkChild(Effect.exit(events.ask(Found, 1)))
  yield* settle
  yield* host.plugin("next").disable()
  yield* TestClock.adjust("1 second")
  expect(defect(yield* Fiber.join(asking))).toBe(missed("found"))
  // Also when only its own scope closes, whoever registered it.
  for (const register of [(on: Effect.Effect<void>) => on, (on: Effect.Effect<void>) => Effect.andThen(host.install(listening("scoped", () => on)), host.awaitIdle())]) {
    const scope = yield* Scope.make()
    yield* register(Scope.provide(events.on(Found, () => Effect.succeedSome("scoped"), { priority: 1 }), scope))
    const other = yield* Effect.forkChild(Effect.exit(events.ask(Found, 1)))
    yield* settle
    yield* Scope.close(scope, Exit.void)
    yield* TestClock.adjust("1 second")
    expect(defect(yield* Fiber.join(other))).toBe(missed("found"))
  }
  yield* host.plugin("next").enable()
  yield* host.awaitIdle()
  const seen = yield* recorder(host)
  // While it runs.
  const parallel = yield* Effect.forkChild(Effect.exit(events.parallel(Asked, 1))), waterfall = yield* Effect.forkChild(Effect.exit(Effect.succeed("end").pipe(events.waterfall(Wrapped, 1))))
  yield* settle
  const removing = yield* Effect.forkChild(host.plugin("busy").remove({ drain: "1 second", onDrainTimeout: "revoke" }))
  yield* settle
  yield* TestClock.adjust("1 second")
  yield* Fiber.join(removing)
  expect(defect(yield* Fiber.join(parallel))).toBe(missed("asked"))
  expect(defect(yield* Fiber.join(waterfall))).toBe(missed("wrapped"))
  expect(seen.filter((e) => e.type === "listener-failed")).toEqual([])
}))

it.effect("BEH-BR-142: whoever interrupts a dispatch that waits has its listeners interrupted first", () => Effect.gen(function* () {
  const { events } = yield* bus()
  const ends: Array<string> = []
  yield* Effect.scoped(Effect.gen(function* () {
    yield* events.on(Asked, () => Effect.onInterrupt(Effect.never, () => Effect.andThen(Effect.yieldNow, Effect.sync(() => { ends.push("listener") }))))
    const asking = yield* Effect.forkChild(events.parallel(Asked, 1))
    yield* settle
    yield* Fiber.interrupt(asking)
    ends.push("dispatch")
  }))
  expect(ends).toEqual(["listener", "dispatch"])
}))

// ---- waterfall
it.effect("BEH-BR-143: waterfall runs its listeners around the end, the first outermost", () => Effect.gen(function* () {
  const { events } = yield* bus(), log: Array<string> = []
  const end = Effect.sync(() => { log.push("end"); return "end" }), run = end.pipe(events.waterfall(Wrapped, 1))
  expect(yield* run).toBe("end")
  yield* Effect.scoped(Effect.gen(function* () {
    yield* events.around(Wrapped, (n, next) => Effect.map(next, (x) => `${n}(${x})`))
    yield* events.around(Wrapped, (_, next) => Effect.map(next, (x) => `b(${x})`))
    expect(yield* run).toBe("1(b(end))")
    // Without `next`, one answers in place of the rest.
    log.length = 0
    yield* events.around(Wrapped, () => Effect.succeed("decided"), { priority: -2 })
    expect([yield* run, log]).toEqual(["decided", []])
    yield* events.around(Wrapped, () => Effect.fail("no"), { priority: -3 })
    expect([yield* Effect.flip(run), log]).toEqual(["no", []])
  }))
}))

it.effect("BEH-BR-143: next runs once, whatever the listener does with a second", () => Effect.gen(function* () {
  yield* plants("defects")
  const { events } = yield* bus()
  let ends = 0
  const run = Effect.sync(() => { ends++; return "end" }).pipe(events.waterfall(Wrapped, 1)), twice = "Error: a listener of test/wrapped ran `next` twice"
  for (const second of [
    (next: Effect.Effect<string, string>) => Effect.andThen(next, next), (next: Effect.Effect<string, string>) => Effect.map(Effect.all([next, next], { concurrency: 2 }), () => "both"),
    (next: Effect.Effect<string, string>) => Effect.andThen(next, Effect.catchCause(next, () => Effect.succeed("hidden")))
  ]) yield* Effect.scoped(Effect.gen(function* () {
    ends = 0
    yield* events.around(Wrapped, (_, next) => second(next))
    expect([defect(yield* Effect.exit(run)), ends]).toEqual([twice, 1])
  }))
  // One that keeps it for later.
  yield* Effect.scoped(Effect.gen(function* () {
    ends = 0
    let kept: Effect.Effect<string, string> = Effect.succeed("")
    yield* events.around(Wrapped, (_, next) => Effect.sync(() => { kept = next; return "early" }))
    expect(yield* run).toBe("early")
    expect([defect(yield* Effect.exit(kept)), ends]).toEqual([twice, 0])
  }))
}))

it.effect("BEH-BR-143: one that observes is told how the dispatch ended, and can change nothing of it", () => Effect.gen(function* () {
  const { events, host } = yield* bus(), seen = yield* recorder(host), told: Array<unknown> = []
  yield* Effect.scoped(Effect.gen(function* () {
    // First in the order, and still it hears what the dispatcher gets and not what the end gave.
    yield* events.observe(Wrapped, (n, exit) => Effect.sync(() => { told.push([n, Exit.isSuccess(exit) ? exit.value : failureOf(exit)]) }), { priority: -1 })
    yield* events.observe(Wrapped, () => Effect.fail("log is full"))
    yield* events.observe(Wrapped, () => { throw new Error("thrown") })
    yield* events.around(Wrapped, (n, next) => n > 1 ? Effect.fail("over limit") : Effect.map(next, (x) => `(${x})`))
    const run = (n: number) => Effect.succeed("end").pipe(events.waterfall(Wrapped, n))
    expect(yield* run(1)).toBe("(end)")
    expect(yield* Effect.flip(run(2))).toBe("over limit")
    yield* settle
    expect(told).toEqual([[1, "(end)"], [2, "over limit"]])
  }))
  expect(seen.flatMap((e) => e.type === "listener-failed" ? [e.message] : [])).toEqual(["log is full", "thrown", "log is full", "thrown"])
}))

it.effect("BEH-BR-143: an interrupted dispatch is an outcome too, and one that observes does not hold it up, nor the end of its plugin for ever", () => Effect.gen(function* () {
  const told: Array<boolean> = [], ends: Array<string> = []
  const { events, host } = yield* bus({}, [listening("p", (events) => events.observe(Wrapped, (_, exit) =>
    Effect.onInterrupt(Effect.andThen(Effect.sync(() => { told.push(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)) }), Effect.never), () => Effect.sync(() => { ends.push("interrupted") }))))])
  expect(yield* Effect.succeed("end").pipe(events.waterfall(Wrapped, 1))).toBe("end")
  const asking = yield* Effect.forkChild(Effect.never.pipe(events.waterfall(Wrapped, 1)))
  yield* settle
  expect(told).toEqual([false])
  yield* Fiber.interrupt(asking)
  yield* settle
  expect([told, ends]).toEqual([[false, true], []])
  const removing = yield* Effect.forkChild(host.plugin("p").remove({ drain: "5 seconds", onDrainTimeout: "revoke" }))
  yield* settle
  yield* TestClock.adjust("5 seconds")
  yield* Fiber.join(removing)
  expect(ends).toEqual(["interrupted", "interrupted"])
}))

it.effect("BEH-BR-141, 143: what observes is bounded, and in order when it asks for that, as under emit", () => Effect.gen(function* () {
  const { events, host } = yield* bus(), seen = yield* recorder(host), told: Array<string> = []
  yield* Effect.scoped(Effect.gen(function* () {
    yield* events.observe(Wrapped, (n) => Effect.andThen(Effect.sleep((3 - n) * 1000), Effect.sync(() => { told.push(`${n}`) })), { serialised: true, maxInFlight: 2 })
    for (const n of [1, 2, 3]) yield* Effect.succeed("end").pipe(events.waterfall(Wrapped, n))
    for (let i = 0; i < 4; i++) { yield* TestClock.adjust("1 second"); yield* settle }
  }))
  expect(told).toEqual(["1", "2"])
  expect(seen.filter((e) => e.type === "listener-overflow")).toMatchObject([{ dropped: 1 }, { dropped: 1, ended: true }])
}))

// ---- realms
const ofTenant = { realm: ({ tenant }: { readonly tenant: string }) => tenant }
interface Tenant { readonly tenant: string }
it.effect("BEH-BR-140: an event that says which realm it concerns is heard there, by the default realm and by the application", () => Effect.gen(function* () {
  const Emitted = Event.emit<Tenant>("realm/emitted", ofTenant), Every = Event.parallel<Tenant, string>("realm/every", ofTenant), First = Event.ask<Tenant, string>("realm/first", ofTenant)
  const Around = Event.waterfall<Tenant, string>("realm/around", ofTenant), Shared = Event.parallel<Tenant, string>("realm/shared")
  const heard: Array<string> = [], ear = (realm: string) => listening("ear", (events) => Effect.all([
    events.on(Emitted, ({ tenant }) => Effect.sync(() => { heard.push(`${realm} emit ${tenant}`) })), events.on(Every, () => Effect.succeed(realm)), events.on(Shared, () => Effect.succeed(realm)),
    // Those of the default realm and of the application pass the question on.
    events.on(First, () => Effect.succeed(realm === "default" ? Option.none() : Option.some(realm))),
    events.around(Around, (_, next) => Effect.map(next, (x) => `${realm}(${x})`)), events.observe(Around, ({ tenant }) => Effect.sync(() => { heard.push(`${realm} observe ${tenant}`) }))
  ]))
  const { events, host } = yield* bus()
  for (const realm of ["acme", "globex"]) yield* (yield* host.realms.open(realm, { isolate: [] })).install(ear(realm))
  yield* host.install(ear("default"))
  yield* host.awaitIdle({ everyRealm: true })
  yield* Effect.scoped(Effect.gen(function* () {
    yield* events.on(Every, () => Effect.succeed("application"))
    for (const [tenant, others] of [["acme", ["acme"]], ["globex", ["globex"]], ["default", []]] as const) {
      expect(yield* events.parallel(Every, { tenant })).toEqual(["application", ...[...others, "default"].sort()])
      expect(yield* events.ask(First, { tenant })).toEqual(Option.fromUndefinedOr(others[0]))
      expect(yield* Effect.succeed("end").pipe(events.waterfall(Around, { tenant }))).toBe([...others, "default"].sort().reduceRight((x, realm) => `${realm}(${x})`, "end"))
      yield* events.emit(Emitted, { tenant })
      yield* settle
      expect(heard.splice(0).sort()).toEqual([...others, "default"].flatMap((realm) => [`${realm} emit ${tenant}`, `${realm} observe ${tenant}`]).sort())
    }
    // One that does not say it is for every realm.
    expect(yield* events.parallel(Shared, { tenant: "acme" })).toEqual(["acme", "default", "globex"])
  }))
}))

it.effect("BEH-BR-140: whoever dispatches, from wherever, the payload alone decides the realm", () => Effect.gen(function* () {
  const Ruled = Event.parallel<Tenant, void, string>("realm/ruled", ofTenant), { events, host } = yield* bus(), asked: Array<string> = []
  const ask = (from: string, by: EventBus, tenant: string) => Effect.map(Effect.exit(by.parallel(Ruled, { tenant })), (exit) => { asked.push(`${from} for ${tenant}: ${Exit.isSuccess(exit) ? "passed" : String(failureOf(exit))}`) })
  const acme = yield* host.realms.open("acme", { isolate: [] }), globex = yield* host.realms.open("globex", { isolate: [] })
  yield* acme.install(listening("rule", (events) => events.on(Ruled, () => Effect.fail("refused"))))
  yield* host.awaitIdle({ everyRealm: true })
  const all = (from: string, by: EventBus) => Effect.andThen(ask(from, by, "acme"), ask(from, by, "globex"))
  yield* all("application", events)
  yield* globex.use(Bridger.Events, (events) => all("globex.use", events))
  yield* globex.install(listening("work", (events) => Effect.gen(function* () {
    yield* events.on(Told, () => all("listener in globex", events))
    yield* (yield* Plugin.Runtime).background("work", Effect.andThen(all("background in globex", events), Effect.never))
  })))
  yield* host.awaitIdle({ everyRealm: true })
  yield* events.emit(Told, 1)
  yield* settle
  expect(asked.sort()).toEqual(["application", "background in globex", "globex.use", "listener in globex"].flatMap((from) => [`${from} for acme: refused`, `${from} for globex: passed`]))
}))

it.effect("BEH-BR-138, 140: a realm that does not exist, or a second key that says nothing of realms, is refused and not taken for no listener", () => Effect.gen(function* () {
  const { events, host } = yield* bus(), Ruled = Event.check<Tenant>("realm/ruled", ofTenant)
  expect(defect(yield* Effect.exit(events.check(Ruled, { tenant: "acmee" })))).toBe(`Error: event realm/ruled concerns realm "acmee", which is not defined`)
  yield* host.realms.open("acmee", { isolate: [] })
  yield* events.check(Ruled, { tenant: "acmee" })
  expect(defect(yield* Effect.exit(events.check(Event.check<Tenant>("realm/ruled"), { tenant: "acmee" })))).toBe("Error: event realm/ruled has two keys, and only one says which realm it concerns")
}))

// ---- the context of a listener
class Mine extends Context.Service<Mine, string>()("test/Mine") {}
const Label = Annotation.key("test/label", { schema: Schema.String, monotonic: false, flows: ["events"], combine: (_, next) => next })
const Hidden = Annotation.key("test/hidden", { schema: Schema.String, monotonic: false, flows: ["audit"], combine: (_, next) => next })

it.effect("BEH-BR-144: a listener runs for the dispatcher, not as the dispatcher", () => Effect.gen(function* () {
  const seen: Record<string, unknown> = {}, look = (mode: string) => Effect.gen(function* () {
    const labels = yield* Annotation.current
    seen[mode] = {
      actor: (yield* CurrentActor).id, correlation: Option.getOrUndefined(yield* CurrentCorrelation.get), labels: labels.keys, held: yield* heldIds, transition: Option.isSome(yield* CurrentTransition),
      mine: Option.isSome(yield* Effect.serviceOption(Mine)), log: (yield* References.CurrentLogAnnotations).dispatcher, span: Option.isSome(yield* Effect.option(Effect.currentSpan))
    }
    return mode
  })
  const { events, host } = yield* bus({}, [service("a", A, []), listening("p", (events) => Effect.all([
    events.on(Told, () => look("emit")), events.on(Asked, () => look("parallel")), events.on(Found, () => Effect.asSome(look("ask"))), events.around(Wrapped, (_, next) => Effect.andThen(look("waterfall"), next)), events.observe(Wrapped, () => look("observe"))
  ]))])
  const final: Array<unknown> = []
  const dispatch = Effect.gen(function* () {
    yield* events.emit(Told, 1)
    yield* events.parallel(Asked, 1)
    yield* events.ask(Found, 1)
    yield* Effect.gen(function* () { final.push((yield* CurrentActor).id, Option.isSome(yield* Effect.serviceOption(Mine)), (yield* heldIds).includes("p")); return "" }).pipe(events.waterfall(Wrapped, 1))
    yield* settle
  }).pipe(Annotation.add(Label, "x"), Annotation.add(Hidden, "y"), CurrentCorrelation.with("c-1"), Effect.provideService(CurrentActor, { kind: "user", id: "ada" }), Effect.provideService(Mine, "m"), Effect.annotateLogs({ dispatcher: "yes" }), Effect.withSpan("dispatch"))
  yield* host.use(A, () => dispatch)
  const expected = { actor: "bridger:unattributed", correlation: "c-1", labels: ["test/label"], held: ["a", "p"], transition: false, mine: false, log: "yes", span: true }
  // Nobody waits for it, so it knows the span by its ids alone.
  const beside = { ...expected, span: false }
  expect(seen).toEqual({ emit: beside, parallel: expected, ask: expected, waterfall: expected, observe: beside })
  // The end is the dispatcher's own code.
  expect(final).toEqual(["ada", true, true])
  // During a build, whoever is waited for is part of it.
  yield* host.install(listening("q", () => Effect.provideService(dispatch, CurrentTransition, Option.some(id("q")))))
  yield* host.awaitIdle()
  expect(seen).toMatchObject({ emit: { transition: false }, parallel: { transition: true }, ask: { transition: true }, waterfall: { transition: true }, observe: { transition: false } })
}))

it.effect("BEH-BR-144, 088: a listener cannot wait for its own plugin to stop, nor for one its dispatcher holds", () => Effect.gen(function* () {
  const refused: Array<unknown> = []
  const { events, host } = yield* bus({}, [service("a", A, []), service("b", B, [])])
  yield* host.install(listening("p", (events) => events.on(Found, () => Effect.gen(function* () {
    for (const name of ["a", "p"]) refused.push((yield* Effect.flip(host.plugin(name).remove()))._tag)
    yield* host.plugin("b").remove()
    return Option.none()
  }).pipe(Effect.orDie))))
  yield* host.awaitIdle()
  yield* host.use(A, () => events.ask(Found, 1))
  expect(refused).toEqual(["WouldDeadlock", "WouldDeadlock"])
}))

it.effect("BEH-BR-144: events that set each other off end at the cap, with the chain in the message", () => Effect.gen(function* () {
  const { events, host } = yield* bus({ limits: { emitDepthCap: 3 } })
  const seen = yield* recorder(host)
  let told = 0
  yield* Effect.scoped(Effect.gen(function* () {
    yield* events.on(Found, (n) => Effect.as(events.parallel(Asked, n), Option.none()))
    yield* events.on(Asked, (n) => Effect.as(events.ask(Found, n), ""))
    expect(defect(yield* Effect.exit(events.ask(Found, 1)))).toBe("Error: events nest deeper than emitDepthCap, 3: test/found -> test/asked -> test/found -> test/asked")
    yield* events.on(Told, (n) => Effect.suspend(() => { told++; return events.emit(Told, n) }))
    yield* events.emit(Told, 1)
    yield* settle
  }))
  expect(told).toBe(3)
  const other = yield* bus()
  yield* Effect.scoped(Effect.gen(function* () {
    told = 0
    yield* other.events.on(Told, (n) => Effect.suspend(() => { told++; return other.events.emit(Told, n) }))
    yield* other.events.emit(Told, 1)
    yield* settle
  }))
  expect(told).toBe(16)
  // The one that went too far is told, and none of those around it.
  expect(seen).toMatchObject([{ type: "listener-failed", event: "test/found", message: "events nest deeper than emitDepthCap, 3: test/found -> test/asked -> test/found -> test/asked" }, { type: "listener-failed", message: "events nest deeper than emitDepthCap, 3: test/told -> test/told -> test/told -> test/told" }])
}))

it.effect("BEH-BR-008: the bounds of the bus must be positive integers", () => Effect.gen(function* () {
  for (const options of [{ limits: { listenerConcurrency: 0 } }, { limits: { listenerConcurrency: 1.5 } }, { limits: { emitDepthCap: 0 } }]) expect(defect(yield* Effect.exit(closable(options)))).toContain("must be a positive integer")
}))

describe("BEH-BR-142: a rule with requiredFrom", () => {
  const Rule = Event.check<{ readonly realm: string }, string>("test/guarded", { requiredFrom: ["limits", "period"], realm: ({ realm }) => realm })
  const ruling = (name: string, seen: Array<string> = []) => listening(name, (events) => events.on(Rule, ({ realm }) => realm === "no" ? Effect.fail("closed") : Effect.sync(() => { seen.push(name) })), [], [Rule])
  const main = { realm: "default" }

  it.effect("asks nobody while one of them is not there, and says why", () => Effect.gen(function* () {
    const seen: Array<string> = [], { events, host } = yield* bus({}, [ruling("period", seen)])
    const missing = yield* Effect.flip(events.check(Rule, main))
    expect(missing).toMatchObject({ _tag: "RuleMissing", event: "test/guarded", plugins: [{ ...id("limits"), state: "uninstalled" }] })
    expect(String(missing)).toContain("event test/guarded lacks a rule that has to be heard: plugin limits is not installed")
    const why = Effect.map(Effect.flip(events.check(Rule, main)), (error) => typeof error === "string" ? error : error.message.split("heard: ")[1])
    yield* host.install(ruling("limits", seen))
    yield* host.awaitIdle()
    yield* events.check(Rule, main)
    expect(seen).toEqual(["limits", "period"])
    yield* host.plugin("limits").disable()
    expect(yield* why).toBe("plugin limits is disabled")
    yield* host.plugin("limits").remove()
    yield* host.install(listening("limits", () => Effect.void, [A]))
    expect(yield* why).toBe("plugin limits waits for test/A, which nobody provides")
    yield* host.install(service("a", A, []))
    yield* host.awaitIdle()
    expect(yield* why).toBe("plugin limits does not listen")
    yield* host.plugin("period").remove()
    expect(yield* why).toBe("plugin limits does not listen; plugin period is not installed")
    expect(seen).toEqual(["limits", "period"])
  }))
  it.effect("counts the plugins that hear the realm of the dispatch", () => Effect.gen(function* () {
    const { events, host } = yield* bus({}, [ruling("period")]), acme = yield* host.realms.open("acme", { isolate: [] })
    yield* host.realms.open("globex", { isolate: [] })
    yield* acme.install(ruling("limits"))
    yield* host.awaitIdle({ everyRealm: true })
    yield* events.check(Rule, { realm: "acme" })
    expect(yield* Effect.flip(events.check(Rule, { realm: "globex" }))).toMatchObject({ plugins: [{ id: "limits", realm: "globex", state: "uninstalled" }] })
    expect(yield* Effect.flip(events.check(Rule, main))).toMatchObject({ plugins: [{ ...id("limits"), state: "uninstalled" }] })
  }))
  it.effect("starts one of them that is dormant, and asks it", () => Effect.gen(function* () {
    const { build, ...rest } = ruling("limits"), limits = Plugin.lazy({
      manifest: { manifestVersion: 1, id: "limits", version: "1.0.0", provides: [], requires: [{ serviceId: Bridger.Events.key }], listens: [Rule.id], activation: [{ _tag: "OnEvent", eventId: Rule.id }] },
      load: Effect.succeed({ ...rest, build, meta: { version: "1.0.0" } })
    })
    const { events, host } = yield* bus({}, [ruling("period")])
    yield* host.install(limits)
    yield* events.check(Rule, main)
    expect(states(yield* host.snapshot)).toMatchObject({ limits: "active" })
  }))
  it.effect("is one key: it names a plugin, and another key of its id does not drop that", () => Effect.gen(function* () {
    const { events } = yield* bus()
    // @ts-expect-error it has to name one
    expect(() => Event.check("x/y", { requiredFrom: [] })).toThrow("event x/y: requiredFrom must name a plugin")
    yield* Effect.exit(events.check(Rule, main))
    expect(defect(yield* Effect.exit(events.check(Event.check<{ readonly realm: string }>(Rule.id, { realm: ({ realm }) => realm }), main)))).toContain("only one says whose rules it requires")
  }))
})
