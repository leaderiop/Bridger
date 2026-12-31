// What stands for a configuration value in a request and a record (references/core behaviours 22, step 4a of BEH-BR-188, and 23, BEH-BR-197).
import { expect } from "@effect/vitest"
import { Deferred, Effect, Fiber, Layer, Option, Redacted, Request, RequestResolver, Schema, type Duration } from "effect"
import { NextConfig, type AuditRecord, ConfigFingerprinter, ConfigFingerprintFailed, CurrentActor, CurrentCorrelation, Plugin, type Bridger } from "../src/index.js"
import { A, audit, closable, failureOf, fingerprints, gate, holding, id, installed, logged, settle, stamp, states, ann, by, pass, next, the, matching } from "./support.js"
import { it, plants } from "./watched.js"

const Config = Schema.Struct({ n: Schema.Number, db: Schema.optionalKey(Schema.Struct({ host: Schema.String, pool: Schema.Number })), secret: Schema.optionalKey(Schema.RedactedFromValue(Schema.String)) })
const seen: Array<typeof Config.Type> = []
const tunable = (version = "1"): Plugin.Any => Plugin.fromLayer({ id: "a", requires: [], provides: [A], meta: { version }, config: Config }, () => Layer.effect(A, Effect.map(Plugin.Config<typeof Config.Type>(), ({ config: value }) => { seen.push(value); return `n=${value.n}` })))
const source = () => Effect.succeed({ n: 1, db: { host: "x", pool: 1 } })
/** A host with a sink, a gate and a fingerprinter; what they saw of the installation is dropped. */
const stampedHost = (answer?: Parameters<typeof fingerprints>[0], options?: Bridger.BridgerOptions) => Effect.gen(function* () {
  const port = fingerprints(answer), sink = audit(), approval = gate()
  const host = yield* port.stamped(approval.guarded(sink.wired(installed([tunable()], { config: source, ...options }))))
  yield* settle
  for (const list of [sink.records, approval.asked]) list.length = 0
  return { ...host, asked: port.asked, selected: port.selected, records: sink.records, requests: approval.asked }
})
const f = (path: string, value: unknown) => ({ path, fingerprint: stamp(value) })

it.effect("BEH-BR-188, 197, 219: a reconfigure is approved and recorded with the fingerprints of what it brings, and no value", () => Effect.gen(function* () {
  const { asked, host, records, requests, selected } = yield* stampedHost()
  expect(yield* host.audit.controls).toMatchObject({ wired: { fingerprinter: true } })
  expect([selected, asked]).toEqual([[], []])
  yield* host.plugin("a").reconfigure(NextConfig.value({ n: 2, db: { host: "x", pool: 9 }, secret: "hunter2" }), by("1"))
  yield* host.awaitIdle()
  const query = { operation: "reconfigure", target: id("a"), form: "decoded" }, change = { paths: ["n", "db.pool", "secret"], fingerprints: [f("n", 2), f("db.pool", 9)] }
  expect(selected).toEqual([{ ...query, paths: change.paths }])
  expect(asked).toEqual([{ ...query, entries: [{ path: "n", value: 2 }, { path: "db.pool", value: 9 }] }])
  expect(requests.map((r) => r.configChange)).toEqual([change])
  expect((yield* next(records)).map((r) => [r.phase, r.configChange])).toEqual([["requested", change], ["system", undefined], ["completed", change], ["system", undefined]])
  // Only what changes, and a field that goes has no value.
  yield* host.plugin("a").reconfigure(NextConfig.value({ n: 2, db: { host: "y", pool: 9 } }))
  expect(the(asked[1]).entries).toEqual([{ path: "db.host", value: "y" }])
  yield* host.plugin("a").reconfigure(NextConfig.value({ n: 2 }))
  expect(the(asked[2]).entries).toEqual([{ path: "db", value: undefined }])
}))

