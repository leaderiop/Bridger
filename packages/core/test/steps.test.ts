// What a list of plugins comes to (behaviour 18), with registrations as plain data and operations that only say that they were asked for: no host.
import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber, identity } from "effect"
import { AuditUnavailable, HostClosed, InvalidDefinition, ReplaceRolledBack, UnknownPlugin, type DesiredPlugin, type Plugin } from "../src/index.js"
import type { OperationError } from "../src/Errors.js"
import { defaultRealm, realmOf } from "../src/Realm.js"
import { makeReconcile, type Hosting, type ReconcileOptions } from "../src/Reconcile.js"
import { become, incoming, OFF, type Request } from "../src/Registration.js"
import type { Registry } from "../src/Resolver.js"
import { A, B, C, D, errorOf, fork, id, service, settle } from "./support.js"
import { ask, elsewhere, origin, stop, unlimited, unlocked, world } from "./world.js"

const ours = { scope: "default" }
const listing = (plugin: Plugin.Installable, more: Omit<DesiredPlugin, "plugin"> = {}): DesiredPlugin => ({ plugin, ...more })
/** `becomes` is what follows from an operation, by its name; `mayGoOn` is asked before each and after the last. */
const making = (registry: Registry, becomes: (call: string) => Effect.Effect<unknown, OperationError> = () => Effect.void, mayGoOn: Effect.Effect<void, HostClosed | AuditUnavailable> = Effect.void, realm = defaultRealm) => {
  const calls: Array<string> = [], given: Array<unknown> = []
  const call = (name: string, what: unknown) => Effect.suspend(() => { calls.push(name); given.push(what); return becomes(name) })
  const hosting: Hosting = {
    registry, between: (read) => read(0),
    byList: (_, __, ___, change) => Effect.flatMap(Deferred.make<void>(), (over) => Effect.flatMap(Effect.ensuring(change({ origin, ended: Deferred.await(over), waits: identity, ask: () => Effect.die("asked by the list itself"), undoing: () => () => Effect.die("nothing to take back"), mayGoOn, reasonFor: () => Effect.void }), Deferred.succeed(over, undefined)), ({ exit }) => exit)),
    install: (_, { scope }, def, config, options) => call(`install ${def.id}`, { config, ...options, scope }),
    revive: () => Effect.die("nothing has failed"), settling: { rest: (_, tell) => Effect.map(tell, (told) => ({ waited: "settled", told })), restOfFree: () => Effect.void, stuckOn: () => Effect.never }, refusal: () => undefined, fits: () => Effect.void, tell: () => Effect.void,
    operate: (_, request, find, target, options) => Effect.suspend(() => find() ? call(`${request.operation} ${target.id}`, { request, options }) : Effect.fail(new UnknownPlugin(target)))
  }
  const reconcile = makeReconcile(hosting)
  return { calls, given, reconcile: (list: ReadonlyArray<DesiredPlugin>, options: ReconcileOptions<"report"> = {}) => reconcile("default", list, { onFailure: "report", ...options })(realm) }
}
/** What it asks for, and the ids that it leaves alone or refuses. */
const planned = (registry: Registry, list: ReadonlyArray<DesiredPlugin>, realm = defaultRealm) => {
  const { calls, reconcile } = making(registry, undefined, undefined, realm), { rejected, unchanged } = Effect.runSync(reconcile(list))
  return { calls, ...(unchanged.length > 0 && { unchanged: unchanged.map((x) => x.id) }), ...(rejected.length > 0 && { rejected: rejected.map((x) => `${x.id} ${x.reason._tag}`) }) }
}

