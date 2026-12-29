// How a stop waits, parks and is taken over (BEH-BR-074, 079, 080; ADR-BR-038), without a host: the plugins are plain data, and what an operation wants is only noted.
import { expect } from "@effect/vitest"
import { Deferred, Duration, Effect, Exit, Fiber, Option, type Scope } from "effect"
import { TestClock } from "effect/testing"
import { DrainTimeout, Superseded, type HostEvent, type HostSnapshot } from "../src/index.js"
import { leasing } from "../src/Lease.js"
import { pendingOf, runOf, type Drive, type Flight, type Registration, type Request } from "../src/Registration.js"
import { makeRevisions } from "../src/Revisions.js"
import { makeStops } from "../src/Stops.js"
import { makeTransitions } from "../src/Transitions.js"
import { A, B, brief, id, pass, settle, the } from "./support.js"
import { it } from "./watched.js"
import { drive, flight, world } from "./world.js"

const made = Effect.gen(function* () {
  const { add, plugins, registry } = world(), log: Array<string> = []
  const revisions = yield* makeRevisions({
    hostId: "h", eventBuffer: 16, audit: undefined, complete: () => Effect.void,
    snapshotAt: (revision): HostSnapshot => ({ hostId: "h", revision, plugins: [], availableServiceIds: [], realms: [], audit: { state: "unwired" } }),
    observe: (event: HostEvent) => Effect.sync(() => { log.push(brief(event)) })
  })
  const transitions = makeTransitions({ registry, plugins, revision: revisions.current, redacted: (_tag, message) => ({ _tag, message }), follows: () => {} })
  const stops = makeStops({
    registry, revisions, transitions, telemetry: { time: () => () => {} }, closeBegun: Effect.never, nextRecordId: Effect.undefined, drainTimeout: Duration.seconds(30), closeTimeout: Duration.seconds(30),
    fulfil: (w, r, { kind }) => {
      log.push(`${r.def.id} ${kind}`)
      transitions.move(w, r, { state: "disabled" }, { trigger: "operator" })
      return Exit.void
    }
  })
  const asked = (r: Registration, request: Request, limit: Duration.Input, more: Partial<Drive> = {}): Flight => flight(r, request, { ...drive(), expiry: Effect.sleep(limit), ...more })
  /** Begins what the operation asks of a plugin that runs. */
  const begin = (r: Registration, of: Flight) => Effect.andThen(revisions.commit((w) => Effect.sync(() => {
    if (r.status.state !== "active") throw new Error("it does not run")
    stops.beginStop(w, r, r.status, of, false, { trigger: "operator" })
  })), settle)
  return { add, asked, begin, stops, log, revisions }
})
/** Holds a lease on the run of `r` until `gate` opens. */
const use = (r: Registration, gate: Deferred.Deferred<void>): Effect.Effect<Fiber.Fiber<unknown, unknown>, never, Scope.Scope> =>
  Effect.tap(Effect.forkScoped(leasing(() => ({ on: new Map([[the(runOf(r)), { serviceId: "s" }]]), use: (run) => run(Deferred.await(gate), Fiber.await) }))), settle)
const phaseOf = ({ status }: Registration) => "phase" in status ? status.phase : status.state
/** What the callers of an operation have got so far. */
const answer = ({ outcome }: Flight) => Effect.map(Effect.flatMap(Deferred.poll(outcome), Option.match({ onNone: () => Effect.undefined, onSome: (x) => x })), (x) => x && { ...x.how, ...(Exit.isFailure(x.exit) ? { error: Option.getOrUndefined(Exit.findErrorOption(x.exit)) } : { ok: true }) })

