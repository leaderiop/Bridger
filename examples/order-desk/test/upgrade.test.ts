import { Bridger } from "@bridger/core"
import { Effect, Fiber, Schema } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { Basket } from "../src/contracts.ts"
import { basket2 } from "../src/plugins/basket-2.ts"
import { FIRST } from "../src/shops.ts"
import { directory, opened, run } from "./helpers.ts"

type Desk = Effect.Success<ReturnType<typeof opened>>
/** The north with that version of the basket, by the way that an operator has. */
const upgraded = ({ ask }: Desk, version: string) => Effect.gen(function* () {
  const entries = FIRST.north.map((entry) => entry.id === "desk/basket" ? { ...entry, version } : entry)
  const { body } = yield* ask("POST", "/operator/shops/north/changes", { reason: "a new basket", entries }, "ada")
  const path = `/operator/changes/${Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(body).id}`
  yield* ask("POST", `${path}/approve`, undefined, "bob")
  return yield* ask("POST", `${path}/apply`, undefined, "bob")
})

it("customers go on filling their baskets while the basket is replaced, and nothing is lost", run(Effect.gen(function* () {
  const desk = yield* opened(yield* directory), { ask } = desk
  yield* ask("PUT", "/shops/north/baskets/constructor/chair", { quantity: 7 })
  const filling = yield* Effect.forkChild(Effect.forEach(Array.from({ length: 5 }, (_, customer) => customer), (customer) =>
    Effect.forEach(Array.from({ length: 60 }, (_, item) => item), (item) => ask("PUT", `/shops/north/baskets/c${customer}/i${item}`, { quantity: item + 1 })), { concurrency: "unbounded" }))
  yield* Effect.sleep("20 millis")
  expect(filling.pollUnsafe()).toBeUndefined()
  expect(yield* upgraded(desk, "2.0.0")).toMatchObject({ body: { progress: { state: "applied" } } })
  expect(filling.pollUnsafe()).toBeUndefined()
  expect(new Set((yield* Fiber.join(filling)).flat().map(({ status }) => status))).toEqual(new Set([200]))
  const full = Object.fromEntries(Array.from({ length: 60 }, (_, item) => [`i${item}`, item + 1]))
  for (let customer = 0; customer < 5; customer++) expect((yield* ask("GET", `/shops/north/baskets/c${customer}`)).body).toEqual(full)
  expect((yield* ask("GET", "/shops/north/baskets/constructor")).body).toEqual({ chair: 7 })
  expect((yield* ask("POST", "/shops/north/orders", { customer: "constructor", destination: "home" })).status).toBe(200)
  expect((yield* ask("GET", "/shops/north/baskets/constructor")).body).toEqual({})
})))

it("a version that does not start is taken back, the other shop does not notice, and the open baskets are lost", run(Effect.gen(function* () {
  const desk = yield* opened(yield* directory), { ask, host } = desk, south = yield* host.realms.get("south"), before = yield* south.snapshot
  for (const shop of ["north", "south"]) yield* ask("PUT", `/shops/${shop}/baskets/ada/chair`, { quantity: 1 })
  expect(yield* upgraded(desk, "2.1.0")).toMatchObject({ body: { progress: { state: "failed" } } })
  expect((yield* south.snapshot).plugins).toEqual(before.plugins)
  expect((yield* ask("GET", "/shops/south/baskets/ada")).body).toEqual({ chair: 1 })
  // The core keeps no state for the way back. See docs/improvement-reports/17-example-app-findings.md.
  expect(yield* ask("GET", "/shops/north/baskets/ada")).toEqual({ status: 200, body: {} })
})))

it("the new basket forgets one that nobody has changed for 30 days", run(Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install(basket2)
  const lines = host.use(Basket, (basket) => basket.lines("ada"))
  yield* host.use(Basket, (basket) => basket.put("ada", "chair", 1))
  yield* TestClock.adjust("29 days")
  expect(yield* lines).toEqual({ chair: 1 })
  yield* TestClock.adjust("1 day")
  expect(yield* lines).toEqual({})
  expect(yield* host.use(Basket, (basket) => basket.put("ada", "lamp", 1))).toEqual({ lamp: 1 })
}).pipe(Effect.provide(TestClock.layer()))))
