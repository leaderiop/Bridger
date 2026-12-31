// Plugins that a plugin mounts, and groups of them (references/core behaviour 14).
import { expect } from "@effect/vitest"
import { Cause, Context, Deferred, Effect, Exit, Fiber, Layer, Schema, Scope } from "effect"
import { TestClock } from "effect/testing"
import { type AuditRecord, type Bridger, CurrentTransition, HostSnapshot, Plugin, PluginInspection, type PluginHandle } from "../src/index.js"
import { heldIds, A, audit, B, brief, C, closable, D, entry, failureOf, gate, holding, id, installed, logged, recorder, service, rising, settle, states, told, pass, fork, broken, the, matching } from "./support.js"
import { it } from "./watched.js"

type Build = (runtime: Plugin.RuntimeShape) => Effect.Effect<unknown, unknown, Scope.Scope>
/** Provides D; closes last of all it has, and says so. */
const parent = (build: Build, log: Array<string> = [], more: Partial<Plugin.Any> = {}): Plugin.Any => ({ ...Plugin.fromLayer({
  id: "app", requires: [], provides: [D]
}, () => Layer.effect(D, Effect.gen(function* () {
    yield* Effect.addFinalizer(() => Effect.sync(() => { log.push("app closed") }))
    yield* build(yield* Plugin.Runtime)
    return "app"
  }))), ...more })
const mounting = (...children: ReadonlyArray<Plugin.Any>) => (runtime: Plugin.RuntimeShape) => Effect.forEach(children, (child) => runtime.install(child), { discard: true })
/** An active parent's runtime, for mounts that come after its build. */
const running = (more: ReadonlyArray<Plugin.Any> = [], options?: Bridger.BridgerOptions, log: Array<string> = []) => Effect.gen(function* () {
  let runtime!: Plugin.RuntimeShape
  const { close, host } = yield* installed([parent((x) => Effect.sync(() => { runtime = x }), log), ...more], options)
  return { host, close, runtime, log }
})
/** Mounts a child in a scope of its own; `end` closes that. */
const mounted = (runtime: Plugin.RuntimeShape, child: Plugin.Any, options?: Plugin.MountOptions) => Effect.gen(function* () {
  const scope = yield* Scope.make()
  return { handle: yield* Scope.provide(runtime.install(child, options), scope), end: Scope.close(scope, Exit.void) }
})
const slow = <E = never>(name: string, until: Deferred.Deferred<void, E>, requires: Plugin.Keys = []): Plugin.Any => ({ ...Plugin.fromLayer({ id: name, requires: [], provides: [] }, () => Layer.effectDiscard(Deferred.await(until))), requires })
const context = { actor: { id: "ada", kind: "user" as const, display: "Ada" }, reason: "not needed", correlationId: "req-9" }

it.effect("BEH-BR-121, 122, 125: a child is a plugin of its own, named after its parent, and goes before anything of the parent closes", () => Effect.gen(function* () {
  const log: Array<string> = []
  const { host } = yield* installed([service("a", A, [], log), parent(mounting(service("kid", B, [A], log)), log), service("user", C, [B], log)])
  const snapshot = yield* host.snapshot
  expect(states(snapshot)).toEqual({ a: "active", app: "active", user: "active", "app/kid": "active" })
  expect(snapshot.plugins.map((p) => p.parentId)).toEqual([undefined, undefined, undefined, id("app")])
  expect(Schema.decodeUnknownSync(HostSnapshot)(JSON.parse(JSON.stringify(snapshot)))).toEqual(snapshot)
  const inspection = yield* host.plugin("app").inspect
  expect(inspection.children).toEqual([id("app/kid")])
  expect(Schema.decodeUnknownSync(PluginInspection)(inspection)).toEqual(inspection)
  expect(yield* host.use(B, Effect.succeed)).toBe("kid")
  const seen = yield* recorder(host)
  yield* host.plugin("app").remove()
  yield* settle
  expect(log).toEqual(["user closed before kid", "kid closed before a", "app closed"])
  expect(states(yield* host.snapshot)).toEqual({ a: "active", user: "waiting" })
  expect(seen.map(brief)).toEqual(["active>stopping app operator", "active>stopping app/kid dependency-loss", "active>stopping user dependency-loss", "stopping>waiting user system", "plugin-removed app/kid", "plugin-removed app"])
  expect(seen.slice(0, 2)).toMatchObject([{ reason: "remove" }, { reason: "dependency-loss", causeSeq: the(seen[0]).seq }])
}))

it.effect("BEH-BR-122: a child is configured under its full name, or by its parent, and can be mounted disabled", () => Effect.gen(function* () {
  const seen: Array<string> = []
  const asked: Array<string> = []
  const kid = (name: string) => Plugin.fromLayer({ id: name, requires: [], provides: [], config: Schema.String }, () => Layer.effectDiscard(Effect.map(Plugin.Config<string>(), ({ config: value }) => { seen.push(value) })))
  const { host } = yield* installed([parent((runtime) => Effect.andThen(runtime.install(kid("one")), Effect.andThen(runtime.install(kid("two"), { config: "given" }), runtime.install(kid("three"), { disabled: true }))))], { config: ({ id }) => Effect.sync(() => { asked.push(id); return `from ${id}` }) })
  expect(seen.toSorted()).toEqual(["from app/one", "given"])
  expect(asked).toEqual(["app/one"])
  expect(states(yield* host.snapshot)).toMatchObject({ "app/three": "disabled" })
  yield* host.plugin("app/three").enable()
  yield* host.awaitIdle()
  expect(seen).toContain("from app/three")
}))

it.effect("BEH-BR-123: the failure of a child is its own", () => Effect.gen(function* () {
  let fail!: Effect.Effect<void>
  const breaks = Plugin.fromLayer({ id: "breaks", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.map(Plugin.Runtime, (x) => { fail = x.reportFailure(Cause.empty) })))
  const { host } = yield* installed([parent(mounting(broken("bad"), breaks))])
  const before = yield* entry(host, "app")
  yield* fail
  yield* host.awaitIdle()
  expect(states(yield* host.snapshot)).toEqual({ app: "active", "app/bad": "failed", "app/breaks": "failed" })
  expect(yield* entry(host, "app")).toEqual(before)
  yield* host.plugin("app").remove()
  expect((yield* host.snapshot).plugins).toEqual([])
}))

it.effect("BEH-BR-124: a child that uses its parent's services waits until they are there, and stops while they still are", () => Effect.gen(function* () {
  const log: Array<string> = []
  const until = yield* Deferred.make<void>()
  const { host } = yield* closable()
  yield* host.install(parent((runtime) => Effect.andThen(runtime.install(service("kid", A, [D], log)), Deferred.await(until)), log), { onFailure: "report" })
  yield* settle
  expect(yield* host.snapshot).toMatchObject({ plugins: [{ state: "starting" }, { id: "app/kid", state: "waiting", missingServiceIds: ["test/D"] }] })
  yield* Deferred.succeed(until, undefined)
  yield* host.awaitIdle()
  yield* host.plugin("app").remove()
  expect(log).toEqual(["kid closed before app", "app closed"])
}))

it.effect("BEH-BR-125: every new start mounts afresh, whatever had become of the children", () => Effect.gen(function* () {
  let starts = 0
  const { host } = yield* installed([parent((runtime) => Effect.suspend(() => { starts++; return mounting(service("on", A, []), service("waits", B, [C]), service("off", C, []), broken("bad"))(runtime) }))])
  yield* host.plugin("app/off").disable()
  const all = { app: "active", "app/on": "active", "app/waits": "waiting", "app/off": "disabled", "app/bad": "failed" }
  expect(states(yield* host.awaitIdle())).toEqual(all)
  yield* host.plugin("app/on").remove()
  yield* host.plugin("app").restart()
  expect(states(yield* host.awaitIdle())).toEqual({ ...all, "app/waits": "active", "app/off": "active" })
  yield* host.plugin("app").disable()
  expect(states(yield* host.snapshot)).toEqual({ app: "disabled" })
  yield* host.plugin("app").enable()
  yield* host.awaitIdle()
  yield* host.plugin("app").replace(parent(() => Effect.void), { configFrom: "source" })
  expect(states(yield* host.awaitIdle())).toEqual({ app: "active" })
  expect(starts).toBe(3)
}))

it.effect("BEH-BR-121: a child is checked like any plugin, and a refused one leaves nothing behind", () => Effect.gen(function* () {
  const { host, runtime } = yield* running([service("a", A, [])])
  yield* runtime.install(service("kid", B, []))
  yield* host.awaitIdle()
  const before = yield* host.snapshot
  const refused = (child: Plugin.Any) => Effect.flip(runtime.install(child))
  expect(yield* refused(service("", C, []))).toMatchObject({ _tag: "InvalidDefinition" })
  expect(yield* refused(service("kid", C, []))).toMatchObject({ _tag: "DuplicatePlugin", ...id("app/kid") })
  expect(yield* refused(service("other", A, []))).toMatchObject({ _tag: "DuplicateProvider", provider: id("a") })
  expect(yield* host.snapshot).toEqual(before)
  // Its own child would have to be there before it, and goes before it.
  expect(yield* Effect.flip(host.plugin("app").replace(parent(() => Effect.void, [], { requires: [B] }), { configFrom: "source" }))).toMatchObject({ _tag: "DependencyCycle", path: [id("app"), id("app/kid")] })
}))

