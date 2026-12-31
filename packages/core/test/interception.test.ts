// A plugin's own view of a service (references/core behaviour 17, BEH-BR-151 and 152).
import { expect } from "@effect/vitest"
import { Context, Deferred, Effect, Exit, Layer, Option, Schema, type Scope } from "effect"
import { Contract, Interception, MandatoryInterception, Plugin, PluginInspection } from "../src/index.js"
import { A, B, brief, C, closable, D, entry, failureOf, installed, pass, recorder, service, settle, states, the, based, containing, withHealth, listed } from "./support.js"
import { it } from "./watched.js"

const tag = (id: string, key: Context.Key<unknown, string> = A): Interception<string> => Interception.replace(key, (inner) => `${id}(${inner})`, { id })
const crash = (key: Context.Key<unknown, string> = A): Interception<string> => Interception.replace(key, () => { throw new Error("no wrapper") })
/** Logs what it gets for `A`, then mounts. */
const reader = (id: string, log: Array<string>, mount: (runtime: Plugin.RuntimeShape) => Effect.Effect<unknown, unknown, Scope.Scope> = () => Effect.void): Plugin.Any => Plugin.fromLayer({
  id, requires: [A], provides: []
}, () => Layer.effectDiscard(Effect.gen(function* () {
    log.push(`${id}: ${yield* A}`)
    yield* mount(yield* Plugin.Runtime)
  })))
interface Given { readonly runtime: Plugin.RuntimeShape; readonly a: Plugin.OptionalService<string>; readonly b: Plugin.OptionalService<string> }
/** What its build has, for calls from outside. */
const optional = (given: Array<Given>): Plugin.Any =>
  Plugin.fromLayer({ id: "ui", requires: [], provides: [], optional: [A, B] }, () => Layer.effectDiscard(Effect.gen(function* () {
    given.push({ runtime: yield* Plugin.Runtime, a: yield* Plugin.Optional(A), b: yield* Plugin.Optional(B) })
  })))
const value = <X>(x: X) => Effect.succeed(x)

