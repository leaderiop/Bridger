// Behaviours 03 to 05: installing plugins and activating them, seen only through the host's own members.
import { expect } from "@effect/vitest"
import { ConfigProvider, Context, Data, Deferred, Effect, Fiber, Layer, Logger, Redacted, Schema, Stream } from "effect"
import { TestClock } from "effect/testing"
import { Bridger, CurrentTransition, HostEvent, HostSnapshot, IdGenerator, Plugin, PluginInspection } from "../src/index.js"
import { A, B, C, closable, rising, settle, states, the, loaded, containing, matching, based } from "./support.js"
import { it, plants } from "./watched.js"

const noop = Layer.effectDiscard(Effect.void)
const a = Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.succeed(A, "a"))
const b = Plugin.fromLayer({ id: "b", requires: [A], provides: [B] }, () => Layer.effect(B, Effect.map(A, (x) => `${x}b`)))
const c = Plugin.fromLayer({ id: "c", requires: [B, A], provides: [C] }, () => Layer.effect(C, Effect.map(B, (x) => `${x}c`)))
/** A build that waits for `gate`, and says when it began and closed. */
const slow = (id: string, gate: Deferred.Deferred<void, string>, log: Array<string> = []) => Plugin.fromLayer({
  id, requires: [], provides: []
}, () => Layer.effectDiscard(Effect.gen(function* () {
    yield* Effect.acquireRelease(Effect.sync(() => log.push(`${id} began`)), () => Effect.sync(() => log.push(`${id} closed`)))
    yield* Deferred.await(gate)
  })))
const ids = (requires: ReadonlyArray<string>, provides: ReadonlyArray<string>, optional: ReadonlyArray<string> = []) => ({ requires, optional, provides })
/** Of a plugin that was installed without conditions, in a snapshot. */
const shown = (...of: Parameters<typeof ids>) => ({ ...ids(...of), allowChildren: true, mandatoryServiceIds: [] })
const failureOf = (s: HostSnapshot, id: string) => { const p = s.plugins.find((x) => x.id === id); return p?.state === "failed" ? p.failure : undefined }

/** What a plugin fails with that needs a configuration and gets none. */
const noConfig = `no configuration was given: give one as \`config\`, or in the host's \`config\` source`

it.effect("BEH-BR-017, 033: providers may be installed last; each plugin starts once all it requires is active", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install(c)
  yield* host.install(b)
  const waiting = yield* host.awaitIdle({ everyRealm: true })
  expect(waiting.plugins).toMatchObject([{ id: "c", state: "waiting", missingServiceIds: ["test/B", "test/A"] }, { id: "b", state: "waiting", missingServiceIds: ["test/A"] }])
  const handle = yield* host.install(a, { onFailure: "report" })
  expect((yield* host.snapshot).plugins[2]).toEqual({ id: "a", realm: "default", ...shown([], ["test/A"]), state: "starting", phase: "building", activation: 1, providerIds: [] })
  const done = yield* host.awaitIdle({ everyRealm: true })
  expect(done.plugins).toEqual([
    { id: "c", realm: "default", ...shown(["test/B", "test/A"], ["test/C"]), state: "active", activation: 3, providerIds: [{ id: "b", realm: "default", activation: 2 }, { id: "a", realm: "default", activation: 1 }], health: "unknown" },
    { id: "b", realm: "default", ...shown(["test/A"], ["test/B"]), state: "active", activation: 2, providerIds: [{ id: "a", realm: "default", activation: 1 }], health: "unknown" },
    { id: "a", realm: "default", ...shown([], ["test/A"]), state: "active", activation: 1, providerIds: [], health: "unknown" }
  ])
  expect(done.availableServiceIds).toEqual(["@bridger/core/Events", "@bridger/core/Host", "test/A", "test/B", "test/C"])
  expect(yield* handle.state).toBe("active")
}))

it.effect("BEH-BR-018 to 020: a definition error names its cause and registers nothing", () => Effect.gen(function* () {
  const host = yield* Bridger.make({ base: based(C, "base") })
  yield* host.install(b)
  const before = yield* host.snapshot
  const refuse = (plugin: Plugin.Any) => Effect.flip(host.install(plugin))
  const provides = <I>(id: string, key: Context.Key<I, string>) => Plugin.fromLayer({ id, requires: [], provides: [key] }, () => Layer.succeed(key, "x"))
  expect(yield* refuse({ ...a, id: " a" })).toMatchObject({ _tag: "InvalidDefinition" })
  expect(yield* refuse({ ...b, provides: [] })).toMatchObject({ _tag: "DuplicatePlugin", id: "b", realm: "default" })
  expect(yield* refuse(provides("other", B))).toMatchObject({ _tag: "DuplicateProvider", serviceId: "test/B", provider: { id: "b", realm: "default" } })
  expect(yield* refuse(provides("other", C))).toMatchObject({ _tag: "DuplicateProvider", serviceId: "test/C", provider: "base" })
  expect(yield* refuse({ ...a, provides: [Bridger.Host] })).toMatchObject({ provider: "base" })
  expect(yield* refuse(Plugin.fromLayer({ id: "loop", requires: [B], provides: [A] }, () => Layer.succeed(A, "x"))))
    .toMatchObject({ _tag: "DependencyCycle", path: [{ id: "loop", realm: "default" }, { id: "b", realm: "default" }] })
  expect(yield* host.snapshot).toBe(before)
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
  const host = yield* Bridger.make({ limits: { concurrency: 2 } })
  const log: Array<string> = [], gates: Array<Deferred.Deferred<void, string>> = []
  for (const id of ["p1", "p2", "p3", "p4"]) {
    const gate = yield* Deferred.make<void, string>()
    gates.push(gate)
    yield* host.install(slow(id, gate, log), { onFailure: "report" })
  }
  yield* settle
  expect(log).toEqual(["p1 began", "p2 began"])
  yield* Deferred.succeed(the(gates[1]), undefined)
  yield* host.changes.pipe(Stream.filter((s) => states(s)["p2"] === "active"), Stream.runHead)
  yield* settle
  expect(log).toEqual(["p1 began", "p2 began", "p3 began"])
  for (const gate of gates) yield* Deferred.succeed(gate, undefined)
  yield* host.awaitIdle()
  expect(log).toEqual(["p1 began", "p2 began", "p3 began", "p4 began"])
}))

