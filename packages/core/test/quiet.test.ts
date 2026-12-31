// What went wrong without a word, and now has one (references/core BEH-BR-080, 131, 163, 168, 228, 244, 263).
import { describe, expect } from "@effect/vitest"
import { Cause, Context, Effect, Fiber, Layer, Option, Schema } from "effect"
import { Bridger, Broker, Contract, ContributionRegistry, Extensible, Manifest, Plugin, Proposals } from "../src/index.js"
import { containing, entry, errorOf, fork, installed, logged, service, settle, states, A } from "./support.js"
import { it } from "./watched.js"

interface PayShape { readonly pay: (n: number) => Effect.Effect<string>; readonly refund: (n: number) => Effect.Effect<string> }
class Pay extends Context.Service<Pay, PayShape>()("test/Pay@2") {}
const one = Contract.method({ payload: Schema.Number, success: Schema.String })
const payAt = (version: `${number}.${number}.${number}`) => Contract.make(Pay, { version, methods: { pay: one, refund: one } })
const pays = (name: string): PayShape => ({ pay: (n) => Effect.succeed(`${name} ${n}`), refund: (n) => Effect.succeed(`${name} -${n}`) })
const old = Plugin.define({ id: "pay", provides: { pay: Contract.at(payAt("2.0.0"), "2.0.0", { methods: ["pay"] }) } }, () => Effect.succeed({ pay: pays("old") }))
const warned = (lines: ReadonlyArray<string>, text: string) => lines.filter((line) => line.includes(text)).length

describe("BEH-BR-228: a provider without a method", () => {
  it.effect("is refused by whoever has not said that it may be missing", () => Effect.gen(function* () {
    const { host } = yield* installed([old]), user = (key: Context.Key<unknown, unknown>) => Plugin.fromLayer({ id: "user", requires: [key], provides: [] }, () => Layer.empty)
    const error = yield* errorOf(host.install(user(payAt("2.1.0").range("^2.0"))))
    expect(error).toMatchObject({ _tag: "IncompatibleContract", missingMethods: ["refund"], message: containing("list in `sometimes` of its range") })
    const some = user(payAt("2.1.0").range("^2.0", { sometimes: ["refund"] }))
    // Its manifest says the same, for who has not loaded the code.
    expect(Manifest.of({ ...some, meta: { version: "1.0.0" } }).requires).toMatchObject([{ range: "^2.0", sometimes: ["refund"] }])
    yield* host.install(some)
  }))
  it.effect("or of another version is told of when the service is optional", () => Effect.gen(function* () {
    const { layer, lines } = logged()
    yield* Effect.gen(function* () {
      const { host } = yield* installed([old])
      yield* host.install(Plugin.define({ id: "user", optional: [payAt("2.1.0")], provides: { a: A } }, () => Effect.gen(function* () {
        const pay = yield* Plugin.Optional(payAt("2.1.0")), { whenAvailable } = yield* Plugin.Runtime
        yield* whenAvailable({ pay: payAt("2.1.0") }, () => Effect.void)
        yield* pay.attempt((x) => x.pay(1))
        return { a: "a" }
      })))
      yield* host.awaitIdle()
      yield* settle
    }).pipe(Effect.provide(layer))
    expect(warned(lines, "plugin user goes without an optional service: test/Pay@2 ^2.1.0 is not available")).toBe(1)
  }))
})

it.effect("BEH-BR-080, 131, 163: what was lent and is kept is told, and work that nobody runs ends the attempt", () => Effect.gen(function* () {
  const { layer, lines } = logged()
  class Db extends Context.Service<Db, { readonly drop: () => Effect.Effect<void> }>()("test/Db") {}
  yield* Effect.gen(function* () {
    const db = Plugin.define({ id: "db", provides: { db: Db } }, () => Effect.succeed({ db: { drop: () => Effect.void } }))
    const user = Plugin.define({ id: "user", optional: [Db], provides: { a: A } }, () => Effect.gen(function* () {
      const optional = yield* Plugin.Optional(Db)
      yield* optional.use((x) => Effect.succeed(x.drop))
      // Work that nobody has run would pass for done.
      expect(String(Cause.squash(yield* Effect.flip(Effect.sandbox(optional.attempt((x) => Effect.sync(() => x.drop()))))))).toContain("an `attempt` of test/Db succeeds with an Effect that nobody has run")
      return { a: "a" }
    }))
    const { host } = yield* installed([db]), list = yield* ContributionRegistry.make<object>({ name: "list" })
    yield* host.install(user)
    yield* host.awaitIdle()
    yield* host.use(Db, Effect.succeed)
    // A plain text goes on without its plugin, and the bus is the host's.
    yield* host.use(A, Effect.succeed)
    yield* host.use(Bridger.Events, Effect.succeed)
    yield* list.add("x", {})
    yield* list.use("x", Effect.succeed)
  }).pipe(Effect.provide(layer))
  expect(lines.filter((line) => line.startsWith("Warn")).map((line) => line.slice(0, 60))).toHaveLength(2)
  expect([warned(lines, "a use of test/Db succeeds with what it was lent"), warned(lines, "the use of x of registry list")]).toEqual([1, 1])
}))

