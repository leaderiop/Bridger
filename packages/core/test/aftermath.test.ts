// What a change has broken, and what a call is told of it (BEH-BR-049, 068, 157, 322), with registrations as plain data: no host.
import { describe, expect } from "@effect/vitest"
import { Context, Effect, Fiber } from "effect"
import { HeldPlugins } from "../src/index.js"
import { brokenBy, changeOf, makeAftermaths } from "../src/Aftermath.js"
import { DONE, type Ask } from "../src/Oversight.js"
import { keyOf } from "../src/Realm.js"
import { become, type Registration } from "../src/Registration.js"
import { makeSettling } from "../src/Settling.js"
import type { Mutation } from "../src/Snapshot.js"
import { A, B, C, id, settle, the, untyped } from "./support.js"
import { it } from "./watched.js"
import { wired } from "./wired.js"
import { PUT, unlocked, world, type Standing } from "./world.js"

/** `b` uses `a`, and `c` uses `b`. */
const made = Effect.gen(function* () {
  const { add, plugins, registry, revisions } = yield* wired(), a = add("a", A), b = add("b", B, [A]), c = add("c", C, [B])
  // What a build remembers.
  b.ranWith = new Map([[A.key, id("a")]])
  c.ranWith = new Map([[B.key, id("b")]])
  const aftermath = makeAftermaths({ registry, settling: makeSettling({ registry, revisions, lending: (wait) => wait }) })()
  /** A change of `r` by the call, as an operation makes it. */
  const changing = (r: Registration, operation: Mutation) => aftermath.of(asking)(operation, {}, (call) => Effect.sync(() => { call.finds?.(r); return DONE }))
  const put = (r: Registration, to: Standing) => Effect.andThen(revisions.commit(() => Effect.sync(() => { become(unlocked, r, PUT[to](r)) })), settle)
  return { a, add, aftermath, b, c, changing, plugins, put, registry }
})
/** Nobody is asked, and nothing is recorded. */
const asking: Ask = (_operation, _subject, change) => Effect.flatMap(change(untyped({})), ({ exit }) => exit)
const names = (all: ReadonlyArray<Registration>) => all.map(({ def }) => def.id)

describe("what runs with a plugin when a change of it is decided", () => {
  it.effect("is what needs it and runs or is on its way back, and not the plugin itself", () => Effect.gen(function* () {
    const { a, b, c, put, registry } = yield* made, ran = () => names(changeOf(registry, a, "replace").ran)
    expect(ran()).toEqual(["b", "c"])
    yield* put(c, "building")
    expect(ran()).toEqual(["b", "c"])
    for (const down of ["broken", "disabled", "refused", "dormant", "parked"] as const) {
      yield* put(c, down === "parked" ? "broken" : down)
      expect(ran()).toEqual(["b"])
    }
    yield* put(b, "broken")
    expect(ran()).toEqual([])
  }))
  it.effect("one that waits for what stops, and does not come back, was down already", () => Effect.gen(function* () {
    const { a, b, c, put, registry } = yield* made
    yield* put(b, "draining")
    yield* put(c, "waiting")
    expect(names(changeOf(registry, a, "remove").ran)).toEqual(["b", "c"])
    // From here on `b` stops for good.
    yield* put(a, "broken")
    expect(names(changeOf(registry, a, "remove").ran)).toEqual([])
  }))
})

describe("what a change has broken", () => {
  it.effect("tells those that are down for good from those that still move, and leaves out what is gone or turned off", () => Effect.gen(function* () {
    const { a, b, c, plugins, put, registry } = yield* made, change = changeOf(registry, a, "replace"), broken = () => { const { forGood, moving } = brokenBy(registry, [change]); return [names(forGood), names(moving)] }
    expect(broken()).toEqual([[], []])
    yield* put(c, "waiting")
    yield* put(b, "building")
    expect(broken()).toEqual([[], ["b", "c"]])
    yield* put(b, "broken")
    expect(broken()).toEqual([["b", "c"], []])
    yield* put(b, "disabled")
    expect(broken()).toEqual([["c"], []])
    plugins.delete(keyOf(id("c")))
    expect(broken()).toEqual([[], []])
  }))
  it.effect("is not what lacks what was taken away on purpose, however many are in between", () => Effect.gen(function* () {
    const { a, b, c, put, registry } = yield* made, before = (["remove", "disable", "replace"] as const).map((operation) => changeOf(registry, a, operation))
    yield* put(a, "disabled")
    yield* put(b, "waiting")
    yield* put(c, "waiting")
    expect(before.map((x) => names(brokenBy(registry, [x]).forGood))).toEqual([[], [], ["b", "c"]])
    // It has not only lost something.
    yield* put(b, "broken")
    expect(before.map((x) => names(brokenBy(registry, [x]).forGood))).toEqual([["b", "c"], ["b", "c"], ["b", "c"]])
  }))
  it.effect("nor what lacks what a child of that gave", () => Effect.gen(function* () {
    const { add, plugins, registry } = yield* wired(), parent = add("parent", A), child = add("child", B, [], { parent }), user = add("user", C, [B])
    user.ranWith = new Map([[B.key, id("child")]])
    const change = changeOf(registry, parent, "remove")
    for (const r of [parent, child]) plugins.delete(keyOf(id(r.def.id)))
    become(unlocked, user, PUT.waiting())
    expect([names(change.ran), brokenBy(registry, [change])]).toEqual([["child", "user"], { forGood: [], moving: [] }])
  }))
})

