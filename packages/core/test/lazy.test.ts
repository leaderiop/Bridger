// A plugin that is installed by its manifest: what starts it, how its code comes, and when it goes back (references/core behaviour 27).
import { describe, expect } from "@effect/vitest"
import { Context, Deferred, Effect, Fiber, Layer, Option, References, Schema, Stream, type Scope } from "effect"
import { IdGenerator, Annotation, Bridger, Broker, Contract, ContributionRegistry, Event, Extensible, HostLink, Plugin, type EventBus, type Host, type HostEvent, type Manifest } from "../src/index.js"
import { closable, logged, problemOf, heldIds, A, B, C, D, audit, brief, by, entry, errorOf, fingerprints, fork, gate, holding, id, installed, next, pass, recorder, service, settle, states, the, untyped } from "./support.js"
import { it } from "./watched.js"

const Ping = Event.emit<number>("test/ping")
type Fields = Partial<Manifest.PluginManifest>
const manifestOf = (def: Plugin.Any, fields: Fields = {}): Manifest.PluginManifest => {
  const ids = (keys: Plugin.Keys) => keys.map(({ key }) => ({ serviceId: key }))
  return { manifestVersion: 1, id: def.id, version: "1.0.0", provides: ids(def.provides), requires: ids(def.requires), ...(def.optional && { optional: ids(def.optional) }), ...fields }
}
/** `def` by its manifest alone; `loads` counts how often its code came. */
const lazily = (def: Plugin.Any, { load = (code) => Effect.succeed(code), manifest, ...options }: Partial<Omit<Plugin.LazyOptions, "manifest" | "load">> & { readonly manifest?: Fields; readonly load?: (code: Plugin.Any) => Plugin.LazyOptions["load"] } = {}) => {
  const count = { loads: 0 }, meta = { version: "1.0.0", ...(options.digest !== undefined && { digest: options.digest }) }
  return Object.assign(count, { plugin: Plugin.lazy({ ...options, manifest: manifestOf(def, manifest), load: Effect.suspend(() => { count.loads++; return load({ ...def, meta }) }) }) })
}
const listening = (heard: Array<unknown>, name = "ear", listen: (n: number) => Effect.Effect<void> = () => Effect.void) => Plugin.fromLayer({
  id: name, requires: [Bridger.Events], provides: []
}, () => Layer.effectDiscard(Effect.gen(function* () {
    yield* (yield* Bridger.Events).on(Ping, (n) => Effect.andThen(Effect.sync(() => { heard.push(n) }), listen(n)))
  })))
const PING: Manifest.LazyTrigger = { _tag: "OnEvent", eventId: "test/ping" }, forA: Manifest.LazyTrigger = { _tag: "OnService", serviceId: "test/A" }
const told = (events: Array<HostEvent>) => Effect.map(next(events), (all) => all.map((e) => e.type === "held-event-dropped" ? `dropped ${e.plugin.id} ${e.event} ${e.reason}` : brief(e)))

describe("BEH-BR-244: dormant", () => {
  it.effect("an installed lazy plugin runs nothing, and holds what it would provide", () => Effect.gen(function* () {
    const a = lazily(service("a", A, []), { manifest: { description: "It does a", contributions: [{ registry: "menu", id: "x" }], activation: [PING, forA] } }), { host } = yield* installed([])
    yield* host.install(a.plugin)
    yield* host.awaitIdle({ everyRealm: true })
    expect(yield* entry(host, "a")).toEqual({
      id: "a", realm: "default", provides: ["test/A"], requires: [], optional: [], allowChildren: true, mandatoryServiceIds: [], state: "dormant", lazy: { loaded: false }, meta: { version: "1.0.0", description: "It does a" },
      triggers: [forA, { _tag: "OnContribution", registry: "menu", id: "x" }, PING]
    })
    expect([(yield* host.snapshot).availableServiceIds.includes("test/A"), a.loads]).toEqual([false, 0])
    expect((yield* errorOf(host.install(service("other", A, []))))).toMatchObject({ _tag: "DuplicateProvider" })
    expect((yield* host.plugin("a").inspect).manifest).toBe(a.plugin.manifest)
    expect(yield* errorOf(host.use(A, Effect.succeed))).toMatchObject({ _tag: "ServiceUnavailable" })
    expect(a.loads).toBe(0)
  }))
  it.effect("its contracts and its place in a cycle are checked by its manifest", () => Effect.gen(function* () {
    const { host } = yield* installed([])
    yield* host.install(lazily(service("a", A, [B])).plugin)
    expect(yield* errorOf(host.install(lazily(service("b", B, [A])).plugin))).toMatchObject({ _tag: "DependencyCycle" })
    const Port = Contract.make(class extends Context.Service<{ readonly _: unique symbol }, { readonly go: (x: string) => Effect.Effect<string> }>()("test/Port@1") {}, { version: "1.3.0", methods: { go: Contract.method({ payload: Schema.String, success: Schema.String }) } })
    yield* host.install(Plugin.lazy({ manifest: { ...manifestOf(service("p", C, [])), provides: [{ serviceId: "test/Port@1", version: "1.2.0", methods: ["go"] }] }, load: Effect.never }))
    expect(yield* errorOf(host.install(Plugin.fromLayer({ id: "u", requires: [Port.range("^1.3")], provides: [] }, () => Layer.empty)))).toMatchObject({ _tag: "IncompatibleContract", dependent: id("u") })
  }))
  it.effect("another plugin cannot mount one, nor install one", () => Effect.gen(function* () {
    const kid = lazily(service("kid", B, [])).plugin, seen: Array<unknown> = []
    const app = Plugin.fromLayer({ id: "app", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
      const { mount } = yield* Plugin.Runtime
      seen.push(yield* errorOf(Effect.scoped(mount(untyped<Plugin.Any>(kid)))))
    })))
    yield* installed([app])
    expect(seen).toMatchObject([{ _tag: "InvalidDefinition", reason: "a child cannot be lazy" }])
  }))
  it.effect("a child may have a manifest, which knows it by its own name", () => Effect.gen(function* () {
    const kid = { ...service("kid", B, []), meta: { version: "1.0.0" } }, seen: Array<unknown> = []
    const app = Plugin.fromLayer({ id: "app", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
      const { mount } = yield* Plugin.Runtime
      for (const bad of [untyped<Plugin.Any>(lazily(kid, { manifest: untyped<Fields>({ provides: 1 }) }).plugin), { ...kid, manifest: manifestOf(kid, { id: "app/kid" }) }]) seen.push(yield* errorOf(Effect.scoped(mount(bad))))
      yield* mount({ ...kid, manifest: manifestOf(kid) })
    }))), { host } = yield* installed([app])
    expect(seen).toMatchObject([{ reason: "manifest: provides is missing, or not what it should be" }, { reason: "manifest: id is not that of the definition" }])
    expect(yield* entry(host, "app/kid")).toMatchObject({ state: "active" })
  }))
})

