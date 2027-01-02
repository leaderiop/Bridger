// What a list needs (behaviour 18; 32), asked of registrations as plain data: no host, and no operation.
import { expect, it } from "@effect/vitest"
import { Context, Effect } from "effect"
import { ConfigInvalid, OperationRejected, Plugin, type DesiredPlugin } from "../src/index.js"
import { planAhead, planOf, refusedStart, undoOf, type Checks, type Domain, type Plan, type PlanOptions, type Refused } from "../src/Plan.js"
import { defaultRealm, realmOf } from "../src/Realm.js"
import { become, define, incoming, OFF, type Registration, type Request } from "../src/Registration.js"
import type { Registry } from "../src/Resolver.js"
import { A, B, C, D, id, service, the } from "./support.js"
import { ask, elsewhere, PUT, stop, unlocked, world } from "./world.js"

const ours = { scope: "default" }
const listing = (plugin: Plugin.Installable, more: Omit<DesiredPlugin, "plugin"> = {}): DesiredPlugin => ({ plugin, ...more })
const plan = (registry: Registry, list: ReadonlyArray<DesiredPlugin>, realm: Domain["realm"] = defaultRealm, options: Partial<PlanOptions> = {}) => planOf(registry, list, { realm, scope: "default" }, { onFailure: "fail", prune: true, retryFailed: false, ...options })
const said = ({ rejected, steps, unchanged }: Plan) => ({
  calls: steps.flatMap(({ actions, target }) => actions.map((x) => `${x.do} ${target.id}`)), ...(unchanged.length > 0 && { unchanged: unchanged.map((x) => x.id) }), ...(rejected.length > 0 && { rejected: rejected.map((x) => `${x.id} ${x.reason._tag}`) })
})
const planned = (registry: Registry, list: ReadonlyArray<DesiredPlugin>, realm = defaultRealm) => said(plan(registry, list, realm))
/** Provides both. */
const both = (name: string, ...provides: Plugin.Keys) => ({ ...service(name, D, []), provides })
const wrong = new ConfigInvalid({ ...id("x"), reason: "bad" })
/** Who finds the configuration of these wrong, and is asked for the plan until it stands. */
const ahead = (registry: Registry, list: ReadonlyArray<DesiredPlugin>, bad: ReadonlyArray<string>, refusal: Checks["refusal"] = () => undefined) => Effect.map(Effect.suspend(() => {
  const asked: Array<string> = [], looks: Array<number> = []
  const look = (refused: Refused) => Effect.sync(() => { looks.push(refused.size); return plan(registry, list, defaultRealm, { refused }) })
  return Effect.map(planAhead(look, defaultRealm, { refusal, fits: ({ id }) => Effect.suspend(() => { asked.push(id); return bad.includes(id) ? Effect.fail(wrong) : Effect.void }) }), (found) => ({ asked, found, looks }))
}), ({ asked, found, looks }) => ({ asked, looks, ...said(found) }))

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
    [{ operation: "remove", onLeak: "keep" }, { calls: [], rejected: ["a Conflict"] }]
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

it("BEH-BR-154: what comes before a service of a child goes before its parent", () => {
  const { add, registry } = world(), group = add("a", D, [], ours)
  add("a/m", A, [], { parent: group })
  add("b", B, [A], ours)
  expect(planned(registry, [])).toEqual({ calls: ["remove b", "remove a"] })
  const { steps, usersOf } = plan(registry, [])
  expect(steps.map((step) => usersOf(step).map((x) => x.target.id))).toEqual([[], ["b"]])
})

it("BEH-BR-156: a parent stays with the child that is needed, with what that needs, and when a refused entry was to bring what the child does", () => {
  const { add, registry } = world(), group = add("a", D, [], ours)
  add("c", C, [], ours)
  add("a/m", A, [C], { parent: group })
  add("b", B, [A], ours)
  const refused = (name: string): Partial<PlanOptions> => ({ refused: new Map([[name, wrong]]) })
  expect(said(plan(registry, [listing(service("next", B, []))], defaultRealm, refused("next")))).toEqual({ calls: [], rejected: ["next ConfigInvalid", "b RemovalHeldBack", "a RemovalHeldBack", "c RemovalHeldBack"] })
  expect(said(plan(registry, [listing(service("next", A, []))], defaultRealm, refused("next")))).toEqual({ calls: ["remove b"], rejected: ["next ConfigInvalid", "a RemovalHeldBack", "c RemovalHeldBack"] })
})

it("BEH-BR-156: a group stands for the members that it is to mount, each in its realm, but for one that is turned off", () => {
  const { add, realms, registry } = world(), tenant = realmOf("t", { isolate: [A] })
  realms.set("t", tenant)
  add("old", A, [], ours)
  const kept = (member: Pick<Plugin.Member, "disabled" | "realm">) => said(plan(registry, [listing(Plugin.group({ id: "next" }, [{ plugin: Plugin.group({ id: "inner" }, [{ plugin: service("m", A, []) }]), ...member }]))], defaultRealm, { refused: new Map([["next", wrong]]) })).calls
  expect([kept({}), kept({ disabled: true }), kept({ realm: "t" }), kept({ realm: "nowhere" })]).toEqual([[], ["remove old"], ["remove old"], ["remove old"]])
})