it.effect("BEH-BR-188, 197: an install shows the fields as they were given; without a value to bring nobody is asked", () => Effect.gen(function* () {
  const { asked, host, records, selected } = yield* stampedHost()
  yield* host.plugin("a").remove()
  yield* next(records)
  yield* host.install(tunable(), { config: { n: 7, db: { host: "x", pool: 1 }, secret: "hunter2" } })
  expect(asked).toEqual([{ operation: "install", target: id("a"), form: "raw", entries: [{ path: "n", value: 7 }, { path: "db", value: { host: "x", pool: 1 } }] }])
  const change = { paths: ["n", "db", "secret"], fingerprints: [f("n", 7), f("db", { host: "x", pool: 1 })] }
  expect((yield* next(records)).filter((r) => r.phase !== "system").map((r) => r.configChange)).toEqual([change, change])
  selected.length = 0
  yield* host.plugin("a").reconfigure(NextConfig.value({ n: 1 }))
  yield* host.awaitIdle()
  yield* next(records)
  yield* host.plugin("a").reconfigure(NextConfig.value({ n: 1 }))
  yield* host.plugin("a").restart()
  // It clears the override, and names all that had been given since the source last counted, though the last call changed nothing.
  yield* host.plugin("a").reconfigure(NextConfig.source)
  yield* host.awaitIdle()
  yield* host.plugin("a").remove()
  yield* host.install(tunable())
  yield* host.plugin("a").remove()
  yield* host.install({ ...tunable(), config: Schema.Struct({}) }, { config: {} })
  yield* host.plugin("a").remove()
  yield* host.install({ ...tunable(), config: Schema.String }, { config: "text" })
  expect(selected).toHaveLength(1)
  const changes = (yield* next(records)).filter((r) => r.phase === "completed").map((r) => r.configChange)
  expect(changes).toEqual([{ paths: [] }, undefined, { paths: ["n", "db", "secret"] }, undefined, undefined, undefined, { paths: [] }, undefined, { paths: [] }])
}))

it.effect("BEH-BR-197, 201: the way back from a replace that dropped a configuration names every field that it had dropped", () => Effect.gen(function* () {
  const { host, records } = yield* stampedHost(), now = tunable()
  yield* host.plugin(now).replace(now, { config: NextConfig.source })
  for (const config of [{ n: 2 }, { n: 2 }]) yield* host.plugin("a").reconfigure(NextConfig.value(config))
  yield* host.awaitIdle()
  yield* next(records)
  const broken = Plugin.fromLayer({ id: "a", requires: [], provides: [A], meta: { version: "2" }, config: Config }, () => Layer.effect(A, Effect.fail("broken")))
  yield* Effect.exit(host.plugin(broken).replace(broken, { config: NextConfig.source, rollback: now }))
  const changes = (yield* next(records)).filter((r) => r.phase !== "system").map((r) => [r.undoes !== undefined, r.configChange?.paths])
  expect(changes).toEqual([[false, ["n", "db"]], [true, ["n", "db"]], [true, ["n", "db"]], [false, ["n", "db"]]])
}))

it.effect("BEH-BR-197: a clear names the fields it was stored for, without fingerprints", () => Effect.gen(function* () {
  const { host, records } = yield* stampedHost()
  yield* host.plugin("a").reconfigure(NextConfig.value({ n: 2 }))
  yield* host.awaitIdle()
  yield* next(records)
  yield* host.plugin("a").reconfigure(NextConfig.source)
  expect((yield* next(records)).filter((r) => r.phase !== "system").map((r) => r.configChange)).toEqual([{ paths: ["n", "db"] }, { paths: ["n", "db"] }])
}))

it.effect("BEH-BR-197, 199: the fields that go back name no other's fingerprint", () => Effect.gen(function* () {
  const { host, records } = yield* stampedHost(undefined, { timeouts: { drain: "1 second" } })
  yield* host.plugin("a").reconfigure(NextConfig.value({ n: 2, db: { host: "x", pool: 2 } }))
  yield* host.awaitIdle()
  yield* holding(host, A, yield* Deferred.make<void>())
  yield* settle
  yield* Effect.forkChild(Effect.exit(host.plugin("a").reconfigure(NextConfig.value({ n: 3, db: { host: "x", pool: 2 } }), { onDrainTimeout: "park" })))
  yield* pass("1 second")
  yield* next(records)
  yield* host.plugin("a").abort()
  expect((yield* next(records)).filter((r) => r.operation === "intent-ended").map((r) => r.configChange)).toEqual([{ paths: ["n"], fingerprints: [f("n", 2)] }])
}))

