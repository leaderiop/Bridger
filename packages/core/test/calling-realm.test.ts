// For which realm a call is made (references/core BEH-BR-145, 258).
import { describe, expect, it } from "@effect/vitest"
import { Context, Deferred, Effect, Option, Schema } from "effect"
import { Bridger, Broker, Contract, ContributionRegistry, CurrentPlugin, CurrentRealm, Event, Plugin } from "../src/index.js"

interface Asking {
  readonly realm: Effect.Effect<string>
  /** What a service is told that this one requires, and one that it takes from its own host. */
  readonly required: Effect.Effect<string>
  readonly byHost: Effect.Effect<string>
  readonly rules: Effect.Effect<ReadonlyArray<string>>
  readonly carrier: Effect.Effect<string>
  readonly who: Effect.Effect<string>
  readonly asSelf: Effect.Effect<string>
  readonly started: Effect.Effect<string>
  readonly heard: Effect.Effect<ReadonlyArray<string>>
  readonly emitted: Effect.Effect<string>
}
/** Each realm has its own. */
class Local extends Context.Service<Local, Asking>()("test/Local") {}
/** One of "default", for every realm. */
class Shared extends Context.Service<Shared, Asking>()("test/Shared") {}
class Where extends Context.Service<Where, { readonly realm: Effect.Effect<string> }>()("test/Where") {}
class Rules extends Context.Service<Rules, ContributionRegistry.Registry<string>>()("test/Rules") {}
class Carrier extends Context.Service<Carrier, { readonly name: (parcel: string) => Effect.Effect<string> }>()("test/Carrier@1") {}
const CarrierV1 = Contract.make(Carrier, { version: "1.0.0", methods: { name: Contract.method({ payload: Schema.String, success: Schema.String }) } }), Carriers = ContributionRegistry.pointOf(CarrierV1)
const Asked = Event.parallel<null, string>("test/asked"), Told = Event.emit<Deferred.Deferred<string>>("test/told")

const needs = [Bridger.Host, Bridger.Events, Where, Rules, CarrierV1] as const
const asking = Effect.gen(function* () {
  const host = yield* Bridger.Host, events = yield* Bridger.Events, where = yield* Where, rules = yield* Rules, carrier = yield* Carrier, { asSelf, start } = yield* Plugin.Runtime
  const answered = (ask: (answer: Deferred.Deferred<string>) => Effect.Effect<unknown>) => Effect.gen(function* () {
    const answer = yield* Deferred.make<string>()
    yield* ask(answer)
    return yield* Deferred.await(answer)
  })
  const service: Asking = {
    realm: CurrentRealm.get, required: where.realm, byHost: Effect.orDie(host.use(Where, ({ realm }) => realm)),
    rules: Effect.map(rules.view, ({ entries }) => entries.map(({ value }) => value)), carrier: Effect.catchDefect(carrier.name("parcel"), () => Effect.succeed("no carrier")),
    who: Effect.map(CurrentPlugin.get, Option.match({ onNone: () => "application", onSome: ({ id, realm }) => `${realm}/${id}` })),
    asSelf: asSelf(where.realm),
    started: answered((answer) => start("test", Effect.flatMap(where.realm, (realm) => Deferred.succeed(answer, realm)), { onFailure: "ignore" })),
    heard: events.parallel(Asked, null), emitted: answered((answer) => events.emit(Told, answer))
  }
  return service
})
const local = Plugin.define({ id: "local", requires: needs, provides: { local: Local } }, () => Effect.map(asking, (local) => ({ local })))
const shared = Plugin.define({ id: "shared", requires: needs, provides: { shared: Shared } }, () => Effect.map(asking, (shared) => ({ shared })))
const where = Plugin.define({ id: "where", provides: { where: Where } }, () => Effect.succeed({ where: { realm: CurrentRealm.get } }))
const listener = Plugin.define({ id: "listener", requires: [Bridger.Events], listens: [Asked, Told] }, Effect.fnUntraced(function* () {
  const events = yield* Bridger.Events
  yield* events.on(Asked, () => CurrentRealm.get)
  yield* events.on(Told, (answer) => Effect.flatMap(CurrentRealm.get, (realm) => Deferred.succeed(answer, realm)))
}))
const entries = (realm: string) => Plugin.define({ id: `entries-${realm}`, requires: [Rules, Carriers] }, Effect.fnUntraced(function* () {
  yield* (yield* Rules).add("rule", `rule of ${realm}`)
  yield* (yield* Carriers).add("carrier", { name: () => Effect.succeed(`carrier of ${realm}`) }, { implements: CarrierV1 })
}))

