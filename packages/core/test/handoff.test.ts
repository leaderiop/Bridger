// The state that a plugin hands to the run that takes its place (references/core behaviour 34).
import { expect } from "@effect/vitest"
import { Arbitrary, Cause, Context, Deferred, Effect, Exit, Fiber, Layer, Option, Schema, Stream } from "effect"
import { type AuditRecord, type Bridger, CurrentActor, CurrentCorrelation, type DesiredPlugin, GateRefused, type HostEvent, Manifest, OperationGate, type OperationRequest, Plugin } from "../src/index.js"
import { CurrentTransition } from "../src/CodeContext.js"
import { Fault, TestHost } from "../src/testing/TestHost.js"
import { A, audit, B, by, C, closable, fork, id, installed, logged, next, pass, problemOf, rising, service, settle, states, the, told, untyped } from "./support.js"
import { it } from "./watched.js"

interface CountsShape { readonly add: (name: string) => Effect.Effect<void>; readonly all: Effect.Effect<Readonly<Record<string, number>>>; readonly restore: (all: Readonly<Record<string, number>>) => Effect.Effect<void> }
class Counts extends Context.Service<Counts, CountsShape>()("test/Counts") {}
const State = Schema.Struct({ counts: Schema.Record(Schema.String, Schema.Finite) })
const exporting = Effect.flatMap(Counts, ({ all }) => Effect.map(all, (counts) => ({ counts })))
const importing = ({ counts }: typeof State.Type) => Effect.flatMap(Counts, ({ restore }) => restore(counts))
const spec = { version: "1", schema: State, export: exporting, import: importing }
const plain = Plugin.handoff(spec)
interface More { readonly version?: string; readonly requires?: Plugin.Keys; readonly build?: Effect.Effect<unknown, unknown>; readonly onClose?: Effect.Effect<void> }
/** Counts in memory. Without a `handoff` what it has counted goes with it. */
const counter = (handoff?: Plugin.Handoff<Counts>, { build = Effect.void, onClose = Effect.void, requires = [], version = "1" }: More = {}): Plugin.Any => ({
  ...Plugin.fromLayer({ id: "counter", provides: [Counts], meta: { version }, ...(handoff && { handoff }) }, () => Layer.effect(Counts, Effect.gen(function* () {
    yield* build
    yield* Effect.addFinalizer(() => onClose)
    let counts: Readonly<Record<string, number>> = {}
    return { add: (name) => Effect.sync(() => { counts = { ...counts, [name]: (counts[name] ?? 0) + 1 } }), all: Effect.sync(() => counts), restore: (all) => Effect.sync(() => { counts = all }) }
  }))), requires
})
const add = (host: Bridger.Host, name = "x") => host.use(Counts, ({ add }) => add(name))
const counts = (host: Bridger.Host) => host.use(Counts, ({ all }) => all)
const handoffs = (records: ReadonlyArray<AuditRecord>) => records.filter(({ operation }) => operation === "handoff").map(({ cold, error }) => cold ? "left behind" : error?._tag ?? "imported")
/** One that has counted to 2, with what is told of it from then on. */
const counting = Effect.fnUntraced(function* (plugin: Plugin.Any = counter(plain), { more = [], options }: { readonly more?: ReadonlyArray<Plugin.Any>; readonly options?: Bridger.BridgerOptions } = {}) {
  const sink = audit(), { close, host } = yield* sink.wired(installed([...more, plugin], options)), events: Array<HostEvent> = []
  yield* Effect.forkDetach(Stream.runForEach(host.events, (e) => Effect.sync(() => { events.push(e) })))
  yield* add(host)
  yield* add(host)
  yield* next(sink.records)
  events.length = 0
  return { close, host, records: sink.records, lost: Effect.andThen(settle, Effect.sync(() => events.flatMap((e) => e.type === "handoff-lost" ? [e.tag] : e.type === "handoff-imported" ? ["imported"] : []))) }
})
const replace = (host: Bridger.Host, plugin: Plugin.Any, correlationId = "r") => host.plugin("counter").replace(plugin, { configFrom: "source", onFailure: "report", ...by(correlationId) })

it.effect("BEH-BR-345: the state goes along with a `replace`, in the plugin's own services", () => Effect.gen(function* () {
  const { host, lost, records } = yield* counting()
  yield* replace(host, counter(plain, { version: "2" }))
  yield* host.awaitIdle()
  expect(yield* counts(host)).toEqual({ x: 2 })
  const all = yield* next(records)
  expect(all.map(told)).toEqual(["replace counter requested", "system-stop counter >starting", "replace counter completed", "handoff counter >active", "system-start counter >active"])
  expect(the(all.find(({ operation }) => operation === "handoff"))).toMatchObject({ phase: "system", actor: { id: "bridger:system" }, target: id("counter"), causationId: the(all[0]).recordId, correlationId: "r" })
  expect(yield* lost).toEqual(["imported"])
  // Once: the next one gets what this one has.
  yield* add(host)
  yield* replace(host, counter(plain, { version: "3" }))
  yield* host.awaitIdle()
  expect(yield* counts(host)).toEqual({ x: 3 })
}))

it.effect("BEH-BR-346: without a handoff on both sides, and for every other stop, nothing is handed on and nothing recorded", () => Effect.gen(function* () {
  const ran: Array<string> = [], watched = Plugin.handoff({ ...spec, export: Effect.tap(exporting, () => Effect.sync(() => { ran.push("export") })) })
  const { host, lost, records } = yield* counting(counter(watched))
  const handle = host.plugin("counter")
  yield* handle.restart()
  yield* host.awaitIdle()
  expect(yield* counts(host)).toEqual({})
  yield* replace(host, counter())
  yield* host.awaitIdle()
  yield* replace(host, counter(watched))
  yield* host.awaitIdle()
  yield* handle.disable()
  // Nothing runs that could hand anything on.
  yield* replace(host, counter(watched, { version: "2" }))
  yield* handle.enable()
  yield* host.awaitIdle()
  yield* handle.remove()
  expect([ran, handoffs(yield* next(records)), yield* lost]).toEqual([[], [], []])
}))

it.effect("BEH-BR-346: the loaded code of a lazy plugin hands its state on, and a lazy definition gets none", () => Effect.gen(function* () {
  const manifest = Manifest.of(counter(plain))
  const lazy = Plugin.lazy({ manifest, load: Effect.succeed(counter(plain)) }), sink = audit(), { host } = yield* sink.wired(closable())
  yield* host.install(lazy)
  yield* host.wake({ _tag: "OnService", serviceId: Counts.key })
  yield* host.awaitIdle()
  yield* add(host)
  yield* replace(host, counter(plain, { version: "2" }))
  yield* host.awaitIdle()
  expect(yield* counts(host)).toEqual({ x: 1 })
  yield* next(sink.records)
  yield* host.plugin("counter").replace(lazy, { configFrom: "source" })
  expect([states(yield* host.snapshot), handoffs(yield* next(sink.records))]).toEqual([{ counter: "dormant" }, []])
}))

it.effect("BEH-BR-347: the export runs once the leases have ended and the dependents have stopped, and before the scope closes", () => Effect.gen(function* () {
  const log: Array<string> = [], open = yield* Deferred.make<void>()
  const watched = Plugin.handoff({ ...spec, export: Effect.tap(exporting, () => Effect.sync(() => { log.push("export") })) })
  const { host } = yield* counting(counter(watched, { onClose: Effect.sync(() => { log.push("closed") }) }), { more: [] })
  yield* host.install(service("b", B, [Counts], log), { onFailure: "report" })
  yield* host.awaitIdle()
  const held = yield* fork(host.use(Counts, ({ add }) => Effect.andThen(Deferred.await(open), Effect.andThen(add("late"), Effect.sync(() => { log.push("call") })))))
  const call = yield* fork(replace(host, counter(plain, { version: "2" })))
  expect(log).toEqual([])
  yield* Deferred.succeed(open, undefined)
  yield* Fiber.join(held)
  yield* Fiber.join(call)
  yield* host.awaitIdle()
  expect(log.map((x) => x.split(" before")[0])).toEqual(["call", "b closed", "export", "closed"])
  expect(yield* counts(host)).toEqual({ x: 2, late: 1 })
}))

