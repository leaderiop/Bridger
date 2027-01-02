// What a build can learn of its own fate, and what it leaves for when it is published (BEH-BR-037, 039).
import { expect } from "@effect/vitest"
import { Cause, Context, Deferred, Effect, Fiber, Stream } from "effect"
import { type Bridger, Plugin } from "../src/index.js"
import { A, B, C, containing, entry, fork, id, installed, logged, pass, service, settle } from "./support.js"
import { it } from "./watched.js"

const stateOf = (host: Bridger.Host, name: string) => Effect.map(entry(host, name), (x) => x?.state)
const adds = (log: Array<string>, line: string) => Effect.sync(() => { log.push(line) })
/** Provides `B`. Builds until `gate` opens, or until nobody wants what it makes: then it fails. */
const searching = (log: Array<string>, gate: Deferred.Deferred<void>, requires: Plugin.Keys = []) => Plugin.define({ id: "search", requires, provides: { search: B } }, () => Effect.gen(function* () {
  const { afterPublish, superseded, whenSuperseded } = yield* Plugin.Runtime
  yield* afterPublish(adds(log, "ready"))
  log.push(`superseded ${yield* superseded}`)
  yield* Effect.raceFirst(Deferred.await(gate), Effect.andThen(whenSuperseded, Effect.flatMap(superseded, (now) => Effect.andThen(adds(log, `superseded ${now}`), Effect.fail("gave up")))))
  return { search: "search" }
}))

it.effect("BEH-BR-037: what a build leaves for later runs once it is published, in order; one that fails or takes too long is logged, and the rest still runs", () => {
  const { layer, lines } = logged()
  return Effect.gen(function* () {
    const log: Array<string> = [], gate = yield* Deferred.make<void>(), { host } = yield* installed([], { timeouts: { build: "10 seconds" } })
    yield* host.install(Plugin.define({ id: "a", provides: { a: A } }, () => Effect.gen(function* () {
      const { afterPublish } = yield* Plugin.Runtime
      yield* afterPublish(Effect.flatMap(Effect.orDie(host.use(A, Effect.succeed)), (a) => adds(log, `first sees ${a}`)))
      yield* afterPublish(Effect.fail("no route"))
      yield* afterPublish(Effect.never)
      yield* afterPublish(Effect.andThen(Effect.addFinalizer(() => adds(log, "released")), adds(log, "last")))
      yield* Deferred.await(gate)
      log.push("built")
      return { a: "a" }
    })), { onFailure: "report" })
    yield* settle
    expect(log).toEqual([])
    yield* Deferred.succeed(gate, undefined)
    yield* settle
    expect(log).toEqual(["built", "first sees a"])
    yield* pass("10 seconds")
    expect(log).toEqual(["built", "first sees a", "last", "released"])
    expect(lines.filter((x) => x.includes("afterPublish"))).toEqual([containing("plugin a: afterPublish failed: no route"), containing("plugin a: afterPublish failed: it took longer than 10000 ms")])
    expect(yield* stateOf(host, "a")).toBe("active")
  }).pipe(Effect.provide(layer))
})

it.effect("BEH-BR-037: nothing of it runs for a build that fails", () => Effect.gen(function* () {
  const log: Array<string> = [], { host } = yield* installed([])
  yield* host.install(Plugin.define({ id: "a", provides: { a: A } }, () => Effect.gen(function* () {
    yield* (yield* Plugin.Runtime).afterPublish(adds(log, "ready"))
    return yield* Effect.fail("no route")
  })), { onFailure: "report" })
  yield* settle
  expect([yield* stateOf(host, "a"), log]).toEqual(["failed", []])
}))

it.effect("BEH-BR-037: called once the plugin is active it runs at once, and nobody waits for it; the stop of the plugin ends it, and it keeps a lazy plugin awake", () => Effect.gen(function* () {
  const log: Array<string> = [], { host } = yield* installed([])
  const runtimes: Array<Plugin.RuntimeShape> = []
  yield* host.install(Plugin.define({ id: "a", provides: { a: A } }, () => Effect.map(Plugin.Runtime, (x) => { runtimes.push(x); return { a: "a" } })))
  const [runtime] = runtimes
  if (!runtime) throw new Error("it has not built")
  yield* runtime.afterPublish(Effect.onInterrupt(Effect.andThen(adds(log, "begun"), Effect.never), () => adds(log, "ended")))
  yield* settle
  expect([log, (yield* host.plugin("a").inspect).background]).toMatchObject([["begun"], [{ name: "afterPublish" }]])
  yield* host.plugin("a").remove()
  expect(log).toEqual(["begun", "ended"])
  // It speaks for a run that is over.
  yield* runtime.afterPublish(adds(log, "late"))
  yield* settle
  expect([log, yield* runtime.superseded]).toEqual([["begun", "ended"], false])
}))

