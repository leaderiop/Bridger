import { Plugin } from "@bridger/core"
import { Deferred, Effect, Exit, Fiber, Scope, Stream } from "effect"
import { request } from "node:http"
import { DatabaseSync } from "node:sqlite"
import { expect, it } from "vitest"
import { Carriers, CarrierV1, Database } from "../src/contracts.ts"
import { desk } from "../src/desk.ts"
import { asDesk, directory, opened, run, until } from "./helpers.ts"

const chair = { quantity: 1 }

it("an order is that of its shop, at its prices, by its carrier", run(Effect.gen(function* () {
  const { ask } = yield* opened(yield* directory)
  expect(yield* ask("PUT", "/shops/north/baskets/ada/chair", chair)).toEqual({ status: 200, body: { chair: 1 } })
  yield* ask("PUT", "/shops/north/baskets/ada/lamp", { quantity: 2 })
  const order = { id: 1, customer: "ada", lines: { chair: 1, lamp: 2 }, destination: "home", itemsCents: 8700, carrier: "courier", shippingCents: 1050 }
  expect(yield* ask("POST", "/shops/north/orders", { customer: "ada", destination: "home" })).toEqual({ status: 200, body: order })
  expect((yield* ask("GET", "/shops/north/baskets/ada")).body).toEqual({})
  expect((yield* ask("GET", "/shops/north/orders")).body).toEqual([order])
  expect((yield* ask("GET", "/shops/south/orders")).body).toEqual([])

  yield* ask("PUT", "/shops/south/baskets/ada/chair", chair)
  expect((yield* ask("POST", "/shops/south/orders", { customer: "ada", destination: "home" })).body).toMatchObject({ id: 1, itemsCents: 5200, carrier: "post" })
  yield* ask("PUT", "/shops/south/baskets/ada/chair", chair)
  expect((yield* ask("POST", "/shops/south/orders", { customer: "ada", destination: "abroad" })).body).toMatchObject({ id: 2, carrier: "courier" })
})))

it("one shop refuses small orders, and the basket stays as it was", run(Effect.gen(function* () {
  const { ask, host } = yield* opened(yield* directory)
  const lamp = (shop: string) => Effect.andThen(ask("PUT", `/shops/${shop}/baskets/bob/lamp`, { quantity: 1 }), ask("POST", `/shops/${shop}/orders`, { customer: "bob", destination: "home" }))
  expect(yield* lamp("north")).toEqual({ status: 422, body: { reasons: ["order for 3000 cents at least"] } })
  expect((yield* ask("GET", "/shops/north/baskets/bob")).body).toEqual({ lamp: 1 })
  expect((yield* lamp("south")).status).toBe(200)
  // A rule that is installed and does not run is never passed over.
  const north = yield* host.realms.get("north")
  yield* north.plugin("desk/minimum").disable(asDesk)
  expect(yield* lamp("north")).toEqual({ status: 422, body: { reasons: ["the rule minimum gave no answer"] } })
  yield* north.plugin("desk/minimum").remove(asDesk)
  expect((yield* lamp("north")).status).toBe(200)
})))

it("says what is wrong with a request", run(Effect.gen(function* () {
  const { ask } = yield* opened(yield* directory)
  const place = ask("POST", "/shops/south/orders", { customer: "eve", destination: "home" })
  expect(yield* place).toEqual({ status: 422, body: { reasons: ["the basket is empty"] } })
  yield* ask("PUT", "/shops/south/baskets/eve/boat", { quantity: 1 })
  expect(yield* place).toEqual({ status: 422, body: { reasons: ["we do not sell boat"] } })
  expect(yield* ask("PUT", "/shops/south/baskets/eve/boat", { quantity: 0 })).toEqual({ status: 200, body: {} })
  for (const path of ["/shops/default/orders", "/shops/east/orders"]) expect((yield* ask("GET", path)).status).toBe(400)
  for (const quantity of [-1, 1.5, "1", 1001]) expect((yield* ask("PUT", "/shops/south/baskets/eve/lamp", { quantity })).status).toBe(400)
})))

it("receipts wait for a mailer, and a new signature needs no restart", run(Effect.gen(function* () {
  const { ask, host } = yield* opened(yield* directory)
  const receipts = (shop: string) => Effect.map(ask("GET", `/shops/${shop}/receipts`), ({ body }) => JSON.stringify(body))
  for (const shop of ["north", "south"]) {
    yield* ask("PUT", `/shops/${shop}/baskets/ada/chair`, chair)
    yield* ask("POST", `/shops/${shop}/orders`, { customer: "ada", destination: "home" })
  }
  yield* until(receipts("south"), (all) => all.includes("\"isSent\":true"))
  yield* until(receipts("north"), (all) => all.includes("\"isSent\":false"))

  const north = yield* host.realms.get("north"), south = yield* host.realms.get("south"), { mailer } = yield* Effect.promise(() => import("../src/plugins/mailer.ts"))
  yield* north.install(mailer, { config: { from: "north@desk.example", signature: "" }, ...asDesk })
  yield* until(receipts("north"), (all) => all.includes("\"isSent\":true"))

  const activation = Effect.map(south.plugin(mailer).inspect, (found) => found.state === "active" ? found.activation : undefined), before = yield* activation
  yield* south.plugin(mailer).reconfigure({ config: { from: "south@desk.example", signature: "Bye" }, ...asDesk })
  expect(before).toBeDefined()
  expect(yield* activation).toBe(before)
})))

