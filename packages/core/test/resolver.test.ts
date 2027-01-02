// The graph questions, asked of plain data: no host, no clock and no fibers.
import { expect, it } from "@effect/vitest"
import { Context, Effect, HashSet, Option } from "effect"
import type { Plugin } from "../src/index.js"
import { snapshotOf } from "../src/Observation.js"
import { keyOf, realmOf } from "../src/Realm.js"
import { become, define, pendingOf, runOf, type Lease, type Registration } from "../src/Registration.js"
import type { PluginId } from "../src/Snapshot.js"
import { available, checkInstall, dependentsOf, fateOf, goingWith, heldUpBy, isRequiredBy, lossOf, missing, relyingInTurn, relyingOn, returnsWith, type Registry } from "../src/Resolver.js"
import { callerHolding } from "../src/Reentrancy.js"
import { A, B, C, D, id, service, the } from "./support.js"
import { ask, drive, elsewhere, everywhere, flight, origin, stop, stopForGood, unlimited, unlocked, world } from "./world.js"

const asking = (wait: "removal" | "stop") => (registry: Registry, held: HashSet.HashSet<PluginId>) => callerHolding(registry, Array.from(held, (plugin) => ({ plugin, isOver: () => false }))).holdsUp(wait)
const closesAfter = asking("removal"), stopEndsAfter = asking("stop")
const names = (rs: Iterable<Registration>) => Array.from(rs, ({ def }) => def.id)
const diamond = () => {
  const { add, registry } = world()
  return { add, registry, a: add("a", A), b: add("b", B, [A]), c: add("c", C, [A]), d: add("d", D, [B, C]) }
}

it("dependents are those that captured a service, or were mounted, and a holder of the last keeps the first from stopping", () => {
  const { a, add, b, registry } = diamond(), child = add("a/x", D, [], { parent: a })
  expect(names(dependentsOf(registry, a).map(({ d }) => d))).toEqual(["b", "c", "a/x"])
  expect(closesAfter(registry, HashSet.make(id("d")))(a)).toBe(true)
  expect(closesAfter(registry, HashSet.make(id("a/x")))(a)).toBe(true)
  expect(closesAfter(registry, HashSet.make(id("a/x")))(b)).toBe(false)
  expect(closesAfter(registry, HashSet.make(id("a")))(child)).toBe(false)
})

it("a child stays, goes with its parent's drive, with its own removal, or with the host, in rising order of strength", () => {
  const { add, registry } = world(), parent = add("p", A), child = add("p/c", B, [], { parent }), ending = elsewhere(), removal = drive()
  expect(fateOf(registry, child)).toEqual({ kind: "stays" })
  for (const phase of ["draining", "parked"] as const) {
    stop(parent, ending, { phase })
    expect(fateOf(registry, child)).toEqual({ kind: "parent-stops" })
  }
  stopForGood(parent, ending)
  expect(fateOf(registry, child)).toEqual({ kind: "parent-ends", drive: ending })
  the(child.parent).bond = { state: "leaving", by: "unmount", drive: removal }
  expect(fateOf(registry, child)).toEqual({ kind: "removed", by: "unmount", drive: removal })
  registry.life = { state: "closing", origin, limits: unlimited, wanted: new Set() }
  expect(fateOf(registry, child)).toEqual({ kind: "host-closes", origin })
})

it("BEH-BR-027: a stop says what it is for and what follows, whoever drives it now", () => {
  const { a, b, registry } = diamond(), own = elsewhere()
  stop(a, own)
  for (const [request, next] of [[{ operation: "remove", onLeak: "keep" }, "gone"], [{ operation: "disable" }, "disabled"], [{ operation: "restart" }, "starting"]] as const) {
    ask(a, request, own)
    expect(snapshotOf(registry, a, 3)).toMatchObject({ reason: request.operation, next })
  }
  stop(b, own, { system: true })
  expect(snapshotOf(registry, b, 3)).toMatchObject({ reason: "dependency-loss", next: "waiting" })
  registry.life = { state: "closing", origin, limits: unlimited, wanted: new Set() }
  expect(snapshotOf(registry, a, 3)).toMatchObject({ reason: "shutdown", next: "gone" })
})

