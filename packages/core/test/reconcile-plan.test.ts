// What a list would change, told before anything is done (references/core behaviour 32).
import { expect } from "@effect/vitest"
import { Deferred, Effect, Fiber, Layer, Option, Schema, type Scope } from "effect"
import { Bridger, type DesiredPlugin, type ListOptions, type Manifest, type PlannedEntry, Plugin, ReconcilePlan } from "../src/index.js"
import { TestHost } from "../src/testing/TestHost.js"
import { A, B, C, D, audit, broken, by, closable, entry, fingerprints, fork, gate, id, installed, next, recorder, service, settle, the } from "./support.js"
import { it } from "./watched.js"

const aRevision: unknown = expect.any(Number)
const Settings = Schema.Struct({ port: Schema.Number, level: Schema.optionalKey(Schema.String), key: Schema.optionalKey(Schema.RedactedFromValue(Schema.String)) })
/** Provides `A`, and takes another `level` over while it runs. */
const tunable = (version = "1", more: Partial<Plugin.Any> = {}): Plugin.Any => ({ ...service("a", A, []), config: Settings, volatile: ["level"], meta: { version, digest: `sha-${version}` }, ...more })
/** Holds something that no later start brings back. */
const sending = (name: string, requires: Plugin.Keys = []): Plugin.Any => Plugin.fromLayer({ id: name, requires, provides: [] }, () =>
  Layer.effectDiscard(Effect.flatMap(Plugin.Runtime, ({ acquire }) => acquire("mail", Effect.void, () => Effect.void, { irreversible: true }))))
const listing = (plugin: DesiredPlugin["plugin"], more: Omit<DesiredPlugin, "plugin"> = {}): DesiredPlugin => ({ plugin, ...more })
const planned = (host: Bridger.Host, list: ReadonlyArray<DesiredPlugin>, options?: ListOptions) => host.plan("default", list, options)
const briefly = ({ entries }: ReconcilePlan) => entries.map(({ actions, target }) => `${target.id}: ${actions.join()}`)
const of = ({ entries }: ReconcilePlan, name: string): PlannedEntry => the(entries.find(({ target }) => target.id === name))
const registeredAt = ({ expected }: PlannedEntry) => expected.installed ? expected.registeredAt : undefined

it.effect("BEH-BR-317, 318: a plan says what `reconcile` then does, in plain data, and nobody hears of it", () => Effect.gen(function* () {
  const sink = audit(), approval = gate(), port = fingerprints()
  const { host } = yield* port.stamped(approval.guarded(sink.wired(closable({ config: () => Effect.succeed({ port: 1 }), attribution: { requireReason: ["remove", "restart", "install"] } }))))
  const why = by("1", "asked for"), before = [listing(tunable()), listing(service("b", B, [A])), listing(service("c", C, [B]))]
  yield* host.reconcile("default", before, why)
  const seen = yield* recorder(host), { revision } = yield* host.snapshot
  for (const list of [sink.records, approval.asked, port.selected]) list.length = 0
  const after = [listing(tunable("2"), { config: { port: 7, key: "hunter2" } }), listing(service("b", B, [A]), { disabled: true }), listing(service("d", D, [A]))]
  const plan = yield* planned(host, after, { drain: "2 seconds", onFailure: "undo" })
  expect(plan).toEqual({
    hostId: host.link.hostId, revision, realm: "default", scope: "default", prune: true, retryFailed: false, pruneAcknowledgeLeaks: false, cold: false, onFailure: "undo", drain: 2000, onDrainTimeout: "abort", unchanged: [], rejected: [],
    reasonRequiredFor: ["remove", "install"],
    entries: [
      { target: id("c"), actions: ["remove"], expected: { installed: true, registeredAt: aRevision }, undo: ["install"], reversibility: "reversible" },
      // Its definition is another object, and nothing says that it is the same. What it stops, `c`, has gone by then.
      { target: id("b"), actions: ["disable", "replace"], expected: { installed: true, registeredAt: aRevision }, incoming: {}, undo: ["replace", "enable"], reversibility: "reversible" },
      { target: id("a"), actions: ["replace"], expected: { installed: true, registeredAt: aRevision, version: "1", digest: "sha-1" }, incoming: { version: "2", digest: "sha-2" }, configChange: { paths: ["port", "key"] }, undo: ["replace"], reversibility: "reversible" },
      { target: id("d"), actions: ["install"], expected: { installed: false }, incoming: {}, policy: { mandatoryInterceptionIds: [], allowChildren: true }, undo: ["remove"], reversibility: "reversible" }
    ]
  })
  yield* settle
  expect([seen, sink.records, approval.asked, port.selected, (yield* host.snapshot).revision]).toEqual([[], [], [], [], revision])
  const json = Schema.toCodecJson(ReconcilePlan), stored = JSON.stringify(yield* Schema.encodeEffect(json)(plan))
  expect(stored).not.toContain("hunter2")
  expect(yield* Schema.decodeUnknownEffect(json)(JSON.parse(stored))).toEqual(plan)
  yield* host.reconcile("default", after, { ...why, onFailure: "undo" })
  const made = (yield* next(sink.records)).filter((r) => r.phase === "requested" && r.target)
  expect(made.map((r) => [the(r.target).id, r.operation, r.configChange?.paths])).toEqual(plan.entries.flatMap(({ actions, configChange, target }) => actions.map((x) => [target.id, x, x === "replace" ? configChange?.paths : undefined])))
  expect(yield* planned(host, after)).toMatchObject({ entries: [], unchanged: after.map(({ plugin }) => id(plugin.id)), onFailure: "fail", drain: 30_000 })
}))

