// How long a dispatch waits for a listener that does not end, and what becomes of that one (references/core BEH-BR-140, 142, 143; BEH-BR-291).
import { expect } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber, Option } from "effect"
import { Annotation, Bridger, Event, type EventBus, Plugin } from "../src/index.js"
import { closable, failureOf, fork, pass, recorder, settle, the } from "./support.js"
import { it, plants } from "./watched.js"

const timeout = "5 seconds"
const All = Event.parallel<number, string>("test/all", { timeout }), First = Event.parallel<number, string, string>("test/first", { timeout, failure: "fail-fast" })
const Rule = Event.check<number>("test/rule", { timeout }), Question = Event.ask<number, string>("test/question", { timeout }), Step = Event.waterfall<number, string>("test/step", { timeout })

/** Ends with `gate`, and with nothing else. */
const stuck = (gate: Deferred.Deferred<void>) => Effect.uninterruptible(Deferred.await(gate))
/** A plugin that does `listen` while it builds, and the bus. */
const asking = (listen: (events: EventBus) => ReturnType<EventBus["on"]>, options: Bridger.BridgerOptions = {}) => Effect.gen(function* () {
  const { host } = yield* closable(options)
  yield* host.install(Plugin.define({ id: "slow", requires: [Bridger.Events], listens: [Rule] }, () => Effect.flatMap(Bridger.Events, listen)))
  return { host, events: yield* host.use(Bridger.Events, Effect.succeed) }
})
const late = (event: string) => `event ${event}: a listener of slow took more than 5s for itself`
const messageOf = (call: Fiber.Fiber<Exit.Exit<unknown, unknown>>) => Effect.map(Fiber.join(call), (exit) => { const error = failureOf(exit); return error instanceof Error ? error.message : error })

interface Way {
  readonly listen: (work: Effect.Effect<void>) => (events: EventBus) => ReturnType<EventBus["on"]>
  readonly ask: (events: EventBus, acts: Effect.Effect<void>) => Effect.Effect<unknown, unknown>
}
/** What each way to wait does with a listener that runs `work`. `acts` is what is done when it lets pass. */
const ways: Readonly<Record<string, Way>> = {
  "test/all": { listen: (work) => (events) => events.on(All, () => Effect.as(work, "x")), ask: (events, acts) => Effect.andThen(events.parallel(All, 1), acts) },
  "test/first": { listen: (work) => (events) => events.on(First, () => Effect.as(work, "x")), ask: (events, acts) => Effect.andThen(events.parallel(First, 1), acts) },
  "test/rule": { listen: (work) => (events) => events.on(Rule, () => work), ask: (events, acts) => Effect.andThen(events.check(Rule, 1), acts) },
  "test/question": { listen: (work) => (events) => events.on(Question, () => Effect.as(work, Option.some("x"))), ask: (events, acts) => Effect.andThen(events.ask(Question, 1), acts) },
  "test/step": { listen: (work) => (events) => events.around(Step, (_, next) => Effect.uninterruptibleMask((restore) => Effect.andThen(restore(work), next))), ask: (events, acts) => events.waterfall(Step, 1)(Effect.as(acts, "done")) }
}