it.effect("BEH-BR-034: plugins made ready together build in registration order", () => Effect.gen(function* () {
  const host = yield* Bridger.make({ limits: { concurrency: 1 } })
  const log: Array<string> = []
  for (const id of ["x", "y", "z"]) yield* host.install(Plugin.fromLayer({ id, requires: [A], provides: [] }, () => Layer.effectDiscard(Effect.sync(() => log.push(id)))))
  yield* host.install(a)
  yield* host.awaitIdle()
  expect(log).toEqual(["x", "y", "z"])
}))

it.effect("BEH-BR-036: a build sees only what it declares, whatever its installer had in context", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  const sneaky = (id: string, key: Effect.Effect<unknown, never, unknown>) => loaded({ id, build: Layer.effectDiscard(key) })
  yield* Effect.provideService(host.install(sneaky("caller", B), { onFailure: "report" }), B, "from the caller")
  yield* host.install(sneaky("ports", IdGenerator), { onFailure: "report" })
  const s = yield* host.awaitIdle()
  expect(failureOf(s, "caller")).toEqual({ phase: "build", code: "UndeclaredAccess", message: "plugin caller uses test/B, which its definition does not require" })
  expect(failureOf(s, "ports")?.message).toContain("plugin ports uses @bridger/core/IdGenerator")
}).pipe(Effect.provideService(IdGenerator, { next: Effect.succeed("h") })))

it.effect("BEH-BR-036: layers shared inside one activation are built once", () => Effect.gen(function* () {
  let builds = 0
  const shared = Layer.effect(C, Effect.sync(() => `c${++builds}`))
  const host = yield* Bridger.make()
  yield* host.install(Plugin.fromLayer({ id: "p", requires: [], provides: [A, B] }, () => Layer.merge(Layer.effect(A, C).pipe(Layer.provide(shared)), Layer.effect(B, C).pipe(Layer.provide(shared)))))
  yield* host.awaitIdle()
  expect(builds).toBe(1)
}))

it.effect("BEH-BR-037: a failed build closes what it opened, publishes nothing, and stays failed", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  const log: Array<string> = [], gate = yield* Deferred.make<void, string>()
  yield* Deferred.fail(gate, "no connection")
  const handle = yield* host.install({ ...slow("p", gate, log), provides: [A] }, { onFailure: "report" })
  yield* host.install(b)
  const s = yield* host.awaitIdle({ everyRealm: true })
  expect(s.plugins).toMatchObject([{ state: "failed", failure: { phase: "build", message: "no connection" }, missingServiceIds: [] }, { state: "waiting", missingServiceIds: ["test/A"] }])
  expect(s.availableServiceIds).toEqual(["@bridger/core/Events", "@bridger/core/Host"])
  expect(log).toEqual(["p began", "p closed"])
  expect(yield* Effect.flip(handle.requireActive())).toMatchObject({ _tag: "NotActive", plugins: [{ id: "p", realm: "default", state: "failed" }], message: "plugin p failed: no connection" })
}))

it.effect("BEH-BR-037: failure messages come from the error, one line, or from its tag", () => Effect.gen(function* () {
  class Tagged extends Schema.TaggedError<Tagged>()("Tagged", {}) {}
  class Silent extends Data.TaggedError("Silent")<{ readonly token: string; readonly why: string }> {}
  const host = yield* Bridger.make()
  const failing = (id: string, effect: Effect.Effect<never, unknown>) => host.install(Plugin.fromLayer({ id, requires: [], provides: [] }, () => Layer.effectDiscard(effect)), { onFailure: "report" })
  yield* failing("error", Effect.fail(new Error("first\nsecond")))
  yield* failing("defect", Effect.die(new Error("bug")))
  yield* failing("tagged", Effect.fail(new Tagged()))
  yield* failing("nothing", Effect.fail(undefined))
  // What the fields hold may be a secret.
  yield* failing("silent", Effect.fail(new Silent({ token: "s3cret", why: "bad port" })))
  yield* failing("plain", Effect.fail({ code: 7 }))
  const s = yield* host.awaitIdle()
  expect(["error", "defect", "tagged", "nothing", "silent", "plain"].map((id) => failureOf(s, id)?.message)).toEqual(["first", "bug", "Tagged", "unknown error",
    "Silent (fields: token, why; give the error a message to see more)", "an error (fields: code; give the error a message to see more)"])
}))

it.effect("BEH-BR-037: a build that omits a provided service, or whose cleanup also fails, says so", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install(loaded({ id: "omits", provides: [A], build: noop }), { onFailure: "report" })
  yield* host.install(Plugin.fromLayer({ id: "leaks", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.andThen(Effect.addFinalizer(() => Effect.die("stuck")), Effect.fail("broken")))), { onFailure: "report" })
  const s = yield* host.awaitIdle()
  expect(failureOf(s, "omits")).toEqual({ phase: "activation", code: "NotProvided", message: "the build did not provide test/A" })
  expect(failureOf(s, "leaks")).toEqual({ phase: "cleanup", code: "CleanupFailed", message: "broken; then its cleanup failed: stuck", causes: [{ message: "stuck" }] })
}))