it.effect("BEH-BR-347: a stop that runs out of time hands nothing on, as the plugin runs on", () => Effect.gen(function* () {
  const { host, lost, records } = yield* counting(), open = yield* Deferred.make<void>()
  yield* fork(host.use(Counts, () => Deferred.await(open)))
  const call = yield* fork(Effect.flip(host.plugin("counter").replace(counter(plain, { version: "2" }), { configFrom: "source", drain: "1 second", onFailure: "report" })))
  yield* pass("1 second")
  expect(yield* Effect.flatten(Fiber.join(call))).toMatchObject({ _tag: "DrainTimeout" })
  yield* Deferred.succeed(open, undefined)
  expect([yield* counts(host), handoffs(yield* next(records)), yield* lost]).toEqual([{ x: 2 }, [], []])
}))

const failing: ReadonlyArray<readonly [string, string, Plugin.Handoff<Counts>, Plugin.Handoff<Counts>]> = [
  ["the export fails", "HandoffExportFailed", Plugin.handoff({ ...spec, export: Effect.fail("no") }), plain],
  ["the export dies", "HandoffExportFailed", Plugin.handoff({ ...spec, export: Effect.die(new Error("no")) }), plain],
  ["the export never ends", "HandoffExportFailed", Plugin.handoff({ ...spec, export: Effect.never }), plain],
  ["the state does not fit its own schema", "HandoffExportFailed", Plugin.handoff({ ...spec, export: Effect.succeed({ counts: { x: NaN } }) }), plain],
  ["the version is another one", "HandoffVersionUnaccepted", plain, Plugin.handoff({ ...spec, version: "2" })],
  ["the version has the name of something that every object has", "HandoffVersionUnaccepted", Plugin.handoff({ ...spec, version: "toString" }), Plugin.handoff({ ...spec, version: "2", upgrades: {} })],
  ["the upgrade fails", "HandoffUpgradeFailed", plain, Plugin.handoff({ ...spec, version: "2", upgrades: { "1": () => Effect.fail("no") } })],
  ["the upgrade throws", "HandoffUpgradeFailed", plain, Plugin.handoff({ ...spec, version: "2", upgrades: { "1": () => { throw new Error("no") } } })],
  ["the upgrade never ends", "HandoffUpgradeFailed", plain, Plugin.handoff({ ...spec, version: "2", upgrades: { "1": () => Effect.never } })],
  ["the state does not fit the new schema", "HandoffDecodeFailed", plain, Plugin.handoff({ version: "1", schema: Schema.Struct({ other: Schema.String }), export: Effect.succeed({ other: "" }), import: () => Effect.void })]
]
for (const [why, loss, old, young] of failing) it.effect(`BEH-BR-349: the new run starts without the state when ${why}`, () => Effect.gen(function* () {
  const { host, lost, records } = yield* counting(counter(old)), call = yield* fork(replace(host, counter(young, { version: "2" })))
  yield* pass("5 seconds")
  yield* pass("5 seconds")
  yield* Fiber.join(call)
  expect([states(yield* host.snapshot), yield* counts(host), yield* lost]).toEqual([{ counter: "active" }, {}, [loss]])
  const all = yield* next(records)
  expect(handoffs(all)).toEqual([loss])
  expect(all.findIndex(({ operation }) => operation === "handoff")).toBeLessThan(all.findIndex(({ operation }) => operation === "system-start"))
}))

it.effect("BEH-BR-349: an earlier version is upgraded, and fields that the schema does not have are left out", () => Effect.gen(function* () {
  const V2 = Schema.Struct({ total: Schema.Finite }), got: Array<unknown> = []
  const two = Plugin.handoff({
    version: "2", schema: V2, export: Effect.succeed({ total: 7 }), import: (state) => Effect.sync(() => { got.push(state) }),
    upgrades: { "1": (old) => Effect.map(Schema.decodeUnknownEffect(State)(old), ({ counts }) => ({ total: Object.values(counts).reduce((a, b) => a + b, 0) })) }
  })
  const { host } = yield* counting()
  yield* replace(host, counter(two, { version: "2" }))
  yield* host.awaitIdle()
  expect(got).toEqual([{ total: 2 }])
  // It reads less of the same version.
  yield* replace(host, counter(Plugin.handoff({ version: "2", schema: Schema.Struct({ other: Schema.optionalKey(Schema.String) }), export: Effect.succeed({}), import: (state) => Effect.sync(() => { got.push(state) }) }), { version: "3" }))
  yield* host.awaitIdle()
  expect(got).toEqual([{ total: 2 }, {}])
}))

for (const [why, imports] of [["fails", () => Effect.fail("no")], ["dies", () => Effect.die("no")], ["never ends", () => Effect.never]] as const) it.effect(`BEH-BR-349: a run whose import ${why} does not go up, and is not tried again`, () => Effect.gen(function* () {
  const { host, lost, records } = yield* counting()
  const call = yield* fork(replace(host, counter(Plugin.handoff({ ...spec, import: imports }), { version: "2" })))
  yield* pass("5 seconds")
  yield* Fiber.join(call)
  const seen = the((yield* host.snapshot).plugins[0])
  expect(seen).toMatchObject({ state: "failed", failure: { phase: "activation", code: "HandoffFailed", message: "the new run did not import the state" } })
  expect((yield* next(records)).map(told)).toEqual(["replace counter requested", "system-stop counter >starting", "replace counter completed", "handoff counter >starting HandoffImportFailed", "system-start counter >failed ActivationFailed"])
  yield* host.plugin("counter").retry()
  yield* host.awaitIdle()
  // The state is gone.
  expect([states(yield* host.snapshot), yield* counts(host), yield* lost, handoffs(yield* next(records))]).toEqual([{ counter: "active" }, {}, ["HandoffImportFailed"], []])
}))

/** A build, or an import, that goes on when it is let, and says when it has come so far. */
const halting = Effect.map(Effect.all([Deferred.make<void>(), Deferred.make<void>()]), ([here, go]) => ({ until: Effect.andThen(Deferred.succeed(here, undefined), Deferred.await(go)), here: Deferred.await(here), go: Deferred.succeed(go, undefined) }))

it.effect("BEH-BR-349: a call that comes during the import waits for it, and then meets the plugin as it is", () => Effect.gen(function* () {
  for (const ending of ["comes up", "fails"] as const) {
    const { go, here, until } = yield* halting, { host, lost } = yield* counting(), handle = host.plugin("counter")
    const slow = Plugin.handoff({ ...spec, import: (state) => Effect.andThen(until, ending === "fails" ? Effect.fail("no") : importing(state)) })
    yield* fork(replace(host, counter(slow, { version: "2" })))
    yield* here
    const retry = yield* fork(handle.enable()), disable = yield* fork(handle.disable())
    expect([states(yield* host.snapshot), retry.pollUnsafe(), disable.pollUnsafe(), (yield* handle.inspect).pending]).toEqual([{ counter: "starting" }, undefined, undefined, undefined])
    expect(yield* handle.inspect).toMatchObject({ phase: "building" })
    yield* go
    yield* Effect.flatten(Fiber.join(disable))
    expect([states(yield* host.snapshot), yield* lost]).toEqual([{ counter: "disabled" }, [ending === "fails" ? "HandoffImportFailed" : "imported"]])
  }
}))

it.effect("BEH-BR-349: what it requires may begin to stop during the import: the plugin goes up, and stops with that", () => Effect.gen(function* () {
  for (const drain of ["undone", "done"] as const) {
    const { go, here, until } = yield* halting, { host, records } = yield* counting(counter(plain, { requires: [A] }), { more: [service("a", A, [])] }), open = yield* Deferred.make<void>()
    yield* fork(replace(host, counter(Plugin.handoff({ ...spec, import: (state) => Effect.andThen(until, importing(state)) }), { requires: [A], version: "2" })))
    yield* here
    if (drain === "undone") yield* fork(host.use(A, () => Deferred.await(open)))
    const restart = yield* fork(Effect.exit(host.plugin("a").restart({ drain: "1 second" })))
    yield* go
    yield* settle
    if (drain === "undone") {
      yield* pass("1 second")
      yield* Fiber.join(restart)
      // Nothing has closed, so it has what it was given.
      expect([states(yield* host.snapshot), yield* counts(host)]).toEqual([{ a: "active", counter: "active" }, { x: 2 }])
      yield* Deferred.succeed(open, undefined)
    } else {
      yield* Fiber.join(restart)
      yield* host.awaitIdle()
      expect([states(yield* host.snapshot), yield* counts(host)]).toEqual([{ a: "active", counter: "active" }, {}])
    }
    expect(handoffs(yield* next(records))).toEqual(["imported"])
  }
}))

