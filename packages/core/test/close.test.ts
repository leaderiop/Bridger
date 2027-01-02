// The close of a host (BEH-BR-105 to 109), without one: the plugins are plain data, and only what the close itself decides is looked at.
import { expect } from "@effect/vitest"
import { Cause, Deferred, Duration, Effect, Exit, Fiber, type Scope } from "effect"
import type { CloseReport, HostEvent, HostSnapshot } from "../src/index.js"
import { makeClose, type Close } from "../src/Close.js"
import { leasing } from "../src/Lease.js"
import { become, runOf, type Registration } from "../src/Registration.js"
import { isClosing } from "../src/Resolver.js"
import { makeHandoffs } from "../src/Handoff.js"
import { nothingInjected } from "../src/Injection.js"
import { makeRevisions } from "../src/Revisions.js"
import { atOnce } from "../src/Scheduler.js"
import { makeStops } from "../src/Stops.js"
import { makeTransitions } from "../src/Transitions.js"
import { A, B, C, brief, fork, id, pass, settle, the } from "./support.js"
import { it, plants } from "./watched.js"
import { alone, origin, PUT, unlocked, world } from "./world.js"

const made = ({ endLists = () => Effect.void, onClose = () => Effect.void }: { readonly endLists?: (limit: Duration.Duration) => Effect.Effect<void>; readonly onClose?: (report: CloseReport) => Effect.Effect<void> } = {}) => Effect.gen(function* () {
  const { add, plugins, registry } = world(), log: Array<string> = [], limits = { cleanup: { each: Duration.seconds(30), share: Effect.never }, drainTimeout: Duration.seconds(5) }
  const revisions = yield* makeRevisions({
    hostId: "h", eventBuffer: 16, audit: undefined, complete: (w) => Effect.sync(() => { close.complete(w) }),
    snapshotAt: (revision): HostSnapshot => ({ hostId: "h", revision, plugins: [], availableServiceIds: [], realms: [], audit: { state: "unwired" } }),
    observe: (event: HostEvent) => Effect.sync(() => { log.push(`${event.revision} ${brief(event)}`) })
  })
  const transitions = makeTransitions({ registry, plugins, revision: revisions.current, redacted: (_tag, message) => ({ _tag, message }), follows: () => {} })
  const stops = makeStops({ registry, revisions, scheduler: atOnce, transitions, telemetry: { time: () => () => {} }, nextRecordId: Effect.undefined, ...limits, fulfil: () => Exit.void, handoffs: makeHandoffs({ registry, note: transitions.note, injection: nothingInjected, handoffTimeout: Duration.seconds(5) }) })
  const close: Close = makeClose({ registry, revisions, stops, audit: undefined, endLists, onClose: alone(onClose) })
  return { add, close, log, plugins, registry }
})
/** Holds a lease on the run of `r` until `gate` opens. */
const use = (r: Registration, gate: Deferred.Deferred<void>): Effect.Effect<unknown, never, Scope.Scope> =>
  Effect.andThen(Effect.forkScoped(leasing(() => ({ on: new Map([[the(runOf(r)), { of: { kind: "service" as const, id: "s" } }]]), use: (run) => run(Deferred.await(gate), Fiber.await) }))), settle)
const put = (r: Registration, standing: "waiting" | "leaked" | "cleaning") => { become(unlocked, r, PUT[standing](r)) }

it.effect("BEH-BR-105: all that the close does at once is one revision, the first in which the host closes", () => Effect.gen(function* () {
  const { add, close, log, registry } = yield* made(), gate = yield* Deferred.make<void>(), a = add("a", A)
  add("b", B)
  put(add("c", C), "waiting")
  yield* use(a, gate)
  const closing = yield* fork(close.shutdown(origin, "1 minute", false))
  yield* settle
  expect([isClosing(registry), close.reported()]).toEqual([true, undefined])
  expect(log.filter((x) => x.startsWith("1 "))).toEqual(["1 active>stopping a shutdown", "1 active>stopping b shutdown", "1 plugin-removed c"])
  yield* Deferred.succeed(gate, undefined)
  expect(yield* Fiber.join(closing)).toMatchObject({ value: { exit: { value: { stopped: [id("b"), id("a")], failed: [], forced: [] } } } })
  expect(log.at(-1)).toMatch(/ closed$/)
  expect(log.filter((x) => x.endsWith(" closed"))).toHaveLength(1)
}))

