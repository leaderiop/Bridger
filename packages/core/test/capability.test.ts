// What a consumer gets of a service, as a policy decides (BEH-BR-273, 274, 275, 281 and 282).
import { expect } from "@effect/vitest"
import { Context, Deferred, Effect, Exit, Fiber, Layer, Option, Queue, Schema, Scope, Stream } from "effect"
import { Actor, Annotation, Bridger, CallLog, type CallEntry, CapabilityDenied, CapabilityPolicy, CurrentActor, CurrentAnnotations, CurrentPlugin, Grant, MandatoryInterception, Plugin, ResolutionRefused, type CapabilityPolicyShape, type ResolutionRequest, type Flow, type ResolveAgain } from "../src/index.js"
import { TestHost } from "../src/testing/TestHost.js"
import { Price, PriceKey, priced, Stock, stock, stocked, taker, type StockShape } from "./calls.js"
import { A, ann, B, brief, closable, entry, failureOf, fork, id, logged, pass, recorder, service, settle, states, the, untyped, listed } from "./support.js"
import { it } from "./watched.js"

const label = (id: string, flows: ReadonlyArray<Flow>) => Annotation.key<string, false>(id, { schema: Schema.String, combine: (_, b) => b, monotonic: false, flows })
type Answer = (request: ResolutionRequest, index: number) => Grant | { readonly refuse: string } | "die" | "hang"
const all = ({ serviceId }: ResolutionRequest): Grant => ({ serviceId, members: "all" })
const guardedBy = (answer: Answer, options?: Bridger.BridgerOptions) => Effect.gen(function* () {
  const { layer, requests } = yield* TestHost.scriptedCapabilityPolicy(answer)
  return { ...yield* Effect.provide(closable(options), layer), requests }
})
const withPolicy = (policy: CapabilityPolicyShape, options?: Bridger.BridgerOptions) => Effect.provideService(closable(options), CapabilityPolicy, policy)
/** Lists `keys` as optional, and hands the ways to them out. */
const wanting = (given: Array<{ readonly stock: Plugin.OptionalService<StockShape>; readonly runtime: Plugin.RuntimeShape }>) => Plugin.fromLayer({
  id: "ui", requires: [], optional: [Stock], provides: []
}, () => Layer.effectDiscard(Effect.gen(function* () { given.push({ stock: yield* Plugin.Optional(Stock), runtime: yield* Plugin.Runtime }) })))
const refused = (reason: string, consumer = "application@default") => new ResolutionRefused({ serviceId: "test/Stock", consumer, reason })

it.effect("BEH-BR-273, 274: the policy is asked once for each service that anybody gets, by names and labels alone", () => Effect.gen(function* () {
  const { host, requests } = yield* guardedBy(all, { base: Bridger.base({ provides: [Price], build: Layer.succeed(PriceKey, { of: () => Effect.succeed(1), watch: () => Stream.empty }) }) })
  const Secret = label("acme/secret", []), Site = label("acme/site", ["policy"])
  const got: Array<StockShape> = [], given: Array<{ readonly stock: Plugin.OptionalService<StockShape>; readonly runtime: Plugin.RuntimeShape }> = []
  for (const plugin of [stocked(), taker(got), wanting(given)]) yield* host.install(plugin)
  yield* host.awaitIdle()
  const labelled = <X, E, R>(effect: Effect.Effect<X, E, R>) => effect.pipe(Annotation.add(Secret, "s"), Annotation.add(Site, "n"))
  yield* labelled(host.use(Stock, () => Effect.void))
  yield* host.useAll({ price: Price, again: PriceKey }, () => Effect.void)
  yield* Effect.scoped(host.lease({ stock: Stock }))
  const { runtime, stock } = the(given[0])
  yield* stock.isThere
  yield* stock.use(() => Effect.void)
  yield* Effect.scoped(Effect.andThen(listed(Stock, runtime.whenAvailable({ stock: Stock }, () => Effect.void)), settle))
  const provider = { kind: "plugin", id: "stock", realm: "default", version: "1.2.0", digest: "sha-1" }, application = { kind: "application", realm: "default" }
  const asked = yield* requests
  expect(asked.map(({ annotations, consumer, ...x }) => ({ ...x, by: consumer.kind === "plugin" ? consumer.principal.id : consumer, labels: annotations.keys }))).toEqual([
    { serviceId: "test/Stock", provider, route: "required", by: "taker", labels: [] },
    { serviceId: "test/Stock", provider, route: "use", by: application, labels: ["acme/site"] },
    { serviceId: "test/Price@1", provider: { kind: "base" }, contract: { name: "test/Price", version: "1.4.0" }, route: "useAll", by: application, labels: [] },
    { serviceId: "test/Stock", provider, route: "lease", by: application, labels: [] },
    ...["optional", "optional", "whenAvailable"].map((route) => ({ serviceId: "test/Stock", provider, route, by: "ui", labels: [] }))
  ])
  expect((yield* host.audit.controls).wired).toMatchObject({ capabilityPolicy: true, callLog: false })
}))

