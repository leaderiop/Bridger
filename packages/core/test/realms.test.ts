// One definition once per tenant: which provider a service means where (references/core behaviour 17, BEH-BR-145 to 150).
import { describe, expect } from "@effect/vitest"
import { Context, Deferred, Effect, Exit, Fiber, Layer, Scope, Stream } from "effect"
import { NextConfig, GateRefused, Bridger, DuplicateRealm, HostClosed, HostSnapshot, InvalidDefinition, Plugin, RealmInUse, ServiceUnavailable, UnknownRealm } from "../src/index.js"
import { A, audit, B, brief, by, C, closable, failureOf, fork, gate, holding, recorder, service, settle, told, containing, D, based } from "./support.js"
import { it } from "./watched.js"

/** Says which provider it was built with. */
const reader = (id: string, from: Context.Key<A, string>, provides: Context.Key<B, string> = B) => Plugin.fromLayer({ id, requires: [from], provides: [provides], build: Layer.effect(provides, Effect.map(from, (x) => `${id} on ${x}`)) })
const named = (id: string, value: string) => Plugin.fromLayer({ id, requires: [], provides: [A], build: Layer.succeed(A, value) })
const tenant = (id: string) => ({ id, realm: "tenant" })
const where = (s: HostSnapshot) => Object.fromEntries(s.plugins.map((p) => [`${p.id}@${p.realm}`, p.state]))
const value = <X>(x: X) => Effect.succeed(x)

it.effect("BEH-BR-145: the id of a realm is a name, as that of a plugin is", () => Effect.gen(function* () {
  const { host } = yield* closable(), before = yield* host.snapshot
  for (const id of ["", " ", " acme", "acme\n"]) expect(yield* Effect.flip(host.defineRealm(id, { isolate: [] }))).toMatchObject({ _tag: "InvalidRealm", id, reason: "id is empty, not a string, or has surrounding whitespace" })
  expect(yield* host.snapshot).toBe(before)
  yield* host.defineRealm("acme/north 1", { isolate: [] })
}))

it.effect("BEH-BR-145: what is given in the wrong one of the two options of `defineRealm` is refused, not passed over", () => Effect.gen(function* () {
  const { host } = yield* closable(), realm = { isolate: [], ...by("ada") }, operation = { ...by("ada"), provideNonIsolated: "allow" }
  expect(String(failureOf(yield* Effect.exit(host.defineRealm("acme", realm))))).toBe('Error: defineRealm: the option "context" is none of arrange, config, interceptions, isolate, mandatoryInterceptions, provideNonIsolated')
  expect(String(failureOf(yield* Effect.exit(host.defineRealm("acme", { isolate: [] }, operation))))).toBe('Error: defineRealm: the option "provideNonIsolated" is none of context')
  expect(yield* Effect.flip(host.realm("acme"))).toMatchObject({ _tag: "UnknownRealm" })
}))

it.effect("BEH-BR-145, 147: one definition runs once in each realm that isolates its services, each on its own provider", () => Effect.gen(function* () {
  const { close, host } = yield* closable()
  for (const realm of ["one", "two"]) {
    const here = yield* host.defineRealm(realm, { isolate: [A, B] })
    yield* here.install(named("db", realm))
    const plugin = yield* here.install(reader("repo", A))
    expect(plugin).toMatchObject({ id: "repo", realm })
  }
  yield* host.awaitIdle({ everyRealm: true })
  const one = yield* host.realm("one"), two = yield* host.realm("two")
  expect(yield* one.use(B, value)).toBe("repo on one")
  expect(yield* two.useAll({ A, B }, value)).toEqual({ A: "two", B: "repo on two" })
  expect(yield* Effect.scoped(two.lease({ A }))).toEqual({ A: "two" })
  // Nothing leaks out of a realm that isolates it.
  expect(failureOf(yield* Effect.exit(host.use(A, value)))).toEqual(new ServiceUnavailable({ serviceId: A.key }))
  expect(failureOf(yield* Effect.exit(one.install(named("db", "again"))))).toMatchObject({ _tag: "DuplicatePlugin", id: "db", realm: "one" })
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
  const inTenant = yield* host.defineRealm("tenant", { isolate: [B], provideNonIsolated: "allow" })
  yield* inTenant.install(service("a", A, []))
  yield* inTenant.install(reader("b", A))
  yield* host.install(reader("b", A))
  yield* host.awaitIdle({ everyRealm: true })
  // `a` serves everybody, so nobody else can provide it, in either realm.
  expect(yield* host.use(A, value)).toBe("a")
  for (const realm of ["default", "tenant"]) expect(failureOf(yield* Effect.exit((yield* host.realm(realm)).install(service("other", A, []))))).toMatchObject({ _tag: "DuplicateProvider", provider: tenant("a") })
  yield* close
}))