it("BEH-BR-074: with a plugin come back those that stopped only because it did, once all they use is back", () => {
  const { a, b, c, d, registry } = diamond(), own = elsewhere(), parked = stop(a, own, { phase: "parked" })
  for (const r of [b, c]) stop(r, own, { phase: "parked", system: true })
  const last = stop(d, own, { phase: "parked", system: true })
  expect(names(returnsWith(registry, a, parked).keys())).toEqual(["a", "b", "c", "d"])
  expect(lossOf(d, last.running)).toMatchObject({ kind: "may return", of: b })
  // One side of the diamond has begun to close: what uses that one cannot come back either.
  stop(c, own, { phase: "closing", system: true })
  expect(names(returnsWith(registry, a, parked).keys())).toEqual(["a", "b"])
  expect(lossOf(d, last.running)).toEqual({ kind: "gone", of: c })
})

it("BEH-BR-074: one with an operation of its own comes back only if that was to be undone too", () => {
  const { a, b, c, registry } = diamond(), parked = stop(a, elsewhere(), { phase: "parked" })
  stop(b, flight(b, { operation: "restart" }, { ...drive(), onDrainTimeout: "abort" }), { phase: "parked" })
  stop(c, flight(c, { operation: "restart" }, { ...drive(), onDrainTimeout: "park" }), { phase: "parked" })
  expect(names(returnsWith(registry, a, parked).keys())).toEqual(["a", "b"])
})

it("BEH-BR-074, 079: what goes with a plugin has drained once nobody uses it but those of them that close before it", () => {
  const { a, b, c, d, registry } = diamond(), own = elsewhere(), runs = new Map([a, b, c, d].map((r) => [r, the(runOf(r))]))
  const run = (r: typeof a) => the(runs.get(r))
  const lease = (on: typeof a, by?: typeof a): Lease => {
    const held: Lease = { on: new Map([[run(on), { of: { kind: "service", id: "s" } }]]), by: by ? Option.some({ registration: by, running: run(by) }) : Option.none(), interrupt: Effect.void }
    run(on).leases.add(held)
    return held
  }
  expect(names(goingWith(registry, a).keys())).toEqual(["d", "b", "c", "a"])
  // Whoever stops them, for whichever call.
  stop(a, own)
  stop(b, elsewhere())
  stop(c, own, { phase: "parked" })
  stop(d, own)
  expect(heldUpBy(registry, a)).toBeUndefined()
  // d closes before a, and what it holds goes with it; a and itself it would have to wait for.
  lease(a, d)
  expect(heldUpBy(registry, a)).toBeUndefined()
  const itself = lease(d, d), back = lease(b, a), outside = lease(a)
  expect(heldUpBy(registry, a)).toEqual({ by: "leases", r: d, running: run(d), leases: [itself] })
  run(d).leases.clear()
  expect(heldUpBy(registry, a)).toEqual({ by: "leases", r: b, running: run(b), leases: [back] })
  run(b).leases.clear()
  expect(heldUpBy(registry, a)).toEqual({ by: "leases", r: a, running: run(a), leases: [outside] })
  run(a).leases.clear()
  stopForGood(b, drive())
  expect(heldUpBy(registry, a)).toEqual({ by: "end", r: b, running: run(b) })
})

it("BEH-BR-088: until all that stops for a call has drained, each of them waits for all", () => {
  const { a, b, registry } = diamond(), own = flight(a, { operation: "remove", onLeak: "keep" }, drive())
  stop(a, own)
  stop(b, own)
  expect(stopEndsAfter(registry, HashSet.make(id("a")))(b)).toBe(true)
  stop(b, own, { phase: "ending" })
  expect(stopEndsAfter(registry, HashSet.make(id("a")))(b)).toBe(false)
})

it("a realm sees a service only while the provider that it means is active", () => {
  const { add, registry } = world(), tenant = realmOf("tenant", { isolate: [A] }), shared = add("a", A), own = add("a", A, [], { realm: tenant }), user = add("b", B, [A], { realm: tenant })
  expect([isRequiredBy(own, user), isRequiredBy(shared, user)]).toEqual([true, false])
  stop(own, elsewhere())
  expect(available(registry)(tenant)).toEqual(["test/B"])
  expect(available(registry)(everywhere)).toEqual(["test/A", "test/B"])
  expect(missing(registry, tenant, user.def)).toEqual(["test/A"])
  // It goes on with what it captured.
  expect(snapshotOf(registry, user, 3)).toMatchObject({ state: "active", providerIds: [{ id: "a", realm: "tenant" }] })
  become(unlocked, user, { state: "waiting" })
  user.discardedFailures = 3
  expect(snapshotOf(registry, user, 3)).toMatchObject({ state: "waiting", missingServiceIds: ["test/A"], flapping: { discardedFailures: 3 } })
})

