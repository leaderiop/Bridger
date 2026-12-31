// On whose behalf code runs, and what the host says of it (references/core BEH-BR-257, 258 and 259).
import { expect } from "@effect/vitest"
import { Context, Deferred, Effect, Exit, Layer, Option, Schema, Scope } from "effect"
import { Contract, ContributionRegistry, CurrentPlugin, GateRefused, Plugin, Proposals, type HostEvent } from "../src/index.js"
import { A, B, audit, because, by, closable, digested, entry, errorOf, failureOf, fingerprints, fork, gate, installed, logged, next, recorder, service, settle, the } from "./support.js"
import { it } from "./watched.js"

const acting = Effect.map(CurrentPlugin.get, (who) => Option.match(who, { onNone: () => "-", onSome: ({ id }) => id }))
/** What code can do that builds the reference again by its name. */
const Claimed = Context.Reference<unknown>("@bridger/core/CurrentPlugin", { defaultValue: Option.none })
const claiming = (who: unknown) => <X, E, R>(effect: Effect.Effect<X, E, R>) => Effect.provideService(effect, Claimed, Option.some(who))

class Work extends Context.Service<Work, { readonly run: <X, E>(work: Effect.Effect<X, E>) => Effect.Effect<X, E> }>()("test/Work") {}
/** Hands out its own `Plugin.Runtime`, latest last. */
const leaky = (runtimes: Array<Plugin.RuntimeShape>, name = "leaky", finalizer: Effect.Effect<unknown, unknown> = Effect.void) => Plugin.fromLayer({
  id: name, requires: [], provides: [], meta: { version: "2.3.1", digest: "sha-l" }
}, () => Layer.effectDiscard(Effect.gen(function* () {
    runtimes.push(yield* Plugin.Runtime)
    yield* Effect.addFinalizer(() => Effect.orDie(finalizer))
  })))
const REF = { id: "leaky", realm: "default", version: "2.3.1", digest: "sha-l" }

it.effect("BEH-BR-257: each run has a principal of its own, frozen, with the revision that first showed it starting", () => Effect.gen(function* () {
  const { host } = yield* closable(), events = yield* recorder(host), runtimes: Array<Plugin.RuntimeShape> = []
  const started = Effect.map(next(events), (all) => all.flatMap((e) => (e.type === "state-changed" && e.to === "starting") || e.type === "plugin-installed" ? [e.revision] : []))
  yield* host.install(leaky(runtimes))
  yield* host.awaitIdle()
  const [first] = yield* started
  yield* host.plugin("leaky").restart()
  yield* host.awaitIdle()
  const [second] = yield* started, principals = runtimes.map(({ principal }) => principal)
  expect(principals).toEqual([{ ...REF, revision: first }, { ...REF, revision: second }])
  expect(principals.map(Object.isFrozen)).toEqual([true, true])
  expect(the(second)).toBeGreaterThan(the(first))
  yield* host.install(service("a", A, []))
  yield* host.awaitIdle()
  const seen = yield* host.use(A, () => CurrentPlugin.get)
  expect(seen).toEqual(Option.none())
  expect(yield* errorOf(CurrentPlugin.require)).toMatchObject({ _tag: "NoPluginPrincipal" })
}))

it.effect("BEH-BR-257: a build that takes the place of another has a revision of its own", () => Effect.gen(function* () {
  const { host } = yield* closable(), runs: Array<number> = [], gate = yield* Deferred.make<void>()
  const slow = Plugin.fromLayer({ id: "slow", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
    runs.push((yield* CurrentPlugin.require).revision)
    yield* Deferred.await(gate)
  })))
  yield* host.install(slow, { onFailure: "report" })
  yield* settle
  yield* fork(host.plugin("slow").restart())
  yield* Deferred.succeed(gate, undefined)
  yield* host.awaitIdle()
  expect(runs).toHaveLength(2)
  expect(the(runs[1])).toBeGreaterThan(the(runs[0]))
}))

it.effect("BEH-BR-258: a method runs for whoever calls it, and for its own plugin where it says so", () => Effect.gen(function* () {
  const seen: Array<string> = [], look = Effect.map(acting, (who) => { seen.push(who) })
  const worker = Plugin.fromLayer({ id: "worker", requires: [], provides: [Work] }, () => Layer.effect(Work, Effect.gen(function* () {
    const { asSelf } = yield* Plugin.Runtime
    return { run: (work) => Effect.andThen(look, Effect.andThen(asSelf(look), Effect.andThen(look, work))) }
  })))
  const user = Plugin.fromLayer({ id: "user", requires: [Work], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Work, ({ run }) => run(look))))
  const { host } = yield* installed([worker, user])
  expect(seen).toEqual(["user", "worker", "user", "user"])
  seen.length = 0
  yield* host.use(Work, ({ run }) => run(look))
  expect(seen).toEqual(["-", "worker", "-", "-"])
}))