it.effect("BEH-BR-038: one identifier with two key objects fails the activation before the build", () => Effect.gen(function* () {
  let built = false
  const copy = Context.Service<A, string>("test/A")
  const host = yield* Bridger.make()
  yield* host.install(a)
  yield* host.install(Plugin.fromLayer({ id: "p", requires: [copy], provides: [] }, () => Layer.effectDiscard(Effect.sync(() => { built = true }))), { onFailure: "report" })
  expect(failureOf(yield* host.awaitIdle(), "p")).toMatchObject({ phase: "activation", code: "KeyMismatch", message: containing("test/A") })
  expect(built).toBe(false)
}))

it.effect("BEH-BR-040: a build over its limit is interrupted, closed and failed", () => Effect.gen(function* () {
  const host = yield* Bridger.make({ timeouts: { build: "5 seconds" } })
  const log: Array<string> = []
  yield* host.install(slow("p", yield* Deferred.make<void, string>(), log), { onFailure: "report" })
  yield* settle
  yield* TestClock.adjust("5 seconds")
  expect(failureOf(yield* host.awaitIdle(), "p")).toEqual({ phase: "build", code: "BuildTimeout", message: "the build took longer than 5000 ms" })
  expect(log).toEqual(["p began", "p closed"])
}))

it.effect("BEH-BR-037, 040: a build that hangs in its own cleanup is given up after both limits, and frees its slot", () => Effect.gen(function* () {
  yield* plants("fibers")
  const host = yield* Bridger.make({ timeouts: { build: "5 seconds", close: "2 seconds" }, limits: { concurrency: 1 } })
  const stuck = (id: string, finalizer: Effect.Effect<void>, then: Effect.Effect<void, string>) => Plugin.fromLayer({ id, requires: [], provides: [] }, () => Layer.effectDiscard(Effect.andThen(Effect.addFinalizer(() => finalizer), then)))
  yield* host.install(stuck("hangs", Effect.never, Effect.fail("broken")), { onFailure: "report" })
  yield* host.install(stuck("dies", Effect.die("disk full"), Effect.never), { onFailure: "report" })
  yield* host.install(a, { onFailure: "report" })
  for (let i = 0; i < 6; i++) { yield* settle; yield* TestClock.adjust("5 seconds") }
  const s = yield* host.awaitIdle()
  expect(failureOf(s, "hangs")).toEqual({ phase: "cleanup", code: "CleanupFailed", message: "the build took longer than 5000 ms; then its cleanup failed: a finalizer is still running after 2000 ms", causes: [{ message: "a finalizer is still running after 2000 ms" }] })
  expect(failureOf(s, "dies")).toEqual({ phase: "cleanup", code: "CleanupFailed", message: "the build took longer than 5000 ms; then its cleanup failed: disk full", causes: [{ message: "disk full" }] })
  expect(states(s)["a"]).toBe("active")
}))

it.effect("BEH-BR-040: awaitIdle times out with the latest snapshot, and refuses to wait from inside a build", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  let inner: unknown
  yield* host.install(Plugin.fromLayer({ id: "p", requires: [Bridger.Host], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
    inner = [yield* CurrentTransition, yield* Effect.flip((yield* Bridger.Host).awaitIdle())]
  }))))
  yield* host.awaitIdle({ everyRealm: true })
  expect(inner).toMatchObject([{ value: { id: "p", realm: "default" } }, { _tag: "WouldDeadlock", id: "p", realm: "default" }])
  yield* host.install(slow("slow", yield* Deferred.make<void, string>()), { onFailure: "report" })
  const waiting = yield* Effect.forkChild(Effect.flip(host.awaitIdle({ timeout: 100 })))
  yield* settle
  yield* TestClock.adjust(100)
  const error = yield* Fiber.join(waiting)
  expect(error).toMatchObject({ _tag: "SettleTimeout", ids: [{ id: "slow", realm: "default" }] })
  yield* TestClock.adjust("60 seconds")
}))

it.effect("BEH-BR-024: the handle's requireActive waits for a provider that is on its way, for its own limit, and never for one that nobody installed", () => Effect.gen(function* () {
  const host = yield* Bridger.make(), gate = yield* Deferred.make<void>()
  const handle = yield* host.install(b)
  expect((yield* Effect.flip(handle.requireActive())).message).toBe("plugin b waits for test/A, which nobody provides")
  yield* host.install({ ...a, build: Layer.effect(A, Effect.as(Deferred.await(gate), "a")) }, { onFailure: "report" })
  const limited = yield* Effect.forkChild(Effect.flip(handle.requireActive({ timeout: "1 second" })))
  const patient = yield* Effect.forkChild(handle.requireActive())
  yield* settle
  yield* TestClock.adjust("1 second")
  expect(yield* Fiber.join(limited)).toMatchObject({ _tag: "NotActive", message: "plugin b waits for test/A, whose provider plugin a is starting, and the time to wait is up", waited: "timeout" })
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(patient)
  yield* handle.requireActive({ timeout: "1 second" })
}))

