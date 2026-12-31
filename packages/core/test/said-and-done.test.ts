// What a call says it has done, it has: a handle of another host, a list that would only take away, a change after which the plugin does not run, a stop that nobody ends (references/core CCR-BR-170).
import { expect } from "@effect/vitest"
import { Cause, Context, Deferred, Effect, Exit, Fiber, Layer, Option, Schema } from "effect"
import { NextConfig, NotActive, Plugin, RefusalList, RemovalHeldBack } from "../src/index.js"
import { A, B, broken, C, closable, D, entry, errorOf, fork, holding, id, including, installed, pass, service, settle, states } from "./support.js"
import { it } from "./watched.js"

it.effect("BEH-BR-024: a handle of another host is refused, and changes nothing in either", () => Effect.gen(function* () {
  const one = (yield* installed([service("a", A, [])])).host, two = (yield* installed([])).host, handle = yield* two.install(service("a", A, []))
  yield* handle.requireActive()
  for (const use of [() => one.plugin(handle), () => one.requireActive([handle])]) {
    const exit = yield* Effect.exit(Effect.suspend((): Effect.Effect<unknown, unknown> => { const x = use(); return Effect.isEffect(x) ? x : Effect.void }))
    expect(Exit.isFailure(exit) && String(Cause.squash(exit.cause))).toContain("was given the handle of plugin a of host")
  }
  expect([states(yield* one.snapshot), states(yield* two.snapshot)]).toEqual([{ a: "active" }, { a: "active" }])
  // Its name is one of any host.
  yield* one.plugin({ id: handle.id, realm: handle.realm }).remove()
  expect([states(yield* one.snapshot), states(yield* two.snapshot)]).toEqual([{}, { a: "active" }])
}))

const held = (name: string, is: "refused" | "still there", by: string) => ({ ...id(name), reason: new RemovalHeldBack({ ...id(name), because: { is, plugin: id(by) } }) })
it.effect("BEH-BR-156: a list keeps a plugin whose successor is refused, with what that needs, and does the rest", () => Effect.gen(function* () {
  const tuned = Plugin.fromLayer({ id: "next", requires: [], provides: [B], config: Schema.Struct({ port: Schema.Number }) }, () => Layer.succeed(B, "next")), digested = { ...service("next", B, []), meta: { version: "1.0.0", digest: "bad" } }
  const cases = [
    // Known from the registrations: the other service of it is taken.
    [{ plugin: Plugin.fromLayer({ id: "next", requires: [], provides: [B, D] }, () => Layer.mergeAll(Layer.succeed(B, "next"), Layer.succeed(D, "next"))) }, "DuplicateProvider"],
    // Known only to who is asked for it.
    [{ plugin: tuned, config: { port: "none" } }, "ConfigInvalid"],
    [{ plugin: digested }, "OperationRejected"]
  ] as const
  for (const [successor, reason] of cases) for (const onFailure of ["report", "fail"] as const) {
    const { host } = yield* closable({ config: () => Effect.succeed({}) }).pipe(Effect.provideService(RefusalList, { refused: ({ digest }) => digest === "bad" ? Option.some("revoked") : Option.none() }))
    yield* host.install(service("d", D, []))
    yield* host.reconcile("shop", [{ plugin: service("a", A, []) }, { plugin: service("old", B, [A]) }, { plugin: service("gone", C, []) }])
    const report = yield* host.reconcile("shop", [successor], { onFailure }).pipe(Effect.catchTag("ListNotApplied", (error) => Effect.succeed(error.report)))
    expect(report.rejected).toHaveLength(3)
    for (const expected of [including({ ...id("next"), reason: including({ _tag: reason }) }), held("old", "refused", "next"), held("a", "still there", "old")]) expect(report.rejected).toContainEqual(expected)
    expect(report.removed).toEqual([id("gone")])
    expect(states(yield* host.snapshot)).toEqual({ a: "active", d: "active", old: "active" })
    expect(String(report.rejected.find((x) => x.id === "old")?.reason)).toContain("plugin old was not removed: plugin next, which was to take its place, is refused")
  }
}))
it.effect("BEH-BR-156: what is kept keeps all that it needs, at any depth", () => Effect.gen(function* () {
  const { host } = yield* closable()
  yield* host.install(service("d", D, []))
  yield* host.reconcile("shop", [{ plugin: service("c", C, []) }, { plugin: service("a", A, [C]) }, { plugin: service("old", B, [A]) }])
  const both = Plugin.fromLayer({ id: "next", requires: [], provides: [B, D] }, () => Layer.mergeAll(Layer.succeed(B, "next"), Layer.succeed(D, "next")))
  const { rejected } = yield* host.reconcile("shop", [{ plugin: both }], { onFailure: "report" })
  for (const expected of [held("old", "refused", "next"), held("a", "still there", "old"), including({ ...id("c"), reason: including({ _tag: "RemovalHeldBack" }) })]) expect(rejected).toContainEqual(expected)
  expect(states(yield* host.snapshot)).toEqual({ a: "active", c: "active", d: "active", old: "active" })
}))
it.effect("BEH-BR-156: one that can come takes the place, and one that is turned off by the list is", () => Effect.gen(function* () {
  const { host } = yield* closable()
  yield* host.reconcile("shop", [{ plugin: service("old", B, []) }])
  expect(yield* host.reconcile("shop", [{ plugin: service("next", B, []) }])).toMatchObject({ removed: [id("old")], installed: [id("next")], rejected: [] })
  // Whoever writes that a plugin is off means that, whatever becomes of the others.
  yield* host.reconcile("shop", [{ plugin: service("next", B, []), disabled: true }, { plugin: Plugin.define({ id: "", provides: { b: B } }, () => Effect.succeed({ b: "x" })) }], { onFailure: "report" }).pipe(Effect.exit)
  expect(states(yield* host.snapshot)).toEqual({ next: "disabled" })
}))

