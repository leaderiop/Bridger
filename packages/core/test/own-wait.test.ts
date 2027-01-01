// Calls that would wait for their own caller, by what each is about to do (BEH-BR-088, 121, 126, 335; ADR-BR-016): refused at once if it would, and only then.
import { describe, expect, test } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber, Layer, Logger, Schema, Scope } from "effect"
import { Bridger, Plugin, RealmInUse, WouldDeadlock, type ChildHandle, type DesiredPlugin } from "../src/index.js"
import { callerHolding } from "../src/Reentrancy.js"
import { become, type Registration } from "../src/Registration.js"
import { A, B, C, D, closable, failureOf, fork, id, installed, pass, rising, service, settle, states } from "./support.js"
import { it } from "./watched.js"
import { drive, flight, PUT, stop, unlocked, world, type Standing } from "./world.js"

const context = { actor: { id: "ada", kind: "user" as const } }
const deadlock = (name: string) => ({ _tag: "WouldDeadlock", ...id(name) })
/** What has become of it, once nothing moves: "waits" if it has not ended. */
const seen = (fiber: Fiber.Fiber<Exit.Exit<unknown, unknown>>) => Effect.map(settle, () => { const end = fiber.pollUnsafe(); return end === undefined ? "waits" : Exit.isSuccess(end) ? failureOf(end.value) ?? "done" : "ended" })
/** Provides `A`, and mounts "kid" with its runtime. */
const parent = (requires: Plugin.Keys = []) => {
  const at: { runtime?: Plugin.RuntimeShape } = {}
  const def: Plugin.Any = { ...Plugin.fromLayer({ id: "app", requires: [], provides: [A] }, () => Layer.effect(A, Effect.gen(function* () { at.runtime = yield* Plugin.Runtime; return "app" }))), requires }
  return { def, mount: (kid: Plugin.Any) => Effect.suspend(() => at.runtime ? at.runtime.mount(kid) : Effect.die("not built")) }
}
const kid = service("kid", C, [])

it.effect("BEH-BR-126: an unmount by whoever uses the parent is refused while that stops: the child goes only with it", () => Effect.gen(function* () {
  const app = parent(), { host } = yield* installed([app.def]), scope = yield* Scope.make(), go = yield* Deferred.make<void>()
  const child: ChildHandle = yield* Scope.provide(app.mount(kid), scope)
  yield* host.awaitIdle()
  const call = yield* fork(host.use(A, () => Effect.andThen(Deferred.await(go), child.unmount({ context }))))
  yield* fork(host.plugin("app").restart({ drain: "forever" }))
  yield* Deferred.succeed(go, undefined)
  yield* pass("10 minutes")
  expect(yield* seen(call)).toMatchObject(deadlock("app/kid"))
}))

it.effect("BEH-BR-121: a scope that closes in a call which uses the parent does not wait for the stop of that", () => Effect.gen(function* () {
  const app = parent(), { host } = yield* installed([app.def]), go = yield* Deferred.make<void>()
  const call = yield* fork(host.use(A, () => Effect.scoped(Effect.andThen(app.mount(kid), Deferred.await(go)))))
  const stop = yield* fork(host.plugin("app").restart({ drain: "forever" }))
  yield* Deferred.succeed(go, undefined)
  yield* pass("10 minutes")
  expect([yield* seen(call), yield* seen(stop)]).toEqual(["done", "done"])
}))

it.effect("BEH-BR-121, 086: nor does it keep a stop that takes the lease back", () => Effect.gen(function* () {
  const app = parent(), { host } = yield* installed([app.def])
  const call = yield* fork(host.use(A, () => Effect.scoped(Effect.andThen(app.mount(kid), Effect.never))))
  const stop = yield* fork(host.plugin("app").restart({ drain: "1 second", onDrainTimeout: "revoke" }))
  yield* pass("1 second")
  expect([yield* seen(call), yield* seen(stop)]).toMatchObject([{ _tag: "LeaseRevoked" }, "done"])
}))

