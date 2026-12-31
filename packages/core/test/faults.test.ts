// Faults that a review of the whole core found, each as the caller sees it.
import { expect } from "@effect/vitest"
import { Cause, Clock, Context, Deferred, Duration, Effect, Exit, Fiber, Layer, Schema, Scope } from "effect"
import { Bridger, Event, IdGenerator, Plugin, type PluginControl } from "../src/index.js"
import { A, audit, B, brief, C, closable, D, entry, failureOf, fingerprints, gate, holding, id, installed, logged, recorder, service, settle, states, told, pass, fork, the, loaded, changed, including } from "./support.js"
import { it, plants } from "./watched.js"

type Build = (runtime: Plugin.RuntimeShape) => Effect.Effect<unknown, unknown, Scope.Scope>
const plugin = (name: string, build: Build, more: Partial<Plugin.Any> = {}): Plugin.Any => ({ ...Plugin.fromLayer({ id: name, requires: [], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Plugin.Runtime, build))), ...more })
/** An active plugin "app" and its runtime. */
const running = (options?: Bridger.BridgerOptions) => Effect.gen(function* () {
  let runtime!: Plugin.RuntimeShape
  const { close, host } = yield* installed([plugin("app", (x) => Effect.sync(() => { runtime = x }))], options)
  return { host, close, runtime }
})

// ---- waits that did not end
it.effect("BEH-BR-086, 107: a shutdown that comes as leases are being taken back still ends their callbacks", () => Effect.gen(function* () {
  // Ids that take a turn, so that whoever holds the lock can be made to wait.
  let slow: Effect.Effect<void> = Effect.void, fail: Effect.Effect<void> = Effect.void, n = 0
  const ids = { next: Effect.suspend(() => Effect.as(slow, `id-${++n}`)) }, log: Array<string> = []
  yield* Effect.gen(function* () {
    const { host } = yield* audit().wired(installed([service("a", A, [], log), plugin("breaks", ({ reportFailure }) => Effect.sync(() => { fail = reportFailure(Cause.fail("lost")) }))]))
    yield* holding(host, A, yield* Deferred.make<void>(), log)
    yield* settle
    const removing = yield* fork(host.plugin("a").remove({ drain: "10 seconds", onDrainTimeout: "revoke" }))
    slow = Effect.sleep("2 seconds")
    // The failure keeps the lock from second 9 to 11. The shutdown waits for it from 9.5 on, the removal, at its limit, from 10 on.
    yield* pass("5500 millis")
    const closing = yield* fork(host.shutdown({ timeout: "10 seconds" }))
    yield* pass("1500 millis")
    const failing = yield* fork(fail)
    for (let i = 0; i < 80; i++) yield* pass("500 millis")
    expect(log).toEqual(["callback interrupted", "a closed"])
    expect(yield* Fiber.join(closing)).toMatchObject({ _tag: "Success" })
    yield* Fiber.join(removing)
    yield* Fiber.join(failing)
  }).pipe(Effect.provideService(IdGenerator, ids))
}))

it.effect("BEH-BR-074, 121: a parked child whose removal has begun can only go, whenever the abort comes", () => Effect.gen(function* () {
  const answers: Array<unknown> = []
  // The removal takes the parked stop up a step after it has begun: one of these falls in between.
  for (const steps of [0, 1, 2, 3]) {
    const { host, runtime } = yield* running({ timeouts: { drain: "5 seconds" } }), scope = yield* Scope.make(), log: Array<string> = []
    yield* (yield* Scope.provide(runtime.install(service("kid", A, [], log)), scope)).requireActive()
    yield* holding(host, A, yield* Deferred.make<void>(), log)
    yield* settle
    const restarting = yield* fork(host.plugin("app/kid").restart({ drain: "1 second", onDrainTimeout: "park" }))
    yield* pass("1 second")
    expect(failureOf(yield* Fiber.join(restarting))).toMatchObject({ _tag: "DrainTimeout" })
    const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void))
    for (let i = 0; i < steps; i++) yield* Effect.yieldNow
    answers.push(yield* Effect.exit(host.plugin("app/kid").abort()).pipe(Effect.map((exit) => Exit.isSuccess(exit) ? "aborted" : failureOf(exit))))
    yield* pass("5 seconds")
    yield* Fiber.join(closing)
    expect(log).toEqual(["callback interrupted", "kid closed"])
    expect(states(yield* host.snapshot)).toEqual({ app: "active" })
  }
  expect(answers).toContainEqual(including({ _tag: "Conflict", pending: "remove" }))
}))