it.effect("BEH-BR-024: the handle's requireActive is about its own installation, and ends with the host", () => Effect.gen(function* () {
  const { close, host } = yield* closable(), gate = yield* Deferred.make<void>(), first = yield* host.install(a)
  yield* first.requireActive()
  yield* host.plugin("a").remove()
  const second = yield* host.install(a)
  yield* second.requireActive()
  expect(yield* Effect.flip(first.requireActive())).toMatchObject({ _tag: "NotActive", plugins: [{ id: "a", state: "uninstalled" }] })
  const slow = yield* host.install(rising("slow", B, Deferred.await(gate)), { onFailure: "report" })
  const waiting = yield* Effect.forkChild(Effect.flip(slow.requireActive()))
  yield* settle
  expect(waiting.pollUnsafe()).toBeUndefined()
  const closing = yield* Effect.forkChild(close)
  yield* settle
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(closing)
  expect(yield* Fiber.join(waiting)).toMatchObject({ _tag: "HostClosed" })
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
  expect(seen.at(-1)).toEqual(yield* host.snapshot)
  expect(seen.at(-1)?.plugins).toEqual([])
  expect(yield* Stream.runCollect(host.changes)).toEqual([yield* host.snapshot])
}))

it.effect("BEH-BR-027: meta shows the version, digest and description, and nothing else", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install({ ...a, meta: { version: "1.0.0", digest: "d", description: "x" } })
  yield* host.install({ ...b, meta: {} })
  expect((yield* host.awaitIdle()).plugins.map((p) => p.meta)).toEqual([{ version: "1.0.0", digest: "d", description: "x" }, {}])
}))

it.effect("BEH-BR-027, 037: a failure's code comes from the host, never from an author's text", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install(Plugin.fromLayer({ id: "p", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.fail(new Error("ConfigInvalid: mine")))), { onFailure: "report" })
  expect(failureOf(yield* host.awaitIdle(), "p")).toEqual({ phase: "build", code: "BuildFailed", message: "ConfigInvalid: mine" })
}))

it.effect("BEH-BR-027: a snapshot alone says who should provide a missing service, and survives JSON", () => Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install({ ...a, build: Layer.effect(A, Effect.fail("no connection")) }, { onFailure: "report" })
  yield* host.install({ ...b, optional: [C] })
  yield* host.install(Plugin.fromLayer({ id: "runs", requires: [], provides: [], meta: { version: "1" } }, () => noop))
  const s = yield* host.awaitIdle()
  expect(s.plugins.map(({ requires, optional, provides }) => ({ requires, optional, provides }))).toEqual([ids([], ["test/A"]), ids(["test/A"], ["test/B"], ["test/C"]), ids([], [])])
  expect(yield* Schema.decodeUnknownEffect(HostSnapshot)(JSON.parse(JSON.stringify(s)))).toEqual(s)
}))

it.effect("BEH-BR-037: a build that supplies a service it does not list says so in the log, and only then", () => Effect.gen(function* () {
  const lines: Array<string> = []
  const host = yield* Bridger.make()
  const log = Logger.layer([Logger.make(({ logLevel, message }) => { if (logLevel !== "Info") lines.push(String(message)) })])
  yield* Effect.gen(function* () {
    yield* host.install(Plugin.fromLayer({ id: "p", requires: [], provides: [A] }, () => Layer.merge(Layer.succeed(A, "a"), Layer.succeed(B, "b"))))
    yield* host.install(Plugin.fromLayer({ id: "q", requires: [A], provides: [C] }, () => Layer.provideMerge(Layer.succeed(C, "c"), Layer.effect(A, A))))
    yield* host.awaitIdle()
  }).pipe(Effect.provide(log))
  expect(lines).toEqual(["Bridger: plugin p also builds test/B, which its definition does not list in `provides`: no other plugin can use it"])
}))

// ---- configuration (BEH-BR-097 to 099)
const Settings = Schema.Struct({ port: Schema.Number, key: Schema.RedactedFromValue(Schema.String) })
type Settings = typeof Settings.Type
const configured = (id: string, seen: Array<unknown>) => Plugin.fromLayer({
  id, requires: [], provides: [], config: Settings
}, () => Layer.effectDiscard(Effect.gen(function* () {
    const config = yield* Plugin.Config<Settings>()
    seen.push([config.config.port, Redacted.value(config.config.key), (yield* config.current) === config.config, (yield* Stream.runHead(config.changes))._tag])
  })))
const raw = { port: 25, key: "s3cret" }

it.effect("BEH-BR-098: configuration comes from the ambient provider, a given one, a function, or the install call", () => Effect.gen(function* () {
  const seen: Array<unknown> = []
  const provider = ConfigProvider.fromUnknown({ p: raw })
  const hosts = [
    yield* Effect.provideService(Bridger.make(), ConfigProvider.ConfigProvider, provider),
    yield* Bridger.make({ config: provider }),
    yield* Bridger.make({ config: ({ id }) => Effect.succeed({ ...raw, port: id.length }) })
  ]
  for (const host of hosts) {
    yield* host.install(configured("p", seen))
    yield* host.awaitIdle()
  }
  yield* the(hosts[2]).install(configured("q", seen), { config: { ...raw, port: 7 } })
  yield* the(hosts[2]).awaitIdle()
  expect(seen).toEqual([25, 25, 1, 7].map((port) => [port, "s3cret", true, "Some"]))
}))

it.effect("BEH-BR-098: a function is told the plugin with its realm, at the build and at each check of a call, and for a child", () => Effect.gen(function* () {
  const seen: Array<unknown> = [], ports: Record<string, number> = { "default p": 1, "acme p": 2, "globex p": 3, "acme parent/kid": 4 }, asked: Array<unknown> = []
  const host = yield* Bridger.make({ config: (plugin) => Effect.sync(() => { asked.push(plugin); return { ...raw, port: ports[`${plugin.realm} ${plugin.id}`] } }) })
  const acme = yield* host.realms.open("acme", { isolate: [] }), globex = yield* host.realms.open("globex", { isolate: [] })
  for (const realm of [host, acme, globex]) {
    yield* realm.install(configured("p", seen))
    yield* host.awaitIdle({ everyRealm: true })
  }
  yield* acme.install(Plugin.fromLayer({ id: "parent", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Plugin.Runtime, ({ mount }) => mount(configured("kid", seen))))))
  yield* host.awaitIdle({ everyRealm: true })
  expect(seen).toEqual([1, 2, 3, 4].map((port) => [port, "s3cret", true, "Some"]))
  // The check of a call reads for the same plugin as the build after it.
  asked.length = 0
  ports["acme p"] = 5
  yield* acme.plugin("p").reconfigure({ configFrom: "source" })
  yield* host.awaitIdle({ everyRealm: true })
  expect([seen.at(-1), asked]).toEqual([[5, "s3cret", true, "Some"], [{ id: "p", realm: "acme" }, { id: "p", realm: "acme" }]])
}))

