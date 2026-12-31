// Mistakes that nobody would hear of otherwise, and what cannot be done to others by mistake.
import { expect } from "@effect/vitest"
import { Cause, Context, Deferred, Effect, Exit, Fiber, Layer, Option, Schema, Stream } from "effect"
import { Bridger, Contract, CurrentActor, ContributionRegistry, Desired, HostLink, Interception, Manifest, Plugin, UnknownPlugin } from "../src/index.js"
import { A, ann, audit, B, broken, closable, containing, entry, errorOf, failureOf, fork, holding, id, installed, logged, pass, service, settle, states, the, untyped } from "./support.js"
import { it } from "./watched.js"

interface PrinterShape { readonly print: (text: string) => Effect.Effect<string>; readonly jobs: { readonly start: Effect.Effect<void> } }
class Printer extends Context.Service<Printer, PrinterShape>()("test/Printer") {}
const printer = Plugin.define({ id: "printer", provides: { printer: Printer } }, () => Effect.succeed({ printer: { print: (text: string) => Effect.succeed(text), jobs: { start: Effect.void } } }))
const tuned = Plugin.fromLayer({ id: "tuned", requires: [], provides: [], config: Schema.Struct({ port: Schema.Number, deep: Schema.optionalKey(Schema.Struct({ on: Schema.Boolean })) }) }, () => Layer.empty)
const warnings = (lines: ReadonlyArray<string>, about: string) => lines.filter((line) => line.includes(about))
/** Of a plugin that sleeps, with nothing but contributions. */
const asleep = (name: string, contributions: Manifest.PluginManifest["contributions"], load: Plugin.LazyOptions["load"] = Effect.never) =>
  Plugin.lazy({ manifest: { manifestVersion: 1, id: name, version: "1.0.0", provides: [], requires: [], ...(contributions && { contributions }) }, load })

it.effect("BEH-BR-282: nobody can change a service for the others, neither who uses it nor who wraps it", () => Effect.gen(function* () {
  const spoils = Interception.make({ id: "spoils", key: Printer, wrap: (real) => Object.assign(real, { print: () => Effect.succeed("spoilt") }) })
  const wraps = Interception.make({ id: "wraps", key: Printer, wrap: (real) => ({ ...real, print: (text) => Effect.map(real.print(text), (x) => `${x}!`) }) })
  const reads = (name: string, seen: Array<string>) => Plugin.define({ id: name, requires: [Printer] }, () => Effect.gen(function* () { seen.push(yield* (yield* Printer).print(name)) }))
  const seen: Array<string> = [], { host } = yield* installed([printer])
  yield* host.install(reads("bad", seen), { interceptions: [spoils], onFailure: "report" })
  yield* host.install(reads("good", seen), { interceptions: [wraps] })
  yield* host.install(reads("plain", seen))
  const { plugins } = yield* host.awaitIdle()
  expect(plugins.find((x) => x.id === "bad")).toMatchObject({ state: "failed", failure: { message: containing("print of a service cannot be replaced, as all who use the service would get that") } })
  expect(seen).toEqual(["good!", "plain"])
  expect(failureOf(yield* Effect.exit(host.use(Printer, (real) => Effect.sync(() => Reflect.set(real, "print", () => Effect.succeed("spoilt"))))))).toMatchObject({ message: containing("make a copy") })
  expect(yield* host.use(Printer, (real) => real.print("still"))).toBe("still")
}))

it.effect("BEH-BR-282: a service that somebody has kept is a defect that says so, once its plugin has stopped; work that it had begun too", () => Effect.gen(function* () {
  const { host } = yield* installed([printer]), kept = yield* host.use(Printer, Effect.succeed), begun = kept.print("late")
  expect(yield* kept.print("in time")).toBe("in time")
  yield* host.plugin("printer").remove()
  const ended = { _tag: "ServiceEnded", serviceId: "test/Printer", provider: id("printer") }
  expect(failureOf(yield* Effect.exit(Effect.suspend(() => kept.print("late"))))).toMatchObject(ended)
  expect(failureOf(yield* Effect.exit(begun))).toMatchObject(ended)
}))