it.effect("BEH-BR-257: a principal that no host has made is a defect of whoever reads it, and never nobody", () => Effect.gen(function* () {
  const { records, wired } = audit(), runtimes: Array<Plugin.RuntimeShape> = [], { layer, lines } = logged()
  const { host } = yield* wired(installed([leaky(runtimes)])), { principal } = the(runtimes[0])
  yield* next(records)
  for (const claim of [{ ...principal }, { id: "leaky" }, "leaky"]) {
    const forged = { _tag: "PrincipalForged", id: claim === "leaky" ? "unknown" : "leaky" }
    expect(failureOf(yield* Effect.exit(claiming(claim)(CurrentPlugin.get)))).toMatchObject(forged)
    expect(failureOf(yield* Effect.exit(claiming(claim)(CurrentPlugin.require)))).toMatchObject(forged)
    expect(failureOf(yield* Effect.exit(claiming(claim)(host.plugin("leaky").remove())))).toMatchObject(forged)
  }
  yield* Effect.exit(claiming("leaky")(CurrentPlugin.get)).pipe(Effect.provide(layer))
  expect(lines).toEqual([expect.stringMatching(/^Error Bridger: .*unknown/)])
  expect([yield* next(records), (yield* host.snapshot).plugins.length]).toEqual([[], 1])
}))

it.effect("BEH-BR-257: nobody acts for a run that is over, though it can still be named; its finalizers act for it to the end", () => Effect.gen(function* () {
  const { records, wired } = audit(), runtimes: Array<Plugin.RuntimeShape> = []
  let closing: Effect.Effect<unknown, unknown> = Effect.void
  const { host } = yield* wired(installed([service("a", A, []), leaky(runtimes, "leaky", Effect.suspend(() => closing))])), { asSelf, principal } = the(runtimes[0])
  closing = host.plugin("a").disable(by("last"))
  yield* next(records)
  yield* host.plugin("leaky").disable(by("1"))
  expect((yield* next(records)).filter(({ correlationId, phase }) => correlationId === "last" && phase !== "system")).toMatchObject([{ phase: "requested", onBehalfOf: REF }, { phase: "completed", onBehalfOf: REF }])
  const retired = { _tag: "PrincipalRetired", id: "leaky" }
  expect(failureOf(yield* Effect.exit(asSelf(Effect.void)))).toMatchObject(retired)
  expect(failureOf(yield* Effect.exit(claiming(principal)(host.plugin("a").enable())))).toMatchObject(retired)
  expect(yield* claiming(principal)(acting)).toBe("leaky")
  expect(yield* next(records)).toEqual([])
}))

it.effect("BEH-BR-257: a cleanup that runs again acts for the run that it cleans up, and only as long as that lasts", () => Effect.gen(function* () {
  const { records, wired } = audit(), runtimes: Array<Plugin.RuntimeShape> = [], seen: Array<string> = []
  let closing: Effect.Effect<unknown, unknown> = Effect.fail("stuck")
  const { host } = yield* wired(installed([service("a", A, []), leaky(runtimes, "leaky", Effect.suspend(() => closing))])), { asSelf } = the(runtimes[0])
  expect(yield* errorOf(host.plugin("leaky").disable())).toMatchObject({ _tag: "CleanupError" })
  expect(Exit.isFailure(yield* Effect.exit(asSelf(Effect.void)))).toBe(true)
  yield* next(records)
  closing = Effect.andThen(Effect.map(acting, (who) => { seen.push(who) }), host.plugin("a").disable(by("again")))
  yield* host.plugin("leaky").retryCleanup()
  expect(seen).toEqual(["leaky"])
  expect((yield* next(records)).find(({ correlationId }) => correlationId === "again")).toMatchObject({ onBehalfOf: REF })
  expect(failureOf(yield* Effect.exit(asSelf(Effect.void)))).toMatchObject({ _tag: "PrincipalRetired" })
}))

it.effect("BEH-BR-259: the gate and every record of a change name the plugin that made it, and nothing else does", () => Effect.gen(function* () {
  let refuse = false
  const { asked, guarded } = gate(() => refuse ? Effect.fail(new GateRefused({ reason: "no" })) : Effect.void), { records, wired } = audit(), { stamped, asked: fingerprinted } = fingerprints()
  const runtimes: Array<Plugin.RuntimeShape> = [], tuned = Plugin.fromLayer({ id: "tuned", requires: [], provides: [], config: Schema.Struct({ n: Schema.Number }) }, () => Layer.empty)
  const { host } = yield* stamped(wired(guarded(installed([leaky(runtimes), digested("1")])))), events: Array<HostEvent> = yield* recorder(host), { asSelf, principal } = the(runtimes[0])
  yield* Effect.all([next(asked), next(records)])
  yield* host.plugin("a").disable(by("app"))
  expect([...(yield* next(asked)), ...(yield* next(records))].filter((x) => "onBehalfOf" in x)).toEqual([])
  yield* asSelf(host.plugin("a").enable(because("1", "again")))
  const { revision } = principal, onBehalfOf = { ...REF, revision }
  expect(yield* next(asked)).toEqual([expect.objectContaining({ operation: "enable", onBehalfOf })])
  const all = yield* next(records)
  expect(all.filter(({ phase }) => phase !== "system").map((r) => [r.phase, r.onBehalfOf])).toEqual([["requested", onBehalfOf], ["completed", onBehalfOf]])
  expect(all.filter(({ phase, onBehalfOf }) => phase === "system" && onBehalfOf)).toEqual([])
  refuse = true
  expect(yield* errorOf(asSelf(host.plugin("a").disable()))).toMatchObject({ _tag: "OperationRejected" })
  expect(yield* next(records)).toMatchObject([{ phase: "rejected", onBehalfOf }])
  refuse = false
  yield* asSelf(host.plugin("a").remove())
  yield* next(records)
  for (const version of ["2", "3"]) yield* asSelf(host.reconcile("default", [{ plugin: digested(version) }, { plugin: tuned, config: { n: 1 } }], { onFailure: "report", ...by(version) }))
  const listed = (yield* next(records)).filter(({ phase }) => phase !== "system")
  expect(listed.map((r) => r.operation)).toEqual(expect.arrayContaining(["reconcile", "replace", "install"]))
  expect(listed.filter((r) => r.onBehalfOf === undefined)).toEqual([])
  expect(JSON.stringify([yield* next(events), fingerprinted])).not.toContain(`"onBehalfOf"`)
}))

