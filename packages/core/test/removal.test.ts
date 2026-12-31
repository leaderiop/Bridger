// Behaviours 06, 08 and 09: removing plugins while others use them, seen only through the host's own members.
import { expect } from "@effect/vitest"
import { Clock, Cause, Context, Deferred, Effect, Exit, Fiber, Layer, References, Schedule, Schema, Scope, Stream } from "effect"
import { TestClock } from "effect/testing"
import { GateRefused, Annotation, AuditWriteFailed, Bridger, type ChildHandle, Event, HostEvent, HostSnapshot, Plugin, type StopOptions, verifyAuditSequence } from "../src/index.js"
import { heldIds, including, A, audit, B, brief, broken, C, chain, closable, containing, D, diamond, entry, errorOf, failureOf, fingerprints, fork, gate, holding, id, installed, logged, recorder, service, settle, stamp, states, told, the, field, matching, based } from "./support.js"
import { it } from "./watched.js"

// ---- removal (behaviour 06)
const Step = Annotation.key("test/step", { schema: Schema.Number, combine: (_, b) => b, monotonic: false, flows: ["audit"] })
it.effect("BEH-BR-041, 043, 044: dependents close first and may use their providers meanwhile; they stay installed and start again with a new provider", () => Effect.gen(function* () {
  const log: Array<string> = []
  const { host } = yield* installed(diamond(log))
  const seen = yield* recorder(host)
  yield* host.plugin("a").remove()
  expect(log[0]).toBe("d closed before b,c")
  expect(log.slice(1, 3).toSorted()).toEqual(["b closed before a", "c closed before a"])
  expect(log[3]).toBe("a closed")
  const after = yield* host.snapshot
  expect(after.plugins).toMatchObject([{ id: "b", state: "waiting", missingServiceIds: ["test/A"] }, { id: "c", state: "waiting" }, { id: "d", state: "waiting", missingServiceIds: ["test/B", "test/C"] }])
  expect(after.availableServiceIds).toEqual(["@bridger/core/Events", "@bridger/core/Host"])
  yield* settle
  // Hidden together, in one revision, and each told what made it stop.
  const stops = seen.filter((e) => e.type === "state-changed" && e.to === "stopping")
  expect(stops.map(brief)).toEqual(["active>stopping a operator", "active>stopping b dependency-loss", "active>stopping d dependency-loss", "active>stopping c dependency-loss"])
  expect(new Set(stops.map((e) => e.revision)).size).toBe(1)
  expect(stops.map((e) => [e.reason, e.causeSeq])).toEqual([["remove", undefined], ["dependency-loss", the(stops[0]).seq], ["dependency-loss", the(stops[1]).seq], ["dependency-loss", the(stops[0]).seq]])
  expect(brief(the(seen.at(-1)))).toBe("plugin-removed a")
  yield* host.install(service("a2", A, []))
  expect(states(yield* host.awaitIdle())).toEqual({ a2: "active", b: "active", c: "active", d: "active" })
}))

it.effect("BEH-BR-041, 071: a plugin that holds nothing goes at once; an unknown one, or one of a closed host, is refused", () => Effect.gen(function* () {
  const { close, host } = yield* closable({ limits: { concurrency: 1 } })
  const gate = yield* Deferred.make<void>()
  yield* host.install(service("waits", B, [A]))
  yield* host.install(service("off", C, []), { disabled: true })
  yield* host.install(Plugin.fromLayer({ id: "bad", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.fail("broken"))), { onFailure: "report" })
  yield* host.awaitIdle({ everyRealm: true })
  yield* host.install(Plugin.fromLayer({ id: "slow", requires: [], provides: [] }, () => Layer.effectDiscard(Deferred.await(gate))), { onFailure: "report" })
  yield* host.install(service("queued", D, []), { onFailure: "report" })
  for (const name of ["waits", "off", "bad", "queued"]) yield* host.plugin(name).remove()
  expect(states(yield* host.snapshot)).toEqual({ slow: "starting" })
  expect(yield* Effect.flip(host.plugin("waits").remove())).toMatchObject({ _tag: "UnknownPlugin", ...id("waits") })
  expect(yield* Effect.flip(host.plugin({ id: "slow", realm: "other" }).remove())).toMatchObject({ _tag: "UnknownPlugin", realm: "other" })
  yield* Deferred.succeed(gate, undefined)
  yield* close
  expect(yield* Effect.flip(host.plugin("slow").remove())).toMatchObject({ _tag: "HostClosed" })
}))

it.effect("BEH-BR-024: a handle removes its own installation, never a later one of the same id", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  const first = yield* host.install(service("a", A, []))
  yield* first.requireActive()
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
    const leaky = Plugin.fromLayer({ id: "leaky", requires: [], provides: [A] }, () => Layer.effect(A, Effect.gen(function* () {
      yield* Effect.addFinalizer(() => Effect.suspend(() => { closes++; return Effect.die("disk full") }))
      yield* Effect.addFinalizer(() => Effect.die(new Error("socket stuck")))
      return "x"
    })))
    const { host } = yield* installed([leaky, service("b", B, [A])])
    const error = yield* Effect.flip(host.plugin("leaky").remove())
    expect(error).toMatchObject({ _tag: "CleanupError", ...id("leaky"), message: "socket stuck", causes: [{ message: "socket stuck" }, { message: "disk full" }] })
    expect(yield* entry(host, "leaky")).toMatchObject({ state: "failed", failure: { phase: "cleanup", message: "socket stuck", causes: [{ message: "socket stuck" }, { message: "disk full" }] } })
    expect(yield* Effect.flip(host.install(service("a2", A, [])))).toMatchObject({ _tag: "DuplicateProvider" })
    yield* host.plugin("leaky").remove()
    yield* settle
    expect(closes).toBe(1)
    expect(states(yield* host.snapshot)).toEqual({ b: "waiting" })
  }).pipe(Effect.provide(layer))
  expect(lines.filter((l) => l.startsWith("Warn"))).toEqual([matching(/leaky.*acknowledged, not released: socket stuck; disk full/)])
}))

it.effect("BEH-BR-046: a dependent whose cleanup fails keeps its own failure and does not fail its provider's removal", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, []), service("b", B, [A], [], Effect.die("stuck"))])
  yield* host.plugin("a").remove()
  expect(yield* host.snapshot).toMatchObject({ plugins: [{ id: "b", state: "failed", failure: { phase: "cleanup", message: "stuck" } }] })
}))