it("BEH-BR-154: what an operation in flight will still make of a plugin counts, also while a stop of the host's own delays it", () => {
  const { add, registry } = world(), a = add("a", A, [], ours), of = elsewhere(), listed = { override: { raw: 1 } }, other = { override: { raw: 2 } }
  a.override = listed.override
  const cases: ReadonlyArray<readonly [Request, ReturnType<typeof planned>]> = [
    [{ operation: "replace", def: a.def, config: listed }, { calls: ["replace a"] }],
    [{ operation: "reconfigure", config: listed }, { calls: [], unchanged: ["a"] }],
    [{ operation: "reconfigure", config: other }, { calls: ["reconfigure a"] }],
    [{ operation: "restart" }, { calls: [], unchanged: ["a"] }],
    [{ operation: "restart", config: other }, { calls: ["reconfigure a"] }],
    [{ operation: "disable" }, { calls: ["enable a"] }],
    [{ operation: "remove" }, { calls: [], rejected: ["a Conflict"] }]
  ]
  for (const system of [false, true]) for (const [request, expected] of cases) {
    stop(a, of, { system })
    ask(a, request, of)
    // What it brings is reserved only by a stop of its own (BEH-BR-074).
    expect(incoming(a) !== undefined).toBe(request.operation === "replace" && !system)
    expect(planned(registry, [listing(a.def, { config: 1 })]), `${request.operation}, system: ${system}`).toEqual(expected)
  }
})

it("BEH-BR-154, 156: off first and on last; what stops goes before what comes, dependents first and then providers first", () => {
  const { add, registry } = world(), a = add("a", A, [], ours), b = add("b", B, [A], ours), c = add("c", C, [B], ours), d = add("d", D, [], ours)
  become(unlocked, d, OFF)
  expect(planned(registry, [])).toEqual({ calls: ["remove c", "remove b", "remove a", "remove d"] })
  expect(planned(registry, [listing(a.def, { config: 1, disabled: true }), listing(b.def, { disabled: true }), listing(c.def), listing(d.def, { config: 1 })]))
    .toEqual({ calls: ["disable b", "disable a", "reconfigure a", "reconfigure d", "enable d"], unchanged: ["c"] })
  expect(planned(world().registry, [listing(c.def), listing(b.def), listing(a.def)])).toEqual({ calls: ["install a", "install b", "install c"] })
})

it("BEH-BR-153, 156: a list is about its own realm, but what stops goes before its provider also through a plugin of another", () => {
  const { add, registry } = world(), tenant = realmOf("t", { isolate: [D], provideNonIsolated: "allow" })
  add("a", A, [], ours)
  add("b", B, [A], { ...ours, realm: tenant })
  add("c", C, [B], ours)
  add("a", D, [], { ...ours, realm: tenant })
  expect(planned(registry, [])).toEqual({ calls: ["remove c", "remove a"] })
  expect(planned(registry, [listing(service("b", B, [A])), listing(service("d", D, [A]))], tenant)).toEqual({ calls: ["remove a", "replace b", "install d"] })
})

it("BEH-BR-153, 155: an entry that cannot be is refused, and what others have installed is left alone", () => {
  const { add, registry } = world(), theirs = add("theirs", A, [], { scope: "other" }), nobodys = add("nobodys", B)
  const twice = service("twice", C, []), second = service("second", A, [])
  expect(planned(registry, [listing(theirs.def), listing(nobodys.def), listing(twice), listing(twice), listing(second)])).toEqual({
    calls: [], rejected: ["theirs NotOwned", "nobodys NotOwned", "twice InvalidDefinition", "twice InvalidDefinition", "second DuplicateProvider"]
  })
})

it.effect("BEH-BR-155: whose a plugin is, is asked again at each action", () => Effect.gen(function* () {
  const { add, registry } = world()
  add("a", A, [], ours)
  add("b", B, [], ours)
  // Somebody else has put another one in its place meanwhile.
  const { calls, reconcile } = making(registry, () => Effect.sync(() => { add("b", B) }))
  const { rejected, removed } = yield* reconcile([])
  expect([calls, removed, rejected]).toEqual([["remove a"], [id("a")], [{ ...id("b"), reason: new UnknownPlugin(id("b")) }]])
}))

