// One definition once per tenant: which provider a service means where (references/core behaviour 17, BEH-BR-145 to 150).
import { describe, expect } from "@effect/vitest"
import { Context, Deferred, Effect, Exit, Fiber, Layer, Option, Scope, Stream } from "effect"
import { ContributionRegistry, Interception, MandatoryInterception, GateRefused, Bridger, RealmMismatch, HostClosed, HostSnapshot, InvalidDefinition, Plugin, RealmInUse, ServiceUnavailable, UnknownPlugin, UnknownRealm, RealmRetiring, WouldDeadlock } from "../src/index.js"
import { A, audit, B, brief, by, C, closable, failureOf, fork, gate, holding, pass, recorder, service, settle, told, containing, D, based } from "./support.js"
import { it } from "./watched.js"

/** Says which provider it was built with. */
const reader = (id: string, from: Context.Key<A, string>, provides: Context.Key<B, string> = B) => Plugin.fromLayer({ id, requires: [from], provides: [provides] }, () => Layer.effect(provides, Effect.map(from, (x) => `${id} on ${x}`)))
const named = (id: string, value: string) => Plugin.fromLayer({ id, requires: [], provides: [A] }, () => Layer.succeed(A, value))
const tenant = (id: string) => ({ id, realm: "tenant" })
const where = (s: HostSnapshot) => Object.fromEntries(s.plugins.map((p) => [`${p.id}@${p.realm}`, p.state]))
const value = <X>(x: X) => Effect.succeed(x)

it.effect("BEH-BR-145: the id of a realm is a name, as that of a plugin is", () => Effect.gen(function* () {
  const { host } = yield* closable(), before = yield* host.snapshot
  for (const id of ["", " ", " acme", "acme\n"]) expect(yield* Effect.flip(host.realms.open(id, { isolate: [] }))).toMatchObject({ _tag: "InvalidRealm", id, reason: "id is empty, not a string, or has surrounding whitespace" })
  expect(yield* host.snapshot).toBe(before)
  yield* host.realms.open("acme/north 1", { isolate: [] })
}))

it.effect("BEH-BR-145: what is given in the wrong one of the two options of `realms.open` is refused, not passed over", () => Effect.gen(function* () {
  const { host } = yield* closable(), realm = { isolate: [], ...by("ada") }, operation = { ...by("ada"), provideNonIsolated: "allow" }
  expect(String(failureOf(yield* Effect.exit(host.realms.open("acme", realm))))).toBe('Error: realms.open: the option "context" is none of arrange, config, interceptions, isolate, mandatoryInterceptions, provideNonIsolated')
  expect(String(failureOf(yield* Effect.exit(host.realms.open("acme", { isolate: [] }, operation))))).toBe('Error: realms.open: the option "provideNonIsolated" is none of context')
  expect(yield* Effect.flip(host.realms.get("acme"))).toMatchObject({ _tag: "UnknownRealm" })
}))

it.effect("BEH-BR-145, 147: one definition runs once in each realm that isolates its services, each on its own provider", () => Effect.gen(function* () {
  const { close, host } = yield* closable()
  for (const realm of ["one", "two"]) {
    const here = yield* host.realms.open(realm, { isolate: [A, B] })
    yield* here.install(named("db", realm))
    const plugin = yield* here.install(reader("repo", A))
    expect(plugin).toMatchObject({ id: "repo", realm })
  }
  yield* host.awaitIdle({ everyRealm: true })
  const one = yield* host.realms.get("one"), two = yield* host.realms.get("two")
  expect(yield* one.use(B, value)).toBe("repo on one")
  expect(yield* two.useAll({ A, B }, value)).toEqual({ A: "two", B: "repo on two" })
  expect(yield* Effect.scoped(two.lease({ A }))).toEqual({ A: "two" })
  // Nothing leaks out of a realm that isolates it.
  expect(failureOf(yield* Effect.exit(host.use(A, value)))).toEqual(new ServiceUnavailable({ serviceId: A.key }))
  expect(failureOf(yield* Effect.exit(one.install(named("db", "again"))))).toMatchObject({ _tag: "DuplicatePlugin", id: "db", realm: "one" })
  // An operation on one of them leaves the other alone.
  yield* host.plugin({ id: "db", realm: "one" }).remove()
  expect(where(yield* host.snapshot)).toEqual({ "repo@one": "waiting", "db@two": "active", "repo@two": "active" })
  expect(failureOf(yield* Effect.exit(host.plugin("db").remove()))).toMatchObject({ _tag: "UnknownPlugin", id: "db", realm: "default" })
  yield* close
}))

it.effect("BEH-BR-145: a realm is defined once, and cannot isolate what belongs to the host", () => Effect.gen(function* () {
  const { close, host } = yield* closable(), isolate: Array<Plugin.Keys[number]> = [A]
  // Fixed at the call, whatever becomes of the caller's list before it runs.
  const defining = host.realms.open("tenant", { isolate })
  isolate.push(B)
  yield* defining
  const { revision } = yield* host.snapshot
  for (const [id, differs] of [["default", "provideNonIsolated"], ["tenant", "isolate"]] as const) expect(failureOf(yield* Effect.exit(host.realms.open(id, { isolate: [] })))).toEqual(new RealmMismatch({ id, differs: [differs] }))
  for (const key of [Bridger.Host, Bridger.Events]) expect(failureOf(yield* Effect.exit(host.realms.open("default", { isolate: [key] })))).toMatchObject({ _tag: "InvalidRealm", id: "default", reason: containing(key.key) })
  expect(yield* host.snapshot).toMatchObject({ revision, realms: [{ id: "default", isolatedServiceIds: [] }, { id: "tenant", isolatedServiceIds: [A.key] }] })
  yield* close
  expect(failureOf(yield* Effect.exit(host.realms.open("late", { isolate: [] })))).toEqual(new HostClosed())
}))