it.effect("BEH-BR-039, 071: a build that runs is left to end and discarded, whether it succeeds or fails", () => Effect.gen(function* () {
  for (const end of ["success", "failure"] as const) {
    const log: Array<string> = []
    const gate = yield* Deferred.make<void, string>()
    const host = yield* Bridger.make()
    yield* host.install(Plugin.fromLayer({ id: "slow", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.andThen(Effect.addFinalizer(() => Effect.sync(() => { log.push("closed") })), Deferred.await(gate)))), { onFailure: "report" })
    const seen = yield* recorder(host)
    const first = yield* Effect.forkChild(host.plugin("slow").remove())
    yield* settle
    const second = yield* Effect.forkChild(host.plugin("slow").remove())
    yield* settle
    expect(yield* host.plugin("slow").inspect).toMatchObject({ state: "starting", pending: { operation: "remove" } })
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
  yield* host.install(Plugin.fromLayer({ id: "slow", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.andThen(Effect.addFinalizer(() => Effect.die("stuck")), Deferred.await(gate)))), { onFailure: "report" })
  yield* settle
  const removing = yield* Effect.forkChild(Effect.flip(host.plugin("slow").remove()))
  yield* settle
  yield* Deferred.fail(gate, "late")
  expect(yield* Fiber.join(removing)).toMatchObject({ _tag: "CleanupError", causes: [{ message: "stuck" }] })
}))

it.effect("BEH-BR-035, 039, 043: a provider that leaves waits for a dependent's build, which comes up only to stop; a queued one just waits again", () => Effect.gen(function* () {
  const log: Array<string> = []
  const gate = yield* Deferred.make<void>()
  const host = yield* Bridger.make({ limits: { concurrency: 1 } })
  yield* host.install(service("a", A, [], log))
  yield* host.awaitIdle()
  yield* host.install(Plugin.fromLayer({ id: "slow", requires: [A], provides: [B] }, () => Layer.effect(B, Effect.gen(function* () {
    yield* Effect.addFinalizer(() => Effect.sync(() => { log.push("slow closed") }))
    yield* Deferred.await(gate)
    return yield* A
  }))), { onFailure: "report" })
  yield* host.install(service("queued", C, [A], log), { onFailure: "report" })
  const seen = yield* recorder(host)
  const removing = yield* Effect.forkChild(host.plugin("a").remove())
  yield* settle
  expect(states(yield* host.snapshot)).toEqual({ a: "stopping", slow: "starting", queued: "waiting" })
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(removing)
  expect(log).toEqual(["slow closed", "a closed"])
  expect(states(yield* host.snapshot)).toEqual({ slow: "waiting", queued: "waiting" })
  yield* settle
  expect(seen.map(brief)).toEqual(["active>stopping a operator", "starting>waiting queued dependency-loss", "build-finished slow success", "starting>active slow system", "active>stopping slow dependency-loss", "stopping>waiting slow system", "plugin-removed a"])
  expect(seen[1]).toMatchObject({ causeSeq: the(seen[0]).seq })
  expect(seen[4]).toMatchObject({ causeSeq: the(seen[0]).seq, reason: "dependency-loss", revision: the(seen[3]).revision })
}))

it.effect("BEH-BR-039: a build that keeps failing while its provider comes and goes does not become failed, but is reported", () => Effect.gen(function* () {
  let gate = yield* Deferred.make<void, string>()
  const host = yield* Bridger.make({ limits: { staleFailureLimit: 2 } })
  yield* host.install(Plugin.fromLayer({ id: "x", requires: [A], provides: [] }, () => Layer.effectDiscard(Effect.suspend(() => Deferred.await(gate)))))
  const seen = yield* recorder(host)
  for (const round of [1, 2]) {
    yield* host.install(service("a", A, []), { onFailure: "report" })
    yield* settle
    const removing = yield* Effect.forkChild(host.plugin("a").remove())
    yield* settle
    yield* Deferred.fail(gate, "late")
    yield* Fiber.join(removing)
    gate = yield* Deferred.make<void, string>()
    expect(yield* entry(host, "x")).toEqual({ ...id("x"), requires: ["test/A"], optional: [], provides: [], allowChildren: true, mandatoryServiceIds: [], state: "waiting", missingServiceIds: ["test/A"], ...(round === 2 && { flapping: { discardedFailures: 2 } }) })
  }
  yield* settle
  expect(seen.map(brief).filter((e) => e.startsWith("build-f"))).toEqual(["build-finished a success", "build-finished x failure stale 1", "build-finished a success", "build-finished x failure stale 2", "build-flapping x 2"])
  yield* host.install(service("a", A, []), { onFailure: "report" })
  yield* Deferred.succeed(gate, undefined)
  yield* host.awaitIdle()
  yield* host.plugin("a").remove()
  expect(yield* entry(host, "x")).not.toHaveProperty("flapping")
}))

// ---- leases (behaviour 09)
it.effect("BEH-BR-042, 081: a running callback keeps its provider open, and what stops with it, while new ones are refused", () => Effect.gen(function* () {
  const log: Array<string> = []
  const gate = yield* Deferred.make<void>()
  const { host } = yield* installed(chain(log))
  const using = yield* holding(host, A, gate, log)
  yield* settle
  expect(yield* host.plugin("a").inspect).toMatchObject({ leases: 1, parked: false })
  const removing = yield* Effect.forkChild(host.plugin("a").remove())
  yield* settle
  expect(log).toEqual([])
  expect(yield* entry(host, "a")).toMatchObject({ state: "stopping", reason: "remove", next: "gone", parked: false })
  expect(yield* Effect.flip(host.use(A, Effect.succeed))).toMatchObject({ _tag: "ServiceUnavailable", serviceId: "test/A" })
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(removing)
  expect(log).toEqual(["callback done", "b closed before a", "a closed"])
  expect(yield* Fiber.join(using)).toEqual(Exit.succeed("a"))
}))

it.effect("BEH-BR-081: a service that is not there names the plugin that would provide it, and what that does instead", () => Effect.gen(function* () {
  const { close, host } = yield* closable({ timeouts: { drain: "1 second" } }), gate = yield* Deferred.make<void>()
  const why = Effect.map(Effect.flip(host.use(B, Effect.succeed)), (error) => [error._tag === "ServiceUnavailable" && error.provider, error.message])
  const nobody = [undefined, "test/B is not available: nobody provides it"], b = (state: string) => [{ ...id("b"), state }, `test/B is not available: plugin b, which provides it, is ${state}`]
  const needsA = "test/B is not available: plugin b, which provides it, waits for test/A, "
  expect(yield* why).toEqual(nobody)
  yield* host.install(service("b", B, [A]))
  expect(yield* why).toEqual([{ ...id("b"), state: "waiting", waitsFor: [{ serviceId: "test/A" }] }, `${needsA}which nobody provides`])
  // The provider is there, but will not come up: something else has to be done about that.
  yield* host.install({ ...broken("a"), provides: [A] }, { onFailure: "report" })
  yield* host.awaitIdle({ everyRealm: true })
  expect((yield* why)[1]).toBe(`${needsA}whose provider plugin a failed: broken`)
  yield* host.plugin("a").remove()
  yield* host.plugin("b").disable()
  expect(yield* why).toEqual(b("disabled"))
  // One that is disabled holds nothing: whoever would really provide it is named.
  yield* host.install({ ...broken("b2"), provides: [B] }, { onFailure: "report" })
  yield* host.awaitIdle({ everyRealm: true })
  expect(yield* why).toEqual([{ ...id("b2"), state: "failed", failure: { phase: "build", code: "BuildFailed", message: "broken" } }, "test/B is not available: plugin b2, which provides it, failed: broken"])
  yield* host.plugin("b2").remove()
  yield* host.install(service("a", A, []))
  yield* host.plugin("b").enable()
  yield* host.awaitIdle({ everyRealm: true })
  yield* holding(host, B, gate)
  yield* settle
  yield* fork(host.plugin("b").remove())
  expect(yield* why).toEqual(b("stopping"))
  // Not another realm's, which may be another tenant's.
  expect(yield* Effect.flip((yield* host.realms.open("acme", { isolate: [B] })).use(B, Effect.succeed))).not.toHaveProperty("provider")
  yield* Deferred.succeed(gate, undefined)
  yield* settle
  // Of a host that closes no plugin is to blame, though one that provides it is still there.
  yield* host.install(service("b", B, []))
  yield* host.awaitIdle({ everyRealm: true })
  const last = yield* Deferred.make<void>()
  yield* holding(host, B, last)
  yield* settle
  const closing = yield* fork(close)
  expect([yield* why, states(yield* host.snapshot)]).toMatchObject([[false, "the host is closing or closed"], { b: "stopping" }])
  yield* Deferred.succeed(last, undefined)
  yield* Fiber.join(closing)
}))

it.effect("INV-BR-015: a call with another key object than the provider's gets no lease, whichever of its keys that is", () => Effect.gen(function* () {
  class Copy extends Context.Service<Copy, number>()("test/A") {}
  class BaseCopy extends Context.Service<BaseCopy, number>()("test/C") {}
  const { host } = yield* installed(chain(), { base: based(C, "base") })
  const ran = Effect.die("ran"), mismatch = { _tag: "KeyMismatch", serviceId: "test/A", message: containing("test/A") }
  for (const call of [
    host.use(Copy, () => ran), host.useAll({ B, Copy }, () => ran), Effect.scoped(host.lease({ Copy })),
    // Each key counts, not only the first of its id.
    host.useAll({ A, Copy }, () => ran), host.useAll({ Copy, A }, () => ran), Effect.scoped(host.lease({ A, Copy }))
  ]) expect(yield* errorOf(call)).toMatchObject(mismatch)
  expect([yield* host.plugin("a").inspect, yield* host.plugin("b").inspect]).toMatchObject([{ leases: 0 }, { leases: 0 }])
  // The base declares its keys as a plugin does.
  expect(yield* errorOf(host.use(BaseCopy, () => ran))).toMatchObject({ _tag: "KeyMismatch", serviceId: "test/C" })
  expect(yield* host.use(C, Effect.succeed)).toBe("base")
  yield* host.plugin("a").remove()
  expect(yield* errorOf(host.use(Copy, () => ran))).toMatchObject({ _tag: "ServiceUnavailable" })
}))

it.effect("BEH-BR-082: useAll leases all or none, once per plugin, and hands services over by name", () => Effect.gen(function* () {
  const { host } = yield* installed(chain(), { base: based(C, "base") })
  let ran = false
  expect(yield* Effect.flip(host.useAll({ D, A, first: Context.Service<"z", string>("a/first") }, () => Effect.sync(() => { ran = true })))).toMatchObject({ _tag: "ServiceUnavailable", serviceId: "a/first" })
  expect(ran).toBe(false)
  expect(yield* host.plugin("a").inspect).toMatchObject({ leases: 0 })
  expect(yield* host.useAll({ B, C, A, again: B }, (services) => Effect.gen(function* () {
    expect(yield* host.plugin("a").inspect).toMatchObject({ leases: 1 })
    expect(yield* heldIds).toEqual(["a", "b"])
    return services
  }))).toEqual({ A: "a", B: "b", C: "base", again: "b" })
  expect(yield* host.plugin("b").inspect).toMatchObject({ leases: 0 })
}))

it.effect("BEH-BR-084: the caller's failure, environment and interruption pass through; finalizers run before the lease ends", () => Effect.gen(function* () {
  const { host } = yield* installed(chain())
  expect(yield* Effect.flip(host.use(A, () => Effect.fail("mine")))).toBe("mine")
  expect(failureOf(yield* Effect.exit(host.use(A, (): Effect.Effect<never> => { throw new Error("thrown") })))).toEqual(new Error("thrown"))
  expect(yield* host.use(A, (a) => Effect.map(D, (d) => a + d)).pipe(Effect.provideService(D, "!"))).toBe("a!")
  const held: Array<number> = []
  const using = yield* Effect.forkChild(host.use(A, () => Effect.never.pipe(Effect.onInterrupt(() => Effect.andThen(settle, Effect.map(Effect.orDie(host.plugin("a").inspect), (x) => { held.push(x.leases) }))))))
  yield* settle
  yield* Fiber.interrupt(using)
  expect(held).toEqual([1])
  expect(yield* host.plugin("a").inspect).toMatchObject({ leases: 0 })
}))

it.effect("BEH-BR-087: a call's own limit interrupts the callback, lets it clean up, and is reported", () => Effect.gen(function* () {
  const { host } = yield* installed(chain(), { base: based(C, "base") })
  const seen = yield* recorder(host)
  const log: Array<string> = []
  const never = Effect.never.pipe(Effect.onInterrupt(() => Effect.sync(() => { log.push("cleaned") })))
  const calls = yield* Effect.forkChild(Effect.all([Effect.flip(host.useAll({ B, A }, () => never, { timeout: "2 seconds" })), Effect.flip(host.use(C, () => never, { timeout: "2 seconds" })), host.use(A, Effect.succeed, { timeout: "2 seconds" })], { concurrency: "unbounded" }))
  yield* settle
  yield* TestClock.adjust("1999 millis")
  expect(log).toEqual([])
  yield* TestClock.adjust("1 millis")
  expect(yield* Fiber.join(calls)).toMatchObject([{ _tag: "LeaseTimeout", of: { kind: "service", id: "test/A" }, timeout: 2000 }, { _tag: "LeaseTimeout", of: { kind: "service", id: "test/C" } }, "a"])
  yield* settle
  expect(log).toEqual(["cleaned", "cleaned"])
  expect(seen.map(brief)).toEqual(["lease-timeout a test/A", "lease-timeout test/C"])
  expect(yield* host.plugin("a").inspect).toMatchObject({ leases: 0 })
}))

it.effect("BEH-BR-085, 086: force waits for the limit, then interrupts the callback, not its caller, and closes after its finalizers", () => Effect.gen(function* () {
  const log: Array<string> = []
  const { host } = yield* installed(chain(log))
  const seen = yield* recorder(host)
  const using = yield* holding(host, B, yield* Deferred.make<void>(), log)
  yield* settle
  const removing = yield* Effect.forkChild(host.plugin("a").remove({ drain: "5 seconds", onDrainTimeout: "revoke" }))
  yield* TestClock.adjust("4999 millis")
  expect(log).toEqual([])
  yield* TestClock.adjust("1 millis")
  yield* Fiber.join(removing)
  expect(log).toEqual(["callback interrupted", "b closed before a", "a closed"])
  expect(failureOf(yield* Fiber.join(using))).toMatchObject({ _tag: "LeaseRevoked", of: { kind: "service", id: "test/B" } })
  yield* settle
  expect(seen.map(brief)).toContain("lease-revoked b 1")
}))

it.effect("BEH-BR-083, 086: a scoped lease lasts as long as its scope; force interrupts the fiber that took it", () => Effect.gen(function* () {
  const log: Array<string> = []
  const { host } = yield* installed(chain(log))
  const scope = yield* Scope.make()
  expect(yield* Scope.provide(host.lease({ B, A }), scope)).toEqual({ A: "a", B: "b" })
  expect(yield* host.plugin("b").inspect).toMatchObject({ leases: 1 })
  yield* Scope.close(scope, Exit.void)
  expect(yield* host.plugin("b").inspect).toMatchObject({ leases: 0 })
  expect(yield* Effect.flip(Effect.scoped(host.lease({ D })))).toMatchObject({ _tag: "ServiceUnavailable" })
  // One holder closes its scope when interrupted, the other's scope belongs to somebody else and stays open.
  const outer = yield* Scope.make()
  const own = yield* Effect.forkChild(Effect.scoped(Effect.andThen(host.lease({ B }), Effect.never)))
  const foreign = yield* Effect.forkChild(Effect.andThen(host.lease({ B }), Effect.never).pipe(Scope.provide(outer)))
  yield* settle
  expect(yield* host.plugin("b").inspect).toMatchObject({ leases: 2 })
  const removing = yield* Effect.forkChild(host.plugin("b").remove({ drain: "1 second", onDrainTimeout: "revoke" }))
  yield* TestClock.adjust("1 second")
  yield* Fiber.join(removing)
  for (const fiber of [own, foreign]) expect(Exit.hasInterrupts(yield* Fiber.await(fiber))).toBe(true)
  yield* Scope.close(outer, Exit.void)
}))

it.effect("BEH-BR-083, 088: overlapping scoped leases of one fiber are carried until the last of each plugin ends", () => Effect.gen(function* () {
  const { host } = yield* installed(chain())
  yield* host.use(B, () => Effect.gen(function* () {
    // What the fiber held before its first scoped lease stays, whatever order its scopes close in.
    const lease = (scope: Scope.Scope, keys: Plugin.NamedKeys) => Effect.andThen(Effect.withFiber((fiber) => Effect.sync(() => fiber.setContext(Context.add(fiber.context, Scope.Scope, scope)))), host.lease(keys))
    const one = yield* Scope.make(), two = yield* Scope.make(), three = yield* Scope.make()
    yield* lease(one, { A })
    yield* lease(two, { A, B })
    yield* lease(three, { B })
    expect(yield* heldIds).toEqual(["a", "b"])
    yield* Scope.close(one, Exit.void)
    expect(yield* heldIds).toEqual(["a", "b"])
    yield* Scope.close(two, Exit.void)
    expect(yield* heldIds).toEqual(["b"])
    yield* Scope.close(three, Exit.void)
    expect(yield* heldIds).toEqual(["b"])
  }).pipe(Effect.scoped))
  expect(yield* heldIds).toEqual([])
}))

it.effect("BEH-BR-087: a timeout below zero, as of a caller that is late, is none left", () => Effect.gen(function* () {
  const { host } = yield* installed(chain())
  expect(yield* Effect.flip(host.use(A, () => Effect.never, { timeout: -5 }))).toMatchObject({ _tag: "LeaseTimeout", timeout: 0 })
}))

it.effect.each(["use", "useAll", "lease"] as const)("BEH-BR-088: work that outlives the %s it was started in holds the plugin no longer, and may stop it", (how) => Effect.gen(function* () {
  const { host } = yield* installed(chain()), go = yield* Deferred.make<void>(), told: Array<unknown> = []
  const start = Effect.tap(Effect.forkDetach(Effect.gen(function* () {
    // As long as the lease lasts nobody can tell whether its holder waits for this.
    told.push(yield* heldIds, failureOf(yield* Effect.exit(host.plugin("b").remove())), failureOf(yield* Effect.exit(host.awaitIdle())))
    yield* Deferred.await(go)
    told.push(yield* heldIds)
    yield* host.awaitIdle()
    yield* host.plugin("b").remove()
  })), () => settle)
  // That of the outer call still lasts, and counts by itself.
  const outlived = yield* host.use(A, () => Effect.gen(function* () {
    const work = yield* { use: host.use(B, () => start), useAll: host.useAll({ B }, () => start), lease: Effect.scoped(Effect.andThen(host.lease({ B }), start)) }[how]
    expect(yield* heldIds).toEqual(["a"])
    return work
  }))
  yield* Deferred.succeed(go, undefined)
  yield* Fiber.join(outlived)
  const refused = (name: string) => including({ _tag: "WouldDeadlock", ...id(name) })
  expect(told).toEqual([["a", "b"], refused("b"), refused("b"), []])
  expect(states(yield* host.snapshot)).toEqual({ a: "active" })
}))

it.effect("BEH-BR-088: a wait for a plugin the caller holds, builds or closes fails at once and changes nothing", () => Effect.gen(function* () {
  const { host } = yield* installed([...chain(), service("other", D, [])])
  const before = yield* host.snapshot
  const refused = (name: string) => Effect.map(Effect.flip(host.plugin(name).remove({ onDrainTimeout: "revoke" })), (e) => [e._tag, "id" in e ? e.id : ""])
  // The holder of b blocks a as well, whose removal stops b first; a fiber it forks is no way around.
  expect(yield* host.use(B, () => Effect.all([refused("b"), refused("a"), Effect.flatMap(Effect.forkChild(refused("b")), Fiber.join)]))).toEqual([["WouldDeadlock", "b"], ["WouldDeadlock", "a"], ["WouldDeadlock", "b"]])
  expect(yield* host.use(A, () => Effect.flip(host.awaitIdle()))).toMatchObject({ _tag: "WouldDeadlock", id: "a" })
  expect(yield* Effect.scoped(Effect.andThen(host.lease({ A }), refused("a")))).toEqual(["WouldDeadlock", "a"])
  expect(yield* host.snapshot).toBe(before)
  // What the caller does not hold up may be removed, and used, from inside.
  yield* host.use(A, () => Effect.andThen(host.use(D, Effect.succeed), host.plugin("other").remove()))
  yield* host.use(A, () => host.plugin("b").remove())
  expect(states(yield* host.snapshot)).toEqual({ a: "active" })
  const seen: Array<unknown> = []
  const self = Plugin.fromLayer({ id: "self", requires: [Bridger.Host], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
    const inside = yield* Bridger.Host
    seen.push(yield* Effect.flip(inside.plugin("self").remove()))
    expect(yield* heldIds).toEqual([])
    yield* Effect.addFinalizer(() => Effect.map(Effect.flip(inside.plugin("self").remove()), (e) => { seen.push(e) }).pipe(Effect.orDie))
  })))
  yield* host.use(A, () => host.install(self))
  yield* host.awaitIdle()
  yield* host.plugin("self").remove()
  expect(seen).toMatchObject([{ _tag: "WouldDeadlock", id: "self" }, { _tag: "WouldDeadlock", id: "self" }])
}))

