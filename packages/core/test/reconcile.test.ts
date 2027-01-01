// Making the plugins of a host match a list (references/core behaviour 18).
import { expect } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber, Layer, Option, Predicate, Schema } from "effect"
import { GateRefused, Actor, AuditWriteFailed, type Bridger, Desired, type DesiredPlugin, HostClosed, HostSnapshot, Plugin, RefusalList, type ReconcileOptions, type ReconcileReport, verifyAuditSequence } from "../src/index.js"
import { A, audit, B, broken, by, C, closable, D, entry, failureOf, fingerprints, fork, gate, holding, loaded, logged, next, pass, recorder, service, settle, states, told, the, including, untyped } from "./support.js"
import { it } from "./watched.js"

const one = (id: string) => ({ id, realm: "default" })
const lists = { installed: [], replaced: [], reconfigured: [], enabled: [], disabled: [], removed: [], retried: [], unchanged: [], rejected: [], expectedActive: [] }
/** Each list of changes by the ids in it; of what was rejected also the error. */
const shown = ({ expectedActive: _, ...report }: ReconcileReport) => Object.fromEntries(Object.entries(report).flatMap(([name, found]: [string, ReadonlyArray<{ readonly id: string; readonly reason?: { readonly _tag: string } }>]) =>
  found.length === 0 ? [] : [[name, found.map((x) => x.reason ? `${x.id} ${x.reason._tag}` : x.id)]]))
const listing = (plugin: Plugin.Any, more: Omit<DesiredPlugin, "plugin"> = {}): DesiredPlugin => ({ plugin, ...more })
/** Logs each build with its version and what it was configured with. */
const versioned = (id: string, version: string, log: Array<string> = [], more: Partial<Plugin.Any> = {}): Plugin.Any => ({ ...Plugin.fromLayer({
  id, requires: [], provides: [], config: Schema.UndefinedOr(Schema.Struct({ port: Schema.optionalKey(Schema.Number) })), meta: { version, digest: `sha-${version}` }
}, () => Layer.effectDiscard(Effect.map(Plugin.Config<{ readonly port?: number } | undefined>(), ({ config: value }) => { log.push(`${id} ${version} ${value?.port ?? "-"}`) }))), ...more })
const a = service("a", A, []), b = service("b", B, [A]), c = service("c", C, [B])
/** What was asked of the host, in order: the names of the operations and their plugins. */
const operations = (records: ReturnType<typeof audit>["records"]) => records.filter((r) => r.phase === "requested" && r.target).map((r) => `${r.operation} ${the(r.target).id}`)

it.effect("BEH-BR-153, 154, 159: installs what is missing and lets go what is not listed; the same list again changes nothing", () => Effect.gen(function* () {
  const { host } = yield* closable()
  const list = [listing(c), listing(b), listing(a, { disabled: true })]
  expect(yield* host.reconcile("default", list, { onFailure: "report" })).toEqual({ ...lists, installed: [one("a"), one("b"), one("c")], expectedActive: [one("c"), one("b")] })
  expect(states(yield* host.awaitIdle())).toEqual({ a: "disabled", b: "waiting", c: "waiting" })
  const { plugins, revision } = yield* host.snapshot
  expect(plugins.map((p) => p.scope)).toEqual(["default", "default", "default"])
  expect(yield* host.reconcile("default", list, { onFailure: "report" })).toEqual({ ...lists, unchanged: [one("c"), one("b"), one("a")], expectedActive: [one("c"), one("b")] })
  expect((yield* host.snapshot).revision).toBe(revision)
  expect(shown(yield* host.reconcile("default", [listing(a), listing(b)], { onFailure: "report" }))).toEqual({ removed: ["c"], enabled: ["a"], unchanged: ["b"] })
  const settled = yield* host.awaitIdle()
  expect(states(settled)).toEqual({ a: "active", b: "active" })
  expect(Schema.decodeUnknownSync(HostSnapshot)(JSON.parse(JSON.stringify(settled)))).toEqual(settled)
  expect(shown(yield* host.reconcile("default", [], { onFailure: "report", prune: false }))).toEqual({})
  expect(shown(yield* host.reconcile("default", [], { onFailure: "report" }))).toEqual({ removed: ["b", "a"] })
}))

it.effect("BEH-BR-154: definitions are the same as one object, or by version and digest together", () => Effect.gen(function* () {
  const { host } = yield* closable()
  const plain = (meta: Plugin.Any["meta"]) => ({ ...broken("p"), build: Layer.empty, ...(meta && { meta }) })
  const first = plain({ version: "1", digest: "x" })
  yield* host.reconcile("default", [listing(first)], { onFailure: "report" })
  for (const [next, change] of [
    [plain({ version: "1", digest: "x" }), "unchanged"], [plain({ version: "1", digest: "y" }), "replaced"], [plain({ version: "2", digest: "y" }), "replaced"],
    [plain({ version: "2" }), "replaced"], [plain({ version: "2" }), "replaced"], [plain({ digest: "y" }), "replaced"], [plain({ digest: "y" }), "replaced"], [plain(undefined), "replaced"], [plain(undefined), "replaced"]
  ] as const) expect(shown(yield* host.reconcile("default", [listing(next)], { onFailure: "report" }))).toEqual({ [change]: ["p"] })
}))

it.effect("BEH-BR-154: several changes to one plugin come in an order that builds nothing in vain", () => Effect.gen(function* () {
  const { records, wired } = audit(), { host } = yield* wired(closable()), log: Array<string> = []
  const v1 = versioned("p", "1", log), v2 = versioned("p", "2", log)
  const to = (entry: DesiredPlugin) => Effect.gen(function* () {
    records.length = 0
    yield* host.reconcile("default", [entry], { onFailure: "report" })
    yield* host.awaitIdle()
    return [operations(records), log.splice(0)]
  })
  expect(yield* to(listing(v1, { config: { port: 1 } }))).toEqual([["install p"], ["p 1 1"]])
  expect(yield* to(listing(v2, { config: { port: 2 }, disabled: true }))).toEqual([["disable p", "replace p"], []])
  expect(yield* to(listing(v1, { config: { port: 3 } }))).toEqual([["replace p", "enable p"], ["p 1 3"]])
  // Compared by what it holds, not as an object.
  expect(yield* to(listing(v1, { config: { port: 3 } }))).toEqual([[], []])
  expect(yield* to(listing(v1))).toEqual([["reconfigure p"], ["p 1 -"]])
  // A replacement has no configuration of its own already.
  // One that runs is built once, with what the list gives it.
  expect(yield* to(listing(v2, { config: { port: 5 } }))).toEqual([["replace p"], ["p 2 5"]])
  yield* to(listing(v1, { config: { port: 4 } }))
  expect(yield* to(listing(v2))).toEqual([["replace p"], ["p 2 -"]])
}))