it.effect("BEH-BR-146: a service that the realm does not isolate is that of the default realm, for its users and its providers", () => Effect.gen(function* () {
  const { close, host } = yield* closable()
  const inTenant = yield* host.realms.open("tenant", { isolate: [B], provideNonIsolated: "allow" })
  yield* inTenant.install(service("a", A, []))
  yield* inTenant.install(reader("b", A))
  yield* host.install(reader("b", A))
  yield* host.awaitIdle({ everyRealm: true })
  // `a` serves everybody, so nobody else can provide it, in either realm.
  expect(yield* host.use(A, value)).toBe("a")
  for (const realm of ["default", "tenant"]) expect(failureOf(yield* Effect.exit((yield* host.realms.get(realm)).install(service("other", A, []))))).toMatchObject({ _tag: "DuplicateProvider", provider: tenant("a") })
  yield* close
}))

it.effect("BEH-BR-146: a realm that isolates a service of the application does not see the application's", () => Effect.gen(function* () {
  const { close, host } = yield* closable({ base: based(A, "base") })
  const inTenant = yield* host.realms.open("tenant", { isolate: [A, B] })
  const inOpen = yield* host.realms.open("open", { isolate: [B], provideNonIsolated: "allow" })
  for (const realm of ["default", "tenant", "open"]) yield* (yield* host.realms.get(realm)).install(reader("b", A))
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
  const inTenant = yield* host.realms.open("tenant", { isolate: [A] })
  for (const disabled of [false, true]) expect(failureOf(yield* Effect.exit(inTenant.install(service("x", B, []), { disabled })))).toEqual(refused)
  yield* inTenant.install(service("x", A, []))
  expect(failureOf(yield* Effect.exit(inTenant.plugin("x").replace(service("x", B, []), { configFrom: "source" })))).toMatchObject(refused)
  yield* inTenant.plugin("x").replace(named("x", "new"))
  yield* host.awaitIdle({ everyRealm: true })
  expect(yield* inTenant.use(A, value)).toBe("new")
  yield* close
}))

it.effect("BEH-BR-146: a host that says what tenants share refuses whatever else would be in the default realm, or be looked for there", () => Effect.gen(function* () {
  const { close, host } = yield* closable({ base: based(C, "base"), shared: [B] })
  const inTenant = yield* host.realms.open("tenant", { isolate: [A] }), inOpen = yield* host.realms.open("open", { isolate: [], provideNonIsolated: "allow" })
  const reason = containing(`not-shared: ${A.key}: `), user = Plugin.fromLayer({ id: "user", requires: [A], provides: [] }, () => Layer.empty)
  // Shared, the application's own, and the tenant's own.
  yield* host.install(service("b", B, [C]))
  yield* inTenant.install(service("a", A, [B, C]))
  yield* inTenant.install(user)
  const { revision } = yield* host.awaitIdle({ everyRealm: true })
  for (const install of [
    host.install(service("a", A, [])), host.install(service("a", A, []), { disabled: true }), host.install(user),
    inOpen.install(service("a", A, [])), inOpen.install(user)
  ]) expect(failureOf(yield* Effect.exit(install))).toMatchObject({ _tag: "InvalidDefinition", reason })
  expect(failureOf(yield* Effect.exit(host.plugin("b").replace(service("b", B, [A]), { configFrom: "source" })))).toMatchObject({ _tag: "InvalidDefinition", reason })
  expect((yield* host.reconcile("default", [{ plugin: user }], { onFailure: "report", prune: false })).rejected).toMatchObject([{ id: "user", realm: "default", reason: { _tag: "InvalidDefinition", reason } }])
  // What the realm itself refuses comes first: there, to isolate it is the way out.
  expect(failureOf(yield* Effect.exit(inTenant.install(service("d", D, []))))).toMatchObject({ reason: containing(`non-isolated-provide-in-realm: ${D.key}: `) })
  expect(failureOf(yield* Effect.exit(host.install(service("c", C, []))))).toMatchObject({ _tag: "DuplicateProvider", provider: "base" })
  expect(yield* host.snapshot).toMatchObject({ revision })
  expect(where(yield* host.snapshot)).toEqual({ "b@default": "active", "a@tenant": "active", "user@tenant": "active" })
  // An optional service may be missing. A child is refused like any other plugin, and its parent hears of it.
  yield* host.install(Plugin.fromLayer({ id: "asks", requires: [], provides: [], optional: [A] }, () => Layer.empty))
  yield* inTenant.install(Plugin.fromLayer({ id: "p", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
    const { mount } = yield* Plugin.Runtime
    expect(failureOf(yield* Effect.exit(mount(service("kid", A, []), { realm: "default" })))).toMatchObject({ _tag: "InvalidDefinition", reason })
  }))))
  yield* host.awaitIdle({ everyRealm: true })
  expect(where(yield* host.snapshot)).toMatchObject({ "asks@default": "active", "p@tenant": "active" })
  yield* close
}))

it.effect("BEH-BR-146: tenants that share nothing have the application's own services in common, and no other", () => Effect.gen(function* () {
  const { close, host } = yield* closable({ base: based(C, "base"), shared: [] })
  const inTenant = yield* host.realms.open("tenant", { isolate: [A] })
  expect(failureOf(yield* Effect.exit(host.install(service("b", B, []))))).toMatchObject({ _tag: "InvalidDefinition", reason: containing(`not-shared: ${B.key}: `) })
  yield* inTenant.install(service("a", A, [C]))
  yield* host.awaitIdle({ everyRealm: true })
  expect(yield* inTenant.use(A, value)).toBe("a")
  expect(failureOf(yield* Effect.exit(host.use(A, value)))).toEqual(new ServiceUnavailable({ serviceId: A.key }))
  yield* close
}))