it.effect("BEH-BR-273: a contract is named with the version that its provider declares", () => Effect.gen(function* () {
  const { host, requests } = yield* guardedBy(all)
  yield* host.install(priced)
  yield* host.awaitIdle()
  yield* host.use(Price.range("^1.2.0"), () => Effect.void)
  expect(the((yield* requests)[0]).contract).toEqual({ name: "test/Price", version: "1.3.0" })
}))

it.effect("BEH-BR-273: the policy runs as the application, with the labels it may see and without the actor", () => Effect.gen(function* () {
  const seen: Array<unknown> = []
  const { host } = yield* withPolicy({ resolve: (request) => Effect.gen(function* () {
    seen.push([yield* CurrentActor, (yield* CurrentAnnotations).keys, yield* CurrentPlugin.get])
    return all(request)
  }) })
  yield* host.install(stocked())
  yield* host.install(taker([]))
  yield* host.awaitIdle()
  yield* host.use(Stock, () => Effect.void).pipe(Effect.provideService(CurrentActor, ann), Annotation.add(label("acme/secret", []), "s"))
  expect(seen).toEqual([1, 2].map(() => [Actor.unattributed, [], Option.none()]))
}))

it.effect("BEH-BR-274: a refused required service fails the activation, and `retry` asks again", () => Effect.gen(function* () {
  const { layer, lines } = logged()
  const { host, requests } = yield* guardedBy((request, index) => index === 0 ? { refuse: "not\nyou" } : all(request)), got: Array<StockShape> = []
  yield* host.install(stocked())
  const events = yield* recorder(host)
  yield* Effect.provide(Effect.andThen(host.install(taker(got), { onFailure: "report" }), host.awaitIdle()), layer)
  expect(yield* entry(host, "taker")).toMatchObject({ state: "failed", failure: { phase: "activation", code: "ResolutionRefused", message: "resolution refused: test/Stock for plugin:taker@default: not\nyou" } })
  expect(lines[0]).toBe(`Warn Bridger: plugin:taker@default does not get test/Stock: "not\\nyou"`)
  expect((yield* host.plugin("stock").inspect).leases).toBe(0)
  expect(events.map(({ type }) => type)).not.toContain("resolution-refused")
  yield* host.plugin("taker").retry()
  yield* host.awaitIdle()
  expect([states(yield* host.snapshot), got.length, (yield* requests).length]).toEqual([{ stock: "active", taker: "active" }, 1, 2])
}))

it.effect("BEH-BR-274: `use`, `useAll` and `lease` fail, run nothing and hold nothing", () => Effect.gen(function* () {
  const { host } = yield* guardedBy(() => ({ refuse: "no" })), scope = yield* Scope.make()
  let ran = false
  yield* host.install(stocked())
  yield* host.awaitIdle()
  const run = () => Effect.sync(() => { ran = true })
  for (const call of [host.use(Stock, run), host.useAll({ stock: Stock }, run), Scope.provide(host.lease({ stock: Stock }), scope)]) {
    expect(yield* Effect.flip(call)).toEqual(refused("no"))
    expect((yield* host.plugin("stock").inspect).leases).toBe(0)
  }
  expect(ran).toBe(false)
}))

it.effect("BEH-BR-274: an optional service that is refused is absent, and an event says why", () => Effect.gen(function* () {
  const { host } = yield* guardedBy(() => ({ refuse: "no" })), given: Array<{ readonly stock: Plugin.OptionalService<StockShape>; readonly runtime: Plugin.RuntimeShape }> = []
  yield* host.install(stocked())
  yield* host.install(wanting(given))
  yield* host.awaitIdle()
  const events = yield* recorder(host), { stock } = the(given[0])
  let ran = false
  expect([yield* stock.isThere, yield* stock.use(() => Effect.sync(() => { ran = true })), ran]).toEqual([false, Option.none(), false])
  yield* settle
  expect(events).toMatchObject([1, 2].map(() => ({ type: "resolution-refused", plugin: { id: "ui", realm: "default" }, serviceId: "test/Stock", route: "optional" })))
}))