// ---- parked stops (behaviours 08 and 09)
it.effect("BEH-BR-045, 074, 079: a removal that runs out of time parks every stop it began; repeated, it goes on from there", () => Effect.gen(function* () {
  const log: Array<string> = []
  const gate = yield* Deferred.make<void>()
  const { host } = yield* installed(chain(log), { timeouts: { drain: "5 seconds" } })
  const seen = yield* recorder(host)
  const using = yield* holding(host, B, gate)
  const first = yield* Effect.forkChild(Effect.flip(host.plugin("a").remove({ onDrainTimeout: "park" })))
  yield* settle
  const joined = yield* Effect.forkChild(Effect.flip(host.plugin("a").remove({ drain: "1 second", onDrainTimeout: "park" })))
  yield* TestClock.adjust("4999 millis")
  expect(yield* entry(host, "a")).toMatchObject({ parked: false })
  yield* TestClock.adjust("1 millis")
  for (const call of [first, joined]) expect(yield* Fiber.join(call)).toMatchObject({ _tag: "DrainTimeout", ...id("b"), leases: 1, target: id("a") })
  const parked = yield* host.awaitIdle()
  expect(parked.plugins).toMatchObject([{ id: "a", state: "stopping", reason: "remove", next: "gone", parked: true }, { id: "b", state: "stopping", reason: "dependency-loss", next: "waiting", parked: true }])
  expect(yield* Schema.decodeUnknownEffect(HostSnapshot)(JSON.parse(JSON.stringify(parked)))).toEqual(parked)
  expect(yield* host.plugin("a").inspect).toMatchObject({ parked: true, pending: { operation: "remove" } })
  expect(yield* host.plugin("b").inspect).not.toHaveProperty("pending")
  // Nothing completes unattended, even once the lease has ended.
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(using)
  yield* TestClock.adjust("1 hour")
  expect(log).toEqual([])
  expect(yield* host.snapshot).toBe(parked)
  yield* host.plugin("a").remove()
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
  const attempt = (options: StopOptions) => Effect.gen(function* () {
    const call = yield* Effect.forkChild(Effect.exit(host.plugin("a").remove(options)))
    yield* settle
    yield* TestClock.adjust("1 second")
    return yield* Fiber.join(call)
  })
  for (const _ of [1, 2]) {
    const error = failureOf(yield* attempt({ drain: "1 second", onDrainTimeout: "park" }))
    expect(error).toMatchObject({ _tag: "DrainTimeout", ...id("a"), leases: 1 })
    expect(field(error, "target")).toBeUndefined()
  }
  expect(yield* attempt({ drain: "1 second", onDrainTimeout: "revoke" })).toEqual(Exit.void)
  expect(failureOf(yield* Fiber.join(using))).toMatchObject({ _tag: "LeaseRevoked" })
}))

