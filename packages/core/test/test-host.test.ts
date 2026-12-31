// The host for tests: what is held, how it is stepped, the faults and the fixtures (references/core behaviour 21).
import { expect } from "@effect/vitest"
import { Arbitrary, Deferred, Effect, Exit, Fiber, Layer, Logger, Schema, Scope } from "effect"
import { TestClock } from "effect/testing"
import * as core from "../src/index.js"
import { AuditSink, Bridger, Plugin, type AuditRecord, type BridgerOptions } from "../src/index.js"
import { Fault, SteppedHost, TestHost, type PendingStep } from "../src/testing/TestHost.js"
import { A, B, C, D, because, broken, by, chain, containing, diamond, entry, errorOf, failureOf, fork, holding, id, pass, service, settle, states, the } from "./support.js"
import { closeAfter, it } from "./watched.js"

/** Closed when the test is over, with the time that this takes. */
const stepped = (options?: BridgerOptions) => Effect.gen(function* () {
  const scope = yield* Scope.make()
  yield* closeAfter(Scope.close(scope, Exit.void))
  return yield* Scope.provide(SteppedHost.make(options), scope)
})
const running = (plugins: ReadonlyArray<Plugin.Any>, options?: BridgerOptions) => Effect.gen(function* () {
  const host = yield* stepped(options)
  for (const x of plugins) yield* host.install(x, { onFailure: "report" })
  yield* host.runUntilIdle
  return host
})
const named = ({ kind, parked, plugin, waiter }: PendingStep) => `${parked ? "parked " : ""}${waiter ? `${waiter.id} waits for ` : `${kind} `}${plugin.id}`
const names = (host: SteppedHost) => Effect.map(host.pending, (steps) => steps.map(named))
/** Steps all there is, and tells what that was. */
const all = (host: SteppedHost) => Effect.gen(function* () {
  const stepped: Array<string> = []
  for (;;) {
    const before = yield* host.pending
    if (!(yield* host.step)) return stepped
    const after = yield* host.pending
    stepped.push(named(the(before.find((x) => !after.includes(x)))))
  }
})
const message = (host: SteppedHost, name: string) => Effect.map(entry(host, name), (x) => x?.state === "failed" ? `${x.failure.phase}: ${x.failure.message}` : x?.state)

it.effect("BEH-BR-178: a test that waits for what it has to step itself is told so, once, and one that steps is not", () => Effect.gen(function* () {
  const lines: Array<string> = [], logger = Logger.make(({ logLevel, message }) => { if (logLevel === "Warn") lines.push(String(message)) })
  yield* Effect.gen(function* () {
    const host = yield* stepped(), handle = yield* host.install(service("a", A, []), { onFailure: "report" })
    const waiting = yield* fork(handle.requireActive())
    yield* TestClock.withLive(Effect.sleep("4.5 seconds"))
    expect(waiting.pollUnsafe()).toBeUndefined()
    expect(lines).toEqual([containing("the test has stepped nothing for 1000 ms, and this is held until it does: build:a. Call runUntilIdle or step")])
    yield* host.runUntilIdle
    expect(Exit.isSuccess(yield* Fiber.join(waiting))).toBe(true)
    // Nothing is held any more, so there is nothing to say.
    const other = yield* stepped()
    yield* other.install(service("a", A, []), { onFailure: "report" })
    yield* other.runUntilIdle
    yield* TestClock.withLive(Effect.sleep("4.5 seconds"))
    expect(lines).toHaveLength(1)
  }).pipe(Effect.provide(Logger.layer([logger])))
}), 15_000)

// ---- the entry point
it("BEH-BR-177: the package proper has nothing of it", () => {
  expect(Object.keys(core).filter((name) => /schedul|testhost|fault|scripted|memory/i.test(name))).toEqual([])
})

// ---- steps
it.effect("BEH-BR-178: nothing goes on by itself; a step is one item, and yields whether there was one", () => Effect.gen(function* () {
  const host = yield* stepped()
  for (const x of chain()) yield* host.install(x, { onFailure: "report" })
  yield* pass("1 hour")
  expect(states(yield* host.snapshot)).toEqual({ a: "starting", b: "waiting" })
  expect(yield* host.step).toBe(true)
  expect(states(yield* host.snapshot)).toEqual({ a: "active", b: "starting" })
  expect(yield* host.step).toBe(true)
  expect(yield* host.step).toBe(false)
  expect(states(yield* host.runUntilIdle)).toEqual({ a: "active", b: "active" })
}))