it.effect("BEH-BR-146: a realm that isolates a service of the application does not see the application's", () => Effect.gen(function* () {
  const { close, host } = yield* closable({ base: based(A, "base") })
  const inTenant = yield* host.defineRealm("tenant", { isolate: [A, B] })
  const inOpen = yield* host.defineRealm("open", { isolate: [B], provideNonIsolated: "allow" })
  for (const realm of ["default", "tenant", "open"]) yield* (yield* host.realm(realm)).install(reader("b", A))
  yield* host.awaitIdle({ everyRealm: true })
  expect(where(yield* host.snapshot)).toEqual({ "b@default": "active", "b@tenant": "waiting", "b@open": "active" })
  yield* (yield* inTenant.install(named("a", "own"))).requireActive()
  yield* host.awaitIdle({ everyRealm: true })
  expect([yield* host.use(B, value), yield* inTenant.use(B, value)]).toEqual(["b on base", "b on own"])
  expect(failureOf(yield* Effect.exit(inOpen.install(named("a", "own"))))).toMatchObject({ _tag: "DuplicateProvider", provider: "base" })
  yield* close
}))

it.effect("BEH-BR-146: a realm refuses a plugin that would provide a service to every realm, unless it is defined to allow that", () => Effect.gen(function* () {
  const { close, host } = yield* closable(), refused = new InvalidDefinition({ id: "x", reason: `non-isolated-provide-in-realm: ${B.key}: list it in \`isolate\` of the realm, or install the plugin in the default realm` })
  const inTenant = yield* host.defineRealm("tenant", { isolate: [A] })
  for (const disabled of [false, true]) expect(failureOf(yield* Effect.exit(inTenant.install(service("x", B, []), { disabled })))).toEqual(refused)
  yield* inTenant.install(service("x", A, []))
  expect(failureOf(yield* Effect.exit(inTenant.replace(service("x", B, []), { config: NextConfig.source })))).toMatchObject(refused)
  yield* inTenant.replace(named("x", "new"))
  yield* host.awaitIdle({ everyRealm: true })
  expect(yield* inTenant.use(A, value)).toBe("new")
  yield* close
}))

it.effect("BEH-BR-146: a host that says what tenants share refuses whatever else would be in the default realm, or be looked for there", () => Effect.gen(function* () {
  const { close, host } = yield* closable({ base: based(C, "base"), shared: [B] })
  const inTenant = yield* host.defineRealm("tenant", { isolate: [A] }), inOpen = yield* host.defineRealm("open", { isolate: [], provideNonIsolated: "allow" })
  const reason = containing(`not-shared: ${A.key}: `), user = Plugin.fromLayer({ id: "user", requires: [A], provides: [], build: Layer.empty })
  // Shared, the application's own, and the tenant's own.
  yield* host.install(service("b", B, [C]))
  yield* inTenant.install(service("a", A, [B, C]))
  yield* inTenant.install(user)
  const { revision } = yield* host.awaitIdle({ everyRealm: true })
  for (const install of [
    host.install(service("a", A, [])), host.install(service("a", A, []), { disabled: true }), host.install(user),
    inOpen.install(service("a", A, [])), inOpen.install(user)
  ]) expect(failureOf(yield* Effect.exit(install))).toMatchObject({ _tag: "InvalidDefinition", reason })
  expect(failureOf(yield* Effect.exit(host.replace(service("b", B, [A]), { config: NextConfig.source })))).toMatchObject({ _tag: "InvalidDefinition", reason })
  expect((yield* host.reconcile([{ plugin: user }], { prune: false })).rejected).toMatchObject([{ id: "user", realm: "default", reason: { _tag: "InvalidDefinition", reason } }])
  // What the realm itself refuses comes first: there, to isolate it is the way out.
  expect(failureOf(yield* Effect.exit(inTenant.install(service("d", D, []))))).toMatchObject({ reason: containing(`non-isolated-provide-in-realm: ${D.key}: `) })
  expect(failureOf(yield* Effect.exit(host.install(service("c", C, []))))).toMatchObject({ _tag: "DuplicateProvider", provider: "base" })
  expect(yield* host.snapshot).toMatchObject({ revision })
  expect(where(yield* host.snapshot)).toEqual({ "b@default": "active", "a@tenant": "active", "user@tenant": "active" })
  // An optional service may be missing. A child is refused like any other plugin, and its parent hears of it.
  yield* host.install(Plugin.fromLayer({ id: "asks", requires: [], provides: [], optional: [A], build: Layer.empty }))
  yield* inTenant.install(Plugin.fromLayer({ id: "p", requires: [], provides: [], build: Layer.effectDiscard(Effect.gen(function* () {
    const { install } = yield* Plugin.Runtime
    expect(failureOf(yield* Effect.exit(install(service("kid", A, []), { realm: "default" })))).toMatchObject({ _tag: "InvalidDefinition", reason })
  })) }))
  yield* host.awaitIdle({ everyRealm: true })
  expect(where(yield* host.snapshot)).toMatchObject({ "asks@default": "active", "p@tenant": "active" })
  yield* close
}))

