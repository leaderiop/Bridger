// Behaviours 07 and 08: replace, restart, reconfigure, disable, enable, retry, abort and retryCleanup, seen only through the host's own members.
import { readFileSync } from "node:fs"
import { expect } from "@effect/vitest"
import { Cause, Deferred, Effect, Exit, Fiber, Layer, Option, Schema, SchemaGetter, Scope, Stream } from "effect"
import { TestClock } from "effect/testing"
import { NextConfig, Bridger, Conflict, HeldPlugins, IdGenerator, Plugin, type StopOptions } from "../src/index.js"
import { A, audit, B, brief, by, C, chain, closable, D, entry, fork, failureOf, holding, id, installed, pass, recorder, service, settle, states, broken as failing, the, errorOf, field, matching, including } from "./support.js"
import { it, plants } from "./watched.js"

/** `service`, told apart by its version. */
const versioned = (version: string, ...args: Parameters<typeof service>): Plugin.Any => ({ ...service(...args), config: Schema.String, meta: { version } })
/** Where the plugins with a configuration find it. */
const config = () => Effect.succeed("source")
/** Its configuration is read, so that any operation can bring it. */
const broken = (name: string, provides: Plugin.Keys = []): Plugin.Any => ({ ...failing(name), provides, config: Schema.String })
const leaky = (name: string) => Plugin.fromLayer({ id: name, requires: [], provides: [A] }, () => Layer.effect(A, Effect.as(Effect.addFinalizer(() => Effect.die("stuck")), "x")))
/** Provides `A`; its finalizer fails `times` times. */
const leakyFor = (name: string, times: number, log: Array<string> = []) => Plugin.fromLayer({ id: name, requires: [], provides: [A], config: Schema.String }, () => Layer.effect(A, Effect.as(Effect.addFinalizer(() => { log.push(name); return times-- > 0 ? Effect.die("busy") : Effect.void }), "x")))
const OPERATIONS = ["remove", "replace", "restart", "reconfigure", "disable", "enable", "retry", "abort", "retryCleanup"] as const
type Name = typeof OPERATIONS[number]
/** Where the stop of each leads. */
const NEXT: { readonly [N in Name]?: string } = { remove: "gone", replace: "starting", restart: "starting", reconfigure: "starting", disable: "disabled" }
/** Calls an operation on `a`, and does not wait for what comes of it; `replace` brings version 2, `reconfigure` a new value. */
const call = (host: Bridger.Host, name: Name, options?: StopOptions): Effect.Effect<void, unknown> =>
  name === "replace" ? host.plugin("a").replace(versioned("2", "a", A, []), { config: NextConfig.source, ...options, onFailure: "report" }) : name === "reconfigure" ? host.plugin("a").reconfigure(NextConfig.value("own"), { ...options, onFailure: "report" }) : name === "remove" || name === "disable" ? host.plugin("a")[name](options)
    : name === "restart" ? host.plugin("a").restart({ ...options, onFailure: "report" }) : name === "enable" || name === "retry" ? host.plugin("a")[name]({ onFailure: "report" }) : host.plugin("a")[name]()

// ---- the two tables of behaviour 08, read from their single source
const ledger = readFileSync(new URL("../../../references/core/transitions.yaml", import.meta.url), "utf8")
const cell = (part: "rows" | "in-flight", row: string, operation: string) => {
  const line = the(ledger.slice(ledger.indexOf(`\n${part}:`)).split("\n").find((x) => x.startsWith(`  ${row}: `)))
  return the(the(new RegExp(`\\b${operation}: ([^,}]+)`).exec(line.slice(line.indexOf("{"))))[1])
}
/** A host in which `a` is in the state of the row, at rest. */
const inState = (row: string) => Effect.gen(function* () {
  const { host } = yield* closable({ config, timeouts: { drain: "1 second" }, limits: { concurrency: 1 } }), gate = yield* Deferred.make<void>()
  if (row === "waiting") yield* host.install(versioned("1", "a", A, [B]))
  if (row === "disabled") yield* host.install(versioned("1", "a", A, []), { disabled: true })
  if (row === "failed") yield* host.install(broken("a", [A]))
  if (row === "active") yield* host.install(versioned("1", "a", A, []))
  if (row === "starting") yield* host.install(Plugin.fromLayer({ id: "a", requires: [], provides: [A], config: Schema.String }, () => Layer.effect(A, Effect.as(Deferred.await(gate), "x"))))
  if (row === "failed-cleanup") {
    yield* host.install(leakyFor("a", 1))
    yield* host.awaitIdle()
    yield* Effect.exit(host.plugin("a").disable())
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
      if (row !== "starting") expect(yield* host.snapshot).toEqual(before)
    } else {
      expect(Exit.asVoid(exit)).toEqual(Exit.void)
      if (expected === "noop") { if (row !== "starting") expect(yield* host.snapshot).toEqual(before) }
      else if (operation === "remove") expect(after).toBeUndefined()
      else if (operation === "disable" || operation === "retryCleanup") expect(after?.state).toBe("disabled")
      else if (operation === "replace") expect(after).toMatchObject({ state: row === "disabled" ? "disabled" : "active", meta: { version: "2" } })
      else {
        expect(after?.state).toBe(row === "starting" || operation === "enable" ? "active" : row)
        // It did run again.
        const old = before.plugins[0]
        if (old && "activation" in old && after && "activation" in after) expect(after.activation).toBeGreaterThan(the(old.activation))
      }
    }
  }))

for (const first of ["remove", "replace", "restart", "reconfigure", "disable"] as const) for (const second of OPERATIONS) for (const parked of [false, true])
  it.effect(`BEH-BR-072, 074: ${second} while ${first} is ${parked ? "parked" : "in flight"}`, () => Effect.gen(function* () {
    const { host } = yield* installed([versioned("1", "a", A, [])], { config, timeouts: { drain: "10 seconds" } }), gate = yield* Deferred.make<void>()
    const legal = cell("in-flight", first, second), expected = legal !== "abort-if-parked" ? legal : parked ? "abort" : `conflict:${first}`
    yield* holding(host, A, gate)
    yield* settle
    const earlier = yield* Effect.forkChild(Effect.exit(call(host, first, { drain: "10 seconds", onDrainTimeout: "park" })))
    yield* settle
    if (parked) yield* TestClock.adjust("10 seconds")
    const later = yield* Effect.forkChild(Effect.exit(call(host, second, { drain: "1 minute", onDrainTimeout: "park" })))
    yield* settle
    const pending = (yield* host.plugin("a").inspect).pending?.operation, shown = yield* entry(host, "a")
    if (expected.startsWith("conflict:")) {
      expect(failureOf(yield* Fiber.join(later))).toMatchObject({ _tag: "Conflict", ...id("a"), pending: first })
      expect([pending, shown]).toMatchObject([first, { state: "stopping", reason: first, parked }])
    } else if (expected === "abort") expect([pending, shown]).toMatchObject([undefined, { state: "active", activation: 1 }])
    else {
      const next = NEXT[second], current = expected === "supersede" ? second : first
      expect([pending, shown]).toMatchObject([current, { state: "stopping", reason: current, next, parked: false }])
    }
    // The stop of a call that overtook another runs under its own limit, not under what was left of the other's.
    if (expected === "supersede") yield* TestClock.adjust("30 seconds")
    yield* Deferred.succeed(gate, undefined)
    const outcome = failureOf(yield* Fiber.join(earlier))
    if (parked) expect(outcome).toMatchObject({ _tag: "DrainTimeout", leases: 1 })
    else if (expected === "supersede") expect(outcome).toMatchObject({ _tag: "Superseded", ...id("a") })
    else expect(outcome).toBeUndefined()
    if (!expected.startsWith("conflict:")) expect(Exit.asVoid(yield* Fiber.join(later))).toEqual(Exit.void)
    else if (parked) return
    yield* host.awaitIdle()
    if (expected === "abort") return expect(yield* entry(host, "a")).toMatchObject({ state: "active", activation: 1, meta: { version: "1" } })
    const winner = expected.startsWith("conflict:") ? first : second, after = yield* entry(host, "a")
    if (winner === "remove") expect(after).toBeUndefined()
    else expect(after).toMatchObject({ state: winner === "disable" ? "disabled" : "active", meta: { version: winner === "replace" ? "2" : "1" } })
  }))

// ---- replace
it.effect("BEH-BR-049, 051, 053: replace stops dependents first, swaps, and does not wait for the build; what is no longer provided leaves dependents waiting", () => Effect.gen(function* () {
  const log: Array<string> = []
  const { host } = yield* installed(chain(log))
  const seen = yield* recorder(host), gate = yield* Deferred.make<void>()
  yield* host.plugin("a").replace(Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.as(Deferred.await(gate), "new"))), { onFailure: "report" })
  expect(log).toEqual(["b closed before a", "a closed"])
  expect(states(yield* host.snapshot)).toEqual({ a: "starting", b: "waiting" })
  yield* Deferred.succeed(gate, undefined)
  yield* host.awaitIdle()
  expect(yield* host.use(A, Effect.succeed)).toBe("new")
  expect(seen.map(brief).filter((e) => e.includes(">"))).toEqual(["active>stopping a operator", "active>stopping b dependency-loss", "stopping>waiting b system", "stopping>starting a system", "starting>active a system", "waiting>starting b provider-return", "starting>active b system"])
  yield* host.plugin("a").replace(service("a", C, []), { config: NextConfig.source, onFailure: "report" })
  expect(yield* host.awaitIdle()).toMatchObject({ plugins: [{ id: "a", state: "active", provides: ["test/C"] }, { id: "b", state: "waiting", missingServiceIds: ["test/A"] }] })
  // Its key is free again.
  yield* host.install(service("a2", A, []))
  yield* host.plugin("a").replace(failing("a"), { config: NextConfig.source, onFailure: "report" })
  expect(states(yield* host.awaitIdle())).toEqual({ a: "failed", b: "active", a2: "active" })
}))

it.effect("BEH-BR-050, 052: a definition that install would refuse is refused before anything stops, with the reason", () => Effect.gen(function* () {
  const log: Array<string> = []
  const { host } = yield* installed([...chain(log), service("c", C, [], log)])
  const before = yield* host.snapshot
  expect(yield* Effect.flip(host.plugin("a").replace(service("a", C, []), { config: NextConfig.source }))).toMatchObject({ _tag: "DuplicateProvider", serviceId: "test/C", provider: id("c") })
  expect(yield* Effect.flip(host.plugin("a").replace(service("a", A, [B]), { config: NextConfig.source }))).toMatchObject({ _tag: "DependencyCycle", path: [id("a"), id("b")] })
  expect(yield* Effect.flip(host.plugin("a").replace({ ...service("a", A, []), provides: [A, A] }, { config: NextConfig.source }))).toMatchObject({ _tag: "InvalidDefinition" })
  expect(yield* Effect.flip(host.plugin("other").replace(service("other", D, []), { config: NextConfig.source }))).toMatchObject({ _tag: "UnknownPlugin", ...id("other") })
  expect([yield* host.snapshot, log]).toEqual([before, []])
}))

it.effect("BEH-BR-050, 080: while a replace is in flight or parked nobody can take what either definition provides, or close a cycle through it; a cascade frees it", () => Effect.gen(function* () {
  const { host } = yield* installed([service("base", C, []), service("a", A, [C])]), gate = yield* Deferred.make<void>()
  yield* holding(host, A, gate)
  yield* settle
  const next: Plugin.Any = service("a", B, [D])
  expect(yield* Effect.flip(host.plugin(next).replace(next, { config: NextConfig.source, drain: "1 second", onDrainTimeout: "park" }).pipe(Effect.forkChild, Effect.tap(() => Effect.andThen(settle, TestClock.adjust("1 second"))), Effect.flatMap(Fiber.join)))).toMatchObject({ _tag: "DrainTimeout" })
  expect(yield* entry(host, "a")).toMatchObject({ state: "stopping", reason: "replace", next: "waiting", parked: true, provides: ["test/A"] })
  for (const key of [A, B]) expect(yield* Effect.flip(host.install(service<A | B>("x", key, [])))).toMatchObject({ _tag: "DuplicateProvider", provider: id("a") })
  expect(yield* Effect.flip(host.install(service("x", D, [B])))).toMatchObject({ _tag: "DependencyCycle", path: [id("x"), id("a")] })
  const removing = yield* Effect.forkChild(host.plugin("base").remove())
  yield* settle
  // The removal may still be undone, and then the replace is there to be taken up.
  expect(yield* entry(host, "a")).toMatchObject({ reason: "replace", next: "waiting", parked: true })
  expect(yield* Effect.flip(host.install(service("x", B, [])))).toMatchObject({ _tag: "DuplicateProvider", provider: id("a") })
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(removing)
  yield* host.install(service("x", B, []))
  expect(yield* host.awaitIdle()).toMatchObject({ plugins: [{ id: "a", state: "waiting", provides: ["test/A"] }, { id: "x", state: "active" }] })
}))