it.effect("BEH-BR-147: a realm that is not defined is a mistake of the caller", () => Effect.gen(function* () {
  const { close, host } = yield* closable()
  expect(failureOf(yield* Effect.exit(host.realms.get("nowhere")))).toEqual(new UnknownRealm({ id: "nowhere" }))
  expect(failureOf(yield* Effect.exit(host.plugin({ id: "b", realm: "nowhere" }).remove()))).toMatchObject({ _tag: "UnknownPlugin", id: "b", realm: "nowhere" })
  yield* close
}))

it.effect("BEH-BR-147: what a realm gives acts on that realm alone, whatever the others have under the same names", () => Effect.gen(function* () {
  const { close, host } = yield* closable()
  const acme = yield* host.realms.open("acme", { isolate: [A] }), again = yield* host.realms.get("acme"), other = yield* host.realms.get("default")
  expect([acme.id, again.id, other.id]).toEqual(["acme", "acme", "default"])
  yield* host.install(named("db", "shared"))
  yield* acme.install(named("db", "acme"))
  yield* host.awaitIdle({ everyRealm: true })
  expect([yield* host.use(A, value), yield* other.use(A, value), yield* acme.use(A, value), yield* again.useAll({ A }, value), yield* Effect.scoped(acme.lease({ A }))]).toEqual(["shared", "shared", "acme", { A: "acme" }, { A: "acme" }])
  // Every operation that names a plugin.
  const states = Effect.map(host.snapshot, where)
  yield* acme.plugin("db").disable()
  expect(yield* states).toEqual({ "db@default": "active", "db@acme": "disabled" })
  yield* acme.plugin("db").enable()
  yield* host.awaitIdle({ everyRealm: true })
  yield* acme.plugin("db").restart()
  yield* acme.plugin("db").reconfigure({ configFrom: "source" })
  yield* host.awaitIdle({ everyRealm: true })
  yield* acme.plugin("db").replace(named("db", "new"))
  yield* host.awaitIdle({ everyRealm: true })
  expect([yield* acme.use(A, value), yield* host.use(A, value), (yield* acme.plugin("db").inspect).realm, (yield* host.plugin("db").inspect).realm]).toEqual(["new", "shared", "acme", "default"])
  for (const call of [acme.plugin("nobody").retry(), acme.plugin("nobody").abort(), acme.plugin("nobody").retryCleanup()]) expect(failureOf(yield* Effect.exit<void, unknown, never>(call))).toMatchObject({ _tag: "UnknownPlugin", id: "nobody", realm: "acme" })
  yield* again.plugin("db").remove()
  expect(yield* states).toEqual({ "db@default": "active" })
  expect(failureOf(yield* Effect.exit(acme.plugin("db").remove()))).toMatchObject({ _tag: "UnknownPlugin", id: "db", realm: "acme" })
  yield* close
}))

it.effect("BEH-BR-148: a cycle is one only where the services mean the plugins along it", () => Effect.gen(function* () {
  const { close, host } = yield* closable()
  const inTenant = yield* host.realms.open("tenant", { isolate: [A], provideNonIsolated: "allow" })
  yield* host.install(service("b", B, [A]))
  // Its B is that of `b`, but the A of `b` is not that of the tenant.
  yield* inTenant.install(service("a", A, [B]))
  expect(failureOf(yield* Effect.exit(host.install(service("a", A, [B]))))).toMatchObject({ _tag: "DependencyCycle", path: [{ id: "a", realm: "default" }, { id: "b", realm: "default" }] })
  yield* inTenant.install(service("c", C, [A]))
  expect(failureOf(yield* Effect.exit(host.plugin("b").replace(service("b", B, [C]), { configFrom: "source" })))).toMatchObject({ _tag: "DependencyCycle", path: [{ id: "b", realm: "default" }, tenant("c"), tenant("a")] })
  yield* close
}))

it.effect("BEH-BR-148: a provider stops after its users in every realm, and only those", () => Effect.gen(function* () {
  const log: Array<string> = [], { close, host } = yield* closable()
  yield* host.realms.open("tenant", { isolate: [B] })
  const inApart = yield* host.realms.open("apart", { isolate: [A, B] })
  yield* host.install(service("a", A, [], log))
  yield* inApart.install(service("a", A, []))
  for (const realm of ["default", "tenant", "apart"]) yield* (yield* host.realms.get(realm)).install(service("b", B, [A], log))
  yield* host.awaitIdle({ everyRealm: true })
  yield* host.plugin("a").remove()
  expect(log).toEqual(["b closed before a", "b closed before a", "a closed"])
  expect(where(yield* host.snapshot)).toEqual({ "a@apart": "active", "b@default": "waiting", "b@tenant": "waiting", "b@apart": "active" })
  yield* close
}))

it.effect("BEH-BR-088, 147: a lease in one realm keeps no operation from the plugin of the same id in another", () => Effect.gen(function* () {
  const { close, host } = yield* closable()
  const inTenant = yield* host.realms.open("tenant", { isolate: [A] })
  for (const realm of ["default", "tenant"]) yield* (yield* host.realms.get(realm)).install(service("a", A, []))
  yield* host.awaitIdle({ everyRealm: true })
  yield* inTenant.use(A, () => Effect.gen(function* () {
    expect(failureOf(yield* Effect.exit(host.plugin(tenant("a")).remove()))).toMatchObject({ _tag: "WouldDeadlock", ...tenant("a") })
    yield* host.plugin("a").remove()
  }))
  expect(where(yield* host.snapshot)).toEqual({ "a@tenant": "active" })
  yield* close
}))

it.effect("BEH-BR-149: a snapshot shows what each realm isolates and what can be used in it", () => Effect.gen(function* () {
  const { close, host } = yield* closable({ base: based(C, "base") }), own = [Bridger.Events.key, Bridger.Host.key]
  const inTenant = yield* host.realms.open("tenant", { isolate: [C, A] })
  yield* host.install(service("b", B, []))
  yield* inTenant.install(service("a", A, []))
  const { availableServiceIds, realms } = yield* host.awaitIdle({ everyRealm: true })
  expect(realms).toEqual([
    { id: "default", state: "open", isolatedServiceIds: [], availableServiceIds },
    { id: "tenant", state: "open", isolatedServiceIds: [A.key, C.key], availableServiceIds: [...own, A.key, B.key] }
  ])
  expect(availableServiceIds).toEqual([...own, B.key, C.key])
  yield* close
}))

