// Behaviours 07 and 08: replace, restart, disable and enable, seen only through the host's own members.
import { readFileSync } from "node:fs"
import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { Bridger, Plugin, type RemoveOptions } from "../src/index.js"
import { A, B, brief, C, chain, closable, D, entry, failureOf, holding, id, installed, recorder, service, settle, states } from "./support.js"

/** `service`, told apart by its version. */
const versioned = (version: string, ...args: Parameters<typeof service>): Plugin.Any => ({ ...service(...args), meta: { version } })
const broken = (name: string, provides: Plugin.Keys = []) => Plugin.define({ id: name, requires: [], provides, build: Layer.effectDiscard(Effect.fail("broken")) } as never) as Plugin.Any
const leaky = (name: string) => Plugin.define({ id: name, requires: [], provides: [A], build: Layer.effect(A, Effect.as(Effect.addFinalizer(() => Effect.die("stuck")), "x")) })
const OPERATIONS = ["remove", "replace", "restart", "disable", "enable"] as const
type Name = typeof OPERATIONS[number]
/** Calls an operation on `a`; `replace` brings version 2. */
const call = (host: Bridger.Host, name: Name, options?: RemoveOptions): Effect.Effect<void, unknown> =>
  name === "replace" ? host.replace(versioned("2", "a", A, []), options) : name === "enable" ? host.enable("a") : host[name]("a", options)

// ---- the two tables of behaviour 08, read from their single source
const ledger = readFileSync(new URL("../../../references/core/transitions.yaml", import.meta.url), "utf8")
const cell = (part: "rows" | "in-flight", row: string, operation: string) => {
  const line = ledger.slice(ledger.indexOf(`\n${part}:`)).split("\n").find((x) => x.startsWith(`  ${row}: `))!
  return new RegExp(`\\b${operation}: ([^,}]+)`).exec(line.slice(line.indexOf("{")))![1]!
}
/** A host in which `a` is in the state of the row, at rest. */
const inState = (row: string) => Effect.gen(function* () {
  const { host } = yield* closable({ concurrency: 1, drainTimeout: "1 second" }), gate = yield* Deferred.make<void>()
  if (row === "waiting") yield* host.install(service("a", A, [B]))
  if (row === "disabled") yield* host.install(service("a", A, []), { disabled: true })
  if (row === "failed") yield* host.install(broken("a", [A]))
  if (row === "active") yield* host.install(service("a", A, []))
  if (row === "starting") yield* host.install(Plugin.define({ id: "a", requires: [], provides: [A], build: Layer.effect(A, Effect.as(Deferred.await(gate), "x")) }))
  if (row === "failed-cleanup") {
    yield* host.install(leaky("a"))
    yield* host.awaitIdle()
    yield* Effect.exit(host.disable("a"))
  }
  yield* settle
  return { host, gate }
})

for (const row of ["unknown", "waiting", "starting", "active", "failed", "failed-cleanup", "disabled"]) for (const operation of OPERATIONS)
  it.effect(`BEH-BR-071: ${operation} of a plugin that is ${row}`, () => Effect.gen(function* () {
    const { gate, host } = yield* inState(row), expected = cell("rows", row, operation), before = yield* host.snapshot
    const calling = yield* Effect.forkChild(Effect.exit(call(host, operation)))
    yield* settle
    yield* Deferred.succeed(gate, undefined)
    const exit = yield* Fiber.join(calling)
    yield* host.awaitIdle()
    const after = (yield* host.snapshot).plugins[0]
    if (expected === "unknown-plugin") expect(failureOf(exit)).toMatchObject({ _tag: "UnknownPlugin", ...id("a") })
    else if (expected.startsWith("conflict:")) {
      expect(failureOf(exit)).toMatchObject({ _tag: "Conflict", ...id("a"), pending: expected.slice("conflict:".length) })
      expect(yield* host.snapshot).toEqual(before)
    } else {
      expect(exit).toEqual(Exit.void)
      if (expected === "noop") { if (row !== "starting") expect(yield* host.snapshot).toEqual(before) }
      else if (operation === "remove") expect(after).toBeUndefined()
      else if (operation === "disable") expect(after?.state).toBe("disabled")
      else if (operation === "replace") expect(after).toMatchObject({ state: row === "disabled" ? "disabled" : "active", meta: { version: "2" } })
      else expect(after?.state).toBe(row === "failed" ? "failed" : "active")
    }
  }))

