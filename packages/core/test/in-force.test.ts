// What looked as if it were in force, and was not: a rule, a policy, a dependent, a list beside a lease, a job of a failing build, a field (references/core CCR-BR-169).
import { expect } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber, Layer, Option, Schema, Context } from "effect"
import { Bridger, Contract, ContributionRegistry, Plugin, Proposals, RefusalList } from "../src/index.js"
import { A, B, C, closable, failureOf, fork, id, pass, service, settle, states } from "./support.js"
import { it } from "./watched.js"

const Judgement = Proposals.Answer({ no: {} })
class Rule extends Context.Service<Rule, { readonly judge: (n: number) => Effect.Effect<typeof Judgement.Type> }>()("shop/Rule@1") {}
const judging = Contract.proposal(Rule, { version: "1.0.0", methods: { judge: Contract.method({ payload: Schema.Number, success: Judgement }) } }), Rules = ContributionRegistry.pointOf(judging)
const veto = (name: string, max: number) => Plugin.define({ id: name, requires: [Rules], meta: { version: "1.0.0" }, declares: { contributions: [Rules.contribution({ id: "limit", role: "veto" })] } },
  () => Effect.flatMap(Rules, (rules) => rules.add("limit", { judge: (n) => Effect.succeed(n > max ? Proposals.refuse("no") : Proposals.allow) }, { implements: judging })))

it.effect("BEH-BR-236: a rule that a manifest declares is missed also when another plugin has an entry of that id", () => Effect.gen(function* () {
  const { host } = yield* closable({ base: Bridger.base({ provides: [Rules], build: Layer.effect(Rules, Rules.make()) }) })
  const decide = (options: { readonly required?: ReadonlyArray<string>; readonly requiredFrom?: ReadonlyArray<string> } = {}) => host.use(Rules, (rules) => Proposals.decide(rules, "judge", 500, { timeout: "1 second", ...options }))
  yield* host.install(veto("a/lax", 1000))
  yield* host.awaitIdle()
  expect(yield* decide({ required: ["limit"], requiredFrom: ["a/lax"] })).toEqual({ _tag: "Allowed" })
  // One that is not even installed is only missed by who names its plugin: anybody can take the id.
  expect(yield* decide({ required: ["limit"], requiredFrom: ["b/strict"] })).toMatchObject({ _tag: "Refused", refusals: [{ _tag: "NoAnswer", reason: "absent" }] })
  yield* host.install(veto("b/strict", 10), { onFailure: "report" })
  expect(states(yield* host.awaitIdle())).toEqual({ "a/lax": "active", "b/strict": "failed" })
  expect(yield* decide()).toEqual({ _tag: "Refused", refusals: [{ _tag: "NoAnswer", by: "limit", plugin: id("b/strict"), reason: "absent" }] })
  const missed = host.use(Rules, (rules) => Proposals.collect(rules, "judge", 500, { timeout: "1 second", required: ["limit"], requiredFrom: ["b/strict"] }))
  expect((yield* Effect.flip(missed)).message).toContain("no proposal of limit of plugin b/strict (absent)")
}))

it.effect("BEH-BR-222: a refusal list that only the caller has stops the call instead of nothing", () => Effect.gen(function* () {
  const list = Layer.succeed(RefusalList, { refused: () => Option.some("banned") }), banned = Plugin.define({ id: "p", meta: { version: "1.0.0", digest: "x" } }, () => Effect.void)
  const installs = Effect.gen(function* () {
    const host = yield* Bridger.Host
    const exit = yield* Effect.exit(host.install(banned))
    return [failureOf(exit), states(yield* host.awaitIdle())] as const
  })
  const [beside, ran] = yield* installs.pipe(Effect.provide(Layer.mergeAll(Bridger.layer(), list)))
  expect([String(beside), ran]).toEqual([expect.stringContaining("RefusalList is provided to this call, but the host was made without it"), {}])
  // The host may share it with the program.
  const [refused] = yield* installs.pipe(Effect.provide(Bridger.layer().pipe(Layer.provideMerge(list))))
  expect(refused).toMatchObject({ _tag: "OperationRejected", refusal: { by: "refusal-list" } })
}))

