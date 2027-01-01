// What a call wants of the plugins that it names, whom it waits for and who falls short (BEH-BR-040, 049, 068, 157, 322): the judges side by side.
import { describe, expect } from "@effect/vitest"
import { Deferred, Effect, Fiber, Layer } from "effect"
import { HeldPlugins, Manifest, Plugin } from "../src/index.js"
import { isUnsettled } from "../src/Observation.js"
import { keyOf } from "../src/Realm.js"
import type { Named } from "../src/Reference.js"
import { become, define, type Registration } from "../src/Registration.js"
import { find, type Registry } from "../src/Resolver.js"
import { makeSettling } from "../src/Settling.js"
import { awaitedOf, makeWanting, shortOf, type Wanted } from "../src/Wanted.js"
import { A, B, C, D, errorOf, fork, id, installed, rising, service, settle, states } from "./support.js"
import { it } from "./watched.js"
import { wired } from "./wired.js"
import { PUT, unlocked, world, type Standing } from "./world.js"

const named = (registry: Registry, ...names: ReadonlyArray<string>) => names.map((name): Named => ({ id: id(name), find: () => find(registry, id(name)) }))
/** By the call that asks for it. */
const WANTS = {
  install: { enough: "in place or waits", dependents: "awaited" },
  restart: { enough: "in place", dependents: "awaited" },
  undo: { enough: "in place", dependents: "left alone" },
  fail: { enough: "runs", dependents: "awaited" },
  dependents: { enough: "runs", dependents: "judged" }
} as const satisfies Record<string, Omit<Wanted, "named">>
/** What can be of a plugin. `coming` waits for one that builds. */
const STATES = {
  active: "active", dormant: "dormant", disabled: "disabled", refused: "refused", coming: "waiting", waiting: "waiting",
  starting: "building", stopping: "draining", parked: "parked", failed: "broken", uninstalled: undefined
} as const satisfies Record<string, Standing | undefined>
type State = keyof typeof STATES
/** "ok" or "no"; with "+" the call waits for it first, as it moves. */
const answers = (place: "itself" | "member" | "dependent", state: State) => {
  const { add, plugins, registry } = world(), provider = add("provider", D), one = add("one", A, place === "itself" ? [D] : [])
  if (place === "member") define(unlocked, one, { ...Plugin.group({ id: "one" }, []), provides: one.def.provides })
  const r = place === "itself" ? one : place === "member" ? add("other", B, [D], { parent: one }) : add("other", C, [A, D]), to = STATES[state]
  if (state === "coming" || state === "waiting") become(unlocked, provider, PUT[state === "coming" ? "building" : "broken"](provider))
  if (to === undefined) plugins.delete(keyOf(id(r.def.id)))
  else become(unlocked, r, PUT[to](r))
  return Object.values(WANTS).map((want) => {
    const wanted = { ...want, named: named(registry, "one") }, short = shortOf(registry, wanted)
    expect(short.every((x) => x.id === r.def.id)).toBe(true)
    return `${short.length > 0 ? "no" : "ok"}${awaitedOf(registry, wanted).some(isUnsettled(registry)) ? "+" : ""}`
  }).join(" ")
}
const table = (place: Parameters<typeof answers>[0], states: ReadonlyArray<State>) => Object.fromEntries(states.map((state) => [state, answers(place, state)]))

