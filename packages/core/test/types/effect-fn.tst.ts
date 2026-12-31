// BEH-BR-004: whatever takes a function that returns an `Effect` takes one that `Effect.fnUntraced` or `Effect.fn` makes, and tells it its parameters.
// The compiler looks into such a call before it has inferred the one around it. Get that wrong and a parameter is `any`, without an error: so each case asks for its type.
import { Bridger, type Consumer, Contract, ContributionRegistry, Event, Extensible, Interception, MandatoryInterception, type MemberCall, Plugin, type PluginId } from "../../src/index.js"
import { Context, Effect, type Exit, Layer, Schema } from "effect"
import { expect, test } from "tstyche"

class Db extends Context.Service<Db, { readonly url: string }>()("types/fn/Db") {}
class Mailer extends Context.Service<Mailer, { readonly send: (to: string) => Effect.Effect<string> }>()("types/fn/Mailer") {}
const DbV1 = Contract.makeUnchecked(Db, { version: "1.0.0", methods: {} })
const config = Schema.Struct({ host: Schema.String, rate: Schema.Number })
interface Order { readonly id: string }

test("make, with Effect.fnUntraced", () => {
  Plugin.define({ id: "p", requires: [Db], provides: { mailer: Mailer, db: Db }, config: Schema.Struct({ host: Schema.String, rate: Schema.Number }), volatile: ["rate"] }, Effect.fnUntraced(function* ({ config, current }) {
    expect(config.host).type.toBe<string>()
    expect(config).type.not.toHaveProperty("rate")
    expect((yield* current).rate).type.toBe<number>()
    const db = yield* Db
    return { db, mailer: { send: (to) => { expect(to).type.toBe<string>(); return Effect.succeed(to) } } }
  }))
  Plugin.define({ id: "p", provides: { mailer: Mailer } }, Effect.fnUntraced(function* () {
    yield* Effect.void
    return { mailer: { send: Effect.fnUntraced(function* (to) { expect(to).type.toBe<string>(); return yield* Effect.succeed(to) }) } }
  }))
  Plugin.define({ id: "p", config }, Effect.fnUntraced(function* ({ config }) { expect(config).type.not.toHaveProperty("nope"); yield* Effect.log(config.host) }))
  Plugin.define({ id: "p" }, Effect.fnUntraced(function* ({ config }) { expect(config).type.toBe<void>(); yield* Effect.void }))
})

test("make, with Effect.fn", () => {
  const plugin = Plugin.define({ id: "p", provides: { mailer: Mailer }, config: Schema.Struct({ host: Schema.String }) }, Effect.fn("make")(function* ({ config }) {
    expect(config.host).type.toBe<string>()
    if (config.host === "") return yield* Effect.fail("no host" as const)
    return { mailer: { send: Effect.fn("send")(function* (to) { expect(to).type.toBe<string>(); return yield* Effect.succeed(to) }) } }
  }))
  expect(plugin).type.toBe<Plugin.Plugin<readonly [], ReadonlyArray<typeof Mailer>, "no host", { readonly host: string }, { readonly host: string }>>()
  Plugin.define({ id: "p", provides: { mailer: Mailer } }, Effect.fn(function* () { yield* Effect.void; return { mailer: { send: (to) => Effect.succeed(to.trim()) } } }))
})

test("make, beside a range of a contract", () => {
  Plugin.define({ id: "p", requires: [DbV1.range("^1.0")], provides: { mailer: Mailer } }, Effect.fnUntraced(function* () {
    const db = yield* Db
    return { mailer: { send: Effect.fn("send")(function* (to) { expect(to).type.toBe<string>(); return yield* Effect.succeed(db.url + to) }) } }
  }))
})

test("a layer of fromLayer", () => {
  Plugin.fromLayer({ id: "p", provides: [Mailer], config }, ({ config }) => Layer.effect(Mailer, Effect.gen(function* () {
    expect(config.host).type.toBe<string>()
    yield* Effect.void
    return { send: Effect.fn("send")(function* (to) { expect(to).type.toBe<string>(); return yield* Effect.succeed(to) }) }
  })))
})