it.effect("BEH-BR-034, 178: builds are held in the order in which they became ready, no more of them than have a place", () => Effect.gen(function* () {
  const host = yield* stepped({ limits: { concurrency: 2 } })
  for (const x of [service("a", A, []), service("b", B, [A]), service("c", C, []), service("d", D, [])]) yield* host.install(x, { onFailure: "report" })
  expect(yield* names(host)).toEqual(["build a", "build c"])
  expect(yield* host.stepPlugin("d")).toBe(false)
  expect(yield* host.stepPlugin("c")).toBe(true)
  expect(states(yield* host.snapshot)).toEqual({ a: "starting", b: "waiting", c: "active", d: "starting" })
  expect(yield* all(host)).toEqual(["build a", "build d", "build b"])
}))

it.effect("BEH-BR-046, 178: a cascade stops one plugin for each step, and each wait of a provider is one of its own", () => Effect.gen(function* () {
  const log: Array<string> = [], host = yield* running(chain(log)), removing = yield* fork(host.plugin("a").remove())
  expect(yield* names(host)).toEqual(["stop a", "stop b"])
  expect([yield* host.step, yield* names(host), log]).toEqual([true, ["stop b", "a waits for b"], []])
  // The wait is there, but what it waits for has not come.
  yield* host.stepPlugin("b")
  expect([yield* names(host), log]).toEqual([["a waits for b"], ["b closed before a"]])
  expect(removing.pollUnsafe()).toBeUndefined()
  expect(yield* all(host)).toEqual(["a waits for b"])
  expect(log).toEqual(["b closed before a", "a closed"])
  yield* Fiber.join(removing)
}))

it.effect("BEH-BR-178: an item says which call it is part of, or what it follows from", () => Effect.gen(function* () {
  const host = yield* stepped(), told = Effect.map(host.pending, (steps) => steps.map((x) => [named(x), x.owner, x.correlationId]))
  yield* host.install(service("a", A, []), { ...by("install-a"), onFailure: "report" })
  yield* host.install(service("b", B, [A]), { ...by("install-b"), onFailure: "report" })
  expect(yield* told).toEqual([["build a", "install", "install-a"]])
  yield* host.step
  // b could be built only now, which nobody asked for.
  expect(yield* told).toEqual([["build b", "system-start", undefined]])
  yield* host.runUntilIdle
  yield* fork(host.plugin("a").restart(by("again")))
  yield* host.stepPlugin("a")
  expect(yield* told).toEqual([["stop b", "dependency-loss", undefined], ["a waits for b", "restart", "again"]])
  yield* fork(host.plugin("b").disable(by("off")))
  expect((yield* told).at(-1)).toEqual(["b waits for b", "disable", "off"])
  yield* host.stepPlugin("b")
  yield* host.stepPlugin("b")
  expect(yield* told).toContainEqual(["build a", "restart", "again"])
  yield* host.runUntilIdle
  const closing = yield* fork(host.shutdown(by("bye")))
  expect(yield* told).toEqual([["stop a", "shutdown", "bye"]])
  yield* host.runUntilIdle
  yield* Fiber.join(closing)
}))

it.effect("BEH-BR-178: what a sink or a gate is told of a call does not change how its items read", () => Effect.gen(function* () {
  const { layer, records } = yield* TestHost.memoryAuditSink(), host = yield* Effect.provide(stepped(), layer)
  yield* host.install(service("a", A, []), { ...by("one"), onFailure: "report" })
  expect(yield* host.pending).toEqual([{ kind: "build", plugin: id("a"), owner: "install", correlationId: "one", parked: false }])
  const listing = yield* fork(host.reconcile("default", [{ plugin: service("b", B, []) }], { onFailure: "report", ...by("list") }))
  expect((yield* host.pending)[1]).toMatchObject({ plugin: id("b"), owner: "install", correlationId: "list" })
  yield* Fiber.join(listing)
  yield* host.runUntilIdle
  expect((yield* records).filter(({ phase }) => phase === "system").map(({ operation, target }) => `${operation} ${target?.id}`)).toEqual(["system-start a", "system-start b"])
}))

it.effect("BEH-BR-091, 125, 178: a broken plugin, and a child that is unmounted, stop as a consequence", () => Effect.gen(function* () {
  let kid!: core.ChildHandle, runtime!: Plugin.RuntimeShape
  const host = yield* running([Plugin.fromLayer({ id: "app", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
    runtime = yield* Plugin.Runtime
    kid = yield* runtime.install(service("kid", A, []))
  })))])
  yield* fork(kid.unmount(because("away", "done with it")))
  expect((yield* host.pending).map((x) => [named(x), x.owner, x.correlationId])).toEqual([["app waits for app/kid", "remove", undefined], ["stop app/kid", "remove", undefined]])
  yield* host.runUntilIdle
  yield* host.inject(Fault.runtimeFailure("app"))
  expect(yield* host.pending).toEqual([{ kind: "stop", plugin: id("app"), owner: "runtime-failure", parked: false }])
}))

