// The graph questions, asked of plain data: no host, no clock and no fibers.
import { expect, it } from "@effect/vitest"
import { HashSet } from "effect"
import { snapshotOf } from "../src/Observation.js"
import { realmOf } from "../src/Realm.js"
import { become, pendingOf, type Registration } from "../src/Registration.js"
import { availableIn, dependentsOf, fateOf, isBereft, isRequiredBy, leavingProvider, missing, returnsWith, waitsFor } from "../src/Resolver.js"
import { A, B, C, D, id, the } from "./support.js"
import { ask, drive, everywhere, flight, origin, stop, unlocked, world } from "./world.js"

const names = (rs: Iterable<Registration>) => Array.from(rs, ({ def }) => def.id)
const diamond = () => {
  const { add, registry } = world()
  return { add, registry, a: add("a", A), b: add("b", B, [A]), c: add("c", C, [A]), d: add("d", D, [B, C]) }
}

it("dependents are those that captured a service, or were mounted, and a holder of the last keeps the first from stopping", () => {
  const { a, add, b, registry } = diamond(), child = add("a/x", D, [], { parent: a })
  expect(names(dependentsOf(registry, a).map(({ d }) => d))).toEqual(["b", "c", "a/x"])
  expect(waitsFor(registry, HashSet.make(id("d")))(a)).toBe(true)
  expect(waitsFor(registry, HashSet.make(id("a/x")))(a)).toBe(true)
  expect(waitsFor(registry, HashSet.make(id("a/x")))(b)).toBe(false)
  expect(waitsFor(registry, HashSet.make(id("a")))(child)).toBe(false)
})

it("a child stays, goes with its parent's drive, with its own removal, or with the host, in rising order of strength", () => {
  const { add, registry } = world(), parent = add("p", A), child = add("p/c", B, [], { parent }), ending = drive(), removal = drive()
  expect(fateOf(registry, child)).toEqual({ kind: "stays" })
  stop(parent, ending)
  expect(fateOf(registry, child)).toEqual({ kind: "parent-ends", drive: ending })
  the(child.parent).bond = { state: "leaving", by: "unmount", drive: removal }
  expect(fateOf(registry, child)).toEqual({ kind: "removed", by: "unmount", drive: removal })
  registry.life = { state: "closing", origin }
  expect(fateOf(registry, child)).toEqual({ kind: "host-closes", origin })
})

it("BEH-BR-027: a stop says what it is for and what follows, whoever drives it now", () => {
  const { a, b, registry } = diamond(), own = drive()
  stop(a, own)
  for (const [operation, next] of [["remove", "gone"], ["disable", "disabled"], ["restart", "starting"]] as const) {
    ask(a, { operation }, own)
    expect(snapshotOf(registry, a, 3)).toMatchObject({ reason: operation, next })
  }
  stop(b, own, { system: true })
  expect(snapshotOf(registry, b, 3)).toMatchObject({ reason: "dependency-loss", next: "waiting" })
  registry.life = { state: "closing", origin }
  expect(snapshotOf(registry, a, 3)).toMatchObject({ reason: "shutdown", next: "gone" })
})

it("BEH-BR-074: with a plugin come back those that stopped only because it did, once all they use is back", () => {
  const { a, b, c, d, registry } = diamond(), own = drive(), parked = stop(a, own, { phase: "parked" })
  for (const r of [b, c]) stop(r, own, { phase: "parked", system: true })
  const last = stop(d, own, { phase: "parked", system: true })
  expect(names(returnsWith(registry, a, parked).keys())).toEqual(["a", "b", "c", "d"])
  expect(leavingProvider(d, last.running)).toBe(b)
  // One side of the diamond has begun to close: what uses that one cannot come back either.
  stop(c, own, { phase: "closing", system: true })
  expect(names(returnsWith(registry, a, parked).keys())).toEqual(["a", "b"])
})

it("BEH-BR-074: one with an operation of its own comes back only if that was to be undone too, and could be", () => {
  const { a, b, c, registry } = diamond(), parked = stop(a, drive(), { phase: "parked" })
  stop(b, flight(b, { operation: "restart" }, { ...drive(), onDrainTimeout: "abort" }), { phase: "parked" })
  stop(c, flight(c, { operation: "restart" }, { ...drive(), onDrainTimeout: "park" }), { phase: "parked" })
  expect(names(returnsWith(registry, a, parked).keys())).toEqual(["a", "b"])
  // It has lost a child: it stays, and does not keep `a` from coming back.
  stop(b, flight(b, { operation: "restart" }, { ...drive(), onDrainTimeout: "abort" }), { phase: "parked", childGone: true })
  expect(names(returnsWith(registry, a, parked).keys())).toEqual(["a"])
})

it("BEH-BR-074: a stop that has removed a child, or whose child closes, cannot be taken back", () => {
  const { add, registry } = world(), parent = add("p", A), child = add("p/c", B, [], { parent }), own = drive(), parked = stop(parent, own, { phase: "parked" })
  stop(child, own, { phase: "parked", system: true })
  expect(isBereft(registry, parent, parked)).toBe(false)
  expect(isBereft(registry, parent, { ...parked, childGone: true })).toBe(true)
  stop(child, own, { phase: "closing", system: true })
  expect(isBereft(registry, parent, parked)).toBe(true)
})

it("a realm sees a service only while the provider that it means is active", () => {
  const { add, registry } = world(), tenant = realmOf("tenant", { isolate: [A] }), shared = add("a", A), own = add("a", A, [], { realm: tenant }), user = add("b", B, [A], { realm: tenant })
  expect([isRequiredBy(own, user), isRequiredBy(shared, user)]).toEqual([true, false])
  stop(own, drive())
  expect(availableIn(registry, tenant)).toEqual(["test/B"])
  expect(availableIn(registry, everywhere)).toEqual(["test/A", "test/B"])
  expect(missing(registry, tenant, user.def)).toEqual(["test/A"])
  // It goes on with what it captured.
  expect(snapshotOf(registry, user, 3)).toMatchObject({ state: "active", providerIds: [{ id: "a", realm: "tenant" }] })
  become(unlocked, user, { state: "waiting" })
  user.discardedFailures = 3
  expect(snapshotOf(registry, user, 3)).toMatchObject({ state: "waiting", missingServiceIds: ["test/A"], flapping: { discardedFailures: 3 } })
})

it("BEH-BR-072, 079: the operation in flight is the one the plugin stops under, or that waits for its build, and goes with that", () => {
  const { a, b } = diamond(), own = flight(a, { operation: "restart" }, drive()), other = drive(), { status: active } = a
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
