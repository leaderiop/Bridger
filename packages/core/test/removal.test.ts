// Behaviours 06, 08 and 09: removing plugins while others use them, seen only through the host's own members.
import { expect, it } from "@effect/vitest"
import { Cause, Context, Deferred, Effect, Exit, Fiber, HashSet, Layer, Logger, Schema, Scope, Stream } from "effect"
import { TestClock } from "effect/testing"
import { Bridger, DrainTimeout, HeldPlugins, HostEvent, HostSnapshot, Plugin, type RemoveOptions } from "../src/index.js"

class A extends Context.Service<A, string>()("test/A") {}
class B extends Context.Service<B, string>()("test/B") {}
class C extends Context.Service<C, string>()("test/C") {}
class D extends Context.Service<D, string>()("test/D") {}

const id = (name: string) => ({ id: name, realm: "default" })
const settle = Effect.gen(function* () { for (let i = 0; i < 40; i++) yield* Effect.yieldNow })
const states = (s: HostSnapshot) => Object.fromEntries(s.plugins.map((p) => [p.id, p.state]))
const entry = (host: Bridger.Host, name: string) => Effect.map(host.snapshot, (s) => s.plugins.find((p) => p.id === name))
const closable = (options?: Bridger.BridgerOptions) => Effect.gen(function* () {
  const scope = yield* Scope.make()
  return { host: yield* Scope.provide(Bridger.make(options), scope), close: Scope.close(scope, Exit.void) }
})
/** Provides `key`; its finalizer logs, after reading everything the plugin requires. */
const service = <I>(name: string, key: Context.Key<I, string>, requires: Plugin.Keys, log: Array<string> = [], onClose: Effect.Effect<void> = Effect.void): Plugin.Any => Plugin.define({
  id: name, requires, provides: [key] as const,
  build: Layer.effect(key, Effect.gen(function* () {
    const used: Array<string> = []
    for (const k of requires) used.push(yield* k as Context.Key<never, string>)
    yield* Effect.addFinalizer(() => Effect.andThen(onClose, Effect.sync(() => { log.push(`${name} closed${used.length > 0 ? ` before ${used.join()}` : ""}`) })))
    return name
  })) as never
})
/** b and c use a; d uses both. */
const diamond = (log: Array<string> = []) => [service("a", A, [], log), service("b", B, [A], log), service("c", C, [A], log), service("d", D, [B, C], log)]
const chain = (log: Array<string> = []) => [service("a", A, [], log), service("b", B, [A], log)]
const installed = (plugins: ReadonlyArray<Plugin.Any>, options?: Bridger.BridgerOptions) => Effect.gen(function* () {
  const { close, host } = yield* closable(options)
  for (const plugin of plugins) yield* host.install(plugin)
  yield* host.awaitIdle()
  return { host, close }
})
/** Holds a lease on `key` until `gate` opens; logs how the callback ended. */
const holding = <I>(host: Bridger.Host, key: Context.Key<I, string>, gate: Deferred.Deferred<void>, log: Array<string> = []) =>
  Effect.forkChild(Effect.exit(host.use(key, (x) => Effect.as(Deferred.await(gate), x).pipe(Effect.onExit((exit) => Effect.sync(() => { log.push(Exit.isSuccess(exit) ? "callback done" : "callback interrupted") }))))))
const failureOf = (exit: Exit.Exit<unknown, unknown>) => Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined
/** The events from here on, by type, plugin and what sets them apart. */
const recorder = (host: Bridger.Host) => Effect.gen(function* () {
  const seen: Array<HostEvent> = []
  yield* Effect.forkChild(Stream.runForEach(host.events, (e) => Effect.sync(() => { seen.push(e) })))
  yield* settle
  seen.length = 0
  return seen
})
const brief = (e: HostEvent) => {
  const { type } = e, name = "plugin" in e && e.plugin ? ` ${e.plugin.id}` : ""
  if (type === "state-changed") return `${e.from}>${e.to}${name} ${e.trigger}`
  if (type === "stop-resumed") return `${type}${name} ${e.by}${e.endsIntent ? ` ends ${e.endsIntent}` : ""}`
  if (type === "drain-timeout" || type === "stop-parked") return `${type}${name} ${e.leases}${e.target ? ` for ${e.target.id}` : ""}`
  if (type === "lease-revoked") return `${type}${name} ${e.leases}`
  if (type === "lease-timeout") return `${type}${name} ${e.serviceId}`
  if (type === "build-finished") return `${type}${name} ${e.outcome}${e.stale ? " stale" : ""}${e.discardedFailures ? ` ${e.discardedFailures}` : ""}`
  if (type === "build-flapping") return `${type}${name} ${e.discardedFailures}`
  return `${type}${name}`
}
const logged = () => {
  const lines: Array<string> = []
  return { lines, layer: Logger.layer([Logger.make(({ logLevel, message }) => { lines.push(`${logLevel} ${String(message)}`) })]) }
}

// ---- removal (behaviour 06)
it.effect("BEH-BR-041, 043, 044: dependents close first and may use their providers meanwhile; they stay installed and start again with a new provider", () => Effect.gen(function* () {
  const log: Array<string> = []
  const { host } = yield* installed(diamond(log))
  const seen = yield* recorder(host)
  yield* host.remove("a")
  expect(log[0]).toBe("d closed before b,c")
  expect(log.slice(1, 3).toSorted()).toEqual(["b closed before a", "c closed before a"])
  expect(log[3]).toBe("a closed")
  const after = yield* host.snapshot
  expect(after.plugins).toMatchObject([{ id: "b", state: "waiting", missingServiceIds: ["test/A"] }, { id: "c", state: "waiting" }, { id: "d", state: "waiting", missingServiceIds: ["test/B", "test/C"] }])
  expect(after.availableServiceIds).toEqual(["@bridger/core/Host"])
  yield* settle
  // Hidden together, in one revision, and each told what made it stop.
  const stops = seen.filter((e) => e.type === "state-changed" && e.to === "stopping")
  expect(stops.map(brief)).toEqual(["active>stopping a operator", "active>stopping b dependency-loss", "active>stopping d dependency-loss", "active>stopping c dependency-loss"])
  expect(new Set(stops.map((e) => e.revision)).size).toBe(1)
  expect(stops.map((e) => e.type === "state-changed" ? [e.reason, e.causeSeq] : [])).toEqual([["remove", undefined], ["dependency-loss", stops[0]!.seq], ["dependency-loss", stops[1]!.seq], ["dependency-loss", stops[0]!.seq]])
  expect(brief(seen.at(-1)!)).toBe("plugin-removed a")
  yield* host.install(service("a2", A, []))
  expect(states(yield* host.awaitIdle())).toEqual({ a2: "active", b: "active", c: "active", d: "active" })
}))

