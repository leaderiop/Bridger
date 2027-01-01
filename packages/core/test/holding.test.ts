// What must hold does, also in the middle of a change and after a misspelling (references/core BEH-BR-081, 141, 151, 163, 168, 239).
import { describe, expect } from "@effect/vitest"
import { Context, Effect, Fiber, Layer, Schema, type Exit } from "effect"
import { Bridger, Contract, ContributionRegistry, CurrentRealm, Event, Extensible, MandatoryInterception, Plugin } from "../src/index.js"
import { A, closable, containing, errorOf, failureOf, fork, installed, logged, pass, service, settle, states } from "./support.js"
import { it } from "./watched.js"

const joined = <X, E>(fiber: Fiber.Fiber<Exit.Exit<X, E>>) => Effect.flatten(Fiber.join(fiber))
const May = Event.check<number, string>("test/may")

describe("BEH-BR-141: a rule of a plugin that is on its way back", () => {
  const rule = (delay: number) => Plugin.define({ id: "rule", requires: [Bridger.Events], listens: [May] }, () => Effect.flatMap(Bridger.Events, (events) => Effect.andThen(Effect.sleep(`${delay} seconds`), events.on(May, () => Effect.fail("no")))))
  it.effect("is waited for while it restarts or is replaced, and not once it is off or gone", () => Effect.gen(function* () {
    const { host } = yield* installed([]), check = host.use(Bridger.Events, (events) => events.check(May, 1))
    yield* host.install(rule(0))
    yield* host.requireActive(["rule"])
    for (const change of [host.plugin("rule").restart(), host.plugin("rule").replace(rule(1))]) {
      yield* fork(change)
      yield* settle
      const asked = yield* fork(Effect.flip(check))
      yield* pass("1 second")
      expect(yield* joined(asked)).toBe("no")
    }
    yield* host.plugin("rule").disable()
    yield* check
    yield* host.plugin("rule").remove()
    yield* check
  }))
})

describe("BEH-BR-081: waitFor", () => {
  it.effect("fails with what is so in the end, and not with what was so at first", () => Effect.gen(function* () {
    const { host } = yield* installed([]), slow = Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.delay(Effect.fail("no route"), "1 second")))
    yield* host.install(slow, { onFailure: "report" })
    const call = yield* fork(errorOf(host.use(A, Effect.succeed, { waitFor: "5 seconds" })))
    yield* pass("1 second")
    expect(yield* joined(call)).toMatchObject({ provider: { state: "failed" }, message: containing("no route") })
    const acme = yield* host.realms.open("acme", { isolate: [A] })
    expect(yield* errorOf(acme.use(A, Effect.succeed))).toMatchObject({ message: "test/A is not available in realm acme: nobody provides it" })
    const late = yield* fork(errorOf(acme.use(A, Effect.succeed, { waitFor: "5 seconds" })))
    yield* settle
    yield* Effect.flatMap(host.realms.get("acme"), (it) => it.retire())
    expect(yield* joined(late)).toMatchObject({ _tag: "UnknownRealm" })
  }))
})

it.effect("BEH-BR-145: a shared service learns for which realm it is called", () => Effect.gen(function* () {
  class Where extends Context.Service<Where, { readonly am: Effect.Effect<string> }>()("test/Where") {}
  const { host } = yield* installed([Plugin.define({ id: "where", provides: { where: Where } }, () => Effect.succeed({ where: { am: CurrentRealm.get } }))]), acme = yield* host.realms.open("acme", { isolate: [] })
  expect([yield* host.use(Where, ({ am }) => am), yield* acme.use(Where, ({ am }) => am)]).toEqual(["default", "acme"])
}))

it("BEH-BR-151: an interception adds no member, as that would change nothing", () => {
  class Db extends Context.Service<Db, { readonly query: (q: string) => Effect.Effect<string> }>()("test/Db") {}
  // @ts-expect-error qurey is no member of the service: it would change nothing
  MandatoryInterception.make(Db, () => ({ qurey: () => Effect.die("denied") }))
  MandatoryInterception.make(Db, () => ({ query: () => Effect.die("denied") }))
  // @ts-expect-error qurey is no member of the service: it would change nothing
  MandatoryInterception.replace(Db, (db) => ({ ...db, qurey: () => Effect.die("denied") }))
})

it.effect("BEH-BR-163: two registries of one name in one realm are a mistake", () => Effect.gen(function* () {
  const maker = (id: string) => Plugin.define({ id }, () => Effect.asVoid(ContributionRegistry.make<string>({ name: "same" }))), { host } = yield* installed([maker("one"), maker("two")])
  expect(states(yield* host.snapshot)).toEqual({ one: "active", two: "failed" })
  yield* host.plugin("one").remove()
  yield* host.plugin("two").retry()
  yield* host.requireActive(["two"])
}))

