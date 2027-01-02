// What the plugins of the order desk know of each other: services, a contract, a rule and an event. No plugin imports another.
import { Contract, ContributionRegistry, Event, Proposals } from "@bridger/core"
import { Context, type Effect, Schema } from "effect"

const Name = Schema.String.check(Schema.isPattern(/^[a-z0-9-]{1,40}$/))
export const Customer = Name
export const Item = Name
export const Quantity = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 }))
export const Cents = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
/** How many of each item. */
export const Lines = Schema.Record(Item, Quantity)
export type Lines = typeof Lines.Type
export const Destination = Schema.Literals(["home", "abroad"])
export type Destination = typeof Destination.Type

// ---- of each shop
type Row = Readonly<Record<string, unknown>>
type Value = string | number | null
export class Database extends Context.Service<Database, {
  /** Runs one statement, and gives its rows. That it does not work is a defect: nobody here can do anything about it. */
  readonly query: (sql: string, ...values: ReadonlyArray<Value>) => Effect.Effect<ReadonlyArray<Row>>
}>()("desk/Database") {}

export class Basket extends Context.Service<Basket, {
  readonly lines: (customer: string) => Effect.Effect<Lines>
  /** Sets how many, whatever it was before, so that a request can be sent twice. None takes the item out. */
  readonly put: (customer: string, item: string, quantity: number) => Effect.Effect<Lines>
  /** Empties the basket for `order`, and fills it again if that fails. What the customer puts into it meanwhile stays there. */
  readonly checkout: <A, E>(customer: string, order: (lines: Lines) => Effect.Effect<A, E>) => Effect.Effect<A, E>
}>()("desk/Basket") {}

export const Order = Schema.Struct({
  id: Schema.Int, customer: Customer, lines: Lines, destination: Destination, itemsCents: Cents, carrier: Schema.String, shippingCents: Cents
})
export type Order = typeof Order.Type
export class OrderRefused extends Schema.TaggedError<OrderRefused>()("OrderRefused", { reasons: Schema.Array(Schema.String) }) {}
export class Orders extends Context.Service<Orders, {
  readonly place: (customer: string, destination: Destination) => Effect.Effect<Order, OrderRefused | CarrierDown>
  readonly all: Effect.Effect<ReadonlyArray<Order>>
}>()("desk/Orders") {}
/** Heard by the plugins of that shop alone. */
export const OrderPlaced = Event.emit<{ readonly shop: string; readonly order: Order }>("desk/order-placed", { realm: ({ shop }) => shop })

export class Mailer extends Context.Service<Mailer, { readonly send: (to: string, text: string) => Effect.Effect<void> }>()("desk/Mailer") {}

export const Receipt = Schema.Struct({ order: Schema.Int, customer: Customer, text: Schema.String, isSent: Schema.Boolean })
export class Receipts extends Context.Service<Receipts, { readonly all: Effect.Effect<ReadonlyArray<typeof Receipt.Type>> }>()("desk/Receipts") {}

// ---- of all shops
export const Parcel = Schema.Struct({ destination: Destination, pieces: Quantity })
export const Quote = Schema.Struct({ carrier: Schema.String, cents: Cents })
export class CarrierDown extends Schema.TaggedError<CarrierDown>()("CarrierDown", {}) {}
export class Carrier extends Context.Service<Carrier, {
  readonly quote: (parcel: typeof Parcel.Type) => Effect.Effect<typeof Quote.Type, CarrierDown>
}>()("desk/Carrier@1") {}
export const CarrierV1 = Contract.make(Carrier, {
  version: "1.0.0",
  methods: { quote: Contract.method({ payload: Parcel, success: Quote, error: CarrierDown }) }
})
export const Carriers = ContributionRegistry.pointOf(CarrierV1)

export const Judgement = Proposals.Answer({ "too-small": { leastCents: Cents } })
export class OrderRule extends Context.Service<OrderRule, {
  readonly judge: (order: { readonly customer: string; readonly itemsCents: number }) => Effect.Effect<typeof Judgement.Type>
}>()("desk/OrderRule@1") {}
export const OrderRuleV1 = Contract.proposal(OrderRule, {
  version: "1.0.0",
  methods: { judge: Contract.method({ payload: Schema.Struct({ customer: Customer, itemsCents: Cents }), success: Judgement }) }
})
export const OrderRules = ContributionRegistry.pointOf(OrderRuleV1)

export class Web extends Context.Service<Web, { readonly url: string }>()("desk/Web") {}