it.effect("BEH-BR-073, 074: removing a dependent that is parked finishes its stop, then removes it; its provider stays parked", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<void>()
  const { host } = yield* installed(chain())
  yield* holding(host, B, gate)
  yield* settle
  const failing = yield* Effect.forkChild(Effect.flip(host.plugin("a").remove({ drain: "1 second", onDrainTimeout: "park" })))
  yield* TestClock.adjust("1 second")
  yield* Fiber.join(failing)
  const seen = yield* recorder(host)
  const removing = yield* Effect.forkChild(host.plugin("b").remove())
  yield* settle
  expect(yield* entry(host, "b")).toMatchObject({ reason: "remove", next: "waiting", parked: false })
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(removing)
  yield* settle
  expect(seen.map(brief)).toEqual(["stop-resumed b operator", "stopping>waiting b system", "plugin-removed b"])
  expect(yield* entry(host, "a")).toMatchObject({ state: "stopping", parked: true })
  yield* host.plugin("a").remove()
  expect((yield* host.snapshot).plugins).toEqual([])
}))

it.effect("BEH-BR-073: a removal that meets a stop the host began waits for it, and is then decided by where the plugin landed", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<void>()
  const { host } = yield* installed(chain())
  yield* holding(host, B, gate)
  yield* settle
  const provider = yield* Effect.forkChild(host.plugin("a").remove())
  yield* settle
  const dependent = yield* Effect.forkChild(host.plugin("b").remove())
  const gaveUp = yield* Effect.forkChild(host.plugin("b").remove())
  yield* settle
  expect(yield* host.plugin("b").inspect).not.toHaveProperty("pending")
  yield* Fiber.interrupt(gaveUp)
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(provider)
  yield* Fiber.join(dependent)
  expect((yield* host.snapshot).plugins).toEqual([])
}))

it.effect("BEH-BR-080: a provider's removal takes over a parked removal of its dependent once it can no longer be undone; that then only waits", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<void>()
  const { host } = yield* installed(chain())
  yield* holding(host, B, gate)
  yield* settle
  const failing = yield* Effect.forkChild(Effect.flip(host.plugin("b").remove({ drain: "1 second", onDrainTimeout: "park" })))
  yield* TestClock.adjust("1 second")
  yield* Fiber.join(failing)
  const seen = yield* recorder(host)
  const provider = yield* Effect.forkChild(host.plugin("a").remove())
  yield* settle
  expect(yield* host.plugin("b").inspect).toMatchObject({ parked: true, pending: { operation: "remove" } })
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
  const short = yield* Effect.forkChild(Effect.flip(host.plugin("a").remove({ drain: "1 second", onDrainTimeout: "park" })))
  yield* settle
  const long = yield* Effect.forkChild(host.plugin("c").remove({ drain: "10 seconds", onDrainTimeout: "park" }))
  yield* TestClock.adjust("1 second")
  expect(yield* Fiber.join(short)).toMatchObject({ _tag: "DrainTimeout", ...id("both") })
  yield* settle
  expect(yield* host.snapshot).toMatchObject({ plugins: [{ id: "a", parked: true }, { id: "c", parked: false }, { id: "both", parked: true }] })
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(long)
  expect(states(yield* host.snapshot)).toEqual({ a: "stopping", both: "waiting" })
}))

