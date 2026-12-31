// What became of chosen plugins, once they have come to rest (references/core BEH-BR-040).
import { describe, expect } from "@effect/vitest"
import { type Context, Deferred, Effect, Exit, Fiber, Layer } from "effect"
import { Bridger, HostClosed, Plugin, SettleTimeout } from "../src/index.js"
import { A, B, broken, C, closable, D, errorOf, failureOf, fork, id, installed, pass, rising, service, settle, settledIn, states, untyped } from "./support.js"
import { it } from "./watched.js"

const shown = (plugins: ReadonlyArray<{ readonly id: string; readonly state: string }>) => plugins.map((p) => `${p.id} ${p.state}`)
/** Provides `key` once `until` is done. */
const slow = <I>(name: string, key: Context.Key<I, string>, until: Deferred.Deferred<void>, requires: Plugin.Keys = []) => {
  const { build, ...rest } = service(name, key, requires)
  return { ...rest, build: Layer.merge(build, Layer.effectDiscard(Deferred.await(until))) }
}
const deadlock = (name: string) => ({ _tag: "WouldDeadlock", ...id(name) })

it.effect("BEH-BR-040: after a list it says what became of each plugin, and why; it waits for no other", () => Effect.gen(function* () {
  const { host } = yield* closable(), never = yield* Deferred.make<void>()
  yield* host.install(slow("other", B, never), { onFailure: "report" })
  yield* host.reconcile("default", [{ plugin: service("a", A, []) }, { plugin: broken("bad", "disk on fire") }, { plugin: service("waits", C, [D]) }, { plugin: service("off", D, []), disabled: true }], { onFailure: "report" })
  const settled = yield* settledIn(host, ["a", "bad", "off", "waits"])
  expect(shown(settled)).toEqual(["a active", "bad failed", "off disabled", "waits waiting"])
  expect(settled).toMatchObject([{}, { failure: { message: "disk on fire" } }, {}, { missingServiceIds: [D.key] }])
  expect(shown(yield* settledIn(host, ["off", "nobody", "a"]))).toEqual(["off disabled", "nobody uninstalled", "a active"])
  expect(shown(yield* settledIn(host, []))).toEqual([])
}))

it.effect("BEH-BR-040: a plugin that waits for one that is on its way has not settled, however far; it has once one of its services will not come", () => Effect.gen(function* () {
  const { host } = yield* closable(), until = yield* Deferred.make<void>()
  yield* host.install(slow("a", A, until), { onFailure: "report" })
  yield* host.install(service("b", B, [A]), { onFailure: "report" })
  yield* host.install(service("c", C, [A, B]), { onFailure: "report" })
  // For the D that nobody provides it stays, whatever becomes of a.
  yield* host.install(Plugin.fromLayer({ id: "stays", requires: [A, D], provides: [] }, () => Layer.empty))
  const waiting = yield* fork(settledIn(host, ["c"]))
  expect(waiting.pollUnsafe()).toBeUndefined()
  expect(shown(yield* settledIn(host, ["stays"]))).toEqual(["stays waiting"])
  yield* Deferred.succeed(until, undefined)
  expect(shown(yield* yield* Fiber.join(waiting))).toEqual(["c active"])
}))

it.effect("BEH-BR-040: a provider that fails settles those that wait for it", () => Effect.gen(function* () {
  const { host } = yield* closable(), until = yield* Deferred.make<void>()
  const failing = { ...broken("a"), provides: [A], build: Layer.effect(A, Effect.andThen(Deferred.await(until), Effect.fail("no"))) }
  yield* host.install(failing, { onFailure: "report" })
  yield* host.install(service("b", B, [A]), { onFailure: "report" })
  const waiting = yield* fork(settledIn(host, ["b"]))
  expect(waiting.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(until, undefined)
  expect(shown(yield* yield* Fiber.join(waiting))).toEqual(["b waiting"])
  yield* host.plugin("a").replace(service("a", A, []), { configFrom: "source" })
  expect(shown(yield* settledIn(host, ["a", "b"]))).toEqual(["a active", "b active"])
}))

it.effect("BEH-BR-040: a service that a replacement in flight will bring counts as on its way", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, []), service("c", C, [B])]), until = yield* Deferred.make<void>()
  yield* Effect.forkChild(host.use(A, () => Deferred.await(until)))
  yield* settle
  const replacing = yield* fork(host.plugin("a").replace(service("a", B, []), { configFrom: "source" })), waiting = yield* fork(settledIn(host, ["c"]))
  expect(waiting.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(until, undefined)
  expect(shown(yield* yield* Fiber.join(waiting))).toEqual(["c active"])
  yield* Fiber.join(replacing)
}))