for (const first of ["remove", "replace", "restart", "disable"] as const) for (const second of OPERATIONS) for (const parked of [false, true])
  it.effect(`BEH-BR-072, 074: ${second} while ${first} is ${parked ? "parked" : "in flight"}`, () => Effect.gen(function* () {
    const { host } = yield* installed([versioned("1", "a", A, [])]), gate = yield* Deferred.make<void>(), expected = cell("in-flight", first, second)
    yield* holding(host, A, gate)
    yield* settle
    const earlier = yield* Effect.forkChild(Effect.exit(call(host, first, { drain: "10 seconds" })))
    yield* settle
    if (parked) yield* TestClock.adjust("10 seconds")
    const later = yield* Effect.forkChild(Effect.exit(call(host, second, { drain: "1 minute" })))
    yield* settle
    const pending = (yield* host.inspect("a")).pending?.operation, shown = yield* entry(host, "a")
    if (expected.startsWith("conflict:")) {
      expect(failureOf(yield* Fiber.join(later))).toMatchObject({ _tag: "Conflict", ...id("a"), pending: first })
      expect([pending, shown]).toMatchObject([first, { state: "stopping", reason: first, parked }])
    } else {
      const next = { remove: "gone", replace: "starting", restart: "starting", disable: "disabled", enable: "" }[second]
      expect([pending, shown]).toMatchObject([second, { state: "stopping", reason: second, next, parked: false }])
    }
    // The stop of a call that overtook another runs under its own limit, not under what was left of the other's.
    if (expected === "supersede") yield* TestClock.adjust("30 seconds")
    yield* Deferred.succeed(gate, undefined)
    const outcome = failureOf(yield* Fiber.join(earlier))
    if (parked) expect(outcome).toMatchObject({ _tag: "DrainTimeout", leases: 1 })
    else if (expected === "supersede") expect(outcome).toMatchObject({ _tag: "Superseded", ...id("a") })
    else expect(outcome).toBeUndefined()
    if (!expected.startsWith("conflict:")) expect(yield* Fiber.join(later)).toEqual(Exit.void)
    else if (parked) return
    yield* host.awaitIdle()
    const winner = expected.startsWith("conflict:") ? first : second, after = yield* entry(host, "a")
    if (winner === "remove") expect(after).toBeUndefined()
    else expect(after).toMatchObject({ state: winner === "disable" ? "disabled" : "active", meta: { version: winner === "replace" ? "2" : "1" } })
  }))

// ---- replace
it.effect("BEH-BR-049, 051, 053: replace stops dependents first, swaps, and does not wait for the build; what is no longer provided leaves dependents waiting", () => Effect.gen(function* () {
  const log: Array<string> = []
  const { host } = yield* installed(chain(log))
  const seen = yield* recorder(host), gate = yield* Deferred.make<void>()
  yield* host.replace(Plugin.define({ id: "a", requires: [], provides: [A], build: Layer.effect(A, Effect.as(Deferred.await(gate), "new")) }))
  expect(log).toEqual(["b closed before a", "a closed"])
  expect(states(yield* host.snapshot)).toEqual({ a: "starting", b: "waiting" })
  yield* Deferred.succeed(gate, undefined)
  yield* host.awaitIdle()
  expect(yield* host.use(A, Effect.succeed)).toBe("new")
  expect(seen.map(brief).filter((e) => e.includes(">"))).toEqual(["active>stopping a operator", "active>stopping b dependency-loss", "stopping>waiting b system", "stopping>starting a system", "starting>active a system", "waiting>starting b provider-return", "starting>active b system"])
  yield* host.replace(service("a", C, []))
  expect(yield* host.awaitIdle()).toMatchObject({ plugins: [{ id: "a", state: "active", provides: ["test/C"] }, { id: "b", state: "waiting", missingServiceIds: ["test/A"] }] })
  // Its key is free again.
  yield* host.install(service("a2", A, []))
  yield* host.replace(broken("a"))
  expect(states(yield* host.awaitIdle())).toEqual({ a: "failed", b: "active", a2: "active" })
}))