describe("the aftermath of a call", () => {
  it.effect("counts for each change what ran when that was decided last", () => Effect.gen(function* () {
    const { a, aftermath, b, c, changing, put } = yield* made
    yield* changing(b, "replace")
    expect(names(aftermath.ran())).toEqual(["c"])
    yield* put(c, "broken")
    // It had to wait, and `b` had failed when it was decided again.
    yield* aftermath.of(asking)("replace", {}, (call) => Effect.gen(function* () {
      call.finds?.(a)
      expect(names(aftermath.ran())).toEqual(["c", "b"])
      yield* put(b, "broken")
      call.finds?.(a)
      return DONE
    }))
    // `c` ran at the change before.
    expect(names(aftermath.ran())).toEqual(["c"])
  }))
  it.effect("is told once all that ran is at rest, with what the call names itself apart", () => Effect.gen(function* () {
    const { a, aftermath, b, c, changing, put } = yield* made
    yield* changing(a, "replace")
    yield* put(c, "waiting")
    yield* put(b, "building")
    const own = { ...id("b"), state: "disabled" } as const, waiting = yield* Effect.forkScoped(aftermath.rest(() => [a], () => [own]))
    yield* settle
    expect(waiting.pollUnsafe()).toBeUndefined()
    yield* put(b, "broken")
    expect(yield* Fiber.join(waiting)).toMatchObject({ waited: "settled", told: { own: [own], others: [{ id: "c", state: "waiting" }] } })
  }).pipe(Effect.scoped))
  it.effect("ADR-BR-016: does not wait for one that waits for the caller, but names it", () => Effect.gen(function* () {
    const { a, aftermath, b, c, changing, put } = yield* made
    yield* changing(a, "replace")
    yield* put(c, "draining")
    yield* put(b, "building")
    const waiting = yield* Effect.forkScoped(aftermath.rest(() => [], () => []).pipe(Effect.provideService(HeldPlugins, [{ plugin: id("c"), isOver: () => false }])))
    yield* settle
    expect(waiting.pollUnsafe()).toBeUndefined()
    yield* put(b, "broken")
    expect(yield* Fiber.join(waiting)).toMatchObject({ waited: "deadlock", stuck: id("c"), told: { own: [], others: [{ id: "b", state: "failed" }, { id: "c", state: "stopping" }] } })
  }).pipe(Effect.scoped))
  it("BEH-BR-068: counts all that comes back of a chain, and asks about each of them once", () => {
    /** How often it is looked up who provides a service, for each plugin. */
    const looksOf = (length: number) => {
      const { add, plugins, registry } = world(), keys = Array.from({ length }, (_, i) => Context.Service<never, string>(`test/${i}`))
      const all = keys.map((key, i) => add(`p${i}`, key, keys.slice(Math.max(0, i - 1), i))), [first, second, ...others] = all
      become(unlocked, the(second), PUT.building(the(second)))
      for (const r of others) become(unlocked, r, PUT.waiting())
      let looks = 0
      const providing = plugins.providing.bind(plugins)
      plugins.providing = (realm, serviceId) => { looks++; return providing(realm, serviceId) }
      expect(names(changeOf(registry, the(first), "replace").ran)).toEqual(names(all.slice(1)))
      return looks / length
    }
    expect(looksOf(80)).toBeLessThan(1.5 * looksOf(10))
  })
})