describe("each state for each call: install, restart, undo, fail, requireActive with dependents", () => {
  const all: ReadonlyArray<State> = ["active", "dormant", "disabled", "refused", "coming", "waiting", "starting", "stopping", "parked", "failed", "uninstalled"]
  it("BEH-BR-040, 068, 157, 322: of the plugin that it names", () => {
    expect(table("itself", all)).toEqual({
      active: "ok ok ok ok ok",
      // Who wants it to run says so (040); a list asks this of none that is lazy (157).
      dormant: "ok ok ok no no",
      disabled: "ok ok ok no no",
      refused: "no no no no no",
      coming: "ok+ no+ no+ no+ no+",
      // What it needs may come after an install (068).
      waiting: "ok no no no no",
      starting: "no+ no+ no+ no+ no+",
      stopping: "no+ no+ no+ no+ no+",
      parked: "no no no no no",
      failed: "no no no no no",
      // BEH-BR-322 says nothing of it: the caller passes over it.
      uninstalled: "no no no no no"
    })
  })
  // No member is lazy: `mount` takes none.
  it("BEH-BR-040, 068, 322: of a member of the group that it names", () => {
    expect(table("member", all.filter((x) => x !== "dormant"))).toEqual({
      active: "ok ok ok ok ok",
      disabled: "ok ok ok ok ok",
      refused: "no no no no no",
      coming: "ok+ no+ no+ no+ no+",
      waiting: "ok no no no no",
      starting: "no+ no+ no+ no+ no+",
      stopping: "no+ no+ no+ no+ no+",
      parked: "no no no no no",
      failed: "no no no no no",
      uninstalled: "ok ok ok ok ok"
    })
  })
  it("BEH-BR-040, 157: of what needs it, for which only `requireActive` with `dependents` can fail; what a change broke counts besides", () => {
    expect(table("dependent", all)).toEqual({
      active: "ok ok ok ok ok",
      dormant: "ok ok ok ok ok",
      disabled: "ok ok ok ok ok",
      refused: "ok ok ok ok no",
      coming: "ok+ ok+ ok ok+ no+",
      waiting: "ok ok ok ok no",
      starting: "ok+ ok+ ok ok+ no+",
      stopping: "ok+ ok+ ok ok+ no+",
      parked: "ok ok ok ok no",
      failed: "ok ok ok ok no",
      uninstalled: "ok ok ok ok ok"
    })
  })
  it("a plugin to which two of them lead is told once; of a group that does not run itself only an undo names the members", () => {
    const { add, registry } = world(), group = add("g", A), m = add("g/m", B, [], { parent: group })
    define(unlocked, group, Plugin.group({ id: "g" }, []))
    become(unlocked, m, PUT.broken())
    const short = (want: Omit<Wanted, "named">) => shortOf(registry, { ...want, named: named(registry, "g", "g/m") }).map((x) => x.id)
    expect([short(WANTS.fail), short(WANTS.undo)]).toEqual([["g/m"], ["g/m"]])
    become(unlocked, group, PUT.parked(group))
    expect([short(WANTS.fail), short(WANTS.undo)]).toEqual([["g", "g/m"], ["g", "g/m"]])
    expect([WANTS.fail, WANTS.undo].map((want) => shortOf(registry, { ...want, named: named(registry, "g") }).map((x) => x.id))).toEqual([["g"], ["g", "g/m"]])
  })
})

describe("the wait of a call that changes nothing", () => {
  const made = Effect.gen(function* () {
    const { add, registry, revisions } = yield* wired(), a = add("a", A), b = add("b", B, [A])
    const put = (r: Registration, to: Standing) => Effect.andThen(revisions.commit(() => Effect.sync(() => { become(unlocked, r, PUT[to](r)) })), settle)
    return { a, b, met: makeWanting({ registry, settling: makeSettling({ registry, revisions, lending: (wait) => wait }) }).met, put, registry }
  })
  const holding = Effect.provideService(HeldPlugins, [{ plugin: id("b"), isOver: () => false }])
  it.effect("BEH-BR-040: ends at one that waits for the caller only when that is judged, and else does not wait for it", () => Effect.gen(function* () {
    const { a, b, met, put, registry } = yield* made
    yield* put(b, "draining")
    expect(yield* met({ ...WANTS.fail, named: named(registry, "a") }).pipe(holding)).toEqual({ waited: "settled", told: [] })
    expect(yield* met({ ...WANTS.dependents, named: named(registry, "a") }).pipe(holding)).toMatchObject({ waited: "deadlock", stuck: id("b") })
    yield* put(a, "building")
    const waiting = yield* Effect.forkScoped(met({ ...WANTS.fail, named: named(registry, "a") }).pipe(holding))
    yield* settle
    expect(waiting.pollUnsafe()).toBeUndefined()
    yield* put(a, "broken")
    expect(yield* Fiber.join(waiting)).toMatchObject({ waited: "settled", told: [{ id: "a", state: "failed" }] })
  }).pipe(Effect.scoped))
})