it.effect("BEH-BR-098, CCR-BR-046: a configuration source that cannot be interrupted holds up neither its build nor the close", () => Effect.gen(function* () {
  yield* plants("fibers")
  const { host } = yield* closable({ config: () => Effect.uninterruptible(Effect.never), timeouts: { build: "10 seconds" } })
  yield* host.install(Plugin.fromLayer({ id: "a", requires: [], provides: [], config: Schema.String }, () => Layer.empty), { onFailure: "report" })
  yield* pass("10 seconds")
  expect(yield* entry(host, "a")).toMatchObject({ state: "failed", failure: { code: "ConfigInvalid", message: "the source did not answer in 10000 ms" } })
  expect(yield* host.shutdown()).toMatchObject({ failed: [] })
}))

const ENDS: ReadonlyArray<readonly [string, (host: Bridger.Host, kid: PluginControl) => Effect.Effect<void, unknown>]> = [["handle.remove", (_, kid) => kid.remove()], ["handle.restart", (_, kid) => kid.restart()], ["host.remove", (host) => host.plugin("app/kid").remove()]]
for (const [name, end] of ENDS)
  it.effect(`BEH-BR-124: a build that waits for ${name} of a child gives its place back, as a build below it may need it`, () => Effect.gen(function* () {
    const { host } = yield* closable({ timeouts: { build: "60 seconds" }, limits: { concurrency: 1 } }), goOn = yield* Deferred.make<void>()
    const kid = plugin("kid", (x) => Effect.flatMap(Effect.andThen(Deferred.await(goOn), x.install(service("grand", B, []))), (grand) => grand.requireActive()))
    yield* host.install(plugin("app", (x) => Effect.gen(function* () {
      const child = yield* x.install(kid)
      yield* Effect.exit(child.requireActive({ timeout: "1 second" }))
      yield* end(host, child)
    })), { onFailure: "report" })
    yield* settle
    // Takes the only place, before the grandchild asks for it, until the parent wants it back.
    yield* host.install(plugin("late", () => Effect.sleep("2 seconds")), { onFailure: "report" })
    yield* Deferred.succeed(goOn, undefined)
    yield* settle
    yield* pass("1 second")
    yield* pass("1 second")
    yield* pass("1 second")
    expect(yield* entry(host, "app")).toMatchObject({ state: "active" })
  }))

it.effect("BEH-BR-088: whoever holds a scoped lease is refused at once, also when the lease was taken inside a span", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, [])], { timeouts: { drain: "forever" } })
  yield* Effect.scoped(Effect.gen(function* () {
    yield* host.lease({ A }).pipe(Effect.withSpan("mine"))
    expect(yield* Effect.flip(host.plugin("a").remove())).toMatchObject({ _tag: "WouldDeadlock", id: "a" })
    // Carried on by what the fiber does next.
    expect(yield* Effect.flip(host.use(Bridger.Events, () => host.plugin("a").remove()))).toMatchObject({ _tag: "WouldDeadlock", id: "a" })
    expect(yield* Effect.flip(host.awaitIdle())).toMatchObject({ _tag: "WouldDeadlock", id: "a" })
  }))
  yield* host.plugin("a").remove()
}))

it.effect("BEH-BR-088: every fiber that a holder forks holds the lease too, also when the lease was taken inside a span", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, []), service("b", B, [])], { timeouts: { drain: "forever" } })
  yield* Effect.scoped(Effect.gen(function* () {
    yield* host.lease({ A }).pipe(Effect.withSpan("mine"))
    const refused = Effect.flip(host.plugin("a").remove())
    const scope = yield* Effect.scope
    for (const forked of [yield* Effect.forkChild(refused), yield* Effect.forkDetach(refused), yield* Effect.forkIn(refused, scope)])
      expect(yield* Fiber.join(forked)).toMatchObject({ _tag: "WouldDeadlock", id: "a" })
    // One that takes a lease of its own keeps what it has inherited, and holds only its own one no longer.
    yield* Fiber.join(yield* Effect.forkChild(Effect.gen(function* () {
      yield* Effect.scoped(Effect.andThen(host.lease({ B }).pipe(Effect.withSpan("its own")), Effect.flip(host.plugin("b").remove())))
      expect(yield* refused).toMatchObject({ _tag: "WouldDeadlock", id: "a" })
      yield* host.plugin("b").remove()
    })))
  }))
  yield* host.plugin("a").remove()
}))

