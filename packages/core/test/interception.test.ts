// A plugin's own view of a service (references/core behaviour 17, BEH-BR-151 and 152).
import { expect } from "@effect/vitest"
import { type Context, Deferred, Effect, Exit, Layer, Option, Schema, type Scope } from "effect"
import { Interception, Plugin, PluginInspection } from "../src/index.js"
import { A, B, brief, C, closable, D, entry, failureOf, installed, pass, recorder, service, settle, states, the } from "./support.js"
import { it } from "./watched.js"

const tag = (id: string, key: Context.Key<unknown, string> = A): Interception<string> => Interception.make({ id, key, wrap: (inner) => `${id}(${inner})` })
const crash = (key: Context.Key<unknown, string> = A): Interception<string> => Interception.make({ key, wrap: () => { throw new Error("no wrapper") } })
/** Logs what it gets for `A`, then mounts. */
const reader = (id: string, log: Array<string>, mount: (runtime: Plugin.RuntimeShape) => Effect.Effect<unknown, unknown, Scope.Scope> = () => Effect.void): Plugin.Any => Plugin.define({
  id, requires: [A], provides: [], build: Layer.effectDiscard(Effect.gen(function* () {
    log.push(`${id}: ${yield* A}`)
    yield* mount(yield* Plugin.Runtime)
  }))
})
interface Given { readonly runtime: Plugin.RuntimeShape; readonly a: Plugin.OptionalService<string>; readonly b: Plugin.OptionalService<string> }
/** What its build has, for calls from outside. */
const optional = (given: Array<Given>): Plugin.Any =>
  Plugin.define({ id: "ui", requires: [], provides: [], optional: [A, B], build: Layer.effectDiscard(Effect.gen(function* () {
    given.push({ runtime: yield* Plugin.Runtime, a: yield* Plugin.Optional(A), b: yield* Plugin.Optional(B) })
  })) })
const value = <X>(x: X) => Effect.succeed(x)