it.effect("BEH-BR-105, 107: the stops and what the lists still owe share one limit, which a call that joins does not change", () => Effect.gen(function* () {
  const left: Array<number> = [], { add, close } = yield* made({ endLists: (limit) => Effect.sync(() => { left.push(Duration.toMillis(limit)) }) }), gate = yield* Deferred.make<void>()
  yield* use(add("a", A), gate)
  const first = yield* fork(close.shutdown(origin, "20 seconds", false)), second = yield* fork(close.shutdown({ correlationId: "y", recordId: undefined }, "1 second", false))
  yield* pass("6 seconds")
  expect(second.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(gate, undefined)
  const { exit } = yield* Effect.flatten(Fiber.join(first))
  expect(left).toEqual([14_000])
  expect(exit).toMatchObject({ value: { forced: [], failed: [{ ...id("a"), cause: "drain", message: "1 still in use after 5000 ms (the application, which uses s)" }], durationMs: 6000 } })
  expect(yield* Effect.flatten(Fiber.join(second))).toEqual({ exit, how: { as: "joined", by: origin } })
}))

it.effect("BEH-BR-105, 109: the host has closed when nothing of it runs: a leak stays, a cleanup that runs again is waited for", () => Effect.gen(function* () {
  const { add, close, log, plugins, registry } = yield* made(), again = add("again", A)
  put(add("leak", B), "leaked")
  put(again, "cleaning")
  const closing = yield* fork(close.shutdown(origin, "1 minute", false))
  yield* settle
  expect([registry.life.state, log]).toEqual(["closing", []])
  // As a cleanup that dies ends: at rest, without a word to the others.
  const { status } = again
  if (status.state !== "failed" || status.phase !== "cleaning") throw new Error("it is not cleaned")
  put(again, "leaked")
  yield* Deferred.succeed(status.over, undefined)
  const { exit } = yield* Effect.flatten(Fiber.join(closing))
  expect(exit).toMatchObject({ value: { stopped: [], failed: [{ id: "again", cause: "cleanup" }, { id: "leak", cause: "cleanup" }] } })
  expect([registry.life.state, log, plugins.size]).toEqual(["closed", ["2 closed"], 2])
}))

it.effect("BEH-BR-108: whoever asked has the report before onClose ends, and the close is over after that, even if it dies", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<void>(), told: Array<CloseReport> = []
  const { close } = yield* made({ onClose: (report) => Effect.gen(function* () {
    told.push(report)
    yield* Deferred.await(gate)
    return yield* Effect.die("no")
  }) })
  const { exit } = yield* close.shutdown(origin, "1 minute", false), over = yield* fork(close.over)
  yield* settle
  expect([told, over.pollUnsafe()]).toEqual([[the(Exit.isSuccess(exit) ? exit.value : undefined)], undefined])
  expect(yield* the(close.reported())).toBe(told[0])
  yield* Deferred.succeed(gate, undefined)
  yield* settle
  expect(over.pollUnsafe()).toEqual(Exit.succeed(Exit.void))
}))

it.effect("BEH-BR-107: a close that dies tells whoever waits for the report, and is over", () => Effect.gen(function* () {
  yield* plants("defects")
  const { close } = yield* made({ endLists: () => Effect.die("broken") }), { exit } = yield* close.shutdown(origin, "1 minute", false)
  expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBe("broken")
  yield* close.over
}))
