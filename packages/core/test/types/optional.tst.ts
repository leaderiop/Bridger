// What the compiler must allow and refuse of optional services.
import { Context, Effect, Layer, Option, Scope } from "effect"
import { expect, test } from "tstyche"
import { type KeyMismatch, type LeaseRevoked, type LeaseTimeout, Plugin } from "../../src/index.js"

class Db extends Context.Service<Db, { readonly query: Effect.Effect<number> }>()("a/Db") {}
class Mail extends Context.Service<Mail, string>()("a/Mail") {}
declare const runtime: Plugin.RuntimeShape
declare const db: Plugin.OptionalService<{ readonly query: Effect.Effect<number> }>
declare const mail: Plugin.OptionalService<string>

test("a build may ask only for the optional services that its definition lists", () => {
  const needs = <I, S>(key: Context.Key<I, S>) => Layer.effectDiscard(Plugin.Optional(key))
  expect(Plugin.fromLayer).type.toBeCallableWith({ id: "a", requires: [], provides: [], optional: [Db, Mail], build: needs(Db) })
  expect(Plugin.fromLayer).type.not.toBeCallableWith({ id: "a", requires: [], provides: [], optional: [Mail], build: needs(Db) })
  expect(Plugin.fromLayer).type.not.toBeCallableWith({ id: "a", requires: [], provides: [], build: needs(Db) })
  // One that is required is there anyway.
  expect(Plugin.fromLayer).type.not.toBeCallableWith({ id: "a", requires: [Db], provides: [], build: needs(Db) })
  // Nor is an optional one to be had as if it were required.
  expect(Plugin.fromLayer).type.not.toBeCallableWith({ id: "a", requires: [], provides: [], optional: [Db], build: Layer.effectDiscard(Db) })
  expect(Plugin.fromLayer({ id: "a", requires: [], provides: [], optional: [Db], build: needs(Db) })).type.toBeAssignableTo<Plugin.Any>()
})
test("the way to an optional service tells that it is there, never which", () => {
  expect(Effect.runSync).type.not.toBeCallableWith(Plugin.Optional(Db))
  expect(db.isThere).type.toBe<Effect.Effect<boolean>>()
})
test("use keeps the errors and needs of the callback, and does not need the service", () => {
  expect(db.use((x) => x.query)).type.toBe<Effect.Effect<Option.Option<number>, KeyMismatch | LeaseRevoked | LeaseTimeout>>()
  expect(db.use(() => Effect.andThen(Mail, Effect.fail("no" as const)), { timeout: "1 second" })).type.toBe<Effect.Effect<Option.Option<never>, "no" | KeyMismatch | LeaseRevoked | LeaseTimeout, Mail>>()
})
test("whenAvailable gives each run the services it names and a scope, and nothing else", () => {
  runtime.whenAvailable({ db: Db, mail: Mail }, (services) => {
    expect(services).type.toBe<{ readonly db: { readonly query: Effect.Effect<number> }; readonly mail: string }>()
    return Effect.void
  })
  const start = () => runtime.whenAvailable({ db: Db }, () => Effect.scope)
  expect(start).type.toBe<() => Effect.Effect<void, never, Scope.Scope | Plugin.Optional<Db>>>()
  expect(runtime.whenAvailable).type.not.toBeCallableWith({ db }, () => Effect.void)
  expect(runtime.whenAvailable).type.not.toBeCallableWith({ db: Db }, () => Mail)
  expect(runtime.whenAvailable).type.not.toBeCallableWith({ db }, () => Effect.void, { onFailure: "retry" })
})

test("an attempt has none of the errors of a lease", () => {
  expect(db.attempt((x) => Effect.andThen(x.query, Effect.fail("no" as const)), { timeout: "1 second" })).type.toBe<Effect.Effect<Option.Option<never>, "no">>()
})
