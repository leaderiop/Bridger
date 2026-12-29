// One definition once per tenant: which provider a service means where (references/core behaviour 17, BEH-BR-145 to 150).
import { expect } from "@effect/vitest"
import { Context, Deferred, Effect, Exit, Layer, Scope } from "effect"
import { GateRefused, Bridger, DuplicateRealm, HostClosed, HostSnapshot, InvalidDefinition, Plugin, ServiceUnavailable, UnknownRealm } from "../src/index.js"
import { A, audit, B, brief, by, C, closable, failureOf, fork, gate, holding, recorder, service, settle, told, containing } from "./support.js"
import { it } from "./watched.js"

/** Says which provider it was built with. */
const reader = (id: string, from: Context.Key<A, string>, provides: Context.Key<B, string> = B) => Plugin.define({ id, requires: [from], provides: [provides], build: Layer.effect(provides, Effect.map(from, (x) => `${id} on ${x}`)) })
const named = (id: string, value: string) => Plugin.define({ id, requires: [], provides: [A], build: Layer.succeed(A, value) })
const tenant = (id: string) => ({ id, realm: "tenant" })
const where = (s: HostSnapshot) => Object.fromEntries(s.plugins.map((p) => [`${p.id}@${p.realm}`, p.state]))
const value = <X>(x: X) => Effect.succeed(x)

it.effect("BEH-BR-145, 147: one definition runs once in each realm that isolates its services, each on its own provider", () => Effect.gen(function* () {
  const { close, host } = yield* closable()
  for (const realm of ["one", "two"]) {
    yield* host.defineRealm(realm, { isolate: [A, B] })
    yield* host.install(named("db", realm), { realm })
    const { plugin } = yield* host.install(reader("repo", A), { realm })
    expect(plugin).toEqual({ id: "repo", realm })
  }
  yield* host.awaitIdle()
  expect(yield* host.use(B, value, { realm: "one" })).toBe("repo on one")
  expect(yield* host.useAll({ A, B }, value, { realm: "two" })).toEqual({ A: "two", B: "repo on two" })
  expect(yield* Effect.scoped(host.lease({ A }, { realm: "two" }))).toEqual({ A: "two" })
  // Nothing leaks out of a realm that isolates it.
  expect(failureOf(yield* Effect.exit(host.use(A, value)))).toEqual(new ServiceUnavailable({ serviceId: A.key }))
  expect(failureOf(yield* Effect.exit(host.install(named("db", "again"), { realm: "one" })))).toMatchObject({ _tag: "DuplicatePlugin", id: "db", realm: "one" })
  // An operation on one of them leaves the other alone.
  yield* host.remove({ id: "db", realm: "one" })
  expect(where(yield* host.snapshot)).toEqual({ "repo@one": "waiting", "db@two": "active", "repo@two": "active" })
  expect(failureOf(yield* Effect.exit(host.remove("db")))).toMatchObject({ _tag: "UnknownPlugin", id: "db", realm: "default" })
  yield* close
}))

it.effect("BEH-BR-145: a realm is defined once, and cannot isolate what belongs to the host", () => Effect.gen(function* () {
  const { close, host } = yield* closable(), isolate: Array<Plugin.Keys[number]> = [A]
  // Fixed at the call, whatever becomes of the caller's list before it runs.
  const defining = host.defineRealm("tenant", { isolate })
  isolate.push(B)
  yield* defining
  const { revision } = yield* host.snapshot
  for (const id of ["default", "tenant"]) expect(failureOf(yield* Effect.exit(host.defineRealm(id, { isolate: [] })))).toEqual(new DuplicateRealm({ id }))
  for (const key of [Bridger.Host, Bridger.Events]) expect(failureOf(yield* Effect.exit(host.defineRealm("default", { isolate: [key] })))).toMatchObject({ _tag: "InvalidRealm", id: "default", reason: containing(key.key) })
  expect(yield* host.snapshot).toMatchObject({ revision, realms: [{ id: "default", isolatedServiceIds: [] }, { id: "tenant", isolatedServiceIds: [A.key] }] })
  yield* close
  expect(failureOf(yield* Effect.exit(host.defineRealm("late", { isolate: [] })))).toEqual(new HostClosed())
}))

