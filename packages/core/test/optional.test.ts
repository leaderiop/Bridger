// Using a service when it is there, without requiring it (references/core behaviour 15).
import { expect } from "@effect/vitest"
import { Context, Deferred, Effect, Exit, Fiber, Layer, Logger, Option, References, Schema, Scope } from "effect"
import { NextConfig, Actor, Bridger, CurrentActor, CurrentTransition, Event, Plugin, PluginInspection, ServiceUnavailable } from "../src/index.js"
import { heldIds, A, B, brief, C, D, entry, failureOf, holding, id, installed, logged, recorder, service, settle, states, pass, containing, matching, including, based, loaded, listed } from "./support.js"
import { it, plants } from "./watched.js"

/** What a build has: the runtime, and the ways to its optional services. */
type Given = Plugin.RuntimeShape & { readonly a: Plugin.OptionalService<string>; readonly b: Plugin.OptionalService<string>; readonly c: Plugin.OptionalService<string> }
type Run = (given: Given) => Effect.Effect<unknown, never, Scope.Scope | Plugin.Optional<A> | Plugin.Optional<B> | Plugin.Optional<C>>
/** Provides D, and may use A, B and C. */
const feature = (run: Run): Plugin.Any => Plugin.fromLayer({
  id: "ui", requires: [], provides: [D], optional: [A, B, C]
}, () => Layer.effect(D, Effect.gen(function* () {
    yield* run({ ...yield* Plugin.Runtime, a: yield* Plugin.Optional(A), b: yield* Plugin.Optional(B), c: yield* Plugin.Optional(C) })
    return "ui"
  })))
/** What an active plugin has, for calls from outside. */
const running = (before: ReadonlyArray<Plugin.Any> = [], options?: Bridger.BridgerOptions) => Effect.gen(function* () {
  let given!: Given
  const { host } = yield* installed([...before, feature((x) => Effect.sync(() => { given = x }))], options)
  return { host, ...given }
})
/** Lights up, and says so; dims when it is interrupted, reading the service once more. */
const lit = (log: Array<string>, dimming: Effect.Effect<void> = Effect.void) => (name: string) => Effect.gen(function* () {
  log.push(`lit ${name}`)
  yield* Effect.addFinalizer(() => Effect.andThen(dimming, Effect.sync(() => { log.push(`dim ${name}`) })))
})

it.effect("BEH-BR-129: an optional service holds nothing back, is never missing, makes no cycle, and may leave", () => Effect.gen(function* () {
  const one = Plugin.fromLayer({ id: "one", requires: [], provides: [A], optional: [B] }, () => Layer.succeed(A, "one"))
  const two = Plugin.fromLayer({ id: "two", requires: [], provides: [B], optional: [A] }, () => Layer.succeed(B, "two"))
  const { host } = yield* installed([one])
  expect((yield* host.snapshot).plugins).toEqual([including({ id: "one", state: "active" })])
  yield* host.install(two)
  yield* host.awaitIdle()
  const seen = yield* recorder(host)
  yield* host.plugin("one").remove()
  yield* settle
  expect(seen.map(brief)).toEqual(["active>stopping one operator", "plugin-removed one"])
  expect(states(yield* host.snapshot)).toEqual({ two: "active" })
  expect(yield* Effect.flip(host.install({ ...feature(() => Effect.void), requires: [A] }))).toMatchObject({ _tag: "InvalidDefinition" })
}))

it.effect("BEH-BR-130: isThere says whether the service is there now, and nothing else", () => Effect.gen(function* () {
  const { a, host } = yield* running()
  expect(yield* a.isThere).toBe(false)
  yield* host.install(service("a", A, []))
  yield* host.awaitIdle()
  expect(yield* a.isThere).toBe(true)
  yield* holding(host, A, yield* Deferred.make<void>())
  yield* settle
  yield* Effect.forkChild(Effect.exit(host.plugin("a").remove()))
  yield* settle
  // It is still open, but on its way out.
  expect(yield* a.isThere).toBe(false)
}))

