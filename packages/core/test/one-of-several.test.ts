// BEH-BR-307: several implementations of one contract are contributions to one registry. REQ-BR-080.
import { expect } from "@effect/vitest"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { Bridger, Broker, Contract, ContributionRegistry, Plugin } from "../src/index.js"
import { it } from "./watched.js"

const Order = Schema.Struct({ branch: Schema.String })
interface OrderingApi { readonly placeOrder: (order: typeof Order.Type) => Effect.Effect<string, "no"> }
class Ordering extends Context.Service<Ordering, OrderingApi>()("t/Ordering@2") {}
const V1 = Contract.make(Ordering, { version: "2.3.0", methods: { placeOrder: { payload: Order, success: Schema.String, error: Schema.Literal("no") } } }), Wholesalers = ContributionRegistry.pointOf(V1)
const api = (name: string): OrderingApi => ({ placeOrder: ({ branch }) => Effect.succeed(`${name} for ${branch}`) })
type Entries = readonly { readonly id: string }[]
/** The first that the branch prefers and that is there; any, for a branch without a preference. */
const pick = (entries: Entries, branch: string) => (branch === "north" ? ["gone", "beta"] : entries.map(({ id }) => id)).find((id) => entries.some((entry) => entry.id === id))
const supplier = (name: string, made = api(name)) => Plugin.define({ id: name, requires: [Wholesalers] }, () => Effect.asVoid(Effect.flatMap(Wholesalers, (all) => all.add(name, made, { implements: V1 }))))

it.effect("BEH-BR-307: who holds the registry chooses from its view and uses that one; one that fails is not followed by another, and none that comes or goes restarts the consumer", () => Effect.gen(function* () {
  class Desk extends Context.Service<Desk, { readonly order: (branch: string) => Effect.Effect<string, unknown> }>()("t/Desk") {}
  const host = yield* Bridger.make({ base: Bridger.base({ provides: [Wholesalers], build: Layer.effect(Wholesalers, Wholesalers.make({})) }) }), starts: string[] = []
  const desk = Plugin.define({ id: "desk", requires: [Wholesalers], provides: { desk: Desk } }, () => Effect.gen(function* () {
    starts.push("desk")
    const all = yield* Wholesalers
    return { desk: { order: (branch) => Effect.flatMap(all.view, ({ entries }) => all.use(pick(entries, branch) ?? "none", (found) => found.placeOrder({ branch }), { timeout: "5 seconds" })) } }
  }))
  const order = (branch: string) => host.use(Desk, (found) => found.order(branch))
  for (const def of [desk, supplier("acme"), supplier("beta")]) yield* host.install(def)
  expect([yield* order("north"), yield* order("south")]).toEqual(["beta for north", "acme for south"])
  yield* host.plugin("beta").replace(supplier("beta", { placeOrder: () => Effect.fail("no") }))
  expect(yield* Effect.flip(order("north"))).toBe("no")
  yield* host.plugin("beta").remove()
  expect(yield* Effect.flip(order("north"))).toMatchObject({ _tag: "ContributionUnavailable" })
  expect([yield* order("south"), starts]).toEqual(["acme for south", ["desk"]])
}))

it.effect("BEH-BR-307: a consumer that need not know that there are several has a broker, which chooses by an argument", () => Effect.scoped(Effect.gen(function* () {
  const { registry, service } = yield* Broker.make(Wholesalers, {
    unavailable: (why) => Effect.die(why),
    select: ({ entries }, { args }) => Effect.map(Effect.orDie(Schema.decodeUnknownEffect(Order)(args[0])), ({ branch }) => Option.fromUndefinedOr(pick(entries, branch)))
  })
  for (const name of ["acme", "beta"]) yield* registry.add(name, api(name), { implements: V1 })
  expect([yield* service.placeOrder({ branch: "north" }), yield* service.placeOrder({ branch: "south" })]).toEqual(["beta for north", "acme for south"])
})))
