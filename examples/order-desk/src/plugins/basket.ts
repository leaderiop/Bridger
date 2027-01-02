import { Plugin } from "@bridger/core"
import { Effect, Ref } from "effect"
import { Basket, type Lines } from "../contracts.ts"
import { digestOf } from "../digest.ts"

const NONE: Lines = {}

export const basket = Plugin.define({
  id: "desk/basket",
  provides: { basket: Basket },
  meta: { version: "1.0.0", digest: digestOf(import.meta.url) }
}, Effect.fnUntraced(function* () {
  const baskets = yield* Ref.make<ReadonlyMap<string, Lines>>(new Map())
  const change = (customer: string, to: (lines: Lines) => Lines) => Ref.modify(baskets, (all) => {
    const lines = to(all.get(customer) ?? NONE), others = [...all].filter(([id]) => id !== customer)
    return [lines, new Map(Object.keys(lines).length === 0 ? others : [...others, [customer, lines]])]
  })
  const take = (customer: string) => Ref.modify(baskets, (all) => [all.get(customer) ?? NONE, new Map([...all].filter(([id]) => id !== customer))])
  return {
    basket: {
      lines: (customer) => Effect.map(Ref.get(baskets), (all) => all.get(customer) ?? NONE),
      put: (customer, item, quantity) => change(customer, (lines) =>
        Object.fromEntries([...Object.entries(lines).filter(([id]) => id !== item), ...(quantity === 0 ? [] : [[item, quantity] as const])])),
      checkout: (customer, order) => Effect.uninterruptibleMask((restore) => Effect.flatMap(take(customer), (lines) =>
        Effect.onError(restore(order(lines)), () => change(customer, (since) => ({ ...lines, ...since })))))
    }
  }
}))
