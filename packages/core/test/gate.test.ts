// The gate that may refuse a change before it happens (references/core behaviour 25: BEH-BR-217 to 224).
import { expect } from "@effect/vitest"
import { Deferred, Effect, Fiber, Layer, Schema } from "effect"
import { NextConfig, GateRefused, Annotations, AuditWriteFailed, OperationGate, Plugin, type Bridger } from "../src/index.js"
import { A, B, audit, chain, closable, failureOf, gate, holding, id, installed, logged, recorder, service, settle, states, told, ann, by, fork, pass, digested, next, the, errorOf, field, because } from "./support.js"
import { it, plants } from "./watched.js"

/** What nothing came with. */
const unbound = { allowChildren: true, mandatoryInterceptions: [] }
const no = (reason: string) => Effect.fail(new GateRefused({ reason }))
const tunable = () => Plugin.fromLayer({ id: "a", requires: [], provides: [A], config: Schema.Struct({ n: Schema.Number, secret: Schema.optionalKey(Schema.String) }), build: Layer.succeed(A, "a") })
/** A host whose gate decides from the end of the installation on, with or without a sink. */
const guardedHost = (plugins: ReadonlyArray<Plugin.Any>, decide: Parameters<typeof gate>[0], { options, sink = audit() }: { readonly options?: Bridger.BridgerOptions; readonly sink?: ReturnType<typeof audit> | false } = {}) => Effect.gen(function* () {
  let ready = false
  const { asked, guarded } = gate((r) => ready ? the(decide)(r) : Effect.void), made = guarded(installed(plugins, options))
  const host = yield* sink ? sink.wired(made) : made
  yield* settle
  ready = true
  asked.length = 0
  if (sink) sink.records.length = 0
  return { ...host, asked, records: sink ? sink.records : [] }
})

it.effect("BEH-BR-217, 219: the gate is asked once for each change, in the words of its record, and before it", () => Effect.gen(function* () {
  let shown: unknown, look: Effect.Effect<void> = Effect.void
  const { asked, host, records } = yield* guardedHost([digested("1"), service("b", B, [A])], () => look)
  look = Effect.map(host.snapshot, (s) => { shown = [states(s), records.length] })
  expect(yield* host.audit.controls).toMatchObject({ wired: { audit: true, gate: true } })
  yield* host.plugin("a").replace(digested("2"), { config: NextConfig.source, ...by("1", "upgrade") })
  expect(shown).toEqual([{ a: "active", b: "active" }, 0])
  const [request] = yield* next(asked), requested = the(records[0])
  expect(request).toEqual({ operation: "replace", target: id("a"), actor: ann, annotations: Annotations.empty, reason: "upgrade", correlationId: "1", configFrom: { before: "none", after: "none" }, definition: { version: "2", digest: "sha-2" }, ...unbound })
  const { allowChildren: _, annotations: _labels, mandatoryInterceptions: _wraps, ...rest } = the(request)
  expect(requested).toMatchObject({ ...rest, phase: "requested" })
  expect(Object.isFrozen(request) && Object.isFrozen(the(request).actor)).toBe(true)
  look = Effect.void
  yield* host.awaitIdle()
  yield* host.plugin("b").disable(by("2"))
  yield* host.plugin("b").enable(by("3"))
  yield* host.plugin("a").restart(by("4"))
  yield* host.awaitIdle()
  yield* (yield* host.install(Plugin.fromLayer({ id: "z", requires: [], provides: [], build: Layer.empty }), by("5"))).remove(by("6"))
  yield* host.audit.acknowledge(because("7", "checked"))
  yield* host.plugin("a").remove(by("8"))
  expect((yield* next(asked)).map((r) => [r.operation, r.target?.id, r.correlationId, r.definition])).toEqual([
    ["disable", "b", "2", {}], ["enable", "b", "3", {}], ["restart", "a", "4", { version: "2", digest: "sha-2" }], ["install", "z", "5", {}], ["remove", "z", "6", {}],
    ["acknowledgeAuditDegraded", undefined, "7", undefined], ["remove", "a", "8", { version: "2", digest: "sha-2" }]])
  // Stopping is never up to a gate.
  yield* host.shutdown(by("9"))
  expect(asked).toEqual([])
}))

