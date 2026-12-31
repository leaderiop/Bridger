// The record of every change (references/core behaviours 22 to 24: BEH-BR-188, 190, 193 to 208 and 212 to 215).
import { expect } from "@effect/vitest"
import { Cause, Clock, Deferred, Effect, Fiber, Layer, Redacted, Schema } from "effect"
import { TestClock } from "effect/testing"
import { AuditRecord, AuditWriteFailed, Bridger, IdGenerator, Plugin, verifyAuditSequence } from "../src/index.js"
import { A, B, C, audit, brief, chain, failureOf, holding, id, installed, logged, recorder, service, settle, states, told, ann, by, next, pass, digested, the, because, withHealth } from "./support.js"
import { it, plants } from "./watched.js"

const counted = Effect.suspend(() => { let n = 0; return Effect.succeed({ next: Effect.sync(() => `id-${++n}`) }) })
/** A host whose records are kept; the first ones, of what is installed, are dropped. */
const audited = (plugins: ReadonlyArray<Plugin.Any>, options?: Bridger.BridgerOptions, store = audit()) => Effect.gen(function* () {
  const host = yield* store.wired(installed(plugins, options)).pipe(Effect.provideServiceEffect(IdGenerator, counted))
  yield* settle
  store.records.length = 0
  return { ...host, ...store }
})
const down = () => new AuditWriteFailed({ message: "store is down" })

it.effect("INV-BR-026, BEH-BR-194: without a sink nothing is recorded, nothing claims to be, and there is nothing to acknowledge", () => Effect.gen(function* () {
  const { host } = yield* installed(chain())
  expect(yield* host.snapshot).toMatchObject({ audit: { state: "unwired" } })
  expect(yield* host.audit.controls).toMatchObject({ wired: { audit: false } })
  expect(yield* host.audit.controls).not.toHaveProperty("auditPosition")
  const before = yield* host.snapshot
  yield* host.audit.acknowledge(because("1", "checked"))
  expect(yield* host.snapshot).toBe(before)
  expect((yield* host.shutdown()).audit).toEqual({ state: "unwired" })
  expect(yield* Effect.flip(host.audit.acknowledge(because("1", "checked")))).toMatchObject({ _tag: "HostClosed" })
}))

it.effect("BEH-BR-195, 196, 198, 199: a removal is its request, a record for each stop it causes, and its outcome", () => Effect.gen(function* () {
  yield* TestClock.setTime(Date.UTC(2026, 11, 28, 9, 15, 0, 123))
  const { host, records } = yield* audited([digested("1.0"), service("b", B, [A])])
  const { hostId, revision } = yield* host.snapshot
  yield* host.plugin("a").remove(by("req-1", "retired"))
  const [requested, stopB, stopA, completed, ...rest] = yield* next(records)
  expect(rest).toEqual([])
  const common = { schemaVersion: 1, hostId, timestamp: "2026-12-28T09:15:00.123Z", correlationId: "req-1", auditDropped: 0 }, system = { actor: { id: "bridger:system", kind: "system", display: "Bridger host" }, phase: "system", causationId: the(requested).recordId }
  const a = { version: "1.0", digest: "sha-1.0" }
  expect(requested).toEqual({ ...common, recordId: the(requested).recordId, auditSeq: 7, actor: ann, reason: "retired", operation: "remove", target: id("a"), phase: "requested", before: { state: "active", ...a, revision }, definition: a })
  expect(stopB).toEqual({ ...common, ...system, recordId: the(stopB).recordId, auditSeq: 8, operation: "system-stop", target: id("b"), before: { state: "stopping", revision: revision + 1 }, after: { state: "waiting", revision: revision + 2 } })
  expect(stopA).toEqual({ ...common, ...system, recordId: the(stopA).recordId, auditSeq: 9, operation: "system-stop", target: id("a"), before: { state: "stopping", ...a, revision: revision + 2 } })
  // Nothing of it links back: the companion pairs it by correlation, operation and target.
  expect(completed).toEqual({ ...common, recordId: the(completed).recordId, auditSeq: 10, actor: ann, reason: "retired", operation: "remove", target: id("a"), phase: "completed" })
  for (const r of [requested, stopB, stopA, completed]) expect(yield* Schema.decodeUnknownEffect(AuditRecord)(JSON.parse(JSON.stringify(r)))).toEqual(r)
  expect(Object.isFrozen(requested) && Object.isFrozen(the(requested).actor)).toBe(true)
  expect(yield* host.snapshot).toMatchObject({ audit: { state: "recording" } })
  expect(yield* host.audit.controls).toMatchObject({ wired: { audit: true }, auditPosition: { lastNumbered: 10, lastWritten: 10 } })
}))

it.effect("URS-BR-028: the trail alone tells which version ran: what was presented, what failed and what came back", () => Effect.gen(function* () {
  const { host, records } = yield* audited([digested("1.0")])
  yield* host.plugin("a").replace(digested("2.0", Effect.fail("no luck")), { configFrom: "source", ...by("up"), rollback: digested("1.0") }).pipe(Effect.flip)
  const seen = yield* next(records)
  expect(seen.map(told)).toEqual(["replace a requested", "system-stop a >starting", "system-start a >failed ActivationFailed", "replace a requested", "replace a completed", "system-start a >active", "replace a failed ReplaceRolledBack"])
  expect(seen[0]).toMatchObject({ definition: { version: "2.0", digest: "sha-2.0" }, before: { version: "1.0" } })
  expect(seen.map((r) => r.after?.version)).toEqual([undefined, "2.0", "2.0", undefined, "1.0", "1.0", "1.0"])
  expect(the(seen[2]).error).toEqual({ _tag: "ActivationFailed", message: "no luck" })
  // The way back is a change of its own, and says what it takes back.
  expect(seen[3]).toMatchObject({ definition: { version: "1.0" }, before: { state: "failed", version: "2.0" }, undoes: the(seen[0]).recordId })
  expect(seen[4]).toMatchObject({ undoes: the(seen[0]).recordId })
  expect(the(seen[5]).causationId).toBe(the(seen[3]).recordId)
  expect(the(seen[6]).error).toEqual({ _tag: "ReplaceRolledBack", message: "plugin a failed and was rolled back: no luck" })
  for (const r of seen.slice(1, 5)) expect(r).toMatchObject({ correlationId: "up", causationId: the(seen[0]).recordId })
  for (const name of ["definition", "undoes", "causationId"]) expect(seen[6]).not.toHaveProperty(name)
  yield* host.install(service("b", B, [A]))
  const added = yield* next(records)
  expect(added.map(told)).toEqual(["install b requested", "install b completed", "system-start b >active"])
  expect(added[0]).toMatchObject({ definition: {}, actor: { id: "bridger:unattributed" } })
  expect(added[0]).not.toHaveProperty("before")
}))