it.effect("BEH-BR-049: replace gives the handle of the installation, which stays the same", () => Effect.gen(function* () {
  const { host } = yield* installed([]), first = yield* host.install(service("a", A, []))
  const second = yield* host.plugin("a").replace(service("a", A, []), { config: NextConfig.source, rollback: service("a", A, []) })
  yield* second.requireActive()
  yield* first.remove()
  expect(second).toMatchObject(id("a"))
  expect(yield* second.state).toBe("uninstalled")
  yield* host.install(service("a", A, []))
  expect(yield* Effect.flip(second.remove())).toMatchObject({ _tag: "UnknownPlugin" })
}))

it.effect("BEH-BR-054, 058, 060: restart and disable keep the plugin's own config, replace drops it", () => Effect.gen(function* () {
  const built: Array<unknown> = []
  const { host } = yield* closable({ config: () => Effect.succeed("source") })
  const def = Plugin.fromLayer({ id: "a", requires: [], provides: [], config: Schema.String }, () => Layer.effectDiscard(Effect.map(Plugin.Config<string>(), ({ config: value }) => { built.push(value) })))
  yield* host.install(def, { config: "own" })
  yield* host.awaitIdle()
  yield* host.plugin("a").restart()
  yield* host.awaitIdle()
  yield* host.plugin("a").disable()
  yield* host.plugin("a").enable()
  yield* host.awaitIdle()
  yield* host.plugin(def).replace(def, { config: NextConfig.source })
  yield* host.awaitIdle()
  expect(built).toEqual(["own", "own", "own", "source"])
}))

it.effect("BEH-BR-055, 071: a failed cleanup stops every operation, keeps the old definition, and leaves only remove", () => Effect.gen(function* () {
  for (const operation of ["replace", "restart", "reconfigure", "disable"] as const) {
    const { host } = yield* installed([{ ...leaky("a"), config: Schema.String }], { config })
    expect(yield* Effect.flip(call(host, operation))).toMatchObject({ _tag: "CleanupError", ...id("a"), causes: [{ message: "stuck" }] })
    expect(yield* entry(host, "a")).toMatchObject({ state: "failed", failure: { phase: "cleanup" } })
    expect((yield* entry(host, "a"))?.meta).toBeUndefined()
    yield* host.plugin("a").remove()
  }
}))

// ---- builds that run
it.effect("BEH-BR-054, 058, 060, 069: an operation lets a running build end, discards it whether it succeeds or fails, and goes on", () => Effect.gen(function* () {
  for (const operation of ["replace", "restart", "reconfigure", "disable"] as const) for (const outcome of [Exit.succeed("x"), Exit.fail("late")]) {
    let builds = 0
    const { host } = yield* closable({ config }), gate = yield* Deferred.make<string, string>()
    yield* host.install(Plugin.fromLayer({ id: "a", requires: [], provides: [A], config: Schema.String }, () => Layer.effect(A, Effect.suspend(() => ++builds === 1 ? Deferred.await(gate) : Effect.succeed("again")))))
    const seen = yield* recorder(host), calling = yield* Effect.forkChild(call(host, operation))
    yield* settle
    expect([yield* entry(host, "a"), (yield* host.plugin("a").inspect).pending]).toMatchObject([{ state: "starting", activation: 1 }, { operation }])
    yield* Deferred.done(gate, outcome)
    yield* Fiber.join(calling)
    yield* host.awaitIdle()
    yield* settle
    const start = operation === "disable" ? [] : ["starting>active a system"]
    const landing = Exit.isSuccess(outcome) ? ["starting>stopping a operator", operation === "disable" ? "stopping>disabled a system" : "stopping>starting a system"]
      : operation === "disable" ? ["starting>disabled a system"] : ["starting>waiting a system", "waiting>starting a system"]
    expect(seen.map(brief).filter((e) => e.includes(">"))).toEqual([...landing, ...start])
    expect(builds).toBe(operation === "restart" || operation === "reconfigure" ? 2 : 1)
  }
}))

it.effect("BEH-BR-069: an operation that overtakes one which waits for a build takes its place", () => Effect.gen(function* () {
  const { gate, host } = yield* inState("starting")
  const restarts = yield* Effect.forkChild(Effect.exit(Effect.all([host.plugin("a").restart(), host.plugin("a").restart()], { concurrency: 2, mode: "result" })))
  yield* settle
  const disabling = yield* Effect.forkChild(host.plugin("a").disable())
  yield* settle
  expect(yield* Fiber.join(restarts)).toMatchObject(Exit.succeed([{ failure: { _tag: "Superseded" } }, { failure: { _tag: "Superseded" } }]))
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(disabling)
  expect(states(yield* host.snapshot)).toEqual({ a: "disabled" })
}))

it.effect("BEH-BR-071: a build that is still queued is not built twice; its replacement keeps the place, or waits for what it needs", () => Effect.gen(function* () {
  const { host } = yield* closable({ limits: { concurrency: 1 } }), gate = yield* Deferred.make<void>(), log: Array<string> = []
  yield* host.install(Plugin.fromLayer({ id: "slow", requires: [], provides: [] }, () => Layer.effectDiscard(Deferred.await(gate))))
  yield* host.install(service("a", A, []))
  const before = yield* host.snapshot
  yield* host.plugin("a").restart({ onFailure: "report" })
  expect(yield* host.snapshot).toEqual(before)
  yield* host.plugin("a").replace(versioned("2", "a", A, [], log), { config: NextConfig.source, onFailure: "report" })
  expect(yield* entry(host, "a")).toMatchObject({ state: "starting", activation: 2, meta: { version: "2" } })
  yield* host.plugin("a").replace(versioned("3", "a", A, [B], log), { config: NextConfig.source, onFailure: "report" })
  expect(yield* entry(host, "a")).toMatchObject({ state: "waiting", missingServiceIds: ["test/B"] })
  yield* host.plugin("a").replace(versioned("4", "a", A, [C], log), { config: NextConfig.source, onFailure: "report" })
  expect(yield* entry(host, "a")).toMatchObject({ state: "waiting", missingServiceIds: ["test/C"], meta: { version: "4" } })
  yield* Deferred.succeed(gate, undefined)
}))

it.effect("BEH-BR-039, 049: a new definition does not inherit the failures of the old one", () => Effect.gen(function* () {
  const { host } = yield* closable({ limits: { staleFailureLimit: 1 } }), gate = yield* Deferred.make<void, string>()
  yield* host.install(service("c", C, []))
  yield* host.install(Plugin.fromLayer({ id: "a", requires: [C], provides: [] }, () => Layer.effectDiscard(Deferred.await(gate))))
  yield* settle
  const removing = yield* Effect.forkChild(host.plugin("c").remove())
  yield* settle
  yield* Deferred.fail(gate, "late")
  yield* Fiber.join(removing)
  expect(yield* entry(host, "a")).toMatchObject({ state: "waiting", flapping: { discardedFailures: 1 } })
  yield* host.plugin("a").replace(service("a", A, [C]), { config: NextConfig.source, onFailure: "report" })
  expect(yield* entry(host, "a")).not.toHaveProperty("flapping")
}))

// ---- disable and enable
it.effect("BEH-BR-060, 061, 062: a disabled plugin makes room for another provider, and is enabled only when that one has gone", () => Effect.gen(function* () {
  const { host } = yield* installed(chain())
  yield* host.plugin("a").disable()
  expect(yield* host.snapshot).toMatchObject({ plugins: [{ id: "a", state: "disabled" }, { id: "b", state: "waiting" }] })
  yield* host.plugin("a").replace(versioned("2", "a", A, [B]), { config: NextConfig.source })
  yield* host.install(service("a2", A, []))
  expect(states(yield* host.awaitIdle())).toEqual({ a: "disabled", b: "active", a2: "active" })
  const before = yield* host.snapshot
  expect(yield* Effect.flip(host.plugin("a").enable())).toMatchObject({ _tag: "DuplicateProvider", serviceId: "test/A", provider: id("a2") })
  expect(yield* host.snapshot).toEqual(before)
  yield* host.plugin("a2").remove()
  expect(yield* Effect.flip(host.plugin("a").enable())).toMatchObject({ _tag: "DependencyCycle", path: [id("a"), id("b")] })
  yield* host.plugin("a").replace(service("a", A, []), { config: NextConfig.source })
  yield* host.plugin("a").enable()
  expect(states(yield* host.awaitIdle())).toEqual({ a: "active", b: "active" })
}))

// ---- stops that the host began
it.effect("BEH-BR-073, 074: an operation that meets a parked stop of the host finishes it, and only then is decided", () => Effect.gen(function* () {
  for (const operation of ["replace", "restart", "disable"] as const) {
    const { host } = yield* installed([service("c", C, []), service("a", A, [C])]), gate = yield* Deferred.make<void>()
    yield* holding(host, A, gate)
    yield* settle
    const removing = yield* Effect.forkChild(Effect.exit(host.plugin("c").remove({ drain: "1 second", onDrainTimeout: "park" })))
    yield* settle
    yield* TestClock.adjust("1 second")
    yield* Fiber.join(removing)
    for (const starts of ["enable", "retry", "retryCleanup", "abort"] as const) expect(yield* errorOf(host.plugin("a")[starts]())).toMatchObject({ _tag: "Conflict", pending: "dependency-loss" })
    const calling = yield* Effect.forkChild(Effect.exit(operation === "replace" ? host.plugin("a").replace(service("a", B, []), { config: NextConfig.source, onFailure: "report" }) : call(host, operation)))
    yield* settle
    // It says what it is for now, and where the stop itself leads; nothing of the replacement is reserved yet.
    expect(yield* entry(host, "a")).toMatchObject({ state: "stopping", reason: operation, next: "waiting", parked: false })
    yield* host.install(service("b", B, []))
    yield* Deferred.succeed(gate, undefined)
    const exit = yield* Fiber.join(calling)
    if (operation === "replace") expect(failureOf(exit)).toMatchObject({ _tag: "DuplicateProvider", provider: id("b") })
    else expect(exit).toEqual(Exit.void)
    expect(yield* entry(host, "a")).toMatchObject({ state: operation === "disable" ? "disabled" : "waiting", provides: ["test/A"] })
  }
}))

it.effect("BEH-BR-071, 074: an operation that finished the host's stop is refused when that stop leaked", () => Effect.gen(function* () {
  const { host } = yield* installed([service("c", C, []), { ...leaky("a"), requires: [C] }]), gate = yield* Deferred.make<void>()
  yield* holding(host, A, gate)
  yield* settle
  const removing = yield* Effect.forkChild(Effect.exit(host.plugin("c").remove({ drain: "1 second", onDrainTimeout: "park" })))
  yield* settle
  yield* TestClock.adjust("1 second")
  yield* Fiber.join(removing)
  const calling = yield* Effect.forkChild(Effect.flip(host.plugin("a").restart()))
  yield* settle
  yield* Deferred.succeed(gate, undefined)
  expect(yield* Fiber.join(calling)).toMatchObject({ _tag: "Conflict", pending: "cleanup-failure" })
}))

