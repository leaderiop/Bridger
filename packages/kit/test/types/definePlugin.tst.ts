// BEH-KT-001, 002, 004: what `definePlugin` accepts and infers. What it refuses, and in which words, is in errors.test.ts.
import { Plugin } from "@bridger/core"
import { Context, Effect, Schema, type Stream } from "effect"
import { expect, test } from "tstyche"
import { definePlugin } from "../../src/index.js"

class Db extends Context.Service<Db, { readonly url: string }>()("types/Db") {}
class Mailer extends Context.Service<Mailer, { readonly send: (to: string) => Effect.Effect<void> }>()("types/Mailer") {}
const Settings = Schema.Struct({ host: Schema.String, retries: Schema.NumberFromString })
type Settings = typeof Settings.Type
type Raw = typeof Settings.Encoded
const mailer = { send: (to: string) => Effect.log(to) }

test("the result has the type that Plugin.define gives", () => {
  expect(definePlugin({ id: "p", requires: [Db], provides: Mailer, config: Settings, volatile: ["retries"], optional: [Db], make: Effect.succeed(mailer) }))
    .type.toBe<Plugin.Plugin<readonly [typeof Db], readonly [typeof Mailer], never, Settings, Raw, readonly [typeof Db], "retries">>()
  expect(definePlugin({ id: "p", make: Effect.fail("no") })).type.toBe<Plugin.Plugin<readonly [], readonly [], string, void>>()
  expect(definePlugin({ id: "p", provides: { db: Db, mailer: Mailer }, make: Effect.succeed({ db: { url: "" }, mailer }) })).type.toBeAssignableTo<Plugin.Any>()
  expect<Plugin.IdentifiersOf<ReturnType<typeof two>["provides"]>>().type.toBe<Db | Mailer>()
})
const two = () => definePlugin({ id: "p", provides: { db: Db, mailer: Mailer }, make: Effect.succeed({ db: { url: "" }, mailer }) })

test("what a function is given", () => {
  definePlugin({ id: "p", config: Settings, volatile: ["retries"], make: ({ config, current, changes }) => {
    expect(config).type.toBeAssignableTo<{ readonly host: string }>()
    expect(config).type.not.toHaveProperty("retries")
    expect(current).type.toBeAssignableTo<Effect.Effect<Settings>>()
    expect(changes).type.toBeAssignableTo<Stream.Stream<Settings>>()
    return Effect.void
  } })
})

test("a union of configurations stays one", () => {
  const Either = Schema.Union([Schema.Struct({ kind: Schema.Literal("a"), x: Schema.Number }), Schema.Struct({ kind: Schema.Literal("b"), y: Schema.Number })])
  definePlugin({ id: "p", config: Either, make: ({ config }) => Effect.log(config.kind === "a" ? config.x : config.y) })
})

test("a build may use what Plugin.define lets it use, and a scope", () => {
  definePlugin({ id: "p", requires: [Db], optional: [Mailer], config: Settings, make: Effect.gen(function* () {
    yield* Db
    yield* Plugin.Optional(Mailer)
    yield* Plugin.Config<Settings>()
    yield* Plugin.Runtime
    yield* Effect.scope
  }) })
  definePlugin({ id: "p", requires: [Db], provides: Mailer, make: Effect.succeed(mailer), health: { check: Effect.asVoid(Effect.andThen(Db, Mailer)), every: 1, timeout: 1, failureThreshold: 1 } })
})

test("keys and lists may be generic", () => {
  const stub = <I, S>(id: string, key: Context.Key<I, S>, service: S) => definePlugin({ id, provides: key, make: Effect.succeed(service) })
  const uses = <I, S>(key: Context.Key<I, S>) => definePlugin({ id: "p", requires: [key], make: Effect.asVoid(key) })
  const any = <I, S, E, R extends Plugin.Keys>(requires: R, key: Context.Key<I, S>, make: Effect.Effect<S, E, Plugin.IdentifiersOf<R>>) => definePlugin({ id: "p", requires, provides: key, make })
  expect(stub("p", Db, { url: "" })).type.toBeAssignableTo<Plugin.Any>()
  expect(uses(Db)).type.toBeAssignableTo<Plugin.Any>()
  expect(any([Db], Mailer, Effect.as(Db, mailer))).type.toBeAssignableTo<Plugin.Any>()
})

test("an environment of unknown is not accepted for a known one", () => {
  const make: Effect.Effect<void, never, unknown> = Effect.void
  expect(definePlugin).type.not.toBeCallableWith({ id: "p", make })
})