it.effect("BEH-BR-274: what the callback of an optional service is itself refused is its own failure", () => Effect.gen(function* () {
  const { host } = yield* guardedBy(({ route, serviceId }) => route === "use" ? { refuse: "no" } : { serviceId, members: "all" }), given: Array<{ readonly stock: Plugin.OptionalService<StockShape>; readonly runtime: Plugin.RuntimeShape }> = []
  yield* host.install(stocked())
  yield* host.install(wanting(given))
  yield* host.awaitIdle()
  expect(yield* Effect.flip(the(given[0]).stock.use(() => host.use(Stock, () => Effect.void)))).toMatchObject({ _tag: "ResolutionRefused", reason: "no" })
}))

it.effect("BEH-BR-274: a refused `whenAvailable` run does not start, and is asked about when the service comes back", () => Effect.gen(function* () {
  const { host, requests } = yield* guardedBy((request, index) => index === 0 ? { refuse: "no" } : all(request)), given: Array<{ readonly stock: Plugin.OptionalService<StockShape>; readonly runtime: Plugin.RuntimeShape }> = []
  yield* host.install(stocked())
  yield* host.install(wanting(given))
  yield* host.awaitIdle()
  const events = yield* recorder(host), { runtime } = the(given[0])
  let runs = 0
  yield* Effect.scoped(Effect.gen(function* () {
    yield* listed(Stock, runtime.whenAvailable({ stock: Stock }, () => Effect.sync(() => { runs++ })))
    yield* pass("1 minute")
    expect([runs, (yield* requests).length, (yield* host.plugin("stock").inspect).leases, states(yield* host.snapshot).ui]).toEqual([0, 1, 0, "active"])
    expect(events.map(brief)).toContain("resolution-refused ui")
    yield* host.plugin("stock").restart()
    yield* settle
    expect([runs, (yield* requests).length]).toEqual([1, 2])
  }))
}))

it.effect("BEH-BR-274: a `whenAvailable` run is no run while the policy decides, and ends with its service", () => Effect.gen(function* () {
  const { host } = yield* guardedBy(() => "hang"), given: Array<{ readonly stock: Plugin.OptionalService<StockShape>; readonly runtime: Plugin.RuntimeShape }> = []
  yield* host.install(stocked())
  yield* host.install(wanting(given))
  yield* host.awaitIdle()
  const { runtime } = the(given[0])
  yield* Effect.scoped(Effect.gen(function* () {
    yield* listed(Stock, runtime.whenAvailable({ stock: Stock }, () => Effect.void, { name: "x" }))
    yield* settle
    expect((yield* host.plugin("ui").inspect).whenAvailable).toMatchObject([{ name: "x", running: false }])
    yield* host.plugin("stock").remove()
    expect(states(yield* host.snapshot)).toEqual({ ui: "active" })
  }))
}))

for (const [what, answer, reason] of [
  ["dies", () => "die", "policy-defect"], ["never answers", () => "hang", "policy-timeout"],
  ["grants another service", () => ({ serviceId: "test/Other", members: "all" }), "malformed grant"],
  ["grants a member that is not there", ({ serviceId }) => ({ serviceId, members: ["get", "nothing"] }), "malformed grant"],
  ["grants what is no list", ({ serviceId }) => untyped({ serviceId, members: "get" }), "malformed grant"],
  ["grants no names", ({ serviceId }) => untyped({ serviceId, members: [1] }), "malformed grant"],
  ["answers with nothing", () => untyped({}), "malformed grant"]
] satisfies ReadonlyArray<readonly [string, Answer, string]>) it.effect(`BEH-BR-273, 274: a policy that ${what} has refused`, () => Effect.gen(function* () {
  const { host } = yield* guardedBy(answer)
  yield* host.install(stocked())
  yield* host.awaitIdle()
  const call = yield* fork(host.use(Stock, () => Effect.void))
  yield* pass("5 seconds")
  expect(failureOf(yield* Fiber.join(call))).toEqual(refused(reason))
}))

it.effect("BEH-BR-274: a policy that fails with something else, or throws, has refused", () => Effect.gen(function* () {
  for (const resolve of [() => untyped<Effect.Effect<Grant>>(Effect.fail("oops")), () => { throw new Error("oops") }, () => Effect.interrupt]) {
    const { host } = yield* withPolicy({ resolve })
    yield* host.install(stocked())
    yield* host.awaitIdle()
    const { layer, lines } = logged()
    expect(yield* Effect.flip(Effect.provide(host.use(Stock, () => Effect.void), layer))).toEqual(refused("policy-defect"))
    expect(lines[0]).toContain("Error Bridger: the capability policy failed, so application@default does not get test/Stock")
  }
}))