it.effect("BEH-BR-121: a child that closes a cycle is refused; the path begins with it", () => Effect.gen(function* () {
  const { host, runtime } = yield* running([service("a", A, [B])])
  expect(yield* Effect.flip(runtime.install(service("kid", B, [A])))).toMatchObject({ _tag: "DependencyCycle", path: [id("app/kid"), id("a")] })
  expect(states(yield* host.snapshot)).toEqual({ app: "active", a: "waiting" })
}))
it.effect("BEH-BR-121, 052: a plugin cannot be replaced by one that uses a child of a user of it", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, []), parent(mounting(service("kid", B, [])), [], { requires: [A] })])
  expect(yield* Effect.flip(host.plugin("a").replace(service("a", A, [B]), { configFrom: "source" }))).toMatchObject({ _tag: "DependencyCycle", path: [id("a"), id("app/kid"), id("app")] })
}))

it.effect("BEH-BR-121: a parent that stops, has failed or has ended mounts nothing more", () => Effect.gen(function* () {
  const { close, host, runtime } = yield* running()
  const until = yield* Deferred.make<void>()
  const late = Effect.flip(runtime.install(service("late", A, [])))
  yield* holding(host, D, until)
  yield* settle
  yield* fork(host.plugin("app").restart())
  expect(yield* late).toMatchObject({ _tag: "Conflict", ...id("app"), pending: "restart" })
  yield* Deferred.succeed(until, undefined)
  yield* host.awaitIdle()
  // Active again, but in another run.
  expect(yield* late).toMatchObject({ _tag: "Conflict", ...id("app"), pending: "activation-over" })
  const again2 = yield* Deferred.make<void>()
  yield* holding(host, D, again2)
  yield* settle
  yield* fork(host.plugin("app").restart())
  expect(yield* entry(host, "app")).toMatchObject({ state: "stopping" })
  expect(yield* late).toMatchObject({ pending: "activation-over" })
  yield* Deferred.succeed(again2, undefined)
  yield* settle
  yield* host.awaitIdle()
  expect(states(yield* host.snapshot)).toEqual({ app: "active" })
  yield* close
  expect(yield* late).toMatchObject({ _tag: "HostClosed" })
  const again = yield* running()
  yield* holding(again.host, D, yield* Deferred.make<void>())
  yield* settle
  yield* again.runtime.reportFailure(Cause.empty)
  expect(yield* Effect.flip(again.runtime.install(service("late", A, [])))).toMatchObject({ pending: "runtime-failure" })
}))