it.effect("BEH-BR-130: a build that gets past the compiler to a service it does not list fails, and is told why", () => Effect.gen(function* () {
  const { host } = yield* installed([service("b", B, []), { ...feature(() => Effect.void), optional: [A, C] }])
  expect(yield* entry(host, "ui")).toMatchObject({ state: "failed", failure: { code: "UndeclaredAccess", message: "plugin ui uses test/B, which its definition does not list in `optional`" } })
}))

it.effect("BEH-BR-036, 130: a build that looks for an optional service in its context fails, there or not, wherever it looks", () => Effect.gen(function* () {
  class Other extends Context.Service<Other, string>()("test/Other") {}
  const { host } = yield* installed([]), look = Effect.serviceOption(A), other = Layer.succeed(Other, "x")
  const places: Record<string, Plugin.Any["build"]> = {
    "layer": Layer.effectDiscard(look),
    "dependency": Layer.effectDiscard(Other).pipe(Layer.provide(Layer.effect(Other, Effect.as(look, "x")))),
    "Layer.provide": Layer.effectDiscard(Effect.andThen(Other, look)).pipe(Layer.provide(other)),
    "Effect.provide": Layer.effectDiscard(Effect.andThen(Other, look).pipe(Effect.provide(other))),
    "span": Layer.effectDiscard(Effect.andThen(Other, look).pipe(Effect.provide(other), Effect.withSpan("s"), Effect.annotateLogs("k", "v"))),
    "scope": Layer.effectDiscard(Effect.scoped(look)),
    "fork": Layer.effectDiscard(Effect.flatMap(Effect.forkChild(look), Fiber.join)),
    // Effect copies the map of a context that is read often.
    "many reads": Layer.effectDiscard(Effect.andThen(Effect.replicateEffect(Plugin.Runtime, 200), look)),
    "lookup": Layer.effectDiscard(A)
  }
  const failure = { code: "UndeclaredAccess", phase: "build" }
  for (const [place, build] of Object.entries(places)) for (const there of [false, true]) {
    if (there) yield* host.install(service("a", A, []))
    yield* host.awaitIdle()
    yield* host.install(loaded({ id: "ui", optional: [A], build }))
    yield* host.awaitIdle()
    expect(yield* entry(host, "ui"), place).toMatchObject({ state: "failed", failure: { ...failure, message: "plugin ui looks for test/A in its context, where an optional service never is: use `yield* Plugin.Optional(key)`" } })
    yield* host.plugin("ui").remove()
    if (there) yield* host.plugin("a").remove()
  }
  // Its own copy is there for it.
  yield* host.install(Plugin.fromLayer({ id: "ui", requires: [], optional: [A], provides: [] }, () => Layer.effectDiscard(Effect.provideService(look, A, "mine"))))
  yield* host.awaitIdle()
  expect(yield* entry(host, "ui")).toMatchObject({ state: "active" })
}))

it.effect("BEH-BR-036: what a plugin requires goes before what its caller has under the same id", () => Effect.gen(function* () {
  class Kept extends Context.Service<Kept, string>()("effect/References/Kept") {}
  const { host } = yield* installed([service("kept", Kept, [])]), seen: Array<string> = []
  yield* Effect.provideService(host.install(Plugin.fromLayer({ id: "ui", requires: [Kept], provides: [] }, () => Layer.effectDiscard(Effect.map(Kept, (kept) => { seen.push(kept) })))), Kept, "from the caller")
  yield* host.awaitIdle()
  expect(seen).toHaveLength(1)
  expect(seen).not.toContain("from the caller")
}))