it("BEH-BR-151: the changes may be an object of a class", () => {
  class Named extends Context.Service<Named, { readonly name: () => string; readonly size: number }>()("test/Named") {}
  class Tagging { readonly #tag = "x"; name(next: () => string) { return `${this.#tag}(${next()})` } }
  const given = Interception.make(Named, () => new Tagging()).wrap({ name: () => "a", size: 1 }, { id: "p", realm: "default" })
  expect([given.name(), given.size]).toEqual(["x(a)", 1])
})

it.effect("BEH-BR-151: `{ ...service }` keeps the methods of a class, whoever provides the service and whatever wrapped it before", () => Effect.gen(function* () {
  interface CounterShape { readonly add: (n: number) => Effect.Effect<number>; readonly name: string; readonly total: Effect.Effect<number> }
  class Counter extends Context.Service<Counter, CounterShape>()("test/Counter") {}
  class Counting implements CounterShape {
    #total = 0
    get name() { return "counting" }
    get total() { return Effect.sync(() => this.#total) }
    add(n: number) { return Effect.sync(() => this.#total += n) }
  }
  /** One that an interception makes, with methods of its class again. */
  class Doubling implements CounterShape {
    constructor(private readonly inner: CounterShape) {}
    get name() { return `twice ${this.inner.name}` }
    get total() { return this.inner.total }
    add(n: number) { return this.inner.add(2 * n) }
  }
  const named = (by: string) => Interception.replace(Counter, (inner) => ({ ...inner, name: `${by}(${inner.name})` }))
  const interceptions = [named("a"), Interception.replace(Counter, (inner) => new Doubling(inner)), named("b")]
  const provider = Plugin.fromLayer({ id: "counter", requires: [], provides: [Counter] }, () => Layer.sync(Counter, () => new Counting()))
  for (const [options, plugins] of [[{}, [provider]], [{ base: based(Counter, new Counting()) }, []]] as const) {
    const got: Array<unknown> = [], { host } = yield* closable({ ...options, interceptions })
    const user = Plugin.fromLayer({ id: "user", requires: [Counter], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
      const counter = yield* Counter
      got.push(counter.name, yield* counter.add(2), yield* counter.total)
    })))
    yield* Effect.forEach([...plugins, user], (plugin) => host.install(plugin))
    yield* host.requireActive(["user"])
    expect(got).toEqual(["b(twice a(counting))", 4, 4])
  }
}))

it.effect("BEH-BR-151: those of the realm come first, then its own or, without any, those of the parent", () => Effect.gen(function* () {
  const { host } = yield* closable(), log: Array<string> = []
  const inR = yield* host.realms.open("r", { isolate: [], interceptions: [tag("R1"), tag("R2")] })
  yield* host.realms.open("s", { isolate: [], interceptions: [tag("S")] })
  yield* host.install(service("a", A, []))
  const parent = (id: string) => reader(id, log, (runtime) => Effect.gen(function* () {
    yield* runtime.mount(reader("grand", log, (inner) => inner.mount(reader("kid", log))))
    yield* runtime.mount(reader("own", log), { interceptions: [tag("O")] })
    yield* runtime.mount(reader("none", log), { interceptions: [] })
    // The realm of the parent does not follow a child into another.
    yield* runtime.mount(reader("moved", log), { realm: "s" })
  }))
  yield* inR.install(parent("p"), { interceptions: [tag("P1"), tag("other", B), tag("P2")] })
  yield* host.install(reader("plain", log))
  yield* host.awaitIdle({ everyRealm: true })
  expect(log.sort()).toEqual([
    "grand: P2(P1(R2(R1(a))))", "kid: P2(P1(R2(R1(a))))", "moved: P2(P1(S(a)))", "none: R2(R1(a))", "own: O(R2(R1(a)))", "p: P2(P1(R2(R1(a))))", "plain: a"
  ])
  // The application, and whoever asks the host, gets the service itself.
  expect(yield* inR.use(A, value)).toBe("a")
  expect(yield* inR.useAll({ A }, value)).toEqual({ A: "a" })
  expect(yield* Effect.scoped(inR.lease({ A }))).toEqual({ A: "a" })
  const listed = (id: string, realm = "r") => Effect.map(host.plugin({ id, realm }).inspect, (seen) => {
    expect(Schema.decodeUnknownSync(PluginInspection)(JSON.parse(JSON.stringify(seen)))).toEqual(seen)
    return seen.interceptions.map((x) => `${x.source} ${x.id} ${x.key}`)
  })
  // Only of what it uses: "other" wraps a service that the plugin neither requires nor lists.
  expect(yield* listed("p")).toEqual(["realm R1 test/A", "realm R2 test/A", "install P1 test/A", "install P2 test/A"])
  expect(yield* listed("p/grand/kid")).toEqual(["realm R1 test/A", "realm R2 test/A", "inherited P1 test/A", "inherited P2 test/A"])
  expect(yield* listed("p/own")).toEqual(["realm R1 test/A", "realm R2 test/A", "install O test/A"])
  expect(yield* listed("plain", "default")).toEqual([])
}))

it.effect("BEH-BR-151: those of the host reach every plugin, closest to the service, and nobody but plugins", () => Effect.gen(function* () {
  const list = [tag("H1"), tag("H2")], { host } = yield* closable({ interceptions: list, mandatoryInterceptions: [MandatoryInterception.replace(A, (inner: string) => `M(${inner})`, { id: "M", appliesTo: "plugins" })] }), log: Array<string> = [], given: Array<Given> = []
  list.length = 0
  const inR = yield* host.realms.open("r", { isolate: [], interceptions: [tag("R")] })
  yield* host.install(service("a", A, []))
  yield* host.install(reader("p", log, (runtime) => runtime.mount(reader("none", log), { interceptions: [] })), { interceptions: [tag("P")] })
  yield* inR.install(reader("q", log))
  yield* host.install(optional(given))
  yield* host.awaitIdle({ everyRealm: true })
  expect(log.sort()).toEqual(["none: M(H2(H1(a)))", "p: M(P(H2(H1(a))))", "q: M(R(H2(H1(a))))"])
  expect(yield* the(given[0]).a.use(value)).toEqual(Option.some("M(H2(H1(a)))"))
  expect(yield* host.use(A, value)).toBe("a")
  const seen = yield* host.plugin({ id: "q", realm: "r" }).inspect
  expect(Schema.decodeUnknownSync(PluginInspection)(JSON.parse(JSON.stringify(seen)))).toEqual(seen)
  expect(seen.interceptions.map(({ id, source }) => `${source} ${id}`)).toEqual(["host H1", "host H2", "realm R", "mandatory M"])
}))

it.effect("BEH-BR-151: wraps once per start, for this consumer, with the lists as they were at the call; they outlast a replace", () => Effect.gen(function* () {
  const { host } = yield* closable(), log: Array<string> = [], calls: Array<string> = []
  const counted = (by: string): Interception<string> => Interception.replace(A, (inner, { id, realm }) => { calls.push(`${by} for ${id}@${realm}`); return `${by}${calls.length}(${inner})` })
  const own = [counted("own")], shared = [counted("realm")]
  const defining = host.realms.open("r", { isolate: [], interceptions: shared })
  shared.push(tag("late"))
  const inR = yield* defining
  yield* host.install(service("a", A, []))
  const checked = (id: string): Plugin.Any => withHealth(reader(id, log), Effect.flatMap(A, (a) => Effect.sync(() => { log.push(`check: ${a}`) })), { every: "10 seconds" })
  const installing = inR.install(checked("p"), { interceptions: own })
  own.push(tag("late"))
  yield* installing
  yield* host.awaitIdle({ everyRealm: true })
  yield* pass("10 seconds")
  // The health check reads what the build was given.
  expect(log.splice(0)).toEqual(["p: own2(realm1(a))", "check: own2(realm1(a))"])
  expect(calls.splice(0)).toEqual(["realm for p@r", "own for p@r"])
  yield* host.plugin({ id: "p", realm: "r" }).restart()
  yield* host.awaitIdle({ everyRealm: true })
  expect(log.splice(0)).toEqual(["p: own2(realm1(a))"])
  yield* inR.plugin("p").replace(reader("p", log), { configFrom: "source" })
  yield* host.awaitIdle({ everyRealm: true })
  expect(log).toEqual(["p: own4(realm3(a))"])
  expect(yield* entry(host, "a")).toMatchObject({ state: "active" })
}))

it.effect("BEH-BR-151: an optional service is wrapped at each use, and to ask whether it is there wraps nothing", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, []), service("b", B, [])]), given: Array<Given> = [], calls: Array<string> = []
  yield* host.install(optional(given), { interceptions: [Interception.replace(A, (inner) => { calls.push(inner); return `mine(${inner})` })] })
  yield* host.awaitIdle()
  const { a, b, runtime } = the(given[0])
  expect(yield* a.isThere).toBe(true)
  expect(calls).toEqual([])
  expect([yield* a.use(value), yield* a.use(value), yield* b.use(value)]).toEqual([Option.some("mine(a)"), Option.some("mine(a)"), Option.some("b")])
  expect(calls).toEqual(["a", "a"])
  const seen: Array<unknown> = []
  yield* Effect.scoped(Effect.andThen(listed(A, listed(B, runtime.whenAvailable({ b: B, a: A }, (services) => Effect.sync(() => { seen.push(services) })))), settle))
  expect(seen).toEqual([{ b: "b", a: "mine(a)" }])
  // What code of the plugin asks of the host is no capture.
  expect(yield* host.use(A, value)).toBe("a")
  expect((yield* host.plugin("ui").inspect).interceptions).toEqual([{ key: "test/A", source: "install" }])
}))

