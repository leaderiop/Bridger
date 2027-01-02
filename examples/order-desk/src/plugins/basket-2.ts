// The basket since 2.0.0: it forgets one that nobody has changed for 30 days. Its state has a new form for that.
import { Plugin } from "@bridger/core"
import { Clock, Context, Duration, Effect, Ref, Schema } from "effect"
import { Basket, Customer, Lines } from "../contracts.ts"
import { digestOf } from "../digest.ts"
import { Baskets1, withLine } from "./basket.ts"

const NONE: Lines = {}, KEPT = Duration.toMillis("30 days")
const Baskets = Schema.ReadonlyMap(Customer, Schema.Struct({ lines: Lines, changedAt: Schema.Finite }))
type Baskets = typeof Baskets.Type
export class BasketState extends Context.Service<BasketState, Ref.Ref<Baskets>>()("desk/BasketState@2") {}

/** 1.0.0 does not say when a basket was changed, so for each it is now. */
const from1 = (old: Schema.Json) => Effect.zipWith(Schema.decodeUnknownEffect(Schema.toCodecJson(Baskets1))(old), Clock.currentTimeMillis,
  (baskets, changedAt): Baskets => new Map([...baskets].map(([customer, lines]) => [customer, { lines, changedAt }])))

const definition = <E>(version: string, opening: Effect.Effect<void, E>) => Plugin.define({
  id: "desk/basket",
  provides: { basket: Basket, state: BasketState },
  meta: { version, digest: digestOf(import.meta.url) },
  handoff: Plugin.handoff({
    version: "2",
    schema: Baskets,
    export: Effect.flatMap(BasketState, Ref.get),
    import: (baskets) => Effect.flatMap(BasketState, Ref.set(baskets)),
    upgrades: { "1": from1 }
  })
}, Effect.fnUntraced(function* () {
  yield* opening
  const state = yield* Ref.make<Baskets>(new Map())
  const live = (all: Baskets, customer: string, now: number) => { const found = all.get(customer); return found && now - found.changedAt < KEPT ? found.lines : NONE }
  const change = <A>(customer: string, to: (lines: Lines) => { readonly gives: A; readonly lines: Lines }) => Effect.flatMap(Clock.currentTimeMillis, (now) => Ref.modify(state, (all) => {
    const { gives, lines } = to(live(all, customer, now)), others = [...all].filter(([id, { changedAt }]) => id !== customer && now - changedAt < KEPT)
    return [gives, new Map(Object.keys(lines).length === 0 ? others : [...others, [customer, { lines, changedAt: now }]])]
  }))
  const set = (customer: string, to: (lines: Lines) => Lines) => change(customer, (before) => { const lines = to(before); return { gives: lines, lines } })
  return {
    state,
    basket: {
      lines: (customer) => Effect.zipWith(Ref.get(state), Clock.currentTimeMillis, (all, now) => live(all, customer, now)),
      put: (customer, item, quantity) => set(customer, (lines) => withLine(lines, item, quantity)),
      checkout: (customer, order) => Effect.uninterruptibleMask((restore) => Effect.flatMap(change(customer, (lines) => ({ gives: lines, lines: NONE })), (lines) =>
        Effect.onError(restore(order(lines)), () => set(customer, (since) => ({ ...lines, ...since })))))
    }
  }
}))
export const basket2 = definition("2.0.0", Effect.void)
/** Does not start, to show what becomes of a shop then. */
export const brokenBasket = definition("2.1.0", Effect.fail("the basket has no room"))