it.effect("BEH-BR-188: what is refused before the request writes nothing; what is decided after it is a failure on record", () => Effect.gen(function* () {
  const { host, records } = yield* audited([...chain(), Plugin.fromLayer({ id: "c", requires: [], provides: [C], config: Schema.Struct({ n: Schema.Number }) }, () => Layer.succeed(C, "c"))], { config: () => Effect.succeed({ n: 1 }), attribution: { requireReason: ["disable"] } })
  const seen = yield* recorder(host), before = yield* host.snapshot
  const refused: ReadonlyArray<readonly [Effect.Effect<unknown, { readonly _tag: string }>, string]> = [
    [host.plugin("nobody").remove(), "UnknownPlugin"], [host.plugin("a").disable(), "ReasonRequired"], [host.install(service("a", A, [])), "DuplicatePlugin"], [host.plugin("nobody").abort(), "UnknownPlugin"],
    [host.plugin("a").replace(service("a", B, []), { configFrom: "source" }), "DuplicateProvider"], [host.plugin("c").reconfigure({ config: { n: "one" } }), "ConfigInvalid"]
  ]
  for (const [call, tag] of refused) expect((yield* Effect.flip(call))._tag).toBe(tag)
  expect(yield* next(records)).toEqual([])
  expect(yield* host.snapshot).toBe(before)
  expect(seen.map(brief)).toEqual(["config-rejected c"])
  yield* host.use(A, () => Effect.flip(host.plugin("a").remove()))
  yield* Effect.flip(host.plugin("a").abort())
  yield* host.plugin("c").disable(by("1", "why"))
  yield* next(records).pipe(Effect.map((r) => expect(r.map((x) => [told(x), x.error?.message])).toEqual([
    ["remove a requested", undefined], ["remove a failed WouldDeadlock", "this would wait for plugin a, which waits for the caller"], ["abort a requested", undefined], ["abort a failed Conflict", "not possible for plugin a now: none of its stops is parked (not-parked)"],
    ["disable c requested", undefined], ["system-stop c >disabled", undefined], ["disable c completed", undefined]
  ])))
  yield* host.plugin("c").disable(by("2", "again"))
  yield* host.plugin("a").retry()
  expect((yield* next(records)).map(told)).toEqual(["disable c requested", "disable c completed noop", "retry a requested", "retry a completed noop"])
}))

it.effect("BEH-BR-200: a call that joins says whose outcome it shares, one that is overtaken says by whom", () => Effect.gen(function* () {
  const { host, records } = yield* audited(chain())
  const gate = yield* Deferred.make<void>()
  yield* holding(host, B, gate)
  yield* settle
  const calls: Array<Fiber.Fiber<unknown, unknown>> = []
  for (const call of [host.plugin("a").restart(by("one")), host.plugin("a").restart(by("two")), host.plugin("a").remove(by("three"))]) {
    calls.push(yield* Effect.forkChild(Effect.exit(call)))
    yield* settle
  }
  yield* Deferred.succeed(gate, undefined)
  yield* Effect.forEach(calls, Fiber.await)
  const seen = yield* next(records), find = (correlationId: string, phase: string) => seen.filter((r) => r.correlationId === correlationId && r.phase === phase)
  const [third] = find("three", "requested")
  expect(seen.map(told).slice(0, 3)).toEqual(["restart a requested", "restart a requested", "remove a requested"])
  expect(find("one", "superseded")).toMatchObject([{ causationId: the(third).recordId, error: { _tag: "Superseded" } }])
  expect(find("one", "joined")).toMatchObject([{ causationId: "two", error: { _tag: "Superseded" }, after: { state: "stopping" } }])
  expect(find("three", "system").map((r) => [told(r), r.causationId])).toEqual([["system-stop b >waiting", the(third).recordId], ["system-stop a", the(third).recordId]])
  expect(find("three", "completed")).toHaveLength(1)
  expect(seen).toHaveLength(8)
}))

it.effect("BEH-BR-074, 200: whoever carries a parked operation on names it, and the parked call is not answered twice", () => Effect.gen(function* () {
  const plugin = Plugin.fromLayer({ id: "a", requires: [], provides: [A], config: Schema.Struct({ db: Schema.Struct({ pool: Schema.Number, host: Schema.String }), hosts: Schema.Array(Schema.String) }) }, () => Layer.succeed(A, "a"))
  const config = (pool: number, ...hosts: Array<string>) => ({ db: { pool, host: "h" }, hosts })
  const { host, records } = yield* audited([plugin], { config: () => Effect.succeed(config(1, "x")), timeouts: { drain: "1 second" } })
  const gate = yield* Deferred.make<void>()
  yield* holding(host, A, gate)
  const parking = yield* Effect.forkChild(Effect.exit(host.plugin("a").reconfigure({ config: config(2, "x", "y"), onDrainTimeout: "park", ...by("one") })))
  yield* settle
  yield* pass("1 second")
  yield* Fiber.join(parking)
  const first = yield* next(records)
  expect(first.map(told)).toEqual(["reconfigure a requested {db.pool,hosts.1}", "reconfigure a failed {db.pool,hosts.1} DrainTimeout"])
  expect(the(the(first[1]).error).message).toBe("plugin a still had 1 lease (the application, which uses test/A) when the time was up: plugin a is parked (asked)")
  yield* host.plugin("a").restart({ drain: "1 second", onDrainTimeout: "revoke", ...by("two") }).pipe(Effect.forkChild)
  yield* settle
  yield* pass("1 second")
  const second = yield* next(records)
  expect(second.map(told)).toEqual(["restart a requested", "lease-revoked a >stopping", "system-stop a >starting", "restart a completed {db.pool,hosts.1}", "system-start a >active"])
  expect(second.filter((r) => r.resumes !== undefined).map((r) => [told(r), r.resumes])).toEqual([["restart a completed {db.pool,hosts.1}", the(first[0]).recordId]])
  for (const r of second.filter((r) => r.phase === "system")) expect(r).toMatchObject({ correlationId: "two", causationId: the(second[0]).recordId })
  // What was stored is what is cleared; the source's values are nobody's change.
  yield* host.plugin("a").reconfigure({ configFrom: "source" })
  yield* host.awaitIdle()
  expect((yield* next(records)).map(told)[0]).toBe("reconfigure a requested {db.pool,hosts.1}")
  yield* host.plugin("a").reconfigure({ configFrom: "source" })
  expect((yield* next(records)).map(told)).toEqual(["reconfigure a requested", "reconfigure a completed noop"])
}))