it("BEH-BR-151: an interception may be an object of a class", () => {
  class Tagging { readonly key = A; readonly #tag = "x"; wrap(inner: string) { return `${this.#tag}(${inner})` } }
  expect(Interception.make(new Tagging()).wrap("a", { pluginId: "p", realm: "default" })).toBe("x(a)")
})

it.effect("BEH-BR-151: those of the realm come first, then its own or, without any, those of the parent", () => Effect.gen(function* () {
  const { host } = yield* closable(), log: Array<string> = []
  yield* host.defineRealm("r", { isolate: [], interceptors: [tag("R1"), tag("R2")] })
  yield* host.defineRealm("s", { isolate: [], interceptors: [tag("S")] })
  yield* host.install(service("a", A, []))
  const parent = (id: string) => reader(id, log, (runtime) => Effect.gen(function* () {
    yield* runtime.install(reader("grand", log, (inner) => inner.install(reader("kid", log))))
    yield* runtime.install(reader("own", log), { intercept: [tag("O")] })
    yield* runtime.install(reader("none", log), { intercept: [] })
    // The realm of the parent does not follow a child into another.
    yield* runtime.install(reader("moved", log), { realm: "s" })
  }))
  yield* host.install(parent("p"), { realm: "r", intercept: [tag("P1"), tag("other", B), tag("P2")] })
  yield* host.install(reader("plain", log))
  yield* host.awaitIdle()
  expect(log.sort()).toEqual([
    "grand: P2(P1(R2(R1(a))))", "kid: P2(P1(R2(R1(a))))", "moved: P2(P1(S(a)))", "none: R2(R1(a))", "own: O(R2(R1(a)))", "p: P2(P1(R2(R1(a))))", "plain: a"
  ])
  // The application, and whoever asks the host, gets the service itself.
  expect(yield* host.use(A, value, { realm: "r" })).toBe("a")
  expect(yield* host.useAll({ A }, value, { realm: "r" })).toEqual({ A: "a" })
  expect(yield* Effect.scoped(host.lease({ A }, { realm: "r" }))).toEqual({ A: "a" })
  const listed = (id: string, realm = "r") => Effect.map(host.inspect({ id, realm }), (seen) => {
    expect(Schema.decodeUnknownSync(PluginInspection)(JSON.parse(JSON.stringify(seen)))).toEqual(seen)
    return seen.interceptions.map((x) => `${x.source} ${x.id} ${x.key}`)
  })
  // Only of what it uses: "other" wraps a service that the plugin neither requires nor lists.
  expect(yield* listed("p")).toEqual(["realm R1 test/A", "realm R2 test/A", "install P1 test/A", "install P2 test/A"])
  expect(yield* listed("p/grand/kid")).toEqual(["realm R1 test/A", "realm R2 test/A", "inherited P1 test/A", "inherited P2 test/A"])
  expect(yield* listed("p/own")).toEqual(["realm R1 test/A", "realm R2 test/A", "install O test/A"])
  expect(yield* listed("plain", "default")).toEqual([])
}))

it.effect("BEH-BR-151: wraps once per start, for this consumer, with the lists as they were at the call; they outlast a replace", () => Effect.gen(function* () {
  const { host } = yield* closable(), log: Array<string> = [], calls: Array<string> = []
  const counted = (by: string): Interception<string> => Interception.make({ key: A, wrap: (inner, { pluginId, realm }) => { calls.push(`${by} for ${pluginId}@${realm}`); return `${by}${calls.length}(${inner})` } })
  const own = [counted("own")], shared = [counted("realm")]
  const defining = host.defineRealm("r", { isolate: [], interceptors: shared })
  shared.push(tag("late"))
  yield* defining
  yield* host.install(service("a", A, []))
  const checked = (id: string): Plugin.Any => ({ ...reader(id, log), health: { check: Effect.flatMap(A, (a) => Effect.sync(() => { log.push(`check: ${a}`) })), every: "10 seconds", timeout: "1 second", failureThreshold: 1 } })
  const installing = host.install(checked("p"), { realm: "r", intercept: own })
  own.push(tag("late"))
  yield* installing
  yield* host.awaitIdle()
  yield* pass("10 seconds")
  // The health check reads what the build was given.
  expect(log.splice(0)).toEqual(["p: own2(realm1(a))", "check: own2(realm1(a))"])
  expect(calls.splice(0)).toEqual(["realm for p@r", "own for p@r"])
  yield* host.restart({ id: "p", realm: "r" })
  yield* host.awaitIdle()
  expect(log.splice(0)).toEqual(["p: own2(realm1(a))"])
  yield* host.replace(reader("p", log), { realm: "r" })
  yield* host.awaitIdle()
  expect(log).toEqual(["p: own4(realm3(a))"])
  expect(yield* entry(host, "a")).toMatchObject({ state: "active" })
}))

it.effect("BEH-BR-151: an optional service is wrapped at each use, and to ask whether it is there wraps nothing", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, []), service("b", B, [])]), given: Array<Given> = [], calls: Array<string> = []
  yield* host.install(optional(given), { intercept: [Interception.make({ key: A, wrap: (inner) => { calls.push(inner); return `mine(${inner})` } })] })
  yield* host.awaitIdle()
  const { a, b, runtime } = the(given[0])
  expect(yield* a.isThere).toBe(true)
  expect(calls).toEqual([])
  expect([yield* a.use(value), yield* a.use(value), yield* b.use(value)]).toEqual([Option.some("mine(a)"), Option.some("mine(a)"), Option.some("b")])
  expect(calls).toEqual(["a", "a"])
  const seen: Array<unknown> = []
  yield* Effect.scoped(Effect.andThen(runtime.whenAvailable({ b, a }, (services) => Effect.sync(() => { seen.push(services) })), settle))
  expect(seen).toEqual([{ b: "b", a: "mine(a)" }])
  // What code of the plugin asks of the host is no capture.
  expect(yield* host.use(A, value)).toBe("a")
  expect((yield* host.inspect("ui")).interceptions).toEqual([{ key: "test/A", source: "install" }])
}))