it.effect("BEH-BR-098: a realm can have a source of its own, which counts in place of that of the host", () => Effect.gen(function* () {
  const seen: Array<unknown> = [], provider = ConfigProvider.fromUnknown({ p: raw, acme: { p: { ...raw, port: 2 } }, empty: {} })
  const host = yield* Bridger.make({ config: provider })
  const acme = yield* host.realms.open("acme", { isolate: [], config: ConfigProvider.nested(provider, "acme") })
  const own = yield* host.realms.open("own", { isolate: [], config: ({ id, realm }) => Effect.succeed({ ...raw, port: `${realm}/${id}`.length }) })
  const plain = yield* host.realms.open("plain", { isolate: [] }), empty = yield* host.realms.open("empty", { isolate: [], config: ConfigProvider.nested(provider, "empty") })
  for (const realm of [host, acme, own, plain, empty]) {
    yield* realm.install(configured("p", seen), { onFailure: "report" })
    yield* host.awaitIdle({ everyRealm: true })
  }
  expect(seen).toEqual([25, 2, 5, 25].map((port) => [port, "s3cret", true, "Some"]))
  // What the realm's source lacks is not looked for in that of the host.
  expect(yield* empty.plugin("p").inspect).toMatchObject({ state: "failed", failure: { code: "ConfigInvalid", message: noConfig } })
  // A value of the plugin's own still comes first, and dropping it leads back to the realm's source.
  yield* acme.plugin("p").reconfigure({ config: { ...raw, port: 9 } })
  yield* host.awaitIdle({ everyRealm: true })
  yield* acme.plugin("p").reconfigure({ configFrom: "source" })
  yield* host.awaitIdle({ everyRealm: true })
  expect(seen.slice(4)).toEqual([9, 2].map((port) => [port, "s3cret", true, "Some"]))
}))

it.effect("BEH-BR-097: settings that may all be left out are complete without any, wherever they are looked for", () => Effect.gen(function* () {
  const seen: Array<unknown> = [], Settings = Schema.Struct({ greeting: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("hello"))), port: Schema.optionalKey(Schema.Number) })
  const greeter = Plugin.define({ id: "p", config: Settings }, ({ config }) => Effect.sync(() => { seen.push(config) }))
  const sources = [ConfigProvider.fromUnknown({}), () => Effect.succeed(undefined), ConfigProvider.fromUnknown({ p: { greeting: "hi" } })]
  for (const config of sources) {
    const host = yield* Bridger.make({ config })
    yield* host.install(greeter)
    yield* host.requireActive(["p"])
  }
  expect(seen).toEqual([{ greeting: "hello" }, { greeting: "hello" }, { greeting: "hi" }])
  // Nothing at all may itself be a value.
  const host = yield* Bridger.make({ config: () => Effect.succeed(undefined) })
  yield* host.install(Plugin.define({ id: "p", config: Schema.UndefinedOr(Settings) }, ({ config }) => Effect.sync(() => { seen.push(config) })))
  yield* host.requireActive(["p"])
  expect(seen[3]).toBeUndefined()
}))

it.effect("BEH-BR-097, 103: a source that fails or a value that does not decode fails the activation, by path and without the value", () => Effect.gen(function* () {
  const seen: Array<unknown> = []
  const host = yield* Bridger.make({ config: ({ id }) => id === "fails" ? Effect.fail("s3cret") : id === "hangs" ? Effect.never : id === "absent" ? Effect.succeed(undefined) : Effect.die("s3cret"), timeouts: { build: "5 seconds" } })
  for (const id of ["fails", "dies", "hangs", "absent"]) yield* host.install(configured(id, seen), { onFailure: "report" })
  // What the compiler refuses of a plugin that it knows, a loader may still bring.
  const refused: Record<string, string> = {}, loader = (plugin: Plugin.Any, config: unknown) => Effect.map(Effect.flip(host.install(plugin, { config })), (error) => { refused[plugin.id] = `${error._tag} ${error.message}` })
  yield* loader(configured("bad", seen), { port: "s3cret" })
  const quoting = Schema.String.check(Schema.makeFilter((value) => `bad ${value}`))
  yield* loader({ ...configured("quotes", seen), config: Schema.Struct({ key: quoting }) }, { key: "s3cret" })
  yield* loader({ ...configured("whole", seen), config: Schema.Number }, "s3cret")
  const provided = yield* Bridger.make({ config: ConfigProvider.fromUnknown({ p: { port: "s3cret", key: "s3cret" } }) })
  yield* provided.install(configured("p", seen), { onFailure: "report" })
  yield* settle
  yield* TestClock.adjust("5 seconds")
  const s = yield* host.awaitIdle(), other = yield* provided.awaitIdle()
  expect(Object.fromEntries(s.plugins.map(({ id }) => [id, failureOf(s, id)?.message]))).toEqual({
    fails: "the source failed", dies: "the source failed", hangs: "the source did not answer in 5000 ms", absent: noConfig
  })
  // What a call brings has to fit before anything is installed.
  expect(refused).toEqual({ bad: "ConfigInvalid the configuration of plugin bad is refused: port: Expected number; key: Missing key", quotes: "ConfigInvalid the configuration of plugin quotes is refused: key: Expected <filter>", whole: "ConfigInvalid the configuration of plugin whole is refused: the value: Expected number" })
  expect(failureOf(other, "p")).toMatchObject({ phase: "activation", code: "ConfigInvalid", message: matching(/^p\.port: /) })
  const empty = yield* Bridger.make({ config: ConfigProvider.fromUnknown({}) })
  yield* empty.install(configured("p", seen), { onFailure: "report" })
  expect(failureOf(yield* empty.awaitIdle(), "p")).toMatchObject({ code: "ConfigInvalid", message: noConfig })
  const events = yield* provided.events.pipe(Stream.takeUntil((e) => e.type === "state-changed"), Stream.runCollect)
  expect(events.map((e) => e.type)).toEqual(["plugin-installed", "build-started", "config-rejected", "build-finished", "state-changed"])
  expect(JSON.stringify([s, other, events])).not.toContain("s3cret")
  expect(seen).toEqual([])
}))