it.effect("BEH-BR-282: so is a stream that somebody has kept, and what stands under one name of the service", () => Effect.gen(function* () {
  class Feed extends Context.Service<Feed, { readonly all: Stream.Stream<number>; readonly from: (n: number) => Stream.Stream<number>; readonly orders: { readonly count: Effect.Effect<number>; readonly get: (n: number) => Effect.Effect<number> }; readonly state: { seen: number; readonly see: () => void } }>()("test/Feed") {}
  const { host } = yield* installed([Plugin.define({ id: "feed", provides: { feed: Feed } }, () => Effect.succeed({ feed: {
    all: Stream.make(1, 2), from: (n: number) => Stream.make(n), orders: { count: Effect.succeed(3), get: (n: number) => Effect.succeed(n) }, state: { seen: 0, see() { this.seen++ } }
  } }))])
  const kept = yield* host.use(Feed, Effect.succeed), begun = kept.from(7)
  expect([yield* Stream.runCollect(kept.all), yield* Stream.runCollect(begun), yield* kept.orders.count, yield* kept.orders.get(5)]).toEqual([[1, 2], [7], 3, 5])
  expect([kept.all === kept.all, kept.orders === kept.orders]).toEqual([true, true])
  // One that holds a value too is no part of the service, but something that it hands out.
  kept.state.seen = 4
  kept.state.see()
  expect(kept.state.seen).toBe(5)
  yield* host.plugin("feed").remove()
  const ended = { _tag: "ServiceEnded", serviceId: "test/Feed", provider: id("feed") }
  for (const late of [Stream.runDrain(kept.all), Stream.runDrain(begun), Effect.suspend(() => Stream.runDrain(kept.from(1))), kept.orders.count, Effect.suspend(() => kept.orders.get(1))])
    expect(failureOf(yield* Effect.exit(late))).toMatchObject(ended)
}))

it.effect("BEH-BR-081: a use that answers with work which nobody has run fails, as nothing would be done; a value that is also an Effect is not", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, [])]), defect = <X>(answer: X) => Effect.map(Effect.exit(host.use(A, () => Effect.succeed(answer))), (exit) => Exit.isFailure(exit) ? String(Cause.squash(exit.cause)) : "none")
  for (const [answer, what] of [[Effect.log("later"), "an Effect"], [Stream.empty, "a Stream"], [[1, Effect.log("later")], "a list with an Effect"]] as const) expect(yield* defect(answer)).toContain(`a use of service test/A succeeds with ${what} that nobody has run`)
  for (const answer of [Exit.void, new UnknownPlugin(id("nobody")), B, [1, 2], undefined]) expect(yield* defect(answer)).toBe("none")
}))

it.effect("BEH-BR-252: a plugin is not idle while work that it has started for a caller runs, but it is while its own background runs", () => Effect.gen(function* () {
  class Jobs extends Context.Service<Jobs, { readonly begin: Effect.Effect<void> }>()("test/Jobs") {}
  const done = yield* Deferred.make<void>(), log: Array<string> = []
  const code = Plugin.define({ id: "jobs", provides: { jobs: Jobs }, meta: { version: "1.0.0" } }, () => Effect.gen(function* () {
    const { background, start } = yield* Plugin.Runtime
    yield* background("watch", Effect.never)
    return { jobs: { begin: start("job", Deferred.await(done).pipe(Effect.onExit(({ _tag }) => Effect.sync(() => { log.push(_tag) }))), { onFailure: "fail-plugin" }) } }
  }))
  const { host } = yield* installed([]), state = Effect.map(entry(host, "jobs"), (x) => x?.state)
  yield* host.install(Plugin.lazy({ manifest: Manifest.of(code), load: Effect.succeed(code), idle: "10 seconds" }))
  yield* host.wake({ _tag: "OnService", serviceId: Jobs.key })
  yield* host.awaitIdle()
  yield* host.use(Jobs, ({ begin }) => begin)
  yield* pass("1 minute")
  expect([yield* state, log]).toEqual(["active", []])
  yield* Deferred.succeed(done, undefined)
  yield* pass("9 seconds")
  expect([yield* state, log]).toEqual(["active", ["Success"]])
  yield* pass("1 second")
  expect(yield* state).toBe("dormant")
}))