it.effect("BEH-BR-274: the time to decide ends with `resolutionTimeout`, or the caller's deadline if that is earlier", () => Effect.gen(function* () {
  const { host } = yield* guardedBy(() => "hang", { timeouts: { capability: "2 seconds" } })
  yield* host.install(stocked())
  yield* host.awaitIdle()
  const own = yield* fork(host.use(Stock, () => Effect.void)), soon = yield* fork(host.use(Stock, () => Effect.void).pipe(Annotation.add(Annotation.Deadline, { at: 500 }))), past = yield* fork(host.use(Stock, () => Effect.void).pipe(Annotation.add(Annotation.Deadline, { at: 0 })))
  const over = () => [past, soon, own].map((call) => call.pollUnsafe() !== undefined)
  expect(over()).toEqual([true, false, false])
  expect(failureOf(yield* Fiber.join(past))).toEqual(refused("policy-timeout"))
  yield* pass("500 millis")
  expect(over()).toEqual([true, true, false])
  yield* pass("1500 millis")
  expect(over()).toEqual([true, true, true])
  for (const resolutionTimeout of [0, -1, Infinity]) expect(String(failureOf(yield* Effect.exit(Effect.scoped(Bridger.make({ timeouts: { capability: resolutionTimeout } })))))).toContain("BridgerOptions.timeouts.capability must be")
}))

it.effect("BEH-BR-274: a caller that is interrupted while the policy decides holds nothing", () => Effect.gen(function* () {
  let ended = false
  const { host } = yield* withPolicy({ resolve: () => Effect.onInterrupt(Effect.never, () => Effect.sync(() => { ended = true })) }), scope = yield* Scope.make()
  yield* host.install(stocked())
  yield* host.awaitIdle()
  for (const call of [host.use(Stock, () => Effect.void), Scope.provide(host.lease({ stock: Stock }), scope)]) {
    ended = false
    const fiber = yield* Effect.forkChild(call)
    yield* settle
    expect((yield* host.plugin("stock").inspect).leases).toBe(1)
    fiber.interruptUnsafe()
    yield* settle
    expect([ended, (yield* host.plugin("stock").inspect).leases]).toEqual([true, 0])
  }
}))

it.effect("BEH-BR-275: a grant of some members gives an object with these, where the others are denied or absent", () => Effect.gen(function* () {
  const { host } = yield* guardedBy(({ route }) => route === "use" ? Grant.all(Stock) : Grant.of(Stock, { methods: ["get", "site"] })), real = stock(), got: Array<StockShape> = []
  yield* host.install(stocked(real))
  yield* host.install(taker(got))
  yield* host.awaitIdle()
  const service = the(got[0]), denied = (member: string) => new CapabilityDenied({ serviceId: "test/Stock", consumer: "plugin:taker@default", member })
  expect(Object.keys(service).sort()).toEqual(["adjust", "get", "has", "site"])
  expect(Object.isFrozen(service)).toBe(true)
  expect([service.site, yield* service.get("x")]).toEqual(["north", "north:x"])
  Reflect.set(real, "site", "south")
  expect(service.site).toBe("south")
  // Nobody knows what these return, and an effect would pass for a `true`.
  expect(() => service.has("x")).toThrow(denied("has"))
  expect(() => service.adjust("x")).toThrow(denied("adjust"))
  expect(yield* host.use(Stock, (whole) => Effect.succeed(whole.has("x")))).toBe(true)
}))

it.effect("BEH-BR-275: with a contract a denied method gives what it always gives, and that dies", () => Effect.gen(function* () {
  const { host } = yield* guardedBy(() => ({ serviceId: "test/Price@1", members: [] }))
  yield* host.install(priced)
  yield* host.awaitIdle()
  const denied = (member: string) => new CapabilityDenied({ serviceId: "test/Price@1", consumer: "application@default", member })
  yield* host.use(Price.range("^1.0.0"), (price) => Effect.gen(function* () {
    expect(failureOf(yield* Effect.exit(price.of("x")))).toEqual(denied("of"))
    expect(failureOf(yield* Effect.exit(Stream.runDrain(price.watch("x"))))).toEqual(denied("watch"))
  }))
}))

it.effect("BEH-BR-275: a service that is a function, or a plain value, is granted as a whole or not at all", () => Effect.gen(function* () {
  class Twice extends Context.Service<Twice, (n: number) => number>()("test/Twice") {}
  let members: Grant["members"] = "all"
  const { host } = yield* guardedBy(({ serviceId }) => ({ serviceId, members }), { base: Bridger.base({ provides: [Twice, A], build: Layer.merge(Layer.succeed(Twice, (n: number) => n * 2), Layer.succeed(A, "a")) }) })
  const both = Effect.zip(Effect.exit(host.use(Twice, (twice) => Effect.sync(() => twice(2)))), host.use(A, Effect.succeed))
  expect(yield* both).toEqual([Exit.succeed(4), "a"])
  members = []
  const [twice, a] = yield* both
  expect([failureOf(twice), a]).toEqual([new CapabilityDenied({ serviceId: "test/Twice", consumer: "application@default", member: "" }), {}])
}))