it.effect("BEH-BR-074, 178: a stop that is overtaken before it has begun leaves one stop to step, not two", () => Effect.gen(function* () {
  const log: Array<string> = [], host = yield* running([service("a", A, [], log)])
  const disabling = yield* fork(host.plugin("a").disable()), removing = yield* fork(host.plugin("a").remove(by("gone")))
  expect(yield* host.pending).toMatchObject([{ kind: "stop", owner: "remove", correlationId: "gone" }])
  expect(failureOf(yield* Fiber.join(disabling))).toMatchObject({ _tag: "Superseded" })
  expect(yield* all(host)).toEqual(["stop a"])
  expect(log).toEqual(["a closed"])
  yield* Fiber.join(removing)
}))

it.effect("BEH-BR-080, 178: a parked stop is listed, and no step advances it", () => Effect.gen(function* () {
  const log: Array<string> = [], host = yield* running([service("a", A, [], log)]), gate = yield* Deferred.make<void>()
  yield* holding(host, A, gate)
  yield* settle
  const removing = yield* fork(host.plugin("a").remove({ drain: "1 second", onDrainTimeout: "park", ...by("first") }))
  expect(yield* host.runUntilIdle).toMatchObject({ plugins: [{ state: "stopping", parked: false }] })
  yield* pass("1 second")
  expect(failureOf(yield* Fiber.join(removing))).toMatchObject({ _tag: "DrainTimeout" })
  const parked = { kind: "stop", plugin: id("a"), owner: "remove", correlationId: "first", parked: true }
  expect([yield* host.pending, yield* host.step, yield* host.stepPlugin("a"), yield* host.pending]).toEqual([[parked], false, false, [parked]])
  // `awaitIdle` does not wait for it either.
  yield* host.awaitIdle()
  yield* Deferred.succeed(gate, undefined)
  const again = yield* fork(host.plugin("a").remove(by("second")))
  expect(yield* host.pending).toMatchObject([{ correlationId: "second", parked: false }])
  yield* host.runUntilIdle
  yield* Fiber.join(again)
  expect(log).toEqual(["a closed"])
}))

it.effect("BEH-BR-047, 178: a cleanup that runs again is a stop to step", () => Effect.gen(function* () {
  const host = yield* running([service("a", A, [])])
  yield* Effect.scoped(Effect.gen(function* () {
    yield* host.inject(Fault.stopFails("a"))
    const disabling = yield* fork(host.plugin("a").disable())
    yield* host.runUntilIdle
    expect(failureOf(yield* Fiber.join(disabling))).toMatchObject({ _tag: "CleanupError" })
  }))
  expect(yield* message(host, "a")).toBe("cleanup: injected fault: stopFails")
  const cleaning = yield* fork(host.plugin("a").retryCleanup(by("clean")))
  expect(yield* host.pending).toEqual([{ kind: "stop", plugin: id("a"), owner: "retryCleanup", correlationId: "clean", parked: false }])
  expect(states(yield* host.snapshot)).toEqual({ a: "failed" })
  yield* host.step
  yield* Fiber.join(cleaning)
  expect(states(yield* host.snapshot)).toEqual({ a: "disabled" })
}))

it.effect("BEH-BR-072, 178: a call that meets a stop of the host decides again only once its own wait is stepped", () => Effect.gen(function* () {
  const host = yield* running(chain()), removing = yield* fork(host.plugin("a").remove()), enabling = yield* fork(host.plugin("b").enable({ onFailure: "report" }))
  expect(yield* names(host)).toEqual(["stop a", "stop b", "b waits for b"])
  yield* host.stepPlugin("b")
  expect([yield* names(host), enabling.pollUnsafe()]).toEqual([["stop a", "b waits for b"], undefined])
  yield* host.stepPlugin("b")
  expect(enabling.pollUnsafe()).toBeDefined()
  yield* Fiber.interrupt(removing)
}))

it.effect("BEH-BR-049, 178: the fallback of a replace waits as an item for what becomes of the new definition", () => Effect.gen(function* () {
  const host = yield* running([service("a", A, [])])
  const replacing = yield* fork(host.plugin("a").replace(broken("a"), { configFrom: "source", rollback: service("a", A, []), ...by("swap") }))
  yield* host.step
  expect((yield* host.pending).map((x) => [named(x), x.owner, x.correlationId])).toEqual([["a waits for a", "replace", "swap"], ["build a", "replace", "swap"]])
  yield* host.step
  // It has failed, and nobody has taken its place yet.
  expect([states(yield* host.snapshot), yield* names(host)]).toEqual([{ a: "failed" }, ["a waits for a"]])
  expect(yield* all(host)).toEqual(["a waits for a", "build a"])
  expect(failureOf(yield* Fiber.join(replacing))).toMatchObject({ _tag: "ReplaceRolledBack" })
}))

