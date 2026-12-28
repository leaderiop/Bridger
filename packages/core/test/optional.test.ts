// Using a service when it is there, without requiring it (references/core behaviour 15).
import { expect } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber, HashSet, Layer, Logger, Option, References, Schema, Scope } from "effect"
import { Actor, Bridger, CurrentActor, CurrentTransition, Event, HeldPlugins, Plugin, PluginInspection, ServiceUnavailable } from "../src/index.js"
import { A, B, brief, C, D, entry, failureOf, holding, id, installed, logged, recorder, service, settle, states, pass } from "./support.js"
import { it, plants } from "./watched.js"

type Run = (runtime: Plugin.RuntimeShape) => Effect.Effect<unknown, never, Scope.Scope>
/** Provides D; `run` gets the runtime inside the build. */
const feature = (run: Run, optional: Plugin.Keys = [A], more: Partial<Plugin.PluginDefinition<readonly [], readonly [typeof D], never>> = {}): Plugin.Any => Plugin.define({
  id: "ui", requires: [], provides: [D], optional, ...more, build: Layer.effect(D, Effect.flatMap(Plugin.Runtime, (runtime) => Effect.as(run(runtime), "ui")))
})
/** An active plugin's runtime, for calls from outside. */
const running = (optional?: Plugin.Keys, before: ReadonlyArray<Plugin.Any> = [], options?: Bridger.BridgerOptions) => Effect.gen(function* () {
  let runtime!: Plugin.RuntimeShape
  const { host } = yield* installed([...before, feature((x) => Effect.sync(() => { runtime = x }), optional)], options)
  return { host, runtime }
})
/** Lights up, and says so; dims when it is interrupted, reading the service once more. */
const lit = (log: Array<string>, dimming: Effect.Effect<void> = Effect.void) => (name: string) => Effect.gen(function* () {
  log.push(`lit ${name}`)
  yield* Effect.addFinalizer(() => Effect.andThen(dimming, Effect.sync(() => { log.push(`dim ${name}`) })))
})

it.effect("BEH-BR-129: an optional service holds nothing back, is never missing, makes no cycle, and may leave", () => Effect.gen(function* () {
  const one = Plugin.define({ id: "one", requires: [], provides: [A], optional: [B], build: Layer.succeed(A, "one") })
  const two = Plugin.define({ id: "two", requires: [], provides: [B], optional: [A], build: Layer.succeed(B, "two") })
  const { host } = yield* installed([one])
  expect((yield* host.snapshot).plugins).toEqual([expect.objectContaining({ id: "one", state: "active" })])
  yield* host.install(two)
  yield* host.awaitIdle()
  const seen = yield* recorder(host)
  yield* host.remove("one")
  yield* settle
  expect(seen.map(brief)).toEqual(["active>stopping one operator", "plugin-removed one"])
  expect(states(yield* host.snapshot)).toEqual({ two: "active" })
  expect(yield* Effect.flip(host.install({ ...feature(() => Effect.void), requires: [A] }))).toMatchObject({ _tag: "InvalidDefinition" })
}))

it.effect("BEH-BR-130: optional says whether the service is there now, and nothing else", () => Effect.gen(function* () {
  const { host, runtime } = yield* running()
  expect(yield* runtime.optional(A)).toEqual(Option.none())
  yield* host.install(service("a", A, []))
  yield* host.awaitIdle()
  expect(yield* runtime.optional(A)).toEqual(Option.some(undefined))
  yield* holding(host, A, yield* Deferred.make<void>())
  yield* settle
  yield* Effect.forkChild(Effect.exit(host.remove("a")))
  yield* settle
  // It is still open, but on its way out.
  expect(yield* runtime.optional(A)).toEqual(Option.none())
}))