it.effect("BEH-BR-023: a realm waits for its own plugins alone, and both waits name what still moves", () => Effect.gen(function* () {
  const { host } = yield* closable(), gate = yield* Deferred.make<void>(), tenant = yield* host.realms.open("tenant", { isolate: [A, B] })
  const slow = (name: string) => Plugin.fromLayer({ id: name, requires: [], provides: [] }, () => Layer.effectDiscard(Deferred.await(gate)))
  yield* host.install(slow("slow"), { onFailure: "report" })
  yield* tenant.install(service("a", A, []))
  expect((yield* tenant.awaitIdle()).plugins).toMatchObject([{ id: "a", state: "active" }])
  yield* tenant.install(slow("own"), { onFailure: "report" })
  const waits = yield* fork(Effect.all([Effect.flip(host.awaitIdle({ timeout: "1 second", everyRealm: true })), Effect.flip(tenant.awaitIdle({ timeout: "1 second" }))], { concurrency: 2 }))
  yield* pass("1 second")
  const [all, own] = yield* yield* Fiber.join(waits)
  expect(all).toMatchObject({ _tag: "SettleTimeout", ids: [id("slow"), { id: "own", realm: "tenant" }] })
  expect(own).toMatchObject({ _tag: "SettleTimeout", ids: [{ id: "own", realm: "tenant" }] })
  const gone = yield* fork(tenant.awaitIdle())
  yield* Deferred.succeed(gate, undefined)
  expect((yield* yield* Fiber.join(gone)).plugins).toMatchObject([{ id: "a" }, { id: "own", state: "active" }])
}))

it.effect("BEH-BR-186: an operation whose context names no actor has that of its fiber", () => Effect.gen(function* () {
  const { records, wired } = audit(), { host } = yield* wired(closable())
  yield* host.install(service("a", A, []), { context: { correlationId: "r-1" } }).pipe(Effect.provideService(CurrentActor, ann))
  yield* host.awaitIdle()
  expect(records.find((record) => record.operation === "install")).toMatchObject({ actor: ann, correlationId: "r-1" })
}))

it.effect("BEH-BR-029: a handle can also undo a stop, and clean up again, for its installation alone", () => Effect.gen(function* () {
  const { host } = yield* closable(), gate = yield* Deferred.make<void>(), handle = yield* host.install(service("a", A, []))
  yield* handle.requireActive()
  yield* holding(host, A, gate)
  yield* settle
  expect(yield* errorOf(handle.disable({ drain: 0, onDrainTimeout: "park" }))).toMatchObject({ _tag: "DrainTimeout" })
  expect(states(yield* host.snapshot)).toEqual({ a: "stopping" })
  yield* handle.abort()
  yield* settle
  expect(states(yield* host.snapshot)).toEqual({ a: "active" })
  expect(yield* errorOf(handle.retryCleanup())).toMatchObject({ _tag: "Conflict" })
  yield* Deferred.succeed(gate, undefined)
  yield* handle.remove()
  for (const call of [handle.abort(), handle.retryCleanup()]) expect(yield* errorOf(call)).toMatchObject({ _tag: "UnknownPlugin" })
}))

it.effect("BEH-BR-154: what a list is refused for is in the log, and so is a replacement that only its missing version asks for", () => Effect.gen(function* () {
  const { layer, lines } = logged(), { host } = yield* installed([service("other", A, [])]), unnamed = () => Plugin.fromLayer({ id: "unnamed", requires: [], provides: [] }, () => Layer.empty)
  yield* Effect.gen(function* () {
    yield* host.reconcile("default", [{ plugin: service("a", A, []) }, { plugin: unnamed() }], { onFailure: "report", prune: false })
    yield* host.awaitIdle()
    expect(warnings(lines, "is not applied to plugin a: test/A is already provided by plugin other")).toHaveLength(1)
    const before = lines.length
    yield* host.reconcile("default", [{ plugin: unnamed() }], { onFailure: "report", prune: false })
    expect(warnings(lines.slice(before), "unnamed")).toHaveLength(1)
  }).pipe(Effect.provide(layer))
}))

it.effect("BEH-BR-049: a failed build is an error in the log, but a warning where a rollback answers it", () => Effect.gen(function* () {
  const { layer, lines } = logged(), { host } = yield* installed([service("a", A, [])])
  yield* Effect.gen(function* () {
    expect(yield* errorOf(host.plugin("a").replace({ ...broken("a"), provides: [A] }, { configFrom: "source", rollback: service("a", A, []) }))).toMatchObject({ _tag: "ReplaceRolledBack" })
    yield* host.install(broken("b"), { onFailure: "report" })
    yield* host.awaitIdle()
  }).pipe(Effect.provide(layer))
  expect(warnings(lines, "did not start").map((line) => /ERROR|WARN/i.exec(line)?.[0].toUpperCase())).toEqual(["WARN", "ERROR"])
}))