it.effect("BEH-BR-125, 178: a parent that stops waits, as an item, for a child whose cleanup runs again", () => Effect.gen(function* () {
  let closing: Effect.Effect<void> = Effect.die("busy")
  const until = yield* Deferred.make<void>()
  const host = yield* running([Plugin.fromLayer({ id: "app", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Plugin.Runtime, (x) => x.install(service("kid", A, [], [], Effect.suspend(() => closing))))))])
  yield* fork(host.plugin("app/kid").disable())
  yield* host.runUntilIdle
  closing = Deferred.await(until)
  const cleaning = yield* fork(host.plugin("app/kid").retryCleanup())
  yield* host.step
  const disabling = yield* fork(host.plugin("app").disable())
  expect(yield* all(host)).toEqual(["stop app"])
  expect(yield* names(host)).toEqual(["app waits for app/kid"])
  yield* Deferred.succeed(until, undefined)
  expect(yield* all(host)).toEqual(["app waits for app/kid"])
  yield* Fiber.join(cleaning)
  yield* Fiber.join(disabling)
  expect(states(yield* host.snapshot)).toEqual({ app: "disabled" })
}))

it.effect("BEH-BR-178: a build that waits for the clock is no item, and keeps its place", () => Effect.gen(function* () {
  const host = yield* stepped({ limits: { concurrency: 1 } })
  yield* host.install(Plugin.fromLayer({ id: "slow", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.sleep("5 seconds"))), { onFailure: "report" })
  yield* host.install(service("a", A, []), { onFailure: "report" })
  expect(states(yield* host.runUntilIdle)).toEqual({ slow: "starting", a: "starting" })
  expect(yield* names(host)).toEqual([])
  yield* pass("5 seconds")
  expect(yield* names(host)).toEqual(["build a"])
}))

it.effect("BEH-BR-040, 178: awaitIdle waits until the test has stepped", () => Effect.gen(function* () {
  const host = yield* stepped()
  yield* host.install(service("a", A, []), { onFailure: "report" })
  const idle = yield* fork(host.awaitIdle())
  yield* pass("1 hour")
  expect(idle.pollUnsafe()).toBeUndefined()
  yield* host.step
  yield* Fiber.join(idle)
}))

it.effect("BEH-BR-178: runUntilIdle is bounded, and says what is left", () => Effect.gen(function* () {
  const host = yield* stepped()
  for (const x of diamond()) yield* host.install(x, { onFailure: "report" })
  const exit = yield* Effect.exit(host.runUntilIdleWith({ maxSteps: 2 }))
  expect(failureOf(exit)).toMatchObject({ message: "runUntilIdle: not idle after 2 steps; pending: build:c" })
  // As many as it takes are not too many.
  expect(states(yield* host.runUntilIdleWith({ maxSteps: 2 }))).toEqual({ a: "active", b: "active", c: "active", d: "active" })
}))

it.effect("BEH-BR-108, 178: a host whose scope ends goes on without steps, and holds nothing any more", () => Effect.gen(function* () {
  const log: Array<string> = [], scope = yield* Scope.make(), host = yield* Scope.provide(SteppedHost.make(), scope)
  for (const x of diamond(log)) yield* host.install(x, { onFailure: "report" })
  yield* host.step
  expect(yield* names(host)).toEqual(["build b", "build c"])
  yield* Scope.close(scope, Exit.void)
  expect([log.at(-1), (yield* host.snapshot).plugins]).toEqual(["a closed", []])
}))

