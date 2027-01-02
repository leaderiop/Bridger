import { Bridger, Plugin } from "@bridger/core"
import { Effect, Queue, Schema } from "effect"
import { Database, Mailer, OrderPlaced, Receipt, Receipts } from "../contracts.ts"
import { digestOf } from "../digest.ts"

const { isSent: _, ...columns } = Receipt.fields
const Stored = Schema.Struct({ ...columns, isSent: Schema.BooleanFromBit })

/** Writes a receipt for each order, and sends it once the shop has a mailer: now, or whenever one comes. */
export const receipts = Plugin.define({
  id: "desk/receipts",
  requires: [Database, Bridger.Events],
  optional: [Mailer],
  provides: { receipts: Receipts },
  meta: { version: "1.0.0", digest: await digestOf(import.meta.url) }
}, Effect.fnUntraced(function* () {
  const { query } = yield* Database, events = yield* Bridger.Events, { whenAvailable } = yield* Plugin.Runtime
  const read = (sql: string) => Effect.flatMap(query(sql), (rows) => Effect.orDie(Schema.decodeUnknownEffect(Schema.Array(Stored))(rows)))
  yield* query("create table if not exists receipts (\"order\" integer primary key, customer text not null, text text not null, isSent integer not null)")

  const written = yield* Queue.sliding<void>(1)
  yield* events.on(OrderPlaced, ({ order }) => Effect.andThen(
    query("insert into receipts values (?, ?, ?, 0)", order.id, order.customer, `order ${order.id}: ${order.itemsCents + order.shippingCents} cents, by ${order.carrier}`),
    Queue.offer(written, undefined)
  ))
  // One that is interrupted between the two is sent again: twice is better than never.
  yield* whenAvailable({ mailer: Mailer }, ({ mailer }) => Effect.forever(Effect.andThen(
    Effect.flatMap(read("select * from receipts where isSent = 0 order by \"order\""), Effect.forEach(({ customer, order, text }) =>
      Effect.andThen(mailer.send(customer, text), query("update receipts set isSent = 1 where \"order\" = ?", order)))),
    Queue.take(written)
  )))
  return { receipts: { all: read("select * from receipts order by \"order\"") } }
}))
