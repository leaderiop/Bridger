// Behaviours 03 to 05: installing plugins and activating them, seen only through the host's own members.
import { expect, it } from "@effect/vitest"
import { ConfigProvider, Context, Deferred, Effect, Exit, Fiber, Layer, Redacted, Schema, Scope, Stream } from "effect"
import { TestClock } from "effect/testing"
import { Bridger, CurrentTransition, IdGenerator, Plugin, type HostSnapshot } from "../src/index.js"

class A extends Context.Service<A, string>()("test/A") {}
class B extends Context.Service<B, string>()("test/B") {}
class C extends Context.Service<C, string>()("test/C") {}

const noop = Layer.effectDiscard(Effect.void)
const a = Plugin.define({ id: "a", requires: [], provides: [A], build: Layer.succeed(A, "a") })
const b = Plugin.define({ id: "b", requires: [A], provides: [B], build: Layer.effect(B, Effect.map(A, (x) => `${x}b`)) })
const c = Plugin.define({ id: "c", requires: [B, A], provides: [C], build: Layer.effect(C, Effect.map(B, (x) => `${x}c`)) })
/** A build that waits for `gate`, and says when it began and closed. */
const slow = (id: string, gate: Deferred.Deferred<void, string>, log: Array<string> = []) => Plugin.define({
  id, requires: [], provides: [], build: Layer.effectDiscard(Effect.gen(function* () {
    yield* Effect.acquireRelease(Effect.sync(() => log.push(`${id} began`)), () => Effect.sync(() => log.push(`${id} closed`)))
    yield* Deferred.await(gate)
  }))
})
const states = (s: HostSnapshot) => Object.fromEntries(s.plugins.map((p) => [p.id, p.state]))
const failureOf = (s: HostSnapshot, id: string) => { const p = s.plugins.find((x) => x.id === id); return p?.state === "failed" ? p.failure : undefined }
/** Lets every fiber run until it waits for something a test controls. */
const settle = Effect.gen(function* () { for (let i = 0; i < 20; i++) yield* Effect.yieldNow })
/** A host with its own scope, for tests that close it. */
const closable = (options?: Bridger.BridgerOptions) => Effect.gen(function* () {
  const scope = yield* Scope.make()
  return { host: yield* Scope.provide(Bridger.make(options), scope), close: Scope.close(scope, Exit.void) }
})

it.effect("BEH-BR-017, 033: providers may be installed last; each plugin starts once all it requires is active", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install(c)
  yield* host.install(b)
  const waiting = yield* host.awaitIdle()
  expect(waiting.plugins).toMatchObject([{ id: "c", state: "waiting", missingServiceIds: ["test/B", "test/A"] }, { id: "b", state: "waiting", missingServiceIds: ["test/A"] }])
  const handle = yield* host.install(a)
  expect((yield* host.snapshot()).plugins[2]).toEqual({ id: "a", realm: "default", state: "starting", activation: 1, providerIds: [] })
  const done = yield* host.awaitIdle()
  expect(done.plugins).toEqual([
    { id: "c", realm: "default", state: "active", activation: 3, providerIds: [{ id: "b", realm: "default", activation: 2 }, { id: "a", realm: "default", activation: 1 }] },
    { id: "b", realm: "default", state: "active", activation: 2, providerIds: [{ id: "a", realm: "default", activation: 1 }] },
    { id: "a", realm: "default", state: "active", activation: 1, providerIds: [] }
  ])
  expect(done.availableServiceIds).toEqual(["@bridger/core/Host", "test/A", "test/B", "test/C"])
  expect(yield* handle.state).toBe("active")
}))

