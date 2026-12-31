// One registry for plugins of several realms (references/core BEH-BR-163, 165, 168).
import { expect } from "@effect/vitest"
import { Broker, Bridger, Contract, ContributionRegistry, HostLink, Manifest, Plugin, Proposals } from "../src/index.js"
import { Context, Effect, Option, Schema, Stream } from "effect"
import { based, errorOf, failureOf, fork, logged, settle } from "./support.js"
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
  const [acme, beta] = [yield* host.realms.open("acme", { isolate: [Look] }), yield* host.realms.open("beta", { isolate: [Look] })]
  yield* host.install(adds("shared", "home"))
  for (const realm of [acme, beta]) yield* realm.install(adds("pages", "settings"))
  yield* host.awaitIdle({ everyRealm: true })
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
  yield* acme.plugin("pages").remove()
  expect([yield* valuesOf(its), yield* valuesOf(menu.forRealm("beta"))]).toEqual([["home of default"], ["home of default", "settings of beta"]])
}))

it.effect("BEH-BR-165: a plugin sees what is there for its realm, and a shared one what is there for its caller", () => Effect.gen(function* () {
  const { acme, host } = yield* tenants, seen: Array<ReadonlyArray<string>> = []
  const look = Plugin.define({ id: "look", requires: [Menu], provides: { look: Look } }, () => Effect.map(Menu, (menu) => ({ look: { ids: valuesOf(menu) } })))
  yield* host.install(look)
  yield* acme.install(Plugin.define({ id: "reader", requires: [Menu] }, () => Effect.gen(function* () { seen.push(yield* valuesOf(yield* Menu)) })))
  yield* host.awaitIdle({ everyRealm: true })
  expect(seen).toEqual([["home of default", "settings of acme"]])
  expect(yield* host.use(Look, ({ ids }) => ids)).toEqual(["home of default"])
}))

it.effect("BEH-BR-163: an id that is for all is taken in every realm, and the error says by whom", () => Effect.gen(function* () {
  const { acme, host, menu } = yield* tenants
  yield* acme.install(adds("twice", "home"), { onFailure: "report" })
  yield* host.install(adds("late", "settings"), { onFailure: "report" })
  yield* host.awaitIdle({ everyRealm: true })
  const failures = (yield* host.snapshot).plugins.flatMap((x) => x.state === "failed" ? [x.failure.message] : [])
  expect(failures).toEqual(expect.arrayContaining([expect.stringContaining("contribution home is there already, or is still being removed: it is of plugin shared"), expect.stringContaining("contribution settings is there already, or is still being removed: it is of plugin pages of realm acme")]))
  expect(failureOf(yield* Effect.exit(Effect.scoped(menu.add("settings", "x"))))).toMatchObject({ _tag: "DuplicateContribution", owner: { id: "pages", realm: "acme" } })
}))

interface PayShape { readonly charge: (cents: number) => Effect.Effect<string> }
class Pay extends Context.Service<Pay, PayShape>()("test/Pay@1") {}
const methods = { charge: Contract.method({ payload: Schema.Number, success: Schema.String }) }, paying = Contract.make(Pay, { version: "1.0.0", methods })
it.effect("BEH-BR-168: a broker sends a call to an implementation of the realm it is made in", () => Effect.gen(function* () {
  const { registry, service } = yield* Broker.make(ContributionRegistry.pointOf(paying), { unavailable: Effect.die }), host = yield* Bridger.make({ base: based(paying, service) })
  const pays = Plugin.define({ id: "pays" }, () => Effect.gen(function* () {
    const { plugin } = yield* Plugin.Runtime
    yield* registry.add("bank", { charge: () => Effect.succeed(`bank of ${plugin.realm}`) }, { implements: paying })
  }))
  const [acme, beta] = [yield* host.realms.open("acme", { isolate: [] }), yield* host.realms.open("beta", { isolate: [] })]
  for (const realm of [acme, beta]) yield* realm.install(pays)
  yield* host.awaitIdle({ everyRealm: true })
  const charge = ({ charge }: PayShape) => charge(1)
  expect([yield* acme.use(paying, charge), yield* beta.use(paying, charge)]).toEqual(["bank of acme", "bank of beta"])
  expect(failureOf(yield* Effect.exit(host.use(paying, charge)))).toMatchObject({ _tag: "ContributionUnavailable" })
  expect((yield* (yield* registry.forRealm("beta").within("^1.0")).view).entries).toMatchObject([{ id: "bank", owner: { realm: "beta" } }])
}))

it.effect("BEH-BR-236: only the contributions of a realm, and those for all, are asked for a proposal", () => Effect.gen(function* () {
  const proposing = Contract.proposal(Pay, { version: "1.0.0", methods }), registry = yield* ContributionRegistry.make({ name: "pays", contract: proposing }), host = yield* Bridger.make()
  const pays = (id: string) => Plugin.define({ id }, () => Effect.gen(function* () {
    const { plugin } = yield* Plugin.Runtime
    yield* registry.add(id, { charge: () => Effect.succeed(`${id} of ${plugin.realm}`) }, { implements: proposing })
  }))
  const [acme, beta] = [yield* host.realms.open("acme", { isolate: [] }), yield* host.realms.open("beta", { isolate: [] })]
  yield* host.install(pays("all"))
  for (const realm of [acme, beta]) yield* realm.install(pays("bank"))
  yield* host.awaitIdle({ everyRealm: true })
  const collected = (from: ContributionRegistry.ContractReader<PayShape>) => Effect.map(Proposals.collect(from, "charge", 1, { timeout: "1 second" }), ({ proposals }) => proposals.map(({ value }) => value))
  expect([yield* collected(registry), yield* collected(registry.forRealm("beta"))]).toEqual([["all of default"], ["all of default", "bank of beta"]])
  // One that asks its own registry again, for whatever realm, would do so for ever.
  yield* Effect.scoped(Effect.gen(function* () {
    yield* registry.add("loops", { charge: () => Effect.map(Effect.orDie(collected(registry.forRealm("acme"))), String) }, { implements: proposing })
    expect(yield* errorOf(Proposals.collect(registry.forRealm("beta"), "charge", 1, { timeout: "1 second" }))).toMatchObject({ failures: [{ id: "loops", reason: "defect" }] })
  }))
}))