it.effect("BEH-BR-062, 073: enable waits for a stop the host runs, and is then decided by where the plugin landed", () => Effect.gen(function* () {
  const { host } = yield* installed(chain()), gate = yield* Deferred.make<void>()
  const inside = yield* Effect.forkChild(host.use(B, () => Effect.andThen(Deferred.await(gate), Effect.flip(host.plugin("b").enable({ onFailure: "report" })))))
  yield* settle
  const removing = yield* Effect.forkChild(host.plugin("a").remove())
  yield* settle
  const enabling = yield* Effect.forkChild(host.plugin("b").enable({ onFailure: "report" }))
  yield* settle
  expect(enabling.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(gate, undefined)
  // From inside a callback of b that wait could never end.
  expect(yield* Fiber.join(inside)).toMatchObject({ _tag: "WouldDeadlock", ...id("b") })
  yield* Fiber.join(enabling)
  yield* Fiber.join(removing)
  expect(states(yield* host.snapshot)).toEqual({ b: "waiting" })
}))

it.effect("BEH-BR-074, 080: a provider's stop that comes to nothing leaves a parked operation alone; one that a cascade began is the host's, also for the next operation", () => Effect.gen(function* () {
  const { host } = yield* installed([service("c", C, []), service("a", A, [C])]), gate = yield* Deferred.make<void>()
  yield* holding(host, A, gate)
  yield* settle
  const removal = host.plugin("c").remove({ drain: "1 second", onDrainTimeout: "park" })
  yield* parks(host.plugin("a").replace(service("a", B, []), { config: NextConfig.source, drain: "1 second", onDrainTimeout: "park" }))
  yield* parks(removal)
  expect(yield* host.plugin("a").inspect).toMatchObject({ parked: true, pending: { operation: "replace" } })
  yield* host.plugin("c").abort()
  yield* host.plugin("a").abort()
  yield* parks(removal)
  const disabling = yield* Effect.forkChild(host.plugin("a").disable())
  yield* settle
  expect(yield* entry(host, "a")).toMatchObject({ state: "stopping", reason: "disable", next: "waiting" })
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(disabling)
  expect(yield* entry(host, "a")).toMatchObject({ state: "disabled", provides: ["test/A"] })
}))

// ---- retry
it.effect("BEH-BR-056, 057, 099: retry builds a failed plugin again, or lets it wait, with the configuration of now and its own config kept", () => Effect.gen(function* () {
  let broken = true
  const built: Array<unknown> = []
  const { host } = yield* closable()
  yield* host.install(service("b", B, []))
  yield* host.install(Plugin.fromLayer({ id: "a", requires: [B], provides: [A], config: Schema.String }, () => Layer.effect(A, Effect.gen(function* () {
    built.push((yield* Plugin.Config<string>()).config)
    return broken ? yield* Effect.fail("down") : "x"
  }))), { config: "own" })
  yield* host.awaitIdle()
  const seen = yield* recorder(host)
  yield* host.plugin("a").retry({ onFailure: "report" })
  expect(states(yield* host.awaitIdle())).toEqual({ a: "failed", b: "active" })
  yield* host.plugin("b").remove()
  yield* host.plugin("a").retry({ onFailure: "report" })
  expect(yield* entry(host, "a")).toMatchObject({ state: "waiting", missingServiceIds: ["test/B"] })
  broken = false
  yield* host.install(service("b", B, []))
  expect(states(yield* host.awaitIdle())).toEqual({ a: "active", b: "active" })
  expect(built).toEqual(["own", "own", "own"])
  expect(seen.map(brief).filter((e) => e.startsWith("failed>"))).toEqual(["failed>starting a operator", "failed>waiting a operator"])
}))

it.effect("BEH-BR-056, 073: retry waits for a stop the host runs, except from inside the plugin", () => Effect.gen(function* () {
  const { host } = yield* installed(chain()), gate = yield* Deferred.make<void>()
  const inside = yield* Effect.forkChild(host.use(B, () => Effect.andThen(Deferred.await(gate), Effect.all([Effect.flip(host.plugin("b").retry({ onFailure: "report" })), Effect.flip(host.plugin("b").abort())]))))
  yield* settle
  const removing = yield* Effect.forkChild(host.plugin("a").remove())
  yield* settle
  const retrying = yield* Effect.forkChild(host.plugin("b").retry({ onFailure: "report" }))
  yield* settle
  expect(retrying.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(gate, undefined)
  // `abort` never waits, and only the operation that began the cascade can be taken back.
  expect(yield* Fiber.join(inside)).toMatchObject([{ _tag: "WouldDeadlock", ...id("b") }, { _tag: "Conflict", pending: "dependency-loss" }])
  yield* Fiber.join(retrying)
  yield* Fiber.join(removing)
  expect(states(yield* host.snapshot)).toEqual({ b: "waiting" })
}))

// ---- abort
/** Runs `step` until its drain of one second has expired. */
const parks = <A, E>(step: Effect.Effect<A, E>) => Effect.gen(function* () {
  const calling = yield* Effect.forkChild(Effect.exit(step))
  yield* settle
  yield* TestClock.adjust("1 second")
  expect(failureOf(yield* Fiber.join(calling))).toMatchObject({ _tag: "DrainTimeout" })
})

it.effect("BEH-BR-074: abort returns the plugin and its parked dependents to work in one revision, untouched, and nothing had closed", () => Effect.gen(function* () {
  const log: Array<string> = [], held: Array<string> = [], gate = yield* Deferred.make<void>()
  // Only d is held.
  const { host } = yield* installed([service("a", A, [], log), service("b", B, [A], log), service("d", D, [B], log), service("c", C, [A], log)])
  yield* holding(host, D, gate, held)
  yield* settle
  yield* parks(host.plugin("a").remove({ drain: "1 second", onDrainTimeout: "park" }))
  expect([log, states(yield* host.snapshot)]).toEqual([[], { a: "stopping", b: "stopping", d: "stopping", c: "stopping" }])
  const seen = yield* recorder(host)
  // A caller that holds the plugin may abort: nothing waits for it.
  yield* host.plugin("a").abort()
  yield* host.awaitIdle()
  yield* settle
  expect(seen.map(brief)).toEqual(["stop-aborted a ends remove", "stopping>active a operator", "stop-aborted b", "stopping>active b operator", "stop-aborted c", "stopping>active c operator", "stop-aborted d", "stopping>active d operator"])
  expect(new Set(seen.map((e) => e.revision)).size).toBe(1)
  expect((yield* host.snapshot).plugins).toMatchObject([{ state: "active", activation: 1 }, { state: "active", activation: 2 }, { state: "active", activation: 4 }, { state: "active", activation: 3 }])
  expect((yield* host.plugin("a").inspect).pending).toBeUndefined()
  expect([held, yield* host.use(D, Effect.succeed)]).toEqual([[], "d"])
  expect(yield* Effect.flip(host.plugin("a").abort())).toMatchObject({ _tag: "Conflict", ...id("a"), pending: "not-parked" })
  // The next stop waits for the leases that are left as if nothing had happened.
  const removing = yield* Effect.forkChild(host.plugin("a").remove({ drain: "1 minute", onDrainTimeout: "park" }))
  yield* settle
  expect(removing.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(removing)
  expect([held, log.at(-1), states(yield* host.snapshot)]).toEqual([["callback done"], "a closed", { b: "waiting", d: "waiting", c: "waiting" }])
}))

it.effect("BEH-BR-074: a dependent comes back only with the last of its providers, and an operation of its own is not taken back with them", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, []), service("b", B, []), service("d", D, [A, B])]), gate = yield* Deferred.make<void>()
  yield* holding(host, D, gate)
  yield* settle
  yield* parks(host.plugin("a").restart({ drain: "1 second", onDrainTimeout: "park" }))
  yield* parks(host.plugin("b").restart({ drain: "1 second", onDrainTimeout: "park" }))
  yield* host.plugin("a").abort()
  expect(yield* host.snapshot).toMatchObject({ plugins: [{ id: "a", state: "active" }, { id: "b", state: "stopping" }, { id: "d", state: "stopping", parked: true }] })
  yield* parks(host.plugin("d").disable({ drain: "1 second", onDrainTimeout: "park" }))
  // d would run without b.
  expect(yield* Effect.flip(host.plugin("d").abort())).toMatchObject({ _tag: "Conflict", ...id("d"), pending: "provider-stopping" })
  yield* host.plugin("b").abort()
  expect(yield* host.snapshot).toMatchObject({ plugins: [{ state: "active" }, { id: "b", state: "active" }, { id: "d", state: "stopping", reason: "disable", parked: true }] })
  yield* host.plugin("d").abort()
  expect(states(yield* host.snapshot)).toEqual({ a: "active", b: "active", d: "active" })
  yield* Deferred.succeed(gate, undefined)
}))

it.effect("BEH-BR-074: a dependent that had begun to close when its provider's stop is aborted closes, and starts again", () => Effect.gen(function* () {
  const log: Array<string> = [], gate = yield* Deferred.make<void>()
  const { host } = yield* installed([service("a", A, [], log), service("b", B, [A], log, Deferred.await(gate)), service("c", C, [A], log)])
  yield* holding(host, C, gate)
  yield* settle
  // By a call of its own: that of its provider closes nothing as long as c is held.
  const own = yield* Effect.forkChild(host.plugin("b").restart())
  yield* settle
  yield* parks(host.plugin("a").restart({ drain: "1 second", onDrainTimeout: "park" }))
  expect((yield* host.snapshot).plugins).toMatchObject([{ parked: true }, { state: "stopping", parked: false }, { parked: true }])
  yield* host.plugin("a").abort()
  expect(states(yield* host.snapshot)).toEqual({ a: "active", b: "stopping", c: "active" })
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(own)
  expect([(yield* host.awaitIdle()).plugins, log]).toMatchObject([[{ state: "active", activation: 1 }, { state: "active", activation: 4 }, { state: "active", activation: 3 }], ["b closed before a"]])
}))

it.effect("BEH-BR-050, 074: aborting a replace frees what the new definition had reserved", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, [])]), gate = yield* Deferred.make<void>()
  yield* holding(host, A, gate)
  yield* settle
  yield* parks(host.plugin("a").replace(service("a", B, []), { config: NextConfig.source, drain: "1 second", onDrainTimeout: "park" }))
  yield* host.plugin("a").abort()
  yield* host.install(service("b", B, []))
  expect(yield* host.awaitIdle()).toMatchObject({ plugins: [{ id: "a", state: "active", provides: ["test/A"] }, { id: "b", state: "active" }] })
  yield* Deferred.succeed(gate, undefined)
}))

// ---- reconfigure
const Settings = Schema.Struct({ port: Schema.Number, level: Schema.String, key: Schema.optionalKey(Schema.RedactedFromValue(Schema.String)) })
type Settings = typeof Settings.Type
/** Provides `A`; notes the port and level of every build, and of every change it is told while it runs. */
const tunable = (built: Array<string> = [], told: Array<string> = [], requires: Plugin.Keys = []): Plugin.Any => Plugin.fromLayer({ id: "a", requires, provides: [A], config: Settings, volatile: ["level", "key"] }, () => Layer.effect(A, Effect.gen(function* () {
  const { changes, current, config: value } = yield* Plugin.Config<Settings, "level" | "key">()
  built.push(`${value.port} ${(yield* current).level}`)
  yield* Effect.forkScoped(Stream.runForEach(changes, ({ level, port }) => Effect.sync(() => { told.push(`${port} ${level}`) })))
  return "x"
})))

it.effect("BEH-BR-100, 101, 102: a change in volatile fields reaches the running plugin, any other restarts it, none does nothing; the value is its own from then on", () => Effect.gen(function* () {
  const built: Array<string> = [], told: Array<string> = []
  const { host } = yield* installed([tunable(built, told), service("b", B, [A])], { config: () => Effect.succeed({ port: 1, level: "info" }) })
  const seen = yield* recorder(host), before = yield* host.snapshot
  // A lease is no obstacle, not even the caller's own: nothing stops.
  yield* host.use(A, () => host.plugin("a").reconfigure(NextConfig.value({ port: 1, level: "debug", key: "s3cret" })))
  yield* settle
  expect([yield* host.snapshot, seen.splice(0).map(brief), told]).toEqual([before, ["config-updated a level,key"], ["1 info", "1 debug"]])
  yield* host.plugin("a").reconfigure(NextConfig.value({ port: 1, level: "debug", key: "s3cret" }))
  yield* settle
  expect([yield* host.snapshot, seen]).toEqual([before, []])
  yield* host.plugin("a").restart()
  yield* host.awaitIdle()
  yield* host.plugin("a").reconfigure(NextConfig.value({ port: 2, level: "debug" }))
  yield* settle
  expect(seen.map(brief).filter((e) => e.startsWith("active>"))).toEqual(["active>stopping a operator", "active>stopping b dependency-loss", "active>stopping a operator", "active>stopping b dependency-loss"])
  yield* host.awaitIdle()
  yield* host.plugin("a").reconfigure(NextConfig.source)
  yield* host.awaitIdle()
  expect(built).toEqual(["1 info", "1 debug", "2 debug", "1 info"])
  expect(JSON.stringify(seen)).not.toContain("s3cret")
}))

it.effect("BEH-BR-100: `value` lacks the volatile fields, set or not, and stays what it was; `current` and `changes` have them", () => Effect.gen(function* () {
  class Tuned extends Schema.Class<Tuned>("Tuned")({ port: Schema.Number, rate: Schema.optionalKey(Schema.Number) }) { get address() { return `:${this.port}` } }
  const both: Array<unknown> = [], plugin = (id: string, config: Schema.Codec<unknown, unknown>, volatile?: ReadonlyArray<string>): Plugin.Any => ({ ...Plugin.fromLayer({ id, requires: [], provides: [], config }, () => Layer.effectDiscard(Effect.gen(function* () {
    const { changes, current, config: value } = yield* Plugin.Config<unknown>()
    both.push(value, yield* current, yield* Stream.runHead(changes))
  }))), ...(volatile && { volatile }) })
  const { host } = yield* closable(), Fields = Schema.Struct({ port: Schema.Number, rate: Schema.optionalKey(Schema.Number) })
  const seen = (it: Plugin.Any, config: unknown) => Effect.gen(function* () {
    yield* host.install(it, { config })
    yield* host.awaitIdle()
    return both.splice(0)
  })
  expect(yield* seen(plugin("set", Fields, ["rate"]), { port: 1, rate: 2 })).toStrictEqual([{ port: 1 }, { port: 1, rate: 2 }, Option.some({ port: 1, rate: 2 })])
  expect(yield* seen(plugin("not-set", Fields, ["rate"]), { port: 1 })).toStrictEqual([{ port: 1 }, { port: 1 }, Option.some({ port: 1 })])
  const [value, current] = yield* seen(plugin("none", Fields), { port: 1, rate: 2 })
  expect(value).toBe(current)
  // One with a class of its own keeps it.
  const [made, whole] = yield* seen(plugin("class", Tuned, ["rate"]), { port: 1, rate: 2 })
  expect([made instanceof Tuned && [made.address, Object.keys(made).includes("rate")], whole]).toEqual([[":1", false], new Tuned({ port: 1, rate: 2 })])
}))

