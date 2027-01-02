// How a stop waits, parks and is taken over (BEH-BR-074, 079, 080; ADR-BR-038), without a host: the plugins are plain data, and what an operation wants is only noted.
import { expect } from "@effect/vitest"
import { Deferred, Duration, Effect, Exit, Fiber, Option, Schema, type Scope } from "effect"
import { TestClock } from "effect/testing"
import { DrainTimeout, Plugin, Superseded } from "../src/index.js"
import { leasing } from "../src/Lease.js"
import { define, isParked, OFF, pendingOf, runOf, type Flight, type Registration, type Request } from "../src/Registration.js"
import { atOnce } from "../src/Scheduler.js"
import { A, B, id, pass, settle, the } from "./support.js"
import { it, plants } from "./watched.js"
import { wired } from "./wired.js"
import { drive, flight, origin, unlocked } from "./world.js"

const made = Effect.gen(function* () {
  const { add, log, registry, revisions, stops } = yield* wired({ fulfil: ({ move }, log, w, r, { kind }) => {
    log.push(`${r.def.id} ${kind}`)
    move(w, r, OFF, { trigger: "operator" })
    return Exit.void
  } })
  const asked = (r: Registration, request: Request, limit: Duration.Input, more: Partial<Pick<Flight, "onDrainTimeout">> = {}): Flight => flight(r, request, { ...drive(), expiry: Effect.sleep(limit), ...more })
  /** Begins what the operation asks of a plugin that runs. */
  const begin = (r: Registration, of: Flight) => Effect.andThen(revisions.commit((w) => Effect.sync(() => {
    if (r.status.state !== "active") throw new Error("it does not run")
    stops.beginStop(w, r, r.status, of, false, { trigger: "operator" })
  })), settle)
  return { add, asked, begin, stops, log, registry, revisions }
})
/** Holds a lease on the run of `r` until `gate` opens. */
const use = (r: Registration, gate: Deferred.Deferred<void>): Effect.Effect<Fiber.Fiber<unknown, unknown>, never, Scope.Scope> =>
  Effect.tap(Effect.forkScoped(leasing(() => ({ on: new Map([[the(runOf(r)), { of: { kind: "service" as const, id: "s" } }]]), use: (run) => run(Deferred.await(gate), Fiber.await) }))), settle)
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
  expect([phaseOf(a), runOf(a)?.leases.size, yield* answer(first)]).toEqual(["parked", 1, { error: new DrainTimeout({ ...id("a"), leases: 1, holders: [{ of: { kind: "service", id: "s" }, leases: 1 }], stop: { state: "parked", because: "asked" } }) }])
  // Nothing ends it by itself, though nothing holds it any more.
  yield* Deferred.succeed(gate, undefined)
  yield* pass("1 hour")
  expect(phaseOf(a)).toBe("parked")
  yield* revisions.commit((w) => Effect.sync(() => { if (isParked(a.status)) stops.resume(w, a, a.status, { asked: "operator", flight: second }) }))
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
  const first = asked(a, { operation: "remove", onLeak: "keep" }, "1 second")
  yield* begin(a, first)
  yield* pass("1 second")
  expect([phaseOf(a), phaseOf(b), yield* answer(first)]).toEqual(["parked", "parked", { error: new DrainTimeout({ ...id("b"), leases: 1, holders: [{ of: { kind: "service", id: "s" }, leases: 1 }], target: id("a"), stop: { state: "parked", because: "asked" } }) }])
  log.length = 0
  const again = asked(a, { operation: "remove", onLeak: "keep" }, "1 second", { onDrainTimeout: "revoke" })
  yield* revisions.commit((w) => Effect.sync(() => { if (isParked(a.status)) stops.resume(w, a, a.status, { asked: "operator", flight: again }) }))
  yield* settle
  // It stays parked until the provider can no longer be taken back; the limit of that takes its lease back.
  expect([phaseOf(a), phaseOf(b)]).toEqual(["draining", "parked"])
  yield* pass("1 second")
  expect(log).toEqual(["stop-resumed a operator", "lease-revoked b 1", "stop-resumed b cascade", "stopping>waiting b system", "a forgets", "stopping>disabled a operator"])
}).pipe(Effect.scoped))