it.effect("BEH-BR-018 to 020: a definition error names its cause and registers nothing", () => Effect.gen(function* () {
  const host = yield* Bridger.make({ base: Context.make(C, "base") })
  yield* host.install(b)
  const before = yield* host.snapshot()
  const refuse = (plugin: Plugin.Any) => Effect.flip(host.install(plugin))
  const provides = <I>(id: string, key: Context.Key<I, string>) => Plugin.define({ id, requires: [], provides: [key], build: Layer.succeed(key, "x") as unknown as Layer.Layer<Plugin.IdentifiersOf<readonly [Context.Key<I, string>]>> })
  expect(yield* refuse({ ...a, id: " a" })).toMatchObject({ _tag: "InvalidDefinition" })
  expect(yield* refuse({ ...b, provides: [] })).toMatchObject({ _tag: "DuplicatePlugin", id: "b" })
  expect(yield* refuse(provides("other", B))).toMatchObject({ _tag: "DuplicateProvider", serviceId: "test/B", providerId: "b", providerRealm: "default" })
  expect(yield* refuse(provides("other", C))).toEqual(expect.not.objectContaining({ providerRealm: "default" }))
  expect(yield* refuse(provides("other", C))).toMatchObject({ _tag: "DuplicateProvider", serviceId: "test/C", providerId: "base" })
  expect(yield* refuse({ ...a, provides: [Bridger.Host] })).toMatchObject({ providerId: "base" })
  expect(yield* refuse(Plugin.define({ id: "loop", requires: [B], provides: [A], build: Layer.succeed(A, "x") })))
    .toMatchObject({ _tag: "DependencyCycle", path: [{ id: "loop", realm: "default" }, { id: "b", realm: "default" }] })
  expect(yield* host.snapshot()).toBe(before)
}))

it.effect("BEH-BR-020: a diamond is no cycle, and an optional key closes none", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install(c)
  yield* host.install(b)
  yield* host.install({ ...a, optional: [C] })
  expect(states(yield* host.awaitIdle())).toEqual({ a: "active", b: "active", c: "active" })
}))

it.effect("BEH-BR-023: a disabled plugin is not built and holds no service, so another may provide it", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install({ ...a, id: "off" }, { disabled: true })
  yield* host.install(a)
  expect(states(yield* host.awaitIdle())).toEqual({ off: "disabled", a: "active" })
  expect(yield* Effect.flip(host.install({ ...a, id: "off" }, { disabled: true }))).toMatchObject({ _tag: "DuplicatePlugin" })
}))

it.effect("BEH-BR-034: at most `concurrency` builds run, in the order they became ready", () => Effect.gen(function* () {
  const host = yield* Bridger.make({ concurrency: 2 })
  const log: Array<string> = [], gates: Array<Deferred.Deferred<void, string>> = []
  for (const id of ["p1", "p2", "p3", "p4"]) {
    const gate = yield* Deferred.make<void, string>()
    gates.push(gate)
    yield* host.install(slow(id, gate, log))
  }
  yield* settle
  expect(log).toEqual(["p1 began", "p2 began"])
  yield* Deferred.succeed(gates[1]!, undefined)
  yield* host.changes.pipe(Stream.filter((s) => states(s)["p2"] === "active"), Stream.runHead)
  yield* settle
  expect(log).toEqual(["p1 began", "p2 began", "p3 began"])
  for (const gate of gates) yield* Deferred.succeed(gate, undefined)
  yield* host.awaitIdle()
  expect(log).toEqual(["p1 began", "p2 began", "p3 began", "p4 began"])
}))

it.effect("BEH-BR-034: plugins made ready together build in registration order", () => Effect.gen(function* () {
  const host = yield* Bridger.make({ concurrency: 1 })
  const log: Array<string> = []
  for (const id of ["x", "y", "z"]) yield* host.install(Plugin.define({ id, requires: [A], provides: [], build: Layer.effectDiscard(Effect.sync(() => log.push(id))) }))
  yield* host.install(a)
  yield* host.awaitIdle()
  expect(log).toEqual(["x", "y", "z"])
}))

it.effect("BEH-BR-036: a build sees only what it declares, whatever its installer had in context", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  // A cast hides the undeclared requirement from the compiler, as an untyped plugin would.
  const sneaky = (id: string, key: typeof B | typeof IdGenerator) => Plugin.define({ id, requires: [], provides: [], build: Layer.effectDiscard(key as unknown as Effect.Effect<void>) })
  yield* Effect.provideService(host.install(sneaky("caller", B)), B, "from the caller")
  yield* host.install(sneaky("ports", IdGenerator))
  const s = yield* host.awaitIdle()
  expect(failureOf(s, "caller")).toEqual({ phase: "build", message: "UndeclaredAccess: plugin caller uses test/B, which its definition does not require" })
  expect(failureOf(s, "ports")?.message).toContain("UndeclaredAccess: plugin ports uses @bridger/core/IdGenerator")
}).pipe(Effect.provideService(IdGenerator, { next: Effect.succeed("h") })))

it.effect("BEH-BR-036: layers shared inside one activation are built once", () => Effect.gen(function* () {
  let builds = 0
  const shared = Layer.effect(C, Effect.sync(() => `c${++builds}`))
  const host = yield* Bridger.make()
  yield* host.install(Plugin.define({ id: "p", requires: [], provides: [A, B], build: Layer.merge(Layer.effect(A, C).pipe(Layer.provide(shared)), Layer.effect(B, C).pipe(Layer.provide(shared))) }))
  yield* host.awaitIdle()
  expect(builds).toBe(1)
}))