it.effect("BEH-BR-155: a scope changes only what it installed itself, for as long as that is installed", () => Effect.gen(function* () {
  const { host } = yield* closable()
  yield* host.install(a)
  yield* host.reconcile("site", [listing(b)], { onFailure: "report" })
  const report = yield* host.reconcile("default", [listing(a, { disabled: true }), listing(b, { disabled: true }), listing(c)], { onFailure: "report" })
  expect(report).toEqual({ ...lists, installed: [one("c")], rejected: [{ ...one("a"), reason: including({ _tag: "NotOwned", ...one("a") }) }, { ...one("b"), reason: including({ _tag: "NotOwned" }) }], expectedActive: [one("c")] })
  expect(shown(yield* host.reconcile("default", [], { onFailure: "report" }))).toEqual({ removed: ["c"] })
  expect(states(yield* host.awaitIdle())).toEqual({ a: "active", b: "active" })
  // Once it has gone and somebody installs it by hand, it is theirs.
  yield* host.plugin("b").remove()
  yield* host.install(b)
  expect(yield* entry(host, "b")).not.toHaveProperty("scope")
  expect(shown(yield* host.reconcile("site", [], { onFailure: "report" }))).toEqual({})
  // A replacement by hand leaves the plugin to its scope, which puts back what it lists.
  yield* host.reconcile("site", [listing(c)], { onFailure: "report" })
  yield* host.plugin(c).replace({ ...c }, { configFrom: "source" })
  expect(shown(yield* host.reconcile("site", [listing(c)], { onFailure: "report" }))).toEqual({ replaced: ["c"] })
}))

it.effect("BEH-BR-155: a list speaks for its realm alone, whatever the scope is called", () => Effect.gen(function* () {
  const { host } = yield* closable(), acme = yield* host.realms.open("acme", { isolate: [A, B, C] }), globex = yield* host.realms.open("globex", { isolate: [A] })
  const at = Effect.map(host.snapshot, (s) => s.plugins.map((p) => `${p.id}@${p.realm} ${p.scope ?? "by hand"}`))
  expect((yield* acme.reconcile("default", [listing(a), listing(versioned("p", "1"))], { onFailure: "report" })).installed).toEqual([{ id: "a", realm: "acme" }, { id: "p", realm: "acme" }])
  expect(shown(yield* globex.reconcile("default", [listing(a)], { onFailure: "report" }))).toEqual({ installed: ["a"] })
  expect(shown(yield* host.reconcile("default", [listing(a)], { onFailure: "report" }))).toEqual({ installed: ["a"] })
  expect(yield* at).toEqual(["a@acme default", "p@acme default", "a@globex default", "a@default default"])
  expect(shown(yield* acme.reconcile("default", [listing(a)], { onFailure: "report" }))).toEqual({ removed: ["p"], unchanged: ["a"] })
  expect(shown(yield* host.reconcile("default", [], { onFailure: "report" }))).toEqual({ removed: ["a"] })
  expect(yield* at).toEqual(["a@acme default", "a@globex default"])
  // Within the realm the scopes are as in any other, and what is there by hand is nobody's.
  yield* acme.install(b)
  expect(shown(yield* acme.reconcile("site", [listing(a), listing(b), listing(c)], { onFailure: "report" }))).toEqual({ installed: ["c"], rejected: ["a NotOwned", "b NotOwned"] })
  expect(shown(yield* acme.reconcile("default", [], { onFailure: "report" }))).toEqual({ removed: ["a"] })
  expect(yield* at).toEqual(["a@globex default", "b@acme by hand", "c@acme site"])
  // What the realms are, the snapshot says: so an application finds the one that no list names any more.
  for (const { id } of (yield* host.snapshot).realms) yield* (yield* host.realms.get(id)).reconcile("default", [], { onFailure: "report" })
  expect(yield* at).toEqual(["b@acme by hand", "c@acme site"])
}))

it.effect("BEH-BR-155: an entry that names a realm is refused, and runs in none", () => Effect.gen(function* () {
  const { host } = yield* closable()
  yield* host.realms.open("acme", { isolate: [] })
  const report = yield* host.reconcile("default", [Object.assign(listing(service("a", A, [])), { realm: "acme" }), listing(service("b", B, []))], { onFailure: "report" })
  expect(report).toMatchObject({ installed: [one("b")], rejected: [{ ...one("a"), reason: { _tag: "InvalidDefinition" } }] })
  expect((yield* host.snapshot).plugins.map((p) => p.id)).toEqual(["b"])
}))

it.effect("BEH-BR-155: the host and the handle of the default realm keep one list", () => Effect.gen(function* () {
  const { host } = yield* closable(), same = yield* host.realms.get("default")
  yield* host.reconcile("default", [listing(a), listing(b)], { onFailure: "report" })
  expect(shown(yield* same.reconcile("default", [listing(a)], { onFailure: "report" }))).toEqual({ removed: ["b"], unchanged: ["a"] })
  yield* same.reconcile("default", [listing(c)], { onFailure: "report" })
  expect(shown(yield* host.reconcile("default", [], { onFailure: "report" }))).toEqual({ removed: ["c"] })
}))

it.effect("BEH-BR-155: a child in another realm goes with its parent, not by the list of the realm it is in", () => Effect.gen(function* () {
  const { host } = yield* closable(), acme = yield* host.realms.open("acme", { isolate: [A] })
  const parent = Plugin.fromLayer({ id: "p", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Plugin.Runtime, ({ mount }) => mount(a, { realm: "acme" }))))
  yield* host.reconcile("default", [listing(parent)], { onFailure: "report" })
  yield* host.awaitIdle({ everyRealm: true })
  expect(shown(yield* acme.reconcile("default", [], { onFailure: "report" }))).toEqual({})
  expect(shown(yield* acme.reconcile("default", [listing({ ...a, id: "p/a" })], { onFailure: "report" }))).toEqual({ rejected: ["p/a NotOwned"] })
  yield* host.reconcile("default", [], { onFailure: "report" })
  expect((yield* host.snapshot).plugins).toEqual([])
}))

it.effect("BEH-BR-156: a list that waits for a lease or an approval does not hold up those of other realms", () => Effect.gen(function* () {
  const { host } = yield* closable(), acme = yield* host.realms.open("acme", { isolate: [A, B, C] }), globex = yield* host.realms.open("globex", { isolate: [A] }), until = yield* Deferred.make<void>()
  yield* acme.reconcile("default", [listing(a)], { onFailure: "report" })
  yield* host.awaitIdle({ everyRealm: true })
  yield* Effect.forkChild(acme.use(A, () => Deferred.await(until)))
  yield* settle
  const waiting = yield* fork(acme.reconcile("default", [], { onFailure: "report" })), next = yield* fork((yield* host.realms.get("acme")).reconcile("default", [listing(b)], { onFailure: "report" }))
  expect(shown(yield* globex.reconcile("default", [listing(a)], { onFailure: "report" }))).toEqual({ installed: ["a"] })
  expect([waiting.pollUnsafe(), next.pollUnsafe()]).toEqual([undefined, undefined])
  yield* Deferred.succeed(until, undefined)
  expect([shown(yield* yield* Fiber.join(waiting)), shown(yield* yield* Fiber.join(next))]).toEqual([{ removed: ["a"] }, { installed: ["b"] }])
}))

it.effect("BEH-BR-155: a plugin that changes hands while the list is carried out is left alone", () => Effect.gen(function* () {
  let host!: Bridger.Host, hands = false
  const swap = gate((request) => hands && request.operation === "remove" && request.target?.id === "c" && request.actor.id === "u-1"
    ? Effect.orDie(Effect.gen(function* () { hands = false; yield* host.plugin("a").remove(); yield* host.install(a) })) : Effect.void)
  host = (yield* swap.guarded(closable())).host
  yield* host.reconcile("default", [listing(a), listing(c)], { onFailure: "report" })
  hands = true
  expect(shown(yield* host.reconcile("default", [listing({ ...a })], { onFailure: "report", ...by("x") }))).toEqual({ removed: ["c"], rejected: ["a UnknownPlugin"] })
  expect(yield* entry(host, "a")).not.toHaveProperty("scope")
}))