it.effect("BEH-BR-197: a clear after an install names the fields the install gave", () => Effect.gen(function* () {
  const { host, records } = yield* stampedHost()
  yield* host.plugin("a").remove()
  yield* host.install(tunable(), { config: { n: 7 } })
  yield* host.awaitIdle()
  yield* next(records)
  yield* host.plugin("a").reconfigure(NextConfig.source)
  expect(the((yield* next(records))[0]).configChange).toEqual({ paths: ["n"] })
}))

it.effect("BEH-BR-188: when the port selects nothing it sees no value, and the paths stay", () => Effect.gen(function* () {
  const { asked, host, records } = yield* stampedHost()
  yield* host.plugin("a").reconfigure(NextConfig.value({ n: 1, db: { host: "x", pool: 1 }, secret: "hunter2" }))
  expect(asked).toEqual([])
  expect(the((yield* next(records))[0]).configChange).toEqual({ paths: ["secret"] })
}))

it.effect("BEH-BR-192: the port does not learn who asks, or for which request", () => Effect.gen(function* () {
  const known: Array<unknown> = []
  const { host } = yield* stampedHost(() => Effect.gen(function* () {
    known.push(yield* CurrentActor, yield* CurrentCorrelation.get)
    return "x"
  }))
  yield* Effect.provideService(CurrentCorrelation.with("request")(host.plugin("a").reconfigure(NextConfig.value({ n: 2, db: { host: "x", pool: 1 } }))), CurrentActor, ann)
  expect(known).toMatchObject([{ id: "bridger:unattributed" }, Option.none()])
}))

it.effect("BEH-BR-188: the fingerprints are made at the same time, ordered like the fields, and carried as they are", () => Effect.gen(function* () {
  const waits: Record<string, Duration.Input> = { "n": "3 seconds", "db.host": "2 seconds", "db.pool": "1 second" }
  const { host, records } = yield* stampedHost(({ path }) => Effect.delay(Effect.succeed(`k1:${path}`), the(waits[path])))
  const call = yield* Effect.forkChild(host.plugin("a").reconfigure(NextConfig.value({ n: 2, db: { host: "y", pool: 2 } })))
  yield* pass("3 seconds")
  yield* Fiber.join(call)
  expect(the((yield* next(records))[0]).configChange).toEqual({ paths: ["n", "db.host", "db.pool"], fingerprints: [{ path: "n", fingerprint: "k1:n" }, { path: "db.host", fingerprint: "k1:db.host" }, { path: "db.pool", fingerprint: "k1:db.pool" }] })
}))

const gives = (fingerprint: unknown) => () => Effect.succeed(fingerprint), failing = () => Effect.fail(new ConfigFingerprintFailed({ message: "hunter2" }))
it.effect.each<readonly [string, string, () => Effect.Effect<unknown, unknown>, (() => Effect.Effect<unknown, unknown>)?]>([
  ["nothing", "malformed answer", gives(undefined)], ["an empty text", "malformed answer", gives("")], ["a long text", "malformed answer", gives("x".repeat(201))], ["other characters", "malformed answer", gives("hunter 2")], ["no text", "malformed answer", gives(7)],
  ["a defect", "defect", () => Effect.die("hunter2")], ["a throw", "defect", () => { throw new Error("hunter2") }],
  ["an unknown failure", "defect", () => Effect.fail({ _tag: "hunter2" })], ["a failure", "ConfigFingerprintFailed", failing],
  ["a failure in one field while another never answers", "ConfigFingerprintFailed", failing, gives((path: string) => path === "n" ? failing : () => Effect.never)],
  ["a failed choice", "ConfigFingerprintFailed", gives("x"), failing], ["no choice", "defect", gives("x"), gives(undefined)], ["a throw as it chooses", "defect", gives("x"), gives(() => { throw new Error("hunter2") })],
  ["a text in place of what makes one", "defect", gives("x"), gives(() => "x")]
])("BEH-BR-188: a port that answers with %s fails the call before the gate, without its own words", ([, why, make, forChange = gives(() => make)]) => Effect.gen(function* () {
  const sink = audit(), approval = gate(), { layer, lines } = logged()
  // @ts-expect-error what such a port answers may be anything
  const { host } = yield* Effect.provideService(approval.guarded(sink.wired(installed([tunable()], { config: () => Effect.succeed({ n: 1 }) }))), ConfigFingerprinter, { forChange })
  yield* settle
  const before = yield* host.snapshot, told = [sink.records.length, approval.asked.length]
  const failure = yield* Effect.flip(host.plugin("a").reconfigure(NextConfig.value({ n: 2, db: { host: "x", pool: 1 } }), by("1"))).pipe(Effect.provide(layer))
  expect(failure).toMatchObject({ _tag: "ConfigFingerprintUnavailable", operation: "reconfigure", message: `configuration fingerprints unavailable: ${why}` })
  expect(lines).toEqual([`Error Bridger: reconfigure a@default: configuration fingerprints unavailable: ${why}`])
  yield* settle
  expect(yield* host.snapshot).toBe(before)
  expect([sink.records.length, approval.asked.length]).toEqual(told)
}))

