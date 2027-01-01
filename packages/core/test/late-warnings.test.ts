// What the host tells of names that may be misspelt (BEH-BR-120, 151, 212, 244, 250), without a host: the plugins are plain data, and are put in the state that is looked after.
import { expect } from "@effect/vitest"
import { Context, Effect, type Duration } from "effect"
import { ContributionRegistry, Interception, MandatoryInterception, type Manifest, Plugin } from "../src/index.js"
import type { Arrangement } from "../src/Arrangement.js"
import type { MandatoryInterceptions } from "../src/Interception.js"
import { makeLateWarnings, type LateWarnings } from "../src/LateWarnings.js"
import { policyWithin, UNBOUND } from "../src/Policy.js"
import { keyOf, realmOf } from "../src/Realm.js"
import { become, nameOf, runOf, type Registration, type Status } from "../src/Registration.js"
import { up } from "../src/Transitions.js"
import { A, B, C, D, containing, logged, pass, the } from "./support.js"
import { it } from "./watched.js"
import { wired } from "./wired.js"
import { origin, PUT, unlimited, unlocked } from "./world.js"

const made = ({ after = "10 seconds", arrange = [], mandatory = [] }: { readonly after?: Duration.Input | "never"; readonly arrange?: ReadonlyArray<Arrangement>; readonly mandatory?: MandatoryInterceptions } = {}) => Effect.gen(function* () {
  const { add, log, plugins, registry: there, revisions } = yield* wired(), registry = { ...there, mandatoryInterceptions: mandatory }
  const warnings: LateWarnings = makeLateWarnings({ after, arrange, registry, revisions, scope: yield* Effect.scope })
  /** Has it come to that state, and be looked after. */
  const enters = (r: Registration, status: Status) => revisions.report((w) => {
    become(unlocked, r, status)
    warnings.follows(w, r, status)
  })
  /** From now on `r` is installed by a manifest with these. */
  const lazily = (r: Registration, fields: Partial<Manifest.PluginManifest> = {}) => {
    plugins.redefine(unlocked, r, Plugin.lazy({ manifest: { manifestVersion: 1, id: r.def.id, version: "1.0.0", provides: [], requires: [], ...fields }, load: Effect.never }))
  }
  /** The host has begun to close, and its scope is still open. */
  const closes = () => { registry.life = { state: "closing", origin, limits: unlimited, wanted: new Set() } }
  return { add, closes, enters, lazily, log, plugins, warnings }
})
/** Its stop is taken back: the same run is active again. */
const undone = (r: Registration): Status => {
  const { status } = r
  if (status.state !== "stopping") throw new Error(`${r.def.id} does not stop`)
  return up(status.running, status.built)
}
const declares = { contributions: [{ registry: "menu", id: "x" }] }
const plain = (key: Context.Key<unknown, string>) => Interception.replace(key, (x) => x)

it.effect("BEH-BR-120: a plugin that waits is told of once, and not for a wait that it has left, though it waits again", () => Effect.gen(function* () {
  const { add, enters, log, plugins } = yield* made(), a = add("a", A), gone = add("gone", C)
  yield* enters(a, PUT.waiting())
  yield* enters(gone, PUT.waiting())
  yield* pass("6 seconds")
  yield* enters(a, PUT.waiting())
  plugins.delete(keyOf(nameOf(gone)))
  yield* pass("6 seconds")
  expect(log).toEqual([])
  yield* pass("4 seconds")
  expect(log).toEqual([expect.stringMatching(/^plugin-stalled a/)])
  yield* pass("1 hour")
  expect(log).toHaveLength(1)
}).pipe(Effect.scoped))