it.effect("BEH-BR-219: a request names the fields that would change, never their values", () => Effect.gen(function* () {
  const { asked, host } = yield* guardedHost([tunable()], () => Effect.void, { options: { config: () => Effect.succeed({ n: 1 }) } })
  yield* host.plugin("a").reconfigure(NextConfig.value({ n: 2, secret: "hunter2" }), by("1"))
  expect(asked).toEqual([{ operation: "reconfigure", target: id("a"), actor: ann, annotations: Annotations.empty, correlationId: "1", definition: {}, configChange: { paths: ["n", "secret"] }, configFrom: { before: "source", after: "caller" }, ...unbound }])
}))

it.effect.each([true, false])("BEH-BR-218, 220, INV-BR-027: a refused change changes nothing, and is on record (sink: %o)", (sink) => Effect.gen(function* () {
  const { host, records } = yield* guardedHost(chain(), () => no("CC-7 is not signed"), { sink: sink && audit() })
  const before = yield* host.snapshot, seen = yield* recorder(host)
  const calls = [host.install(service("z", A, [])), host.plugin("a").remove(by("1", "retired")), host.plugin("a").replace(service("a", A, []), { config: NextConfig.source }), host.plugin("a").restart(), host.plugin("a").disable()]
  for (const [i, call] of calls.entries()) {
    const failure = yield* errorOf(call)
    expect(failure).toMatchObject({ _tag: i === 0 ? "DuplicateProvider" : "OperationRejected" })
    if (i === 1) expect(failure).toMatchObject({ operation: "remove", target: id("a"), refusal: { by: "gate", reason: "CC-7 is not signed" } })
  }
  // The first breaks a rule (its slot is taken), which is not the gate's to decide.
  yield* settle
  expect(yield* host.snapshot).toBe(before)
  expect(seen).toEqual([])
  expect(records.map(told)).toEqual(sink ? ["remove a rejected OperationRejected", "replace a rejected OperationRejected", "restart a rejected OperationRejected", "disable a rejected OperationRejected"] : [])
  if (sink) expect(records[0]).toMatchObject({ actor: ann, reason: "retired", correlationId: "1", target: id("a"), before: { state: "active" }, definition: {}, error: { _tag: "OperationRejected", message: "CC-7 is not signed" } })
}))

it.effect("BEH-BR-188: what cannot succeed never reaches the gate", () => Effect.gen(function* () {
  const { asked, host, records } = yield* guardedHost(chain(), () => Effect.void, { options: { attribution: { requireReason: ["remove"] } } })
  for (const call of [host.plugin("a").remove(), host.plugin("nobody").remove(by("1", "x")), host.install(service("a", A, []))]) yield* errorOf(call)
  yield* host.shutdown()
  expect(yield* Effect.flip(host.plugin("a").restart())).toMatchObject({ _tag: "HostClosed" })
  expect(asked).toEqual([])
  expect(records.map((r) => r.phase)).not.toContain("rejected")
}))

it.effect("BEH-BR-221: a gate that takes too long has refused, and is stopped; `forever` waits", () => Effect.gen(function* () {
  let stopped = 0
  const slow = Effect.onInterrupt(Effect.sleep("5 minutes"), () => Effect.sync(() => { stopped++ }))
  const { host, records } = yield* guardedHost(chain(), () => slow)
  const call = yield* Effect.forkChild(Effect.exit(host.plugin("b").remove()))
  yield* pass("59 seconds")
  expect(call.pollUnsafe()).toBeUndefined()
  yield* pass("1 second")
  expect(failureOf(yield* Fiber.join(call))).toMatchObject({ _tag: "OperationRejected", refusal: { by: "host", reason: "gate-timeout" } })
  yield* settle
  expect([stopped, records.map((r) => r.error)]).toEqual([1, [{ _tag: "OperationRejected", message: "gate-timeout", refusedBy: "host" }]])
  const patient = yield* guardedHost(chain(), () => slow, { options: { timeouts: { gate: "forever" } } })
  const waiting = yield* Effect.forkChild(patient.host.plugin("b").remove())
  yield* pass("5 minutes")
  yield* Fiber.join(waiting)
  expect(states(yield* patient.host.snapshot)).toEqual({ a: "active" })
}))