class Sign extends Request.TaggedClass("Sign")<{ readonly value: unknown }, string> {}
it.effect("BEH-BR-188: a port reads its key once for a change, only if it needs it, and asks its signer about all fields at once", () => Effect.gen(function* () {
  let read = 0
  const signed: Array<number> = [], signer = RequestResolver.fromFunctionBatched<Sign>((entries) => {
    signed.push(entries.length)
    return entries.map(({ request }) => stamp(request.value))
  })
  const { host } = yield* Effect.provideService(installed([tunable()], { config: source }), ConfigFingerprinter, {
    forChange: () => Effect.map(Effect.cached(Effect.sync(() => { read++ })), (key) => (path) => path === "secret" ? undefined : (value) => Effect.andThen(key, Effect.request(new Sign({ value }), signer)))
  })
  yield* host.plugin("a").reconfigure(NextConfig.value({ n: 1, db: { host: "x", pool: 1 }, secret: "hunter2" }))
  expect([read, signed]).toEqual([0, []])
  yield* host.plugin("a").reconfigure(NextConfig.value({ n: 2, db: { host: "y", pool: 2 } }))
  expect([read, signed]).toEqual([1, [3]])
}))

it.effect("BEH-BR-011, 188: a port that takes too long is stopped, and holds nobody up; a caller that leaves leaves nothing", () => Effect.gen(function* () {
  yield* plants("fibers")
  let stopped = 0
  const slow = Effect.onInterrupt(Effect.never, () => Effect.sync(() => { stopped++ })), answers = [slow, Effect.uninterruptible(Effect.never), slow]
  const { host, records, requests } = yield* stampedHost(() => the(answers.shift()))
  const before = yield* host.snapshot
  for (const expected of [1, 1]) {
    const call = yield* Effect.forkChild(Effect.exit(host.plugin("a").reconfigure(NextConfig.value({ n: 2, db: { host: "x", pool: 1 } }))))
    yield* pass("4 seconds")
    expect(call.pollUnsafe()).toBeUndefined()
    yield* pass("1 second")
    expect(failureOf(yield* Fiber.join(call))).toMatchObject({ _tag: "ConfigFingerprintUnavailable", message: matching(/timeout$/) })
    expect(stopped).toBe(expected)
  }
  const call = yield* Effect.forkChild(host.plugin("a").reconfigure(NextConfig.value({ n: 2, db: { host: "x", pool: 1 } })))
  yield* settle
  yield* Fiber.interrupt(call)
  yield* settle
  expect([stopped, records, requests]).toEqual([2, [], []])
  expect(yield* host.snapshot).toBe(before)
}))

