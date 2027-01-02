// What customers ask for. The name of a shop is that of its realm.
import type { Bridger, Plugin, UnknownRealm, UseError } from "@bridger/core"
import { Effect, Layer, Schema } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse, type HttpServerError } from "effect/http"
import { Basket, Customer, Destination, Item, Orders, Receipts, type CarrierDown, type OrderRefused } from "./contracts.ts"
import { Shop } from "./shops.ts"

const pathOf = {
  shop: HttpRouter.schemaPathParams(Schema.Struct({ shop: Shop })),
  basket: HttpRouter.schemaPathParams(Schema.Struct({ shop: Shop, customer: Customer })),
  line: HttpRouter.schemaPathParams(Schema.Struct({ shop: Shop, customer: Customer, item: Item }))
}
const Line = Schema.Struct({ quantity: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 })) })
const Placing = Schema.Struct({ customer: Customer, destination: Destination })

type Expected = Schema.SchemaError | HttpServerError.HttpServerError | OrderRefused | CarrierDown | UseError | UnknownRealm
export const said = (status: number, reasons: ReadonlyArray<string>) => HttpServerResponse.jsonUnsafe({ reasons }, { status })
/** Says to a customer what is theirs to know. The operator has the rest in the log. */
const answerTo = (error: Expected) => {
  switch (error._tag) {
    case "SchemaError": case "HttpServerError": return Effect.succeed(said(400, [error.message]))
    case "OrderRefused": return Effect.succeed(said(422, error.reasons))
    case "CarrierDown": case "ServiceUnavailable": case "KeyMismatch": case "HostClosed": case "ResolutionRefused":
    case "LeaseRevoked": case "LeaseTimeout": case "UnknownRealm":
      return Effect.as(Effect.logWarning("no answer for a customer", error), said(503, ["try again later"]))
  }
}
const answering = <A, R>(work: Effect.Effect<A, Expected, R>) => work.pipe(Effect.map((value) => HttpServerResponse.jsonUnsafe(value)), Effect.catch(answerTo))

export const customerRoutes = (host: Bridger.Host) => {
  /** Waits while a plugin is being replaced, so that a change to a shop is a slow answer and not an error. */
  const inShop = <const K extends Plugin.NamedKeys, A, E, R>(shop: Shop, keys: K, run: (services: Plugin.ServicesOf<K>) => Effect.Effect<A, E, R>) =>
    Effect.flatMap(host.realms.get(shop), (realm) => realm.useAll(keys, run, { waitFor: "5 seconds" }))
  return Layer.mergeAll(
    HttpRouter.add("GET", "/shops/:shop/baskets/:customer", answering(Effect.flatMap(pathOf.basket, ({ customer, shop }) =>
      inShop(shop, { basket: Basket }, ({ basket }) => basket.lines(customer))))),
    HttpRouter.add("PUT", "/shops/:shop/baskets/:customer/:item", answering(Effect.gen(function* () {
      const { customer, item, shop } = yield* pathOf.line, { quantity } = yield* HttpServerRequest.schemaBodyJson(Line)
      return yield* inShop(shop, { basket: Basket }, ({ basket }) => basket.put(customer, item, quantity))
    }))),
    HttpRouter.add("GET", "/shops/:shop/orders", answering(Effect.flatMap(pathOf.shop, ({ shop }) =>
      inShop(shop, { orders: Orders }, ({ orders }) => orders.all)))),
    HttpRouter.add("POST", "/shops/:shop/orders", answering(Effect.gen(function* () {
      const { shop } = yield* pathOf.shop, { customer, destination } = yield* HttpServerRequest.schemaBodyJson(Placing)
      return yield* inShop(shop, { orders: Orders }, ({ orders }) => orders.place(customer, destination))
    }))),
    HttpRouter.add("GET", "/shops/:shop/receipts", answering(Effect.flatMap(pathOf.shop, ({ shop }) =>
      inShop(shop, { receipts: Receipts }, ({ receipts }) => receipts.all))))
  )
}
