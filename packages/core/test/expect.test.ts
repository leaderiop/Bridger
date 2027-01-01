// A list that is applied as it was planned or not at all, and what cannot be taken back (references/core behaviour 32, BEH-BR-319, 322, 328).
import { expect } from "@effect/vitest"
import { Context, Deferred, Effect, Fiber, Layer, Schema } from "effect"
import { type Bridger, type DesiredPlugin, GateRefused, type ListOptions, PlanStale, Plugin, ReconcilePlan } from "../src/index.js"
import { mismatchesOf } from "../src/ReconcilePlan.js"
import { A, audit, B, broken, by, C, closable, D, digested, fork, gate, holding, id, next, rising, service, settle, states, the } from "./support.js"
import { it } from "./watched.js"

const listing = (plugin: DesiredPlugin["plugin"], more: Omit<DesiredPlugin, "plugin"> = {}): DesiredPlugin => ({ plugin, ...more })
const planned = (host: Bridger.Host, list: ReadonlyArray<DesiredPlugin>, options?: ListOptions) => host.plan("default", list, options)
const json = Schema.toCodecJson(ReconcilePlan)
/** As somebody who has stored it has it back. */
const stored = (plan: ReconcilePlan) => Effect.flatMap(Schema.encodeEffect(json)(plan), (x) => Schema.decodeUnknownEffect(json)(JSON.parse(JSON.stringify(x))))
/** Provides each of these as its name. With a `log` it holds something that no later start brings back, and logs when that is let go. */
const making = (name: string, provides: ReadonlyArray<Context.Key<unknown, string>>, requires: Plugin.Keys = [], log?: Array<string>): Plugin.Any => ({
  ...Plugin.fromLayer({ id: name, requires, provides: [] }, () => Layer.effectContext(Effect.gen(function* () {
    const { acquire } = yield* Plugin.Runtime
    if (log) yield* acquire("mail", Effect.void, () => Effect.sync(() => { log.push(`${name} closed`) }), { irreversible: true })
    return Context.makeUnsafe<never>(new Map(provides.map((key) => [key.key, name])))
  }))), provides
})
const calls = ({ entries }: ReconcilePlan) => entries.flatMap(({ actions, target }) => actions.map((x) => `${x} ${target.id}`))

it.effect("BEH-BR-319: a plan that was stored, deferred by a gate and then approved is applied, and each change is still asked about and recorded", () => Effect.gen(function* () {
  let approved = false
  const sink = audit(), { asked, guarded } = gate(() => approved ? Effect.void : Effect.fail(new GateRefused({ reason: "waits for approval" })))
  const { host } = yield* guarded(sink.wired(closable())), list = [listing(digested("1")), listing(service("b", B, [A]))]
  const plan = yield* Effect.flatMap(planned(host, list, { onFailure: "undo" }), stored), apply = host.reconcile("default", list, { expect: plan, onFailure: "undo", ...by("1") })
  expect(yield* Effect.flip(apply)).toMatchObject({ _tag: "ApplyRolledBack", undone: [] })
  expect(states(yield* host.snapshot)).toEqual({})
  // Nothing has changed by the refusal, so what was agreed to still stands.
  approved = true
  asked.length = sink.records.length = 0
  expect(yield* apply).toMatchObject({ installed: [id("a"), id("b")] })
  expect(asked.map((r) => `${r.operation} ${the(r.target).id}`)).toEqual(calls(plan))
  expect((yield* next(sink.records)).filter((r) => r.phase === "requested" && r.target).map((r) => `${r.operation} ${the(r.target).id}`)).toEqual(calls(plan))
  // It was for the host as it was before.
  expect(yield* Effect.flip(apply)).toMatchObject({ _tag: "PlanStale", mismatches: [{ ...id("a"), reason: "was to be changed and is as the list wants it" }, { ...id("b"), reason: "was to be changed and is as the list wants it" }] })
}))

it.effect("BEH-BR-319: what somebody has changed since makes the plan stale: nothing changes, and nothing is on record", () => Effect.gen(function* () {
  const sink = audit(), { asked, guarded } = gate(), { host } = yield* guarded(sink.wired(closable()))
  yield* host.reconcile("default", [listing(digested("1"))])
  const list = [listing(digested("3"))], plan = yield* planned(host, list)
  // What the list has nothing to do with does not count.
  yield* host.install(service("c", C, []))
  expect(mismatchesOf(plan, yield* planned(host, list))).toEqual([])
  yield* host.plugin("a").replace(digested("2"), { configFrom: "source" })
  yield* host.awaitIdle()
  yield* next(sink.records)
  asked.length = 0
  const { revision } = yield* host.snapshot, error = yield* Effect.flip(host.reconcile("default", list, { expect: plan }))
  expect(error).toEqual(new PlanStale({ mismatches: [{ ...id("a"), reason: "`expected` is another one" }] }))
  expect(error.message).toBe("the plan is stale: plugin a: `expected` is another one")
  expect([yield* next(sink.records), asked, (yield* host.snapshot).revision]).toEqual([[], [], revision])
}))

