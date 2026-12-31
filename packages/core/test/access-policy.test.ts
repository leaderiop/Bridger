// Which plugin may listen, emit, contribute and mount (references/core BEH-BR-264, 265, 268 and 269; INV-BR-037).
import { describe, expect } from "@effect/vitest"
import { type Context, Effect, Layer, Schema, Scope } from "effect"
import { AccessDenied, AccessPolicy, type AccessDecision, type AccessRequest, Bridger, type CompanionAccessRequest, ContributionRegistry, CurrentPlugin, Event, HostControlsData, MandatoryInterception, type Manifest, Plugin, type PluginPrincipal } from "../src/index.js"
import { TestClock } from "effect/testing"
import { TestHost } from "../src/testing/TestHost.js"
import { A, B, closable, errorOf, failureOf, id, installed, logged, next, recorder, service, settle, states, the } from "./support.js"
import { it } from "./watched.js"

const PING = Event.emit<string>("t/ping"), ASK = Event.parallel<string>("t/ask"), TRY = Event.check<string>("t/try"), WRAP = Event.waterfall<string>("t/wrap")
/** A host and a registry that ask `decide`, and what they asked. */
const policed = <A, E, R>(decide: (request: AccessRequest) => AccessDecision, make: Effect.Effect<A, E, R>) => Effect.gen(function* () {
  const { layer, requests } = yield* TestHost.scriptedAccessPolicy(decide), wired = yield* Layer.build(layer)
  const registry = yield* Effect.provideContext(ContributionRegistry.make<string>({ name: "menu" }), wired)
  return { made: yield* Effect.provideContext(make, wired), registry, requests, wired }
})
const open = (given: Array<Plugin.RuntimeShape>, name = "app", more: Partial<Plugin.Any> = {}): Plugin.Any => ({ ...Plugin.fromLayer({ id: name, requires: [], provides: [] }, () => Layer.effectDiscard(Effect.map(Plugin.Runtime, (runtime) => { given.push(runtime) }))), ...more })
const manifest = (id: string, more: Partial<Manifest.PluginManifest> = {}): Partial<Plugin.Any> => ({ meta: { version: "1.0.0", digest: "sha-1" }, manifest: { manifestVersion: 1, id, version: "1.0.0", provides: [], requires: [], ...more } })
const allow = (): AccessDecision => "allow"
const busOf = (host: Bridger.Host) => host.use(Bridger.Events, Effect.succeed)