it.effect("BEH-BR-275: a grant of all adds nothing: two consumers have the same object", () => Effect.gen(function* () {
  const { host } = yield* guardedBy(all), got: Array<StockShape> = []
  for (const plugin of [stocked(), taker(got), taker(got, "other")]) yield* host.install(plugin)
  yield* host.awaitIdle()
  expect(got[0]).toBe(got[1])
}))

it.effect("BEH-BR-275: narrowing is outside every interception, which is asked for nothing that is not granted", () => Effect.gen(function* () {
  const calls: Array<string> = []
  let wraps = 0
  const spy = MandatoryInterception.replace(Stock, (inner) => (wraps++, { ...inner, site: inner.site, total: inner.total, get: inner.get.bind(inner), adjust: (item) => { calls.push(item); return Effect.void }, has: () => true }))
  const { host } = yield* guardedBy(({ serviceId }) => ({ serviceId, members: ["has"] }), { mandatoryInterceptions: [spy] })
  yield* host.install(stocked())
  yield* host.awaitIdle()
  const exit = yield* Effect.exit(host.use(Stock, (service) => { expect(service.has("none")).toBe(true); return service.adjust("x") }))
  expect(failureOf(exit)).toBeInstanceOf(CapabilityDenied)
  expect([calls, wraps]).toEqual([[], 1])
}))

it.effect("BEH-BR-275: a grant on the host lets a plugin read it and change nothing", () => Effect.gen(function* () {
  const { host } = yield* guardedBy(({ serviceId }) => serviceId === Bridger.Host.key ? { serviceId, members: ["snapshot", "use"] } : { serviceId, members: "all" })
  const got: Array<Bridger.Host> = []
  yield* host.install(service("a", A, []))
  yield* host.install(Plugin.fromLayer({ id: "reader", requires: [Bridger.Host], provides: [] }, () => Layer.effectDiscard(Effect.map(Bridger.Host, (x) => { got.push(x) }))))
  yield* host.awaitIdle()
  const narrow = the(got[0])
  expect([states(yield* narrow.snapshot), yield* narrow.use(A, Effect.succeed)]).toEqual([{ a: "active", reader: "active" }, "a"])
  expect(failureOf(yield* Effect.exit(Effect.suspend(() => narrow.plugin("a").remove())))).toBeInstanceOf(CapabilityDenied)
}))

it.effect("BEH-BR-275: a grant names what can be done with a plugin, and nothing else can be, whoever gives the handle its id", () => Effect.gen(function* () {
  const grant = Grant.of(Bridger.Host, { methods: ["snapshot", "plugin.restart", "plugin.state", "requireActive", "audit.controls"] })
  const { host } = yield* guardedBy(({ serviceId }) => serviceId === Bridger.Host.key ? grant : { serviceId, members: "all" })
  const got: Array<Bridger.Host> = [], a = yield* host.install(service("a", A, []))
  yield* host.install(Plugin.fromLayer({ id: "medic", requires: [Bridger.Host], provides: [] }, () => Layer.effectDiscard(Effect.map(Bridger.Host, (x) => { got.push(x) }))))
  yield* host.awaitIdle()
  const narrow = the(got[0]), denied = <X, E>(call: () => Effect.Effect<X, E>) => Effect.map(Effect.exit(Effect.suspend(call)), failureOf)
  const no = (member: string) => new CapabilityDenied({ serviceId: Bridger.Host.key, member, consumer: "plugin:medic@default" })
  for (const handle of [narrow.plugin("a"), narrow.plugin(a)]) {
    expect({ id: handle.id, realm: handle.realm }).toEqual(id("a"))
    expect(yield* handle.state).toBe("active")
    yield* handle.restart()
    yield* narrow.requireActive([handle])
    expect(yield* denied(() => handle.remove())).toEqual(no("plugin.remove"))
    expect(yield* denied(() => handle.inspect)).toEqual(no("plugin.inspect"))
  }
  expect((yield* host.plugin("a").inspect).state).toBe("active")
  expect((yield* narrow.audit.controls).wired).toMatchObject({ capabilityPolicy: true })
  expect(yield* denied(() => narrow.audit.acknowledge({ context: { actor: ann, reason: "looked" } }))).toEqual(no("audit.acknowledge"))
  expect(yield* denied(() => narrow.use(A, Effect.succeed))).toEqual(no("use"))
  expect("realms" in narrow).toBe(false)
}))