it.effect("BEH-BR-221: a gate that does not let itself be interrupted holds up nobody", () => Effect.gen(function* () {
  yield* plants("fibers")
  const { host } = yield* guardedHost(chain(), () => Effect.uninterruptible(Effect.never), { options: { timeouts: { gate: "1 second" } } })
  const call = yield* Effect.forkChild(Effect.exit(host.plugin("b").remove()))
  yield* pass("1 second")
  expect(failureOf(yield* Fiber.join(call))).toMatchObject({ refusal: { by: "host", reason: "gate-timeout" } })
}))

it.effect("BEH-BR-221: a gate that fails has refused, and the log says why", () => Effect.gen(function* () {
  const { layer, lines } = logged()
  const broken: Array<() => Effect.Effect<void, GateRefused>> = [
    () => Effect.die("no database"), () => Effect.interrupt,
    // @ts-expect-error another failure
    () => Effect.fail("not a refusal"),
    // @ts-expect-error no effect
    () => undefined
  ]
  yield* Effect.gen(function* () {
    const { host, records } = yield* guardedHost(chain(), () => the(broken.shift())())
    for (let i = 0; i < 4; i++) expect(yield* Effect.flip(host.plugin("b").remove())).toMatchObject({ _tag: "OperationRejected", operation: "remove", target: id("b"), refusal: { by: "host", reason: "gate-defect" } })
    yield* settle
    expect(records.map((r) => r.error?.message)).toEqual(Array(4).fill("gate-defect"))
    expect(states(yield* host.snapshot)).toEqual({ a: "active", b: "active" })
  }).pipe(Effect.provide(layer))
  // Also one that is not even an effect yet when it fails.
  const { host } = yield* closable().pipe(Effect.provideService(OperationGate, { authorize: () => { throw new Error("no database") } }), Effect.provide(layer))
  expect(yield* Effect.flip(host.install(service("a", A, []))).pipe(Effect.provide(layer))).toMatchObject({ _tag: "OperationRejected", refusal: { by: "host", reason: "gate-defect" } })
  expect(lines).toHaveLength(5)
  expect(lines[0]).toMatch(/^Error Bridger: the operation gate failed, so remove b is refused/)
}))

it.effect("BEH-BR-066, 221: a caller that leaves while the gate decides changes nothing, and is on record", () => Effect.gen(function* () {
  let stopped = 0
  const { host, records } = yield* guardedHost(chain(), () => Effect.onInterrupt(Effect.never, () => Effect.sync(() => { stopped++ })))
  const before = yield* host.snapshot, call = yield* Effect.forkChild(host.plugin("b").remove(by("1")))
  yield* settle
  yield* Fiber.interrupt(call)
  yield* settle
  expect(yield* host.snapshot).toBe(before)
  expect(stopped).toBe(1)
  expect(records.map((r) => [r.phase, r.correlationId, r.error])).toEqual([["rejected", "1", { _tag: "OperationRejected", message: "caller-interrupted", refusedBy: "host" }]])
}))

it.effect("BEH-BR-067: once approved, a caller that leaves cannot undo the approval without a record", () => Effect.gen(function* () {
  const ends = new Set<string>()
  for (let steps = 0; steps < 12; steps++) {
    const decided = yield* Deferred.make<void>()
    const { host, records } = yield* guardedHost(chain(), () => Deferred.succeed(decided, undefined).pipe(Effect.asVoid))
    const call = yield* Effect.forkChild(host.plugin("b").remove())
    yield* Deferred.await(decided)
    for (let i = 0; i < steps; i++) yield* Effect.yieldNow
    yield* Fiber.interrupt(call)
    yield* settle
    ends.add([...records.filter((r) => r.phase !== "system").map(told), Object.keys(states(yield* host.snapshot)).join("+")].join(", "))
  }
  // It left before the approval had arrived, before the change began, or after that.
  expect([...ends]).toEqual(["remove b rejected OperationRejected, a+b", "remove b requested, remove b failed Interrupted, a+b", "remove b requested, remove b completed, a"])
}))

it.effect("BEH-BR-108: a closing host waits for no gate, and what it was asked is on record before the last record", () => Effect.gen(function* () {
  const { host, records } = yield* guardedHost(chain(), () => Effect.never, { options: { timeouts: { gate: "forever" } } })
  const call = yield* Effect.forkChild(Effect.exit(host.plugin("b").remove()))
  yield* settle
  yield* host.shutdown()
  expect(failureOf(yield* Fiber.join(call))).toMatchObject({ _tag: "HostClosed" })
  yield* settle
  expect(records.map(told)).toContain("remove b rejected OperationRejected")
  expect(the(records.find((r) => r.phase === "rejected")).error).toEqual({ _tag: "OperationRejected", message: "host-closed", refusedBy: "host" })
  expect(told(the(records.at(-1)))).toBe("shutdown completed")
}))