it.effect("BEH-BR-037: a failed build closes what it opened, publishes nothing, and stays failed", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  const log: Array<string> = [], gate = yield* Deferred.make<void, string>()
  yield* Deferred.fail(gate, "no connection")
  const handle = yield* host.install({ ...slow("p", gate, log), provides: [A] })
  yield* host.install(b)
  const s = yield* host.awaitIdle()
  expect(s.plugins).toMatchObject([{ state: "failed", failure: { phase: "build", message: "no connection" }, missingServiceIds: [] }, { state: "waiting", missingServiceIds: ["test/A"] }])
  expect(s.availableServiceIds).toEqual(["@bridger/core/Host"])
  expect(log).toEqual(["p began", "p closed"])
  expect(yield* Effect.flip(handle.awaitActive())).toMatchObject({ _tag: "ActivationFailed", id: "p", phase: "build", message: "no connection" })
}))

it.effect("BEH-BR-037: failure messages come from the error, one line, or from its tag", () => Effect.gen(function* () {
  class Tagged extends Schema.TaggedError<Tagged>()("Tagged", {}) {}
  const host = yield* Bridger.make()
  const failing = (id: string, effect: Effect.Effect<never, unknown>) => host.install(Plugin.define({ id, requires: [], provides: [], build: Layer.effectDiscard(effect) }))
  yield* failing("error", Effect.fail(new Error("first\nsecond")))
  yield* failing("defect", Effect.die(new Error("bug")))
  yield* failing("tagged", Effect.fail(new Tagged()))
  yield* failing("nothing", Effect.fail(undefined))
  const s = yield* host.awaitIdle()
  expect(["error", "defect", "tagged", "nothing"].map((id) => failureOf(s, id)?.message)).toEqual(["first", "bug", "Tagged", "unknown error"])
}))

it.effect("BEH-BR-037: a build that omits a provided service, or whose cleanup also fails, says so", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install(Plugin.define({ id: "omits", requires: [], provides: [A], build: noop as unknown as Layer.Layer<A> }))
  yield* host.install(Plugin.define({ id: "leaks", requires: [], provides: [], build: Layer.effectDiscard(Effect.andThen(Effect.addFinalizer(() => Effect.die("stuck")), Effect.fail("broken"))) }))
  const s = yield* host.awaitIdle()
  expect(failureOf(s, "omits")).toEqual({ phase: "activation", message: "the build did not provide test/A" })
  expect(failureOf(s, "leaks")).toEqual({ phase: "cleanup", message: "broken; then its cleanup failed: stuck" })
}))

it.effect("BEH-BR-038: one identifier with two key objects fails the activation before the build", () => Effect.gen(function* () {
  let built = false
  const copy = Context.Service<A, string>("test/A")
  const host = yield* Bridger.make()
  yield* host.install(a)
  yield* host.install(Plugin.define({ id: "p", requires: [copy], provides: [], build: Layer.effectDiscard(Effect.sync(() => { built = true })) }))
  expect(failureOf(yield* host.awaitIdle(), "p")).toMatchObject({ phase: "activation", message: expect.stringContaining("KeyMismatch: test/A") })
  expect(built).toBe(false)
}))

it.effect("BEH-BR-040: a build over its limit is interrupted, closed and failed", () => Effect.gen(function* () {
  const host = yield* Bridger.make({ buildTimeout: "5 seconds" })
  const log: Array<string> = []
  yield* host.install(slow("p", yield* Deferred.make<void, string>(), log))
  yield* settle
  yield* TestClock.adjust("5 seconds")
  expect(failureOf(yield* host.awaitIdle(), "p")).toEqual({ phase: "build", message: "the build took longer than 5000 ms" })
  expect(log).toEqual(["p began", "p closed"])
}))