it.effect("BEH-BR-199: a parked operation that will not happen ends on record, by abort, by cascade and by the close", () => Effect.gen(function* () {
  for (const how of ["abort", "cascade", "shutdown"] as const) {
    const { host, records } = yield* audited([service("a", A, []), Plugin.fromLayer({ id: "b", requires: [A], provides: [B], config: Schema.Struct({ n: Schema.Number }) }, () => Layer.succeed(B, "b"))], { config: () => Effect.succeed({ n: 1 }), timeouts: { drain: "1 second", shutdown: "1 second" } })
    yield* holding(host, B, yield* Deferred.make<void>())
    const parking = yield* Effect.forkChild(Effect.exit(host.plugin("b").reconfigure({ config: { n: 2 }, onDrainTimeout: "park", ...by("one") })))
    yield* settle
    yield* pass("1 second")
    yield* Fiber.join(parking)
    const [parked] = yield* next(records)
    const end = yield* Effect.forkChild(how === "abort" ? host.plugin("b").abort(by("two")) : how === "cascade" ? host.plugin("a").remove({ onDrainTimeout: "revoke", ...by("two") }) : host.shutdown(by("two")))
    yield* settle
    yield* pass("1 second")
    yield* Fiber.join(end)
    const seen = yield* next(records)
    // The stop of a provider ends it only once that can no longer be undone.
    if (how === "cascade") expect(told(the(seen.splice(1, 1)[0]))).toBe("lease-revoked b >stopping")
    expect(seen.map(told).slice(0, 2), how).toEqual([`${how === "cascade" ? "remove a" : how === "abort" ? "abort b" : "shutdown"} requested`, `intent-ended b >${how === "abort" ? "active" : "stopping"} {n}`])
    expect(seen[1]).toMatchObject({ endsIntentOf: the(parked).recordId, causationId: the(seen[0]).recordId, correlationId: "two", actor: { id: "bridger:system" } })
    expect(seen.slice(2).map(told)).toEqual({
      abort: ["abort b completed"], cascade: ["system-stop b >waiting", "system-stop a", "remove a completed"], shutdown: ["lease-revoked b >stopping", "system-stop b", "system-stop a", "shutdown completed"]
    }[how])
  }
}))

it.effect("BEH-BR-190, 199: a failure while it runs is a root that its consequences name; so is a failing health check", () => Effect.gen(function* () {
  let ill = false, broken!: Plugin.RuntimeShape
  const a: Plugin.Any = withHealth(Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.map(Plugin.Runtime, (runtime) => { broken = runtime; return "a" }))), Effect.suspend(() => ill ? Effect.fail("slow") : Effect.void), { failureThreshold: 3 })
  const { host, records } = yield* audited([a, service("b", B, [A])])
  yield* pass("1 second")
  ill = true
  yield* pass("2 seconds")
  const [degraded, ...more] = yield* next(records)
  expect(more).toEqual([])
  expect(told(the(degraded))).toBe("health-degraded a >active")
  expect(degraded).not.toHaveProperty("causationId")
  expect(the(degraded).correlationId).toMatch(/^id-/)
  yield* broken.reportFailure(Cause.fail("lost"))
  const seen = yield* next(records)
  expect(seen.map(told)).toEqual(["runtime-failure a >stopping ActivationFailed", "system-stop b >waiting", "system-stop a >failed ActivationFailed"])
  expect(seen[0]).toMatchObject({ before: { state: "active" }, error: { message: "lost" } })
  expect(seen[0]).not.toHaveProperty("causationId")
  for (const r of seen.slice(1)) expect(r).toMatchObject({ causationId: the(seen[0]).recordId, correlationId: the(seen[0]).correlationId })
  yield* host.plugin("a").retry(by("again"))
  const again = yield* next(records)
  expect(again.map((r) => [told(r), r.causationId])).toEqual([["retry a requested", undefined], ["retry a completed", undefined], ["system-start a >active", the(again[0]).recordId], ["system-start b >active", the(again[0]).recordId]])
}))

it.effect("BEH-BR-197, 103: a record names fields, never values, and the application can redact what a plugin says", () => Effect.gen(function* () {
  const secret = "hunter2", store = audit()
  const plugin: Plugin.Any = Plugin.fromLayer({ id: "a", requires: [], provides: [A], config: Schema.Struct({ password: Schema.RedactedFromValue(Schema.String), n: Schema.Number }) }, () => Layer.effect(A, Effect.flatMap(Plugin.Config<{ readonly password: Redacted.Redacted<string>; readonly n: number }>(), ({ config: value }) =>
    Effect.gen(function* () {
      yield* Effect.addFinalizer(() => Effect.die(`cannot forget ${secret}`))
      return yield* Redacted.value(value.password) === "bad" ? Effect.fail(`${secret} is wrong`) : Effect.succeed("a")
    }))))
  const { host, records } = yield* audited([], { auditMessage: (message) => message.replaceAll(secret, "***") }, store)
  yield* host.install(plugin, { config: { password: secret, n: 1 } })
  yield* host.awaitIdle()
  yield* host.plugin("a").reconfigure({ config: { password: `${secret}!`, n: 1 } }).pipe(Effect.exit)
  yield* host.plugin("a").remove()
  yield* host.install(plugin, { config: { password: "bad", n: 1 }, onFailure: "report" })
  yield* host.awaitIdle()
  yield* host.plugin("a").disable().pipe(Effect.exit)
  const seen = yield* next(records)
  expect(JSON.stringify(seen)).not.toContain(secret)
  expect(JSON.stringify(seen)).not.toContain("bad")
  expect(seen.map((r) => [told(r), r.error?.message])).toEqual([
    ["install a requested {password,n}", undefined], ["install a completed {password,n}", undefined], ["system-start a >active", undefined],
    ["reconfigure a requested {password}", undefined], ["system-stop a >failed CleanupError", "cannot forget ***"], ["reconfigure a failed {password} CleanupError", "cannot forget ***"],
    ["remove a requested", undefined], ["remove a completed", undefined],
    ["install a requested {password,n}", undefined], ["install a completed {password,n}", undefined], ["system-start a >failed CleanupError", "*** is wrong; then its cleanup failed: cannot forget ***"],
    ["disable a requested", undefined], ["disable a failed Conflict", "not possible for plugin a now: its cleanup has failed, so call `retryCleanup` or `remove` (cleanup-failure)"]
  ])
  yield* host.plugin("a").replace(digested("1"), { configFrom: "source", rollback: digested("1") }).pipe(Effect.exit)
  yield* host.plugin("a").remove().pipe(Effect.exit)
  yield* next(records)
  yield* host.install(digested("1"))
  yield* Effect.exit(host.plugin("a").replace(digested("2", Effect.fail(secret)), { configFrom: "source", rollback: digested("1") }))
  expect((yield* next(records)).filter((r) => r.error).map((r) => r.error)).toEqual([{ _tag: "ActivationFailed", message: "***" }, { _tag: "ReplaceRolledBack", message: "plugin a failed and was rolled back: ***" }])
  const careless = yield* audited([], { auditMessage: () => { throw new Error(secret) } })
  yield* careless.host.install(digested("1", Effect.fail(secret)), { onFailure: "report" })
  expect(the((yield* next(careless.records)).at(-1)).error).toEqual({ _tag: "ActivationFailed", message: "withheld: auditMessage failed" })
  // What has no fields has none to name.
  yield* careless.host.install({ ...service("b", B, []), config: Schema.Array(Schema.String) }, { config: [secret] })
  expect(the((yield* next(careless.records))[0]).configChange).toEqual({ paths: [] })
}))

