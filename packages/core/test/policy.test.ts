// What an application imposes on its plugins, and they cannot leave away (references/core BEH-BR-260 to 263, 153 and 219).
import { describe, expect } from "@effect/vitest"
import { type Context, Effect, Layer, Schema, Scope } from "effect"
import { NextConfig, type Consumer, GateRefused, HostSnapshot, Interception, type Manifest, Plugin, PluginInspection, type RealmHandle } from "../src/index.js"
import { A, audit, B, C, closable, containing, D, entry, errorOf, failureOf, gate, id, installed, logged, next, recorder, service, states, the } from "./support.js"
import { it } from "./watched.js"

const must = (id: string, appliesTo?: "plugins" | "all", key: Context.Key<unknown, string> = A) => Interception.mandatory({ id, key, ...(appliesTo && { appliesTo }), wrap: (inner) => `${id}(${inner})` })
const may = (id: string) => Interception.make({ id, key: A, wrap: (inner: string) => `${id}(${inner})` })
type Mount = (runtime: Plugin.RuntimeShape) => Effect.Effect<unknown, unknown, Scope.Scope>
/** Logs what it gets for `A`, then mounts. */
const reader = (name: string, log: Array<string>, mount: Mount = () => Effect.void): Plugin.Any => Plugin.fromLayer({ id: name, requires: [A], provides: [], build: Layer.effectDiscard(Effect.gen(function* () {
  log.push(`${name}: ${yield* A}`)
  yield* mount(yield* Plugin.Runtime)
})) })
const value = <X>(x: X) => Effect.succeed(x)
/** A plugin that hands out what its build has. */
const open = (given: Array<Plugin.RuntimeShape>, name = "app", more: Partial<Plugin.Any> = {}): Plugin.Any => ({ ...Plugin.fromLayer({ id: name, requires: [], provides: [], build: Layer.effectDiscard(Effect.map(Plugin.Runtime, (runtime) => { given.push(runtime) })) }), ...more })