it.effect("BEH-BR-079: the limit also runs while a dependent builds or drains under another call; force takes its leases, never its build", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<void>()
  const { host } = yield* installed(chain())
  yield* host.install(Plugin.fromLayer({ id: "slow", requires: [A], provides: [] }, () => Layer.effectDiscard(Deferred.await(gate))), { onFailure: "report" })
  const using = yield* holding(host, B, yield* Deferred.make<void>())
  yield* settle
  const patient = yield* Effect.forkChild(host.plugin("b").remove({ drain: "forever" }))
  yield* settle
  const forced = yield* Effect.forkChild(host.plugin("a").remove({ drain: "1 second", onDrainTimeout: "revoke" }))
  yield* TestClock.adjust("1 second")
  yield* Fiber.join(patient)
  expect(failureOf(yield* Fiber.join(using))).toMatchObject({ _tag: "LeaseRevoked" })
  expect(states(yield* host.snapshot)).toEqual({ a: "stopping", slow: "starting" })
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(forced)
  expect(states(yield* host.snapshot)).toEqual({ slow: "waiting" })
}))

it.effect("BEH-BR-079: a removal gives up on a dependent's build with no leases counted; the build goes on, and its plugin parks with the provider", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<void>()
  const { host } = yield* installed([service("a", A, [])])
  yield* host.install(Plugin.fromLayer({ id: "slow", requires: [A], provides: [] }, () => Layer.effectDiscard(Deferred.await(gate))), { onFailure: "report" })
  const removing = yield* Effect.forkChild(Effect.flip(host.plugin("a").remove({ drain: "1 second", onDrainTimeout: "park" })))
  yield* TestClock.adjust("1 second")
  expect(yield* Fiber.join(removing)).toMatchObject({ _tag: "DrainTimeout", ...id("slow"), leases: 0, target: id("a") })
  yield* Deferred.succeed(gate, undefined)
  yield* settle
  expect((yield* host.awaitIdle()).plugins).toMatchObject([{ id: "a", parked: true }, { id: "slow", state: "stopping", parked: true, reason: "dependency-loss" }])
  yield* host.plugin("a").abort()
  expect((yield* host.snapshot).plugins).toMatchObject([{ state: "active" }, { state: "active", activation: 2 }])
  yield* host.plugin("a").remove()
}))

it.effect("BEH-BR-074: a stop whose scope already closes when the call gives up is not parked and ends by itself", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<void>()
  const { host } = yield* installed([service("a", A, []), service("held", B, [A]), service("closes", C, [A], [], Effect.sleep("3 seconds"))])
  yield* holding(host, B, gate)
  yield* settle
  // By a call of its own: that for its provider closes nothing yet.
  const own = yield* Effect.forkChild(host.plugin("closes").disable())
  yield* settle
  const removing = yield* Effect.forkChild(Effect.flip(host.plugin("a").remove({ drain: "1 second", onDrainTimeout: "park" })))
  yield* settle
  yield* TestClock.adjust("1 second")
  yield* Fiber.join(removing)
  expect(yield* host.snapshot).toMatchObject({ plugins: [{ id: "a", parked: true }, { id: "held", parked: true }, { id: "closes", state: "stopping", parked: false }] })
  yield* TestClock.adjust("2 seconds")
  yield* Fiber.join(own)
  expect(states(yield* host.snapshot)).toEqual({ a: "stopping", held: "stopping", closes: "disabled" })
}))

it.effect("BEH-BR-067: interrupting the caller ends its wait, not the removal", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<void>()
  const { host } = yield* installed(chain())
  yield* holding(host, A, gate)
  yield* settle
  const removing = yield* Effect.forkChild(host.plugin("a").remove())
  yield* settle
  yield* Fiber.interrupt(removing)
  yield* Deferred.succeed(gate, undefined)
  yield* settle
  expect(states(yield* host.awaitIdle())).toEqual({ b: "waiting" })
}))

// ---- the close of the host (behaviour 12)
it.effect("BEH-BR-075, 105, 107: a closing host takes over running and parked stops, refuses leases, and takes back what is left after its limit", () => Effect.gen(function* () {
  const log: Array<string> = []
  const { close, host } = yield* installed([...chain(log), service("c", C, [], log)], { timeouts: { shutdown: "20 seconds" } })
  const using = [yield* holding(host, B, yield* Deferred.make<void>(), log), yield* holding(host, C, yield* Deferred.make<void>(), log)]
  yield* settle
  const parked = yield* Effect.forkChild(Effect.flip(host.plugin("a").remove({ drain: "1 second", onDrainTimeout: "park" })))
  yield* TestClock.adjust("1 second")
  yield* Fiber.join(parked)
  const running = yield* Effect.forkChild(Effect.flip(host.plugin("c").remove({ drain: "2 seconds", onDrainTimeout: "park" })))
  const seen = yield* recorder(host)
  const closing = yield* Effect.forkChild(close)
  yield* settle
  expect(yield* Fiber.join(running)).toMatchObject({ _tag: "HostClosed" })
  expect(yield* Effect.flip(host.use(A, Effect.succeed))).toMatchObject({ _tag: "HostClosed" })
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
  const { close, host } = yield* installed(chain(), { base: based(C, "base"), timeouts: { shutdown: "10 seconds" } })
  yield* holding(host, A, yield* Deferred.make<void>())
  yield* holding(host, B, yield* Deferred.make<void>())
  yield* settle
  const closing = yield* Effect.forkChild(close)
  yield* settle
  expect(yield* Effect.flip(host.use(C, Effect.succeed))).toMatchObject({ _tag: "HostClosed" })
  yield* TestClock.adjust("10 seconds")
  yield* settle
  expect(closing.pollUnsafe()).toEqual(Exit.void)
}))

it.effect("BEH-BR-075: a scope that already closes when the host does is closed once and told once", () => Effect.gen(function* () {
  const log: Array<string> = []
  const { close, host } = yield* installed([service("a", A, [], log, Effect.sleep("1 second"))])
  const seen = yield* recorder(host)
  const removing = yield* Effect.forkChild(Effect.flip(host.plugin("a").remove()))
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

it.effect("BEH-BR-039: a build that the close interrupts says nothing about the plugin", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<void, string>()
  const { close, host } = yield* closable({ limits: { staleFailureLimit: 1 } })
  yield* host.install(Plugin.fromLayer({ id: "slow", requires: [], provides: [] }, () => Layer.effectDiscard(Deferred.await(gate))), { onFailure: "report" })
  const seen = yield* recorder(host)
  yield* close
  yield* settle
  expect(seen.map(brief)).toEqual(["build-finished slow interrupted stale 1", "plugin-removed slow", "closed"])
}))

it.effect("BEH-BR-086: a lease on two plugins is taken back once, and a callback that fails by itself keeps its own error", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, []), service("c", C, [])])
  const seen = yield* recorder(host)
  const using = yield* Effect.forkChild(Effect.exit(host.useAll({ A, C }, () => Effect.uninterruptible(Effect.andThen(Effect.sleep("5 seconds"), Effect.fail("mine"))))))
  yield* settle
  const first = yield* Effect.forkChild(host.plugin("a").remove({ drain: "1 second", onDrainTimeout: "revoke" }))
  const second = yield* Effect.forkChild(host.plugin("c").remove({ drain: "2 seconds", onDrainTimeout: "revoke" }))
  yield* settle
  yield* TestClock.adjust("5 seconds")
  yield* Fiber.join(first)
  yield* Fiber.join(second)
  yield* settle
  expect(failureOf(yield* Fiber.join(using))).toBe("mine")
  expect(seen.map(brief).filter((e) => e.startsWith("lease"))).toEqual(["lease-revoked a 1"])
}))