const failsAt = (port: number) => Plugin.fromLayer({ id: "a", requires: [], provides: [A], config: Schema.Struct({ port: Schema.Number }) }, () => Layer.effect(A, Effect.flatMap(Plugin.Config<{ readonly port: number }>(), ({ config }) => config.port === port ? Effect.fail("no such port") : Effect.succeed("x"))))
it.effect("BEH-BR-068: a call after which the plugin is to run fails when that does not come about, and the change stays; \"report\" says nothing of it", () => Effect.gen(function* () {
  const { host } = yield* closable()
  const a = yield* host.install(failsAt(2), { config: { port: 1 } })
  yield* a.requireActive()
  const down = { _tag: "NotActive", waited: "settled", plugins: [{ ...id("a"), state: "failed" }] }
  expect(yield* errorOf(a.reconfigure(NextConfig.value({ port: 2 })))).toMatchObject(down)
  expect(yield* entry(host, "a")).toMatchObject({ state: "failed" })
  for (const call of [a.retry(), a.restart(), host.plugin("a").replace(broken("a"), { config: NextConfig.source })]) expect(yield* Effect.flip<unknown, unknown, never>(call)).toMatchObject(down)
  yield* a.disable()
  expect(yield* errorOf(a.enable())).toMatchObject(down)
  yield* a.retry({ onFailure: "report" })
  yield* host.plugin("a").replace(service("a", A, []), { config: NextConfig.source })
  // It has waited: the plugin runs when the call ends.
  expect(yield* a.state).toBe("active")
  expect(yield* errorOf(host.plugin("a").replace(service("a", A, [B]), { config: NextConfig.source }))).toMatchObject({ _tag: "NotActive", message: "plugin a waits for test/B, which nobody provides" })
  // One that is off stays as it should be.
  yield* a.disable()
  yield* a.reconfigure(NextConfig.source)
  expect(yield* a.state).toBe("disabled")
}))
it.effect("BEH-BR-068: a caller that the plugin waits for is told so instead of waiting for ever, and a close ends the wait", () => Effect.gen(function* () {
  const { close, host } = yield* installed([service("a", A, []), service("b", B, [])]), never = Plugin.fromLayer({ id: "a", requires: [B], provides: [A] }, () => Layer.effect(A, Effect.never))
  // What it needs comes back only once the caller lets it go.
  const until = yield* Deferred.make<void>(), inside = yield* fork(host.use(B, () => Effect.andThen(Deferred.await(until), errorOf(host.plugin("a").replace(service("a", A, [B]), { config: NextConfig.source })))))
  yield* settle
  const restarts = yield* fork(host.plugin("b").restart({ drain: "forever" }))
  yield* settle
  yield* Deferred.succeed(until, undefined)
  expect(yield* Fiber.join(inside)).toMatchObject(Exit.succeed({ _tag: "NotActive", waited: "deadlock" }))
  yield* Fiber.join(restarts)
  yield* host.awaitIdle()
  const waits = yield* fork(errorOf(host.plugin("a").replace(never, { config: NextConfig.source })))
  yield* settle
  expect(waits.pollUnsafe()).toBeUndefined()
  const closing = yield* fork(close)
  yield* pass("1 minute")
  expect(yield* Fiber.join(waits)).toMatchObject(Exit.succeed({ _tag: "HostClosed" }))
  yield* Fiber.join(closing)
}))
it("BEH-BR-068: the error counts what it names", () => { expect(new NotActive({ plugins: [{ ...id("a"), state: "starting" }], waited: "deadlock" }).message).toMatch(/one of them waits for the caller$/) })