it.effect("BEH-BR-102: a difference that no top-level field accounts for restarts; equal contents are no difference", () => Effect.gen(function* () {
  let builds = 0
  const plugin = (config: Schema.Codec<unknown, unknown>) => Plugin.fromLayer({ id: "a", requires: [], provides: [], config }, () => Layer.effectDiscard(Effect.sync(() => { builds++ })))
  // The function is another one each time it is decoded.
  const opaque = Schema.String.pipe(Schema.decodeTo(Schema.Unknown, { decode: SchemaGetter.transform(() => () => 0), encode: SchemaGetter.transform(() => "") }))
  const cases: ReadonlyArray<readonly [Schema.Codec<unknown, unknown>, unknown, unknown, number]> = [
    [Schema.String, "x", "x", 0], [Schema.String, "x", "y", 1], [Schema.Array(Schema.Number), [1, 2], [1, 2], 0], [Schema.Array(Schema.Number), [1], [1, 2], 1],
    [Schema.NullOr(Schema.Struct({ n: Schema.Number })), null, { n: 1 }, 1], [Schema.RedactedFromValue(Schema.String), "x", "x", 0], [Schema.RedactedFromValue(Schema.String), "x", "y", 1], [opaque, "x", "x", 1]
  ]
  for (const [config, first, second, restarts] of cases) {
    const { host } = yield* closable()
    yield* host.install(plugin(config), { config: first })
    yield* host.awaitIdle()
    builds = 0
    yield* host.plugin("a").reconfigure(NextConfig.value(second))
    yield* host.awaitIdle()
    expect([first, second, builds]).toEqual([first, second, restarts])
  }
}))

it.effect("BEH-BR-101, 103: a value that does not fit, or a source that fails, changes nothing, says where and never what", () => Effect.gen(function* () {
  const built: Array<string> = []
  let source: Effect.Effect<unknown, unknown> = Effect.succeed({ port: 1, level: "info" })
  const { host } = yield* closable({ config: () => source, timeouts: { build: "5 seconds" } })
  yield* host.install(tunable(built), { config: { port: 7, level: "own" } })
  const before = yield* host.awaitIdle(), seen = yield* recorder(host)
  expect(yield* Effect.flip(host.plugin("a").reconfigure(NextConfig.value({ port: "s3cret", level: "info" })))).toMatchObject({ _tag: "ConfigInvalid", ...id("a"), reason: matching(/^port: /) })
  source = Effect.fail("s3cret")
  expect(yield* Effect.flip(host.plugin("a").reconfigure(NextConfig.source))).toMatchObject({ _tag: "ConfigInvalid", reason: "the source failed" })
  source = Effect.never
  const waiting = yield* Effect.forkChild(Effect.flip(host.plugin("a").reconfigure(NextConfig.source)))
  yield* settle
  yield* TestClock.adjust("5 seconds")
  expect(yield* Fiber.join(waiting)).toMatchObject({ _tag: "ConfigInvalid", reason: "the source did not answer in 5000 ms" })
  yield* settle
  expect([yield* host.snapshot, seen.map(brief)]).toEqual([before, ["config-rejected a", "config-rejected a", "config-rejected a"]])
  expect(JSON.stringify(seen)).not.toContain("s3cret")
  yield* host.plugin("a").restart()
  yield* host.awaitIdle()
  expect(built).toEqual(["7 own", "7 own"])
}))

it.effect("BEH-BR-054, 101: a replace gives the new definition its configuration, which is checked before anything stops; without one the source counts", () => Effect.gen(function* () {
  const built: Array<string> = [], { host } = yield* closable({ config: () => Effect.succeed(port(1)) })
  yield* host.install(tunable(built), { config: port(7) })
  const before = yield* host.awaitIdle(), seen = yield* recorder(host)
  expect(yield* Effect.flip(host.plugin("a").replace(tunable(built), { config: NextConfig.value({ port: "s3cret", level: "info" }) }))).toMatchObject({ _tag: "ConfigInvalid", ...id("a"), reason: matching(/^port: /) })
  yield* settle
  expect([yield* host.snapshot, seen.map(brief)]).toEqual([before, ["config-rejected a"]])
  expect(JSON.stringify(seen)).not.toContain("s3cret")
  const given = port(8)
  const replacing = yield* fork(host.plugin("a").replace(tunable(built), { config: NextConfig.value(given) }))
  given.port = 666
  yield* Fiber.join(replacing)
  yield* host.awaitIdle()
  yield* host.plugin("a").restart()
  yield* host.awaitIdle()
  yield* host.plugin("a").replace(tunable(built), { config: NextConfig.source })
  yield* host.awaitIdle()
  yield* host.plugin("a").disable()
  yield* host.plugin("a").replace(tunable(built), { config: NextConfig.value(port(9)) })
  yield* host.plugin("a").enable()
  yield* host.awaitIdle()
  expect(built).toEqual(["7 info", "8 info", "8 info", "1 info", "9 info"])
}))

it.effect("BEH-BR-050, 054: what the source holds is checked for the new definition before anything stops, like a value that comes with the call", () => Effect.gen(function* () {
  let source: Effect.Effect<unknown, unknown> = Effect.fail("s3cret")
  const built: Array<string> = [], old = tunable(built), next = tunable(built), { host } = yield* closable({ config: () => source, timeouts: { build: "5 seconds" } })
  yield* host.install(old, { config: port(7) })
  yield* host.install(service("b", B, [A]))
  const before = yield* host.awaitIdle(), seen = yield* recorder(host)
  const refused = (reason: string) => ({ _tag: "ConfigInvalid", ...id("a"), reason })
  expect(yield* Effect.flip(host.plugin(next).replace(next, { config: NextConfig.source }))).toMatchObject(refused("the source failed"))
  // Nothing has stopped, so there is nothing to roll back.
  expect(yield* Effect.flip(host.plugin(next).replace(next, { config: NextConfig.source, rollback: old }))).toMatchObject(refused("the source failed"))
  source = Effect.succeed({ port: 1 })
  expect(yield* Effect.flip(host.plugin(next).replace(next, { config: NextConfig.source }))).toMatchObject(refused("level: Missing key"))
  // One that does not answer holds up the call alone: the old one works on.
  source = Effect.never
  const waiting = yield* fork(Effect.flip(host.plugin(next).replace(next, { config: NextConfig.source })))
  yield* pass("4 seconds")
  expect([waiting.pollUnsafe(), yield* host.use(A, Effect.succeed)]).toEqual([undefined, "x"])
  yield* pass("1 second")
  expect(yield* Fiber.join(waiting)).toMatchObject(Exit.succeed(refused("the source did not answer in 5000 ms")))
  expect([yield* host.snapshot, seen.map(brief)]).toEqual([before, seen.map(() => "config-rejected a")])
  expect([seen.length, JSON.stringify(seen).includes("s3cret")]).toEqual([4, false])
  source = Effect.succeed(port(1))
  yield* host.plugin(next).replace(next, { config: NextConfig.source })
  yield* host.awaitIdle()
  expect(built).toEqual(["7 info", "1 info"])
}))

it.effect("BEH-BR-054, 099: the build reads the source again, so a value that went bad while the old one stopped fails it, and a rollback brings back what ran", () => Effect.gen(function* () {
  const answers: Array<unknown> = [port(1), { port: "no" }], built: Array<string> = [], old = tunable(built), { host } = yield* closable({ config: () => Effect.sync(() => answers.shift()) })
  yield* host.install(old, { config: port(7) })
  yield* host.awaitIdle()
  expect(yield* Effect.flip(host.plugin("a").replace(tunable(built), { config: NextConfig.source, rollback: old }))).toMatchObject({ _tag: "ReplaceRolledBack", failure: { code: "ConfigInvalid" }, rollback: { state: "restored" } })
  yield* host.awaitIdle()
  expect(built).toEqual(["7 info", "7 info"])
}))

it.effect("BEH-BR-050, 054, 061: a disabled plugin stays disabled, so its source is read when it is enabled and not for a replace", () => Effect.gen(function* () {
  let source: Effect.Effect<unknown, unknown> = Effect.fail("not there yet")
  const built: Array<string> = [], { host } = yield* closable({ config: () => source })
  yield* host.install(tunable(built), { config: port(7), disabled: true })
  yield* host.plugin("a").replace(tunable(built), { config: NextConfig.source })
  source = Effect.succeed(port(1))
  yield* host.plugin("a").enable()
  yield* host.awaitIdle()
  expect(built).toEqual(["1 info"])
}))

it.effect("BEH-BR-049, 054: a good new version of a plugin that needs a configuration stays, and a bad one gives way to the old with what it had", () => Effect.gen(function* () {
  const built: Array<string> = [], old = tunable(built), next = tunable(built), { host } = yield* closable()
  yield* host.install(old, { config: port(1) })
  yield* host.awaitIdle()
  yield* host.plugin(next).replace(next, { config: NextConfig.value(port(2)), rollback: old })
  const bad = Plugin.fromLayer({ id: "a", requires: [], provides: [A], config: Settings }, () => Layer.effect(A, Effect.fail("no luck")))
  expect(yield* Effect.flip(host.plugin(bad).replace(bad, { config: NextConfig.value(port(3)), rollback: next }))).toMatchObject({ _tag: "ReplaceRolledBack", rollback: { state: "restored" } })
  yield* host.awaitIdle()
  expect(built).toEqual(["1 info", "2 info", "2 info"])
}))

it.effect("BEH-BR-050, 054: the new definition decodes the configuration that comes with it; what a rollback brings back is not checked again", () => Effect.gen(function* () {
  let decodes = 0
  const Counted = Schema.String.check(Schema.makeFilter(() => { decodes++; return true }))
  const old = Plugin.fromLayer({ id: "a", requires: [], provides: [A], config: Counted }, () => Layer.succeed(A, "old")), { host } = yield* closable()
  yield* host.install(old, { config: "word" })
  yield* host.awaitIdle()
  const next = tunable()
  yield* host.plugin(next).replace(next, { config: NextConfig.value(port(2)) })
  expect(states(yield* host.awaitIdle())).toEqual({ a: "active" })
  // The new one refuses what the old one took.
  expect(yield* Effect.flip(host.plugin(next).replace(next, { config: NextConfig.value("word") }))).toMatchObject({ _tag: "ConfigInvalid", ...id("a") })
  yield* host.plugin(old).replace(old, { config: NextConfig.value("word") })
  yield* host.awaitIdle()
  decodes = 0
  const bad = Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.fail("no luck")))
  expect(yield* Effect.flip(host.plugin(bad).replace(bad, { config: NextConfig.source, rollback: old }))).toMatchObject({ _tag: "ReplaceRolledBack", rollback: { state: "restored" } })
  yield* host.awaitIdle()
  expect(decodes).toBe(1) // by its build
}))

it.effect("BEH-BR-097, 101, 103: a field that the schema does not know is a mistake in a value that a call brings, at any depth; a source may hold more", () => Effect.gen(function* () {
  const Pool = Schema.Struct({ pool: Schema.optionalKey(Schema.Struct({ max: Schema.optionalKey(Schema.Number) })), labels: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)) })
  const built: Array<unknown> = [], pooled = (): Plugin.Any => Plugin.fromLayer({ id: "a", requires: [], provides: [A], config: Pool }, () => Layer.effect(A, Effect.map(Plugin.Config<typeof Pool.Type>(), ({ config: value }) => { built.push(value); return "x" })))
  const { host } = yield* closable({ config: () => Effect.succeed({ pool: { max: 1, later: "version" }, more: true }) })
  yield* host.install(pooled())
  const before = yield* host.awaitIdle(), refused = (reason: string) => ({ _tag: "ConfigInvalid", ...id("a"), reason })
  expect([built, before]).toMatchObject([[{ pool: { max: 1 } }], { plugins: [{ state: "active" }] }])
  expect(yield* Effect.flip(host.plugin("a").reconfigure(NextConfig.value({ poll: "s3cret" })))).toMatchObject(refused("poll: Unknown field"))
  expect(yield* Effect.flip(host.plugin("a").replace(pooled(), { config: NextConfig.value({ pool: { mxa: "s3cret" } }) }))).toMatchObject(refused("pool.mxa: Unknown field"))
  expect(yield* host.snapshot).toEqual(before)
  yield* host.plugin("a").reconfigure(NextConfig.value({ labels: { any: "name" } }))
  yield* host.awaitIdle()
  expect(built).toEqual([{ pool: { max: 1 } }, { labels: { any: "name" } }])
}))

it.effect("BEH-BR-097, 101: a plugin without a schema refuses a configuration instead of dropping it", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, [])]), refused = { _tag: "ConfigInvalid", ...id("a"), reason: "the plugin takes no configuration" }
  const before = yield* host.snapshot
  expect(yield* Effect.flip(host.plugin("a").reconfigure(NextConfig.value({ n: 1 })))).toMatchObject(refused)
  expect(yield* Effect.flip(host.plugin("a").replace(service("a", A, []), { config: NextConfig.value({ n: 1 }) }))).toMatchObject(refused)
  expect(yield* host.snapshot).toEqual(before)
  expect(yield* Effect.flip(host.install(service("b", B, []), { config: { n: 1 } }))).toMatchObject({ ...refused, ...id("b") })
  expect(yield* host.snapshot).toEqual(before)
}))

