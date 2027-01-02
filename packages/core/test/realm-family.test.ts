// Realms that come and go with their key or their work (references/core behaviour 33).
import { expect } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber, Layer, Option, Scope, Stream } from "effect"
import { Actor, type Bridger, CurrentActor, CurrentCorrelation, FamilyMemberUnavailable, GateRefused, IdGenerator, Interception, Plugin, Realm } from "../src/index.js"
import { TestHost } from "../src/testing/TestHost.js"
import { A, ann, audit, B, because, changed, closable, containing, failureOf, fork, gate, logged, pass, rising, service, settle, untyped } from "./support.js"
import { closeAfter, it } from "./watched.js"

const context = { actor: { id: "svc", kind: "service" as const }, reason: "on demand" }
const value = <X>(x: X) => Effect.succeed(x)
const inScope = <X, E>(made: Effect.Effect<X, E, Scope.Scope>) => Effect.gen(function* () {
  const scope = yield* Scope.make(), close = Scope.close(scope, Exit.void)
  yield* closeAfter(close)
  return { made: yield* Scope.provide(made, scope), close }
})
/** Each of its members has a plugin `a`. */
const family = (host: Bridger.Host, more: Partial<Realm.FamilyOptions<string>> = {}) => Effect.map(inScope(Realm.family<string>(host, { id: "shop", realm: () => ({ isolate: [A] }), plugins: () => [{ plugin: service("a", A, []) }], context, ...more })), ({ close, made }) => ({ shop: made, close }))
/** The realms that are there, and what is in them. */
const realms = (host: Bridger.Host) => Effect.map(host.snapshot, (s) => Object.fromEntries(s.realms.filter(({ id }) => id !== "default").map(({ id }) => [id, s.plugins.filter((p) => p.realm === id).map((p) => `${p.id}:${p.state}`)])))
const members = (shop: Realm.RealmFamily<string>) => Effect.map(shop.members, (all) => all.map(({ holders, key, status }) => `${key}:${status}:${holders}`))
const whyOf = (exit: Exit.Exit<unknown, unknown>) => {
  const error = failureOf(exit)
  return error instanceof FamilyMemberUnavailable ? error.why : expect.fail(`it is ${String(error)}`)
}
const outcomes = (shop: Realm.RealmFamily<string>) => Effect.gen(function* () {
  const seen: Array<string> = []
  yield* fork(Stream.runForEach(shop.events, ({ family, key, outcome, type }) => Effect.sync(() => { seen.push(`${type} ${family}/${key} ${outcome}`) })))
  return seen
})
/** Uses the service of that key until `done`. */
const held = (shop: Realm.RealmFamily<string>, key: string, done: Deferred.Deferred<void>) => fork(shop.use(key, { A }, () => Deferred.await(done)))
/** A plugin whose build waits for `until`, then gives `a` or fails. */
const slow = (until: Effect.Effect<void, string>, more: Partial<Plugin.Any> = {}): Plugin.Any => ({ ...Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.as(until, "a"))), ...more })

// ---- families
it.effect("BEH-BR-329, 330, 331, 338: the first use of a key makes its realm, once for all that come at the same time, and in the context of the family", () => Effect.gen(function* () {
  const { records, wired } = audit(), { host } = yield* closable().pipe(wired), { shop } = yield* family(host)
  expect(yield* realms(host)).toEqual({})
  const use = (key: string) => shop.use(key, { A }, value)
  expect(yield* Effect.provideService(Effect.all([use("x"), use("x"), use("y")], { concurrency: "unbounded" }), CurrentActor, ann)).toEqual([{ A: "a" }, { A: "a" }, { A: "a" }])
  expect(yield* realms(host)).toEqual({ "shop/x": ["a:active"], "shop/y": ["a:active"] })
  expect(records.filter((r) => r.phase === "requested" && r.operation !== "reconcile").map((r) => `${r.operation} ${r.target?.realm} ${r.actor.id} ${r.reason}`).sort())
    .toEqual(["defineRealm shop/x svc on demand", "defineRealm shop/y svc on demand", "install shop/x svc on demand", "install shop/y svc on demand"])
  expect(yield* shop.members).toEqual([{ key: "x", realm: "shop/x", status: "ready", holders: 0 }, { key: "y", realm: "shop/y", status: "ready", holders: 0 }])
  expect((yield* host.snapshot).plugins.map((p) => p.scope)).toEqual(["family:shop/x", "family:shop/y"])
}))

it.effect("BEH-BR-329: what `context` leaves out is that of who makes the family", () => Effect.gen(function* () {
  const { records, wired } = audit(), { host } = yield* closable().pipe(wired), { shop } = yield* family(host, { context: {} }).pipe(Effect.provideService(CurrentActor, ann), CurrentCorrelation.with("boot"))
  yield* shop.use("x", { A }, value).pipe(Effect.provideService(CurrentActor, { id: "visitor", kind: "user" }), CurrentCorrelation.with("visit"))
  expect(new Set(records.filter((r) => r.phase === "requested").map((r) => `${r.actor.id} ${r.correlationId}`))).toEqual(new Set(["u-1 boot"]))
}))

