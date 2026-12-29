// Behaviour 01 at run time: definitions are inert, and an untyped one is checked rule by rule.
import { expect, it } from "@effect/vitest"
import { Context, Effect, Layer, Schema } from "effect"
import { Plugin } from "../src/index.js"
import { containing, failureOf, installed, loaded, problemOf, untyped } from "./support.js"

class A extends Context.Service<A, number>()("test/A") {}
class B extends Context.Service<B, number>()("test/B") {}
class Settings extends Schema.Class<Settings>("Settings")({ port: Schema.Number }) {}
const Port = Schema.Struct({ port: Schema.Number })

const health = { check: Effect.void, every: "1 second", timeout: "1 second", failureThreshold: 1 }
const valid = { id: "p", requires: [A], provides: [B], build: Layer.succeed(B, 1) }
/** As an untyped loader would hand it over. */
const reasonOf = (change: object) => problemOf(loaded({ ...valid, ...change })) ?? "valid"

it("BEH-BR-001: define returns the same object and builds nothing", () => {
  let builds = 0
  const definition = { id: "p", requires: [], provides: [A], build: Layer.effect(A, Effect.sync(() => ++builds)) } as const
  expect(Plugin.fromLayer(definition)).toBe(definition)
  expect(Reflect.ownKeys(definition)).toEqual(["id", "requires", "provides", "build"])
  expect(builds).toBe(0)
})

it("BEH-BR-010: the per-activation services have their exact identifiers", () => {
  expect([Plugin.Runtime.key, Plugin.Config().key]).toEqual(["@bridger/core/Plugin.Runtime", "@bridger/core/Plugin.Config"])
})

it.each<[string, object]>([
  ["the minimal definition", {}],
  ["every optional field", { optional: [], config: Port, volatile: ["port"], health, closeTimeout: "forever" }],
  ["volatile on a schema class", { config: Settings, volatile: ["port"] }],
  ["volatile on a transformed schema", { config: Schema.Struct({ raw: Schema.Number }).pipe(Schema.decodeTo(Port)), volatile: ["port"] }]
])("BEH-BR-003 accepts %s", (_, change) => { expect(reasonOf(change)).toBe("valid") })

it.each<[string, object, string]>([
  ["a", { id: "" }, "id is"],
  ["a", { id: " p" }, "id is"],
  ["a", { id: 7 }, "id is"],
  ["b", { requires: undefined }, "requires is not a list"],
  ["b", { provides: [{ key: "test/B" }] }, "provides holds"],
  ["b", { optional: [undefined] }, "optional holds"],
  ["c", { requires: [A, A] }, "requires lists test/A twice"],
  ["c", { requires: [A, Context.Service("test/A")] }, "requires lists test/A twice"],
  ["d", { requires: [B] }, "test/B is in both requires and provides"],
  ["e", { optional: [A] }, "test/A is in both requires and optional"],
  ["f", { optional: [B] }, "test/B is in both provides and optional"],
  ["g", { volatile: ["port"] }, "volatile is declared without config"],
  ["g", { config: Port, volatile: ["host"] }, "volatile names host"],
  ["g", { config: Schema.String, volatile: ["length"] }, "volatile names length"],
  ["h", { health: { ...health, failureThreshold: 0 } }, "health.failureThreshold"],
  ["h", { health: { ...health, failureThreshold: NaN } }, "health.failureThreshold"],
  ["h", { health: { ...health, every: 0 } }, "health.every"],
  ["h", { health: { ...health, timeout: "Infinity" } }, "health.timeout"],
  ["h", { closeTimeout: 0 }, "closeTimeout"],
  ["k", { requires: [Plugin.Optional(A)] }, "requires lists @bridger/core/Plugin.Optional:test/A, which the host"],
  ["k", { optional: [Plugin.Config()] }, "optional lists @bridger/core/Plugin.Config, which the host"],
  ["k", { provides: [Plugin.Runtime] }, "provides lists @bridger/core/Plugin.Runtime, which the host"]
])("BEH-BR-003 (%s) refuses %o", (_, change, reason) => { expect(reasonOf(change)).toContain(reason) })

/** The type of the service says what its method needs, so this compiles. */
class Open extends Context.Service<Open, { readonly read: () => Effect.Effect<number, never, A> }>()("test/Open") {}
it.effect("BEH-BR-002: a method runs in the context of its caller, so what the plugin requires is not there", () => Effect.gen(function* () {
  const seen: Array<number> = []
  const { host } = yield* installed([
    Plugin.define({ id: "a", provides: { a: A } }, () => Effect.succeed({ a: 1 })),
    Plugin.define({ id: "open", requires: [A], provides: { open: Open } }, () => Effect.succeed({ open: { read: () => Effect.map(A, (a) => a) } })),
    Plugin.define({ id: "user", requires: [A, Open] }, () => Effect.gen(function* () { seen.push(yield* (yield* Open).read()) }))
  ])
  expect(seen).toEqual([1])
  expect(failureOf(yield* Effect.exit(host.use(Open, ({ read }) => untyped<Effect.Effect<number>>(read()))))).toMatchObject({ message: containing("Service not found: test/A") })
}))