it.effect("BEH-BR-037, 040: a build that hangs in its own cleanup is given up after both limits, and frees its slot", () => Effect.gen(function* () {
  const host = yield* Bridger.make({ concurrency: 1, buildTimeout: "5 seconds", closeTimeout: "2 seconds" })
  const stuck = (id: string, finalizer: Effect.Effect<void>, then: Effect.Effect<void, string>) => Plugin.define({ id, requires: [], provides: [], build: Layer.effectDiscard(Effect.andThen(Effect.addFinalizer(() => finalizer), then)) })
  yield* host.install(stuck("hangs", Effect.never, Effect.fail("broken")))
  yield* host.install(stuck("dies", Effect.die("disk full"), Effect.never))
  yield* host.install(a)
  for (let i = 0; i < 6; i++) { yield* settle; yield* TestClock.adjust("5 seconds") }
  const s = yield* host.awaitIdle()
  expect(failureOf(s, "hangs")).toEqual({ phase: "cleanup", message: "the build took longer than 5000 ms; then its cleanup failed: a finalizer is still running after 2000 ms" })
  expect(failureOf(s, "dies")).toEqual({ phase: "cleanup", message: "the build took longer than 5000 ms; then its cleanup failed: disk full" })
  expect(states(s)["a"]).toBe("active")
}))

it.effect("BEH-BR-040: awaitIdle times out with the latest snapshot, and refuses to wait from inside a build", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  let inner: unknown
  yield* host.install(Plugin.define({ id: "p", requires: [Bridger.Host], provides: [], build: Layer.effectDiscard(Effect.gen(function* () {
    inner = [yield* CurrentTransition, yield* Effect.flip((yield* Bridger.Host).awaitIdle())]
  })) }))
  yield* host.awaitIdle()
  expect(inner).toMatchObject([{ value: `["default","p"]` }, { _tag: "WouldDeadlock", id: "p", realm: "default" }])
  yield* host.install(slow("slow", yield* Deferred.make<void, string>()))
  const waiting = yield* Effect.forkChild(Effect.flip(host.awaitIdle({ timeout: 100 })))
  yield* settle
  yield* TestClock.adjust(100)
  const error = yield* Fiber.join(waiting)
  expect(error._tag === "IdleTimeout" && states(error.snapshot)).toEqual({ p: "active", slow: "starting" })
  yield* TestClock.adjust("60 seconds")
}))

it.effect("BEH-BR-024: awaitActive waits for a provider, or for its own limit", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  const handle = yield* host.install(b)
  const limited = yield* Effect.forkChild(Effect.flip(handle.awaitActive({ timeout: "1 second" })))
  const patient = yield* Effect.forkChild(handle.awaitActive())
  yield* settle
  yield* TestClock.adjust("1 second")
  expect(yield* Fiber.join(limited)).toMatchObject({ _tag: "WaitTimeout", id: "b", timeout: 1000 })
  yield* host.install(a)
  yield* Fiber.join(patient)
  yield* handle.awaitActive({ timeout: "1 second" })
}))

it.effect("BEH-BR-029, 030: changes begins with the current snapshot and its revisions only rise", () => Effect.gen(function* () {
  const { host, close } = yield* closable()
  const seen: Array<HostSnapshot> = []
  const reader = yield* Effect.forkChild(Stream.runForEach(host.changes, (s) => Effect.sync(() => { seen.push(s) })))
  yield* settle
  yield* host.install(b)
  yield* host.install(a)
  yield* host.awaitIdle()
  yield* close
  yield* Fiber.join(reader)
  expect(seen[0]).toMatchObject({ revision: 0, plugins: [] })
  const revisions = seen.map((s) => s.revision)
  expect(revisions).toEqual([...new Set(revisions)].sort((x, y) => x - y))
  expect(seen.at(-1)).toEqual(yield* host.snapshot())
  expect(seen.at(-1)?.plugins).toEqual([])
  expect(yield* Stream.runCollect(host.changes)).toEqual([yield* host.snapshot()])
}))

it.effect("BEH-BR-027: meta shows the version, digest and description, and nothing else", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install({ ...a, meta: { version: "1.0.0", digest: "d", description: "x", tags: ["t"] } })
  yield* host.install({ ...b, meta: {} })
  expect((yield* host.awaitIdle()).plugins.map((p) => p.meta)).toEqual([{ version: "1.0.0", digest: "d", description: "x" }, {}])
}))

// ---- configuration (BEH-BR-097 to 099)
const Settings = Schema.Struct({ port: Schema.Number, key: Schema.RedactedFromValue(Schema.String) })
type Settings = typeof Settings.Type
const configured = (id: string, seen: Array<unknown>) => Plugin.define({
  id, requires: [], provides: [], config: Settings,
  build: Layer.effectDiscard(Effect.gen(function* () {
    const config = yield* Plugin.Config<Settings>()
    seen.push([config.value.port, Redacted.value(config.value.key), (yield* config.current) === config.value, (yield* Stream.runHead(config.changes))._tag])
  }))
})
const raw = { port: 25, key: "s3cret" }