it.effect("BEH-BR-330: a key that is no name of a realm is refused before anything is asked of the host", () => Effect.gen(function* () {
  const { asked, guarded } = gate(), { host } = yield* closable().pipe(guarded), { close, shop } = yield* family(host)
  for (const key of ["", " ", " x", "x/y", "bridger:x"]) expect(yield* Effect.flip(shop.use(key, { A }, value))).toMatchObject({ _tag: "FamilyMemberUnavailable", family: "shop", key, why: { reason: "invalid-key" }, message: containing(`shop/${key} is not available (invalid-key): the key is empty`) })
  expect([asked, yield* shop.members]).toEqual([[], []])
  yield* close
  expect(yield* Effect.flip(shop.use("x", { A }, value))).toMatchObject({ why: { reason: "closed" }, message: "shop/x is not available (closed): the family is closed" })
}))

it.effect("BEH-BR-329: a family without a name, or with a limit that is none, or an option that there is not, is a defect", () => Effect.gen(function* () {
  const { host } = yield* closable()
  const problem = (more: object) => Effect.map(Effect.exit(family(host, more)), (exit) => String(failureOf(exit)))
  expect(yield* problem({ id: "" })).toBe("Error: Realm.family: the id is empty, not a string, or has surrounding whitespace")
  for (const option of ["idleAfter", "drain", "activationTimeout"]) expect(yield* problem({ [option]: 0 })).toContain(`${option} must be a positive finite duration`)
  expect(yield* problem({ idleEvict: "never" })).toContain('the option "idleEvict" is none of')
}))

it.effect("BEH-BR-330: options that are others than those of the realm are refused while it is there; the same ones, made anew, are not", () => Effect.gen(function* () {
  const mark = Interception.make(A, () => ({}))
  let options: Realm.MemberOptions = { isolate: [A], interceptions: [mark] }
  const { host } = yield* closable(), { shop } = yield* family(host, { realm: () => options }), use = Effect.exit(shop.use("x", { A }, value))
  yield* use
  options = { isolate: [A], interceptions: [mark] }
  expect(yield* use).toEqual(Exit.succeed({ A: "a" }))
  options = { isolate: [A, B], interceptions: [] }
  expect(whyOf(yield* use)).toMatchObject({ reason: "options-changed", error: { _tag: "RealmMismatch", id: "shop/x", differs: ["isolate", "interceptions"] } })
  yield* shop.evict("x")
  expect(yield* use).toEqual(Exit.succeed({ A: "a" }))
}))

it.effect("BEH-BR-330, 331, 334: a member that is rejected stays so for each call, until a reset", () => Effect.gen(function* () {
  let provides: Plugin.Any = service("a", B, [])
  const { host } = yield* closable(), { shop } = yield* family(host, { plugins: () => [{ plugin: provides }], idleAfter: "1 minute" }), use = Effect.exit(shop.use("x", { A }, value))
  // It does not isolate what the plugin provides.
  expect(whyOf(yield* use)).toMatchObject({ reason: "rejected", error: { _tag: "ListNotApplied", report: { rejected: [{ id: "a", reason: { _tag: "InvalidDefinition" } }] } } })
  provides = service("a", A, [])
  yield* pass("5 minutes")
  expect(whyOf(yield* use)).toMatchObject({ reason: "rejected" })
  expect([yield* members(shop), yield* realms(host)]).toEqual([["x:failed:0"], { "shop/x": [] }])
  yield* shop.reset("x", because("c", "fixed"))
  expect([yield* members(shop), yield* realms(host)]).toEqual([[], {}])
  expect(yield* use).toEqual(Exit.succeed({ A: "a" }))
}))

it.effect("BEH-BR-331: a realm that is refused is a rejected member without one, and a reset needs no call of the host", () => Effect.gen(function* () {
  let isOpen = false
  const { asked, guarded } = gate((r) => r.operation === "defineRealm" && !isOpen ? Effect.fail(new GateRefused({ reason: "not today" })) : Effect.void), { host } = yield* closable().pipe(guarded), { shop } = yield* family(host)
  expect(whyOf(yield* Effect.exit(shop.use("x", { A }, value)))).toMatchObject({ reason: "rejected", error: { _tag: "OperationRejected" } })
  isOpen = true
  yield* shop.reset("x", because("c", "fixed"))
  expect(asked).toHaveLength(1)
  expect(yield* shop.use("x", { A }, value)).toEqual({ A: "a" })
}))

it.effect("BEH-BR-331: what the application's own functions die with is for the call that asked, and the next one asks again", () => Effect.gen(function* () {
  let isBroken = true
  const { host } = yield* closable(), { shop } = yield* family(host, { plugins: () => { if (isBroken) throw new Error("no list"); return [{ plugin: service("a", A, []) }] } })
  expect(String(failureOf(yield* Effect.exit(shop.use("x", { A }, value))))).toBe("Error: no list")
  isBroken = false
  expect(yield* shop.use("x", { A }, value)).toEqual({ A: "a" })
}))