it.effect("BEH-BR-036: a build that looks for a service of the host which it does not list goes on without, and a warning says so", () => Effect.gen(function* () {
  const { layer, lines } = logged(), nobody = Context.Service<string>("test/Nobody"), found: Array<unknown> = []
  yield* Effect.gen(function* () {
    const { host } = yield* installed([service("a", A, [])])
    yield* host.install(service("b", B, []), { disabled: true })
    const look = Effect.forEach([A, A, B, C, nobody].map((key) => Effect.serviceOption<unknown, string>(key)), Effect.map((x) => { found.push(x._tag) }))
    yield* host.install(Plugin.fromLayer({ id: "ui", requires: [], provides: [C] }, () => Layer.effect(C, Effect.as(look, "c"))))
    yield* host.awaitIdle()
    expect(yield* entry(host, "ui")).toMatchObject({ state: "active" })
  }).pipe(Effect.provide(layer))
  expect(found).toEqual(["None", "None", "None", "None", "None"])
  expect(lines).toEqual(["Warn Bridger: plugin ui looked for test/A, test/B and was told that there is none, as its definition does not list it: list it in `requires`, or in `optional` and use `Plugin.Optional`"])
}))

it.effect("BEH-BR-132: whenAvailable takes only what the definition lists as optional", () => Effect.gen(function* () {
  const { host } = yield* running([service("a", A, [])])
  let ran = false
  class Other extends Context.Service<Other, string>()("test/Other") {}
  yield* host.plugin("ui").replace(feature(({ whenAvailable }) => listed(Other, whenAvailable({ other: Other }, () => Effect.sync(() => { ran = true })))), { config: NextConfig.source, onFailure: "report" })
  yield* host.awaitIdle()
  expect(yield* entry(host, "ui")).toMatchObject({ state: "failed", failure: { code: "BuildFailed", message: "plugin ui: whenAvailable was given test/Other, which optional does not list" } })
  expect(ran).toBe(false)
}))

it.effect("BEH-BR-131: use of an optional service is none without the service, and otherwise a lease like any other", () => Effect.gen(function* () {
  const { a, host } = yield* running([], { timeouts: { drain: "5 seconds" } })
  const log: Array<string> = []
  expect(yield* a.use(() => Effect.die("ran"))).toEqual(Option.none())
  yield* host.install(service("a", A, [], log))
  yield* host.awaitIdle()
  expect(yield* a.use((a) => Effect.map(heldIds, (held) => [a, held.includes("a")]))).toEqual(Option.some(["a", true]))
  expect(yield* Effect.flip(a.use(() => Effect.fail("no")))).toBe("no")
  // Another service that `run` misses is its own failure, not the absence of this one.
  expect(yield* Effect.flip(a.use(() => host.use(C, Effect.succeed)))).toMatchObject({ _tag: "ServiceUnavailable", serviceId: "test/C" })
  expect(yield* Effect.flip(a.use(() => Effect.fail(new ServiceUnavailable({ serviceId: "test/A" }))))).toMatchObject({ _tag: "ServiceUnavailable" })
  expect(yield* a.use(() => Effect.flip(host.plugin("a").remove()))).toMatchObject({ value: { _tag: "WouldDeadlock" } })
  const late = yield* Effect.forkChild(Effect.flip(a.use(() => Effect.never, { timeout: "1 second" })))
  yield* settle
  yield* pass("1 second")
  expect(yield* Fiber.join(late)).toMatchObject({ _tag: "LeaseTimeout" })
  const using = yield* Effect.forkChild(Effect.exit(a.use(() => Effect.never)))
  yield* settle
  const removing = yield* Effect.forkChild(host.plugin("a").remove({ onDrainTimeout: "revoke" }))
  yield* pass("4999 millis")
  expect([log, states(yield* host.snapshot)]).toEqual([[], { ui: "active", a: "stopping" }])
  yield* pass("1 millis")
  yield* Fiber.join(removing)
  expect(failureOf(yield* Fiber.join(using))).toMatchObject({ _tag: "LeaseRevoked", of: { kind: "service", id: "test/A" } })
  expect(states(yield* host.snapshot)).toEqual({ ui: "active" })
}))

