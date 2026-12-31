// BEH-BR-237: one decision that several plugins take.
import { expect } from "@effect/vitest"
import { Context, Deferred, Effect, Fiber, Option, Schema } from "effect"
import { Annotation, Bridger, Contract, ContributionRegistry, HostLink, Plugin, Proposals } from "../src/index.js"
import { closable, failureOf, fork, pass, untyped } from "./support.js"
import { it } from "./watched.js"

const Judgement = Proposals.Answer({ "too-high": { most: Schema.Number }, "below-cost": {} })
interface RuleShape { readonly judge: (sale: { readonly percent: number }) => Effect.Effect<typeof Judgement.Type> }
class Rule extends Context.Service<Rule, RuleShape>()("shop/Rule@1") {}
const judge = Contract.method({ payload: Schema.Struct({ percent: Schema.Number }), success: Judgement })
const judging = Contract.proposal(Rule, { version: "1.0.0", methods: { judge } }), yes = { implements: judging }
const makeRules = ContributionRegistry.make({ name: "rules", contract: judging })
const allows: RuleShape = { judge: () => Effect.succeed(Proposals.allow) }, refuses = (answer: typeof Judgement.Type): RuleShape => ({ judge: () => Effect.succeed(answer) })
const tooHigh = Proposals.refuse("too-high", { most: 20 }), belowCost = Proposals.refuse("below-cost")
const hangs: RuleShape = { judge: () => Effect.never }
const sale = { percent: 30 }, allowed = { _tag: "Allowed" }

it.effect("BEH-BR-237: it is allowed when each rule allows it, and else the verdict names all that are against it", () => Effect.gen(function* () {
  const rules = yield* makeRules, decide = Proposals.decide(rules, "judge", sale, { timeout: "1 second" })
  expect(yield* decide).toEqual(allowed)
  yield* rules.add("fine", allows, yes)
  expect(yield* decide).toEqual(allowed)
  yield* rules.add("margin", refuses(belowCost), { ...yes, priority: 2 })
  yield* rules.add("limit", refuses(tooHigh), { ...yes, priority: 1 })
  yield* rules.add("broken", { judge: () => Effect.die(new TypeError("secret")) }, yes)
  yield* rules.add("slow", hangs, yes)
  const deciding = yield* fork(Proposals.decide(rules, "judge", sale, { timeout: "1 second", required: ["budget"] }))
  yield* pass("1 second")
  expect(yield* Fiber.join(deciding)).toMatchObject({ value: { _tag: "Refused", refusals: [
    { _tag: "Refused", by: "limit", code: "too-high", details: { most: 20 } }, { _tag: "Refused", by: "margin", code: "below-cost", details: {} },
    { _tag: "NoAnswer", by: "budget", reason: "absent" }, { _tag: "NoAnswer", by: "broken", reason: "defect" }, { _tag: "NoAnswer", by: "slow", reason: "timeout" }
  ] } })
}))

it.effect("BEH-BR-237: a code that the contract does not list, or no answer at all, allows nothing", () => Effect.gen(function* () {
  const rules = yield* makeRules
  yield* rules.add("other", { judge: () => Effect.succeed(untyped<never>({ _tag: "Refuse", code: "because I say so" })) }, yes)
  yield* rules.add("partial", { judge: () => Effect.succeed(untyped<never>(Proposals.refuse("too-high"))) }, yes)
  yield* rules.add("silent", { judge: () => Effect.succeed(untyped<never>(undefined)) }, yes)
  expect(yield* Proposals.decide(rules, "judge", sale, { timeout: "1 second" })).toEqual({ _tag: "Refused", refusals: [{ _tag: "NoAnswer", by: "other", reason: "invalid" }, { _tag: "NoAnswer", by: "partial", reason: "invalid" }, { _tag: "NoAnswer", by: "silent", reason: "invalid" }] })
}))

it.effect("BEH-BR-237: a method without an Answer is the caller's mistake, never a yes", () => Effect.gen(function* () {
  interface Other { readonly count: (x: string) => Effect.Effect<number> }
  const contract = Contract.proposal(Context.Service<Other>("shop/Other@1"), { version: "1.0.0", methods: { count: Contract.method({ payload: Schema.String, success: Schema.Number }) } })
  const registry = yield* ContributionRegistry.make({ name: "others", contract })
  yield* registry.add("a", { count: () => Effect.succeed(1) }, { implements: contract })
  expect(failureOf(yield* Effect.exit(Proposals.decide(registry, untyped<never>("count"), untyped<never>("x"), { timeout: 1 })))).toMatchObject({ message: "proposals: count of registry others does not give an Answer" })
}))