it.effect("BEH-BR-040: the members of a group are told with it, as it counts as up only with them", () => Effect.gen(function* () {
  const { host } = yield* closable()
  yield* host.reconcile("default", [{ plugin: Plugin.group({ id: "suite" }, [{ plugin: service("one", A, []) }, { plugin: Plugin.group({ id: "inner" }, [{ plugin: broken("two") }]) }]) }], { onFailure: "report" })
  expect(shown(yield* settledIn(host, ["suite"]))).toEqual(["suite active", "suite/one active", "suite/inner active", "suite/inner/two failed"])
}))

it.effect("BEH-BR-040, 074: a stop that runs is waited for, a parked one is not; one that goes meanwhile is told to be gone", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, []), service("b", B, [A])]), until = yield* Deferred.make<void>()
  yield* Effect.forkChild(host.use(A, () => Deferred.await(until)))
  yield* settle
  yield* fork(host.plugin("a").remove({ drain: "1 second", onDrainTimeout: "park" }))
  const waiting = yield* fork(settledIn(host, ["a", "b"]))
  expect(waiting.pollUnsafe()).toBeUndefined()
  yield* pass("1 second")
  const parked = yield* yield* Fiber.join(waiting)
  expect(shown(parked)).toEqual(["a stopping", "b stopping"])
  expect(parked).toMatchObject([{ parked: true }, { parked: true }])
  const removing = yield* fork(host.plugin("a").remove()), gone = yield* fork(settledIn(host, ["a", "b"]))
  expect(gone.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(until, undefined)
  yield* Fiber.join(removing)
  expect(shown(yield* yield* Fiber.join(gone))).toEqual(["a uninstalled", "b waiting"])
}))

it.effect("BEH-BR-040: it ends with its limit, naming what has not settled, and with the host", () => Effect.gen(function* () {
  const { host } = yield* closable({ timeouts: { build: "1 minute" } }), never = yield* Deferred.make<void>()
  for (const x of [slow("a", A, never), service("b", B, [A]), service("c", C, [])]) yield* host.install(x, { onFailure: "report" })
  const limited = yield* fork(settledIn(host, ["c", "b", "a"], { timeout: "1 second" })), open = yield* fork(settledIn(host, ["a"]))
  yield* pass("1 second")
  expect(failureOf(yield* Fiber.join(limited))).toEqual(new SettleTimeout({ ids: [id("b"), id("a")] }))
  yield* fork(host.shutdown())
  expect(failureOf(yield* Fiber.join(open))).toEqual(new HostClosed())
  expect(yield* errorOf(settledIn(host, ["c"]))).toEqual(new HostClosed())
  yield* pass("1 minute")
}))

it.effect("BEH-BR-040, 088: refused when it could end only after its caller, at once or from when that comes about", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, []), service("user", B, [A])]), seen: Array<unknown> = []
  const app = Plugin.fromLayer({ id: "app", requires: [Bridger.Host], provides: [D] }, () => Layer.effect(D, Effect.gen(function* () {
    const inside = yield* Bridger.Host
    for (const target of [["app"], ["needs"], ["a", "needs"]]) seen.push(yield* errorOf(settledIn(inside, target)))
    seen.push(shown(yield* Effect.orDie(settledIn(inside, ["a", "nobody"]))))
    return "app"
  })))
  yield* host.install(service("needs", C, [D]))
  yield* host.reconcile("mine", [{ plugin: app }], { onFailure: "report" })
  expect(shown(yield* settledIn(host, ["app", "needs"]))).toEqual(["app active", "needs active"])
  expect(seen).toMatchObject([deadlock("app"), deadlock("needs"), deadlock("needs"), ["a active", "nobody uninstalled"]])
  // What a lease holds up, the holder cannot wait for.
  const holder = yield* fork(host.use(A, () => Effect.andThen(Effect.sleep("1 second"), settledIn(host, ["user"]))))
  yield* fork(host.plugin("a").restart({ drain: "forever" }))
  yield* pass("1 second")
  expect(failureOf(yield* Fiber.join(holder))).toMatchObject(deadlock("user"))
}))