it.effect("BEH-BR-098: configuration comes from the ambient provider, a given one, a function, or the install call", () => Effect.gen(function* () {
  const seen: Array<unknown> = []
  const provider = ConfigProvider.fromUnknown({ p: raw })
  const hosts = [
    yield* Effect.provideService(Bridger.make(), ConfigProvider.ConfigProvider, provider),
    yield* Bridger.make({ config: provider }),
    yield* Bridger.make({ config: (id) => Effect.succeed({ ...raw, port: id.length }) })
  ]
  for (const host of hosts) {
    yield* host.install(configured("p", seen))
    yield* host.awaitIdle()
  }
  yield* hosts[2]!.install(configured("q", seen), { config: { ...raw, port: 7 } })
  yield* hosts[2]!.awaitIdle()
  expect(seen).toEqual([25, 25, 1, 7].map((port) => [port, "s3cret", true, "Some"]))
}))

it.effect("BEH-BR-097, 103: a source that fails or a value that does not decode fails the activation, by path and without the value", () => Effect.gen(function* () {
  const seen: Array<unknown> = []
  const host = yield* Bridger.make({ config: (id) => id === "fails" ? Effect.fail("s3cret") : id === "hangs" ? Effect.never : Effect.die("s3cret"), buildTimeout: "5 seconds" })
  for (const id of ["fails", "dies", "hangs"]) yield* host.install(configured(id, seen))
  yield* host.install(configured("bad", seen), { config: { port: "s3cret" } })
  const quoting = Schema.String.check(Schema.makeFilter((value) => `bad ${value}`))
  yield* host.install({ ...configured("quotes", seen), config: Schema.Struct({ key: quoting }) }, { config: { key: "s3cret" } })
  yield* host.install({ ...configured("whole", seen), config: Schema.Number }, { config: "s3cret" })
  const provided = yield* Bridger.make({ config: ConfigProvider.fromUnknown({ p: { port: "s3cret", key: "s3cret" } }) })
  yield* provided.install(configured("p", seen))
  yield* settle
  yield* TestClock.adjust("5 seconds")
  const s = yield* host.awaitIdle(), other = yield* provided.awaitIdle()
  expect(Object.fromEntries(s.plugins.map(({ id }) => [id, failureOf(s, id)?.message]))).toEqual({
    fails: "ConfigInvalid: the source failed", dies: "ConfigInvalid: the source failed", hangs: "ConfigInvalid: the source did not answer in 5000 ms",
    bad: "ConfigInvalid: port: Expected number; key: Missing key", quotes: "ConfigInvalid: key: Expected <filter>", whole: "ConfigInvalid: the value: Expected number"
  })
  expect(failureOf(other, "p")).toMatchObject({ phase: "activation", message: expect.stringMatching(/^ConfigInvalid: p\.port: /) })
  expect(JSON.stringify([s, other])).not.toContain("s3cret")
  expect(seen).toEqual([])
}))

it.effect("BEH-BR-097: a plugin without configuration still gets the service, with no value and no changes", () => Effect.gen(function* () {
  let seen: unknown
  const host = yield* Bridger.make()
  yield* host.install(Plugin.define({ id: "p", requires: [], provides: [], build: Layer.effectDiscard(Effect.gen(function* () {
    const config = yield* Plugin.Config<void>()
    seen = [config.value, yield* config.current, yield* Stream.runCollect(config.changes)]
  })) }))
  yield* host.awaitIdle()
  expect(seen).toEqual([undefined, undefined, []])
}))

