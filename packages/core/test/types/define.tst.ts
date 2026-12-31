// BEH-BR-004: what `Plugin.define` accepts and infers. What it refuses, and in which words, is in define-errors.test.ts.
import { NextConfig, Plugin, type Host } from "../../src/index.js"
import { Context, Effect, Layer, Schema, type Stream } from "effect"
import { expect, test } from "tstyche"

class Db extends Context.Service<Db, { readonly url: string }>()("types/Db") {}
class Mailer extends Context.Service<Mailer, { readonly send: (to: string) => Effect.Effect<void> }>()("types/Mailer") {}
const Settings = Schema.Struct({ host: Schema.String, retries: Schema.NumberFromString })
type Settings = typeof Settings.Type
type Raw = typeof Settings.Encoded
const mailer = { send: (to: string) => Effect.log(to) }

test("the result has the type that Plugin.fromLayer gives", () => {
  expect(Plugin.define({ id: "p", requires: [Db], provides: { mailer: Mailer }, config: Settings, volatile: ["retries"], optional: [Db] }, () => Effect.succeed({ mailer })))
    .type.toBe<Plugin.Plugin<readonly [typeof Db], ReadonlyArray<typeof Mailer>, never, Settings, Raw, readonly [typeof Db], "retries">>()
  expect(Plugin.define({ id: "p" }, () => Effect.fail("no"))).type.toBe<Plugin.Plugin<readonly [], readonly [], string, void>>()
  // It returns no service, as it never returns: nothing is wrong with that.
  expect(Plugin.define({ id: "p", provides: { mailer: Mailer } }, () => Effect.fail("no"))).type.toBe<Plugin.Plugin<readonly [], ReadonlyArray<typeof Mailer>, string, void>>()
  expect(two()).type.toBeAssignableTo<Plugin.Any>()
  expect<Plugin.IdentifiersOf<ReturnType<typeof two>["provides"]>>().type.toBe<Db | Mailer>()
})
const two = () => Plugin.define({ id: "p", provides: { db: Db, mailer: Mailer } }, () => Effect.succeed({ db: { url: "" }, mailer }))

test("what make is given", () => {
  Plugin.define({ id: "p", config: Settings, volatile: ["retries"] }, ({ config, current, changes }) => {
    expect(config).type.toBeAssignableTo<{ readonly host: string }>()
    expect(config).type.not.toHaveProperty("retries")
    expect(current).type.toBeAssignableTo<Effect.Effect<Settings>>()
    expect(changes).type.toBeAssignableTo<Stream.Stream<Settings>>()
    return Effect.void
  })
})

test("a union of configurations stays one", () => {
  const Either = Schema.Union([Schema.Struct({ kind: Schema.Literal("a"), x: Schema.Number }), Schema.Struct({ kind: Schema.Literal("b"), y: Schema.Number })])
  Plugin.define({ id: "p", config: Either }, ({ config }) => Effect.log(config.kind === "a" ? config.x : config.y))
})

test("a build may use what Plugin.fromLayer lets it use, and a scope", () => {
  Plugin.define({ id: "p", requires: [Db], optional: [Mailer], config: Settings }, () => Effect.gen(function* () {
    yield* Db
    yield* Plugin.Optional(Mailer)
    yield* Plugin.Config<Settings>()
    yield* Plugin.Runtime
    yield* Effect.scope
  }))
  Plugin.define({ id: "p", requires: [Db], provides: { mailer: Mailer } }, () => Effect.succeed({ mailer }))
})

test("keys and lists may be generic", () => {
  const stub = <I, S>(id: string, key: Context.Key<I, S>, service: S) => Plugin.define({ id, provides: { service: key } }, () => Effect.succeed({ service }))
  const uses = <I, S>(key: Context.Key<I, S>) => Plugin.define({ id: "p", requires: [key] }, () => Effect.asVoid(key))
  const any = <I, S, E, R extends Plugin.Keys>(requires: R, key: Context.Key<I, S>, make: Effect.Effect<S, E, Plugin.IdentifiersOf<R>>) => Plugin.define({ id: "p", requires, provides: { service: key } }, () => Effect.map(make, (service) => ({ service })))
  expect(stub("p", Db, { url: "" })).type.toBeAssignableTo<Plugin.Any>()
  expect(uses(Db)).type.toBeAssignableTo<Plugin.Any>()
  expect(any([Db], Mailer, Effect.as(Db, mailer))).type.toBeAssignableTo<Plugin.Any>()
})

test("an environment of unknown is not accepted for a known one", () => {
  const make: Effect.Effect<void, never, unknown> = Effect.void
  expect(Plugin.define).type.not.toBeCallableWith({ id: "p" }, () => make)
})

