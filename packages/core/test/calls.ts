// A service with members of every kind, for the tests of what stands between it and whoever uses it.
import { Context, Effect, Layer, Schema, Stream } from "effect"
import { Contract, Plugin } from "../src/index.js"

export class Empty extends Schema.TaggedError<Empty>()("Empty", { secret: Schema.String }) {}
export interface StockShape {
  readonly site: string
  readonly total: Effect.Effect<number>
  /** Sees what the fiber carries while it runs. */
  readonly get: (item: string) => Effect.Effect<string, Empty>
  readonly adjust: (item: string) => Effect.Effect<void>
  /** Returns no effect. */
  readonly has: (item: string) => boolean
}
export class Stock extends Context.Service<Stock, StockShape>()("test/Stock") {}
/** As a class with a getter, private state and a method that calls another. */
export const stock = (inside: (item: string) => Effect.Effect<string, Empty> = (item) => Effect.succeed(item)) => {
  class Real implements StockShape {
    #site = "north"
    get site() { return this.#site }
    set site(to) { this.#site = to }
    readonly total = Effect.sync(() => this.#site.length)
    get(item: string) { return Effect.map(inside(item), (found) => `${this.#site}:${found}`) }
    adjust(item: string) { return Effect.asVoid(Effect.orDie(this.get(item))) }
    has(item: string) { if (item === "") throw new Error("no item"); return item !== "none" }
  }
  return new Real()
}
export const stocked = (service: StockShape = stock(), id = "stock"): Plugin.Any =>
  Plugin.fromLayer({ id, requires: [], provides: [Stock], meta: { version: "1.2.0", digest: "sha-1" }, build: Layer.succeed(Stock, service) })
/** Requires `Stock`, and hands it out. */
export const taker = (got: Array<StockShape>, id = "taker"): Plugin.Any =>
  Plugin.fromLayer({ id, requires: [Stock], provides: [], build: Layer.effectDiscard(Effect.map(Stock, (service) => { got.push(service) })) })

export interface PriceShape { readonly of: (item: string) => Effect.Effect<number>; readonly watch: (item: string) => Stream.Stream<number> }
export class PriceKey extends Context.Service<PriceKey, PriceShape>()("test/Price@1") {}
export const Price = Contract.make(PriceKey, { version: "1.4.0", methods: {
  of: { payload: Schema.String, success: Schema.Finite }, watch: { payload: Schema.String, success: Schema.Finite, stream: true }
} })
export const priced = Plugin.fromLayer({ id: "price", requires: [], provides: [Contract.at(Price, "1.3.0", { methods: ["of", "watch"] })], build: Layer.succeed(PriceKey, { of: () => Effect.succeed(7), watch: () => Stream.make(1, 2) }) })
