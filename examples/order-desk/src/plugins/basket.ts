import { Plugin } from "@bridger/core"
import { Effect, Ref, Schema } from "effect"
import { Basket, Customer, Lines } from "../contracts.ts"
import { digestOf } from "../digest.ts"

const NONE: Lines = {}
export const Baskets1 = Schema.ReadonlyMap(Customer, Lines)
type Baskets = typeof Baskets1.Type

const without = <K, V>(all: ReadonlyMap<K, V>, key: K) => [...all].filter(([id]) => id !== key)
export const withLine = (lines: Lines, item: string, quantity: number): Lines =>
  Object.fromEntries([...Object.entries(lines).filter(([id]) => id !== item), ...(quantity === 0 ? [] : [[item, quantity] as const])])

/** Keeps the open baskets in memory, and hands them to the version that replaces it. */
export const basket = Plugin.define({
  id: "desk/basket",
  provides: { basket: Basket },
  meta: { version: "1.0.0", digest: await digestOf(import.meta.url) },
  handoff: { version: "1", schema: Baskets1 }
}, Effect.fnUntraced(function* () {
  const state = yield* Ref.make<Baskets>(new Map())
  const change = (customer: string, to: (lines: Lines) => Lines) => Ref.modify(state, (all) => {
    const lines = to(all.get(customer) ?? NONE)
    return [lines, new Map(Object.keys(lines).length === 0 ? without(all, customer) : [...without(all, customer), [customer, lines]])]
  })
  const take = (customer: string) => Ref.modify(state, (all) => [all.get(customer) ?? NONE, new Map(without(all, customer))])
  return {
    handoff: { export: Ref.get(state), import: (baskets) => Ref.set(state, baskets) },
    basket: {
      lines: (customer) => Effect.map(Ref.get(state), (all) => all.get(customer) ?? NONE),
      put: (customer, item, quantity) => change(customer, (lines) => withLine(lines, item, quantity)),
      checkout: (customer, order) => Effect.uninterruptibleMask((restore) => Effect.flatMap(take(customer), (lines) =>
        Effect.onError(restore(order(lines)), () => change(customer, (since) => ({ ...lines, ...since })))))
    }
  }
}))