it.effect("BEH-BR-153: an entry that is there twice or cannot be is refused, and what is installed under its name stays", () => Effect.gen(function* () {
  const { host } = yield* closable()
  yield* host.reconcile("default", [listing(a), listing(b), listing(c)], { onFailure: "report" })
  const report = yield* host.reconcile("default", [listing(a), listing(b), listing(b, { disabled: true }), listing(c), listing({ ...a, id: "e", requires: [A] })], { onFailure: "report" })
  expect(shown(report)).toEqual({ unchanged: ["a", "c"], rejected: ["b InvalidDefinition", "b InvalidDefinition", "e InvalidDefinition"] })
  expect(states(yield* host.awaitIdle())).toEqual({ a: "active", b: "active", c: "active" })
}))

it.effect("BEH-BR-153: the list is read at the call", () => Effect.gen(function* () {
  const { host } = yield* closable(), log: Array<string> = [], config = { port: 1 }, list = [listing(versioned("p", "1", log), { config })]
  const call = host.reconcile("default", list, { onFailure: "report" })
  config.port = 2
  list.length = 0
  yield* call
  yield* host.awaitIdle()
  expect(log).toEqual(["p 1 1"])
}))

it.effect("BEH-BR-156: what stops goes first, dependents before providers; then what comes, providers before dependents; else as listed", () => Effect.gen(function* () {
  const { records, wired } = audit(), { host } = yield* wired(closable())
  const free = (id: string) => versioned(id, "1")
  // y stands between x and z, and belongs to nobody.
  yield* host.reconcile("default", [listing(service("z", A, [])), listing(service("x", C, [B])), listing(free("n")), listing(free("m")), listing(free("off"))], { onFailure: "report" })
  yield* host.install(service("y", B, [A]))
  records.length = 0
  yield* host.reconcile("default", [listing(free("k")), listing(free("off"), { disabled: true }), listing(service("w", D, [C])), listing(service("v", C, []))], { onFailure: "report" })
  expect(operations(records)).toEqual(["remove m", "remove n", "remove x", "remove z", "disable off", "install k", "install v", "install w"])
}))

it.effect("BEH-BR-156: a provider moves from one plugin to another in one go, in each realm by its own list", () => Effect.gen(function* () {
  const { records, wired } = audit(), { host } = yield* wired(closable()), inTenant = yield* host.realms.open("tenant", { isolate: [A], provideNonIsolated: "allow" })
  yield* host.reconcile("default", [listing(a)], { onFailure: "report" })
  yield* inTenant.reconcile("default", [listing(a)], { onFailure: "report" })
  records.length = 0
  // In the tenant, b waits for the A of the tenant alone.
  const reports = [yield* inTenant.reconcile("default", [listing(b), listing(service("a2", A, []))], { onFailure: "report" }), yield* host.reconcile("default", [listing(service("a2", A, []))], { onFailure: "report" })]
  expect(reports.flatMap((x) => x.rejected)).toEqual([])
  expect(records.filter((r) => r.phase === "requested" && r.target).map((r) => `${r.operation} ${the(r.target).id}@${the(r.target).realm}`)).toEqual([
    "remove a@tenant", "install a2@tenant", "install b@tenant", "remove a@default", "install a2@default"
  ])
  expect((yield* host.awaitIdle({ everyRealm: true })).plugins.map((p) => p.state)).toEqual(["active", "active", "active"])
}))

it.effect("BEH-BR-156: an entry that would close a cycle, or provide what another does, is refused before anything changes", () => Effect.gen(function* () {
  const { records, wired } = audit(), { host } = yield* wired(closable())
  const report = yield* host.reconcile("default", [listing(service("p", A, [B])), listing(service("q", B, [A])), listing(service("r", A, [])), listing(service("s", C, []))], { onFailure: "report" })
  expect(shown(report)).toEqual({ installed: ["p", "s"], rejected: ["r DuplicateProvider", "q DependencyCycle"] })
  expect(operations(records)).toEqual(["install p", "install s"])
  // The one that stays closes no cycle once the other has changed, whatever it was before.
  expect(shown(yield* host.reconcile("default", [listing(service("p", A, [])), listing(service("q", B, [A]))], { onFailure: "report" }))).toEqual({ removed: ["s"], replaced: ["p"], installed: ["q"] })
}))

it.effect("BEH-BR-156: children go with their parent, and are nobody's to list", () => Effect.gen(function* () {
  const { host } = yield* closable()
  const app = Plugin.group({ id: "app" }, [{ plugin: a }])
  yield* host.reconcile("default", [listing(app)], { onFailure: "report" })
  yield* host.awaitIdle()
  expect(shown(yield* host.reconcile("default", [listing(app), listing({ ...a, id: "app/a" })], { onFailure: "report" }))).toEqual({ unchanged: ["app"], rejected: ["app/a NotOwned"] })
  // What the child provides is free once its parent is turned off.
  expect(shown(yield* host.reconcile("default", [listing(app, { disabled: true }), listing(a)], { onFailure: "report" }))).toEqual({ disabled: ["app"], installed: ["a"] })
}))

it.effect("BEH-BR-155: a group that is made anew is the same one while its own version, its members and what each is given are", () => Effect.gen(function* () {
  const { host } = yield* closable(), log: Array<string> = []
  const suite = ({ port = 1, version = "1", meta = { version: "1" }, more = [] }: { readonly port?: number; readonly version?: string; readonly meta?: Plugin.Meta; readonly more?: ReadonlyArray<Plugin.Member> } = {}) =>
    listing(Plugin.group({ id: "suite", meta }, [{ plugin: Plugin.group({ id: "inner" }, [{ plugin: versioned("p", version, log), config: { port } }]) }, ...more]))
  yield* host.reconcile("default", [suite()], { onFailure: "report" })
  yield* host.awaitIdle()
  expect(yield* entry(host, "suite")).toMatchObject({ state: "active", meta: { version: "1" } })
  expect(shown(yield* host.reconcile("default", [suite()], { onFailure: "report" }))).toEqual({ unchanged: ["suite"] })
  expect(log).toEqual(["p 1 1"])
  // Its version alone would not tell of any of the others.
  for (const other of [{ port: 2 }, { version: "2" }, { meta: { version: "2" } }, { more: [{ plugin: a }] }, { more: [{ plugin: a, disabled: true }] }]) {
    expect(shown(yield* host.reconcile("default", [suite(other)], { onFailure: "report" }))).toEqual({ replaced: ["suite"] })
    expect(shown(yield* host.reconcile("default", [suite(other)], { onFailure: "report" }))).toEqual({ unchanged: ["suite"] })
  }
  // A member that is made anew and says no version and digest may be another one, as it may be on its own.
  const plain = () => listing(Plugin.group({ id: "suite" }, [{ plugin: service("a", A, []) }]))
  yield* host.reconcile("default", [plain()], { onFailure: "report" })
  expect(shown(yield* host.reconcile("default", [plain()], { onFailure: "report" }))).toEqual({ replaced: ["suite"] })
  // Nor is a plugin the group that it has the name and version of.
  expect(shown(yield* host.reconcile("default", [listing(service("suite", A, []))], { onFailure: "report" }))).toEqual({ replaced: ["suite"] })
}))

