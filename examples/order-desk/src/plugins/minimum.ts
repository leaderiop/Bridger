import { Plugin, Proposals } from "@bridger/core"
import { Effect, Schema } from "effect"
import { Cents, OrderRules, OrderRuleV1 } from "../contracts.ts"
import { digestOf } from "../digest.ts"

/** Refuses small orders. A shop that does not want the rule goes without the plugin. */
export const minimum = Plugin.define({
  id: "desk/minimum",
  requires: [OrderRules],
  config: Schema.Struct({ leastCents: Cents }),
  // A veto: while it is installed and does not run, be it turned off, every order is refused. To be rid of the rule, take it out of the list.
  declares: { contributions: [OrderRules.contribution({ id: "minimum", role: "veto" })] },
  meta: { version: "1.0.0", digest: await digestOf(import.meta.url) }
}, Effect.fnUntraced(function* ({ config: { leastCents } }) {
  const rules = yield* OrderRules
  yield* rules.add("minimum", {
    judge: ({ itemsCents }) => Effect.succeed(itemsCents < leastCents ? Proposals.refuse("too-small", { leastCents }) : Proposals.allow)
  }, { implements: OrderRuleV1 })
}))