it.effect("BEH-BR-121, 147: a child goes into the realm of its parent, or into the one its mount names", () => Effect.gen(function* () {
  const { close, host } = yield* closable(), seen: Array<unknown> = []
  const inTenant = yield* host.realms.open("tenant", { isolate: [A, B] })
  yield* inTenant.install(Plugin.fromLayer({ id: "p", requires: [], provides: [], optional: [A] }, () => Layer.effectDiscard(Effect.gen(function* () {
    const { mount } = yield* Plugin.Runtime, a = yield* Plugin.Optional(A)
    // What the plugin asks for itself is looked up in its own realm too.
    const kid = yield* mount(named("kid", "own"))
    const other = yield* mount(named("kid", "shared"), { realm: "default" })
    seen.push({ id: kid.id, realm: kid.realm }, { id: other.id, realm: other.realm })
    yield* kid.requireActive()
    seen.push(yield* a.isThere, yield* a.use(value))
    seen.push(failureOf(yield* Effect.exit(mount(named("lost", ""), { realm: "nowhere" }))))
  }))))
  const { plugins } = yield* host.awaitIdle({ everyRealm: true })
  expect(seen).toMatchObject([tenant("p/kid"), { id: "p/kid", realm: "default" }, true, { value: "own" }, { _tag: "UnknownRealm", id: "nowhere" }])
  expect(plugins.map(({ id, parentId, realm }) => [id, realm, parentId])).toEqual([["p", "tenant", undefined], ["p/kid", "tenant", tenant("p")], ["p/kid", "default", tenant("p")]])
  yield* host.plugin(tenant("p")).remove()
  expect((yield* host.snapshot).plugins).toEqual([])
  yield* close
}))

it.effect("BEH-BR-188, 196, 210: the definition of a realm is approved and recorded like any change", () => Effect.gen(function* () {
  const store = audit(), port = gate((r) => r.target?.id === "blocked" ? Effect.fail(new GateRefused({ reason: "no" })) : Effect.void)
  const scope = yield* Scope.make(), host = yield* port.guarded(store.wired(Scope.provide(Bridger.make(), scope)))
  yield* host.realms.open("tenant", { isolate: [A] }, by("one"))
  expect(failureOf(yield* Effect.exit(host.realms.open("blocked", { isolate: [] }, by("two"))))).toMatchObject({ _tag: "OperationRejected", target: { id: "blocked", realm: "blocked" }, refusal: { by: "gate", reason: "no" } })
  // Refused before anybody is asked.
  yield* Effect.exit(host.realms.open("tenant", { isolate: [] }, by("three")))
  yield* settle
  expect((yield* host.snapshot).realms.map(({ id }) => id)).toEqual(["default", "tenant"])
  expect(port.asked.map(({ operation, target }) => [operation, target])).toEqual([["defineRealm", tenant("tenant")], ["defineRealm", { id: "blocked", realm: "blocked" }]])
  expect(store.records.map(told)).toEqual(["defineRealm tenant requested", "defineRealm tenant completed", "defineRealm blocked rejected OperationRejected"])
  // It is no plugin, so there is no definition of one to name.
  expect([...port.asked, ...store.records].filter((x) => "definition" in x || "before" in x || "after" in x)).toEqual([])
  yield* Scope.close(scope, Exit.void)
}))

it.effect("BEH-BR-145: `open` gives the realm that is there, if it is the same, and asks and records nothing; else it says what differs", () => Effect.gen(function* () {
  const store = audit(), port = gate(), scope = yield* Scope.make(), host = yield* port.guarded(store.wired(Scope.provide(Bridger.make(), scope)))
  const interceptions = [Interception.replace(A, (x) => x)], config = () => Effect.succeed({}), arrange = [ContributionRegistry.arrangement<string>("menu", Option.some)]
  const options = { isolate: [A, B], interceptions, config, arrange }, first = yield* host.realms.open("tenant", options)
  yield* first.install(named("db", "x"))
  yield* settle
  const { revision } = yield* host.snapshot
  store.records.length = port.asked.length = 0
  const again = yield* host.realms.open("tenant", { ...options, isolate: [B, A], provideNonIsolated: "refuse", interceptions: [...interceptions] })
  expect(yield* again.snapshot).toEqual(yield* first.snapshot)
  expect([(yield* host.snapshot).revision, port.asked, store.records]).toEqual([revision, [], []])
  expect((yield* host.realms.open("default", { isolate: [], provideNonIsolated: "allow" })).id).toBe("default")
  for (const [differs, other] of [
    ["isolate", { isolate: [A] }], ["isolate", { isolate: [A, C] }], ["provideNonIsolated", { provideNonIsolated: "allow" }], ["interceptions", { interceptions: [] }], ["config", { config: () => Effect.succeed({}) }], ["arrange", { arrange: [] }],
    ["mandatoryInterceptions", { mandatoryInterceptions: [MandatoryInterception.replace(A, (x) => x)] }]
  ] as const) expect(yield* Effect.flip(host.realms.open("tenant", { ...options, ...other }))).toEqual(new RealmMismatch({ id: "tenant", differs: [differs] }))
  expect(String(yield* Effect.flip(host.realms.open("tenant", { isolate: [A, B] })))).toContain("realm tenant is there already, with another interceptions, config, arrange: `realms.get` gives it as it is. A function, a provider or an interception is the same only if it is the same object")
  yield* Scope.close(scope, Exit.void)
  expect(yield* Effect.flip(host.realms.open("tenant", options))).toEqual(new HostClosed())
}))