it.effect("BEH-BR-088: a lease that has ended is held no longer, also when a span that began under it ends later", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, [])])
  const scope = yield* Scope.make()
  yield* Scope.provide(Effect.gen(function* () {
    yield* host.lease({ A })
    yield* Effect.withSpan(Scope.close(scope, Exit.void), "mine")
    yield* host.plugin("a").remove()
  }), scope)
}))

// ---- the gate
it.effect("BEH-BR-218: an approval given while nothing was installed holds for no later definition", () => Effect.gen(function* () {
  let source: Effect.Effect<unknown> = Effect.succeed("one"), decide: Effect.Effect<void> = Effect.void
  const { asked, guarded } = gate(() => decide), read = yield* Deferred.make<unknown>(), open = yield* Deferred.make<void>()
  const tunable = (version: string) => Plugin.fromLayer({ id: "a", requires: [], provides: [], meta: { version }, config: Schema.String }, () => Layer.empty)
  const { host } = yield* guarded(closable({ config: () => source }))
  yield* host.install(tunable("1"), { disabled: true })
  source = Deferred.await(read)
  const calling = yield* fork(host.plugin("a").reconfigure({ configFrom: "source" }))
  yield* host.plugin("a").remove()
  decide = Deferred.await(open)
  yield* Deferred.succeed(read, "two")
  yield* settle
  expect(asked.at(-1)).toMatchObject({ operation: "reconfigure", definition: {} })
  decide = Effect.void
  yield* host.install(tunable("2"), { disabled: true })
  yield* Deferred.succeed(open, undefined)
  expect(failureOf(yield* Fiber.join(calling))).toMatchObject({ _tag: "OperationRejected", refusal: { by: "host", reason: "definition-changed" } })
}))

// ---- what a build or a cleanup came to
it.effect("BEH-BR-125, 038: a parent that ran out of time has not leaked because a child of it takes long to go", () => Effect.gen(function* () {
  const { host } = yield* closable({ timeouts: { build: "10 seconds", close: "2 seconds" } })
  yield* host.install(plugin("app", (x) => Effect.gen(function* () {
    yield* Effect.sleep("5 seconds")
    yield* x.install(plugin("kid", () => Effect.never))
    yield* Effect.never
  })), { onFailure: "report" })
  for (let i = 0; i < 20; i++) yield* pass("1 second")
  expect((yield* host.snapshot).plugins).toMatchObject([{ id: "app", state: "failed", failure: { phase: "build", code: "BuildTimeout" } }])
}))

it.effect("BEH-BR-037, 046: a second failure of a build is no leak, and what a finalizer threw is one", () => Effect.gen(function* () {
  const both = (second: Effect.Effect<never, string>) => Layer.effectDiscard(Effect.all([Effect.andThen(Effect.yieldNow, Effect.fail("one")), Effect.uninterruptible(Effect.andThen(settle, second))], { concurrency: "unbounded" }))
  const { host } = yield* installed([
    { ...plugin("twice", () => Effect.void), build: both(Effect.fail("two")) },
    { ...plugin("leaks", () => Effect.void), build: Layer.effectDiscard(Effect.andThen(Effect.addFinalizer(() => Effect.die("stuck")), Effect.fail("one"))) }
  ])
  expect(yield* entry(host, "twice")).toMatchObject({ state: "failed", failure: { phase: "build", code: "BuildFailed", message: "one" } })
  yield* host.plugin("twice").retry({ onFailure: "report" })
  expect(yield* entry(host, "leaks")).toMatchObject({ state: "failed", failure: { phase: "cleanup", causes: [{ message: "stuck" }] } })
}))