it.effect.each([
  // `late`: the close begins only when the call may be through already.
  { late: 0, gate: "allows", expected: ["HostClosed: rejected host-closed", "HostClosed: requested,failed the host is closing or closed"] },
  { late: 0, gate: "refuses", expected: ["HostClosed: rejected host-closed", "OperationRejected: rejected not today"] },
  { late: 60, gate: "allows", expected: ["done: requested,completed"] },
  { late: 60, gate: "refuses", expected: ["OperationRejected: rejected not today"] }
] as const)("BEH-BR-108: whenever the close comes, what the caller is told is what the trail says (the gate $gate, $late turns late)", ({ expected, gate, late }) => Effect.gen(function* () {
  const ends = new Set<string>(), answer = gate === "allows" ? Effect.void : no("not today")
  for (let delay = 0; delay < 30; delay++) {
    let close: Effect.Effect<unknown> = Effect.void
    const { host, records } = yield* guardedHost(chain(), () => Effect.andThen(close, answer))
    close = Effect.forkDetach(Effect.andThen(Effect.forEach(Array.from({ length: late }), () => Effect.yieldNow, { discard: true }), host.shutdown()))
    for (let i = 0; i < delay; i++) close = Effect.andThen(close, Effect.yieldNow)
    const exit = yield* Effect.exit(host.plugin("b").remove())
    yield* host.shutdown()
    yield* settle
    const failure = field(failureOf(exit), "_tag"), own = records.filter((r) => r.operation === "remove").map((r) => `${r.phase}${r.error ? ` ${r.error.message}` : ""}`)
    ends.add(`${typeof failure === "string" ? failure : "done"}: ${own.join()}`)
  }
  expect([...ends].sort()).toEqual(expected)
}))

it.effect.each(["restart", "abort"] as const)("BEH-BR-218: an approval holds for the definition the gate was told of (%s)", (operation) => Effect.gen(function* () {
  const open = yield* Deferred.make<void>(), lease = yield* Deferred.make<void>()
  const { host, records } = yield* guardedHost([digested("1")], (r) => r.operation === operation ? Deferred.await(open) : Effect.void, { options: { timeouts: { drain: "1 second" } } })
  const call = yield* Effect.forkChild(Effect.exit<void, unknown, never>(host.plugin("a")[operation](by("1"))))
  yield* settle
  yield* host.plugin("a").replace(digested("2"), { config: NextConfig.source })
  yield* host.awaitIdle()
  if (operation === "abort") {
    // There is something to abort by the time of the approval, but it is not what was approved.
    yield* holding(host, A, lease)
    yield* settle
    yield* Effect.forkChild(Effect.exit(host.plugin("a").disable()))
    yield* pass("1 second")
  }
  const before = yield* host.snapshot
  yield* Deferred.succeed(open, undefined)
  expect(failureOf(yield* Fiber.join(call))).toMatchObject({ _tag: "OperationRejected", operation, target: id("a"), refusal: { by: "host", reason: "definition-changed" } })
  expect(yield* host.snapshot).toBe(before)
  yield* settle
  expect(records.filter((r) => r.correlationId === "1").map(told)).toEqual([`${operation} a requested`, `${operation} a failed OperationRejected`])
  expect(the(records.findLast((r) => r.correlationId === "1")).error).toEqual({ _tag: "OperationRejected", message: "definition-changed", refusedBy: "host" })
  yield* Deferred.succeed(lease, undefined)
}))

const tuned = (version = "1") => Plugin.fromLayer({ id: "a", requires: [], provides: [A], volatile: ["x", "y"], meta: { version }, config: Schema.Struct({ x: Schema.Number, y: Schema.Number }), build: Layer.succeed(A, "a") })
type Slow = (host: Bridger.Host, options: ReturnType<typeof by>) => Effect.Effect<unknown, unknown, never>
/**
 * `slow` waits at the gate while `meanwhile` happens, and the records are those of `slow`; the source says x=0 y=0 at first.
 * Without a gate the sink holds `slow` up, so `meanwhile` is checked before `slow` is carried out, and the records are those of "fast".
 */