it.effect("BEH-BR-050, 052: a definition that install would refuse is refused before anything stops, with the reason", () => Effect.gen(function* () {
  const log: Array<string> = []
  const { host } = yield* installed([...chain(log), service("c", C, [], log)])
  const before = yield* host.snapshot
  expect(yield* Effect.flip(host.replace(service("a", C, [])))).toMatchObject({ _tag: "ReplaceError", ...id("a"), cause: { _tag: "DuplicateProvider", serviceId: "test/C", provider: id("c") } })
  expect(yield* Effect.flip(host.replace(service("a", A, [B])))).toMatchObject({ _tag: "ReplaceError", cause: { _tag: "DependencyCycle", path: [id("a"), id("b")] } })
  expect(yield* Effect.flip(host.replace({ ...service("a", A, []), provides: [A, A] }))).toMatchObject({ _tag: "ReplaceError", cause: { _tag: "InvalidDefinition" } })
  expect(yield* Effect.flip(host.replace(service("other", D, [])))).toMatchObject({ _tag: "UnknownPlugin", ...id("other") })
  expect([yield* host.snapshot, log]).toEqual([before, []])
}))

it.effect("BEH-BR-050, 080: while a replace is in flight or parked nobody can take what either definition provides, or close a cycle through it; a cascade frees it", () => Effect.gen(function* () {
  const { host } = yield* installed([service("base", C, []), service("a", A, [C])]), gate = yield* Deferred.make<void>()
  yield* holding(host, A, gate)
  yield* settle
  const next: Plugin.Any = service("a", B, [D])
  expect(yield* Effect.flip(host.replace(next, { drain: "1 second" }).pipe(Effect.forkChild, Effect.tap(() => Effect.andThen(settle, TestClock.adjust("1 second"))), Effect.flatMap(Fiber.join)))).toMatchObject({ _tag: "DrainTimeout" })
  expect(yield* entry(host, "a")).toMatchObject({ state: "stopping", reason: "replace", next: "waiting", parked: true, provides: ["test/A"] })
  for (const key of [A, B]) expect(yield* Effect.flip(host.install(service("x", key as typeof A, [])))).toMatchObject({ _tag: "DuplicateProvider", provider: id("a") })
  expect(yield* Effect.flip(host.install(service("x", D, [B])))).toMatchObject({ _tag: "DependencyCycle", path: [id("x"), id("a")] })
  const removing = yield* Effect.forkChild(host.remove("base"))
  yield* settle
  expect(yield* entry(host, "a")).toMatchObject({ reason: "dependency-loss", next: "waiting", parked: false })
  yield* host.install(service("x", B, []))
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(removing)
  expect(yield* host.awaitIdle()).toMatchObject({ plugins: [{ id: "a", state: "waiting", provides: ["test/A"] }, { id: "x", state: "active" }] })
}))

it.effect("BEH-BR-054, 058, 060: restart and disable keep the plugin's own config, replace drops it", () => Effect.gen(function* () {
  const built: Array<unknown> = []
  const { host } = yield* closable({ config: () => Effect.succeed("source") })
  const def = Plugin.define({ id: "a", requires: [], provides: [], config: Schema.String, build: Layer.effectDiscard(Effect.map(Plugin.Config<string>(), ({ value }) => { built.push(value) })) })
  yield* host.install(def, { config: "own" })
  yield* host.awaitIdle()
  yield* host.restart("a")
  yield* host.awaitIdle()
  yield* host.disable("a")
  yield* host.enable("a")
  yield* host.awaitIdle()
  yield* host.replace(def)
  yield* host.awaitIdle()
  expect(built).toEqual(["own", "own", "own", "source"])
}))