it.effect("BEH-BR-046, 074: a close that runs out of time still tells what had failed before, and that can be tried again", () => Effect.gen(function* () {
  yield* plants("fibers")
  let stuck: Effect.Effect<void> = Effect.die("busy"), tries = 0
  const { host } = yield* installed([plugin("a", () => Effect.andThen(Effect.addFinalizer(() => Effect.never), Effect.addFinalizer(() => Effect.suspend(() => { tries++; return stuck }))))], { timeouts: { close: "2 seconds" } })
  const disabling = yield* fork(host.plugin("a").disable())
  yield* pass("2 seconds")
  expect(failureOf(yield* Fiber.join(disabling))).toMatchObject({ _tag: "CleanupError", causes: [{ message: "a finalizer is still running after 2000 ms" }, { message: "busy" }] })
  stuck = Effect.void
  expect(failureOf(yield* Effect.exit(host.plugin("a").retryCleanup()))).toMatchObject({ causes: [{ message: "a finalizer is still running after 2000 ms" }] })
  expect(tries).toBe(2)
}))

it.effect("BEH-BR-090, 119: work that ends with a scope inside the plugin is over, and what then failed is no leak of a later stop", () => {
  const { layer, lines } = logged()
  return Effect.gen(function* () {
    yield* plants("defects")
    const { host, runtime } = yield* running(), scope = yield* Scope.make()
    yield* Scope.provide(runtime.background("job", Effect.andThen(Effect.addFinalizer(() => Effect.die("lost its file")), Effect.never)), scope)
    yield* settle
    expect((yield* host.plugin("app").inspect).background).toMatchObject([{ name: "job", running: true }])
    yield* Scope.close(scope, Exit.void)
    expect((yield* host.plugin("app").inspect).background).toMatchObject([{ name: "job", running: false }])
    expect(lines.join()).toContain("lost its file")
    yield* host.plugin("app").restart()
    yield* host.awaitIdle()
    expect(states(yield* host.snapshot)).toEqual({ app: "active" })
  }).pipe(Effect.provide(layer))
})

it.effect("BEH-BR-034: a build that has failed holds no other back while it is cleaned up", () => Effect.gen(function* () {
  const until = yield* Deferred.make<void>(), { host } = yield* closable({ timeouts: { close: "forever" }, limits: { concurrency: 1 } })
  yield* host.install(plugin("bad", ({ reportFailure }) => Effect.andThen(Effect.addFinalizer(() => Deferred.await(until)), reportFailure(Cause.fail("broken")))), { onFailure: "report" })
  yield* host.install(service("next", A, []))
  yield* settle
  expect(states(yield* host.snapshot)).toEqual({ bad: "starting", next: "active" })
  yield* Deferred.succeed(until, undefined)
}))

it.effect("BEH-BR-037: only a missing service is an undeclared access, whatever else a failure says", () => Effect.gen(function* () {
  const { host } = yield* installed([plugin("dns", () => Effect.fail(new Error("Service not found: my-record"))), loaded({ id: "sneaky", build: Layer.effectDiscard(D) })])
  expect(yield* entry(host, "dns")).toMatchObject({ failure: { code: "BuildFailed", message: "Service not found: my-record" } })
  expect(yield* entry(host, "sneaky")).toMatchObject({ failure: { code: "UndeclaredAccess" } })
}))

it.effect("BEH-BR-046: what a layer leaked that its plugin recovered from is in the log", () => {
  const { layer, lines } = logged()
  return Effect.gen(function* () {
    const first = Layer.effect(A, Effect.andThen(Effect.addFinalizer(() => Effect.die("socket stays open")), Effect.fail("no primary")))
    const { host } = yield* installed([Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.catchCause(first, () => Layer.succeed(A, "spare")))])
    expect(states(yield* host.snapshot)).toEqual({ a: "active" })
    expect(lines).toEqual(["Warn Bridger: plugin a recovered from a part of its build that did not clean up: socket stays open"])
  }).pipe(Effect.provide(layer))
})

