// Who an entry of a registry acts for, whatever a realm makes of the entry, and which realm a reader asks for (references/core behaviours 19 and 26).
import { expect } from "@effect/vitest"
import { Context, Effect, Exit, Layer, Option, Schema } from "effect"
import { AccessPolicy, Bridger, Contract, ContributionRegistry, CurrentPlugin, Plugin, Proposals, type AccessRequest } from "../src/index.js"
import { based } from "./support.js"
import { it } from "./watched.js"

interface Reviewing { readonly review: (n: number) => Effect.Effect<string> }
class Review extends Context.Service<Review, Reviewing>()("test/Review@1") {}
class Reviews extends Context.Service<Reviews, ContributionRegistry.ContractRegistry<Reviewing>>()("test/Reviews") {}
const contract = Contract.proposal(Review, { version: "1.0.0", methods: { review: Contract.method({ payload: Schema.Number, success: Schema.String }) } })
const acting = Effect.map(CurrentPlugin.get, (who) => Option.match(who, { onNone: () => "-", onSome: ({ id }) => id }))
/** Adds one, and then puts `value` in its place. */
const adds = (id: string, value: Reviewing = { review: () => acting }) => Plugin.fromLayer({ id, requires: [Reviews], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
  const all = yield* Reviews
  yield* all.add(`of ${id}`, { review: () => Effect.succeed("before the update") }, { implements: contract })
  yield* all.update(`of ${id}`, value)
})))
const options = { timeout: "1 second" } as const

it.effect("BEH-BR-163, 236, 258: an implementation acts for the plugin that contributed it, also where a realm arranges it, and after an update", () => Effect.gen(function* () {
  const registry = yield* ContributionRegistry.make({ name: "reviews", contract }), asked: Array<string> = []
  const policed = yield* ContributionRegistry.make<string>({ name: "policed" }).pipe(Effect.provideService(AccessPolicy, { decide: ({ kind, principal }: AccessRequest) => { asked.push(`${kind} for ${principal?.id ?? "-"}`); return "allow" } }))
  const value: Reviewing = { review: () => Effect.andThen(Effect.orDie(Effect.scoped(policed.add("x", "x"))), acting) }
  const host = yield* Bridger.make({ base: based(Reviews, registry) })
  const plain = yield* host.realms.open("plain", { isolate: [] })
  const arranged = yield* host.realms.open("arranged", { isolate: [], arrange: [ContributionRegistry.arrangement<Reviewing>("reviews", (entry) => Option.some({ ...entry, priority: 3 }))] })
  yield* host.install(adds("adding", value))
  yield* registry.add("ours", { review: () => acting }, { implements: contract })
  for (const realm of [plain, arranged]) {
    const { failures, proposals } = yield* realm.use(Reviews, (all) => Proposals.collect(all, "review", 1, options))
    expect([failures, proposals.map(({ id, value }) => [id, value])]).toEqual([[], [["of adding", "adding"], ["ours", "-"]]])
  }
  expect(asked).toEqual(["contribute for adding", "contribute for adding"])
}))

it.effect("BEH-BR-168: `open` starts who sleeps in the realm of the reader, also of one that `within` has narrowed", () => Effect.gen(function* () {
  const registry = yield* ContributionRegistry.make({ name: "reviews", contract }), host = yield* Bridger.make({ base: based(Reviews, registry) })
  const run = (value: Reviewing) => value.review(1)
  for (const [name, reader] of [["beta", registry.forRealm("beta")], ["gamma", yield* registry.forRealm("gamma").within("^1.0")]] as const) {
    const realm = yield* host.realms.open(name, { isolate: [] })
    yield* realm.install(Plugin.lazy({
      manifest: { manifestVersion: 1, id: "sleeper", version: "1.0.0", provides: [], requires: [{ serviceId: Reviews.key }], contributions: [{ registry: "reviews", id: "of sleeper" }] },
      load: Effect.succeed({ ...adds("sleeper"), meta: { version: "1.0.0" } })
    }))
    expect([name, yield* Effect.exit(host.use(Reviews, () => ContributionRegistry.open(reader, "of sleeper", run)))]).toEqual([name, Exit.succeed("-")])
  }
}))