it("BEH-BR-072, 079: the operation in flight is the one the plugin stops under, or that waits for its build, and goes with that", () => {
  const { a, b } = diamond(), own = flight(a, { operation: "restart" }, drive()), other = elsewhere(), { status: active } = a
  expect(pendingOf(a)).toBeUndefined()
  for (const phase of ["draining", "parked", "closing"] as const) {
    stop(a, own, { phase })
    expect(pendingOf(a)).toBe(own)
    // The dependent stops under it too, but nobody has asked anything of that.
    stop(b, own, { phase, system: true })
    expect(pendingOf(b)).toBeUndefined()
    // Another drive takes the stop over.
    stop(a, other, { phase })
    expect(pendingOf(a)).toBeUndefined()
  }
  // A build that was discarded for it closes under a drive of the host.
  stop(a, other, { phase: "closing", awaitedBy: own })
  expect(pendingOf(a)).toBe(own)
  become(unlocked, a, active)
  expect(pendingOf(a)).toBeUndefined()
})

it("one pass over all finds the same as a search for each: what comes up after a plugin, and what that has left without a service", () => {
  /** The rule as it reads, whatever it costs. */
  const searched = ({ plugins, ...rest }: Registry, r: Registration) => {
    const registry = { plugins, ...rest }, upAfter = (from: Registration) => {
      const found = new Set([from])
      for (const first of found) for (const x of plugins.values()) if (x.parent?.registration === first || isRequiredBy(first, x)) found.add(x)
      return found
    }
    const found = upAfter(r)
    for (const x of found) for (const y of plugins.values()) if (missing(registry, y.realm, y.def).some((key) => { const from = y.ranWith?.get(key); return from !== undefined && keyOf(from) === keyOf(id(x.def.id)) })) for (const z of upAfter(y)) found.add(z)
    return names(found)
  }
  let seed = 7, leftBehind = 0
  const below = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n }
  for (let round = 0; round < 150; round++) {
    const { add, registry } = world(), keys = Array.from({ length: 9 }, (_, i) => Context.Service<never, string>(`test/${i}`)), all: Array<Registration> = []
    for (const [i, key] of keys.entries()) {
      const requires = keys.slice(0, i).filter(() => below(4) === 0), parent = i > 0 && below(4) === 0 ? all[below(i)] : undefined
      const r = add(`p${i}`, key, requires, parent && { parent })
      r.ranWith = new Map(requires.map(({ key }) => [key, id(`p${key.slice(5)}`)]))
      all.push(r)
    }
    for (const r of all) {
      if (below(3) === 0) become(unlocked, r, { state: "waiting" })
      // A version that no longer provides it.
      if (below(4) === 0) define(unlocked, r, { ...r.def, provides: [] })
    }
    const inTurn = relyingInTurn(registry), given = new Set<string>()
    for (const r of all) {
      const expected = searched(registry, r)
      expect(names(relyingOn(registry, r))).toEqual(expected)
      // Of several in turn, each gives what those before it have not, in the same order.
      expect(names(inTurn(r))).toEqual(expected.filter((x) => !given.has(x)))
      for (const x of expected) given.add(x)
      if (r.def.provides.length === 0 && expected.length > 1) leftBehind++
    }
  }
  expect(leftBehind).toBeGreaterThan(50)
})

it("BEH-BR-020: the path of a cycle is the first that leads back, without the ways that do not", () => {
  const { add, plugins, registry } = world(), rest = Context.Service<never, string>("test/rest"), ofA = (requires: Plugin.Keys) => checkInstall(registry, { realm: everywhere }, service("a", A, requires), false)
  add("a", A)
  add("d", D)
  add("rest", rest)
  add("b", B, [D, A])
  add("c", C, [rest, B])
  plugins.delete(keyOf(id("a")))
  expect(ofA([D, C])).toMatchObject({ _tag: "DependencyCycle", path: [id("a"), id("c"), id("b")] })
  expect(ofA([D, rest])).toBeUndefined()
})
