// BEH-BR-001, 002: what the compiler must refuse. A build may need only what `requires` declares.
import { Context, Effect, Layer, Schedule, Schema, type Scope, type Stream } from "effect"
import { expect, test } from "tstyche"
import { Event, Plugin, type EventBus } from "../../src/index.js"

class Db extends Context.Service<Db, { readonly url: string }>()("types/Db") {}
class Mailer extends Context.Service<Mailer, { readonly send: Effect.Effect<void> }>()("types/Mailer") {}

const mailer = Layer.effect(Mailer, Effect.as(Db, { send: Effect.void }))
const empty = Layer.effectDiscard(Effect.void)
const Settings = Schema.Struct({ port: Schema.Number })

test("key lists are inferred as tuples, and an empty list needs no build output", () => {
  const plugin = Plugin.fromLayer({ id: "mailer", requires: [Db], provides: [Mailer] }, () => mailer)
  expect(plugin.requires).type.toBe<readonly [typeof Db]>()
  expect<Plugin.IdentifiersOf<[]>>().type.toBe<never>()
  expect(Plugin.fromLayer).type.toBeCallableWith({ id: "empty", requires: [], provides: [] }, () => empty)
})

test("an undeclared requirement and a missing provision are refused", () => {
  expect(Plugin.fromLayer).type.not.toBeCallableWith({ id: "mailer", requires: [], provides: [Mailer] }, () => mailer)
  expect(Plugin.fromLayer).type.not.toBeCallableWith({ id: "mailer", requires: [], provides: [Mailer] }, () => empty)
})

test("a build reads the runtime and the configuration type the schema decodes to", () => {
  const reads = <C>() => Layer.effectDiscard(Effect.andThen(Plugin.Runtime, Plugin.Config<C>()))
  expect(Plugin.fromLayer).type.toBeCallableWith({ id: "p", requires: [], provides: [], config: Settings }, () => reads<{ readonly port: number }>())
  expect(Plugin.fromLayer).type.not.toBeCallableWith({ id: "p", requires: [], provides: [], config: Settings }, () => reads<{ readonly port: string }>())
  expect(Plugin.fromLayer).type.not.toBeCallableWith({ id: "p", requires: [], provides: [] }, () => reads<{ readonly port: number }>())
  expect(Plugin.fromLayer).type.not.toBeCallableWith({ id: "p", requires: [], provides: [], config: Settings, volatile: ["host"] }, () => empty)
  expect(Plugin.fromLayer).type.toBeCallableWith({ id: "p", requires: [], provides: [], config: Settings, volatile: ["port"] }, () => empty)
})

test("what may change while the plugin runs is not in `value`, and the build says which fields those are", () => {
  const Tuned = Schema.Struct({ port: Schema.Number, rate: Schema.Number })
  type Tuned = typeof Tuned.Type
  const tuned = { id: "p", requires: [], provides: [], config: Tuned, volatile: ["rate"] } as const
  expect(Plugin.fromLayer).type.not.toBeCallableWith({ ...tuned }, () => Layer.effectDiscard(Plugin.Config<Tuned>()))
  expect(Plugin.fromLayer).type.toBeCallableWith({ ...tuned }, () => Layer.effectDiscard(Plugin.Config<Tuned, "rate">()))
  expect(Plugin.fromLayer).type.not.toBeCallableWith({ ...tuned, volatile: [] }, () => Layer.effectDiscard(Plugin.Config<Tuned, "rate">()))
  const loose = (plugin: Plugin.Any) => plugin
  // Also where the plugin is defined inside a call, whose parameter knows no names.
  loose(Plugin.fromLayer({ ...tuned }, () => Layer.effectDiscard(Plugin.Config<Tuned, "rate">())))
  // Here the build does not say that `rate` may change.
  // @ts-expect-error p: the layer uses a Plugin.Config of another type than config decodes to
  loose(Plugin.fromLayer({ ...tuned }, () => Layer.effectDiscard(Plugin.Config<Tuned>())))
  type Shape = Plugin.ConfigShape<Tuned, "rate">
  expect<Shape["config"]>().type.toBe<Omit<Tuned, "rate">>()
  expect<Effect.Success<Shape["current"]>>().type.toBe<Tuned>()
  expect<Plugin.ConfigShape<Tuned>["config"]>().type.toBe<Tuned>()
  // A configuration that is no object, or one of several, stays what it is.
  expect<Plugin.ConfigShape<string>["config"]>().type.toBe<string>()
  expect<Plugin.ConfigShape<{ readonly a: 1; readonly n: 1 } | { readonly b: 1; readonly n: 1 }, "n">["config"]>().type.toBe<{ readonly a: 1 } | { readonly b: 1 }>()
  expect(Plugin.fromLayer({ ...tuned }, () => Layer.effectDiscard(Plugin.Config<Tuned, "rate">()))).type.toBeAssignableTo<Plugin.Any>()
})