it.effect("BEH-BR-196: what UTF-8 cannot hold is replaced in every record of the call, which says so", () => Effect.gen(function* () {
  const { host, records } = yield* audited([service("a", A, [])])
  yield* host.plugin("a").restart(by("r-\uD800", "half \uDC00 and whole \u{1F600}"))
  const seen = yield* next(records)
  expect(seen.map((r) => [told(r), r.correlationId, r.reason, r.sanitized])).toEqual([
    ["restart a requested", "r-\uFFFD", "half \uFFFD and whole \u{1F600}", true], ["system-stop a >starting", "r-\uFFFD", undefined, undefined],
    ["restart a completed", "r-\uFFFD", "half \uFFFD and whole \u{1F600}", true], ["system-start a >active", "r-\uFFFD", undefined, undefined]
  ])
  yield* host.plugin("a").retry(by("\uDC00"))
  expect((yield* next(records)).map((r) => [r.correlationId, r.sanitized])).toEqual([["\uFFFD", true], ["\uFFFD", true]])
}))

// ---- a sink that fails
it.effect("INV-BR-023, 027, BEH-BR-202, 203: a request that cannot be written changes nothing; its record is tried again, the same one, and answered", () => Effect.gen(function* () {
  let broken = false
  const tries: Array<readonly [at: number, record: AuditRecord]> = []
  const store = audit((r) => Effect.flatMap(Clock.currentTimeMillis, (now) => { tries.push([now, r]); return broken ? Effect.fail(down()) : Effect.void }))
  const { host, records } = yield* audited(chain(), { timeouts: { audit: "1 second" } }, store)
  const before = yield* host.snapshot, seen = yield* recorder(host)
  broken = true
  tries.length = 0
  const call = yield* Effect.forkChild(Effect.exit(host.plugin("a").remove()))
  yield* pass("999 millis")
  expect(call.pollUnsafe()).toBeUndefined()
  yield* pass("1 millis")
  expect(failureOf(yield* Fiber.join(call))).toMatchObject({ _tag: "AuditUnavailable", operation: "remove" })
  expect(yield* host.snapshot).toBe(before)
  expect(seen).toEqual([])
  yield* pass("900 millis")
  expect(tries.map(([at]) => at)).toEqual([0, 100, 300, 700, 1500])
  expect(new Set(tries.map(([, r]) => JSON.stringify(r))).size).toBe(1)
  broken = false
  yield* pass("1 second")
  expect((yield* next(records)).map((r) => [r.auditSeq, told(r)])).toEqual([[7, "remove a requested"], [8, "remove a failed AuditUnavailable"]])
}))

it.effect("BEH-BR-202, 204: a sink that dies or does not answer counts as failing", () => Effect.gen(function* () {
  yield* plants("defects")
  let answer: Effect.Effect<void, AuditWriteFailed> = Effect.void, tries = 0
  const { host, records } = yield* audited([service("a", A, [])], { timeouts: { audit: "1 second" } }, audit(() => { tries++; return answer }))
  for (const [bad, at] of [[Effect.die("bug"), 100], [Effect.never, 1100], [Effect.interrupt, 100]] as const) {
    answer = bad
    tries = 0
    const call = yield* Effect.forkChild(Effect.exit(host.plugin("a").retry()))
    yield* settle
    answer = Effect.void
    yield* pass(at - 1)
    expect(tries).toBe(1)
    yield* pass(1)
    expect(tries).toBeGreaterThan(1)
    yield* Fiber.join(call)
    expect((yield* next(records)).map((r) => r.phase)).toEqual(["requested", at === 100 ? "completed" : "failed"])
  }
}))

it.effect("INV-BR-029, BEH-BR-205, 206: once an outcome is not written every change is refused, until somebody who gives a name and a reason says so", () => Effect.gen(function* () {
  let broken = false
  const { host, records } = yield* audited(chain(), { timeouts: { audit: "1 second" } }, audit(() => broken ? Effect.fail(down()) : Effect.void))
  const seen = yield* recorder(host), blocked = yield* Deferred.make<void>()
  yield* holding(host, B, blocked)
  const call = yield* Effect.forkChild(host.plugin("b").remove(by("bad")))
  yield* settle
  broken = true
  yield* Deferred.succeed(blocked, undefined)
  // Its change was made, so it succeeds.
  yield* Fiber.join(call)
  expect((yield* host.snapshot).audit.state).toBe("recording")
  yield* pass("1 second")
  expect(yield* host.snapshot).toMatchObject({ audit: { state: "degraded" } })
  expect(seen.filter((e) => e.type === "audit-degraded")).toMatchObject([{ message: "the system record of system-stop b was not written in 1000 ms", revision: (yield* host.snapshot).revision }])
  // Of all that were late by then, the first.
  expect(yield* Effect.flip(host.plugin("a").remove())).toMatchObject({ _tag: "AuditUnavailable", operation: "remove", message: "records may be missing from the audit trail: the system record of system-stop b was not written in 1000 ms" })
  expect(yield* host.use(A, Effect.succeed)).toBe("a")
  for (const [options, tag] of [[{}, "Unattributed"], [by("x"), "ReasonRequired"], [{ context: { actor: { id: "bridger:unattributed", kind: "system" }, reason: "x" } }, "Unattributed"]] as const)
    // @ts-expect-error the first says nothing of who calls, the second not why
    expect(yield* Effect.flip(host.audit.acknowledge(options))).toMatchObject({ _tag: tag, operation: "acknowledgeAuditDegraded" })
  // It waits behind all that is not written yet.
  const early = yield* Effect.forkChild(Effect.exit(host.audit.acknowledge(because("early", "looked"))))
  yield* pass("1 second")
  expect(failureOf(yield* Fiber.join(early))).toMatchObject({ _tag: "AuditUnavailable" })
  broken = false
  yield* pass("2 seconds")
  // The store is back, but nobody has looked.
  expect((yield* host.snapshot).audit.state).toBe("degraded")
  expect((yield* next(records)).map(told)).toEqual(["remove b requested", "system-stop b", "remove b completed", "acknowledgeAuditDegraded requested", "acknowledgeAuditDegraded failed AuditUnavailable"])
  yield* host.audit.acknowledge(because("ack", "store restored"))
  expect((yield* host.snapshot).audit.state).toBe("recording")
  yield* host.audit.acknowledge(because("ack", "store restored"))
  const acknowledged = yield* next(records)
  expect(acknowledged.map((r) => [told(r), r.droppedSinceAck])).toEqual([["acknowledgeAuditDegraded requested", 0], ["acknowledgeAuditDegraded completed", 0], ["acknowledgeAuditDegraded requested", 0], ["acknowledgeAuditDegraded completed noop", 0]])
  for (const field of ["target", "definition", "before", "after"]) expect(acknowledged[0]).not.toHaveProperty(field)
  expect(seen.map((e) => e.type).filter((type) => type.startsWith("audit"))).toEqual(["audit-degraded", "audit-acknowledged"])
  yield* host.plugin("a").remove()
}))