it("BEH-BR-156: an entry that was refused only for one that does not come itself is there in its place", () => {
  const { add, registry } = world()
  add("a", A, [], ours)
  add("b", B, [A], ours)
  // b stays for want of u, and so a does, in the way of s; then nobody else brings what t does.
  const list = [listing(both("s", A, C)), listing(service("t", C, [])), listing(service("u", B, []), { mandatoryInterceptionIds: ["none"] })]
  expect(planned(registry, list)).toEqual({ calls: ["install t"], rejected: ["u InvalidDefinition", "s DuplicateProvider", "b RemovalHeldBack", "a RemovalHeldBack"] })
  // So also when t takes the place of another, which nothing keeps then.
  add("c", C, [], ours)
  expect(planned(registry, [listing(both("s", A, D)), listing(both("t", C, D)), ...list.slice(2)])).toEqual({ calls: ["remove c", "install t"], rejected: ["u InvalidDefinition", "s DuplicateProvider", "b RemovalHeldBack", "a RemovalHeldBack"] })
})

it("BEH-BR-154, 267: one that the refusal list keeps off has no service, also once it has another configuration", () => {
  const { add, registry } = world(), a = add("a", A, [], ours)
  become(unlocked, a, PUT.refused())
  for (const config of [undefined, 1]) expect(planned(registry, [listing(a.def, { config }), listing(service("b", A, []))]).calls).toEqual(config === undefined ? ["install b"] : ["reconfigure a", "install b"])
})

it.effect("BEH-BR-156: who is to take the place of another is asked about before that goes, once, and so is who may come then", () => Effect.gen(function* () {
  const { add, registry } = world()
  add("a", A, [], ours)
  add("b", B, [], ours)
  // t cannot come beside s, as both bring C: whether it fits matters only once s is refused.
  const list = [listing(both("s", A, C), { config: 1 }), listing(both("t", B, C), { config: 1 }), listing(service("d", D, []), { config: 1 })]
  expect(yield* ahead(registry, list, [])).toEqual({ asked: ["s"], looks: [0], calls: ["remove a", "install s", "install d"], rejected: ["t DuplicateProvider", "b RemovalHeldBack"] })
  expect(yield* ahead(registry, list, ["s"])).toEqual({ asked: ["s", "t"], looks: [0, 1], calls: ["remove b", "install t", "install d"], rejected: ["s ConfigInvalid", "a RemovalHeldBack"] })
  expect(yield* ahead(registry, list, ["s", "t", "d"])).toEqual({ asked: ["s", "t"], looks: [0, 1, 2], calls: ["install d"], rejected: ["s ConfigInvalid", "t ConfigInvalid", "a RemovalHeldBack", "b RemovalHeldBack"] })
  expect(yield* ahead(registry, [listing(service("s", A, []), { config: 1 }), listing(service("t", B, []), { config: 1 })], ["s"])).toEqual({ asked: ["s", "t"], looks: [0, 1], calls: ["remove b", "install t"], rejected: ["s ConfigInvalid", "a RemovalHeldBack"] })
  // The refusal list goes first: what it refuses nobody else is asked about.
  expect(yield* ahead(registry, [listing(service("s", A, []), { config: 1 })], ["s"], () => "revoked")).toEqual({ asked: [], looks: [0, 1], calls: ["remove b"], rejected: ["s OperationRejected", "a RemovalHeldBack"] })
}))

it("BEH-BR-317: what the refusal list has against a step is known before it is taken, but for a `reconfigure`", () => {
  const { add, registry } = world(), a = add("a", A, [], ours), b = add("b", B, [], ours), c = add("c", C, [], ours)
  become(unlocked, b, OFF)
  const { steps } = plan(registry, [listing(a.def, { config: 1 }), listing(b.def), listing(service("c", C, []), { disabled: true }), listing(service("d", D, []))]), no = { refusal: () => "revoked" }
  expect(steps.map((step) => refusedStart(step, defaultRealm, no))).toEqual([undefined, undefined, ...(["enable", "install"] as const).map((operation, i) => new OperationRejected({ operation, target: id(i === 0 ? "b" : "d"), refusal: { by: "refusal-list", reason: "revoked" } }))])
  expect(refusedStart(the(steps.at(-1)), defaultRealm, { refusal: () => undefined })).toBeUndefined()
  expect(c.status.state).toBe("active")
})

