// An extension point has one identity and a version, which both sides are held to before anything stops (references/core BEH-BR-238, 239).
import { expect } from "@effect/vitest"
import { Context, Effect, Layer, Option, Schema, Stream } from "effect"
import { Bridger, Broker, Contract, ContributionRegistry, Extensible, NextConfig, Plugin } from "../src/index.js"
import { closable, containing, errorOf, failureOf, installed, logged, states, untyped } from "./support.js"
import { it } from "./watched.js"

const Item = Schema.Struct({ title: Schema.String, badge: Schema.optionalKey(Schema.Number) })
const Menu = ContributionRegistry.point("test/menu@1", { version: "1.2.0", entry: Item, target: Schema.Struct({ title: Schema.String }) })
const shell = (menu = Menu, version = "1.0.0") => Plugin.define({ id: "shell", provides: { menu }, meta: { version } }, () => Effect.map(menu.make(), (menu) => ({ menu })))
const sales = (menu = Menu) => Plugin.define({ id: "sales", requires: [menu] }, () => Effect.flatMap(menu, (menu) => menu.add("orders", { title: "Orders" })))

it.effect("BEH-BR-238: the owner provides it under its key, a plugin adds to it, and the application and a manifest name it without quotes", () => Effect.gen(function* () {
  const { host } = yield* closable({ arrange: [Menu.arrangement((entry) => Option.some({ ...entry, value: { ...entry.value, title: entry.value.title.toUpperCase() } }))] })
  yield* host.install(shell())
  yield* host.install(sales())
  yield* host.requireActive(["shell", "sales"])
  expect(yield* host.use(Menu, (menu) => Effect.map(menu.view, ({ entries }) => [menu.name, ...entries.map(({ value }) => value.title)]))).toEqual(["test/menu@1", "ORDERS"])
  expect(yield* host.plugin("sales").inspect).toMatchObject({ contracts: { requires: [{ serviceId: "test/menu@1", range: "^1", bound: "1.2.0" }] } })
  expect(Menu.contribution({ id: "orders", target: { title: "Orders" }, priority: 2 })).toEqual({ registry: "test/menu@1", id: "orders", target: { title: "Orders" }, priority: 2 })
  expect(Menu.contribution({ id: "orders", target: { title: "Orders" } })).not.toHaveProperty("priority")
  const bare = ContributionRegistry.point("test/bare@1", { version: "1.0.0", entry: Schema.String })
  expect(bare.contribution({ id: "x" })).toEqual({ registry: "test/bare@1", id: "x" })
}))

it.effect("BEH-BR-238: an entry that does not fit is a defect, and a point that breaks a rule of contracts cannot be installed", () => Effect.gen(function* () {
  const menu = yield* Menu.make()
  expect(failureOf(yield* Effect.exit(menu.add("x", untyped({ titel: "X" }))))).toMatchObject({ message: containing("registry test/menu@1: the value of x does not fit") })
  const { host } = yield* installed([]), odd = (version: string, accepts?: string) => ContributionRegistry.point("test/menu@1", { version, entry: Item, target: Schema.Struct({ title: Schema.String }), ...(accepts !== undefined && { accepts }) })
  for (const [point, message] of [[odd("2.0.0"), "version 2.0.0 is not of the major in the service id"], [odd("1.0.0", "^2"), "^2 is not of the major"], [odd("1.0.0", "1"), "is not a range"]] as const)
    expect(yield* errorOf(host.install(shell(point)))).toMatchObject({ _tag: "InvalidDefinition", message: containing(message) })
}))