it.effect("BEH-BR-061, 099, 101: a plugin that waits or is disabled gets the value when it next starts; one that failed starts with it", () => Effect.gen(function* () {
  const built: Array<string> = []
  const { host } = yield* installed([tunable(built, [], [B])], { config: () => Effect.succeed({ port: 0, level: "bad" }) })
  const before = yield* host.snapshot
  yield* host.plugin("a").reconfigure(NextConfig.value({ port: 1, level: "waited" }), { onFailure: "report" })
  expect(yield* host.snapshot).toEqual(before)
  yield* host.install(service("b", B, []))
  yield* host.awaitIdle()
  yield* host.plugin("a").disable()
  yield* host.plugin("a").reconfigure(NextConfig.value({ port: 2, level: "disabled" }), { onFailure: "report" })
  expect(yield* entry(host, "a")).toMatchObject({ state: "disabled" })
  yield* host.plugin("a").enable({ onFailure: "report" })
  yield* host.awaitIdle()
  yield* host.plugin("a").reconfigure(NextConfig.source, { onFailure: "report" })
  yield* host.awaitIdle()
  expect(built).toEqual(["1 waited", "2 disabled", "0 bad"])
  yield* host.install(Plugin.fromLayer({ id: "f", requires: [], provides: [], config: Settings }, () => Layer.effectDiscard(Effect.flatMap(Plugin.Config<Settings>(), ({ config: value }) => value.level === "bad" ? Effect.fail("bad") : Effect.void))))
  expect(states(yield* host.awaitIdle())).toMatchObject({ f: "failed" })
  yield* host.plugin("f").reconfigure(NextConfig.value({ port: 1, level: "good" }), { onFailure: "report" })
  expect(states(yield* host.awaitIdle())).toMatchObject({ f: "active" })
}))

/** `a` with a callback that holds it, on a host that waits one second for it. */
const heldTunable = Effect.gen(function* () {
  const built: Array<string> = [], gate = yield* Deferred.make<void>()
  const x = yield* installed([service("c", C, []), tunable(built, [], [C])], { config: () => Effect.succeed({ port: 1, level: "info" }), timeouts: { drain: "1 second" } })
  yield* holding(x.host, A, gate)
  yield* settle
  built.length = 0
  return { ...x, built, gate, release: Effect.andThen(Deferred.succeed(gate, undefined), settle) }
})
const port = (port: number) => ({ port, level: "info" })

it.effect("BEH-BR-072: of two reconfigures the later value wins, an equal one joins; one that joins a restart gives it its value", () => Effect.gen(function* () {
  for (const [first, second, outcome, value] of [[2, 3, "Superseded", "3 info"], [2, 2, undefined, "2 info"], ["restart", 3, undefined, "3 info"], [2, "restart", undefined, "2 info"], [2, undefined, "Superseded", "1 info"]] as const) {
    const { built, host, release } = yield* heldTunable
    const step = (x: number | "restart" | undefined) => x === "restart" ? host.plugin("a").restart() : host.plugin("a").reconfigure(x === undefined ? NextConfig.source : NextConfig.value(port(x)))
    const earlier = yield* Effect.forkChild(Effect.exit(step(first)))
    yield* settle
    const later = yield* Effect.forkChild(step(second))
    yield* settle
    yield* release
    expect(failureOf(yield* Fiber.join(earlier))).toEqual(outcome && including({ _tag: outcome }))
    yield* Fiber.join(later)
    yield* host.awaitIdle()
    expect([first, second, built]).toEqual([first, second, [value]])
  }
}))

it.effect("BEH-BR-074, 080, 101: a parked reconfigure keeps its value for the restart that completes it; ended, aborted or overtaken it leaves none", () => Effect.gen(function* () {
  for (const end of ["restart", "abort", "cascade", "disable"] as const) {
    const { built, host, release } = yield* heldTunable
    yield* parks(host.plugin("a").reconfigure(NextConfig.value(port(2)), { onDrainTimeout: "park" }))
    if (end === "abort") yield* host.plugin("a").abort()
    const ending = yield* Effect.forkChild(end === "restart" ? host.plugin("a").restart({ drain: "1 minute", onDrainTimeout: "park" }) : end === "cascade" ? host.plugin("c").remove({ drain: "1 minute", onDrainTimeout: "park" }) : end === "disable" ? host.plugin("a").disable({ drain: "1 minute", onDrainTimeout: "park" }) : Effect.void)
    yield* settle
    expect((yield* host.plugin("a").inspect).pending?.operation).toBe({ restart: "reconfigure", abort: undefined, cascade: "reconfigure", disable: "disable" }[end])
    yield* release
    yield* Fiber.join(ending)
    if (end === "abort") yield* host.plugin("a").restart()
    if (end === "cascade") yield* host.install(service("c", C, []))
    yield* host.plugin("a").enable()
    yield* host.awaitIdle()
    expect([end, built]).toEqual([end, [end === "restart" ? "2 info" : "1 info"]])
  }
}))

it.effect("BEH-BR-073, 074: a reconfigure that finished the host's stop is decided by where the plugin landed", () => Effect.gen(function* () {
  const { built, host, release } = yield* heldTunable
  yield* parks(host.plugin("c").remove({ drain: "1 second", onDrainTimeout: "park" }))
  const calling = yield* Effect.forkChild(host.plugin("a").reconfigure(NextConfig.value(port(2)), { onFailure: "report" }))
  yield* settle
  expect(yield* entry(host, "a")).toMatchObject({ state: "stopping", reason: "reconfigure", next: "waiting", parked: false })
  yield* release
  yield* Fiber.join(calling)
  expect(yield* entry(host, "a")).toMatchObject({ state: "waiting" })
  yield* host.plugin("c").abort()
  yield* host.awaitIdle()
  expect(built).toEqual(["2 info"])
}))

it.effect("BEH-BR-065: a call that comes while a reconfigure still reads its source stays the later one; losing the caller lets it go on", () => Effect.gen(function* () {
  let source: Effect.Effect<unknown> = Effect.succeed(port(1))
  const built: Array<string> = [], gate = yield* Deferred.make<unknown>()
  const { close, host } = yield* closable({ config: () => source })
  yield* host.install(tunable(built))
  yield* host.awaitIdle()
  source = Deferred.await(gate)
  const reading = yield* Effect.forkChild(host.plugin("a").reconfigure(NextConfig.source, { onFailure: "report" }))
  yield* settle
  const later = yield* Effect.forkChild(host.plugin("a").reconfigure(NextConfig.value(port(3)), { onFailure: "report" })), disabling = yield* Effect.forkChild(host.plugin("a").disable())
  yield* settle
  expect([later.pollUnsafe(), disabling.pollUnsafe(), states(yield* host.snapshot)]).toEqual([undefined, undefined, { a: "active" }])
  yield* Fiber.interrupt(reading)
  yield* Fiber.join(disabling)
  expect(failureOf(yield* Fiber.await(later))).toMatchObject({ _tag: "Superseded" })
  expect(yield* entry(host, "a")).toMatchObject({ state: "disabled" })
  yield* host.plugin("a").enable({ onFailure: "report" })
  yield* settle
  const again = yield* Effect.forkChild(Effect.flip(host.plugin("a").reconfigure(NextConfig.source, { onFailure: "report" })))
  yield* settle
  const closing = yield* Effect.forkChild(close)
  yield* settle
  yield* Deferred.succeed(gate, port(4))
  yield* Fiber.join(closing)
  expect(yield* Fiber.join(again)).toMatchObject({ _tag: "HostClosed" })
}))

it.effect("BEH-BR-065, 072: a reconfigure is refused by a replace in flight; one still reading when the replace ends reads again, for the new definition", () => Effect.gen(function* () {
  let source: Effect.Effect<unknown> = Effect.succeed(port(1))
  const { host } = yield* closable({ config: () => source }), gate = yield* Deferred.make<void>(), answer = yield* Deferred.make<unknown>()
  yield* host.install(tunable())
  yield* host.awaitIdle()
  yield* holding(host, A, gate)
  yield* settle
  source = Effect.succeed("text")
  const replacing = yield* Effect.forkChild(host.plugin("a").replace(versioned("2", "a", A, []), { config: NextConfig.source, onFailure: "report" }))
  yield* settle
  expect(yield* Effect.flip(host.plugin("a").reconfigure(NextConfig.value(port(2)), { onFailure: "report" }))).toMatchObject({ _tag: "Conflict", pending: "replace" })
  source = Deferred.await(answer)
  const reading = yield* Effect.forkChild(host.plugin("a").reconfigure(NextConfig.source, { onFailure: "report" }))
  yield* settle
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(replacing)
  // This fits the new definition only.
  yield* Deferred.succeed(answer, "text")
  yield* Fiber.join(reading)
  expect(yield* host.awaitIdle()).toMatchObject({ plugins: [{ state: "active", meta: { version: "2" } }] })
}))

it.effect("BEH-BR-088: a source that calls an operation on the plugin it is read for is refused, not left waiting", () => Effect.gen(function* () {
  const refused: Array<unknown> = []
  let host: Bridger.Host | undefined
  const made = yield* closable({ config: () => host ? Effect.forEach(["enable", "restart", "reconfigure"] as const, (name) => Effect.map(errorOf(name === "reconfigure" ? the(host).plugin("a").reconfigure(NextConfig.source) : the(host).plugin("a")[name]()), (e) => { refused.push(e) })).pipe(Effect.as(port(1)), Effect.orDie) : Effect.succeed(port(1)) })
  yield* made.host.install(tunable())
  yield* made.host.awaitIdle()
  host = made.host
  yield* host.plugin("a").reconfigure(NextConfig.source)
  expect(refused).toMatchObject([1, 2, 3].map(() => ({ _tag: "WouldDeadlock", ...id("a") })))
}))

// ---- replace with a definition to roll back to
it.effect("BEH-BR-049: with a rollback, replace waits for the new build; what starts, waits or is disabled stays", () => Effect.gen(function* () {
  const { host } = yield* installed(chain()), old = service("a", A, []), gate = yield* Deferred.make<void>()
  const replacing = yield* Effect.forkChild(host.plugin("a").replace(Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.as(Deferred.await(gate), "new"))), { config: NextConfig.source, rollback: old }))
  yield* settle
  expect([replacing.pollUnsafe(), yield* entry(host, "a")]).toMatchObject([undefined, { state: "starting" }])
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(replacing)
  expect(yield* host.use(A, Effect.succeed)).toBe("new")
  // One that waits for what nobody brings has not come up either.
  const waits = yield* errorOf(host.plugin("a").replace(service("a", A, [D]), { config: NextConfig.source, rollback: old }))
  expect(waits).toMatchObject({ _tag: "ReplaceRolledBack", failure: { state: "waiting", waitsFor: [{ serviceId: "test/D" }] }, rollback: { state: "restored" }, message: "plugin a did not start and was rolled back: it waits for test/D, which nobody provides" })
  expect(states(yield* host.snapshot)).toEqual({ a: "active", b: "active" })
  // For a provider that is on its way it waits.
  const opened = yield* Deferred.make<void>(), lateD = Plugin.fromLayer({ id: "d", requires: [], provides: [D] }, () => Layer.effect(D, Effect.as(Deferred.await(opened), "d")))
  yield* host.install(lateD)
  const late = yield* Effect.forkChild(host.plugin("a").replace(service("a", A, [D]), { config: NextConfig.source, rollback: old }))
  yield* settle
  expect([late.pollUnsafe(), states(yield* host.snapshot)]).toEqual([undefined, { a: "waiting", b: "waiting", d: "starting" }])
  yield* Deferred.succeed(opened, undefined)
  yield* Fiber.join(late)
  yield* host.plugin("d").remove()
  yield* host.plugin("a").disable()
  yield* host.plugin("a").replace(broken("a"), { config: NextConfig.source, rollback: old })
  expect(states(yield* host.snapshot)).toEqual({ a: "disabled", b: "waiting" })
  // Nothing is held for a rollback any more.
  yield* host.install(service("a2", A, []))
  expect(states(yield* host.awaitIdle())).toEqual({ a: "disabled", b: "active", a2: "active" })
}))

it.effect("BEH-BR-049, 050: a failed new build brings the old definition back, with the config it had; until then nobody takes its services", () => Effect.gen(function* () {
  const built: Array<string> = [], gate = yield* Deferred.make<void, string>(), old = tunable(built)
  const { host } = yield* closable({ config: () => Effect.succeed(port(1)) })
  yield* host.install(old, { config: port(9) })
  yield* host.install(service("b", B, [A]))
  yield* host.awaitIdle()
  const seen = yield* recorder(host)
  const replacing = yield* Effect.forkChild(Effect.flip(host.plugin("a").replace(Plugin.fromLayer({ id: "a", requires: [], provides: [] }, () => Layer.effectDiscard(Deferred.await(gate))), { config: NextConfig.source, rollback: old })))
  yield* settle
  expect(yield* entry(host, "a")).toMatchObject({ state: "starting", provides: [] })
  expect(yield* Effect.flip(host.install(service("x", A, [])))).toMatchObject({ _tag: "DuplicateProvider", provider: id("a") })
  yield* Deferred.fail(gate, "no luck")
  expect(yield* Fiber.join(replacing)).toMatchObject({ _tag: "ReplaceRolledBack", ...id("a"), failure: { phase: "build", code: "BuildFailed", message: "no luck" }, message: "plugin a failed and was rolled back: no luck", rollback: { state: "restored" } })
  expect(states(yield* host.awaitIdle())).toEqual({ a: "active", b: "active" })
  expect(built).toEqual(["9 info", "9 info"])
  yield* settle
  expect(seen.map(brief).filter((e) => e.includes("> a") || / a /.test(e) && e.includes(">"))).toEqual(["active>stopping a operator", "stopping>starting a system", "starting>failed a system", "failed>starting a system", "starting>active a system"])
  // Also when it is built again, as a program does that has the old version from elsewhere.
  expect(yield* Effect.flip(host.plugin("a").replace(failing("a"), { config: NextConfig.source, rollback: tunable(built) }))).toMatchObject({ _tag: "ReplaceRolledBack", rollback: { state: "restored" } })
  expect(built.at(-1)).toBe("9 info")
}))