describe("BEH-BR-245: what wakes one", () => {
  it.effect("a plugin that requires it, whichever comes first; a dormant one that does so, only once it is woken itself", () => Effect.gen(function* () {
    const [a, b, c] = [lazily(service("a", A, [])), lazily(service("b", B, [A])), lazily(service("c", C, [B]))], { host } = yield* installed([]), events = yield* recorder(host)
    for (const { plugin } of [a, b, c]) yield* host.install(plugin)
    yield* host.awaitIdle()
    expect(states(yield* host.snapshot)).toEqual({ a: "dormant", b: "dormant", c: "dormant" })
    yield* told(events)
    yield* host.install(service("d", D, [C]))
    yield* host.awaitIdle()
    expect(states(yield* host.snapshot)).toEqual({ a: "active", b: "active", c: "active", d: "active" })
    expect((yield* told(events)).slice(0, 8)).toEqual([
      "plugin-installed d", "plugin-triggered c", "dormant>waiting c system", "plugin-triggered b", "dormant>waiting b system", "plugin-triggered a", "dormant>starting a system", "build-started a"
    ])
    expect([a.loads, b.loads, c.loads]).toEqual([1, 1, 1])
  }))
  it.effect("one that comes after what requires it", () => Effect.gen(function* () {
    const { host } = yield* installed([service("b", B, [A])]), a = lazily(service("a", A, []))
    yield* host.install(a.plugin)
    yield* host.awaitIdle()
    expect(states(yield* host.snapshot)).toEqual({ a: "active", b: "active" })
  }))
  it.effect("nothing else does", () => Effect.gen(function* () {
    const a = lazily(service("a", A, [])), { host } = yield* installed([]), handle = yield* host.install(a.plugin)
    yield* host.install(Plugin.fromLayer({ id: "o", requires: [], provides: [], optional: [A] }, () => Layer.effectDiscard(Plugin.Optional(A))))
    yield* host.install(service("off", B, [A]), { disabled: true })
    const calls: ReadonlyArray<Effect.Effect<unknown, unknown>> = [host.use(A, Effect.succeed), Effect.scoped(host.lease({ a: A })), host.plugin("a").restart(), host.plugin("a").retry(), host.plugin("a").enable()]
    for (const call of calls) yield* Effect.exit(call)
    const waiting = yield* fork(handle.requireActive({ timeout: "1 second" }))
    yield* pass("1 second")
    expect(yield* Fiber.join(waiting)).toMatchObject({ _tag: "Failure" })
    expect([states(yield* host.snapshot), a.loads]).toEqual([{ a: "dormant", o: "active", off: "disabled" }, 0])
    yield* host.plugin("off").enable()
    yield* host.awaitIdle()
    expect(states(yield* host.snapshot)).toEqual({ a: "active", o: "active", off: "active" })
  }))
  it.effect("wake, by a service, a contribution or an event, in the realm that is meant", () => Effect.gen(function* () {
    const { host } = yield* installed([]), shop = yield* host.realms.open("shop", { isolate: [A, B, C] })
    const contributions = [{ registry: "menu", id: "x" }], here = lazily(service("a", A, []), { manifest: { contributions } }), there = lazily(service("a", A, []), { manifest: { contributions, activation: [PING] } })
    yield* host.install(here.plugin)
    yield* shop.install(there.plugin)
    expect(yield* host.wake({ _tag: "OnContribution", registry: "menu", id: "y" })).toEqual({ triggered: [] })
    expect(yield* host.wake({ _tag: "OnContribution", registry: "other", id: "x" })).toEqual({ triggered: [] })
    expect(yield* host.wake(PING)).toEqual({ triggered: [] })
    expect(yield* host.wake({ _tag: "OnContribution", registry: "menu", id: "x" })).toEqual({ triggered: [id("a")] })
    expect(yield* host.wake(forA)).toEqual({ triggered: [] })
    expect(yield* host.link.wake(PING, { realm: "shop" })).toEqual({ triggered: [{ id: "a", realm: "shop" }] })
    expect(yield* errorOf(host.link.wake(PING, { realm: "none" }))).toMatchObject({ _tag: "UnknownRealm", id: "none" })
    yield* host.awaitIdle({ everyRealm: true })
    expect([here.loads, there.loads]).toEqual([1, 1])
    // A service that is not isolated is the same one for every realm.
    yield* host.install(lazily(service("d", D, [])).plugin)
    expect(yield* shop.wake({ _tag: "OnService", serviceId: "test/D" })).toEqual({ triggered: [id("d")] })
  }))
  it.effect("wake acts in the realm of who calls it", () => Effect.gen(function* () {
    const { host } = yield* installed([]), acme = yield* host.realms.open("acme", { isolate: [A] })
    const here = lazily(service("a", A, [])), there = lazily(service("a", A, []))
    yield* host.install(here.plugin)
    yield* acme.install(there.plugin)
    // Both ways that a plugin has: the host that it requires, and the link that a helper reads.
    const waker = (name: string, wake: (host: Host) => Effect.Effect<unknown, unknown>) => Plugin.fromLayer({ id: name, requires: [Bridger.Host], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Bridger.Host, wake)))
    yield* acme.install(waker("by-host", (host) => host.wake(forA)))
    yield* host.awaitIdle({ everyRealm: true })
    expect([here.loads, there.loads]).toEqual([0, 1])
    yield* acme.plugin("a").remove()
    yield* acme.install(there.plugin)
    yield* acme.install(waker("by-link", (host) => host.link.wake(forA)))
    yield* host.awaitIdle({ everyRealm: true })
    expect([here.loads, there.loads]).toEqual([0, 2])
    yield* acme.plugin("a").remove()
    yield* acme.plugin("by-host").remove()
    yield* acme.plugin("by-link").remove()
    yield* Effect.flatMap(host.realms.get("acme"), (it) => it.retire())
    expect(yield* errorOf(acme.wake(forA))).toMatchObject({ _tag: "UnknownRealm", id: "acme" })
  }))
  it.effect("a closed host wakes nobody and lists nothing", () => Effect.gen(function* () {
    const a = lazily(service("a", A, [])), { close, host } = yield* installed([])
    yield* host.install(a.plugin)
    const report = yield* host.shutdown()
    yield* close
    expect([report.stopped, report.failed, report.forced]).toEqual([[], [], []])
    expect([yield* errorOf(host.wake(forA)), yield* errorOf(host.link.declaredContributions("menu"))]).toMatchObject([{ _tag: "HostClosed" }, { _tag: "HostClosed" }])
    expect(a.loads).toBe(0)
  }))
})

describe("BEH-BR-246: the load", () => {
  const woken = (given: Parameters<typeof lazily>[1], options?: Bridger.BridgerOptions) => Effect.gen(function* () {
    const a = lazily(service("a", A, []), given), { host } = yield* installed([], options)
    yield* host.install(a.plugin)
    yield* host.wake(forA)
    return { a, host }
  })
  const failed = (host: Bridger.Host) => Effect.map(Effect.andThen(host.awaitIdle(), entry(host, "a")), (x) => x?.state === "failed" ? `${x.failure.phase} ${x.failure.code}: ${x.failure.message}` : x?.state)

  it.effect("is part of the build, and shows", () => Effect.gen(function* () {
    const gate = yield* Deferred.make<void>(), { a, host } = yield* woken({ load: (code) => Effect.as(Deferred.await(gate), code) })
    yield* settle
    expect(yield* entry(host, "a")).toMatchObject({ state: "starting", phase: "loading", lazy: { loaded: false } })
    yield* Deferred.succeed(gate, undefined)
    yield* host.awaitIdle()
    expect(yield* entry(host, "a")).toMatchObject({ state: "active", lazy: { loaded: true } })
    // Its code stays there for the next start.
    yield* host.plugin("a").restart()
    yield* host.plugin("a").disable()
    yield* host.plugin("a").enable()
    yield* host.awaitIdle()
    expect([yield* entry(host, "a"), a.loads]).toMatchObject([{ state: "active" }, 1])
  }))
  it.effect("is over once the build itself runs", () => Effect.gen(function* () {
    const { host } = yield* woken({ load: (code) => Effect.succeed({ ...code, build: Layer.effect(A, Effect.never) }) })
    yield* settle
    expect(yield* entry(host, "a")).toMatchObject({ state: "starting", phase: "building", lazy: { loaded: true } })
  }))
  const other = service("a", B, [])
  const cases: ReadonlyArray<readonly [string, NonNullable<Parameters<typeof lazily>[1]>, string]> = [
    ["fails", { load: () => Effect.fail("secret") }, "load LoadFailed: the load failed: the log has the reason"],
    ["dies", { load: () => Effect.die("secret") }, "load LoadFailed: the load died: the log has the reason"],
    ["throws", { load: () => { throw new Error("secret") } }, "load LoadFailed: the load died: the log has the reason"],
    ["is interrupted", { load: () => Effect.interrupt }, "load LoadFailed: the load was interrupted"],
    ["gives nothing, as a module without such an export does", { load: () => Effect.promise(async () => untyped<{ readonly plugin: Plugin.Any }>({}).plugin) }, "load InvalidDefinition: load gave undefined, not a plugin: is the name of the export right?"],
    ["gives another plugin", { load: (code) => Effect.succeed({ ...code, id: "b" }) }, "load ManifestMismatch: the loaded definition is not what its manifest says: id"],
    ["gives another version", { load: (code) => Effect.succeed({ ...code, meta: { version: "2.0.0" } }) }, "load ManifestMismatch: the loaded definition is not what its manifest says: version"],
    ["gives another digest", { digest: "sha-1", load: (code) => Effect.succeed({ ...code, meta: { version: "1.0.0", digest: "sha-2" } }) }, "load ManifestMismatch: the loaded definition is not what its manifest says: digest"],
    ["gives a digest that nobody knew", { load: (code) => Effect.succeed({ ...code, meta: { version: "1.0.0", digest: "sha-2" } }) }, "load ManifestMismatch: the loaded definition is not what its manifest says: digest"],
    ["gives other services", { load: (code) => Effect.succeed({ ...code, provides: other.provides, build: other.build }) }, "load ManifestMismatch: the loaded definition is not what its manifest says: provides"],
    ["gives another lazy plugin", { load: () => Effect.succeed(Object.assign({}, other, lazily(other).plugin)) }, "load ManifestMismatch: the loaded definition is not what its manifest says: lazy"],
    ["gives what is no definition", { load: (code) => Effect.succeed({ ...code, volatile: ["x"] }) }, "load InvalidDefinition: volatile is declared without config"]
  ]
  for (const [what, given, expected] of cases) it.effect(`leaves the plugin failed when it ${what}, until it is tried again`, () => Effect.gen(function* () {
    const { a, host } = yield* woken(given)
    expect(yield* failed(host)).toBe(expected)
    expect([a.loads, yield* host.wake(forA), (yield* host.snapshot).availableServiceIds.includes("test/A")]).toEqual([1, { triggered: [] }, false])
    yield* host.plugin("a").retry({ onFailure: "report" })
    expect([yield* failed(host), a.loads]).toEqual([expected, 2])
  }))
  it.effect("shares the time of the build", () => Effect.gen(function* () {
    const { host } = yield* woken({ load: () => Effect.never }, { timeouts: { build: "5 seconds" } })
    yield* pass("5 seconds")
    expect(yield* failed(host)).toBe("load LoadFailed: the load took longer than 5000 ms")
  }))
  it.effect("does not come again when only the build has failed", () => Effect.gen(function* () {
    let builds = 0
    const a = lazily(Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.suspend(() => ++builds === 1 ? Effect.fail("no") : Effect.succeed("a"))))), { host } = yield* installed([])
    yield* host.install(a.plugin)
    yield* host.wake(forA)
    expect(yield* failed(host)).toContain("build BuildFailed")
    yield* host.plugin("a").retry()
    expect([yield* failed(host), a.loads, builds]).toEqual(["active", 1, 2])
  }))
  it.effect("an operation that comes meanwhile waits for it", () => Effect.gen(function* () {
    const gate = yield* Deferred.make<void>(), { host } = yield* woken({ load: (code) => Effect.as(Deferred.await(gate), code) })
    yield* settle
    const off = yield* fork(host.plugin("a").disable())
    expect(off.pollUnsafe()).toBeUndefined()
    yield* Deferred.succeed(gate, undefined)
    yield* Fiber.join(off)
    expect(yield* entry(host, "a")).toMatchObject({ state: "disabled", lazy: { loaded: true } })
  }))
})