it.effect("BEH-BR-055, 071: a failed cleanup stops every operation, keeps the old definition, and leaves only remove", () => Effect.gen(function* () {
  for (const operation of ["replace", "restart", "disable"] as const) {
    const { host } = yield* installed([leaky("a")])
    expect(yield* Effect.flip(call(host, operation))).toMatchObject({ _tag: "CleanupError", ...id("a"), causes: [{ message: "stuck" }] })
    expect(yield* entry(host, "a")).toMatchObject({ state: "failed", failure: { phase: "cleanup" } })
    expect((yield* entry(host, "a"))?.meta).toBeUndefined()
    yield* host.remove("a")
  }
}))

// ---- builds that run
it.effect("BEH-BR-054, 058, 060, 069: an operation lets a running build end, discards it whether it succeeds or fails, and goes on", () => Effect.gen(function* () {
  for (const operation of ["replace", "restart", "disable"] as const) for (const outcome of [Exit.succeed("x"), Exit.fail("late")]) {
    let builds = 0
    const { host } = yield* closable(), gate = yield* Deferred.make<string, string>()
    yield* host.install(Plugin.define({ id: "a", requires: [], provides: [A], build: Layer.effect(A, Effect.suspend(() => ++builds === 1 ? Deferred.await(gate) : Effect.succeed("again"))) }))
    const seen = yield* recorder(host), calling = yield* Effect.forkChild(call(host, operation))
    yield* settle
    expect([yield* entry(host, "a"), (yield* host.inspect("a")).pending]).toMatchObject([{ state: "starting", activation: 1 }, { operation }])
    yield* Deferred.done(gate, outcome)
    yield* Fiber.join(calling)
    yield* host.awaitIdle()
    yield* settle
    const start = operation === "disable" ? [] : ["starting>active a system"]
    const landing = Exit.isSuccess(outcome) ? ["starting>stopping a operator", operation === "disable" ? "stopping>disabled a system" : "stopping>starting a system"]
      : operation === "disable" ? ["starting>disabled a system"] : ["starting>waiting a system", "waiting>starting a system"]
    expect(seen.map(brief).filter((e) => e.includes(">"))).toEqual([...landing, ...start])
    expect(builds).toBe(operation === "restart" ? 2 : 1)
  }
}))

it.effect("BEH-BR-069: an operation that overtakes one which waits for a build takes its place", () => Effect.gen(function* () {
  const { gate, host } = yield* inState("starting")
  const restarts = yield* Effect.forkChild(Effect.exit(Effect.all([host.restart("a"), host.restart("a")], { concurrency: 2, mode: "result" })))
  yield* settle
  const disabling = yield* Effect.forkChild(host.disable("a"))
  yield* settle
  expect(yield* Fiber.join(restarts)).toMatchObject(Exit.succeed([{ failure: { _tag: "Superseded" } }, { failure: { _tag: "Superseded" } }]))
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(disabling)
  expect(states(yield* host.snapshot)).toEqual({ a: "disabled" })
}))