it.effect("BEH-BR-092: a check that can never count, a second one, and one that is asked for after the build are refused", () => Effect.gen(function* () {
  const { host } = yield* closable(), check = Effect.void
  const failureOfBuild = (run: (runtime: Plugin.RuntimeShape) => Effect.Effect<unknown>) => Effect.gen(function* () {
    yield* host.install(plugin("a", run), { onFailure: "report" })
    yield* host.awaitIdle()
    const seen = yield* entry(host, "a")
    yield* host.plugin("a").remove()
    return seen?.state === "failed" ? seen.failure.message : seen?.state
  })
  for (const failureThreshold of [0, 2.5, Infinity, NaN])
    expect(yield* failureOfBuild(({ checkHealth }) => checkHealth(check, { failureThreshold }))).toBe("plugin a, checkHealth: failureThreshold is not a positive integer")
  expect(yield* failureOfBuild(({ checkHealth }) => checkHealth(check, { every: 0 }))).toBe("plugin a, checkHealth: every is not a positive finite duration")
  expect(yield* failureOfBuild(({ checkHealth }) => checkHealth(check, { timeout: "Infinity" }))).toBe("plugin a, checkHealth: timeout is not a positive finite duration")
  expect(yield* failureOfBuild(({ checkHealth }) => Effect.andThen(checkHealth(check), checkHealth(check)))).toBe("plugin a, checkHealth: the plugin has a check already, which can look at several things")
  let late: Effect.Effect<void> = Effect.void
  yield* host.install(plugin("b", ({ checkHealth }) => Effect.sync(() => { late = checkHealth(check) })))
  yield* host.awaitIdle()
  expect(failureOf(yield* Effect.exit(late))).toMatchObject({ message: "plugin b, checkHealth: only the build can ask for it" })
}))

// ---- what is told
const Outer = Event.emit("faults/outer"), Inner = Event.parallel("faults/inner")
it.effect("BEH-BR-141: a listener that fails because another one was removed has failed itself", () => Effect.gen(function* () {
  const { host } = yield* installed([]), events = yield* host.use(Bridger.Events, Effect.succeed)
  yield* host.install(Plugin.fromLayer({ id: "b", requires: [Bridger.Events], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Bridger.Events, (x) => x.on(Inner, () => Effect.never)))))
  yield* host.install(Plugin.fromLayer({ id: "a", requires: [Bridger.Events], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Bridger.Events, (x) => x.on(Outer, () => x.parallel(Inner))))))
  yield* host.awaitIdle()
  const seen = yield* recorder(host)
  yield* events.emit(Outer)
  yield* settle
  const removing = yield* fork(host.plugin("b").remove({ drain: "1 second", onDrainTimeout: "revoke" }))
  yield* pass("1 second")
  yield* Fiber.join(removing)
  expect(seen.filter((e) => e.type === "listener-failed")).toMatchObject([{ plugin: id("a"), event: "faults/outer" }])
}))

it.effect("BEH-BR-197, 219: a new value without fields is a change, and the fingerprinter is asked about it", () => Effect.gen(function* () {
  const port = fingerprints(), sink = audit()
  const { host } = yield* port.stamped(sink.wired(installed([Plugin.fromLayer({ id: "a", requires: [], provides: [], config: Schema.String }, () => Layer.empty)], { config: () => Effect.succeed("one") })))
  yield* settle
  sink.records.length = 0
  yield* host.plugin("a").reconfigure({ config: "two" })
  yield* settle
  expect(sink.records.filter((r) => r.operation === "reconfigure").map((r) => r.configChange)).toEqual([1, 2].map(() => ({ paths: [""], fingerprints: [{ path: "", fingerprint: "fp:_two_" }] })))
  sink.records.length = 0
  yield* host.plugin("a").reconfigure({ config: "two" })
  yield* settle
  expect(sink.records.map(told)).toEqual(["reconfigure a requested {}", "reconfigure a completed noop {}"])
}))

it.effect("BEH-BR-114: a start names the provider that it had waited for, not another one of the same change", () => Effect.gen(function* () {
  const { host } = yield* installed([service("p", A, []), service("d", B, [A]), service("w", C, [B])])
  yield* host.plugin("w").remove()
  yield* holding(host, B, yield* Deferred.make<void>())
  yield* settle
  const removing = yield* fork(host.plugin("p").remove({ drain: "1 second", onDrainTimeout: "park" }))
  yield* pass("1 second")
  yield* Fiber.join(removing)
  yield* host.install(service("w", C, [B]))
  const seen = yield* recorder(host)
  yield* host.plugin("p").abort()
  yield* host.awaitIdle()
  yield* settle
  const active = the(seen.find((e) => e.type === "state-changed" && e.plugin.id === "d" && e.to === "active"))
  expect(seen.find((e) => brief(e) === "waiting>starting w provider-return")).toMatchObject({ causeSeq: active.seq })
}))

// ---- leases
it.effect("BEH-BR-087: a call that asks for no service has its limit too", () => Effect.gen(function* () {
  const { host } = yield* installed([])
  const calling = yield* fork(host.useAll({}, () => Effect.never, { timeout: "1 second" }))
  yield* pass("1 second")
  expect(failureOf(yield* Fiber.join(calling))).toMatchObject({ _tag: "LeaseTimeout", timeout: 1000 })
}))