it.effect("BEH-BR-244: a field of a manifest that nobody reads is told at the install", () => Effect.gen(function* () {
  const { layer, lines } = logged(), manifest: Manifest.ManifestData = { manifestVersion: 1, id: "a", version: "1.0.0", provides: [{ serviceId: A.key }], requires: [], activaton: [] }
  yield* Effect.gen(function* () { yield* (yield* installed([])).host.install(Plugin.lazy({ manifest, load: Effect.never })) }).pipe(Effect.provide(layer))
  expect(warned(lines, "the manifest of plugin a has activaton, which this version does not read")).toBe(1)
}))

describe("BEH-BR-163: what a realm makes of a registry", () => {
  it.effect("is for whoever asks from it, and hides, changes and moves entries", () => Effect.gen(function* () {
    class Menu extends Context.Service<Menu, ContributionRegistry.Registry<string>>()("test/Menu") {}
    const shell = Plugin.define({ id: "shell", provides: { menu: Menu } }, () => Effect.map(ContributionRegistry.make<string>({ name: "menu" }), (menu) => ({ menu })))
    const pages = Plugin.define({ id: "pages", requires: [Menu] }, () => Effect.flatMap(Menu, (menu) => Effect.all([menu.add("a", "A"), menu.add("b", "B"), menu.add("c", "C")], { discard: true })))
    const { host } = yield* installed([shell, pages])
    const acme = yield* host.realms.open("acme", { isolate: [], arrange: [ContributionRegistry.arrangement<string>("menu", (x) => x.id === "a" ? Option.none() : Option.some(x.id === "c" ? { ...x, value: "See", priority: -1 } : x))] })
    const bolt = yield* host.realms.open("bolt", { isolate: [] })
    const seen = (from: Pick<Bridger.Host, "use">) => from.use(Menu, (menu) => Effect.map(menu.view, ({ entries }) => entries.map(({ value }) => value)))
    expect([yield* seen(host), yield* seen(acme), yield* seen(bolt)]).toEqual([["A", "B", "C"], ["See", "B"], ["A", "B", "C"]])
    expect(yield* acme.use(Menu, (menu) => Effect.all([menu.get("a"), menu.use("c", Effect.succeed)]))).toEqual([Option.none(), "See"])
    expect(yield* errorOf(acme.use(Menu, (menu) => menu.use("a", Effect.succeed)))).toMatchObject({ _tag: "ContributionUnavailable" })
  }))
  it.effect("an entry stands where its manifest says, unless `add` says otherwise", () => Effect.gen(function* () {
    class Menu extends Context.Service<Menu, ContributionRegistry.Registry<string>>()("test/Menu") {}
    const shell = Plugin.define({ id: "shell", provides: { menu: Menu } }, () => Effect.map(ContributionRegistry.make<string>({ name: "menu" }), (menu) => ({ menu })))
    const first = Plugin.define({ id: "z", requires: [Menu], meta: { version: "1.0.0" }, declares: { contributions: [{ registry: "menu", id: "z", priority: -1 }, { registry: "menu", id: "y", priority: -1 }] } }, () =>
      Effect.flatMap(Menu, (menu) => Effect.andThen(menu.add("z", "Z"), menu.add("y", "Y", { priority: 5 }))))
    const other = Plugin.define({ id: "a", requires: [Menu] }, () => Effect.flatMap(Menu, (menu) => menu.add("a", "A")))
    const { host } = yield* installed([shell, first, other])
    expect(yield* host.use(Menu, (menu) => Effect.map(menu.view, ({ entries }) => entries.map(({ id }) => id)))).toEqual(["z", "a", "y"])
  }))
})