// ---- the scope of a mount
it.effect("BEH-BR-121: a child goes with the scope it was mounted in, after what uses it, and the scope waits for that", () => Effect.gen(function* () {
  const log: Array<string> = []
  const { host, runtime } = yield* running([service("user", B, [A], log)], {}, log)
  const { end, handle } = yield* mounted(runtime, service("kid", A, [], log))
  yield* handle.requireActive()
  yield* host.awaitIdle()
  const until = yield* Deferred.make<void>(), seen = yield* recorder(host)
  yield* holding(host, A, until, log)
  yield* settle
  const closing = yield* fork(end)
  expect(yield* host.snapshot).toMatchObject({ plugins: [{ id: "app", state: "active" }, { id: "user", state: "waiting" }, { id: "app/kid", state: "stopping", reason: "remove", next: "gone", parked: false }] })
  expect(closing.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(until, undefined)
  expect(yield* Fiber.join(closing)).toEqual(Exit.void)
  expect(states(yield* host.snapshot)).toEqual({ app: "active", user: "waiting" })
  expect(log).toEqual(["user closed before kid", "callback done", "kid closed"])
  yield* settle
  expect(seen.map(brief)).toEqual(["active>stopping app/kid system", "active>stopping user dependency-loss", "stopping>waiting user system", "plugin-removed app/kid"])
  // The name is free again.
  yield* (yield* mounted(runtime, service("kid", A, []))).handle.requireActive()
}))

it.effect("BEH-BR-121: nobody could decide about a use that does not end, so it is revoked at the host's drainTimeout", () => Effect.gen(function* () {
  const log: Array<string> = []
  const { host, runtime } = yield* running([], { timeouts: { drain: "2 seconds" } })
  const { end, handle } = yield* mounted(runtime, service("kid", A, [], log))
  yield* handle.requireActive()
  yield* holding(host, A, yield* Deferred.make<void>(), log)
  yield* settle
  const closing = yield* fork(end)
  yield* pass("1 second")
  expect(log).toEqual([])
  yield* pass("1 second")
  expect(yield* Fiber.join(closing)).toEqual(Exit.void)
  expect(log).toEqual(["callback interrupted", "kid closed"])
}))

it.effect("BEH-BR-121: a scope that is closed by a user of the child does not wait for itself", () => {
  const { layer, lines } = logged()
  return Effect.gen(function* () {
    const { host, runtime } = yield* running([service("user", B, [A])])
    const { end, handle } = yield* mounted(runtime, service("kid", A, []))
    yield* handle.requireActive()
    yield* host.awaitIdle()
    // Not of the child, but of what has to stop before it.
    yield* host.use(B, () => Effect.gen(function* () {
      yield* end
      expect(yield* entry(host, "app/kid")).toMatchObject({ state: "stopping", next: "gone" })
    }))
    yield* host.awaitIdle()
    expect(states(yield* host.snapshot)).toEqual({ app: "active", user: "waiting" })
    expect(lines).toEqual([matching(/^Warn.*app\/kid.*removed later/)])
  }).pipe(Effect.provide(layer))
})

it.effect("BEH-BR-121: a child that is not up yet goes too: at once, or when its build has ended", () => Effect.gen(function* () {
  const { records, wired } = audit()
  const { host, runtime } = yield* running([], { limits: { concurrency: 1 } }).pipe(wired)
  const until = yield* Deferred.make<void>()
  const built = yield* mounted(runtime, slow("built", until)), queued = yield* mounted(runtime, service("queued", A, []))
  const waits = yield* mounted(runtime, service("waits", B, [C])), off = yield* mounted(runtime, service("off", C, []), { disabled: true })
  yield* settle
  expect(states(yield* host.snapshot)).toEqual({ app: "active", "app/built": "starting", "app/queued": "starting", "app/waits": "waiting", "app/off": "disabled" })
  for (const { end } of [queued, waits, off]) yield* end
  expect(states(yield* host.snapshot)).toEqual({ app: "active", "app/built": "starting" })
  const closing = yield* fork(built.end), seen = yield* recorder(host)
  expect(closing.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(until, undefined)
  expect(yield* Fiber.join(closing)).toEqual(Exit.void)
  yield* settle
  expect(seen.map(brief)).toEqual(["build-finished app/built success stale", "starting>stopping app/built system", "plugin-removed app/built"])
  expect(seen[1]).toMatchObject({ reason: "remove" })
  const failing = yield* Deferred.make<void, string>(), fails = yield* mounted(runtime, slow("fails", failing))
  yield* settle
  const before = records.length, over = yield* fork(fails.handle.unmount({ context }))
  yield* Deferred.fail(failing, "late")
  yield* Fiber.join(over)
  yield* fails.end
  yield* settle
  expect(seen.map(brief).slice(-2)).toEqual(["build-finished app/fails failure stale 1", "plugin-removed app/fails"])
  expect(records.slice(before).map((r) => [told(r), r.correlationId])).toEqual([["unmount-requested app/fails >starting", "req-9"], ["system-stop app/fails", "req-9"]])
  const done = yield* Deferred.make<void>(), last = yield* mounted(runtime, slow("last", done))
  yield* settle
  const asked = yield* fork(last.handle.unmount({ context }))
  yield* Deferred.succeed(done, undefined)
  yield* Fiber.join(asked)
  yield* last.end
  yield* settle
  expect(records.at(-1)).toMatchObject({ operation: "system-stop", target: id("app/last"), causationId: the(records.at(-2)).recordId, correlationId: "req-9" })
  expect(states(yield* host.snapshot)).toEqual({ app: "active" })
}))

it.effect("BEH-BR-121, 073: a removal waits for the stop that another call has begun, and that call then finds no plugin", () => Effect.gen(function* () {
  for (const operation of ["restart", "remove", "disable"] as const) {
    const { records, wired } = audit()
    const { host, runtime } = yield* running([], { timeouts: { drain: "2 seconds" } }).pipe(wired)
    const { end, handle } = yield* mounted(runtime, service("kid", A, []))
    yield* handle.requireActive()
    yield* holding(host, A, yield* Deferred.make<void>())
    yield* settle
    const call = yield* fork(host.plugin("app/kid")[operation]({ drain: "forever" }))
    const closing = yield* fork(end)
    // Still that call's own stop.
    expect(yield* entry(host, "app/kid")).toMatchObject({ state: "stopping", reason: operation, next: { restart: "starting", remove: "gone", disable: "disabled" }[operation] })
    yield* pass("2 seconds")
    expect(yield* Fiber.join(closing)).toEqual(Exit.void)
    const outcome = yield* Fiber.join(call)
    if (operation === "remove") expect(outcome).toEqual(Exit.void)
    else expect(failureOf(outcome)).toMatchObject({ _tag: "UnknownPlugin", ...id("app/kid") })
    expect(states(yield* host.snapshot)).toEqual({ app: "active" })
    const mount = the(records.find((r) => r.operation === "system-start" && r.target?.id === "app/kid" && r.before === undefined)), asked = the(records.find((r) => r.operation === operation))
    const stops = records.filter((r) => r.operation === "system-stop").map((r) => r.causationId)
    expect(stops).toEqual(operation === "remove" ? [asked.recordId] : [asked.recordId, mount.recordId])
  }
}))

it.effect("BEH-BR-073: calls that wait for a child's removal are decided by it: only a remove has got what it wanted", () => Effect.gen(function* () {
  const { host, runtime } = yield* running()
  const { end, handle } = yield* mounted(runtime, service("kid", A, []))
  yield* handle.requireActive()
  const until = yield* Deferred.make<void>()
  yield* holding(host, A, until)
  yield* settle
  yield* fork(end)
  const removing = yield* fork(host.plugin("app/kid").remove()), restarting = yield* fork(host.plugin("app/kid").restart())
  yield* Deferred.succeed(until, undefined)
  expect(yield* Fiber.join(removing)).toEqual(Exit.void)
  expect(failureOf(yield* Fiber.join(restarting))).toMatchObject({ _tag: "UnknownPlugin" })
}))

it.effect("BEH-BR-073, 047: a remove that waits for a child's removal is told what the child leaked", () => Effect.gen(function* () {
  const { host, runtime } = yield* running()
  const first = yield* runtime.install(service("kid", A, [], [], Effect.die("disk full")))
  yield* first.requireActive()
  const until = yield* Deferred.make<void>()
  yield* holding(host, A, until)
  yield* settle
  yield* fork(first.unmount({ context }))
  const removing = yield* fork(host.plugin("app/kid").remove())
  yield* Deferred.succeed(until, undefined)
  expect(failureOf(yield* Fiber.join(removing))).toMatchObject({ _tag: "CleanupError", ...id("app/kid"), causes: [{ message: "disk full" }] })
  expect(states(yield* host.snapshot)).toEqual({ app: "active" })
  // The same when the stop was its own.
  const second = yield* runtime.install(service("kid", A, [], [], Effect.die("disk full")))
  yield* second.requireActive()
  const released = yield* Deferred.make<void>()
  yield* holding(host, A, released)
  yield* settle
  const own = yield* fork(host.plugin("app/kid").remove())
  yield* fork(second.unmount({ context }))
  yield* Deferred.succeed(released, undefined)
  expect(failureOf(yield* Fiber.join(own))).toMatchObject({ _tag: "CleanupError", ...id("app/kid") })
}))

it.effect("BEH-BR-121: a removal takes up a parked stop, whose operation ends, and does not park again", () => Effect.gen(function* () {
  for (const by of ["sub-scope", "unmount"] as const) {
    const { records, wired } = audit()
    const { host, runtime } = yield* running([], { timeouts: { drain: "2 seconds" } }).pipe(wired)
    const { end, handle } = yield* mounted(runtime, service("kid", A, []))
    yield* handle.requireActive()
    yield* holding(host, A, yield* Deferred.make<void>())
    yield* settle
    yield* fork(host.plugin("app/kid").restart({ drain: "1 second", onDrainTimeout: "park" }))
    yield* pass("1 second")
    expect(yield* entry(host, "app/kid")).toMatchObject({ parked: true, reason: "restart" })
    const seen = yield* recorder(host), before = records.length
    const gone = yield* fork(by === "unmount" ? handle.unmount({ context }) : end)
    expect(yield* entry(host, "app/kid")).toMatchObject({ parked: false, reason: "remove", next: "gone" })
    yield* pass("2 seconds")
    expect(yield* Fiber.join(gone)).toEqual(Exit.void)
    yield* settle
    expect(seen.map(brief)).toEqual([`stop-resumed app/kid ${by} ends restart`, "lease-revoked app/kid 1", "plugin-removed app/kid"])
    const [first, ...rest] = records.slice(before), mount = the(records.find((r) => r.operation === "system-start" && r.target?.id === "app/kid" && r.before === undefined))
    expect(the(first).operation).toBe(by === "unmount" ? "unmount-requested" : "intent-ended")
    const cause = by === "unmount" ? the(first) : mount
    for (const r of by === "unmount" ? rest : [the(first), ...rest]) expect(r).toMatchObject({ causationId: cause.recordId, correlationId: cause.correlationId })
    expect(rest.map(told).slice(by === "unmount" ? 0 : -2)).toEqual([...by === "unmount" ? ["intent-ended app/kid >stopping"] : [], "lease-revoked app/kid >stopping", "system-stop app/kid"])
  }
}))

it.effect("BEH-BR-121, 125: once the parent stops its children are the parent's to remove; a scope only waits, and acts itself when that stop is taken back", () => Effect.gen(function* () {
  const { host, runtime } = yield* running()
  const { end, handle } = yield* mounted(runtime, service("kid", A, []))
  yield* handle.requireActive()
  const until = yield* Deferred.make<void>()
  yield* holding(host, A, until)
  yield* settle
  yield* fork(host.plugin("app").remove({ drain: "1 second", onDrainTimeout: "park" }))
  const closing = yield* fork(end)
  yield* pass("1 second")
  expect(yield* host.snapshot).toMatchObject({ plugins: [{ id: "app", parked: true, reason: "remove" }, { id: "app/kid", parked: true, reason: "dependency-loss", next: "gone" }] })
  expect(closing.pollUnsafe()).toBeUndefined()
  yield* host.plugin("app").abort()
  yield* settle
  expect(yield* host.snapshot).toMatchObject({ plugins: [{ id: "app", state: "active" }, { id: "app/kid", state: "stopping", reason: "remove", next: "gone" }] })
  yield* Deferred.succeed(until, undefined)
  expect(yield* Fiber.join(closing)).toEqual(Exit.void)
  expect(states(yield* host.snapshot)).toEqual({ app: "active" })
}))

it.effect("BEH-BR-079, 125: a removal that has begun stays its own when the parent stops, and the parent waits for it under its own limit", () => Effect.gen(function* () {
  const { host, runtime } = yield* running([], { timeouts: { drain: "5 seconds" } })
  const { end, handle } = yield* mounted(runtime, service("kid", A, []))
  yield* handle.requireActive()
  yield* holding(host, A, yield* Deferred.make<void>())
  yield* settle
  const closing = yield* fork(end), removing = yield* fork(host.plugin("app").remove({ drain: "1 second", onDrainTimeout: "park" }))
  yield* pass("1 second")
  expect(failureOf(yield* Fiber.join(removing))).toMatchObject({ _tag: "DrainTimeout", ...id("app/kid"), target: id("app") })
  // Only the parent has given up.
  expect(yield* host.snapshot).toMatchObject({ plugins: [{ id: "app", parked: true }, { id: "app/kid", parked: false, reason: "remove" }] })
  yield* pass("4 seconds")
  expect(yield* Fiber.join(closing)).toEqual(Exit.void)
  // It let the child go itself, so it can be taken back without it.
  yield* host.plugin("app").abort()
  expect(states(yield* host.snapshot)).toEqual({ app: "active" })
  yield* host.plugin("app").remove()
  expect((yield* host.snapshot).plugins).toEqual([])
}))

it.effect("BEH-BR-121, 125: a child whose removal waits for the stop of another call goes for good once its parent stops too", () => Effect.gen(function* () {
  const { host, runtime } = yield* running()
  const { end, handle } = yield* mounted(runtime, service("kid", A, []))
  yield* handle.requireActive()
  const until = yield* Deferred.make<void>()
  yield* holding(host, A, until)
  yield* settle
  yield* fork(host.plugin("app/kid").restart({ drain: "forever" }))
  yield* fork(end)
  expect(yield* entry(host, "app/kid")).toMatchObject({ reason: "restart", next: "starting" })
  const removing = yield* fork(host.plugin("app").remove())
  expect(yield* entry(host, "app/kid")).toMatchObject({ reason: "restart", next: "gone" })
  yield* Deferred.succeed(until, undefined)
  expect(yield* Fiber.join(removing)).toEqual(Exit.void)
  expect((yield* host.snapshot).plugins).toEqual([])
}))

// ---- unmount
it.effect("BEH-BR-126: unmount removes a child of this run, once, and says for whom", () => Effect.gen(function* () {
  const { records, wired } = audit()
  const { close, host, runtime } = yield* running([service("other", C, []), service("user", B, [A])]).pipe(wired)
  const kid = yield* runtime.install(service("kid", A, []))
  yield* host.awaitIdle()
  yield* settle
  const before = records.length
  yield* host.use(B, () => Effect.gen(function* () {
    // It keeps "user" open, which has to stop before the child.
    expect(yield* Effect.flip(kid.unmount({ context }))).toMatchObject({ _tag: "WouldDeadlock", ...id("app/kid") })
  }))
  expect(yield* kid.unmount({ context }).pipe(Effect.provideService(CurrentTransition, yield* Effect.succeedSome(id("app/kid"))), Effect.flip)).toMatchObject({ _tag: "WouldDeadlock" })
  expect(records.length).toBe(before)
  yield* kid.unmount({ context })
  yield* settle
  const [asked, ...stops] = records.slice(before)
  expect(asked).toMatchObject({ operation: "unmount-requested", phase: "system", target: id("app/kid"), actor: { id: "bridger:system" }, requestedBy: { actor: context.actor, reason: "not needed" }, correlationId: "req-9", causationId: the(records.find((r) => r.target?.id === "app/kid")).recordId })
  expect(stops.map((r) => [told(r), r.causationId, r.correlationId])).toEqual([["system-stop user >waiting", the(asked).recordId, "req-9"], ["system-stop app/kid", the(asked).recordId, "req-9"]])
  // The next of its name is not the one that this handle speaks for.
  yield* runtime.install(service("kid", A, []))
  const after = records.length
  expect(yield* Effect.flip(kid.unmount({ context }))).toMatchObject({ _tag: "UnknownPlugin", ...id("app/kid") })
  expect(records.length).toBe(after)
  expect(states(yield* host.awaitIdle())).toMatchObject({ "app/kid": "active" })
  yield* close
  expect(yield* Effect.flip(kid.unmount({ context }))).toMatchObject({ _tag: "HostClosed" })
}))

it.effect("BEH-BR-126: a second removal joins the first, and is on record once", () => Effect.gen(function* () {
  const { records, wired } = audit()
  const { host, runtime } = yield* running().pipe(wired)
  const { end, handle } = yield* mounted(runtime, service("kid", A, []))
  yield* handle.requireActive()
  const until = yield* Deferred.make<void>()
  yield* holding(host, A, until)
  yield* settle
  const all = [yield* fork(handle.unmount({ context: { actor: context.actor } })), yield* fork(handle.unmount({ context })), yield* fork(end)]
  yield* Deferred.succeed(until, undefined)
  for (const fiber of all) expect(yield* Fiber.join(fiber)).toEqual(Exit.void)
  yield* settle
  expect(records.filter((r) => r.operation === "unmount-requested")).toHaveLength(1)
  expect(records.filter((r) => r.operation === "system-stop")).toHaveLength(1)
}))

it.effect("BEH-BR-121, 047: a leak of a child fails its unmount, is acknowledged by the host, and its name is free again", () => {
  const { layer, lines } = logged()
  return Effect.gen(function* () {
    const { records, wired } = audit()
    const { host, runtime } = yield* running().pipe(wired)
    const leaky = service("kid", A, [], [], Effect.die("disk full"))
    const kid = yield* runtime.install(leaky)
    yield* kid.requireActive()
    const seen = yield* recorder(host)
    expect(yield* Effect.flip(kid.unmount({ context }))).toMatchObject({ _tag: "CleanupError", ...id("app/kid"), causes: [{ message: "disk full" }] })
    yield* settle
    expect(seen.map(brief)).toEqual(["active>stopping app/kid system", "stopping>failed app/kid system", "plugin-removed app/kid"])
    const [stop, leak] = records.slice(-2)
    expect([stop, leak].map((r) => told(the(r)))).toEqual(["system-stop app/kid >failed CleanupError", "leak-acknowledged app/kid CleanupError"])
    expect(leak).toMatchObject({ causationId: the(stop).recordId, before: { state: "failed" }, actor: { id: "bridger:system" } })
    expect(leak).not.toHaveProperty("after")
    expect(lines.some((l) => /^Warn.*app\/kid.*disk full/.test(l))).toBe(true)
    // One that had leaked before is met, not closed again.
    yield* (yield* runtime.install(leaky)).requireActive()
    expect(yield* Effect.flip(host.plugin("app/kid").remove())).toMatchObject({ _tag: "CleanupError" })
    expect(yield* entry(host, "app/kid")).toMatchObject({ state: "failed" })
    yield* host.plugin("app").remove()
    yield* settle
    expect((yield* host.snapshot).plugins).toEqual([])
    const asked = the(records.findLast((r) => r.operation === "remove" && r.phase === "requested"))
    expect(records.filter((r) => r.causationId === asked.recordId).map(told)).toEqual(["leak-acknowledged app/kid CleanupError", "system-stop app"])
  }).pipe(Effect.provide(layer))
})

// ---- the parent's stop
it.effect("BEH-BR-125: a child parked by its parent's stop can only go on: its removal, or the parent's", () => Effect.gen(function* () {
  const { host, runtime } = yield* running([], { timeouts: { drain: "1 second" } })
  yield* (yield* runtime.install(service("kid", A, []))).requireActive()
  const until = yield* Deferred.make<void>()
  yield* holding(host, A, until)
  yield* settle
  yield* fork(host.plugin("app").remove({ onDrainTimeout: "park" }))
  yield* pass("1 second")
  expect(yield* entry(host, "app/kid")).toMatchObject({ parked: true, next: "gone", reason: "dependency-loss" })
  for (const operation of ["restart", "disable", "enable", "retry", "abort", "retryCleanup", "reconfigure"] as const) expect(failureOf(yield* Effect.exit<void, unknown, never>(operation === "reconfigure" ? host.plugin("app/kid").reconfigure({ configFrom: "source" }) : host.plugin("app/kid")[operation]()))).toMatchObject({ _tag: "Conflict", ...id("app/kid"), pending: "remove" })
  const removing = yield* fork(host.plugin("app/kid").remove())
  expect(yield* entry(host, "app/kid")).toMatchObject({ parked: false, reason: "remove", next: "gone" })
  yield* Deferred.succeed(until, undefined)
  expect(yield* Fiber.join(removing)).toEqual(Exit.void)
  // An operator has removed it, which the abort of the other stop does not change.
  yield* host.plugin("app").abort()
  expect(states(yield* host.snapshot)).toEqual({ app: "active" })
}))

it.effect("BEH-BR-125: that a child can only go on is told before what is wrong with the call", () => Effect.gen(function* () {
  const { host, runtime } = yield* running([], { timeouts: { drain: "1 second" } })
  yield* (yield* runtime.install({ ...service("kid", A, []), config: Schema.String }, { config: "x" })).requireActive()
  const until = yield* Deferred.make<void>()
  yield* holding(host, A, until)
  yield* settle
  yield* fork(host.plugin("app").remove({ onDrainTimeout: "park" }))
  yield* pass("1 second")
  for (const call of [host.plugin("app/kid").replace({ ...service("app/kid", A, []), requires: [A] }, { configFrom: "source" }), host.plugin("app/kid").reconfigure({ config: 1 })]) expect(failureOf(yield* Effect.exit<void, unknown, never>(call))).toMatchObject({ _tag: "Conflict", ...id("app/kid"), pending: "remove" })
  yield* Deferred.succeed(until, undefined)
  yield* host.plugin("app").remove()
}))

class Extra extends Context.Service<Extra, string>()("test/Extra") {}
it.effect("BEH-BR-074, 125: an abort brings back every child with the parent, but one that was removed before", () => Effect.gen(function* () {
  const log: Array<string> = [], { host, runtime } = yield* running([], { timeouts: { drain: "1 second" } })
  yield* (yield* runtime.install(service("gone", Extra, []))).requireActive()
  yield* host.plugin("app/gone").remove()
  yield* (yield* runtime.install(service("kid", A, []))).requireActive()
  yield* runtime.install(service("waits", B, [C]))
  yield* (yield* runtime.install(service("slow", Extra, [], log, Effect.sleep("1 minute")))).requireActive()
  const until = yield* Deferred.make<void>(), before = (yield* host.snapshot).plugins
  yield* holding(host, A, until)
  yield* settle
  yield* fork(host.plugin("app").restart({ onDrainTimeout: "park" }))
  yield* pass("1 second")
  // One that cannot run yet is still there, and nothing can be asked of it but to go.
  expect(states(yield* host.snapshot)).toEqual({ app: "stopping", "app/kid": "stopping", "app/waits": "waiting", "app/slow": "stopping" })
  expect(yield* Effect.flip(host.plugin("app/waits").disable())).toMatchObject({ _tag: "Conflict", ...id("app/waits"), pending: "remove" })
  yield* host.plugin("app").abort()
  expect([(yield* host.snapshot).plugins, log]).toEqual([before, []])
  yield* runtime.install(service("more", C, []))
  expect(states(yield* host.awaitIdle())).toEqual({ app: "active", "app/kid": "active", "app/waits": "active", "app/slow": "active", "app/more": "active" })
  yield* Deferred.succeed(until, undefined)
}))

it.effect("BEH-BR-074, 125: a child that could start waits for its parent to come back, and one that ends meanwhile stays what it is", () => Effect.gen(function* () {
  const { host, runtime } = yield* running([service("c", C, [])], { timeouts: { drain: "1 second" } })
  yield* (yield* runtime.install(service("kid", A, []))).requireActive()
  yield* (yield* runtime.install(service("own", B, [], [], Effect.sleep("400 millis")))).requireActive()
  yield* runtime.install(service("waits", Extra, [C]), { disabled: true })
  yield* host.plugin("c").disable()
  yield* host.plugin("app/waits").enable({ onFailure: "report" })
  yield* holding(host, A, yield* Deferred.make<void>())
  yield* settle
  const restarting = yield* fork(host.plugin("app/own").restart({ onFailure: "report" })), stopping = yield* fork(host.plugin("app").restart({ onFailure: "report" }))
  yield* host.plugin("c").enable({ onFailure: "report" })
  yield* pass("500 millis")
  expect(yield* Fiber.join(restarting)).toEqual(Exit.void)
  expect(states(yield* host.snapshot)).toEqual({ app: "stopping", c: "active", "app/kid": "stopping", "app/own": "waiting", "app/waits": "waiting" })
  yield* pass("500 millis")
  expect(failureOf(yield* Fiber.join(stopping))).toMatchObject({ _tag: "DrainTimeout", stop: { state: "undone" } })
  expect(states(yield* host.awaitIdle())).toEqual({ app: "active", c: "active", "app/kid": "active", "app/own": "active", "app/waits": "active" })
}))

it.effect("BEH-BR-039, 125: a child that is being built when its parent stops is never up", () => Effect.gen(function* () {
  const { records, wired } = audit(), until = yield* Deferred.make<void>()
  const { host, runtime } = yield* running().pipe(wired)
  yield* runtime.install(slow("kid", until))
  yield* settle
  const seen = yield* recorder(host), removing = yield* fork(host.plugin("app").remove())
  yield* Deferred.succeed(until, undefined)
  expect(yield* Fiber.join(removing)).toEqual(Exit.void)
  yield* settle
  // It comes up and stops in one change, so nobody finds it active.
  expect(seen.map(brief)).toEqual(["active>stopping app operator", "build-finished app/kid success", "starting>active app/kid system", "active>stopping app/kid dependency-loss", "plugin-removed app/kid", "plugin-removed app"])
  expect(new Set(seen.slice(1, 4).map((e) => e.revision)).size).toBe(1)
  expect(records.filter((r) => r.target?.id === "app/kid").map(told)).toEqual(["system-start app/kid >starting", "system-start app/kid >stopping", "system-stop app/kid"])
}))

it.effect("BEH-BR-039, 073, 125: a child's build that an operation waits for is discarded for that one, though its parent stops too", () => Effect.gen(function* () {
  const until = yield* Deferred.make<void>()
  const { host, runtime } = yield* running()
  yield* runtime.install(slow("kid", until))
  yield* settle
  const disabling = yield* fork(host.plugin("app/kid").disable()), removing = yield* fork(host.plugin("app").remove()), seen = yield* recorder(host)
  yield* Deferred.succeed(until, undefined)
  expect(yield* Fiber.join(removing)).toEqual(Exit.void)
  // The stop of the parent could still be undone then, so the child was there to be disabled.
  expect(yield* Fiber.join(disabling)).toEqual(Exit.void)
  yield* settle
  expect(seen.map(brief)).toEqual(["build-finished app/kid success stale", "starting>stopping app/kid operator", "stopping>disabled app/kid system", "plugin-removed app/kid", "plugin-removed app"])
}))

it.effect("BEH-BR-125, 190: a child whose build failed before its parent began to stop is on record as failed, and then as gone", () => Effect.gen(function* () {
  const { records, wired } = audit(), until = yield* Deferred.make<void>()
  const { host, runtime } = yield* running().pipe(wired)
  // Not one that fails: Effect closes its layers as part of the build.
  yield* runtime.install({ ...broken("kid"), build: Layer.effectDiscard(Effect.gen(function* () {
    yield* Effect.addFinalizer(() => Deferred.await(until))
    yield* (yield* Plugin.Runtime).reportFailure(Cause.fail("broken"))
  })) })
  yield* settle
  const removing = yield* fork(host.plugin("app").remove())
  yield* Deferred.succeed(until, undefined)
  expect(yield* Fiber.join(removing)).toEqual(Exit.void)
  yield* settle
  expect(records.filter((r) => r.target?.id === "app/kid").map(told)).toEqual(["system-start app/kid >starting", "system-start app/kid >failed ActivationFailed", "system-stop app/kid"])
}))

it.effect("BEH-BR-074, 125: an abort of a provider brings a parent back with all its children", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, []), parent(mounting(service("kid", B, []), service("waits", C, [Context.Service<"x", string>("x")])), [], { requires: [A] })], { timeouts: { drain: "1 second" } })
  yield* holding(host, B, yield* Deferred.make<void>())
  yield* settle
  const before = (yield* host.snapshot).plugins
  yield* fork(host.plugin("a").remove({ onDrainTimeout: "park" }))
  yield* pass("1 second")
  expect(states(yield* host.snapshot)).toEqual({ a: "stopping", app: "stopping", "app/kid": "stopping", "app/waits": "waiting" })
  yield* host.plugin("a").abort()
  expect((yield* host.snapshot).plugins).toEqual(before)
}))

