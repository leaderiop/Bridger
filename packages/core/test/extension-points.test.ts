// What makes an extension point open to packages that do not know each other: order, a checked form, the application's last word, and events and services that say their version (references/core behaviours 16, 19 and 26).
import { expect } from "@effect/vitest"
import { Bridger, Contract, ContributionRegistry, Event, Extensible, Interception, Manifest, Plugin, type EventKey } from "../src/index.js"
import { Context, Deferred, Effect, Exit, Fiber, Layer, Option, Schema, Stream } from "effect"
import { TestClock } from "effect/testing"
import { TestHost } from "../src/testing/TestHost.js"
import { A, containing, failureOf, fork, holding, installed, logged, matching, pass, settle, untyped } from "./support.js"
import { it } from "./watched.js"

type Registry = ContributionRegistry.Registry<string>
class Menu extends Context.Service<Menu, Registry>()("test/Menu") {}
const ids = (registry: ContributionRegistry.RegistryReader<string>) => Effect.map(registry.view, ({ entries }) => entries.map(({ id }) => id))
const shell = Plugin.define({ id: "shell", provides: { menu: Menu } }, () => Effect.map(ContributionRegistry.make<string>({ name: "shell/menu" }), (menu) => ({ menu })))
const page = (id: string, options: ContributionRegistry.AddOptions = {}) => Plugin.define({ id, requires: [Menu] }, () => Effect.flatMap(Menu, (menu) => menu.add(id, `page ${id}`, options)))

it.effect("BEH-BR-165: an entry stands before or after others by their ids, whatever the priorities, and one that is not there counts for nothing", () => Effect.gen(function* () {
  const menu = yield* ContributionRegistry.make<string>({ name: "menu" })
  yield* menu.add("orders", "", { priority: 5 })
  yield* menu.add("invoices", "", { after: ["orders", "nobody"], priority: -10 })
  yield* menu.add("home", "", { before: ["orders"], priority: 99 })
  yield* menu.add("about", "", { priority: 7 })
  expect(yield* ids(menu)).toEqual(["home", "orders", "invoices", "about"])
  // Those of a circle do not wait for each other.
  yield* menu.add("x", "", { before: ["y"], priority: 20 })
  yield* menu.add("y", "", { before: ["x"], priority: 10 })
  expect((yield* ids(menu)).slice(-2)).toEqual(["y", "x"])
}))

it.effect("BEH-BR-163: a value that does not fit the schema of its registry is a defect that says why, and an id is one like any other", () => Effect.gen(function* () {
  const Item = Schema.Struct({ label: Schema.String }), menu = yield* ContributionRegistry.make({ name: "menu", schema: Item })
  yield* menu.add("fits", { label: "Orders" })
  expect(failureOf(yield* Effect.exit(menu.add("other", untyped({ title: "Orders" }))))).toMatchObject({ message: matching(/^registry menu: the value of other does not fit: .*label/s) })
  for (const id of ["", " a", "a "]) expect(failureOf(yield* Effect.exit(menu.add(id, { label: "" })))).toMatchObject({ message: `registry menu: ${JSON.stringify(id)} is no id of an entry: id is empty, not a string, or has surrounding whitespace` })
}))

it.effect("BEH-BR-163: the application arranges a registry that a plugin has made, after that has arranged it itself", () => Effect.gen(function* () {
  const arrange = [
    ContributionRegistry.arrangement<string>("shell/menu", (entry) => entry.id === "trial" ? Option.none() : Option.some({ ...entry, value: entry.value.toUpperCase() })),
    ContributionRegistry.arrangement<string>("shell/menu", (entry) => Option.some(entry.id === "b" ? { value: entry.value, priority: -1 } : entry)),
    ContributionRegistry.arrangement<string>("other", () => Option.none())
  ]
  const { host } = yield* installed([shell, page("a"), page("b", { after: ["a"] }), page("trial")], { arrange })
  expect(yield* host.use(Menu, ({ view }) => Effect.map(view, ({ entries }) => entries.map(({ value }) => value)))).toEqual(["PAGE B", "PAGE A"])
  expect((yield* host.plugin("shell").inspect).registries).toEqual(["shell/menu"])
}))

it.effect("BEH-BR-250: a plugin that has not added what its manifest declares is told of, once it has been active for a while", () => Effect.gen(function* () {
  const { layer, lines } = logged(), declares = { contributions: [{ registry: "shell/menuu", id: "orders" }] }
  const { host } = yield* installed([shell, Plugin.define({ id: "orders", requires: [Menu], meta: { version: "1.0.0" }, declares }, () => Effect.flatMap(Menu, (menu) => menu.add("orders", "")))]).pipe(Effect.provide(layer))
  yield* settle
  yield* TestClock.adjust("30 seconds").pipe(Effect.provide(layer))
  yield* settle
  const told = yield* host.events.pipe(Stream.filter((event) => event.type === "contributions-missing"), Stream.take(1), Stream.runCollect)
  expect([...told]).toMatchObject([{ plugin: { id: "orders" }, contributions: [{ registry: "shell/menuu", id: "orders" }] }])
  expect(lines.join("\n")).toContain("orders to shell/menuu")
}))