// ---- closing the host (the part of BEH-BR-105 that needs no lease)
it.effect("BEH-BR-105: plugins close before their providers and the base, and may use them while closing", () => Effect.gen(function* () {
  const log: Array<string> = []
  const service = <I, R>(key: Context.Key<I, string>, value: string, uses: Effect.Effect<string, never, R>) => Layer.effect(key, Effect.gen(function* () {
    const used = yield* uses
    return yield* Effect.acquireRelease(Effect.succeed(value), () => Effect.andThen(value === "b" ? settle : Effect.void, Effect.sync(() => { log.push(`${value} closed, had ${used}`) })))
  }))
  const { host, close } = yield* closable({ base: Layer.effect(C, Effect.acquireRelease(Effect.succeed("base"), () => Effect.sync(() => { log.push("base closed") }))) })
  yield* host.install(Plugin.define({ id: "a", requires: [C], provides: [A], build: service(A, "a", C) }))
  yield* host.install(Plugin.define({ id: "b", requires: [A], provides: [B], build: service(B, "b", A) }))
  yield* host.install(Plugin.define({ id: "waits", requires: [Context.Service<"none", string>("none")], provides: [], build: noop }))
  yield* host.install({ ...a, id: "off" }, { disabled: true })
  expect((yield* host.awaitIdle()).plugins[0]).toMatchObject({ id: "a", providerIds: ["base"] })
  const waiting = yield* Effect.forkChild(Effect.flip((yield* host.install(Plugin.define({ id: "waits2", requires: [Context.Service<"none", string>("none")], provides: [], build: noop }))).awaitActive()))
  yield* settle
  yield* close
  expect(log).toEqual(["b closed, had a", "a closed, had base", "base closed"])
  expect((yield* host.snapshot()).plugins).toEqual([])
  expect(yield* Fiber.join(waiting)).toMatchObject({ _tag: "PluginRemoved", id: "waits2" })
  expect(yield* Effect.flip(host.install(a))).toMatchObject({ _tag: "HostClosed" })
  expect(yield* Effect.flip(host.awaitIdle())).toMatchObject({ _tag: "HostClosed" })
}))

it.effect("BEH-BR-039, 105: a build that runs when the host closes is left to end, then discarded; a queued one never begins", () => Effect.gen(function* () {
  const log: Array<string> = []
  const { host, close } = yield* closable({ concurrency: 2 })
  const good = yield* Deferred.make<void, string>(), bad = yield* Deferred.make<void, string>()
  const handle = yield* host.install(slow("good", good, log))
  yield* host.install(slow("bad", bad, log))
  yield* host.install(slow("queued", good, log))
  yield* settle
  const idle = yield* Effect.forkChild(Effect.flip(host.awaitIdle()))
  const seen: Array<string | undefined> = []
  const reader = yield* Effect.forkChild(Stream.runForEach(host.changes, (x) => Effect.sync(() => { seen.push(states(x)["good"]) })))
  const closing = yield* Effect.forkChild(close)
  yield* settle
  expect(states(yield* host.snapshot())).toEqual({ good: "starting", bad: "starting" })
  yield* Deferred.succeed(good, undefined)
  yield* Deferred.fail(bad, "late")
  yield* Fiber.join(closing)
  yield* Fiber.join(reader)
  expect(seen).toContain("stopping")
  expect(seen).not.toContain("active")
  expect(log.toSorted()).toEqual(["bad began", "bad closed", "good began", "good closed"])
  expect((yield* host.snapshot()).plugins).toEqual([])
  expect(yield* handle.state).toBe("uninstalled")
  expect(yield* Fiber.join(idle)).toMatchObject({ _tag: "HostClosed" })
}))

it.effect("BEH-BR-046, 105: a plugin whose cleanup fails or hangs stays visible as failed, and does not hold up the host for ever", () => Effect.gen(function* () {
  const closes = (id: string, finalizer: Effect.Effect<void>, closeTimeout?: Plugin.Any["closeTimeout"]) => Plugin.define({
    id, requires: [], provides: [], ...(closeTimeout !== undefined && { closeTimeout }), build: Layer.effectDiscard(Effect.addFinalizer(() => finalizer))
  })
  const { host, close } = yield* closable({ closeTimeout: "2 seconds" })
  yield* host.install(closes("dies", Effect.die("disk full")))
  yield* host.install(closes("hangs", Effect.never))
  yield* host.install(closes("patient", Effect.sleep("5 seconds"), "forever"))
  yield* host.install(Plugin.define({ id: "leaked", requires: [], provides: [], build: Layer.effectDiscard(Effect.andThen(Effect.addFinalizer(() => Effect.die("x")), Effect.fail("y"))) }))
  yield* host.awaitIdle()
  const closing = yield* Effect.forkChild(close)
  yield* settle
  expect((yield* host.snapshot()).plugins).toContainEqual({ id: "patient", realm: "default", state: "stopping", reason: "shutdown", next: "gone" })
  yield* TestClock.adjust("5 seconds")
  yield* Fiber.join(closing)
  const s = yield* host.snapshot()
  expect(states(s)).toEqual({ dies: "failed", hangs: "failed", leaked: "failed" })
  expect(failureOf(s, "dies")).toEqual({ phase: "cleanup", message: "disk full" })
  expect(failureOf(s, "hangs")).toEqual({ phase: "cleanup", message: "a finalizer is still running after 2000 ms" })
}))
