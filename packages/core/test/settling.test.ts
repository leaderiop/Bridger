// How a wait for plugins to come to rest ends (BEH-BR-040, 062, 088), with registrations as plain data: no host.
import { expect } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber, Option, Stream, SubscriptionRef } from "effect"
import { CurrentTransition, HeldPlugins, HostClosed, WouldDeadlock } from "../src/index.js"
import { present } from "../src/internal/present.js"
import { become, type Registration, type Status } from "../src/Registration.js"
import { find } from "../src/Resolver.js"
import { makeSettling, type Awaited } from "../src/Settling.js"
import { A, B, C, id, pass, settle } from "./support.js"
import { it } from "./watched.js"
import { wired } from "./wired.js"
import { origin, PUT, unlimited, unlocked, type Standing } from "./world.js"

const made = Effect.gen(function* () {
  const { add, registry, revisions } = yield* wired(), log: Array<string> = []
  const settling = makeSettling({ registry, revisions, lending: (wait) => Effect.andThen(Effect.sync(() => { log.push("lent") }), Effect.ensuring(wait, Effect.sync(() => { log.push("back") }))) })
  const change = (step: () => void) => Effect.andThen(revisions.commit(() => Effect.sync(step)), settle)
  const put = (r: Registration, to: Standing) => change(() => { const next: Status = PUT[to](r); become(unlocked, r, next) })
  const waitFor = (wait: Awaited["wait"]) => (name: string): Awaited => ({ plugin: { id: id(name), find: () => find(registry, id(name)) }, wait })
  return { add, change, log, put, registry, rests: waitFor("rest"), settling, stops: waitFor("stop") }
})
const holding = (name: string) => Effect.provideService(HeldPlugins, [{ plugin: id(name), isOver: () => false }])
const states = (...all: ReadonlyArray<Registration>) => Effect.sync(() => all.map(({ def, status }) => `${def.id} ${status.state}`))

it.effect("it tells of them in the revision in which none moves any more, and lends the place of a build until then", () => Effect.gen(function* () {
  const { add, log, put, settling } = yield* made, a = add("a", A), b = add("b", B, [A])
  yield* put(b, "waiting")
  yield* put(a, "building")
  let told = 0
  const waiting = yield* Effect.forkScoped(settling.rest(() => [b], Effect.tap(states(a, b), () => Effect.sync(() => { told++ }))))
  yield* settle
  // It waits for a, which is on its way.
  expect([waiting.pollUnsafe(), log, told]).toEqual([undefined, ["lent"], 0])
  yield* put(a, "broken")
  expect(yield* Fiber.join(waiting)).toEqual({ waited: "settled", told: ["a failed", "b waiting"] })
  expect([log, told]).toEqual([["lent", "back"], 1])
}).pipe(Effect.scoped))

it.effect("a parked stop is at rest, and so is what waits for it", () => Effect.gen(function* () {
  const { add, put, settling } = yield* made, a = add("a", A), b = add("b", B, [A])
  yield* put(b, "waiting")
  yield* put(a, "parked")
  expect(yield* settling.rest(() => [a, b], Effect.void)).toMatchObject({ waited: "settled" })
}))

it.effect("ADR-BR-016: one that waits for the caller ends the wait at the call, and also when it comes to that during the wait", () => Effect.gen(function* () {
  const { add, put, settling } = yield* made, a = add("a", A), b = add("b", B)
  yield* put(b, "building")
  const inBuild = Effect.provideService(settling.rest(() => [b], states(b)), CurrentTransition, Option.some(id("b")))
  expect(yield* inBuild).toEqual({ waited: "deadlock", stuck: id("b"), told: ["b starting"] })
  const waiting = yield* Effect.forkScoped(settling.rest(() => [a, b], Effect.void).pipe(holding("a")))
  yield* settle
  expect(waiting.pollUnsafe()).toBeUndefined()
  yield* put(a, "draining")
  expect(yield* Fiber.join(waiting)).toMatchObject({ waited: "deadlock", stuck: id("a") })
  // Nobody waits for it who does not hold it.
  const other = yield* Effect.forkScoped(settling.rest(() => [a], Effect.void))
  yield* settle
  expect(other.pollUnsafe()).toBeUndefined()
}).pipe(Effect.scoped))

it.effect("with \"pass over\" it ends only when all that still move wait for the caller, and tells what became of the others", () => Effect.gen(function* () {
  const { add, put, settling } = yield* made, a = add("a", A), b = add("b", B)
  yield* put(a, "draining")
  yield* put(b, "building")
  const waiting = yield* Effect.forkScoped(settling.rest(() => [a, b], states(b), { onStuck: "pass over" }).pipe(holding("a")))
  yield* settle
  expect(waiting.pollUnsafe()).toBeUndefined()
  yield* put(b, "broken")
  expect(yield* Fiber.join(waiting)).toEqual({ waited: "deadlock", stuck: id("a"), told: ["b failed"] })
}).pipe(Effect.scoped))

it.effect("one that waits for the caller is passed over by `restOfFree`, which still waits for the others", () => Effect.gen(function* () {
  const { add, put, settling } = yield* made, a = add("a", A), b = add("b", B)
  yield* put(a, "draining")
  yield* put(b, "building")
  const waiting = yield* Effect.forkScoped(settling.restOfFree(() => [a, b]).pipe(holding("a")))
  yield* settle
  expect(waiting.pollUnsafe()).toBeUndefined()
  yield* put(b, "broken")
  expect(Exit.isSuccess(yield* Fiber.await(waiting))).toBe(true)
}).pipe(Effect.scoped))