it.effect("BEH-BR-259: a plugin is no actor", () => Effect.gen(function* () {
  const runtimes: Array<Plugin.RuntimeShape> = [], { host } = yield* closable({ attribution: { require: true } })
  yield* host.install(leaky(runtimes), by("1"))
  yield* host.awaitIdle()
  expect(yield* errorOf(the(runtimes[0]).asSelf(host.plugin("leaky").disable()))).toMatchObject({ _tag: "Unattributed" })
}))

it.effect("BEH-BR-190, 223: a plugin that would close the host must have leave to, and the application need not", () => Effect.gen(function* () {
  const { asked, guarded } = gate(({ operation }) => operation === "shutdown" ? Effect.fail(new GateRefused({ reason: "not yours" })) : Effect.void), runtimes: Array<Plugin.RuntimeShape> = []
  const { host } = yield* guarded(installed([leaky(runtimes)]))
  yield* next(asked)
  expect(yield* errorOf(the(runtimes[0]).asSelf(host.shutdown(by("1"))))).toMatchObject({ _tag: "OperationRejected", operation: "shutdown", refusal: { reason: "not yours" } })
  expect(yield* next(asked)).toMatchObject([{ operation: "shutdown", onBehalfOf: REF }])
  expect(yield* entry(host, "leaky")).toMatchObject({ state: "active" })
  yield* host.shutdown(by("2"))
  expect(yield* next(asked)).toEqual([])
}))

it.effect("BEH-BR-258: what the application has given the host runs for no plugin, whoever causes it", () => Effect.gen(function* () {
  const seen: Record<string, string> = {}, look = (where: string) => Effect.map(acting, (who) => { seen[where] = who }), runtimes: Array<Plugin.RuntimeShape> = []
  const { guarded } = gate(() => look("gate")), { wired } = audit(() => look("sink")), { stamped } = fingerprints(() => Effect.as(look("fingerprinter"), "fp:1"))
  const tuned = Plugin.fromLayer({ id: "tuned", requires: [], provides: [], config: Schema.Struct({ n: Schema.Number }) }, () => Layer.empty)
  const { host } = yield* stamped(wired(guarded(installed([leaky(runtimes)], { onClose: () => look("onClose") }))))
  const { asSelf } = the(runtimes[0])
  yield* asSelf(host.install(tuned, { ...by("1"), config: { n: 1 } }))
  yield* host.awaitIdle()
  yield* asSelf(host.plugin("tuned").reconfigure({ config: { n: 2 }, ...by("2") }))
  yield* settle
  yield* fork(asSelf(host.shutdown(by("3"))))
  yield* settle
  expect(seen).toEqual({ gate: "-", sink: "-", fingerprinter: "-", onClose: "-" })
}))

class Review extends Context.Service<Review, { readonly review: (n: number) => Effect.Effect<string> }>()("test/Review@1") {}
it.effect("BEH-BR-236, 258: an implementation that is asked for a proposal runs for the plugin that contributed it", () => Effect.gen(function* () {
  const contract = Contract.proposal(Review, { version: "1.0.0", methods: { review: Contract.method({ payload: Schema.Number, success: Schema.String }) } })
  const registry = yield* ContributionRegistry.make({ name: "reviews", contract }), value = { review: () => acting }, scope = yield* Effect.scope
  const adding = Plugin.fromLayer({ id: "adding", requires: [], provides: [] }, () => Layer.effectDiscard(registry.add("theirs", value, { implements: contract })))
  yield* installed([adding, service("b", B, [])])
  yield* Scope.provide(registry.add("ours", value, { implements: contract }), scope)
  const { proposals } = yield* Proposals.collect(registry, "review", 1, { timeout: "1 second" })
  expect(proposals.map(({ id, value }) => [id, value])).toEqual([["ours", "-"], ["theirs", "adding"]])
}))