it.effect("BEH-BR-041, 071: a plugin that holds nothing goes at once; an unknown one, or one of a closed host, is refused", () => Effect.gen(function* () {
  const { close, host } = yield* closable({ concurrency: 1 })
  const gate = yield* Deferred.make<void>()
  yield* host.install(service("waits", B, [A]))
  yield* host.install(service("off", C, []), { disabled: true })
  yield* host.install(Plugin.define({ id: "bad", requires: [], provides: [], build: Layer.effectDiscard(Effect.fail("broken")) }))
  yield* host.awaitIdle()
  yield* host.install(Plugin.define({ id: "slow", requires: [], provides: [], build: Layer.effectDiscard(Deferred.await(gate)) }))
  yield* host.install(service("queued", D, []))
  for (const name of ["waits", "off", "bad", "queued"]) yield* host.remove(name)
  expect(states(yield* host.snapshot)).toEqual({ slow: "starting" })
  expect(yield* Effect.flip(host.remove("waits"))).toMatchObject({ _tag: "UnknownPlugin", ...id("waits") })
  expect(yield* Effect.flip(host.remove({ id: "slow", realm: "other" }))).toMatchObject({ _tag: "UnknownPlugin", realm: "other" })
  yield* Deferred.succeed(gate, undefined)
  yield* close
  expect(yield* Effect.flip(host.remove("slow"))).toMatchObject({ _tag: "HostClosed" })
}))

it.effect("BEH-BR-024: a handle removes its own installation, never a later one of the same id", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  const first = yield* host.install(service("a", A, []))
  yield* first.awaitActive()
  yield* first.remove()
  expect(yield* first.state).toBe("uninstalled")
  yield* host.install(service("a", A, []))
  yield* host.awaitIdle()
  expect(yield* Effect.flip(first.remove())).toMatchObject({ _tag: "UnknownPlugin", ...id("a") })
  expect(states(yield* host.snapshot)).toEqual({ a: "active" })
}))

it.effect("BEH-BR-046, 047: a failed cleanup keeps the plugin, with every cause; a second remove acknowledges the leak and runs nothing again", () => Effect.gen(function* () {
  const { layer, lines } = logged()
  yield* Effect.gen(function* () {
    let closes = 0
    const leaky = Plugin.define({ id: "leaky", requires: [], provides: [A], build: Layer.effect(A, Effect.gen(function* () {
      yield* Effect.addFinalizer(() => Effect.suspend(() => { closes++; return Effect.die("disk full") }))
      yield* Effect.addFinalizer(() => Effect.die(new Error("socket stuck")))
      return "x"
    })) })
    const { host } = yield* installed([leaky, service("b", B, [A])])
    const error = yield* Effect.flip(host.remove("leaky"))
    expect(error).toMatchObject({ _tag: "CleanupError", ...id("leaky"), message: "socket stuck", causes: [{ message: "socket stuck" }, { message: "disk full" }] })
    expect(yield* entry(host, "leaky")).toMatchObject({ state: "failed", failure: { phase: "cleanup", message: "socket stuck", causes: [{ message: "socket stuck" }, { message: "disk full" }] } })
    expect(yield* Effect.flip(host.install(service("a2", A, [])))).toMatchObject({ _tag: "DuplicateProvider" })
    yield* host.remove("leaky")
    yield* settle
    expect(closes).toBe(1)
    expect(states(yield* host.snapshot)).toEqual({ b: "waiting" })
  }).pipe(Effect.provide(layer))
  expect(lines.filter((l) => l.startsWith("Warn"))).toEqual([expect.stringMatching(/leaky.*acknowledged, not released: socket stuck; disk full/)])
}))

it.effect("BEH-BR-046: a dependent whose cleanup fails keeps its own failure and does not fail its provider's removal", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, []), service("b", B, [A], [], Effect.die("stuck"))])
  yield* host.remove("a")
  expect(yield* host.snapshot).toMatchObject({ plugins: [{ id: "b", state: "failed", failure: { phase: "cleanup", message: "stuck" } }] })
}))

it.effect("BEH-BR-039, 071: a build that runs is left to end and discarded, whether it succeeds or fails", () => Effect.gen(function* () {
  for (const end of ["success", "failure"] as const) {
    const log: Array<string> = []
    const gate = yield* Deferred.make<void, string>()
    const host = yield* Bridger.make()
    yield* host.install(Plugin.define({ id: "slow", requires: [], provides: [], build: Layer.effectDiscard(Effect.andThen(Effect.addFinalizer(() => Effect.sync(() => { log.push("closed") })), Deferred.await(gate))) }))
    const seen = yield* recorder(host)
    const first = yield* Effect.forkChild(host.remove("slow"))
    yield* settle
    const second = yield* Effect.forkChild(host.remove("slow"))
    yield* settle
    expect(yield* host.inspect("slow")).toMatchObject({ state: "starting", pending: { operation: "remove" } })
    expect(log).toEqual([])
    yield* end === "success" ? Deferred.succeed(gate, undefined) : Deferred.fail(gate, "late")
    yield* Fiber.join(first)
    yield* Fiber.join(second)
    yield* settle
    expect(log).toEqual(["closed"])
    expect((yield* host.snapshot).plugins).toEqual([])
    expect(seen.map(brief)).toEqual(end === "success"
      ? ["build-finished slow success stale", "starting>stopping slow operator", "plugin-removed slow"] : ["build-finished slow failure stale 1", "plugin-removed slow"])
  }
}))