it.effect("BEH-BR-275, 276: what is done with a plugin has an entry of its own in the log, and to ask for its handle has none", () => Effect.gen(function* () {
  const entries: Array<CallEntry> = [], log = Effect.provideService(CallLog, { select: ({ serviceId }) => serviceId === Bridger.Host.key && "drop", record: (entry) => Effect.sync(() => { entries.push(entry) }) })
  let members: Grant["members"] = "all"
  const { host } = yield* guardedBy(({ serviceId }) => ({ serviceId, members: serviceId === Bridger.Host.key ? members : "all" })).pipe(log), got: Array<Bridger.Host> = []
  const medic = (name: string) => Plugin.fromLayer({ id: name, requires: [Bridger.Host], provides: [] }, () => Layer.effectDiscard(Effect.map(Bridger.Host, (x) => { got.push(x) })))
  yield* host.install(service("a", A, []))
  yield* host.install(medic("one"))
  yield* host.awaitIdle()
  members = ["plugin.restart"]
  yield* host.install(medic("two"))
  yield* host.awaitIdle()
  const [one, two] = [the(got[0]), the(got[1])]
  yield* one.plugin("a").restart()
  yield* one.realms.open("tenant", { isolate: [] })
  yield* two.plugin("a").restart()
  yield* Effect.exit(Effect.suspend(() => two.plugin("a").remove()))
  yield* settle
  expect(entries.map(({ consumer, member, outcome }) => [consumer.kind === "plugin" && consumer.principal.id, member, outcome])).toEqual([["one", "plugin.restart", "success"], ["one", "realms.open", "success"], ["two", "plugin.restart", "success"], ["two", "plugin.remove", "denied"]])
}))

it.effect("BEH-BR-273, 275: a grant of a part that is not there is malformed", () => Effect.gen(function* () {
  for (const name of ["plugin.restrat", "install.remove", "audit.controls.x", "plugin."]) {
    const { host } = yield* guardedBy(({ serviceId }) => ({ serviceId, members: serviceId === Bridger.Host.key ? [name] : "all" }))
    expect(yield* Effect.flip(host.use(Bridger.Host, Effect.succeed))).toMatchObject({ _tag: "ResolutionRefused", reason: "malformed grant" })
  }
}))

// ---- BEH-BR-281
type Now = Grant["members"] | "no" | "hang"
const changing = (first: Now) => Effect.gen(function* () {
  const again = yield* Queue.unbounded<ResolveAgain>(), log = logged(), asked: Array<ResolutionRequest> = [], got: Array<StockShape> = []
  const answer: { now: Now } = { now: first }
  const { host } = yield* withPolicy({
    changes: Stream.fromQueue(again),
    resolve: (request) => Effect.suspend(() => {
      asked.push(request)
      const { now } = answer
      return now === "no" ? Effect.fail(refused("lapsed")) : now === "hang" ? Effect.never : Effect.succeed({ serviceId: request.serviceId, members: now })
    })
  }).pipe(Effect.provide(log.layer))
  yield* host.install(stocked())
  yield* host.awaitIdle()
  const change = (now: Now, what: ResolveAgain = {}) => Effect.suspend(() => { asked.length = 0; answer.now = now; return Effect.andThen(Queue.offer(again, what), settle) })
  return { host, again, answer, asked, change, got, lines: log.lines }
})
const isDenied = (service: StockShape) => { try { service.has("x"); return false } catch (error) { expect(error).toBeInstanceOf(CapabilityDenied); return true } }

it.effect("BEH-BR-281: what somebody has can be narrowed and restored, for calls that begin later", () => Effect.gen(function* () {
  const { change, got, host, lines } = yield* changing("all")
  yield* host.install(taker(got))
  yield* host.awaitIdle()
  const service = the(got[0]), events = yield* recorder(host)
  expect([isDenied(service), service.site]).toEqual([false, "north"])
  yield* change(["get"])
  expect([isDenied(service), yield* service.get("x"), service.site]).toEqual([true, "north:x", "north"])
  yield* change("all")
  expect(isDenied(service)).toBe(false)
  // One that is made and not run yet has not begun.
  const later = service.get("x")
  yield* change("no")
  expect(isDenied(service)).toBe(true)
  expect(failureOf(yield* Effect.exit(later))).toBeInstanceOf(CapabilityDenied)
  expect(states(yield* host.snapshot)).toMatchObject({ taker: "active" })
  expect(events).toMatchObject([{ type: "resolution-refused", plugin: { id: "taker" }, route: "required" }])
  expect(lines).toEqual(['Warn Bridger: plugin:taker@default does not get test/Stock: "lapsed"'])
  yield* change("all")
  expect(yield* later).toBe("north:x")
}))