it.effect("BEH-BR-145: of two that open a realm at once, both get the one", () => Effect.gen(function* () {
  const store = audit(), open = yield* Deferred.make<void>(), port = gate(() => Deferred.await(open)), scope = yield* Scope.make(), host = yield* port.guarded(store.wired(Scope.provide(Bridger.make(), scope)))
  const calls = yield* fork(Effect.all([host.realms.open("tenant", { isolate: [A] }), host.realms.open("tenant", { isolate: [A] })], { concurrency: 2 }))
  yield* Deferred.succeed(open, undefined)
  const [one, two] = yield* Effect.flatten(Fiber.join(calls))
  yield* one.install(named("db", "x"), { disabled: true })
  expect(where(yield* host.snapshot)).toEqual({ "db@tenant": "disabled" })
  expect((yield* two.snapshot).plugins).toHaveLength(1)
  yield* settle
  expect(store.records.map(told).filter((x) => x.startsWith("defineRealm")).toSorted()).toEqual(["defineRealm tenant completed", "defineRealm tenant completed noop", "defineRealm tenant requested", "defineRealm tenant requested"])
  yield* Scope.close(scope, Exit.void)
}))

it.effect("BEH-BR-335, INV-BR-044: `retire` removes the plugins and then the realm, and its name is free again", () => Effect.gen(function* () {
  const { close, host } = yield* closable(), refused = <X, E>(effect: Effect.Effect<X, E>) => Effect.map(Effect.exit(effect), failureOf), gone = new UnknownRealm({ id: "tenant" })
  const inTenant = yield* host.realms.open("tenant", { isolate: [A, B] }), log: Array<string> = []
  yield* host.install(named("db", "all"))
  yield* inTenant.install(service("db", A, [], log))
  yield* inTenant.reconcile("shop", [{ plugin: service("repo", B, [A], log) }])
  yield* inTenant.install(Plugin.fromLayer({ id: "parent", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Plugin.Runtime, ({ mount }) => mount(service("child", C, [], log))))), { onFailure: "report" })
  yield* inTenant.install(reader("off", A), { disabled: true })
  yield* host.awaitIdle({ everyRealm: true })
  expect(yield* refused(Effect.flatMap(host.realms.get("default"), (it) => it.retire()))).toEqual(new RealmInUse({ id: "default", plugins: [] }))
  expect(where(yield* host.snapshot)).toMatchObject({ "db@default": "active", "db@tenant": "active" })
  const seen = yield* recorder(host), kept = inTenant.plugin("db")
  yield* inTenant.retire()
  yield* settle
  // The latest first. The child went with its parent.
  expect(seen.flatMap((e) => e.type === "plugin-removed" ? [e.plugin.id] : [])).toEqual(["off", "parent", "repo", "db"])
  expect(yield* host.snapshot).toMatchObject({ realms: [{ id: "default" }], plugins: [{ id: "db", realm: "default", state: "active" }] })
  for (const call of [host.realms.get("tenant"), inTenant.retire(), inTenant.install(named("db", "late")), inTenant.reconcile("shop", [{ plugin: named("db", "late") }]), inTenant.use(A, value), inTenant.useAll({ A }, value), Effect.scoped(inTenant.lease({ A }))])
    expect(yield* refused<unknown, unknown>(call)).toEqual(gone)

  // Another realm of that name is another realm: an old handle does not reach it, nor the plugins in it.
  yield* (yield* host.realms.open("tenant", { isolate: [B] })).install(service("db", B, []))
  yield* host.awaitIdle({ everyRealm: true })
  for (const call of [inTenant.use(B, value), inTenant.retire(), inTenant.snapshot, inTenant.awaitIdle()]) expect(yield* refused<unknown, unknown>(call)).toEqual(gone)
  for (const handle of [kept, inTenant.plugin("db")]) {
    expect(yield* handle.state).toBe("uninstalled")
    for (const call of [handle.remove(), handle.inspect]) expect(yield* refused<unknown, unknown>(call)).toEqual(new UnknownPlugin(tenant("db")))
  }
  yield* close
  expect(yield* refused(Effect.flatMap(host.realms.get("tenant"), (it) => it.retire()))).toEqual(new HostClosed())
}))

it.effect("BEH-BR-335: once `retire` has begun nothing new comes in, also when it fails; what is there may finish, and another call goes on", () => Effect.gen(function* () {
  const { host } = yield* closable(), inTenant = yield* host.realms.open("tenant", { isolate: [A, B] }), used = yield* Deferred.make<void>()
  yield* inTenant.install(named("db", "x"))
  yield* inTenant.install(service("other", B, []))
  yield* host.awaitIdle({ everyRealm: true })
  const holds = yield* fork(inTenant.use(A, () => Deferred.await(used)))
  const error = yield* Effect.flip(inTenant.retire({ drain: 0 }))
  expect(error).toMatchObject({ _tag: "RealmInUse", id: "tenant", plugins: [{ id: "db", reason: { _tag: "DrainTimeout" } }] })
  expect(String(error)).toMatch(/realm tenant is still in use: plugin db: /)
  expect(where(yield* host.snapshot)).toEqual({ "db@tenant": "active" })
  const closed = new RealmRetiring({ id: "tenant" }), late = service("late", B, [])
  expect((yield* host.snapshot).realms).toMatchObject([{ id: "default", state: "open" }, { id: "tenant", state: "retiring" }])
  const others = yield* host.install(Plugin.fromLayer({ id: "outside", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Plugin.Runtime, ({ mount }) => Effect.flip(mount(late, { realm: "tenant" })).pipe(Effect.flatMap((error) => Effect.sync(() => { expect(error).toEqual(closed) })))))))
  yield* others.requireActive()
  const news: ReadonlyArray<Effect.Effect<unknown, unknown>> = [inTenant.install(late), inTenant.reconcile("shop", [{ plugin: late }], { onFailure: "report" }), host.realms.open("tenant", { isolate: [A, B] })]
  for (const call of news) expect(yield* Effect.flip(call)).toEqual(closed)
  // The plugin that is left still works for who has the realm.
  expect(yield* (yield* host.realms.get("tenant")).use(A, value)).toBe("x")
  const retiring = yield* fork(inTenant.retire({ drain: "forever" }))
  yield* settle
  yield* Deferred.succeed(used, undefined)
  yield* Fiber.join(holds)
  expect(yield* Fiber.join(retiring)).toEqual(Exit.void)
  expect((yield* host.snapshot).realms.map(({ id }) => id)).toEqual(["default"])
  // Its name is free, and that is another realm.
  yield* (yield* host.realms.open("tenant", { isolate: [B] })).install(late)
}))