it.effect("BEH-BR-071: a build that is still queued is not built twice; its replacement keeps the place, or waits for what it needs", () => Effect.gen(function* () {
  const { host } = yield* closable({ concurrency: 1 }), gate = yield* Deferred.make<void>(), log: Array<string> = []
  yield* host.install(Plugin.define({ id: "slow", requires: [], provides: [], build: Layer.effectDiscard(Deferred.await(gate)) }))
  yield* host.install(service("a", A, []))
  const before = yield* host.snapshot
  yield* host.restart("a")
  expect(yield* host.snapshot).toEqual(before)
  yield* host.replace(versioned("2", "a", A, [], log))
  expect(yield* entry(host, "a")).toMatchObject({ state: "starting", activation: 2, meta: { version: "2" } })
  yield* host.replace(versioned("3", "a", A, [B], log))
  expect(yield* entry(host, "a")).toMatchObject({ state: "waiting", missingServiceIds: ["test/B"] })
  yield* host.replace(versioned("4", "a", A, [C], log))
  expect(yield* entry(host, "a")).toMatchObject({ state: "waiting", missingServiceIds: ["test/C"], meta: { version: "4" } })
  yield* Deferred.succeed(gate, undefined)
}))

it.effect("BEH-BR-039, 049: a new definition does not inherit the failures of the old one", () => Effect.gen(function* () {
  const { host } = yield* closable({ staleFailureLimit: 1 }), gate = yield* Deferred.make<void, string>()
  yield* host.install(service("c", C, []))
  yield* host.install(Plugin.define({ id: "a", requires: [C], provides: [], build: Layer.effectDiscard(Deferred.await(gate)) }))
  yield* settle
  const removing = yield* Effect.forkChild(host.remove("c"))
  yield* settle
  yield* Deferred.fail(gate, "late")
  yield* Fiber.join(removing)
  expect(yield* entry(host, "a")).toMatchObject({ state: "waiting", flapping: { discardedFailures: 1 } })
  yield* host.replace(service("a", A, [C]))
  expect(yield* entry(host, "a")).not.toHaveProperty("flapping")
}))

// ---- disable and enable
it.effect("BEH-BR-060, 061, 062: a disabled plugin makes room for another provider, and is enabled only when that one has gone", () => Effect.gen(function* () {
  const { host } = yield* installed(chain())
  yield* host.disable("a")
  expect(yield* host.snapshot).toMatchObject({ plugins: [{ id: "a", state: "disabled" }, { id: "b", state: "waiting" }] })
  yield* host.replace(versioned("2", "a", A, [B]))
  yield* host.install(service("a2", A, []))
  expect(states(yield* host.awaitIdle())).toEqual({ a: "disabled", b: "active", a2: "active" })
  const before = yield* host.snapshot
  expect(yield* Effect.flip(host.enable("a"))).toMatchObject({ _tag: "DuplicateProvider", serviceId: "test/A", provider: id("a2") })
  expect(yield* host.snapshot).toEqual(before)
  yield* host.remove("a2")
  expect(yield* Effect.flip(host.enable("a"))).toMatchObject({ _tag: "DependencyCycle", path: [id("a"), id("b")] })
  yield* host.replace(service("a", A, []))
  yield* host.enable("a")
  expect(states(yield* host.awaitIdle())).toEqual({ a: "active", b: "active" })
}))

// ---- stops that the host began
it.effect("BEH-BR-073, 074: an operation that meets a parked stop of the host finishes it, and only then is decided", () => Effect.gen(function* () {
  for (const operation of ["replace", "restart", "disable"] as const) {
    const { host } = yield* installed([service("c", C, []), service("a", A, [C])]), gate = yield* Deferred.make<void>()
    yield* holding(host, A, gate)
    yield* settle
    const removing = yield* Effect.forkChild(Effect.exit(host.remove("c", { drain: "1 second" })))
    yield* settle
    yield* TestClock.adjust("1 second")
    yield* Fiber.join(removing)
    expect(yield* Effect.flip(host.enable("a"))).toMatchObject({ _tag: "Conflict", pending: "dependency-loss" })
    const calling = yield* Effect.forkChild(Effect.exit(operation === "replace" ? host.replace(service("a", B, [])) : call(host, operation)))
    yield* settle
    // It says what it is for now, and where the stop itself leads; nothing of the replacement is reserved yet.
    expect(yield* entry(host, "a")).toMatchObject({ state: "stopping", reason: operation, next: "waiting", parked: false })
    yield* host.install(service("b", B, []))
    yield* Deferred.succeed(gate, undefined)
    const exit = yield* Fiber.join(calling)
    if (operation === "replace") expect(failureOf(exit)).toMatchObject({ _tag: "ReplaceError", cause: { _tag: "DuplicateProvider", provider: id("b") } })
    else expect(exit).toEqual(Exit.void)
    expect(yield* entry(host, "a")).toMatchObject({ state: operation === "disable" ? "disabled" : "waiting", provides: ["test/A"] })
  }
}))