it.effect("BEH-BR-126: an unmount is refused while the parent stops for a call that waits for the caller", () => Effect.gen(function* () {
  const app = parent([D]), { host } = yield* installed([service("db", D, []), app.def, service("user", B, [D])]), scope = yield* Scope.make(), go = yield* Deferred.make<void>()
  const child = yield* Scope.provide(app.mount(kid), scope)
  yield* host.awaitIdle()
  const call = yield* fork(host.use(B, () => Effect.andThen(Deferred.await(go), child.unmount({ context }))))
  yield* fork(host.plugin("db").restart({ drain: "forever" }))
  yield* Deferred.succeed(go, undefined)
  yield* pass("10 minutes")
  expect(yield* seen(call)).toMatchObject(deadlock("app/kid"))
}))

it.effect("BEH-BR-335: a realm stays open when one of its plugins stops for a call that waits for the caller", () => Effect.gen(function* () {
  const { host } = yield* installed([service("db", D, []), service("user", B, [D])]), tenant = yield* host.realms.open("tenant", { isolate: [A] })
  yield* tenant.install(service("own", A, [D]))
  const go = yield* Deferred.make<void>()
  const call = yield* fork(host.use(B, () => Effect.andThen(Deferred.await(go), tenant.retire())))
  yield* fork(host.plugin("db").restart({ drain: "forever" }))
  yield* Deferred.succeed(go, undefined)
  expect(yield* seen(call)).toEqual(new RealmInUse({ id: "tenant", plugins: [{ id: "own", reason: new WouldDeadlock({ id: "own", realm: "tenant" }) }] }))
  expect((yield* host.snapshot).realms).toMatchObject([{}, { state: "open" }])
}))

it.effect("BEH-BR-326: a list that is to stop such a plugin is refused before it changes anything", () => Effect.gen(function* () {
  const { host } = yield* installed([service("db", D, []), service("user", B, [D])]), one = service("one", A, [D]), two = service("two", C, [])
  yield* host.reconcile("x", [{ plugin: one }, { plugin: two }])
  const go = yield* Deferred.make<void>()
  const call = yield* fork(host.use(B, () => Effect.andThen(Deferred.await(go), host.reconcile("x", [], { onFailure: "undo" }))))
  yield* fork(host.plugin("db").restart({ drain: "forever" }))
  yield* Deferred.succeed(go, undefined)
  expect(yield* seen(call)).toMatchObject(deadlock("one"))
}))

it.effect("BEH-BR-088: a build that has failed waits for its children, so whoever uses one does not wait for it", () => Effect.gen(function* () {
  const { host } = yield* closable({ timeouts: { drain: "1 hour" } }), fail = yield* Deferred.make<void>()
  const app = yield* host.install(Plugin.fromLayer({ id: "app", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
    yield* (yield* Plugin.Runtime).mount(kid)
    yield* Deferred.await(fail)
    return yield* Effect.fail("boom")
  }))), { onFailure: "report" })
  yield* settle
  const call = yield* fork(host.use(C, () => app.requireActive()))
  expect(yield* seen(call)).toBe("waits")
  yield* Deferred.succeed(fail, undefined)
  yield* pass("30 minutes")
  expect(yield* seen(call)).toMatchObject(deadlock("app"))
}))

it.effect("BEH-BR-088: a finalizer that runs again cannot remove the parent of its plugin", () => Effect.gen(function* () {
  const app = parent(), { host } = yield* installed([app.def], { timeouts: { close: "1 hour" } }), scope = yield* Scope.make(), ends: Array<unknown> = []
  let tries = 0
  const leaky = Plugin.fromLayer({ id: "kid", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.addFinalizer(() => Effect.suspend(() => tries++ === 0 ? Effect.die("stuck") : Effect.flatMap(Effect.exit(host.plugin("app").remove()), (exit) => Effect.sync(() => { ends.push(failureOf(exit)) }))))))
  yield* Scope.provide(app.mount(leaky), scope)
  yield* host.awaitIdle()
  yield* fork(host.plugin("app/kid").disable())
  expect(states(yield* host.snapshot)).toMatchObject({ "app/kid": "failed" })
  yield* fork(host.plugin("app/kid").retryCleanup())
  yield* pass("30 minutes")
  expect(ends).toMatchObject([deadlock("app")])
}))

