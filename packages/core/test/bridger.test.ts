// Behaviour 02, the part that needs no plugin: options, base services and the host's identity.
import { expect, it } from "@effect/vitest"
import { Cause, Context, Duration, Effect, Exit, Fiber, Layer, Schema, Scope } from "effect"
import { Bridger, HostControlsData, IdGenerator, OperationGate, Plugin } from "../src/index.js"
import { containing, based, failureOf, untyped } from "./support.js"

class Db extends Context.Service<Db, string>()("test/Db") {}

const counter = () => { let n = 0; return Layer.succeed(IdGenerator, { next: Effect.sync(() => `test-${++n}`) }) }
const snapshotOf = (options?: Bridger.BridgerOptions) => Effect.scoped(Effect.flatMap(Bridger.make(options), (host) => host.snapshot))

it.effect("BEH-BR-009: make and layer give the same host, under its exact key", () => Effect.gen(function* () {
  expect(Bridger.Host.key).toBe("@bridger/core/Host")
  const made = yield* snapshotOf({ base: based(Db, "x") }).pipe(Effect.provide(counter()))
  const layered = yield* Effect.flatMap(Bridger.Host, (host) => host.snapshot).pipe(
    Effect.provide(Bridger.layer({ base: based(Db, "x") }).pipe(Layer.provide(counter()))))
  expect(made).toEqual({ hostId: "test-1", revision: 0, plugins: [], availableServiceIds: ["@bridger/core/Events", "@bridger/core/Host", "test/Db"], realms: [{ id: "default", state: "open", isolatedServiceIds: [], availableServiceIds: ["@bridger/core/Events", "@bridger/core/Host", "test/Db"] }], audit: { state: "unwired" } })
  expect(layered).toEqual(made)
}))

it.effect("BEH-BR-016: without a generator each host has its own id, kept for its lifetime", () => Effect.scoped(Effect.gen(function* () {
  const one = yield* Bridger.make(), two = yield* Bridger.make()
  const id = (yield* one.snapshot).hostId
  expect(id).toMatch(/^[0-9a-f-]{36}$/)
  expect((yield* one.snapshot).hostId).toBe(id)
  expect((yield* two.snapshot).hostId).not.toBe(id)
})))

it.effect("BEH-BR-012: a Layer base lives exactly as long as the host", () => Effect.gen(function* () {
  const log: Array<string> = []
  const base = Bridger.base({ provides: [Db], build: Layer.effect(Db, Effect.acquireRelease(Effect.sync(() => { log.push("built"); return "x" }), () => Effect.sync(() => { log.push("released") }))) })
  yield* Effect.scoped(Effect.gen(function* () {
    const host = yield* Bridger.make({ base })
    expect((yield* host.snapshot).availableServiceIds).toContain("test/Db")
    expect(log).toEqual(["built"])
  }))
  expect(log).toEqual(["built", "released"])
}))

it.effect("BEH-BR-009: a base that fails to build fails both constructors with its own error", () => Effect.gen(function* () {
  const base = Bridger.base({ provides: [Db], build: Layer.effect(Db, Effect.fail("no database" as const)) })
  expect(yield* Effect.flip(Effect.scoped(Bridger.make({ base })))).toBe("no database")
  expect(yield* Effect.flip(Effect.scoped(Layer.build(Bridger.layer({ base }))))).toBe("no database")
}))

it.effect("BEH-BR-212: controls report the setup, defaults applied, and encode to plain JSON", () => Effect.scoped(Effect.gen(function* () {
  const plain = yield* Bridger.make()
  const { hostId } = yield* plain.snapshot
  expect(yield* plain.audit.controls).toMatchObject({ hostId, idGenerator: "default", timeouts: { build: Duration.seconds(60) } })
  const set = yield* Bridger.make({ attribution: { requireReason: ["remove"] }, timeouts: { build: "2 minutes", close: "forever", audit: "5 seconds" }, limits: { concurrency: "unbounded" } }).pipe(Effect.provide(counter()))
  expect(yield* Schema.encodeEffect(HostControlsData)(yield* set.audit.controls)).toEqual({ hostId: "test-1", requireDigest: false, shared: "anything", wired: { audit: false, gate: false, fingerprinter: false, accessPolicy: false, refusalList: false, capabilityPolicy: false, callLog: false }, mandatory: [], callLog: { failed: 0, dropped: 0, refused: 0, onFailure: "drop", queue: 0 }, attribution: { require: false, requireReason: ["remove"] }, idGenerator: "provided", timeouts: { audit: 5_000, gate: 60_000, handoff: 5_000, fingerprint: 5_000, build: 120_000, close: "forever", drain: 30_000, shutdown: 60_000, capability: 5_000, callLog: 1_000 }, limits: { concurrency: "unbounded", staleFailureLimit: 3, emitDepthCap: 16, eventBuffer: 1024, listenerConcurrency: 64, stallWarning: 30_000 } })
})))