it.effect("BEH-BR-331: options that the host dies of end each call that waits, and nobody is left waiting", () => Effect.gen(function* () {
  const { host } = yield* closable(), { shop } = yield* family(host, { realm: () => untyped<Realm.MemberOptions>({ isolate: [A], isolated: true }) }), use = Effect.exit(shop.use("x", { A }, value))
  for (const exit of yield* Effect.all([use, use], { concurrency: 2 })) expect(String(failureOf(exit))).toContain('the option "isolated" is none of')
  yield* shop.evict("x")
  expect(yield* shop.members).toEqual([])
}))

it.effect("BEH-BR-331: a call waits as long as it may until the plugins run; the next one waits again, and makes nothing anew", () => Effect.gen(function* () {
  const built = yield* Deferred.make<void>(), { asked, guarded } = gate(), { host } = yield* closable().pipe(guarded), { shop } = yield* family(host, { plugins: () => [{ plugin: slow(Deferred.await(built)) }], activationTimeout: "5 seconds" })
  const first = yield* fork(shop.use("x", { A }, value))
  expect(yield* members(shop)).toEqual(["x:creating:1"])
  yield* pass("5 seconds")
  expect(whyOf(yield* Fiber.join(first))).toMatchObject({ reason: "not-ready", error: { _tag: "NotActive", plugins: [{ id: "a", realm: "shop/x", state: "starting" }], waited: "timeout" } })
  expect(yield* members(shop)).toEqual(["x:creating:0"])
  const calls = asked.length, second = yield* fork(shop.use("x", { A }, value))
  yield* Deferred.succeed(built, undefined)
  expect(yield* Fiber.join(second)).toEqual(Exit.succeed({ A: "a" }))
  expect(asked).toHaveLength(calls)
}))

it.effect("BEH-BR-331: one that waits for a service which nobody is about to bring says so at once, and is ready once that is there", () => Effect.gen(function* () {
  const { host } = yield* closable(), { shop } = yield* family(host, { plugins: () => [{ plugin: service("a", A, [B]) }] }), use = Effect.exit(shop.use("x", { A }, value))
  expect(whyOf(yield* use)).toMatchObject({ reason: "not-ready", error: { plugins: [{ id: "a", state: "waiting" }], waited: "settled" } })
  yield* host.install(service("b", B, []))
  expect(yield* use).toEqual(Exit.succeed({ A: "a" }))
}))

it.effect("BEH-BR-331: a plugin that sleeps, or that somebody has turned off, does not keep a member from being ready", () => Effect.gen(function* () {
  const { host } = yield* closable(), { shop } = yield* family(host, { realm: () => ({ isolate: [A, B] }), plugins: () => [{ plugin: service("a", A, []) }, { plugin: service("b", B, []), disabled: true }] })
  expect(yield* shop.use("x", { A }, value)).toEqual({ A: "a" })
  expect([yield* members(shop), yield* realms(host)]).toEqual([["x:ready:0"], { "shop/x": ["a:active", "b:disabled"] }])
  yield* host.plugin({ id: "a", realm: "shop/x" }).disable()
  expect(failureOf(yield* Effect.exit(shop.use("x", { A }, value)))).toMatchObject({ _tag: "ServiceUnavailable" })
}))

it.effect("BEH-BR-331, 334: a plugin that fails makes its member fail, which idleness does not take away; once somebody has brought it back the member is ready", () => Effect.gen(function* () {
  let isBroken = true, builds = 0
  const { host } = yield* closable(), { shop } = yield* family(host, { idleAfter: "1 minute", plugins: () => [{ plugin: slow(Effect.suspend(() => { builds++; return isBroken ? Effect.fail("broken") : Effect.void })) }] }), use = Effect.exit(shop.use("x", { A }, value))
  expect(whyOf(yield* use)).toMatchObject({ reason: "failed", error: { _tag: "NotActive", plugins: [{ id: "a", state: "failed" }] } })
  yield* pass("10 minutes")
  expect(whyOf(yield* use)).toMatchObject({ reason: "failed" })
  expect([yield* members(shop), builds]).toEqual([["x:failed:0"], 1])
  isBroken = false
  yield* host.plugin({ id: "a", realm: "shop/x" }).retry()
  expect([yield* use, yield* members(shop)]).toEqual([Exit.succeed({ A: "a" }), ["x:ready:0"]])
  yield* pass("1 minute")
  expect(yield* realms(host)).toEqual({})
}))