// ---- the race of faults.test.ts, "a parked child whose removal has begun can only go, whenever the abort comes": there a count of turns has to hit the gap
/** A child whose restart gave up on a lease, and whose sub-scope has just been closed. */
const leaving = (log: Array<string>) => Effect.gen(function* () {
  let runtime!: Plugin.RuntimeShape
  const scope = yield* Scope.make(), host = yield* running([Plugin.fromLayer({ id: "app", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.map(Plugin.Runtime, (x) => { runtime = x })))], { timeouts: { drain: "5 seconds" } })
  yield* Scope.provide(runtime.install(service("kid", A, [], log)), scope)
  yield* host.runUntilIdle
  yield* holding(host, A, yield* Deferred.make<void>(), log)
  yield* settle
  const restarting = yield* fork(host.plugin("app/kid").restart({ drain: "1 second", onDrainTimeout: "park" }))
  yield* host.runUntilIdle
  yield* pass("1 second")
  expect(failureOf(yield* Fiber.join(restarting))).toMatchObject({ _tag: "DrainTimeout" })
  return { host, closing: yield* fork(Scope.close(scope, Exit.void)) }
})
const over = (host: SteppedHost, closing: Fiber.Fiber<unknown>, log: Array<string>) => Effect.gen(function* () {
  yield* host.runUntilIdle
  yield* pass("5 seconds")
  yield* host.runUntilIdle
  yield* Fiber.join(closing)
  expect(log).toEqual(["callback interrupted", "kid closed"])
  expect(states(yield* host.snapshot)).toEqual({ app: "active" })
})
it.effect("BEH-BR-074, 121: an abort between the removal of a parked child and the stop that it takes up is refused", () => Effect.gen(function* () {
  const log: Array<string> = [], { closing, host } = yield* leaving(log)
  expect(yield* names(host)).toEqual(["app waits for app/kid", "app waits for app/kid", "parked stop app/kid"])
  expect(yield* errorOf(host.plugin("app/kid").abort())).toMatchObject({ _tag: "Conflict", pending: "remove" })
  yield* over(host, closing, log)
}))
it.effect("BEH-BR-074, 121: an abort after the removal has taken the stop up is refused too", () => Effect.gen(function* () {
  const log: Array<string> = [], { closing, host } = yield* leaving(log)
  yield* host.step
  expect(yield* names(host)).toContain("stop app/kid")
  expect(yield* errorOf(host.plugin("app/kid").abort())).toMatchObject({ _tag: "Conflict", pending: "dependency-loss" })
  yield* over(host, closing, log)
}))

// ---- the same each time
const plugins = { a: service("a", A, []), b: service("b", B, [A]), c: service("c", C, [A]), d: service("d", D, [B, C]) }
const Name = Schema.Literals(["a", "b", "c", "d"])
const Script = Arbitrary.array(Arbitrary.schema(Schema.Struct({ op: Schema.Literals(["install", "remove", "disable", "enable", "restart"]), at: Name, steps: Schema.Array(Name).check(Schema.isMaxLength(3)) })), { maxLength: 16 })
const play = (script: ReadonlyArray<{ readonly op: "install" | "remove" | "disable" | "enable" | "restart"; readonly at: keyof typeof plugins; readonly steps: ReadonlyArray<string> }>) => Effect.gen(function* () {
  const scope = yield* Scope.make(), { layer, records } = yield* TestHost.memoryAuditSink(), host = yield* SteppedHost.make().pipe(Effect.provide(layer), Scope.provide(scope)), seen: Array<unknown> = []
  const on = new Map<string, boolean>(), calls: Array<Effect.Effect<void>> = []
  for (const { at, op, steps } of script) {
    const call = yield* fork<unknown, unknown, never>(op === "install" ? host.install(plugins[at], { onFailure: "report" }) : host.plugin(at)[op]())
    calls.push(Effect.asVoid(Fiber.join(call)))
    for (const x of steps) { yield* host.stepPlugin(x); seen.push(yield* host.snapshot, yield* host.pending) }
  }
  const last = yield* host.runUntilIdle, end = states(last)
  seen.push(last, yield* records)
  for (const { id, state } of last.plugins) on.set(id, state !== "disabled")
  yield* Effect.forEach(calls, (call) => call)
  yield* Scope.close(scope, Exit.void)
  return { seen, on, end }
})
it.effect.prop("BEH-BR-160, 178, 179: whatever the order of the steps, one script gives one run, and rests where a fresh host does", [Script], ([script]) => Effect.gen(function* () {
  const first = yield* play(script)
  expect((yield* play(script)).seen).toEqual(first.seen)
  const fresh = yield* Scope.make(), host = yield* Scope.provide(Bridger.make(), fresh)
  for (const [name, isOn] of first.on) yield* host.install(the(Object.values(plugins).find(({ id }) => id === name)), { disabled: !isOn })
  expect(first.end).toEqual(states(yield* host.awaitIdle()))
  yield* Scope.close(fresh, Exit.void)
}), { timeout: 60_000, arbitrary: { runs: 40, size: 16 } })

it.effect("BEH-BR-179: identifiers come from a counter of its own, from which the host draws first, or from the generator of the test", () => Effect.gen(function* () {
  const hostId = (host: SteppedHost) => Effect.map(host.snapshot, (x) => x.hostId)
  expect([yield* hostId(yield* stepped()), yield* hostId(yield* stepped())]).toEqual(["test-1", "test-1"])
  expect(yield* hostId(yield* Effect.provide(stepped(), TestHost.counterIdGenerator("other-")))).toBe("other-1")
  expect(failureOf(yield* Effect.exit(Effect.provide(stepped(), TestHost.counterIdGenerator(""))))).toMatchObject({ message: containing("prefix is empty") })
}))