it.effect("BEH-BR-281: a call in progress keeps the grant it began with", () => Effect.gen(function* () {
  const { change, got, host } = yield* changing("all"), gate = yield* Deferred.make<string>()
  yield* host.plugin("stock").replace(stocked(stock(() => Deferred.await(gate))), { configFrom: "source" })
  yield* host.install(taker(got))
  yield* host.awaitIdle()
  const call = yield* fork(the(got[0]).get("x"))
  yield* change([])
  yield* Deferred.succeed(gate, "done")
  yield* settle
  expect(call.pollUnsafe()).toEqual(Exit.succeed(Exit.succeed("north:done")))
}))

it.effect("BEH-BR-281: it asks again about what matches and is still held, and never grants what the service does not have", () => Effect.gen(function* () {
  const { asked, change, got, host } = yield* changing(["get"])
  yield* host.install(taker(got))
  yield* host.install(taker(got, "other"))
  yield* host.awaitIdle()
  yield* host.use(Stock, () => Effect.void)
  const scope = yield* Scope.make(), { stock: leased } = yield* Scope.provide(host.lease({ stock: Stock }), scope)
  const who = () => asked.map(({ consumer, route }) => `${consumer.kind === "plugin" ? consumer.principal.id : consumer.kind} ${route}`)
  yield* change(["has"])
  expect(who()).toEqual(["taker required", "other required", "application lease"])
  yield* change("all", { consumers: ["plugin:other@default"] })
  expect([who(), ...got.map(isDenied)]).toEqual([["other required"], false, false])
  expect([yield* Effect.exit(Effect.suspend(() => the(got[0]).get("x"))), yield* Effect.exit(the(got[1]).get("x"))].map(Exit.isSuccess)).toEqual([false, true])
  yield* change("all", { consumers: ["application@default"], serviceIds: ["test/Other"] })
  expect(who()).toEqual([])
  yield* change("all", { serviceIds: ["test/Stock"], consumers: ["application@default"] })
  expect([who(), isDenied(leased)]).toEqual([["application lease"], false])
  // It had no such member when it was handed over, and gets none now.
  expect(Object.keys(leased).sort()).toEqual(["adjust", "get", "has"])
  yield* Scope.close(scope, Exit.void)
  yield* host.plugin("taker").remove()
  const events = yield* recorder(host)
  yield* change(["has", "nothing"])
  expect([who(), isDenied(the(got[1])), events.map(brief)]).toEqual([["other required"], true, ["resolution-refused other"]])
}))

it.effect("BEH-BR-281: what was refused is not asked about again, nor told of once it is given back; one slow answer holds up no other", () => Effect.gen(function* () {
  const { answer, asked, change, host } = yield* changing("no"), scope = yield* Scope.make(), events = yield* recorder(host)
  yield* Effect.exit(host.use(Stock, () => Effect.void))
  yield* change("all")
  expect(asked).toEqual([])
  // Its deadline was that of the call.
  const { stock } = yield* Scope.provide(host.lease({ stock: Stock }), scope).pipe(Annotation.add(Annotation.Deadline, { at: 1000 }))
  const other = yield* Scope.provide(host.lease({ stock: Stock }), scope)
  yield* pass("2 seconds")
  yield* change([])
  yield* change("all")
  expect([isDenied(stock), isDenied(other.stock)]).toEqual([false, false])
  yield* change("hang")
  expect(asked).toHaveLength(2)
  answer.now = []
  yield* Scope.close(scope, Exit.void)
  yield* pass("5 seconds")
  expect(events.filter(({ type }) => type === "resolution-refused")).toEqual([])
}))

it.effect("BEH-BR-281: an answer that a change has overtaken is asked for again", () => Effect.gen(function* () {
  const { again, answer, asked, host } = yield* changing("hang")
  const call = yield* fork(host.use(Stock, (service) => Effect.sync(() => isDenied(service))))
  // The change comes while the old answer is on its way.
  yield* Queue.offer(again, {})
  yield* settle
  expect(asked).toHaveLength(1)
  answer.now = []
  yield* pass("5 seconds")
  // A refusal stands: nothing was handed over.
  expect(failureOf(yield* Fiber.join(call))).toEqual(refused("policy-timeout"))
}))