it.effect("BEH-BR-146: tenants that share nothing have the application's own services in common, and no other", () => Effect.gen(function* () {
  const { close, host } = yield* closable({ base: based(C, "base"), shared: [] })
  const inTenant = yield* host.defineRealm("tenant", { isolate: [A] })
  expect(failureOf(yield* Effect.exit(host.install(service("b", B, []))))).toMatchObject({ _tag: "InvalidDefinition", reason: containing(`not-shared: ${B.key}: `) })
  yield* inTenant.install(service("a", A, [C]))
  yield* host.awaitIdle({ everyRealm: true })
  expect(yield* inTenant.use(A, value)).toBe("a")
  expect(failureOf(yield* Effect.exit(host.use(A, value)))).toEqual(new ServiceUnavailable({ serviceId: A.key }))
  yield* close
}))

it.effect("BEH-BR-147: a realm that is not defined is a mistake of the caller", () => Effect.gen(function* () {
  const { close, host } = yield* closable()
  expect(failureOf(yield* Effect.exit(host.realm("nowhere")))).toEqual(new UnknownRealm({ id: "nowhere" }))
  expect(failureOf(yield* Effect.exit(host.remove({ id: "b", realm: "nowhere" })))).toMatchObject({ _tag: "UnknownPlugin", id: "b", realm: "nowhere" })
  yield* close
}))

it.effect("BEH-BR-147: what a realm gives acts on that realm alone, whatever the others have under the same names", () => Effect.gen(function* () {
  const { close, host } = yield* closable()
  const acme = yield* host.defineRealm("acme", { isolate: [A] }), again = yield* host.realm("acme"), other = yield* host.realm("default")
  expect([acme.id, again.id, other.id]).toEqual(["acme", "acme", "default"])
  yield* host.install(named("db", "shared"))
  yield* acme.install(named("db", "acme"))
  yield* host.awaitIdle({ everyRealm: true })
  expect([yield* host.use(A, value), yield* other.use(A, value), yield* acme.use(A, value), yield* again.useAll({ A }, value), yield* Effect.scoped(acme.lease({ A }))]).toEqual(["shared", "shared", "acme", { A: "acme" }, { A: "acme" }])
  // Every operation that names a plugin.
  const states = Effect.map(host.snapshot, where)
  yield* acme.disable("db")
  expect(yield* states).toEqual({ "db@default": "active", "db@acme": "disabled" })
  yield* acme.enable("db")
  yield* host.awaitIdle({ everyRealm: true })
  yield* acme.restart("db")
  yield* acme.reconfigure("db", NextConfig.source)
  yield* host.awaitIdle({ everyRealm: true })
  yield* acme.replace(named("db", "new"))
  yield* host.awaitIdle({ everyRealm: true })
  expect([yield* acme.use(A, value), yield* host.use(A, value), (yield* acme.inspect("db")).realm, (yield* host.inspect("db")).realm]).toEqual(["new", "shared", "acme", "default"])
  for (const call of [acme.retry("nobody"), acme.abort("nobody"), acme.retryCleanup("nobody")]) expect(failureOf(yield* Effect.exit(call))).toMatchObject({ _tag: "UnknownPlugin", id: "nobody", realm: "acme" })
  yield* again.remove("db")
  expect(yield* states).toEqual({ "db@default": "active" })
  expect(failureOf(yield* Effect.exit(acme.remove("db")))).toMatchObject({ _tag: "UnknownPlugin", id: "db", realm: "acme" })
  yield* close
}))