describe("BEH-BR-157, 322: where \"fail\" and \"undo\" part over the same list", () => {
  const end = <E extends { readonly _tag: string }>(call: Effect.Effect<unknown, E>) => Effect.match(call, { onFailure: ({ _tag }) => _tag, onSuccess: () => "applied" })
  it.effect("a lazy plugin that had failed before: \"fail\" asks of it only that it is there, \"undo\" asks more, also of a list that may be skipped", () => Effect.gen(function* () {
    const code: Plugin.Any = { ...service("z", B, []), meta: { version: "1.0.0" }, build: Layer.effect(B, Effect.fail("boom")) }, list = [{ plugin: Plugin.lazy({ manifest: Manifest.of(code, {}), load: Effect.succeed(code) }) }]
    const { host } = yield* installed([])
    yield* host.reconcile("l", list)
    yield* host.install(service("u", C, [B]))
    expect(states(yield* host.snapshot)).toEqual({ z: "failed", u: "waiting" })
    expect(yield* end(host.reconcile("l", list))).toBe("applied")
    expect(yield* end(host.reconcile("l", list, { onFailure: "undo" }))).toBe("ApplyRolledBack")
    expect(yield* end(host.reconcile("l", list, { onFailure: "undo", onUnchanged: "skip" }))).toBe("ApplyRolledBack")
    expect(yield* end(host.reconcile("l", list, { onUnchanged: "skip" }))).toBe("applied")
  }))
  it.effect.each(["disable", "remove"] as const)("one that somebody turns off or removes during the wait: %s", (operation) => Effect.gen(function* () {
    const ends: Array<unknown> = []
    for (const onFailure of ["fail", "undo"] as const) {
      const until = yield* Deferred.make<void>(), { host } = yield* installed([])
      const call = yield* fork(end(host.reconcile("l", [{ plugin: service("a", A, []) }, { plugin: rising("b", B, Deferred.await(until)) }], { onFailure })))
      yield* host.plugin("a")[operation]()
      yield* Deferred.succeed(until, undefined)
      ends.push(yield* Effect.flatten(Fiber.join(call)))
    }
    expect(ends).toEqual(["ListNotApplied", "applied"])
  }))
})

it.effect("BEH-BR-322: one that is started again after the undo, and then waits for what somebody else has turned off, is not told", () => Effect.gen(function* () {
  const provider = (version: string): Plugin.Any => Plugin.fromLayer({ id: "a", requires: [], provides: [A], meta: { version: `${version}.0.0` } }, () => Layer.succeed(A, version)), until = yield* Deferred.make<void>()
  const picky = Plugin.fromLayer({ id: "u", requires: [A, D], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(A, (a) => a === "1" ? Effect.void : Effect.fail(`not with ${a}`))))
  const { host } = yield* installed([service("p", D, []), picky])
  yield* host.reconcile("l", [{ plugin: provider("1") }])
  const slow = { ...service("z", C, []), build: Layer.effect(C, Effect.andThen(Deferred.await(until), Effect.fail("boom"))) }
  const call = yield* Effect.forkChild(errorOf(host.reconcile("l", [{ plugin: provider("2") }, { plugin: slow }], { onFailure: "undo" })))
  yield* settle
  // It has failed beside the second version, and misses this one only once it is started again.
  yield* host.plugin("p").disable()
  yield* Deferred.succeed(until, undefined)
  expect(yield* Fiber.join(call)).toMatchObject({ _tag: "ApplyRolledBack", failed: [{ id: "z" }, { id: "u" }] })
  expect(states(yield* host.snapshot)).toMatchObject({ a: "active", p: "disabled", u: "waiting" })
  yield* host.plugin("p").enable()
  yield* settle
  expect(states(yield* host.snapshot)).toMatchObject({ u: "active" })
}))