describe("BEH-BR-168, 239: an extension", () => {
  interface PayShape { readonly charge: (x: { readonly n: number; readonly note?: string }) => Effect.Effect<string>; readonly refund: (n: number) => Effect.Effect<string> }
  class Pay extends Context.Service<Pay, PayShape>()("test/Pay@1") {}
  const at = (version: `${number}.${number}.${number}`, charge: Schema.Codec<{ readonly n: number; readonly note?: string }, unknown>) => Contract.make(Pay, { version, methods: { charge: Contract.method({ payload: charge, success: Schema.String }), refund: Contract.method({ payload: Schema.Number, success: Schema.String }) } })
  const old = at("1.0.0", Schema.Struct({ n: Schema.Number })), next = at("1.1.0", Schema.Struct({ n: Schema.Number, note: Schema.optionalKey(Schema.String) }))
  const owner = (contract: typeof old, required: ReadonlyArray<string> = []) => Plugin.define({ id: "pay", provides: { pay: contract, more: Extensible.pointOf(contract) } }, () => Effect.map(
    Extensible.make(contract, () => ({ charge: ({ n }) => Effect.succeed(`${n}`), refund: (n) => Effect.succeed(`-${n}`) }), { required }), ({ registry, service }) => ({ pay: service, more: registry })))
  const fee = (members: ReadonlyArray<"charge" | "refund">) => Plugin.define({ id: "fee", requires: [Extensible.pointOf(old, { members })] }, () => Effect.flatMap(Extensible.pointOf(old, { members }), (more) =>
    more.add("fee", members.includes("charge") ? { charge: (go, x) => Effect.map(go(x), (y) => `${y}+fee`) } : { refund: (go, x) => Effect.map(go(x), (y) => `${y}+fee`) }, { extends: old })))
  it.effect("whose member the owner changes keeps the owner from being replaced, and nothing stops", () => Effect.gen(function* () {
    const { host } = yield* installed([owner(old), fee(["charge"])])
    expect(yield* errorOf(host.plugin("pay").replace(owner(next)))).toMatchObject({ _tag: "IncompatibleContract", mismatchedMethods: ["charge"] })
    expect(states(yield* host.snapshot)).toEqual({ pay: "active", fee: "active" })
    yield* host.plugin("fee").replace(fee(["refund"]))
    yield* host.plugin("pay").replace(owner(next))
    yield* host.requireActive(["pay", "fee"])
    expect(yield* host.use(next, (x) => x.refund(1))).toBe("-1+fee")
  }))
  it.effect("that the service must not go without is missed at once", () => Effect.gen(function* () {
    const { host } = yield* installed([owner(old, ["fee"])])
    expect(failureOf(yield* Effect.exit(host.use(old, (x) => x.charge({ n: 1 }))))).toMatchObject({ message: containing("needs the extension fee, which is not there") })
    yield* host.install(fee(["charge"]))
    yield* host.requireActive(["fee"])
    expect(yield* host.use(old, (x) => x.charge({ n: 1 }))).toBe("1+fee")
  }))
})

// A dispatch that waits starts who has the event in `activation` or in `listens` (BEH-BR-245): only one with neither is passed over.
for (const [where, fields, warned] of [
  ["nowhere", {}, ["Warn Bridger: the manifest of plugin lazy lacks event test/sum in activation or listens: while the plugin sleeps it is passed over there"]],
  ["in `listens`", { listens: ["test/sum"] }, []], ["in `activation`", { activation: [{ _tag: "OnEvent", eventId: "test/sum" }] }, []]
] as const) it.effect(`BEH-BR-246: the code of a lazy plugin hears an event that its manifest names ${where}`, () => Effect.gen(function* () {
  // Nobody waits for the listeners of `Loud`, so nothing is told of it.
  const Sum = Event.parallel<number, string>("test/sum"), Loud = Event.emit("test/loud"), { layer, lines } = logged()
  yield* Effect.gen(function* () {
    const code = Plugin.define({ id: "lazy", requires: [Bridger.Events], provides: { a: A }, ...("listens" in fields && { listens: [Sum] }), meta: { version: "1.0.0" } }, () => Effect.flatMap(Bridger.Events, (events) => Effect.as(Effect.andThen(events.on(Sum, () => Effect.succeed("heard")), events.on(Loud, () => Effect.void)), { a: "a" })))
    const { host } = yield* installed([]), sum = host.use(Bridger.Events, (events) => events.parallel(Sum, 1))
    yield* host.install(Plugin.lazy({ manifest: { manifestVersion: 1, id: "lazy", version: "1.0.0", provides: [{ serviceId: A.key }], requires: [{ serviceId: Bridger.Events.key }], ...fields }, load: Effect.succeed(code) }))
    // What the warning says is so.
    expect(yield* sum).toEqual(warned.length > 0 ? [] : ["heard"])
    yield* host.wake({ _tag: "OnService", serviceId: A.key })
    yield* host.requireActive(["lazy"])
    yield* settle
    expect(yield* sum).toEqual(["heard"])
  }).pipe(Effect.provide(layer))
  expect(lines).toEqual(warned)
}))

it.effect("BEH-BR-105: a host that closes while a group starts tells of no failure", () => Effect.gen(function* () {
  const { layer, lines } = logged()
  yield* Effect.gen(function* () {
    const { close, host } = yield* closable()
    yield* host.install(Plugin.group({ id: "all" }, [{ plugin: service("a", A, []) }]))
    yield* close
  }).pipe(Effect.provide(layer))
  expect(lines).toEqual([])
}))

it("BEH-BR-100: a configuration of several forms may have volatile fields", () => {
  const forms = Schema.Union([Schema.Struct({ kind: Schema.Literal("a"), url: Schema.String, rate: Schema.Number }), Schema.Struct({ kind: Schema.Literal("b"), rate: Schema.Number })])
  Plugin.define({ id: "forms", config: forms, volatile: ["rate"] }, ({ config }) => Effect.log(config.kind === "a" ? config.url : config.kind))
})