it.effect("BEH-BR-097: a plugin without configuration still gets the service, with no value and no changes", () => Effect.gen(function* () {
  let seen: unknown
  const host = yield* Bridger.make()
  yield* host.install(Plugin.fromLayer({ id: "p", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
    const config = yield* Plugin.Config<void>()
    seen = [config.config, yield* config.current, yield* Stream.runCollect(config.changes)]
  }))))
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
  const { host, close } = yield* closable({ base: Bridger.base({ provides: [C], build: Layer.effect(C, Effect.acquireRelease(Effect.succeed("base"), () => Effect.sync(() => { log.push("base closed") }))) }) })
  yield* host.install(Plugin.fromLayer({ id: "a", requires: [C], provides: [A] }, () => service(A, "a", C)))
  yield* host.install(Plugin.fromLayer({ id: "b", requires: [A], provides: [B] }, () => service(B, "b", A)))
  yield* host.install(Plugin.fromLayer({ id: "waits", requires: [Context.Service<"none", string>("none")], provides: [] }, () => noop))
  yield* host.install({ ...a, id: "off" }, { disabled: true })
  expect((yield* host.awaitIdle()).plugins[0]).toMatchObject({ id: "a", providerIds: ["base"] })
  const waiting = yield* Effect.forkChild(Effect.flip((yield* host.install(Plugin.fromLayer({ id: "waits2", requires: [Context.Service<"none", string>("none")], provides: [] }, () => noop))).requireActive()))
  yield* settle
  yield* close
  expect(log).toEqual(["b closed, had a", "a closed, had base", "base closed"])
  expect((yield* host.snapshot).plugins).toEqual([])
  expect(yield* Fiber.join(waiting)).toMatchObject({ _tag: "NotActive", plugins: [{ id: "waits2", state: "waiting" }] })
  expect(yield* Effect.flip(host.install(a))).toMatchObject({ _tag: "HostClosed" })
  expect(yield* Effect.flip(host.awaitIdle())).toMatchObject({ _tag: "HostClosed" })
}))

it.effect("BEH-BR-039, 105: a build that runs when the host closes is interrupted at once; a queued one never begins", () => Effect.gen(function* () {
  const log: Array<string> = []
  const { host, close } = yield* closable({ limits: { concurrency: 2 } })
  const good = yield* Deferred.make<void, string>(), bad = yield* Deferred.make<void, string>()
  const handle = yield* host.install(slow("good", good, log), { onFailure: "report" })
  yield* host.install(slow("bad", bad, log), { onFailure: "report" })
  yield* host.install(slow("queued", good, log), { onFailure: "report" })
  yield* settle
  const idle = yield* Effect.forkChild(Effect.flip(host.awaitIdle()))
  const seen: Array<string | undefined> = []
  const reader = yield* Effect.forkChild(Stream.runForEach(host.changes, (x) => Effect.sync(() => { seen.push(states(x)["good"]) })))
  yield* close
  yield* Fiber.join(reader)
  expect(seen).not.toContain("active")
  expect(log.toSorted()).toEqual(["bad began", "bad closed", "good began", "good closed"])
  expect((yield* host.snapshot).plugins).toEqual([])
  expect(yield* handle.state).toBe("uninstalled")
  expect(yield* Fiber.join(idle)).toMatchObject({ _tag: "HostClosed" })
}))

it.effect("BEH-BR-046, 105: a plugin whose cleanup fails or hangs stays visible as failed, and does not hold up the host for ever", () => Effect.gen(function* () {
  yield* plants("fibers")
  const closes = (id: string, finalizer: Effect.Effect<void>, closeTimeout?: Plugin.Any["closeTimeout"]) => Plugin.fromLayer({
    id, requires: [], provides: [], ...(closeTimeout !== undefined && { closeTimeout })
  }, () => Layer.effectDiscard(Effect.addFinalizer(() => finalizer)))
  const { host, close } = yield* closable({ timeouts: { close: "2 seconds" } })
  yield* host.install(closes("dies", Effect.die("disk full")))
  yield* host.install(closes("hangs", Effect.never))
  yield* host.install(closes("patient", Effect.sleep("5 seconds"), "forever"))
  yield* host.install(Plugin.fromLayer({ id: "leaked", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.andThen(Effect.addFinalizer(() => Effect.die("x")), Effect.fail("y")))), { onFailure: "report" })
  yield* host.awaitIdle({ everyRealm: true })
  const closing = yield* Effect.forkChild(close)
  yield* settle
  expect((yield* host.snapshot).plugins).toContainEqual({ id: "patient", realm: "default", ...shown([], []), state: "stopping", reason: "shutdown", next: "gone", parked: false })
  yield* TestClock.adjust("5 seconds")
  yield* Fiber.join(closing)
  const s = yield* host.snapshot
  expect(states(s)).toEqual({ dies: "failed", hangs: "failed", leaked: "failed" })
  expect(failureOf(s, "dies")).toEqual({ phase: "cleanup", code: "CleanupFailed", message: "disk full", causes: [{ message: "disk full" }] })
  expect(failureOf(s, "hangs")).toEqual({ phase: "cleanup", code: "CleanupFailed", message: "a finalizer is still running after 2000 ms", causes: [{ message: "a finalizer is still running after 2000 ms" }] })
}))