const raced = (slow: Slow, meanwhile: (host: Bridger.Host, source: { x: number }) => Effect.Effect<unknown, unknown, never>, { before = () => Effect.void, asks = true }: { readonly before?: (host: Bridger.Host) => Effect.Effect<unknown, unknown, never>; readonly asks?: boolean } = {}) => Effect.gen(function* () {
  const open = yield* Deferred.make<void>(), waits = Deferred.await(open), source = { x: 0 }
  const sink = audit((r) => !asks && r.correlationId === "slow" && r.phase === "requested" ? waits : Effect.void), approval = gate(({ correlationId }) => correlationId === "slow" ? waits : Effect.void)
  const making = sink.wired(installed([tuned()], { config: () => Effect.sync(() => ({ x: source.x, y: 0 })) }))
  const { host } = yield* asks ? approval.guarded(making) : making
  yield* before(host)
  const waiting = yield* fork(slow(host, by("slow")))
  yield* asks ? meanwhile(host, source) : Effect.forkChild(meanwhile(host, source))
  yield* host.awaitIdle()
  yield* settle
  const then = yield* host.snapshot
  yield* Deferred.succeed(open, undefined)
  const exit = yield* Fiber.join(waiting)
  yield* settle
  return { exit, unchanged: (yield* host.snapshot) === then, records: sink.records.filter((r) => r.correlationId === (asks ? "slow" : "fast")) }
})
const sets = (config: unknown): Slow => (host, options) => host.plugin("a").reconfigure(NextConfig.value(config), options)
const clears: Slow = (host, options) => host.plugin("a").reconfigure(NextConfig.source, options)
const fast = (host: Bridger.Host) => host.plugin("a").reconfigure(NextConfig.value({ x: 1, y: 0 }), by("fast"))

it.effect.each<readonly [string, Slow, Parameters<typeof raced>[1], ((host: Bridger.Host) => Effect.Effect<unknown, unknown, never>)?]>([
  ["a value", sets({ x: 0, y: 5 }), fast],
  ["a clear", clears, fast, (host) => host.plugin("a").reconfigure(NextConfig.value({ x: 0, y: 7 }))],
  ["a clear, with no override before", clears, fast],
  ["a replace that brings a value", (host, options) => host.plugin("a").replace(tuned("2"), { config: NextConfig.value({ x: 0, y: 5 }), ...options }), fast],
  ["a replace that leaves it to the source", (host, options) => host.plugin("a").replace(tuned("2"), { config: NextConfig.source, ...options }), fast],
  ["a value, when a restart has read another source", sets({ x: 0, y: 5 }), (host, source) => { source.x = 3; return host.plugin("a").restart(by("fast")) }],
  ["a value, of a plugin that does not run", sets({ x: 0, y: 5 }), fast, (host) => host.plugin("a").disable()]
])("BEH-BR-218: an approval holds for the configuration that the change was described against (%s)", ([, slow, meanwhile, before]) => Effect.gen(function* () {
  const { exit, records, unchanged } = yield* raced(slow, meanwhile, before && { before })
  expect(failureOf(exit)).toMatchObject({ _tag: "OperationRejected", target: id("a"), refusal: { by: "host", reason: "config-changed" } })
  expect(unchanged).toBe(true)
  expect(records.map((r) => r.phase)).toEqual(["requested", "failed"])
  expect(the(records[1]).error).toEqual({ _tag: "OperationRejected", message: "config-changed", refusedBy: "host" })
}))
it.effect("BEH-BR-218: it still holds after a restart that read the same configuration", () => Effect.gen(function* () {
  const { exit, records } = yield* raced(sets({ x: 0, y: 5 }), (host) => host.plugin("a").restart(by("fast")))
  expect(failureOf(exit)).toBeUndefined()
  expect(records.map((r) => [r.phase, r.configChange])).toEqual([["requested", { paths: ["y"] }], ["completed", { paths: ["y"] }]])
}))
it.effect("BEH-BR-197: without a gate a change names the fields that differed when the call was checked", () => Effect.gen(function* () {
  const { exit, records } = yield* raced(sets({ x: 0, y: 5 }), fast, { asks: false })
  expect(failureOf(exit)).toBeUndefined()
  // By the time it is carried out it takes back y=5 too, which the records of `slow` tell of.
  expect(records.map((r) => [r.phase, r.configChange])).toEqual([["requested", { paths: ["x"] }], ["completed", { paths: ["x"] }]])
}))