it.effect("BEH-BR-132, 133, 135: a run starts when all its services are there, ends before one closes, and starts again; the plugin does not move", () => Effect.gen(function* () {
  const log: Array<string> = []
  const { host } = yield* installed([feature(({ whenAvailable }) => whenAvailable({ a: A, b: B }, ({ a, b }) => lit(log)(`${a}+${b}`), { name: "search" }))])
  const shown = Effect.map(host.plugin("ui").inspect, ({ state, whenAvailable }) => [state, ...whenAvailable])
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
  expect(yield* host.plugin("a").inspect).toMatchObject({ leases: 1 })
  const inspected = yield* host.plugin("ui").inspect
  expect(yield* Schema.decodeUnknownEffect(PluginInspection)(JSON.parse(JSON.stringify(inspected)))).toEqual(inspected)
  yield* host.plugin("a").remove()
  expect(log).toEqual(["lit a+b", "dim a+b", "a closed"])
  expect(yield* host.plugin("b").inspect).toMatchObject({ leases: 0 })
  yield* host.install(service("a", A, [], log))
  yield* host.awaitIdle()
  yield* settle
  expect(log.slice(3)).toEqual(["lit a+b"])
  yield* host.plugin("b").restart()
  yield* settle
  expect(log.slice(4)).toEqual(["dim a+b", "b closed", "lit a+b"])
  expect(seen.map(brief).filter((e) => e.includes(" ui"))).toEqual([])
  yield* host.plugin("ui").remove()
  expect(log.slice(7)).toEqual(["dim a+b"])
  expect(yield* host.plugin("a").inspect).toMatchObject({ state: "active", leases: 0 })
}))

it.effect("BEH-BR-133: what a run releases counts against the provider's limit; a stop that is aborted lets it start again", () => Effect.gen(function* () {
  const log: Array<string> = [], gate = yield* Deferred.make<void>()
  const { host } = yield* installed([service("a", A, [], log), feature(({ whenAvailable }) => whenAvailable({ a: A }, (x) => lit(log, Deferred.await(gate))(x.a)))], { timeouts: { drain: "5 seconds" } })
  yield* settle
  const removing = yield* Effect.forkChild(Effect.flip(host.plugin("a").remove({ onDrainTimeout: "park" })))
  yield* settle
  expect((yield* host.plugin("ui").inspect).whenAvailable).toMatchObject([{ running: true }])
  yield* pass("5 seconds")
  expect(yield* Fiber.join(removing)).toMatchObject({ _tag: "DrainTimeout", ...id("a"), leases: 1 })
  yield* host.plugin("a").abort()
  yield* settle
  expect(log).toEqual(["lit a"])
  yield* Deferred.succeed(gate, undefined)
  yield* settle
  expect(log).toEqual(["lit a", "dim a", "lit a"])
  yield* host.plugin("a").remove()
  expect(log.slice(3)).toEqual(["dim a", "a closed"])
  expect(states(yield* host.snapshot)).toEqual({ ui: "active" })
}))

it.effect("BEH-BR-133: a provider may be exchanged under a run, which then uses the new one", () => Effect.gen(function* () {
  const log: Array<string> = []
  const { host } = yield* installed([service("a", A, [], log), feature(({ whenAvailable }) => whenAvailable({ a: A }, (x) => lit(log)(x.a)))])
  yield* settle
  yield* host.plugin("a").replace({ ...service("a2", A, [], log), id: "a" }, { config: NextConfig.source })
  yield* host.awaitIdle()
  yield* settle
  expect(log.filter((line) => /lit|dim/.test(line))).toEqual(["lit a", "dim a", "lit a2"])
}))