describe("BEH-BR-264: what the policy is asked", () => {
  it.effect("each listener, dispatch, contribution and child once, and for whom", () => Effect.gen(function* () {
    const { made: { host }, registry, requests } = yield* policed(allow, installed([])), runtimes: Array<Plugin.RuntimeShape> = [], said = manifest("app", {
      contributions: [{ registry: "menu", id: "x" }], activation: [{ _tag: "OnEvent", eventId: "t/ping" }, { _tag: "OnService", serviceId: "test/B" }], listens: ["t/ask", "t/ping"], emits: ["t/try"], mounts: ["kid"]
    })
    yield* host.install(open(runtimes, "app", { ...said, listens: [PING, ASK], emits: [TRY] }))
    yield* host.awaitIdle({ everyRealm: true })
    const events = yield* busOf(host), { asSelf, mount, principal } = the(runtimes[0]), scope = yield* Effect.scope
    yield* events.on(PING, () => Effect.void)
    yield* events.on(PING, () => Effect.void)
    yield* asSelf(events.around(WRAP, (_, next) => next))
    yield* events.emit(PING, "a")
    yield* asSelf(Effect.all([events.emit(PING, "a"), events.parallel(ASK, "a"), events.check(TRY, "a"), Effect.void.pipe(events.waterfall(WRAP, "a"))]))
    yield* registry.add("own", "v")
    yield* asSelf(registry.add("x", "v"))
    // The parent, though the application calls.
    yield* Effect.provideService(mount({ ...service("kid", A, []), meta: { version: "3", digest: "sha-3" } }), Scope.Scope, scope)
    const by = { principal: { id: "app", realm: "default", version: "1.0.0", digest: "sha-1", revision: principal.revision }, declared: { contributions: [{ registry: "menu", id: "x" }], events: ["t/ping", "t/ask"], emits: ["t/try"], mounts: ["app/kid"] } }
    expect(yield* requests).toEqual([
      { kind: "listen", event: "t/ping", style: "on" }, { kind: "listen", event: "t/ping", style: "on" }, { ...by, kind: "listen", event: "t/wrap", style: "around" },
      { kind: "emit", event: "t/ping", mode: "emit" }, ...(["emit", "parallel", "check", "waterfall"] as const).map((mode) => ({ ...by, kind: "emit", event: { emit: "t/ping", parallel: "t/ask", check: "t/try", waterfall: "t/wrap" }[mode], mode })),
      { kind: "contribute", registry: "menu", id: "own" }, { ...by, kind: "contribute", registry: "menu", id: "x" },
      { ...by, kind: "child", childId: "app/kid", childRealm: "default", definition: { version: "3", digest: "sha-3" } }
    ])
    expect((yield* host.plugin("app").inspect).contributions).toEqual([])
  }))

  it.effect("what it denies does not happen, and is a defect of whoever tried", () => Effect.gen(function* () {
    let answer: AccessDecision = { deny: "not here" }
    const { made: { host }, registry } = yield* policed(() => answer, installed([])), runtimes: Array<Plugin.RuntimeShape> = [], heard: Array<string> = [], { layer, lines } = logged()
    yield* host.install(open(runtimes))
    yield* host.awaitIdle()
    const events = yield* busOf(host), { asSelf, mount } = the(runtimes[0]), told = yield* recorder(host)
    yield* next(told)
    const hear = events.on(PING, (x) => Effect.sync(() => { heard.push(x) }))
    const denied = (what: Effect.Effect<unknown, unknown, Scope.Scope>) => Effect.map(Effect.exit(Effect.provide(what, layer)), failureOf)
    expect(yield* denied(hear)).toEqual(new AccessDenied({ kind: "listen", subject: "t/ping", reason: "not here" }))
    expect(yield* denied(asSelf(registry.add("x", "v")))).toEqual(new AccessDenied({ kind: "contribute", subject: "menu/x", principal: "app", reason: "not here" }))
    expect(yield* errorOf(Effect.scoped(Effect.provide(mount(service("kid", A, [])), layer)))).toMatchObject({ _tag: "ChildNotAllowed", childId: id("app/kid"), reason: "not here" })
    answer = "allow"
    yield* hear
    answer = { deny: "not here" }
    expect(yield* denied(asSelf(events.emit(PING, "a")))).toEqual(new AccessDenied({ kind: "emit", subject: "t/ping", principal: "app", reason: "not here" }))
    yield* settle
    expect([heard, (yield* registry.view).entries, states(yield* host.snapshot), (yield* host.plugin("app").inspect).listeners]).toEqual([[], [], { app: "active" }, []])
    expect(yield* next(told)).toMatchObject([{ type: "child-refused", childId: id("app/kid") }])
    // The reason is for the caller alone.
    expect(lines).toEqual([
      "Warn Bridger: the access policy denies listen t/ping", "Warn Bridger: the access policy denies contribute menu/x to plugin app", "Warn Bridger: the access policy denies child app/kid to plugin app",
      "Warn Bridger: plugin app may not mount app/kid", "Warn Bridger: the access policy denies emit t/ping to plugin app"
    ])
  }))

  it.effect("in a build it fails the build, and an emit that is denied wakes nobody", () => Effect.gen(function* () {
    const { made: { host } } = yield* policed(({ kind, principal }) => principal || kind === "emit" ? { deny: "no" } : "allow", installed([]))
    yield* host.install(Plugin.fromLayer({ id: "ear", requires: [Bridger.Events], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Bridger.Events, (events) => events.on(PING, () => Effect.void)))), { onFailure: "report" })
    const { manifest: said, meta } = manifest("late", { activation: [{ _tag: "OnEvent", eventId: "t/ping" }] })
    yield* host.install(Plugin.lazy({ manifest: the(said), ...(meta?.digest !== undefined && { digest: meta.digest }), load: Effect.never }))
    yield* host.awaitIdle()
    expect((yield* host.plugin("ear").inspect).state).toBe("failed")
    expect((yield* host.snapshot).plugins.find((x) => x.id === "ear")).toMatchObject({ failure: { phase: "build" } })
    expect(failureOf(yield* Effect.exit(Effect.flatMap(busOf(host), (events) => events.emit(PING, "a"))))).toMatchObject({ _tag: "AccessDenied" })
    yield* settle
    expect((yield* host.plugin("late").inspect).state).toBe("dormant")
  }))

  it.effect("one that throws, or answers with something else, has denied", () => Effect.gen(function* () {
    let answer: () => unknown = () => "allow"
    // As code without types would.
    const broken = new Proxy({ decide: allow }, { get: () => () => answer() })
    const { host } = yield* Effect.provideService(installed([]), AccessPolicy, broken), events = yield* busOf(host)
    yield* events.emit(PING, "a")
    for (answer of [() => { throw new Error("x") }, () => undefined, () => true, () => ({}), () => ({ deny: "" }), () => ({ deny: 1 }), () => null, () => "deny"])
      expect(failureOf(yield* Effect.exit(events.emit(PING, "a")))).toMatchObject({ _tag: "AccessDenied", reason: "policy-defect" })
  }))

  it.effect("a mount is checked for all else first, and nothing is asked for what is no call", () => Effect.gen(function* () {
    const { made: { host }, requests } = yield* policed(allow, installed([])), runtimes: Array<Plugin.RuntimeShape> = []
    yield* host.install(open(runtimes), { allowChildren: false })
    yield* host.install(open(runtimes, "said", manifest("said", { mounts: [] })))
    yield* host.awaitIdle()
    const events = yield* busOf(host), [app, said] = runtimes
    yield* Effect.exit(the(app).mount(service("a", A, [])))
    yield* Effect.exit(the(said).mount(service("a", A, [])))
    yield* Effect.exit(the(said).mount(service(" ", A, [])))
    yield* Effect.exit(events.on(PING, () => Effect.void, { maxInFlight: 0 }))
    expect(yield* requests).toEqual([])
  }))

  it.effect("a plugin that is over cannot act, but its finalizers can", () => Effect.gen(function* () {
    const { made: { host }, registry, requests } = yield* policed(allow, installed([])), runtimes: Array<Plugin.RuntimeShape> = [], events = yield* busOf(host)
    yield* host.install({ ...open(runtimes), build: Layer.effectDiscard(Effect.gen(function* () {
      runtimes.push(yield* Plugin.Runtime)
      yield* Effect.addFinalizer(() => events.emit(PING, "bye"))
    })) })
    yield* host.awaitIdle()
    const held = yield* the(runtimes[0]).asSelf(Effect.context<never>())
    yield* host.plugin("app").remove()
    expect(yield* requests).toMatchObject([{ kind: "emit", principal: { id: "app" } }])
    for (const act of [events.emit(PING, "a"), Effect.scoped(events.on(PING, () => Effect.void)), Effect.scoped(registry.add("x", "v"))])
      expect(failureOf(yield* Effect.exit(Effect.provideContext(act, held)))).toMatchObject({ _tag: "PrincipalRetired" })
    expect(yield* requests).toHaveLength(1)
    // INV-BR-037: without a policy nobody looks.
    const bare = yield* installed([])
    yield* Effect.provideContext(Effect.flatMap(busOf(bare.host), (events) => events.emit(PING, "a")), held)
  }))
})