it.effect("BEH-BR-177: as a layer it is the host, and the test can step it", () => Effect.gen(function* () {
  const host = yield* SteppedHost
  yield* (yield* Bridger.Host).install(service("a", A, []), { onFailure: "report" })
  expect(yield* names(host)).toHaveLength(1)
  yield* host.runUntilIdle
  expect((yield* host.snapshot).plugins).toMatchObject([{ id: "a", state: "active" }])
}).pipe(Effect.provide(SteppedHost.layer())))

// ---- faults
it.effect("BEH-BR-180: a build fails for as long as the fault lasts, also after a replace and a reconcile", () => Effect.gen(function* () {
  const host = yield* stepped(), a = service("a", A, [])
  yield* Effect.scoped(Effect.gen(function* () {
    yield* host.inject(Fault.buildFails("a"))
    yield* host.install(a, { onFailure: "report" })
    yield* host.runUntilIdle
    expect(yield* message(host, "a")).toBe("build: injected fault: buildFails")
    yield* host.plugin("a").replace(service("a", A, []), { configFrom: "source", onFailure: "report" })
    yield* host.runUntilIdle
    expect(yield* message(host, "a")).toBe("build: injected fault: buildFails")
    yield* host.reconcile("default", [{ plugin: service("b", B, []) }], { onFailure: "report" })
    expect(states(yield* host.runUntilIdle)).toEqual({ a: "failed", b: "active" })
  }))
  yield* host.plugin("a").retry({ onFailure: "report" })
  expect(states(yield* host.runUntilIdle)).toEqual({ a: "active", b: "active" })
}))

it.effect("BEH-BR-180: two faults of one kind end each with its own scope", () => Effect.gen(function* () {
  const host = yield* stepped(), first = yield* Scope.make(), fault = Fault.buildFails("a")
  yield* Scope.provide(host.inject(fault), first)
  yield* host.inject(fault)
  yield* host.install(service("a", A, []), { onFailure: "report" })
  yield* Scope.close(first, Exit.void)
  expect(states(yield* host.runUntilIdle)).toEqual({ a: "failed" })
}))

it.effect("BEH-BR-180: one definition stays one to a reconcile and to a rollback", () => Effect.gen(function* () {
  const host = yield* stepped(), list = [{ plugin: service("a", A, []) }]
  yield* host.reconcile("default", list, { onFailure: "report" })
  yield* host.runUntilIdle
  expect((yield* host.reconcile("default", list, { onFailure: "report" })).unchanged).toEqual([id("a")])
  // Only the very definition that it had brings its configuration back, without which this one cannot start.
  const configured = Plugin.fromLayer({ id: "b", requires: [], provides: [], config: Schema.Struct({ n: Schema.Finite }) }, () => Layer.empty)
  yield* host.install(configured, { config: { n: 1 }, onFailure: "report" })
  yield* host.runUntilIdle
  yield* fork(host.plugin("b").replace(broken("b"), { configFrom: "source", rollback: configured }))
  expect(states(yield* host.runUntilIdle)).toEqual({ a: "active", b: "active" })
}))

it.effect("BEH-BR-180: it holds a lease whenever the plugin is active, until that is taken back", () => Effect.gen(function* () {
  const host = yield* running([service("a", A, [])]), leases = Effect.map(host.plugin("a").inspect, (x) => x.leases)
  yield* Effect.scoped(Effect.gen(function* () {
    yield* host.inject(Fault.holdLease("a"))
    yield* host.pending
    expect(yield* leases).toBe(1)
    const restarting = yield* fork(host.plugin("a").restart({ drain: "1 second", onDrainTimeout: "revoke" }))
    yield* host.runUntilIdle
    expect(states(yield* host.snapshot)).toEqual({ a: "stopping" })
    yield* pass("1 second")
    yield* host.runUntilIdle
    yield* Fiber.join(restarting)
    expect([states(yield* host.snapshot), yield* leases]).toEqual([{ a: "active" }, 1])
  }))
  expect(yield* leases).toBe(0)
}))