it.effect("BEH-BR-037, 046: removing a plugin whose discarded build leaks reports the leak", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<void, string>()
  const host = yield* Bridger.make()
  yield* host.install(Plugin.define({ id: "slow", requires: [], provides: [], build: Layer.effectDiscard(Effect.andThen(Effect.addFinalizer(() => Effect.die("stuck")), Deferred.await(gate))) }))
  yield* settle
  const removing = yield* Effect.forkChild(Effect.flip(host.remove("slow")))
  yield* settle
  yield* Deferred.fail(gate, "late")
  expect(yield* Fiber.join(removing)).toMatchObject({ _tag: "CleanupError", causes: [{ message: "stuck" }] })
}))

it.effect("BEH-BR-035, 039, 043: a provider that leaves waits for a dependent's build, whose result is discarded; a queued one just waits again", () => Effect.gen(function* () {
  const log: Array<string> = []
  const gate = yield* Deferred.make<void>()
  const host = yield* Bridger.make({ concurrency: 1 })
  yield* host.install(service("a", A, [], log))
  yield* host.awaitIdle()
  yield* host.install(Plugin.define({ id: "slow", requires: [A], provides: [B], build: Layer.effect(B, Effect.gen(function* () {
    yield* Effect.addFinalizer(() => Effect.sync(() => { log.push("slow closed") }))
    yield* Deferred.await(gate)
    return yield* A
  })) }))
  yield* host.install(service("queued", C, [A], log))
  const seen = yield* recorder(host)
  const removing = yield* Effect.forkChild(host.remove("a"))
  yield* settle
  expect(states(yield* host.snapshot)).toEqual({ a: "stopping", slow: "starting", queued: "waiting" })
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(removing)
  expect(log).toEqual(["slow closed", "a closed"])
  expect(states(yield* host.snapshot)).toEqual({ slow: "waiting", queued: "waiting" })
  yield* settle
  expect(seen.map(brief)).toEqual(["active>stopping a operator", "starting>waiting queued dependency-loss", "build-finished slow success stale", "starting>stopping slow dependency-loss", "stopping>waiting slow system", "plugin-removed a"])
  expect(seen[1]).toMatchObject({ causeSeq: seen[0]!.seq })
  expect(seen[3]).toMatchObject({ causeSeq: seen[0]!.seq, reason: "dependency-loss" })
}))

it.effect("BEH-BR-039: a build that keeps failing while its provider comes and goes does not become failed, but is reported", () => Effect.gen(function* () {
  let gate = yield* Deferred.make<void, string>()
  const host = yield* Bridger.make({ staleFailureLimit: 2 })
  yield* host.install(Plugin.define({ id: "x", requires: [A], provides: [], build: Layer.effectDiscard(Effect.suspend(() => Deferred.await(gate))) }))
  const seen = yield* recorder(host)
  for (const round of [1, 2]) {
    yield* host.install(service("a", A, []))
    yield* settle
    const removing = yield* Effect.forkChild(host.remove("a"))
    yield* settle
    yield* Deferred.fail(gate, "late")
    yield* Fiber.join(removing)
    gate = yield* Deferred.make<void, string>()
    expect(yield* entry(host, "x")).toEqual({ ...id("x"), requires: ["test/A"], optional: [], provides: [], state: "waiting", missingServiceIds: ["test/A"], ...(round === 2 && { flapping: { discardedFailures: 2 } }) })
  }
  yield* settle
  expect(seen.map(brief).filter((e) => e.startsWith("build-f"))).toEqual(["build-finished a success", "build-finished x failure stale 1", "build-finished a success", "build-finished x failure stale 2", "build-flapping x 2"])
  yield* host.install(service("a", A, []))
  yield* Deferred.succeed(gate, undefined)
  yield* host.awaitIdle()
  yield* host.remove("a")
  expect(yield* entry(host, "x")).not.toHaveProperty("flapping")
}))

// ---- leases (behaviour 09)
it.effect("BEH-BR-042, 081: a running callback keeps its provider open, while new ones are refused", () => Effect.gen(function* () {
  const log: Array<string> = []
  const gate = yield* Deferred.make<void>()
  const { host } = yield* installed(chain(log))
  const using = yield* holding(host, A, gate, log)
  yield* settle
  expect(yield* host.inspect("a")).toMatchObject({ leases: 1, parked: false })
  const removing = yield* Effect.forkChild(host.remove("a"))
  yield* settle
  expect(log).toEqual(["b closed before a"])
  expect(yield* entry(host, "a")).toMatchObject({ state: "stopping", reason: "remove", next: "gone", parked: false })
  expect(yield* Effect.flip(host.use(A, Effect.succeed))).toMatchObject({ _tag: "ServiceUnavailable", serviceId: "test/A" })
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(removing)
  expect(log).toEqual(["b closed before a", "callback done", "a closed"])
  expect(yield* Fiber.join(using)).toEqual(Exit.succeed("a"))
}))

