// One registry for plugins of several realms (references/core BEH-BR-163, 165, 168).
import { expect } from "@effect/vitest"
import { Broker, Bridger, Contract, ContributionRegistry, Plugin, Proposals } from "../src/index.js"
import { Context, Effect, Option, Schema, Stream } from "effect"
import { based, errorOf, failureOf } from "./support.js"
import { it } from "./watched.js"

class Menu extends Context.Service<Menu, ContributionRegistry.Registry<string>>()("test/Menu") {}
class Look extends Context.Service<Look, { readonly ids: Effect.Effect<ReadonlyArray<string>> }>()("test/Look") {}
const valuesOf = (reader: ContributionRegistry.RegistryReader<string>) => Effect.map(reader.view, ({ entries }) => entries.map((x) => x.value))
const adds = (name: string, ...items: ReadonlyArray<string>) => Plugin.define({ id: name, requires: [Menu] }, () => Effect.gen(function* () {
  const menu = yield* Menu, { plugin } = yield* Plugin.Runtime
  yield* Effect.forEach(items, (item) => menu.add(item, `${item} of ${plugin.realm}`), { discard: true })
}))
/** Two tenants with a page of the same id each, and one page that is for all. */
const tenants = Effect.gen(function* () {
  const menu = yield* ContributionRegistry.make<string>({ name: "menu" }), host = yield* Bridger.make({ base: based(Menu, menu) })
  const [acme, beta] = [yield* host.defineRealm("acme", { isolate: [Look] }), yield* host.defineRealm("beta", { isolate: [Look] })]
  yield* host.install(adds("shared", "home"))
  for (const realm of [acme, beta]) yield* realm.install(adds("pages", "settings"))
  yield* host.awaitIdle()
  return { menu, host, acme, beta }
})

it.effect("BEH-BR-163, 165: each realm sees its own contributions and those for all, though the ids are the same", () => Effect.gen(function* () {
  const { acme, beta, host, menu } = yield* tenants
  expect(yield* host.requireActive(["shared"])).toBeUndefined()
  expect([yield* valuesOf(menu.forRealm("acme")), yield* valuesOf(menu.forRealm("beta")), yield* valuesOf(menu)]).toEqual([["home of default", "settings of acme"], ["home of default", "settings of beta"], ["home of default"]])
  // Every way to read goes by the same rule, and so does the handle of a realm.
  const its = menu.forRealm("acme")
  expect([yield* its.get("settings"), yield* its.use("settings", Effect.succeed), yield* Effect.scoped(its.acquire("home"))]).toEqual([Option.some("settings of acme"), "settings of acme", "home of default"])
  expect(yield* its.useAll(({ entries }) => Effect.succeed(entries.length))).toBe(2)
  expect(yield* Stream.runHead(its.changes)).toMatchObject({ value: { entries: [{ id: "home" }, { id: "settings", owner: { id: "pages", realm: "acme" } }] } })
  expect(yield* beta.use(Menu, valuesOf)).toEqual(["home of default", "settings of beta"])
  expect(yield* host.use(Menu, valuesOf)).toEqual(["home of default"])
  expect(yield* errorOf(menu.use("settings", Effect.succeed))).toMatchObject({ _tag: "ContributionUnavailable" })
  // One that goes takes nothing of the other with it.
  yield* acme.remove("pages")
  expect([yield* valuesOf(its), yield* valuesOf(menu.forRealm("beta"))]).toEqual([["home of default"], ["home of default", "settings of beta"]])
}))

it.effect("BEH-BR-165: a plugin sees what is there for its realm, and a shared one what is there for its caller", () => Effect.gen(function* () {
  const { acme, host } = yield* tenants, seen: Array<ReadonlyArray<string>> = []
  const look = Plugin.define({ id: "look", requires: [Menu], provides: { look: Look } }, () => Effect.map(Menu, (menu) => ({ look: { ids: valuesOf(menu) } })))
  yield* host.install(look)
  yield* acme.install(Plugin.define({ id: "reader", requires: [Menu] }, () => Effect.gen(function* () { seen.push(yield* valuesOf(yield* Menu)) })))
  yield* host.awaitIdle()
  expect(seen).toEqual([["home of default", "settings of acme"]])
  expect(yield* host.use(Look, ({ ids }) => ids)).toEqual(["home of default"])
}))