it.effect("BEH-BR-084: what a callback itself fails with is its caller's to see, whoever ended it", () => Effect.gen(function* () {
  yield* plants("defects")
  const { host } = yield* installed([service("a", A, [])])
  const calling = yield* fork(host.use(A, () => Effect.onInterrupt(Effect.never, () => Effect.die("rollback failed")), { timeout: "1 second" }))
  yield* pass("1 second")
  expect(failureOf(yield* Fiber.join(calling))).toBe("rollback failed")
}))
it.effect("BEH-BR-084, 141: so is that of a listener which its plugin's removal ended", () => Effect.gen(function* () {
  const { host } = yield* installed([]), events = yield* host.use(Bridger.Events, Effect.succeed)
  yield* host.install(Plugin.fromLayer({ id: "a", requires: [Bridger.Events], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Bridger.Events, (x) => x.on(Outer, () => Effect.onInterrupt(Effect.never, () => Effect.die("rollback failed")))))))
  yield* host.awaitIdle()
  const seen = yield* recorder(host)
  yield* events.emit(Outer)
  yield* settle
  const removing = yield* fork(host.plugin("a").remove({ drain: "1 second", onDrainTimeout: "revoke" }))
  yield* pass("1 second")
  yield* Fiber.join(removing)
  expect(seen.filter((e) => e.type === "listener-failed")).toMatchObject([{ message: "rollback failed" }])
}))

// ---- operations
it.effect("BEH-BR-074: a provider that is taken back brings along a dependent whose own call only it kept from being undone", () => Effect.gen(function* () {
  const user = Plugin.fromLayer({ id: "d", requires: [A], provides: [B] }, () => Layer.effect(B, Effect.flatMap(Plugin.Runtime, (x) => Effect.as(x.install(service("kid", C, [])), "d"))))
  const { host } = yield* installed([service("p", A, []), user])
  yield* holding(host, B, yield* Deferred.make<void>())
  yield* settle
  const removing = yield* fork(host.plugin("p").remove({ drain: "1 second", onDrainTimeout: "park" }))
  yield* pass("1 second")
  yield* Fiber.join(removing)
  expect(states(yield* host.snapshot)).toEqual({ p: "stopping", d: "stopping", "d/kid": "stopping" })
  const restarting = yield* fork(host.plugin("d").restart({ drain: "1 second" }))
  yield* pass("1 second")
  yield* Fiber.join(restarting)
  yield* host.plugin("p").abort()
  expect(states(yield* host.snapshot)).toEqual({ p: "active", d: "active", "d/kid": "active" })
}))

it.effect("BEH-BR-073: a removal that waited for a cleanup finds the child gone with its parent, which is what it wanted", () => Effect.gen(function* () {
  let tries = 0
  const { host, runtime } = yield* running(), until = yield* Deferred.make<void>()
  yield* (yield* runtime.install(service("kid", A, [], [], Effect.suspend(() => ++tries === 1 ? Effect.die("busy") : Deferred.await(until))))).requireActive()
  yield* Effect.exit(host.plugin("app/kid").disable())
  const again = yield* fork(host.plugin("app/kid").retryCleanup()), removing = yield* fork(host.plugin("app/kid").remove()), parent = yield* fork(host.plugin("app").remove())
  yield* Deferred.succeed(until, undefined)
  expect([yield* Fiber.join(again), yield* Fiber.join(removing), yield* Fiber.join(parent)]).toEqual([Exit.void, Exit.void, Exit.void])
}))

