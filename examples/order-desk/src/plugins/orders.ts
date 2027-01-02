import { Bridger, Plugin, Proposals } from "@bridger/core"
import { Effect, Schema } from "effect"
import { Basket, Carrier, Cents, Database, Lines, Order, OrderPlaced, OrderRefused, OrderRules, Orders, type Judgement } from "../contracts.ts"
import { digestOf } from "../digest.ts"

const { lines: _, ...columns } = Order.fields
const Stored = Schema.Struct({ ...columns, lines: Schema.fromJsonString(Lines) })
const refused = (...reasons: ReadonlyArray<string>) => new OrderRefused({ reasons })

type Codes = typeof Judgement.Type extends Proposals.Answer<infer C> ? C : never
const words = (refusal: Proposals.Refusal<Codes>): string => {
  switch (refusal._tag) {
    case "NoAnswer": return `the rule ${refusal.by} gave no answer`
    case "Refused": switch (refusal.code) {
      case "too-small": return `order for ${refusal.details.leastCents} cents at least`
    }
  }
}

export const orders = Plugin.define({
  id: "desk/orders",
  requires: [Database, Basket, Carrier, OrderRules, Bridger.Events],
  provides: { orders: Orders },
  config: Schema.Struct({ prices: Schema.Record(Schema.String, Cents) }),
  meta: { version: "1.0.0", digest: digestOf(import.meta.url) }
}, Effect.fnUntraced(function* ({ config: { prices } }) {
  const { query } = yield* Database, basket = yield* Basket, carrier = yield* Carrier, rules = yield* OrderRules, events = yield* Bridger.Events
  const { asSelf, plugin: { realm: shop } } = yield* Plugin.Runtime
  yield* query("create table if not exists orders (id integer primary key, customer text not null, lines text not null, destination text not null, itemsCents integer not null, carrier text not null, shippingCents integer not null)")
  const decoded = (rows: unknown) => Effect.orDie(Schema.decodeUnknownEffect(Schema.Array(Stored))(rows))

  const total = (lines: Lines) => Effect.gen(function* () {
    const items = Object.entries(lines), unknown = items.filter(([item]) => !Object.hasOwn(prices, item)).map(([item]) => `we do not sell ${item}`)
    if (items.length === 0) return yield* refused("the basket is empty")
    if (unknown.length > 0) return yield* refused(...unknown)
    return items.reduce((sum, [item, quantity]) => sum + (prices[item] ?? 0) * quantity, 0)
  })
  return {
    orders: {
      all: Effect.flatMap(query("select * from orders order by id"), decoded),
      // `asSelf`: a method runs for whoever calls it. For the web server, which is of no shop, neither the rules of this shop nor its carrier would count.
      place: (customer, destination) => asSelf(basket.checkout(customer, Effect.fnUntraced(function* (lines) {
        const itemsCents = yield* total(lines)
        const verdict = yield* Proposals.decide(rules, "judge", { customer, itemsCents }, { timeout: "1 second" })
        if (verdict._tag === "Refused") return yield* refused(...verdict.refusals.map(words))
        const pieces = Object.values(lines).reduce((sum, quantity) => sum + quantity, 0)
        const { carrier: by, cents } = yield* carrier.quote({ destination, pieces })
        const [order] = yield* Effect.flatMap(query(
          "insert into orders (customer, lines, destination, itemsCents, carrier, shippingCents) values (?, ?, ?, ?, ?, ?) returning *",
          customer, JSON.stringify(lines), destination, itemsCents, by, cents
        ), decoded)
        if (order === undefined) return yield* Effect.die(new Error("the database has not returned the order"))
        yield* events.emit(OrderPlaced, { shop, order })
        return order
      })))
    }
  }
}))