it.effect("BEH-BR-156: lists are carried out one after another, and an interrupted caller only stops waiting", () => Effect.gen(function* () {
  const { records, wired } = audit(), { host } = yield* wired(closable()), until = yield* Deferred.make<void>()
  yield* host.reconcile("default", [listing(a)], { onFailure: "report" })
  yield* host.awaitIdle()
  yield* holding(host, A, until)
  yield* settle
  records.length = 0
  const first = yield* Effect.forkChild(host.reconcile("default", [listing(b)], { onFailure: "report", ...by("first") }))
  yield* settle
  const second = yield* fork(host.reconcile("default", [], { onFailure: "report", ...by("second") })), third = yield* Effect.forkChild(host.reconcile("default", [listing(c)], { onFailure: "report", ...by("third") }))
  yield* settle
  yield* Fiber.interrupt(first)
  yield* Fiber.interrupt(third)
  yield* Deferred.succeed(until, undefined)
  expect(shown(Exit.getSuccess(yield* Fiber.join(second)).pipe((x) => x._tag === "Some" ? x.value : lists))).toEqual({ removed: ["b"] })
  yield* settle
  const mine = (id: string) => records.filter((r) => r.correlationId === id && r.phase !== "system").map((r) => `${r.operation} ${r.phase}${r.children === undefined ? "" : ` ${r.children}`}${r.error ? ` ${r.error._tag}` : ""}`)
  expect(mine("first")).toEqual(["reconcile requested", "remove requested", "remove completed", "install requested", "install completed", "reconcile completed 2"])
  expect(mine("second")).toEqual(["reconcile requested", "remove requested", "remove completed", "reconcile completed 1"])
  // It never had its turn.
  expect(mine("third")).toEqual(["reconcile requested", "reconcile failed 0 Interrupted"])
  const order = records.map((r) => `${r.correlationId} ${r.operation} ${r.phase}`)
  expect(order.indexOf("first install completed")).toBeLessThan(order.indexOf("second remove requested"))
}))

it.effect("BEH-BR-156: without audit or gate, too, an interrupted caller leaves no list half done", () => Effect.gen(function* () {
  const { host } = yield* closable(), until = yield* Deferred.make<void>()
  yield* host.reconcile("default", [listing(a)], { onFailure: "report" })
  yield* host.awaitIdle()
  yield* holding(host, A, until)
  yield* settle
  const call = yield* Effect.forkChild(host.reconcile("default", [listing(b), listing(c)], { onFailure: "report" }))
  yield* settle
  yield* Fiber.interrupt(call)
  yield* Deferred.succeed(until, undefined)
  yield* settle
  expect(states(yield* host.snapshot)).toEqual({ b: "waiting", c: "waiting" })
}))

it.effect("BEH-BR-155, 157: a removal that runs out of time is reported and does not stop the rest; the next run takes it up again", () => Effect.gen(function* () {
  const { host } = yield* closable(), until = yield* Deferred.make<void>()
  yield* host.reconcile("default", [listing(a)], { onFailure: "report" })
  yield* host.awaitIdle()
  yield* holding(host, A, until)
  yield* settle
  const run = (options: ReconcileOptions<"report">, list = [listing(b)]) => Effect.gen(function* () {
    const call = yield* fork(host.reconcile("default", list, { onFailure: "report", ...options }))
    yield* pass("1 second")
    const exit = yield* Fiber.join(call)
    return Exit.isSuccess(exit) ? shown(exit.value) : exit
  })
  expect(yield* run({ drain: "1 second", onDrainTimeout: "park" })).toEqual({ installed: ["b"], rejected: ["a DrainTimeout"] })
  // On its way out it cannot be what the list wants, and is no longer wanted by nobody.
  expect(yield* run({}, [listing(a), listing(b)])).toEqual({ unchanged: ["b"], rejected: ["a Conflict"] })
  expect(yield* run({ drain: "1 second", onDrainTimeout: "revoke" })).toEqual({ unchanged: ["b"], removed: ["a"] })
}))

it.effect("BEH-BR-154: an operation in flight counts: what it will make of a plugin is put right too", () => Effect.gen(function* () {
  const { host } = yield* closable({ timeouts: { drain: "1 second" } }), until = yield* Deferred.make<void>()
  const a = { ...versioned("a", "1"), provides: [A], build: Layer.succeed(A, "a") }
  yield* host.reconcile("default", [listing(a)], { onFailure: "report" })
  yield* host.awaitIdle()
  yield* holding(host, A, until)
  yield* settle
  const parked = (call: Effect.Effect<unknown, unknown>) => Effect.gen(function* () {
    const fiber = yield* fork(call)
    yield* pass("1 second")
    expect(failureOf(yield* Fiber.join(fiber))).toMatchObject({ _tag: "DrainTimeout" })
  })
  const run = Effect.gen(function* () {
    const call = yield* fork(host.reconcile("default", [listing(a)], { onFailure: "report" }))
    yield* pass("1 second")
    const exit = yield* Fiber.join(call)
    return Exit.isSuccess(exit) ? shown(exit.value) : exit
  })
  yield* parked(host.plugin(a).replace({ ...a, meta: {} }, { configFrom: "source", onDrainTimeout: "park" }))
  // It takes the parked one up, and is then undone itself.
  expect(yield* run).toEqual({ rejected: ["a DrainTimeout"] })
  expect(yield* run).toEqual({ unchanged: ["a"] })
  yield* parked(host.plugin("a").reconfigure({ config: { port: 1 }, onDrainTimeout: "park" }))
  // It takes the parked one up, and is then undone itself.
  expect(yield* run).toEqual({ rejected: ["a DrainTimeout"] })
  yield* parked(host.plugin("a").disable({ onDrainTimeout: "park" }))
  expect(yield* run).toEqual({ rejected: ["a Conflict"] })
}))

it.effect("BEH-BR-154: a replace in flight by the listed definition counts too, as it drops the configuration that the list asks for", () => Effect.gen(function* () {
  const { host } = yield* closable(), until = yield* Deferred.make<void>(), log: Array<string> = []
  const plugin = versioned("a", "1", log), a = { ...plugin, provides: [A], build: Layer.merge(plugin.build, Layer.succeed(A, "a")) }, list = [listing(a, { config: { port: 1 } })]
  yield* host.reconcile("default", list, { onFailure: "report" })
  yield* host.awaitIdle()
  yield* holding(host, A, until)
  yield* settle
  const replacing = yield* fork(host.plugin(a).replace(a, { configFrom: "source" })), listed = yield* fork(host.reconcile("default", list, { onFailure: "report" }))
  yield* Deferred.succeed(until, undefined)
  expect(failureOf(yield* Effect.flatten(Fiber.join(replacing)).pipe(Effect.exit))).toMatchObject({ _tag: "Superseded" })
  expect(shown(yield* Effect.flatten(Fiber.join(listed)))).toEqual({ replaced: ["a"] })
  yield* host.awaitIdle()
  expect(shown(yield* host.reconcile("default", list, { onFailure: "report" }))).toEqual({ unchanged: ["a"] })
  expect(log).toEqual(["a 1 1", "a 1 1"])
}))