it.effect("BEH-BR-146: a service that the realm does not isolate is that of the default realm, for its users and its providers", () => Effect.gen(function* () {
  const { close, host } = yield* closable()
  yield* host.defineRealm("tenant", { isolate: [B], provideNonIsolated: "allow" })
  yield* host.install(service("a", A, []), { realm: "tenant" })
  yield* host.install(reader("b", A), { realm: "tenant" })
  yield* host.install(reader("b", A))
  yield* host.awaitIdle()
  // `a` serves everybody, so nobody else can provide it, in either realm.
  expect(yield* host.use(A, value)).toBe("a")
  for (const realm of ["default", "tenant"]) expect(failureOf(yield* Effect.exit(host.install(service("other", A, []), { realm })))).toMatchObject({ _tag: "DuplicateProvider", provider: tenant("a") })
  yield* close
}))

it.effect("BEH-BR-146: a realm that isolates a service of the application does not see the application's", () => Effect.gen(function* () {
  const { close, host } = yield* closable({ base: Context.make(A, "base") })
  yield* host.defineRealm("tenant", { isolate: [A, B] })
  yield* host.defineRealm("open", { isolate: [B], provideNonIsolated: "allow" })
  for (const realm of ["default", "tenant", "open"]) yield* host.install(reader("b", A), { realm })
  yield* host.awaitIdle()
  expect(where(yield* host.snapshot)).toEqual({ "b@default": "active", "b@tenant": "waiting", "b@open": "active" })
  yield* (yield* host.install(named("a", "own"), { realm: "tenant" })).awaitActive()
  yield* host.awaitIdle()
  expect([yield* host.use(B, value), yield* host.use(B, value, { realm: "tenant" })]).toEqual(["b on base", "b on own"])
  expect(failureOf(yield* Effect.exit(host.install(named("a", "own"), { realm: "open" })))).toMatchObject({ _tag: "DuplicateProvider", provider: "base" })
  yield* close
}))

it.effect("BEH-BR-146: a realm refuses a plugin that would provide a service to every realm, unless it is defined to allow that", () => Effect.gen(function* () {
  const { close, host } = yield* closable(), refused = new InvalidDefinition({ id: "x", reason: `non-isolated-provide-in-realm: ${B.key}` })
  yield* host.defineRealm("tenant", { isolate: [A] })
  for (const disabled of [false, true]) expect(failureOf(yield* Effect.exit(host.install(service("x", B, []), { realm: "tenant", disabled })))).toEqual(refused)
  yield* host.install(service("x", A, []), { realm: "tenant" })
  expect(failureOf(yield* Effect.exit(host.replace(service("x", B, []), { realm: "tenant" })))).toMatchObject({ _tag: "ReplaceError", ...tenant("x"), cause: refused })
  yield* host.replace(named("x", "new"), { realm: "tenant" })
  yield* host.awaitIdle()
  expect(yield* host.use(A, value, { realm: "tenant" })).toBe("new")
  yield* close
}))

it.effect("BEH-BR-147: a realm that is not defined is a mistake of the caller, and changes nothing", () => Effect.gen(function* () {
  const { close, host } = yield* closable({ base: Context.make(A, "base") }), realm = "nowhere", unknown = new UnknownRealm({ id: realm })
  const { revision } = yield* host.snapshot
  let ran = false
  const run = () => Effect.sync(() => { ran = true })
  // Before what is wrong with the definition.
  expect(failureOf(yield* Effect.exit(host.install(service(" ", B, []), { realm })))).toEqual(unknown)
  expect(failureOf(yield* Effect.exit(host.use(A, run, { realm })))).toEqual(unknown)
  expect(failureOf(yield* Effect.exit(host.useAll({ A }, run, { realm })))).toEqual(unknown)
  expect(failureOf(yield* Effect.exit(Effect.scoped(host.lease({ A }, { realm }))))).toEqual(unknown)
  expect(failureOf(yield* Effect.exit(host.replace(service("b", B, []), { realm })))).toMatchObject({ _tag: "UnknownPlugin", id: "b", realm })
  expect([ran, (yield* host.snapshot).revision]).toEqual([false, revision])
  yield* close
}))