test("an optional volatile field does not slip through: `value` is not the whole configuration with the field not set", () => {
  const Tuned = Schema.Struct({ port: Schema.Number, rate: Schema.optionalKey(Schema.Number), level: Schema.optional(Schema.String), key: Schema.String })
  type Tuned = typeof Tuned.Type
  type Value = Plugin.ConfigShape<Tuned, "rate" | "level" | "key">["config"]
  expect<Value>().type.toBeAssignableTo<{ readonly port: number }>()
  expect<Value>().type.not.toBeAssignableTo<{ readonly port: number; readonly rate?: number }>()
  expect<Value>().type.not.toBeAssignableTo<{ readonly port: number; readonly level?: string | undefined }>()
  expect<Value>().type.not.toHaveProperty("key")
  expect<Value["rate"]>().type.not.toBeAssignableTo<number | undefined>()
  expect<Plugin.ConfigShape<Tuned, "key">["config"]>().type.toBe<Omit<Tuned, "key">>()
  // One of several forms has it as optional.
  expect<Plugin.ConfigShape<{ readonly a: 1; readonly n?: 1 } | { readonly b: 1; readonly n: 1 }, "n">["config"]>().type.not.toBeAssignableTo<{ readonly n?: 1 }>()
})

test("a field that an index signature covers cannot be volatile: `value` would still show it", () => {
  const settings = <S extends Schema.Codec<unknown, unknown>>(config: S) => ({ id: "p", requires: [], provides: [], config }) as const
  expect(Plugin.fromLayer).type.not.toBeCallableWith({ ...settings(Schema.Record(Schema.String, Schema.Number)), volatile: ["rate"] }, () => empty)
  expect(Plugin.fromLayer).type.not.toBeCallableWith({ ...settings(Schema.StructWithRest(Schema.Struct({ rate: Schema.Number }), [Schema.Record(Schema.String, Schema.Number)])), volatile: ["rate"] }, () => empty)
  const Labelled = Schema.StructWithRest(Schema.Struct({ rate: Schema.Number }), [Schema.Record(Schema.TemplateLiteral(["x-", Schema.String]), Schema.Number)])
  expect(Plugin.fromLayer).type.not.toBeCallableWith({ ...settings(Labelled), volatile: ["x-rate"] }, () => empty)
  expect(Plugin.fromLayer).type.toBeCallableWith({ ...settings(Labelled), volatile: ["rate"] }, () => empty)
  expect<Plugin.ConfigShape<typeof Labelled.Type, "rate">["config"]>().type.not.toHaveProperty("rate")
  expect(Plugin.Config<{ readonly [x: string]: number }, never>).type.toBeCallableWith()
})

test("without a schema the configuration is void, also when the plugin is defined inside a call", () => {
  const install = (plugin: Plugin.Any) => plugin
  install(Plugin.fromLayer({ id: "p", requires: [], provides: [] }, () => Layer.effectDiscard(Plugin.Config<void>())))
  expect(Plugin.fromLayer({ id: "p", requires: [], provides: [] }, () => empty)).type.toBe<Plugin.Plugin<readonly [], readonly [], never, void>>()
})

test("Plugin.Any takes every defined plugin and no plain literal", () => {
  const literal = { id: "empty", requires: [], provides: [] } as const, whole = { ...literal, build: empty }
  expect(Plugin.fromLayer(literal, () => empty)).type.toBeAssignableTo<Plugin.Any>()
  expect(Plugin.fromLayer({ id: "mailer", requires: [Db], provides: [Mailer], config: Settings }, () => mailer)).type.toBeAssignableTo<Plugin.Any>()
  expect(whole).type.not.toBeAssignableTo<Plugin.Any>()
})

declare const runtime: Plugin.RuntimeShape
test("what a build leaves for when it is published needs nothing but a scope, may fail, and gives no work that nobody runs", () => {
  expect(runtime.afterPublish(Effect.scope)).type.toBe<Effect.Effect<void>>()
  expect<Plugin.RuntimeShape["afterPublish"]>().type.toBeCallableWith(Effect.fail("no route"))
  expect<Plugin.RuntimeShape["afterPublish"]>().type.not.toBeCallableWith(Db)
  expect<Plugin.RuntimeShape["afterPublish"]>().type.not.toBeCallableWith(Effect.sync(() => Effect.void))
})
declare const events: EventBus
test("`acquire` asks for what both of its parts need, and its release cannot fail", () => {
  expect(runtime.acquire("db", Db, () => Effect.asVoid(Mailer))).type.toBe<Effect.Effect<typeof Db.Service, never, Db | Mailer | Scope.Scope>>()
  expect(runtime.acquire("db", Effect.fail("no"), () => Effect.void, { irreversible: true })).type.toBe<Effect.Effect<never, string, Scope.Scope>>()
  expect(runtime.acquire).type.not.toBeCallableWith("db", Effect.void, () => Effect.fail("no"))
  expect(runtime.acquire).type.not.toBeCallableWith("db", Effect.void, () => Effect.void, { irreversibel: true })
})
test("a health check needs nothing any more, and has defaults", () => {
  expect(runtime.checkHealth(Effect.fail("ill"))).type.toBe<Effect.Effect<void>>()
  expect(runtime.checkHealth).type.toBeCallableWith(Effect.void, { every: "1 minute" })
  expect(runtime.checkHealth).type.not.toBeCallableWith(Effect.asVoid(Db))
  // Nobody would look at it.
  expect(runtime.checkHealth).type.not.toBeCallableWith(Effect.succeed(false))
})