describe("BEH-BR-260, 261: what is mandatory", () => {
  it.effect("is outside all that is not, from the installation out to the host, and stays when a child has a list of its own", () => Effect.gen(function* () {
    const { host } = yield* closable({ mandatoryInterceptions: [must("H1"), must("H2")] }), log: Array<string> = []
    const inR = yield* host.realms.open("r", { isolate: [], interceptions: [may("r")], mandatoryInterceptions: [must("R1"), must("R2")] })
    yield* host.realms.open("s", { isolate: [], mandatoryInterceptions: [must("S")] })
    yield* host.install(service("a", A, []))
    yield* inR.install(reader("p", log, (runtime) => Effect.gen(function* () {
      yield* runtime.install(reader("bare", log, (inner) => inner.install(reader("grand", log), { mandatoryInterceptions: [must("G")] })), { interceptions: [], mandatoryInterceptions: [must("C")] })
      yield* runtime.install(reader("moved", log), { realm: "s" })
    })), { interceptions: [may("p")], mandatoryInterceptions: [must("P1"), must("P2")] })
    yield* host.install(reader("plain", log))
    yield* host.awaitIdle({ everyRealm: true })
    expect(log.sort()).toEqual([
      "bare: H2(H1(R2(R1(C(P2(P1(r(a))))))))", "grand: H2(H1(R2(R1(G(C(P2(P1(r(a)))))))))", "moved: H2(H1(S(P2(P1(p(a))))))", "p: H2(H1(R2(R1(P2(P1(p(r(a))))))))", "plain: H2(H1(a))"
    ])
    const seen = yield* host.plugin({ id: "p/bare", realm: "r" }).inspect
    expect(Schema.decodeUnknownSync(PluginInspection)(JSON.parse(JSON.stringify(seen)))).toEqual(seen)
    expect(seen.interceptions.map(({ id, source }) => `${source} ${id}`)).toEqual(["realm r", ...["P1", "P2", "C", "R1", "R2", "H1", "H2"].map((x) => `mandatory ${x}`)])
    const snapshot = yield* host.snapshot
    expect(Schema.decodeUnknownSync(HostSnapshot)(JSON.parse(JSON.stringify(snapshot)))).toEqual(snapshot)
    expect(Object.fromEntries(snapshot.plugins.map((x) => [x.id, x.mandatoryServiceIds]))).toEqual({ a: [], p: ["test/A"], plain: [], "p/bare": ["test/A"], "p/bare/grand": ["test/A"], "p/moved": ["test/A"] })
  }))

  it.effect("stays as it was given, whatever is done to the plugin or to the lists", () => Effect.gen(function* () {
    const log: Array<string> = [], ofHost = [must("H")], own = [must("P")], ofRealm = [must("R")]
    const { host } = yield* closable({ mandatoryInterceptions: ofHost }), inR = yield* host.realms.open("r", { isolate: [], mandatoryInterceptions: ofRealm })
    yield* host.install(service("a", A, []))
    yield* inR.install(reader("p", log), { mandatoryInterceptions: own })
    for (const list of [ofHost, own, ofRealm]) list.length = 0
    yield* host.awaitIdle({ everyRealm: true })
    yield* inR.plugin("p").replace(reader("p", log), { config: NextConfig.source })
    yield* host.awaitIdle({ everyRealm: true })
    yield* inR.plugin("p").disable()
    yield* inR.plugin("p").enable()
    yield* host.awaitIdle({ everyRealm: true })
    expect(log).toEqual(["p: H(R(P(a)))", "p: H(R(P(a)))", "p: H(R(P(a)))"])
  }))

  it.effect("tells who the consumer is, with each start and each use of an optional service", () => Effect.gen(function* () {
    const seen: Array<Consumer> = [], uses: Array<Plugin.OptionalService<string>> = [], runtimes: Array<Plugin.RuntimeShape> = []
    const watching = Interception.mandatory({ key: A, wrap: (inner: string, consumer) => { seen.push(consumer); return inner } })
    const { host } = yield* installed([service("a", A, []), reader("p", []), Plugin.fromLayer({ id: "ui", requires: [], provides: [], optional: [A], build: Layer.effectDiscard(Effect.gen(function* () {
      uses.push(yield* Plugin.Optional(A))
      runtimes.push(yield* Plugin.Runtime)
    })) })], { mandatoryInterceptions: [watching] })
    expect(seen.splice(0)).toEqual([{ kind: "plugin", principal: { ...id("p"), revision: 4 } }])
    const { revision } = the(runtimes[0]).principal, ui: Consumer = { kind: "plugin", principal: { ...id("ui"), revision } }
    yield* the(uses[0]).use(value)
    yield* the(uses[0]).isThere
    expect(seen.splice(0)).toEqual([ui])
    yield* host.use(A, value)
    yield* the(runtimes[0]).asSelf(host.use(A, value))
    expect(seen).toEqual([{ kind: "application", realm: "default" }, ui])
  }))

  it.effect("keeps a plugin from starting when it throws, as any other does", () => Effect.gen(function* () {
    const { host } = yield* installed([service("a", A, []), service("b", B, [A])], { mandatoryInterceptions: [Interception.mandatory({ key: A, wrap: () => { throw new Error("no policy") } })] })
    expect(yield* entry(host, "b")).toMatchObject({ state: "failed", failure: { phase: "activation", code: "InterceptionFailed" } })
  }))
})