it.effect("BEH-BR-152: a wrapper that throws keeps its own consumer from starting, and nobody else", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, [])]), log: Array<string> = []
  yield* host.install(reader("bad", log), { interceptions: [crash()], onFailure: "report" })
  yield* host.install(reader("good", log), { interceptions: [tag("W")] })
  yield* host.awaitIdle()
  expect(log).toEqual(["good: W(a)"])
  expect(yield* entry(host, "bad")).toMatchObject({ state: "failed", failure: { phase: "activation", code: "InterceptionFailed", message: "an interception of test/A failed: no wrapper" } })
  expect(states(yield* host.snapshot)).toEqual({ a: "active", bad: "failed", good: "active" })
  expect((yield* host.plugin("a").inspect).leases).toBe(0)
}))

/** `test/A` from a second copy of the package that defines it. */
class CopyOfA extends Context.Service<CopyOfA, string>()("test/A") {}

it.effect("BEH-BR-038, 151: one under another key object than the provider's keeps its own consumer from the service, and wraps nothing", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, [])], { base: based(C, "base") }), log: Array<string> = [], given: Array<Given> = []
  let wrapped = 0
  const copy = Interception.replace(CopyOfA, (inner) => { wrapped++; return inner })
  class CopyOfC extends Context.Service<CopyOfC, string>()("test/C") {}
  yield* host.install(reader("p", log), { interceptions: [tag("W"), copy], onFailure: "report" })
  yield* host.install(service("q", D, [C]), { interceptions: [Interception.replace(CopyOfC, (inner) => inner)], onFailure: "report" })
  yield* host.install(reader("good", log), { interceptions: [tag("W"), Interception.replace(CopyOfC, (inner) => inner)] })
  yield* host.install(optional(given), { interceptions: [copy] })
  yield* host.awaitIdle()
  for (const [plugin, serviceId] of [["p", "test/A"], ["q", "test/C"]] as const) expect(yield* entry(host, plugin)).toMatchObject({ state: "failed", failure: { phase: "activation", code: "KeyMismatch", message: containing(serviceId) } })
  const { a, runtime } = the(given[0])
  expect(yield* a.isThere).toBe(true)
  expect(yield* Effect.flip(a.use(() => Effect.die("ran")))).toMatchObject({ _tag: "KeyMismatch", serviceId: "test/A" })
  expect([log, wrapped]).toEqual([["good: W(a)"], 0])
  yield* Effect.scoped(Effect.andThen(listed(A, runtime.whenAvailable({ a: A }, () => Effect.die("ran"), { name: "x" })), settle))
  expect(yield* entry(host, "ui")).toMatchObject({ state: "failed", failure: { phase: "runtime", message: containing("whenAvailable x: test/A") } })
}))

