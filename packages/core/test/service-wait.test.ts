// How long a call waits for services that are missing, and when it gives up (BEH-BR-081), with registrations as plain data: no host.
import { expect } from "@effect/vitest"
import { Effect, Fiber } from "effect"
import { Annotation, HeldPlugins, HostClosed, ServiceUnavailable } from "../src/index.js"
import { become, type Registration, type Status } from "../src/Registration.js"
import { defaultRealm } from "../src/Realm.js"
import { resolve } from "../src/Resolver.js"
import { makeServiceWait } from "../src/ServiceWait.js"
import { A, B, id, pass, settle } from "./support.js"
import { it } from "./watched.js"
import { wired } from "./wired.js"
import { origin, PUT, unlimited, unlocked, type Standing } from "./world.js"

const made = Effect.gen(function* () {
  const { add, registry, revisions } = yield* wired(), log: Array<string> = []
  const wait = makeServiceWait({ registry, changes: revisions.changes, lending: (wait) => Effect.andThen(Effect.sync(() => { log.push("lent") }), Effect.ensuring(wait, Effect.sync(() => { log.push("back") }))) })
  const change = (step: () => void) => Effect.andThen(revisions.commit(() => Effect.sync(step)), settle)
  const put = (r: Registration, to: Standing) => change(() => { const next: Status = PUT[to](r); become(unlocked, r, next) })
  /** Takes both or neither, as `Lease` does, and then does `work`. */
  const both = (granted: () => void, work: Effect.Effect<string, ServiceUnavailable> = Effect.succeed("done")): Effect.Effect<string, ServiceUnavailable | HostClosed> => Effect.suspend((): Effect.Effect<string, ServiceUnavailable | HostClosed> => {
    log.push("asks")
    if (registry.life.state !== "open") return Effect.fail(new HostClosed())
    const lacking = [A, B].find(({ key }) => !resolve(registry, defaultRealm, key))
    if (lacking) return Effect.fail(new ServiceUnavailable({ serviceId: lacking.key }))
    granted()
    return work
  })
  const wanted = { realm: Effect.succeed(defaultRealm), keys: [A, B], waitFor: "5 seconds" } as const
  return { a: add("a", A), b: add("b", B), both, change, log, put, registry, wait, wanted }
})
const outcome = (fiber: Fiber.Fiber<string, ServiceUnavailable | HostClosed>) => Effect.match(Fiber.join(fiber), { onSuccess: (x) => x, onFailure: (e) => e._tag === "ServiceUnavailable" ? `no ${e.serviceId}` : e._tag })

it.effect("it asks again once all have come, not for each, and lends the place of a build meanwhile", () => Effect.gen(function* () {
  const { a, b, both, log, put, wait, wanted } = yield* made, active = a.status, activeB = b.status
  yield* put(a, "building")
  yield* put(b, "building")
  const call = yield* Effect.forkScoped(wait(wanted, both))
  yield* settle
  become(unlocked, a, active)
  yield* put(a, "active")
  expect([call.pollUnsafe(), log]).toEqual([undefined, ["asks", "lent"]])
  become(unlocked, b, activeB)
  yield* put(b, "active")
  expect([yield* outcome(call), log]).toEqual(["done", ["asks", "lent", "back", "asks"]])
}).pipe(Effect.scoped))

it.effect("one that nobody brings ends the wait at once, whichever is missed first, and in the middle of it", () => Effect.gen(function* () {
  for (const [first, second] of [["building", "broken"], ["broken", "building"]] as const) for (const late of [false, true]) {
    const { a, b, both, log, put, wait, wanted } = yield* made
    yield* put(a, late ? "building" : first)
    yield* put(b, late ? "building" : second)
    const call = yield* Effect.forkScoped(wait(wanted, both))
    yield* settle
    if (late) {
      expect(call.pollUnsafe()).toBeUndefined()
      yield* put(first === "broken" ? a : b, "broken")
    }
    expect([yield* outcome(call), log]).toEqual(["no test/A", ["asks", "lent", "back", "asks"]])
  }
}).pipe(Effect.scoped))

it.effect("who is off, asleep or refused is not on its way, nor is one that waits for the caller", () => Effect.gen(function* () {
  for (const standing of ["disabled", "dormant", "refused", "parked", "leaked"] as const) {
    const { a, both, put, wait, wanted } = yield* made
    yield* put(a, standing)
    expect([standing, yield* outcome(yield* Effect.forkScoped(wait(wanted, both)))]).toEqual([standing, "no test/A"])
  }
  const { a, both, put, wait, wanted } = yield* made
  yield* put(a, "draining")
  const free = yield* Effect.forkScoped(wait(wanted, both)), holds = yield* Effect.forkScoped(Effect.provideService(wait(wanted, both), HeldPlugins, [{ plugin: id("a"), isOver: () => false }]))
  yield* settle
  expect([free.pollUnsafe(), yield* outcome(holds)]).toEqual([undefined, "no test/A"])
}).pipe(Effect.scoped))

it.effect("all tries share one time, which the deadline of the caller can shorten, and the last answer is what is so then", () => Effect.gen(function* () {
  const { a, b, both, put, wait, wanted } = yield* made, activeA = a.status, activeB = b.status
  yield* put(a, "building")
  const call = yield* Effect.forkScoped(wait(wanted, both)), short = yield* Effect.forkScoped(wait(wanted, both).pipe(Annotation.add(Annotation.Deadline, { at: 1000 })))
  yield* pass("1 second")
  expect(yield* outcome(short)).toBe("no test/A")
  yield* pass("2 seconds")
  // One comes and the other goes.
  become(unlocked, a, activeA)
  yield* put(b, "building")
  yield* pass("1 second")
  expect(call.pollUnsafe()).toBeUndefined()
  yield* pass("1 second")
  expect(yield* outcome(call)).toBe("no test/B")
  become(unlocked, b, activeB)
}).pipe(Effect.scoped))

it.effect("work that lacks a service itself does not begin again, and without `waitFor` it asks once", () => Effect.gen(function* () {
  const { a, both, log, put, wait, wanted } = yield* made
  const lacks = Effect.fail(new ServiceUnavailable({ serviceId: "test/C" }))
  expect([yield* outcome(yield* Effect.forkScoped(wait(wanted, (granted) => both(granted, lacks)))), log.splice(0)]).toEqual(["no test/C", ["asks"]])
  yield* put(a, "building")
  expect([yield* outcome(yield* Effect.forkScoped(wait({ ...wanted, waitFor: undefined }, both))), log]).toEqual(["no test/A", ["asks"]])
}).pipe(Effect.scoped))

it.effect("a close of the host ends the wait", () => Effect.gen(function* () {
  const { a, both, change, put, registry, wait, wanted } = yield* made
  yield* put(a, "building")
  const call = yield* Effect.forkScoped(wait(wanted, both))
  yield* settle
  yield* change(() => { registry.life = { state: "closing", origin, limits: unlimited, wanted: new Set() } })
  expect(yield* outcome(call)).toBe("HostClosed")
}).pipe(Effect.scoped))