describe("BEH-BR-247: operations on one that is dormant", () => {
  const Size = Schema.Struct({ size: Schema.FiniteFromString })
  const sized = (seen: Array<unknown>) => Plugin.fromLayer({ id: "a", requires: [], provides: [A], config: Size }, () => Layer.effect(A, Effect.gen(function* () {
    seen.push(yield* (yield* Plugin.Config<typeof Size.Type>()).current)
    return "a"
  })))
  it.effect("each comes to what the table says", () => Effect.gen(function* () {
    const { host } = yield* installed([]), a = lazily(service("a", A, []))
    const at = Effect.map(entry(host, "a"), (x) => x?.state)
    yield* host.install(a.plugin)
    expect(yield* errorOf(host.install(a.plugin))).toMatchObject({ _tag: "DuplicatePlugin" })
    for (const call of [host.plugin("a").retry(), host.plugin("a").restart(), host.plugin("a").enable()]) yield* call
    expect([yield* errorOf(host.plugin("a").abort()), yield* errorOf(host.plugin("a").retryCleanup())]).toMatchObject([{ pending: "not-parked" }, { pending: "not-cleanup-failed" }])
    expect(yield* at).toBe("dormant")
    yield* host.plugin("a").disable()
    expect(yield* at).toBe("disabled")
    yield* host.plugin("a").enable()
    expect(yield* at).toBe("dormant")
    yield* host.plugin(lazily(service("a", B, [])).plugin).replace(lazily(service("a", B, [])).plugin, { configFrom: "source" })
    expect([yield* at, the(yield* entry(host, "a")).provides]).toEqual(["dormant", ["test/B"]])
    yield* host.plugin("a").replace(service("a", A, []), { configFrom: "source" })
    yield* host.awaitIdle()
    expect(yield* at).toBe("active")
    yield* host.plugin(a.plugin).replace(a.plugin, { configFrom: "source" })
    yield* host.awaitIdle()
    expect(yield* entry(host, "a")).toMatchObject({ state: "dormant", lazy: { loaded: false } })
    yield* host.plugin("a").remove()
    expect([yield* at, a.loads]).toEqual([undefined, 0])
  }))
  it.effect("one that runs says that it will be dormant when it is replaced by one", () => Effect.gen(function* () {
    const slow = yield* Deferred.make<void>(), { host } = yield* installed([service("a", A, [], [], Deferred.await(slow))])
    const replacing = yield* fork(host.plugin(lazily(service("a", A, [])).plugin).replace(lazily(service("a", A, [])).plugin, { configFrom: "source" }))
    expect(yield* entry(host, "a")).toMatchObject({ state: "stopping", reason: "replace", next: "dormant" })
    yield* Deferred.succeed(slow, undefined)
    yield* Fiber.join(replacing)
    expect(yield* entry(host, "a")).toMatchObject({ state: "dormant" })
  }))
  it.effect("a value is kept as it was given until the code is there to read it", () => Effect.gen(function* () {
    const { records, wired } = audit(), { selected, stamped } = fingerprints(), seen: Array<unknown> = [], a = lazily(sized(seen), { manifest: { config: { schema: {} } } })
    const { host } = yield* installed([]).pipe(wired, stamped)
    yield* host.install(a.plugin)
    yield* host.plugin("a").reconfigure({ config: { size: "many", more: 1 } })
    expect([selected.at(-1)?.form, selected.at(-1)?.paths, records.at(-1)?.configChange?.paths]).toEqual(["raw", ["size", "more"], ["size", "more"]])
    yield* host.wake(forA)
    yield* host.awaitIdle()
    expect(yield* entry(host, "a")).toMatchObject({ state: "failed", failure: { phase: "activation", code: "ConfigInvalid" }, lazy: { loaded: true } })
    // Now that the schema is known, what does not fit is refused at once.
    expect(yield* errorOf(host.plugin("a").reconfigure({ config: { size: "many" } }))).toMatchObject({ _tag: "ConfigInvalid" })
    yield* host.plugin("a").reconfigure({ config: { size: "3" } })
    yield* host.awaitIdle()
    expect([seen, a.loads]).toEqual([[{ size: 3 }], 1])
  }))
})