it.effect("BEH-BR-250, 151: a restart that is undone does not have the same activation told of again", () => Effect.gen(function* () {
  const { layer, lines } = logged(), gate = yield* Deferred.make<void>(), declares = { contributions: [{ registry: "shell/menuu", id: "orders" }] }
  yield* Effect.gen(function* () {
    const { host } = yield* installed([])
    yield* host.install(Plugin.define({ id: "orders", provides: { a: A }, meta: { version: "1.0.0" }, declares }, () => Effect.succeed({ a: "a" })), { interceptions: [Interception.replace(Mail, (mail) => mail)] })
    yield* holding(host, A, gate)
    yield* pass("30 seconds")
    const told = [...lines], restarting = yield* fork(host.plugin("orders").restart({ drain: "1 second" }))
    expect(told).toHaveLength(2)
    yield* pass("1 second")
    expect(failureOf(yield* Fiber.join(restarting))).toMatchObject({ stop: { state: "undone" } })
    yield* pass("30 seconds")
    expect(lines).toEqual(told)
    yield* Deferred.succeed(gate, undefined)
  }).pipe(Effect.provide(layer))
}))

// ---- a service that its own plugin has not opened
interface PricesShape { readonly of: (item: string) => Effect.Effect<number> }
class Prices extends Context.Service<Prices, PricesShape>()("test/Prices") {}
class PricesOpen extends Context.Service<PricesOpen, Extensible.Extensions<PricesShape>>()("test/PricesOpen") {}
it.effect("BEH-BR-168: the application opens a service of a plugin that has not opened it itself", () => Effect.gen(function* () {
  const { interception, registry } = yield* Extensible.opening(Prices), prices = Plugin.define({ id: "prices", provides: { prices: Prices } }, () => Effect.succeed({ prices: { of: () => Effect.succeed(100) } }))
  const tax = Plugin.define({ id: "tax", requires: [PricesOpen] }, () => Effect.flatMap(PricesOpen, (open) => open.add("tax", { of: (next, item) => Effect.map(next(item), (x) => x * 1.2) })))
  const { host } = yield* installed([prices, tax], { base: Bridger.base({ provides: [PricesOpen], build: Layer.succeed(PricesOpen, registry) }), mandatoryInterceptions: [interception] })
  const priceOf = host.use(Prices, ({ of }) => of("x"))
  expect(yield* priceOf).toBe(120)
  yield* host.plugin("tax").remove()
  expect(yield* priceOf).toBe(100)
}))
it.effect("BEH-BR-168: an extension of a member that an opened service turns out not to have is told of once", () => Effect.gen(function* () {
  const { interception, registry } = yield* Extensible.opening(Prices), { layer, lines } = logged(), odd: Extensible.Extension<PricesShape> = untyped({ off: () => Effect.succeed(1) })
  yield* registry.add("odd", odd)
  const { host } = yield* installed([Plugin.define({ id: "prices", provides: { prices: Prices } }, () => Effect.succeed({ prices: { of: () => Effect.succeed(100) } }))], { mandatoryInterceptions: [interception] })
  yield* host.use(Prices, ({ of }) => Effect.andThen(of("x"), of("x"))).pipe(Effect.provide(layer))
  expect(lines.filter((line) => line.includes("odd extends off, which is none of of"))).toHaveLength(1)
}))