it.effect("BEH-BR-148: a cycle is one only where the services mean the plugins along it", () => Effect.gen(function* () {
  const { close, host } = yield* closable()
  const inTenant = yield* host.defineRealm("tenant", { isolate: [A], provideNonIsolated: "allow" })
  yield* host.install(service("b", B, [A]))
  // Its B is that of `b`, but the A of `b` is not that of the tenant.
  yield* inTenant.install(service("a", A, [B]))
  expect(failureOf(yield* Effect.exit(host.install(service("a", A, [B]))))).toMatchObject({ _tag: "DependencyCycle", path: [{ id: "a", realm: "default" }, { id: "b", realm: "default" }] })
  yield* inTenant.install(service("c", C, [A]))
  expect(failureOf(yield* Effect.exit(host.replace(service("b", B, [C]), { config: NextConfig.source })))).toMatchObject({ _tag: "DependencyCycle", path: [{ id: "b", realm: "default" }, tenant("c"), tenant("a")] })
  yield* close
}))

it.effect("BEH-BR-148: a provider stops after its users in every realm, and only those", () => Effect.gen(function* () {
  const log: Array<string> = [], { close, host } = yield* closable()
  yield* host.defineRealm("tenant", { isolate: [B] })
  const inApart = yield* host.defineRealm("apart", { isolate: [A, B] })
  yield* host.install(service("a", A, [], log))
  yield* inApart.install(service("a", A, []))
  for (const realm of ["default", "tenant", "apart"]) yield* (yield* host.realm(realm)).install(service("b", B, [A], log))
  yield* host.awaitIdle({ everyRealm: true })
  yield* host.remove("a")
  expect(log).toEqual(["b closed before a", "b closed before a", "a closed"])
  expect(where(yield* host.snapshot)).toEqual({ "a@apart": "active", "b@default": "waiting", "b@tenant": "waiting", "b@apart": "active" })
  yield* close
}))

it.effect("BEH-BR-088, 147: a lease in one realm keeps no operation from the plugin of the same id in another", () => Effect.gen(function* () {
  const { close, host } = yield* closable()
  const inTenant = yield* host.defineRealm("tenant", { isolate: [A] })
  for (const realm of ["default", "tenant"]) yield* (yield* host.realm(realm)).install(service("a", A, []))
  yield* host.awaitIdle({ everyRealm: true })
  yield* inTenant.use(A, () => Effect.gen(function* () {
    expect(failureOf(yield* Effect.exit(host.remove(tenant("a"))))).toMatchObject({ _tag: "WouldDeadlock", ...tenant("a") })
    yield* host.remove("a")
  }))
  expect(where(yield* host.snapshot)).toEqual({ "a@tenant": "active" })
  yield* close
}))

it.effect("BEH-BR-149: a snapshot shows what each realm isolates and what can be used in it", () => Effect.gen(function* () {
  const { close, host } = yield* closable({ base: based(C, "base") }), own = [Bridger.Events.key, Bridger.Host.key]
  const inTenant = yield* host.defineRealm("tenant", { isolate: [C, A] })
  yield* host.install(service("b", B, []))
  yield* inTenant.install(service("a", A, []))
  const { availableServiceIds, realms } = yield* host.awaitIdle({ everyRealm: true })
  expect(realms).toEqual([
    { id: "default", isolatedServiceIds: [], availableServiceIds },
    { id: "tenant", isolatedServiceIds: [A.key, C.key], availableServiceIds: [...own, A.key, B.key] }
  ])
  expect(availableServiceIds).toEqual([...own, B.key, C.key])
  yield* close
}))