describe("BEH-BR-265: what can be seen of it", () => {
  it.effect("the controls say whether the host has one and what is mandatory; a contribution, whether its registry has", () => Effect.gen(function* () {
    const around = (key: Context.Key<unknown, string>) => MandatoryInterception.replace(key, (x) => x)
    const { made: { host }, registry } = yield* policed(allow, closable({ mandatoryInterceptions: [around(B), around(A), around(A)] })), bare = yield* ContributionRegistry.make<string>({ name: "bare" }), runtimes: Array<Plugin.RuntimeShape> = []
    yield* host.realms.open("r", { isolate: [], mandatoryInterceptions: [around(B)] })
    yield* host.realms.open("s", { isolate: [] })
    const controls = yield* host.audit.controls
    expect(controls).toMatchObject({ wired: { accessPolicy: true }, mandatory: [{ serviceIds: ["test/A", "test/B"], unprovided: ["test/A", "test/B"] }, { realm: "r", serviceIds: ["test/B"], unprovided: ["test/B"] }] })
    expect(yield* Schema.encodeEffect(HostControlsData)(controls)).toMatchObject({ mandatory: [{ serviceIds: ["test/A", "test/B"], unprovided: ["test/A", "test/B"] }, { realm: "r", serviceIds: ["test/B"], unprovided: ["test/B"] }] })
    yield* host.install({ ...open(runtimes), build: Layer.effectDiscard(Effect.andThen(registry.add("x", "v"), bare.add("y", "v"))) })
    yield* host.awaitIdle({ everyRealm: true })
    expect((yield* host.plugin("app").inspect).contributions).toEqual([{ registry: "menu", id: "x", policed: true }, { registry: "bare", id: "y", policed: false }])
  }))
})