it.effect("BEH-BR-319: what changes while the list waits for its turn makes the plan stale too, which is then on record", () => Effect.gen(function* () {
  const sink = audit(), { host } = yield* sink.wired(closable()), open = yield* Deferred.make<void>()
  yield* host.reconcile("default", [listing(digested("1"))])
  yield* host.reconcile("other", [listing(service("c", C, []))])
  const list = [listing(digested("2"))], plan = yield* planned(host, list)
  yield* holding(host, C, open)
  const first = yield* fork(host.reconcile("other", [], { onFailure: "report" })), second = yield* fork(Effect.flip(host.reconcile("default", list, { expect: plan, ...by("second") })))
  yield* fork(host.plugin("a").remove())
  yield* Deferred.succeed(open, undefined)
  yield* Fiber.join(first)
  const error = yield* Effect.flatten(Fiber.join(second))
  expect(error).toMatchObject({ _tag: "PlanStale", mismatches: ["actions", "expected", "policy"].map((field) => ({ ...id("a"), reason: `\`${field}\` is another one` })) })
  const made = (yield* next(sink.records)).filter((r) => r.correlationId === "second")
  expect(made.map((r) => [r.operation, r.phase, r.children])).toEqual([["reconcile", "requested", undefined], ["reconcile", "failed", 0]])
  expect(states(yield* host.snapshot)).toEqual({})
}))

it.effect("BEH-BR-319: with \"skip\" a list that is in place is compared as well", () => Effect.gen(function* () {
  const sink = audit(), { host } = yield* sink.wired(closable()), list = [listing(digested("1"))]
  yield* host.reconcile("default", list)
  const plan = yield* planned(host, list)
  yield* next(sink.records)
  expect(yield* host.reconcile("default", list, { expect: plan, onUnchanged: "skip" })).toMatchObject({ unchanged: [id("a")] })
  expect(yield* Effect.flip(host.reconcile("default", list, { expect: plan, onUnchanged: "skip", drain: "1 second", prune: false }))).toMatchObject({ mismatches: [{ reason: "prune was true and is false" }, { reason: "drain was 30000 and is 1000" }] })
  expect(yield* next(sink.records)).toEqual([])
}))

it.effect("BEH-BR-319: code is bound by its digest alone", () => Effect.gen(function* () {
  const { host } = yield* closable(), versioned = (digest?: string): Plugin.Any => ({ ...service("a", A, []), meta: { version: "1", ...(digest !== undefined && { digest }) } })
  const sealed = yield* planned(host, [listing(versioned("one"))]), loose = yield* planned(host, [listing(versioned())])
  expect(yield* Effect.flip(host.reconcile("default", [listing(versioned("two"))], { expect: sealed }))).toMatchObject({ mismatches: [{ ...id("a"), reason: "`incoming` is another one" }] })
  // Other code, and nothing tells.
  expect(yield* host.reconcile("default", [listing(versioned())], { expect: loose })).toMatchObject({ installed: [id("a")] })
}))

it.effect("BEH-BR-319: all that differs is named, each with its plugin or with the option", () => Effect.gen(function* () {
  const { host } = yield* closable()
  yield* host.reconcile("default", [listing(digested("1")), listing(service("b", B, [A]))])
  const plan = yield* planned(host, [listing(digested("2")), listing(service("c", C, []))]), [b, a, c] = plan.entries.map((x) => x)
  const said = (change: Partial<ReconcilePlan>) => mismatchesOf(plan, { ...plan, ...change }).map((x) => `${"id" in x ? x.id : "-"} ${x.reason}`)
  expect(calls(plan)).toEqual(["remove b", "replace a", "install c"])
  expect(said({ revision: plan.revision + 1, reasonRequiredFor: ["remove"] })).toEqual([])
  expect(said({ hostId: "h", realm: "r", scope: "s", prune: false, retryFailed: true, onFailure: "undo", drain: "forever", onDrainTimeout: "park" }).map((x) => x.split(" ")[1])).toEqual(["hostId", "realm", "scope", "prune", "retryFailed", "onFailure", "drain", "onDrainTimeout"])
  expect(said({ entries: [the(a), the(b), the(c)] })).toEqual(["b has another place in the order", "a has another place in the order"])
  // One that is gone does not move the others.
  expect(said({ entries: [the(a), the(c)] })).toEqual(["b was to be changed and is not in it"])
  expect(said({ entries: [the(b), the(a)], unchanged: [id("c")] })).toEqual(["c was to be changed and is as the list wants it"])
  expect(said({ unchanged: [id("d")] })).toEqual(["d was not in the plan and is as the list wants it"])
  expect(said({ entries: [the(b), { ...the(a), actions: ["disable", "replace"], expected: { installed: false }, incoming: {}, configChange: { paths: ["port"] }, policy: { mandatoryInterceptionIds: [], allowChildren: false }, reversibility: "irreversible" }, the(c)] }))
    .toEqual(["actions", "expected", "incoming", "configChange", "policy", "reversibility"].map((field) => `a \`${field}\` is another one`))
  const wrong = (message: string): ReconcilePlan => ({ ...plan, rejected: [{ ...id("d"), reason: { _tag: "ConfigInvalid", message } }] })
  expect(mismatchesOf(wrong("one"), wrong("two"))).toEqual([{ ...id("d"), reason: "is rejected for another reason" }])
  expect(mismatchesOf(wrong("one"), wrong("one"))).toEqual([])
}))