it.effect("BEH-BR-152: a wrapper that throws keeps its own consumer from starting, and nobody else", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, [])]), log: Array<string> = []
  yield* host.install(reader("bad", log), { intercept: [crash()] })
  yield* host.install(reader("good", log), { intercept: [tag("W")] })
  yield* host.awaitIdle()
  expect(log).toEqual(["good: W(a)"])
  expect(yield* entry(host, "bad")).toMatchObject({ state: "failed", failure: { phase: "activation", code: "InterceptionFailed", message: "an interception of test/A failed: no wrapper" } })
  expect(states(yield* host.snapshot)).toEqual({ a: "active", bad: "failed", good: "active" })
  expect((yield* host.inspect("a")).leases).toBe(0)
}))

it.effect("BEH-BR-152: one that throws at a use of an optional service fails that use alone, and gives its lease back", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, [])]), given: Array<Given> = []
  yield* host.install(optional(given), { intercept: [crash()] })
  yield* host.awaitIdle()
  let ran = false
  const exit = yield* Effect.exit(the(given[0]).a.use(() => Effect.sync(() => { ran = true })))
  expect(failureOf(exit)).toEqual(new Error("no wrapper"))
  expect(Exit.isFailure(exit) && exit.cause.reasons.map((x) => x._tag)).toEqual(["Die"])
  expect(ran).toBe(false)
  expect((yield* host.inspect("a")).leases).toBe(0)
  expect(states(yield* host.snapshot)).toEqual({ a: "active", ui: "active" })
}))

for (const [onFailure, state] of [["ignore", "active"], ["restart", "active"], ["fail-plugin", "failed"]] as const)
  it.effect(`BEH-BR-134, 152: one that throws as a \`whenAvailable\` run starts is a failure of that run: ${onFailure}`, () => Effect.gen(function* () {
    const { host } = yield* installed([service("a", A, [])]), given: Array<Given> = []
    let ran = 0, calls = 0
    // The second time it works.
    yield* host.install(optional(given), { intercept: [Interception.make({ key: A, wrap: (inner) => { if (++calls === 1) throw new Error("no wrapper"); return inner } })] })
    yield* host.awaitIdle()
    const scope = yield* Deferred.make<void>(), { a, runtime } = the(given[0])
    yield* Effect.forkChild(Effect.scoped(Effect.andThen(runtime.whenAvailable({ a }, () => Effect.sync(() => { ran++ }), { onFailure, name: "x" }), Deferred.await(scope))))
    yield* settle
    expect([ran, calls, (yield* host.inspect("a")).leases]).toEqual([0, 1, 0])
    const shown = yield* entry(host, "ui")
    expect(shown?.state).toBe(state)
    if (onFailure === "fail-plugin") expect(shown).toMatchObject({ failure: { phase: "runtime", message: "whenAvailable x: no wrapper" } })
    yield* pass("1 second")
    expect(ran).toBe(onFailure === "restart" ? 1 : 0)
    yield* Deferred.succeed(scope, undefined)
  }))

it.effect("BEH-BR-152: the provider's removal waits for nothing that a wrapper holds, and stops its consumer first", () => Effect.gen(function* () {
  const log: Array<string> = [], { host } = yield* installed([service("a", A, [], log)])
  yield* host.install(service("b", C, [A], log), { intercept: [tag("W")] })
  yield* host.install(service("d", D, [A], log))
  yield* host.awaitIdle()
  const seen = yield* recorder(host)
  yield* host.remove("a")
  yield* settle
  expect(log.slice(0, 2).sort()).toEqual(["b closed before W(a)", "d closed before a"])
  expect(log.slice(2)).toEqual(["a closed"])
  expect(seen.map(brief)).toContain("plugin-removed a")
}))