describe("BEH-BR-268: `declaredOnly`", () => {
  const declared = { contributions: [{ registry: "menu", id: "x" }], events: ["e"], emits: ["f"], mounts: ["app/kid"] }, principal = { ...id("app"), revision: 1 }, definition = {}
  const requests = (event: string, emit: string, contribution: string, childId: string): ReadonlyArray<AccessRequest & { readonly principal: typeof principal }> => [
    { principal, kind: "listen", event, style: "on" }, { principal, kind: "listen", event, style: "delivery" }, { principal, kind: "emit", event: emit, mode: "emit" },
    { principal, kind: "contribute", registry: "menu", id: contribution }, { principal, kind: "child", childId, childRealm: "default", definition }
  ]
  it("denies a plugin what its manifest leaves out, and asks the other about the rest", () => {
    const asked: Array<AccessRequest> = [], inner = { decide: (request: AccessRequest): AccessDecision => { asked.push(request); return { deny: "inner" } } }, { decide } = AccessPolicy.declaredOnly(inner, { withoutManifest: "deny" })
    expect(requests("f", "e", "y", "app/x").map((x) => decide({ ...x, declared }))).toEqual(["undeclared listener: f", "undeclared listener: f", "undeclared emit: e", "undeclared contribution: menu/y", "undeclared mount: app/x"].map((deny) => ({ deny })))
    expect(decide({ principal, declared, kind: "contribute", registry: "other", id: "x" })).toEqual({ deny: "undeclared contribution: other/x" })
    expect(requests("e", "f", "x", "app/kid").map((x) => decide(x))).toEqual(Array.from({ length: 5 }, () => ({ deny: "no manifest" })))
    expect(asked).toEqual([])
    const fine = requests("e", "f", "x", "app/kid").map((x) => ({ ...x, declared })), application: AccessRequest = { kind: "emit", event: "e", mode: "emit" }
    expect([...fine, application].map((x) => decide(x))).toEqual(Array.from({ length: 6 }, () => ({ deny: "inner" })))
    expect(asked).toEqual([...fine, application])
    expect(AccessPolicy.declaredOnly({ decide: allow }, { withoutManifest: "allow" }).decide({ principal, kind: "emit", event: "e", mode: "emit" })).toBe("allow")
  })
})