it.effect("a parked stop that is taken back runs on, and its operation is forgotten", () => Effect.gen(function* () {
  const { add, asked, begin, stops, revisions } = yield* made, a = add("a", A), gate = yield* Deferred.make<void>()
  yield* use(a, gate)
  yield* begin(a, asked(a, { operation: "remove", onLeak: "keep" }, "1 second"))
  yield* pass("1 second")
  yield* revisions.commit((w) => Effect.sync(() => { if (a.status.state === "stopping") stops.undo(w, new Map([[a, a.status]]), drive().origin) }))
  yield* Deferred.succeed(gate, undefined)
  yield* TestClock.adjust("1 hour")
  expect([phaseOf(a), pendingOf(a)]).toEqual(["active", undefined])
}).pipe(Effect.scoped))

it.effect("ADR-BR-038: a removed child is seen off under a limit of its own, whatever holds it, and its parent goes on", () => Effect.gen(function* () {
  const { add, asked, begin, stops, log, revisions } = yield* made, app = add("app", A), kid = add("kid", B, [], { parent: app }), gate = yield* Deferred.make<void>()
  yield* use(kid, gate)
  const first = asked(kid, { operation: "disable" }, "1 second")
  yield* begin(kid, first)
  yield* pass("1 second")
  expect(phaseOf(kid)).toBe("parked")
  log.length = 0
  yield* revisions.commit((w) => Effect.sync(() => {
    const own = stops.alone(origin)
    the(kid.parent).bond = { state: "leaving", by: "unmount", drive: own }
    stops.seeOff(w, kid, own)
  }))
  yield* settle
  expect([phaseOf(kid), log]).toEqual(["ending", ["stop-resumed kid unmount ends disable"]])
  // Nobody is left to repeat a call, so it takes the lease back and does not park.
  yield* pass("30 seconds")
  expect(log.slice(1)).toEqual(["lease-revoked kid 1", "plugin-removed kid"])
  expect(phaseOf(app)).toBe("active")
}).pipe(Effect.scoped))

it.effect("BEH-BR-121: a removed child that is at rest is gone at once", () => Effect.gen(function* () {
  const { add, asked, begin, stops, log, revisions } = yield* made, kid = add("kid", B, [], { parent: add("app", A) })
  yield* begin(kid, asked(kid, { operation: "disable" }, "1 second"))
  expect(phaseOf(kid)).toBe("disabled")
  log.length = 0
  yield* revisions.commit((w) => Effect.sync(() => { stops.seeOff(w, kid, stops.alone(origin)) }))
  expect(log).toEqual(["plugin-removed kid"])
}).pipe(Effect.scoped))

it.effect("INV-BR-006, BEH-BR-107: a stop whose step dies twice still waits for a lease that another stop has taken back", () => Effect.gen(function* () {
  const { add, stops, revisions } = yield* made, a = add("a", A), b = add("b", B), finalizing = yield* Deferred.make<void>(), gate = yield* Deferred.make<void>()
  const on = new Map([a, b].map((r) => [the(runOf(r)), { of: { kind: "service" as const, id: "s" } }]))
  const work = Effect.onInterrupt(Effect.never, () => Effect.andThen(Deferred.succeed(finalizing, undefined), Deferred.await(gate)))
  yield* Effect.forkScoped(leasing(() => ({ on, use: (run) => run(work, Fiber.await) })))
  yield* settle
  const goes = (r: Registration, expiry: Effect.Effect<void>) => Effect.andThen(revisions.commit((w) => Effect.sync(() => {
    if (r.status.state === "active") stops.beginStop(w, r, r.status, { ...drive(), expiry }, true, { trigger: "system" })
  })), settle)
  yield* goes(a, Effect.void)
  const revoked = yield* Deferred.isDone(finalizing)
  yield* plants("defects")
  yield* goes(b, Effect.die("no clock"))
  // The work still runs its finalizers, which may use either of them. Looked at later: a test that fails here would never end.
  const open = [a, b].filter((r) => runOf(r) !== undefined).map(({ def }) => def.id)
  yield* Deferred.succeed(gate, undefined)
  yield* settle
  expect([revoked, open, phaseOf(a), phaseOf(b)]).toEqual([true, ["a", "b"], "waiting", "waiting"])
}).pipe(Effect.scoped))