it.effect("BEH-BR-331: a plugin that the refusal list keeps off makes its member one that was rejected", () => Effect.gen(function* () {
  let isBad = false
  const { layer } = yield* TestHost.scriptedRefusalList(() => isBad ? Option.some("revoked") : Option.none()), { host } = yield* closable().pipe(Effect.provideContext(yield* Layer.build(layer)))
  const { shop } = yield* family(host, { plugins: () => [{ plugin: slow(Effect.void, { meta: { version: "1.0.0", digest: "sha-1" }, requires: [B] }) }] })
  yield* host.install(service("b", B, []))
  yield* shop.use("x", { A }, value)
  isBad = true
  yield* host.plugin("b").restart()
  yield* settle
  expect(yield* members(shop)).toEqual(["x:failed:0"])
  expect(whyOf(yield* Effect.exit(shop.use("x", { A }, value)))).toMatchObject({ reason: "rejected", error: { _tag: "NotActive" } })
}))

it.effect("BEH-BR-332, 333: of two keys one idles out while the other is in use, and comes back with its next use", () => Effect.gen(function* () {
  const log: Array<string> = [], done = yield* Deferred.make<void>(), { host } = yield* closable(), { shop } = yield* family(host, { idleAfter: "1 minute", plugins: (key) => [{ plugin: service("a", A, [], log, Effect.sync(() => { log.push(key) })) }] }), seen = yield* outcomes(shop)
  const long = yield* held(shop, "x", done)
  yield* shop.use("y", { A }, value)
  yield* pass("59 seconds")
  // A use begins the time anew.
  yield* shop.use("y", { A }, value)
  yield* pass("59 seconds")
  expect(yield* members(shop)).toEqual(["x:ready:1", "y:ready:0"])
  yield* pass("1 second")
  expect([yield* members(shop), yield* realms(host), seen]).toEqual([["x:ready:1"], { "shop/x": ["a:active"] }, ["family-eviction shop/y completed"]])
  expect(yield* shop.use("y", { A }, value)).toEqual({ A: "a" })
  yield* Deferred.succeed(done, undefined)
  expect(yield* Fiber.join(long)).toEqual(Exit.void)
  yield* pass("1 minute")
  expect([yield* members(shop), yield* realms(host), seen]).toEqual([[], {}, ["family-eviction shop/y completed", "family-eviction shop/y completed", "family-eviction shop/x completed"]])
}))

it.effect("BEH-BR-333: a lease that the family does not know of is never taken back: the plugin runs on, and the eviction is tried again", () => Effect.gen(function* () {
  const { lines, layer } = logged(), done = yield* Deferred.make<void>(), { host } = yield* closable().pipe(Effect.provide(layer)), { shop } = yield* family(host, { idleAfter: "1 minute", drain: "5 seconds" }).pipe(Effect.provide(layer)), seen = yield* outcomes(shop)
  yield* shop.use("x", { A }, value)
  const other = yield* fork((yield* host.realms.get("shop/x")).use(A, () => Deferred.await(done)))
  yield* pass("1 minute")
  expect(yield* members(shop)).toEqual(["x:evicting:0"])
  yield* pass("5 seconds")
  expect([seen, yield* realms(host), yield* members(shop)]).toEqual([["family-eviction shop/x incomplete"], { "shop/x": ["a:active"] }, ["x:evicting:0"]])
  expect(lines.at(-1)).toContain("Warn Bridger: eviction of shop/x: incomplete")
  expect(yield* shop.use("x", { A }, value)).toEqual({ A: "a" })
  expect(yield* members(shop)).toEqual(["x:ready:0"])
  yield* pass("65 seconds")
  yield* Deferred.succeed(done, undefined)
  expect(yield* Fiber.join(other)).toEqual(Exit.void)
  yield* pass("1 minute")
  expect([seen.at(-1), yield* realms(host)]).toEqual(["family-eviction shop/x completed", {}])
}))

it.effect("BEH-BR-332: a use that comes while its member is taken out waits for that, and then makes it again", () => Effect.gen(function* () {
  const closing = yield* Deferred.make<void>(), { host } = yield* closable(), { shop } = yield* family(host, { plugins: () => [{ plugin: service("a", A, [], [], Deferred.await(closing)) }] })
  yield* shop.use("x", { A }, value)
  const evicted = yield* fork(shop.evict("x")), again = yield* fork(shop.evict("x")), use = yield* fork(shop.use("x", { A }, value))
  expect(yield* members(shop)).toEqual(["x:evicting:1"])
  yield* Deferred.succeed(closing, undefined)
  expect(yield* Fiber.join(use)).toEqual(Exit.succeed({ A: "a" }))
  expect(yield* Fiber.join(evicted)).toEqual(Exit.void)
  yield* Fiber.join(again)
}))

it.effect("BEH-BR-333: a plugin that somebody else has installed keeps its realm, but not the member", () => Effect.gen(function* () {
  const { host } = yield* closable(), { shop } = yield* family(host, { realm: () => ({ isolate: [A, B] }) }), seen = yield* outcomes(shop)
  yield* shop.use("x", { A }, value)
  yield* (yield* host.realms.get("shop/x")).install(service("b", B, []))
  const error = yield* Effect.flip(shop.evict("x"))
  expect(error).toMatchObject({ _tag: "FamilyEvictionError", family: "shop", key: "x", error: { _tag: "RealmInUse", plugins: [{ id: "b" }] }, message: containing("shop/x is not taken out: realm shop/x is still in use") })
  expect([seen, yield* members(shop), yield* realms(host)]).toEqual([["family-eviction shop/x realm-kept"], [], { "shop/x": ["b:active"] }])
  expect(yield* shop.use("x", { A, B }, value)).toEqual({ A: "a", B: "b" })
}))