const Placed = Event.emit<Order>("types/fn/placed"), MayPlace = Event.check<Order, "no">("types/fn/may-place"), Price = Event.waterfall<Order, number>("types/fn/price"), Daily = Event.waterfall<void, number>("types/fn/daily")
test("the listeners of an event", () => {
  Effect.gen(function* () {
    const events = yield* Bridger.Events
    yield* events.on(Placed, Effect.fnUntraced(function* (order) { expect(order).type.toBe<Order>(); yield* Effect.log(order.id) }))
    yield* events.on(MayPlace, Effect.fn("mayPlace")(function* (order) { expect(order).type.toBe<Order>(); if (order.id === "") yield* Effect.fail("no" as const) }))
    yield* events.around(Price, Effect.fnUntraced(function* (order, next) { expect(order).type.toBe<Order>(); expect(next).type.toBe<Effect.Effect<number>>(); return yield* next }))
    yield* events.around(Price, Effect.fn("price")(function* (order, next) { expect(order).type.toBe<Order>(); return yield* next }))
    yield* events.around(Daily, Effect.fnUntraced(function* (next) { expect(next).type.toBe<Effect.Effect<number>>(); return yield* next }))
    yield* events.observe(Price, Effect.fnUntraced(function* (order, exit) { expect(order).type.toBe<Order>(); expect(exit).type.toBe<Exit.Exit<number>>(); yield* Effect.void }))
    yield* events.observe(Price, Effect.fn("told")(function* (order) { expect(order).type.toBe<Order>(); yield* Effect.void }))
    expect(events.around).type.not.toBeCallableWith(Price, Effect.fnUntraced(function* () { yield* Effect.void; return "no number" }))
  })
})

test("what uses a service", () => {
  Effect.gen(function* () {
    const host = yield* Bridger.make(), runtime = yield* Plugin.Runtime
    yield* host.use(Mailer, Effect.fnUntraced(function* (mailer) { expect(mailer).type.toBe<Mailer["Service"]>(); return yield* mailer.send("a") }))
    yield* host.useAll({ mailer: Mailer, db: Db }, Effect.fn("both")(function* ({ db, mailer }) { expect(db.url).type.toBe<string>(); return yield* mailer.send(db.url) }))
    yield* runtime.whenAvailable({ mailer: Mailer }, Effect.fnUntraced(function* ({ mailer }) { expect(mailer).type.toBe<Mailer["Service"]>(); yield* mailer.send("a") }))
  })
})

const MailerV1 = Contract.make(Mailer, { version: "1.0.0", methods: { send: Contract.method({ payload: Schema.String, success: Schema.String }) } })
test("a method that wraps, extends or implements one of a service", () => {
  Interception.make(Mailer, () => ({ send: Effect.fnUntraced(function* (next, to) { expect(to).type.toBe<string>(); return yield* next(to) }) }))
  Interception.make(Mailer, ({ id }, mailer) => ({ send: Effect.fn("send")(function* (_next, to) { expect(to).type.toBe<string>(); expect(id).type.toBe<string>(); return yield* mailer.send(to) }) }))
  MandatoryInterception.make(Mailer, () => ({ send: Effect.fn("send")(function* (next, to) { expect(to).type.toBe<string>(); return yield* next(to) }) }), { id: "a" })
  Interception.every(Mailer, Effect.fnUntraced(function* (next, call) { expect(call).type.toBe<MemberCall<PluginId>>(); return yield* next }))
  MandatoryInterception.every(Mailer, Effect.fn("every")(function* (next, { consumer }) { expect(consumer).type.toBe<Consumer>(); return yield* next }))
  Interception.replace(Mailer, (mailer) => ({ ...mailer, send: Effect.fnUntraced(function* (to) { expect(to).type.toBe<string>(); return yield* mailer.send(to) }) }))
  Extensible.make(Mailer, () => ({ send: Effect.fnUntraced(function* (to) { expect(to).type.toBe<string>(); return yield* Effect.succeed(to) }) }))
  Extensible.make(MailerV1, () => ({ send: Effect.fn("send")(function* (to) { expect(to).type.toBe<string>(); return yield* Effect.succeed(to) }) }))
  Effect.gen(function* () {
    const extensions = yield* Extensible.pointOf(Mailer), mailers = yield* ContributionRegistry.pointOf(MailerV1)
    yield* extensions.add("a", { send: Effect.fnUntraced(function* (next, to) { expect(to).type.toBe<string>(); return yield* next(to) }) })
    yield* mailers.add("a", { send: Effect.fnUntraced(function* (to) { expect(to).type.toBe<string>(); return yield* Effect.succeed(to) }) }, { implements: MailerV1 })
    yield* ContributionRegistry.open(mailers, "a", Effect.fn("open")(function* (mailer) { expect(mailer).type.toBe<Mailer["Service"]>(); return yield* mailer.send("a") }))
  })
})