const provider = (...keys: ReadonlyArray<typeof A | typeof B>) => Plugin.fromLayer({ id: "n", requires: [], provides: keys }, () => Layer.mergeAll(Layer.succeed(A, "n"), Layer.succeed(B, "n")))
it.effect("BEH-BR-040: a dependent that a replacement has left without its service counts until it runs again, or is gone", () => Effect.gen(function* () {
  const { host } = yield* closable()
  const n = yield* host.install(provider(A, B))
  yield* host.install(service("user", C, [B]))
  yield* host.install(service("next", Context.Service<string, string>("test/Next"), [C]))
  yield* host.awaitIdle()
  yield* n.requireActive({ dependents: true })
  expect(yield* Effect.flip(n.replace(provider(A), { configFrom: "source" }))).toMatchObject({ _tag: "NotActive", plugins: [{ id: "user", state: "waiting" }, { id: "next", state: "waiting" }] })
  expect(yield* Effect.flip(n.requireActive({ dependents: true }))).toMatchObject({ _tag: "NotActive", plugins: [{ id: "user", state: "waiting" }, { id: "next", state: "waiting" }] })
  yield* n.requireActive()
  // Another plugin takes over what it had: then it depends on that one.
  yield* host.install(service("b", B, []))
  yield* n.requireActive({ dependents: true })
  yield* host.plugin("b").remove()
  yield* n.requireActive({ dependents: true })
  expect(yield* Effect.flip(host.requireActive(["user"]))).toMatchObject({ _tag: "NotActive" })
}))

const other = Plugin.define({ id: "other" }, () => Effect.void), whole = { onFailure: "undo" } as const
it.effect("BEH-BR-326: who holds a plugin can apply a list that does not touch it, and one that fails is taken back", () => Effect.gen(function* () {
  const { host } = yield* closable()
  yield* host.install(service("a", A, []))
  yield* host.awaitIdle()
  expect(yield* host.use(A, () => host.reconcile("mine", [{ plugin: other }], whole))).toMatchObject({ installed: [id("other")] })
  const broken = Plugin.define({ id: "broken" }, () => Effect.die("no"))
  expect(yield* Effect.flip(host.use(A, () => host.reconcile("mine", [{ plugin: broken }], whole)))).toMatchObject({ _tag: "ApplyRolledBack", failed: [{ id: "broken" }] })
  expect(states(yield* host.awaitIdle())).toEqual({ a: "active", other: "active" })
}))
it.effect("BEH-BR-326: a list of which one plugin waits for the caller is taken back", () => Effect.gen(function* () {
  const { host } = yield* closable()
  yield* host.install(service("a", A, []))
  yield* host.awaitIdle()
  const waits = service("waits", B, [A]), restarted = yield* Deferred.make<void>()
  const call = yield* fork(host.use(A, () => Effect.andThen(Deferred.await(restarted), Effect.flip(host.reconcile("mine", [{ plugin: waits }], whole)))))
  const restart = yield* fork(host.plugin("a").restart())
  yield* Deferred.succeed(restarted, undefined)
  expect(yield* Effect.flatten(Fiber.join(call))).toMatchObject({ _tag: "ApplyRolledBack", failed: [{ id: "waits", reason: { _tag: "WouldDeadlock" } }] })
  yield* Fiber.join(restart)
  expect(states(yield* host.awaitIdle())).toEqual({ a: "active" })
}))
for (const onFailure of ["undo", "fail", "report"] as const) it.effect(`BEH-BR-156: a list does not wait for its turn behind one that waits for its caller: ${onFailure}`, () => Effect.gen(function* () {
  const { host } = yield* closable(), held = yield* Deferred.make<void>(), go = yield* Deferred.make<void>()
  yield* host.reconcile("default", [{ plugin: service("a", A, []) }])
  const mine = host.reconcile("mine", [{ plugin: other }], { onFailure })
  const holder = yield* fork(host.use(A, () => Effect.andThen(Deferred.succeed(held, undefined), Effect.andThen(Deferred.await(go), Effect.flip(mine)))))
  yield* Deferred.await(held)
  const first = yield* fork(host.reconcile("default", []))
  yield* Deferred.succeed(go, undefined)
  expect(yield* Effect.flatten(Fiber.join(holder))).toMatchObject({ _tag: "WouldDeadlock", id: "a" })
  expect(Exit.isSuccess(yield* Fiber.join(first))).toBe(true)
  yield* mine
  expect(states(yield* host.awaitIdle())).toEqual({ other: "active" })
}))
it.effect("BEH-BR-156: who gives up its wait for a turn lets nobody pass the list before it", () => Effect.gen(function* () {
  const { host } = yield* closable(), slow = Plugin.fromLayer({ id: "slow", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.sleep("1 second")))
  const first = yield* fork(host.reconcile("one", [{ plugin: slow }], whole)), second = yield* fork(host.reconcile("two", [{ plugin: other }], whole)), third = yield* fork(host.reconcile("three", [{ plugin: service("a", A, []) }], whole))
  yield* Fiber.interrupt(second)
  yield* settle
  expect([third.pollUnsafe(), states(yield* host.snapshot)]).toEqual([undefined, { slow: "starting" }])
  yield* pass("1 second")
  expect([yield* Fiber.join(first), yield* Fiber.join(third)].every(Exit.isSuccess)).toBe(true)
  expect(states(yield* host.awaitIdle())).toEqual({ slow: "active", a: "active" })
}))
it.effect("BEH-BR-156: a build that a list waits for is refused a list of its own, and one that a list only began waits for its turn", () => Effect.gen(function* () {
  for (const [onFailure, expected] of [["undo", "WouldDeadlock"], ["report", undefined]] as const) {
    const { host } = yield* closable(), said: Array<unknown> = []
    const nests = Plugin.define({ id: "nests" }, () => Effect.flatMap(Effect.exit(host.reconcile("inner", [{ plugin: other }], { onFailure: "report" })), (exit) => Effect.sync(() => { said.push(failureOf(exit)) })))
    yield* host.reconcile("outer", [{ plugin: nests }], { onFailure })
    yield* host.awaitIdle()
    expect(said).toEqual([expected === undefined ? undefined : expect.objectContaining({ _tag: expected, id: "nests" })])
  }
}))

