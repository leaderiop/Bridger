# Take one decision with several plugins

Use this when: several plugins have a say in one step, such as a checkout. Some add to it, and some may refuse it.

```ts product
// checkout.ts
import { Bridger, Contract, ContributionRegistry, Plugin, Proposals } from "@bridger/core"
import { Console, Context, Effect, Layer, References, Schema } from "effect"

// Who adds something answers with a value.
interface DiscountShape { readonly offer: (total: number) => Effect.Effect<number> }
class Discount extends Context.Service<Discount, DiscountShape>()("shop/Discount@1") {}
const Offering = Contract.proposal(Discount, { version: "1.0.0", methods: {
  offer: Contract.method({ payload: Schema.Number, success: Schema.Number })
} })

// Who may refuse answers with `allow`, or with `refuse` and one of these codes. A code can have details.
const Judgement = Proposals.Answer({ "too-small": { least: Schema.Number }, closed: {} })
interface RuleShape { readonly judge: (total: number) => Effect.Effect<typeof Judgement.Type> }
class Rule extends Context.Service<Rule, RuleShape>()("shop/Rule@1") {}
const Judging = Contract.proposal(Rule, { version: "1.0.0", methods: {
  judge: Contract.method({ payload: Schema.Number, success: Judgement })
} })

// The application has a list of each, and gives them to its plugins.
const Discounts = ContributionRegistry.pointOf(Offering), Rules = ContributionRegistry.pointOf(Judging)
const promotion = Plugin.define({ id: "shop/promotion", requires: [Discounts] }, () => Effect.gen(function* () {
  const discounts = yield* Discounts
  yield* discounts.add("promotion", { offer: (total) => Effect.succeed(total >= 100 ? 10 : 0) }, { implements: Offering })
}))
const minimum = Plugin.define({ id: "shop/minimum", requires: [Rules] }, () => Effect.gen(function* () {
  const rules = yield* Rules
  yield* rules.add("minimum", { judge: (total) => Effect.succeed(total < 10 ? Proposals.refuse("too-small", { least: 10 }) : Proposals.allow) }, { implements: Judging })
}))
const slow = Plugin.define({ id: "shop/slow", requires: [Rules] }, () => Effect.gen(function* () {
  const rules = yield* Rules
  yield* rules.add("slow", { judge: (total) => total > 1000 ? Effect.never : Effect.succeed(Proposals.allow) }, { implements: Judging })
}))

const checkout = (host: Bridger.Host, total: number) => host.useAll({ discounts: Discounts, rules: Rules }, ({ discounts, rules }) => Effect.gen(function* () {
  // First what they add. A discount that fails is no reason to sell nothing, so it is only reported.
  const { proposals } = yield* Proposals.collect(discounts, "offer", total, { timeout: "100 millis", onFailure: "report" })
  const price = total * (1 - Math.max(0, ...proposals.map(({ value }) => value)) / 100)
  // Then whether it may be done, for the price that they came to.
  const verdict = yield* Proposals.decide(rules, "judge", price, { timeout: "100 millis", deadline: "1 second", required: ["minimum"] })
  if (verdict._tag === "Allowed") return `paid ${price}`
  return `refused: ${verdict.refusals.map((x) => `${x.by} (${words(x)})`).join(", ")}`
}))
// The compiler knows each code and its details.
const words = (refusal: Proposals.Refusal<{ "too-small": { readonly least: number }; closed: {} }>) => {
  if (refusal._tag === "NoAnswer") return refusal.reason
  switch (refusal.code) {
    case "too-small": return `at least ${refusal.details.least}`
    case "closed": return "we are closed"
  }
}

await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make({
    base: Bridger.base({ provides: [Discounts, Rules], build: Layer.merge(Layer.effect(Discounts, Discounts.make()), Layer.effect(Rules, Rules.make())) })
  })
  yield* host.reconcile([{ plugin: promotion }, { plugin: minimum }, { plugin: slow }])
  yield* host.requireActive(["shop/promotion", "shop/minimum", "shop/slow"])
  yield* Console.log(yield* checkout(host, 200))
  yield* Console.log(yield* checkout(host, 5))
  yield* Console.log(yield* checkout(host, 5000))
})).pipe(Effect.provideService(References.MinimumLogLevel, "Warn")))
```

```text output of checkout.ts
paid 180
refused: minimum (at least 10)
refused: slow (timeout)
```

`collect` gives what each plugin answers, and the caller decides what the answers
come to. `decide` gives `Allowed` or `Refused`, and never fails. A rule that breaks,
or that takes too long, refuses: the verdict names it with the reason.

- **`timeout` is for each rule, `deadline` for all of them.** With neither rule nor
  `required`, everything is allowed, so name in `required` the rules that must be there.
- **All rules are asked at once.** A rule that is only about some cases answers
  `allow` for the others. If it hangs, it refuses those too.
- **A rule that must never block** does not belong here. Ask it with `collect` and
  `onFailure: "report"`, as the discounts are.
- **A rule that needs a database to judge** may require it when the contract is made with `Contract.proposal(Key, { …, participants: "open" })`.
  Without that, a plugin that uses a [local contract](../../../references/core/behaviors/26-versioned-contracts.md) may not add a rule, so that it can propose and never write.
- **A rule that a manifest declares with `role: "veto"` has to be there.** If its
  plugin runs and has not added it, as with a misspelt id, every decision is refused
  with `NoAnswer` and "absent".
- **A plugin that sleeps** is started first when its manifest declares something for
  the registry, and `timeout` limits that wait too. `host.useAll` is what makes such a
  plugin known here. In code that no host runs, provide `HostLink.reference` with
  `Option.some(host.link)`.

For a plain question with no codes and no limits, an event is shorter: see
[letting other plugins refuse](../plugin-author-guide.md#letting-other-plugins-refuse).

More: [core 26](../../../references/core/behaviors/26-versioned-contracts.md) (BEH-BR-236 and 237).