for (const [id, { ask, listen }] of Object.entries(ways)) {
  it.effect(`BEH-BR-142: a listener of ${id} that hangs ends the dispatch with a defect that names it, and lets nothing pass`, () => Effect.gen(function* () {
    const { events, host } = yield* asking(listen(Effect.never)), seen = yield* recorder(host)
    let acted = 0
    const call = yield* fork(ask(events, Effect.sync(() => { acted++ })))
    yield* pass("4999 millis")
    expect(call.pollUnsafe()).toBeUndefined()
    yield* pass("1 millis")
    expect(yield* messageOf(call)).toBe(late(id))
    expect(acted).toBe(0)
    expect(seen.flatMap((e) => e.type === "listener-failed" ? [[e.plugin?.id, e.message]] : [])).toEqual([["slow", late(id)]])
  }))

  it.effect(`BEH-BR-142: one of ${id} that ignores its interruption holds the dispatcher for a second more, and its plugin until it ends; nothing passes then either`, () => Effect.gen(function* () {
    const gate = yield* Deferred.make<void>(), { events, host } = yield* asking(listen(stuck(gate)))
    let acted = 0
    const call = yield* fork(ask(events, Effect.sync(() => { acted++ })))
    yield* pass("5999 millis")
    expect(call.pollUnsafe()).toBeUndefined()
    yield* pass("1 millis")
    expect(yield* messageOf(call)).toBe(late(id))
    const removing = yield* fork(host.plugin("slow").remove())
    yield* pass("1 second")
    expect(removing.pollUnsafe()).toBeUndefined()
    yield* Deferred.succeed(gate, undefined)
    expect(Exit.isSuccess(yield* Fiber.join(removing))).toBe(true)
    expect(acted).toBe(0)
  }))

  it.effect(`BEH-BR-142: whoever dispatches ${id} gets free a second after its own interruption`, () => Effect.gen(function* () {
    const gate = yield* Deferred.make<void>(), { events } = yield* asking(listen(stuck(gate)))
    const call = yield* fork(Effect.timeout(ask(events, Effect.void), "1 second"))
    yield* pass("1999 millis")
    expect(call.pollUnsafe()).toBeUndefined()
    yield* pass("1 millis")
    expect(failureOf(yield* Fiber.join(call))).toMatchObject({ _tag: "TimeoutError" })
    yield* Deferred.succeed(gate, undefined)
  }))

  it.effect(`BEH-BR-142: once as many calls of one listener of ${id} are left behind as may be, no other begins until one of them ends, and nothing passes`, () => Effect.gen(function* () {
    const gates = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    let begun = 0, acted = 0
    const { events, host } = yield* asking(listen(Effect.suspend(() => { const gate = gates[begun++]; return gate ? stuck(gate) : Effect.void })), { limits: { listenerConcurrency: 2 } })
    const call = ask(events, Effect.sync(() => { acted++ }))
    // One that times out, and one whose dispatcher is interrupted.
    yield* fork(call)
    yield* pass("6 seconds")
    yield* fork(Effect.timeout(call, "1 second"))
    yield* pass("2 seconds")
    expect(begun).toBe(2)
    // The fiber of `forEach` has died before the dispatcher waits for it. It reads how that went all the same.
    if (id === "test/first") yield* plants("defects")
    for (const _ of [1, 2, 3]) expect(String(failureOf(yield* Effect.exit(call)))).toContain(`event ${id}: a listener of slow is not called: 2 calls or more that were given up still run`)
    expect([begun, acted]).toEqual([2, 0])
    yield* Deferred.succeed(the(gates[0]), undefined)
    yield* settle
    expect(Exit.isSuccess(yield* Effect.exit(call))).toBe(true)
    expect([begun, acted]).toEqual([3, 1])
    yield* Deferred.succeed(the(gates[1]), undefined)
    yield* host.plugin("slow").remove()
  }))
}

it.effect("BEH-BR-142: calls left behind of one listener do not count for another, nor for the same one once it is registered again", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<void>(), { events } = yield* asking((events) => events.on(Rule, () => Effect.void), { limits: { listenerConcurrency: 1 } })
  yield* fork(Effect.scoped(Effect.andThen(events.on(All, () => Effect.as(stuck(gate), "x")), Effect.andThen(Effect.exit(events.parallel(All, 1)), events.parallel(All, 1)))))
  yield* pass("6 seconds")
  yield* Effect.scoped(Effect.andThen(events.on(First, () => Effect.succeed("y")), Effect.map(events.parallel(First, 1), (all) => { expect(all).toEqual(["y"]) })))
  yield* events.check(Rule, 1)
  yield* Deferred.succeed(gate, undefined)
}))

it.effect("BEH-BR-142: one with too many calls left behind that has to go before its turn is told of as gone, as any other", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<void>(), turn = yield* Deferred.make<void>()
  const { events, host } = yield* asking((events) => events.on(Question, () => Effect.as(stuck(gate), Option.some("slow"))), { limits: { listenerConcurrency: 1 } })
  yield* fork(events.ask(Question, 1))
  yield* pass("6 seconds")
  yield* Effect.scoped(Effect.gen(function* () {
    yield* events.on(Question, () => Effect.as(Deferred.await(turn), Option.none()), { prepend: true })
    const call = yield* fork(events.ask(Question, 1))
    yield* settle
    const removing = yield* fork(host.plugin("slow").remove())
    yield* settle
    yield* Deferred.succeed(turn, undefined)
    expect(yield* messageOf(call)).toBe("a listener of test/question was removed during the dispatch")
    yield* Deferred.succeed(gate, undefined)
    yield* Fiber.join(removing)
  }))
}))