it.effect("BEH-BR-349: a provider that breaks, and a parent that removes its child, wait for the import too", () => Effect.gen(function* () {
  const { go, here, until } = yield* halting
  let runtime: Plugin.RuntimeShape | undefined
  const a = Plugin.fromLayer({ id: "a", provides: [A] }, () => Layer.effect(A, Effect.map(Plugin.Runtime, (given) => { runtime = given; return "a" })))
  const { host, records } = yield* counting(counter(plain, { requires: [A] }), { more: [a] })
  yield* fork(replace(host, counter(Plugin.handoff({ ...spec, import: (state) => Effect.andThen(until, importing(state)) }), { requires: [A], version: "2" })))
  yield* here
  yield* fork(the(runtime).reportFailure(Cause.fail("broken")))
  expect(states(yield* host.snapshot)).toEqual({ a: "stopping", counter: "starting" })
  yield* go
  yield* settle
  expect(states(yield* host.snapshot)).toEqual({ a: "failed", counter: "waiting" })
  expect((yield* next(records)).map(told).filter((x) => x.includes("counter") && !x.startsWith("replace"))).toEqual(["system-stop counter >starting", "handoff counter >stopping", "system-start counter >stopping", "system-stop counter >waiting"])
}))

it.effect("BEH-BR-349: a child that is removed during the import goes up, and goes", () => Effect.gen(function* () {
  const { go, here, until } = yield* halting, sink = audit()
  let child: Plugin.RuntimeShape extends { readonly mount: (...args: never) => Effect.Effect<infer H, unknown, unknown> } ? H | undefined : never
  const parent = Plugin.fromLayer({ id: "p" }, () => Layer.effectDiscard(Effect.gen(function* () { child = yield* (yield* Plugin.Runtime).mount(counter(plain)) })))
  const { host } = yield* sink.wired(installed([parent]))
  yield* fork(host.plugin("p/counter").replace({ ...counter(Plugin.handoff({ ...spec, import: () => until }), { version: "2" }), id: "p/counter" }, { configFrom: "source", onFailure: "report" }))
  yield* here
  const gone = yield* fork(the(child).unmount(by("u")))
  expect(states(yield* host.snapshot)).toEqual({ p: "active", "p/counter": "starting" })
  yield* go
  yield* Effect.flatten(Fiber.join(gone))
  expect([states(yield* host.snapshot), handoffs(yield* next(sink.records))]).toEqual([{ p: "active" }, ["imported"]])
}))

it.effect("BEH-BR-349: a run that reports itself broken during the import does not go up, and the state is lost", () => Effect.gen(function* () {
  const { go, here, until } = yield* halting, { host, lost } = yield* counting()
  let runtime: Plugin.RuntimeShape | undefined
  yield* fork(replace(host, counter(Plugin.handoff({ ...spec, import: () => until }), { version: "2", build: untyped<Effect.Effect<void>>(Effect.map(Plugin.Runtime, (given) => { runtime = given })) })))
  yield* here
  yield* the(runtime).reportFailure(Cause.fail("broken"))
  yield* go
  yield* settle
  expect([the((yield* host.snapshot).plugins[0]), yield* lost]).toMatchObject([{ state: "failed", failure: { code: "RuntimeFailed" } }, ["HandoffAbandoned"]])
}))

it.effect("BEH-BR-351: a `restart` or a `reconfigure` that comes during the build has that discarded, and the next one gets the state", () => Effect.gen(function* () {
  for (const fails of ["no", "at once", "slowly"] as const) {
    const { go, here, until } = yield* halting, { host, lost, records } = yield* counting()
    let builds = 0
    const clearing = yield* halting, ends = untyped<Effect.Effect<void>>(Effect.flatMap(Plugin.Runtime, ({ mount }) => mount(service("kid", C, [], [], clearing.until))))
    const build = Effect.suspend(() => ++builds > 1 ? Effect.void : fails === "slowly" ? Effect.andThen(ends, Effect.andThen(until, Effect.fail("no"))) : Effect.andThen(until, fails === "no" ? Effect.void : Effect.fail("no")))
    yield* fork(replace(host, counter(plain, { version: "2", build })))
    yield* here
    const restart = yield* fork(host.plugin("counter").restart(by("again")))
    // Whatever else happens in the host meanwhile is no reason to give it up.
    yield* host.install(service("a", A, []))
    yield* go
    if (fails === "slowly") {
      yield* clearing.here
      yield* host.install(service("b", B, []))
      yield* clearing.go
    }
    yield* Effect.flatten(Fiber.join(restart))
    yield* host.awaitIdle()
    expect([builds, yield* counts(host), yield* lost]).toEqual([2, { x: 2 }, ["imported"]])
    // It is that of the call that began it.
    expect((yield* next(records)).filter(({ operation }) => operation === "handoff").map(({ correlationId }) => correlationId)).toEqual(["r"])
  }
}))

it.effect("BEH-BR-351: so it is with a `reconfigure`", () => Effect.gen(function* () {
  const { go, here, until } = yield* halting, { host, lost } = yield* counting()
  let builds = 0
  const made = counter(plain, { version: "2", build: Effect.suspend(() => ++builds === 1 ? until : Effect.void) })
  yield* fork(host.plugin("counter").replace({ ...made, config: Schema.String }, { config: "a", onFailure: "report" }))
  yield* here
  const call = yield* fork(host.plugin("counter").reconfigure({ config: "b" }))
  yield* go
  yield* Effect.flatten(Fiber.join(call))
  yield* host.awaitIdle()
  expect([builds, yield* counts(host), yield* lost]).toEqual([2, { x: 2 }, ["imported"]])
}))

it.effect("BEH-BR-351: the state is given up once no build will come that could take it", () => Effect.gen(function* () {
  const young = (more: More = {}) => counter(plain, { version: "2", ...more })
  // The build fails.
  const failed = yield* counting()
  yield* replace(failed.host, young({ build: Effect.fail("no") }))
  yield* failed.host.awaitIdle()
  expect([states(yield* failed.host.snapshot), handoffs(yield* next(failed.records)), yield* failed.lost]).toEqual([{ counter: "failed" }, ["HandoffAbandoned"], ["HandoffAbandoned"]])
  // It waits for a service.
  const waits = yield* counting()
  yield* replace(waits.host, young({ requires: [A] }))
  expect([states(yield* waits.host.snapshot), handoffs(yield* next(waits.records))]).toEqual([{ counter: "waiting" }, ["HandoffAbandoned"]])
  yield* waits.host.install(service("a", A, []))
  yield* waits.host.awaitIdle()
  expect(yield* counts(waits.host)).toEqual({})
  // Another call has another use for the plugin.
  for (const [what, then, after] of [["disable", "disabled", {}], ["remove", undefined, {}], ["replace", "active", {}]] as const) {
    const { here, go, until } = yield* halting, { host, lost, records } = yield* counting(), handle = host.plugin("counter")
    yield* fork(replace(host, young({ build: until })))
    yield* here
    const call = yield* fork(what === "replace" ? replace(host, young({ version: "3" }) , "other") : handle[what](by("other")))
    yield* go
    yield* Fiber.join(call)
    yield* host.awaitIdle()
    expect([states(yield* host.snapshot).counter, handoffs(yield* next(records)), yield* lost]).toEqual([then, ["HandoffAbandoned"], ["HandoffAbandoned"]])
    if (then === "active") expect(yield* counts(host)).toEqual(after)
  }
}))

it.effect("BEH-BR-351: the state is not for a definition that comes while the build still waits for its place", () => Effect.gen(function* () {
  const open = yield* Deferred.make<void>(), { host, lost } = yield* counting(counter(plain), { options: { limits: { concurrency: 1 } } })
  yield* host.install(rising("b", B, Deferred.await(open)), { onFailure: "report" })
  yield* replace(host, counter(plain, { version: "2" }))
  expect((yield* host.plugin("counter").inspect)).toMatchObject({ phase: "queued" })
  expect(yield* lost).toEqual([])
  yield* replace(host, counter(plain, { version: "3" }))
  expect(yield* lost).toEqual(["HandoffAbandoned"])
  yield* Deferred.succeed(open, undefined)
  yield* host.awaitIdle()
  expect(yield* counts(host)).toEqual({})
}))

it.effect("BEH-BR-351: an operation that overtakes during the export takes the state over if it has a use for it", () => Effect.gen(function* () {
  for (const what of ["replace", "remove"] as const) {
    const { go, here, until } = yield* halting, { host, lost, records } = yield* counting(counter(Plugin.handoff({ ...spec, export: Effect.andThen(until, exporting) })))
    const first = yield* fork(replace(host, counter(plain, { version: "2" }), "first"))
    yield* here
    const second = yield* fork(what === "replace" ? replace(host, counter(plain, { version: "3" }), "second") : host.plugin("counter").remove(by("second")))
    yield* go
    expect(yield* Effect.flip(Effect.flatten(Fiber.join(first)))).toMatchObject({ _tag: "Superseded" })
    yield* Effect.flatten(Fiber.join(second))
    yield* host.awaitIdle()
    expect([handoffs(yield* next(records)), yield* lost]).toEqual(what === "replace" ? [["imported"], ["imported"]] : [["HandoffAbandoned"], ["HandoffAbandoned"]])
    if (what === "replace") expect([(yield* host.plugin("counter").inspect).meta?.version, yield* counts(host)]).toEqual(["3", { x: 2 }])
  }
}))