it.effect("BEH-BR-333: a cleanup that fails keeps neither the member nor its realm", () => Effect.gen(function* () {
  const { host } = yield* closable(), { shop } = yield* family(host, { plugins: () => [{ plugin: service("a", A, [], [], Effect.die("leak")) }] })
  yield* shop.use("x", { A }, value)
  yield* shop.evict("x")
  expect(yield* realms(host)).toEqual({})
  expect(yield* shop.use("x", { A }, value)).toEqual({ A: "a" })
}))

it.effect("BEH-BR-333, 334: an eviction is for whoever asks, and a gate can refuse it; the member stays as it was", () => Effect.gen(function* () {
  let refuses = true
  const { asked, guarded } = gate((r) => r.operation === "remove" && refuses ? Effect.fail(new GateRefused({ reason: "keep" })) : Effect.void), { host } = yield* closable().pipe(guarded), { shop } = yield* family(host), seen = yield* outcomes(shop)
  yield* shop.use("x", { A }, value)
  expect(yield* Effect.flip(shop.evict("x", because("c", "tidy")))).toMatchObject({ error: { _tag: "ListNotApplied", report: { rejected: [{ id: "a", reason: { _tag: "OperationRejected" } }] } } })
  expect(asked.at(-1)).toMatchObject({ operation: "remove", actor: { id: "u-1" }, reason: "tidy" })
  expect([seen, yield* realms(host)]).toEqual([["family-eviction shop/x refused"], { "shop/x": ["a:active"] }])
  expect(yield* shop.use("x", { A }, value)).toEqual({ A: "a" })
  refuses = false
  yield* shop.evict("x")
  expect(asked.at(-1)?.actor.id).toBe("svc")
  expect(yield* realms(host)).toEqual({})
  yield* shop.evict("x")
  yield* shop.evict("never")
}))

it.effect("BEH-BR-334: a failed member whose reset is refused is still failed, and is not tried again by a use", () => Effect.gen(function* () {
  let installs = 0
  const { guarded } = gate((r) => r.operation === "retireRealm" || (r.operation === "install" && ++installs === 1) ? Effect.fail(new GateRefused({ reason: "no" })) : Effect.void), { host } = yield* closable().pipe(guarded), { shop } = yield* family(host)
  yield* Effect.exit(shop.use("x", { A }, value))
  expect(yield* Effect.flip(shop.reset("x", because("c", "again")))).toMatchObject({ error: { _tag: "OperationRejected" } })
  expect(whyOf(yield* Effect.exit(shop.use("x", { A }, value)))).toMatchObject({ reason: "rejected", error: { _tag: "ListNotApplied" } })
  expect(installs).toBe(1)
}))

it.effect("BEH-BR-332: a call that waits for its plugins while the member is taken out gets the next ones", () => Effect.gen(function* () {
  const built = yield* Deferred.make<void>(), { host } = yield* closable(), { shop } = yield* family(host, { plugins: () => [{ plugin: service("a", A, [B]) }] })
  yield* fork(host.install(rising("b", B, Deferred.await(built))))
  const use = yield* fork(shop.use("x", { A }, value))
  expect(yield* members(shop)).toEqual(["x:creating:1"])
  yield* shop.evict("x")
  yield* Deferred.succeed(built, undefined)
  expect(yield* Fiber.join(use)).toEqual(Exit.succeed({ A: "a" }))
}))

it.effect("BEH-BR-332: who uses a member cannot have it taken out, as that would wait for the caller", () => Effect.gen(function* () {
  const { host } = yield* closable({ timeouts: { drain: "forever" } }), { shop } = yield* family(host)
  const error = yield* shop.use("x", { A }, () => Effect.flip(shop.evict("x")))
  expect(error).toMatchObject({ _tag: "FamilyEvictionError", error: { _tag: "ListNotApplied", report: { rejected: [{ reason: { _tag: "WouldDeadlock" } }] } } })
  expect(yield* shop.use("x", { A }, value)).toEqual({ A: "a" })
}))

it.effect("BEH-BR-332: nor does it wait for an eviction that waits for it", () => Effect.gen(function* () {
  const { host } = yield* closable({ timeouts: { drain: "forever" } }), { shop } = yield* family(host), begun = yield* Deferred.make<void>()
  const user = yield* fork(shop.use("x", { A }, () => Effect.gen(function* () {
    yield* Deferred.await(begun)
    return [yield* Effect.exit(shop.use("x", { A }, value)), yield* Effect.exit(shop.evict("x"))] as const
  })))
  const evicted = yield* fork(shop.evict("x"))
  yield* Deferred.succeed(begun, undefined)
  const [use, evict] = yield* Effect.flatten(Fiber.join(user))
  expect([failureOf(use), failureOf(evict)]).toMatchObject([{ _tag: "ServiceUnavailable", provider: { state: "stopping" } }, { _tag: "FamilyEvictionError", error: { _tag: "WouldDeadlock" } }])
  expect(yield* Fiber.join(evicted)).toEqual(Exit.void)
  expect(yield* realms(host)).toEqual({})
}))