it.effect("BEH-BR-197, 200: whoever carries on a parked reconfigure records its fingerprints; one that ends goes back to those of what stays", () => Effect.gen(function* () {
  const { asked, host, records } = yield* stampedHost(undefined, { timeouts: { drain: "1 second" } })
  yield* host.plugin("a").reconfigure(NextConfig.value({ n: 2, db: { host: "x", pool: 1 } }), by("old"))
  yield* host.awaitIdle()
  const park = (value: unknown, open: Deferred.Deferred<void>) => Effect.gen(function* () {
    yield* holding(host, A, open)
    yield* settle
    yield* Effect.forkChild(Effect.exit(host.plugin("a").reconfigure(NextConfig.value(value), { onDrainTimeout: "park", ...by("parked") })))
    yield* pass("1 second")
    asked.length = 0
    yield* next(records)
  })
  const first = yield* Deferred.make<void>()
  yield* park({ n: 3, db: { host: "z", pool: 3 } }, first)
  yield* host.plugin("a").abort(by("abort"))
  const ended = (yield* next(records)).filter((r) => r.operation === "intent-ended")
  // "db" had no fingerprint of its own in what stays.
  expect(ended.map((r) => r.configChange)).toEqual([{ paths: ["n", "db.host", "db.pool"], fingerprints: [f("n", 2)] }])
  yield* Deferred.succeed(first, undefined)
  yield* settle
  // One that touched nothing of what stays.
  const other = yield* Deferred.make<void>()
  yield* park({ n: 2, db: { host: "x", pool: 1 }, secret: "s" }, other)
  yield* host.plugin("a").abort()
  expect((yield* next(records)).filter((r) => r.operation === "intent-ended").map((r) => r.configChange)).toEqual([{ paths: ["secret"] }])
  yield* Deferred.succeed(other, undefined)
  yield* settle
  const second = yield* Deferred.make<void>()
  yield* park({ n: 4, db: { host: "x", pool: 1 } }, second)
  yield* Deferred.succeed(second, undefined)
  yield* host.plugin("a").restart(by("resume"))
  expect((yield* next(records)).filter((r) => r.correlationId === "resume" && r.phase === "completed").map((r) => [r.configFrom, r.configChange])).toEqual([[{ before: "caller", after: "caller" }, { paths: ["n"], fingerprints: [f("n", 4)] }]])
  expect(asked).toEqual([])
  // A definition that takes no configuration leaves none, also when its replace carries on a parked stop.
  yield* host.awaitIdle()
  const third = yield* Deferred.make<void>()
  yield* park({ n: 5, db: { host: "x", pool: 1 } }, third)
  yield* Deferred.succeed(third, undefined)
  yield* host.plugin("a").replace(Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.succeed(A, "a")), { config: NextConfig.source, ...by("plain") })
  expect((yield* next(records)).filter((r) => r.correlationId === "plain" && r.phase !== "system").map((r) => [r.phase, r.resumes !== undefined, r.configFrom])).toEqual([["requested", false, { before: "caller", after: "none" }], ["completed", true, { before: "caller", after: "none" }]])
}))

it.effect("BEH-BR-197: with another definition the value may become another, so its fingerprints hold no longer", () => Effect.gen(function* () {
  const open = yield* Deferred.make<void>(), { stamped } = fingerprints(() => Effect.as(Deferred.await(open), "x"))
  const { host } = yield* stamped(installed([tunable()], { config: source }))
  const call = yield* Effect.forkChild(Effect.exit(host.plugin("a").reconfigure(NextConfig.value({ n: 2 }))))
  yield* settle
  yield* host.plugin("a").replace(tunable("2"), { config: NextConfig.source })
  yield* host.awaitIdle()
  const before = yield* host.snapshot
  yield* Deferred.succeed(open, undefined)
  expect(failureOf(yield* Fiber.join(call))).toMatchObject({ _tag: "ConfigFingerprintUnavailable", message: "configuration fingerprints unavailable: definition changed" })
  expect(yield* host.snapshot).toBe(before)
}))

it.effect("BEH-BR-197: two fields with one name are not told apart by a fingerprint", () => Effect.gen(function* () {
  const { stamped } = fingerprints(), dotted = Plugin.fromLayer({ id: "a", requires: [], provides: [A], config: Schema.Unknown }, () => Layer.succeed(A, "a"))
  const { host } = yield* stamped(installed([dotted], { config: () => Effect.succeed({}) }))
  yield* host.plugin("a").reconfigure(NextConfig.value({ a: { b: 1 }, "a.b": 1 }))
  yield* host.awaitIdle()
  expect(yield* Effect.flip(host.plugin("a").reconfigure(NextConfig.value({ a: { b: 2 }, "a.b": 3 })))).toMatchObject({ message: "configuration fingerprints unavailable: ambiguous paths" })
}))

/** What a record says of the configuration. */
const moves = (records: ReadonlyArray<AuditRecord>) => records.filter((r) => r.phase !== "system").map((r) => [r.phase, r.configFrom && `${r.configFrom.before} > ${r.configFrom.after}`, r.configChange])