it.effect("BEH-BR-074: a stop that takes the leases back ends also when a holder does not, parked, and names it", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, [])], { timeouts: { close: "5 seconds" } }), free = yield* Deferred.make<void>()
  const using = yield* fork(host.use(A, () => Effect.uninterruptible(Deferred.await(free))))
  yield* settle
  const removes = Effect.gen(function* () {
    const removal = yield* fork(errorOf(host.plugin("a").remove({ drain: "1 second", onDrainTimeout: "revoke" })))
    yield* pass("1 second")
    expect(removal.pollUnsafe()).toBeUndefined()
    yield* pass("5 seconds")
    return yield* Effect.flatten(Fiber.join(removal))
  })
  const stuck = { _tag: "DrainTimeout", leases: 1, holders: [{ of: { kind: "service", id: "test/A" }, leases: 1 }], stop: { state: "parked", because: "still-in-use" } }
  expect(yield* removes).toMatchObject(stuck)
  // It cannot go on as before, as its callers were interrupted; the same call takes the stop up again.
  expect(yield* host.plugin("a").inspect).toMatchObject({ state: "stopping", parked: true, holders: stuck.holders })
  expect(yield* removes).toMatchObject(stuck)
  yield* Deferred.succeed(free, undefined)
  yield* Fiber.join(using)
  yield* host.plugin("a").remove()
  expect(states(yield* host.snapshot)).toEqual({})
}))

it.effect("BEH-BR-074, 118: who keeps a plugin from closing is named: the application, a plugin, a listener", () => Effect.gen(function* () {
  const user = Plugin.fromLayer({ id: "user", optional: [A], requires: [], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Effect.all([Plugin.Runtime, Plugin.Optional(A)]), ([{ background }, a]) => background("reads", a.use(() => Effect.never), { onFailure: "ignore" }))))
  const { host } = yield* installed([service("a", A, []), user])
  yield* holding(host, A, yield* Deferred.make<void>())
  yield* settle
  const { holders } = yield* host.plugin("a").inspect
  for (const holder of [{ leases: 1 }, { by: id("user"), leases: 1 }]) expect(holders).toContainEqual({ of: { kind: "service", id: "test/A" }, ...holder })
  const removal = yield* fork(errorOf(host.plugin("a").remove({ drain: "1 second" })))
  yield* pass("1 second")
  const message = String(yield* Effect.flatten(Fiber.join(removal)))
  expect(message).toContain("plugin user, which uses test/A")
  expect(message).toContain("the application, which uses test/A")
}))

it.effect("BEH-BR-001, 008: `fromLayer` gives the layer its configuration, and what a build acquires is open for as long as the plugin runs", () => Effect.gen(function* () {
  const log: Array<string> = [], pool = (name: string) => Layer.effect(A, Effect.as(Effect.addFinalizer(() => Effect.sync(() => { log.push(`${name} closed`) })), name))
  const layered = Plugin.fromLayer({ id: "layered", provides: [A], config: Schema.Struct({ name: Schema.String }) }, ({ config }) => pool(config.name))
  const made = Plugin.define({ id: "made", provides: { b: B } }, () => Effect.map(Layer.build(pool("inner")), (built) => ({ b: Context.get(built, A) })))
  const { host } = yield* closable(), a = yield* host.install(layered, { config: { name: "one" } }), b = yield* host.install(made)
  yield* host.requireActive([a, b])
  expect([yield* host.useAll({ a: A, b: B }, (x) => Effect.succeed([x.a, x.b])), log]).toEqual([["one", "inner"], []])
  yield* a.reconfigure(NextConfig.value({ name: "two" }))
  expect([yield* host.use(A, Effect.succeed), log]).toEqual(["two", ["one closed"]])
  yield* b.remove()
  expect(log).toEqual(["one closed", "inner closed"])
}))
