// The application: one host, the carriers that all share, a realm for each shop, and the web server in front.
import { Bridger, Broker } from "@bridger/core"
import { Effect, Option, Schema } from "effect"
import { CarrierDown, Carriers, CarrierV1, OrderRules, Parcel, Web } from "./contracts.ts"
import { courier, post } from "./plugins/carriers.ts"
import { web } from "./plugins/web.ts"
import { CARRIER_AT_HOME, pluginsOf, Shop, SHOP } from "./shops.ts"

export interface DeskOptions {
  /** Where each shop has its database. */
  readonly directory: string
  /** 0 for any that is free. */
  readonly port: number
}
const isParcel = Schema.is(Parcel), isShop = Schema.is(Shop)

/** Runs once all of it does, until the scope closes. */
export const desk = Effect.fnUntraced(function* ({ directory, port }: DeskOptions) {
  const { registry, service } = yield* Broker.make(Carriers, {
    unavailable: () => Effect.fail(new CarrierDown()),
    // The one that the shop wants, and any other while that is not there.
    select: ({ entries }, { args: [parcel], realm }) => {
      const wanted = isParcel(parcel) && parcel.destination === "abroad" ? "courier" : isShop(realm) ? CARRIER_AT_HOME[realm] : undefined
      return Effect.succeed(Option.map(Option.fromUndefinedOr(entries.find(({ id }) => id === wanted) ?? entries[0]), ({ id }) => id))
    }
  })
  const host = yield* Bridger.make({
    base: Bridger.baseOf([CarrierV1, service], [Carriers, registry], [OrderRules, yield* OrderRules.make()]),
    // So a service that is forgotten in `SHOP` is refused, and does not become that of both shops.
    shared: [Web],
    timeouts: { shutdown: "20 seconds" }
  })
  yield* host.reconcile("carriers", [{ plugin: post }, { plugin: courier }])
  yield* Effect.forEach(Shop.literals, (shop) => Effect.flatMap(host.realms.open(shop, SHOP), (realm) =>
    realm.reconcile("shop", pluginsOf(shop, directory))), { concurrency: "unbounded", discard: true })
  // Last, so that nobody is let in before the shops are open.
  yield* host.reconcile("front", [{ plugin: web, config: { port } }])
  return { host, url: yield* host.use(Web, ({ url }) => Effect.succeed(url)) }
})