it.effect("BEH-BR-050, 054: a definition to roll back to that does not take the plugin's configuration is refused before anything stops", () => Effect.gen(function* () {
  const back = Plugin.fromLayer({ id: "a", requires: [], provides: [A], config: Schema.Struct({ port: Schema.Boolean }) }, () => Layer.succeed(A, "old"))
  const refused = (why: string) => ({ _tag: "ConfigInvalid", ...id("a"), reason: `the definition to roll back to does not take it: ${why}` })
  // With an audit sink it is found out before the request is recorded, without one when the call is decided.
  for (const { host } of [yield* closable(), yield* audit().wired(closable())]) {
    yield* host.install(tunable(), { config: port(9), ...by("x") })
    const before = yield* host.awaitIdle(), seen = yield* recorder(host), replace = (rollback: Plugin.Any) => errorOf(host.plugin("a").replace(failing("a"), { config: NextConfig.source, rollback, ...by("x") }))
    expect(yield* replace(back)).toMatchObject(refused("level: Unknown field; port: Expected boolean"))
    expect(yield* replace(service("a", A, []))).toMatchObject(refused("the plugin takes no configuration"))
    expect([(yield* host.snapshot).plugins, seen.map(brief)]).toEqual([before.plugins, ["config-rejected a", "config-rejected a"]])
  }
}))

it.effect("BEH-BR-049: with a rollback, replace ends once the plugins that need this one have started again, or cannot", () => Effect.gen(function* () {
  for (const [next, tag] of [[service("a", A, []), undefined], [failing("a"), "ReplaceRolledBack"]] as const) {
    let gate: Effect.Effect<void, string> = Effect.void
    const slow = Plugin.fromLayer({ id: "b", requires: [A], provides: [B] }, () => Layer.effect(B, Effect.as(Effect.suspend(() => gate), "b")))
    const { host } = yield* installed([service("a", A, []), slow, service("c", C, [B]), service("d", D, [])])
    for (const end of ["starts", "fails"] as const) {
      const open = yield* Deferred.make<void, string>()
      gate = Deferred.await(open)
      const replacing = yield* fork(host.plugin(next).replace(next, { config: NextConfig.source, rollback: service("a", A, []) }))
      yield* settle
      expect([replacing.pollUnsafe(), states(yield* host.snapshot)]).toEqual([undefined, { a: "active", b: "starting", c: "waiting", d: "active" }])
      yield* end === "starts" ? Deferred.succeed(open, undefined) : Deferred.fail(open, "no luck")
      const ended = failureOf(yield* Fiber.join(replacing))
      expect([ended && Reflect.get(Object(ended), "_tag"), states(yield* host.snapshot)]).toEqual([tag, { a: "active", b: end === "starts" ? "active" : "failed", c: end === "starts" ? "active" : "waiting", d: "active" }])
    }
  }
}))

it.effect("BEH-BR-049: the members of a group, and what needs one of them, count as what comes up after it", () => Effect.gen(function* () {
  const { host } = yield* installed([]), open = yield* Deferred.make<void>()
  const group = () => Plugin.group({ id: "a" }, [{ plugin: Plugin.fromLayer({ id: "m", requires: [], provides: [A] }, () => Layer.effect(A, Effect.as(Deferred.await(open), "m"))) }])
  yield* host.install(service("b", B, [A]))
  yield* host.install(failing("a"))
  const replacing = yield* fork(host.plugin("a").replace(failing("a"), { config: NextConfig.source, rollback: group() }))
  yield* settle
  expect(replacing.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(open, undefined)
  expect(failureOf(yield* Fiber.join(replacing))).toMatchObject({ _tag: "ReplaceRolledBack", rollback: { state: "restored" } })
  expect(new Set(Object.values(states(yield* host.snapshot)))).toEqual(new Set(["active"]))
}))

it.effect("BEH-BR-049, 088: that wait ends when its plugin stops again, and leaves out what the caller holds up", () => Effect.gen(function* () {
  let gate = Effect.void
  const slow = Plugin.fromLayer({ id: "b", requires: [A, D], provides: [B] }, () => Layer.effect(B, Effect.as(Effect.suspend(() => gate), "b"))), open = yield* Deferred.make<void>(), old = service("a", A, [])
  const { close, host } = yield* installed([old, service("d", D, []), slow])
  gate = Deferred.await(open)
  const replacing = yield* fork(host.plugin("a").replace(failing("a"), { config: NextConfig.source, rollback: old }))
  yield* settle
  expect([replacing.pollUnsafe(), states(yield* host.snapshot)]).toEqual([undefined, { a: "active", b: "starting", d: "active" }])
  yield* fork(host.plugin("a").disable())
  yield* settle
  expect(failureOf(yield* Fiber.join(replacing))).toMatchObject({ _tag: "ReplaceRolledBack", rollback: { state: "restored" } })
  yield* Deferred.succeed(open, undefined)
  yield* host.awaitIdle()
  yield* host.plugin("a").enable()
  yield* host.awaitIdle()
  yield* host.awaitIdle()
  // The stop of `d` waits for this very lease, and `b` for `d`.
  expect(yield* host.use(D, () => Effect.gen(function* () {
    yield* fork(host.plugin("d").restart({ drain: "forever" }))
    yield* settle
    return yield* errorOf(host.plugin("a").replace(failing("a"), { config: NextConfig.source, rollback: old }))
  }))).toMatchObject({ _tag: "ReplaceRolledBack", rollback: { state: "restored" } })
  yield* host.awaitIdle()
  const late = yield* Deferred.make<void>()
  gate = Deferred.await(late)
  const last = yield* fork(host.plugin("a").replace(service("a", A, []), { config: NextConfig.source, rollback: old }))
  yield* settle
  expect(last.pollUnsafe()).toBeUndefined()
  const closing = yield* fork(close)
  yield* settle
  yield* Deferred.succeed(late, undefined)
  yield* Fiber.join(closing)
  expect(failureOf(yield* Fiber.join(last))).toMatchObject({ _tag: "HostClosed" })
}))

it.effect("BEH-BR-049: a rollback that fails too, or cannot be made, is said to have failed, and is not tried again", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, [])], { config })
  expect(yield* Effect.flip(host.plugin("a").replace(broken("a", [A]), { config: NextConfig.source, rollback: broken("a", [A]) }))).toMatchObject({ _tag: "ReplaceRolledBack", message: "plugin a failed and could not be rolled back (broken): broken", rollback: { state: "failed", message: "broken" } })
  expect(states(yield* host.awaitIdle())).toEqual({ a: "failed" })
  const leaking = Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.andThen(Effect.addFinalizer(() => Effect.die("stuck")), Effect.fail("no"))))
  expect(yield* Effect.flip(host.plugin(leaking).replace(leaking, { config: NextConfig.source, rollback: service("a", A, []) }))).toMatchObject({ failure: { phase: "cleanup", causes: [{}] }, rollback: { state: "failed", message: "not possible for plugin a now: its cleanup has failed, so call `retryCleanup` or `remove` (cleanup-failure)" } })
  expect(yield* entry(host, "a")).toMatchObject({ state: "failed", failure: { phase: "cleanup" } })
}))

it.effect("BEH-BR-049: a rollback is over with the first outcome of its activation, however long its record takes and whatever follows", () => Effect.gen(function* () {
  for (const then of ["parks", "breaks", "is cleaned up"] as const) {
    const breaks = yield* Deferred.make<void>(), recorded = yield* Deferred.make<void>(), gate = yield* Deferred.make<void>()
    // The first identifier once the old definition is back is that of the record that says so.
    let isBack = false
    const next = Effect.suspend(() => {
      const waits = isBack
      isBack = false
      return Effect.as(waits ? Deferred.await(recorded) : Effect.void, crypto.randomUUID())
    })
    const old: Plugin.Any = Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.gen(function* () {
      yield* (yield* Plugin.Runtime).background("work", Effect.andThen(Deferred.await(breaks), Effect.fail("late")), { onFailure: "fail-plugin" })
      return "old"
    })))
    let times = 1
    /** Does not start, and leaks once. */
    const leaking = Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.andThen(Effect.addFinalizer(() => times-- > 0 ? Effect.die("busy") : Effect.void), Effect.fail("no"))))
    const { host } = yield* audit().wired(Effect.provideService(Effect.suspend(() => installed([old])), IdGenerator, { next }))
    yield* Effect.forkChild(Stream.runForEach(host.events, (e) => Effect.sync(() => { if (e.type === "state-changed" && e.from === "failed" && e.to === "starting") isBack = true })))
    const replacing = yield* fork(host.plugin("a").replace(failing("a"), { config: NextConfig.source, ...by("x"), rollback: then === "is cleaned up" ? leaking : old }))
    yield* settle
    expect([replacing.pollUnsafe(), states(yield* host.snapshot)]).toEqual([undefined, { a: then === "is cleaned up" ? "failed" : "active" }])
    if (then === "breaks") yield* Deferred.succeed(breaks, undefined)
    if (then === "is cleaned up") {
      yield* host.plugin("a").retryCleanup(by("y"))
      expect(states(yield* host.snapshot)).toEqual({ a: "disabled" })
    }
    if (then === "parks") {
      yield* holding(host, A, gate)
      yield* settle
      yield* fork(host.plugin("a").remove({ ...by("y"), drain: "1 second", onDrainTimeout: "park" }))
      yield* pass("1 second")
      expect(yield* entry(host, "a")).toMatchObject({ state: "stopping", parked: true })
    }
    yield* settle
    yield* Deferred.succeed(recorded, undefined)
    yield* settle
    expect([then, replacing.pollUnsafe() !== undefined]).toEqual([then, true])
    expect(failureOf(yield* Fiber.join(replacing))).toMatchObject({ _tag: "ReplaceRolledBack", rollback: { state: then === "is cleaned up" ? "failed" : "restored" } })
    yield* Deferred.succeed(gate, undefined)
  }
}))

it.effect("BEH-BR-049: a build that is discarded is no outcome yet: a replace with a rollback waits for the next one", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, [])]), gates = [yield* Deferred.make<void, string>(), yield* Deferred.make<void, string>()]
  let builds = 0
  const replacing = yield* fork(host.plugin("a").replace(Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.suspend(() => Effect.as(Deferred.await(the(gates[builds++])), "new")))), { config: NextConfig.source, rollback: service("a", A, []) }))
  const restarting = yield* fork(host.plugin("a").restart())
  yield* Deferred.succeed(the(gates[0]), undefined)
  yield* settle
  expect([builds, replacing.pollUnsafe(), states(yield* host.snapshot)]).toEqual([2, undefined, { a: "starting" }])
  yield* Deferred.fail(the(gates[1]), "no luck")
  expect(failureOf(yield* Fiber.join(replacing))).toMatchObject({ _tag: "ReplaceRolledBack", failure: { message: "no luck" }, rollback: { state: "restored" } })
  expect(failureOf(yield* Fiber.join(restarting))).toBeUndefined()
}))

it.effect("BEH-BR-050: the definition to roll back to is checked like the new one, before anything stops", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, []), service("c", C, [])]), before = yield* host.snapshot
  for (const [rollback, cause] of [[service("a", C, []), "DuplicateProvider"], [service("other", B, []), "InvalidDefinition"]] as const)
    expect(yield* Effect.flip(host.plugin("a").replace(service("a", B, []), { config: NextConfig.source, rollback }))).toMatchObject({ _tag: cause })
  expect(yield* host.snapshot).toEqual(before)
}))

it.effect("BEH-BR-049, 067: the host rolls back even without its caller, but never over what another call did meanwhile", () => Effect.gen(function* () {
  for (const other of ["none", "replace", "remove", "close"] as const) {
    const { close, host } = yield* installed([service("a", A, [])], { config }), gate = yield* Deferred.make<void, string>()
    const calling = yield* Effect.forkChild(Effect.exit(host.plugin("a").replace(Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.as(Deferred.await(gate), "x"))), { config: NextConfig.source, rollback: versioned("1", "a", A, []) })))
    yield* settle
    if (other === "none") yield* Fiber.interrupt(calling)
    const next = yield* Effect.forkChild(other === "replace" ? host.plugin("a").replace(broken("a"), { config: NextConfig.source, onFailure: "report" }) : other === "remove" ? host.plugin("a").remove() : other === "close" ? close : Effect.void)
    yield* settle
    yield* Deferred.fail(gate, "late")
    yield* Fiber.join(next)
    if (other !== "none") expect(failureOf(yield* Fiber.join(calling))).toEqual(other === "close" ? including({ _tag: "HostClosed" }) : undefined)
    if (other !== "close") yield* host.awaitIdle()
    yield* settle
    expect([other, states(yield* host.snapshot)]).toEqual([other, other === "none" ? { a: "active" } : other === "replace" ? { a: "failed" } : {}])
  }
}))