it.effect("BEH-BR-148: a cycle is one only where the services mean the plugins along it", () => Effect.gen(function* () {
  const { close, host } = yield* closable()
  yield* host.defineRealm("tenant", { isolate: [A], provideNonIsolated: "allow" })
  yield* host.install(service("b", B, [A]))
  // Its B is that of `b`, but the A of `b` is not that of the tenant.
  yield* host.install(service("a", A, [B]), { realm: "tenant" })
  expect(failureOf(yield* Effect.exit(host.install(service("a", A, [B]))))).toMatchObject({ _tag: "DependencyCycle", path: [{ id: "a", realm: "default" }, { id: "b", realm: "default" }] })
  yield* host.install(service("c", C, [A]), { realm: "tenant" })
  expect(failureOf(yield* Effect.exit(host.replace(service("b", B, [C]))))).toMatchObject({ _tag: "ReplaceError", cause: { _tag: "DependencyCycle", path: [{ id: "b", realm: "default" }, tenant("c"), tenant("a")] } })
  yield* close
}))

it.effect("BEH-BR-148: a provider stops after its users in every realm, and only those", () => Effect.gen(function* () {
  const log: Array<string> = [], { close, host } = yield* closable()
  yield* host.defineRealm("tenant", { isolate: [B] })
  yield* host.defineRealm("apart", { isolate: [A, B] })
  yield* host.install(service("a", A, [], log))
  yield* host.install(service("a", A, []), { realm: "apart" })
  for (const realm of ["default", "tenant", "apart"]) yield* host.install(service("b", B, [A], log), { realm })
  yield* host.awaitIdle()
  yield* host.remove("a")
  expect(log).toEqual(["b closed before a", "b closed before a", "a closed"])
  expect(where(yield* host.snapshot)).toEqual({ "a@apart": "active", "b@default": "waiting", "b@tenant": "waiting", "b@apart": "active" })
  yield* close
}))

it.effect("BEH-BR-088, 147: a lease in one realm keeps no operation from the plugin of the same id in another", () => Effect.gen(function* () {
  const { close, host } = yield* closable()
  yield* host.defineRealm("tenant", { isolate: [A] })
  for (const realm of ["default", "tenant"]) yield* host.install(service("a", A, []), { realm })
  yield* host.awaitIdle()
  yield* host.use(A, () => Effect.gen(function* () {
    expect(failureOf(yield* Effect.exit(host.remove(tenant("a"))))).toMatchObject({ _tag: "WouldDeadlock", ...tenant("a") })
    yield* host.remove("a")
  }), { realm: "tenant" })
  expect(where(yield* host.snapshot)).toEqual({ "a@tenant": "active" })
  yield* close
}))

it.effect("BEH-BR-149: a snapshot shows what each realm isolates and what can be used in it", () => Effect.gen(function* () {
  const { close, host } = yield* closable({ base: Context.make(C, "base") }), own = [Bridger.Events.key, Bridger.Host.key]
  yield* host.defineRealm("tenant", { isolate: [C, A] })
  yield* host.install(service("b", B, []))
  yield* host.install(service("a", A, []), { realm: "tenant" })
  const { availableServiceIds, realms } = yield* host.awaitIdle()
  expect(realms).toEqual([
    { id: "default", isolatedServiceIds: [], availableServiceIds },
    { id: "tenant", isolatedServiceIds: [A.key, C.key], availableServiceIds: [...own, A.key, B.key] }
  ])
  expect(availableServiceIds).toEqual([...own, B.key, C.key])
  yield* close
}))

it.effect("BEH-BR-121, 147: a child goes into the realm of its parent, or into the one its mount names", () => Effect.gen(function* () {
  const { close, host } = yield* closable(), seen: Array<unknown> = []
  yield* host.defineRealm("tenant", { isolate: [A, B] })
  yield* host.install(Plugin.define({ id: "p", requires: [], provides: [], optional: [A], build: Layer.effectDiscard(Effect.gen(function* () {
    const { install } = yield* Plugin.Runtime, a = yield* Plugin.Optional(A)
    // What the plugin asks for itself is looked up in its own realm too.
    const kid = yield* install(named("kid", "own"))
    seen.push(kid.plugin, (yield* install(named("kid", "shared"), { realm: "default" })).plugin)
    yield* kid.awaitActive()
    seen.push(yield* a.isThere, yield* a.use(value))
    seen.push(failureOf(yield* Effect.exit(install(named("lost", ""), { realm: "nowhere" }))))
  })) }), { realm: "tenant" })
  const { plugins } = yield* host.awaitIdle()
  expect(seen).toMatchObject([tenant("p/kid"), { id: "p/kid", realm: "default" }, true, { value: "own" }, { _tag: "UnknownRealm", id: "nowhere" }])
  expect(plugins.map(({ id, parentId, realm }) => [id, realm, parentId])).toEqual([["p", "tenant", undefined], ["p/kid", "tenant", tenant("p")], ["p/kid", "default", tenant("p")]])
  yield* host.remove(tenant("p"))
  expect((yield* host.snapshot).plugins).toEqual([])
  yield* close
}))