it.effect("BEH-BR-335: a caller that holds a plugin of the realm cannot retire it, and nothing has begun", () => Effect.gen(function* () {
  const { host } = yield* closable(), inTenant = yield* host.realms.open("tenant", { isolate: [A] })
  yield* inTenant.install(named("db", "x"))
  yield* host.awaitIdle({ everyRealm: true })
  expect(yield* inTenant.use(A, () => Effect.flip(inTenant.retire()))).toEqual(new RealmInUse({ id: "tenant", plugins: [{ id: "db", reason: new WouldDeadlock(tenant("db")) }] }))
  expect((yield* host.snapshot).realms).toMatchObject([{}, { state: "open" }])
}))

it.effect("BEH-BR-335: what refuses the removals as a whole ends the call with its own error, and the realm stays as it is", () => Effect.gen(function* () {
  const { host } = yield* closable({ attribution: { requireReason: ["remove"] } }), inTenant = yield* host.realms.open("tenant", { isolate: [A] })
  yield* inTenant.install(named("db", "x"))
  yield* host.awaitIdle({ everyRealm: true })
  expect(yield* Effect.flip(inTenant.retire(by("one")))).toMatchObject({ _tag: "ReasonRequired", operation: "remove" })
  expect(where(yield* host.snapshot)).toEqual({ "db@tenant": "active" })
  expect((yield* Effect.flip((yield* host.realms.get("default")).retire())).message).toBe("realm default cannot be retired: every host has it")
}))

it.effect("BEH-BR-335: what waited for its approval meanwhile does not enter a retired realm", () => Effect.gen(function* () {
  const held = yield* Deferred.make<void>(), port = gate((r) => r.operation === "install" ? Deferred.await(held) : Effect.void), scope = yield* Scope.make(), host = yield* port.guarded(Scope.provide(Bridger.make(), scope))
  const one = yield* host.realms.open("one", { isolate: [A] }), two = yield* host.realms.open("two", { isolate: [A] })
  const install = yield* fork(one.install(named("db", "x"))), list = yield* fork(two.reconcile("shop", [{ plugin: named("db", "x") }]))
  yield* one.retire()
  // The list was for the realm that had the name, and not for the one that has it now.
  yield* two.retire()
  yield* host.realms.open("two", { isolate: [A] })
  yield* Deferred.succeed(held, undefined)
  const errorOf = (call: typeof install | typeof list) => Effect.map(Fiber.join<Exit.Exit<unknown, unknown>, never>(call), failureOf)
  expect(yield* errorOf(install)).toEqual(new UnknownRealm({ id: "one" }))
  expect(yield* errorOf(list)).toEqual(new UnknownRealm({ id: "two" }))
  expect(yield* host.snapshot).toMatchObject({ plugins: [], realms: [{ id: "default" }, { id: "two" }] })
  yield* Scope.close(scope, Exit.void)
}))

it.effect("BEH-BR-335, 196, 210: the end of a realm is approved before anything stops, and recorded, as is each removal", () => Effect.gen(function* () {
  const store = audit(), port = gate((r) => r.operation === "retireRealm" && r.target?.id === "blocked" ? Effect.fail(new GateRefused({ reason: "no" })) : Effect.void)
  const scope = yield* Scope.make(), host = yield* port.guarded(store.wired(Scope.provide(Bridger.make(), scope)))
  for (const id of ["tenant", "blocked"]) yield* (yield* host.realms.open(id, { isolate: [A] }, by(id))).install(named("db", id), by(id))
  yield* host.awaitIdle({ everyRealm: true })
  yield* settle
  store.records.length = port.asked.length = 0
  yield* Effect.flatMap(host.realms.get("tenant"), (it) => it.retire(by("one")))
  expect(failureOf(yield* Effect.exit(Effect.flatMap(host.realms.get("blocked"), (it) => it.retire(by("two")))))).toMatchObject({ _tag: "OperationRejected", target: { id: "blocked", realm: "blocked" } })
  yield* Effect.exit(Effect.flatMap(host.realms.get("default"), (it) => it.retire(by("three"))))
  yield* settle
  expect(yield* host.snapshot).toMatchObject({ realms: [{ id: "default" }, { id: "blocked" }], plugins: [{ id: "db", realm: "blocked", state: "active" }] })
  expect(port.asked.map(({ correlationId, operation, target }) => [operation, target, correlationId])).toEqual([["retireRealm", tenant("tenant"), "one"], ["remove", tenant("db"), "one"], ["retireRealm", { id: "blocked", realm: "blocked" }, "two"]])
  expect(store.records.map(told)).toEqual(["retireRealm tenant requested", "remove db requested", "system-stop db", "remove db completed", "retireRealm tenant completed", "retireRealm blocked rejected OperationRejected"])
  yield* Scope.close(scope, Exit.void)
}))