it("another carrier takes over while the one that a shop wants is off, and an order fails when there is none", run(Effect.gen(function* () {
  const { ask, host } = yield* opened(yield* directory)
  const place = Effect.andThen(ask("PUT", "/shops/south/baskets/ada/chair", chair), ask("POST", "/shops/south/orders", { customer: "ada", destination: "home" }))
  yield* host.plugin("desk/post").disable(asDesk)
  expect((yield* place).body).toMatchObject({ carrier: "courier" })
  yield* host.plugin("desk/courier").disable(asDesk)
  expect((yield* place).status).toBe(503)
  expect((yield* ask("GET", "/shops/south/baskets/ada")).body).toEqual({ chair: 1 })
})))

it("orders are still there after a stop", run(Effect.gen(function* () {
  const path = yield* directory, placed = yield* Effect.scoped(Effect.gen(function* () {
    const { ask } = yield* opened(path)
    yield* ask("PUT", "/shops/north/baskets/ada/chair", chair)
    return (yield* ask("POST", "/shops/north/orders", { customer: "ada", destination: "home" })).body
  }))
  const { ask } = yield* opened(path)
  expect((yield* ask("GET", "/shops/north/orders")).body).toEqual([placed])
})))

it("who has asked before the stop gets an answer, and then every database is closed", run(Effect.gen(function* () {
  const path = yield* directory, scope = yield* Scope.make(), { ask, host } = yield* Scope.provide(opened(path), scope)
  const asked = yield* Deferred.make<void>(), goOn = yield* Deferred.make<void>()
  const slow = Plugin.define({ id: "test/slow", requires: [Carriers] }, () => Effect.flatMap(Carriers, (carriers) => carriers.add("slow", {
    quote: () => Effect.as(Effect.andThen(Deferred.succeed(asked, undefined), Deferred.await(goOn)), { carrier: "slow", cents: 1 })
  }, { implements: CarrierV1 })))
  yield* host.install(slow, asDesk)
  for (const id of ["desk/post", "desk/courier"]) yield* host.plugin(id).disable(asDesk)
  const queries = yield* Effect.forEach(["north", "south"], (shop) => Effect.flatMap(host.realms.get(shop), (realm) => realm.use(Database, ({ query }) => Effect.succeed(query))))

  yield* ask("PUT", "/shops/south/baskets/ada/chair", chair)
  const placing = yield* Effect.forkChild(ask("POST", "/shops/south/orders", { customer: "ada", destination: "home" }), { startImmediately: true })
  yield* Deferred.await(asked)
  const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void), { startImmediately: true })
  yield* Effect.sleep("100 millis")
  yield* Deferred.succeed(goOn, undefined)
  expect(yield* Fiber.join(placing)).toMatchObject({ status: 200, body: { carrier: "slow" } })
  yield* Fiber.join(closing)

  for (const query of queries) expect(Exit.isFailure(yield* Effect.exit(Effect.suspend(() => query("select 1"))))).toBe(true)
  const db = new DatabaseSync(`${path}/south.sqlite`)
  expect(db.prepare("select count(*) as n from orders").get()).toEqual({ n: 1 })
  db.close()
})))

/** A request whose body comes once `arrive` is called: until then the web server has taken it, and nothing of the shop is in use. */
const arriving = (url: string, path: string, body: string) => {
  const sent = request(url + path, { method: "PUT", agent: false, headers: { "content-type": "application/json", "content-length": body.length } })
  const status = new Promise<number | undefined>((resolve, reject) => { sent.on("response", (answer) => { answer.resume(); resolve(answer.statusCode) }).on("error", reject) })
  sent.flushHeaders()
  return { status, arrive: () => { sent.end(body) } }
}
it("the web server stops before the shops, so who has asked but not yet said for what gets an answer too", run(Effect.gen(function* () {
  const scope = yield* Scope.make(), { host, url } = yield* Scope.provide(desk({ directory: yield* directory, port: 0 }), scope), gone: Array<string> = []
  yield* Effect.forkScoped(Stream.runForEach(host.events, (event) => Effect.sync(() => { if (event.type === "plugin-removed") gone.push(event.plugin.id) })), { startImmediately: true })
  const { arrive, status } = arriving(url, "/shops/north/baskets/ada/chair", JSON.stringify(chair))
  yield* Effect.sleep("50 millis")
  const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void), { startImmediately: true })
  yield* Effect.sleep("100 millis")
  arrive()
  const answered = yield* Effect.promise(() => status)
  yield* Fiber.join(closing)
  expect(answered).toBe(200)
  expect(gone[0]).toBe("desk/web")
})))

it("the desk closes also when the web server cannot be taken away first", run(Effect.gen(function* () {
  const path = yield* directory, scope = yield* Scope.make(), { ask, host } = yield* Scope.provide(opened(path), scope)
  // The host refuses each change once it has begun to close.
  yield* host.shutdown(asDesk)
  yield* Scope.close(scope, Exit.void)
  expect(yield* Effect.exit(ask("GET", "/shops/north/orders"))).toMatchObject({ _tag: "Failure" })
})))