describe("BEH-BR-248: reconcile, gate and records", () => {
  it.effect("a list of lazy plugins loads nothing, and tells versions apart by their digests", () => Effect.gen(function* () {
    const { host } = yield* installed([]), one = lazily(service("a", A, []), { digest: "sha-1" }), same = lazily(service("a", A, []), { digest: "sha-1", idle: "1 hour" }), other = lazily(service("a", A, []), { digest: "sha-2" })
    expect(yield* host.reconcile("default", [{ plugin: one.plugin }], { onFailure: "report" })).toMatchObject({ installed: [id("a")] })
    expect(yield* host.reconcile("default", [{ plugin: same.plugin }], { onFailure: "report" })).toMatchObject({ unchanged: [id("a")] })
    expect(yield* host.reconcile("default", [{ plugin: other.plugin }], { onFailure: "report" })).toMatchObject({ replaced: [id("a")] })
    expect([one.loads, same.loads, other.loads, states(yield* host.snapshot)]).toEqual([0, 0, 0, { a: "dormant" }])
  }))
  it.effect("the gate sees the manifests, and no record has them", () => Effect.gen(function* () {
    const { asked, guarded } = gate(), { records, wired } = audit(), { host } = yield* installed([]).pipe(guarded, wired), a = lazily(service("a", A, [])).plugin, b = lazily(service("a", A, []), { manifest: { description: "new" } }).plugin
    yield* host.install(a)
    yield* host.plugin(b).replace(b, { configFrom: "source" })
    yield* host.plugin("a").disable()
    expect(asked.map((x) => [x.operation, x.definition?.manifest === (x.operation === "install" ? a : b).manifest, x.previousManifest])).toEqual([["install", true, undefined], ["replace", true, a.manifest], ["disable", true, undefined]])
    expect(asked[0]).not.toHaveProperty("previousManifest")
    expect(records.filter((x) => JSON.stringify(x).includes("manifestVersion"))).toEqual([])
  }))
  it.effect("each start follows from the record of what caused it", () => Effect.gen(function* () {
    const { records, wired } = audit(), { host } = yield* installed([]).pipe(wired)
    yield* host.install(lazily(service("a", A, [])).plugin)
    yield* host.install(lazily(service("b", B, [A])).plugin)
    yield* settle
    records.length = 0
    yield* host.install(service("c", C, [B]), by("req"))
    yield* host.awaitIdle()
    yield* settle
    const cause = (x: (typeof records)[number]) => { const of = records.find((y) => y.recordId === x.causationId); return of && `${of.operation} ${of.target?.id}` }
    expect(records.filter((x) => x.phase === "system").map((x) => [`${x.operation} ${x.target?.id}`, cause(x), x.before?.state, x.after?.state, x.correlationId])).toEqual([
      ["lazy-triggered b", "install c", "dormant", "waiting", "req"], ["lazy-triggered a", "lazy-triggered b", "dormant", "starting", "req"],
      ["system-start a", "lazy-triggered a", "starting", "active", "req"], ["system-start b", "lazy-triggered b", "starting", "active", "req"], ["system-start c", expect.anything(), "starting", "active", "req"]
    ])
    expect(records.filter((x) => x.operation === "lazy-triggered").map((x) => x.trigger)).toEqual([{ _tag: "OnService", serviceId: "test/B" }, forA])
  }))
  it.effect("a wake is a root, with the correlation that it is given", () => Effect.gen(function* () {
    const { records, wired } = audit(), { host } = yield* installed([]).pipe(wired)
    yield* host.install(lazily(service("a", A, []), { load: () => Effect.fail("no") }).plugin)
    yield* settle
    records.length = 0
    yield* host.wake(forA, { context: { correlationId: "w-1" } })
    yield* host.awaitIdle()
    yield* settle
    expect(records.map((x) => [x.operation, x.correlationId, x.causationId, x.after?.state])).toEqual([["lazy-triggered", "w-1", undefined, "starting"], ["system-start", "w-1", records[0]?.recordId, "failed"]])
  }))
})

describe("BEH-BR-250: what is declared", () => {
  it.effect("is read from the manifests of all, in order, and loads nothing", () => Effect.gen(function* () {
    const { host } = yield* installed([]), shop = yield* host.realms.open("aisle", { isolate: [A, B, C, D] }), target = { deep: [1] }
    const with_ = (...ids: ReadonlyArray<string>) => ({ manifest: { contributions: [...ids.map((x) => ({ registry: "hooks", id: x, role: "veto" as const, target })), { registry: "other", id: "z" }] } })
    const a = lazily(service("a", A, []), with_("2", "1")), b = lazily(service("b", B, []), { ...with_("x"), load: () => Effect.fail("no") }), c = lazily(service("c", C, [D]), with_("x"))
    yield* host.install(c.plugin)
    yield* host.install(b.plugin)
    yield* host.install(a.plugin)
    yield* shop.install(a.plugin)
    yield* host.wake({ _tag: "OnService", serviceId: "test/C" })
    yield* host.wake({ _tag: "OnService", serviceId: "test/B" })
    yield* host.awaitIdle({ everyRealm: true })
    const listed = Effect.map(host.link.declaredContributions("hooks"), (all) => all.map((x) => `${x.owner.realm} ${x.owner.id} ${x.id} ${x.status}`))
    expect(yield* listed).toEqual(["aisle a 1 dormant", "aisle a 2 dormant", "default a 1 dormant", "default a 2 dormant", "default b x load-failed", "default c x waking"])
    expect((yield* host.link.declaredContributions("hooks"))[0]).toEqual({ registry: "hooks", id: "1", role: "veto", target, owner: { id: "a", realm: "aisle" }, status: "dormant" })
    yield* host.plugin("a").disable()
    yield* shop.plugin("a").remove()
    yield* host.wake(forA)
    expect((yield* listed).slice(0, 2)).toEqual(["default a 1 inactive", "default a 2 inactive"])
    yield* host.plugin("a").enable()
    yield* host.wake(forA)
    yield* host.awaitIdle({ everyRealm: true })
    expect(yield* listed).toEqual(["default a 1 active", "default a 2 active", "default b x load-failed", "default c x waking"])
  }))
  it.effect("code that the host runs has its link; other code has none, and `none` declares nothing", () => Effect.gen(function* () {
    const seen: Array<[string, boolean | undefined]> = [], { host } = yield* installed([])
    const look = (where: string) => Effect.map(HostLink.reference, (x) => { seen.push([where, Option.isSome(x) ? x.value.hostId === host.link.hostId && x.value.hostId !== undefined : undefined]) })
    yield* host.install(lazily(Plugin.fromLayer({ id: "a", requires: [Bridger.Events], provides: [A] }, () => Layer.effect(A, Effect.gen(function* () {
      yield* look("build")
      yield* Effect.addFinalizer(() => look("finalizer"))
      yield* (yield* Plugin.Runtime).background("look", look("background"))
      yield* (yield* Bridger.Events).on(Ping, () => look("listener"))
      return "a"
    }))), { load: (code) => Effect.as(look("load"), code) }).plugin)
    yield* host.wake(forA)
    yield* host.awaitIdle()
    yield* settle
    yield* host.use(A, () => look("use"))
    yield* host.install(Plugin.fromLayer({ id: "e", requires: [Bridger.Events], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Bridger.Events, (bus) => bus.emit(Ping, 1)))))
    yield* host.awaitIdle()
    yield* host.plugin("a").remove()
    yield* look("outside")
    expect(seen).toEqual([["load", true], ["build", true], ["background", true], ["use", true], ["listener", true], ["finalizer", true], ["outside", undefined]])
    expect([HostLink.none.hostId, yield* HostLink.none.wake(forA), yield* HostLink.none.declaredContributions("menu")]).toEqual([undefined, { triggered: [] }, []])
  }))
})

/** A host with a way to dispatch, and `ear` waiting for the event. */
const hearing = (given: Parameters<typeof lazily>[1] = {}, listen?: (n: number) => Effect.Effect<void>) => Effect.gen(function* () {
  const heard: Array<unknown> = [], ear = lazily(listening(heard, "ear", listen), { ...given, manifest: { activation: [PING], ...given.manifest } })
  let bus: EventBus | undefined
  const mouth = Plugin.fromLayer({ id: "mouth", requires: [Bridger.Events], provides: [] }, () => Layer.effectDiscard(Effect.map(Bridger.Events, (x) => { bus = x })))
  const { host } = yield* installed([mouth])
  yield* host.install(ear.plugin)
  const events = yield* recorder(host)
  return { host, ear, heard, events, emit: (n: number) => the(bus).emit(Ping, n), bus: the(bus) }
})