it.effect("BEH-BR-082: useAll leases all or none, once per plugin, and hands services over in the caller's order", () => Effect.gen(function* () {
  const { host } = yield* installed(chain(), { base: Context.make(C, "base") })
  let ran = false
  expect(yield* Effect.flip(host.useAll([D, A, Context.Service<"z", string>("a/first")], () => Effect.sync(() => { ran = true })))).toMatchObject({ _tag: "ServiceUnavailable", serviceId: "a/first" })
  expect(ran).toBe(false)
  expect(yield* host.inspect("a")).toMatchObject({ leases: 0 })
  expect(yield* host.useAll([B, C, A, B], (services) => Effect.gen(function* () {
    expect(yield* host.inspect("a")).toMatchObject({ leases: 1 })
    expect(yield* HeldPlugins).toEqual(HashSet.make(id("a"), id("b")))
    return services
  }))).toEqual(["b", "base", "a", "b"])
  expect(yield* host.inspect("b")).toMatchObject({ leases: 0 })
}))

it.effect("BEH-BR-084: the caller's failure, environment and interruption pass through; finalizers run before the lease ends", () => Effect.gen(function* () {
  const { host } = yield* installed(chain())
  expect(yield* Effect.flip(host.use(A, () => Effect.fail("mine")))).toBe("mine")
  expect(failureOf(yield* Effect.exit(host.use(A, (): Effect.Effect<never> => { throw new Error("thrown") })))).toEqual(new Error("thrown"))
  expect(yield* host.use(A, (a) => Effect.map(D, (d) => a + d)).pipe(Effect.provideService(D, "!"))).toBe("a!")
  const held: Array<number> = []
  const using = yield* Effect.forkChild(host.use(A, () => Effect.never.pipe(Effect.onInterrupt(() => Effect.andThen(settle, Effect.map(Effect.orDie(host.inspect("a")), (x) => { held.push(x.leases) }))))))
  yield* settle
  yield* Fiber.interrupt(using)
  expect(held).toEqual([1])
  expect(yield* host.inspect("a")).toMatchObject({ leases: 0 })
}))

it.effect("BEH-BR-087: a call's own limit interrupts the callback, lets it clean up, and is reported", () => Effect.gen(function* () {
  const { host } = yield* installed(chain(), { base: Context.make(C, "base") })
  const seen = yield* recorder(host)
  const log: Array<string> = []
  const never = () => Effect.never.pipe(Effect.onInterrupt(() => Effect.sync(() => { log.push("cleaned") })))
  const calls = yield* Effect.forkChild(Effect.all([Effect.flip(host.useAll([B, A], never, { timeout: "2 seconds" })), Effect.flip(host.use(C, never, { timeout: "2 seconds" })), host.use(A, Effect.succeed, { timeout: "2 seconds" })], { concurrency: "unbounded" }))
  yield* settle
  yield* TestClock.adjust("1999 millis")
  expect(log).toEqual([])
  yield* TestClock.adjust("1 millis")
  expect(yield* Fiber.join(calls)).toMatchObject([{ _tag: "LeaseTimeout", serviceId: "test/A", timeout: 2000 }, { _tag: "LeaseTimeout", serviceId: "test/C" }, "a"])
  yield* settle
  expect(log).toEqual(["cleaned", "cleaned"])
  expect(seen.map(brief)).toEqual(["lease-timeout a test/A", "lease-timeout test/C"])
  expect(yield* host.inspect("a")).toMatchObject({ leases: 0 })
}))

it.effect("BEH-BR-085, 086: force waits for the limit, then interrupts the callback, not its caller, and closes after its finalizers", () => Effect.gen(function* () {
  const log: Array<string> = []
  const { host } = yield* installed(chain(log))
  const seen = yield* recorder(host)
  const using = yield* holding(host, B, yield* Deferred.make<void>(), log)
  yield* settle
  const removing = yield* Effect.forkChild(host.remove("a", { drain: "5 seconds", force: true }))
  yield* TestClock.adjust("4999 millis")
  expect(log).toEqual([])
  yield* TestClock.adjust("1 millis")
  yield* Fiber.join(removing)
  expect(log).toEqual(["callback interrupted", "b closed before a", "a closed"])
  expect(failureOf(yield* Fiber.join(using))).toMatchObject({ _tag: "LeaseRevoked", serviceId: "test/B" })
  yield* settle
  expect(seen.map(brief)).toContain("lease-revoked b 1")
}))

it.effect("BEH-BR-083, 086: a scoped lease lasts as long as its scope; force interrupts the fiber that took it", () => Effect.gen(function* () {
  const log: Array<string> = []
  const { host } = yield* installed(chain(log))
  const scope = yield* Scope.make()
  expect(yield* Scope.provide(host.lease([B, A]), scope)).toEqual(["b", "a"])
  expect(yield* host.inspect("b")).toMatchObject({ leases: 1 })
  yield* Scope.close(scope, Exit.void)
  expect(yield* host.inspect("b")).toMatchObject({ leases: 0 })
  expect(yield* Effect.flip(Effect.scoped(host.lease([D])))).toMatchObject({ _tag: "ServiceUnavailable" })
  // One holder closes its scope when interrupted, the other's scope belongs to somebody else and stays open.
  const outer = yield* Scope.make()
  const own = yield* Effect.forkChild(Effect.scoped(Effect.andThen(host.lease([B]), Effect.never)))
  const foreign = yield* Effect.forkChild(Effect.andThen(host.lease([B]), Effect.never).pipe(Scope.provide(outer)))
  yield* settle
  expect(yield* host.inspect("b")).toMatchObject({ leases: 2 })
  const removing = yield* Effect.forkChild(host.remove("b", { drain: "1 second", force: true }))
  yield* TestClock.adjust("1 second")
  yield* Fiber.join(removing)
  for (const fiber of [own, foreign]) expect(Exit.hasInterrupts(yield* Fiber.await(fiber))).toBe(true)
  yield* Scope.close(outer, Exit.void)
}))

