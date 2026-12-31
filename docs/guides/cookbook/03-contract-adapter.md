# Add an adapter behind a contract

Use this when: a service is implemented by more than one party or across versions, such as a pricing source or a shipping provider.

```ts product
// pricing.ts
import { Bridger, Contract, Plugin } from "@bridger/core"
import { Console, Context, Effect, References, Schema } from "effect"

class Pricing extends Context.Service<Pricing, { readonly quote: (sku: string) => Effect.Effect<number> }>()("example/Pricing@1") {}

// The contract: a version, and a schema for what each method takes and gives
const PricingV1 = Contract.make(Pricing, {
  version: "1.0.0",
  methods: { quote: Contract.method({ payload: Schema.String, success: Schema.Number }) }
})

// The adapter provides the contract
const flatPricing = Plugin.define({
  id: "acme/flat-pricing",
  provides: { pricing: PricingV1 }
}, () => Effect.succeed({
  pricing: { quote: () => Effect.succeed(100) }
}))

// A consumer takes any 1.x
const checkout = Plugin.define({
  id: "shop/checkout",
  requires: [PricingV1.range("^1.0")]
}, Effect.fnUntraced(function* () {
  const { quote } = yield* Pricing
  yield* Console.log(`A-1 costs ${yield* quote("A-1")}`)
}))

await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install(checkout)
  yield* host.awaitIdle()
  const [waiting] = (yield* host.snapshot).plugins
  yield* Console.log(`${waiting?.id} is ${waiting?.state}`)
  yield* host.install(flatPricing)
  yield* host.requireActive(["shop/checkout"])
})).pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

```text output of pricing.ts
shop/checkout is waiting
A-1 costs 100
```

The id of the service ends with the major version. `Contract.make` checks each
method against the type of the service when you compile. A consumer without a
provider waits. One whose provider has a version that does not fit is refused at
`install` with `IncompatibleContract`.

To have several adapters at once and choose one for each call, use a `Broker`.

More: [versions of a service](../plugin-author-guide.md#versions-of-a-service),
[core 26](../../../references/core/behaviors/26-versioned-contracts.md).