it.effect("BEH-BR-130, 132: a key the definition does not list as optional counts as never there, and the log says so", () => {
  const { layer, lines } = logged()
  return Effect.gen(function* () {
    const log: Array<string> = []
    let runtime!: Plugin.RuntimeShape
    const { host } = yield* installed([service("a", A, []), service("b", B, []), Plugin.define({ id: "ui", requires: [B], provides: [], optional: [A], build: Layer.effectDiscard(Effect.gen(function* () {
      runtime = yield* Plugin.Runtime
      yield* runtime.whenAvailable({ A, B }, () => Effect.sync(() => { log.push("ran") }))
    })) })])
    expect(yield* runtime.optional(B)).toEqual(Option.none())
    expect(yield* runtime.useOptional(B, () => Effect.sync(() => { log.push("ran") }))).toEqual(Option.none())
    yield* settle
    expect(log).toEqual([])
    expect(yield* host.inspect("ui")).toMatchObject({ state: "active", optional: ["test/A"], whenAvailable: [{ name: "whenAvailable#1", keys: ["test/A", "test/B"], running: false }] })
    expect(yield* host.inspect("a")).toMatchObject({ leases: 0 })
    expect(lines).toEqual([B, B, B].map(({ key }) => `Warn Bridger: plugin ui asks for ${key}, which its definition does not list in \`optional\`: it counts as not there`))
  }).pipe(Effect.provide(layer))
})

it.effect("BEH-BR-131: useOptional is none without the service, and otherwise a lease like any other", () => Effect.gen(function* () {
  const { host, runtime } = yield* running(undefined, [], { drainTimeout: "5 seconds" })
  const log: Array<string> = []
  expect(yield* runtime.useOptional(A, () => Effect.die("ran"))).toEqual(Option.none())
  yield* host.install(service("a", A, [], log))
  yield* host.awaitIdle()
  expect(yield* runtime.useOptional(A, (a) => Effect.map(HeldPlugins, (held) => [a, HashSet.has(held, id("a"))]))).toEqual(Option.some(["a", true]))
  expect(yield* Effect.flip(runtime.useOptional(A, () => Effect.fail("no")))).toBe("no")
  // Another service that `run` misses is its own failure, not the absence of this one.
  expect(yield* Effect.flip(runtime.useOptional(A, () => host.use(C, Effect.succeed)))).toMatchObject({ _tag: "ServiceUnavailable", serviceId: "test/C" })
  expect(yield* Effect.flip(runtime.useOptional(A, () => Effect.fail(new ServiceUnavailable({ serviceId: "test/A" }))))).toMatchObject({ _tag: "ServiceUnavailable" })
  expect(yield* runtime.useOptional(A, () => Effect.flip(host.remove("a")))).toMatchObject({ value: { _tag: "WouldDeadlock" } })
  const late = yield* Effect.forkChild(Effect.flip(runtime.useOptional(A, () => Effect.never, { timeout: "1 second" })))
  yield* settle
  yield* pass("1 second")
  expect(yield* Fiber.join(late)).toMatchObject({ _tag: "LeaseTimeout" })
  const using = yield* Effect.forkChild(Effect.exit(runtime.useOptional(A, () => Effect.never)))
  yield* settle
  const removing = yield* Effect.forkChild(host.remove("a", { force: true }))
  yield* pass("4999 millis")
  expect([log, states(yield* host.snapshot)]).toEqual([[], { ui: "active", a: "stopping" }])
  yield* pass("1 millis")
  yield* Fiber.join(removing)
  expect(failureOf(yield* Fiber.join(using))).toMatchObject({ _tag: "LeaseRevoked", serviceId: "test/A" })
  expect(states(yield* host.snapshot)).toEqual({ ui: "active" })
}))

it.effect("BEH-BR-132, 133, 135: a run starts when all its services are there, ends before one closes, and starts again; the plugin does not move", () => Effect.gen(function* () {
  const log: Array<string> = []
  const { host } = yield* installed([feature(({ whenAvailable }) => whenAvailable({ A, B }, ({ A: a, B: b }) => lit(log)(`${a}+${b}`), { name: "search" }), [A, B])])
  const shown = Effect.map(host.inspect("ui"), ({ state, whenAvailable }) => [state, ...whenAvailable])
  const seen = yield* recorder(host)
  yield* host.install(service("a", A, [], log))
  yield* host.awaitIdle()
  yield* settle
  expect([log, yield* shown]).toEqual([[], ["active", { name: "search", keys: ["test/A", "test/B"], running: false }]])
  yield* host.install(service("b", B, [], log))
  yield* host.awaitIdle()
  yield* settle
  // It has returned; what it acquired stays, and so does its lease.
  expect([log, yield* shown]).toEqual([["lit a+b"], ["active", { name: "search", keys: ["test/A", "test/B"], running: true }]])
  expect(yield* host.inspect("a")).toMatchObject({ leases: 1 })
  const inspected = yield* host.inspect("ui")
  expect(yield* Schema.decodeUnknownEffect(PluginInspection)(JSON.parse(JSON.stringify(inspected)))).toEqual(inspected)
  yield* host.remove("a")
  expect(log).toEqual(["lit a+b", "dim a+b", "a closed"])
  expect(yield* host.inspect("b")).toMatchObject({ leases: 0 })
  yield* host.install(service("a", A, [], log))
  yield* host.awaitIdle()
  yield* settle
  expect(log.slice(3)).toEqual(["lit a+b"])
  yield* host.restart("b")
  yield* settle
  expect(log.slice(4)).toEqual(["dim a+b", "b closed", "lit a+b"])
  expect(seen.map(brief).filter((e) => e.includes(" ui"))).toEqual([])
  yield* host.remove("ui")
  expect(log.slice(7)).toEqual(["dim a+b"])
  expect(yield* host.inspect("a")).toMatchObject({ state: "active", leases: 0 })
}))