it.effect("`restOfFree` asks again after each change who waits for the caller", () => Effect.gen(function* () {
  const { add, put, settling } = yield* made, a = add("a", A), b = add("b", B)
  yield* put(b, "building")
  const waiting = yield* Effect.forkScoped(settling.restOfFree(() => [a, b]).pipe(holding("a")))
  yield* settle
  // From here on a is one of those that it passes over.
  yield* put(a, "draining")
  expect(waiting.pollUnsafe()).toBeUndefined()
  yield* put(b, "broken")
  expect(Exit.isSuccess(yield* Fiber.await(waiting))).toBe(true)
}).pipe(Effect.scoped))

it.effect("one that stays where it is waits for nobody, whatever the caller holds", () => Effect.gen(function* () {
  const { add, put, settling } = yield* made, a = add("a", A), b = add("b", B, [A])
  yield* put(b, "waiting")
  yield* put(a, "parked")
  expect(yield* settling.rest(() => [a, b], Effect.void).pipe(holding("a"))).toMatchObject({ waited: "settled" })
}))

it.effect("when the time is up it names those that still move", () => Effect.gen(function* () {
  const { add, put, settling } = yield* made, a = add("a", A), b = add("b", B)
  yield* put(b, "building")
  const waiting = yield* Effect.forkScoped(settling.rest(() => [a, b], states(b), { timeout: "1 minute" }))
  yield* pass("59 seconds")
  expect(waiting.pollUnsafe()).toBeUndefined()
  yield* pass("1 second")
  expect(yield* Fiber.join(waiting)).toEqual({ waited: "timeout", moving: [id("b")], told: ["b starting"] })
}).pipe(Effect.scoped))

it.effect("the close of the host ends every wait, also when no change tells of it", () => Effect.gen(function* () {
  const { add, put, registry, settling } = yield* made, b = add("b", B)
  yield* put(b, "building")
  const over = yield* Effect.forEach([settling.rest(() => [b], Effect.void), settling.restOfFree(() => [b])], (wait) => Effect.forkScoped(wait))
  yield* settle
  const { life } = registry
  registry.life = { state: "closing", origin, limits: unlimited, wanted: new Set() }
  if (life.state === "open") yield* Deferred.succeed(life.over, undefined)
  yield* settle
  expect(over.map((x) => x.pollUnsafe())).toEqual([Exit.fail(new HostClosed()), Exit.fail(new HostClosed())])
  expect(yield* Effect.flip(settling.rest(() => [], Effect.void))).toEqual(new HostClosed())
}).pipe(Effect.scoped))

it.effect("`stuckOn` fails once one of them waits for the caller, whether the plugin or the list changes", () => Effect.gen(function* () {
  const { add, put, rests, settling, stops } = yield* made, a = add("a", A), c = add("c", C), awaited = yield* SubscriptionRef.make<ReadonlyArray<Awaited>>([rests("c"), rests("gone"), stops("gone")])
  const wait = settling.stuckOn(SubscriptionRef.changes(awaited)).pipe(holding("a"))
  const waiting = yield* Effect.forkScoped(wait), never = yield* Effect.forkScoped(settling.stuckOn(Stream.make([rests("c")])).pipe(holding("a")))
  yield* put(a, "draining")
  yield* put(c, "building")
  expect(waiting.pollUnsafe()).toBeUndefined()
  yield* SubscriptionRef.set(awaited, [rests("a")])
  yield* settle
  expect(waiting.pollUnsafe()).toEqual(Exit.fail(new WouldDeadlock(id("a"))))
  expect(never.pollUnsafe()).toBeUndefined()
}).pipe(Effect.scoped))
it.effect("BEH-BR-156: `stuckOn` asks for what each is waited for: an operation waits for a cleanup that runs again, and for no start to come", () => Effect.gen(function* () {
  /** Of `name`, once all is put so: whether whoever holds "a" is in the way of its stop, and of its rest. */
  const stuck = Effect.fnUntraced(function* (name: string, ...to: ReadonlyArray<Standing>) {
    const { add, put, rests, settling, stops } = yield* made, all = [add("a", A), add("b", B, [A])]
    for (const [i, standing] of to.entries()) yield* put(present(all[i], "a plugin"), standing)
    const asked = yield* Effect.forEach([stops(name), rests(name)], (x) => Effect.forkScoped(settling.stuckOn(Stream.make([x])).pipe(holding("a"))))
    yield* settle
    return asked.map((x) => x.pollUnsafe() !== undefined)
  })
  expect({
    active: yield* stuck("a", "active"), building: yield* stuck("a", "building"), draining: yield* stuck("a", "draining"),
    parked: yield* stuck("a", "parked"), cleaning: yield* stuck("a", "cleaning"), broken: yield* stuck("a", "broken")
  }).toEqual({ active: [false, false], building: [true, true], draining: [true, true], parked: [false, false], cleaning: [true, false], broken: [false, false] })
  // It comes up after a, which an operation on it does not wait for.
  expect(yield* stuck("b", "building", "waiting")).toEqual([false, true])
}).pipe(Effect.scoped))