it.effect("BEH-BR-331: a realm that somebody else has retired is made anew", () => Effect.gen(function* () {
  const { host } = yield* closable(), { shop } = yield* family(host, { idleAfter: "1 minute" })
  yield* shop.use("x", { A }, value)
  yield* (yield* host.realms.get("shop/x")).retire()
  expect(yield* members(shop)).toEqual(["x:creating:0"])
  expect(yield* shop.use("x", { A }, value)).toEqual({ A: "a" })
  yield* (yield* host.realms.get("shop/x")).retire()
  yield* pass("1 minute")
  expect(yield* members(shop)).toEqual([])
}))

it.effect("BEH-BR-331, 333: an eviction that comes while the member is being made waits for that", () => Effect.gen(function* () {
  const approved = yield* Deferred.make<void>(), { guarded } = gate((r) => r.operation === "install" ? Deferred.await(approved) : Effect.void), { host } = yield* closable().pipe(guarded), { shop } = yield* family(host)
  const use = yield* fork(shop.use("x", { A }, value)), evicted = yield* fork(shop.evict("x"))
  expect(yield* members(shop)).toEqual(["x:creating:1"])
  yield* Deferred.succeed(approved, undefined)
  expect(yield* Fiber.join(evicted)).toEqual(Exit.void)
  // Whichever came first, the call gets what it asked for.
  expect(yield* Fiber.join(use)).toEqual(Exit.succeed({ A: "a" }))
}))

it.effect("BEH-BR-330: a realm of that name with other options, which somebody else has defined, is not taken over", () => Effect.gen(function* () {
  const { host } = yield* closable(), { shop } = yield* family(host), theirs = yield* host.realms.open("shop/x", { isolate: [B] })
  expect(whyOf(yield* Effect.exit(shop.use("x", { A }, value)))).toMatchObject({ reason: "options-changed", error: { _tag: "RealmMismatch", differs: ["isolate"] } })
  yield* theirs.retire()
  yield* shop.evict("x")
  expect(yield* shop.use("x", { A }, value)).toEqual({ A: "a" })
}))

it.effect("BEH-BR-331: a realm that somebody retires while it is being filled is made once more", () => Effect.gen(function* () {
  let times = 0
  const { host } = yield* closable(), open: typeof host.realms.open = (...given) => Effect.tap(host.realms.open(...given), (realm) => ++times === 1 ? Effect.orDie(realm.retire()) : Effect.void)
  const { shop } = yield* family(changed(host, { realms: changed(host.realms, { open }) }))
  expect(yield* shop.use("x", { A }, value)).toEqual({ A: "a" })
  expect(times).toBe(2)
}))

it.effect("BEH-BR-331: a build that uses its own member is told that it would wait for itself", () => Effect.gen(function* () {
  let shop: Realm.RealmFamily<string> | undefined, inside: Exit.Exit<unknown, unknown> = Exit.void
  const own = Effect.flatMap(Effect.suspend(() => Effect.exit(shop?.use("x", { A }, value) ?? Effect.void)), (exit) => Effect.sync(() => { inside = exit }))
  const { host } = yield* closable()
  shop = (yield* family(host, { plugins: () => [{ plugin: slow(own) }] })).shop
  expect(yield* shop.use("x", { A }, value)).toEqual({ A: "a" })
  expect(whyOf(inside)).toMatchObject({ reason: "not-ready", error: { _tag: "WouldDeadlock", id: "a", realm: "shop/x" } })
}))

it.effect("BEH-BR-331: a plugin that somebody turns off while a call waits for it is waited for no more", () => Effect.gen(function* () {
  const { host } = yield* closable(), { shop } = yield* family(host, { realm: () => ({ isolate: [A, B] }), plugins: () => [{ plugin: service("b", B, []) }, { plugin: slow(Effect.never) }] })
  const use = yield* fork(shop.use("x", { B }, value))
  yield* fork(host.plugin({ id: "a", realm: "shop/x" }).disable({ drain: "1 second", onDrainTimeout: "revoke" }))
  yield* pass("1 second")
  expect(yield* Fiber.join(use)).toEqual(Exit.succeed({ B: "b" }))
}))

it.effect("BEH-BR-331: a call that is interrupted leaves what it has begun to the next one", () => Effect.gen(function* () {
  const built = yield* Deferred.make<void>(), { host } = yield* closable(), { shop } = yield* family(host, { plugins: () => [{ plugin: slow(Deferred.await(built)) }] })
  const first = yield* fork(shop.use("x", { A }, value))
  yield* Fiber.interrupt(first)
  expect(yield* members(shop)).toEqual(["x:creating:0"])
  yield* Deferred.succeed(built, undefined)
  expect(yield* shop.use("x", { A }, value)).toEqual({ A: "a" })
}))

