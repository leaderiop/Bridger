# Take one decision with several plugins

Use this when: several plugins have a say in one step, such as a checkout. Some add to it, and some may refuse it.

```ts product
// checkout.ts
import { Bridger, Event, Plugin } from "@bridger/core"
import { Console, Effect, References } from "effect"

interface Cart { readonly total: number }
/** Whoever listens answers with a discount in percent. */
const DiscountFor = Event.parallel<Cart, number>("shop/discount-for")
/** Whoever listens may refuse. Without the rule of `shop/minimum` there is no checkout. */
const BeforeCheckout = Event.check<Cart, string>("shop/before-checkout", { requiredFrom: ["shop/minimum"] })

const promotion = Plugin.define({ id: "shop/promotion", requires: [Bridger.Events] }, () => Effect.gen(function* () {
  const events = yield* Bridger.Events
  yield* events.on(DiscountFor, ({ total }) => Effect.succeed(total >= 100 ? 10 : 0))
}))
const minimum = Plugin.define({ id: "shop/minimum", requires: [Bridger.Events] }, () => Effect.gen(function* () {
  const events = yield* Bridger.Events
  yield* events.on(BeforeCheckout, ({ total }) => total < 10 ? Effect.fail("the minimum is 10") : Effect.void)
}))

const checkout = (host: Bridger.Host, cart: Cart) => host.use(Bridger.Events, (events) => Effect.gen(function* () {
  const discounts = yield* events.parallel(DiscountFor, cart)
  const total = cart.total * (1 - Math.max(0, ...discounts) / 100)
  yield* events.check(BeforeCheckout, { total })
  return `paid ${total}`
})).pipe(Effect.catch((why) => Effect.succeed(typeof why === "string" ? `refused: ${why}` : why.message)))

await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.reconcile([{ plugin: promotion }, { plugin: minimum }])
  yield* host.requireActive(["shop/promotion", "shop/minimum"])
  yield* Console.log(yield* checkout(host, { total: 200 }))
  yield* Console.log(yield* checkout(host, { total: 5 }))
})).pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

```text output of checkout.ts
paid 180
refused: the minimum is 10
```

`parallel` asks everybody at once and gives all answers, and the caller decides
what they come to. `check` passes when nobody objects, so name in `requiredFrom`
the plugins whose rule must be there. A listener that takes too long keeps the
caller waiting: give it an `Effect.timeout` of its own.

For a decision that records who refused, with a code and a limit in time, see the
recipe in [`decision.test.ts`](../../../packages/core/test/decision.test.ts). Hook
points, which would have all this built in, are [planned](../planned.md).

More: [letting other plugins refuse](../plugin-author-guide.md#letting-other-plugins-refuse),
[core 16](../../../references/core/behaviors/16-event-bus.md).