describe("BEH-BR-251: the event that wakes a plugin", () => {
  it.effect("reaches it once, and only that one", () => Effect.gen(function* () {
    const gate = yield* Deferred.make<void>(), { ear, emit, events, heard, host } = yield* hearing({ load: (code) => Effect.as(Deferred.await(gate), code) })
    yield* host.install(lazily(service("a", A, []), { manifest: { activation: [{ _tag: "OnEvent", eventId: "test/pong" }] } }).plugin)
    yield* told(events)
    yield* emit(1)
    yield* settle
    yield* emit(2)
    expect([yield* told(events), heard]).toEqual([["plugin-triggered ear", "dormant>starting ear system", "build-started ear"], []])
    yield* Deferred.succeed(gate, undefined)
    yield* host.awaitIdle()
    yield* settle
    expect([heard, ear.loads]).toEqual([[1], 1])
    yield* emit(3)
    yield* settle
    expect(heard).toEqual([1, 3])
    yield* host.plugin("ear").disable()
    expect((yield* told(events)).filter((x) => x.startsWith("dropped"))).toEqual([])
  }))
  it.effect("reaches no listener that has heard it already, and holds nothing of whoever sent it", () => Effect.gen(function* () {
    const heard: Array<unknown> = [], first: Array<unknown> = [], { emit, host } = yield* hearing({ load: () => Effect.succeed({ ...Plugin.fromLayer({ id: "ear", requires: [Bridger.Events], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Bridger.Events, (bus) => bus.on(Ping, () => Effect.map(heldIds, (x) => { heard.push(x) }))))), meta: { version: "1.0.0" } }) })
    yield* host.install(listening(first, "other"))
    yield* host.install(service("a", A, []))
    yield* host.awaitIdle()
    yield* host.use(A, () => emit(1))
    yield* host.awaitIdle()
    yield* settle
    expect([first, heard]).toEqual([[1], [["ear"]]])
  }))
  it.effect("does not reach a listener under another key of its id, which is reported", () => Effect.gen(function* () {
    const heard: Array<unknown> = [], Other = Event.emit<string>("test/ping")
    const ear = Plugin.fromLayer({ id: "ear", requires: [Bridger.Events], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Bridger.Events, (events) => events.on(Other, (x) => Effect.sync(() => { heard.push(x) })))))
    const { emit, events, host } = yield* hearing({ load: ({ meta }) => Effect.succeed({ ...ear, ...(meta && { meta }) }) })
    yield* emit(1)
    yield* host.awaitIdle()
    yield* settle
    expect((yield* host.plugin("ear").inspect).listeners).toMatchObject([{ event: "test/ping" }])
    expect(heard).toEqual([])
    expect((yield* told(events)).filter((x) => x.startsWith("listener-failed"))).toEqual(["listener-failed ear"])
  }))
  it.effect("of a dispatch that waits is asked for its answer too, once", () => Effect.gen(function* () {
    const heard: Array<number> = [], Sum = Event.parallel<number, string, never>("test/sum"), { bus, host } = yield* hearing()
    yield* host.install(lazily(Plugin.fromLayer({ id: "sum", requires: [Bridger.Events], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Bridger.Events, (events) => events.on(Sum, (n) => Effect.sync(() => { heard.push(n); return "late" }))))), { manifest: { activation: [{ _tag: "OnEvent", eventId: "test/sum" }] } }).plugin)
    expect(yield* bus.parallel(Sum, 5)).toEqual(["late"])
    yield* settle
    expect(heard).toEqual([5])
  }))
  const May = Event.check<number, string>("test/may")
  const ruling = (fields: Parameters<typeof lazily>[1] = {}) => lazily(Plugin.fromLayer({ id: "rule", requires: [Bridger.Events], provides: [], listens: [May] }, () => Layer.effectDiscard(Effect.flatMap(Bridger.Events, (events) => events.on(May, () => Effect.fail("no"))))), { manifest: { listens: [May.id], activation: [{ _tag: "OnEvent", eventId: "test/may" }] }, ...fields }).plugin
  it.effect("a rule that sleeps refuses the first dispatch as it does the next", () => Effect.gen(function* () {
    const { bus, host } = yield* hearing()
    yield* host.install(ruling())
    expect(yield* Effect.flip(bus.check(May, 1))).toBe("no")
    expect(yield* Effect.flip(bus.check(May, 1))).toBe("no")
  }))
  // What `Manifest.of` gives for a plugin that is nothing but a rule.
  it.effect("BEH-BR-244, 245: a manifest with nothing but `listens` is enough to start it", () => Effect.gen(function* () {
    const { bus, host } = yield* hearing(), rule = ruling({ manifest: { listens: [May.id] } })
    yield* host.install(rule)
    expect(yield* entry(host, "rule")).toMatchObject({ state: "dormant", triggers: [{ _tag: "OnEvent", eventId: May.id }] })
    expect(yield* Effect.flip(bus.check(May, 1))).toBe("no")
  }))
  it.effect("BEH-BR-245: an `emit` passes over one that has the event only in `listens`, and `wake` starts it", () => Effect.gen(function* () {
    const heard: Array<unknown> = [], ear: Plugin.Any = { ...listening(heard, "quiet"), listens: [Ping] }, { emit, host } = yield* hearing()
    yield* host.install(lazily(ear, { manifest: { listens: [Ping.id] } }).plugin)
    yield* emit(1)
    yield* settle
    expect(yield* entry(host, "quiet")).toMatchObject({ state: "dormant", triggers: [PING] })
    expect(yield* host.wake(PING)).toEqual({ triggered: [id("quiet")] })
    yield* host.requireActive(["quiet"])
    yield* emit(2)
    yield* settle
    expect(heard).toEqual([2])
  }))
  it.effect("BEH-BR-246: of a manifest with nothing but `listens` the code has to have the same", () => Effect.gen(function* () {
    const { bus, host } = yield* hearing()
    yield* host.install(ruling({ manifest: { listens: [May.id] }, load: (code) => Effect.succeed({ ...code, listens: [] }) }))
    expect(yield* Effect.flip(bus.check(May, 1))).toMatchObject({ _tag: "RuleMissing", plugins: [{ id: "rule", state: "failed", failure: { phase: "load", message: "the loaded definition is not what its manifest says: listens" } }] })
  }))
  it.effect("BEH-BR-244: shows each of its triggers once, those of `listens` last", () => Effect.gen(function* () {
    const { host } = yield* hearing()
    yield* host.install(ruling({ manifest: { listens: [May.id, Ping.id], activation: [PING] } }))
    expect(yield* entry(host, "rule")).toMatchObject({ triggers: [PING, { _tag: "OnEvent", eventId: May.id }] })
  }))
  it.effect("a rule that cannot start lets nothing pass, and holds up nobody", () => Effect.gen(function* () {
    const { bus, host } = yield* hearing()
    yield* host.install(ruling({ load: () => Effect.fail("gone") }))
    expect(yield* Effect.flip(bus.check(May, 1))).toMatchObject({ _tag: "RuleMissing", plugins: [{ id: "rule", state: "failed" }] })
    expect(states(yield* host.snapshot)).toMatchObject({ rule: "failed" })
  }))
  it.effect("a rule that can start only after the caller refuses it, with a warning", () => Effect.gen(function* () {
    const refused: Array<unknown> = [], { layer, lines } = logged(), { bus, host } = yield* hearing(), gated = lazily(Plugin.fromLayer({ id: "rule", requires: [Bridger.Events, A], provides: [], listens: [May] }, () => Layer.effectDiscard(Effect.flatMap(Bridger.Events, (events) => events.on(May, () => Effect.fail("no"))))), { manifest: { listens: [May.id], activation: [{ _tag: "OnEvent", eventId: "test/may" }] } })
    yield* host.install(gated.plugin)
    // The rule waits for the service whose build asks.
    yield* host.install(Plugin.fromLayer({ id: "a", requires: [Bridger.Events], provides: [A] }, () => Layer.effect(A, Effect.flatMap(Bridger.Events, (events) => Effect.as(Effect.provide(Effect.catch(events.check(May, 1), (error) => Effect.sync(() => { refused.push(error) })), layer), "a")))))
    // Unless it says that it can do without: then the rule comes up after it.
    expect(refused).toMatchObject([{ _tag: "RuleMissing", plugins: [{ id: "rule" }] }])
    yield* host.requireActive(["a", "rule"])
    expect(lines.join()).toContain("plugin rule does not hear this dispatch of test/may")
    expect(yield* Effect.flip(bus.check(May, 1))).toBe("no")
  }))
  const drops: ReadonlyArray<readonly [string, Parameters<typeof lazily>[1], (host: Bridger.Host) => Effect.Effect<unknown, unknown>]> = [
    ["no-listener", { load: (code) => Effect.succeed({ ...code, build: Layer.empty }) }, () => Effect.void],
    ["activation-failed", { load: () => Effect.fail("no") }, () => Effect.void],
    ["activation-failed", { load: () => Effect.delay(Effect.fail("no"), "1 second") }, (host) => Effect.andThen(fork(host.plugin("ear").disable()), pass("1 second"))],
    ["ended", { load: (code) => Effect.delay(Effect.succeed(code), "1 second") }, (host) => Effect.andThen(fork(host.plugin("ear").disable()), pass("1 second"))],
    ["ended", { load: (code) => Effect.delay(Effect.succeed(code), "1 second") }, (host) => Effect.andThen(fork(host.plugin("ear").restart()), pass("1 second"))],
    ["ended", { load: (code) => Effect.delay(Effect.succeed(code), "1 second") }, (host) => Effect.andThen(fork(host.shutdown()), pass("1 second"))],
    ["timeout", { load: () => Effect.never, holdTimeout: "2 seconds" }, () => pass("2 seconds")]
  ]
  for (const [i, [reason, given, then]] of drops.entries()) it.effect(`is dropped once when it cannot be delivered: ${reason} (${i})`, () => Effect.gen(function* () {
    const { emit, events, heard, host } = yield* hearing(given)
    yield* emit(1)
    yield* settle
    yield* then(host)
    yield* settle
    expect((yield* told(events)).filter((x) => x.startsWith("dropped"))).toEqual([`dropped ear test/ping ${reason}`])
    yield* pass("2 minutes")
    expect([(yield* told(events)).filter((x) => x.startsWith("dropped")), heard]).toEqual([[], []])
  }))
  for (const end of ["remove", "disable", "restart", "shutdown"] as const) it.effect(`reaches a plugin that is told to stop as soon as it is active, and the stop waits for it: ${end}`, () => Effect.gen(function* () {
    const slow = yield* Deferred.make<void>(), heard: Array<number> = [], { emit, events, host } = yield* hearing({ load: () => Effect.succeed({ ...listening(heard, "ear", () => Deferred.await(slow)), meta: { version: "1.0.0" } }) })
    // Asks in the step in which the state shows, before anything that this change has begun can run.
    const ending = yield* fork(host.changes.pipe(
      Stream.filter(({ plugins }) => plugins.some((x) => x.id === "ear" && x.state === "active")), Stream.take(1), Stream.runDrain,
      Effect.andThen(end === "shutdown" ? host.shutdown() : host.plugin("ear")[end]()), Effect.provideService(References.MaxOpsBeforeYield, 1_000_000)))
    yield* Effect.provideService(emit(1), References.MaxOpsBeforeYield, 1)
    // The build yields after each step.
    yield* Effect.replicateEffect(settle, 20)
    expect([heard, ending.pollUnsafe()]).toEqual([[1], undefined])
    yield* Deferred.succeed(slow, undefined)
    yield* Fiber.join(ending)
    yield* settle
    expect([heard, (yield* told(events)).filter((x) => x.startsWith("dropped") || x.startsWith("listener"))]).toEqual([[1], []])
  }))
  for (const [name, options, then] of [["waits for its turn, and a stop waits with it", { serialised: true }, [2, 1]], ["is told of when the listener is at its bound, and holds up no stop", { maxInFlight: 1 }, [2]]] as const) it.effect(name, () => Effect.gen(function* () {
    const slow = yield* Deferred.make<void>(), building = yield* Deferred.make<void>(), heard: Array<number> = []
    const { emit, events, host } = yield* hearing({ load: () => Effect.succeed({ ...Plugin.fromLayer({ id: "ear", requires: [Bridger.Events], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
      yield* (yield* Bridger.Events).on(Ping, (n) => Effect.andThen(Effect.sync(() => { heard.push(n) }), n === 2 ? Deferred.await(slow) : Effect.void), options)
      yield* Deferred.await(building)
    }))), meta: { version: "1.0.0" } }) })
    yield* emit(1)
    yield* settle
    yield* emit(2)
    yield* Deferred.succeed(building, undefined)
    yield* host.awaitIdle()
    const removing = yield* fork(host.plugin("ear").remove())
    expect([heard, removing.pollUnsafe()]).toEqual([[2], undefined])
    yield* Deferred.succeed(slow, undefined)
    yield* Fiber.join(removing)
    expect(heard).toEqual(then)
    expect((yield* told(events)).filter((x) => x.startsWith("dropped") || x.startsWith("listener"))).toEqual("maxInFlight" in options ? ["listener-overflow ear", "listener-overflow ear"] : [])
  }))
  it.effect("is dropped when what waits for a provider is removed or replaced", () => Effect.gen(function* () {
    for (const end of ["remove", "disable", "replace"] as const) {
      const heard: Array<unknown> = [], ear: Plugin.Any = { ...listening(heard), requires: [Bridger.Events, A] }, { events, emit, host } = yield* hearing({ load: () => Effect.succeed(ear) })
      yield* host.plugin(lazily(ear, { manifest: { activation: [PING] } }).plugin).replace(lazily(ear, { manifest: { activation: [PING] } }).plugin, { configFrom: "source" })
      yield* emit(1)
      yield* settle
      expect(yield* entry(host, "ear")).toMatchObject({ state: "waiting" })
      yield* end === "remove" ? host.plugin("ear").remove() : end === "disable" ? host.plugin("ear").disable() : host.plugin(lazily(ear, { manifest: { activation: [PING] } }).plugin).replace(lazily(ear, { manifest: { activation: [PING] } }).plugin, { configFrom: "source" })
      expect((yield* told(events)).filter((x) => x.startsWith("dropped"))).toEqual(["dropped ear test/ping ended"])
      if (end === "replace") expect(yield* entry(host, "ear")).toMatchObject({ state: "dormant" })
    }
  }))
  it.effect("keeps the annotations that go with events, and shows its content nowhere", () => Effect.gen(function* () {
    const heard: Array<unknown> = [], { records, wired } = audit(), told_: Array<HostEvent> = []
    const label = (id: string, flows: ReadonlyArray<"events" | "gate">) => Annotation.key(id, { schema: Schema.String, combine: (_, b) => b, monotonic: false, flows }), Tag = label("app/tag", ["events"]), Note = label("app/note", ["gate"])
    const { host } = yield* installed([]).pipe(wired)
    yield* host.install(lazily(Plugin.fromLayer({ id: "ear", requires: [Bridger.Events], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Bridger.Events, (bus) => bus.on(Ping, (n) => Effect.map(Annotation.current, (x) => { heard.push([n, x.get(Tag), x.get(Note)]) }))))), { manifest: { activation: [PING] } }).plugin)
    const events = yield* recorder(host)
    yield* host.install(Plugin.fromLayer({ id: "mouth", requires: [Bridger.Events], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Bridger.Events, (bus) => bus.emit(Ping, 987654).pipe(Annotation.add(Tag, "t-secret"), Annotation.add(Note, "n"))))))
    yield* host.awaitIdle()
    yield* settle
    told_.push(...events)
    expect(heard).toEqual([[987654, Option.some("t-secret"), Option.none()]])
    expect(JSON.stringify([records, told_, yield* host.snapshot, yield* host.plugin("ear").inspect])).not.toMatch(/987654|t-secret/)
  }))
})