it.effect("BEH-BR-074, 125: an abort of a provider brings back a child whose parent is still being built", () => Effect.gen(function* () {
  const until = yield* Deferred.make<void>()
  const { host } = yield* closable({ timeouts: { drain: "1 second" } })
  yield* host.install(service("a", A, []))
  yield* host.install(parent((runtime) => Effect.andThen(mounting(service("kid", B, [A]))(runtime), Deferred.await(until)), [], { requires: [A] }), { onFailure: "report" })
  yield* settle
  const before = states(yield* host.snapshot)
  const removing = yield* fork(host.plugin("a").remove({ onDrainTimeout: "abort" }))
  yield* pass("1 second")
  const after = states(yield* host.snapshot)
  yield* Deferred.succeed(until, undefined)
  yield* settle
  expect([before, failureOf(yield* Fiber.join(removing))]).toMatchObject([{ a: "active", app: "starting", "app/kid": "active" }, { _tag: "DrainTimeout" }])
  expect([after, states(yield* host.snapshot)]).toEqual([before, { a: "active", app: "active", "app/kid": "active" }])
}))

it.effect("BEH-BR-080, 125: the parent's stop ends an operation parked on a child, under its own limits", () => Effect.gen(function* () {
  const log: Array<string> = [], { records, wired } = audit()
  const { host, runtime } = yield* running([], {}, log).pipe(wired)
  yield* (yield* runtime.install(service("kid", A, [], log))).requireActive()
  yield* holding(host, A, yield* Deferred.make<void>(), log)
  yield* settle
  yield* fork(host.plugin("app/kid").restart({ drain: "1 second", onDrainTimeout: "park" }))
  yield* pass("1 second")
  const seen = yield* recorder(host)
  const removing = yield* fork(host.plugin("app").remove({ drain: "1 second", onDrainTimeout: "revoke" }))
  expect(yield* entry(host, "app/kid")).toMatchObject({ reason: "restart", next: "gone", parked: true })
  yield* pass("1 second")
  expect(yield* Fiber.join(removing)).toEqual(Exit.void)
  expect(log).toEqual(["callback interrupted", "kid closed", "app closed"])
  yield* settle
  expect(seen.map(brief)).toEqual(["active>stopping app operator", "lease-revoked app/kid 1", "stop-resumed app/kid cascade ends restart", "plugin-removed app/kid", "plugin-removed app"])
  const asked = the(records.find((r) => r.operation === "remove"))
  expect(records.filter((r) => r.causationId === asked.recordId).map(told)).toEqual(["lease-revoked app/kid >stopping", "intent-ended app/kid >stopping", "system-stop app/kid", "system-stop app"])
}))