it.effect("BEH-BR-351: a host that closes ends the export or the import, and the state with it", () => Effect.gen(function* () {
  for (const part of ["export", "build", "import"] as const) {
    const { go, here, until } = yield* halting, hangs = Effect.andThen(until, Effect.never)
    const old = part === "export" ? Plugin.handoff({ ...spec, export: hangs }) : plain, young = part === "import" ? Plugin.handoff({ ...spec, import: () => hangs }) : plain
    const { host, records } = yield* counting(counter(old))
    yield* fork(Effect.exit(replace(host, counter(young, { version: "2", ...(part === "build" && { build: hangs }) }))))
    yield* here
    const report = yield* fork(host.shutdown())
    yield* settle
    expect(yield* Effect.flatten(Fiber.join(report))).toMatchObject({ failed: [] })
    yield* go
    const all = yield* next(records)
    expect(handoffs(all)).toEqual(["HandoffAbandoned"])
    expect(all.filter(({ operation }) => operation === "system-start")).toEqual([])
  }
}))

it.effect("BEH-BR-347, 349: each part runs as the plugin and for nobody else, and cannot wait for the plugin", () => Effect.gen(function* () {
  const seen: Array<unknown> = []
  let host: Bridger.Host | undefined
  const look = (part: string) => Effect.gen(function* () {
    const stuck = yield* Effect.flip(the(host).plugin("counter").disable())
    seen.push([part, (yield* CurrentActor).id, Option.getOrUndefined(yield* CurrentTransition), stuck._tag, Option.getOrUndefined(yield* CurrentCorrelation.get)])
  })
  const watched = (version: string) => Plugin.handoff({
    version, schema: State, export: Effect.andThen(look("export"), exporting), import: () => look("import"),
    upgrades: { "0": (old) => Effect.andThen(look("upgrade"), Schema.decodeUnknownEffect(State)(old)) }
  })
  const made = yield* counting(counter(watched("0-")))
  host = made.host
  yield* replace(host, counter(watched("0-"), { version: "2" }))
  yield* host.awaitIdle()
  const mine = (part: string) => [part, "bridger:unattributed", id("counter"), "WouldDeadlock", "r"]
  expect(seen).toEqual([mine("export"), mine("import")])
}))

it.effect("BEH-BR-348: nothing that the host tells has anything of the state", () => Effect.gen(function* () {
  const secret = "s3cr3t", { layer, lines } = logged()
  yield* Effect.gen(function* () {
    for (const [old, young] of [
      [plain, Plugin.handoff({ ...spec, version: "2" })],
      [plain, Plugin.handoff({ version: "1", schema: Schema.Struct({ counts: Schema.Record(Schema.String, Schema.Literal(7)) }), export: Effect.succeed({ counts: {} }), import: () => Effect.void })],
      [plain, Plugin.handoff({ ...spec, version: "2", upgrades: { "1": (old) => Effect.fail(new Error(JSON.stringify(old))) } })],
      [plain, Plugin.handoff({ ...spec, import: (state) => Effect.die(new Error(JSON.stringify(state))) })],
      [Plugin.handoff({ ...spec, export: Effect.flatMap(exporting, (state) => Effect.fail(JSON.stringify(state))) }), plain],
      [plain, plain]
    ] as const) {
      const sink = audit(), { host } = yield* sink.wired(installed([counter(old)])), told: Array<unknown> = []
      yield* Effect.forkDetach(Stream.runForEach(host.events, (e) => Effect.sync(() => { told.push(e) })))
      yield* add(host, secret)
      yield* replace(host, counter(young, { version: "2" }))
      yield* host.awaitIdle()
      const inspected = yield* host.plugin("counter").inspect
      expect(told.length).toBeGreaterThan(0)
      expect(JSON.stringify([told, sink.records, yield* host.snapshot, inspected])).not.toContain(secret)
    }
  }).pipe(Effect.provide(layer))
  expect(JSON.stringify(lines)).toContain("of its handoff failed with")
  expect(JSON.stringify(lines)).not.toContain(secret)
}))

it.effect("BEH-BR-351: a test can have each part of a handoff fail, hang or come late", () => Effect.scoped(Effect.gen(function* () {
  for (const [part, fault, end] of [
    ["export", Fault.handoffFails("counter", "export"), {}], ["export", Fault.handoffHangs("counter", "export"), {}], ["export", Fault.handoffWaits("counter", "export", "4 seconds"), { x: 1 }],
    ["upgrade", Fault.handoffFails("counter", "upgrade"), {}], ["import", Fault.handoffWaits("counter", "import", "4 seconds"), { x: 1 }], ["import", Fault.handoffHangs("counter", "import"), "failed"]
  ] as const) {
    const host = yield* TestHost.make()
    yield* host.install(counter(plain))
    yield* add(host)
    const young = part === "upgrade" ? Plugin.handoff({ ...spec, version: "2", upgrades: { "1": Schema.decodeUnknownEffect(State) } }) : plain
    yield* Effect.scoped(Effect.gen(function* () {
      yield* host.inject(fault)
      const call = yield* fork(replace(host, counter(young, { version: "2" })))
      yield* pass("5 seconds")
      yield* Fiber.join(call)
    }))
    expect(end === "failed" ? states(yield* host.snapshot).counter : yield* counts(host)).toEqual(end)
  }
})))

it.effect("BEH-BR-347: `timeouts.handoff` is the limit of each part", () => Effect.gen(function* () {
  const { host } = yield* counting(counter(Plugin.handoff({ ...spec, export: Effect.delay(exporting, "20 seconds") })), { options: { timeouts: { handoff: "30 seconds" } } })
  yield* fork(replace(host, counter(plain, { version: "2" })))
  yield* pass("20 seconds")
  expect(yield* counts(host)).toEqual({ x: 2 })
}))

const also = Plugin.handoff({ ...spec, alsoOn: ["restart", "reconfigure"] })
/** One whose configuration has a field that it takes over while it runs, and one that it does not. */
const Config = Schema.Struct({ live: Schema.Finite, fixed: Schema.Finite })
const configured = (handoff: Plugin.Handoff<Counts>, more: More = {}): Plugin.Any => ({ ...counter(handoff, more), config: Config, volatile: ["live"] })
const source = { options: { config: () => Effect.succeed({ live: 1, fixed: 1 }) } }

it.effect("BEH-BR-353: with `alsoOn` the state goes along with a `restart`, and with a `reconfigure` that starts the plugin anew", () => Effect.gen(function* () {
  const built: Array<unknown> = [], build = untyped<Effect.Effect<void>>(Effect.flatMap(Plugin.Config<typeof Config.Type>(), ({ current }) => Effect.map(current, (config) => { built.push(config) })))
  const { host, lost, records } = yield* counting(configured(also, { build }), source), handle = host.plugin("counter")
  yield* handle.restart(by("again"))
  const all = yield* next(records)
  expect(all.map(told)).toEqual(["restart counter requested", "system-stop counter >starting", "restart counter completed", "handoff counter >active", "system-start counter >active"])
  expect(the(all.find(({ operation }) => operation === "handoff"))).toMatchObject({ causationId: the(all[0]).recordId, correlationId: "again" })
  yield* handle.reconfigure({ config: { live: 1, fixed: 2 } })
  expect([yield* counts(host), handoffs(yield* next(records)), built]).toEqual([{ x: 2 }, ["imported"], [{ live: 1, fixed: 1 }, { live: 1, fixed: 1 }, { live: 1, fixed: 2 }]])
  // Nothing stops, so there is nothing to hand on.
  yield* handle.reconfigure({ config: { live: 2, fixed: 2 }, cold: true })
  expect([yield* counts(host), handoffs(yield* next(records)), yield* lost, built.length]).toEqual([{ x: 2 }, [], ["imported", "imported"], 3])
}))