it.effect("BEH-BR-049: a replace by the same definition takes over from an earlier one, with what it says of a failure", () => Effect.gen(function* () {
  for (const [second, ends] of [[{}, { state: "failed", meta: { version: "2" } }], [{ rollback: versioned("later", "a", A, []) }, { state: "active", meta: { version: "later" } }]] as const) {
    const { host } = yield* installed([service("a", A, [])], { config }), first = yield* Deferred.make<void>(), last = yield* Deferred.make<void>()
    let builds = 0
    const next = { ...versioned("2", "a", A, []), build: Layer.effect(A, Effect.andThen(Effect.suspend(() => Deferred.await(++builds === 1 ? first : last)), Effect.fail("no luck"))) }
    const one = yield* fork(host.plugin(next).replace(next, { config: NextConfig.source, rollback: versioned("earlier", "a", A, []) }))
    const two = yield* fork(host.plugin(next).replace(next, { config: NextConfig.source, ...second }))
    yield* Deferred.succeed(first, undefined)
    yield* settle
    yield* Deferred.succeed(last, undefined)
    expect(failureOf(yield* Fiber.join(one).pipe(Effect.flatten, Effect.exit))).toBeUndefined()
    expect(failureOf(yield* Fiber.join(two).pipe(Effect.flatten, Effect.exit))).toEqual(including("rollback" in second ? { _tag: "ReplaceRolledBack", rollback: { state: "restored" } } : { _tag: "NotActive", waited: "settled" }))
    yield* host.awaitIdle()
    expect(yield* entry(host, "a")).toMatchObject(ends)
  }
}))

it.effect("BEH-BR-049, 065: a rollback that finds the plugin started by another call leaves it alone and says so", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<void>(), answer = yield* Deferred.make<unknown>()
  let builds = 0, source: Effect.Effect<unknown> = Effect.succeed("x")
  const { host } = yield* closable({ config: () => source })
  yield* host.install(versioned("1", "a", A, []))
  yield* host.awaitIdle()
  const next = { ...Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.andThen(Deferred.await(gate), Effect.suspend(() => ++builds === 1 ? Effect.fail("late") : Effect.succeed("x"))))), config: Schema.String, meta: { version: "2" } }
  const replacing = yield* Effect.forkChild(Effect.flip(host.plugin(next).replace(next, { config: NextConfig.source, rollback: versioned("1", "a", A, []) })))
  yield* settle
  source = Deferred.await(answer)
  const reading = yield* Effect.forkChild(host.plugin("a").reconfigure(NextConfig.source))
  yield* settle
  yield* Deferred.succeed(gate, undefined)
  yield* settle
  expect(yield* entry(host, "a")).toMatchObject({ state: "failed" })
  yield* Deferred.succeed(answer, "y")
  yield* Fiber.join(reading)
  expect(yield* Fiber.join(replacing)).toMatchObject({ _tag: "ReplaceRolledBack", message: "plugin a failed and could not be rolled back (another call changed the plugin first): late", rollback: { state: "failed", message: "another call changed the plugin first" } })
  expect(yield* host.awaitIdle()).toMatchObject({ plugins: [{ state: "active", meta: { version: "2" } }] })
}))

it.effect("BEH-BR-050: what a rollback would need is held exactly as long as its own call may still make it", () => Effect.gen(function* () {
  const taken = (host: Bridger.Host, key: Parameters<typeof service>[1]) => Effect.gen(function* () {
    const exit = yield* Effect.exit(host.install(service("x", key, [])))
    if (Exit.isSuccess(exit)) yield* host.plugin("x").remove({ drain: "forever" })
    return Exit.isFailure(exit)
  })
  const back = (key: Parameters<typeof service>[1]) => ({ rollback: service("a", key, []) })
  const { host } = yield* installed([service("a", A, [])])
  yield* host.plugin("a").replace(service("a", B, []), { config: NextConfig.source, ...back(A) })
  expect(yield* taken(host, A)).toBe(false)
  for (const own of [false, true]) {
    const { host } = yield* installed([service("a", B, [D])])
    // On a plugin that holds nothing both calls are decided at once, the second before the first has begun to wait.
    const first = yield* Effect.forkChild(host.plugin("a").replace(service("a", B, [D]), { config: NextConfig.source, ...back(A) }))
    yield* Effect.forkChild(host.plugin("a").replace(Plugin.fromLayer({ id: "a", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.never)), { config: NextConfig.source, ...own ? back(C) : {} }))
    yield* settle
    // The build of another call is not the first one's to wait for.
    expect(first.pollUnsafe()).toMatchObject({ _tag: "Success" })
    expect([own, yield* taken(host, A), yield* taken(host, C)]).toEqual([own, false, own])
  }
}))

it.effect("BEH-BR-049, 075: a host that closes while the old definition builds again says so", () => Effect.gen(function* () {
  const { close, host } = yield* installed([service("a", A, [])], { config }), gate = yield* Deferred.make<string>()
  const calling = yield* Effect.forkChild(Effect.flip(host.plugin("a").replace(broken("a"), { config: NextConfig.source, rollback: Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Deferred.await(gate))) })))
  yield* settle
  expect(yield* entry(host, "a")).toMatchObject({ state: "starting", provides: ["test/A"] })
  const closing = yield* Effect.forkChild(close)
  yield* settle
  yield* Deferred.succeed(gate, "x")
  yield* Fiber.join(closing)
  expect(yield* Fiber.join(calling)).toMatchObject({ _tag: "HostClosed" })
}))

it.effect("BEH-BR-050, 074: a replace that finished the host's stop is refused when its rollback has become impossible", () => Effect.gen(function* () {
  const { host, release } = yield* heldTunable
  yield* parks(host.plugin("c").remove({ drain: "1 second", onDrainTimeout: "park" }))
  const calling = yield* Effect.forkChild(Effect.flip(host.plugin("a").replace(service("a", A, []), { config: NextConfig.source, rollback: service("a", B, []) })))
  yield* settle
  yield* host.install(service("b", B, []))
  yield* release
  expect(yield* Fiber.join(calling)).toMatchObject({ _tag: "DuplicateProvider", serviceId: "test/B", provider: id("b") })
}))

it.effect("BEH-BR-074, 088: a replace with a rollback that parks rolls nothing back; one called from a build is refused", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, [])]), gate = yield* Deferred.make<void>(), old = service("a", C, [])
  yield* holding(host, A, gate)
  yield* settle
  yield* parks(host.plugin("a").replace(service("a", B, []), { config: NextConfig.source, drain: "1 second", onDrainTimeout: "park", rollback: old }))
  expect(yield* Effect.flip(host.install(service("x", C, [])))).toMatchObject({ _tag: "DuplicateProvider", provider: id("a") })
  yield* host.plugin("a").abort()
  yield* host.install(service("x", C, []))
  yield* Deferred.succeed(gate, undefined)
  const seen: Array<unknown> = []
  yield* host.install(Plugin.fromLayer({ id: "z", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.suspend(() => Effect.map(Effect.flip(host.plugin("a").replace(service("a", A, []), { config: NextConfig.source, rollback: service("a", A, []) })), (e) => { seen.push(e) })))))
  yield* host.awaitIdle()
  expect(seen).toMatchObject([{ _tag: "WouldDeadlock", ...id("z") }])
}))

// ---- retryCleanup
it.effect("BEH-BR-074: retryCleanup runs only the finalizers that failed, in their order, until none is left; then the plugin is disabled", () => Effect.gen(function* () {
  const log: Array<string> = []
  const finalizer = (name: string, failures: number) => Effect.addFinalizer(() => { log.push(name); return failures-- > 0 ? Effect.die(`${name} busy`) : Effect.void })
  const nested = Layer.effect(B, Effect.as(finalizer("nested", 1), "b"))
  const { host } = yield* installed([Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.gen(function* () {
    yield* finalizer("first", 2)
    yield* finalizer("fine", 0)
    const forked = yield* Scope.fork(yield* Effect.scope)
    yield* Scope.provide(finalizer("forked", 1), forked)
    return yield* B
  })).pipe(Layer.provide(nested)))])
  expect(yield* Effect.flip(host.plugin("a").restart())).toMatchObject({ _tag: "CleanupError", causes: [{ message: "forked busy" }, { message: "first busy" }, { message: "nested busy" }] })
  expect(log.splice(0)).toEqual(["forked", "fine", "first", "nested"])
  const seen = yield* recorder(host)
  expect(yield* Effect.flip(host.plugin("a").retryCleanup())).toMatchObject({ _tag: "CleanupError", ...id("a"), message: "first busy", causes: [{ message: "first busy" }] })
  expect(log.splice(0)).toEqual(["forked", "first", "nested"])
  expect(yield* entry(host, "a")).toMatchObject({ state: "failed", failure: { phase: "cleanup", causes: [{ message: "first busy" }] } })
  yield* host.plugin("a").retryCleanup()
  yield* settle
  expect([log, seen.map(brief)]).toEqual([["first"], ["failed>disabled a operator"]])
  yield* host.plugin("a").enable()
  expect(states(yield* host.awaitIdle())).toEqual({ a: "active" })
}))

it.effect("BEH-BR-074: what a failed build leaked can be cleaned up as well; what a recovered layer leaked is not the plugin's failure", () => Effect.gen(function* () {
  yield* plants("defects")
  const log: Array<string> = []
  // One message for all: each is still told apart.
  const finalizer = (name: string, failures: number) => Effect.addFinalizer(() => { log.push(name); return failures-- > 0 ? Effect.die("busy") : Effect.void })
  const shared = Layer.effect(B, Effect.as(finalizer("shared", 1), "b"))
  const { host } = yield* installed([Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.mergeAll(
    Layer.effect(A, Effect.andThen(finalizer("own", 1), Effect.fail("no"))).pipe(Layer.provide(shared)), Layer.effectDiscard(Effect.as(B, "")).pipe(Layer.provide(shared))))])
  expect(yield* entry(host, "a")).toMatchObject({ failure: { phase: "cleanup", message: "no; then its cleanup failed: busy", causes: [{ message: "busy" }, { message: "busy" }] } })
  yield* host.plugin("a").retryCleanup()
  expect([log, states(yield* host.snapshot)]).toEqual([["own", "shared", "own", "shared"], { a: "disabled" }])
  yield* host.plugin("a").replace(Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.andThen(finalizer("lost", 1), Effect.fail("no"))).pipe(
    Layer.catchCause(() => Layer.effect(A, Effect.as(Layer.build(Layer.effectDiscard(Effect.addFinalizer(() => Effect.die("busy")))), "x"))))))
  yield* host.plugin("a").enable()
  yield* host.awaitIdle()
  log.length = 0
  expect(yield* Effect.flip(host.plugin("a").remove())).toMatchObject({ causes: [{ message: "busy" }] })
  expect(yield* Effect.flip(host.plugin("a").retryCleanup())).toMatchObject({ causes: [{ message: "busy" }] })
  expect(log).toEqual([])
}))

it.effect("BEH-BR-074: a finalizer that fails for several reasons runs once, and one that still runs is never run beside itself", () => Effect.gen(function* () {
  yield* plants("fibers")
  const log: Array<string> = []
  let runs = 0
  const { host } = yield* installed([Plugin.fromLayer({ id: "a", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.addFinalizer(() => {
    log.push("run")
    return ++runs < 3 ? Effect.failCause(Cause.fromReasons([Cause.makeDieReason("one"), Cause.makeDieReason("two")])) : Effect.never
  })))], { timeouts: { close: "1 second" } })
  expect(yield* Effect.flip(host.plugin("a").disable())).toMatchObject({ causes: [{ message: "one" }, { message: "two" }] })
  expect(yield* Effect.flip(host.plugin("a").retryCleanup())).toMatchObject({ causes: [{ message: "one" }, { message: "two" }] })
  expect(log).toEqual(["run", "run"])
  for (let i = 0; i < 2; i++) {
    const calling = yield* Effect.forkChild(Effect.flip(host.plugin("a").retryCleanup()))
    yield* settle
    yield* TestClock.adjust("1 second")
    expect(yield* Fiber.join(calling)).toMatchObject({ causes: [{ message: "a finalizer is still running after 1000 ms" }] })
  }
  expect(log).toHaveLength(3)
  yield* host.plugin("a").remove()
}))

it.effect("BEH-BR-074: a finalizer registered out of the host's sight is neither run again nor taken for clean", () => Effect.gen(function* () {
  let runs = 0
  const hidden = Layer.effect(B, Effect.as(Effect.addFinalizer(() => { runs++; return Effect.die("hidden") }), "b"))
  const { host } = yield* installed([Plugin.fromLayer({ id: "a", requires: [], provides: [] }, () => Layer.effectDiscard(Layer.build(hidden)))])
  for (const step of [host.plugin("a").disable(), host.plugin("a").retryCleanup(), host.plugin("a").retryCleanup()]) expect(yield* Effect.flip(step)).toMatchObject({ _tag: "CleanupError", causes: [{ message: "hidden" }] })
  expect(runs).toBe(1)
}))