it.effect("BEH-BR-180: a plugin reports itself broken once, now or when it is next active", () => Effect.gen(function* () {
  const host = yield* running([service("a", A, [])])
  yield* host.inject(Fault.runtimeFailure("a"))
  yield* host.runUntilIdle
  expect(yield* message(host, "a")).toBe("runtime: injected fault: runtimeFailure")
  yield* host.plugin("a").retry({ onFailure: "report" })
  expect(states(yield* host.runUntilIdle)).toEqual({ a: "active" })
  yield* host.inject(Fault.runtimeFailure("b"))
  yield* host.install(service("b", B, []), { onFailure: "report" })
  yield* host.runUntilIdle
  expect(yield* message(host, "b")).toBe("runtime: injected fault: runtimeFailure")
}))

it.effect("BEH-BR-180: it reaches what is installed through a realm, and only there", () => Effect.gen(function* () {
  const host = yield* stepped(), a = service("a", A, [])
  yield* host.inject(Fault.buildFails({ id: "a", realm: "tenant" }))
  const tenant = yield* host.realms.open("tenant", { isolate: [A] })
  yield* host.install(a, { onFailure: "report" })
  yield* tenant.install(a, { onFailure: "report" })
  yield* host.runUntilIdle
  expect((yield* host.snapshot).plugins.map(({ realm, state }) => `${realm} ${state}`)).toEqual(["default active", "tenant failed"])
  yield* (yield* host.realms.get("tenant")).plugin("a").replace(service("a", A, []), { configFrom: "source", rollback: a }).pipe(fork)
  yield* host.runUntilIdle
  expect((yield* host.snapshot).plugins[1]?.state).toBe("failed")
}))

it.effect("BEH-BR-180: it reaches what a plugin installs, as its child or through the host, and each fault is its own", () => Effect.gen(function* () {
  const host = yield* stepped({ timeouts: { drain: "1 second" } }), mounting = Layer.effectDiscard(Effect.gen(function* () {
    const { install } = yield* Plugin.Runtime
    yield* install(service("a", A, []))
    yield* install(service("a", A, []), { realm: "tenant" })
    yield* Effect.asVoid((yield* Bridger.Host).install(service("beside", B, []), { onFailure: "report" }))
  }))
  yield* host.realms.open("tenant", { isolate: [A] })
  yield* host.inject(Fault.holdLease({ id: "app/a", realm: "tenant" }))
  yield* host.inject(Fault.buildFails("app/a"))
  yield* host.inject(Fault.runtimeFailure("beside"))
  yield* host.install(Plugin.fromLayer({ id: "app", requires: [Bridger.Host], provides: [] }, () => mounting), { onFailure: "report" })
  yield* host.runUntilIdle
  expect((yield* host.snapshot).plugins.map((x) => `${x.realm} ${x.id} ${x.state}`)).toEqual(["default app active", "default app/a failed", "tenant app/a active", "default beside failed"])
  expect([yield* message(host, "beside"), (yield* host.plugin({ id: "app/a", realm: "tenant" }).inspect).leases]).toEqual(["runtime: injected fault: runtimeFailure", 1])
}))

it.effect("BEH-BR-180: a fault dies at its end if its plugin was never there, unless the test has failed already", () => Effect.gen(function* () {
  const host = yield* running([service("a", A, [])]), during = <X, E>(fault: Fault, then: Effect.Effect<X, E>) => Effect.exit(Effect.scoped(Effect.andThen(host.inject(fault), then)))
  for (const kind of ["buildFails", "stopFails", "holdLease", "runtimeFailure"] as const)
    expect(failureOf(yield* during(Fault[kind]("b"), Effect.void))).toMatchObject({ message: `Fault.${kind}: no plugin "b" was in realm "default" while the fault lasted` })
  // The name counts with its realm.
  expect(failureOf(yield* during(Fault.stopFails({ id: "a", realm: "tenant" }), Effect.void))).toMatchObject({ message: containing(`no plugin "a" was in realm "tenant"`) })
  expect(yield* during(Fault.buildFails("b"), Effect.fail("its own"))).toEqual(Exit.fail("its own"))
  // Whether the fault had anything to do does not matter: it was there before, or came and went, or never built.
  expect(yield* during(Fault.buildFails("a"), Effect.void)).toEqual(Exit.void)
  expect(yield* during(Fault.buildFails("b"), Effect.andThen(host.install(service("b", B, [C])), host.plugin("b").remove()))).toEqual(Exit.void)
}))