it.effect("BEH-BR-353: a call that `alsoOn` does not list, and a plugin that stops or starts for another reason, hand nothing on", () => Effect.gen(function* () {
  const only = (on: Plugin.HandoffOccasion) => configured(Plugin.handoff({ ...spec, alsoOn: [on] }), { requires: [A] })
  for (const [on, other] of [["restart", "reconfigure"], ["reconfigure", "restart"]] as const) for (const cold of [false, true]) {
    const { host, records } = yield* counting(only(on), { ...source, more: [service("a", A, [])] }), handle = host.plugin("counter")
    yield* other === "restart" ? handle.restart({ cold }) : handle.reconfigure({ config: { live: 1, fixed: 2 }, cold })
    expect([yield* counts(host), handoffs(yield* next(records))]).toEqual([{}, []])
    yield* add(host)
    yield* host.plugin("a").restart({ cold })
    expect([yield* counts(host), handoffs(yield* next(records))]).toEqual([{}, []])
  }
  const { host, records } = yield* counting(counter(also, { requires: [A] }), { more: [service("a", A, [])] }), handle = host.plugin("counter")
  yield* host.plugin("a").disable()
  yield* handle.restart({ cold: true, onFailure: "report" })
  yield* host.plugin("a").enable()
  expect([yield* counts(host), handoffs(yield* next(records))]).toEqual([{}, []])
}))

it.effect("BEH-BR-350, 353: with `cold` nothing is exported, which is on record as what the call asked for, and no event tells of it", () => Effect.gen(function* () {
  const ran: Array<string> = [], watched = Plugin.handoff({ ...spec, alsoOn: ["restart", "reconfigure"], export: Effect.tap(exporting, () => Effect.sync(() => { ran.push("export") })) })
  for (const what of ["replace", "restart", "reconfigure"] as const) {
    const asked: Array<OperationRequest> = [], gate = OperationGate.of({ authorize: (request) => Effect.sync(() => { asked.push(request) }) })
    const { host, lost, records } = yield* Effect.provideService(counting(configured(watched), source), OperationGate, gate), handle = host.plugin("counter"), how = { cold: true, ...by("c") }
    asked.length = 0
    yield* what === "replace" ? handle.replace(configured(watched, { version: "2" }), { configFrom: "source", ...how }) : what === "restart" ? handle.restart(how) : handle.reconfigure({ config: { live: 1, fixed: 2 }, ...how })
    const all = yield* next(records)
    const fields = what === "reconfigure" ? " {fixed}" : ""
    expect(all.map(told)).toEqual([`${what} counter requested${fields}`, "handoff counter >stopping", "system-stop counter >starting", `${what} counter completed${fields}`, "system-start counter >active"])
    expect(all.map(({ cold }) => cold)).toEqual([true, true, undefined, true, undefined])
    expect(the(all[1])).toMatchObject({ causationId: the(all[0]).recordId, correlationId: "c" })
    expect(all[1]).not.toHaveProperty("error")
    expect([yield* counts(host), yield* lost, asked.map(({ cold }) => cold)]).toEqual([{}, [], [true]])
    yield* handle.restart({ cold: false })
    expect([asked.at(-1), ...(yield* next(records)).filter(({ operation }) => operation === "restart")].map((x) => "cold" in the(x))).toEqual([false, false, false])
  }
  expect(ran).toEqual(["export", "export", "export"])
}))

it.effect("BEH-BR-353: `cold` is on the record of a call that is rejected, and changes nothing for a plugin without a handoff", () => Effect.gen(function* () {
  const refusing = OperationGate.of({ authorize: ({ cold }) => cold ? Effect.fail(new GateRefused({ reason: "no" })) : Effect.void })
  const refused = yield* Effect.provideService(counting(), OperationGate, refusing)
  expect(yield* Effect.flip(refused.host.plugin("counter").restart({ cold: true }))).toMatchObject({ _tag: "OperationRejected" })
  expect((yield* next(refused.records)).map(({ cold, phase }) => [phase, cold])).toEqual([["rejected", true]])
  const { host, records } = yield* counting(counter())
  yield* host.plugin("counter").restart({ cold: true })
  expect([yield* counts(host), handoffs(yield* next(records))]).toEqual([{}, []])
}))

it.effect("BEH-BR-351: a call with `cold` makes an end of a state that is on its way, whatever comes after it", () => Effect.gen(function* () {
  for (const during of ["the export", "the build", "a build that fails", "the wait for a place"] as const) for (const [what, after] of [["replace", false], ["replace", true], ["restart", false], ["reconfigure", false], ["reconfigure", true]] as const) {
    // These do not overtake a `replace`.
    if (during === "the export" && what !== "replace") continue
    const { go, here, until } = yield* halting, open = yield* Deferred.make<void>()
    let builds = 0
    const old = during === "the export" ? Plugin.handoff({ ...spec, export: Effect.andThen(until, exporting) }) : plain
    const build = Effect.suspend(() => ++builds > 1 || !during.includes("build") ? Effect.void : during === "the build" ? until : Effect.andThen(until, Effect.fail("no")))
    const { host, lost, records } = yield* counting(configured(old), { options: { ...source.options, ...(during === "the wait for a place" && { limits: { concurrency: 1 } }) } }), handle = host.plugin("counter")
    if (during === "the wait for a place") yield* host.install(rising("b", B, Deferred.await(open)), { onFailure: "report" })
    const calls: Array<Fiber.Fiber<unknown>> = [yield* fork(Effect.exit(replace(host, configured(plain, { version: "2", build }))))]
    if (during !== "the wait for a place") yield* here
    const again = (name: string, fixed: number, cold: boolean): Effect.Effect<unknown, unknown> => what === "replace" ? handle.replace(configured(plain, { version: name }), { configFrom: "source", onFailure: "report", cold, ...by(name) })
      : what === "restart" ? handle.restart({ cold, onFailure: "report", ...by(name) }) : handle.reconfigure({ config: { live: 1, fixed }, cold, onFailure: "report", ...by(name) })
    calls.push(yield* fork(Effect.exit(again("cold", 2, true))))
    // It wants the state, and comes too late for it.
    if (after) calls.push(yield* fork(Effect.exit(again("late", 3, false))))
    yield* go
    yield* Deferred.succeed(open, undefined)
    for (const call of calls) yield* Fiber.join(call)
    yield* host.awaitIdle()
    const all = yield* next(records), asked = the(all.find(({ correlationId, phase }) => correlationId === "cold" && phase === "requested"))
    expect([during, what, states(yield* host.snapshot).counter, yield* counts(host), yield* lost, handoffs(all)]).toEqual([during, what, "active", {}, [], ["left behind"]])
    expect(the(all.find(({ operation }) => operation === "handoff"))).toMatchObject({ correlationId: "cold", causationId: asked.recordId })
    expect(all.find((x) => x.correlationId === "cold" && x.phase === "completed")?.noop).toBeUndefined()
  }
}))

it.effect("BEH-BR-351, 353: a call with `cold` that is refused leaves the state to whoever is to have it", () => Effect.gen(function* () {
  const { go, here, until } = yield* halting, { host, lost } = yield* counting(counter(Plugin.handoff({ ...spec, export: Effect.andThen(until, exporting) })))
  const call = yield* fork(replace(host, counter(plain, { version: "2" })))
  yield* here
  const error = yield* Effect.flip(host.plugin("counter").restart({ cold: true }))
  expect(error).toMatchObject({ _tag: "Conflict", pending: "replace" })
  expect(error).not.toHaveProperty("reason")
  yield* go
  yield* Fiber.join(call)
  yield* host.awaitIdle()
  expect([yield* counts(host), yield* lost]).toEqual([{ x: 2 }, ["imported"]])
}))

it.effect("BEH-BR-351: a second call with `cold` has nothing more to give up", () => Effect.gen(function* () {
  const { go, here, until } = yield* halting, { host, records } = yield* counting(counter(Plugin.handoff({ ...spec, export: Effect.andThen(until, exporting) })))
  const calls = [yield* fork(Effect.exit(replace(host, counter(plain, { version: "2" }))))]
  yield* here
  for (const name of ["one", "two"]) calls.push(yield* fork(Effect.exit(host.plugin("counter").replace(counter(plain, { version: name }), { configFrom: "source", cold: true, ...by(name) }))))
  yield* go
  for (const call of calls) yield* Fiber.join(call)
  expect((yield* next(records)).filter(({ operation }) => operation === "handoff").map(({ cold, correlationId }) => [correlationId, cold])).toEqual([["one", true]])
}))