it.effect("BEH-BR-157: what goes wrong with one plugin ends the changes to that one, with the cause of a failed replace", () => Effect.gen(function* () {
  const { add, registry } = world(), a = add("a", A, [], ours), b = add("b", B, [], ours), cause = new InvalidDefinition({ id: "a", reason: "r" })
  become(unlocked, a, OFF)
  const { calls, reconcile } = making(registry, (call): Effect.Effect<void, OperationError> => call === "replace a" ? Effect.fail(cause) : Effect.void)
  const report = yield* reconcile([listing(service("a", A, [])), listing(b.def, { config: 1 })])
  expect(calls).toEqual(["replace a", "reconfigure b"])
  expect(report).toMatchObject({ replaced: [], enabled: [], reconfigured: [id("b")], rejected: [{ ...id("a"), reason: cause }] })
}))

it.effect("BEH-BR-157: what concerns the whole list ends it, and a fault of the host is no answer about a plugin", () => Effect.gen(function* () {
  const { add, registry } = world(), unavailable = new AuditUnavailable({ operation: "remove", message: "m" })
  add("a", A, [], ours)
  add("b", B, [], ours)
  for (const error of [new HostClosed(), unavailable]) {
    const { calls, reconcile } = making(registry, () => Effect.fail(error))
    expect(yield* errorOf(reconcile([]))).toEqual(error)
    expect(calls).toEqual(["remove a"])
  }
  for (const fault of [Effect.die("fault"), Effect.fail(new ReplaceRolledBack({ ...id("a"), failure: { phase: "build", code: "BuildFailed", message: "m" }, rollback: { state: "restored" } }))])
    expect(Exit.hasDies(yield* Effect.exit(making(registry, () => fault).reconcile([])))).toBe(true)
  // Asked once more after the last: a record may be missing of that one.
  let asked = 0
  const last = making(registry, undefined, Effect.suspend(() => ++asked > 2 ? Effect.fail(unavailable) : Effect.void))
  expect(yield* errorOf(last.reconcile([]))).toEqual(unavailable)
  expect(last.calls).toEqual(["remove a", "remove b"])
  expect(yield* errorOf(making({ ...registry, life: { state: "closing", origin, limits: unlimited, wanted: new Set() } }).reconcile([]))).toEqual(new HostClosed())
}))

it.effect("BEH-BR-153, 155: the list is read at the call, and each step that stops a plugin gets its limits", () => Effect.gen(function* () {
  const { add, registry } = world(), b = add("b", B, [], ours), config = { port: 1 }, { given, reconcile } = making(registry)
  add("a", A, [], ours)
  const running = reconcile([listing(b.def, { config }), listing(service("c", C, []), { config })], { drain: "1 second", onDrainTimeout: "revoke" })
  config.port = 2
  yield* running
  expect(given).toEqual([
    { request: { operation: "remove" }, options: { drain: "1 second", onDrainTimeout: "revoke" } },
    { request: { operation: "reconfigure", config: { override: { raw: { port: 1 } } } }, options: { drain: "1 second", onDrainTimeout: "revoke" } },
    { config: { override: { raw: { port: 1 } } }, disabled: false, mandatoryInterceptions: [], allowChildren: true, scope: "default" }
  ])
}))

it.effect("BEH-BR-156: one list after another, each planned when its turn comes", () => Effect.gen(function* () {
  const { add, registry } = world(), until = yield* Deferred.make<void>(), a = add("a", A, [], ours)
  const { calls, reconcile } = making(registry, () => Deferred.await(until))
  const first = yield* fork(reconcile([listing(a.def, { config: 1 })])), second = yield* fork(reconcile([listing(a.def, { config: 1 })]))
  yield* settle
  expect(calls).toEqual(["reconfigure a"])
  a.override = { raw: 1 }
  yield* Deferred.succeed(until, undefined)
  yield* Fiber.join(first)
  expect((yield* yield* Fiber.join(second)).unchanged).toEqual([id("a")])
}))