it.effect("BEH-BR-154: a replace that took up a stop of the host's own is answered with another too, which then takes its place", () => Effect.gen(function* () {
  const { host } = yield* closable(), until = yield* Deferred.make<void>(), log: Array<string> = []
  const of = (version: string) => { const plugin = versioned("b", version, log); return { ...plugin, requires: [A], provides: [B], build: Layer.merge(plugin.build, Layer.succeed(B, "b")) } }
  const first = of("1"), second = of("2")
  yield* host.reconcile("default", [listing(a), listing(first)], { onFailure: "report" })
  yield* host.awaitIdle()
  yield* holding(host, B, until)
  yield* settle
  // The provider's stop runs out of time, so that of `b` is parked, and nobody asked for it.
  const removing = yield* fork(host.plugin("a").remove({ drain: "1 second" }))
  yield* pass("1 second")
  expect(failureOf(yield* Fiber.join(removing))).toMatchObject({ _tag: "DrainTimeout" })
  const replacing = yield* fork(host.plugin(second).replace(second, { configFrom: "source" }))
  const listed = yield* fork(host.reconcile("default", [listing(second, { config: { port: 1 } })], { onFailure: "report", prune: false }))
  yield* Deferred.succeed(until, undefined)
  yield* settle
  expect(failureOf(yield* Fiber.join(replacing))).toMatchObject({ _tag: "Superseded" })
  expect(shown(yield* yield* Fiber.join(listed))).toEqual({ replaced: ["b"] })
  expect(shown(yield* host.reconcile("default", [listing(second, { config: { port: 1 } })], { onFailure: "report", prune: false }))).toEqual({ unchanged: ["b"] })
}))

for (const port of [1, 2]) it.effect(`BEH-BR-154: the same list again completes a replace by the same definition that waits for good, to port ${port}`, () => Effect.gen(function* () {
  const { host } = yield* closable(), until = yield* Deferred.make<void>(), log: Array<string> = []
  const plugin = versioned("a", "1", log), a = { ...plugin, provides: [A], build: Layer.merge(plugin.build, Layer.succeed(A, "a")) }, list = [listing(a, { config: { port } })]
  yield* host.reconcile("default", [listing(a, { config: { port: 1 } })], { onFailure: "report" })
  yield* host.awaitIdle()
  yield* holding(host, A, until)
  yield* settle
  const replacing = yield* fork(host.plugin(a).replace(a, { config: { port }, drain: "1 second", onDrainTimeout: "park" }))
  yield* pass("1 second")
  expect(failureOf(yield* Effect.flatten(Fiber.join(replacing)).pipe(Effect.exit))).toMatchObject({ _tag: "DrainTimeout" })
  yield* Deferred.succeed(until, undefined)
  yield* settle
  expect(shown(yield* host.reconcile("default", list, { onFailure: "report" }))).toEqual({ replaced: ["a"] })
  expect(states(yield* host.awaitIdle())).toEqual({ a: "active" })
  expect(shown(yield* host.reconcile("default", list, { onFailure: "report" }))).toEqual({ unchanged: ["a"] })
  expect(log).toEqual(["a 1 1", `a 1 ${port}`])
}))

it.effect("BEH-BR-101, 154: a configuration that is undefined is one; the source is not", () => Effect.gen(function* () {
  const log: Array<string> = [], { host } = yield* closable({ config: () => Effect.succeed({ port: 1 }) }), list = [listing(versioned("a", "1", log))]
  yield* host.reconcile("default", list, { onFailure: "report" })
  yield* host.awaitIdle()
  yield* host.plugin("a").reconfigure({ config: undefined })
  yield* host.awaitIdle()
  expect(shown(yield* host.reconcile("default", list, { onFailure: "report" }))).toEqual({ reconfigured: ["a"] })
  yield* host.awaitIdle()
  expect(log).toEqual(["a 1 1", "a 1 -", "a 1 1"])
}))

it.effect("BEH-BR-157: a change that fails ends the changes to that plugin alone; a plugin that fails to start is no failed change", () => Effect.gen(function* () {
  const { host } = yield* closable(), log: Array<string> = []
  yield* host.reconcile("default", [listing(versioned("p", "1", log))], { onFailure: "report" })
  const report = yield* host.reconcile("default", [listing(versioned("p", "2", log), { config: { port: "no" } }), listing(broken("q")), listing(versioned("s", "1"), { config: { port: 1 } }), listing(versioned("t", "1"), { config: { port: "no" } })], { onFailure: "report" })
  // Also one that is not installed yet: in a list that is typed as any plugins, no compiler has seen that.
  expect(shown(report)).toEqual({ installed: ["q", "s"], rejected: ["p ConfigInvalid", "t ConfigInvalid"] })
  // Nothing of it has changed: the configuration is checked before the plugin stops.
  expect(yield* entry(host, "p")).toMatchObject({ meta: { version: "1" } })
  expect(states(yield* host.awaitIdle())).toEqual({ p: "active", q: "failed", s: "active" })
  // It stays as it failed: that is no difference to the list.
  expect(shown(yield* host.reconcile("default", [listing(versioned("p", "2")), listing(broken("q")), listing(versioned("s", "1"), { config: { port: 1 } })], { onFailure: "report" }))).toEqual({ replaced: ["p", "q"], unchanged: ["s"] })
}))

it.effect("BEH-BR-154, 157: a new version that the source has no fit configuration for is rejected, and the old one runs on", () => Effect.gen(function* () {
  let source: unknown = { port: 1 }
  const log: Array<string> = [], { host } = yield* closable({ config: () => Effect.sync(() => source) }), list = [listing(versioned("p", "2", log))]
  yield* host.reconcile("default", [listing(versioned("p", "1", log))], { onFailure: "report" })
  yield* host.awaitIdle()
  source = { port: "no" }
  expect(shown(yield* host.reconcile("default", list, { onFailure: "report" }))).toEqual({ rejected: ["p ConfigInvalid"] })
  expect(yield* entry(host, "p")).toMatchObject({ state: "active", meta: { version: "1" } })
  source = { port: 2 }
  expect(shown(yield* host.reconcile("default", list, { onFailure: "report" }))).toEqual({ replaced: ["p"] })
  yield* host.awaitIdle()
  expect(log).toEqual(["p 1 1", "p 2 2"])
}))

it.effect("BEH-BR-054, 156: a source that needs a provider of the same list does not keep out the plugins that wait for that provider", () => Effect.gen(function* () {
  let host: Bridger.Host | undefined
  const log: Array<string> = [], db = (version: string) => ({ ...service("db", A, []), meta: { version, digest: version } }), user = (version: string) => versioned("p", version, log, { requires: [A] })
  const made = yield* closable({ config: () => the(host).use(A, () => Effect.succeed({ port: 1 })) })
  host = made.host
  yield* host.reconcile("default", [listing(db("1")), listing(user("1"))], { onFailure: "report" })
  yield* host.awaitIdle()
  expect(shown(yield* host.reconcile("default", [listing(db("2")), listing(user("2"))], { onFailure: "report" }))).toEqual({ replaced: ["db", "p"] })
  yield* host.awaitIdle()
  expect(log).toEqual(["p 1 1", "p 2 1"])
}))

it.effect("BEH-BR-157: a plugin whose cleanup fails is reported, and the next run lets it go", () => Effect.gen(function* () {
  const { host } = yield* closable()
  yield* host.reconcile("default", [listing(service("a", A, [], [], Effect.die("stuck")))], { onFailure: "report" })
  yield* host.awaitIdle()
  expect(shown(yield* host.reconcile("default", [], { onFailure: "report" }))).toEqual({ rejected: ["a CleanupError"] })
  expect(states(yield* host.snapshot)).toEqual({ a: "failed" })
  expect(shown(yield* host.reconcile("default", [], { onFailure: "report" }))).toEqual({ removed: ["a"] })
}))