it.effect("BEH-BR-163: an id that is for all is taken in every realm, and the error says by whom", () => Effect.gen(function* () {
  const { acme, host, menu } = yield* tenants
  yield* acme.install(adds("twice", "home"))
  yield* host.install(adds("late", "settings"))
  yield* host.awaitIdle()
  const failures = (yield* host.snapshot).plugins.flatMap((x) => x.state === "failed" ? [x.failure.message] : [])
  expect(failures).toEqual(expect.arrayContaining([expect.stringContaining("contribution home is there already, or is still being removed: it is of plugin shared"), expect.stringContaining("contribution settings is there already, or is still being removed: it is of plugin pages of realm acme")]))
  expect(failureOf(yield* Effect.exit(Effect.scoped(menu.add("settings", "x"))))).toMatchObject({ _tag: "DuplicateContribution", owner: { id: "pages", realm: "acme" } })
}))

interface PayShape { readonly charge: (cents: number) => Effect.Effect<string> }
class Pay extends Context.Service<Pay, PayShape>()("test/Pay@1") {}
const methods = { charge: Contract.method({ payload: Schema.Number, success: Schema.String }) }, paying = Contract.make(Pay, { version: "1.0.0", methods })
it.effect("BEH-BR-168: a broker sends a call to an implementation of the realm it is made in", () => Effect.gen(function* () {
  const { registry, service } = yield* Broker.make(paying), host = yield* Bridger.make({ base: based(paying, service) })
  const pays = Plugin.define({ id: "pays" }, () => Effect.gen(function* () {
    const { plugin } = yield* Plugin.Runtime
    yield* registry.add("bank", { charge: () => Effect.succeed(`bank of ${plugin.realm}`) }, { implements: paying })
  }))
  const [acme, beta] = [yield* host.defineRealm("acme", { isolate: [] }), yield* host.defineRealm("beta", { isolate: [] })]
  for (const realm of [acme, beta]) yield* realm.install(pays)
  yield* host.awaitIdle()
  const charge = ({ charge }: PayShape) => charge(1)
  expect([yield* acme.use(paying, charge), yield* beta.use(paying, charge)]).toEqual(["bank of acme", "bank of beta"])
  expect(yield* errorOf(host.use(paying, charge))).toMatchObject({ _tag: "ContributionUnavailable" })
  expect((yield* (yield* registry.forRealm("beta").within("^1.0")).view).entries).toMatchObject([{ id: "bank", owner: { realm: "beta" } }])
}))

it.effect("BEH-BR-236: only the contributions of a realm, and those for all, are asked for a proposal", () => Effect.gen(function* () {
  const proposing = Contract.proposal(Pay, { version: "1.0.0", methods }), registry = yield* ContributionRegistry.make({ name: "pays", contract: proposing }), host = yield* Bridger.make()
  const pays = (id: string) => Plugin.define({ id }, () => Effect.gen(function* () {
    const { plugin } = yield* Plugin.Runtime
    yield* registry.add(id, { charge: () => Effect.succeed(`${id} of ${plugin.realm}`) }, { implements: proposing })
  }))
  const [acme, beta] = [yield* host.defineRealm("acme", { isolate: [] }), yield* host.defineRealm("beta", { isolate: [] })]
  yield* host.install(pays("all"))
  for (const realm of [acme, beta]) yield* realm.install(pays("bank"))
  yield* host.awaitIdle()
  const collected = (from: ContributionRegistry.ContractReader<PayShape>) => Effect.map(Proposals.collect(from, "charge", 1, { timeout: "1 second" }), ({ proposals }) => proposals.map(({ value }) => value))
  expect([yield* collected(registry), yield* collected(registry.forRealm("beta"))]).toEqual([["all of default"], ["all of default", "bank of beta"]])
  // One that asks its own registry again, for whatever realm, would do so for ever.
  yield* Effect.scoped(Effect.gen(function* () {
    yield* registry.add("loops", { charge: () => Effect.map(Effect.orDie(collected(registry.forRealm("acme"))), String) }, { implements: proposing })
    expect(yield* errorOf(Proposals.collect(registry.forRealm("beta"), "charge", 1, { timeout: "1 second" }))).toMatchObject({ failures: [{ id: "loops", reason: "defect" }] })
  }))
}))