it.effect("INV-BR-006, BEH-BR-074: the stop after an aborted one waits for the leases granted in between", () => Effect.gen(function* () {
  const log: Array<string> = []
  const { host } = yield* installed([service("a", A, [], log)]), first = yield* Deferred.make<void>(), second = yield* Deferred.make<void>()
  const using = yield* holding(host, A, first)
  yield* settle
  const removing = yield* Effect.forkChild(Effect.flip(host.plugin("a").remove({ drain: "1 second", onDrainTimeout: "park" })))
  yield* settle
  yield* TestClock.adjust("1 second")
  expect(yield* Fiber.join(removing)).toMatchObject({ _tag: "DrainTimeout" })
  yield* host.plugin("a").abort()
  yield* Deferred.succeed(first, undefined)
  yield* Fiber.join(using)
  yield* holding(host, A, second)
  yield* settle
  const again = yield* Effect.forkChild(host.plugin("a").remove())
  yield* settle
  expect(log).toEqual([])
  yield* Deferred.succeed(second, undefined)
  yield* Fiber.join(again)
  expect(log).toEqual(["a closed"])
}))

/** Runs `effect` in a fiber that gives way to others after every `ops` steps: with 1, 2, 3 and so on it is caught between any two. */
const givingWay = (ops: number) => <X, E, R>(effect: Effect.Effect<X, E, R>) => Effect.forkChild(Effect.andThen(Effect.withFiber((fiber) => Effect.sync(() => fiber.setContext(Context.add(fiber.context, References.MaxOpsBeforeYield, ops)))), effect))
it.effect("INV-BR-006, BEH-BR-140: a plugin that closes as an event reaches it does not hear it any more", () => Effect.gen(function* () {
  let closed = false, late = 0, heard = 0, calls = 0
  const { host } = yield* installed([]), bus = yield* host.use(Bridger.Events, Effect.succeed)
  const ear = Plugin.fromLayer({ id: "ear", requires: [Bridger.Events], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
    closed = false
    yield* Effect.addFinalizer(() => Effect.sync(() => { closed = true }))
    yield* (yield* Bridger.Events).on(Asked, () => Effect.sync(() => { heard++; if (closed) late++ }))
  })))
  for (let ops = 1; ops <= 4; ops++) for (let turns = 0; turns < 60; turns++) {
    yield* host.install(ear)
    yield* host.awaitIdle()
    calls++
    const asking = yield* givingWay(ops)(Effect.exit(bus.parallel(Asked)))
    for (let i = 0; i < turns; i++) yield* Effect.yieldNow
    const removing = yield* Effect.forkChild(host.plugin("ear").remove())
    yield* Fiber.join(removing)
    yield* Fiber.join(asking)
  }
  expect(late).toBe(0)
  // Both orders came up, or this has shown nothing.
  expect(heard).toBeGreaterThan(0)
  expect(heard).toBeLessThan(calls)
  // Hundreds of installs: more than the usual 5 seconds on a busy machine.
}), { timeout: 30_000 })

it.effect.each([0, 1, 2, 3])("BEH-BR-086: a lease that is taken back before its callback has begun ends all the same (%i turns later)", (turns) => Effect.gen(function* () {
  const { host } = yield* installed([])
  for (let ops = 1; ops <= 60; ops++) {
    yield* host.install(service("a", A, []))
    yield* host.awaitIdle()
    const using = yield* givingWay(ops)(Effect.exit(host.use(A, () => Effect.never)))
    for (let i = 0; i < turns; i++) yield* Effect.yieldNow
    const removing = yield* Effect.forkChild(host.plugin("a").remove({ drain: 0, onDrainTimeout: "revoke" }))
    yield* TestClock.adjust(1)
    for (let i = 0; i < 5 && removing.pollUnsafe() === undefined; i++) yield* settle
    expect([ops, turns, removing.pollUnsafe()]).toEqual([ops, turns, Exit.void])
    yield* Fiber.join(using)
  }
}))

// ---- all of it at once
/** Small, seeded and repeatable: a failure names its seed. */
const random = (seed: number) => (below: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % below }
const RUNS = Number(process.env["RACE_RUNS"] ?? 150), FROM = Number(process.env["RACE_FROM"] ?? 1)
if (!(Number.isInteger(RUNS) && RUNS > 0 && Number.isInteger(FROM))) throw new Error("RACE_RUNS and RACE_FROM have to be integers: a run without seeds would pass")