it.effect("BEH-BR-346, 353: an operation that takes up a stop of the host's own hands nothing on, and leaves nothing behind", () => Effect.gen(function* () {
  for (const cold of [true, false]) {
    const { host, records } = yield* counting(counter(also, { requires: [A] }), { more: [service("a", A, [])] }), open = yield* Deferred.make<void>()
    const inUse = yield* fork(host.use(Counts, () => Deferred.await(open)))
    yield* fork(Effect.exit(host.plugin("a").restart({ drain: "1 second", onDrainTimeout: "park" })))
    yield* pass("1 second")
    const call = yield* fork(Effect.exit(host.plugin("counter").restart({ cold, onFailure: "report" })))
    yield* Deferred.succeed(open, undefined)
    yield* Fiber.join(inUse)
    yield* Fiber.join(call)
    expect(handoffs(yield* next(records))).toEqual([])
  }
}))

it.effect("BEH-BR-351: until the export begins, the operation that the stop is for by then decides", () => Effect.gen(function* () {
  for (const last of [true, false]) {
    const { host, lost, records } = yield* counting(), open = yield* Deferred.make<void>()
    const inUse = yield* fork(host.use(Counts, () => Deferred.await(open)))
    const calls = [yield* fork(Effect.exit(replace(host, counter(plain, { version: "2" }))))]
    for (const cold of [!last, last]) calls.push(yield* fork(Effect.exit(host.plugin("counter").replace(counter(plain, { version: `3 ${cold}` }), { configFrom: "source", cold, ...by(String(cold)) }))))
    yield* Deferred.succeed(open, undefined)
    yield* Fiber.join(inUse)
    for (const call of calls) yield* Fiber.join(call)
    expect([yield* counts(host), yield* lost, (yield* next(records)).filter(({ operation }) => operation === "handoff").map(({ cold, correlationId }) => [correlationId, cold])])
      .toEqual(last ? [{}, [], [["true", true]]] : [{ x: 2 }, ["imported"], [["false", undefined]]])
  }
}))

it.effect("BEH-BR-353: a call joins one in flight only with the same `cold`, and the one in flight goes on", () => Effect.gen(function* () {
  for (const cold of [true, false]) for (const parked of [true, false]) {
    const { host, records } = yield* counting(configured(also), source), handle = host.plugin("counter"), open = yield* Deferred.make<void>()
    const inUse = yield* fork(host.use(Counts, () => Deferred.await(open))), first = yield* fork(Effect.exit(handle.restart({ cold, drain: "1 second", onDrainTimeout: "park" })))
    if (parked) yield* pass("1 second")
    expect(yield* handle.inspect).toMatchObject({ parked, pending: { operation: "restart", cold } })
    for (const other of [handle.restart({ cold: !cold }), handle.reconfigure({ config: { live: 1, fixed: 2 }, cold: !cold })]) {
      const error = yield* Effect.flip(other)
      expect(error).toMatchObject({ _tag: "Conflict", pending: "restart", reason: "cold-mismatch" })
      expect(error.message).toBe("not possible for plugin counter now: a call of `restart` is not done yet, and only one of the two is to be `cold` (restart, cold-mismatch)")
    }
    expect(yield* handle.inspect).toMatchObject({ parked, pending: { operation: "restart", cold } })
    const second = yield* fork(handle.reconfigure({ config: { live: 1, fixed: 2 }, cold }))
    yield* Deferred.succeed(open, undefined)
    yield* Fiber.join(inUse)
    yield* Effect.flatten(Fiber.join(second))
    yield* Fiber.join(first)
    expect([yield* counts(host), handoffs(yield* next(records))]).toEqual(cold ? [{}, ["left behind"]] : [{ x: 2 }, ["imported"]])
  }
}))

it.effect("BEH-BR-353: another refusal than that of a different `cold` has no reason", () => Effect.gen(function* () {
  const { host } = yield* counting(counter(also)), handle = host.plugin("counter")
  yield* handle.disable()
  const error = yield* Effect.flip(handle.restart({ cold: true }))
  expect(error).toMatchObject({ _tag: "Conflict", pending: "disabled" })
  expect(error).not.toHaveProperty("reason")
}))

it.effect("BEH-BR-353: a list with `cold` gives it to each of its changes, and to those that take them back", () => Effect.gen(function* () {
  for (const cold of [true, false]) {
    const { host, records } = yield* counting(configured(also), source), versions = { 1: configured(also), 2: configured(also, { version: "2" }), 3: configured(also, { version: "3" }) }, entry = (version: keyof typeof versions, fixed: number) => ({ plugin: versions[version], config: { live: 1, fixed } }), list = (...all: ReadonlyArray<DesiredPlugin>) => host.reconcile("l", all, { cold, onFailure: "undo" })
    yield* host.plugin("counter").remove()
    yield* list(entry(1, 1))
    yield* add(host)
    yield* next(records)
    const told = Effect.map(next(records), (all) => all.filter(({ phase, target }) => target?.id === "counter" && phase !== "system").map(({ cold, operation, phase }): ReadonlyArray<unknown> => [operation, phase, cold]).concat(handoffs(all).map((x) => [x])))
    const both = (operation: string) => [[operation, "requested", cold || undefined], [operation, "completed", cold || undefined]], end = [[cold ? "left behind" : "imported"]]
    yield* list(entry(1, 2))
    expect([yield* counts(host), yield* told]).toEqual([cold ? {} : { x: 1 }, [...both("reconfigure"), ...end]])
    yield* list(entry(2, 2))
    expect([yield* counts(host), yield* told]).toEqual([cold ? {} : { x: 1 }, [...both("replace"), ...end]])
    // The second one fails, so the first is taken back.
    yield* Effect.flip(list(entry(3, 2), { plugin: Plugin.fromLayer({ id: "bad" }, () => Layer.effectDiscard(Effect.fail("no"))) }))
    expect([(yield* host.plugin("counter").inspect).meta?.version, yield* counts(host), yield* told]).toEqual(["2", cold ? {} : { x: 1 }, [...both("replace"), ...both("replace"), ...end, ...end]])
  }
}))

it.effect("BEH-BR-319, 353: a plan has the `cold` that it was made with, and holds for no other", () => Effect.gen(function* () {
  const { host } = yield* counting(), desired = [{ plugin: counter(plain, { version: "2" }) }]
  const made = yield* host.plan("l", desired, { cold: true })
  expect([made.cold, (yield* host.plan("l", desired)).cold]).toEqual([true, false])
  expect(yield* Effect.flip(host.reconcile("l", desired, { expect: made }))).toMatchObject({ _tag: "PlanStale", mismatches: [{ reason: "cold was true and is false" }] })
  yield* Effect.exit(host.reconcile("l", desired, { expect: made, cold: true }))
}))

it.effect("BEH-BR-049, 353: the way back of a `replace` with `cold` is cold too", () => Effect.gen(function* () {
  for (const cold of [true, false]) {
    const both = counter(plain), old: Plugin.Any = { ...both, provides: [Counts, C], build: Layer.merge(untyped<Layer.Layer<unknown>>(both.build), Layer.succeed(C, "c")) }, { host, records } = yield* counting(old)
    // It runs, and lacks what the other one needs: so that it is a run with a state of its own that goes back.
    yield* host.install(service("user", B, [C]))
    yield* next(records)
    expect(yield* Effect.flip(host.plugin("counter").replace(counter(plain, { version: "2" }), { configFrom: "source", rollback: old, cold }))).toMatchObject({ _tag: "ReplaceRolledBack" })
    const all = yield* next(records)
    expect([all.filter(({ operation, phase }) => operation === "replace" && phase !== "system").map((x) => x.cold), handoffs(all)]).toEqual([Array.from({ length: 4 }, () => cold || undefined), cold ? ["left behind", "left behind"] : ["imported", "imported"]])
  }
}))

it.effect("BEH-BR-351: a host that closes during an export that nobody wants any more tells nothing else of it", () => Effect.gen(function* () {
  const { here, until } = yield* halting, { host, records } = yield* counting(counter(Plugin.handoff({ ...spec, export: Effect.andThen(until, Effect.never) })))
  yield* fork(Effect.exit(replace(host, counter(plain, { version: "2" }))))
  yield* here
  yield* fork(Effect.exit(host.plugin("counter").replace(counter(plain, { version: "3" }), { configFrom: "source", cold: true })))
  yield* host.shutdown()
  expect(handoffs(yield* next(records))).toEqual(["left behind"])
}))

it.effect("URS-BR-040: a plugin that is replaced while it is in use hands on all that was counted", () => Effect.gen(function* () {
  const { host, records } = yield* counting()
  let asked = 0, going = true
  // Each waits for the plugin while that is exchanged.
  const caller = Effect.gen(function* () { while (going) { yield* host.use(Counts, ({ add }) => add("load"), { waitFor: "1 minute" }); asked++; yield* Effect.yieldNow } })
  const callers = yield* Effect.forEach([1, 2, 3, 4], () => Effect.forkChild(caller))
  for (let version = 2; version < 12; version++) {
    yield* settle
    yield* replace(host, counter(plain, { version: String(version) }))
    yield* host.awaitIdle()
  }
  yield* settle
  going = false
  for (const fiber of callers) expect(Exit.isSuccess(yield* Fiber.await(fiber))).toBe(true)
  expect(asked).toBeGreaterThan(100)
  expect(yield* counts(host)).toEqual({ x: 2, load: asked })
  expect(handoffs(yield* next(records))).toEqual(Array.from({ length: 10 }, () => "imported"))
}))