// ---- events of packages that each bring their own key
const Paid = { "1.0.0": Schema.Struct({ id: Schema.String }), "1.1.0": Schema.Struct({ id: Schema.String, note: Schema.optionalKey(Schema.String) }), "1.2.0": Schema.Struct({ id: Schema.Number }), "2.0.0": Schema.Struct({ id: Schema.String }) }
const heardOf = (event: EventKey<[payload: { readonly id: string }], unknown, unknown, "emit">, other: EventKey<[payload: { readonly id: string }], unknown, unknown, "emit">) => Effect.gen(function* () {
  const seen: Array<unknown> = [], { layer, lines } = logged(), { host } = yield* installed([])
  yield* host.use(Bridger.Events, (events) => Effect.scoped(Effect.gen(function* () {
    yield* events.on(event, (payload) => Effect.sync(() => { seen.push(payload) }))
    yield* events.emit(other, { id: "7" })
    yield* settle
  }))).pipe(Effect.provide(layer))
  return { seen, lines: lines.join("\n") }
})
it.effect("BEH-BR-138: two keys of one id hear each other when both have schemas that fit, whichever is the later", () => Effect.gen(function* () {
  const first = Event.emit("t/paid", { version: "1.0.0", payload: Paid["1.0.0"] }), again = Event.emit("t/paid", { version: "1.0.0", payload: Paid["1.0.0"] }), later = Event.emit("t/paid", { version: "1.1.0", payload: Paid["1.1.0"] })
  for (const [a, b] of [[first, again], [first, later], [later, first]] as const) expect((yield* heardOf(a, b)).seen).toEqual([{ id: "7" }])
  const major = yield* heardOf(first, Event.emit("t/paid", { version: "2.0.0", payload: Paid["2.0.0"] }))
  expect([major.seen, major.lines]).toEqual([[], containing("the application listens for version 1.0.0, whose schemas do not fit those of version 2.0.0")])
  // One that says nothing of itself fits no other.
  expect((yield* heardOf(first, Event.emit<{ readonly id: string }>("t/paid"))).lines).toContain("has two keys")
}))
it.effect("BEH-BR-138: another answer never fits, as either side may read it", () => Effect.gen(function* () {
  const { host } = yield* installed([]), rate = (version: string, success: Schema.Codec<unknown, unknown>) => Event.parallel("t/rate", { version, payload: Schema.String, success })
  const asked = (mine: typeof rate extends (...args: never) => infer K ? K : never, theirs: typeof mine) => host.use(Bridger.Events, (events) => Effect.scoped(Effect.andThen(events.on(mine, () => Effect.succeed(1)), Effect.exit(events.parallel(theirs, "x")))))
  expect(yield* asked(rate("1.0.0", Schema.Finite), rate("1.1.0", Schema.Finite))).toEqual(Exit.succeed([1]))
  expect(failureOf(yield* asked(rate("1.0.0", Schema.Finite), rate("1.1.0", Schema.Struct({ rate: Schema.Finite }))))).toMatchObject({ message: containing("whose schemas do not fit") })
}))
it("BEH-BR-138: an event with a version that is none, or with half of what it needs, is refused where it is declared", () => {
  expect(() => Event.emit("t/a", { version: "1", payload: Schema.String })).toThrow(`event t/a: "1" is not a version`)
  const half: object = { version: "1.0.0" }
  expect(() => Event.emit("t/a", half)).toThrow("event t/a: its version and the schema of its payload go together")
})

// ---- a test host that goes on by itself
it.live("BEH-BR-178, 180: a TestHost goes on by itself, and still injects faults", () => Effect.gen(function* () {
  const host = yield* TestHost.make()
  yield* host.install(shell)
  yield* (yield* host.install(page("a"))).requireActive()
  const broken = yield* Effect.scoped(Effect.gen(function* () {
    yield* host.inject({ kind: "buildFails", plugin: { id: "b", realm: "default" } })
    return yield* Effect.flip((yield* host.install(page("b"), { onFailure: "report" })).requireActive())
  }))
  expect(broken).toMatchObject({ _tag: "NotActive" })
  yield* host.plugin("shell").remove().pipe(Effect.ignore)
}))

it("BEH-BR-226: a range that names what its lowest version lacks is still the same requirement", () => {
  class Mail extends Context.Service<Mail, { readonly send: (to: string) => Effect.Effect<void>; readonly cancel: (id: string) => Effect.Effect<void> }>()("test/Mail@1") {}
  const contract = Contract.make(Mail, { version: "1.1.0", methods: { send: { payload: Schema.String, success: Schema.Void }, cancel: { payload: Schema.String, success: Schema.Void } } })
  const { key, range } = contract.range("^1.0", { sometimes: ["cancel"] })
  expect([key, range]).toEqual(["test/Mail@1", "^1.0"])
})