it.effect("BEH-BR-202: with 1024 records waiting the next is lost, counted and told; a call that loses its request fails at once", () => Effect.gen(function* () {
  let wait = false, open = yield* Deferred.make<void>()
  const { lines, layer } = logged()
  yield* Effect.gen(function* () {
    const { host, records } = yield* audited([service("a", A, [])], { timeouts: { audit: "1 hour" } }, audit(() => wait ? Deferred.await(open) : Effect.void))
    wait = true
    const calls = yield* Effect.forEach(Array.from({ length: 1025 }), () => Effect.forkChild(Effect.exit(host.plugin("a").retry())))
    yield* settle
    expect((yield* host.snapshot).audit).toEqual({ state: "recording", dropped: 0 })
    expect(yield* Effect.flip(host.plugin("a").retry())).toMatchObject({ _tag: "AuditUnavailable", message: "too many records wait for the audit sink" })
    yield* settle
    expect(yield* host.snapshot).toMatchObject({ audit: { state: "degraded", dropped: 1 } })
    yield* Effect.flip(host.audit.acknowledge(because("ack", "looked")))
    yield* settle
    expect(yield* host.snapshot).toMatchObject({ audit: { state: "degraded", dropped: 2 } })
    wait = false
    yield* Deferred.succeed(open, undefined)
    yield* Effect.forEach(calls, Fiber.await)
    yield* Effect.repeat(settle, { until: () => Effect.map(host.audit.controls, ({ auditPosition }) => the(auditPosition).lastWritten >= 2053) })
    // One that fails has acknowledged nothing.
    wait = true
    open = yield* Deferred.make<void>()
    const given = yield* Effect.forkChild(host.audit.acknowledge(because("ack", "looked")))
    yield* settle
    yield* Fiber.interrupt(given)
    wait = false
    yield* Deferred.succeed(open, undefined)
    yield* host.audit.acknowledge(because("ack", "looked"))
    yield* host.audit.acknowledge(because("ack", "looked"))
    const seen = yield* next(records)
    expect(seen).toHaveLength(2056)
    expect(seen.slice(-6).map((r) => [r.droppedSinceAck, r.auditDropped])).toEqual([[2, 2], [2, 2], [2, 2], [2, 2], [0, 2], [0, 2]])
    expect(the(seen[0]).auditDropped).toBe(0)
    expect(verifyAuditSequence(seen)).toMatchObject({ gaps: [{ after: 0 }], duplicates: [], outOfOrder: [] })
  }).pipe(Effect.provide(layer))
  expect(lines.filter((line) => line.includes("was dropped"))).toEqual(["Error Bridger: records may be missing from the audit trail: the requested record of retry a was dropped, as 1024 others wait for the sink", "Error Bridger: records may be missing from the audit trail: the requested record of acknowledgeAuditDegraded was dropped, as 1024 others wait for the sink"])
}))

it.effect("BEH-BR-202: a record the sink can never store gives way to a stub with its number", () => Effect.gen(function* () {
  let refusals = 1
  const { host, records } = yield* audited([service("a", A, [])], {}, audit((r) => r.reason === "unstorable" || (r.error?._tag === "UnrepresentableRecord" && refusals-- > 0) ? Effect.fail(new AuditWriteFailed({ message: "no", permanent: true })) : Effect.void))
  const call = yield* Effect.forkChild(host.plugin("a").reconfigure({ configFrom: "source", ...by("1", "unstorable") }))
  // The stub is refused as well, once, and then tried like any record.
  yield* settle
  expect(call.pollUnsafe()).toBeUndefined()
  yield* pass("100 millis")
  yield* Fiber.join(call)
  const seen = yield* next(records)
  expect(seen.map((r) => [r.auditSeq, r.phase, r.reason, r.sanitized, r.error?._tag])).toEqual([[4, "requested", undefined, true, "UnrepresentableRecord"], [5, "completed", undefined, true, "UnrepresentableRecord"]])
  expect(seen[0]).toMatchObject({ actor: ann, correlationId: "1", target: id("a") })
  yield* host.install({ ...service("b", B, []), config: Schema.Struct({ n: Schema.Number }) }, { config: { n: 1 }, ...by("2", "unstorable") })
  const stubs = yield* next(records)
  expect(stubs.map(told)).toEqual(["install b requested UnrepresentableRecord", "install b completed UnrepresentableRecord", "system-start b >active"])
}))

// ---- interruption
it.effect("INV-BR-010, 022, BEH-BR-067, 188: an interrupted caller leaves one outcome: \"Interrupted\" before the change is decided, its own after", () => Effect.gen(function* () {
  const open = yield* Deferred.make<void>(), gate = yield* Deferred.make<void>()
  let wait = false
  const { host, records } = yield* audited(chain(), {}, audit(() => wait ? Deferred.await(open) : Effect.void))
  wait = true
  const early = yield* Effect.forkChild(host.plugin("b").remove())
  yield* settle
  yield* Fiber.interrupt(early)
  wait = false
  yield* Deferred.succeed(open, undefined)
  yield* pass("1 minute")
  expect((yield* next(records)).map((r) => [told(r), r.error?.message])).toEqual([["remove b requested", undefined], ["remove b failed Interrupted", "caller interrupted before its intent was recorded"]])
  expect(states(yield* host.snapshot)).toEqual({ a: "active", b: "active" })
  // One that waits for its turn has decided nothing either; the one it waits for has.
  yield* holding(host, B, gate)
  const late = yield* Effect.forkChild(host.plugin("a").remove(by("late")))
  yield* settle
  const waiting = yield* Effect.forkChild(host.plugin("b").enable(by("waiting")))
  yield* settle
  yield* Fiber.interrupt(waiting)
  yield* Fiber.interrupt(late)
  yield* Deferred.succeed(gate, undefined)
  expect((yield* next(records)).map(told)).toEqual(["remove a requested", "enable b requested", "enable b failed Interrupted", "system-stop b >waiting", "system-stop a", "remove a completed"])
}))

// ---- the close
it.effect("BEH-BR-106, 108, 109: the trail ends with the outcome of the close, after that of every call it cut short", () => Effect.gen(function* () {
  const { close, host, records } = yield* audited(chain())
  const gate = yield* Deferred.make<void>()
  yield* holding(host, B, gate)
  const cut = yield* Effect.forkChild(Effect.exit(host.plugin("a").remove(by("cut"))))
  yield* settle
  const first = yield* Effect.forkChild(host.shutdown(by("first")))
  yield* settle
  const second = yield* Effect.forkChild(host.shutdown(by("second")))
  yield* settle
  yield* Deferred.succeed(gate, undefined)
  const report = yield* Fiber.join(first)
  expect(yield* Fiber.join(second)).toBe(report)
  yield* Fiber.join(cut)
  const seen = yield* next(records), requested = (correlationId: string) => the(seen.find((r) => r.phase === "requested" && r.correlationId === correlationId)).recordId
  expect(seen.map((r) => [told(r), r.correlationId, r.causationId])).toEqual([
    ["remove a requested", "cut", undefined], ["shutdown requested", "first", undefined], ["remove a failed HostClosed", "cut", undefined], ["shutdown requested", "second", undefined],
    ["system-stop b", "first", requested("first")], ["system-stop a", "first", requested("first")], ["shutdown joined", "first", "second"], ["shutdown completed", "first", undefined]
  ])
  expect(report).toMatchObject({ audit: { state: "recording", lastWritten: the(seen.at(-4)).auditSeq } })
  // Over is over: no record of a call that only fetches the report, nor of the scope's end.
  expect(yield* host.shutdown()).toBe(report)
  yield* close
  expect(records).toEqual([])
  const { auditPosition, closed } = yield* host.audit.controls
  expect(yield* closed).toEqual({ state: "recording", ...auditPosition })
  expect(auditPosition).toEqual({ lastNumbered: the(seen.at(-1)).auditSeq, lastWritten: the(seen.at(-1)).auditSeq })
}))