it.effect("BEH-BR-088: a lease that ends during a wait counts no more in it", () => Effect.gen(function* () {
  const go = yield* Deferred.make<void>(), done = yield* Deferred.make<void>(), { host } = yield* installed([service("a", A, [])])
  yield* host.install(rising("slow", B, Deferred.await(go)), { onFailure: "report" })
  const left = yield* Deferred.make<Fiber.Fiber<Exit.Exit<unknown, unknown>>>()
  yield* fork(host.use(A, () => Effect.andThen(Effect.flatMap(Effect.forkDetach(Effect.exit(host.requireActive(["a", "slow"]))), (x) => Deferred.succeed(left, x)), Deferred.await(done))))
  yield* Deferred.succeed(done, undefined)
  yield* settle
  const outside = yield* fork(host.use(A, () => Effect.sleep("1 second")))
  yield* fork(host.plugin("a").restart({ drain: "forever" }))
  const call = yield* Deferred.await(left)
  expect(yield* seen(call)).toBe("waits")
  yield* pass("1 second")
  yield* Deferred.succeed(go, undefined)
  yield* Fiber.join(outside)
  expect(yield* seen(call)).toBe("done")
}))

it.effect("BEH-BR-088: the read of a source waits also for that of another plugin that it has begun", () => Effect.gen(function* () {
  const configured = (name: string) => Plugin.fromLayer({ id: name, requires: [], provides: [], config: Schema.String }, () => Layer.empty), at: { armed: boolean; host?: Bridger.Host; end?: unknown } = { armed: false }
  const { host } = yield* installed([configured("a"), configured("b")], { timeouts: { build: "1 hour" }, config: (query: { readonly id: string }) => Effect.suspend(() => {
    if (!at.armed || !at.host) return Effect.succeed("x")
    if (query.id === "a") return Effect.as(Effect.exit(at.host.plugin("b").reconfigure({ configFrom: "source" })), "y")
    at.armed = false // else the restarts would call too
    return Effect.as(Effect.flatMap(Effect.exit(at.host.plugin("a").restart()), (exit) => Effect.sync(() => { at.end = failureOf(exit) })), "y")
  }) })
  Object.assign(at, { host, armed: true })
  const call = yield* fork(host.plugin("a").reconfigure({ configFrom: "source" }))
  yield* pass("30 minutes")
  expect([at.end, yield* seen(call)]).toMatchObject([deadlock("a"), "done"])
}))

it.effect("BEH-BR-105: a shutdown that a build is refused does not say that it waits", () => Effect.gen(function* () {
  const said: Array<string> = [], { host } = yield* installed([]), ends: Array<unknown> = []
  yield* host.install(Plugin.fromLayer({ id: "p", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Effect.flip(host.shutdown()), (e) => Effect.sync(() => { ends.push(e) }))))).pipe(Effect.provide(Logger.layer([Logger.make(({ message }) => { said.push(String(message)) })])))
  expect(ends).toMatchObject([deadlock("p")])
  expect(said.filter((text) => text.includes("shutdown is called"))).toEqual([])
}))

it.effect("BEH-BR-088: a call by a build does not wait for a service that comes only after that build", () => Effect.gen(function* () {
  const ends: Array<unknown> = [], { host } = yield* installed([], { timeouts: { build: "1 hour" } }), go = yield* Deferred.make<void>()
  yield* host.install(rising("a", A, Effect.andThen(Deferred.await(go), Effect.flatMap(Effect.exit(host.use(B, Effect.succeed, { waitFor: "30 minutes" })), (exit) => Effect.sync(() => { ends.push(failureOf(exit)) })))), { onFailure: "report" })
  yield* host.install(service("b", B, [A]), { onFailure: "report" })
  yield* Deferred.succeed(go, undefined)
  yield* settle
  expect(ends).toMatchObject([{ _tag: "ServiceUnavailable" }])
}))