it.effect("BEH-BR-188, 196, 210: the definition of a realm is approved and recorded like any change", () => Effect.gen(function* () {
  const store = audit(), port = gate((r) => r.target?.id === "blocked" ? Effect.fail(new GateRefused({ reason: "no" })) : Effect.void)
  const scope = yield* Scope.make(), host = yield* port.guarded(store.wired(Scope.provide(Bridger.make(), scope)))
  yield* host.defineRealm("tenant", { isolate: [A] }, by("one"))
  expect(failureOf(yield* Effect.exit(host.defineRealm("blocked", { isolate: [] }, by("two"))))).toMatchObject({ _tag: "OperationRejected", target: { id: "blocked", realm: "blocked" }, refusal: { by: "gate", reason: "no" } })
  // Refused before anybody is asked.
  yield* Effect.exit(host.defineRealm("tenant", { isolate: [] }, by("three")))
  yield* settle
  expect((yield* host.snapshot).realms.map(({ id }) => id)).toEqual(["default", "tenant"])
  expect(port.asked.map(({ operation, target }) => [operation, target])).toEqual([["defineRealm", tenant("tenant")], ["defineRealm", { id: "blocked", realm: "blocked" }]])
  expect(store.records.map(told)).toEqual(["defineRealm tenant requested", "defineRealm tenant completed", "defineRealm blocked rejected OperationRejected"])
  // It is no plugin, so there is no definition of one to name.
  expect([...port.asked, ...store.records].filter((x) => "definition" in x || "before" in x || "after" in x)).toEqual([])
  yield* Scope.close(scope, Exit.void)
}))

it.effect("BEH-BR-107: a closing host stops every realm, users first", () => Effect.gen(function* () {
  const log: Array<string> = [], { host } = yield* closable({ drainTimeout: "1 second" }), until = yield* Deferred.make<void>()
  yield* host.defineRealm("tenant", { isolate: [B] })
  yield* host.install(service("a", A, [], log))
  yield* host.install(service("b", B, [A], log), { realm: "tenant" })
  yield* host.awaitIdle()
  yield* holding(host, A, until, log)
  const closing = yield* fork(host.shutdown())
  yield* Deferred.succeed(until, undefined)
  yield* settle
  expect(log).toEqual(["b closed before a", "callback done", "a closed"])
  expect(closing.pollUnsafe()).toMatchObject({ value: { value: { stopped: [tenant("b"), { id: "a", realm: "default" }], failed: [] } } })
}))

it.effect("BEH-BR-042, 148: a plugin that waits for its turn to build does not lose it to a provider that leaves another realm", () => Effect.gen(function* () {
  const { close, host } = yield* closable({ concurrency: 1 }), until = yield* Deferred.make<void>()
  yield* host.defineRealm("tenant", { isolate: [A] })
  for (const realm of ["default", "tenant"]) yield* host.install(service("a", A, []), { realm })
  yield* host.awaitIdle()
  yield* host.install(Plugin.define({ id: "slow", requires: [], provides: [], build: Layer.effectDiscard(Deferred.await(until)) }))
  yield* host.install(service("b", B, [A]))
  const seen = yield* recorder(host)
  yield* host.remove(tenant("a"))
  yield* settle
  expect(seen.map(brief)).toEqual(["active>stopping a operator", "plugin-removed a"])
  yield* Deferred.succeed(until, undefined)
  yield* host.awaitIdle()
  expect(where(yield* host.snapshot)).toMatchObject({ "b@default": "active" })
  yield* close
}))