it.effect("BEH-BR-250: what an active plugin has not added is told of, unless it adds it in time or has left", () => Effect.gen(function* () {
  const { add, enters, lazily, log } = yield* made()
  const [late, never, left] = [add("late", A), add("never", B), add("left", C)]
  for (const r of [late, never, left]) {
    lazily(r, declares)
    yield* enters(r, r.status)
  }
  the(runOf(late)).contributions.add({ registry: "menu", id: "x", policed: false, refresh: Effect.void })
  become(unlocked, left, PUT.disabled())
  yield* pass("10 seconds")
  expect(log).toEqual([expect.stringMatching(/^contributions-missing never/)])
}).pipe(Effect.scoped))

it.effect("BEH-BR-250: a run is told of once, also when a stop of it is undone, and when the time passes while it stops", () => Effect.gen(function* () {
  const { add, enters, lazily, log } = yield* made(), a = add("a", A), short = add("short", B)
  for (const r of [a, short]) {
    lazily(r, declares)
    yield* enters(r, r.status)
  }
  yield* pass("9 seconds")
  yield* enters(short, PUT.draining(short))
  yield* pass("2 seconds")
  expect(log).toEqual([expect.stringMatching(/^contributions-missing a/)])
  yield* enters(a, PUT.draining(a))
  for (const r of [a, short]) yield* enters(r, undone(r))
  yield* pass("10 seconds")
  expect(log).toEqual([expect.stringMatching(/^contributions-missing a/), expect.stringMatching(/^contributions-missing short/)])
}).pipe(Effect.scoped))

it.effect("BEH-BR-250: a sleeping plugin is told of for the registries that nobody has made by then", () => Effect.gen(function* () {
  const { layer, lines } = logged()
  yield* Effect.gen(function* () {
    const { add, enters, lazily } = yield* made(), a = add("a", A), b = add("b", B)
    lazily(a, { contributions: [{ registry: "late/soon", id: "x" }, { registry: "late/lost", id: "x" }] })
    lazily(b, { contributions: [{ registry: "late/lost", id: "x" }] })
    yield* enters(a, PUT.dormant())
    yield* enters(b, PUT.dormant())
    yield* ContributionRegistry.make({ name: "late/soon" })
    become(unlocked, b, PUT.waiting())
    yield* pass("10 seconds")
    expect(lines).toEqual([containing("plugin a sleeps, and its manifest declares contributions to late/lost, which")])
  }).pipe(Effect.scoped, Effect.provide(layer))
}))

it.effect("BEH-BR-244: what the manifest of a lazy plugin does not say is told of at once, but not of one that broke before it was up", () => Effect.gen(function* () {
  const { layer, lines } = logged()
  yield* Effect.gen(function* () {
    const { add, enters, lazily } = yield* made({ after: "never" }), a = add("a", A), broken = add("broken", B)
    for (const r of [a, broken]) {
      // Another entry of the same registry is not this one.
      lazily(r, { contributions: [{ registry: "menu", id: "other" }] })
      the(runOf(r)).contributions.add({ registry: "menu", id: "x", policed: false, refresh: Effect.void })
    }
    the(runOf(broken)).signal = { message: "lost" }
    yield* enters(a, a.status)
    yield* enters(broken, broken.status)
    yield* pass("0 seconds")
    yield* enters(a, PUT.draining(a))
    yield* enters(a, undone(a))
    yield* pass("0 seconds")
    expect(lines).toEqual([containing("the manifest of plugin a lacks x of registry menu in contributions")])
  }).pipe(Effect.scoped, Effect.provide(layer))
}))

it.effect("BEH-BR-151: an interception of an installation counts as used when a child of the plugin uses the service", () => Effect.gen(function* () {
  const { layer, lines } = logged()
  yield* Effect.gen(function* () {
    const { add, enters, plugins } = yield* made(), a: Registration = { ...add("a", A), interceptions: { source: "install", list: [plain(C), plain(B)] } }
    plugins.set(keyOf(nameOf(a)), a)
    add("c", C)
    add("child", B, [C], { parent: a })
    yield* enters(a, a.status)
    yield* pass("10 seconds")
    expect(lines).toEqual([containing("plugin a was installed with an interception for test/B, which neither")])
  }).pipe(Effect.scoped, Effect.provide(layer))
}))