declare const host: Host
declare const runtime: Plugin.RuntimeShape
test("a plugin goes wherever plugins go, with a configuration of its own type, whichever function made it", () => {
  const given: Raw = { host: "h", retries: "1" }, wrong = { host: "h", retries: 1 }, bare = Plugin.define({ id: "bare" }, () => Effect.void)
  const made = Plugin.define({ id: "p", provides: { mailer: Mailer }, config: Settings, volatile: ["retries"] }, () => Effect.succeed({ mailer }))
  const layered = Plugin.fromLayer({ id: "p", requires: [], provides: [Mailer], config: Settings, volatile: ["retries"], build: Layer.succeed(Mailer, mailer) })
  for (const plugin of [made, layered]) {
    expect(host.install).type.toBeCallableWith(plugin, { config: given })
    expect(host.install).type.not.toBeCallableWith(plugin, { config: wrong })
    expect(runtime.install).type.toBeCallableWith(plugin, { config: given })
    expect(runtime.install).type.not.toBeCallableWith(plugin, { config: wrong })
    expect(host.plugin("a").replace).type.toBeCallableWith(plugin, { config: NextConfig.value(given) })
    expect(host.plugin("a").replace).type.not.toBeCallableWith(plugin, { config: NextConfig.value(wrong) })
    expect(host.reconcile).type.toBeCallableWith("shop", [{ plugin, config: given }, { plugin: bare }])
    expect(host.reconcile).type.not.toBeCallableWith("shop", [{ plugin, config: wrong }])
    expect(Plugin.group).type.toBeCallableWith({ id: "suite" }, [{ plugin, config: given }, { plugin: bare }])
    expect(Plugin.group).type.not.toBeCallableWith({ id: "suite" }, [{ plugin, config: wrong }])
    expect(Plugin.lazy).type.toBeCallableWith({ manifest: { manifestVersion: 1, id: "p", version: "1", provides: [], requires: [] }, load: Effect.succeed(plugin) })
  }
  expect(host.install).type.not.toBeCallableWith(bare, { config: given })
})

test("one that is defined inside a call or a list is inferred as if it stood alone", () => {
  const config: Raw = { host: "h", retries: "1" }
  const all: ReadonlyArray<Plugin.Any> = [Plugin.define({ id: "p", config: Settings }, ({ config }) => Effect.log(config.host, config.retries.toFixed()))]
  expect(all).type.toBe<ReadonlyArray<Plugin.Any>>()
  void host.install(Plugin.define({ id: "p", config: Settings }, ({ config }) => Effect.log(config.retries.toFixed())), { config })
  void host.reconcile("default", [{ plugin: Plugin.define({ id: "p", config: Settings, volatile: ["retries"] }, ({ config, current }) => {
    expect(config).type.not.toHaveProperty("retries")
    return Effect.flatMap(current, ({ retries }) => Effect.log(config.host, retries.toFixed()))
  }), config }], { onFailure: "report" })
  void Plugin.group({ id: "suite" }, [{ plugin: Plugin.define({ id: "p", config: Settings }, ({ config }) => Effect.log(config.retries.toFixed())), config }])
})

test("the id may be any string, and the schema generic", () => {
  const named = (id: string) => Plugin.define({ id, provides: { mailer: Mailer } }, () => Effect.succeed({ mailer }))
  const tuned = <C, R>(config: Schema.Codec<C, R>, use: (config: C) => Effect.Effect<void>) => Plugin.define({ id: "p", config }, ({ current }) => Effect.flatMap(current, use))
  const maybe = <I, S>(key: Context.Key<I, S>) => Plugin.define({ id: "p", optional: [key] }, () => Effect.asVoid(Plugin.Optional(key)))
  expect(named("p")).type.toBeAssignableTo<Plugin.Any>()
  expect(host.install).type.toBeCallableWith(tuned(Settings, () => Effect.void), { config: { host: "h", retries: "1" } })
  expect(maybe(Db)).type.toBeAssignableTo<Plugin.Any>()
})

test("a service may lack a member that is optional, and give work where its type says so", () => {
  class Loose extends Context.Service<Loose, { readonly read: () => Effect.Effect<Effect.Effect<string>>; readonly hint?: () => Effect.Effect<void> }>()("types/Loose") {}
  const read = () => Effect.succeed(Effect.succeed("x"))
  expect(Plugin.define({ id: "p", provides: { loose: Loose } }, () => Effect.succeed({ loose: { read } }))).type.toBeAssignableTo<Plugin.Any>()
  expect(Plugin.define({ id: "p", provides: { loose: Loose } }, () => Effect.succeed({ loose: { read, hint: () => Effect.void } }))).type.toBeAssignableTo<Plugin.Any>()
})