it.effect("BEH-BR-347, 350: a stop whose step dies twice has no state to hand on, and says so", () => Effect.gen(function* () {
  for (const [cold, told] of [[{}, "handoff-lost a"], [{ cold: true }, "left-behind a"]] as const) {
    const { add, log, revisions, stops } = yield* wired({ scheduler: { ...atOnce, begins: () => Effect.die("no turn") } }), a = add("a", A), ran: Array<string> = []
    const handoff = Plugin.handoff({ version: "1", schema: Schema.String, export: Effect.sync(() => { ran.push("export"); return "x" }), import: () => Effect.void })
    define(unlocked, a, { ...a.def, handoff })
    yield* plants("defects")
    const flying = flight(a, { operation: "replace", def: a.def, config: { override: undefined }, ...cold }, drive())
    yield* Effect.andThen(revisions.commit((w) => Effect.sync(() => { if (a.status.state === "active") stops.beginStop(w, a, a.status, flying, false, { trigger: "operator" }) })), settle)
    expect([ran, log.filter((x) => x.includes("handoff") || x.includes("left"))]).toEqual([[], [told]])
  }
}))

it.effect("INV-BR-005, BEH-BR-107: a stop whose step dies twice still closes after what uses the plugin, and takes the leases on that back", () => Effect.gen(function* () {
  const { add, asked, begin, log, stops, revisions } = yield* made, a = add("a", A), b = add("b", B, [A])
  yield* use(b, yield* Deferred.make<void>())
  yield* begin(b, asked(b, { operation: "disable" }, "1 minute"))
  log.length = 0
  yield* plants("defects")
  yield* Effect.andThen(revisions.commit((w) => Effect.sync(() => {
    if (a.status.state === "active") stops.beginStop(w, a, a.status, { ...drive(), expiry: Effect.die("no clock") }, true, { trigger: "system" })
  })), settle)
  expect(log.filter((x) => x.startsWith("stopping>")).map((x) => x.split(" ")[1])).toEqual(["b", "a"])
}).pipe(Effect.scoped))

it.effect("BEH-BR-107, 121: a child that drains for a call goes also when what waits for that has died", () => Effect.gen(function* () {
  const { add, asked, begin, log, stops, revisions } = yield* made, app = add("app", A), kid = add("kid", B, [], { parent: app })
  yield* use(kid, yield* Deferred.make<void>())
  yield* begin(kid, asked(kid, { operation: "restart" }, "1 second"))
  yield* plants("defects")
  yield* revisions.commit((w) => Effect.sync(() => {
    const own = { ...drive(), expiry: Effect.die("no clock") }
    the(kid.parent).bond = { state: "leaving", by: "sub-scope", drive: own }
    stops.seeOff(w, kid, own)
  }))
  yield* pass("1 second")
  expect([log.at(-1), phaseOf(app)]).toEqual(["plugin-removed kid", "active"])
}).pipe(Effect.scoped))

it.effect("BEH-BR-107: on a closing host a stop whose step dies twice gives up on a lease that cannot be interrupted, in time", () => Effect.gen(function* () {
  const { add, stops, registry, revisions } = yield* made, a = add("a", A), gate = yield* Deferred.make<void>(), run = the(runOf(a))
  yield* Effect.forkScoped(leasing(() => ({ on: new Map([[run, { of: { kind: "service" as const, id: "s" } }]]), use: (leased) => leased(Effect.uninterruptible(Deferred.await(gate)), Fiber.await) })))
  yield* settle
  registry.life = { state: "closing", origin, limits: { half: Effect.sleep("1 second"), share: Effect.sleep("1 second") }, wanted: new Set() }
  yield* plants("defects")
  yield* revisions.commit((w) => Effect.sync(() => {
    if (a.status.state === "active") stops.beginStop(w, a, a.status, { ...drive(), expiry: Effect.die("no clock") }, true, { trigger: "system" })
  }))
  yield* pass("1999 millis")
  const before = phaseOf(a)
  yield* pass("1 millis")
  yield* settle
  const after = Deferred.isDoneUnsafe(run.ended)
  yield* Deferred.succeed(gate, undefined)
  yield* settle
  expect([before, after]).toEqual(["closing", true])
}).pipe(Effect.scoped))