it.effect("BEH-BR-151, 229: one for a version that the provider does not have: a plugin that requires the service does not start, and to one that may use it none is there", () => Effect.gen(function* () {
  class Audit extends Context.Service<Audit, { readonly append: (x: string) => Effect.Effect<number> }>()("test/Audit@2") {}
  const at = (version: string) => Contract.make(Audit, { version, methods: { append: { payload: Schema.String, success: Schema.Number } } })
  const audit = Plugin.fromLayer({ id: "audit", requires: [], provides: [at("2.1.0")] }, () => Layer.succeed(Audit, { append: (x) => Effect.succeed(x.length) }))
  for (const [version, fits] of [["2.0.0", true], ["2.2.0", false]] as const) {
    const { host } = yield* installed([audit]), interceptions = [Interception.replace(at(version), (inner) => inner)], given: Array<Plugin.OptionalService<Audit["Service"]>> = []
    yield* host.install(Plugin.fromLayer({ id: "p", requires: [at("2.1.0")], provides: [] }, () => Layer.effectDiscard(Audit)), { interceptions, onFailure: "report" })
    yield* host.install(Plugin.fromLayer({ id: "q", requires: [], provides: [], optional: [Audit] }, () => Layer.effectDiscard(Effect.gen(function* () {
      given.push(yield* Plugin.Optional(Audit))
      yield* (yield* Plugin.Runtime).whenAvailable({ audit: Audit }, () => Effect.void)
    }))), { interceptions })
    yield* host.awaitIdle()
    yield* settle
    expect(yield* entry(host, "p")).toMatchObject(fits ? { state: "active" } : { state: "failed", failure: { code: "InterceptionFailed", message: "an interception of test/Audit@2 is for another version than its provider has" } })
    const audits = the(given[0])
    expect([yield* audits.isThere, yield* audits.use(({ append }) => append("four"))]).toEqual([fits, fits ? Option.some(4) : Option.none()])
    expect((yield* host.plugin("q").inspect).whenAvailable).toEqual([{ name: "whenAvailable#1", keys: ["test/Audit@2"], running: fits }])
  }
}))