it.effect("BEH-BR-121, 125: children of a build that fails go before it closes, and those of one that nobody wants any more too", () => Effect.gen(function* () {
  for (const end of ["failure", "timeout", "stale"] as const) {
    const log: Array<string> = [], until = yield* Deferred.make<void, string>()
    const { host } = yield* closable({ timeouts: { build: "10 seconds", drain: "2 seconds" } })
    // Mounted in the scope of the run, not of the layer, so that only the host can remove it in time.
    let scope!: Scope.Scope
    const outer = Layer.effectDiscard(Effect.map(Effect.scope, (x) => { scope = x }))
    yield* host.install({ ...parent(() => Effect.void), build: Layer.effect(D, Effect.gen(function* () {
      const runtime = yield* Plugin.Runtime
      yield* Scope.provide(Effect.andThen(Effect.addFinalizer(() => Effect.sync(() => { log.push("app closed") })), runtime.install(service("kid", A, [], log))), scope)
      yield* Deferred.await(until)
      return "app"
    })).pipe(Layer.provide(outer)) }, { onFailure: "report" })
    yield* settle
    yield* holding(host, A, yield* Deferred.make<void>(), log)
    yield* settle
    const call = end === "stale" ? yield* fork(host.plugin("app").remove()) : undefined
    yield* end === "failure" ? Deferred.fail(until, "broken") : end === "stale" ? Deferred.succeed(until, undefined) : TestClock.adjust("10 seconds")
    yield* settle
    if (end === "stale") expect(yield* entry(host, "app/kid")).toMatchObject({ state: "stopping", next: "gone" })
    yield* pass("2 seconds")
    expect(log).toEqual(["callback interrupted", "kid closed", "app closed"])
    if (call) expect(yield* Fiber.join(call)).toEqual(Exit.void)
    expect(states(yield* host.snapshot)).toEqual(end === "stale" ? {} : { app: "failed" })
  }
}))

it.effect("BEH-BR-074, 125: a child whose cleanup is being tried again goes after that, and the parent waits for it", () => Effect.gen(function* () {
  let tries = 0
  const until = yield* Deferred.make<void>(), log: Array<string> = []
  const { host, runtime } = yield* running([], {}, log)
  yield* (yield* runtime.install(service("kid", A, [], log, Effect.suspend(() => ++tries === 1 ? Effect.die("busy") : Deferred.await(until))))).requireActive()
  yield* Effect.exit(host.plugin("app/kid").remove())
  const again = yield* fork(host.plugin("app/kid").retryCleanup()), removing = yield* fork(host.plugin("app").remove())
  expect(states(yield* host.snapshot)).toEqual({ app: "stopping", "app/kid": "failed" })
  yield* Deferred.succeed(until, undefined)
  expect(yield* Fiber.join(again)).toEqual(Exit.void)
  expect(yield* Fiber.join(removing)).toEqual(Exit.void)
  expect(log).toEqual(["kid closed", "app closed"])
  expect((yield* host.snapshot).plugins).toEqual([])
}))