describe("BEH-BR-252: an idle return", () => {
  const idle = (log: Array<string> = [], given: Parameters<typeof lazily>[1] = {}, onClose?: Effect.Effect<void>) => Effect.gen(function* () {
    const { records, wired } = audit(), a = lazily(service("a", A, [], log, onClose), { idle: "10 seconds", ...given }), { host } = yield* installed([]).pipe(wired)
    yield* host.install(a.plugin)
    yield* host.wake(forA)
    yield* host.awaitIdle()
    yield* settle
    records.length = 0
    return { a, host, records, events: yield* recorder(host), at: Effect.map(entry(host, "a"), (x) => x?.state) }
  })
  it.effect("ends the plugin when nothing has needed it for so long, and gives its code back", () => Effect.gen(function* () {
    const log: Array<string> = [], { a, at, events, host, records } = yield* idle(log)
    yield* pass("9999 millis")
    expect(yield* at).toBe("active")
    yield* pass("1 millis")
    expect(yield* entry(host, "a")).toMatchObject({ state: "dormant", lazy: { loaded: false } })
    expect(log).toEqual(["a closed"])
    expect(yield* told(events)).toEqual(["active>stopping a system", "stopping>dormant a system", "plugin-idled a"])
    expect(records).toMatchObject([{ operation: "lazy-idle", phase: "system", before: { state: "active" }, after: { state: "dormant" }, actor: { kind: "system" } }])
    expect(records[0]).not.toHaveProperty("causationId")
    expect(yield* host.wake(forA)).toEqual({ triggered: [id("a")] })
    yield* host.awaitIdle()
    expect([yield* at, a.loads]).toEqual(["active", 2])
    yield* pass("10 seconds")
    expect(yield* at).toBe("dormant")
  }))
  it.effect("does not come while it is in use, and its time begins anew", () => Effect.gen(function* () {
    const { at, host } = yield* idle(), gate = yield* Deferred.make<void>()
    yield* pass("6 seconds")
    yield* holding(host, A, gate)
    yield* pass("25 seconds")
    yield* Deferred.succeed(gate, undefined)
    yield* pass("9 seconds")
    expect(yield* at).toBe("active")
    // One that needs it, even one that has failed or waits for more, and not one that is off.
    yield* host.install(service("b", B, [A, D]))
    yield* pass("30 seconds")
    expect(states(yield* host.snapshot)).toEqual({ a: "active", b: "waiting" })
    yield* host.plugin("b").disable()
    yield* pass("9 seconds")
    expect(yield* at).toBe("active")
    yield* pass("1 second")
    expect(yield* at).toBe("dormant")
  }))
  it.effect("waits for its listeners and its children", () => Effect.gen(function* () {
    const { emit, host } = yield* hearing({ idle: "10 seconds" }, () => Effect.sleep("30 seconds")), at = Effect.map(entry(host, "ear"), (x) => x?.state)
    yield* emit(1)
    yield* pass("39 seconds")
    expect(yield* at).toBe("active")
    yield* pass("1 second")
    expect(yield* at).toBe("dormant")
    const kids = yield* Deferred.make<void>()
    const app = lazily(Plugin.fromLayer({ id: "app", requires: [], provides: [A] }, () => Layer.effect(A, Effect.gen(function* () {
      const { background, mount } = yield* Plugin.Runtime
      yield* background("kids", Effect.scoped(Effect.andThen(mount(service("kid", B, [])), Deferred.await(kids))).pipe(Effect.ignore))
      return "a"
    }))), { idle: "10 seconds", manifest: { mounts: ["kid"] } }), up = Effect.map(entry(host, "app"), (x) => x?.state)
    yield* host.install(app.plugin)
    yield* host.wake(forA)
    yield* pass("25 seconds")
    expect(yield* up).toBe("active")
    yield* Deferred.succeed(kids, undefined)
    yield* pass("9 seconds")
    expect(yield* up).toBe("active")
    yield* pass("1 second")
    expect(yield* up).toBe("dormant")
  }))
  it.effect("keeps the first trigger that comes meanwhile, and starts again with it", () => Effect.gen(function* () {
    const slow = yield* Deferred.make<void>(), { a, at, events, host, records } = yield* idle([], { manifest: { contributions: [{ registry: "menu", id: "x" }] } }, Deferred.await(slow))
    yield* pass("10 seconds")
    expect(yield* entry(host, "a")).toMatchObject({ state: "stopping", reason: "idle", next: "dormant" })
    expect(yield* host.link.declaredContributions("menu")).toMatchObject([{ status: "idling" }])
    expect(yield* errorOf(host.install(service("x", A, [])))).toMatchObject({ _tag: "DuplicateProvider" })
    expect(yield* host.wake(forA, { context: { correlationId: "w" } })).toEqual({ triggered: [] })
    yield* host.install(service("b", B, [A]), { onFailure: "report" })
    yield* Deferred.succeed(slow, undefined)
    yield* host.awaitIdle()
    yield* settle
    expect([yield* at, a.loads]).toEqual(["active", 2])
    expect((yield* told(events)).filter((x) => x.endsWith(" a") || x.includes(" a "))).toEqual(["active>stopping a system", "stopping>dormant a system", "plugin-idled a", "plugin-triggered a", "dormant>starting a system", "build-started a", "build-finished a success", "starting>active a system"])
    expect(records.filter((x) => x.target?.id === "a").map((x) => [x.operation, x.before?.state, x.after?.state, x.correlationId === "w"])).toEqual([["lazy-idle", "active", "dormant", false], ["lazy-triggered", "dormant", "starting", true], ["system-start", "starting", "active", true]])
  }))
  it.effect("that ends as something requires the plugin is followed by a start which names that as its cause", () => Effect.gen(function* () {
    const slow = yield* Deferred.make<void>(), { host, records } = yield* idle([], {}, Deferred.await(slow))
    yield* pass("10 seconds")
    yield* host.install(service("b", B, [A]), { onFailure: "report" })
    yield* Deferred.succeed(slow, undefined)
    yield* host.awaitIdle()
    yield* settle
    const install = the(records.find((x) => x.operation === "install" && x.target?.id === "b"))
    expect(records.find((x) => x.operation === "lazy-triggered")).toMatchObject({ causationId: install.recordId, trigger: forA })
  }))
  it.effect("sees at the last moment that somebody has come, or was there", () => Effect.gen(function* () {
    let slow: Deferred.Deferred<void> | undefined, n = 0
    const ids = Effect.suspend(() => { const gate = slow; slow = undefined; return Effect.as(gate ? Deferred.await(gate) : Effect.void, `id-${++n}`) })
    const a = lazily(service("a", A, []), { idle: "10 seconds" }), { host } = yield* installed([]).pipe(Effect.provideService(IdGenerator, { next: ids })), at = Effect.map(entry(host, "a"), (x) => x?.state)
    yield* host.install(a.plugin)
    yield* host.wake(forA)
    yield* host.awaitIdle()
    const deciding = Effect.gen(function* () { const gate = yield* Deferred.make<void>(); slow = gate; yield* pass("10 seconds"); return gate })
    const one = yield* deciding, gate = yield* Deferred.make<void>()
    yield* holding(host, A, gate)
    yield* settle
    yield* Deferred.succeed(one, undefined)
    yield* settle
    expect(yield* at).toBe("active")
    yield* Deferred.succeed(gate, undefined)
    yield* settle
    // It looks again when the time is up that it sleeps for while it is used.
    const two = yield* deciding
    yield* host.use(A, () => Effect.void)
    yield* Deferred.succeed(two, undefined)
    yield* settle
    expect(yield* at).toBe("active")
    yield* pass("10 seconds")
    expect(yield* at).toBe("dormant")
  }))
  it.effect("takes no trigger any more once the host closes", () => Effect.gen(function* () {
    const { emit, events, host } = yield* hearing({ idle: "10 seconds", load: (code) => Effect.succeed({ ...code, build: Layer.merge(code.build, Layer.effectDiscard(Effect.addFinalizer(() => Effect.sleep("5 seconds")))) }) })
    yield* host.wake(PING)
    yield* pass("10 seconds")
    const closing = yield* fork(host.shutdown())
    yield* emit(1)
    yield* settle
    yield* pass("5 seconds")
    yield* Fiber.join(closing)
    expect((yield* told(events)).filter((x) => x.startsWith("dropped") || x.startsWith("plugin-triggered"))).toEqual(["plugin-triggered ear"])
  }))
  it.effect("an operation waits for it, and meets a dormant plugin", () => Effect.gen(function* () {
    const slow = yield* Deferred.make<void>(), { a, at, host } = yield* idle([], {}, Deferred.await(slow))
    yield* pass("10 seconds")
    const again = yield* fork(host.plugin("a").restart())
    expect(again.pollUnsafe()).toBeUndefined()
    yield* Deferred.succeed(slow, undefined)
    yield* Fiber.join(again)
    expect([yield* at, a.loads]).toEqual(["dormant", 1])
  }))
  it.effect("that cannot clean up fails, drops what was kept, and is no return", () => Effect.gen(function* () {
    const slow = yield* Deferred.make<void>(), { events, host, records } = yield* idle([], {}, Effect.andThen(Deferred.await(slow), Effect.die("stuck")))
    yield* pass("10 seconds")
    yield* host.wake(forA)
    yield* Deferred.succeed(slow, undefined)
    yield* host.awaitIdle()
    yield* settle
    expect(yield* entry(host, "a")).toMatchObject({ state: "failed", failure: { phase: "cleanup" }, lazy: { loaded: true } })
    expect(yield* told(events)).toEqual(["active>stopping a system", "stopping>failed a system"])
    expect(records).toMatchObject([{ operation: "system-stop", after: { state: "failed" } }])
    expect(records[0]).not.toHaveProperty("causationId")
  }))
  it.effect("holds the event that comes meanwhile", () => Effect.gen(function* () {
    const { emit, heard, host } = yield* hearing({ idle: "10 seconds", load: (code) => Effect.succeed({ ...code, build: Layer.merge(code.build, Layer.effectDiscard(Effect.addFinalizer(() => Effect.sleep("5 seconds")))) }) })
    yield* emit(1)
    yield* pass("10 seconds")
    expect(yield* entry(host, "ear")).toMatchObject({ state: "stopping" })
    yield* emit(2)
    yield* emit(3)
    yield* pass("5 seconds")
    expect(heard).toEqual([1, 2])
  }))
  it.effect("the time that an event is kept is its own, and not that of an earlier one", () => Effect.gen(function* () {
    let loads = 0
    const { emit, events, host } = yield* hearing({ idle: "10 seconds", holdTimeout: "20 seconds", load: (code) => ++loads === 1 ? Effect.succeed(code) : Effect.never }), drops = Effect.map(told(events), (all) => all.filter((x) => x.startsWith("dropped")))
    yield* emit(1)
    yield* pass("15 seconds")
    expect(yield* entry(host, "ear")).toMatchObject({ state: "dormant" })
    yield* emit(2)
    yield* pass("19 seconds")
    expect(yield* drops).toEqual([])
    yield* pass("1 second")
    expect(yield* drops).toEqual(["dropped ear test/ping timeout"])
  }))
})