it.effect("BEH-BR-090: what a method of the plugin began while it built ends before a failed build lets go of anything", () => Effect.gen(function* () {
  for (const [how, limits] of [["fails", {}], ["is late", { timeouts: { build: "1 second" } }]] as const) {
    const { host } = yield* closable(limits), log: Array<string> = []
    yield* host.install(Plugin.define({ id: "s" }, () => Effect.gen(function* () {
      const { start } = yield* Plugin.Runtime
      yield* Effect.addFinalizer(() => Effect.sync(() => { log.push("released") }))
      const job = (name: string): Effect.Effect<never> => Effect.onInterrupt(Effect.never, () => Effect.sync(() => { log.push(name) }))
      // What a job starts belongs to the same build.
      yield* start("outer", Effect.andThen(start("inner", job("inner"), { onFailure: "ignore" }), job("outer")), { onFailure: "ignore" })
      yield* Effect.addFinalizer(() => Effect.sync(() => { log.push("released later") }))
      yield* settle
      return yield* how === "fails" ? Effect.die("boom") : Effect.never
    })), { onFailure: "report" })
    if (how === "is late") yield* pass("1 second")
    yield* host.awaitIdle()
    expect(log.slice(0, 2).sort()).toEqual(["inner", "outer"])
    expect(log.slice(2)).toEqual(["released later", "released"])
  }
}))
it.effect("BEH-BR-090: once it runs, such work goes on until the plugin stops", () => Effect.gen(function* () {
  const { host } = yield* closable(), log: Array<string> = []
  const s = yield* host.install(Plugin.define({ id: "s" }, () => Effect.gen(function* () {
    const { start } = yield* Plugin.Runtime
    yield* Effect.addFinalizer(() => Effect.sync(() => { log.push("released") }))
    yield* start("job", Effect.onInterrupt(Effect.never, () => Effect.sync(() => { log.push("job") })), { onFailure: "ignore" })
  })))
  yield* s.requireActive()
  yield* settle
  expect(log).toEqual([])
  yield* s.remove()
  expect(log).toEqual(["job", "released"])
}))

class Rate extends Schema.Class<Rate>("Rate")({ rate: Schema.Number, name: Schema.String }) { get twice() { return this.rate * 2 } }
it.effect("BEH-BR-100: a getter that reads a volatile field of `config` fails and says where to read it", () => Effect.gen(function* () {
  const { host } = yield* closable(), read: Array<unknown> = []
  yield* host.install(Plugin.define({ id: "c", config: Rate, volatile: ["rate"] }, ({ config, current }) => Effect.gen(function* () {
    read.push({ ...config }, JSON.stringify(config), (yield* current).twice, yield* Effect.exit(Effect.sync(() => config.twice)))
  })), { config: { rate: 2, name: "x" } })
  yield* host.awaitIdle()
  const failure = read.pop()
  expect(read).toEqual([{ name: "x" }, "{\"name\":\"x\"}", 4])
  expect(String(failure)).toContain("plugin c: rate may change without a restart")
}))
