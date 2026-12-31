// One value that changes for everybody at once (references/core behaviour 20).
import { setFlagsFromString } from "node:v8"
import { runInNewContext } from "node:vm"
import { expect } from "@effect/vitest"
import { Arbitrary, Context, Deferred, Effect, Exit, Fiber, Layer, Schema, Scope, Stream } from "effect"
import { Generation, Plugin } from "../src/index.js"
import { A, closable, errorOf, failureOf, fork, id, installed, logged, matching, pass, settle, states, based } from "./support.js"
import { it } from "./watched.js"

type Gen<X = string> = Generation.Generation<X>
/** Uses the current value until `open` is done, and logs how that ended. */
const using = (generation: Gen, open: Deferred.Deferred<void>, log: Array<string> = []) =>
  fork(generation.use((value) => Effect.as(Deferred.await(open), value).pipe(Effect.onExit((exit) => Effect.sync(() => { log.push(`${value} ${Exit.isSuccess(exit) ? "done" : "interrupted"}`) })))))
const collect = <X>(stream: Stream.Stream<X>) => Effect.gen(function* () {
  const seen: Array<X> = [], fiber = yield* fork(Stream.runForEach(stream, (x) => Effect.sync(() => { seen.push(x) })))
  return { seen, fiber }
})
/** With the scope that it lives in. */
const made = (options?: Generation.GenerationOptions) => Effect.gen(function* () {
  const scope = yield* Scope.make()
  return { generation: yield* Scope.provide(Generation.make("one", options), scope), close: Scope.close(scope, Exit.void) }
})

it.effect("BEH-BR-170, 172: a new value is for new callers; who has the old one keeps it", () => Effect.gen(function* () {
  const { generation } = yield* made(), open = yield* Deferred.make<void>()
  expect(yield* generation.current).toEqual({ revision: 0, open: true })
  const old = yield* using(generation, open)
  yield* Effect.scoped(Effect.gen(function* () {
    const lease = yield* generation.acquire, retired = yield* generation.publish("two")
    expect([lease, retired.value, yield* retired.holders]).toEqual([{ value: "one", revision: 0 }, "one", 2])
    expect(yield* generation.current).toEqual({ revision: 1, open: true })
    expect(yield* generation.use(Effect.succeed)).toBe("two")
    expect(yield* Effect.scoped(generation.acquire)).toEqual({ value: "two", revision: 1 })
    const drained = yield* fork(retired.drained)
    yield* Deferred.succeed(open, undefined)
    expect(yield* Fiber.join(old)).toEqual(Exit.succeed("one"))
    yield* settle
    expect([yield* retired.holders, drained.pollUnsafe()]).toEqual([1, undefined])
  }))
}))

it.effect("BEH-BR-169, 170: publishing at the same time gives each its own revision and its own old value", () => Effect.gen(function* () {
  const { generation } = yield* made()
  const retired = yield* Effect.forEach(["two", "three", "four"], generation.publish, { concurrency: "unbounded" })
  expect(retired.map(({ value }) => value).concat(yield* generation.use(Effect.succeed)).sort()).toEqual(["four", "one", "three", "two"])
  expect((yield* generation.current).revision).toBe(3)
}))

it.effect("BEH-BR-171: closed, it refuses new callers and leaves the others; publishing does not open it", () => Effect.gen(function* () {
  const { generation } = yield* made({ name: "model" }), open = yield* Deferred.make<void>(), user = yield* using(generation, open)
  yield* generation.closeAdmission
  yield* generation.closeAdmission
  yield* generation.publish("two")
  expect(yield* generation.current).toEqual({ revision: 1, open: false })
  for (const call of [generation.use(Effect.succeed), Effect.scoped(generation.acquire)]) expect(yield* errorOf(call)).toMatchObject({ _tag: "AdmissionClosed", name: "model" })
  yield* Deferred.succeed(open, undefined)
  expect(yield* Fiber.join(user)).toEqual(Exit.succeed("one"))
  yield* generation.reopenAdmission
  expect(yield* generation.use(Effect.succeed)).toBe("two")
}))

it.effect("BEH-BR-170: a subscriber gets what there is, then each change, of admission too, until the generation ends", () => Effect.gen(function* () {
  const { close, generation } = yield* made(), { fiber, seen } = yield* collect(generation.changes)
  for (const change of [generation.publish("two"), generation.closeAdmission, generation.closeAdmission, generation.reopenAdmission, generation.reopenAdmission]) { yield* change; yield* settle }
  yield* close
  yield* Fiber.join(fiber)
  expect(seen.map(({ open, revision, value }) => `${revision} ${value} ${open}`)).toEqual(["0 one true", "1 two true", "1 two false", "1 two true", "1 two false"])
}))

