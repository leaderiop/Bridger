// The shops, and what each of them runs.
import type { DesiredPlugin, RealmOptions } from "@bridger/core"
import { Schema } from "effect"
import { join } from "node:path"
import { Basket, Database, Mailer, Orders, Receipts } from "./contracts.ts"
import { basket } from "./plugins/basket.ts"
import { database } from "./plugins/database.ts"
import { mailer } from "./plugins/mailer.ts"
import { minimum } from "./plugins/minimum.ts"
import { orders } from "./plugins/orders.ts"
import { receipts } from "./plugins/receipts.ts"

export const Shop = Schema.Literals(["north", "south"])
export type Shop = typeof Shop.Type

/** What each shop has for itself. Anything else, such as the carriers, they share. */
export const SHOP: RealmOptions = { isolate: [Database, Basket, Orders, Receipts, Mailer] }

const common = (shop: Shop, directory: string, prices: Readonly<Record<string, number>>): ReadonlyArray<DesiredPlugin> => [
  { plugin: database, config: { file: join(directory, `${shop}.sqlite`) } },
  { plugin: basket },
  { plugin: orders, config: { prices } },
  { plugin: receipts }
]
export const pluginsOf = (shop: Shop, directory: string): ReadonlyArray<DesiredPlugin> => {
  switch (shop) {
    case "north": return [...common(shop, directory, { chair: 4900, lamp: 1900 }), { plugin: minimum, config: { leastCents: 3000 } }]
    case "south": return [...common(shop, directory, { chair: 5200, lamp: 1700 }), { plugin: mailer, config: { from: "south@desk.example", signature: "Your shop in the south" } }]
  }
}
/** Who brings what stays in the country. Abroad it is the courier for both. */
export const CARRIER_AT_HOME: Readonly<Record<Shop, string>> = { north: "courier", south: "post" }