it.effect("BEH-BR-151: one that its parent passes on may be for another child, and does not count", () => Effect.gen(function* () {
  const { layer, lines } = logged()
  yield* Effect.gen(function* () {
    const { add, enters, plugins } = yield* made(), sealed = MandatoryInterception.replace(C, (x) => x), own = MandatoryInterception.replace(D, (x) => x)
    const parent: Registration = { ...add("parent", A), policy: policyWithin(UNBOUND, { mandatoryInterceptions: [sealed] }) }
    const child: Registration = { ...add("child", B, [], { parent }), policy: policyWithin(parent.policy, { mandatoryInterceptions: [own] }) }
    for (const r of [parent, child]) plugins.set(keyOf(nameOf(r)), r)
    yield* enters(child, child.status)
    yield* pass("10 seconds")
    expect(lines).toEqual([containing("plugin child was installed with an interception for test/D, which neither")])
  }).pipe(Effect.scoped, Effect.provide(layer))
}))

it.effect("BEH-BR-163, 265: what was given for the host is looked for in every realm, and what was given for a realm in that one", () => Effect.gen(function* () {
  const { layer, lines } = logged(), seal = (key: Context.Key<unknown, string>) => MandatoryInterception.replace(key, (x) => x)
  yield* Effect.gen(function* () {
    const acme = realmOf("acme", { isolate: [A], interceptions: [plain(A)], arrange: [ContributionRegistry.arrangement<string>("late/acme", () => { throw new Error("never asked") })] })
    const { add, warnings } = yield* made({ mandatory: [seal(A), seal(B)] }), retired = realmOf("retired", { isolate: [A], interceptions: [plain(A)] })
    add("a", A)
    add("c", C, [], { realm: acme })
    yield* warnings.opened()
    yield* warnings.opened(acme)
    yield* warnings.opened(retired)
    retired.state = "retiring"
    yield* pass("9 seconds")
    expect(lines).toEqual([])
    yield* pass("1 second")
    expect(lines.toSorted()).toEqual([
      containing("`arrange` names late/acme, a registry"),
      containing("a mandatory interception of the host is for test/B, which"),
      containing("an interception of realm acme is for test/A, which")
    ])
  }).pipe(Effect.scoped, Effect.provide(layer))
}))

it.effect("BEH-BR-120: with \"never\" nothing is told late", () => Effect.gen(function* () {
  const { layer, lines } = logged()
  yield* Effect.gen(function* () {
    const { add, enters, log, warnings } = yield* made({ after: "never", mandatory: [MandatoryInterception.replace(B, (x) => x)] }), a = add("a", A)
    yield* enters(a, PUT.waiting())
    yield* warnings.opened()
    yield* pass("1 hour")
    expect([...log, ...lines]).toEqual([])
  }).pipe(Effect.scoped, Effect.provide(layer))
}))

it.effect("BEH-BR-120: no timer outlives the scope of the host", () => Effect.gen(function* () {
  const { a, log } = yield* Effect.scoped(Effect.map(made(), (x) => ({ ...x, a: x.add("a", A) })).pipe(Effect.tap(({ a, enters }) => enters(a, PUT.waiting()))))
  yield* pass("1 hour")
  expect(log).toEqual([])
  expect(a.status.state).toBe("waiting")
}))

it.effect("BEH-BR-120, 212: once the host closes nothing is told, though its scope is still open", () => Effect.gen(function* () {
  const { layer, lines } = logged()
  yield* Effect.gen(function* () {
    const { add, closes, enters, log, warnings } = yield* made({ mandatory: [MandatoryInterception.replace(B, (x) => x)] }), a = add("a", A)
    yield* enters(a, PUT.waiting())
    yield* warnings.opened()
    closes()
    yield* pass("1 hour")
    expect([...log, ...lines]).toEqual([])
  }).pipe(Effect.scoped, Effect.provide(layer))
}))