it.effect("BEH-BR-074, 121: the scope of a child whose cleanup is being tried again waits for that", () => Effect.gen(function* () {
  let tries = 0
  const { host, runtime } = yield* running(), until = yield* Deferred.make<void>()
  const { end, handle } = yield* mounted(runtime, service("kid", A, [], [], Effect.suspend(() => ++tries === 1 ? Effect.die("busy") : Deferred.await(until))))
  yield* handle.requireActive()
  yield* Effect.exit(host.plugin("app/kid").remove())
  const again = yield* fork(host.plugin("app/kid").retryCleanup()), closing = yield* fork(end)
  expect(states(yield* host.snapshot)).toEqual({ app: "active", "app/kid": "failed" })
  expect(closing.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(until, undefined)
  expect(yield* Fiber.join(again)).toEqual(Exit.void)
  expect(yield* Fiber.join(closing)).toEqual(Exit.void)
  expect(states(yield* host.snapshot)).toEqual({ app: "active" })
}))

it.effect("BEH-BR-122, 125: children have children, and all of them go from the inside out", () => Effect.gen(function* () {
  const log: Array<string> = []
  const middle: Plugin.Any = { ...parent(mounting(service("leaf", A, [], log)), log), id: "mid", provides: [C], build: Layer.effect(C, Effect.gen(function* () {
    yield* Effect.addFinalizer(() => Effect.sync(() => { log.push("mid closed") }))
    yield* (yield* Plugin.Runtime).install(service("leaf", A, [], log))
    return "mid"
  })) }
  const { host } = yield* installed([parent(mounting(middle), log)])
  expect(states(yield* host.snapshot)).toEqual({ app: "active", "app/mid": "active", "app/mid/leaf": "active" })
  yield* host.plugin("app").remove()
  expect(log).toEqual(["leaf closed", "mid closed", "app closed"])
}))

it.effect("BEH-BR-088: whoever uses a child cannot wait for its parent to stop", () => Effect.gen(function* () {
  const { host } = yield* installed([parent(mounting(service("kid", A, [])))])
  yield* host.use(A, () => Effect.gen(function* () {
    expect(yield* heldIds).toContain("app/kid")
    expect(yield* Effect.flip(host.plugin("app").remove())).toMatchObject({ _tag: "WouldDeadlock", ...id("app") })
  }))
}))

it.effect("BEH-BR-105, 121: a closing host stops children first, keeps their leaks, and whoever waits for a child is told", () => Effect.gen(function* () {
  const log: Array<string> = []
  const { host, runtime } = yield* running([], { timeouts: { drain: "1 second", shutdown: "6 seconds" } }, log)
  yield* (yield* runtime.install(service("bad", B, [], log, Effect.die("stuck")))).requireActive()
  const { end, handle } = yield* mounted(runtime, service("kid", A, [], log))
  yield* handle.requireActive()
  yield* holding(host, A, yield* Deferred.make<void>(), log)
  yield* settle
  const unmounting = yield* fork(handle.unmount({ context })), closing = yield* fork(host.shutdown()), ending = yield* fork(end)
  // Under the limit of the whole close now, not under that of the removal.
  yield* pass("2 seconds")
  expect(log).toEqual([])
  yield* pass("1 second")
  expect(yield* Fiber.join(closing)).toMatchObject({ _tag: "Success", value: { stopped: [id("app/kid"), id("app")], failed: [{ ...id("app/bad"), cause: "cleanup" }, { ...id("app/kid"), cause: "drain" }].toSorted((a, b) => b.cause.localeCompare(a.cause)), forced: [id("app/kid")] } })
  expect(yield* Fiber.join(unmounting)).toEqual(Exit.void)
  expect(yield* Fiber.join(ending)).toEqual(Exit.void)
  expect(log).toEqual(["callback interrupted", "kid closed", "app closed"])
  expect(states(yield* host.snapshot)).toEqual({ "app/bad": "failed" })
}))

it.effect("BEH-BR-107, 121: a close takes over the removals that run, under its own limit and in its own order", () => Effect.gen(function* () {
  const log: Array<string> = [], over = yield* Deferred.make<void>()
  // In the scope of the run, not of the layer: only the host can remove "inner" in time.
  let scope!: Scope.Scope
  const { host, runtime } = yield* running([], { timeouts: { drain: "1 second", shutdown: "10 seconds" } }, log)
  // One is waited for by its scope while another call stops it, one by a build that has failed.
  const { end, handle } = yield* mounted(runtime, service("kid", A, [], log))
  yield* handle.requireActive()
  yield* host.install({ ...parent(() => Effect.void), id: "other", provides: [], build: Layer.effectDiscard(Effect.gen(function* () {
    const own = yield* Plugin.Runtime
    yield* Scope.provide(Effect.andThen(own.install(service("inner", B, [], log)), Effect.addFinalizer(() => Effect.sync(() => { log.push("other closed") }))), scope)
    yield* Deferred.await(over)
    yield* own.reportFailure(Cause.fail("broken"))
  })).pipe(Layer.provide(Layer.effectDiscard(Effect.map(Effect.scope, (x) => { scope = x })))) }, { onFailure: "report" })
  yield* settle
  yield* holding(host, A, yield* Deferred.make<void>())
  yield* holding(host, B, yield* Deferred.make<void>())
  yield* settle
  yield* fork(host.plugin("app/kid").restart({ drain: "forever" }))
  yield* fork(host.plugin("other/inner").restart({ drain: "forever" }))
  yield* fork(end)
  yield* Deferred.succeed(over, undefined)
  yield* settle
  const closing = yield* fork(host.shutdown())
  yield* pass("4 seconds")
  expect(log).toEqual([])
  yield* pass("1 second")
  expect(Exit.isSuccess(yield* Fiber.join(closing))).toBe(true)
  expect(log.filter((x) => x.startsWith("inner") || x.startsWith("other"))).toEqual(["inner closed", "other closed"])
  expect(log.filter((x) => x.startsWith("kid") || x.startsWith("app"))).toEqual(["kid closed", "app closed"])
}))

it.effect("BEH-BR-105, 126: while the host closes no removal of a child begins, and a leaked child holds nobody up", () => Effect.gen(function* () {
  const { records, wired } = audit(), go = yield* Deferred.make<void>()
  const { host } = yield* closable({ timeouts: { shutdown: "5 seconds" } }).pipe(wired)
  yield* host.install(parent(mounting(service("bad", B, [], [], Effect.die("stuck")))))
  yield* host.install({ ...parent(() => Effect.void), id: "other", provides: [], build: Layer.effectDiscard(Effect.gen(function* () {
    const own = yield* Plugin.Runtime
    const kid = yield* own.install(service("kid", A, []))
    yield* Deferred.await(go)
    yield* kid.unmount({ context })
  })) }, { onFailure: "report" })
  yield* settle
  yield* holding(host, A, yield* Deferred.make<void>())
  yield* settle
  const closing = yield* fork(host.shutdown())
  yield* Deferred.succeed(go, undefined)
  yield* pass("5 seconds")
  expect(yield* Fiber.join(closing)).toMatchObject({ _tag: "Success", value: { failed: [{ ...id("app/bad"), cause: "cleanup" }] } })
  expect(states(yield* host.snapshot)).toEqual({ "app/bad": "failed" })
  expect(records.some((r) => r.operation === "unmount-requested")).toBe(false)
}))

it.effect("BEH-BR-105: a host has not closed while a cleanup is being tried again", () => Effect.gen(function* () {
  let tries = 0
  const until = yield* Deferred.make<void>()
  const { host } = yield* installed([service("bad", A, [], [], Effect.suspend(() => ++tries === 1 ? Effect.die("busy") : Deferred.await(until))), service("good", B, [])])
  yield* Effect.exit(host.plugin("bad").remove())
  const seen = yield* recorder(host)
  yield* fork(host.plugin("bad").retryCleanup())
  const closing = yield* fork(host.shutdown())
  expect(seen.map(brief)).toContain("plugin-removed good")
  expect(seen.some((e) => e.type === "closed")).toBe(false)
  yield* Deferred.succeed(until, undefined)
  expect(yield* Fiber.join(closing)).toMatchObject({ _tag: "Success", value: { failed: [] } })
  yield* settle
  expect(the(seen.at(-1)).type).toBe("closed")
}))

// ---- places among the builds
it.effect("BEH-BR-124: a build that has failed gives its place back before its children are gone, as one may need it", () => Effect.gen(function* () {
  let until = yield* Deferred.make<void>()
  const { host } = yield* closable({ limits: { concurrency: 1 } })
  const kid = { ...parent(() => Effect.void), id: "kid", provides: [], build: Layer.effectDiscard(Effect.gen(function* () {
    yield* (yield* (yield* Plugin.Runtime).install(service("grand", B, [C]))).requireActive()
  })) }
  // The child goes while the layer that failed closes, or before the host closes what a build that had reported a failure left.
  for (const fails of [true, false]) {
    yield* host.install({ ...parent(() => Effect.void), build: Layer.effect(D, Effect.gen(function* () {
      const runtime = yield* Plugin.Runtime
      yield* Effect.exit((yield* runtime.install(kid)).requireActive({ timeout: "1 second" }))
      if (fails) return yield* Effect.fail("broken")
      yield* runtime.reportFailure(Cause.fail("broken"))
      return "app"
    })) }, { onFailure: "report" })
    yield* settle
    yield* host.install({ ...slow("late", until), provides: [C], build: Layer.effect(C, Effect.as(Deferred.await(until), "late")) }, { onFailure: "report" })
    yield* pass("1 second")
    yield* Deferred.succeed(until, undefined)
    yield* settle
    expect(states(yield* host.snapshot)).toEqual({ app: "failed", late: "active" })
    yield* host.plugin("app").remove()
    yield* host.plugin("late").remove()
    until = yield* Deferred.make<void>()
  }
}))
it.effect("BEH-BR-124: a build that waits for a child gives its place to others, and takes one again before it goes on", () => Effect.gen(function* () {
  const log: Array<string> = [], first = yield* Deferred.make<void>(), second = yield* Deferred.make<void>()
  const { host } = yield* closable({ limits: { concurrency: 1 } })
  yield* host.install(parent((runtime) => Effect.gen(function* () {
    const kid = yield* runtime.install(slow("kid", first))
    log.push("waits")
    yield* kid.requireActive()
    log.push("goes on")
  })), { onFailure: "report" })
  yield* settle
  yield* host.install(slow("other", second), { onFailure: "report" })
  yield* host.install(slow("last", yield* Deferred.make<void>()), { onFailure: "report" })
  yield* settle
  expect(states(yield* host.snapshot)).toEqual({ app: "starting", "app/kid": "starting", other: "starting", last: "starting" })
  yield* Deferred.succeed(first, undefined)
  yield* settle
  // "other" was in line before the parent came back.
  expect(yield* entry(host, "app/kid")).toMatchObject({ state: "active" })
  expect(log).toEqual(["waits"])
  yield* Deferred.succeed(second, undefined)
  yield* settle
  // The parent holds things already, so it comes before a build that has not begun.
  expect(log).toEqual(["waits", "goes on"])
  expect(states(yield* host.snapshot)).toEqual({ app: "active", "app/kid": "active", other: "active", last: "starting" })
}))

it.effect("BEH-BR-124: a build that still waits for one child does not take its place back for another", () => Effect.gen(function* () {
  const log: Array<string> = [], until = yield* Deferred.make<void>()
  // One place is taken all the time, by what the second child waits for.
  const { host } = yield* closable({ limits: { concurrency: 2 } })
  yield* host.install(rising("late", C, Deferred.await(until)), { onFailure: "report" })
  yield* host.install(parent((runtime) => Effect.gen(function* () {
    const kids = [yield* runtime.install(service("one", A, [])), yield* runtime.install(service("two", B, [C]))]
    yield* Effect.forEach(kids, (kid) => Effect.andThen(kid.requireActive(), Effect.sync(() => { log.push(kid.id) })), { concurrency: "unbounded" })
  })), { onFailure: "report" })
  yield* settle
  expect(log).toEqual(["app/one"])
  yield* Deferred.succeed(until, undefined)
  yield* settle
  expect(states(yield* host.snapshot)).toEqual({ app: "active", "app/one": "active", "app/two": "active", late: "active" })
  expect(log).toEqual(["app/one", "app/two"])
}))

it.effect("BEH-BR-124: a build that is over while it waits for its place takes none", () => Effect.gen(function* () {
  const kid = yield* Deferred.make<void>(), other = yield* Deferred.make<void>()
  const { host } = yield* closable({ timeouts: { build: "10 seconds" }, limits: { concurrency: 1 } })
  yield* host.install(parent((runtime) => Effect.flatMap(runtime.install(slow("kid", kid)), (one) => one.requireActive())), { onFailure: "report" })
  yield* settle
  yield* pass("5 seconds")
  yield* host.install(slow("other", other), { onFailure: "report" })
  yield* Deferred.succeed(kid, undefined)
  yield* settle
  yield* pass("5 seconds")
  expect(yield* entry(host, "app")).toMatchObject({ state: "failed", failure: { code: "BuildTimeout" } })
  yield* Deferred.succeed(other, undefined)
  yield* host.install(service("last", A, []))
  yield* settle
  expect(states(yield* host.snapshot)).toEqual({ app: "failed", other: "active", last: "active" })
}))

it.effect("BEH-BR-124: builds take their places back in the order in which they came back", () => Effect.gen(function* () {
  const log: Array<string> = [], until = yield* Deferred.make<void>()
  // One place is taken all the time, by what the children wait for.
  const { host } = yield* closable({ limits: { concurrency: 2 } })
  yield* host.install(rising("late", C, Effect.never), { onFailure: "report" })
  for (const [id, key, timeout] of [["one", A, 1000], ["two", B, 2000]] as const) yield* host.install({ ...parent(() => Effect.void), id, provides: [], build: Layer.effectDiscard(Effect.gen(function* () {
    yield* Effect.exit((yield* (yield* Plugin.Runtime).install(service<A | B>("kid", key, [C]))).requireActive({ timeout }))
    log.push(id)
  })) }, { onFailure: "report" })
  yield* settle
  yield* host.install(slow("other", until), { onFailure: "report" })
  yield* pass("2 seconds")
  yield* host.install(service("last", D, []), { onFailure: "report" })
  expect(log).toEqual([])
  yield* Deferred.succeed(until, undefined)
  yield* settle
  expect(log).toEqual(["one", "two"])
  expect(yield* entry(host, "last")).toMatchObject({ state: "active" })
}))

it.effect("BEH-BR-124: a build that comes back twice takes one place, and goes on in both", () => Effect.gen(function* () {
  const log: Array<string> = [], kid = yield* Deferred.make<void>(), then = yield* Deferred.make<void>(), first = yield* Deferred.make<void>(), second = yield* Deferred.make<void>(), never = yield* Deferred.make<void>()
  const { host } = yield* closable({ limits: { concurrency: 2 } })
  yield* host.install(parent((runtime) => Effect.gen(function* () {
    const one = yield* runtime.install(slow("kid", kid)), back = (name: string) => Effect.andThen(one.requireActive(), Effect.sync(() => { log.push(name) }))
    yield* Effect.all([back("a"), Effect.andThen(Deferred.await(then), back("b"))], { concurrency: "unbounded" })
    yield* Deferred.await(never)
  })), { onFailure: "report" })
  yield* settle
  yield* host.install(slow("first", first), { onFailure: "report" })
  yield* host.install(slow("second", second), { onFailure: "report" })
  yield* host.install(slow("third", never), { onFailure: "report" })
  yield* Deferred.succeed(kid, undefined)
  yield* settle
  yield* Deferred.succeed(then, undefined)
  yield* settle
  expect(log).toEqual([])
  const seen = yield* recorder(host), begun = () => seen.filter((e) => e.type === "build-started").map(brief)
  yield* Deferred.succeed(first, undefined)
  yield* settle
  expect([log, begun()]).toEqual([["a", "b"], []])
  yield* Deferred.succeed(second, undefined)
  yield* settle
  expect(begun()).toEqual(["build-started third"])
}))

it.effect("BEH-BR-124: waits that end while every place is taken bring one place back", () => Effect.gen(function* () {
  const kid = yield* Deferred.make<void>(), others = yield* Deferred.make<void>(), over = yield* Deferred.make<void>(), never = yield* Deferred.make<void>()
  const { host } = yield* closable({ timeouts: { build: "10 seconds" }, limits: { concurrency: 2 } })
  yield* host.install(parent((runtime) => Effect.gen(function* () {
    const one = yield* runtime.install(slow("kid", kid))
    yield* Effect.all([one.requireActive(), one.requireActive()], { concurrency: "unbounded" })
    yield* Deferred.await(over)
  })), { onFailure: "report" })
  yield* settle
  yield* host.install(slow("one", others), { onFailure: "report" })
  yield* host.install(slow("two", others), { onFailure: "report" })
  yield* Deferred.succeed(kid, undefined)
  yield* settle
  const seen = yield* recorder(host), begun = () => seen.filter((e) => e.type === "build-started").map(brief)
  for (const name of ["three", "four", "five"]) yield* host.install(slow(name, never), { onFailure: "report" })
  yield* Deferred.succeed(others, undefined)
  yield* settle
  // "app" has one of the two places again.
  expect(begun()).toEqual(["build-started three"])
  yield* Deferred.succeed(over, undefined)
  yield* settle
  expect(begun()).toEqual(["build-started three", "build-started four"])
}))

it.effect("BEH-BR-124: giving up the wait keeps the count of places right, and buildTimeout goes on meanwhile", () => Effect.gen(function* () {
  const never = yield* Deferred.make<void>()
  const { host } = yield* closable({ timeouts: { build: "10 seconds" }, limits: { concurrency: 2 } })
  const seen = yield* recorder(host)
  yield* host.install(parent((runtime) => Effect.gen(function* () {
    // It has the place of its parent.
    const kid = yield* runtime.install(slow("kid", never))
    // Two waits at once give up one place.
    yield* Effect.all([Effect.exit(kid.requireActive({ timeout: "1 second" })), Effect.exit(kid.requireActive({ timeout: "2 seconds" }))], { concurrency: "unbounded" })
    yield* Effect.timeoutOption(kid.requireActive(), "1 second")
    yield* kid.requireActive()
  })), { onFailure: "report" })
  yield* settle
  yield* host.install(slow("one", never), { onFailure: "report" })
  yield* host.install(slow("two", never), { onFailure: "report" })
  const begun = () => seen.filter((e) => e.type === "build-started").map(brief)
  yield* settle
  expect(begun()).toEqual(["build-started app", "build-started app/kid", "build-started one"])
  yield* pass("9 seconds")
  expect(yield* entry(host, "app")).toMatchObject({ state: "starting" })
  yield* pass("1 second")
  expect(yield* entry(host, "app")).toMatchObject({ state: "failed", failure: { code: "BuildTimeout" } })
  expect(yield* entry(host, "app/kid")).toBeUndefined()
  yield* pass("10 seconds")
  yield* pass("10 seconds")
  expect(states(yield* host.awaitIdle())).toEqual({ app: "failed", one: "failed", two: "failed" })
  yield* host.install(service("three", B, []))
  expect(states(yield* host.awaitIdle())).toMatchObject({ three: "active" })
}))

// ---- records
it.effect("BEH-BR-126, 190: what goes with a child that is unmounted during its build names the unmount too", () => Effect.gen(function* () {
  const { records, wired } = audit(), over = yield* Deferred.make<void>()
  const { runtime } = yield* running().pipe(wired)
  let scope!: Scope.Scope
  const mid = yield* runtime.install({ ...parent(() => Effect.void), id: "mid", provides: [], build: Layer.effectDiscard(Effect.gen(function* () {
    yield* Scope.provide((yield* Plugin.Runtime).install(service("leaf", A, [])), scope)
    yield* Deferred.await(over)
  })).pipe(Layer.provide(Layer.effectDiscard(Effect.map(Effect.scope, (x) => { scope = x })))) })
  yield* settle
  const asked = yield* fork(mid.unmount({ context }))
  yield* Deferred.succeed(over, undefined)
  expect(yield* Fiber.join(asked)).toEqual(Exit.void)
  yield* settle
  const request = the(records.find((r) => r.operation === "unmount-requested"))
  expect(records.filter((r) => r.operation === "system-stop").map((r) => [told(r), r.causationId])).toEqual([["system-stop app/mid/leaf", request.recordId], ["system-stop app/mid", request.recordId]])
}))

it.effect("BEH-BR-126, 190: a mount is not asked about, and each record names what it follows from", () => Effect.gen(function* () {
  const { records, wired } = audit(), { asked, guarded } = gate()
  const { host } = yield* installed([], { attribution: { require: true } }).pipe(wired, guarded)
  const by = { context: { ...context, correlationId: "up" } }
  yield* host.install(parent(mounting(service("kid", A, []), service("late", B, [D]), broken("bad"))), by)
  yield* host.awaitIdle()
  yield* settle
  expect(asked.map((r) => r.operation)).toEqual(["install"])
  const of = (r: AuditRecord) => told(the(records.find((x) => x.recordId === r.causationId)))
  expect(Object.fromEntries(records.filter((r) => r.phase === "system").map((r) => [`${told(r)}${r.before ? ` from ${r.before.state}` : ""}`, of(r)]))).toEqual({
    "system-start app/kid >starting": "install app requested", "system-start app/late >waiting": "install app requested", "system-start app/bad >starting": "install app requested",
    "system-start app/kid >active from starting": "system-start app/kid >starting", "system-start app/bad >failed ActivationFailed from starting": "system-start app/bad >starting",
    "system-start app >active from starting": "install app requested", "system-start app/late >active from starting": "install app requested"
  })
  for (const r of records) expect(r.correlationId).toBe("up")
  const before = records.length
  yield* host.plugin("app").remove({ context: { ...context, correlationId: "down" } })
  yield* settle
  const [requested, ...rest] = records.slice(before)
  // The one that had failed held nothing, and is gone from the trail as well.
  expect(rest.filter((r) => r.phase === "system").map(told).toSorted()).toEqual(["system-stop app", "system-stop app/bad", "system-stop app/kid", "system-stop app/late"])
  for (const r of rest.filter((r) => r.phase === "system")) expect(r).toMatchObject({ causationId: the(requested).recordId, correlationId: "down" })
}))

// ---- groups
it.effect("BEH-BR-127, 128: a group is one name for its members, and is up when they all are", () => Effect.gen(function* () {
  const until = yield* Deferred.make<void>()
  const { host } = yield* closable()
  const handle: PluginHandle = yield* host.install(Plugin.group({ id: "suite" }, [{ plugin: service("one", A, []) }, { plugin: Plugin.group({ id: "inner" }, [{ plugin: slow("two", until) }]) }]), { onFailure: "report" })
  const up = yield* fork(handle.requireActive())
  expect(states(yield* host.snapshot)).toEqual({ suite: "active", "suite/one": "active", "suite/inner": "active", "suite/inner/two": "starting" })
  expect(up.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(until, undefined)
  expect(yield* Fiber.join(up)).toEqual(Exit.void)
  yield* host.plugin("suite").disable()
  expect(states(yield* host.snapshot)).toEqual({ suite: "disabled" })
  yield* host.plugin("suite").enable()
  yield* handle.requireActive()
  expect((yield* host.plugin("suite").inspect).children).toEqual([id("suite/one"), id("suite/inner")])
  yield* handle.remove()
  expect((yield* host.snapshot).plugins).toEqual([])
}))

it.effect("BEH-BR-127: each member is mounted with what the group says of it, and otherwise configured by the source under its own name", () => Effect.gen(function* () {
  const log: Array<string> = []
  const tuned = (name: string) => Plugin.fromLayer({
    id: name, requires: [], provides: [], config: Schema.Struct({ port: Schema.Number })
  }, () => Layer.effectDiscard(Effect.map(Plugin.Config<{ readonly port: number }>(), ({ config: value }) => { log.push(`${name} ${value.port}`) })))
  const { host } = yield* closable({ config: ({ id }) => Effect.succeed(id === "suite/inner/two" ? { port: 2 } : { port: 0 }) })
  const suite = Plugin.group({ id: "suite" }, [{ plugin: tuned("one"), config: { port: 1 } }, { plugin: Plugin.group({ id: "inner" }, [{ plugin: tuned("two") }]), allowChildren: true }, { plugin: tuned("off"), disabled: true }])
  const handle = yield* host.install(suite)
  // Who has been turned off is not waited for.
  yield* handle.requireActive()
  expect(states(yield* host.snapshot)).toEqual({ suite: "active", "suite/one": "active", "suite/inner": "active", "suite/inner/two": "active", "suite/off": "disabled" })
  expect(log.splice(0).toSorted()).toEqual(["one 1", "two 2"])
  yield* handle.restart()
  yield* handle.requireActive()
  expect(log.toSorted()).toEqual(["one 1", "two 2"])
}))

it.effect("BEH-BR-127: a member whose configuration does not fit is not mounted, so the group fails and names it", () => Effect.gen(function* () {
  const tuned: Plugin.Any = Plugin.fromLayer({ id: "tuned", requires: [], provides: [], config: Schema.Struct({ port: Schema.Number }) }, () => Layer.empty), { host } = yield* closable()
  const handle = yield* host.install(Plugin.group({ id: "suite" }, [{ plugin: tuned, config: { port: "x" } }]), { onFailure: "report" })
  expect(yield* Effect.flip(handle.requireActive())).toMatchObject({ _tag: "NotActive", plugins: [{ ...id("suite"), state: "failed" }], message: "plugin suite failed: the configuration of plugin suite/tuned is refused: port: Expected number" })
  expect((yield* host.snapshot).plugins).toHaveLength(1)
}))

it.effect("BEH-BR-127: each member that does not run is named, once none of them changes any more", () => Effect.gen(function* () {
  const { host } = yield* closable(), until = yield* Deferred.make<void>()
  const handle = yield* host.install(Plugin.group({ id: "suite" }, [{ plugin: slow("slow", until) }, { plugin: Plugin.group({ id: "inner" }, [{ plugin: broken("bad", "no disk") }]) }, { plugin: service("needs", A, [B]) }]), { onFailure: "report" })
  const waiting = yield* Effect.forkChild(Effect.flip(handle.requireActive()))
  yield* settle
  expect(waiting.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(until, undefined)
  expect((yield* Fiber.join(waiting)).message).toBe("plugin suite/inner/bad failed: no disk; plugin suite/needs waits for test/B, which nobody provides")
}))

it.effect("BEH-BR-128: a member that is refused fails the group, and leaves no other behind", () => Effect.gen(function* () {
  const { host } = yield* closable()
  const handle = yield* host.install(Plugin.group({ id: "suite" }, [{ plugin: service("one", A, []) }, { plugin: service("one", B, []) }]), { onFailure: "report" })
  expect(yield* Effect.flip(handle.requireActive())).toMatchObject({ _tag: "NotActive", plugins: [{ ...id("suite"), state: "failed" }] })
  expect(states(yield* host.awaitIdle())).toEqual({ suite: "failed" })
}))

it.effect.each(["remove", "disable", "restart"] as const)("BEH-BR-125: to code of a run that has ended by %s, a mount says that the activation is over", (operation) => Effect.gen(function* () {
  const { host, runtime } = yield* running()
  yield* host.plugin("app")[operation]()
  yield* settle
  expect(yield* Effect.flip(Effect.scoped(runtime.install(service("kid", B, []))))).toMatchObject({ _tag: "Conflict", ...id("app"), pending: "activation-over" })
}))