it.effect("BEH-BR-335, 107: a `retire` whose request is on record only once the host has closed changes nothing any more", () => Effect.gen(function* () {
  const open = yield* Deferred.make<void>(), store = audit((r) => r.operation === "defineRealm" ? Effect.void : Deferred.await(open)), scope = yield* Scope.make()
  const host = yield* store.wired(Scope.provide(Bridger.make({ timeouts: { audit: "10 seconds" } }), scope)), inTenant = yield* host.realms.open("tenant", { isolate: [A] }, by("one"))
  yield* fork(host.shutdown(by("two")))
  yield* pass("5 seconds")
  // The host is open: the shutdown waits for its own record, and goes on without it.
  const retiring = yield* fork(inTenant.retire(by("three")))
  yield* pass("6 seconds")
  const last = yield* host.snapshot
  yield* Deferred.succeed(open, undefined)
  yield* pass("1 second")
  expect(failureOf(yield* Fiber.join(retiring))).toEqual(new HostClosed())
  expect(yield* host.snapshot).toEqual(last)
  const late = yield* fork(Stream.runCollect(host.changes))
  expect(late.pollUnsafe()).toMatchObject(Exit.succeed(Exit.succeed([last])))
  yield* Scope.close(scope, Exit.void)
}))

it.effect("BEH-BR-335, 107: a host that closes ends a `retire` without a limit of its own, though somebody never lets go", () => Effect.gen(function* () {
  const { host } = yield* closable(), inTenant = yield* host.realms.open("tenant", { isolate: [A] })
  yield* inTenant.install(named("db", "x"))
  yield* fork(inTenant.use(A, () => Effect.never))
  const retiring = yield* fork(inTenant.retire({ drain: "forever" }))
  yield* pass("1 hour")
  expect(retiring.pollUnsafe()).toBeUndefined()
  yield* fork(host.shutdown({ timeout: "1 minute" }))
  yield* pass("1 minute")
  expect(failureOf(yield* Fiber.join(retiring))).toEqual(new HostClosed())
  expect(yield* host.snapshot).toMatchObject({ plugins: [], realms: [{ id: "default" }, { id: "tenant", state: "retiring" }] })
}))

it.effect("BEH-BR-107: a closing host stops every realm, users first", () => Effect.gen(function* () {
  const log: Array<string> = [], { host } = yield* closable({ timeouts: { drain: "1 second" } }), until = yield* Deferred.make<void>()
  const inTenant = yield* host.realms.open("tenant", { isolate: [B] })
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
  yield* host.realms.open("tenant", { isolate: [A] })
  for (const realm of ["default", "tenant"]) yield* (yield* host.realms.get(realm)).install(service("a", A, []))
  yield* host.awaitIdle({ everyRealm: true })
  yield* host.install(Plugin.fromLayer({ id: "slow", requires: [], provides: [] }, () => Layer.effectDiscard(Deferred.await(until))), { onFailure: "report" })
  yield* host.install(service("b", B, [A]), { onFailure: "report" })
  const seen = yield* recorder(host)
  yield* host.plugin(tenant("a")).remove()
  yield* settle
  expect(seen.map(brief)).toEqual(["active>stopping a operator", "plugin-removed a"])
  yield* Deferred.succeed(until, undefined)
  yield* host.awaitIdle({ everyRealm: true })
  expect(where(yield* host.snapshot)).toMatchObject({ "b@default": "active" })
  yield* close
}))

describe("BEH-BR-145: the host that code of a realm has acts in that realm", () => {
  /** Hands out the host as its plugin has it. */
  const insider = (got: Array<Bridger.Host>) => Plugin.fromLayer({ id: "insider", requires: [Bridger.Host], provides: [] }, () => Layer.effectDiscard(Effect.map(Bridger.Host, (host) => { got.push(host) })))
  const plain = (id: string) => Plugin.fromLayer({ id, requires: [], provides: [] }, () => Layer.empty)
  const own = <I>(key: Context.Key<I, string>, text: string) => Plugin.fromLayer({ id: "db", requires: [], provides: [key] }, () => Layer.succeed(key, text))
  const inside = Effect.gen(function* () {
    const { host } = yield* closable(), acme = yield* host.realms.open("acme", { isolate: [A] }), got: Array<Bridger.Host> = []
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
    expect(yield* its.reconcile("default", [{ plugin: plain("listed") }], { onFailure: "report" })).toMatchObject({ installed: [at("acme", "listed")], removed: [] })
    yield* its.requireActive(["mine", "listed"])
    expect((yield* its.plugin("db").inspect).realm).toBe("acme")
    yield* its.plugin("db").remove()
    expect((yield* host.snapshot).plugins.map(({ id, realm }) => `${realm} ${id}`).toSorted()).toEqual(["acme insider", "acme listed", "acme mine", "default common", "default db"])
    expect(yield* host.use(A, Effect.succeed)).toBe("shared")
  }))
  it.effect("another realm has to be named, and what is not of a realm is the same", () => Effect.gen(function* () {
    const { host, its } = yield* inside
    expect(yield* Effect.flatMap(its.realms.get("default"), (shared) => shared.use(A, Effect.succeed))).toBe("shared")
    yield* its.plugin(at("default", "db")).disable()
    expect((yield* host.snapshot).plugins.find(({ id, realm }) => id === "db" && realm === "default")?.state).toBe("disabled")
    expect(yield* its.snapshot).toBe(yield* host.snapshot)
    expect(yield* host.use(Bridger.Host, Effect.succeed)).toBe(host)
  }))
  it.effect("so does what `use` of its handle gives, one for all of them, and a shared service keeps the host that it was built with", () => Effect.gen(function* () {
    const { acme, host, its } = yield* inside
    expect(yield* acme.use(Bridger.Host, Effect.succeed)).toBe(its)
    const Reader = Context.Service<{ readonly read: Effect.Effect<string, unknown> }>("test/Reader")
    yield* host.install(Plugin.fromLayer({ id: "reader", requires: [Bridger.Host], provides: [Reader] }, () => Layer.effect(Reader, Effect.map(Bridger.Host, (shared) => ({ read: shared.use(A, Effect.succeed) })))))
    yield* host.awaitIdle()
    expect(yield* acme.use(Reader, ({ read }) => read)).toBe("shared")
  }))
  it.effect("one that was kept beyond the realm finds it gone", () => Effect.gen(function* () {
    const { acme, its } = yield* inside
    yield* acme.retire()
    expect(failureOf(yield* Effect.exit(its.use(B, Effect.succeed)))).toEqual(new UnknownRealm({ id: "acme" }))
  }))
})