it.effect("BEH-BR-083, 088: overlapping scoped leases of one fiber are carried until the last of each plugin ends", () => Effect.gen(function* () {
  const { host } = yield* installed(chain())
  yield* host.use(B, () => Effect.gen(function* () {
    // What the fiber held before its first scoped lease stays, whatever order its scopes close in.
    const lease = (scope: Scope.Scope, ...keys: Plugin.Keys) => Effect.andThen(Effect.withFiber((fiber) => Effect.sync(() => fiber.setContext(Context.add(fiber.context, Scope.Scope, scope)))), host.lease(keys))
    const one = yield* Scope.make(), two = yield* Scope.make(), three = yield* Scope.make()
    yield* lease(one, A)
    yield* lease(two, A, B)
    yield* lease(three, B)
    expect(yield* HeldPlugins).toEqual(HashSet.make(id("a"), id("b")))
    yield* Scope.close(one, Exit.void)
    expect(yield* HeldPlugins).toEqual(HashSet.make(id("a"), id("b")))
    yield* Scope.close(two, Exit.void)
    expect(yield* HeldPlugins).toEqual(HashSet.make(id("b")))
    yield* Scope.close(three, Exit.void)
    expect(yield* HeldPlugins).toEqual(HashSet.make(id("b")))
  }).pipe(Effect.scoped))
  expect(yield* HeldPlugins).toEqual(HashSet.empty())
}))

it.effect("BEH-BR-088: a wait for a plugin the caller holds, builds or closes fails at once and changes nothing", () => Effect.gen(function* () {
  const { host } = yield* installed([...chain(), service("other", D, [])])
  const before = yield* host.snapshot
  const refused = (name: string) => Effect.map(Effect.flip(host.remove(name, { force: true })), (e) => [e._tag, "id" in e ? e.id : ""])
  // The holder of b blocks a as well, whose removal stops b first; a fiber it forks is no way around.
  expect(yield* host.use(B, () => Effect.all([refused("b"), refused("a"), Effect.flatMap(Effect.forkChild(refused("b")), Fiber.join)]))).toEqual([["WouldDeadlock", "b"], ["WouldDeadlock", "a"], ["WouldDeadlock", "b"]])
  expect(yield* host.use(A, () => Effect.flip(host.awaitIdle()))).toMatchObject({ _tag: "WouldDeadlock", id: "a" })
  expect(yield* Effect.scoped(Effect.andThen(host.lease([A]), refused("a")))).toEqual(["WouldDeadlock", "a"])
  expect(yield* host.snapshot).toBe(before)
  // What the caller does not hold up may be removed, and used, from inside.
  yield* host.use(A, () => Effect.andThen(host.use(D, Effect.succeed), host.remove("other")))
  yield* host.use(A, () => host.remove("b"))
  expect(states(yield* host.snapshot)).toEqual({ a: "active" })
  const seen: Array<unknown> = []
  const self = Plugin.define({ id: "self", requires: [Bridger.Host], provides: [], build: Layer.effectDiscard(Effect.gen(function* () {
    const inside = yield* Bridger.Host
    seen.push(yield* Effect.flip(inside.remove("self")))
    expect(HashSet.size(yield* HeldPlugins)).toBe(0)
    yield* Effect.addFinalizer(() => Effect.map(Effect.flip(inside.remove("self")), (e) => { seen.push(e) }).pipe(Effect.orDie))
  })) })
  yield* host.use(A, () => host.install(self))
  yield* host.awaitIdle()
  yield* host.remove("self")
  expect(seen).toMatchObject([{ _tag: "WouldDeadlock", id: "self" }, { _tag: "WouldDeadlock", id: "self" }])
}))

// ---- parked stops (behaviours 08 and 09)
it.effect("BEH-BR-045, 074, 079: a removal that runs out of time parks every stop it began; repeated, it goes on from there", () => Effect.gen(function* () {
  const log: Array<string> = []
  const gate = yield* Deferred.make<void>()
  const { host } = yield* installed(chain(log), { drainTimeout: "5 seconds" })
  const seen = yield* recorder(host)
  const using = yield* holding(host, B, gate)
  const first = yield* Effect.forkChild(Effect.flip(host.remove("a")))
  yield* settle
  const joined = yield* Effect.forkChild(Effect.flip(host.remove("a", { drain: "1 second" })))
  yield* TestClock.adjust("4999 millis")
  expect(yield* entry(host, "a")).toMatchObject({ parked: false })
  yield* TestClock.adjust("1 millis")
  for (const call of [first, joined]) expect(yield* Fiber.join(call)).toMatchObject({ _tag: "DrainTimeout", ...id("b"), leases: 1, target: id("a") })
  const parked = yield* host.awaitIdle()
  expect(parked.plugins).toMatchObject([{ id: "a", state: "stopping", reason: "remove", next: "gone", parked: true }, { id: "b", state: "stopping", reason: "dependency-loss", next: "waiting", parked: true }])
  expect(yield* Schema.decodeUnknownEffect(HostSnapshot)(JSON.parse(JSON.stringify(parked)))).toEqual(parked)
  expect(yield* host.inspect("a")).toMatchObject({ parked: true, pending: { operation: "remove" } })
  expect(yield* host.inspect("b")).not.toHaveProperty("pending")
  // Nothing completes unattended, even once the lease has ended.
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(using)
  yield* TestClock.adjust("1 hour")
  expect(log).toEqual([])
  expect(yield* host.snapshot).toBe(parked)
  yield* host.remove("a")
  expect(log).toEqual(["b closed before a", "a closed"])
  expect(states(yield* host.snapshot)).toEqual({ b: "waiting" })
  yield* settle
  expect(seen.map(brief)).toEqual([
    "active>stopping a operator", "active>stopping b dependency-loss", "drain-timeout b 1 for a", "stop-parked a 0", "stop-parked b 1 for a",
    "stop-resumed a operator", "stop-resumed b cascade", "stopping>waiting b system", "plugin-removed a"
  ])
  expect(new Set(seen.slice(2, 5).map((e) => e.revision)).size).toBe(1)
  expect(yield* Schema.decodeUnknownEffect(Schema.Array(HostEvent))(JSON.parse(JSON.stringify(seen)))).toEqual(seen)
}))