for (const [operation, end] of [["remove", undefined], ["disable", { state: "disabled" }], ["restart", { state: "failed" }], ["replace", { state: "active" }]] as const)
  it.effect(`BEH-BR-071: ${operation} of a plugin whose failed build is being cleaned up is carried out after that`, () => Effect.gen(function* () {
    const until = yield* Deferred.make<void>(), { host } = yield* closable()
    let builds = 0
    yield* host.install(plugin("a", (x) => Effect.andThen(Effect.sync(() => { builds++ }), Effect.andThen(Effect.addFinalizer(() => Deferred.await(until)), x.reportFailure(Cause.fail("broken"))))), { onFailure: "report" })
    yield* settle
    expect(yield* entry(host, "a")).toMatchObject({ state: "starting" })
    const calling = yield* fork<void, unknown, never>(operation === "replace" ? host.plugin("a").replace(plugin("a", () => Effect.void), { configFrom: "source" }) : operation === "restart" ? host.plugin("a").restart({ onFailure: "report" }) : host.plugin("a")[operation]())
    expect(yield* entry(host, "a")).toMatchObject({ state: "starting", activation: 1 })
    yield* Deferred.succeed(until, undefined)
    expect(Exit.asVoid(yield* Fiber.join(calling))).toEqual(Exit.void)
    yield* host.awaitIdle()
    const after = yield* entry(host, "a")
    expect(builds).toBe(operation === "restart" ? 2 : 1)
    if (end) expect(after).toMatchObject(end)
    else expect(after).toBeUndefined()
  }))

it.effect("BEH-BR-140: a plugin whose build has failed hears nothing while its children go", () => Effect.gen(function* () {
  const { host } = yield* closable(), events = yield* host.use(Bridger.Events, Effect.succeed), until = yield* Deferred.make<void>(), broken = yield* Deferred.make<void>()
  let heard = 0
  yield* host.install(Plugin.fromLayer({ id: "app", requires: [Bridger.Events], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
    const runtime = yield* Plugin.Runtime
    yield* (yield* Bridger.Events).on(Outer, () => Effect.sync(() => { heard++ }))
    yield* (yield* runtime.install(service("kid", A, [], [], Deferred.await(until)))).requireActive()
    yield* Deferred.await(broken)
    yield* runtime.reportFailure(Cause.fail("broken"))
  }))), { onFailure: "report" })
  yield* settle
  yield* events.emit(Outer)
  yield* settle
  yield* Deferred.succeed(broken, undefined)
  yield* settle
  expect(states(yield* host.snapshot)).toEqual({ app: "starting", "app/kid": "stopping" })
  yield* events.emit(Outer)
  yield* settle
  expect(heard).toBe(1)
  yield* Deferred.succeed(until, undefined)
  yield* host.awaitIdle()
  expect(states(yield* host.snapshot)).toEqual({ app: "failed" })
}))

it.effect("BEH-BR-074, 091: a dependent that broke while its stop was parked comes back, and then fails", () => Effect.gen(function* () {
  let runtime!: Plugin.RuntimeShape
  const user = Plugin.fromLayer({ id: "d", requires: [A], provides: [B] }, () => Layer.effect(B, Effect.map(Plugin.Runtime, (x) => { runtime = x; return "d" }))), until = yield* Deferred.make<void>()
  const { host } = yield* installed([service("p", A, []), user])
  yield* holding(host, B, until)
  yield* settle
  const removing = yield* fork(host.plugin("p").remove({ drain: "1 second", onDrainTimeout: "park" }))
  yield* pass("1 second")
  yield* Fiber.join(removing)
  yield* runtime.reportFailure(Cause.fail("lost"))
  expect(states(yield* host.snapshot)).toEqual({ p: "stopping", d: "stopping" })
  yield* host.plugin("p").abort()
  yield* Deferred.succeed(until, undefined)
  yield* settle
  yield* host.awaitIdle()
  expect(yield* host.snapshot).toMatchObject({ plugins: [{ id: "p", state: "active" }, { id: "d", state: "failed", failure: { phase: "runtime", message: "lost" } }] })
}))