it.effect("BEH-BR-133: what a run releases counts against the provider's limit; a stop that is aborted lets it start again", () => Effect.gen(function* () {
  const log: Array<string> = [], gate = yield* Deferred.make<void>()
  const { host } = yield* installed([service("a", A, [], log), feature(({ whenAvailable }) => whenAvailable({ A }, (x) => lit(log, Deferred.await(gate))(x.A)))], { drainTimeout: "5 seconds" })
  yield* settle
  const removing = yield* Effect.forkChild(Effect.flip(host.remove("a")))
  yield* settle
  expect((yield* host.inspect("ui")).whenAvailable).toMatchObject([{ running: true }])
  yield* pass("5 seconds")
  expect(yield* Fiber.join(removing)).toMatchObject({ _tag: "DrainTimeout", ...id("a"), leases: 1 })
  yield* host.abort("a")
  yield* settle
  expect(log).toEqual(["lit a"])
  yield* Deferred.succeed(gate, undefined)
  yield* settle
  expect(log).toEqual(["lit a", "dim a", "lit a"])
  yield* host.remove("a")
  expect(log.slice(3)).toEqual(["dim a", "a closed"])
  expect(states(yield* host.snapshot)).toEqual({ ui: "active" })
}))

it.effect("BEH-BR-133: a provider may be exchanged under a run, which then uses the new one", () => Effect.gen(function* () {
  const log: Array<string> = []
  const { host } = yield* installed([service("a", A, [], log), feature(({ whenAvailable }) => whenAvailable({ A }, (x) => lit(log)(x.A)))])
  yield* settle
  yield* host.replace({ ...service("a2", A, [], log), id: "a" })
  yield* host.awaitIdle()
  yield* settle
  expect(log.filter((line) => /lit|dim/.test(line))).toEqual(["lit a", "dim a", "lit a2"])
}))