it.effect("BEH-BR-037: a lease that is taken back from one of them leaves the others to run", () => Effect.gen(function* () {
  const log: Array<string> = [], { host } = yield* installed([service("a", A, [])])
  yield* host.install(Plugin.define({ id: "b", provides: { b: B } }, () => Effect.gen(function* () {
    const { afterPublish } = yield* Plugin.Runtime
    yield* afterPublish(Effect.andThen(host.lease({ a: A }), Effect.andThen(adds(log, "holds"), Effect.never)))
    yield* afterPublish(adds(log, "next"))
    return { b: "b" }
  })))
  yield* settle
  yield* fork(host.plugin("a").remove({ drain: "1 second", onDrainTimeout: "revoke" }))
  yield* pass("1 second")
  expect([log, yield* stateOf(host, "a"), yield* stateOf(host, "b")]).toEqual([["holds", "next"], undefined, "active"])
}))

class Breaks extends Context.Service<Breaks, Effect.Effect<void>>()("test/Breaks") {}
const fragile = Plugin.define({ id: "a", provides: { a: A, breaks: Breaks } }, () => Effect.map(Plugin.Runtime, ({ reportFailure }) => ({ a: "a", breaks: reportFailure(Cause.fail("lost")) })))
const causes: Record<string, { readonly end: (host: Bridger.Host) => Effect.Effect<unknown, unknown>; readonly leaves: string | undefined }> = {
  disable: { end: (host) => host.plugin("search").disable(), leaves: "disabled" },
  remove: { end: (host) => host.plugin("search").remove(), leaves: undefined },
  replace: { end: (host) => host.plugin("search").replace(service("search", B, []), { configFrom: "source" }), leaves: "active" },
  "a provider that breaks": { end: (host) => host.use(Breaks, (now) => now), leaves: "waiting" }
}
for (const [name, { end, leaves }] of Object.entries(causes)) it.effect(`BEH-BR-039: a build that waits for it hears that it is superseded, by ${name}; that it fails then does not count`, () => {
  const { layer, lines } = logged()
  return Effect.gen(function* () {
    const log: Array<string> = [], gate = yield* Deferred.make<void>(), { host } = yield* installed([fragile])
    yield* host.install(searching(log, gate, [A]), { onFailure: "report" })
    yield* settle
    expect(log).toEqual(["superseded false"])
    // The gate stays shut: without the signal this would never end.
    yield* Effect.exit(end(host))
    yield* settle
    expect(log).toEqual(["superseded false", "superseded true"])
    expect(yield* stateOf(host, "search")).toBe(leaves)
    // It is as it was meant to be: no reason to call anybody.
    expect(lines.filter((x) => x.includes("search did not start"))).toEqual([])
  }).pipe(Effect.provide(layer))
})

it.effect("BEH-BR-039: a build is not superseded while what it uses only drains, as that can be undone; nor by having reported itself broken, or once it is published", () => Effect.gen(function* () {
  const log: Array<string> = [], gate = yield* Deferred.make<void>(), held = yield* Deferred.make<void>(), { host } = yield* installed([service("a", A, [])])
  const holder = yield* fork(host.use(A, () => Deferred.await(held)))
  yield* host.install(searching(log, gate, [A]), { onFailure: "report" })
  const disabling = yield* fork(host.plugin("a").disable({ drain: "1 second" }))
  yield* settle
  expect(log).toEqual(["superseded false"])
  yield* pass("1 second")
  yield* Fiber.join(disabling)
  yield* Deferred.succeed(gate, undefined)
  yield* settle
  expect([log, yield* stateOf(host, "search")]).toEqual([["superseded false", "ready"], "active"])
  yield* Deferred.succeed(held, undefined)
  yield* Fiber.join(holder)

  const seen: Array<boolean> = []
  yield* host.install(Plugin.define({ id: "c", provides: { c: C } }, () => Effect.gen(function* () {
    const { reportFailure, superseded } = yield* Plugin.Runtime
    yield* reportFailure(Cause.fail("no route"))
    seen.push(yield* superseded)
    return { c: "c" }
  })), { onFailure: "report" })
  yield* settle
  expect([seen, yield* entry(host, "c")]).toMatchObject([[false], { state: "failed", failure: { message: "no route" } }])
}))

it.effect("BEH-BR-037, 039: in every moment that a build is overtaken, it either is published and what it left runs once, or it is not and none of that runs", () => Effect.gen(function* () {
  for (let steps = 0; steps < 60; steps++) {
    const log: Array<string> = [], gate = yield* Deferred.make<void>(), { host } = yield* installed([])
    const seen: Array<string> = []
    yield* Effect.forkChild(Stream.runForEach(host.events, (e) => Effect.sync(() => { if (e.type === "state-changed" && e.plugin.id === "search" && e.to === "active") seen.push("up") })), { startImmediately: true })
    yield* host.install(searching(log, gate), { onFailure: "report" })
    yield* settle
    yield* Deferred.succeed(gate, undefined)
    for (let i = 0; i < steps; i++) yield* Effect.yieldNow
    const disabling = yield* fork(host.plugin("search").disable())
    yield* settle
    yield* Fiber.join(disabling)
    const ready = log.filter((x) => x === "ready").length
    // A stop that comes right after the publication may end it before it has begun.
    expect(ready).toBeLessThanOrEqual(seen.length)
    expect([seen.length <= 1, yield* entry(host, "search")]).toMatchObject([true, { state: "disabled", ...id("search") }])
  }
}))