it.effect("BEH-BR-121, 147: a child goes into the realm of its parent, or into the one its mount names", () => Effect.gen(function* () {
  const { close, host } = yield* closable(), seen: Array<unknown> = []
  const inTenant = yield* host.defineRealm("tenant", { isolate: [A, B] })
  yield* inTenant.install(Plugin.fromLayer({ id: "p", requires: [], provides: [], optional: [A], build: Layer.effectDiscard(Effect.gen(function* () {
    const { install } = yield* Plugin.Runtime, a = yield* Plugin.Optional(A)
    // What the plugin asks for itself is looked up in its own realm too.
    const kid = yield* install(named("kid", "own"))
    const other = yield* install(named("kid", "shared"), { realm: "default" })
    seen.push({ id: kid.id, realm: kid.realm }, { id: other.id, realm: other.realm })
    yield* kid.requireActive()
    seen.push(yield* a.isThere, yield* a.use(value))
    seen.push(failureOf(yield* Effect.exit(install(named("lost", ""), { realm: "nowhere" }))))
  })) }))
  const { plugins } = yield* host.awaitIdle({ everyRealm: true })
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

it.effect("BEH-BR-335, INV-BR-044: a realm is retired once no plugin is installed in it, and its name is free again", () => Effect.gen(function* () {
  const { close, host } = yield* closable(), refused = <X, E>(effect: Effect.Effect<X, E>) => Effect.map(Effect.exit(effect), failureOf), gone = new UnknownRealm({ id: "tenant" })
  const inTenant = yield* host.defineRealm("tenant", { isolate: [A, B] })
  yield* host.install(named("db", "all"))
  yield* inTenant.install(named("db", "tenant"))
  yield* inTenant.install(reader("off", A), { disabled: true })
  yield* host.awaitIdle({ everyRealm: true })
  const { revision } = yield* host.snapshot
  expect(yield* refused(host.retireRealm("tenant"))).toEqual(new RealmInUse({ id: "tenant", plugins: ["db", "off"] }))
  yield* inTenant.reconcile([])
  expect(yield* refused(host.retireRealm("tenant"))).toMatchObject({ message: "realm tenant is in use: remove db, off first" })
  expect(yield* refused(host.retireRealm("default"))).toEqual(new RealmInUse({ id: "default", plugins: [] }))
  expect(yield* refused(host.retireRealm("nobody"))).toEqual(new UnknownRealm({ id: "nobody" }))
  expect(yield* host.snapshot).toMatchObject({ revision, realms: [{ id: "default" }, { id: "tenant" }] })
  expect(yield* inTenant.use(A, value)).toBe("tenant")

  yield* inTenant.remove("off")
  yield* inTenant.remove("db")
  const before = (yield* host.snapshot).revision
  yield* host.retireRealm("tenant")
  expect(yield* host.snapshot).toMatchObject({ revision: before + 1, realms: [{ id: "default" }], plugins: [{ id: "db", realm: "default", state: "active" }] })
  for (const call of [host.realm("tenant"), host.retireRealm("tenant"), inTenant.install(named("db", "late")), inTenant.reconcile([{ plugin: named("db", "late") }]), inTenant.use(A, value), inTenant.useAll({ A }, value), Effect.scoped(inTenant.lease({ A }))])
    expect(yield* refused<unknown, unknown>(call)).toEqual(gone)

  // Another realm of that name is another realm: an old handle does not reach it.
  yield* host.defineRealm("tenant", { isolate: [B] })
  for (const call of [inTenant.use(A, value), inTenant.remove("db"), inTenant.snapshot, inTenant.awaitIdle()]) expect(yield* refused<unknown, unknown>(call)).toEqual(gone)
  yield* close
  expect(yield* refused(host.retireRealm("tenant"))).toEqual(new HostClosed())
}))

it.effect("BEH-BR-335: a tenant leaves with one call for its plugins, whoever installed them, and one for its realm", () => Effect.gen(function* () {
  const { host } = yield* closable(), tenant = yield* host.defineRealm("tenant", { isolate: [A, B] }), log: Array<string> = []
  yield* host.install(named("db", "all"))
  yield* tenant.install(service("db", A, [], log))
  yield* tenant.reconcile([{ plugin: service("repo", B, [A], log) }], { scope: "shop" })
  yield* tenant.install(Plugin.fromLayer({ id: "parent", requires: [], provides: [], build: Layer.effectDiscard(Effect.flatMap(Plugin.Runtime, ({ install }) => install(service("child", C, [], log)))) }))
  yield* tenant.install(reader("off", A), { disabled: true })
  yield* host.awaitIdle({ everyRealm: true })
  const seen = yield* recorder(host)
  log.splice(0)
  yield* tenant.removeAll(by("ada"))
  yield* settle
  // The latest first. The child went with its parent.
  expect(seen.flatMap((e) => e.type === "plugin-removed" ? [e.plugin.id] : [])).toEqual(["off", "parent", "repo", "db"])
  expect(where(yield* host.snapshot)).toEqual({ "db@default": "active" })
  yield* tenant.removeAll()
  yield* host.retireRealm("tenant")
  expect(failureOf(yield* Effect.exit(tenant.removeAll()))).toEqual(new UnknownRealm({ id: "tenant" }))
}))

it.effect("BEH-BR-335: one that cannot be removed is named, the others are gone, and another call goes on", () => Effect.gen(function* () {
  const { host } = yield* closable(), tenant = yield* host.defineRealm("tenant", { isolate: [A, B] }), used = yield* Deferred.make<void>()
  yield* tenant.install(named("db", "x"))
  yield* tenant.install(reader("later", A))
  yield* host.awaitIdle({ everyRealm: true })
  yield* tenant.disable("later")
  const holds = yield* fork(tenant.use(A, () => Deferred.await(used)))
  yield* settle
  expect(yield* Effect.flip(tenant.removeAll({ drain: 0 }))).toMatchObject({ _tag: "RemoveAllFailed", failed: [{ id: "db", realm: "tenant", reason: { _tag: "DrainTimeout" } }] })
  expect(where(yield* host.snapshot)).toEqual({ "db@tenant": "active" })
  yield* Deferred.succeed(used, undefined)
  yield* Fiber.join(holds)
  yield* tenant.removeAll()
  expect(where(yield* host.snapshot)).toEqual({})
}))

it.effect("BEH-BR-335: what waited for its approval meanwhile neither enters a retired realm nor retires one in use", () => Effect.gen(function* () {
  const held = yield* Deferred.make<void>(), waits = new Set<string>()
  const port = gate((r) => waits.has(r.operation) ? Deferred.await(held) : Effect.void), scope = yield* Scope.make(), host = yield* port.guarded(Scope.provide(Bridger.make(), scope))
  const one = yield* host.defineRealm("one", { isolate: [A] }), two = yield* host.defineRealm("two", { isolate: [A] }), three = yield* host.defineRealm("three", { isolate: [A] })
  waits.add("install")
  const install = yield* fork(one.install(named("db", "x"))), list = yield* fork(two.reconcile([{ plugin: named("db", "x") }]))
  yield* host.retireRealm("one")
  // The list was for the realm that had the name, and not for the one that has it now.
  yield* host.retireRealm("two")
  yield* host.defineRealm("two", { isolate: [A] })
  waits.delete("install")
  waits.add("retireRealm")
  const retire = yield* fork(host.retireRealm("three"))
  yield* three.install(named("db", "x"))
  yield* Deferred.succeed(held, undefined)
  const errorOf = (call: typeof install | typeof list | typeof retire) => Effect.map(Fiber.join<Exit.Exit<unknown, unknown>, never>(call), failureOf)
  expect(yield* errorOf(install)).toEqual(new UnknownRealm({ id: "one" }))
  expect(yield* errorOf(list)).toEqual(new UnknownRealm({ id: "two" }))
  expect(yield* errorOf(retire)).toEqual(new RealmInUse({ id: "three", plugins: ["db"] }))
  yield* host.awaitIdle({ everyRealm: true })
  expect(yield* host.snapshot).toMatchObject({ plugins: [{ id: "db", realm: "three", state: "active" }], realms: [{ id: "default" }, { id: "three" }, { id: "two" }] })
  yield* Scope.close(scope, Exit.void)
}))

it.effect("BEH-BR-335, 196, 210: the end of a realm is approved and recorded like any change", () => Effect.gen(function* () {
  const store = audit(), port = gate((r) => r.operation === "retireRealm" && r.target?.id === "blocked" ? Effect.fail(new GateRefused({ reason: "no" })) : Effect.void)
  const scope = yield* Scope.make(), host = yield* port.guarded(store.wired(Scope.provide(Bridger.make(), scope)))
  for (const id of ["tenant", "blocked"]) yield* host.defineRealm(id, { isolate: [A] }, by(id))
  yield* settle
  store.records.length = port.asked.length = 0
  yield* host.retireRealm("tenant", by("one"))
  expect(failureOf(yield* Effect.exit(host.retireRealm("blocked", by("two"))))).toMatchObject({ _tag: "OperationRejected", target: { id: "blocked", realm: "blocked" } })
  yield* Effect.exit(host.retireRealm("default", by("three")))
  yield* settle
  expect((yield* host.snapshot).realms.map(({ id }) => id)).toEqual(["default", "blocked"])
  expect(port.asked.map(({ operation, target }) => [operation, target])).toEqual([["retireRealm", tenant("tenant")], ["retireRealm", { id: "blocked", realm: "blocked" }]])
  expect(store.records.map(told)).toEqual(["retireRealm tenant requested", "retireRealm tenant completed", "retireRealm blocked rejected OperationRejected"])
  expect([...port.asked, ...store.records].filter((x) => "definition" in x || "before" in x || "after" in x)).toEqual([])
  yield* Scope.close(scope, Exit.void)
}))

it.effect("BEH-BR-107: a closing host stops every realm, users first", () => Effect.gen(function* () {
  const log: Array<string> = [], { host } = yield* closable({ timeouts: { drain: "1 second" } }), until = yield* Deferred.make<void>()
  const inTenant = yield* host.defineRealm("tenant", { isolate: [B] })
  yield* host.install(service("a", A, [], log))
  yield* inTenant.install(service("b", B, [A], log))
  yield* host.awaitIdle({ everyRealm: true })
  yield* holding(host, A, until, log)
  const closing = yield* fork(host.shutdown())
  yield* Deferred.succeed(until, undefined)
  yield* settle
  expect(log).toEqual(["b closed before a", "callback done", "a closed"])
  expect(closing.pollUnsafe()).toMatchObject({ value: { value: { stopped: [tenant("b"), { id: "a", realm: "default" }], failed: [] } } })
}))

it.effect("BEH-BR-042, 148: a plugin that waits for its turn to build does not lose it to a provider that leaves another realm", () => Effect.gen(function* () {
  const { close, host } = yield* closable({ limits: { concurrency: 1 } }), until = yield* Deferred.make<void>()
  yield* host.defineRealm("tenant", { isolate: [A] })
  for (const realm of ["default", "tenant"]) yield* (yield* host.realm(realm)).install(service("a", A, []))
  yield* host.awaitIdle({ everyRealm: true })
  yield* host.install(Plugin.fromLayer({ id: "slow", requires: [], provides: [], build: Layer.effectDiscard(Deferred.await(until)) }))
  yield* host.install(service("b", B, [A]))
  const seen = yield* recorder(host)
  yield* host.remove(tenant("a"))
  yield* settle
  expect(seen.map(brief)).toEqual(["active>stopping a operator", "plugin-removed a"])
  yield* Deferred.succeed(until, undefined)
  yield* host.awaitIdle({ everyRealm: true })
  expect(where(yield* host.snapshot)).toMatchObject({ "b@default": "active" })
  yield* close
}))

describe("BEH-BR-145: the host that code of a realm has acts in that realm", () => {
  /** Hands out the host as its plugin has it. */
  const insider = (got: Array<Bridger.Host>) => Plugin.fromLayer({ id: "insider", requires: [Bridger.Host], provides: [], build: Layer.effectDiscard(Effect.map(Bridger.Host, (host) => { got.push(host) })) })
  const plain = (id: string) => Plugin.fromLayer({ id, requires: [], provides: [], build: Layer.empty })
  const own = <I>(key: Context.Key<I, string>, text: string) => Plugin.fromLayer({ id: "db", requires: [], provides: [key], build: Layer.succeed(key, text) })
  const inside = Effect.gen(function* () {
    const { host } = yield* closable(), acme = yield* host.defineRealm("acme", { isolate: [A] }), got: Array<Bridger.Host> = []
    yield* host.install(own(A, "shared"))
    yield* host.install(service("common", B, []))
    yield* acme.install(own(A, "acme's"))
    yield* acme.install(insider(got))
    yield* host.awaitIdle({ everyRealm: true })
    const [its] = got
    if (!its) return yield* Effect.die("it did not start")
    return { acme, host, its }
  })
  const at = (realm: string, id: string) => ({ id, realm })

  it.effect("a plugin uses, installs, lists and removes there", () => Effect.gen(function* () {
    const { host, its } = yield* inside
    expect([yield* its.use(A, Effect.succeed), yield* its.use(B, Effect.succeed)]).toEqual(["acme's", "common"])
    expect((yield* its.install(service("mine", C, []), { disabled: true }).pipe(Effect.flip))._tag).toBe("InvalidDefinition")
    expect(yield* its.install(plain("mine"))).toMatchObject(at("acme", "mine"))
    expect(yield* its.reconcile([{ plugin: plain("listed") }])).toMatchObject({ installed: [at("acme", "listed")], removed: [] })
    yield* its.requireActive(["mine", "listed"])
    expect((yield* its.inspect("db")).realm).toBe("acme")
    yield* its.remove("db")
    expect((yield* host.snapshot).plugins.map(({ id, realm }) => `${realm} ${id}`).toSorted()).toEqual(["acme insider", "acme listed", "acme mine", "default common", "default db"])
    expect(yield* host.use(A, Effect.succeed)).toBe("shared")
  }))
  it.effect("another realm has to be named, and what is not of a realm is the same", () => Effect.gen(function* () {
    const { host, its } = yield* inside
    expect(yield* Effect.flatMap(its.realm("default"), (shared) => shared.use(A, Effect.succeed))).toBe("shared")
    yield* its.disable(at("default", "db"))
    expect((yield* host.snapshot).plugins.find(({ id, realm }) => id === "db" && realm === "default")?.state).toBe("disabled")
    expect(yield* its.snapshot).toBe(yield* host.snapshot)
    expect(yield* host.use(Bridger.Host, Effect.succeed)).toBe(host)
  }))
  it.effect("so does what `use` of its handle gives, one for all of them, and a shared service keeps the host that it was built with", () => Effect.gen(function* () {
    const { acme, host, its } = yield* inside
    expect(yield* acme.use(Bridger.Host, Effect.succeed)).toBe(its)
    const Reader = Context.Service<{ readonly read: Effect.Effect<string, unknown> }>("test/Reader")
    yield* host.install(Plugin.fromLayer({ id: "reader", requires: [Bridger.Host], provides: [Reader], build: Layer.effect(Reader, Effect.map(Bridger.Host, (shared) => ({ read: shared.use(A, Effect.succeed) }))) }))
    yield* host.awaitIdle()
    expect(yield* acme.use(Reader, ({ read }) => read)).toBe("shared")
  }))
  it.effect("one that was kept beyond the realm finds it gone", () => Effect.gen(function* () {
    const { acme, host, its } = yield* inside
    yield* acme.remove("insider")
    yield* acme.remove("db")
    yield* host.retireRealm("acme")
    expect(failureOf(yield* Effect.exit(its.use(B, Effect.succeed)))).toEqual(new UnknownRealm({ id: "acme" }))
  }))
})

it.effect("BEH-BR-149: the handle of a realm shows that realm alone, and its feed tells only what changes there, until it is gone", () => Effect.gen(function* () {
  const { host } = yield* closable(), one = yield* host.defineRealm("one", { isolate: [A] }), two = yield* host.defineRealm("two", { isolate: [A] }), seen: Array<ReadonlyArray<string>> = []
  const feed = yield* Effect.forkChild(Stream.runForEach(one.changes, ({ plugins }) => Effect.sync(() => { seen.push(plugins.map((x) => `${x.id}@${x.realm} ${x.state}`)) })))
  yield* settle
  yield* two.install(named("db", "x"))
  yield* host.awaitIdle({ everyRealm: true })
  yield* settle
  expect(seen).toEqual([[]])
  yield* one.install(named("db", "x"), { disabled: true })
  yield* settle
  expect(yield* one.snapshot).toMatchObject({ id: "one", isolatedServiceIds: [A.key], plugins: [{ id: "db", realm: "one" }] })
  yield* one.removeAll()
  yield* host.retireRealm("one")
  yield* Fiber.join(feed)
  expect([seen.at(1), seen.at(-1)]).toEqual([["db@one disabled"], []])
  expect(yield* Effect.flip(one.snapshot)).toEqual(new UnknownRealm({ id: "one" }))
}))

it.effect("BEH-BR-034: builds that hang in one realm do not keep those of another from starting, and who waits for a place shows it", () => Effect.gen(function* () {
  const { host } = yield* closable(), one = yield* host.defineRealm("one", { isolate: [] }), two = yield* host.defineRealm("two", { isolate: [] })
  const hangs = (id: string) => Plugin.fromLayer({ id, requires: [], provides: [], build: Layer.effectDiscard(Effect.never) }), fine = (id: string) => Plugin.fromLayer({ id, requires: [], provides: [], build: Layer.empty })
  for (const id of ["a", "b", "c", "d", "e"]) yield* one.install(hangs(id))
  yield* settle
  expect((yield* one.snapshot).plugins.map((x) => x.state === "starting" && x.phase)).toEqual(["building", "building", "building", "queued", "queued"])
  yield* two.install(fine("x"))
  yield* two.install(fine("y"))
  yield* two.requireActive(["x", "y"])
}))