it.effect("BEH-BR-328: what cannot be taken back goes last among those that stop", () => Effect.gen(function* () {
  const { host } = yield* closable()
  yield* host.reconcile("default", [listing(making("first", [], [], [])), listing(service("a", A, [])), listing(service("b", B, [A])), listing(making("last", [], [], []))])
  const list = [listing(service("c", C, []))], ends = (calls: ReadonlyArray<string>, at: number) => calls.slice(at, at + 2).toSorted()
  const plain = calls(yield* planned(host, list)), whole = calls(yield* planned(host, list, { onFailure: "undo" }))
  expect([plain.slice(0, 2), ends(plain, 2), plain.slice(4)]).toEqual([["remove b", "remove a"], ["remove first", "remove last"], ["install c"]])
  expect([whole.slice(0, 3), ends(whole, 3)]).toEqual([["remove b", "remove a", "install c"], ["remove first", "remove last"]])
}))

it.effect("BEH-BR-322, 328: with \"undo\" it goes once all before it is seen to run, and not at all when something does not", () => Effect.gen(function* () {
  const { host } = yield* closable(), log: Array<string> = [], up = yield* Deferred.make<void>(), whole = { onFailure: "undo" } as const
  yield* host.reconcile("default", [listing(making("mail", [], [], log))])
  expect(yield* Effect.flip(host.reconcile("default", [listing(broken("x"))], whole))).toMatchObject({ _tag: "ApplyRolledBack", failed: [{ ...id("x"), reason: { _tag: "ActivationFailed" } }], undone: [{ ...id("x"), action: "install" }] })
  expect([log, states(yield* host.snapshot)]).toEqual([[], { mail: "active" }])
  const call = yield* fork(host.reconcile("default", [listing(rising("a", A, Deferred.await(up)))], whole))
  yield* settle
  expect([log, states(yield* host.snapshot)]).toEqual([[], { mail: "active", a: "starting" }])
  yield* Deferred.succeed(up, undefined)
  yield* Fiber.join(call)
  expect([log, states(yield* host.snapshot)]).toEqual([["mail closed"], { a: "active" }])
}))

it.effect("BEH-BR-328: one that makes room for another goes first all the same", () => Effect.gen(function* () {
  const { host } = yield* closable(), log: Array<string> = []
  yield* host.reconcile("default", [listing(making("old", [A], [], log)), listing(making("mail", [], [], log))])
  const list = [listing(service("new", A, []))], plan = yield* planned(host, list, { onFailure: "undo" })
  expect(calls(plan)).toEqual(["remove old", "install new", "remove mail"])
  expect(yield* host.reconcile("default", list, { expect: plan, onFailure: "undo" })).toMatchObject({ removed: [id("old"), id("mail")], installed: [id("new")] })
  expect(log).toEqual(["old closed", "mail closed"])
}))

it.effect("BEH-BR-322, 328: a plugin that waits for what a later step brings is no reason to take the list back", () => Effect.gen(function* () {
  const { host } = yield* closable(), log: Array<string> = []
  yield* host.reconcile("default", [listing(making("two", [A, B])), listing(making("mail", [C], [], log))])
  // Nobody has listed it: it needs what `two` no longer provides, and `later` does.
  yield* host.install(service("user", D, [A]))
  const list = [listing(making("two", [B])), listing(making("mail", [C], [], [])), listing(service("later", A, [C]))], plan = yield* planned(host, list, { onFailure: "undo" })
  expect(calls(plan)).toEqual(["replace two", "replace mail", "install later"])
  yield* host.reconcile("default", list, { expect: plan, onFailure: "undo" })
  yield* host.awaitIdle()
  expect([log, states(yield* host.snapshot)]).toEqual([["mail closed"], { two: "active", mail: "active", user: "active", later: "active" }])
}))

it.effect("BEH-BR-328: one that an earlier step has broken is no reason to take the list back when a later one still changes it", () => Effect.gen(function* () {
  const { host } = yield* closable(), log: Array<string> = []
  /** Runs with this version of `a` alone. */
  const fitting = (version: string): Plugin.Any => Plugin.fromLayer({ id: "mail", requires: [A], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
    const { acquire } = yield* Plugin.Runtime, found = yield* A
    yield* acquire("mail", Effect.void, () => Effect.sync(() => { log.push(`${version} closed`) }), { irreversible: true })
    if (found !== version) return yield* Effect.fail(`made for ${version}`)
  })))
  yield* host.reconcile("default", [listing(digested("1")), listing(fitting("1"))])
  const list = [listing(digested("2")), listing(fitting("2"))], plan = yield* planned(host, list, { onFailure: "undo" })
  expect(calls(plan)).toEqual(["replace a", "replace mail"])
  yield* host.reconcile("default", list, { expect: plan, onFailure: "undo" })
  expect(states(yield* host.snapshot)).toEqual({ a: "active", mail: "active" })
}))