it.effect("BEH-BR-049, 088: a replacement with a rollback does not wait for a start that waits for its caller", () => Effect.gen(function* () {
  const { host } = yield* installed([service("db", D, [])]), go = yield* Deferred.make<void>(), broken = rising("x", A, Effect.die("broken"))
  yield* host.install(broken, { onFailure: "report" })
  yield* settle
  expect(states(yield* host.snapshot)).toMatchObject({ x: "failed" })
  const call = yield* fork(host.use(D, () => Effect.andThen(Deferred.await(go), host.plugin("x").replace(service("x", A, [D]), { configFrom: "source", rollback: broken }))))
  yield* fork(host.plugin("db").restart({ drain: "forever" }))
  yield* Deferred.succeed(go, undefined)
  yield* pass("10 minutes")
  expect(yield* seen(call)).toBe("done")
}))

// ---- the questions, asked of plain data
/** db is used by app, which has the child kid, and by user. */
const family = () => {
  const { add, registry } = world(), db = add("db", D), app = add("app", A, [D]), kid = add("app/kid", C, [], { parent: app }), user = add("user", B, [D])
  const put = (r: Registration, to: Standing) => { become(unlocked, r, PUT[to](r)) }
  const all = flight(db, { operation: "restart" }, drive()), drain = (...rs: ReadonlyArray<Registration>) => { for (const r of rs) stop(r, all) }
  const waits = (r: Registration, ...held: ReadonlyArray<string>) => {
    const caller = callerHolding(registry, held.map((name) => ({ plugin: id(name), isOver: () => false })))
    return (["stop", "removal", "rest"] as const).filter((wait) => caller.holdsUp(wait)(r))
  }
  return { add, db, app, kid, user, put, drain, waits }
}

test("each wait is one for the caller by a way of its own", () => {
  const up = family()
  // Nothing moves, so the third has nothing to wait for.
  expect(up.waits(up.app, "app/kid")).toEqual(["stop", "removal"])
  expect(up.waits(up.kid, "app")).toEqual([])
  const all = family()
  all.drain(all.db, all.app, all.kid, all.user)
  expect(all.waits(all.kid, "user")).toEqual(["stop", "removal", "rest"])
  expect(all.waits(all.kid)).toEqual([])
  const child = family()
  // The removal takes it along while its parent stays, and an operation does not.
  child.drain(child.db, child.kid, child.user)
  expect(child.waits(child.kid, "user")).toEqual(["stop", "rest"])
  const still = family()
  // It does not run, so an operation on it is done at once; but it goes only with its parent.
  still.put(still.kid, "broken")
  still.drain(still.db, still.app, still.user)
  expect(still.waits(still.kid, "user")).toEqual(["removal"])
  const failed = family()
  failed.put(failed.app, "clearing")
  expect(failed.waits(failed.app, "app/kid")).toEqual(["stop", "removal", "rest"])
})

test("a cleanup that runs again keeps the parent from closing, and not from draining", () => {
  const { add, app, db, drain, kid, put, user, waits } = family(), sibling = add("app/other", C, [], { parent: app })
  put(kid, "cleaning")
  expect(waits(app, "app/kid")).toEqual(["stop", "removal"])
  put(sibling, "broken")
  drain(db, app, user)
  expect(waits(app, "app/kid")).toEqual(["stop", "removal", "rest"])
  // It goes once its parent has drained.
  expect(waits(sibling, "app/kid")).toEqual([])
  expect(waits(user, "app/kid")).toEqual([])
  put(app, "ending")
  expect(waits(user, "app/kid")).toEqual(["stop", "rest"])
})

test("whoever uses a parent whose stop is parked would wait for itself with the child", () => {
  const { app, kid, put, waits } = family()
  put(kid, "broken")
  put(app, "parked")
  expect(waits(kid, "app")).toEqual(["removal"])
  expect(waits(kid, "user")).toEqual([])
})

test("one that cannot come up is at rest, whatever else it needs", () => {
  const { add, db, put, user, waits } = family(), both = add("both", A, [D, B])
  put(both, "waiting")
  put(db, "building")
  expect(waits(both, "db")).toEqual(["rest"])
  put(user, "broken")
  expect(waits(both, "db")).toEqual([])
})

