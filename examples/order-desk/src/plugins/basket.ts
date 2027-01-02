import { Plugin } from "@bridger/core"
import { Context, Effect, Ref, Schema } from "effect"
import { Basket, Customer, Lines } from "../contracts.ts"
import { digestOf } from "../digest.ts"

const NONE: Lines = {}
export const Baskets1 = Schema.ReadonlyMap(Customer, Lines)
type Baskets = typeof Baskets1.Type
/** For the handoff alone: it reaches only what the plugin provides. */
export class BasketState extends Context.Service<BasketState, Ref.Ref<Baskets>>()("desk/BasketState@1") {}

const without = <K, V>(all: ReadonlyMap<K, V>, key: K) => [...all].filter(([id]) => id !== key)
export const withLine = (lines: Lines, item: string, quantity: number): Lines =>
  Object.fromEntries([...Object.entries(lines).filter(([id]) => id !== item), ...(quantity === 0 ? [] : [[item, quantity] as const])])

/** Keeps the open baskets in memory, and hands them to the version that replaces it. */
export const basket = Plugin.define({
  id: "desk/basket",
  provides: { basket: Basket, state: BasketState },
  meta: { version: "1.0.0", digest: digestOf(import.meta.url) },
  handoff: Plugin.handoff({
    version: "1",
    schema: Baskets1,
    export: Effect.flatMap(BasketState, Ref.get),
    import: (baskets) => Effect.flatMap(BasketState, Ref.set(baskets))
  })
}, Effect.fnUntraced(function* () {
  const state = yield* Ref.make<Baskets>(new Map())
  const change = (customer: string, to: (lines: Lines) => Lines) => Ref.modify(state, (all) => {
    const lines = to(all.get(customer) ?? NONE)
    return [lines, new Map(Object.keys(lines).length === 0 ? without(all, customer) : [...without(all, customer), [customer, lines]])]
  })
  const take = (customer: string) => Ref.modify(state, (all) => [all.get(customer) ?? NONE, new Map(without(all, customer))])
  return {
    state,
    basket: {
      lines: (customer) => Effect.map(Ref.get(state), (all) => all.get(customer) ?? NONE),
      put: (customer, item, quantity) => change(customer, (lines) => withLine(lines, item, quantity)),
      checkout: (customer, order) => Effect.uninterruptibleMask((restore) => Effect.flatMap(take(customer), (lines) =>
        Effect.onError(restore(order(lines)), () => change(customer, (since) => ({ ...lines, ...since })))))
    }
  }
}))