// ---- what whoever makes a registry decides of what others add
it.effect("BEH-BR-163: `arrange` renames, moves and hides entries, wherever they are read, and a hidden one keeps its id", () => Effect.gen(function* () {
  const menu = yield* ContributionRegistry.make<string>({ name: "menu", arrange: ({ id, owner, priority, value }) => id === "secret" ? Option.none() : Option.some(id === "last" ? { value, priority: 9 } : { value: `${value}, by ${owner?.id ?? "us"}`, priority }) })
  const host = yield* Bridger.make({ base: based(Menu, menu) })
  yield* host.install(adds("pages", "last", "secret", "home"))
  yield* host.awaitIdle()
  yield* menu.add("own", "own")
  expect((yield* menu.view).entries.map(({ id, priority, value }) => [id, priority, value])).toEqual([["home", 0, "home of default, by pages"], ["own", 0, "own, by us"], ["last", 9, "last of default"]])
  expect([yield* menu.get("secret"), yield* errorOf(menu.use("secret", Effect.succeed)), yield* menu.use("home", Effect.succeed)]).toMatchObject([Option.none(), { _tag: "ContributionUnavailable" }, "home of default, by pages"])
  expect(failureOf(yield* Effect.exit(menu.add("secret", "mine")))).toMatchObject({ _tag: "DuplicateContribution", owner: { id: "pages" } })
  yield* host.plugin("pages").remove()
  yield* menu.add("secret", "mine")
  const odd = yield* ContributionRegistry.make<string>({ name: "odd", arrange: ({ value }) => Option.some({ value, priority: NaN }) })
  expect(failureOf(yield* Effect.exit(odd.add("x", "x")))).toMatchObject({ message: "registry odd: arrange of the registry gives x a priority that is no finite number" })
}))

it.effect("BEH-BR-250: a list shows what sleeping plugins declare in the place that it will have, for the realm that asks", () => {
  const { layer, lines } = logged()
  return Effect.gen(function* () {
    const menu = yield* ContributionRegistry.make<string>({ name: "menu" }), host = yield* Bridger.make({ base: based(Menu, menu) }), Title = Schema.Struct({ title: Schema.String })
    const lazily = (id: string, contributions: Manifest.PluginManifest["contributions"]) => {
      const code = { ...Plugin.define({ id, requires: [Menu] }, () => Effect.flatMap(Menu, (menu) => menu.add(id, `page ${id}`, { priority: 5 }))), meta: { version: "1.0.0" } }
      return Plugin.lazy({ manifest: Manifest.of(code, { ...(contributions && { contributions }) }), load: Effect.succeed(code) })
    }
    const acme = yield* host.realms.open("acme", { isolate: [] }), linked = Effect.provideService(HostLink.reference, Option.some(host.link))
    const seen: Array<ReadonlyArray<string>> = []
    const told = (all: ReadonlyArray<ContributionRegistry.Listed<string, typeof Title.Type>>) => all.map((x) => x._tag === "Present" ? `${x.entry.id}: ${x.entry.value}` : `${x.id}: ${x.target.title}?`)
    const now = (from: ContributionRegistry.RegistryReader<string>) => Effect.map(Stream.runHead(ContributionRegistry.listing(from, Title)), (x) => told(Option.getOrThrow(x)))
    yield* fork(linked(Stream.runForEach(ContributionRegistry.listing(menu, Title), (all) => Effect.sync(() => { seen.push(told(all)) }))))
    yield* menu.add("home", "home")
    yield* menu.add("zoo", "zoo", { priority: 9 })
    yield* host.install(lazily("late", [{ registry: "menu", id: "late", priority: 5, target: { title: "Late" } }]))
    yield* host.install(lazily("odd", [{ registry: "menu", id: "odd", target: { name: 1 } }]))
    yield* acme.install(lazily("own", [{ registry: "menu", id: "own", target: { title: "Own" } }]))
    yield* settle
    expect(seen.at(-1)).toEqual(["home: home", "late: Late?", "zoo: zoo"])
    expect(yield* linked(now(menu.forRealm("acme")))).toEqual(["home: home", "own: Own?", "late: Late?", "zoo: zoo"])
    // Without the link nobody knows what sleeps.
    expect(yield* now(menu)).toEqual(["home: home", "zoo: zoo"])
    const before = seen.length
    yield* host.install(adds("busy"))
    yield* host.awaitIdle({ everyRealm: true })
    yield* settle
    expect(seen).toHaveLength(before)
    yield* host.wake({ _tag: "OnContribution", registry: "menu", id: "late" })
    yield* host.awaitIdle({ everyRealm: true })
    yield* settle
    expect(seen.at(-1)).toEqual(["home: home", "late: page late", "zoo: zoo"])
    expect(seen.every((all) => all.length < 2 || all.some((x) => x.startsWith("zoo")))).toBe(true)
    expect(lines.filter((line) => line.includes("does not fit"))).toHaveLength(2)
  }).pipe(Effect.provide(layer))
})
