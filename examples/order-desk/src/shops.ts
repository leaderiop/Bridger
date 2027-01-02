// The shops, and what each of them runs until somebody has a change to it approved.
import type { RealmOptions } from "@bridger/core"
import { Schema } from "effect"
import { Basket, Database, Mailer, Orders, Receipts } from "./contracts.ts"
import type { Entries } from "./ledger.ts"
import { BasketState } from "./plugins/basket.ts"
import { BasketState as BasketState2 } from "./plugins/basket-2.ts"

export const Shop = Schema.Literals(["north", "south"])
export type Shop = typeof Shop.Type

/** What each shop has for itself. Anything else, such as the carriers, they share. */
export const SHOP: RealmOptions = { isolate: [Database, Basket, BasketState, BasketState2, Orders, Receipts, Mailer] }
/** The name of the list, which is the same in the realm of each shop. */
export const LIST = "shop"

const common = (prices: Readonly<Record<string, number>>): Entries => [
  { id: "desk/database", version: "1.0.0" }, // which file, desk.ts says: a rehearsal of the same list must not get that of the shop
  { id: "desk/basket", version: "1.0.0" },
  { id: "desk/orders", version: "1.0.0", config: { prices } },
  { id: "desk/receipts", version: "1.0.0" }
]
export const FIRST: Readonly<Record<Shop, Entries>> = {
  north: [...common({ chair: 4900, lamp: 1900 }), { id: "desk/minimum", version: "1.0.0", config: { leastCents: 3000 } }],
  south: [...common({ chair: 5200, lamp: 1700 }), { id: "desk/mailer", version: "1.0.0", config: { from: "south@desk.example", signature: "Your shop in the south" } }]
}
/** Who brings what stays in the country. Abroad it is the courier for both. */
export const CARRIER_AT_HOME: Readonly<Record<Shop, string>> = { north: "courier", south: "post" }