describe("BEH-BR-156: a finalizer that runs again, and applies a list while another has its turn", () => {
  /** `leaky` has failed to close, and its finalizer runs again: it waits for `go`, and then applies a list of its own. */
  const cleaned = Effect.gen(function* () {
    const { host } = yield* installed([], { timeouts: { close: "1 hour" } }), go = yield* Deferred.make<void>(), ends: Array<unknown> = []
    let tries = 0
    const mine = host.reconcile("mine", [{ plugin: service("other", D, []) }])
    const leaky = { ...Plugin.fromLayer({ id: "leaky", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.addFinalizer(() => Effect.suspend(() => tries++ === 0 ? Effect.die("stuck")
      : Effect.flatMap(Effect.exit(Effect.andThen(Deferred.await(go), mine)), (exit) => Effect.sync(() => { ends.push(failureOf(exit)) })))))), meta: { version: "1.0.0" } }
    yield* host.reconcile("x", [{ plugin: leaky }])
    yield* fork(host.plugin("leaky").restart())
    yield* fork(host.plugin("leaky").retryCleanup())
    return { ends, go, host, leaky, mine }
  })
  it.effect.each(["removes", "turns off"] as const)("is refused when that list waits for the cleanup: one that %s the plugin", (does) => Effect.gen(function* () {
    const { ends, go, host, leaky, mine } = yield* cleaned
    const list: ReadonlyArray<DesiredPlugin> = does === "removes" ? [] : [{ plugin: leaky, disabled: true }]
    const first = yield* fork(host.reconcile("x", list))
    yield* settle
    expect(first.pollUnsafe()).toBeUndefined()
    yield* Deferred.succeed(go, undefined)
    yield* settle
    expect(ends).toMatchObject([deadlock("leaky")])
    expect(Exit.isSuccess(yield* Fiber.join(first))).toBe(true)
    yield* mine
    expect(states(yield* host.awaitIdle())).toMatchObject({ other: "active" })
  }))
  it.effect("waits when that list only waits for plugins to come up, as the cleanup is not in its way", () => Effect.gen(function* () {
    const { ends, go, host, leaky } = yield* cleaned, up = yield* Deferred.make<void>()
    const first = yield* fork(host.reconcile("x", [{ plugin: leaky }, { plugin: rising("slow", C, Deferred.await(up)) }], { onFailure: "undo" }))
    yield* Deferred.succeed(go, undefined)
    yield* settle
    expect([ends, first.pollUnsafe()]).toEqual([[], undefined])
    yield* Deferred.succeed(up, undefined)
    yield* Fiber.join(first)
    yield* settle
    expect(ends).toEqual([undefined])
  }))
  it.effect("is refused when that list is undone, and starts the plugin again", () => Effect.gen(function* () {
    const { host } = yield* installed([], { timeouts: { close: "1 hour" } }), go = yield* Deferred.make<void>(), fails = yield* Deferred.make<void>(), ends: Array<unknown> = []
    let tries = 0
    const provider = (version: string): Plugin.Any => ({ ...service("a", A, []), meta: { version } }), slow = { ...service("slow", C, []), build: Layer.effect(C, Effect.andThen(Deferred.await(fails), Effect.fail("boom"))) }
    yield* host.reconcile("x", [{ plugin: provider("1.0.0") }])
    yield* host.install(Plugin.fromLayer({ id: "leaky", requires: [A], provides: [] }, () => Layer.effectDiscard(Effect.addFinalizer(() => Effect.suspend(() => tries++ === 0 ? Effect.die("stuck")
      : Effect.flatMap(Effect.exit(Effect.andThen(Deferred.await(go), host.reconcile("mine", [{ plugin: service("other", D, []) }]))), (exit) => Effect.sync(() => { ends.push(failureOf(exit)) })))))))
    yield* host.awaitIdle()
    const first = yield* fork(host.reconcile("x", [{ plugin: provider("2.0.0") }, { plugin: slow }], { onFailure: "undo" }))
    expect(states(yield* host.snapshot)).toMatchObject({ leaky: "failed", slow: "starting" })
    yield* fork(host.plugin("leaky").retryCleanup())
    yield* Deferred.succeed(fails, undefined)
    yield* settle
    expect(first.pollUnsafe()).toBeUndefined()
    yield* Deferred.succeed(go, undefined)
    yield* settle
    expect(ends).toMatchObject([deadlock("leaky")])
    expect(failureOf(yield* Fiber.join(first))).toMatchObject({ failed: [{ id: "slow" }, { id: "leaky" }] })
  }))
})