it.effect("BEH-BR-180: the next load of a lazy plugin fails, and only that one; its code is reached like that of any other", () => Effect.gen(function* () {
  let loads = 0
  const a = service("a", A, []), code = { ...a, meta: { version: "1.0.0", digest: "sha" } }
  const lazy = Plugin.lazy({ manifest: { manifestVersion: 1, id: "a", version: "1.0.0", provides: [{ serviceId: "test/A" }], requires: [] }, digest: "sha", load: Effect.sync(() => { loads++; return code }) }), host = yield* stepped()
  yield* host.inject(Fault.loadFails("a"))
  yield* host.install(lazy)
  yield* host.runUntilIdle
  expect(yield* entry(host, "a")).toMatchObject({ state: "dormant", meta: { version: "1.0.0", digest: "sha" } })
  yield* host.wake({ _tag: "OnService", serviceId: "test/A" })
  yield* host.runUntilIdle
  expect([yield* message(host, "a"), loads]).toEqual(["load: the load failed: the log has the reason", 0])
  yield* fork(host.plugin("a").retry())
  yield* host.runUntilIdle
  expect([yield* message(host, "a"), loads]).toEqual(["active", 1])
  yield* host.inject(Fault.buildFails("a"))
  yield* fork(host.plugin("a").restart())
  yield* host.runUntilIdle
  expect([yield* message(host, "a"), loads]).toEqual(["build: injected fault: buildFails", 1])
}))

it.effect("BEH-BR-003, 177: what is no definition is refused as any host refuses it", () => Effect.gen(function* () {
  const host = yield* stepped()
  expect(yield* errorOf(host.install({ ...service("a", A, []), id: "" }))).toMatchObject({ _tag: "InvalidDefinition" })
}))

// ---- fixtures
const one: AuditRecord = { schemaVersion: 1, recordId: "r", hostId: "h", auditSeq: 1, timestamp: "", actor: { id: "x", kind: "user" }, correlationId: "c", operation: "install", phase: "requested", auditDropped: 0 }
const record = (host: SteppedHost) => host.install(service("a", A, []), by("one"))
it.effect("BEH-BR-181: the sink does with each attempt what it is told, and stores a record once", () => Effect.gen(function* () {
  const how = ["fail", "die", "hang", "store-and-hang"] as const, { attempts, layer, records } = yield* TestHost.memoryAuditSink({ behave: (attempt) => how[attempt - 1] ?? "store" })
  const { record } = yield* Effect.provide(AuditSink, layer), seen: Array<unknown> = []
  for (let i = 0; i < 5; i++) {
    const writing = yield* fork(record(one))
    seen.push([writing.pollUnsafe() && Exit.isSuccess(yield* Fiber.join(writing)), (yield* records).length])
    yield* Fiber.interrupt(writing)
  }
  // The fourth has kept it, so the fifth is told that it is there.
  expect(seen).toEqual([[false, 0], [false, 0], [undefined, 0], [undefined, 1], [true, 1]])
  expect(yield* attempts).toBe(5)
}))
it.effect("BEH-BR-181, 193: another record under a known id is kept beside the first", () => Effect.gen(function* () {
  const { layer, records } = yield* TestHost.memoryAuditSink()
  yield* Effect.gen(function* () { const sink = yield* AuditSink; for (const x of [one, { ...one }, { ...one, auditSeq: 2 }]) yield* sink.record(x) }).pipe(Effect.provide(layer))
  expect((yield* records).map(({ auditSeq }) => auditSeq)).toEqual([1, 2])
}))
it.effect("BEH-BR-181: a sink that never answers has the call refused", () => Effect.gen(function* () {
  const { layer } = yield* TestHost.memoryAuditSink({ behave: () => "hang" }), host = yield* Effect.provide(stepped({ timeouts: { audit: "1 second" } }), layer), installing = yield* fork(record(host))
  yield* pass("1 second")
  expect(failureOf(yield* Fiber.join(installing))).toMatchObject({ _tag: "AuditUnavailable" })
}))
it.effect("BEH-BR-182: the gate answers as it is told, and keeps what it was asked", () => Effect.gen(function* () {
  const answers = ["allow", { refuse: "not now" }, "die", "hang"] as const
  const { layer, requests } = yield* TestHost.scriptedGate((_, index) => the(answers[index])), host = yield* Effect.provide(stepped({ timeouts: { gate: "1 second" } }), layer), seen: Array<unknown> = []
  for (const x of [service("a", A, []), service("b", B, []), service("c", C, []), service("d", D, [])]) {
    const call = yield* fork(host.install(x, { onFailure: "report" }))
    yield* pass("1 second")
    seen.push(failureOf(yield* Fiber.join(call)))
  }
  expect(seen[1]).toMatchObject({ _tag: "OperationRejected", refusal: { by: "gate", reason: "not now" } })
  expect([seen[0], seen[2], seen[3]]).toMatchObject([undefined, { _tag: "OperationRejected", refusal: { by: "host" } }, { refusal: { by: "host", reason: "gate-timeout" } }])
  expect((yield* requests).map(({ operation, target }) => `${operation} ${target?.id}`)).toEqual(["install a", "install b", "install c", "install d"])
}))