it.effect("BEH-BR-329: when the scope closes every member is taken out, and who still uses one is interrupted when the time is up", () => Effect.gen(function* () {
  const never = yield* Deferred.make<void>(), { host } = yield* closable(), { close, shop } = yield* family(host, { drain: "5 seconds", idleAfter: "1 hour" }), seen = yield* outcomes(shop)
  const user = yield* held(shop, "x", never)
  yield* shop.use("y", { A }, value)
  const closing = yield* fork(close)
  expect([yield* realms(host), yield* Effect.flip(shop.use("z", { A }, value))]).toMatchObject([{ "shop/x": ["a:stopping"] }, { why: { reason: "closed" } }])
  yield* pass("5 seconds")
  yield* Fiber.join(closing)
  expect(failureOf(yield* Fiber.join(user))).toMatchObject({ _tag: "LeaseRevoked" })
  expect([yield* realms(host), yield* shop.members, seen.sort()]).toEqual([{}, [], ["family-eviction shop/x completed", "family-eviction shop/y completed"]])
}))

it.effect("BEH-BR-329: the close waits for a member that is just being made, and takes that out as well; its caller is told", () => Effect.gen(function* () {
  const approved = yield* Deferred.make<void>(), { guarded } = gate((r) => r.operation === "install" ? Deferred.await(approved) : Effect.void), { host } = yield* closable().pipe(guarded), { close, shop } = yield* family(host)
  const use = yield* fork(shop.use("x", { A }, value)), closing = yield* fork(close)
  yield* Deferred.succeed(approved, undefined)
  yield* Fiber.join(closing)
  expect(whyOf(yield* Fiber.join(use))).toEqual({ reason: "closed" })
  expect(yield* realms(host)).toEqual({})
}))

it.effect("BEH-BR-329: what the close may not take out stays, and the log says so; the others go", () => Effect.gen(function* () {
  const { lines, layer } = logged(), { guarded } = gate((r) => r.operation === "remove" && r.target?.realm === "shop/x" ? Effect.fail(new GateRefused({ reason: "keep" })) : Effect.void), { host } = yield* closable().pipe(guarded, Effect.provide(layer)), { close, shop } = yield* family(host).pipe(Effect.provide(layer))
  yield* shop.use("x", { A }, value)
  yield* shop.use("y", { A }, value)
  yield* Effect.provide(close, layer)
  expect([yield* realms(host), lines.filter((l) => l.startsWith("Error"))]).toEqual([{ "shop/x": ["a:active"] }, [containing("Error Bridger: realm shop/x is not taken out: ")]])
}))

it.effect("BEH-BR-329: a family of a plugin makes its realms on behalf of that, also when it is somebody else's call, and they go with it", () => Effect.gen(function* () {
  const { records, wired } = audit(), { host } = yield* closable().pipe(wired)
  let shop: Realm.RealmFamily<string> | undefined
  yield* host.install(Plugin.fromLayer({ id: "owner", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.map(Realm.family<string>(host, { id: "shop", realm: () => ({ isolate: [A] }), plugins: () => [{ plugin: service("a", A, []) }], context }), (made) => { shop = made }))))
  expect(yield* shop?.use("x", { A }, value) ?? Effect.void).toEqual({ A: "a" })
  expect(records.find((r) => r.phase === "requested" && r.operation === "defineRealm")?.onBehalfOf).toMatchObject({ id: "owner" })
  yield* host.plugin("owner").remove()
  expect(yield* realms(host)).toEqual({})
}))

it.effect("BEH-BR-331: of a host that has closed a call is told just that", () => Effect.gen(function* () {
  const { close, host } = yield* closable(), { shop } = yield* family(host)
  yield* shop.use("x", { A }, value)
  yield* close
  for (const key of ["x", "y", "y"]) expect(failureOf(yield* Effect.exit(shop.use(key, { A }, value)))).toMatchObject({ _tag: "HostClosed" })
}))

// ---- one for a piece of work
const work = (host: Bridger.Host, more: Partial<Realm.EphemeralOptions> = {}) => Realm.ephemeral(host, { segment: "task-7", realm: { isolate: [A] }, plugins: [{ plugin: service("a", A, []) }], context: { actor: ann, correlationId: "r-1" }, ...more })

it.effect("BEH-BR-336, 337: an ephemeral realm is there with its plugins as long as its scope, and its work has an actor of its own", () => Effect.gen(function* () {
  const { records, wired } = audit(), { host } = yield* closable().pipe(wired)
  const kept = yield* Effect.scoped(Effect.gen(function* () {
    const { context, realm } = yield* work(host)
    expect([realm.id, context]).toEqual(["ephemeral/task-7", { actor: Actor.narrow(ann, "task-7"), correlationId: "r-1" }])
    expect(yield* realm.useAll({ A }, value)).toEqual({ A: "a" })
    expect((yield* host.snapshot).plugins[0]?.scope).toBe("ephemeral:task-7")
    return realm
  }))
  expect(yield* realms(host)).toEqual({})
  expect(failureOf(yield* Effect.exit(kept.use(A, value)))).toMatchObject({ _tag: "UnknownRealm" })
  expect(records.filter((r) => r.phase === "requested").map((r) => `${r.operation} ${r.actor.id} ${r.correlationId}`)).toEqual(["defineRealm u-1 r-1", "reconcile u-1 r-1", "install u-1 r-1", "reconcile u-1 r-1", "remove u-1 r-1", "retireRealm u-1 r-1"])
}))