it.effect("BEH-BR-170: whoever sees a revision and then acquires gets that one, or a later one", () => Effect.gen(function* () {
  const { close, generation } = yield* made(), pairs: Array<readonly [number, number]> = []
  const reading = yield* fork(Stream.runForEach(generation.changes, ({ open, revision }) => open ? Effect.map(Effect.scoped(generation.acquire), (lease) => { pairs.push([revision, lease.revision]) }) : Effect.void))
  for (let i = 0; i < 20; i++) { yield* generation.publish(`v${i}`); if (i % 3 === 0) yield* Effect.yieldNow }
  yield* settle
  yield* close
  yield* Fiber.join(reading)
  expect(pairs.length).toBeGreaterThan(1)
  expect(pairs.filter(([seen, got]) => got < seen)).toEqual([])
}))

it.effect("BEH-BR-173: a drain waits so long and says how many are left, and can be called again", () => Effect.gen(function* () {
  const { generation } = yield* made({ name: "model", drainTimeout: "5 seconds" }), open = yield* Deferred.make<void>(), user = yield* using(generation, open)
  const current = yield* fork(generation.awaitDrained({ timeout: "1 second" }))
  yield* pass("1 second")
  expect(failureOf(yield* Fiber.join(current))).toMatchObject({ _tag: "GenerationDrainTimeout", name: "model", leases: 1 })
  expect(yield* generation.current).toEqual({ revision: 0, open: true })
  const retired = yield* generation.publish("two"), first = yield* fork(retired.drain())
  yield* pass("4 seconds")
  expect(first.pollUnsafe()).toBeUndefined()
  yield* pass("1 second")
  expect(failureOf(yield* Fiber.join(first))).toMatchObject({ _tag: "GenerationDrainTimeout", leases: 1 })
  expect(failureOf(yield* Fiber.join(first))).not.toHaveProperty("realm", expect.any(String))
  const second = yield* fork(retired.drain({ timeout: "1 hour" }))
  yield* Deferred.succeed(open, undefined)
  expect([yield* Fiber.join(second), yield* Fiber.join(user)]).toEqual([Exit.void, Exit.succeed("one")])
  yield* retired.drain({ timeout: 0 })
  yield* retired.drained
  // Those of the new value are nobody's business here.
  yield* Effect.scoped(Effect.andThen(generation.acquire, retired.drain({ timeout: 0 })))
}))

it.effect("BEH-BR-173: a drain never fails for want of nobody, when the last holder ends as the time is up", () => Effect.gen(function* () {
  for (const isDrainFirst of [true, false]) for (const turns of Array.from({ length: 25 }, (_, i) => i)) {
    const { generation } = yield* made(), using = generation.use(() => Effect.andThen(Effect.sleep("1 second"), Effect.forEach(Array.from({ length: turns }), () => Effect.yieldNow)))
    const user = isDrainFirst ? undefined : yield* fork(using), open = yield* Deferred.make<void>(), other = yield* fork(generation.use(() => Effect.andThen(Deferred.await(open), Effect.sleep("1 second"))))
    const retired = yield* generation.publish("two"), draining = yield* fork(retired.drain({ timeout: "1 second" }))
    yield* Deferred.succeed(open, undefined)
    yield* pass("1 second")
    expect(failureOf(yield* Fiber.join(draining))).not.toMatchObject({ leases: 0 })
    if (user) yield* Fiber.join(user)
    yield* Fiber.join(other)
  }
}))