it.effect("BEH-BR-074: a stop that nobody forces parks at its limit with its leases, and goes on for the call that takes it up", () => Effect.gen(function* () {
  const { add, asked, begin, stops, log, revisions } = yield* made, a = add("a", A), gate = yield* Deferred.make<void>()
  yield* use(a, gate)
  const first = asked(a, { operation: "disable" }, "1 second"), second = asked(a, { operation: "disable" }, "1 minute")
  yield* begin(a, first)
  expect([phaseOf(a), yield* answer(first)]).toEqual(["draining", undefined])
  yield* pass("1 second")
  expect([phaseOf(a), runOf(a)?.leases.size, yield* answer(first)]).toEqual(["parked", 1, { error: new DrainTimeout({ ...id("a"), leases: 1 }) }])
  // Nothing ends it by itself, though nothing holds it any more.
  yield* Deferred.succeed(gate, undefined)
  yield* pass("1 hour")
  expect(phaseOf(a)).toBe("parked")
  yield* revisions.commit((w) => Effect.sync(() => { if (a.status.state === "stopping") stops.resume(w, a, a.status, { asked: "operator", flight: second }) }))
  yield* settle
  expect([phaseOf(a), pendingOf(a), yield* answer(second)]).toEqual(["disabled", undefined, { ok: true }])
  expect(log).toEqual(["active>stopping a operator", "drain-timeout a 1", "stop-parked a 1", "stop-resumed a operator", "a disables", "stopping>disabled a operator"])
}).pipe(Effect.scoped))

it.effect("BEH-BR-079: who takes a stop over gives it its own limit, and only its own operation is carried out, once", () => Effect.gen(function* () {
  const { add, asked, begin, stops, log, revisions } = yield* made, a = add("a", A), b = add("b", B, [A]), gate = yield* Deferred.make<void>()
  yield* use(b, gate)
  const first = asked(a, { operation: "restart" }, "1 second"), second = asked(a, { operation: "disable" }, "1 minute")
  yield* begin(a, first)
  yield* revisions.commit((w) => Effect.sync(() => { stops.takeOver(w, first, second) }))
  yield* settle
  expect(yield* answer(first)).toEqual({ as: "overtaken", by: second.origin, error: new Superseded(id("a")) })
  // The limit of the first one ends nothing any more.
  yield* pass("2 seconds")
  expect([phaseOf(a), phaseOf(b), yield* answer(second)]).toEqual(["draining", "draining", undefined])
  yield* Deferred.succeed(gate, undefined)
  yield* settle
  expect([phaseOf(a), phaseOf(b), yield* answer(second)]).toEqual(["disabled", "waiting", { ok: true }])
  expect(log).toEqual(["active>stopping a operator", "active>stopping b dependency-loss", "stopping>waiting b system", "a disables", "stopping>disabled a operator"])
}).pipe(Effect.scoped))

it.effect("ADR-BR-038: a provider closes after its dependent, and both park when that one is still in use", () => Effect.gen(function* () {
  const { add, asked, begin, stops, log, revisions } = yield* made, a = add("a", A), b = add("b", B, [A]), gate = yield* Deferred.make<void>()
  yield* use(b, gate)
  const first = asked(a, { operation: "remove" }, "1 second")
  yield* begin(a, first)
  yield* pass("1 second")
  expect([phaseOf(a), phaseOf(b), yield* answer(first)]).toEqual(["parked", "parked", { error: new DrainTimeout({ ...id("b"), leases: 1, target: id("a") }) }])
  log.length = 0
  const again = asked(a, { operation: "remove" }, "1 second", { force: true })
  yield* revisions.commit((w) => Effect.sync(() => { if (a.status.state === "stopping") stops.resume(w, a, a.status, { asked: "operator", flight: again }) }))
  yield* settle
  // The provider waits for it, and has taken it up; its limit then takes the lease back.
  expect([phaseOf(a), phaseOf(b)]).toEqual(["draining", "draining"])
  yield* pass("1 second")
  expect(log).toEqual(["stop-resumed a operator", "stop-resumed b cascade", "lease-revoked b 1", "stopping>waiting b system", "a forgets", "stopping>disabled a operator"])
}).pipe(Effect.scoped))

it.effect("a parked stop that is taken back runs on, and its operation is forgotten", () => Effect.gen(function* () {
  const { add, asked, begin, stops, revisions } = yield* made, a = add("a", A), gate = yield* Deferred.make<void>()
  yield* use(a, gate)
  yield* begin(a, asked(a, { operation: "remove" }, "1 second"))
  yield* pass("1 second")
  yield* revisions.commit((w) => Effect.sync(() => { if (a.status.state === "stopping") stops.undo(w, new Map([[a, a.status]]), drive().origin) }))
  yield* Deferred.succeed(gate, undefined)
  yield* TestClock.adjust("1 hour")
  expect([phaseOf(a), pendingOf(a)]).toEqual(["active", undefined])
}).pipe(Effect.scoped))
