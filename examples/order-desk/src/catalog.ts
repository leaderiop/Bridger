// The code that a shop can run, by id and version, and how a list kept as data gets it.
import type { DesiredPlugin } from "@bridger/core"
import { Effect, Schema } from "effect"
import type { Entries } from "./ledger.ts"
import { basket } from "./plugins/basket.ts"
import { basket2, brokenBasket } from "./plugins/basket-2.ts"
import { database } from "./plugins/database.ts"
import { mailer } from "./plugins/mailer.ts"
import { minimum } from "./plugins/minimum.ts"
import { orders } from "./plugins/orders.ts"
import { receipts } from "./plugins/receipts.ts"

const CATALOG: ReadonlyArray<DesiredPlugin["plugin"]> = [basket, basket2, brokenBasket, database, mailer, minimum, orders, receipts]

export class NotInCatalog extends Schema.TaggedError<NotInCatalog>()("NotInCatalog", { id: Schema.String, version: Schema.String }) {
  override get message() { return `there is no ${this.id} ${this.version}` }
}
export const desiredOf = (entries: Entries): Effect.Effect<ReadonlyArray<DesiredPlugin>, NotInCatalog> =>
  Effect.forEach(entries, ({ id, version, ...fields }) => {
    const plugin = CATALOG.find((known) => known.id === id && known.meta?.version === version)
    return plugin ? Effect.succeed({ plugin, ...fields }) : Effect.fail(new NotInCatalog({ id, version }))
  })