it.effect("BEH-BR-336: a segment or an actor that cannot be narrowed is refused before anything is asked of the host", () => Effect.gen(function* () {
  const { asked, guarded } = gate(), { host } = yield* closable().pipe(guarded), flip = (more: Partial<Realm.EphemeralOptions>) => Effect.flip(Effect.scoped(work(host, more)))
  for (const segment of ["", "a/b"]) expect(yield* flip({ segment })).toMatchObject({ _tag: "InvalidRealm", id: `ephemeral/${segment}`, reason: 'the segment is empty or contains "/"' })
  expect(yield* Effect.provideService(flip(untyped({ segment: undefined })), IdGenerator, { next: Effect.succeed("x/y") })).toMatchObject({ _tag: "InvalidRealm", id: "ephemeral/x/y" })
  for (const context of [{}, { actor: Actor.system }]) expect(yield* flip({ context })).toMatchObject({ _tag: "InvalidRealm", reason: containing("is no actor of the application") })
  expect(asked).toEqual([])
}))

it.effect("BEH-BR-336: without a segment each has one of its own, and one that is there is not taken over", () => Effect.gen(function* () {
  const { host } = yield* closable(), { segment: _, ...rest } = { segment: "", realm: { isolate: [A] }, plugins: [], context: { actor: ann } }
  yield* Effect.scoped(Effect.gen(function* () {
    const one = yield* Realm.ephemeral(host, rest), two = yield* Realm.ephemeral(host, rest)
    expect(one.realm.id).not.toBe(two.realm.id)
    expect(one.context.correlationId).toBeUndefined()
    yield* work(host)
    expect(yield* Effect.flip(Effect.scoped(work(host)))).toMatchObject({ _tag: "InvalidRealm", reason: "a realm of this name is there already" })
    expect(Object.keys(yield* realms(host))).toHaveLength(3)
  }))
  expect(yield* realms(host)).toEqual({})
}))

it.effect("BEH-BR-336: when its plugins do not get in, or do not run, all is taken out again and the call says why", () => Effect.gen(function* () {
  const { host } = yield* closable()
  for (const [plugin, reason] of [[service("b", B, []), "rejected"], [slow(Effect.fail("broken")), "failed"], [slow(Effect.never), "not-ready"]] as const) {
    const call = yield* fork(Effect.scoped(work(host, { plugins: [{ plugin }], activationTimeout: "5 seconds", drain: "1 second" })))
    yield* pass("5 seconds")
    yield* pass("1 second")
    expect(failureOf(yield* Fiber.join(call))).toMatchObject({ _tag: "FamilyMemberUnavailable", family: "ephemeral", key: "task-7", why: { reason } })
    expect(yield* realms(host)).toEqual({})
  }
}))

it.effect("BEH-BR-336: its end interrupts who still uses it when the time is up, and a gate that refuses it leaves it there", () => Effect.gen(function* () {
  let refuses = false
  const { lines, layer } = logged(), { guarded } = gate((r) => r.operation === "retireRealm" && refuses ? Effect.fail(new GateRefused({ reason: "keep" })) : Effect.void), { host } = yield* closable().pipe(guarded), { close, made } = yield* inScope(work(host, { drain: "5 seconds" }))
  const user = yield* fork(made.realm.use(A, () => Effect.never)), closing = yield* fork(close)
  yield* pass("5 seconds")
  yield* Fiber.join(closing)
  expect(failureOf(yield* Fiber.join(user))).toMatchObject({ _tag: "LeaseRevoked" })
  expect(yield* realms(host)).toEqual({})
  refuses = true
  yield* Effect.scoped(work(host)).pipe(Effect.provide(layer))
  expect([yield* realms(host), lines.filter((l) => l.startsWith("Error"))]).toEqual([{ "ephemeral/task-7": [] }, [containing("Error Bridger: realm ephemeral/task-7 is not taken out: ")]])
}))

it.effect("BEH-BR-336: of a host that closes first nothing is left to say", () => Effect.gen(function* () {
  const { lines, layer } = logged(), { close: closeHost, host } = yield* closable(), { close } = yield* inScope(work(host)).pipe(Effect.provide(layer))
  yield* closeHost
  yield* Effect.provide(close, layer)
  expect(lines).toEqual([])
  expect(yield* Effect.flip(Effect.scoped(work(host, { segment: "late" })))).toMatchObject({ _tag: "HostClosed" })
}))