it.effect("BEH-BR-074: the documented limit: what a finalizer closes in a scope of its own is not run again, and the host cannot tell", () => Effect.gen(function* () {
  for (const own of ["Scope.make", "Layer.fresh"]) {
    let runs = 0
    const failing = Effect.addFinalizer(() => { runs++; return Effect.die("inner") })
    const build = own === "Layer.fresh" ? Layer.fresh(Layer.effectDiscard(failing)) : Layer.effectDiscard(Effect.gen(function* () {
      const scope = yield* Scope.make()
      yield* Scope.provide(failing, scope)
      yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void))
    }))
    const { host } = yield* installed([Plugin.fromLayer({ id: "a", requires: [], provides: [] }, () => build)])
    expect(yield* Effect.flip(host.plugin("a").disable())).toMatchObject({ causes: [{ message: "inner" }] })
    yield* host.plugin("a").retryCleanup()
    expect([own, runs, states(yield* host.snapshot)]).toEqual([own, 1, { a: "disabled" }])
  }
}))

/** A plugin whose cleanup failed, and whose finalizer waits for `gate` the second time. */
const cleaning = (again: (host: Bridger.Host) => Effect.Effect<void, unknown> = () => Effect.void) => Effect.gen(function* () {
  let runs = 0
  const gate = yield* Deferred.make<void>()
  const x: { host: Bridger.Host; close: Effect.Effect<void> } = yield* installed([])
  yield* x.host.install(Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.as(Effect.flatMap(Effect.scope, (scope) => Scope.addFinalizer(scope, Effect.suspend(() => ++runs === 1 ? Effect.die("busy") : Effect.andThen(Deferred.await(gate), Effect.orDie(again(x.host)))))), "x"))))
  yield* x.host.awaitIdle()
  yield* Effect.exit(x.host.plugin("a").disable())
  return { ...x, gate }
})

it.effect("BEH-BR-065, 067, 088: while finalizers run again other operations wait, unless a finalizer calls them; losing the caller changes nothing", () => Effect.gen(function* () {
  const refused: Array<unknown> = []
  const { gate, host } = yield* cleaning((host) => Effect.asVoid(Effect.forEach(["enable", "retry", "retryCleanup", "remove"] as const, (name) => Effect.map(errorOf(host.plugin("a")[name]()), (e) => { refused.push(e) }))))
  const cleaning1 = yield* Effect.forkChild(host.plugin("a").retryCleanup())
  yield* settle
  const enabling = yield* Effect.forkChild(host.plugin("a").enable()), again = yield* Effect.forkChild(Effect.flip(host.plugin("a").retryCleanup()))
  yield* settle
  yield* Fiber.interrupt(cleaning1)
  expect([enabling.pollUnsafe(), again.pollUnsafe(), states(yield* host.snapshot)]).toEqual([undefined, undefined, { a: "failed" }])
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(enabling)
  expect(yield* Fiber.join(again)).toMatchObject({ _tag: "Conflict", pending: "not-cleanup-failed" })
  expect(states(yield* host.awaitIdle())).toEqual({ a: "active" })
  expect(refused).toMatchObject([1, 2, 3, 4].map(() => ({ _tag: "WouldDeadlock", ...id("a") })))
}))

it.effect("BEH-BR-075, 105: a closing host waits for finalizers that run again; a plugin they leave clean is gone", () => Effect.gen(function* () {
  const { close, gate, host } = yield* cleaning()
  const calling = yield* Effect.forkChild(Effect.flip(host.plugin("a").retryCleanup()))
  yield* settle
  const seen = yield* recorder(host), closing = yield* Effect.forkChild(close)
  yield* settle
  expect([closing.pollUnsafe(), seen.map(brief)]).toEqual([undefined, []])
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(closing)
  yield* settle
  expect(yield* Fiber.join(calling)).toMatchObject({ _tag: "HostClosed" })
  expect(seen.map(brief)).toEqual(["plugin-removed a", "closed"])
}))

// ---- limits, callers and the end of the host
it.effect("BEH-BR-069: a scope that already closes is closed once; the operation that overtakes only changes what comes after", () => Effect.gen(function* () {
  const log: Array<string> = [], gate = yield* Deferred.make<void>()
  const { host } = yield* installed([service("a", A, [], log, Deferred.await(gate))]), seen = yield* recorder(host)
  const restarting = yield* Effect.forkChild(Effect.flip(host.plugin("a").restart()))
  yield* settle
  const disabling = yield* Effect.forkChild(host.plugin("a").disable())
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
  const restarting = yield* Effect.forkChild(Effect.flip(host.plugin("a").restart({ drain: "forever" })))
  yield* settle
  const removing = yield* Effect.forkChild(host.plugin("a").remove({ drain: "1 second", onDrainTimeout: "revoke" }))
  yield* settle
  expect(yield* Fiber.join(restarting)).toMatchObject({ _tag: "Superseded", ...id("a") })
  yield* TestClock.adjust("1 second")
  yield* Fiber.join(removing)
  expect([log, states(yield* host.snapshot)]).toEqual([["callback interrupted"], { b: "waiting" }])
}))

it.effect("BEH-BR-067, 088: interrupting the caller ends only its wait; a caller that holds the plugin is refused", () => Effect.gen(function* () {
  const { host } = yield* installed(chain(), { config })
  for (const operation of ["replace", "restart", "disable"] as const)
    expect(yield* Effect.flip(host.use(B, () => call(host, operation)))).toMatchObject({ _tag: "WouldDeadlock", ...id("a") })
  // It would wait for nothing.
  yield* host.use(B, () => host.plugin("a").enable())
  const gate = yield* Deferred.make<void>()
  yield* holding(host, B, gate)
  yield* settle
  const disabling = yield* Effect.forkChild(host.plugin("a").disable())
  yield* settle
  yield* Fiber.interrupt(disabling)
  yield* Deferred.succeed(gate, undefined)
  yield* host.awaitIdle()
  expect(states(yield* host.snapshot)).toEqual({ a: "disabled", b: "waiting" })
}))

it.effect("BEH-BR-050, 072, 088, 101: of several reasons to refuse a call the first counts: what it brings, then its caller, then what is in flight", () => Effect.gen(function* () {
  const { host } = yield* installed([versioned("1", "a", A, []), service("b", B, [A])], { config }), gate = yield* Deferred.make<void>()
  const refusals = Effect.gen(function* () {
    const why = (calling: Effect.Effect<void, unknown>) => Effect.map(Effect.flip(calling), (error) => error instanceof Conflict ? error.pending : field(error, "_tag"))
    return {
      unfit: yield* why(host.plugin("a").replace(service("a", B, []), { config: NextConfig.source })), misfit: yield* why(host.plugin("a").reconfigure(NextConfig.value(1))), restart: yield* why(host.plugin("a").restart()),
      ...(yield* Effect.all({ enable: why(host.plugin("a").enable()), retry: why(host.plugin("a").retry()), retryCleanup: why(host.plugin("a").retryCleanup()), abort: why(host.plugin("a").abort()) }))
    }
  })
  yield* holding(host, B, gate)
  yield* settle
  const removing = yield* Effect.forkChild(host.plugin("a").remove({ drain: "10 seconds" }))
  yield* settle
  const refused = { unfit: "DuplicateProvider", misfit: "ConfigInvalid", restart: "remove", enable: "remove", retry: "remove", retryCleanup: "remove", abort: "remove" }
  expect(yield* refusals).toEqual(refused)
  // As a caller that holds the plugin it is told that before it is told of the removal, if it asks for a stop.
  expect(yield* refusals.pipe(Effect.provideService(HeldPlugins, [{ plugin: id("a"), isOver: () => false }]))).toEqual({ ...refused, restart: "WouldDeadlock" })
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(removing)
}))
it.effect("BEH-BR-050, 071, 101: a definition or a value that does not fit is refused as that, also by a plugin whose cleanup has failed", () => Effect.gen(function* () {
  const { host } = yield* inState("failed-cleanup")
  expect(yield* Effect.flip(host.plugin("a").replace({ ...service("a", A, []), requires: [A] }, { config: NextConfig.source }))).toMatchObject({ _tag: "InvalidDefinition" })
  expect(yield* Effect.flip(host.plugin("a").reconfigure(NextConfig.value(1)))).toMatchObject({ _tag: "ConfigInvalid" })
  expect(yield* Effect.flip(host.plugin("a").restart())).toMatchObject({ _tag: "Conflict", pending: "cleanup-failure" })
}))
it.effect("BEH-BR-075: a closing host ends an operation in flight, starts nothing, and refuses every new one", () => Effect.gen(function* () {
  const { close, host } = yield* installed([service("a", A, []), service("off", B, [])]), gate = yield* Deferred.make<void>()
  yield* host.plugin("off").disable()
  yield* holding(host, A, gate)
  yield* settle
  const restarting = yield* Effect.forkChild(Effect.flip(host.plugin("a").restart()))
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
  const { host } = yield* installed([], { config }), handle = yield* host.install(service("a", A, []))
  yield* handle.requireActive()
  yield* host.plugin("a").replace(versioned("2", "a", A, []), { config: NextConfig.source, onFailure: "report" })
  yield* handle.requireActive()
  yield* handle.restart({ onFailure: "report" })
  expect(yield* handle.state).toBe("starting")
  yield* handle.requireActive()
  yield* host.plugin("a").remove()
  yield* host.install(service("a", A, []))
  expect(yield* Effect.flip(handle.restart({ onFailure: "report" }))).toMatchObject({ _tag: "UnknownPlugin", ...id("a") })
}))

it.effect("BEH-BR-017: a handle reconfigures its own installation, and none that came after it", () => Effect.gen(function* () {
  const { host } = yield* closable(), seen: Array<number> = [], plugin = Plugin.define({ id: "p", config: Schema.Struct({ port: Schema.Number }) }, ({ config }) => Effect.sync(() => { seen.push(config.port) }))
  const handle = yield* host.install(plugin, { config: { port: 1 } })
  yield* handle.requireActive()
  yield* handle.reconfigure(NextConfig.value({ port: 2 }))
  yield* handle.requireActive()
  expect(seen).toEqual([1, 2])
  yield* host.plugin("p").remove()
  yield* host.install(plugin, { config: { port: 3 } })
  expect(yield* Effect.flip(handle.reconfigure(NextConfig.value({ port: 4 })))).toMatchObject({ _tag: "UnknownPlugin" })
}))

it.effect("BEH-BR-050, 054: a replace can keep what the plugin has, as it is when the call is decided; that has to fit the new definition before anything stops", () => Effect.gen(function* () {
  const { records, wired } = audit(), built: Array<string> = [], { host } = yield* wired(closable({ config: () => Effect.succeed(port(1)) })), from = Effect.map(host.plugin("a").inspect, ({ configFrom }) => configFrom)
  yield* host.install(tunable(built), { config: port(7) })
  yield* host.awaitIdle()
  expect(yield* from).toBe("caller")
  yield* host.plugin("a").replace(tunable(built), { config: NextConfig.current })
  yield* host.awaitIdle()
  expect([yield* from, records.findLast((r) => r.operation === "replace")]).toMatchObject(["caller", { configFrom: { before: "caller", after: "caller" } }])
  const strict = Plugin.fromLayer({ id: "a", requires: [], provides: [A], config: Schema.Struct({ url: Schema.String }) }, () => Layer.succeed(A, "x"))
  expect(yield* Effect.flip(host.plugin(strict).replace(strict, { config: NextConfig.current }))).toMatchObject({ _tag: "ConfigInvalid", ...id("a") })
  // Its turn comes only after the call that was there first.
  const until = yield* Deferred.make<void>()
  yield* holding(host, A, until)
  const first = yield* fork(host.plugin("a").reconfigure(NextConfig.value(port(8)), { drain: "forever" }))
  yield* settle
  yield* Deferred.succeed(until, undefined)
  yield* Fiber.join(first)
  yield* host.plugin("a").replace(tunable(built), { config: NextConfig.current })
  yield* host.awaitIdle()
  yield* host.plugin("a").reconfigure(NextConfig.source)
  yield* host.awaitIdle()
  expect(yield* from).toBe("source")
  yield* host.plugin("a").replace(tunable(built), { config: NextConfig.current })
  yield* host.awaitIdle()
  expect([yield* from, built]).toEqual(["source", ["7 info", "7 info", "8 info", "8 info", "1 info", "1 info"]])
}))

it.effect("BEH-BR-041: a handle turns its own installation off and on, has it try again and describes it, and speaks for no later one", () => Effect.gen(function* () {
  const { host } = yield* closable(), state = { fails: false }
  const handle = yield* host.install({ ...service("a", A, []), build: Layer.effect(A, Effect.suspend(() => state.fails ? Effect.fail("down") : Effect.succeed("x"))) })
  yield* handle.requireActive()
  yield* handle.disable()
  expect(yield* handle.state).toBe("disabled")
  state.fails = true
  yield* handle.enable({ onFailure: "report" })
  yield* host.awaitIdle()
  expect(yield* handle.inspect).toMatchObject({ ...id("a"), state: "failed" })
  state.fails = false
  yield* handle.retry({ onFailure: "report" })
  yield* handle.requireActive()
  yield* handle.remove()
  yield* host.install(service("a", A, []))
  const late: ReadonlyArray<Effect.Effect<unknown, unknown>> = [handle.disable(), handle.enable({ onFailure: "report" }), handle.retry({ onFailure: "report" }), handle.inspect]
  for (const call of late) expect(yield* Effect.flip(call)).toMatchObject({ _tag: "UnknownPlugin" })
}))