it.effect("BEH-BR-236: a misspelt option is refused, as it would take the wish away without a word", () => Effect.gen(function* () {
  const rules = yield* makeRules, misspelt = { timeout: "1 second", requird: ["limit"] } as const
  const asks: ReadonlyArray<Effect.Effect<unknown, unknown>> = [Proposals.decide(rules, "judge", sale, misspelt), Proposals.collect(rules, "judge", sale, misspelt)]
  for (const ask of asks)
    expect(String(failureOf(yield* Effect.exit(ask)))).toContain('the option "requird" is none of ')
}))
it.effect("BEH-BR-236: a deadline ends the whole, and names those that were asked and those whose turn never came", () => Effect.gen(function* () {
  const rules = yield* makeRules
  let asked = 0
  for (const name of ["a", "b", "c"]) yield* rules.add(name, { judge: () => Effect.suspend(() => { asked++; return Effect.never }) }, yes)
  const options = { timeout: "2 seconds", deadline: "3 seconds", concurrency: 1 } as const
  const deciding = yield* fork(Proposals.decide(rules, "judge", sale, options))
  yield* pass("2999 millis")
  expect(deciding.pollUnsafe()).toBeUndefined()
  yield* pass("1 millis")
  expect(yield* Fiber.join(deciding)).toMatchObject({ value: { refusals: ["a", "b", "c"].map((by) => ({ _tag: "NoAnswer", by, reason: "timeout" })) } })
  expect(asked).toBe(2)
  // The earlier one of the caller counts.
  const collecting = yield* fork(Proposals.collect(rules, "judge", sale, options).pipe(Annotation.add(Annotation.Deadline, { at: 4000 })))
  yield* pass("1 second")
  expect(failureOf(yield* Fiber.join(collecting))).toMatchObject({ _tag: "ProposalsFailed", failures: [{ id: "a" }, { id: "b" }, { id: "c" }] })
  for (const deadline of [0, Infinity]) expect(failureOf(yield* Effect.exit(Proposals.decide(rules, "judge", sale, { timeout: 1, deadline })))).toMatchObject({ message: "proposals: deadline must be a positive finite duration" })
}))

it.effect("BEH-BR-236: one that does not let go keeps the caller for a second after the deadline, whatever its timeout", () => Effect.gen(function* () {
  const rules = yield* makeRules, open = yield* Deferred.make<void>()
  yield* rules.add("stuck", { judge: () => Effect.uninterruptible(Effect.as(Deferred.await(open), Proposals.allow)) }, yes)
  const deciding = yield* fork(Proposals.decide(rules, "judge", sale, { timeout: "1 hour", deadline: "1 second" }))
  yield* pass("1999 millis")
  expect(deciding.pollUnsafe()).toBeUndefined()
  yield* pass("1 millis")
  expect(yield* Fiber.join(deciding)).toMatchObject({ value: { refusals: [{ by: "stuck", reason: "timeout" }] } })
  yield* Deferred.succeed(open, undefined)
}))

it.effect("INV-BR-046: the veto of a plugin that sleeps refuses, and has its say once the plugin is awake", () => Effect.gen(function* () {
  const rules = yield* makeRules, { host } = yield* closable()
  yield* host.install(Plugin.lazy({
    manifest: { manifestVersion: 1, id: "limit", version: "1.0.0", provides: [], requires: [], contributions: [{ registry: "rules", id: "limit", role: "veto" }] },
    load: Effect.succeed(Plugin.define({ id: "limit", meta: { version: "1.0.0" } }, () => rules.add("limit", refuses(tooHigh), yes)))
  }))
  const decide = Proposals.decide(rules, "judge", sale, { timeout: "1 second" })
  expect(yield* host.use(Bridger.Events, () => decide)).toEqual({ _tag: "Refused", refusals: [{ _tag: "NoAnswer", by: "limit", reason: "absent" }] })
  yield* host.awaitIdle()
  expect(yield* decide.pipe(Effect.provideService(HostLink.reference, Option.some(host.link)))).toEqual({ _tag: "Refused", refusals: [{ _tag: "Refused", by: "limit", code: "too-high", details: { most: 20 } }] })
}))

it.effect("INV-BR-046: a veto that its running plugin has not added refuses, and is there once it is added", () => Effect.gen(function* () {
  const rules = yield* makeRules, { host } = yield* closable()
  const limit = (added: string) => Plugin.define({
    id: "limit", meta: { version: "1.0.0" },
    manifest: { manifestVersion: 1, id: "limit", version: "1.0.0", provides: [], requires: [], contributions: [{ registry: "rules", id: "limit", role: "veto" }, { registry: "rules", id: "hint", role: "advisory" }] }
  }, () => rules.add(added, allows, yes))
  const decided = Effect.andThen(host.awaitIdle(), host.use(Bridger.Events, () => Proposals.decide(rules, "judge", sale, { timeout: "1 second" })))
  yield* host.install(limit("limt"))
  expect(yield* decided).toEqual({ _tag: "Refused", refusals: [{ _tag: "NoAnswer", by: "limit", reason: "absent" }] })
  yield* host.replace(limit("limit"))
  expect(yield* decided).toEqual(allowed)
}))

it("BEH-BR-237: a rule needs a code to refuse with", () => {
  expect(() => Proposals.Answer({})).toThrow("Proposals.Answer: a rule that has no code can never refuse")
})