it.effect("BEH-BR-058: a call that does not say which configuration is a defect that says how to write it", () => Effect.gen(function* () {
  const { host } = yield* closable()
  yield* host.install(tuned, { config: { port: 1 } })
  const one = host.plugin("tuned"), told = (call: () => Effect.Effect<unknown, unknown>) => Effect.map(Effect.exit(Effect.suspend(call)), failureOf)
  for (const given of [{ port: 2 }, { drain: 0 }, { configFrom: "current" }]) expect(yield* told(() => one.reconfigure(untyped(given)))).toMatchObject({ message: containing("`{ config: … }` with all of the new one") })
  const both = { config: { port: 2 }, configFrom: "source" }
  for (const call of [() => one.reconfigure(untyped(both)), () => one.replace(tuned, untyped(both))]) expect(yield* told(call)).toMatchObject({ message: containing("only one can count") })
  expect(yield* told(() => one.replace(tuned, untyped({ configFrom: "now" })))).toMatchObject({ message: containing("`configFrom` must be") })
  // A value may be any word.
  const word = Plugin.define({ id: "word", config: Schema.Literals(["source", "current"]) }, () => Effect.void)
  const its = yield* host.install(word, { config: "source" })
  yield* its.reconfigure({ config: "current" })
  expect((yield* its.inspect).configFrom).toBe("caller")
}))

it("BEH-BR-160: a change of an entry is compared with the configuration of its plugin, at any depth", () => {
  const { entries, unmatched } = Desired.overlay([{ plugin: tuned, config: { port: 1, deep: { on: false } } }], [Desired.change(tuned, { config: { deep: { on: true } } }), Desired.change({ ...tuned, id: "other" }, { disabled: true })])
  expect([entries, unmatched]).toMatchObject([[{ config: { port: 1, deep: { on: true } } }], [{ id: "other", disabled: true }]])
})

it("BEH-BR-241: a definition declares what only its author knows, and has its manifest from that", () => {
  const Pay = Contract.make(Context.Service<{ readonly pay: () => Effect.Effect<void> }>("test/Pay@1"), { version: "1.2.0", methods: { pay: Contract.method({ payload: Schema.Void, success: Schema.Void }) } })
  const contributions = [{ registry: "menu", id: "x" }]
  const defined = Plugin.define({ id: "x", requires: [Pay], meta: { version: "1.0.0" }, config: Schema.Struct({ a: Schema.String, b: Schema.String }), volatile: ["b"], declares: { contributions } }, () => Effect.void)
  const layered = Plugin.fromLayer({ id: "y", requires: [], provides: [], meta: { version: "1.0.0" }, declares: { contributions } }, () => Layer.empty)
  expect(defined.manifest).toMatchObject({ id: "x", version: "1.0.0", requires: [{ serviceId: "test/Pay@1", version: "1.2.0" }], contributions, config: { volatile: ["b"], schema: { schema: { additionalProperties: false } } } })
  expect(layered.manifest).toMatchObject({ id: "y", contributions })
  expect([Manifest.of(defined), defined, layered]).toEqual([defined.manifest, expect.not.objectContaining({ declares: contributions }), expect.anything()])
})

it.effect("BEH-BR-163: what an arrangement makes of an entry has to fit too, and one that throws is named", () => Effect.gen(function* () {
  const Item = Schema.Struct({ label: Schema.String }), wrong = yield* ContributionRegistry.make({ name: "menu", schema: Item, arrange: (entry) => Option.some({ ...entry, value: untyped<typeof Item.Type>({}) }) })
  expect(failureOf(yield* Effect.exit(wrong.add("x", { label: "" })))).toMatchObject({ message: containing("registry menu: what arrange of the registry makes of x does not fit") })
  const throws = yield* ContributionRegistry.make<string>({ name: "menu", arrange: () => { throw new Error("oops") } })
  expect(failureOf(yield* Effect.exit(throws.add("x", "")))).toMatchObject({ message: "registry menu: arrange of the registry throws for x: oops" })
}))