it.effect("BEH-BR-157, 158, 201: the gate decides about each change; the records of all belong to that of the list", () => Effect.gen(function* () {
  const { records, wired } = audit(), guard = gate(({ target }) => target?.id === "b" ? Effect.fail(new GateRefused({ reason: "not b" })) : Effect.void)
  const { host } = yield* wired(guard.guarded(closable()))
  expect(shown(yield* host.reconcile("default", [listing(a), listing(b), listing({ ...c, id: "x", requires: [C] })], { onFailure: "report", ...by("r-1", "monthly") }))).toEqual({ installed: ["a"], rejected: ["x InvalidDefinition", "b OperationRejected"] })
  yield* host.awaitIdle()
  yield* settle
  expect(guard.asked.map((x) => [x.operation, x.target?.id, x.actor.id, x.reason, x.correlationId])).toEqual([["install", "a", "u-1", "monthly", "r-1"], ["install", "b", "u-1", "monthly", "r-1"]])
  const [parent] = records
  expect(parent).toMatchObject({ operation: "reconcile", phase: "requested", correlationId: "r-1", reason: "monthly" })
  expect(parent).not.toHaveProperty("target")
  expect(parent).not.toHaveProperty("children")
  expect(records.filter((r) => r.phase !== "system").map((r) => [r.operation, r.target?.id, r.phase, r.children, r.noop, r.causationId === the(parent).recordId, r.undoes])).toEqual([
    ["reconcile", undefined, "requested", undefined, undefined, false, undefined],
    ["install", "a", "requested", undefined, undefined, true, undefined], ["install", "a", "completed", undefined, undefined, true, undefined],
    ["install", "b", "rejected", undefined, undefined, true, undefined],
    ["reconcile", undefined, "completed", 2, undefined, false, undefined]
  ])
  records.length = 0
  yield* host.reconcile("default", [listing(a)], { onFailure: "report", ...by("r-2") })
  yield* settle
  expect(records.map((r) => [r.phase, r.children, r.noop])).toEqual([["requested", undefined, undefined], ["completed", 0, true]])
}))

it.effect("BEH-BR-201: each record of a list names the realm and the scope of that list, and no other record does", () => Effect.gen(function* () {
  const { records, wired } = audit(), { host } = yield* wired(closable()), tenant = yield* host.realms.open("t", { isolate: [A] })
  yield* tenant.reconcile("billing", [listing(a)], { onFailure: "report" })
  yield* host.reconcile("default", [], { onFailure: "report", ...by("r-2") })
  yield* host.awaitIdle({ everyRealm: true })
  yield* settle
  expect(records.filter((r) => r.operation === "reconcile").map((r) => [r.phase, r.list])).toEqual([{ realm: "t", scope: "billing" }, { realm: "default", scope: "default" }].flatMap((list) => [["requested", list], ["completed", list]]))
  expect(records.filter((r) => r.operation !== "reconcile" && "list" in r)).toEqual([])
  expect(verifyAuditSequence(records)).toEqual({ gaps: [], duplicates: [], outOfOrder: [] })
}))

it.effect("BEH-BR-158: a reason required for a change is required of the list that brings it about, before anything is recorded", () => Effect.gen(function* () {
  const { records, wired } = audit(), { host } = yield* wired(closable({ attribution: { require: true, requireReason: ["remove"] } }))
  expect(failureOf(yield* Effect.exit(host.reconcile("default", [], { onFailure: "report" })))).toMatchObject({ _tag: "Unattributed", operation: "reconcile" })
  yield* host.reconcile("default", [listing(a)], { onFailure: "report", ...by("x") })
  records.length = 0
  expect(failureOf(yield* Effect.exit(host.reconcile("default", [], { onFailure: "report", ...by("x") })))).toMatchObject({ _tag: "ReasonRequired", operation: "remove" })
  expect(records).toEqual([])
  expect(shown(yield* host.reconcile("default", [], { onFailure: "report", ...by("x", "not used"), prune: false }))).toEqual({})
  expect(shown(yield* host.reconcile("default", [], { onFailure: "report", ...by("x", "not used") }))).toEqual({ removed: ["a"] })
}))

it.effect("BEH-BR-158, 201: a reason that is needed only once its turn has come fails the list on record", () => Effect.gen(function* () {
  const { records, wired } = audit(), { host } = yield* wired(closable({ attribution: { requireReason: ["remove"] } })), until = yield* Deferred.make<void>()
  yield* host.reconcile("default", [listing(a)], { onFailure: "report" })
  yield* host.awaitIdle()
  yield* holding(host, A, until)
  yield* settle
  const first = yield* fork(host.reconcile("default", [listing(b)], { onFailure: "report", ...by("first", "swap") }))
  records.length = 0
  // b is not there yet, so there is nothing to remove but a, which the list names.
  const second = yield* fork(host.reconcile("default", [listing(a)], { onFailure: "report", ...by("second") }))
  yield* Deferred.succeed(until, undefined)
  yield* Fiber.join(first)
  expect(failureOf(yield* Fiber.join(second))).toMatchObject({ _tag: "ReasonRequired", operation: "remove" })
  yield* settle
  expect(records.filter((r) => r.correlationId === "second").map((r) => [r.operation, r.phase, r.children, r.noop, r.error?._tag])).toEqual([["reconcile", "requested", undefined, undefined, undefined], ["reconcile", "failed", 0, undefined, "ReasonRequired"]])
  expect(states(yield* host.snapshot)).toEqual({ b: "waiting" })
}))

it.effect("BEH-BR-157: once a change cannot be recorded, no other is made, and those made stay", () => Effect.gen(function* () {
  const { records, wired } = audit((r) => r.operation === "install" && r.target?.id === "b" && r.phase === "requested" ? Effect.fail(new AuditWriteFailed({ message: "full" })) : Effect.void)
  const { host } = yield* wired(closable({ timeouts: { audit: "1 second" } }))
  const call = yield* fork(host.reconcile("default", [listing(a), listing(b), listing(c)], { onFailure: "report" }))
  yield* pass("1 second")
  expect(failureOf(yield* Fiber.join(call))).toMatchObject({ _tag: "AuditUnavailable", operation: "install" })
  expect(Object.keys(states(yield* host.snapshot))).toEqual(["a"])
  expect(operations(records)).toEqual(["install a"])
}))

it.effect("BEH-BR-157: a list stops when a record may have gone missing meanwhile", () => Effect.gen(function* () {
  const { wired } = audit((r) => r.operation === "install" && r.phase === "completed" ? Effect.never : Effect.void)
  const slowly = gate(({ target }) => target?.id === "b" ? Effect.sleep("2 seconds") : Effect.void)
  const { host } = yield* wired(slowly.guarded(closable({ timeouts: { audit: "1 second", gate: "5 seconds" } })))
  const call = yield* fork(host.reconcile("default", [listing(a), listing(b), listing(c)], { onFailure: "report" }))
  for (let i = 0; i < 4; i++) yield* pass("1 second")
  expect(failureOf(yield* Fiber.join(call))).toMatchObject({ _tag: "AuditUnavailable" })
  expect(Object.keys(states(yield* host.snapshot))).not.toContain("c")
  expect(failureOf(yield* Effect.exit(host.reconcile("default", [], { onFailure: "report" })))).toMatchObject({ _tag: "AuditUnavailable", operation: "reconcile" })
}))