it.effect("BEH-BR-071, 074: an operation that finished the host's stop is refused when that stop leaked", () => Effect.gen(function* () {
  const { host } = yield* installed([service("c", C, []), { ...leaky("a"), requires: [C] } as Plugin.Any]), gate = yield* Deferred.make<void>()
  yield* holding(host, A, gate)
  yield* settle
  const removing = yield* Effect.forkChild(Effect.exit(host.remove("c", { drain: "1 second" })))
  yield* settle
  yield* TestClock.adjust("1 second")
  yield* Fiber.join(removing)
  const calling = yield* Effect.forkChild(Effect.flip(host.restart("a")))
  yield* settle
  yield* Deferred.succeed(gate, undefined)
  expect(yield* Fiber.join(calling)).toMatchObject({ _tag: "Conflict", pending: "cleanup-failure" })
}))

it.effect("BEH-BR-062, 073: enable waits for a stop the host runs, and is then decided by where the plugin landed", () => Effect.gen(function* () {
  const { host } = yield* installed(chain()), gate = yield* Deferred.make<void>()
  const inside = yield* Effect.forkChild(host.use(B, () => Effect.andThen(Deferred.await(gate), Effect.flip(host.enable("b")))))
  yield* settle
  const removing = yield* Effect.forkChild(host.remove("a"))
  yield* settle
  const enabling = yield* Effect.forkChild(host.enable("b"))
  yield* settle
  expect(enabling.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(gate, undefined)
  // From inside a callback of b that wait could never end.
  expect(yield* Fiber.join(inside)).toMatchObject({ _tag: "WouldDeadlock", ...id("b") })
  yield* Fiber.join(enabling)
  yield* Fiber.join(removing)
  expect(states(yield* host.snapshot)).toEqual({ b: "waiting" })
}))

it.effect("BEH-BR-074, 080: a stop that a cascade took from its operation is the host's from then on, also for the next operation", () => Effect.gen(function* () {
  const { host } = yield* installed([service("c", C, []), service("a", A, [C])]), gate = yield* Deferred.make<void>()
  yield* holding(host, A, gate)
  yield* settle
  const seen = yield* recorder(host)
  for (const step of [host.replace(service("a", B, []), { drain: "1 second" }), host.remove("c", { drain: "1 second" })]) {
    const calling = yield* Effect.forkChild(Effect.exit(step))
    yield* settle
    yield* TestClock.adjust("1 second")
    yield* Fiber.join(calling)
  }
  expect(seen.map(brief).filter((e) => e.startsWith("stop-resumed"))).toEqual(["stop-resumed a cascade ends replace"])
  const disabling = yield* Effect.forkChild(host.disable("a"))
  yield* settle
  expect(yield* entry(host, "a")).toMatchObject({ state: "stopping", reason: "disable", next: "waiting" })
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(disabling)
  expect(yield* entry(host, "a")).toMatchObject({ state: "disabled", provides: ["test/A"] })
}))

// ---- limits, callers and the end of the host
it.effect("BEH-BR-069: a scope that already closes is closed once; the operation that overtakes only changes what comes after", () => Effect.gen(function* () {
  const log: Array<string> = [], gate = yield* Deferred.make<void>()
  const { host } = yield* installed([service("a", A, [], log, Deferred.await(gate))]), seen = yield* recorder(host)
  const restarting = yield* Effect.forkChild(Effect.flip(host.restart("a")))
  yield* settle
  const disabling = yield* Effect.forkChild(host.disable("a"))
  yield* settle
  yield* Deferred.succeed(gate, undefined)
  expect(yield* Fiber.join(restarting)).toMatchObject({ _tag: "Superseded" })
  yield* Fiber.join(disabling)
  yield* settle
  expect([log, seen.map(brief)]).toEqual([["a closed"], ["active>stopping a operator", "stopping>disabled a system"]])
}))

it.effect("BEH-BR-072, 085: an operation that overtakes another drains under its own limits, dependents included", () => Effect.gen(function* () {
  const { host } = yield* installed(chain()), gate = yield* Deferred.make<void>(), log: Array<string> = []
  yield* holding(host, B, gate, log)
  yield* settle
  const restarting = yield* Effect.forkChild(Effect.flip(host.restart("a", { drain: "forever" })))
  yield* settle
  const removing = yield* Effect.forkChild(host.remove("a", { drain: "1 second", force: true }))
  yield* settle
  expect(yield* Fiber.join(restarting)).toMatchObject({ _tag: "Superseded", ...id("a") })
  yield* TestClock.adjust("1 second")
  yield* Fiber.join(removing)
  expect([log, states(yield* host.snapshot)]).toEqual([["callback interrupted"], { b: "waiting" }])
}))

it.effect("BEH-BR-067, 088: interrupting the caller ends only its wait; a caller that holds the plugin is refused", () => Effect.gen(function* () {
  const { host } = yield* installed(chain())
  for (const operation of ["replace", "restart", "disable"] as const)
    expect(yield* Effect.flip(host.use(B, () => call(host, operation)))).toMatchObject({ _tag: "WouldDeadlock", ...id("a") })
  // It would wait for nothing.
  yield* host.use(B, () => host.enable("a"))
  const gate = yield* Deferred.make<void>()
  yield* holding(host, B, gate)
  yield* settle
  const disabling = yield* Effect.forkChild(host.disable("a"))
  yield* settle
  yield* Fiber.interrupt(disabling)
  yield* Deferred.succeed(gate, undefined)
  yield* host.awaitIdle()
  expect(states(yield* host.snapshot)).toEqual({ a: "disabled", b: "waiting" })
}))

it.effect("BEH-BR-075: a closing host ends an operation in flight, starts nothing, and refuses every new one", () => Effect.gen(function* () {
  const { close, host } = yield* installed([service("a", A, []), service("off", B, [])]), gate = yield* Deferred.make<void>()
  yield* host.disable("off")
  yield* holding(host, A, gate)
  yield* settle
  const restarting = yield* Effect.forkChild(Effect.flip(host.restart("a")))
  yield* settle
  const seen = yield* recorder(host), closing = yield* Effect.forkChild(close)
  yield* settle
  expect((yield* host.snapshot).plugins).toMatchObject([{ id: "a", reason: "shutdown", next: "gone" }])
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(closing)
  yield* settle
  expect(yield* Fiber.join(restarting)).toMatchObject({ _tag: "HostClosed" })
  expect(seen.map(brief)).toEqual(["plugin-removed off", "plugin-removed a", "closed"])
  for (const operation of OPERATIONS) expect(yield* Effect.flip(call(host, operation))).toMatchObject({ _tag: "HostClosed" })
}))

it.effect("BEH-BR-024, 059: a handle restarts its own installation, also after a replace, never a later one of the same id", () => Effect.gen(function* () {
  const { host } = yield* installed([]), handle = yield* host.install(service("a", A, []))
  yield* handle.awaitActive()
  yield* host.replace(versioned("2", "a", A, []))
  yield* handle.awaitActive()
  yield* handle.restart()
  expect(yield* handle.state).toBe("starting")
  yield* handle.awaitActive()
  yield* host.remove("a")
  yield* host.install(service("a", A, []))
  expect(yield* Effect.flip(handle.restart())).toMatchObject({ _tag: "UnknownPlugin", ...id("a") })
}))