it.effect("BEH-BR-134: a run that fails is the plugin's failure, unless it says otherwise", () => {
  const { layer, lines } = logged()
  return Effect.gen(function* () {
    let runs = 0
    const failing = (onFailure?: "fail-plugin" | "restart" | "ignore") => feature(({ whenAvailable }) => whenAvailable({ a: A }, () => Effect.suspend(() => Effect.fail(`no ${++runs}`)), onFailure && { onFailure }))
    const { host } = yield* installed([failing()])
    expect(states(yield* host.snapshot)).toEqual({ ui: "active" })
    yield* host.install(service("a", A, []))
    yield* host.awaitIdle()
    yield* settle
    yield* host.awaitIdle()
    expect(yield* entry(host, "ui")).toMatchObject({ state: "failed", failure: { phase: "runtime", message: "whenAvailable whenAvailable#1: no 1" } })

    runs = 0
    yield* host.plugin("ui").replace(failing("ignore"), { config: NextConfig.source })
    yield* settle
    yield* pass("1 hour")
    expect([runs, states(yield* host.snapshot)]).toEqual([1, { a: "active", ui: "active" }])
    expect(yield* host.plugin("a").inspect).toMatchObject({ leases: 0 })
    expect(yield* host.plugin("ui").inspect).toMatchObject({ whenAvailable: [{ running: false }] })
    expect(lines.at(-1)).toMatch(/^Error Bridger: plugin ui: whenAvailable whenAvailable#1 failed: no 1/)
    yield* host.plugin("a").restart()
    yield* settle
    expect(runs).toBe(2)

    runs = 0
    yield* host.plugin("ui").replace(failing("restart"), { config: NextConfig.source })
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

/** `test/A` from a second copy of the package that defines it. */
class CopyOfA extends Context.Service<CopyOfA, string>()("test/A") {}

it.effect("INV-BR-015, BEH-BR-130, 131: an optional service under another key object is there, and its use fails: it is never taken for absent", () => Effect.gen(function* () {
  const { a, host } = yield* running([service("a", CopyOfA, [])])
  expect(yield* a.isThere).toBe(true)
  expect(yield* Effect.flip(a.use(() => Effect.die("ran")))).toMatchObject({ _tag: "KeyMismatch", serviceId: "test/A" })
  expect(states(yield* host.snapshot)).toEqual({ a: "active", ui: "active" })
  yield* host.plugin("a").replace(service("a", A, []), { config: NextConfig.source })
  yield* host.awaitIdle()
  expect(yield* a.use(Effect.succeed)).toEqual(Option.some("a"))
}))

it.effect("INV-BR-015, BEH-BR-134: whenAvailable treats another key object as a failed run", () => {
  const { layer, lines } = logged()
  return Effect.gen(function* () {
    const log: Array<string> = []
    const lighting = (onFailure?: "restart" | "ignore") => feature(({ whenAvailable }) => whenAvailable({ a: A }, (x) => lit(log)(x.a), onFailure && { onFailure }))
    const { host } = yield* installed([lighting()])
    yield* host.install(service("a", CopyOfA, []))
    yield* settle
    yield* host.awaitIdle()
    expect(yield* entry(host, "ui")).toMatchObject({ state: "failed", failure: { phase: "runtime", message: matching(/^whenAvailable whenAvailable#1: test\/A: .*key object/) } })

    yield* host.plugin("ui").replace(lighting("restart"), { config: NextConfig.source })
    yield* settle
    expect(states(yield* host.snapshot)).toEqual({ a: "active", ui: "active" })
    yield* pass("31 seconds")
    yield* host.awaitIdle()
    expect(yield* entry(host, "ui")).toMatchObject({ state: "failed", failure: { message: containing("after 5 restarts: test/A") } })

    yield* host.plugin("ui").replace(lighting("ignore"), { config: NextConfig.source })
    yield* settle
    yield* pass("1 hour")
    expect(yield* host.plugin("ui").inspect).toMatchObject({ state: "active", whenAvailable: [{ running: false }] })
    expect(lines.filter((line) => /ui: whenAvailable whenAvailable#1 failed: test\/A/.test(line) && line.startsWith("Error"))).toHaveLength(1)
    // It lights up once the right one is there.
    yield* host.plugin("a").replace(service("a", A, []), { config: NextConfig.source })
    yield* settle
    expect(log).toEqual(["lit a"])
  }).pipe(Effect.provide(layer))
})

it.effect("BEH-BR-134: being ended by the host is no failure, but losing another lease is", () => {
  const { layer, lines } = logged()
  return Effect.gen(function* () {
    const gate = yield* Deferred.make<void>()
    let runs = 0
    let inside!: Bridger.Host
    const stuck = feature(({ whenAvailable }) => whenAvailable({ a: A }, () => Effect.suspend(() => { runs++; return Effect.uninterruptible(Deferred.await(gate)) })))
    const { host } = yield* installed([service("a", A, []), service("b", B, []), stuck], { timeouts: { drain: "1 second" } })
    yield* settle
    const removing = yield* Effect.forkChild(host.plugin("a").restart({ onDrainTimeout: "revoke" }))
    yield* pass("1 second")
    yield* Deferred.succeed(gate, undefined)
    yield* Fiber.join(removing)
    yield* settle
    expect([runs, states(yield* host.snapshot)]).toEqual([2, { a: "active", b: "active", ui: "active" }])

    inside = host
    yield* host.plugin("ui").replace(feature(({ whenAvailable }) => whenAvailable({ a: A }, () => Effect.orDie(Effect.andThen(inside.lease({ B }), Effect.never)))), { config: NextConfig.source })
    yield* settle
    const other = yield* Effect.forkChild(host.plugin("b").remove({ onDrainTimeout: "revoke" }))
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
    const { host } = yield* installed([service("a", A, []), feature(({ whenAvailable }) => whenAvailable({ a: A }, () => Effect.addFinalizer(() => Effect.die("stuck")), { name: "x" }))])
    yield* settle
    yield* host.plugin("a").restart()
    yield* settle
    expect(lines).toEqual([matching(/^Error Bridger: plugin ui: whenAvailable x: a finalizer failed: stuck/)])
    // What the log has told is no leak of a later stop.
    yield* host.plugin("a").remove()
    yield* host.plugin("ui").restart()
    yield* host.install(service("a", A, []))
    yield* host.awaitIdle()
    yield* settle
    expect(lines.length).toBe(2)
    expect(yield* entry(host, "ui")).toMatchObject({ state: "active" })
    expect(yield* Effect.flip(host.plugin("ui").disable())).toMatchObject({ _tag: "CleanupError", id: "ui", message: containing("whenAvailable x: stuck") })
  }).pipe(Effect.provide(layer))
})

it.effect("BEH-BR-132: a registration ends with the scope it was made in, and with a build that fails", () => Effect.gen(function* () {
  const log: Array<string> = [], scope = yield* Scope.make()
  const { host, whenAvailable } = yield* running([service("a", A, [], log)])
  yield* Scope.provide(listed(A, whenAvailable({ a: A }, (x) => lit(log)(x.a))), scope)
  yield* settle
  yield* Scope.close(scope, Exit.void)
  expect([log, (yield* host.plugin("ui").inspect).whenAvailable]).toEqual([["lit a", "dim a"], []])
  log.length = 0
  yield* host.plugin("ui").replace(feature(({ whenAvailable }) => Effect.andThen(Effect.andThen(whenAvailable({ a: A }, (x) => lit(log)(x.a)), settle), Effect.die("broken"))), { config: NextConfig.source }).pipe(Effect.exit)
  yield* host.awaitIdle()
  expect(log).toEqual(["lit a", "dim a"])
  expect(yield* host.plugin("a").inspect).toMatchObject({ leases: 0 })
}))

it.effect("BEH-BR-136: a run holds its providers and is part of nothing else", () => Effect.gen(function* () {
  const told: Array<unknown> = [], Told = Event.emit("ui/told")
  const { host } = yield* installed([service("a", A, []), Plugin.fromLayer({ id: "ui", requires: [Bridger.Host, Bridger.Events], provides: [], optional: [A] }, () => Layer.effectDiscard(Effect.gen(function* () {
    const inside = yield* Bridger.Host, events = yield* Bridger.Events, { whenAvailable } = yield* Plugin.Runtime
    yield* whenAvailable({ a: A }, () => Effect.gen(function* () {
      told.push(yield* Effect.flip(inside.plugin("a").remove()), Option.isNone(yield* CurrentTransition), (yield* heldIds).length, yield* CurrentActor)
      yield* events.on(Told, () => Effect.sync(() => { told.push("heard") }))
      yield* Effect.logWarning("from the run")
    }), { onFailure: "fail-plugin" })
  }))) ])
  yield* settle
  expect(told).toMatchObject([{ _tag: "WouldDeadlock", id: "a" }, true, 1, Actor.unattributed])
  // What it listens to is the plugin's, for as long as the run lasts.
  expect((yield* host.plugin("ui").inspect).listeners).toMatchObject([{ event: "ui/told" }])
  yield* host.plugin("a").remove()
  expect((yield* host.plugin("ui").inspect).listeners).toEqual([])
}))

it.effect("BEH-BR-132, 136: one that a caller's request registers is not the caller's, and one of several", () => Effect.gen(function* () {
  const { host, whenAvailable } = yield* running([service("a", A, [])]), actors: Array<unknown> = []
  const register = listed(A, whenAvailable({ a: A }, () => Effect.map(CurrentActor, (actor) => { actors.push(actor) })))
  yield* Effect.provideService(Effect.andThen(register, register), CurrentActor, { kind: "user", id: "ada" })
  yield* settle
  expect(actors).toEqual([Actor.unattributed, Actor.unattributed])
  expect((yield* host.plugin("ui").inspect).whenAvailable.map(({ name }) => name)).toEqual(["whenAvailable#1", "whenAvailable#2"])
}))

it.effect("BEH-BR-132: a registration that waits does nothing meanwhile, and a service of the host is always there", () => Effect.gen(function* () {
  let asked = 0
  // Counts every look at what it waits for, however the host takes it.
  const Watched = new Proxy(A, { get: (target, name): unknown => { asked++; return Reflect.get(target, name) } }), log: Array<string> = []
  let c!: Plugin.OptionalService<string>
  const { close, host } = yield* installed([Plugin.fromLayer({ id: "ui", requires: [], provides: [D], optional: [Watched, C] }, () => Layer.effect(D, Effect.gen(function* () {
    const { whenAvailable } = yield* Plugin.Runtime
    c = yield* Plugin.Optional(C)
    yield* whenAvailable({ a: Watched }, () => Effect.void)
    yield* whenAvailable({ c: C }, (x) => lit(log)(x.c))
    return "ui"
  })))], { base: based(C, "base") })
  yield* settle
  const before = asked
  for (let i = 0; i < 10; i++) yield* settle
  expect(before).toBeGreaterThan(0)
  expect(asked).toBe(before)
  expect((yield* host.plugin("ui").inspect).whenAvailable).toMatchObject([{ running: false }, { running: true }])
  const gate = yield* Deferred.make<void>()
  yield* holding(host, D, gate)
  yield* settle
  const closing = yield* Effect.forkChild(close)
  yield* settle
  expect(yield* c.isThere).toBe(false)
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(closing)
  expect(log).toEqual(["lit base", "dim base"])
}))

it.effect("BEH-BR-136: a run logs as its plugin", () => {
  const seen: Array<unknown> = []
  return Effect.gen(function* () {
    const { host } = yield* installed([service("a", A, []), feature(({ whenAvailable }) => whenAvailable({ a: A }, () => Effect.logWarning("from the run")))])
    yield* settle
    expect([seen, (yield* host.plugin("a").inspect).leases]).toEqual([[including({ plugin: "ui", realm: "default" })], 1])
  }).pipe(Effect.provide(Logger.layer([Logger.make(({ fiber, message }) => { if (String(message) === "from the run") seen.push(fiber.getRef(References.CurrentLogAnnotations)) })])))
})