it.effect("BEH-BR-143: the time inside `next` is not that of the listener, and the operation is never left behind", () => Effect.gen(function* () {
  const { events } = yield* asking((events) => events.around(Step, (_, next) => Effect.tap(next, () => Effect.sleep("4 seconds"))))
  const slowly = events.waterfall(Step, 1)(Effect.uninterruptible(Effect.as(Effect.sleep("1 minute"), "done")))
  const call = yield* fork(slowly)
  yield* pass("64 seconds")
  expect(yield* Fiber.join(call)).toEqual(Exit.succeed("done"))
  const interrupted = yield* fork(Effect.timeout(slowly, "1 second"))
  yield* pass("59 seconds")
  expect(interrupted.pollUnsafe()).toBeUndefined()
  yield* pass("1 second")
  expect(failureOf(yield* Fiber.join(interrupted))).toMatchObject({ _tag: "TimeoutError" })
}))

it.effect("BEH-BR-143: a listener that is left behind before its `next` does not run the operation once nobody waits for it", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<void>(), log: Array<string> = []
  const { events } = yield* asking((events) => events.around(Step, (_, next) => Effect.uninterruptible(Effect.andThen(Deferred.await(gate), Effect.onExit(next, () => Effect.sync(() => { log.push("went on") }))))))
  const call = yield* fork(events.waterfall(Step, 1)(Effect.sync(() => { log.push("posted"); return "done" })))
  yield* pass("6 seconds")
  expect(yield* messageOf(call)).toBe(late("test/step"))
  yield* Deferred.succeed(gate, undefined)
  yield* pass("1 second")
  expect(log).toEqual(["went on"])
}))

it.effect("BEH-BR-142: each listener has the whole time, and the others of a `parallel` still end", () => Effect.gen(function* () {
  const { events } = yield* asking((events) => events.on(All, () => Effect.never)), ended: Array<string> = []
  yield* Effect.scoped(Effect.gen(function* () {
    yield* events.on(All, () => Effect.as(Effect.sleep("4 seconds"), "x").pipe(Effect.tap(() => Effect.sync(() => { ended.push("other") }))))
    for (const _ of [1, 2]) yield* events.on(Question, () => Effect.as(Effect.sleep("4 seconds"), Option.none()))
    const all = yield* fork(events.parallel(All, 1))
    yield* pass("5 seconds")
    expect(yield* messageOf(all)).toBe(late("test/all"))
    expect(ended).toEqual(["other"])
    const question = yield* fork(events.ask(Question, 1))
    yield* pass("8 seconds")
    expect(yield* Fiber.join(question)).toEqual(Exit.succeed(Option.none()))
  }))
}))

it.effect("BEH-BR-291: an earlier deadline of the dispatcher counts instead, and one that is past asks nobody", () => Effect.gen(function* () {
  let asked = 0
  const { events } = yield* asking((events) => events.on(Rule, () => Effect.andThen(Effect.sync(() => { asked++ }), Effect.never)))
  const check = (at: number) => events.check(Rule, 1).pipe(Annotation.add(Annotation.Deadline, { at }))
  const call = yield* fork(check(2000))
  yield* pass("2 seconds")
  expect(yield* messageOf(call)).toBe("event test/rule: a listener of slow took more than 2s for itself")
  expect(String(failureOf(yield* Effect.exit(check(1000))))).toContain("a listener of slow took more than 0")
  expect(asked).toBe(1)
}))

it("BEH-BR-138: a timeout ends, and an `emit` has none", () => {
  for (const wrong of [0, Infinity]) expect(() => Event.check("test/wrong", { timeout: wrong })).toThrow("event test/wrong: timeout must be a positive finite duration")
  // @ts-expect-error nobody waits for its listeners
  expect(() => Event.emit<number>("test/wrong", { timeout })).toThrow('"timeout"')
})