it.effect("BEH-BR-197: a replace is on record with where the configuration came from, where it comes from now, and which fields it drops", () => Effect.gen(function* () {
  const { asked, host, records, requests } = yield* stampedHost(), given = { paths: ["n"], fingerprints: [f("n", 2)] }, other = { paths: ["n"], fingerprints: [f("n", 3)] }, dropped = { paths: ["n"] }
  const recorded = (call: Effect.Effect<unknown, unknown>) => Effect.gen(function* () {
    yield* Effect.exit(call)
    yield* host.awaitIdle()
    return moves(yield* next(records))
  })
  const config = { n: 2, db: { host: "x", pool: 1 } }, own = NextConfig.value(config)
  expect(yield* recorded(host.plugin("a").replace(tunable("2"), { config: NextConfig.source }))).toEqual([["requested", "source > source", undefined], ["completed", "source > source", undefined]])
  expect(yield* recorded(host.plugin("a").replace(tunable("3"), { config: own }))).toEqual([["requested", "source > caller", given], ["completed", "source > caller", given]])
  expect(yield* recorded(host.plugin("a").replace(tunable("4"), { config: NextConfig.value({ ...config, n: 3 }) }))).toEqual([["requested", "caller > caller", other], ["completed", "caller > caller", other]])
  yield* next(requests)
  yield* next(asked)
  expect(yield* recorded(host.plugin("a").replace(tunable("5"), { config: NextConfig.source }))).toEqual([["requested", "caller > source", dropped], ["completed", "caller > source", dropped]])
  // The gate reads the same, and what the source holds is shown to nobody.
  expect(requests).toMatchObject([{ configFrom: { before: "caller", after: "source" }, configChange: dropped }])
  expect(asked).toEqual([])
  // One that does not run has nothing to be read for, but its own is dropped all the same.
  yield* recorded(Effect.andThen(host.plugin("a").reconfigure(own), host.plugin("a").disable()))
  expect(yield* recorded(host.plugin("a").replace(tunable("6"), { config: NextConfig.source }))).toEqual([["requested", "caller > source", dropped], ["completed", "caller > source", dropped]])
  expect(yield* recorded(host.plugin("a").replace(Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.succeed(A, "a")), { config: NextConfig.source }))).toEqual([["requested", "source > none", undefined], ["completed", "source > none", undefined]])
}))

it.effect.each<readonly [string, NextConfig, string, object]>([
  ["the source", NextConfig.source, "source > caller", { paths: ["n", "db.pool"], fingerprints: [f("n", 2), f("db.pool", 9)] }],
  ["the caller", NextConfig.value({ n: 3, db: { host: "x", pool: 9 } }), "caller > caller", { paths: ["n"], fingerprints: [f("n", 2)] }]
])("BEH-BR-049, 197: the way back of a replace that has failed with a configuration from %s is on record with what it brings back", ([, to, move, change]) => Effect.gen(function* () {
  const { host, records } = yield* stampedHost(), before = tunable(), broken: Plugin.Any = Plugin.fromLayer({ id: "a", requires: [], provides: [A], config: Config }, () => Layer.effect(A, Effect.fail("broken")))
  yield* host.plugin(before).replace(before, { config: NextConfig.value({ n: 2, db: { host: "x", pool: 9 } }) })
  yield* host.awaitIdle()
  yield* next(records)
  expect(yield* Effect.flip(host.plugin(broken).replace(broken, { config: to, rollback: before }))).toMatchObject({ _tag: "ReplaceRolledBack", rollback: { state: "restored" } })
  yield* host.awaitIdle()
  expect(moves((yield* next(records)).filter((r) => r.undoes !== undefined))).toEqual([["requested", move, change], ["completed", move, change]])
  // What was recorded of it when it was stored still stands.
  yield* host.plugin("a").reconfigure(NextConfig.source)
  yield* host.awaitIdle()
  expect(moves(yield* next(records)).at(-1)).toEqual(["completed", "caller > source", { paths: ["n", "db.pool"] }])
}))