// ---- events and inspect (behaviour 13)
const eventsOf = (host: Bridger.Host) => Stream.runCollect(host.events)
const brief = ({ type, ...e }: HostEvent) => [type, "plugin" in e ? e.plugin.id : "", ..."to" in e ? [`${e.from}>${e.to}`, e.trigger] : "state" in e ? [e.state] : "outcome" in e ? [e.outcome] : []].join(" ")

it.effect("BEH-BR-114, 115: every transition is told in order, also to a subscriber that comes after the close", () => Effect.gen(function* () {
  const { host, close } = yield* closable()
  const live = yield* Effect.forkChild(eventsOf(host))
  yield* settle
  yield* host.install(b)
  yield* host.install(a, { onFailure: "report" })
  yield* host.install(Plugin.fromLayer({ id: "bad", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.fail("broken"))), { onFailure: "report" })
  yield* host.awaitIdle({ everyRealm: true })
  yield* close
  const events = yield* Fiber.join(live)
  expect(events.map(brief)).toEqual([
    "plugin-installed b waiting", "plugin-installed a starting", "build-started a", "plugin-installed bad starting", "build-started bad",
    "build-finished a success", "state-changed a starting>active system", "state-changed b waiting>starting provider-return", "build-started b",
    "build-finished bad failure", "state-changed bad starting>failed system", "build-finished b success", "state-changed b starting>active system",
    "state-changed b active>stopping shutdown", "state-changed a active>stopping shutdown", "plugin-removed bad", "plugin-removed b", "plugin-removed a", "closed "
  ])
  expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i + 1))
  expect(events[0]).toEqual({ type: "plugin-installed", hostId: the(events[0]).hostId, seq: 1, timestamp: "1970-01-01T00:00:00.000Z", revision: 1, plugin: { id: "b", realm: "default" }, state: "waiting" })
  expect(events[7]).toMatchObject({ causeSeq: 7, activation: 3, revision: the(events[6]).revision })
  expect(events[10]).toMatchObject({ activation: 2, failure: { phase: "build", code: "BuildFailed", message: "broken" } })
  expect(events[13]).toMatchObject({ reason: "shutdown", activation: 3 })
  expect(events[16]).toMatchObject({ activation: 3 })
  expect(yield* eventsOf(host)).toEqual(events)
  expect(yield* Schema.decodeUnknownEffect(Schema.Array(HostEvent))(JSON.parse(JSON.stringify(events)))).toEqual(events)
}))

it.effect("BEH-BR-114: events folded by revision give the states of every snapshot", () => Effect.gen(function* () {
  const { host, close } = yield* closable({ limits: { concurrency: 1 } })
  const snapshots: Array<HostSnapshot> = []
  const reader = yield* Effect.forkChild(Stream.runForEach(host.changes, (s) => Effect.sync(() => { snapshots.push(s) })))
  yield* settle
  const stuck = Plugin.fromLayer({ id: "stuck", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.addFinalizer(() => Effect.die("disk full"))))
  for (const plugin of [c, b, stuck, a]) { yield* host.install(plugin); yield* settle }
  yield* host.install({ ...a, id: "off" }, { disabled: true })
  yield* host.awaitIdle()
  yield* close
  yield* Fiber.join(reader)
  const events = yield* eventsOf(host)
  for (const snapshot of snapshots) {
    const folded: Record<string, string> = {}
    for (const e of events.filter((x) => x.revision <= snapshot.revision)) {
      if (e.type === "plugin-installed") folded[e.plugin.id] = e.state
      else if (e.type === "state-changed") { expect(folded[e.plugin.id]).toBe(e.from); folded[e.plugin.id] = e.to }
      else if (e.type === "plugin-removed") delete folded[e.plugin.id]
    }
    expect(folded).toEqual(states(snapshot))
  }
  expect(states(the(snapshots.at(-1)))).toEqual({ stuck: "failed" })
  expect(events.at(-1)?.type).toBe("closed")
}))

it.effect("BEH-BR-115: a subscriber that falls behind, or comes late, sees its loss in seq and never holds up the host", () => Effect.gen(function* () {
  const { host, close } = yield* closable({ limits: { eventBuffer: 4 } })
  const gate = yield* Deferred.make<void>(), seen: Array<number> = []
  const reader = yield* Effect.forkChild(Stream.runForEach(host.events, (e) => Effect.andThen(Effect.sync(() => { seen.push(e.seq) }), Deferred.await(gate))))
  yield* settle
  yield* host.install(b)
  yield* settle
  for (let i = 0; i < 5; i++) yield* host.install({ ...a, id: `off${i}` }, { disabled: true })
  yield* close
  const late = (yield* eventsOf(host)).map((e) => e.seq)
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(reader)
  expect(late).toEqual([10, 11, 12, 13])
  expect(seen).toEqual([1, 10, 11, 12, 13])
}))