it.effect("BEH-BR-105, 108, 190: the end of the scope is the host's own request; a refused shutdown leaves no record", () => Effect.gen(function* () {
  const refused: Array<unknown> = []
  const self = Plugin.fromLayer({ id: "self", requires: [Bridger.Host], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () { refused.push(yield* Effect.flip((yield* Bridger.Host).shutdown(by("in", "tired")))) })))
  const { close, host, records } = yield* audited([], { attribution: { require: true, requireReason: ["shutdown"] } })
  yield* host.install(self, by("in"))
  yield* settle
  expect(refused).toMatchObject([{ _tag: "WouldDeadlock" }])
  yield* close
  const seen = yield* next(records)
  expect(seen.map(told)).toEqual(["install self requested", "install self completed", "system-start self >active", "shutdown requested", "system-stop self", "shutdown completed"])
  expect(seen.at(-1)).toMatchObject({ actor: { id: "bridger:system" }, correlationId: the(seen.at(-3)).correlationId })
  expect(seen.at(-1)).not.toHaveProperty("reason")
}))

it.effect("BEH-BR-108, 110, 208, 213: a dead sink does not keep the host from closing, and what it never took is told", () => Effect.gen(function* () {
  let broken = false, tries = 0
  const { lines, layer } = logged()
  yield* Effect.gen(function* () {
    const { close, host } = yield* audited([service("a", A, [])], { timeouts: { audit: "1 second" } }, audit(() => { tries++; return broken ? Effect.fail(down()) : Effect.void }))
    const seen = yield* recorder(host)
    broken = true
    const call = yield* Effect.forkChild(host.shutdown())
    yield* settle
    expect(states(yield* host.snapshot)).toEqual({ a: "active" })
    yield* pass("1 second")
    const report = yield* Fiber.join(call)
    expect(report).toMatchObject({ stopped: [id("a")], audit: { state: "degraded", lastWritten: 3 } })
    const last = yield* host.snapshot
    const closing = yield* Effect.forkChild(close)
    yield* pass("1 second")
    yield* Fiber.join(closing)
    expect(yield* (yield* host.audit.controls).closed).toEqual({ state: "degraded", lastNumbered: 4, lastWritten: 3 })
    expect(yield* host.snapshot).toBe(last)
    expect(the(seen.at(-1)).type).toBe("closed")
    tries = 0
    yield* pass("1 minute")
    expect(tries).toBe(0)
  }).pipe(Effect.provide(layer))
  expect(lines.filter((line) => line.includes("did not take"))).toHaveLength(1)
  expect(lines.filter((line) => line.includes("is lost"))).toEqual(["shutdown", "system-stop a", "shutdown"].map((what, i) => `Error Bridger: the ${["requested", "system", "completed"][i]} record of ${what} is lost: the host closed before the audit sink took it`))
}))

it.effect("BEH-BR-108, 205: what fails only after the last snapshot is told by the tail alone; a lost request of a call is no lost change", () => Effect.gen(function* () {
  for (const phase of ["completed", "requested"] as const) {
    const { close, host } = yield* audited([service("a", A, [])], { timeouts: { audit: "1 second" } }, audit((r) => r.phase === phase && (r.operation === "shutdown") === (phase === "completed") && r.auditSeq > 3 ? Effect.never : Effect.void))
    if (phase === "requested") yield* Effect.forkChild(Effect.exit(host.plugin("a").retry()))
    yield* settle
    const closing = yield* Effect.forkChild(close)
    yield* pass(phase === "completed" ? "1 second" : "500 millis")
    if (phase === "completed") {
      yield* Fiber.join(closing)
      expect(yield* host.shutdown()).toMatchObject({ audit: { state: "recording" } })
      expect(yield* (yield* host.audit.controls).closed).toEqual({ state: "degraded", lastNumbered: 6, lastWritten: 5 })
      expect((yield* host.snapshot).audit.state).toBe("recording")
    } else {
      yield* pass("5 seconds")
      yield* Fiber.join(closing)
      expect(yield* (yield* host.audit.controls).closed).toMatchObject({ state: "degraded", lastNumbered: 4, lastWritten: 3 })
    }
  }
}))

it.effect("BEH-BR-215: gaps, doubles and disorder are found for each host, and nothing else is", () => Effect.sync(() => {
  const r = (hostId: string, auditSeq: number, recordId = `${hostId}${auditSeq}`): AuditRecord => ({ schemaVersion: 1, hostId, auditSeq, recordId, auditDropped: 0, timestamp: "", actor: ann, correlationId: "", operation: "remove", phase: "requested" })
  expect(verifyAuditSequence([])).toEqual({ gaps: [], duplicates: [], outOfOrder: [] })
  expect(verifyAuditSequence([r("x", 1), r("y", 1), r("x", 2)])).toEqual({ gaps: [], duplicates: [], outOfOrder: [] })
  expect(verifyAuditSequence(new Set([r("x", 3), r("y", 2), r("x", 7), r("x", 6), r("y", 2, "again"), r("y", 1)]))).toEqual({
    gaps: [{ hostId: "x", after: 0, before: 3 }, { hostId: "x", after: 3, before: 6 }],
    duplicates: [{ hostId: "y", auditSeq: 2, recordIds: ["y2", "again"] }],
    outOfOrder: [{ hostId: "x", auditSeq: 6, index: 3 }, { hostId: "y", auditSeq: 1, index: 5 }]
  })
}))

it.effect("BEH-BR-108: a scope that ends during a shutdown waits for the last record of that shutdown", () => Effect.gen(function* () {
  const open = yield* Deferred.make<void>()
  const { close, host, records } = yield* audited([service("a", A, [])], {}, audit((r) => r.phase !== "requested" ? Effect.void : r.operation === "shutdown" ? Deferred.await(open) : r.operation === "retry" ? Effect.sleep("1 second") : Effect.void))
  const call = yield* Effect.forkChild(host.shutdown(by("asked")))
  yield* settle
  // Not refused: the shutdown is not decided before its request is written.
  yield* Effect.forkChild(Effect.exit(host.plugin("a").retry()))
  yield* settle
  yield* Deferred.succeed(open, undefined)
  yield* settle
  const closing = yield* Effect.forkChild(close)
  yield* pass("1 second")
  yield* Fiber.join(call)
  yield* Fiber.join(closing)
  expect(records.map(told)).toEqual(["shutdown requested", "retry a requested", "system-stop a", "retry a failed HostClosed", "shutdown completed"])
  expect(yield* (yield* host.audit.controls).closed).toMatchObject({ state: "recording" })
}))