it.effect("BEH-BR-054, 188, 197: a replace is approved and recorded with what its configuration changes, and refused for one that does not fit", () => Effect.gen(function* () {
  const { asked, host, records, requests } = yield* stampedHost()
  yield* host.plugin("a").replace(tunable("2"), { config: NextConfig.value({ n: 2, db: { host: "x", pool: 1 } }), ...by("1") })
  yield* host.awaitIdle()
  const change = { paths: ["n"], fingerprints: [f("n", 2)] }
  expect(asked).toEqual([{ operation: "replace", target: id("a"), form: "decoded", entries: [{ path: "n", value: 2 }] }])
  expect(requests).toMatchObject([{ operation: "replace", definition: { version: "2" }, configChange: change }])
  expect((yield* next(records)).filter((r) => r.operation === "replace")).toMatchObject([{ phase: "requested", configChange: change }, { phase: "completed", configChange: change }])
  expect(yield* Effect.flip(host.plugin("a").replace(tunable("3"), { config: NextConfig.value({ n: "s3cret" }) }))).toMatchObject({ _tag: "ConfigInvalid" })
  expect([requests.length, yield* next(records)]).toEqual([1, []])
}))

it.effect.each<readonly [string, (until: Effect.Effect<void>) => Plugin.Any["build"]]>([
  ["builds with it", (until) => Layer.effect(A, Effect.as(until, "built"))],
  ["is cleared after a build that failed", (until) => Layer.effect(A, Effect.andThen(Effect.addFinalizer(() => until), Effect.fail("broken")))]
])("BEH-BR-197: what a reconfigure changes is told against the value the plugin has, also while it %s", ([, build]) => Effect.gen(function* () {
  const port = fingerprints(), until = yield* Deferred.make<void>(), slow = { ...tunable(), build: build(Deferred.await(until)) }
  let n = 1
  const { host } = yield* port.stamped(audit().wired(closable({ config: () => Effect.sync(() => ({ n })) })))
  yield* host.install(slow)
  yield* settle
  // The source says something else by now; the plugin still has 1.
  n = 2
  const call = yield* Effect.forkChild(host.plugin("a").reconfigure(NextConfig.value({ n: 2 }), { onFailure: "report" }))
  yield* settle
  expect(port.asked.map(({ entries }) => entries)).toEqual([[{ path: "n", value: 2 }]])
  yield* Deferred.succeed(until, undefined)
  yield* Fiber.join(call)
}))

it.effect("BEH-BR-197: nobody can change a value once it was approved", () => Effect.gen(function* () {
  const { host } = yield* stampedHost(({ value }) => Effect.sync(() => {
    if (typeof value === "object" && value !== null) Object.assign(value, { pool: 666 })
    return "x"
  }))
  const given = { n: 5, db: { host: "x", pool: 5 }, secret: "s" }
  yield* host.plugin("a").reconfigure(NextConfig.value(given))
  given.db.pool = 666
  yield* host.plugin("a").restart()
  yield* host.awaitIdle()
  expect(seen.at(-1)).toMatchObject({ n: 5, db: { pool: 5 } })
  yield* host.plugin("a").remove()
  given.db.pool = 6
  yield* host.install(tunable(), { config: given })
  given.db.pool = 666
  yield* host.awaitIdle()
  expect(seen.at(-1)).toMatchObject({ db: { pool: 6 }, secret: Redacted.make("s") })
}))

it.effect("INV-BR-026: a fingerprinter alone changes no outcome, and a host asks the one it was built with", () => Effect.gen(function* () {
  const { asked, stamped } = fingerprints()
  const { host } = yield* installed([tunable()], { config: source })
  // That of the caller alone is asked by nobody, which the caller is told.
  expect(String(failureOf(yield* Effect.exit(stamped(host.plugin("a").reconfigure(NextConfig.value({ n: 2 }))))))).toContain("ConfigFingerprinter is provided to this call")
  yield* host.plugin("a").reconfigure(NextConfig.value({ n: 2 }))
  expect(asked).toEqual([])
  const alone = yield* stamped(installed([tunable()], { config: source }))
  yield* alone.host.plugin("a").reconfigure(NextConfig.value({ n: 2 }))
  yield* alone.host.awaitIdle()
  expect(states(yield* alone.host.snapshot)).toEqual({ a: "active" })
  expect(asked).toHaveLength(1)
  yield* alone.host.shutdown()
}))