it.effect("BEH-BR-074: a repeated removal may run out of time again, or be forced", () => Effect.gen(function* () {
  const { host } = yield* installed(chain())
  const using = yield* holding(host, A, yield* Deferred.make<void>())
  yield* settle
  const attempt = (options: RemoveOptions) => Effect.gen(function* () {
    const call = yield* Effect.forkChild(Effect.exit(host.remove("a", options)))
    yield* settle
    yield* TestClock.adjust("1 second")
    return yield* Fiber.join(call)
  })
  for (const _ of [1, 2]) {
    const error = failureOf(yield* attempt({ drain: "1 second" }))
    expect(error).toMatchObject({ _tag: "DrainTimeout", ...id("a"), leases: 1 })
    expect((error as DrainTimeout).target).toBeUndefined()
  }
  expect(yield* attempt({ drain: "1 second", force: true })).toEqual(Exit.void)
  expect(failureOf(yield* Fiber.join(using))).toMatchObject({ _tag: "LeaseRevoked" })
}))

it.effect("BEH-BR-073, 074: removing a dependent that is parked finishes its stop, then removes it; its provider stays parked", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<void>()
  const { host } = yield* installed(chain())
  yield* holding(host, B, gate)
  yield* settle
  const failing = yield* Effect.forkChild(Effect.flip(host.remove("a", { drain: "1 second" })))
  yield* TestClock.adjust("1 second")
  yield* Fiber.join(failing)
  const seen = yield* recorder(host)
  const removing = yield* Effect.forkChild(host.remove("b"))
  yield* settle
  expect(yield* entry(host, "b")).toMatchObject({ reason: "remove", next: "waiting", parked: false })
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(removing)
  yield* settle
  expect(seen.map(brief)).toEqual(["stop-resumed b operator", "stopping>waiting b system", "plugin-removed b"])
  expect(yield* entry(host, "a")).toMatchObject({ state: "stopping", parked: true })
  yield* host.remove("a")
  expect((yield* host.snapshot).plugins).toEqual([])
}))

it.effect("BEH-BR-073: a removal that meets a stop the host began waits for it, and is then decided by where the plugin landed", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<void>()
  const { host } = yield* installed(chain())
  yield* holding(host, B, gate)
  yield* settle
  const provider = yield* Effect.forkChild(host.remove("a"))
  yield* settle
  const dependent = yield* Effect.forkChild(host.remove("b"))
  const gaveUp = yield* Effect.forkChild(host.remove("b"))
  yield* settle
  expect(yield* host.inspect("b")).not.toHaveProperty("pending")
  yield* Fiber.interrupt(gaveUp)
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(provider)
  yield* Fiber.join(dependent)
  expect((yield* host.snapshot).plugins).toEqual([])
}))

it.effect("BEH-BR-080: a provider's removal takes over a parked removal of its dependent, which then only waits", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<void>()
  const { host } = yield* installed(chain())
  yield* holding(host, B, gate)
  yield* settle
  const failing = yield* Effect.forkChild(Effect.flip(host.remove("b", { drain: "1 second" })))
  yield* TestClock.adjust("1 second")
  yield* Fiber.join(failing)
  const seen = yield* recorder(host)
  const provider = yield* Effect.forkChild(host.remove("a"))
  yield* settle
  expect(yield* entry(host, "b")).toMatchObject({ reason: "dependency-loss", next: "waiting", parked: false })
  expect(yield* host.inspect("b")).not.toHaveProperty("pending")
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(provider)
  expect(states(yield* host.snapshot)).toEqual({ b: "waiting" })
  yield* settle
  expect(seen.map(brief)).toEqual(["active>stopping a operator", "stop-resumed b cascade ends remove", "stopping>waiting b system", "plugin-removed a"])
}))

it.effect("BEH-BR-079: two removals share a dependent's stop; when the one that drives it gives up, the other goes on under its own limit", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<void>()
  const { host } = yield* installed([service("a", A, []), service("c", C, []), service("both", B, [A, C])])
  yield* holding(host, B, gate)
  yield* settle
  const short = yield* Effect.forkChild(Effect.flip(host.remove("a", { drain: "1 second" })))
  yield* settle
  const long = yield* Effect.forkChild(host.remove("c", { drain: "10 seconds" }))
  yield* TestClock.adjust("1 second")
  expect(yield* Fiber.join(short)).toMatchObject({ _tag: "DrainTimeout", ...id("both") })
  yield* settle
  expect(yield* host.snapshot).toMatchObject({ plugins: [{ id: "a", parked: true }, { id: "c", parked: false }, { id: "both", parked: false }] })
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(long)
  expect(states(yield* host.snapshot)).toEqual({ a: "stopping", both: "waiting" })
}))

it.effect("BEH-BR-079: the limit also runs while a dependent builds or drains under another call; force takes its leases, never its build", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<void>()
  const { host } = yield* installed(chain())
  yield* host.install(Plugin.define({ id: "slow", requires: [A], provides: [], build: Layer.effectDiscard(Deferred.await(gate)) }))
  const using = yield* holding(host, B, yield* Deferred.make<void>())
  yield* settle
  const patient = yield* Effect.forkChild(host.remove("b", { drain: "forever" }))
  yield* settle
  const forced = yield* Effect.forkChild(host.remove("a", { drain: "1 second", force: true }))
  yield* TestClock.adjust("1 second")
  yield* Fiber.join(patient)
  expect(failureOf(yield* Fiber.join(using))).toMatchObject({ _tag: "LeaseRevoked" })
  expect(states(yield* host.snapshot)).toEqual({ a: "stopping", slow: "starting" })
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(forced)
  expect(states(yield* host.snapshot)).toEqual({ slow: "waiting" })
}))