it.effect("BEH-BR-253: the record of what woke a plugin names the plugin that asked, and only that record", () => Effect.gen(function* () {
  const { records, wired } = audit(), selves: Array<Plugin.RuntimeShape["asSelf"]> = [], heard: Array<unknown> = []
  const caller = Plugin.fromLayer({ id: "caller", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.map(Plugin.Runtime, ({ asSelf }) => { selves.push(asSelf) })))
  const a = lazily(service("a", A, []), { manifest: { activation: [forA] } }), b = lazily(service("b", B, [A]), { manifest: { activation: [{ _tag: "OnService", serviceId: "test/B" }] } }), ear = lazily(listening(heard), { manifest: { activation: [PING] } })
  const { host } = yield* wired(installed([caller])), asSelf = the(selves[0])
  for (const { plugin } of [a, b, ear]) yield* host.install(plugin)
  const woken = Effect.map(next(records), (all) => all.flatMap((r) => r.operation === "lazy-triggered" ? [[r.target?.id, r.onBehalfOf?.id, r.actor.id]] : []))
  yield* next(records)
  yield* asSelf(host.wake({ _tag: "OnService", serviceId: "test/B" }))
  yield* host.awaitIdle()
  expect(yield* woken).toEqual([["b", "caller", "bridger:system"], ["a", undefined, "bridger:system"]])
  yield* asSelf(host.use(Bridger.Events, (events) => events.emit(Ping, 1)))
  yield* host.awaitIdle()
  expect([yield* woken, heard]).toEqual([[["ear", "caller", "bridger:system"]], [1]])
}))