it.effect("BEH-BR-108, 157: a closing host ends the list, whose outcome is on record before that of the shutdown", () => Effect.gen(function* () {
  const { records, wired } = audit(), { host } = yield* wired(closable()), until = yield* Deferred.make<void>()
  yield* host.reconcile("default", [listing(a)], { onFailure: "report" })
  yield* host.awaitIdle()
  yield* holding(host, A, until)
  yield* settle
  records.length = 0
  const call = yield* fork(host.reconcile("default", [listing(b)], { onFailure: "report" })), waiting = yield* fork(host.reconcile("default", [listing(c)], { onFailure: "report" }))
  const closing = yield* fork(host.shutdown())
  yield* Deferred.succeed(until, undefined)
  yield* Fiber.join(closing)
  for (const x of [call, waiting]) expect(failureOf(yield* Fiber.join(x))).toEqual(new HostClosed())
  yield* settle
  const ends = records.filter((r) => r.phase !== "system" && r.phase !== "requested").map(told)
  expect(ends).toHaveLength(4)
  expect(ends[3]).toContain("shutdown completed")
  expect(records.filter((r) => r.operation === "reconcile" && r.phase === "failed").map((r) => [r.children, r.error?._tag])).toEqual([[1, "HostClosed"], [0, "HostClosed"]])
  expect(failureOf(yield* Effect.exit(host.reconcile("default", [], { onFailure: "report" })))).toEqual(new HostClosed())
}))

it.effect("BEH-BR-108: an outcome that comes after the close is lost, said to be, and not written late", () => Effect.gen(function* () {
  const { records, wired } = audit(), { layer, lines } = logged(), stuck = yield* Deferred.make<void>()
  const never = fingerprints(() => Effect.as(Deferred.await(stuck), "x"))
  const { host } = yield* wired(never.stamped(closable({ timeouts: { fingerprint: "1 hour", shutdown: "5 seconds" } })))
  const call = yield* fork(host.reconcile("default", [listing(versioned("p", "1"), { config: { port: 1 } })], { onFailure: "report", ...by("late") }))
  const closing = yield* fork(Effect.provide(host.shutdown(), layer))
  yield* pass("5 seconds")
  const report = yield* Fiber.join(closing)
  expect(report).toMatchObject({ _tag: "Success", value: { audit: { state: "degraded" } } })
  expect(lines.filter((x) => x.includes("reconcile late is lost"))).toHaveLength(1)
  yield* Deferred.succeed(stuck, undefined)
  expect(failureOf(yield* Fiber.join(call))).toEqual(new HostClosed())
  yield* settle
  expect(records.at(-1)).toMatchObject({ operation: "shutdown", phase: "completed" })
}))

it.effect("BEH-BR-124, 156: a build may ask for a list without keeping the place that others need", () => Effect.gen(function* () {
  const { host } = yield* closable({ limits: { concurrency: 1 } })
  const loader = Plugin.fromLayer({ id: "loader", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.suspend(() => host.reconcile("loaded", [listing(a), listing(b)], { onFailure: "report" }))))
  yield* host.install(loader)
  expect(states(yield* host.awaitIdle())).toEqual({ loader: "active", a: "active", b: "active" })
}))

it.effect("BEH-BR-201: events name the operations, not the list", () => Effect.gen(function* () {
  const { host } = yield* closable(), seen = yield* recorder(host)
  yield* host.reconcile("default", [listing(a)], { onFailure: "report", context: { actor: Actor.unattributed } })
  yield* host.awaitIdle()
  expect((yield* next(seen)).map((e) => e.type)).toEqual(["plugin-installed", "build-started", "build-finished", "state-changed"])
}))

it("BEH-BR-153: overlay puts lists together, later over earlier, `config` object by object", () => {
  const base: ReadonlyArray<DesiredPlugin> = [listing(a, { config: { db: { host: "x", port: 1 }, tags: ["a", "b"] } }), listing(b, { disabled: true })]
  const before = JSON.stringify(base)
  const other = { ...a }
  const { entries, unmatched } = Desired.overlay(base, [
    { id: "a", config: { db: { port: 2 }, tags: ["c"] } }, { id: "b", disabled: false }, { id: "nobody", disabled: true },
    listing(c), { plugin: other, config: { db: { port: 3, user: "u" } } }, { id: "c", disabled: true }
  ])
  expect(entries).toStrictEqual([
    { plugin: other, config: { db: { host: "x", port: 3, user: "u" }, tags: ["c"] } }, { plugin: b, disabled: false }, { plugin: c, disabled: true }
  ])
  // Whoever has written these may have meant another one, or a plugin that this list goes without.
  expect(unmatched).toStrictEqual([{ id: "nobody", disabled: true }])
  expect(JSON.stringify(base)).toBe(before)
  // A value that is no plain object is one value; a name is only a name.
  const evil = the(Desired.overlay([listing(a, { config: { x: 1 } })], [{ id: "a", config: JSON.parse(`{"__proto__":{"y":2}}`) }]).entries[0]).config
  if (!Predicate.isObject(evil)) throw new Error("the values are gone")
  expect([Object.getPrototypeOf(evil), Object.keys(evil)]).toEqual([Object.prototype, ["x", "__proto__"]])
  expect(the(Desired.overlay([listing(a, { config: { x: 1 } })], [{ id: "a", config: undefined }]).entries[0]).config).toBeUndefined()
})

it.effect("BEH-BR-153: a plugin that has failed is as listed, unless the list retries: then each call has it build again", () => Effect.gen(function* () {
  const { host } = yield* closable(), handle = { fails: true }
  const flaky = { ...service("a", A, []), build: Layer.effect(A, Effect.suspend(() => handle.fails ? Effect.fail("down") : Effect.succeed("a"))) }, list = [listing(flaky), listing(b)]
  yield* host.reconcile("default", list, { onFailure: "report" })
  yield* host.awaitIdle()
  expect(shown(yield* host.reconcile("default", list, { onFailure: "report" }))).toEqual({ unchanged: ["a", "b"] })
  handle.fails = false
  expect(shown(yield* host.reconcile("default", list, { onFailure: "report", retryFailed: true }))).toEqual({ retried: ["a"], unchanged: ["b"] })
  expect(states(yield* host.awaitIdle())).toEqual({ a: "active", b: "active" })
  expect(shown(yield* host.reconcile("default", list, { retryFailed: true, onFailure: "undo" }))).toEqual({ unchanged: ["a", "b"] })
}))

it.effect("BEH-BR-322: what an atomic list has retried has nothing to take back", () => Effect.gen(function* () {
  const { host } = yield* closable(), list = [listing(broken("a"))]
  yield* host.reconcile("default", list, { onFailure: "report" })
  yield* host.awaitIdle()
  expect(yield* Effect.flip(host.reconcile("default", list, { retryFailed: true, onFailure: "undo" }))).toMatchObject({ _tag: "ApplyRolledBack", failed: [{ ...one("a"), reason: { _tag: "ActivationFailed" } }], undone: [] })
}))