describe("BEH-BR-262: for whoever asks the host itself", () => {
  it.effect("the application gets what is for all, a plugin also what is for plugins and for itself, on the realm of the call and on its own", () => Effect.gen(function* () {
    const { host } = yield* closable({ mandatoryInterceptions: [must("H"), must("Hp", "plugins")] }), runtimes: Array<Plugin.RuntimeShape> = []
    const inR = yield* host.realms.open("r", { isolate: [], interceptions: [may("r")], mandatoryInterceptions: [must("R"), must("Rp", "plugins")] }), inS = yield* host.realms.open("s", { isolate: [], mandatoryInterceptions: [must("S", "all")] })
    yield* host.install(service("a", A, []))
    yield* inR.install(open(runtimes), { interceptions: [may("p")], mandatoryInterceptions: [must("P")] })
    yield* host.awaitIdle({ everyRealm: true })
    const asked = (from: Pick<RealmHandle, "use" | "useAll" | "lease">) => Effect.gen(function* () {
      const one = yield* from.use(A, value)
      expect([(yield* from.useAll({ x: A }, value)).x, (yield* Effect.scoped(from.lease({ x: A }))).x]).toEqual([one, one])
      return one
    })
    const { asSelf } = the(runtimes[0])
    expect([yield* asked(host), yield* asked(inR), yield* asked(inS)]).toEqual(["H(a)", "H(R(a))", "H(S(a))"])
    expect([yield* asSelf(asked(inR)), yield* asSelf(asked(inS)), yield* asSelf(asked(host))]).toEqual(["Hp(H(Rp(R(P(a)))))", "Hp(H(S(Rp(R(P(a))))))", "Hp(H(Rp(R(P(a)))))"])
  }))

  it.effect("a wrapper that throws is a defect of the call, which has run nothing and holds nothing any more", () => Effect.gen(function* () {
    const { host } = yield* installed([service("a", A, [])], { mandatoryInterceptions: [Interception.mandatory({ key: A, wrap: () => { throw new Error("no policy") } })] })
    let ran = false
    const run = () => Effect.sync(() => { ran = true }), leases = Effect.map(host.plugin("a").inspect, (x) => x.leases)
    for (const call of [host.use(A, run), host.useAll({ A }, run)]) expect(failureOf(yield* Effect.exit(call))).toMatchObject({ message: "no policy" })
    yield* Effect.scoped(Effect.gen(function* () {
      expect(failureOf(yield* Effect.exit(host.lease({ A })))).toMatchObject({ message: "no policy" })
      // The scope of the caller is still open.
      expect(yield* leases).toBe(0)
    }))
    expect([ran, yield* leases]).toEqual([false, 0])
  }))

  it.effect("a lease is held until its scope closes, as without any", () => Effect.gen(function* () {
    const { host } = yield* installed([service("a", A, [])], { mandatoryInterceptions: [must("H")] }), leases = Effect.map(host.plugin("a").inspect, (x) => x.leases)
    yield* Effect.scoped(Effect.gen(function* () {
      yield* host.lease({ A })
      expect(yield* leases).toBe(1)
    }))
    expect(yield* leases).toBe(0)
  }))
})