// ---- time that the wall clock does not tell
/** A wall clock that somebody can set, over the clock of the test. */
const settable = Effect.map(Clock.Clock, (clock) => {
  let offset = 0
  const millis = () => clock.currentTimeMillisUnsafe() + offset, nanos = () => clock.currentTimeNanosUnsafe() + BigInt(offset) * 1_000_000n
  const wall = changed(clock, { currentTimeMillisUnsafe: millis, currentTimeMillis: Effect.sync(millis), currentTimeNanosUnsafe: nanos, currentTimeNanos: Effect.sync(nanos) })
  return { set: (by: Duration.Input) => Effect.sync(() => { offset += Duration.toMillis(by) }), here: Effect.provideService(Clock.Clock, wall) }
})
for (const [way, hour] of [["back", "-1 hour"], ["forward", "1 hour"]] as const) {
  it.effect(`BEH-BR-209: a build takes as long as it takes, though the wall clock is set ${way} meanwhile`, () => Effect.gen(function* () {
    const { here, set } = yield* settable
    yield* here(Effect.gen(function* () {
      const { host } = yield* closable()
      yield* host.install(plugin("a", () => Effect.sleep("2 seconds")), { onFailure: "report" })
      yield* pass("1 second")
      yield* set(hour)
      yield* pass("1 second")
      expect(yield* host.plugin("a").inspect).toMatchObject({ state: "active", lastBuildMs: 2000 })
    }))
  }))
  it.effect(`BEH-BR-107, 209: a shutdown keeps to its one limit, though the wall clock is set ${way} meanwhile`, () => Effect.gen(function* () {
    const { here, set } = yield* settable, log: Array<string> = [], until = yield* Deferred.make<void>()
    yield* here(Effect.gen(function* () {
      // "b" stops in a second, and only then does "a" begin to wait for its lease: with what is left of the limit.
      const { host } = yield* installed([service("a", A, []), service("b", B, [A], [], Effect.sleep("1 second"))])
      yield* holding(host, A, until, log)
      yield* settle
      const closing = yield* fork(host.shutdown({ timeout: "6 seconds" }))
      yield* set(hour)
      yield* pass("2900 millis")
      expect(log).toEqual([])
      yield* pass("100 millis")
      expect(log).toEqual(["callback interrupted"])
      expect(yield* Fiber.join(closing)).toMatchObject({ value: { durationMs: 3000, forced: [id("a")] } })
    }))
  }))
}

// ---- a decision that takes longer than anybody waits
it.effect("BEH-BR-045: whether a call would wait for itself is decided at once, however many ways lead there", () => Effect.gen(function* () {
  // Two plugins a layer, each of which uses both below it: 2^30 ways from the first to the last.
  const keys = Array.from({ length: 60 }, (_, i) => Context.Service<A, string>(`test/L${i}`))
  const { host } = yield* installed(keys.map((key, i) => { const layer = i - i % 2; return service(`p${i}`, key, layer === 0 ? [] : [the(keys[layer - 2]), the(keys[layer - 1])]) }))
  yield* host.plugin("p0").remove()
  expect((yield* host.snapshot).plugins).toHaveLength(59)
}))

// ---- what kills a step of the host
it.effect("BEH-BR-210: an IdGenerator that dies is reported, and the default takes its place", () => Effect.gen(function* () {
  const store = audit(), { layer, lines } = logged()
  let down = false
  const ids = { next: Effect.suspend(() => down ? Effect.die(new Error("the id store is down")) : Effect.succeed("given")) }
  yield* Effect.gen(function* () {
    const { host } = yield* store.wired(installed([service("a", A, [], [], Effect.sync(() => { down = true })), service("b", B, [A])]))
    yield* host.plugin("a").remove()
    yield* settle
    expect(states(yield* host.snapshot)).toEqual({ b: "waiting" })
    yield* host.awaitIdle()
    yield* host.plugin("b").disable()
    yield* settle
    expect(store.records.at(-1)).toMatchObject({ operation: "disable", phase: "completed" })
    expect(the(store.records.at(-1)).recordId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4/)
    expect(lines).toContain("Error Bridger: the IdGenerator failed; the default gives this identifier")
  }).pipe(Effect.provideService(IdGenerator, ids), Effect.provide(layer))
}))

it.effect("BEH-BR-116: what kills a step of the host that nobody joins is logged with its cause, and the operation goes on", () => Effect.gen(function* () {
  const { layer, lines } = logged(), clock = yield* Clock.Clock, until = yield* Deferred.make<void>()
  let breaks = false
  const once = changed(clock, { currentTimeMillis: Effect.suspend(() => { if (!breaks) return clock.currentTimeMillis; breaks = false; return Effect.die(new Error("no time")) }) })
  yield* Effect.gen(function* () {
    const { close, host } = yield* installed([service("a", A, [])])
    yield* holding(host, A, until)
    yield* settle
    const removing = yield* fork(host.plugin("a").remove())
    breaks = true
    yield* Deferred.succeed(until, undefined)
    expect(yield* Fiber.join(removing)).toEqual(Exit.void)
    expect(lines).toEqual(["Error Bridger: a step of the host died"])
    expect((yield* host.snapshot).plugins).toEqual([])
    yield* close
  }).pipe(Effect.provideService(Clock.Clock, once), Effect.provide(layer))
}))