it.effect("BEH-BR-281: a grant that was on its way when the policy changed is not handed over", () => Effect.gen(function* () {
  const again = yield* Queue.unbounded<ResolveAgain>(), gate = yield* Deferred.make<void>()
  let asked = 0
  const { host } = yield* withPolicy({ changes: Stream.fromQueue(again), resolve: ({ serviceId }) => ++asked === 1 ? Effect.as(Deferred.await(gate), { serviceId, members: "all" }) : Effect.succeed({ serviceId, members: [] }) })
  yield* host.install(stocked())
  yield* host.awaitIdle()
  const call = yield* fork(host.use(Stock, (service) => Effect.sync(() => isDenied(service))))
  yield* Queue.offer(again, {})
  yield* settle
  yield* Deferred.succeed(gate, undefined)
  yield* settle
  expect([call.pollUnsafe(), asked]).toEqual([Exit.succeed(Exit.succeed(true)), 2])
}))

it.effect("BEH-BR-281: grants stay as they are once `changes` ends or fails, and that is logged", () => Effect.gen(function* () {
  for (const changes of [Stream.make({}), Stream.die("lost")]) {
    const log = logged(), got: Array<StockShape> = []
    const { host } = yield* withPolicy({ changes, resolve: ({ serviceId }) => Effect.succeed({ serviceId, members: ["has"] }) }).pipe(Effect.provide(log.layer))
    yield* settle
    expect(log.lines).toEqual([expect.stringContaining("Error Bridger: `changes` of the capability policy is over")])
    yield* host.install(stocked())
    yield* host.install(taker(got))
    yield* host.awaitIdle()
    expect(isDenied(the(got[0]))).toBe(false)
  }
}))

// ---- BEH-BR-282
it.effect("BEH-BR-282: a value is no service, and stays what it is", () => Effect.gen(function* () {
  class Sites extends Context.Service<Sites, ReadonlyArray<() => string>>()("test/Sites") {}
  const sites = [() => "north"], { host } = yield* closable()
  yield* host.install(Plugin.fromLayer({ id: "sites", requires: [], provides: [Sites] }, () => Layer.succeed(Sites, sites)))
  yield* host.awaitIdle()
  expect(yield* host.use(Sites, (given) => Effect.succeed(given === sites))).toBe(true)
}))

const viaNow = Effect.map(CurrentAnnotations, (bag) => Option.getOrElse(bag.get(Annotation.Via), () => []).map(({ id }) => id))
it.effect("BEH-BR-282: while a method runs, `via` names its provider, and those that it calls after it", () => Effect.gen(function* () {
  const { host } = yield* closable({ base: Bridger.base({ provides: [B], build: Layer.succeed(B, "b") }) }), seen: Array<ReadonlyArray<string>> = [], got: Array<StockShape> = []
  let whole: unknown
  const inside = (item: string) => Effect.gen(function* () { whole = Option.getOrUndefined((yield* CurrentAnnotations).get(Annotation.Via)); seen.push(yield* viaNow); return item })
  yield* host.install(stocked(stock(inside)))
  yield* host.install(taker(got))
  yield* host.awaitIdle()
  yield* the(got[0]).get("x")
  expect(whole).toEqual([{ id: "stock", realm: "default", version: "1.2.0", digest: "sha-1" }])
  expect([seen.splice(0), yield* viaNow]).toEqual([[["stock"]], []])
  class Outer extends Context.Service<Outer, { readonly ask: Effect.Effect<unknown, unknown> }>()("test/Outer") {}
  yield* host.install(Plugin.fromLayer({ id: "outer", requires: [Stock], provides: [Outer] }, () => Layer.effect(Outer, Effect.map(Stock, (inner) => ({ ask: Effect.andThen(inner.get("x"), viaNow) })))))
  yield* host.awaitIdle()
  expect(yield* host.use(Outer, ({ ask }) => ask)).toEqual(["outer"])
  expect(seen).toEqual([["outer", "stock"]])
}))

it.effect("BEH-BR-275, 276: a part of a member can be granted of a service that a plugin provides, and is recorded under its own name", () => Effect.gen(function* () {
  interface Shape { readonly orders: { readonly list: () => Effect.Effect<string>; readonly drop: Effect.Effect<string> } }
  class Shop extends Context.Service<Shop, Shape>()("test/Shop") {}
  const { host } = yield* guardedBy(() => Grant.of(Shop, { methods: ["orders.list"] }))
  yield* host.install(Plugin.define({ id: "shop", provides: { shop: Shop } }, () => Effect.succeed({ shop: { orders: { list: () => Effect.succeed("all"), drop: Effect.succeed("gone") } } })))
  expect(yield* host.use(Shop, ({ orders }) => orders.list())).toBe("all")
  expect(yield* Effect.flip(host.use(Shop, ({ orders }) => Effect.catchDefect(orders.drop, Effect.fail)))).toEqual(new CapabilityDenied({ serviceId: "test/Shop", consumer: "application@default", member: "orders.drop" }))
}))