it.effect("BEH-BR-239: who was built with any version of the major may add; an owner that takes fewer is refused before anything stops", () => Effect.gen(function* () {
  const at = (version: string, more: { readonly accepts?: string; readonly entry?: typeof Item } = {}) => ContributionRegistry.point("test/menu@1", { version, entry: Item, target: Schema.Struct({ title: Schema.String }), ...more })
  const { host } = yield* installed([shell(at("1.2.0")), sales(at("1.1.0"))]), refused = (point: typeof Menu) => errorOf(host.plugin("shell").replace(shell(point, "1.1.0"), { config: NextConfig.source }))
  expect(states(yield* host.awaitIdle())).toEqual({ shell: "active", sales: "active" })
  // An earlier and a later owner will do.
  for (const [i, version] of ["1.0.0", "1.9.0"].entries()) yield* host.plugin("shell").replace(shell(at(version), `2.${i}.0`), { config: NextConfig.source })
  yield* host.requireActive(["shell", "sales"])
  const error = yield* refused(at("1.9.0", { accepts: "^1.2" }))
  expect(error).toMatchObject({ _tag: "IncompatibleContract", dependent: { id: "sales" }, provider: { id: "shell" }, required: "^1", provided: "1.9.0", accepts: "^1.2" })
  expect(error).toMatchObject({ message: "plugin sales requires test/menu@1 ^1, but plugin shell provides 1.9.0, which takes only what was built for ^1.2" })
  // The entries are compared too.
  const other: typeof Item = untyped(Schema.Struct({ label: Schema.String }))
  expect(yield* refused(at("1.9.0", { entry: other }))).toMatchObject({ _tag: "IncompatibleContract", mismatchedMethods: ["add"] })
  expect(states(yield* host.snapshot)).toEqual({ shell: "active", sales: "active" })
}))

interface PayShape { readonly pay: (n: number) => Effect.Effect<string>; readonly refund: (n: number) => Effect.Effect<string> }
class Pay extends Context.Service<Pay, PayShape>()("test/Pay@2") {}
const method = Contract.method({ payload: Schema.Number, success: Schema.String })
const payAt = (version: string) => Contract.make(Pay, { version, methods: { pay: method, refund: method } })
const bank = (version: string) => {
  const Banks = ContributionRegistry.pointOf(payAt(version))
  return Plugin.define({ id: "bank", requires: [Banks] }, () => Effect.flatMap(Banks, (banks) => banks.add("bank", { pay: (n) => Effect.succeed(`paid ${n}`) }, { implements: Contract.at(payAt(version), version, { methods: ["pay"] }) })))
}

it.effect("BEH-BR-239: so are those that implement a contract, and what none of them has is said", () => Effect.gen(function* () {
  const { layer, lines } = logged(), paying = (accepts?: string, version = "1.0.0") => {
    const contract = payAt("2.1.0"), point = ContributionRegistry.pointOf(contract, accepts === undefined ? {} : { accepts })
    return Plugin.define({ id: "pay", provides: { pay: contract, banks: point }, meta: { version } }, () => Effect.map(Broker.make(point, { unavailable: Effect.die }), ({ registry, service }) => ({ pay: service, banks: registry })))
  }
  yield* Effect.gen(function* () {
    const { host } = yield* installed([paying(), bank("2.0.0")])
    yield* host.requireActive(["pay", "bank"])
    expect(yield* host.use(Pay, (pay) => pay.pay(1))).toBe("paid 1")
    for (let i = 0; i < 2; i++) expect(failureOf(yield* Effect.exit(host.use(Pay, (pay) => pay.refund(1))))).toMatchObject({ _tag: "ContributionUnavailable" })
    expect(yield* errorOf(host.plugin("pay").replace(paying("^2.1", "2.0.0"), { config: NextConfig.source }))).toMatchObject({ _tag: "IncompatibleContract", serviceId: "test/Pay/implementations@2", accepts: "^2.1" })
    expect(states(yield* host.snapshot)).toEqual({ pay: "active", bank: "active" })
  }).pipe(Effect.provide(layer))
  expect(lines.filter((line) => line.includes("broker test/Pay@2: no implementation has refund: bank is of 2.0.0"))).toHaveLength(1)
}))

it.effect("BEH-BR-239: a broker tells which implementations have each method", () => Effect.gen(function* () {
  const { coverage, registry } = yield* Broker.make(ContributionRegistry.pointOf(payAt("2.1.0")), { unavailable: Effect.die }), now = Effect.map(Stream.runHead(coverage), Option.getOrThrow)
  expect(yield* now).toEqual([{ method: "pay", ids: [] }, { method: "refund", ids: [] }])
  yield* registry.add("old", { pay: () => Effect.succeed("") }, { implements: Contract.at(payAt("2.0.0"), "2.0.0", { methods: ["pay"] }) })
  expect(yield* now).toEqual([{ method: "pay", ids: ["old"] }, { method: "refund", ids: [] }])
}))