it.effect("BEH-BR-152: one that throws at a use of an optional service fails that use alone, and gives its lease back", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, [])]), given: Array<Given> = []
  yield* host.install(optional(given), { interceptions: [crash()] })
  yield* host.awaitIdle()
  let ran = false
  const exit = yield* Effect.exit(the(given[0]).a.use(() => Effect.sync(() => { ran = true })))
  expect(failureOf(exit)).toEqual(new Error("no wrapper"))
  expect(Exit.isFailure(exit) && exit.cause.reasons.map((x) => x._tag)).toEqual(["Die"])
  expect(ran).toBe(false)
  expect((yield* host.plugin("a").inspect).leases).toBe(0)
  expect(states(yield* host.snapshot)).toEqual({ a: "active", ui: "active" })
}))

for (const [onFailure, state] of [["ignore", "active"], ["restart", "active"], ["fail-plugin", "failed"]] as const)
  it.effect(`BEH-BR-134, 152: one that throws as a \`whenAvailable\` run starts is a failure of that run: ${onFailure}`, () => Effect.gen(function* () {
    const { host } = yield* installed([service("a", A, [])]), given: Array<Given> = []
    let ran = 0, calls = 0
    // The second time it works.
    yield* host.install(optional(given), { interceptions: [Interception.replace(A, (inner) => { if (++calls === 1) throw new Error("no wrapper"); return inner })] })
    yield* host.awaitIdle()
    const scope = yield* Deferred.make<void>(), { runtime } = the(given[0])
    yield* Effect.forkChild(Effect.scoped(Effect.andThen(listed(A, runtime.whenAvailable({ a: A }, () => Effect.sync(() => { ran++ }), { onFailure, name: "x" })), Deferred.await(scope))))
    yield* settle
    expect([ran, calls, (yield* host.plugin("a").inspect).leases]).toEqual([0, 1, 0])
    const shown = yield* entry(host, "ui")
    expect(shown?.state).toBe(state)
    if (onFailure === "fail-plugin") expect(shown).toMatchObject({ failure: { phase: "runtime", message: "whenAvailable x: no wrapper" } })
    yield* pass("1 second")
    expect(ran).toBe(onFailure === "restart" ? 1 : 0)
    yield* Deferred.succeed(scope, undefined)
  }))

it.effect("BEH-BR-152: the provider's removal waits for nothing that a wrapper holds, and stops its consumer first", () => Effect.gen(function* () {
  const log: Array<string> = [], { host } = yield* installed([service("a", A, [], log)])
  yield* host.install(service("b", C, [A], log), { interceptions: [tag("W")] })
  yield* host.install(service("d", D, [A], log))
  yield* host.awaitIdle()
  const seen = yield* recorder(host)
  yield* host.plugin("a").remove()
  yield* settle
  expect(log.slice(0, 2).sort()).toEqual(["b closed before W(a)", "d closed before a"])
  expect(log.slice(2)).toEqual(["a closed"])
  expect(seen.map(brief)).toContain("plugin-removed a")
}))