describe("BEH-BR-263: whether a plugin may mount others", () => {
  it.effect("one that may not mounts nothing, and that is told and not recorded", () => Effect.gen(function* () {
    const runtimes: Array<Plugin.RuntimeShape> = [], { lines, layer } = logged(), { records, wired } = audit()
    const { host } = yield* wired(installed([])), events = yield* recorder(host)
    yield* host.install(open(runtimes), { allowChildren: false })
    yield* host.awaitIdle()
    yield* Effect.all([next(records), next(events)])
    const { revision } = yield* host.snapshot, mount = Effect.scoped(the(runtimes[0]).install(service("a", A, []), { allowChildren: true })).pipe(Effect.provide(layer))
    expect(yield* errorOf(mount)).toMatchObject({ _tag: "ChildNotAllowed", parentId: id("app"), childId: id("app/a"), reason: "allowChildren: false" })
    expect(yield* next(events)).toMatchObject([{ type: "child-refused", plugin: id("app"), childId: id("app/a") }])
    expect([yield* next(records), states(yield* host.snapshot), (yield* host.snapshot).revision]).toEqual([[], { app: "active" }, revision])
    expect(lines).toEqual(["Warn Bridger: plugin app may not mount app/a"])
    // What is wrong with the child is told first.
    expect(yield* errorOf(Effect.scoped(the(runtimes[0]).install(service(" ", A, []))))).toMatchObject({ _tag: "InvalidDefinition" })
  }))

  it.effect("a child has less than its parent, never more; a group that may not have members fails", () => Effect.gen(function* () {
    const outer: Array<Plugin.RuntimeShape> = [], inner: Array<Plugin.RuntimeShape> = [], { host } = yield* installed([open(outer)])
    const scope = yield* Effect.scope, mount = (from: ReadonlyArray<Plugin.RuntimeShape>, child: Plugin.Any, options?: Plugin.MountOptions) => Effect.provideService(the(from[0]).install(child, options), Scope.Scope, scope)
    yield* mount(outer, open(inner, "kid"), { allowChildren: false })
    yield* host.awaitIdle()
    expect(yield* errorOf(mount(inner, service("a", A, []), { allowChildren: true }))).toMatchObject({ _tag: "ChildNotAllowed", parentId: id("app/kid") })
    yield* host.install(Plugin.group({ id: "all" }, [{ plugin: service("b", B, []) }]), { allowChildren: false })
    yield* host.awaitIdle()
    const shown = yield* host.snapshot
    expect(Object.fromEntries(shown.plugins.map((x) => [x.id, x.allowChildren]))).toEqual({ app: true, "app/kid": false, all: false })
    expect(yield* entry(host, "all")).toMatchObject({ state: "failed", failure: { phase: "build" } })
  }))

  it.effect("a parent whose manifest names children mounts those and no others; one that says nothing of them mounts any", () => Effect.gen(function* () {
    const runtimes: Array<Plugin.RuntimeShape> = [], manifest = (id: string, more: Partial<Manifest.PluginManifest> = {}): Manifest.PluginManifest => ({ manifestVersion: 1, id, version: "1.0.0", provides: [], requires: [], ...more })
    const { host } = yield* installed([open(runtimes, "app", { meta: { version: "1.0.0" }, manifest: manifest("app", { mounts: ["a"] }) }), open(runtimes, "none", { meta: { version: "1.0.0" }, manifest: manifest("none", { mounts: [] }) }), open(runtimes, "silent", { meta: { version: "1.0.0" }, manifest: manifest("silent") })]), scope = yield* Effect.scope
    const [app, none, silent] = runtimes, mount = (from: Plugin.RuntimeShape | undefined, child: Plugin.Any) => Effect.provideService(the(from).install(child), Scope.Scope, scope)
    yield* mount(app, service("a", A, []))
    for (const [from, child] of [[app, service("b", B, [])], [none, service("d", D, [])]] as const) expect(yield* errorOf(mount(from, child))).toMatchObject({ _tag: "ChildNotAllowed", reason: "undeclared child" })
    yield* mount(silent, service("c", C, []))
    expect(states(yield* host.snapshot)).toMatchObject({ app: "active", none: "active", "app/a": "starting", "silent/c": "starting" })
  }))
})