it.effect("BEH-BR-149: the handle of a realm shows that realm alone, and its feed tells only what changes there, until it is gone", () => Effect.gen(function* () {
  const { host } = yield* closable(), one = yield* host.realms.open("one", { isolate: [A] }), two = yield* host.realms.open("two", { isolate: [A] }), seen: Array<ReadonlyArray<string>> = []
  const feed = yield* Effect.forkChild(Stream.runForEach(one.changes, ({ plugins }) => Effect.sync(() => { seen.push(plugins.map((x) => `${x.id}@${x.realm} ${x.state}`)) })))
  yield* settle
  yield* two.install(named("db", "x"))
  yield* host.awaitIdle({ everyRealm: true })
  yield* settle
  expect(seen).toEqual([[]])
  yield* one.install(named("db", "x"), { disabled: true })
  yield* settle
  expect(yield* one.snapshot).toMatchObject({ id: "one", isolatedServiceIds: [A.key], plugins: [{ id: "db", realm: "one" }] })
  yield* one.retire()
  yield* Fiber.join(feed)
  expect([seen.at(1), seen.at(-1)]).toEqual([["db@one disabled"], []])
  expect(yield* Effect.flip(one.snapshot)).toEqual(new UnknownRealm({ id: "one" }))
}))

it.effect("BEH-BR-034: builds that hang in one realm do not keep those of another from starting, and who waits for a place shows it", () => Effect.gen(function* () {
  const { host } = yield* closable(), one = yield* host.realms.open("one", { isolate: [] }), two = yield* host.realms.open("two", { isolate: [] })
  const hangs = (id: string) => Plugin.fromLayer({ id, requires: [], provides: [] }, () => Layer.effectDiscard(Effect.never)), fine = (id: string) => Plugin.fromLayer({ id, requires: [], provides: [] }, () => Layer.empty)
  for (const id of ["a", "b", "c", "d", "e"]) yield* one.install(hangs(id), { onFailure: "report" })
  yield* settle
  expect((yield* one.snapshot).plugins.map((x) => x.state === "starting" && x.phase)).toEqual(["building", "building", "building", "queued", "queued"])
  yield* two.install(fine("x"))
  yield* two.install(fine("y"))
  yield* two.requireActive(["x", "y"])
}))

it.effect("BEH-BR-335, INV-BR-044: with `plugins: \"refuse\"` a realm goes only when it is empty, and stays open otherwise", () => Effect.gen(function* () {
  const store = audit(), port = gate(), { host } = yield* port.guarded(store.wired(closable())), refuse = { plugins: "refuse", ...by("one") } as const
  const inTenant = yield* host.realms.open("tenant", { isolate: [A] }, by("zero"))
  yield* inTenant.install(named("db", "x"), { disabled: true, ...by("zero") })
  yield* settle
  store.records.length = port.asked.length = 0
  const seen = yield* recorder(host), before = yield* host.snapshot
  // One that does not even run counts. Nobody is asked, and nothing has changed.
  const error = yield* Effect.flip(inTenant.retire(refuse))
  expect(error).toEqual(new RealmInUse({ id: "tenant", plugins: [{ id: "db" }] }))
  yield* settle
  expect([port.asked, yield* host.snapshot, seen]).toEqual([[], before, []])
  expect(yield* Effect.flip(Effect.flatMap(host.realms.get("default"), (it) => it.retire(refuse)))).toEqual(new RealmInUse({ id: "default", plugins: [] }))
  store.records.length = 0
  yield* inTenant.plugin("db").remove(by("two"))
  yield* inTenant.retire(refuse)
  yield* settle
  expect((yield* host.snapshot).realms.map(({ id }) => id)).toEqual(["default"])
  expect(store.records.map(told)).toEqual(["remove db requested", "remove db completed", "retireRealm tenant requested", "retireRealm tenant completed"])
  expect(yield* Effect.flip(inTenant.retire(refuse))).toEqual(new UnknownRealm({ id: "tenant" }))
}))

it.effect("BEH-BR-335: a plugin that comes in while the end of an empty realm is being approved keeps it, and nobody is turned away", () => Effect.gen(function* () {
  const until = yield* Deferred.make<void>(), port = gate((r) => r.operation === "retireRealm" ? Deferred.await(until) : Effect.void), { host } = yield* port.guarded(closable())
  const inTenant = yield* host.realms.open("tenant", { isolate: [A, B] }), retiring = yield* fork(inTenant.retire({ plugins: "refuse" }))
  yield* settle
  yield* inTenant.install(named("db", "x"))
  yield* Deferred.succeed(until, undefined)
  expect(failureOf(yield* Fiber.join(retiring))).toEqual(new RealmInUse({ id: "tenant", plugins: [{ id: "db" }] }))
  expect(yield* host.snapshot).toMatchObject({ realms: [{ id: "default" }, { id: "tenant", state: "open" }], plugins: [{ id: "db", state: "active" }] })
  yield* inTenant.install(service("more", B, []))
}))

it.effect("BEH-BR-335: one that removes no plugin takes no `drain`", () => Effect.gen(function* () {
  const { host } = yield* closable(), inTenant = yield* host.realms.open("tenant", { isolate: [] }), options = { plugins: "refuse", drain: 0 } as const
  expect(String(failureOf(yield* Effect.exit(inTenant.retire(options))))).toBe('Error: retire: the option "drain" is none of context, plugins')
  yield* inTenant.retire({ plugins: "remove", drain: 0 })
}))