it.effect("BEH-BR-153: plugins that do not need each other go at the same time, and a provider once those that need it are gone", () => Effect.gen(function* () {
  const { host } = yield* closable(), until = yield* Deferred.make<void>()
  yield* host.reconcile("default", [a, b, service("d", D, [])].map((x) => listing(x)), { onFailure: "report" })
  yield* host.awaitIdle()
  yield* holding(host, B, until)
  const going = yield* fork(host.reconcile("default", [], { onFailure: "report", drain: "forever" }))
  yield* settle
  expect(states(yield* host.snapshot)).toEqual({ a: "active", b: "stopping" })
  yield* Deferred.succeed(until, undefined)
  expect(shown(yield* yield* Fiber.join(going))).toEqual({ removed: ["b", "a", "d"] })
}))

const port = Schema.Struct({ port: Schema.Number })
/** Provides these, and is given a configuration that does not fit. */
const unfit = (name: string, ...keys: ReadonlyArray<typeof A | typeof B | typeof C>): DesiredPlugin => ({ plugin: { ...service(name, D, []), provides: keys, config: port }, config: { port: "none" } })
const why = (report: ReconcileReport) => report.rejected.map((x) => `${x.id} ${x.reason._tag}`).sort()

it.effect("BEH-BR-156: an entry that may come only as another is refused is asked about too, before what it replaces goes", () => Effect.gen(function* () {
  const { host } = yield* closable()
  yield* host.reconcile("default", [listing(a), listing(service("b", B, []))])
  const report = yield* host.reconcile("default", [unfit("s", A, C), unfit("t", B, C)], { onFailure: "report" })
  expect([why(report), report.removed]).toEqual([["a RemovalHeldBack", "b RemovalHeldBack", "s ConfigInvalid", "t ConfigInvalid"], []])
  expect(states(yield* host.snapshot)).toEqual({ a: "active", b: "active" })
}))

it.effect("BEH-BR-156: a group is kept for what its members provide: to one that stays, or in place of one that is refused", () => Effect.gen(function* () {
  for (const [next, kept] of [[unfit("next", B), { a: "active", "a/m": "active", b: "active" }], [unfit("next", A), { a: "active", "a/m": "active" }]] as const) {
    const { host } = yield* closable()
    yield* host.reconcile("default", [listing(Plugin.group({ id: "a" }, [{ plugin: service("m", A, []) }])), listing(b)])
    expect(why(yield* host.reconcile("default", [next], { onFailure: "report" }))).toContain("a RemovalHeldBack")
    expect(states(yield* host.awaitIdle())).toEqual(kept)
  }
}))

it.effect("BEH-BR-156: what needs a member of a group goes before the group, from a list and with its realm", () => Effect.gen(function* () {
  const { host } = yield* closable(), acme = yield* host.realms.open("acme", { isolate: [A, B] }), group = Plugin.group({ id: "a" }, [{ plugin: service("m", A, []) }])
  yield* host.reconcile("default", [listing(group), listing(b)])
  expect(shown(yield* host.reconcile("default", [], { onFailure: "report" }))).toEqual({ removed: ["b", "a"] })
  // The last one in goes first, unless something needs it.
  yield* acme.install(b, { onFailure: "report" })
  yield* acme.install(group)
  const events = yield* recorder(host)
  yield* acme.retire()
  yield* settle
  expect(events.flatMap((e) => e.type === "plugin-removed" && e.plugin ? [e.plugin.id] : [])).toEqual(["b", "a/m", "a"])
}))

it.effect("BEH-BR-156: an entry that another kept out comes when that one does not, and the same list then finds nothing to do", () => Effect.gen(function* () {
  const { host } = yield* closable()
  yield* host.reconcile("default", [listing(a), listing(b)])
  const list = [listing({ ...service("s", D, []), provides: [A, C] }), listing(service("t", C, [])), unfit("u", B)]
  const first = yield* host.reconcile("default", list, { onFailure: "report" }), second = yield* host.reconcile("default", list, { onFailure: "report" })
  expect([first.installed, second.unchanged]).toEqual([[one("t")], [one("t")]])
  expect(why(first)).toEqual(["a RemovalHeldBack", "b RemovalHeldBack", "s DuplicateProvider", "u ConfigInvalid"])
  expect(why(second)).toEqual(why(first))
}))

it.effect("BEH-BR-159, 267: one that the refusal list keeps off is in nobody's way when the list gives it another configuration", () => Effect.gen(function* () {
  const bad = new Set<string>(), { host } = yield* closable().pipe(Effect.provideService(RefusalList, { refused: ({ digest }) => bad.has(digest) ? Option.some("revoked") : Option.none() }))
  const x: Plugin.Any = { ...service("x", C, [A]), config: port, meta: { version: "1.0.0", digest: "one" } }
  yield* host.reconcile("default", [listing(a), listing(x, { config: { port: 1 } })])
  bad.add("one")
  yield* host.plugin("a").restart()
  expect(states(yield* host.awaitIdle())).toEqual({ a: "active", x: "disabled" })
  const list = [listing(a), listing(x, { config: { port: 2 } }), listing(service("y", C, []))]
  expect(shown(yield* host.reconcile("default", list, { onFailure: "report" }))).toEqual({ reconfigured: ["x"], installed: ["y"], unchanged: ["a"] })
  expect(shown(yield* host.reconcile("default", list, { onFailure: "report" }))).toEqual({ unchanged: ["a", "x", "y"] })
}))

// Who came in for the time of a refusal would stay after it, and what runs would depend on when the list was applied.
it.effect("BEH-BR-156, 267, 317: one that the refusal list keeps out keeps its place in the list, so the same comes of it once the refusal is lifted", () => Effect.gen(function* () {
  const bad = new Set(["x"]), { records, wired } = audit()
  const { host } = yield* wired(closable()).pipe(Effect.provideService(RefusalList, { refused: ({ digest }) => bad.has(digest) ? Option.some("revoked") : Option.none() }))
  const list = ["x", "y"].map((id) => listing({ ...service(id, A, []), meta: { version: "1.0.0", digest: id } })), applied = Effect.map(host.reconcile("default", list, { onFailure: "report" }), ({ installed, rejected }) => [installed.map(({ id }) => id), rejected.map(({ id, reason }) => `${id} ${reason._tag}`)])
  for (const _ of [1, 2]) expect(yield* applied).toEqual([[], ["y DuplicateProvider", "x OperationRejected"]])
  yield* settle
  expect(records.filter((x) => x.phase === "rejected").map((x) => x.target?.id)).toEqual(["x", "x"])
  bad.clear()
  expect(yield* applied).toEqual([["x"], ["y DuplicateProvider"]])
}))

it.effect("BEH-BR-153, 156: a definition that is none is refused as that, also when the list lets something else go", () => Effect.gen(function* () {
  const { host } = yield* closable()
  yield* host.reconcile("default", [listing(a)])
  for (const provides of [undefined, "A", [undefined, A]]) expect(why(yield* host.reconcile("default", [listing(loaded({ provides: untyped(provides) })), ...(Array.isArray(provides) ? [] : [listing(a)])], { onFailure: "report" }))).toEqual(Array.isArray(provides) ? ["a RemovalHeldBack", "loaded InvalidDefinition"] : ["loaded InvalidDefinition"])
  expect(shown(yield* host.reconcile("default", [listing(loaded({ provides: untyped(undefined) }))], { onFailure: "report" }))).toEqual({ removed: ["a"], rejected: ["loaded InvalidDefinition"] })
}))