it.effect.each([true, false])("BEH-BR-049, 325: the way back of a failed replace is a change that the gate is asked about too (sink: %o)", (sink) => Effect.gen(function* () {
  let allow = true
  const { asked, host, records } = yield* guardedHost([digested("1")], ({ undo }) => undo && !allow ? no("not that one") : Effect.void, { sink: sink && audit() })
  const swap = () => host.plugin("a").replace(digested("2", Effect.fail("no luck")), { config: NextConfig.source, ...by("up", "upgrade"), rollback: digested("1") })
  expect(yield* Effect.flip(swap())).toMatchObject({ _tag: "ReplaceRolledBack", rollback: { state: "restored" } })
  expect(yield* next(asked)).toEqual([
    { operation: "replace", target: id("a"), actor: ann, annotations: Annotations.empty, reason: "upgrade", correlationId: "up", configFrom: { before: "none", after: "none" }, definition: { version: "2", digest: "sha-2" }, ...unbound },
    { operation: "replace", target: id("a"), actor: ann, annotations: Annotations.empty, reason: "upgrade", correlationId: "up", configFrom: { before: "none", after: "none" }, definition: { version: "1", digest: "sha-1" }, ...unbound, undo: true }])
  allow = false
  yield* next(records)
  expect(yield* Effect.flip(swap())).toMatchObject({ _tag: "ReplaceRolledBack", rollback: { state: "failed", message: "replace of plugin a: refused by the gate: not that one" } })
  expect(states(yield* host.snapshot)).toEqual({ a: "failed" })
  const seen = (yield* next(records)).filter((r) => r.phase !== "system")
  expect(seen.map((r) => [r.phase, r.definition?.version, r.error?.message])).toEqual(sink ? [["requested", "2", undefined], ["rejected", "1", "not that one"], ["failed", undefined, "plugin a failed and could not be rolled back (replace of plugin a: refused by the gate: not that one): no luck"]] : [])
  if (sink) expect(seen[1]).toMatchObject({ undoes: the(seen[0]).recordId, causationId: the(seen[0]).recordId })
}))

it.effect("BEH-BR-218: a replace is approved for what it brings, whatever it finds", () => Effect.gen(function* () {
  const open = yield* Deferred.make<void>()
  const { host, records } = yield* guardedHost([digested("1")], (r) => r.correlationId === "1" ? Deferred.await(open) : Effect.void)
  const call = yield* Effect.forkChild(host.plugin("a").replace(digested("3"), { config: NextConfig.source, ...by("1") }))
  yield* settle
  yield* host.plugin("a").replace(digested("2"), { config: NextConfig.source })
  yield* host.awaitIdle()
  yield* Deferred.succeed(open, undefined)
  yield* Fiber.join(call)
  yield* settle
  expect(the(the(records.findLast((r) => r.correlationId === "1" && r.phase === "completed")).after).version).toBe("3")
}))

it.effect("BEH-BR-049, 325: a way back that is no longer wanted when it is approved leaves the plugin alone", () => Effect.gen(function* () {
  const open = yield* Deferred.make<void>()
  const { host, records } = yield* guardedHost([digested("1")], ({ undo }) => undo ? Deferred.await(open) : Effect.void)
  const call = yield* Effect.forkChild(Effect.exit(host.plugin("a").replace(digested("2", Effect.fail("no luck")), { config: NextConfig.source, ...by("up"), rollback: digested("1") })))
  yield* settle
  yield* host.plugin("a").remove()
  yield* Deferred.succeed(open, undefined)
  expect(failureOf(yield* Fiber.join(call))).toMatchObject({ _tag: "ReplaceRolledBack", rollback: { state: "failed", message: "another call changed the plugin first" } })
  yield* settle
  const back = records.filter((r) => r.undoes !== undefined)
  expect(back.map(told)).toEqual(["replace a requested", "replace a failed UnknownPlugin"])
  for (const r of back) expect(r).not.toHaveProperty("after")
}))