it.effect("BEH-BR-079: a removal gives up on a dependent's build with no leases counted; the build goes on and is discarded", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<void>()
  const { host } = yield* installed([service("a", A, [])])
  yield* host.install(Plugin.define({ id: "slow", requires: [A], provides: [], build: Layer.effectDiscard(Deferred.await(gate)) }))
  const removing = yield* Effect.forkChild(Effect.flip(host.remove("a", { drain: "1 second" })))
  yield* TestClock.adjust("1 second")
  expect(yield* Fiber.join(removing)).toMatchObject({ _tag: "DrainTimeout", ...id("slow"), leases: 0, target: id("a") })
  yield* Deferred.succeed(gate, undefined)
  yield* settle
  expect(states(yield* host.awaitIdle())).toEqual({ a: "stopping", slow: "waiting" })
  yield* host.remove("a")
}))

it.effect("BEH-BR-074: a stop whose scope already closes when the call gives up is not parked and ends by itself", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<void>()
  const { host } = yield* installed([service("a", A, []), service("held", B, [A]), service("closes", C, [A], [], Effect.sleep("3 seconds"))])
  yield* holding(host, B, gate)
  yield* settle
  const removing = yield* Effect.forkChild(Effect.flip(host.remove("a", { drain: "1 second" })))
  yield* settle
  yield* TestClock.adjust("1 second")
  yield* Fiber.join(removing)
  expect(yield* host.snapshot).toMatchObject({ plugins: [{ id: "a", parked: true }, { id: "held", parked: true }, { id: "closes", state: "stopping", parked: false }] })
  yield* TestClock.adjust("2 seconds")
  yield* settle
  expect(states(yield* host.snapshot)).toEqual({ a: "stopping", held: "stopping", closes: "waiting" })
}))

it.effect("BEH-BR-067: interrupting the caller ends its wait, not the removal", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<void>()
  const { host } = yield* installed(chain())
  yield* holding(host, A, gate)
  yield* settle
  const removing = yield* Effect.forkChild(host.remove("a"))
  yield* settle
  yield* Fiber.interrupt(removing)
  yield* Deferred.succeed(gate, undefined)
  yield* settle
  expect(states(yield* host.awaitIdle())).toEqual({ b: "waiting" })
}))

// ---- the close of the host (behaviour 12)
it.effect("BEH-BR-075, 105, 107: a closing host takes over running and parked stops, refuses leases, and takes back what is left after its limit", () => Effect.gen(function* () {
  const log: Array<string> = []
  const { close, host } = yield* installed([...chain(log), service("c", C, [], log)], { shutdownTimeout: "10 seconds" })
  const using = [yield* holding(host, B, yield* Deferred.make<void>(), log), yield* holding(host, C, yield* Deferred.make<void>(), log)]
  yield* settle
  const parked = yield* Effect.forkChild(Effect.flip(host.remove("a", { drain: "1 second" })))
  yield* TestClock.adjust("1 second")
  yield* Fiber.join(parked)
  const running = yield* Effect.forkChild(Effect.flip(host.remove("c", { drain: "2 seconds" })))
  const seen = yield* recorder(host)
  const closing = yield* Effect.forkChild(close)
  yield* settle
  expect(yield* Fiber.join(running)).toMatchObject({ _tag: "HostClosed" })
  expect(yield* Effect.flip(host.use(A, Effect.succeed))).toMatchObject({ _tag: "ServiceUnavailable" })
  for (const plugin of (yield* host.snapshot).plugins) expect(plugin).toMatchObject({ state: "stopping", reason: "shutdown", next: "gone", parked: false })
  yield* TestClock.adjust("9999 millis")
  expect(log).toEqual([])
  yield* TestClock.adjust("1 millis")
  yield* Fiber.join(closing)
  for (const fiber of using) expect(failureOf(yield* Fiber.join(fiber))).toMatchObject({ _tag: "LeaseRevoked" })
  expect(log.filter((l) => l.startsWith("callback"))).toHaveLength(2)
  expect(log.indexOf("b closed before a")).toBeLessThan(log.indexOf("a closed"))
  expect((yield* host.snapshot).plugins).toEqual([])
  yield* settle
  expect(seen.map(brief)).toEqual(expect.arrayContaining(["stop-resumed a shutdown ends remove", "stop-resumed b shutdown", "lease-revoked b 1", "lease-revoked c 1"]))
  expect(seen.at(-1)?.type).toBe("closed")
}))

it.effect("BEH-BR-105: one limit covers the whole close, and nothing is granted meanwhile, not even a service of the application", () => Effect.gen(function* () {
  const { close, host } = yield* installed(chain(), { shutdownTimeout: "10 seconds", base: Context.make(C, "base") })
  yield* holding(host, A, yield* Deferred.make<void>())
  yield* holding(host, B, yield* Deferred.make<void>())
  yield* settle
  const closing = yield* Effect.forkChild(close)
  yield* settle
  expect(yield* Effect.flip(host.use(C, Effect.succeed))).toMatchObject({ _tag: "ServiceUnavailable", serviceId: "test/C" })
  yield* TestClock.adjust("10 seconds")
  yield* settle
  expect(closing.pollUnsafe()).toEqual(Exit.void)
}))

it.effect("BEH-BR-075: a scope that already closes when the host does is closed once and told once", () => Effect.gen(function* () {
  const log: Array<string> = []
  const { close, host } = yield* installed([service("a", A, [], log, Effect.sleep("1 second"))])
  const seen = yield* recorder(host)
  const removing = yield* Effect.forkChild(Effect.flip(host.remove("a")))
  yield* settle
  const closing = yield* Effect.forkChild(close)
  yield* settle
  expect(yield* Fiber.join(removing)).toMatchObject({ _tag: "HostClosed" })
  yield* TestClock.adjust("1 second")
  yield* Fiber.join(closing)
  yield* settle
  expect(log).toEqual(["a closed"])
  expect(seen.map(brief)).toEqual(["active>stopping a operator", "plugin-removed a", "closed"])
}))