it.effect("BEH-BR-318: `registeredAt` changes with the definition, the configuration and an operator's word alone", () => Effect.gen(function* () {
  const { host } = yield* installed([], { config: () => Effect.succeed({ port: 1 }) })
  yield* host.reconcile("default", [listing(tunable())])
  const now = Effect.map(planned(host, []), (plan) => the(registeredAt(of(plan, "a"))))
  let last = yield* now
  /** Whether it is another one, and then that of a revision which came with the call. */
  const changes = (call: Effect.Effect<unknown, unknown>): Effect.Effect<boolean, unknown, Scope.Scope> => Effect.gen(function* () {
    const { revision } = yield* host.snapshot
    yield* call
    yield* host.awaitIdle()
    const was = last
    last = yield* now
    if (last !== was) expect(last).toBeGreaterThan(revision)
    return last !== was
  })
  const a = host.plugin("a")
  expect(yield* changes(a.restart())).toBe(false)
  expect(yield* changes(host.install(service("b", B, [A])))).toBe(false)
  // While it runs, without a stop: also this is another configuration than that of the plan.
  expect(yield* changes(a.reconfigure({ config: { port: 1, level: "debug" } }))).toBe(true)
  expect(yield* changes(a.reconfigure({ config: { port: 1, level: "debug" } }))).toBe(false)
  expect(yield* changes(a.reconfigure({ config: { port: 2 } }))).toBe(true)
  expect(yield* changes(a.disable())).toBe(true)
  expect(yield* changes(a.reconfigure({ config: { port: 3 } }))).toBe(true)
  expect(yield* changes(a.enable())).toBe(true)
  expect(yield* changes(a.replace(tunable("2"), { configFrom: "current" }))).toBe(true)
  yield* a.remove()
  expect(yield* changes(host.reconcile("default", [listing(tunable("2"))]))).toBe(true)
}))

it.effect("BEH-BR-267, 317, 318: what the refusal list refuses is rejected, also a new configuration that restarts the plugin; that it turns one off is no change of an operator's", () => Effect.gen(function* () {
  const bad = new Set<string>(), { layer } = yield* TestHost.scriptedRefusalList(({ digest }) => bad.has(digest) ? Option.some("revoked") : Option.none())
  const { host } = yield* installed([]).pipe(Effect.provideContext(yield* Layer.build(layer))), config = { port: 1 }
  yield* host.reconcile("default", [listing(tunable(), { config })])
  const at = registeredAt(of(yield* planned(host, []), "a"))
  bad.add("sha-1").add("sha-2")
  const reason = { _tag: "OperationRejected", message: "refused-digest: revoked" }, rejected = [{ ...id("a"), reason }]
  expect(yield* planned(host, [listing(tunable("2"), { config })])).toMatchObject({ entries: [], rejected })
  expect(yield* planned(host, [listing(tunable(), { config: { port: 2 } })])).toMatchObject({ entries: [], rejected })
  // These start nothing.
  for (const change of [{ config: { port: 1, level: "debug" } }, { config, disabled: true }]) expect(yield* planned(host, [listing(tunable(), change)])).toMatchObject({ entries: [{ target: id("a") }], rejected: [] })
  yield* Effect.exit(host.plugin("a").restart())
  yield* host.plugin("a").reconfigure({ config }).pipe(Effect.exit)
  expect(registeredAt(of(yield* planned(host, []), "a"))).toBe(at)
  yield* host.plugin("a").disable()
  expect(registeredAt(of(yield* planned(host, []), "a"))).toBeGreaterThan(the(at))
}))