it.effect("BEH-BR-134: a run that fails is the plugin's failure, unless it says otherwise", () => {
  const { layer, lines } = logged()
  return Effect.gen(function* () {
    let runs = 0
    const failing = (onFailure?: "fail-plugin" | "restart" | "ignore") => feature(({ whenAvailable }) => whenAvailable({ A }, () => Effect.suspend(() => Effect.fail(`no ${++runs}`)), onFailure && { onFailure }))
    const { host } = yield* installed([failing()])
    expect(states(yield* host.snapshot)).toEqual({ ui: "active" })
    yield* host.install(service("a", A, []))
    yield* host.awaitIdle()
    yield* settle
    yield* host.awaitIdle()
    expect(yield* entry(host, "ui")).toMatchObject({ state: "failed", failure: { phase: "runtime", message: "whenAvailable whenAvailable#1: no 1" } })

    runs = 0
    yield* host.replace(failing("ignore"))
    yield* settle
    yield* pass("1 hour")
    expect([runs, states(yield* host.snapshot)]).toEqual([1, { a: "active", ui: "active" }])
    expect(yield* host.inspect("a")).toMatchObject({ leases: 0 })
    expect(yield* host.inspect("ui")).toMatchObject({ whenAvailable: [{ running: false }] })
    expect(lines.at(-1)).toMatch(/^Error Bridger: plugin ui: whenAvailable whenAvailable#1 failed: no 1/)
    yield* host.restart("a")
    yield* settle
    expect(runs).toBe(2)

    runs = 0
    yield* host.replace(failing("restart"))
    yield* settle
    for (const [seconds, total] of [[1, 2], [2, 3], [4, 4], [8, 5]] as const) {
      yield* pass(`${seconds * 1000 - 1} millis`)
      expect(runs).toBe(total - 1)
      yield* pass("1 millis")
      expect(runs).toBe(total)
    }
    yield* pass("16 seconds")
    yield* host.awaitIdle()
    expect([runs, yield* entry(host, "ui")]).toMatchObject([6, { state: "failed", failure: { message: "whenAvailable whenAvailable#1, after 5 restarts: no 6" } }])
  }).pipe(Effect.provide(layer))
})

it.effect("BEH-BR-134: being ended by the host is no failure, but losing another lease is", () => {
  const { layer, lines } = logged()
  return Effect.gen(function* () {
    const gate = yield* Deferred.make<void>()
    let runs = 0
    let inside!: Bridger.Host
    const stuck = feature(({ whenAvailable }) => whenAvailable({ A }, () => Effect.suspend(() => { runs++; return Effect.uninterruptible(Deferred.await(gate)) })))
    const { host } = yield* installed([service("a", A, []), service("b", B, []), stuck], { drainTimeout: "1 second" })
    yield* settle
    const removing = yield* Effect.forkChild(host.restart("a", { force: true }))
    yield* pass("1 second")
    yield* Deferred.succeed(gate, undefined)
    yield* Fiber.join(removing)
    yield* settle
    expect([runs, states(yield* host.snapshot)]).toEqual([2, { a: "active", b: "active", ui: "active" }])

    inside = host
    yield* host.replace(feature(({ whenAvailable }) => whenAvailable({ A }, () => Effect.orDie(Effect.andThen(inside.lease({ B }), Effect.never)))))
    yield* settle
    const other = yield* Effect.forkChild(host.remove("b", { force: true }))
    yield* pass("1 second")
    yield* Fiber.join(other)
    yield* host.awaitIdle()
    expect(yield* entry(host, "ui")).toMatchObject({ state: "failed", failure: { message: "whenAvailable whenAvailable#1: it was interrupted" } })
    expect(lines.filter((l) => l.startsWith("Error")).length).toBe(1)
  }).pipe(Effect.provide(layer))
})

it.effect("BEH-BR-132, 134: a finalizer of a run that fails is told: as a leak when the plugin stops, else in the log", () => {
  const { layer, lines } = logged()
  return Effect.gen(function* () {
    yield* plants("defects")
    const { host } = yield* installed([service("a", A, []), feature(({ whenAvailable }) => whenAvailable({ A }, () => Effect.addFinalizer(() => Effect.die("stuck")), { name: "x" }))])
    yield* settle
    yield* host.restart("a")
    yield* settle
    expect(lines).toEqual([expect.stringMatching(/^Error Bridger: plugin ui: whenAvailable x: a finalizer failed: stuck/)])
    // What the log has told is no leak of a later stop.
    yield* host.remove("a")
    yield* host.restart("ui")
    yield* host.install(service("a", A, []))
    yield* host.awaitIdle()
    yield* settle
    expect(lines.length).toBe(2)
    expect(yield* entry(host, "ui")).toMatchObject({ state: "active" })
    expect(yield* Effect.flip(host.disable("ui"))).toMatchObject({ _tag: "CleanupError", id: "ui", message: expect.stringContaining("whenAvailable x: stuck") })
  }).pipe(Effect.provide(layer))
})

it.effect("BEH-BR-132: a registration ends with the scope it was made in, and with a build that fails", () => Effect.gen(function* () {
  const log: Array<string> = [], scope = yield* Scope.make()
  const { host, runtime } = yield* running(undefined, [service("a", A, [], log)])
  yield* Scope.provide(runtime.whenAvailable({ A }, (x) => lit(log)(x.A)), scope)
  yield* settle
  yield* Scope.close(scope, Exit.void)
  expect([log, (yield* host.inspect("ui")).whenAvailable]).toEqual([["lit a", "dim a"], []])
  log.length = 0
  yield* host.replace(feature(({ whenAvailable }) => Effect.andThen(Effect.andThen(whenAvailable({ A }, (x) => lit(log)(x.A)), settle), Effect.die("broken")))).pipe(Effect.exit)
  yield* host.awaitIdle()
  expect(log).toEqual(["lit a", "dim a"])
  expect(yield* host.inspect("a")).toMatchObject({ leases: 0 })
}))

it.effect("BEH-BR-136: a run holds its providers and is part of nothing else", () => Effect.gen(function* () {
  const told: Array<unknown> = [], Told = Event.make<[]>()("ui/told", { mode: "emit" })
  const { host } = yield* installed([service("a", A, []), Plugin.define({ id: "ui", requires: [Bridger.Host, Bridger.Events], provides: [], optional: [A], build: Layer.effectDiscard(Effect.gen(function* () {
    const inside = yield* Bridger.Host, events = yield* Bridger.Events, { whenAvailable } = yield* Plugin.Runtime
    yield* whenAvailable({ A }, () => Effect.gen(function* () {
      told.push(yield* Effect.flip(inside.remove("a")), Option.isNone(yield* CurrentTransition), HashSet.size(yield* HeldPlugins), yield* CurrentActor)
      yield* events.on(Told, () => Effect.sync(() => { told.push("heard") }))
      yield* Effect.logWarning("from the run")
    }))
  })) }) ])
  yield* settle
  expect(told).toMatchObject([{ _tag: "WouldDeadlock", id: "a" }, true, 1, Actor.unattributed])
  // What it listens to is the plugin's, for as long as the run lasts.
  expect((yield* host.inspect("ui")).listeners).toMatchObject([{ event: "ui/told" }])
  yield* host.remove("a")
  expect((yield* host.inspect("ui")).listeners).toEqual([])
}))

it.effect("BEH-BR-132, 136: one that a caller's request registers is not the caller's, and one of several", () => Effect.gen(function* () {
  const { host, runtime } = yield* running(undefined, [service("a", A, [])]), actors: Array<unknown> = []
  const register = runtime.whenAvailable({ A }, () => Effect.map(CurrentActor, (actor) => { actors.push(actor) }))
  yield* Effect.provideService(Effect.andThen(register, register), CurrentActor, { kind: "user", id: "ada" })
  yield* settle
  expect(actors).toEqual([Actor.unattributed, Actor.unattributed])
  expect((yield* host.inspect("ui")).whenAvailable.map(({ name }) => name)).toEqual(["whenAvailable#1", "whenAvailable#2"])
}))

it.effect("BEH-BR-132: a registration that waits does nothing meanwhile, and a service of the host is always there", () => Effect.gen(function* () {
  let asked = 0
  // Counts every look at what it waits for, however the host takes it.
  const keys = { A: new Proxy(A, { get: (target, name) => { asked++; return Reflect.get(target, name) as unknown } }) }, log: Array<string> = []
  let runtime!: Plugin.RuntimeShape
  const { close, host } = yield* installed([feature((x) => Effect.andThen((runtime = x).whenAvailable(keys, () => Effect.void),
    runtime.whenAvailable({ C }, (x) => lit(log)(x.C))), [A, C])], { base: Layer.succeed(C, "base") })
  yield* settle
  const before = asked
  for (let i = 0; i < 10; i++) yield* settle
  expect(before).toBeGreaterThan(0)
  expect(asked).toBe(before)
  expect((yield* host.inspect("ui")).whenAvailable).toMatchObject([{ running: false }, { running: true }])
  const gate = yield* Deferred.make<void>()
  yield* holding(host, D, gate)
  yield* settle
  const closing = yield* Effect.forkChild(close)
  yield* settle
  expect(yield* runtime.optional(C)).toEqual(Option.none())
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(closing)
  expect(log).toEqual(["lit base", "dim base"])
}))

it.effect("BEH-BR-136: a run logs as its plugin", () => {
  const seen: Array<unknown> = []
  return Effect.gen(function* () {
    const { host } = yield* installed([service("a", A, []), feature(({ whenAvailable }) => whenAvailable({ A }, () => Effect.logWarning("from the run")))])
    yield* settle
    expect([seen, (yield* host.inspect("a")).leases]).toEqual([[expect.objectContaining({ plugin: "ui", realm: "default" })], 1])
  }).pipe(Effect.provide(Logger.layer([Logger.make(({ fiber, message }) => { if (String(message) === "from the run") seen.push(fiber.getRef(References.CurrentLogAnnotations)) })])))
})