it.effect("BEH-BR-173: without a limit only when that is said", () => Effect.gen(function* () {
  const { generation } = yield* made({ drainTimeout: "forever" }), open = yield* Deferred.make<void>(), user = yield* using(generation, open)
  expect(failureOf(yield* Effect.exit(generation.awaitDrained({ timeout: Infinity })))).toMatchObject({ message: matching(/finite timeout/) })
  expect(failureOf(yield* Effect.exit(Generation.make("x", { drainTimeout: 0 })))).toMatchObject({ message: matching(/generation generation: drainTimeout must be/) })
  const waiting = yield* fork(generation.awaitDrained())
  yield* pass("30 days")
  expect(waiting.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(open, undefined)
  yield* Fiber.join(waiting)
  yield* Fiber.join(user)
}))

it.effect("BEH-BR-174: forced, it interrupts callbacks and the fibers that acquired, waits for their finalizers, and tells of it", () => Effect.gen(function* () {
  const { layer, lines } = logged()
  yield* Effect.gen(function* () {
    const { generation } = yield* made({ name: "model", drainTimeout: "5 seconds" }), open = yield* Deferred.make<void>(), log: Array<string> = [], notices = yield* collect(generation.revocations)
    const user = yield* using(generation, open, log)
    const holder = yield* fork(Effect.scoped(Effect.andThen(generation.acquire, Effect.onInterrupt(Effect.never, () => Effect.andThen(Effect.sleep("1 second"), Effect.sync(() => { log.push("holder ended") }))))))
    const retired = yield* generation.publish("two"), newer = yield* using(generation, open, log), draining = yield* fork(retired.drain({ force: true }))
    yield* pass("5 seconds")
    expect([draining.pollUnsafe(), notices.seen, yield* retired.holders]).toEqual([undefined, [], 1])
    yield* pass("1 second")
    expect(yield* Fiber.join(draining)).toEqual(Exit.void)
    expect(log).toEqual(["one interrupted", "holder ended"])
    expect(failureOf(yield* Fiber.join(user))).toMatchObject({ _tag: "LeaseRevoked", of: { kind: "generation", id: "model" } })
    expect(Exit.hasInterrupts(yield* Fiber.await(holder))).toBe(true)
    expect(notices.seen).toEqual([{ generation: "model", revision: 0, leases: 2, stuck: 0, at: "1970-01-01T00:00:06.000Z", seq: 1 }])
    // Only that value: who has the new one goes on.
    expect(newer.pollUnsafe()).toBeUndefined()
    yield* Deferred.succeed(open, undefined)
    yield* Fiber.join(newer)
  }).pipe(Effect.provide(layer))
  expect(lines).toEqual(["Warn Bridger: generation model: revision 0 was taken back from 2 that held it"])
}))

it.effect("BEH-BR-172: a value acquired for a scope that outlives the fiber is given back when it is taken back", () => Effect.gen(function* () {
  const { generation } = yield* made({ drainTimeout: "1 second" }), scope = yield* Scope.make()
  yield* fork(Effect.andThen(Scope.provide(generation.acquire, scope), Effect.never))
  const retired = yield* generation.publish("two"), draining = yield* fork(retired.drain({ force: true }))
  yield* pass("1 second")
  expect([yield* Fiber.join(draining), yield* retired.holders]).toEqual([Exit.void, 0])
  yield* Scope.close(scope, Exit.void)
}))

it.effect("BEH-BR-173, 174: a forced drain that finalizers hold up fails at `revokeTimeout`, and so does a second one", () => Effect.gen(function* () {
  const { generation } = yield* made({ name: "model", revokeTimeout: "2 seconds" }), open = yield* Deferred.make<void>(), notices = yield* collect(generation.revocations)
  const user = yield* fork(generation.use(() => Effect.onInterrupt(Effect.never, () => Deferred.await(open)))), retired = yield* generation.publish("two")
  for (let i = 0; i < 2; i++) {
    const draining = yield* fork(retired.drain({ timeout: 0, force: true }))
    yield* pass("2 seconds")
    expect(failureOf(yield* Fiber.join(draining))).toMatchObject({ _tag: "GenerationDrainTimeout", name: "model", leases: 1 })
  }
  expect(notices.seen).toMatchObject([{ leases: 1, stuck: 1 }])
  yield* Deferred.succeed(open, undefined)
  yield* Fiber.join(user)
  yield* retired.drain({ timeout: 0 })
}))

it.effect("BEH-BR-174: a caller that gives up while others are interrupted still has them told of", () => Effect.gen(function* () {
  const { generation } = yield* made(), notices = yield* collect(generation.revocations)
  const user = yield* fork(generation.use(() => Effect.onInterrupt(Effect.never, () => Effect.sleep("1 second")))), retired = yield* generation.publish("two")
  const draining = yield* Effect.forkChild(retired.drain({ timeout: 0, force: true }))
  yield* settle
  const interrupting = yield* fork(Fiber.interrupt(draining))
  yield* pass("1 second")
  yield* Fiber.join(interrupting)
  yield* Fiber.join(user)
  expect(notices.seen).toMatchObject([{ leases: 1, stuck: 0 }])
}))

it.effect("BEH-BR-169, 175: when it ends, it admits nobody and drains each value on its own, by force at the limit, and only then ends the notices", () => Effect.gen(function* () {
  const { close, generation } = yield* made({ drainTimeout: "5 seconds" }), open = yield* Deferred.make<void>(), never = yield* Deferred.make<void>(), log: Array<string> = [], notices = yield* collect(generation.revocations)
  const users = [yield* using(generation, never, log)]
  yield* generation.publish("two")
  users.push(yield* using(generation, open, log))
  yield* generation.publish("three")
  users.push(yield* using(generation, never, log))
  const closing = yield* fork(close)
  expect(yield* errorOf(generation.use(Effect.succeed))).toMatchObject({ _tag: "AdmissionClosed" })
  yield* generation.reopenAdmission
  expect((yield* generation.current).open).toBe(false)
  yield* Deferred.succeed(open, undefined)
  yield* pass("5 seconds")
  yield* Fiber.join(closing)
  yield* Fiber.join(notices.fiber)
  yield* Effect.forEach(users, Fiber.join)
  expect([log[0], new Set(log)]).toEqual(["two done", new Set(["two done", "one interrupted", "three interrupted"])])
  expect([notices.seen.map(({ seq }) => seq), new Set(notices.seen.map(({ revision }) => revision))]).toEqual([[1, 2], new Set([0, 2])])
}))

it.effect("BEH-BR-175: it keeps nothing of a value that nobody holds, but at most the last for a subscriber who does not take what is new", () => Effect.gen(function* () {
  setFlagsFromString("--expose_gc")
  const collectGarbage: unknown = runInNewContext("gc")
  for (const isWatched of [false, true]) {
    const scope = yield* Scope.make(), generation = yield* Scope.provide(Generation.make({ n: 0 }), scope), refs: Array<WeakRef<object>> = []
    const watching = yield* fork(isWatched ? Stream.runForEach(generation.changes, () => Effect.never) : Effect.void)
    for (let n = 1; n <= 6; n++) {
      yield* generation.use((value) => Effect.sync(() => { refs.push(new WeakRef(value)) }))
      const held = yield* fork(Effect.scoped(Effect.andThen(generation.acquire, Effect.sleep("1 second"))))
      yield* generation.publish({ n })
      yield* pass("1 second")
      yield* Fiber.join(held)
    }
    yield* Effect.promise(() => new Promise((done) => { setTimeout(done, 20) }))
    if (typeof collectGarbage === "function") Reflect.apply(collectGarbage, undefined, [])
    // The last one replaced may be on the stack of this very loop. The first is with the subscriber.
    expect(refs.map((x) => x.deref() !== undefined).slice(1, -1)).toEqual([false, false, false, false])
    yield* Fiber.interrupt(watching)
    yield* Scope.close(scope, Exit.void)
  }
}))

// ---- with a host
class Model extends Context.Service<Model, Gen>()("test/Model") {}
const coordinator = Plugin.fromLayer({ id: "models", requires: [], provides: [Model] }, () => Layer.effect(Model, Generation.make("one", { name: "model", drainTimeout: "1 second" })))

it.effect("BEH-BR-169, 174: only the plugin that made it changes it, or the application; its notices name that plugin", () => Effect.gen(function* () {
  const tried: Array<unknown> = []
  const { close, host } = yield* installed([coordinator, Plugin.fromLayer({ id: "other", requires: [Model], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
    const model = yield* Model
    for (const change of [model.publish("mine"), model.closeAdmission, model.reopenAdmission]) tried.push(failureOf(yield* Effect.exit(change)))
    expect(Object.keys(model.view).sort()).toEqual(["acquire", "changes", "current", "use"])
    tried.push(yield* model.use(Effect.succeed))
  })))])
  expect(states(yield* host.snapshot)).toEqual({ models: "active", other: "active" })
  const refused = { message: "generation model: plugin other is not its owner" }
  expect(tried).toMatchObject([refused, refused, refused, "one"])
  const model = yield* host.use(Model, Effect.succeed), notices = yield* collect(model.revocations), never = yield* Deferred.make<void>()
  const user = yield* using(model, never), retired = yield* model.publish("two"), draining = yield* fork(retired.drain({ force: true }))
  yield* pass("1 second")
  yield* Fiber.join(draining)
  yield* Fiber.join(user)
  expect(notices.seen).toMatchObject([{ generation: "model", owner: id("models"), revision: 0 }])
  yield* close
}))