it.effect("BEH-BR-011, 038: the base says which services it gives, and under which key objects", () => Effect.gen(function* () {
  class Copy extends Context.Service<Copy, string>()("test/Db") {}
  class Cache extends Context.Service<Cache, string>()("test/Cache") {}
  const build = Layer.merge(Layer.succeed(Db, "x"), Layer.succeed(Cache, "y")), host = yield* Bridger.make({ base: Bridger.base({ provides: [Db], build }) })
  const needs = (id: string, ...requires: Plugin.Keys): Plugin.Any => Plugin.fromLayer({ id, requires, provides: [] }, () => Layer.effectDiscard(Effect.void))
  for (const plugin of [needs("fits", Db), needs("other", Copy), needs("unlisted", Cache)]) yield* host.install(plugin, { onFailure: "report" })
  expect((yield* host.awaitIdle()).plugins).toMatchObject([{ state: "active" }, { state: "failed", failure: { code: "KeyMismatch" } }, { state: "waiting", missingServiceIds: ["test/Cache"] }])
  // As an untyped caller would hand it over.
  const given = (provides: ReadonlyArray<unknown>) => Effect.map(Effect.exit(Bridger.make({ base: untyped<Bridger.Base>({ provides, build: Layer.succeed(Db, "x") }) })), failureOf)
  expect(yield* given([Db, Cache])).toMatchObject({ message: "BridgerOptions.base did not build test/Cache" })
  expect(yield* given([Db, Copy])).toMatchObject({ message: "BridgerOptions.base: provides lists test/Db twice" })
}))

it.effect("BEH-BR-212: closed waits for the plugins and the base, and controls stay readable after it", () => Effect.gen(function* () {
  const log: Array<string> = []
  const logged = (name: string) => Effect.addFinalizer(() => Effect.sync(() => { log.push(name) }))
  const scope = yield* Scope.make()
  const host = yield* Scope.provide(Bridger.make({ base: Bridger.base({ provides: [Db], build: Layer.effect(Db, Effect.as(logged("base released"), "x")) }) }), scope)
  yield* host.install(Plugin.fromLayer({ id: "p", requires: [Db], provides: [] }, () => Layer.effectDiscard(logged("plugin closed"))))
  yield* host.awaitIdle()
  const { closed } = yield* host.audit.controls
  const waiting = yield* Effect.forkChild(Effect.tap(closed, () => Effect.sync(() => { log.push("closed") })))
  for (let i = 0; i < 20; i++) yield* Effect.yieldNow
  expect(log).toEqual([])
  yield* Scope.close(scope, Exit.void)
  const tail = { state: "unwired" }
  expect(yield* Fiber.join(waiting)).toEqual(tail)
  expect(log).toEqual(["plugin closed", "base released", "closed"])
  expect(yield* (yield* host.audit.controls).closed).toEqual(tail)
}))

it.effect.each<Bridger.BridgerOptions>([
  {}, { limits: { concurrency: 1 } }, { limits: { concurrency: "unbounded" } }, { timeouts: { build: "1 second" } },
  { limits: { eventBuffer: 1 } }, { limits: { stallWarning: "never" } }, { limits: { stallWarning: 5 } }, { timeouts: { close: "forever" } }, { timeouts: { close: 5 } }, { timeouts: { gate: "forever" } }, { timeouts: { gate: 5 } }
])("BEH-BR-011 accepts %o", (options) => Effect.map(Effect.exit(snapshotOf(options)), (exit) => { expect(Exit.isSuccess(exit)).toBe(true) }))

const LIMITS = { concurrency: true, eventBuffer: true, stallWarning: true }
it.effect.each<readonly [string, unknown]>([
  ["concurrency", 0], ["concurrency", 1.5], ["concurrency", NaN], ["concurrency", "all"],
  ["build", 0], ["build", NaN], ["build", "forever"], ["build", Infinity],
  ["eventBuffer", 0], ["eventBuffer", 1.5],
  ["stallWarning", -1], ["stallWarning", "Infinity"], ["stallWarning", "forever"],
  ["close", 0], ["close", Infinity], ["gate", 0], ["gate", "never"], ["fingerprint", 0], ["fingerprint", "forever"]
])("BEH-BR-011 dies on %s: %s, naming the option, before the base is built", ([name, value]) => Effect.gen(function* () {
  let built = false
  const base = Bridger.base({ provides: [Db], build: Layer.effect(Db, Effect.sync(() => { built = true; return "x" })) })
  const exit = yield* Effect.exit(snapshotOf({ base, [name in LIMITS ? "limits" : "timeouts"]: { [name]: value } }))
  expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toMatchObject({ message: containing(`${name} must be`) })
  expect(built).toBe(false)
}))

it.effect("BEH-BR-011: a host does not come up without a port that it requires", () => Effect.gen(function* () {
  const gate = Layer.succeed(OperationGate, { authorize: () => Effect.void }), requires = [OperationGate] as const
  const wired = Effect.flatMap(Bridger.Host, (host) => Effect.map(host.audit.controls, ({ wired }) => wired.gate))
  expect(yield* wired.pipe(Effect.provide(Bridger.layer({ requires }).pipe(Layer.provide(gate))))).toBe(true)
  // Side by side the gate does not reach the host. The compiler says so, unless somebody goes around it.
  const beside = Layer.mergeAll(Bridger.layer(), gate)
  expect(yield* wired.pipe(Effect.provide(beside))).toBe(false)
  const refused = (options: object) => Effect.map(Effect.exit(Effect.scoped(Bridger.make(options))), (exit) => String(failureOf(exit)))
  expect(yield* refused({ requires })).toBe("Error: BridgerOptions.requires names @bridger/core/OperationGate, which nobody provides to the host")
  expect(yield* refused({ requires: [Db] })).toContain("which is no port of the host")
}))