describe("BEH-BR-040: `requireActive` while one that needs the named plugin waits for the caller", () => {
  /** `user` needs a and p. The caller holds p, which stops; a starts again, and is up once `until` is done, unless it fails then. */
  const holdingP = (ask: (host: Bridger.Host) => Effect.Effect<void, unknown>, until: Effect.Effect<unknown, string> = Effect.void) => Effect.gen(function* () {
    let builds = 0
    const a = Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.suspend(() => builds++ === 0 ? Effect.succeed("a") : Effect.as(until, "a"))))
    const { host } = yield* installed([a, service("p", B, []), service("user", C, [A, B]), service("alone", D, [A])]), go = yield* Deferred.make<void>()
    const calling = yield* fork(host.use(B, () => Effect.andThen(Deferred.await(go), ask(host))))
    yield* fork(host.plugin("p").restart({ drain: "forever", onFailure: "report" }))
    yield* host.plugin("a").restart({ onFailure: "report" })
    yield* settle
    yield* Deferred.succeed(go, undefined)
    return { calling, host }
  })
  it.effect("does not fail for that one, and waits for the named one and for the others that need it", () => Effect.gen(function* () {
    const until = yield* Deferred.make<void>(), { calling, host } = yield* holdingP((inside) => inside.requireActive(["a"]), Deferred.await(until))
    yield* settle
    expect(calling.pollUnsafe()).toBeUndefined()
    yield* Deferred.succeed(until, undefined)
    expect(yield* Fiber.join(calling)).toEqual(Exit.void)
    expect(states(yield* host.snapshot)).toMatchObject({ a: "active", alone: "active", user: "waiting" })
  }))
  it.effect("tells how the named one has failed", () => Effect.gen(function* () {
    const { calling } = yield* holdingP((inside) => inside.requireActive(["a"]), Effect.andThen(settle, Effect.fail("boom")))
    expect(failureOf(yield* Fiber.join(calling))).toMatchObject({ _tag: "NotActive", plugins: [{ id: "a", state: "failed" }] })
  }))
  it.effect("is refused at once when it asks for that one, by its name or with `dependents`", () => Effect.gen(function* () {
    for (const ask of [(inside: Bridger.Host) => inside.requireActive(["a", "user"]), (inside: Bridger.Host) => inside.requireActive(["a"], { dependents: true })]) {
      const { calling } = yield* holdingP(ask, Effect.never)
      expect(failureOf(yield* Fiber.join(calling))).toMatchObject(deadlock("user"))
    }
  }))
  it.effect("a plugin can ask in its own build for one that it needs", () => Effect.gen(function* () {
    const { host } = yield* installed([service("a", A, []), Plugin.fromLayer({ id: "app", requires: [A, Bridger.Host], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Bridger.Host, (inside) => inside.requireActive(["a"]))))])
    expect(shown(yield* settledIn(host, ["app"]))).toEqual(["app active"])
  }))
})

it.effect("BEH-BR-068, 157, 322: callers that wait for each other go on once the limit of a drain has passed", () => Effect.gen(function* () {
  const needs = (name: string, key: Context.Key<never, string>): Plugin.Any => Plugin.fromLayer({ id: name, requires: [C, key], provides: [] }, () => Layer.empty)
  const limits = { drain: "10 seconds", onFailure: "report" } as const
  const list = [{ plugin: { ...service("c", C, []), meta: { version: "2.0.0" } } }], changes: ReadonlyArray<(host: Bridger.Host) => Effect.Effect<unknown, unknown>> = [
    (host) => host.plugin("c").restart(), (host) => host.reconcile("app", list), (host) => host.reconcile("app", list, { onFailure: "undo" })
  ]
  for (const change of changes) {
    const { host } = yield* installed([service("x", A, []), service("y", B, [])]), go = yield* Deferred.make<void>()
    yield* host.reconcile("app", [{ plugin: service("c", C, []) }])
    yield* host.install(needs("one", untyped(A)))
    yield* host.install(needs("two", untyped(B)))
    // The first holds x and waits for `two`, so for y; the second holds y and waits for x.
    const first = yield* fork(host.use(A, () => Effect.andThen(Deferred.await(go), change(host)))), second = yield* fork(host.use(B, () => host.plugin("x").restart(limits)))
    yield* settle
    yield* fork(host.plugin("y").restart(limits))
    yield* settle
    yield* Deferred.succeed(go, undefined)
    yield* pass("9 seconds")
    expect([first.pollUnsafe(), second.pollUnsafe()]).toEqual([undefined, undefined])
    yield* pass("2 seconds")
    expect([first.pollUnsafe(), second.pollUnsafe()]).not.toContain(undefined)
    yield* host.awaitIdle()
    expect(states(yield* host.snapshot)).toEqual({ x: "active", y: "active", c: "active", one: "active", two: "active" })
  }
}))

