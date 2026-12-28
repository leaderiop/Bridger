// The graph questions, asked of plain data: no host, no clock and no fibers.
import { expect, it } from "@effect/vitest"
import { Context, Deferred, Effect, HashSet, identity, Scope } from "effect"
import type { Plugin } from "../src/index.js"
import { keeping } from "../src/Lifecycle.js"
import { snapshotOf } from "../src/Observation.js"
import { DEFAULT, keyOf, realmOf, type Realm } from "../src/Realm.js"
import type { Activation, Drive, Flight, Registration, Stopping } from "../src/Registration.js"
import { availableIn, dependentsOf, fateOf, isBereft, isRequiredBy, leavingProvider, missing, resolve, returnsWith, waitsFor, type Life, type Registry } from "../src/Resolver.js"
import { A, B, C, D, id, service } from "./support.js"

const origin = { correlationId: "x", recordId: undefined }, everywhere = realmOf(DEFAULT, { isolate: [] })
const drive = (): Drive => ({ expiry: Effect.never, force: false, over: Deferred.makeUnsafe(), origin, settled: false })
const flight = (target: Registration, operation: Flight["operation"], of: Drive): Flight => ({ ...of, target, operation, call: { origin, waits: identity }, outcome: Deferred.makeUnsafe() })

const world = () => {
  const plugins = new Map<string, Registration>(), registry: Registry & { life: Life } = { base: Context.empty(), realms: new Map([[DEFAULT, everywhere]]), plugins, life: { state: "open" } }
  let runs = 0
  /** Adds an active plugin that provides `key`, with what it requires captured from those that are there. */
  const add = <I>(name: string, key: Context.Key<I, string>, requires: Plugin.Keys = [], { parent, realm = everywhere }: { readonly parent?: Registration; readonly realm?: Realm } = {}) => {
    const running: Activation = {
      number: ++runs, providers: new Map(requires.map(({ key }) => [key, resolve(registry, realm, key)!])), captured: Context.empty(), ...keeping(Scope.makeUnsafe()), ended: Deferred.makeUnsafe(),
      leases: new Set(), listeners: new Set(), reactive: [], background: [], health: "unknown", failedChecks: 0
    }
    const r: Registration = {
      def: service(name, key, requires), realm, intercept: { source: "install", list: [] }, discardedFailures: 0,
      status: { state: "active", running, services: Context.make(key, name), leaving: Deferred.makeUnsafe() },
      ...(parent?.status.state === "active" && { parent: { registration: parent, running: parent.status.running, mounted: origin, bond: { state: "kept" } } })
    }
    plugins.set(keyOf({ id: name, realm: realm.id }), r)
    return r
  }
  return { registry, add }
}
/** Its stop has begun, whatever it did before. */
const stop = (r: Registration, of: Drive, more: Partial<Stopping> = {}): Stopping => {
  if (r.status.state !== "active" && r.status.state !== "stopping") throw new Error(`${r.def.id} does not run`)
  const { running, services } = r.status
  return r.status = { state: "stopping", running, services, phase: "draining", system: false, drive: of, childGone: false, seq: 1, ...more }
}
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
  child.parent!.bond = { state: "leaving", by: "unmount", drive: removal }
  expect(fateOf(registry, child)).toEqual({ kind: "removed", by: "unmount", drive: removal })
  registry.life = { state: "closing", origin }
  expect(fateOf(registry, child)).toEqual({ kind: "host-closes", origin })
})

it("BEH-BR-027: a stop says what it is for and what follows, whoever drives it now", () => {
  const { a, b, registry } = diamond(), own = drive()
  stop(a, own)
  for (const [operation, next] of [["remove", "gone"], ["disable", "disabled"], ["restart", "starting"]] as const) {
    a.pending = flight(a, operation, own)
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
  user.status = { state: "waiting" }
  user.discardedFailures = 3
  expect(snapshotOf(registry, user, 3)).toMatchObject({ state: "waiting", missingServiceIds: ["test/A"], flapping: { discardedFailures: 3 } })
})