it.effect("BEH-BR-325: a way back is asked for and recorded even if the trail got a gap meanwhile", () => Effect.gen(function* () {
  let down = false
  const failing = yield* Deferred.make<void>()
  const { host } = yield* guardedHost([digested("1")], () => Effect.void, { sink: audit(() => down ? Effect.fail(new AuditWriteFailed({ message: "store is down" })) : Effect.void) })
  const call = yield* Effect.forkChild(Effect.exit(host.plugin("a").replace(digested("2", Effect.andThen(Deferred.await(failing), Effect.fail("no luck"))), { config: NextConfig.source, rollback: digested("1") })))
  yield* settle
  down = true
  // Its record finds the store down, and sets the latch.
  const other = yield* Effect.forkChild(Effect.exit(host.install(service("b", B, []))))
  yield* pass("10 seconds")
  yield* pass("10 seconds")
  yield* Fiber.join(other)
  expect(yield* host.snapshot).toMatchObject({ audit: { state: "degraded" } })
  down = false
  yield* pass("5 seconds")
  yield* Deferred.succeed(failing, undefined)
  expect(failureOf(yield* Fiber.join(call))).toMatchObject({ _tag: "ReplaceRolledBack", rollback: { state: "restored" } })
}))

it.effect("BEH-BR-196, 220: the gate may use any words, also those of the host, and both the error and the record tell whose they are", () => Effect.gen(function* () {
  for (const words of ["host-closed", "gate-timeout"]) {
    const { host, records } = yield* guardedHost(chain(), () => no(words))
    expect(yield* Effect.flip(host.plugin("b").remove())).toMatchObject({ _tag: "OperationRejected", refusal: { by: "gate", reason: words } })
    expect(the((yield* next(records))[0]).error).toEqual({ _tag: "OperationRejected", message: words, refusedBy: "gate" })
  }
}))

it.effect("BEH-BR-220: a refusal that cannot be recorded stays one, and the gap shows", () => Effect.gen(function* () {
  let down = false
  const { host } = yield* guardedHost(chain(), () => no("no"), { sink: audit(() => down ? Effect.fail(new AuditWriteFailed({ message: "store is down" })) : Effect.void) })
  down = true
  const call = yield* Effect.forkChild(Effect.exit(host.plugin("b").remove()))
  yield* pass("10 seconds")
  expect(failureOf(yield* Fiber.join(call))).toMatchObject({ _tag: "OperationRejected", refusal: { by: "gate", reason: "no" } })
  expect(yield* host.snapshot).toMatchObject({ audit: { state: "degraded" } })
  expect(yield* Effect.flip(host.plugin("b").remove())).toMatchObject({ _tag: "AuditUnavailable" })
}))

it.effect("BEH-BR-217: an acknowledgement is asked about even while the latch is set", () => Effect.gen(function* () {
  let down = false, answer: Effect.Effect<void, GateRefused> = no("who are you")
  const { host } = yield* guardedHost(chain(), (r) => r.operation === "acknowledgeAuditDegraded" ? answer : Effect.void, { sink: audit(() => down ? Effect.fail(new AuditWriteFailed({ message: "store is down" })) : Effect.void) })
  down = true
  const call = yield* Effect.forkChild(Effect.exit(host.plugin("b").remove()))
  yield* pass("10 seconds")
  yield* Fiber.join(call)
  yield* pass("10 seconds")
  down = false
  yield* pass("10 seconds")
  expect(yield* Effect.flip(host.audit.acknowledge(because("1", "checked")))).toMatchObject({ _tag: "OperationRejected", operation: "acknowledgeAuditDegraded", refusal: { by: "gate", reason: "who are you" } })
  expect(yield* host.snapshot).toMatchObject({ audit: { state: "degraded" } })
  answer = Effect.void
  yield* host.audit.acknowledge(because("1", "checked"))
  expect(yield* host.snapshot).toMatchObject({ audit: { state: "recording" } })
}))

it.effect("BEH-BR-222: a host without a gate asks nobody, and refuses the call of somebody who has one and takes it to be asked", () => Effect.gen(function* () {
  const { asked, guarded } = gate(() => no("no"))
  const { host } = yield* closable()
  expect(String(failureOf(yield* Effect.exit(guarded(host.install(service("a", A, []))))))).toContain("OperationGate is provided to this call, but the host was made without it")
  expect((yield* host.snapshot).plugins).toEqual([])
  yield* host.install(service("a", A, []))
  expect(asked).toEqual([])
  expect(yield* host.audit.controls).toMatchObject({ wired: { gate: false } })
}))