it.effect("BEH-BR-040, 124: a build that waits gives its place back", () => Effect.gen(function* () {
  const { host } = yield* closable({ limits: { concurrency: 1 } })
  yield* host.install(Plugin.fromLayer({ id: "loader", requires: [Bridger.Host], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
    const inside = yield* Bridger.Host
    yield* inside.install(service("a", A, []))
    expect(shown(yield* settledIn(inside, ["a"]))).toEqual(["a active"])
  }))))
  expect(shown(yield* settledIn(host, ["loader"]))).toEqual(["loader active"])
}))

it.effect("BEH-BR-040: a realm tells of its own plugins", () => Effect.gen(function* () {
  const { host } = yield* closable(), acme = yield* host.realms.open("acme", { isolate: [A] })
  yield* host.reconcile("default", [{ plugin: service("a", A, []) }], { onFailure: "report" })
  yield* acme.reconcile("default", [{ plugin: broken("p") }], { onFailure: "report" })
  expect(yield* settledIn(acme, ["p"])).toMatchObject([{ id: "p", realm: "acme", state: "failed" }])
  expect(shown(yield* settledIn(acme, ["a"]))).toEqual(["a uninstalled"])
  expect(shown(yield* settledIn(host, ["a"]))).toEqual(["a active"])
  expect(shown(yield* settledIn(host, [{ id: "p", realm: "acme" }]))).toEqual(["p failed"])
}))

it.effect("BEH-BR-040, 157: what a list wants to run is in its report, whatever was changed, and `requireActive` checks it", () => Effect.gen(function* () {
  const { host } = yield* closable(), lazy = Plugin.lazy({ manifest: { manifestVersion: 1, id: "lazy", version: "1.0.0", provides: [], requires: [], activation: [{ _tag: "OnEvent", eventId: "x" }] }, load: Effect.never })
  const a = service("a", A, []), bad = broken("bad"), list = [{ plugin: a }, { plugin: bad }, { plugin: lazy }, { plugin: service("off", D, []), disabled: true }]
  const wanted = [id("a"), id("bad")]
  expect((yield* host.reconcile("default", list, { onFailure: "report" })).expectedActive).toEqual(wanted)
  yield* host.awaitIdle()
  const again = yield* host.reconcile("default", list, { onFailure: "report" })
  // Nothing was installed this time, and yet one of them does not run.
  expect(again).toMatchObject({ installed: [], unchanged: [id("a"), id("bad"), id("lazy"), id("off")], expectedActive: wanted })
  expect(yield* Effect.flip(host.requireActive(again.expectedActive))).toMatchObject({ _tag: "NotActive", plugins: [{ ...id("bad"), state: "failed" }] })
  const replaced = yield* host.reconcile("default", [{ plugin: { ...broken("bad"), id: "a" } }, { plugin: service("b", B, []) }, { plugin: service("b", B, []) }], { onFailure: "report" })
  expect(replaced).toMatchObject({ replaced: [id("a")], rejected: [id("b"), id("b")], expectedActive: [id("a"), id("b")] })
  expect(yield* Effect.flip(host.requireActive(replaced.expectedActive))).toMatchObject({ plugins: [{ ...id("a"), state: "failed" }, { ...id("b"), state: "uninstalled" }] })
}))