it.effect("BEH-BR-317: what is wrong with an entry is told as the call would, without a value", () => Effect.gen(function* () {
  const { host } = yield* installed([service("mine", C, [])], { config: () => Effect.succeed({ port: 1 }) })
  yield* host.reconcile("default", [listing(tunable())])
  const wrong = { port: "hunter2" }
  const plan = yield* planned(host, [listing(tunable(), { config: wrong }), listing({ ...tunable(), id: "new", provides: [] }, { config: wrong }), listing(service("mine", C, [])), listing(service("other", A, []))])
  expect(plan.entries).toEqual([])
  expect(Object.fromEntries(plan.rejected.map(({ id, reason }) => [id, reason._tag]))).toEqual({ a: "ConfigInvalid", new: "ConfigInvalid", mine: "NotOwned", other: "DuplicateProvider" })
  expect(JSON.stringify(plan)).not.toContain("hunter2")
  const { rejected } = yield* host.reconcile("default", [listing(tunable(), { config: wrong })], { onFailure: "report" })
  expect(rejected.map(({ reason }) => reason.message)).toEqual(plan.rejected.filter((x) => x.id === "a").map(({ reason }) => reason.message))
}))

it.effect("BEH-BR-318: says who stops with a plugin, and not one that an earlier step has stopped for good", () => Effect.gen(function* () {
  const { host } = yield* installed([], { config: () => Effect.succeed({ port: 1 }) }), b = service("b", B, [A]), c = service("c", C, [B]), rest = [listing(b), listing(c)]
  yield* host.reconcile("default", [listing(tunable()), ...rest])
  const stops = (list: ReadonlyArray<DesiredPlugin>) => Effect.map(planned(host, list), ({ entries }) => entries.map((x) => [x.target.id, x.stops?.map(({ id }) => id).sort()]))
  expect(yield* stops([listing(tunable("2")), ...rest])).toEqual([["a", ["b", "c"]]])
  expect(yield* stops([listing(tunable(), { config: { port: 2 } }), ...rest])).toEqual([["a", ["b", "c"]]])
  expect(yield* stops([listing(tunable(), { config: { port: 1, level: "debug" } }), ...rest])).toEqual([["a", undefined]])
  expect(yield* stops([listing(tunable("2")), listing(b, { disabled: true }), listing(c)])).toEqual([["b", ["c"]], ["a", undefined]])
  expect(yield* stops([])).toEqual([["c", undefined], ["b", undefined], ["a", undefined]])
}))

it.effect("BEH-BR-119, 219, 327: says what cannot be taken back, and so does the request for the gate of a `remove` or a `replace`", () => Effect.gen(function* () {
  const { asked, guarded } = gate(), { host } = yield* guarded(closable()), list = [listing(sending("gone")), listing(sending("other")), listing(sending("off")), listing(service("a", A, []))]
  yield* host.reconcile("default", list)
  const next = [listing(sending("other")), listing(the(list[2]).plugin, { disabled: true }), listing(service("a", A, []))]
  const plan = yield* planned(host, next)
  expect(plan.entries.map(({ actions, reversibility, target }) => `${target.id} ${actions.join()} ${reversibility}`).sort()).toEqual(["a replace reversible", "gone remove irreversible", "off disable irreversible", "other replace irreversible"])
  asked.length = 0
  yield* host.reconcile("default", next)
  expect(asked.map((r) => `${the(r.target).id} ${r.operation} ${r.reversibility ?? "-"}`).sort()).toEqual(["a replace -", "gone remove irreversible", "off disable -", "other replace irreversible"])
  // It holds nothing any more.
  expect(of(yield* planned(host, [the(next[0]), the(next[2])]), "off").reversibility).toBe("reversible")
}))