describe("BEH-BR-269: `ask`, for the bus of a companion", () => {
  const publish: CompanionAccessRequest = { kind: "emit", event: "far", mode: "publish" }
  it.effect("asks the same policy, and gives the answer back", () => Effect.gen(function* () {
    const { made: { host }, requests, wired } = yield* policed(({ kind }) => kind === "emit" ? { deny: "no" } : "allow", installed([])), runtimes: Array<Plugin.RuntimeShape> = [], { layer, lines } = logged()
    yield* host.install(open(runtimes, "app", { ...manifest("app", { emits: ["far"] }), emits: [Event.emit("far")] }))
    yield* host.awaitIdle({ everyRealm: true })
    const { asSelf, principal } = the(runtimes[0]), kept = yield* asSelf(CurrentPlugin.require), origin = "node#1"
    const ask = (...given: Parameters<typeof AccessPolicy.ask>) => AccessPolicy.ask(...given).pipe(Effect.provideContext(wired), Effect.provide(layer))
    expect([yield* ask(publish), yield* asSelf(ask(publish)), yield* ask({ kind: "listen", event: "far", style: "delivery", origin }, { principal: kept })]).toEqual([{ deny: "no" }, { deny: "no" }, "allow"])
    const by = { principal: { id: "app", realm: "default", version: "1.0.0", digest: "sha-1", revision: principal.revision }, declared: { contributions: [], events: [], emits: ["far"], mounts: [] } }
    expect(yield* requests).toEqual([publish, { ...publish, ...by }, { kind: "listen", event: "far", style: "delivery", origin, ...by }])
    expect(lines).toEqual(["Warn Bridger: the access policy denies emit far", "Warn Bridger: the access policy denies emit far to plugin app"])
    // Without a policy.
    expect([yield* AccessPolicy.ask(publish), yield* asSelf(AccessPolicy.ask(publish))]).toEqual(["allow", "allow"])
    yield* host.plugin("app").remove()
    expect([yield* ask(publish, { principal: kept }), yield* AccessPolicy.ask(publish, { principal: kept })]).toEqual([{ deny: "principal-retired" }, { deny: "principal-retired" }])
    expect([(yield* requests).length, lines.length]).toEqual([3, 2])
    const copy: PluginPrincipal = { ...kept }
    expect(failureOf(yield* Effect.exit(ask(publish, { principal: copy })))).toMatchObject({ _tag: "PrincipalForged" })
  }))
})

it.effect("BEH-BR-265: a mandatory interception of a service that nobody provides is told once, and shown until somebody does", () => Effect.gen(function* () {
  const { layer, lines } = logged(), around = (key: Context.Key<unknown, string>) => MandatoryInterception.replace(key, (x) => x)
  yield* Effect.gen(function* () {
    const { host } = yield* closable({ mandatoryInterceptions: [around(A), around(B)], limits: { stallWarning: "30 seconds" } })
    const acme = yield* host.realms.open("acme", { isolate: [A], mandatoryInterceptions: [around(A)] })
    // It need not run: what counts is that it is installed.
    yield* host.install(service("b", B, []), { disabled: true })
    yield* TestClock.adjust("31 seconds")
    const text = (whose: string) => `Warn Bridger: a mandatory interception ${whose} is for test/A, which nobody provides: is the key the right one?`
    expect(lines.toSorted()).toEqual([text("of realm acme"), text("of the host")])
    // In one realm is enough for the host, but not for another realm.
    yield* host.install(service("a", A, []), { disabled: true })
    expect((yield* host.audit.controls).mandatory).toEqual([{ serviceIds: ["test/A", "test/B"], unprovided: [] }, { realm: "acme", serviceIds: ["test/A"], unprovided: ["test/A"] }])
    yield* acme.install(service("a", A, []), { disabled: true })
    expect((yield* host.audit.controls).mandatory).toMatchObject([{ unprovided: [] }, { unprovided: [] }])
    yield* TestClock.adjust("60 seconds")
    expect(lines).toHaveLength(2)
  }).pipe(Effect.provide(layer))
}))