it.effect("BEH-BR-109, 205: a host whose trail is in doubt can be shut down; nothing changes its last snapshot", () => Effect.gen(function* () {
  let broken = false
  const { close, host } = yield* audited([service("a", A, [])], { base: Bridger.base({ provides: [], build: Layer.effectDiscard(Effect.addFinalizer(() => Effect.sleep("1 minute"))) }), timeouts: { audit: "1 second" } }, audit(() => broken ? Effect.fail(down()) : Effect.void))
  const retrying = yield* Effect.forkChild(Effect.exit(host.plugin("a").retry()))
  yield* Fiber.join(retrying)
  broken = true
  yield* Effect.forkChild(Effect.exit(host.plugin("a").retry()))
  yield* pass("1 second")
  yield* pass("1 second")
  expect(yield* Effect.flip(host.plugin("a").retry())).toMatchObject({ _tag: "AuditUnavailable" })
  broken = false
  yield* pass("1 minute")
  expect(yield* host.shutdown()).toMatchObject({ stopped: [id("a")], audit: { state: "degraded" } })
  yield* Effect.forkChild(close)
  yield* pass("1 minute")
  // Here it is only the outcome of the shutdown that comes too late, while the base is still being released.
  const other = yield* audited([], { base: Bridger.base({ provides: [], build: Layer.effectDiscard(Effect.addFinalizer(() => Effect.sleep("1 minute"))) }), timeouts: { audit: "1 second" } }, audit((r) => r.operation === "shutdown" && r.phase === "completed" ? Effect.fail(down()) : Effect.void))
  yield* Effect.forkChild(other.close)
  yield* settle
  const last = yield* other.host.snapshot
  yield* pass("2 seconds")
  expect(yield* other.host.snapshot).toBe(last)
  yield* pass("2 minutes")
  expect(yield* (yield* other.host.audit.controls).closed).toMatchObject({ state: "degraded" })
}))

it.effect("BEH-BR-190, 199: a stop names what drives it, not what waits for it, and a build nobody waits for leaves no start", () => Effect.gen(function* () {
  let broken!: Plugin.RuntimeShape
  const gate = yield* Deferred.make<void>()
  const a: Plugin.Any = Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.map(Plugin.Runtime, (runtime) => { broken = runtime; return "a" })))
  const { host, records } = yield* audited([a, service("b", B, [A])])
  yield* holding(host, B, gate)
  const removing = yield* Effect.forkChild(host.plugin("a").remove(by("cause")))
  yield* settle
  const disabling = yield* Effect.forkChild(host.plugin("b").disable(by("waits")))
  yield* settle
  yield* Deferred.succeed(gate, undefined)
  yield* Fiber.join(removing)
  yield* Fiber.join(disabling)
  const seen = yield* next(records)
  expect(seen.filter((r) => r.phase === "system").map((r) => [told(r), r.correlationId, r.causationId])).toEqual([["system-stop b >waiting", "cause", the(seen[0]).recordId], ["system-stop a", "cause", the(seen[0]).recordId]])
  // The close takes over what a failure began, and what it leads to is then gone, not failed.
  yield* host.install(a)
  const held = yield* Deferred.make<void>()
  yield* holding(host, A, held)
  yield* settle
  yield* broken.reportFailure(Cause.fail("lost"))
  const closing = yield* Effect.forkChild(host.shutdown(by("close")))
  yield* settle
  yield* Deferred.succeed(held, undefined)
  yield* Fiber.join(closing)
  const end = yield* next(records), stop = the(end.find((r) => r.operation === "system-stop"))
  expect(stop).toMatchObject({ correlationId: "close", causationId: the(end.find((r) => r.operation === "shutdown")).recordId })
  expect(stop).not.toHaveProperty("error")
  // Both are already cleaning up when somebody else takes over.
  for (const how of ["remove", "shutdown"] as const) {
    let failing!: Plugin.RuntimeShape
    const slow = yield* Deferred.make<void>()
    const x: Plugin.Any = Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.gen(function* () {
      failing = yield* Plugin.Runtime
      if (how === "shutdown") yield* Effect.addFinalizer(() => Deferred.await(slow))
      return "a"
    })))
    const other = yield* audited(how === "remove" ? [x, service("b", B, [A], [], Deferred.await(slow))] : [x])
    if (how === "remove") yield* Effect.forkChild(Effect.exit(other.host.plugin("a").restart(by("first"))))
    else yield* failing.reportFailure(Cause.fail("lost"))
    yield* settle
    const over = yield* Effect.forkChild(how === "remove" ? other.host.plugin("a").remove(by("second")) : other.host.shutdown(by("second")))
    yield* settle
    yield* Deferred.succeed(slow, undefined)
    yield* Fiber.join(over)
    const seen = yield* next(other.records), { recordId } = the(seen.find((r) => r.phase === "requested" && r.correlationId === "second"))
    expect(seen.filter((r) => r.operation === "system-stop").map((r) => [told(r), r.causationId]), how).toEqual(how === "remove" ? [["system-stop b >waiting", recordId], ["system-stop a", recordId]] : [["system-stop a", recordId]])
  }
  // Builds that a call overtakes.
  for (const [outcome, stop] of [[Effect.succeed("a"), ["system-stop a >disabled"]], [Effect.fail("late"), []]] as const) {
    const built = yield* Deferred.make<void>(), other = yield* audited([])
    yield* other.host.install(digested("1", Effect.andThen(Deferred.await(built), outcome)), { onFailure: "report" })
    const off = yield* Effect.forkChild(other.host.plugin("a").disable())
    yield* settle
    yield* Deferred.succeed(built, undefined)
    yield* Fiber.join(off)
    expect((yield* next(other.records)).map(told)).toEqual(["install a requested", "install a completed", "disable a requested", ...stop, "disable a completed"])
  }
}))

it.effect("BEH-BR-202: a list whose scope cannot be stored is on record without it", () => Effect.gen(function* () {
  const { host, records } = yield* audited([], {}, audit((r) => r.list?.scope === "unstorable" ? Effect.fail(new AuditWriteFailed({ message: "no", permanent: true })) : Effect.void))
  yield* host.reconcile("unstorable", [], { onFailure: "report" })
  expect((yield* next(records)).map((r) => [r.operation, r.phase, "list" in r, r.error?._tag])).toEqual([["reconcile", "requested", false, "UnrepresentableRecord"], ["reconcile", "completed", false, "UnrepresentableRecord"]])
}))

it.effect("BEH-BR-188, 197: a configuration is read once for a call; what it changes is told apart from what it repeats", () => Effect.gen(function* () {
  let source = { n: 1 }, reads = 0
  const plugin = (version: string) => Plugin.fromLayer({ id: "a", requires: [], provides: [A], config: Schema.Struct({ n: Schema.Number }), volatile: ["n"], meta: { version } }, () => Layer.succeed(A, "a"))
  const { host, records } = yield* audited([plugin("1")], { config: () => Effect.sync(() => { reads++; return source }) })
  // The same values as the source gives, but now of its own; then again; then without.
  for (const value of [{ n: 1 }, { n: 1 }, { n: 2 }]) yield* host.plugin("a").reconfigure({ config: value })
  expect((yield* next(records)).filter((r) => r.phase === "completed").map(told)).toEqual(["reconfigure a completed {}", "reconfigure a completed noop {}", "reconfigure a completed {n}"])
  yield* host.plugin("a").replace(plugin("2"), { configFrom: "source" })
  expect((yield* next(records)).filter((r) => r.phase === "requested").map(told)).toEqual(["replace a requested {n}"])
  source = { n: 3 }
  reads = 0
  yield* host.plugin("a").reconfigure({ configFrom: "source" })
  expect(reads).toBe(1)
  expect((yield* next(records)).map(told)).toEqual(["reconfigure a requested", "reconfigure a completed"])
}))