it("BEH-BR-318, 323: each step says what takes it back, the last of its changes first", () => {
  const { add, registry } = world(), a = add("a", A, [], ours), b = add("b", B, [], ours), c = add("c", C, [], ours), d = add("d", D, [], ours), policy = a.policy
  a.override = { raw: 1 }
  become(unlocked, b, OFF)
  const other = service("b", B, [])
  expect(plan(registry, [listing(other, { config: 2 }), listing(c.def, { config: 3, disabled: true }), listing(service("new", A, []))]).steps.map(({ target, undo }) => [target.id, undo])).toEqual([
    ["a", [{ do: "install", def: a.def, config: { override: { raw: 1 } }, disabled: false, policy }]],
    ["d", [{ do: "install", def: d.def, config: { override: undefined }, disabled: false, policy }]],
    ["c", [{ do: "reconfigure", config: { override: undefined } }, { do: "enable" }]],
    ["b", [{ do: "disable" }, { do: "replace", def: b.def, config: { override: undefined } }]],
    ["new", [{ do: "remove" }]]
  ])
  become(unlocked, a, PUT.broken())
  expect(plan(registry, [listing(a.def, { config: 1 })], defaultRealm, { prune: false, retryFailed: true }).steps).toMatchObject([{ actions: [{ do: "retry" }], undo: [] }])
})

it("BEH-BR-323: a change is taken back only while the plugin is as that left it", () => {
  const { add } = world(), a = add("a", A, [], ours), other = service("a", A, [])
  const config = { override: { raw: 1 } }, due = (action: Parameters<typeof undoOf>[0]) => the(undoOf(action, a)).isDue
  const replaced = due({ do: "replace", def: other, config }), reconfigured = due({ do: "reconfigure", config }), disabled = due({ do: "disable" }), removed = due({ do: "remove" }), enabled = due({ do: "enable" })
  const now = () => [replaced(a), reconfigured(a), disabled(a), removed(a), enabled(a)]
  expect(now()).toEqual([false, false, false, false, true])
  a.override = { raw: 1 }
  expect(now()).toEqual([false, true, false, false, false])
  define(unlocked, a, other)
  expect(now()).toEqual([true, false, false, false, false])
  expect(undoOf({ do: "retry" }, a)).toBeUndefined()
})

it("BEH-BR-154: names those that it replaces only because nothing tells that they are the same", () => {
  const { add, registry } = world()
  add("a", A, [], ours)
  add("b", B, [], ours)
  const next = { ...service("b", B, []), meta: { version: "2.0.0", digest: "two" } }
  expect(plan(registry, [listing(service("a", A, [])), listing(next)])).toMatchObject({ steps: [{ target: id("a") }, { target: id("b") }], unidentified: [id("a")] })
})

it("BEH-BR-317: a plan changes nothing, and is the same when asked again", () => {
  const { add, registry } = world(), a = add("a", A, [], ours), list = [listing(a.def, { config: 1 }), listing(service("b", B, [A]))], before = { ...a }
  const first = plan(registry, list), { expectedActive, rejected, steps, unchanged } = plan(registry, list)
  expect({ expectedActive, rejected, steps, unchanged }).toEqual({ expectedActive: first.expectedActive, rejected: first.rejected, steps: first.steps, unchanged: first.unchanged })
  expect([{ ...a }, [...registry.plugins.values()]]).toEqual([before, [a]])
})

it("BEH-BR-156: a list of plugins that each need the one before is in order, and what each needs is not looked up again for all that come after it", () => {
  /** How often the plan reads what the plugins require, for each pair of them. */
  const readsOf = (length: number) => {
    let reads = 0
    const keys = Array.from({ length }, (_, i) => Context.Service<never, string>(`test/${i}`))
    const defs = keys.map((key, i): Plugin.Any => { const def = service(`p${i}`, key, keys.slice(Math.max(0, i - 1), i)); return { ...def, get requires() { reads++; return def.requires } } })
    expect(planned(world().registry, defs.toReversed().map((def) => listing(def)))).toEqual({ calls: defs.map(({ id }) => `install ${id}`) })
    return reads / length ** 2
  }
  // With the third power it would be four times as much.
  expect(readsOf(80)).toBeLessThan(1.5 * readsOf(20))
})

/** It holds something that no later start brings back. */
const forGood = (r: Registration) => { if (r.status.state === "active") r.status.running.resources.add({ label: "mail", irreversible: true, state: "held" }); return r }

it("BEH-BR-328: what cannot be taken back stops after all else that does, and with \"undo\" after what comes", () => {
  const { add, registry } = world()
  forGood(add("first", C, [], ours))
  add("m", A, [], ours)
  add("z", B, [A], ours)
  const list = [listing(service("new", D, []))]
  expect(said(plan(registry, list)).calls).toEqual(["remove z", "remove m", "remove first", "install new"])
  expect(said(plan(registry, list, defaultRealm, { onFailure: "undo" })).calls).toEqual(["remove z", "remove m", "install new", "remove first"])
})

it("BEH-BR-328: one that could not stay beside what comes goes first after all, as without \"undo\"", () => {
  const { add, registry } = world(), parent = forGood(add("parent", B, [], ours))
  add("a", A, [], ours)
  add("child", C, [A, B], { parent })
  // While the child is there, it needs the new one and the new one needs it.
  const calls = said(plan(registry, [listing(service("new", A, [C]))], defaultRealm, { onFailure: "undo" }))
  expect(calls).toEqual({ calls: ["remove a", "remove parent", "install new"] })
})
