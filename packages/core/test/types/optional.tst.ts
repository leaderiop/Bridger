// What the compiler must allow and refuse of optional services.
import { Context, Effect, Option, Scope } from "effect"
import { expect, test } from "tstyche"
import type { LeaseRevoked, LeaseTimeout, Plugin } from "../../src/index.js"

class Db extends Context.Service<Db, { readonly query: Effect.Effect<number> }>()("a/Db") {}
class Mail extends Context.Service<Mail, string>()("a/Mail") {}
declare const runtime: Plugin.RuntimeShape

test("optional tells that a service is there, never which", () => {
  expect(runtime.optional(Db)).type.toBe<Effect.Effect<Option.Option<void>>>()
})
test("useOptional keeps the errors and needs of the callback, and does not need the service", () => {
  expect(runtime.useOptional(Db, (db) => db.query)).type.toBe<Effect.Effect<Option.Option<number>, LeaseRevoked | LeaseTimeout>>()
  expect(runtime.useOptional(Db, () => Effect.andThen(Mail, Effect.fail("no" as const)), { timeout: "1 second" })).type.toBe<Effect.Effect<Option.Option<never>, "no" | LeaseRevoked | LeaseTimeout, Mail>>()
})
test("whenAvailable gives each run the services of the keys and a scope, and nothing else", () => {
  runtime.whenAvailable({ db: Db, mail: Mail }, (services) => {
    expect(services).type.toBe<{ readonly db: { readonly query: Effect.Effect<number> }; readonly mail: string }>()
    return Effect.void
  })
  const start = () => runtime.whenAvailable({ db: Db }, () => Effect.scope)
  expect(start).type.toBe<() => Effect.Effect<void, never, Scope.Scope>>()
  expect(runtime.whenAvailable).type.not.toBeCallableWith({ db: Db }, () => Mail)
  expect(runtime.whenAvailable).type.not.toBeCallableWith({ db: Db }, () => Effect.void, { onFailure: "retry" })
})
