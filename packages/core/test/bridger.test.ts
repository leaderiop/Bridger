// Behaviour 02, the part that needs no plugin: options, base services and the host's identity.
import { expect, it } from "@effect/vitest"
import { Cause, Context, Effect, Exit, Layer } from "effect"
import { Bridger, IdGenerator } from "../src/index.js"

class Db extends Context.Service<Db, string>()("test/Db") {}

const counter = () => { let n = 0; return Layer.succeed(IdGenerator, { next: Effect.sync(() => `test-${++n}`) }) }
const snapshotOf = (options?: Bridger.BridgerOptions) => Effect.scoped(Effect.flatMap(Bridger.make(options), (host) => host.snapshot()))

it.effect("BEH-BR-009: make and layer give the same host, under its exact key", () => Effect.gen(function* () {
  expect(Bridger.Host.key).toBe("@bridger/core/Host")
  const made = yield* snapshotOf({ base: Context.make(Db, "x") }).pipe(Effect.provide(counter()))
  const layered = yield* Effect.flatMap(Bridger.Host, (host) => host.snapshot()).pipe(
    Effect.provide(Bridger.layer({ base: Context.make(Db, "x") }).pipe(Layer.provide(counter()))))
  expect(made).toEqual({ hostId: "test-1", revision: 0, plugins: [], availableServiceIds: ["@bridger/core/Host", "test/Db"] })
  expect(layered).toEqual(made)
}))

it.effect("BEH-BR-016: without a generator each host has its own id, kept for its lifetime", () => Effect.scoped(Effect.gen(function* () {
  const one = yield* Bridger.make(), two = yield* Bridger.make()
  const id = (yield* one.snapshot()).hostId
  expect(id).toMatch(/^[0-9a-f-]{36}$/)
  expect((yield* one.snapshot()).hostId).toBe(id)
  expect((yield* two.snapshot()).hostId).not.toBe(id)
})))

it.effect("BEH-BR-012: a Layer base lives exactly as long as the host", () => Effect.gen(function* () {
  const log: Array<string> = []
  const base = Layer.effect(Db, Effect.acquireRelease(Effect.sync(() => { log.push("built"); return "x" }), () => Effect.sync(() => { log.push("released") })))
  yield* Effect.scoped(Effect.gen(function* () {
    const host = yield* Bridger.make({ base })
    expect((yield* host.snapshot()).availableServiceIds).toContain("test/Db")
    expect(log).toEqual(["built"])
  }))
  expect(log).toEqual(["built", "released"])
}))

it.effect("BEH-BR-009: a base that fails to build fails both constructors with its own error", () => Effect.gen(function* () {
  const base = Layer.effect(Db, Effect.fail("no database" as const))
  expect(yield* Effect.flip(Effect.scoped(Bridger.make({ base })))).toBe("no database")
  expect(yield* Effect.flip(Effect.scoped(Layer.build(Bridger.layer({ base }))))).toBe("no database")
}))

it.effect.each<Bridger.BridgerOptions>([
  {}, { concurrency: 1 }, { concurrency: "unbounded" }, { buildTimeout: "1 second" }, { staleFailureLimit: 1 },
  { drainTimeout: "forever" }, { drainTimeout: 5 }, { closeTimeout: "forever" }, { closeTimeout: 5 }
])("BEH-BR-011 accepts %o", (options) => Effect.map(Effect.exit(snapshotOf(options)), (exit) => { expect(Exit.isSuccess(exit)).toBe(true) }))

it.effect.each<readonly [string, unknown]>([
  ["concurrency", 0], ["concurrency", 1.5], ["concurrency", NaN], ["concurrency", "all"],
  ["buildTimeout", 0], ["buildTimeout", NaN], ["buildTimeout", "forever"], ["buildTimeout", Infinity],
  ["staleFailureLimit", 0],
  ["drainTimeout", -1], ["drainTimeout", "Infinity"], ["drainTimeout", "never"],
  ["closeTimeout", 0], ["closeTimeout", Infinity]
])("BEH-BR-011 dies on %s: %s, naming the option, before the base is built", ([name, value]) => Effect.gen(function* () {
  let built = false
  const base = Layer.effect(Db, Effect.sync(() => { built = true; return "x" }))
  const exit = yield* Effect.exit(snapshotOf({ base, [name]: value }))
  expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toMatchObject({ message: expect.stringContaining(`BridgerOptions.${name} `) })
  expect(built).toBe(false)
}))