const Steps = Arbitrary.array(Arbitrary.schema(Schema.Struct({
  /** Of those that it can be given to. */
  cold: Schema.Boolean,
  op: Schema.Literals(["replace", "restart", "disable", "enable", "remove", "restart a"]), waits: Schema.Literals(["no", "a little", "until all is at rest"]),
  /** Of what it puts in place, if it is a `replace`. */
  build: Schema.Literals(["good", "fails"]), import: Schema.Literals(["good", "fails"]),
  /** Of a `replace`: the call names what comes back if that does not stand. */
  rollback: Schema.Boolean
})), { maxLength: 16 })
it.effect.prop("INV-BR-045: whatever is done to a plugin, each state that it exports gets to one run at most, and has one record", [Steps], ([steps]) => Effect.gen(function* () {
  let states = 0, refused = 0, isLatest = true
  const exported: Array<number> = [], got: Array<number> = [], sink = audit(), meanwhile = Effect.andThen(Effect.yieldNow, settle)
  const made = (step?: typeof steps[number]) => counter(Plugin.handoff({
    version: "1", schema: Schema.Finite, alsoOn: ["restart"], export: Effect.andThen(meanwhile, Effect.sync(() => { exported.push(++states); return states })),
    import: (state) => Effect.andThen(meanwhile, Effect.suspend(() => {
      // No run has served since it was exported.
      isLatest &&= state === states
      if (step?.import === "fails") return Effect.sync(() => { refused++ }).pipe(Effect.andThen(Effect.fail("no")))
      got.push(state)
      return Effect.void
    }))
  }), { requires: [A], build: Effect.andThen(meanwhile, step?.build === "fails" ? Effect.fail("no") : Effect.void) })
  const { close, host } = yield* sink.wired(installed([service("a", A, []), made()])), handle = host.plugin("counter")
  for (const step of steps) {
    const call: Effect.Effect<unknown, unknown> = step.op === "replace" && step.rollback ? handle.replace(made(step), { configFrom: "source", rollback: made(), cold: step.cold })
      : step.op === "replace" ? handle.replace(made(step), { configFrom: "source", onFailure: "report", cold: step.cold }) : step.op === "restart" ? handle.restart({ cold: step.cold, onFailure: "report" }) : step.op === "restart a" ? host.plugin("a").restart({ onFailure: "report" })
      : step.op === "remove" ? Effect.andThen(handle.remove(), host.install(made(step), { onFailure: "report" })) : step.op === "disable" ? handle.disable() : handle[step.op]({ onFailure: "report" })
    yield* Effect.forkDetach(Effect.exit(call), { startImmediately: true })
    if (step.waits === "a little") yield* Effect.yieldNow
    if (step.waits === "until all is at rest") yield* host.awaitIdle()
  }
  yield* close
  const all = yield* next(sink.records), outcomes = handoffs(all)
  // The close can cut one export short, which is on record too.
  const cut = outcomes.filter((x) => x !== "left behind").length - exported.length
  // One that an import has refused may go back to the version before, which has a record of its own.
  expect(cut).toBeLessThanOrEqual(1 + (steps.some(({ rollback }) => rollback) ? refused : 0))
  // A call for a cold start that came after the export had begun has the one record of that.
  expect(cut).toBeGreaterThanOrEqual(-outcomes.filter((x) => x === "left behind").length)
  // Each is the doing of one call that asked for it.
  const cold = new Set(all.flatMap((x) => x.cold && x.phase === "requested" ? [x.recordId] : [])), behind = all.flatMap((x) => x.operation === "handoff" && x.cold ? [x.causationId] : [])
  expect(behind.every((id) => id !== undefined && cold.has(id)) && new Set(behind).size === behind.length).toBe(true)
  expect([new Set(got).size, isLatest]).toEqual([got.length, true])
  // What an import has ended with is there, or its run broke or was cut short.
  expect(outcomes.filter((x) => x === "imported").length).toBeLessThanOrEqual(got.length)
  expect(got.every((state) => exported.includes(state))).toBe(true)
}), { timeout: 30_000, arbitrary: { runs: 100, size: 16 } })

it("BEH-BR-345: a handoff that is not one is refused with the definition", () => {
  const given = (more: object) => problemOf({ ...counter(plain), handoff: untyped<Plugin.Handoff<unknown>>({ ...plain, ...more }) })
  expect(given({})).toBeUndefined()
  expect([
    problemOf({ ...counter(), handoff: untyped<Plugin.Handoff<unknown>>("x") }), given({ version: "" }), given({ schema: {} }), given({ export: 1 }), given({ import: 1 }), given({ upgrades: 1 }),
    given({ upgrades: { "0": 1 } }), given({ upgrades: { "1": () => Effect.void } }), given({ accepts: ["1"] }), given({ alsoOn: ["remove"] }), given({ alsoOn: ["restart", "restart"] }), given({ alsoOn: "restart" })
  ]).toEqual([
    "handoff is not one: make it with Plugin.handoff", "the version of its handoff is not a text, or an empty one", "the schema of its handoff is not one", "the export of its handoff is not an Effect", "the import of its handoff is not a function",
    "the upgrades of its handoff are not functions by version", `the upgrade of its handoff from "0" is not a function`, "its handoff has an upgrade from its own version", `in its handoff the field "accepts" is none of alsoOn, export, import, schema, upgrades, version`,
    ...Array.from({ length: 3 }, () => `the alsoOn of its handoff is not a list of "restart" and "reconfigure", each once at most`)
  ])
})

// ---- the version that a call brings back
const bad = Plugin.fromLayer({ id: "bad" }, () => Layer.effectDiscard(Effect.fail("no")))
let itsRuntime: Plugin.RuntimeShape | undefined
const selfBroken = counter(Plugin.handoff({ ...spec, import: () => Effect.suspend(() => the(itsRuntime).reportFailure(Cause.fail("broken"))) }), { version: "2", build: untyped<Effect.Effect<void>>(Effect.map(Plugin.Runtime, (given) => { itsRuntime = given })) })
/** How the new version can fail, what the old one has then, and what is told of the state. */
const ways: ReadonlyArray<readonly [string, Plugin.Any, Readonly<Record<string, number>>, ReadonlyArray<string>]> = [
  ["its build fails", counter(plain, { version: "2", build: Effect.fail("no") }), { x: 2 }, ["imported"]],
  ["its build fails, and it has no handoff", counter(undefined, { version: "2", build: Effect.fail("no") }), { x: 2 }, ["imported"]],
  ["its import fails", counter(Plugin.handoff({ ...spec, import: () => Effect.fail("no") }), { version: "2" }), { x: 2 }, ["HandoffImportFailed", "imported"]],
  ["it reports itself broken during the import", selfBroken, { x: 2 }, ["HandoffAbandoned", "imported"]],
  ["it lacks a service", counter(plain, { version: "2", requires: [B] }), { x: 2 }, ["imported"]]
]
for (const [why, young, left, said] of ways) for (const by of ["rollback", "list"] as const) it.effect(`BEH-BR-352: the old version has its state back when ${why}, by a ${by}`, () => Effect.gen(function* () {
  const old = counter(plain), { host, lost, records } = yield* counting(old)
  if (by === "rollback") yield* Effect.flip(host.plugin("counter").replace(young, { configFrom: "source", rollback: old }))
  else {
    yield* Effect.exit(host.plugin("counter").remove())
    yield* host.reconcile("l", [{ plugin: old }])
    yield* add(host); yield* add(host)
    yield* lost; yield* next(records)
    yield* Effect.flip(host.reconcile("l", [{ plugin: young }], { onFailure: "undo" }))
  }
  yield* host.awaitIdle()
  expect([(yield* host.plugin("counter").inspect).meta?.version, yield* counts(host), handoffs(yield* next(records)), (yield* lost).slice(-said.length)]).toEqual(["1", left, said, said])
}))