it.effect("BEH-BR-039: a build that fails while the host closes says nothing about the plugin", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<void, string>()
  const { close, host } = yield* closable({ staleFailureLimit: 1 })
  yield* host.install(Plugin.define({ id: "slow", requires: [], provides: [], build: Layer.effectDiscard(Deferred.await(gate)) }))
  const seen = yield* recorder(host)
  const closing = yield* Effect.forkChild(close)
  yield* settle
  yield* Deferred.fail(gate, "late")
  yield* Fiber.join(closing)
  yield* settle
  expect(seen.map(brief)).toEqual(["build-finished slow failure stale 1", "plugin-removed slow", "closed"])
}))

it.effect("BEH-BR-086: a lease on two plugins is taken back once, and a callback that fails by itself keeps its own error", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, []), service("c", C, [])])
  const seen = yield* recorder(host)
  const using = yield* Effect.forkChild(Effect.exit(host.useAll([A, C], () => Effect.uninterruptible(Effect.andThen(Effect.sleep("5 seconds"), Effect.fail("mine"))))))
  yield* settle
  const first = yield* Effect.forkChild(host.remove("a", { drain: "1 second", force: true }))
  const second = yield* Effect.forkChild(host.remove("c", { drain: "2 seconds", force: true }))
  yield* settle
  yield* TestClock.adjust("5 seconds")
  yield* Fiber.join(first)
  yield* Fiber.join(second)
  yield* settle
  expect(yield* Fiber.join(using)).toEqual(Exit.fail("mine"))
  expect(seen.map(brief).filter((e) => e.startsWith("lease"))).toEqual(["lease-revoked a 1"])
}))

// ---- all of it at once
/** Small, seeded and repeatable: a failure names its seed. */
const random = (seed: number) => (below: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % below }
const RUNS = Number(process.env["RACE_RUNS"] ?? 150)

it.effect("INV-BR-005, 006, 009: whatever order things happen in, nothing closes under a user of it, and the host always comes to rest", () => Effect.gen(function* () {
  const keys: Plugin.Keys = [A, B, C, D], needs: ReadonlyArray<ReadonlyArray<number>> = [[], [0], [0], [1, 2]]
  for (let seed = 1; seed <= RUNS; seed++) {
    const pick = random(seed), wrong: Array<string> = [], open = [0, 0, 0, 0], users = [0, 0, 0, 0]
    const pause = Effect.suspend(() => pick(3) === 0 ? Effect.sleep(pick(400)) : Effect.yieldNow)
    const plugin = (n: number): Plugin.Any => Plugin.define({
      id: `p${n}`, requires: needs[n]!.map((k) => keys[k]!), provides: [keys[n]!] as const,
      build: Layer.effect(keys[n]!, Effect.gen(function* () {
        yield* Effect.addFinalizer(() => Effect.andThen(pause, Effect.sync(() => {
          if (users[n]! > 0) wrong.push(`p${n} closed under a lease or a dependent`)
          for (const k of needs[n]!) { if (open[k] !== 1) wrong.push(`p${n} outlived p${k}`); users[k]!-- }
          open[n]!--
        })))
        for (const k of needs[n]!) users[k]!++
        if (++open[n]! > 1) wrong.push(`p${n} runs twice`)
        yield* pause
        if (pick(8) === 0) return yield* Effect.fail("unlucky")
        return `p${n}`
      }))
    } as never)
    const { close, host } = yield* closable({ concurrency: 1 + pick(3), drainTimeout: 200, shutdownTimeout: 1000 })
    const use = (n: number) => host.use(keys[n]!, () => Effect.acquireUseRelease(
      Effect.sync(() => { if (open[n] !== 1) wrong.push(`p${n} leased while closed`); users[n]!++ }), () => Effect.andThen(pause, pause), () => Effect.andThen(pause, Effect.sync(() => { users[n]!-- }))
    ), pick(3) === 0 ? { timeout: 1 + pick(300) } : {})
    const steps = Array.from({ length: 30 }, () => Effect.suspend((): Effect.Effect<unknown, unknown> => {
      const n = pick(4)
      return [() => host.install(plugin(n)), () => use(n), () => host.remove(`p${n}`), () => host.remove(`p${n}`, { drain: pick(100), force: true }), () => Effect.timeoutOption(host.remove(`p${n}`), pick(100))][pick(5)]!()
    }))
    const all = yield* Effect.forkChild(Effect.forEach(steps, (step) => Effect.andThen(pause, Effect.exit(step)), { concurrency: 6 }))
    const early = pick(4) === 0
    if (early) { yield* TestClock.adjust(pick(2000)); yield* settle }
    else { for (let i = 0; i < 60 && all.pollUnsafe() === undefined; i++) { yield* TestClock.adjust(500); yield* settle } expect(all.pollUnsafe(), `seed ${seed}: a call never ended`).toBeDefined() }
    const closing = yield* Effect.forkChild(close)
    for (let i = 0; i < 60 && (closing.pollUnsafe() === undefined || all.pollUnsafe() === undefined); i++) { yield* TestClock.adjust(500); yield* settle }
    expect([closing.pollUnsafe() !== undefined, all.pollUnsafe() !== undefined], `seed ${seed}: the host never closed`).toEqual([true, true])
    const events = yield* Stream.runCollect(host.events)
    const folded: Record<string, string> = {}
    for (const e of events) {
      if (e.type === "plugin-installed") folded[e.plugin.id] = e.state
      else if (e.type === "plugin-removed") delete folded[e.plugin.id]
      else if (e.type === "state-changed") { if (folded[e.plugin.id] !== e.from) wrong.push(`${e.plugin.id} left ${e.from} while ${folded[e.plugin.id]}`); folded[e.plugin.id] = e.to }
    }
    expect({ seed, wrong, open, users, folded, left: (yield* host.snapshot).plugins }).toEqual({ seed, wrong: [], open: [0, 0, 0, 0], users: [0, 0, 0, 0], folded: {}, left: [] })
  }
}), 30_000)
