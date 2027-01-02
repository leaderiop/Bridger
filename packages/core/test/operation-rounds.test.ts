// How an operation takes its turn and rolls back (BEH-BR-049, 072), without a host: nothing is built, and no call is recorded or approved.
import { expect } from "@effect/vitest"
import { Deferred, Duration, Effect, Exit, Fiber, identity, Option, Schema } from "effect"
import { CurrentTransition, HeldPlugins, ReplaceRolledBack } from "../src/index.js"
import type { Builds } from "../src/Builds.js"
import { makeConfigurations } from "../src/Configuration.js"
import { makeOperations, type Operations } from "../src/Operations.js"
import { finding, type Ask } from "../src/Oversight.js"
import { define, type Registration, type Status } from "../src/Registration.js"
import { find } from "../src/Resolver.js"
import { atOnce } from "../src/Scheduler.js"
import { makeSettling } from "../src/Settling.js"
import { A, id, service, settle } from "./support.js"
import { it } from "./watched.js"
import { limits, wired } from "./wired.js"
import { origin, unlocked } from "./world.js"

const made = (config: Effect.Effect<unknown>) => Effect.gen(function* () {
  const { add, handoffs, log, registry, revisions, stops, transitions } = yield* wired({ fulfil: (_transitions, _log, ...end) => operations.fulfil(...end) })
  const ask: Ask = (_operation, _subject, change) => Effect.flatMap(change({ origin, waits: identity }), ({ exit }) => exit)
  const queue: Builds["land"] = (w, r, trigger) => { transitions.move(w, r, { state: "starting", phase: "queued", revision: 1, activation: 2 }, { trigger }) }
  const operations: Operations = makeOperations({
    registry, revisions, scheduler: atOnce, transitions, stops, handoffs, drainTimeout: limits.drainTimeout, lending: identity, settling: makeSettling({ registry, revisions, lending: identity }), land: queue, enter: queue,
    undoing: () => (operation, subject, change) => { log.push(`undoing by ${operation}`); return ask(operation, subject, change) },
    configurations: makeConfigurations({ source: () => config, buildTimeout: limits.buildTimeout, fingerprinter: undefined, fingerprintTimeout: Duration.seconds(5) })
  })
  /** What a build would come to. */
  const put = (r: Registration, status: Exclude<Status, { readonly state: "stopping" }>) => Effect.andThen(revisions.commit((w) => Effect.sync(() => { transitions.move(w, r, status, { trigger: "system" }) })), settle)
  return { add, ask, log, operations, put, registry }
})

it.effect("BEH-BR-072: a later call waits until an earlier one has read its configuration, then meets what that began", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<string>(), { add, ask, log, operations, registry } = yield* made(Deferred.await(gate)), a = add("a", A), there = () => find(registry, id("a"))
  define(unlocked, a, { ...a.def, config: Schema.String })
  const first = yield* Effect.forkScoped(operations.operate(ask, { operation: "reconfigure", config: { override: undefined } }, there, id("a")))
  yield* settle
  const found: Array<unknown> = []
  const second = yield* Effect.forkScoped(operations.operate(finding(ask, (r) => { found.push([r === a, r.status.state]) }), { operation: "restart" }, there, id("a")))
  yield* settle
  expect([a.status.state, log]).toEqual(["active", []])
  yield* Deferred.succeed(gate, "new")
  yield* Fiber.join(first)
  yield* Fiber.join(second)
  // One stop for both.
  expect(log).toEqual(["active>stopping a operator", "stopping>starting a system"])
  expect(a.configuring).toBeUndefined()
  // It looks again after the wait, and tells of that too.
  expect(found).toEqual([[true, "active"], [true, "stopping"]])
}).pipe(Effect.scoped))

it.effect("BEH-BR-072, 088: only the source that is read for a plugin cannot wait until that is done; a lease on the plugin does not hold it up, nor does the build of another", () => Effect.gen(function* () {
  const { add, ask, operations, registry } = yield* made(Effect.never), a = add("a", A), read = Deferred.makeUnsafe<void>()
  a.configuring = read
  const retry = operations.operate(ask, { operation: "retry" }, () => find(registry, id("a")), id("a"))
  expect(yield* Effect.flip(Effect.provideService(retry, CurrentTransition, Option.some(id("a"))))).toMatchObject({ _tag: "WouldDeadlock", ...id("a") })
  const waiting = yield* Effect.forEach([Effect.provideService(retry, CurrentTransition, Option.some(id("b"))), Effect.provideService(retry, HeldPlugins, [{ plugin: id("a"), isOver: () => false }])], (call) => Effect.forkScoped(call))
  yield* settle
  expect(waiting.map((call) => call.pollUnsafe())).toEqual([undefined, undefined])
  delete a.configuring
  yield* Deferred.succeed(read, undefined)
  yield* Effect.forEach(waiting, Fiber.join)
}).pipe(Effect.scoped))

it.effect("BEH-BR-049: a replace whose definition fails puts its fallback in place, once, as an undo of the call", () => Effect.gen(function* () {
  const { add, ask, log, operations, put, registry } = yield* made(Effect.never), a = add("a", A), old = a.def, next = service("a", A, [])
  const failure = { phase: "build", code: "BuildFailed", message: "no route" } as const
  const call = yield* Effect.forkScoped(operations.operate(ask, { operation: "replace", def: next, config: { override: undefined }, wayBack: { by: "rollback", def: old } }, () => find(registry, id("a")), id("a")))
  yield* settle
  expect(a.def).toBe(next)
  yield* put(a, { state: "failed", phase: "broken", failure })
  expect([a.def === old, a.status.state, log.filter((x) => x.startsWith("undoing"))]).toEqual([true, "starting", ["undoing by replace"]])
  // The fallback comes to rest too.
  yield* put(a, { state: "disabled", by: "operator" })
  expect(yield* Fiber.await(call)).toEqual(Exit.fail(new ReplaceRolledBack({ ...id("a"), failure, rollback: { state: "restored" } })))
  expect(a.wayBack).toBeUndefined()
}).pipe(Effect.scoped))

it.effect("BEH-BR-072: a call that ends while it reads its configuration lets the next one go on, whether it is interrupted or refused", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<unknown>(), { add, ask, log, operations, registry } = yield* made(Deferred.await(gate)), a = add("a", A), there = () => find(registry, id("a"))
  define(unlocked, a, { ...a.def, config: Schema.String })
  const reconfigure = operations.operate(ask, { operation: "reconfigure", config: { override: undefined } }, there, id("a"))
  const left = yield* Effect.forkScoped(reconfigure)
  yield* settle
  const refused = yield* Effect.forkScoped(reconfigure)
  yield* settle
  const last = yield* Effect.forkScoped(operations.operate(ask, { operation: "disable" }, there, id("a")))
  yield* settle
  yield* Fiber.interrupt(left)
  yield* settle
  // The second reads now, and the third still waits.
  expect([a.configuring === undefined, a.status.state]).toEqual([false, "active"])
  yield* Deferred.succeed(gate, 1)
  expect(yield* Effect.flip(Fiber.join(refused))).toMatchObject({ _tag: "ConfigInvalid" })
  yield* Fiber.join(last)
  expect([a.configuring, a.status.state, log.filter((x) => x.startsWith("config-rejected")).length]).toEqual([undefined, "disabled", 1])
}).pipe(Effect.scoped))