it.effect("BEH-BR-168, 250: an extension and an implementation whose plugin sleeps count, also after it was idle", () => Effect.gen(function* () {
  class Prices extends Context.Service<Prices, { readonly of: (n: number) => Effect.Effect<number> }>()("test/Prices") {}
  class Pay extends Context.Service<Pay, { readonly pay: (n: number) => Effect.Effect<string>; readonly fast: (n: number) => Effect.Effect<string> }>()("test/Pay@1") {}
  const method = Contract.method({ payload: Schema.Number, success: Schema.String }), PayC = Contract.make(Pay, { version: "1.1.0", methods: { pay: method, fast: method } })
  const prices = yield* Extensible.make(Prices, () => ({ of: Effect.succeed }), { name: "prices" }), pays = yield* Broker.make(ContributionRegistry.pointOf(PayC, { accepts: "^1.0" }), { unavailable: Effect.die })
  const sleeper = (id: string, registry: string, add: Effect.Effect<void, unknown, Scope.Scope>) => Plugin.lazy({
    manifest: { manifestVersion: 1, id, version: "1.0.0", provides: [], requires: [], contributions: [{ registry, id }] }, idle: "1 minute",
    load: Effect.succeed(Plugin.define({ id, meta: { version: "1.0.0" } }, () => add))
  })
  const { host } = yield* closable(), seen = <A, E>(ask: Effect.Effect<A, E>) => host.use(Bridger.Events, () => ask)
  yield* host.install(sleeper("tax", "prices", prices.registry.add("tax", { of: (next, n) => Effect.map(next(n), (x) => x * 1.2) })))
  yield* host.install(sleeper("bank", "test/Pay/implementations@1", pays.registry.add("bank", { pay: (n) => Effect.succeed(`bank ${n}`), fast: (n) => Effect.succeed(`fast ${n}`) }, { implements: PayC })))
  expect([yield* seen(prices.service.of(100)), yield* seen(pays.service.pay(1))]).toEqual([120, "bank 1"])
  yield* pass("2 minutes")
  expect((yield* host.awaitIdle()).plugins.map(({ state }) => state)).toEqual(["dormant", "dormant"])
  expect(yield* seen(prices.service.of(100))).toBe(120)
  // One of an earlier version stands first, and has no `fast`.
  yield* pays.registry.add("old", { pay: () => Effect.succeed("old") }, { priority: -1, implements: Contract.at(PayC, "1.0.0", { methods: ["pay"] }) })
  expect([yield* seen(pays.service.pay(1)), yield* seen(pays.service.fast(2))]).toEqual(["old", "fast 2"])
}))

it.effect("BEH-BR-250: whoever asks from the build of a sleeping contributor does not wait for itself", () => Effect.gen(function* () {
  class Prices extends Context.Service<Prices, { readonly of: (n: number) => Effect.Effect<number> }>()("test/Prices") {}
  const prices = yield* Extensible.make(Prices, () => ({ of: Effect.succeed }), { name: "prices" }), { host } = yield* closable()
  const seen: Array<number> = []
  yield* host.install(Plugin.lazy({
    manifest: { manifestVersion: 1, id: "tax", version: "1.0.0", provides: [], requires: [], contributions: [{ registry: "prices", id: "tax" }] },
    load: Effect.succeed(Plugin.define({ id: "tax", meta: { version: "1.0.0" } }, () => Effect.gen(function* () {
      seen.push(yield* prices.service.of(1))
      yield* prices.registry.add("tax", { of: () => Effect.succeed(7) })
    })))
  }))
  expect(yield* host.use(Bridger.Events, () => prices.service.of(1))).toBe(7)
  expect(seen).toEqual([1])
}))

it("BEH-BR-241: a sleeping plugin that can add to a point says what it adds, or that it only asks", () => {
  const point = "shop/Rule/implementations@1", activation = [PING], requires = [{ serviceId: point }]
  const reasonOf = (details: Fields) => problemOf(Plugin.lazy({ manifest: { manifestVersion: 1, id: "veto", version: "1.0.0", provides: [], requires: [], activation, ...details }, load: Effect.never }))
  const unsaid = (id: string) => `manifest: it can add to ${id} and does not say so, and nobody would miss it while the plugin sleeps: name what it adds in contributions, or list the point in asks if it adds nothing`
  expect(reasonOf({ requires })).toBe(unsaid(point))
  expect(reasonOf({ optional: [{ serviceId: "shop/Prices/extensions" }] })).toBe(unsaid("shop/Prices/extensions"))
  // Something else that it adds says nothing of this one.
  expect(reasonOf({ requires, contributions: [{ registry: "menu", id: "a" }] })).toBe(unsaid(point))
  expect(reasonOf({ requires, contributions: [{ registry: point, id: "a", role: "veto" }] })).toBeUndefined()
  expect(reasonOf({ requires, asks: [point] })).toBeUndefined()
  expect(reasonOf({ requires: [{ serviceId: "shop/Menu" }] })).toBeUndefined()
})
it("BEH-BR-244: a manifest that names nothing to start the plugin by is refused", () => {
  expect(problemOf(Plugin.lazy({ manifest: { manifestVersion: 1, id: "a", version: "1.0.0", provides: [], requires: [] }, load: Effect.never })))
    .toBe("manifest: nothing can start it, as it has no provides, contributions, activation or listens")
})