it.effect("BEH-BR-165: a circle is told of, by whoever completes it, with the entries that make it and no others", () => Effect.gen(function* () {
  const { layer, lines } = logged(), menu = yield* ContributionRegistry.make<string>({ name: "menu" })
  yield* Effect.gen(function* () {
    yield* menu.add("a", "", { after: ["b"] })
    yield* menu.add("z", "", { after: ["a"] })
    expect(lines).toEqual([])
    yield* menu.add("b", "", { after: ["a"] })
  }).pipe(Effect.provide(layer))
  expect(warnings(lines, "circle")).toEqual([containing("registry menu: with b, the `before` and `after` of a, b make a circle")])
}))

it.effect("BEH-BR-165: one that asks for a place moves itself, and leaves those that ask for none as they are", () => Effect.gen(function* () {
  const menu = yield* ContributionRegistry.make<string>({ name: "menu" }), order = Effect.map(menu.view, ({ entries }) => entries.map((x) => x.id).join())
  for (const [name, priority] of [["a", 1], ["b", 2], ["c", 3]] as const) yield* menu.add(name, "", { priority })
  yield* menu.add("x", "", { after: ["c"], priority: 0 })
  expect(yield* order).toBe("a,b,c,x")
  yield* menu.add("y", "", { before: ["a"], priority: 9 })
  expect(yield* order).toBe("y,a,b,c,x")
}))

it.effect("BEH-BR-250: an arrangement and a sleeping plugin that name a registry which nobody makes are told of, after a while", () => Effect.gen(function* () {
  const { layer, lines } = logged()
  yield* Effect.gen(function* () {
    yield* ContributionRegistry.make<string>({ name: "told/there" })
    const arrange = ["told/there", "told/theer"].map((name) => ContributionRegistry.arrangement<string>(name, Option.some))
    const { host } = yield* closable({ arrange, limits: { stallWarning: "10 seconds" } })
    yield* host.install(asleep("ok", [{ registry: "told/there", id: "ok" }]))
    yield* host.install(asleep("lost", [{ registry: "told/thre", id: "lost" }]))
    yield* host.install(asleep("left", [{ registry: "told/thre", id: "left" }]))
    yield* host.plugin("left").remove()
    yield* pass("10 seconds")
  }).pipe(Effect.provide(layer))
  expect(warnings(lines, "so far")).toEqual([containing("`arrange` names told/theer, a registry that nobody has made so far"), containing("plugin lost sleeps, and its manifest declares contributions to told/thre")])
}))

it.effect("BEH-BR-250: a menu shows sleeping pages in their places, as the application arranges them, and opens one by starting its plugin alone", () => Effect.gen(function* () {
  class Menu extends Context.Service<Menu, ContributionRegistry.Registry<string>>()("test/Menu") {}
  const menu = yield* ContributionRegistry.make<string>({ name: "told/menu" }), loads: Array<string> = []
  const page = (name: string, more: object = {}) => asleep(name, [{ registry: "told/menu", id: name, ...more }], Effect.sync(() => { loads.push(name); return Plugin.define({ id: name, meta: { version: "1.0.0" } }, () => menu.add(name, `page ${name}`)) }))
  const arrange = [ContributionRegistry.arrangement<string>("told/menu", Option.some, { declared: (one) => one.id === "hidden" ? Option.none() : Option.some(one.id === "last" ? { priority: 9 } : one) })]
  const { host } = yield* closable({ arrange, base: Bridger.base({ provides: [Menu], build: Layer.succeed(Menu, menu) }) })
  for (const one of [page("a"), page("b", { before: ["a"] }), page("hidden"), page("last", { priority: -5 })]) yield* host.install(one)
  yield* host.awaitIdle()
  const listed = yield* Stream.runHead(ContributionRegistry.listing(menu, Schema.Unknown)).pipe(Effect.provideService(HostLink.reference, Option.some(host.link)))
  expect(Option.getOrThrow(listed).map((x) => x._tag === "Declared" && x.id)).toEqual(["b", "a", "last"])
  expect(yield* host.use(Menu, (from) => ContributionRegistry.open(from, "a", Effect.succeed))).toBe("page a")
  expect(loads).toEqual(["a"])
  expect(yield* errorOf(host.use(Menu, (from) => ContributionRegistry.open(from, "nobody", Effect.succeed)))).toMatchObject({ _tag: "ContributionUnavailable" })
  expect(yield* host.use(Menu, (from) => ContributionRegistry.open(from, "a", Effect.succeed))).toBe("page a")
  expect(the((yield* host.snapshot).plugins.find((x) => x.id === "b")).state).toBe("dormant")
}))