it.effect("BEH-BR-114: a failed build is reported before its cleanup ends, and a timed-out one as interrupted", () => Effect.gen(function* () {
  const host = yield* Bridger.make({ timeouts: { build: "5 seconds" } })
  const outcome = (id: string) => host.events.pipe(Stream.filter((e) => e.type === "build-finished" && e.plugin.id === id), Stream.runHead, Effect.map((e) => e._tag === "Some" ? e.value : undefined))
  yield* host.install(slow("slow", yield* Deferred.make<void, string>()), { onFailure: "report" })
  yield* settle
  yield* TestClock.adjust("5 seconds")
  expect(yield* outcome("slow")).toMatchObject({ outcome: "interrupted", durationMs: 5000, activation: 1 })
  expect(yield* host.plugin("slow").inspect).toMatchObject({ state: "failed", lastBuildMs: 5000 })
  const before = (yield* host.snapshot).revision
  yield* host.install(Plugin.fromLayer({ id: "p", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.fail("x"))), { onFailure: "report" })
  expect(yield* outcome("p")).toMatchObject({ outcome: "failure", revision: before + 1 })
}))

it.effect("BEH-BR-120: a plugin that waits too long is reported once, with what it misses, and one that starts in time is not", () => Effect.gen(function* () {
  const { host, close } = yield* closable({ limits: { stallWarning: "10 seconds" } })
  const quiet = yield* closable({ limits: { stallWarning: "never" } })
  yield* quiet.host.install(b)
  yield* host.install(b)
  yield* host.install(Plugin.fromLayer({ id: "stuck", requires: [C], provides: [] }, () => noop))
  yield* TestClock.adjust("9 seconds")
  yield* host.install(a)
  const { revision } = yield* host.awaitIdle({ everyRealm: true })
  yield* TestClock.adjust("60 seconds")
  expect((yield* host.snapshot).revision).toBe(revision)
  yield* close
  yield* quiet.close
  const stalls = (yield* eventsOf(host)).filter((e) => e.type === "plugin-stalled")
  expect(stalls).toMatchObject([{ plugin: { id: "stuck", realm: "default" }, missingServiceIds: ["test/C"], waitsFor: [{ serviceId: "test/C" }], revision, timestamp: "1970-01-01T00:00:10.000Z" }])
  expect((yield* eventsOf(quiet.host)).map((e) => e.type)).not.toContain("plugin-stalled")
}))

it.effect("BEH-BR-120: closing the host ends the watch over plugins that wait", () => Effect.gen(function* () {
  const { host, close } = yield* closable({ limits: { stallWarning: "10 seconds" } })
  const gate = yield* Deferred.make<void, string>()
  yield* host.install(b)
  yield* host.install(slow("slow", gate), { onFailure: "report" })
  yield* settle
  const closing = yield* Effect.forkChild(close)
  yield* settle
  yield* TestClock.adjust("20 seconds") // the host is still closing: it waits for the build
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(closing)
  const types = (yield* eventsOf(host)).map((e) => e.type)
  expect(types).toContain("plugin-removed")
  expect(types).not.toContain("plugin-stalled")
}))

it.effect("BEH-BR-118: inspect describes one plugin at one revision, by id or by record", () => Effect.gen(function* () {
  const { host, close } = yield* closable()
  yield* host.install({ ...b, optional: [C] })
  const handle = yield* host.install(a)
  const { revision } = yield* host.awaitIdle({ everyRealm: true })
  const seen = yield* host.plugin("b").inspect
  expect(seen).toEqual({ id: "b", realm: "default", revision, state: "active", activation: 2, health: "unknown", providerIds: [{ id: "a", realm: "default", activation: 1 }], ...ids(["test/A"], ["test/B"], ["test/C"]), leases: 0, holders: [], parked: false, configFrom: "none", interceptions: [], children: [], listeners: [], contributions: [], resources: [], registries: [], contracts: { requires: [], provides: [] }, whenAvailable: [], background: [], lastBuildMs: 0, allowChildren: true, mandatoryServiceIds: [] })
  expect(yield* Schema.decodeUnknownEffect(PluginInspection)(JSON.parse(JSON.stringify(seen)))).toEqual(seen)
  expect(handle).toMatchObject({ id: "a", realm: "default" })
  expect(yield* host.plugin(handle).inspect).toMatchObject({ id: "a", state: "active" })
  expect(yield* Effect.flip(host.plugin("nobody").inspect)).toMatchObject({ _tag: "UnknownPlugin", id: "nobody", realm: "default" })
  expect(yield* Effect.flip(host.plugin({ id: "a", realm: "other" }).inspect)).toMatchObject({ _tag: "UnknownPlugin", realm: "other" })
  yield* host.install(Plugin.fromLayer({ id: "waits", requires: [C], provides: [] }, () => noop))
  expect(yield* host.plugin("waits").inspect).not.toHaveProperty("lastBuildMs")
  // Why it does not run, as its entry in the snapshot says it.
  yield* host.install(Plugin.fromLayer({ id: "bad", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.fail("disk on fire"))), { onFailure: "report" })
  const { plugins } = yield* host.awaitIdle({ everyRealm: true }), told = [yield* host.plugin("waits").inspect, yield* host.plugin("bad").inspect]
  expect(told).toMatchObject([{ state: "waiting", missingServiceIds: ["test/C"] }, { state: "failed", failure: { phase: "build", message: "disk on fire" } }])
  for (const x of told) expect(x).toMatchObject(the(plugins.find((p) => p.id === x.id)))
  yield* close
  expect(yield* Effect.flip(host.plugin("a").inspect)).toMatchObject({ _tag: "HostClosed" })
}))