it.effect("BEH-BR-169: a plugin may change its own, and nobody but the application one that the application made", () => Effect.gen(function* () {
  const { generation } = yield* made(), { host } = yield* closable({ base: based(Model, generation) }), log: Array<string> = []
  yield* host.install(Plugin.fromLayer({ id: "own", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
    const mine = yield* Generation.make("one")
    yield* mine.closeAdmission
    yield* mine.publish("two")
    yield* mine.reopenAdmission
    log.push(yield* mine.use(Effect.succeed))
  }))))
  yield* host.install(Plugin.fromLayer({ id: "foreign", requires: [Model], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Model, (model) => model.publish("mine")))), { onFailure: "report" })
  expect(states(yield* host.awaitIdle())).toEqual({ own: "active", foreign: "failed" })
  expect([log, (yield* generation.current).revision]).toEqual([["two"], 0])
}))

it.effect("BEH-BR-176: publish, drain by force, remove: nobody meets the plugin's resource after it is closed", () => Effect.gen(function* () {
  let closed = false
  const log: Array<string> = [], { host } = yield* installed([Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.acquireRelease(Effect.succeed("a"), () => Effect.sync(() => { closed = true }))))])
  const { generation } = yield* made({ drainTimeout: "1 second" }), user = yield* fork(generation.use(() => Effect.onInterrupt(Effect.never, () => Effect.sync(() => { log.push(closed ? "closed" : "open") }))))
  const retired = yield* generation.publish("without a"), changing = yield* fork(Effect.andThen(retired.drain({ force: true }), host.plugin("a").remove()))
  yield* pass("1 second")
  yield* Fiber.join(changing)
  yield* Fiber.join(user)
  expect([log, closed]).toEqual([["open"], true])
}))