it.effect("BEH-BR-352: a new version that went up cold, and is taken back, hands on what it has", () => Effect.gen(function* () {
  const old = counter(plain), { host, records } = yield* counting(), list = (...plugins: ReadonlyArray<Plugin.Any>) => host.reconcile("l", plugins.map((plugin) => ({ plugin })), { onFailure: "undo" })
  yield* host.plugin("counter").remove()
  yield* list(old)
  yield* add(host)
  yield* next(records)
  // It reads no version but its own, so it begins without the state: what the old one had is not for anybody after that.
  yield* Effect.flip(list(counter(Plugin.handoff({ ...spec, version: "9" }), { version: "2" }), bad))
  expect([yield* counts(host), handoffs(yield* next(records))]).toEqual([{}, ["HandoffVersionUnaccepted", "HandoffVersionUnaccepted"]])
}))

it.effect("BEH-BR-352: the state goes with the call that could have brought the old version back", () => Effect.gen(function* () {
  const old = counter(plain), { host, lost, records } = yield* counting(old), open = yield* Deferred.make<void>()
  const call = yield* fork(Effect.exit(host.plugin("counter").replace(counter(plain, { version: "2", build: Deferred.await(open) }), { configFrom: "source", rollback: old })))
  yield* settle
  // Another call is there first, with a version that has no use for the state.
  const other = yield* fork(Effect.exit(replace(host, counter(undefined, { version: "3" }))))
  yield* Deferred.succeed(open, undefined)
  yield* Fiber.join(call); yield* Fiber.join(other)
  yield* host.awaitIdle()
  expect([yield* counts(host), handoffs(yield* next(records)), yield* lost]).toEqual([{}, ["HandoffAbandoned"], ["HandoffAbandoned"]])
}))

it.effect("BEH-BR-352: a `replace` with `cold` brings the old version back without its state", () => Effect.gen(function* () {
  const old = counter(plain), { host, records } = yield* counting(old)
  yield* Effect.flip(host.plugin("counter").replace(counter(plain, { version: "2", build: Effect.fail("no") }), { configFrom: "source", rollback: old, cold: true }))
  expect([yield* counts(host), handoffs(yield* next(records))]).toEqual([{}, ["left behind"]])
}))

/** One whose gate answers a way back with `undone`. */
const askedBack = (old: Plugin.Any, undone: Effect.Effect<void, GateRefused>) =>
  Effect.provideService(counting(old), OperationGate, OperationGate.of({ authorize: ({ undo }) => undo ? undone : Effect.void }))

it.effect("BEH-BR-352: a state that waited for a way back which the gate refuses goes with the call", () => Effect.gen(function* () {
  const old = counter(plain), { host, lost, records } = yield* askedBack(old, Effect.fail(new GateRefused({ reason: "no" })))
  expect(yield* Effect.flip(host.plugin("counter").replace(counter(plain, { version: "2", build: Effect.fail("no") }), { configFrom: "source", rollback: old }))).toMatchObject({ _tag: "ReplaceRolledBack", rollback: { state: "failed" } })
  expect([states(yield* host.snapshot), handoffs(yield* next(records)), yield* lost]).toEqual([{ counter: "failed" }, ["HandoffAbandoned"], ["HandoffAbandoned"]])
}))

it.effect("BEH-BR-352: so does one that waited for a list to take its change back", () => Effect.gen(function* () {
  const old = counter(plain), { host, lost } = yield* askedBack(old, Effect.fail(new GateRefused({ reason: "no" })))
  yield* host.plugin("counter").remove()
  yield* host.reconcile("l", [{ plugin: old }])
  expect(yield* lost).toEqual([])
  expect(yield* Effect.flip(host.reconcile("l", [{ plugin: counter(plain, { version: "2", build: Effect.fail("no") }) }], { onFailure: "undo" }))).toMatchObject({ _tag: "PartialApply" })
  expect([states(yield* host.snapshot), yield* lost]).toEqual([{ counter: "failed" }, ["HandoffAbandoned"]])
}))

it.effect("BEH-BR-352: once the new version has gone up without the state, that is gone, though the list goes on", () => Effect.gen(function* () {
  const old = counter(plain), { host, lost } = yield* counting(old), hold = yield* Deferred.make<void>()
  yield* host.plugin("counter").remove()
  yield* host.reconcile("l", [{ plugin: old }])
  yield* add(host)
  const call = yield* fork(Effect.exit(host.reconcile("l", [{ plugin: counter(undefined, { version: "2" }) }, { plugin: rising("b", B, Effect.andThen(Deferred.await(hold), Effect.die("no"))) }], { onFailure: "undo" })))
  yield* settle
  expect([states(yield* host.snapshot), yield* lost]).toEqual([{ counter: "active", b: "starting" }, ["HandoffAbandoned"]])
  yield* Deferred.succeed(hold, undefined)
  yield* Fiber.join(call)
  yield* host.awaitIdle()
  expect([(yield* host.plugin("counter").inspect).meta?.version, yield* counts(host), yield* lost]).toEqual(["1", {}, ["HandoffAbandoned"]])
}))

it.effect("BEH-BR-352: the state that waits for a way back is not for a third version, though it could read it", () => Effect.gen(function* () {
  const answer = yield* Deferred.make<void>(), old = counter(plain), { host, lost } = yield* askedBack(old, Deferred.await(answer))
  const call = yield* fork(Effect.exit(host.plugin("counter").replace(counter(plain, { version: "2", build: Effect.fail("no") }), { configFrom: "source", rollback: old })))
  yield* settle
  expect([states(yield* host.snapshot), yield* lost]).toEqual([{ counter: "failed" }, []])
  yield* replace(host, counter(plain, { version: "3" }))
  yield* Deferred.succeed(answer, undefined)
  yield* Fiber.join(call)
  yield* host.awaitIdle()
  expect([(yield* host.plugin("counter").inspect).meta?.version, yield* counts(host), yield* lost]).toEqual(["3", {}, ["HandoffAbandoned"]])
}))

// ---- steps that `make` returns
it.effect("BEH-BR-345: `make` gives the state to the handoff alone: no service shows it, and no warning", () => Effect.gen(function* () {
  const tally = (version: string) => Plugin.define({ id: "counter", provides: { counts: Counts }, meta: { version }, handoff: { version: "1", schema: Schema.Struct({ counts: Schema.Record(Schema.String, Schema.Finite) }) } }, () => Effect.sync(() => {
    let counts: Readonly<Record<string, number>> = {}
    return {
      counts: { add: (name) => Effect.sync(() => { counts = { ...counts, [name]: (counts[name] ?? 0) + 1 } }), all: Effect.sync(() => counts), restore: () => Effect.die("not for the handoff") },
      handoff: { export: Effect.sync(() => ({ counts })), import: (state: typeof State.Type) => Effect.sync(() => { counts = state.counts }) }
    }
  }))
  const { layer, lines } = logged()
  yield* Effect.gen(function* () {
    const { host, records } = yield* counting(tally("1"))
    yield* Effect.flip(host.plugin("counter").replace(counter(undefined, { version: "2", build: Effect.fail("no") }), { configFrom: "source", rollback: tally("1") }))
    yield* replace(host, tally("3"))
    yield* host.awaitIdle()
    expect([yield* counts(host), handoffs(yield* next(records))]).toEqual([{ x: 2 }, ["imported", "imported"]])
  }).pipe(Effect.provide(layer))
  expect(lines.filter((line) => line.includes("OwnSteps"))).toEqual([])
}))

it.effect("BEH-BR-345: a plugin whose `make` returns no steps, or not both, does not start, and neither does one that gives their name to a service", () => Effect.gen(function* () {
  const handoff = { version: "1", schema: Schema.Finite }, steps = { export: Effect.succeed(1), import: () => Effect.void }, counts = { add: () => Effect.void, all: Effect.succeed({}), restore: () => Effect.void }
  const why = Effect.fnUntraced(function* (provides: object, made: object) {
    const def = Plugin.define(untyped<{ readonly id: "p" }>({ id: "p", provides, handoff }), untyped<() => Effect.Effect<void>>(() => Effect.succeed(made))), { host } = yield* closable()
    yield* host.install(def, { onFailure: "report" })
    yield* host.awaitIdle()
    return the((yield* host.snapshot).plugins[0])
  })
  const lacking = { state: "failed", failure: { phase: "activation", code: "NotProvided", message: "`make` did not return `export` and `import` of its handoff, as `handoff`" } }
  for (const handed of [{}, { handoff: { export: steps.export } }, { handoff: { ...steps, import: 1 } }]) expect(yield* why({}, handed)).toMatchObject(lacking)
  expect(yield* why({}, { handoff: steps })).toMatchObject({ state: "active" })
  expect(yield* why({ handoff: Counts }, { handoff: counts })).toMatchObject({ state: "failed", failure: { code: "NotProvided" } })
}))