/** Seeds in one test, so that its time limit does not depend on how many there are. */
const PART = 15
const count = (list: Array<number>, n: number, by: 1 | -1) => list[n] = the(list[n]) + by
const Told = Event.emit("random/told"), Asked = Event.parallel("random/asked"), Found = Event.check("random/found"), Wrapped = Event.waterfall("random/wrapped")
for (let first = FROM; first < FROM + RUNS; first += PART) it.effect(`INV-BR-005, 006, 009: whatever order things happen in, nothing closes under a user of it, and the host always comes to rest (from seed ${first})`, () => Effect.gen(function* () {
  // Four plugins; each mounts "k" for as long as it runs and "s" now and then, which provide the next four keys and the four after those.
  const keys: Plugin.Keys = [A, B, C, D, ...Array.from({ length: 8 }, (_, i) => Context.Service<string, string>(`test/K${i}`))], needs: ReadonlyArray<ReadonlyArray<number>> = [[], [0], [0], [1, 2]], likes = [3, 2, 3, 0]
  for (let seed = first; seed < Math.min(first + PART, FROM + RUNS); seed++) {
    const pick = random(seed), wrong: Array<string> = [], open = keys.map(() => 0), users = keys.map(() => 0), kids = new Map<string, ChildHandle>()
    const pause = Effect.suspend(() => pick(3) === 0 ? Effect.sleep(pick(400)) : Effect.yieldNow)
    // What a plugin does when it hears an event: it may last, fail, or dispatch another.
    const hear = (n: number): Effect.Effect<void> => Effect.acquireUseRelease(
      Effect.sync(() => { if (open[n] !== 1) wrong.push(`p${n} heard an event while closed`); count(users, n, 1) }), () => Effect.andThen(pause, Effect.suspend(() => pick(10) === 0 ? Effect.interrupt : pick(4) === 0 ? Effect.sleep(pick(400)) : Effect.void)), () => Effect.andThen(pause, Effect.sync(() => { count(users, n, -1) })))
    const child = (n: number, own: number): Plugin.Any => {
      // Of nobody, of its parent, or of any plugin: one that would close a cycle is refused.
      const uses = pick(3) === 0 ? [] : [pick(2) === 0 ? n : pick(8)].filter((k) => k !== own), name = `p${n}/${own < 8 ? "k" : "s"}`, all = [n, ...uses]
      return Plugin.fromLayer({ id: own < 8 ? "k" : "s", requires: uses.map((k) => the(keys[k])), provides: [the(keys[own])] as const }, () => Layer.effect(the(keys[own]), Effect.gen(function* () {
        yield* Effect.addFinalizer(() => Effect.andThen(pause, Effect.sync(() => {
          if (the(users[own]) > 0) wrong.push(`${name} closed under a user`)
          for (const k of all) { if (open[k] !== 1) wrong.push(`${name} outlived ${k}`); count(users, k, -1) }
          count(open, own, -1)
        })))
        if (pick(6) === 0) yield* Effect.addFinalizer(() => Effect.die("busy"))
        for (const k of all) { if (open[k] !== 1) wrong.push(`${name} was built without ${k}`); count(users, k, 1) }
        if (count(open, own, 1) > 1) wrong.push(`${name} runs twice`)
        yield* pause
        if (pick(8) === 0) return yield* Effect.fail("unlucky")
        if (pick(8) === 0) yield* (yield* Plugin.Runtime).background("ends", Effect.andThen(Effect.sleep(pick(500)), Effect.fail("lost")), { onFailure: "fail-plugin" })
        return name
      })))
    }
    const plugin = (n: number): Plugin.Any => Plugin.fromLayer({
      id: `p${n}`, requires: [Bridger.Events, ...the(needs[n]).map((k) => the(keys[k]))], provides: [the(keys[n])] as const, optional: [the(keys[the(likes[n])])], listens: [Found], config: Schema.Struct({ a: Schema.Number, b: Schema.Number }), volatile: ["b"]
    }, () => Layer.effect(the(keys[n]), Effect.gen(function* () {
        yield* (yield* Plugin.Runtime).checkHealth(Effect.suspend(() => {
          if (open[n] !== 1) wrong.push(`p${n} checked while closed`)
          count(users, n, 1)
          return Effect.ensuring(Effect.andThen(pause, Effect.suspend(() => pick(8) === 0 ? Effect.fail("ill") : Effect.void)), Effect.andThen(pause, Effect.sync(() => { count(users, n, -1) })))
        }), { every: 1 + pick(400), timeout: 1 + pick(100), failureThreshold: 1 + pick(2) })
        yield* Effect.addFinalizer(() => Effect.andThen(pause, Effect.sync(() => {
          if (the(users[n]) > 0) wrong.push(`p${n} closed under a lease or a dependent`)
          for (const k of the(needs[n])) { if (open[k] !== 1) wrong.push(`p${n} outlived p${k}`); count(users, k, -1) }
          count(open, n, -1)
        })))
        let leaks = pick(5) === 0 ? 1 + pick(2) : 0
        yield* Effect.addFinalizer(() => Effect.andThen(pause, Effect.suspend(() => leaks-- > 0 ? Effect.die("busy") : Effect.void)))
        for (const k of the(needs[n])) count(users, k, 1)
        if ((yield* Annotation.current).keys.length > 0) wrong.push(`p${n} sees the labels of a call`)
        if (count(open, n, 1) > 1) wrong.push(`p${n} runs twice`)
        const events = yield* Bridger.Events, hears = hear(n)
        yield* events.on(Told, () => hears, { maxInFlight: 1 + pick(3), serialised: pick(2) === 0 })
        yield* events.on(Asked, () => hears)
        yield* events.on(Found, () => hears)
        yield* events.around(Wrapped, (next) => pick(5) === 0 ? hears : Effect.andThen(hears, Effect.ensuring(next, hears)))
        yield* events.observe(Wrapped, () => hears, { maxInFlight: 1 + pick(3), serialised: pick(2) === 0 })
        const runtime = yield* Plugin.Runtime
        const loop = Effect.ensuring(
          Effect.andThen(Effect.suspend(() => Effect.sleep(pick(1500))), Effect.suspend(() => pick(3) === 0 ? Effect.fail("lost") : Effect.void)),
          Effect.andThen(pause, Effect.sync(() => { if (open[n] !== 1) wrong.push(`p${n} worked while closed`) })))
        switch (pick(3)) {
          case 0: yield* runtime.background("loop", loop, { onFailure: "fail-plugin" }); break
          case 1: yield* runtime.background("loop", loop, { onFailure: "restart", schedule: Schedule.upTo(Schedule.spaced(50), { times: 2 }) }); break
          default: yield* runtime.background("loop", loop, { onFailure: "ignore" })
        }
        // It uses what it likes while that is there: now and then, and for as long as it lasts.
        const liked = the(likes[n]), way = yield* Plugin.Optional(the(keys[liked])), liking = (work: Effect.Effect<void, string>) => Effect.acquireUseRelease(Effect.sync(() => { if (open[n] !== 1 || open[liked] !== 1) wrong.push(`p${n} uses p${liked} while one is closed`); count(users, liked, 1) }),
          () => work, () => Effect.andThen(pause, Effect.sync(() => { if (open[n] !== 1 || open[liked] !== 1) wrong.push(`p${n} used p${liked} for too long`); count(users, liked, -1) })))
        yield* runtime.whenAvailable({ liked: the(keys[liked]) }, () => liking(Effect.andThen(pause, Effect.suspend(() => pick(6) === 0 ? Effect.fail("dim") : pick(2) === 0 ? Effect.never : Effect.void))), { onFailure: the((["fail-plugin", "restart", "ignore"] as const)[pick(3)]) })
        yield* runtime.background("now and then", Effect.forever(Effect.andThen(Effect.suspend(() => Effect.sleep(100 + pick(900))), Effect.exit(way.use(() => liking(Effect.suspend(() => Effect.sleep(pick(300)))))))), { onFailure: "restart" })
        const kid = yield* Effect.exit(runtime.mount(child(n, 4 + n), { disabled: pick(8) === 0 }))
        if (Exit.isSuccess(kid)) kids.set(`p${n}/k`, kid.value)
        if (Exit.isSuccess(kid) && pick(3) === 0) yield* Effect.exit(kid.value.requireActive({ timeout: pick(200) }))
        yield* runtime.background("comes and goes", Effect.forever(Effect.andThen(Effect.suspend(() => Effect.sleep(pick(600))), Effect.exit(Effect.scoped(Effect.andThen(Effect.map(runtime.mount(child(n, 8 + n)), (kid) => { kids.set(`p${n}/s`, kid) }), Effect.suspend(() => pick(4) === 0 ? host.use(the(keys[8 + n]), () => pause) : Effect.sleep(pick(400)))))))))
        if (pick(20) === 0) yield* runtime.reportFailure(Cause.fail("stillborn"))
        yield* pause
        if (pick(8) === 0) return yield* Effect.fail("unlucky")
        return `p${n}`
      })))
    // Every other host has a sink, now and then slow or failing: that changes when things happen, and must change nothing else.
    let busy = false
    const { records, wired } = audit(() => !busy ? Effect.void : Effect.andThen(pause, Effect.suspend(() => pick(12) === 0 ? Effect.fail(new AuditWriteFailed({ message: "busy" })) : Effect.void)))
    // Every third has a gate that takes its time, refuses, fails or never answers.
    const { asked, guarded } = gate(() => !busy ? Effect.void : Effect.andThen(pause, Effect.suspend(() => [
      () => Effect.fail(new GateRefused({ reason: "no" })), () => Effect.die("broken"), () => Effect.never][pick(12)]?.() ?? Effect.void)))
    const made = closable({ config: () => Effect.andThen(pause, Effect.sync(() => ({ a: pick(2), b: pick(2) }))), timeouts: { drain: 200, shutdown: 10_000, audit: "1 minute", gate: 500, fingerprint: 500 }, limits: { concurrency: 1 + pick(3) } }), kept = seed % 2 === 0 ? wired(made) : made, asking = seed % 3 === 0 ? guarded(kept) : kept
    // Every fifth has a fingerprinter that takes its time, fails or never answers.
    const { stamped } = fingerprints(({ value }) => Effect.andThen(pause, Effect.suspend(() => [() => Effect.die("broken"), () => Effect.never][pick(12)]?.() ?? Effect.succeed(stamp(value)))))
    const { close, host }: Effect.Success<typeof made> = yield* seed % 5 === 0 ? stamped(asking) : asking
    const use = (n: number) => host.use(the(keys[n]), () => Effect.acquireUseRelease(
      Effect.sync(() => { if (open[n] !== 1) wrong.push(`${n} leased while closed`); count(users, n, 1) }), () => Effect.andThen(pause, Effect.sleep(pick(300))), () => Effect.andThen(pause, Effect.sync(() => { count(users, n, -1) }))
    ), pick(3) === 0 ? { timeout: 1 + pick(300) } : {})
    // A listener that had to go is missed, and one that gave up was told to: neither is the host's fault.
    const bus = yield* host.use(Bridger.Events, Effect.succeed), dispatch = (run: Effect.Effect<unknown>) => Effect.catchCause(run, (cause) => cause.reasons.every((r) => Cause.isInterruptReason(r) || Cause.isDieReason(r) && String(r.defect).includes("was removed during the dispatch")) ? Effect.void : Effect.failCause(cause))
    const limits = (): StopOptions => ({ drain: pick(300), onDrainTimeout: the((["abort", "park", "revoke"] as const)[pick(3)]) })
    for (const n of [0, 1, 2, 3]) yield* host.install(plugin(n), { onFailure: "report" })
    busy = true
    // Every seventh labels its calls, now and then with little time left.
    const labelled = (n: number) => <X, E>(call: Effect.Effect<X, E>) => seed % 7 !== 0 ? call : Effect.flatMap(Clock.currentTimeMillis, (now) => Annotation.add(Step, n)(pick(4) === 0 ? Annotation.add(Annotation.Deadline, { at: now + pick(400) })(call) : call))
    // One whose parent's stop is parked waits until somebody decides about that, which here may be never.
    const unmount = (n: number, kid: string) => Effect.suspend(() => Effect.timeoutOption(kids.get(`p${n}/${kid}`)?.unmount({ context: { actor: { id: "ada", kind: "user" } } }) ?? Effect.void, 2000))
    const steps = Array.from({ length: 40 }, (_, step) => labelled(step)(Effect.suspend((): Effect.Effect<unknown, unknown> => {
      const n = pick(4), one = n + 4 * pick(3), name = `p${n}${["", "", "/k", "/s"][pick(4)]}`
      return the([() => host.install(plugin(n), { onFailure: "report" }), () => use(n), () => use(one), () => use(one), () => host.install(plugin(n), { onFailure: "report" }), () => host.plugin(name).remove(), () => host.plugin(name).remove({ drain: pick(100), onDrainTimeout: "revoke" }), () => Effect.timeoutOption(host.plugin(name).remove(), pick(100)),
        () => host.plugin(`p${n}`).replace(plugin(n), { configFrom: "source", ...limits() }), () => host.plugin(name).restart(limits()), () => host.plugin(name).disable(limits()), () => host.plugin(name).enable(), () => host.plugin(name).retry(),
        () => host.plugin(`p${n}`).reconfigure(pick(3) === 0 ? { configFrom: "source" } : { config: { a: pick(2), b: pick(2) } }), () => host.plugin(`p${n}`).replace(plugin(n), { configFrom: "source", ...limits(), rollback: plugin(n) }),
        // Each with what it recovers from: by chance alone they would hardly ever meet it.
        () => Effect.andThen(Effect.exit(host.plugin(name).restart({ drain: pick(20), onDrainTimeout: "park" })), Effect.andThen(pause, host.plugin(name).abort())),
        () => Effect.andThen(Effect.exit(host.plugin(name).disable()), Effect.andThen(host.plugin(name).retryCleanup(), host.plugin(name).enable())),
        () => unmount(n, pick(2) === 0 ? "k" : "s"),
        // And one that finds a parked stop, for the same reason.
        () => Effect.andThen(Effect.forkChild(Effect.exit(use(4 + n))), Effect.andThen(Effect.yieldNow, Effect.andThen(Effect.exit(host.plugin(`p${n}/k`).restart({ drain: pick(20), onDrainTimeout: "park" })), unmount(n, "k"))))
        , () => dispatch(bus.emit(Told)), () => dispatch(bus.emit(Told)), () => dispatch(bus.parallel(Asked)), () => dispatch(Effect.catchTag(bus.check(Found), "RuleMissing", () => Effect.void)), () => dispatch(pause.pipe(bus.waterfall(Wrapped)))][pick(24)])()
    })))
    const all = yield* Effect.forkChild(Effect.forEach(steps, (step) => Effect.andThen(pause, Effect.onExit(Effect.exit(step), (exit) => Effect.sync(() => { if (Exit.isSuccess(exit) && Exit.isFailure(exit.value) && Cause.hasDies(exit.value.cause)) wrong.push(Cause.pretty(exit.value.cause)) }))), { concurrency: 6 }))
    const early = pick(4) === 0
    if (early) { yield* TestClock.adjust(pick(2000)); yield* settle }
    else { for (let i = 0; i < 60 && all.pollUnsafe() === undefined; i++) { yield* TestClock.adjust(500); yield* settle } expect(all.pollUnsafe(), `seed ${seed}: a call never ended`).toBeDefined() }
    const reported = pick(2) === 0 ? yield* Effect.forkChild(host.shutdown({ timeout: 5000 + pick(10_000) })) : undefined
    const closing = yield* Effect.forkChild(close)
    for (let i = 0; i < 60 && (closing.pollUnsafe() === undefined || all.pollUnsafe() === undefined); i++) { yield* TestClock.adjust(500); yield* settle }
    expect([closing.pollUnsafe() !== undefined, all.pollUnsafe() !== undefined], `seed ${seed}: the host never closed`).toEqual([true, true])
    const events = yield* Stream.runCollect(host.events)
    // What a call that ran out of time says of its plugin is what the same change has made of it.
    for (const e of events) if (e.type === "drain-timeout") {
      const { id } = e.target ?? e.plugin, end = e.stop.state === "undone" ? "stop-aborted" : "stop-parked"
      if (!events.some((x) => x.type === end && x.plugin.id === id && x.revision === e.revision)) wrong.push(`${id} is not ${e.stop.state}`)
    }
    const folded: Record<string, string> = {}
    for (const e of events) {
      if (e.type === "plugin-installed") folded[e.plugin.id] = e.state
      else if (e.type === "plugin-removed") delete folded[e.plugin.id]
      else if (e.type === "state-changed") { if (folded[e.plugin.id] !== e.from) wrong.push(`${e.plugin.id} left ${e.from} while ${folded[e.plugin.id]}`); folded[e.plugin.id] = e.to }
    }
    // Only a leak outlives the host, and the report names it.
    const left = (yield* host.snapshot).plugins, report = yield* host.shutdown()
    if (reported && (yield* Fiber.join(reported)) !== report) wrong.push("two reports")
    expect([seed, report.failed.filter((x) => x.cause === "cleanup").map((x) => x.id)]).toEqual([seed, left.map((p) => p.id)])
    for (const { id } of report.stopped) if (left.some((p) => p.id === id)) wrong.push(`${id} is reported as stopped and as a leak`)
    for (const p of left) if (p.state !== "failed" || p.failure.phase !== "cleanup") wrong.push(`${p.id} is left ${p.state}`)
    if (seed % 2 === 0) {
      const tail = yield* (yield* host.audit.controls).closed, owed = new Map<string, string>(), known = new Map<string, string>(), labels = new Map<string, unknown>(), open: Record<string, string> = {}
      for (const x of records) {
        // The labels of a call are its own, and nothing that follows has any.
        const label = x.annotations?.[0]?.value, whose = x.phase === "joined" ? the(x.causationId) : x.correlationId
        if (x.phase === "system" ? label !== undefined : labels.has(whose) && labels.get(whose) !== label) wrong.push(`${x.auditSeq}: ${told(x)} has the labels of another`)
        if (x.phase !== "system") labels.set(whose, label)
        const call = `${x.phase === "joined" ? x.causationId : x.correlationId} ${x.undoes}`
        if (x.phase === "requested") owed.set(call, x.operation)
        else if (x.phase === "rejected") { if (owed.has(call)) wrong.push(`${x.auditSeq}: ${told(x)} after its request`) }
        else if (x.phase !== "system" && (owed.get(call) !== x.operation || !owed.delete(call))) wrong.push(`${x.auditSeq}: ${told(x)} without its request`)
        // What follows from something names it, and it comes first.
        if (x.phase === "system" && (x.causationId === undefined ? x.operation !== "runtime-failure" && x.operation !== "health-degraded" : x.operation === "unmount-requested" ? !known.has(x.causationId) : known.get(x.causationId) !== x.correlationId)) wrong.push(`${x.auditSeq}: ${told(x)} without its cause`)
        known.set(x.recordId, x.correlationId)
        // Fingerprints only with a fingerprinter, and only of the fields named beside them.
        const change = x.configChange
        if (change?.fingerprints ? seed % 5 !== 0 || change.fingerprints.some(({ path }) => !change.paths.includes(path)) : false) wrong.push(`${x.auditSeq}: ${told(x)} has fingerprints of something else`)
        // The records alone tell what runs. A stop may lack its start: of a build that nobody wanted any more when it was done.
        if (x.operation === "system-start" || x.operation === "system-stop") {
          if (x.operation === "system-start" && open[the(x.target).id] === "active") wrong.push(`${x.auditSeq}: ${told(x)} out of turn`)
          open[the(x.target).id] = x.operation === "system-start" ? the(x.after).state : "stopped"
        }
      }
      if (seed % 3 === 0) {
        // Whoever leaves in time leaves before the gate has heard of it; one with no time left never asks.
        const questions = asked.map((x) => `${x.operation} ${x.correlationId} ${x.undo ?? false}`), left = ["caller-interrupted", "host-closed", ...seed % 7 === 0 ? ["gate-timeout"] : []]
        const answers = records.filter((x) => x.operation !== "shutdown" && (x.phase === "requested" || x.phase === "rejected")).map((x) => ({ x, question: `${x.operation} ${x.correlationId} ${x.undoes !== undefined}` }))
          .filter(({ question, x }) => questions.includes(question) || !left.includes(x.error?.message ?? ""))
        if (String(answers.map((a) => a.question).sort()) !== String(questions.sort())) wrong.push("the gate was asked of something else than what is on record")
      }
      if (owed.size > 0) wrong.push(`no outcome of ${[...owed.values()].join()}`)
      if (Object.values(open).includes("active")) wrong.push("never stopped on record")
      expect([seed, tail, verifyAuditSequence(records), records.at(-1)?.operation]).toEqual([seed, { state: "recording", lastNumbered: records.length, lastWritten: records.length }, { gaps: [], duplicates: [], outOfOrder: [] }, "shutdown"])
    }
    expect({ seed, wrong, open, users, folded }).toEqual({ seed, wrong: [], open: keys.map(() => 0), users: keys.map(() => 0), folded: states({ ...yield* host.snapshot, plugins: left }) })
  }
}), 30_000)