const Step = Schema.Struct({ op: Schema.Literals(["use", "acquire", "end", "publish", "close", "open", "drain", "force"]), at: Schema.Literals([0, 1, 2, 3]) })
it.effect.prop("BEH-BR-170, 173, 175: every holder keeps the value that it got, and each value counts its own", [Arbitrary.array(Arbitrary.schema(Step), { maxLength: 24 })], ([script]) => Effect.gen(function* () {
  const { close, generation } = yield* made(), model = { open: true, revision: 0 }
  const held: Array<{ readonly revision: number; readonly gate: Deferred.Deferred<void>; readonly fiber: Fiber.Fiber<Exit.Exit<unknown, unknown>> }> = [], retired: Array<Generation.Retired<string>> = []
  for (const { at, op } of script) {
    const gate = yield* Deferred.make<void>()
    switch (op) {
      case "use": case "acquire": {
        const fiber = yield* fork(op === "use" ? generation.use((value) => Effect.as(Deferred.await(gate), value)) : Effect.scoped(Effect.flatMap(generation.acquire, ({ value }) => Effect.as(Deferred.await(gate), value))))
        if (model.open) held.push({ revision: model.revision, gate, fiber })
        else expect(failureOf(yield* Fiber.join(fiber))).toMatchObject({ _tag: "AdmissionClosed" })
        break
      }
      case "end": {
        const [one] = held.splice(at, 1)
        if (!one) break
        yield* Deferred.succeed(one.gate, undefined)
        expect(yield* Fiber.join(one.fiber)).toEqual(Exit.succeed(one.revision === 0 ? "one" : `v${one.revision}`))
        break
      }
      case "publish": retired.push(yield* generation.publish(`v${++model.revision}`)); break
      case "close": yield* generation.closeAdmission; model.open = false; break
      case "open": yield* generation.reopenAdmission; model.open = true; break
      case "drain": case "force": {
        const old = retired[at]
        if (!old) break
        const count = held.filter((x) => x.revision === at).length, exit = yield* Fiber.join(yield* fork(old.drain({ timeout: 0, force: op === "force" })))
        if (op === "drain" && count > 0) { expect(failureOf(exit)).toMatchObject({ _tag: "GenerationDrainTimeout", leases: count }); break }
        expect(exit).toEqual(Exit.void)
        for (const one of held.filter((x) => x.revision === at)) { yield* Fiber.await(one.fiber); held.splice(held.indexOf(one), 1) }
      }
    }
    for (const [revision, old] of retired.entries()) expect(yield* old.holders).toBe(held.filter((x) => x.revision === revision).length)
  }
  for (const { gate } of held) yield* Deferred.succeed(gate, undefined)
  for (const { fiber } of held) yield* Fiber.join(fiber)
  yield* close
}), { arbitrary: { runs: 80, size: 24 } })