it.effect("BEH-BR-168: a broker chooses by the realm of the caller", () => Effect.gen(function* () {
  const contract = payAt("2.1.0")
  const broker = Plugin.define({ id: "broker", provides: { pay: contract, ways: ContributionRegistry.pointOf(contract) } }, () => Effect.map(
    Broker.make(ContributionRegistry.pointOf(contract), { unavailable: Effect.die, select: (_view, { realm }) => Effect.succeed(Option.some(realm === "acme" ? "stripe" : "adyen")) }),
    ({ registry, service }) => ({ pay: service, ways: registry })))
  const way = (id: string) => Plugin.define({ id, requires: [ContributionRegistry.pointOf(contract)] }, () => Effect.flatMap(ContributionRegistry.pointOf(contract), (ways) => ways.add(id, pays(id), { implements: contract })))
  const { host } = yield* installed([broker, way("stripe"), way("adyen")]), acme = yield* host.realms.open("acme", { isolate: [] })
  expect([yield* host.use(contract, (x) => x.pay(1)), yield* acme.use(contract, (x) => x.pay(1))]).toEqual(["adyen 1", "stripe 1"])
}))

it.effect("BEH-BR-168: the owner of a service can call it as it is extended", () => Effect.gen(function* () {
  class Prices extends Context.Service<Prices, { readonly of: (n: number) => Effect.Effect<number>; readonly total: (all: ReadonlyArray<number>) => Effect.Effect<number> }>()("test/Prices") {}
  const { registry, service } = yield* Extensible.make(Prices, (extended) => ({
    of: Effect.succeed, total: (all) => Effect.map(Effect.forEach(all, (n) => extended().of(n)), (each) => each.reduce((a, b) => a + b, 0))
  }))
  yield* registry.add("half", { of: (next, n) => Effect.map(next(n), (x) => x / 2) })
  expect([yield* service.of(100), yield* service.total([100, 200])]).toEqual([50, 150])
  expect(String(yield* Effect.exit(Extensible.make(Prices, (extended) => extended())))).toContain("asks for the extended one before it is there")
}))

it.effect("BEH-BR-235: a rule may read what its contract is open for", () => Effect.gen(function* () {
  interface Rule { readonly judge: (n: number) => Effect.Effect<string> }
  class Judge extends Context.Service<Judge, Rule>()("test/Judge@1") {}
  class Db extends Context.Service<Db, { readonly limit: number }>()("test/Db@1") {}
  const local = Contract.local(Db, { version: "1.0.0", members: ["limit"] }), methods = { judge: one }
  for (const participants of ["closed", "open"] as const) {
    const contract = Contract.proposal(Judge, { version: "1.0.0", methods, participants }), registry = yield* ContributionRegistry.make({ contract })
    const db = Plugin.define({ id: "db", provides: { db: local } }, () => Effect.succeed({ db: { limit: 3 } }))
    const rule = Plugin.define({ id: "rule", requires: [local] }, () => Effect.flatMap(local, ({ limit }) => registry.add("rule", { judge: (n) => Effect.succeed(n > limit ? "no" : "yes") }, { implements: contract })))
    const { host } = yield* installed([db, rule])
    if (participants === "closed") expect(yield* entry(host, "rule")).toMatchObject({ state: "failed", failure: { message: containing("participants: \"open\"") } })
    else expect(yield* Proposals.collect(registry, "judge", 5, { timeout: "1 second" })).toMatchObject({ proposals: [{ value: "no" }] })
  }
}))

it.effect("BEH-BR-263: the manifest of a group names its members, so it can be installed by that", () => Effect.gen(function* () {
  const group = Plugin.group({ id: "all", meta: { version: "1.0.0" } }, [{ plugin: service("a", A, []) }]), manifest = Manifest.of(group, { activation: [{ _tag: "OnEvent", eventId: "x" }] })
  expect(manifest.mounts).toEqual(["a"])
  const { host } = yield* installed([])
  yield* host.install(Plugin.lazy({ manifest, load: Effect.succeed(group) }))
  yield* host.wake({ _tag: "OnEvent", eventId: "x" })
  const up = yield* fork(host.awaitIdle())
  yield* Fiber.join(up)
  expect(states(yield* host.snapshot)).toEqual({ all: "active", "all/a": "active" })
}))
