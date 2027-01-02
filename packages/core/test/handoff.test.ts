// The state that a plugin hands to the run that takes its place (references/core behaviour 34).
import { expect } from "@effect/vitest"
import { Arbitrary, Cause, Context, Deferred, Effect, Exit, Fiber, Layer, Option, Schema, Stream } from "effect"
import { type AuditRecord, type Bridger, CurrentActor, CurrentCorrelation, type HostEvent, Manifest, Plugin } from "../src/index.js"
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
const handoffs = (records: ReadonlyArray<AuditRecord>) => records.filter(({ operation }) => operation === "handoff").map(({ error }) => error?._tag ?? "imported")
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
  op: Schema.Literals(["replace", "restart", "disable", "enable", "remove", "restart a"]), waits: Schema.Literals(["no", "a little", "until all is at rest"]),
  /** Of what it puts in place, if it is a `replace`. */
  build: Schema.Literals(["good", "fails"]), import: Schema.Literals(["good", "fails"])
})), { maxLength: 16 })
it.effect.prop("INV-BR-045: whatever is done to a plugin, each state that it exports gets to one run at most, and has one record", [Steps], ([steps]) => Effect.gen(function* () {
  let states = 0
  const exported: Array<number> = [], got: Array<number> = [], sink = audit(), meanwhile = Effect.andThen(Effect.yieldNow, settle)
  const made = (step?: typeof steps[number]) => counter(Plugin.handoff({
    version: "1", schema: Schema.Finite, export: Effect.andThen(meanwhile, Effect.sync(() => { exported.push(++states); return states })),
    import: (state) => Effect.andThen(meanwhile, Effect.suspend(() => { got.push(state); return step?.import === "fails" ? Effect.fail("no") : Effect.void }))
  }), { requires: [A], build: Effect.andThen(meanwhile, step?.build === "fails" ? Effect.fail("no") : Effect.void) })
  const { close, host } = yield* sink.wired(installed([service("a", A, []), made()])), handle = host.plugin("counter")
  for (const step of steps) {
    const call: Effect.Effect<unknown, unknown> = step.op === "replace" ? handle.replace(made(step), { configFrom: "source", onFailure: "report" }) : step.op === "restart a" ? host.plugin("a").restart({ onFailure: "report" })
      : step.op === "remove" ? Effect.andThen(handle.remove(), host.install(made(step), { onFailure: "report" })) : step.op === "disable" ? handle.disable() : handle[step.op]({ onFailure: "report" })
    yield* Effect.forkDetach(Effect.exit(call), { startImmediately: true })
    if (step.waits === "a little") yield* Effect.yieldNow
    if (step.waits === "until all is at rest") yield* host.awaitIdle()
  }
  yield* close
  const outcomes = handoffs(yield* next(sink.records))
  // The close can cut one export short, which is on record too.
  const cut = outcomes.length - exported.length
  expect([0, 1]).toContain(cut)
  if (cut === 1) expect(outcomes.at(-1)).toBe("HandoffAbandoned")
  expect(new Set(got).size).toBe(got.length)
  // What an import had begun with is there, or that import failed, or its run broke or was cut short.
  expect(outcomes.filter((x) => x === "imported").length).toBeLessThanOrEqual(got.length)
  expect(got.every((state) => exported.includes(state))).toBe(true)
}), { timeout: 30_000, arbitrary: { runs: 100, size: 16 } })

it("BEH-BR-345: a handoff that is not one is refused with the definition", () => {
  const given = (more: object) => problemOf({ ...counter(plain), handoff: untyped<Plugin.Handoff<unknown>>({ ...plain, ...more }) })
  expect(given({})).toBeUndefined()
  expect([
    problemOf({ ...counter(), handoff: untyped<Plugin.Handoff<unknown>>("x") }), given({ version: "" }), given({ schema: {} }), given({ export: 1 }), given({ import: 1 }), given({ upgrades: 1 }),
    given({ upgrades: { "0": 1 } }), given({ upgrades: { "1": () => Effect.void } }), given({ accepts: ["1"] })
  ]).toEqual([
    "handoff is not one: make it with Plugin.handoff", "the version of its handoff is not a text, or an empty one", "the schema of its handoff is not one", "the export of its handoff is not an Effect", "the import of its handoff is not a function",
    "the upgrades of its handoff are not functions by version", `the upgrade of its handoff from "0" is not a function`, "its handoff has an upgrade from its own version", `in its handoff the field "accepts" is none of export, import, schema, upgrades, version`
  ])
})