// ---- mistakes that would else pass in silence
class Mail extends Context.Service<Mail, { readonly send: (to: string) => Effect.Effect<number, "full"> }>()("test/Mail") {}
class Shop extends Context.Service<Shop, { readonly buy: Effect.Effect<Option.Option<number>, "full"> }>()("test/Shop") {}
const mail = (send: (to: string) => Effect.Effect<number, "full">) => Plugin.define({ id: "mail", provides: { mail: Mail } }, () => Effect.succeed({ mail: { send } }))
const shop = Plugin.define({ id: "shop", provides: { shop: Shop }, optional: [Mail] }, () => Effect.map(Plugin.Optional(Mail), ({ attempt }) => ({ shop: { buy: attempt(({ send }) => send("ada"), { timeout: "1 second" }) } })))
it.effect("BEH-BR-131: an attempt with an optional service gives none when that is not there or takes too long, and fails only as the work itself does", () => Effect.gen(function* () {
  const { host } = yield* installed([shop]), buy = host.use(Shop, (it) => it.buy)
  expect(yield* buy).toEqual(Option.none())
  yield* host.install(mail(() => Effect.succeed(1)))
  yield* host.awaitIdle()
  expect(yield* buy).toEqual(Option.some(1))
  yield* host.plugin("mail").replace(mail(() => Effect.fail("full")), {})
  yield* host.awaitIdle()
  expect(yield* Effect.flip(buy)).toBe("full")
  yield* host.plugin("mail").replace(mail(() => Effect.never), {})
  yield* host.awaitIdle()
  const slow = yield* Effect.forkChild(buy)
  yield* settle
  yield* TestClock.adjust("1 second")
  expect(yield* Fiber.join(slow)).toEqual(Option.none())
  class Twin extends Context.Service<Twin, { readonly send: (to: string) => Effect.Effect<number, "full"> }>()("test/Mail") {}
  const odd = yield* installed([shop, Plugin.define({ id: "mail", provides: { mail: Twin } }, () => Effect.succeed({ mail: { send: () => Effect.succeed(1) } }))])
  expect(failureOf(yield* Effect.exit(odd.host.use(Shop, (it) => it.buy)))).toMatchObject({ _tag: "KeyMismatch" })
}))
it.effect("BEH-BR-090: background work of a method that ends with the call is told of, and that of the plugin itself is not", () => Effect.gen(function* () {
  class Jobs extends Context.Service<Jobs, { readonly add: Effect.Effect<void> }>()("test/Jobs") {}
  const { layer, lines } = logged(), jobs = Plugin.define({ id: "jobs", provides: { jobs: Jobs } }, () => Effect.gen(function* () {
    const { background } = yield* Plugin.Runtime
    yield* Effect.scoped(background("own", Effect.never))
    return { jobs: { add: Effect.scoped(background("save", Effect.never)) } }
  }))
  const { host } = yield* installed([jobs]).pipe(Effect.provide(layer))
  yield* host.use(Jobs, ({ add }) => add).pipe(Effect.provide(layer))
  yield* settle
  expect(lines.filter((line) => line.includes("cut short"))).toEqual([containing("plugin jobs: background save was cut short by the end of the call that started it: use Plugin.Runtime.start")])
}))
it.effect("BEH-BR-151: an interception given with an installation that wraps nothing is told of", () => Effect.gen(function* () {
  const { layer, lines } = logged(), { host } = yield* installed([shell]).pipe(Effect.provide(layer))
  yield* host.install(page("a"), { interceptions: [Interception.replace(Menu, (menu) => menu), Interception.replace(Mail, (mail) => mail)] }).pipe(Effect.provide(layer))
  yield* host.awaitIdle()
  yield* settle
  yield* TestClock.adjust("30 seconds")
  yield* settle
  expect(lines).toEqual([containing("plugin a was installed with an interception for test/Mail, which neither it nor a child of it uses")])
}))
it.effect("BEH-BR-151: one that a member of the plugin uses wraps something", () => Effect.gen(function* () {
  const { layer, lines } = logged(), { host } = yield* installed([shell]).pipe(Effect.provide(layer))
  yield* host.install(Plugin.group({ id: "pages" }, [{ plugin: page("a") }]), { interceptions: [Interception.replace(Menu, (menu) => menu), Interception.replace(Mail, (mail) => mail)] }).pipe(Effect.provide(layer))
  yield* pass("30 seconds")
  expect(lines).toEqual([containing("plugin pages was installed with an interception for test/Mail, which neither")])
}))
it.effect("BEH-BR-105: a shutdown by code that uses a plugin says for whom it waits", () => Effect.gen(function* () {
  const { layer, lines } = logged(), { host } = yield* installed([shell], { timeouts: { shutdown: "1 second" } }).pipe(Effect.provide(layer))
  const closing = yield* Effect.forkChild(Effect.exit(host.use(Menu, () => host.shutdown())).pipe(Effect.provide(layer)))
  yield* settle
  yield* TestClock.adjust("1 second")
  yield* Fiber.join(closing)
  expect(lines.filter((line) => line.includes("shutdown is called"))).toEqual([containing("by code that itself uses plugin shell")])
}))
it("BEH-BR-241: a manifest made from a definition says what configuration it takes", () => {
  const plugin = Plugin.fromLayer({ id: "p", meta: { version: "1.0.0" }, config: Schema.Struct({ rate: Schema.Finite }), volatile: ["rate"] }, () => Layer.empty)
  expect(Manifest.of(plugin).config).toMatchObject({ volatile: ["rate"], schema: { schema: { type: "object", required: ["rate"] } } })
  expect(Manifest.of(plugin, { config: { schema: {}, volatile: [] } }).config).toEqual({ schema: {}, volatile: [] })
})