it.effect("INV-BR-010, BEH-BR-188: a call can be interrupted in every wait before its change is decided", () => Effect.gen(function* () {
  let read: Effect.Effect<void> = Effect.void, clean: Effect.Effect<void> = Effect.void
  const plugin = Plugin.fromLayer({ id: "a", requires: [], provides: [A], config: Schema.Struct({ n: Schema.Number }) }, () => Layer.effect(A, Effect.as(Effect.addFinalizer(() => Effect.suspend(() => clean)), "a")))
  const again = Plugin.fromLayer({ id: "a", requires: [], provides: [A], config: Schema.Struct({ n: Schema.Number }) }, () => Layer.effect(A, Effect.as(Effect.addFinalizer(() => Effect.suspend(() => clean)), "again")))
  const open = yield* Deferred.make<void>()
  const { host, records } = yield* audited([plugin], { config: () => Effect.suspend(() => Effect.as(read, { n: 1 })) }, audit((r) => r.operation === "reconfigure" && r.phase === "requested" ? Deferred.await(open) : Effect.void))
  const gate = yield* Deferred.make<void>(), cleaned = yield* Deferred.make<void>()
  // While it is checked: no record.
  read = Deferred.await(gate)
  const checking = yield* Effect.forkChild(host.plugin("a").reconfigure({ configFrom: "source" }))
  yield* settle
  yield* Fiber.interrupt(checking)
  read = Effect.void
  yield* Deferred.succeed(gate, undefined)
  expect(yield* next(records)).toEqual([])
  // While it is read again, for a definition that came between; and while another call waits for that.
  const swapping = yield* Effect.forkChild(host.plugin(again).replace(again, { configFrom: "source" }))
  const reading = yield* Effect.forkChild(host.plugin("a").reconfigure({ configFrom: "source" }))
  yield* settle
  const late = yield* Deferred.make<void>()
  yield* Fiber.join(swapping)
  read = Deferred.await(late)
  yield* Deferred.succeed(open, undefined)
  yield* settle
  const behind = yield* Effect.forkChild(host.plugin("a").restart())
  yield* settle
  yield* Fiber.interrupt(behind)
  yield* Fiber.interrupt(reading)
  read = Effect.void
  yield* settle
  expect(records.filter((r) => r.phase === "failed").map(told)).toEqual(["restart a failed Interrupted", "reconfigure a failed Interrupted"])
  yield* next(records)
  // While a cleanup is tried again.
  clean = Effect.die("busy")
  yield* Effect.exit(host.plugin("a").disable())
  yield* next(records)
  clean = Deferred.await(cleaned)
  const retrying = yield* Effect.forkChild(Effect.exit(host.plugin("a").retryCleanup()))
  yield* settle
  const enabling = yield* Effect.forkChild(host.plugin("a").enable())
  yield* settle
  yield* Fiber.interrupt(enabling)
  yield* settle
  expect((yield* next(records)).map(told)).toEqual(["retryCleanup a requested", "enable a requested", "enable a failed Interrupted"])
  yield* Deferred.succeed(cleaned, undefined)
  yield* Fiber.join(retrying)
}))

it.effect("BEH-BR-108: a call that is still being checked when the host closes is refused without a record", () => Effect.gen(function* () {
  let read: Effect.Effect<void> = Effect.void
  const gate = yield* Deferred.make<void>()
  const plugin = Plugin.fromLayer({ id: "a", requires: [], provides: [A], config: Schema.Struct({ n: Schema.Number }) }, () => Layer.succeed(A, "a"))
  const { close, host, records } = yield* audited([plugin], { config: () => Effect.suspend(() => Effect.as(read, { n: 1 })) })
  read = Deferred.await(gate)
  const late = yield* Effect.forkChild(Effect.exit(host.plugin("a").reconfigure({ configFrom: "source" })))
  yield* settle
  yield* host.shutdown()
  yield* Deferred.succeed(gate, undefined)
  expect(failureOf(yield* Fiber.join(late))).toMatchObject({ _tag: "HostClosed" })
  yield* close
  expect(records.map(told)).toEqual(["shutdown requested", "system-stop a", "shutdown completed"])
}))

it.effect("BEH-BR-205, 206: what goes wrong after an acknowledgement was asked for is shown, and stays until the next one", () => Effect.gen(function* () {
  let ids = 0, slow = false
  const idHeld = yield* Deferred.make<void>(), first = yield* Deferred.make<void>(), later = yield* Deferred.make<void>(), breaks = yield* Deferred.make<void>(), builds = yield* Deferred.make<void>()
  const store = audit((r) => r.operation === "acknowledgeAuditDegraded" && r.phase === "requested" ? Deferred.await(first) : r.operation === "runtime-failure" ? Deferred.await(later) : Effect.void)
  const a = Plugin.fromLayer({ id: "a", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Plugin.Runtime, (runtime) => runtime.background("work", Effect.andThen(Deferred.await(breaks), Effect.fail("broke")), { onFailure: "fail-plugin" }))))
  const c = Plugin.fromLayer({ id: "c", requires: [], provides: [] }, () => Layer.effectDiscard(Deferred.await(builds)))
  const { host } = yield* store.wired(installed([a], { timeouts: { audit: "1 second" } })).pipe(Effect.provideServiceEffect(IdGenerator, Effect.succeed({ next: Effect.suspend(() => slow ? Effect.as(Deferred.await(idHeld), `id-${++ids}`) : Effect.sync(() => `id-${++ids}`)) })))
  yield* host.install(c, { onFailure: "report" })
  yield* settle
  const seen = yield* recorder(host)
  const asked = yield* Effect.forkChild(host.audit.acknowledge(because("ack", "looked")))
  yield* settle
  // Its record comes after the request, and is never written in time.
  yield* Deferred.succeed(breaks, undefined)
  yield* settle
  // A change that waits for an identifier has the lock.
  slow = true
  yield* Deferred.succeed(builds, undefined)
  yield* settle
  yield* Deferred.succeed(first, undefined)
  yield* pass("1 second")
  slow = false
  yield* Deferred.succeed(idHeld, undefined)
  yield* Fiber.join(asked)
  yield* settle
  const { audit: shown } = yield* host.snapshot
  yield* Deferred.succeed(later, undefined)
  // The sink is tried again after a while.
  yield* pass("1 second")
  expect(store.records.map(told)).toContain("acknowledgeAuditDegraded completed")
  expect([shown.state, seen.filter((e) => e.type.startsWith("audit")).map((e) => e.type)]).toEqual(["degraded", ["audit-degraded"]])
}))