it.effect("BEH-BR-243, 247, 318: of a manifest it says what is asked for besides, and it loads no code", () => Effect.gen(function* () {
  let loads = 0
  const lazy = (version: string, permissions: ReadonlyArray<string>, digest = version): Plugin.Lazy => Plugin.lazy({
    manifest: { manifestVersion: 1, id: "l", version, provides: [], requires: [], config: { schema: {} }, activation: [{ _tag: "OnEvent", eventId: "never" }], requested: { permissions } } satisfies Manifest.ManifestData, digest,
    load: Effect.sync(() => { loads++; return { ...tunable(), id: "l", provides: [] } })
  })
  const { host } = yield* closable(), first = yield* planned(host, [listing(lazy("1.0.0", ["read"]), { config: { port: 1, level: "x" } })])
  expect(of(first, "l")).toMatchObject({ actions: ["install"], incoming: { version: "1.0.0" }, configChange: { paths: ["port", "level"] }, consentDiff: { widened: [{ path: "requested.permissions", added: ["read"] }], requiresConsent: true } })
  yield* host.reconcile("default", [listing(lazy("1.0.0", ["read"]))])
  expect(of(yield* planned(host, [listing(lazy("2.0.0", ["read", "write"]))]), "l").consentDiff).toEqual({ widened: [{ path: "requested.permissions", added: ["write"] }], narrowed: [], relabelled: [], unclassified: [], requiresConsent: true })
  // Without a manifest on both sides there is nothing to compare.
  expect(of(yield* planned(host, [listing({ ...service("l", B, []), meta: { version: "3.0.0" } })]), "l").consentDiff).toBeUndefined()
  expect(loads).toBe(0)
}))

it.effect("BEH-BR-317: it is about one revision: a change of one of its plugins while it reads has it look again", () => Effect.gen(function* () {
  const asked = yield* Deferred.make<void>(), go = yield* Deferred.make<void>()
  let reads = 0
  const { host } = yield* installed([], { config: () => Effect.suspend(() => ++reads === 2 ? Effect.as(Effect.andThen(Deferred.succeed(asked, undefined), Deferred.await(go)), { port: 1 }) : Effect.succeed({ port: 1 })) })
  yield* host.reconcile("default", [listing(tunable())])
  expect(reads).toBe(1)
  const fiber = yield* fork(planned(host, [listing(tunable("2"))]))
  yield* Deferred.await(asked)
  yield* host.plugin("a").disable()
  yield* Deferred.succeed(go, undefined)
  const plan = yield* yield* Fiber.join(fiber)
  expect(briefly(plan)).toEqual(["a: replace,enable"])
  expect([plan.revision, registeredAt(of(plan, "a"))]).toEqual([(yield* host.snapshot).revision, (yield* host.snapshot).revision])
}))

it.effect("BEH-BR-147, 317: of a realm by its handle, while a list there has its turn; not of one that goes, and not once the host is closed", () => Effect.gen(function* () {
  const { close, host } = yield* closable(), realm = yield* host.realms.open("acme", { isolate: [A, B] }), held = yield* Deferred.make<void>()
  yield* realm.reconcile("default", [listing(service("a", A, []))])
  yield* fork(realm.use(A, () => Deferred.await(held)))
  yield* settle
  const list = yield* fork(realm.reconcile("default", [], { drain: "forever" }))
  yield* settle
  expect(yield* realm.plan("default", [listing(service("b", B, []))], { prune: false })).toMatchObject({ realm: "acme", prune: false, entries: [{ target: { id: "b", realm: "acme" }, actions: ["install"] }] })
  const retired = yield* fork(realm.retire({ drain: "forever" }))
  yield* settle
  expect(yield* Effect.flip(realm.plan("default", []))).toMatchObject({ _tag: "RealmRetiring" })
  yield* Deferred.succeed(held, undefined)
  yield* Fiber.join(list)
  yield* Fiber.join(retired)
  expect(yield* Effect.flip(realm.plan("default", []))).toMatchObject({ _tag: "UnknownRealm" })
  yield* close
  expect(yield* Effect.flip(planned(host, []))).toMatchObject({ _tag: "HostClosed" })
}))

it.effect("BEH-BR-154, 317: with `retryFailed` also what has failed; the options are those of `reconcile` that decide about changes, and no other", () => Effect.gen(function* () {
  const { host } = yield* closable(), list = [listing({ ...broken("x"), meta: { version: "1", digest: "x" } })]
  yield* host.reconcile("default", list, { onFailure: "report" })
  yield* host.awaitIdle()
  expect((yield* entry(host, "x"))?.state).toBe("failed")
  expect(briefly(yield* planned(host, list, { retryFailed: true }))).toEqual(["x: retry"])
  expect(yield* planned(host, list, { drain: "forever", onDrainTimeout: "park" })).toMatchObject({ entries: [], unchanged: [id("x")], drain: "forever", onDrainTimeout: "park", retryFailed: false })
  const misspelt: object = { timeout: "1 second" }
  expect(yield* Effect.exit(planned(host, list, misspelt))).toMatchObject({ _tag: "Failure" })
}))