describe("BEH-BR-219: what the gate is told", () => {
  it.effect("of every change of a plugin, whether it may mount others and what is mandatory for it; of nothing else", () => Effect.gen(function* () {
    const { asked, guarded } = gate(({ allowChildren, operation }) => operation === "install" && allowChildren ? Effect.fail(new GateRefused({ reason: "no children" })) : Effect.void), listed = must("listed")
    const { host } = yield* guarded(closable({ mandatoryInterceptions: [must("H")], interceptionCatalog: [listed] })), runtimes: Array<Plugin.RuntimeShape> = []
    const policy = { allowChildren: false, mandatoryInterceptions: [{ serviceId: "test/A", id: "listed" }, { serviceId: "test/A" }, { serviceId: "test/B" }] }
    expect(yield* errorOf(host.install(open(runtimes)))).toMatchObject({ _tag: "OperationRejected" })
    // One that only has the name of one in the catalog is none of the catalog.
    yield* host.install(open(runtimes), { allowChildren: false, mandatoryInterceptions: [listed, must("listed"), must("own", "all", B)] })
    yield* host.awaitIdle({ everyRealm: true })
    yield* host.plugin("app").restart()
    yield* host.plugin("app").replace(open(runtimes), { config: NextConfig.source })
    yield* host.awaitIdle({ everyRealm: true })
    yield* host.realms.open("r", { isolate: [] })
    yield* host.plugin("app").remove()
    const [refused, ...others] = yield* next(asked)
    expect(refused).toMatchObject({ allowChildren: true, mandatoryInterceptions: [] })
    expect(others.map(({ allowChildren, mandatoryInterceptions, operation }) => [operation, { allowChildren, mandatoryInterceptions }])).toEqual([
      ["install", policy], ["restart", policy], ["replace", policy], ["defineRealm", { allowChildren: undefined, mandatoryInterceptions: undefined }], ["remove", policy]
    ])
  }))
})

describe("BEH-BR-153, 154: a list", () => {
  it.effect("names what is mandatory from the catalog, in its order, and whether the plugin may mount others", () => Effect.gen(function* () {
    const { host } = yield* closable({ interceptionCatalog: [must("one"), must("two")] }), log: Array<string> = [], plugin = reader("p", log), entry = { plugin, mandatoryInterceptionIds: ["two", "one"], allowChildren: false }
    yield* host.install(service("a", A, []))
    expect(yield* host.reconcile("default", [entry], { onFailure: "report" })).toMatchObject({ installed: [id("p")], rejected: [] })
    yield* host.awaitIdle()
    expect(log).toEqual(["p: one(two(a))"])
    expect((yield* host.snapshot).plugins.find((x) => x.id === "p")?.allowChildren).toBe(false)
    expect(yield* host.reconcile("default", [entry], { onFailure: "report" })).toMatchObject({ unchanged: [id("p")], rejected: [] })
    for (const [change, fields] of [[{ mandatoryInterceptionIds: ["one", "two"] }, ["mandatoryInterceptionIds"]], [{ mandatoryInterceptionIds: ["two"] }, ["mandatoryInterceptionIds"]], [{ allowChildren: true }, ["allowChildren"]]] as const)
      expect(yield* host.reconcile("default", [{ ...entry, ...change, disabled: true }], { onFailure: "report" })).toMatchObject({ disabled: [], rejected: [{ ...id("p"), reason: { _tag: "PolicyMismatch", fields } }] })
    expect(yield* host.reconcile("default", [{ plugin }], { onFailure: "report" })).toMatchObject({ rejected: [{ reason: { fields: ["mandatoryInterceptionIds", "allowChildren"] } }] })
    expect((yield* host.snapshot).plugins.find((x) => x.id === "p")?.state).toBe("active")
  }))

  it.effect("that names what the catalog does not have, or one twice, installs nothing of that entry", () => Effect.gen(function* () {
    const { host } = yield* closable({ interceptionCatalog: [must("one")] })
    for (const [mandatoryInterceptionIds, reason] of [[["two"], "mandatoryInterceptionIds names two, which the host does not know"], [["one", "one"], "mandatoryInterceptionIds names one twice"]] as const)
      expect(yield* host.reconcile("default", [{ plugin: reader("p", []), mandatoryInterceptionIds }], { onFailure: "report" })).toMatchObject({ installed: [], rejected: [{ reason: { _tag: "InvalidDefinition", reason } }] })
    for (const interceptionCatalog of [[must("")], [must("x"), must("x")]]) expect(failureOf(yield* Effect.exit(closable({ interceptionCatalog })))).toMatchObject({ message: containing("BridgerOptions.interceptionCatalog") })
  }))
})
