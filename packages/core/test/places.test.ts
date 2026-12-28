// The places of builds on their own (BEH-BR-034, 124): a build is an object in a list, without a host, a plugin or a clock.
import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber } from "effect"
import { makePlaces, type Placed } from "../src/Places.js"
import { settle, the } from "./support.js"

const world = (limit: number, ...line: Array<string>) => {
  const builds = new Map<string, Placed>(), log: Array<string> = []
  const places = makePlaces({
    limit, builds: () => [...builds.values()], isAnyQueued: () => line.length > 0,
    change: (isNeeded): Effect.Effect<void> => Effect.suspend(() => isNeeded() ? admit : Effect.void)
  })
  const admit: Effect.Effect<void> = places.admit(line, (name) => Effect.sync(() => {
    line.splice(line.indexOf(name), 1)
    builds.set(name, { place: { state: "held" } })
    log.push(name)
  }))
  const find = (name: string) => () => builds.get(name)
  const end = (name: string) => Effect.andThen(Effect.sync(() => builds.delete(name)), places.refill)
  /** Leaves the place of `name` until `until` is done. */
  const leave = (name: string, until: Deferred.Deferred<void>) => Effect.tap(Effect.forkChild(Effect.andThen(places.leave(find(name))(Deferred.await(until)), Effect.sync(() => { log.push(`${name} goes on`) }))), settle)
  const held = () => [...builds].flatMap(([name, { place }]) => place.state === "held" ? [name] : [])
  return { admit, builds, end, find, held, leave, line, log, places }
}

it.effect("new builds begin in their order, as many as there are places; one that ends makes room", () => Effect.gen(function* () {
  const { admit, end, log } = world(2, "a", "b", "c", "d")
  yield* admit
  expect(log).toEqual(["a", "b"])
  yield* end("a")
  expect(log).toEqual(["a", "b", "c"])
}))

it.effect("builds return in the order in which their waits ended, and before any new one", () => Effect.gen(function* () {
  const { admit, end, leave, line, log } = world(1, "a", "b", "c"), one = yield* Deferred.make<void>(), two = yield* Deferred.make<void>()
  yield* admit
  yield* leave("a", one)
  yield* leave("b", two)
  expect(log).toEqual(["a", "b", "c"])
  line.push("d")
  yield* Deferred.succeed(two, undefined)
  yield* settle
  // Another change, while no place is free. With both in line it would undo a reversed order.
  yield* admit
  yield* settle
  yield* Deferred.succeed(one, undefined)
  yield* settle
  expect(log).toEqual(["a", "b", "c"])
  yield* end("c")
  yield* settle
  yield* end("b")
  yield* settle
  yield* end("a")
  expect(log).toEqual(["a", "b", "c", "b goes on", "a goes on", "d"])
}))

it.effect("a build that waits twice returns with the last wait, to one place; the earlier wait goes on without", () => Effect.gen(function* () {
  const { admit, end, held, leave, log } = world(1, "a", "b"), one = yield* Deferred.make<void>(), two = yield* Deferred.make<void>()
  yield* admit
  yield* leave("a", one)
  yield* leave("a", two)
  yield* Deferred.succeed(one, undefined)
  yield* settle
  expect([log, held()]).toEqual([["a", "b", "a goes on"], ["b"]])
  yield* Deferred.succeed(two, undefined)
  yield* settle
  expect(log).toHaveLength(3)
  yield* end("b")
  yield* settle
  expect([log, held()]).toEqual([["a", "b", "a goes on", "a goes on"], ["a"]])
}))

it.effect("who only lends does not wait for a place, but counts again once one is free", () => Effect.gen(function* () {
  const { admit, end, find, held, places } = world(1, "a", "b")
  yield* admit
  expect(yield* places.lend(find("a"))(Effect.sync(held))).toEqual(["b"])
  expect(held()).toEqual(["b"])
  yield* end("b")
  expect(held()).toEqual(["a"])
}))

it.effect("a build that is over takes no place, and whoever waited goes on; a wait that fails or is interrupted returns too", () => Effect.gen(function* () {
  const { admit, builds, find, held, leave, log, places } = world(1, "a", "b"), never = yield* Deferred.make<void>(), done = yield* Deferred.make<void>()
  yield* admit
  const waiting = yield* leave("a", never)
  yield* Fiber.interrupt(waiting)
  expect([the(builds.get("a")).place.state, held()]).toEqual(["returning", ["b"]])
  builds.delete("b")
  yield* places.refill
  expect(yield* Effect.exit(places.leave(find("a"))(Effect.fail("no")))).toEqual(Exit.fail("no"))
  expect(held()).toEqual(["a"])
  yield* leave("a", done)
  builds.delete("a")
  yield* Deferred.succeed(done, undefined)
  yield* settle
  expect([log.at(-1), held()]).toEqual(["a goes on", []])
}))