it.effect("BEH-BR-238: whoever added an entry gives it another value, and nobody sees it gone", () => Effect.gen(function* () {
  const { host } = yield* installed([shell(), sales()], { arrange: [Menu.arrangement((entry) => entry.value.badge === 0 ? Option.none() : Option.some(entry))] })
  const badges = host.use(Menu, (menu) => Effect.map(menu.view, ({ entries, revision }) => [revision, ...entries.map(({ owner, value }) => [owner?.id, value.badge])]))
  yield* host.install(Plugin.define({ id: "inbox", requires: [Menu] }, () => Effect.gen(function* () {
    const menu = yield* Menu
    yield* menu.add("inbox", { title: "Inbox", badge: 1 })
    yield* menu.update("inbox", { title: "Inbox", badge: 2 })
    // It holds the entry that it was given.
    yield* menu.use("inbox", ({ badge }) => Effect.gen(function* () {
      yield* menu.update("inbox", { title: "Inbox", badge: 3 })
      expect(badge).toBe(2)
    }))
    expect(failureOf(yield* Effect.exit(menu.update("orders", { title: "Mine" })))).toMatchObject({ message: "registry test/menu@1: orders is not of whoever updates it, but of plugin sales" })
    expect(yield* errorOf(menu.update("nothing", { title: "X" }))).toMatchObject({ _tag: "ContributionUnavailable", id: "nothing" })
    expect(failureOf(yield* Effect.exit(menu.update("inbox", untyped({}))))).toMatchObject({ message: containing("the value of inbox does not fit") })
  })))
  yield* host.requireActive(["inbox"])
  expect(yield* badges).toEqual([4, ["inbox", 3], ["sales", undefined]])
  yield* host.use(Menu, (menu) => Effect.scoped(Effect.gen(function* () {
    yield* menu.add("own", { title: "Own" })
    // The application arranges it as it was arranged when it was added.
    yield* menu.update("own", { title: "Own", badge: 0 })
    expect(Option.isNone(yield* menu.get("own"))).toBe(true)
    yield* menu.update("own", { title: "Own", badge: 5 })
    expect(Option.map(yield* menu.get("own"), ({ badge }) => badge)).toEqual(Option.some(5))
  })))
}))

it.effect("BEH-BR-168: the extension point of a service has a key that everybody finds, whoever opens it", () => Effect.gen(function* () {
  const contract = payAt("2.1.0"), Open = Extensible.pointOf(contract), extender = (version: string) => {
    const PayOpen = Extensible.pointOf(payAt(version))
    return Plugin.define({ id: "loud", requires: [PayOpen] }, () => Effect.flatMap(PayOpen, (pay) => pay.add("loud", { pay: (next, n) => Effect.map(next(n), (said) => said.toUpperCase()) }, { extends: payAt(version) })))
  }
  const { interception, registry } = yield* Extensible.opening(contract)
  const { host } = yield* installed([extender("2.0.0")], { base: Bridger.base({ provides: [Open], build: Layer.succeed(Open, registry) }), mandatoryInterceptions: [interception] })
  yield* host.install(Plugin.define({ id: "pay", provides: { pay: contract } }, () => Effect.succeed({ pay: { pay: (n: number) => Effect.succeed(`paid ${n}`), refund: () => Effect.succeed("") } })))
  yield* host.requireActive(["loud", "pay"])
  expect(yield* host.use(Pay, (pay) => pay.pay(1))).toBe("PAID 1")
  class Plain extends Context.Service<Plain, PayShape>()("test/Plain") {}
  expect([Open.key, Extensible.pointOf(Plain).key, Open.contribution({ id: "loud" })]).toEqual(["test/Pay/extensions@2", "test/Plain/extensions", { registry: "test/Pay/extensions@2", id: "loud" }])
}))