/** "acme" and "globex" with a `Local`, a rule and a carrier each; "default" has none of these. */
const opened = Effect.gen(function* () {
  const { registry, service } = yield* Broker.make(Carriers, { unavailable: Effect.die })
  const host = yield* Bridger.make({ base: Bridger.baseOf([Rules, yield* ContributionRegistry.make<string>({ name: "rules" })], [Carriers, registry], [CarrierV1, service]) })
  for (const plugin of [where, listener, shared]) yield* host.install(plugin)
  for (const id of ["acme", "globex"]) {
    const realm = yield* host.realms.open(id, { isolate: [Local] })
    yield* realm.install(local)
    yield* realm.install(entries(id))
  }
  return { host, acme: yield* host.realms.get("acme"), globex: yield* host.realms.get("globex") }
})
type Opened = Effect.Success<typeof opened>
const answers = (of: Asking) => Effect.all({ realm: of.realm, required: of.required, byHost: of.byHost, rules: of.rules, carrier: of.carrier, who: of.who })
const about = (realm: string, who: string) => ({ realm, required: realm, byHost: realm, rules: realm === "default" ? [] : [`rule of ${realm}`], carrier: realm === "default" ? "no carrier" : `carrier of ${realm}`, who })
/** Runs code of a plugin "caller" that is installed there, and gives what it comes to. */
const asPlugin = <A, E>(into: Opened["host"] | Opened["acme"], run: (own: { readonly host: Bridger.Host; readonly shared: Asking }) => Effect.Effect<A, E>) => Effect.gen(function* () {
  const result = yield* Deferred.make<A, E>()
  yield* into.install(Plugin.define({ id: "caller", requires: [Bridger.Host, Shared] }, () => Effect.gen(function* () {
    yield* Effect.exit(run({ host: yield* Bridger.Host, shared: yield* Shared })).pipe(Effect.flatMap((exit) => Deferred.done(result, exit)))
  })))
  return yield* Deferred.await(result)
})
const acmeOf = (host: Bridger.Host) => host.realms.get("acme")

describe("BEH-BR-145: the handle of a realm says what a call is about", () => {
  it.effect("whoever acts, and for a service of the realm as for a shared one", () => Effect.gen(function* () {
    const { acme, globex, host } = yield* opened
    const both = (from: Opened["acme"]) => from.useAll({ local: Local, shared: Shared }, ({ local, shared }) => Effect.all([answers(local), answers(shared)]))
    const expected = (who: string) => [about("acme", who), about("acme", who)]
    expect(yield* both(acme)).toEqual(expected("application"))
    expect(yield* asPlugin(host, ({ host }) => Effect.flatMap(acmeOf(host), both))).toEqual(expected("default/caller"))
    expect(yield* asPlugin(globex, ({ host }) => Effect.flatMap(acmeOf(host), both))).toEqual(expected("globex/caller"))
  }))
  it.effect("and no longer than the call", () => Effect.gen(function* () {
    const { globex } = yield* opened
    expect(yield* asPlugin(globex, ({ host }) => Effect.andThen(Effect.flatMap(acmeOf(host), (acme) => acme.use(Local, ({ realm }) => realm)), CurrentRealm.get))).toBe("globex")
  }))
  it.effect("the last one, if one is used in the other", () => Effect.gen(function* () {
    const { acme, globex } = yield* opened
    expect(yield* acme.use(Local, () => globex.use(Shared, ({ realm }) => realm))).toBe("globex")
  }))
})

describe("BEH-BR-145: the host names no realm", () => {
  it.effect("so a call is for the realm of the plugin that makes it", () => Effect.gen(function* () {
    const { globex, host } = yield* opened
    const mine = ({ host, shared }: { readonly host: Bridger.Host; readonly shared: Asking }) => Effect.all([answers(shared), host.use(Shared, answers)])
    expect(yield* asPlugin(globex, mine)).toEqual([about("globex", "globex/caller"), about("globex", "globex/caller")])
    expect(yield* asPlugin(host, mine)).toEqual([about("default", "default/caller"), about("default", "default/caller")])
    expect(yield* host.use(Shared, answers)).toEqual(about("default", "application"))
  }))
  it.effect("and within a call on a handle it is still about that realm", () => Effect.gen(function* () {
    const { acme, globex, host } = yield* opened
    expect(yield* acme.use(Local, () => host.use(Shared, answers))).toEqual(about("acme", "application"))
    expect(yield* asPlugin(globex, ({ host }) => Effect.flatMap(acmeOf(host), (acme) => acme.use(Local, () => host.use(Shared, answers))))).toEqual(about("acme", "globex/caller"))
  }))
})

it.effect("BEH-BR-145, 258: what a plugin does for itself is for its own realm, whatever the call was about", () => Effect.gen(function* () {
  const { acme, globex, host } = yield* opened
  const own = (of: Asking) => Effect.all([of.asSelf, of.started, of.heard, of.emitted])
  for (const ask of [acme.use(Shared, own), asPlugin(globex, ({ host }) => Effect.flatMap(acmeOf(host), (acme) => acme.use(Shared, own)))]) expect(yield* ask).toEqual(["default", "default", ["default"], "default"])
  const toAcme = Effect.flatMap(acmeOf(host), (acme) => acme.use(Local, own))
  expect(yield* globex.use(Local, () => toAcme)).toEqual(["acme", "acme", ["default"], "default"])
}))

it.effect("BEH-BR-145: a service that was leased answers for whoever calls it", () => Effect.gen(function* () {
  const { acme, globex } = yield* opened
  const leased = (from: Opened["acme"]) => Effect.scoped(Effect.flatMap(from.lease({ local: Local }), ({ local }) => answers(local)))
  expect(yield* leased(acme)).toEqual(about("default", "application"))
  expect(yield* asPlugin(globex, ({ host }) => Effect.flatMap(acmeOf(host), leased))).toEqual(about("globex", "globex/caller"))
}))