test("background work is given a scope of its own and nothing else; the scope it is started in is asked for", () => {
  const start = (runtime: Plugin.RuntimeShape) => runtime.background("loop", Effect.scope)
  expect(start).type.toBe<(runtime: Plugin.RuntimeShape) => Effect.Effect<void, never, Scope.Scope>>()
  // @ts-expect-error it uses types/Db, which this work does not have: get it in make first
  expect((runtime: Plugin.RuntimeShape) => runtime.background("loop", Db)).type.not.toBe<never>()
  expect<Plugin.RuntimeShape["background"]>().type.toBeCallableWith("loop", Effect.void, { onFailure: "restart", schedule: Schedule.forever })
  expect<Plugin.RuntimeShape["background"]>().type.not.toBeCallableWith("loop", Effect.void, { onFailure: "ignore", schedule: Schedule.forever })
  expect<Plugin.RuntimeShape["background"]>().type.not.toBeCallableWith("loop", Effect.void, { schedule: Schedule.forever })
  // Alone it would say nothing of whether the work runs again.
  expect<Plugin.RuntimeShape["background"]>().type.not.toBeCallableWith("loop", Effect.void, { restart: Schedule.forever })
  expect<Plugin.RuntimeShape["background"]>().type.toBeCallableWith("loop", Effect.provideService(Db, Db, { url: "db" }))
})

test("work that gives work does not compile, as nobody would run that", () => {
  const save: Effect.Effect<void, "full"> = Effect.fail("full"), lost = Effect.sync(() => save)
  expect(runtime.background).type.not.toBeCallableWith("save", lost)
  expect(runtime.start).type.not.toBeCallableWith("save", lost)
  expect(runtime.start).type.not.toBeCallableWith("save", lost, { onFailure: "ignore" })
  expect(events.on).type.not.toBeCallableWith(Event.parallel<number>("a/b"), () => lost)
  expect(events.on).type.toBeCallableWith(Event.parallel<number>("a/b"), () => Effect.void)
})

test("whoever starts work for one call says what becomes of the plugin when it fails", () => {
  const save: Effect.Effect<void, "full"> = Effect.fail("full")
  expect(runtime.start).type.not.toBeCallableWith("save", Effect.void)
  expect(runtime.start).type.toBeCallableWith("save", Effect.void, { onFailure: "ignore" })
  expect(runtime.start).type.not.toBeCallableWith("save", save)
  expect(runtime.start).type.not.toBeCallableWith("save", save, {})
  expect(runtime.start).type.toBeCallableWith("save", save, { onFailure: "ignore" })
  expect(runtime.start).type.not.toBeCallableWith("save", Effect.void, { onFailur: "ignore" })
  expect(runtime.start).type.toBeCallableWith("save", save, { onFailure: "restart" })
})

test("the function for a layer gets the configuration as `make` does", () => {
  Plugin.fromLayer({ id: "p", config: Schema.Struct({ port: Schema.Number, rate: Schema.Number }), volatile: ["rate"] }, ({ changes, config, current }) => {
    expect(config.port).type.toBe<number>()
    expect(config).type.not.toHaveProperty("rate")
    expect<Effect.Success<typeof current>>().type.toBeAssignableTo<{ readonly port: number; readonly rate: number }>()
    expect(changes).type.toBeAssignableTo<Stream.Stream<{ readonly port: number; readonly rate: number }>>()
    return empty
  })
  expect(Plugin.fromLayer).type.not.toBeCallableWith({ id: "p", build: empty })
})

test("a definition for a layer leaves out the lists that are empty, and says what does not fit", () => {
  const plugin = Plugin.fromLayer({ id: "empty" }, () => empty)
  expect(plugin.requires).type.toBe<readonly []>()
  expect(plugin.provides).type.toBe<readonly []>()
  expect(Plugin.fromLayer).type.not.toBeCallableWith({ id: "mailer", requires: [Db] }, () => Layer.provide(Layer.effectDiscard(Mailer), Layer.effectDiscard(Mailer)))
  expect(Plugin.fromLayer).type.not.toBeCallableWith({ id: "mailer", provides: [Mailer] }, () => mailer)
})