it.effect("BEH-BR-157: a list that is not applied as a whole fails, once its other changes are made; one whose plugins do not run fails too", () => Effect.gen(function* () {
  const { host } = yield* closable(), a = service("a", A, []), up = yield* Deferred.make<void>()
  const first = yield* fork(host.reconcile("shop", [{ plugin: a }, { plugin: rising("b", B, Deferred.await(up)) }]))
  // It waits for the build.
  expect([first.pollUnsafe(), states(yield* host.snapshot)]).toEqual([undefined, { a: "active", b: "starting" }])
  yield* Deferred.succeed(up, undefined)
  expect(yield* Effect.flatten(Fiber.join(first))).toMatchObject({ installed: [id("a"), id("b")], rejected: [] })
  const error = yield* errorOf(host.reconcile("shop", [{ plugin: { ...a, requires: [A] } }, { plugin: service("c", C, []) }]))
  expect(error).toMatchObject({ _tag: "ListNotApplied", list: "shop", realm: "default", inactive: [], waited: "settled", report: { installed: [id("c")], removed: [id("b")], rejected: [{ ...id("a"), reason: { _tag: "InvalidDefinition" } }] } })
  expect(String(error)).toMatch(/the list shop was not applied as a whole: plugin a: .*test\/A is in both requires and provides; what was changed stays: installed plugin c; removed plugin b$/)
  // It is as it was before, and the rest is as the list says.
  expect(states(yield* host.awaitIdle())).toEqual({ a: "active", c: "active" })
  expect(yield* errorOf(host.reconcile("shop", [{ plugin: broken("bad") }]))).toMatchObject({ _tag: "ListNotApplied", inactive: [{ ...id("bad"), state: "failed" }], waited: "settled", report: { rejected: [], removed: [id("a"), id("c")] } })
}))
it.effect("BEH-BR-157: what was refused does not hide what does not run", () => Effect.gen(function* () {
  const { host } = yield* installed([service("mine", A, [])])
  yield* host.reconcile("shop", [{ plugin: service("b", B, []) }])
  const error = yield* errorOf(host.reconcile("shop", [{ plugin: service("mine", A, []) }, { plugin: broken("b", "disk on fire") }]))
  expect(error).toMatchObject({ _tag: "ListNotApplied", inactive: [{ ...id("b"), state: "failed" }], report: { replaced: [id("b")], rejected: [{ ...id("mine"), reason: { _tag: "NotOwned" } }] } })
  expect(String(error)).toMatch(/plugin mine: .*; plugin b failed: disk on fire; what was changed stays: replaced plugin b$/)
}))
it.effect("BEH-BR-157: a list whose plugin waits for the caller says so, with what it changed", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, [])])
  const holder = yield* fork(host.use(A, () => Effect.andThen(Effect.sleep("1 second"), host.reconcile("shop", [{ plugin: service("user", B, [A]) }, { plugin: service("c", C, []) }]))))
  yield* fork(host.plugin("a").restart({ drain: "forever" }))
  yield* pass("1 second")
  const error = failureOf(yield* Fiber.join(holder))
  expect(error).toMatchObject({ _tag: "ListNotApplied", waited: "deadlock", inactive: [{ ...id("user"), state: "waiting" }], report: { installed: [id("user"), id("c")] } })
  expect(String(error)).toContain(", and one of them waits for the caller; what was changed stays: ")
}))
it.effect("BEH-BR-157, 322: `timeout` limits the wait for the plugins of a list, and with \"undo\" one that is late is taken back", () => Effect.gen(function* () {
  const { host } = yield* closable(), up = yield* Deferred.make<void>(), list = [{ plugin: rising("b", B, Deferred.await(up)) }]
  const call = yield* fork(host.reconcile("shop", list, { timeout: "1 second" }))
  yield* pass("1 second")
  const late = failureOf(yield* Fiber.join(call))
  expect(late).toMatchObject({ _tag: "ListNotApplied", waited: "timeout", inactive: [{ ...id("b"), state: "starting" }] })
  expect(String(late)).toContain(", and the time to wait is up")
  expect(states(yield* host.snapshot)).toEqual({ b: "starting" })
  yield* host.plugin("b").remove({ drain: 0, onDrainTimeout: "revoke" })
  const whole = yield* fork(host.reconcile("shop", list, { onFailure: "undo", timeout: "1 second", drain: 0, onDrainTimeout: "revoke" }))
  yield* pass("1 second")
  expect(failureOf(yield* Fiber.join(whole))).toMatchObject({ _tag: "ApplyRolledBack", failed: [{ ...id("b"), reason: { _tag: "NotActive", waited: "timeout" } }], undone: [{ ...id("b"), action: "install" }] })
  expect(states(yield* host.snapshot)).toEqual({})
}))
