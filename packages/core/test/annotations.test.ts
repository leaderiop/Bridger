// Labels that travel with a chain of calls (references/core behaviour 30: BEH-BR-289 to 296).
import { expect } from "@effect/vitest"
import { Cause, Clock, Deferred, Effect, Exit, Fiber, Layer, Option, Redacted, Schema, type Duration } from "effect"
import { TestClock } from "effect/testing"
import { GateRefused, Actor, Annotation, AnnotationEntry, Annotations, AuditWriteFailed, CallerContext, ConfigFingerprinter, CurrentActor, CurrentAnnotations, CurrentCorrelation, Plugin, type AnnotationKey, type Flow, type OperationOptions } from "../src/index.js"
import { A, B, audit, closable, failureOf, gate, holding, installed, logged, service, settle, stamp, ann, pass, next, the, field, including } from "./support.js"
import { it } from "./watched.js"

const text = (id: string, flows: ReadonlyArray<Flow> = ["audit"]) => Annotation.key(id, { schema: Schema.String, combine: (a, b) => `${a}+${b}`, monotonic: false, flows })
const Ticket = text("acme/ticket", ["gate", "audit", "wire"]), Site = Annotation.key("acme/site", { ...text("", ["gate"]), monotonic: true }), Quiet = text("acme/quiet", [])
const one = <X>(key: AnnotationKey<X>, value: X) => Annotations.add(Annotations.empty, key, value)
const taint = (...labels: Array<string>) => Annotation.add(Annotation.Taint, new Set(labels))
const labelled = (annotations: Annotations): OperationOptions => ({ context: { actor: ann, annotations } })
/** All that a bag holds of the keys used here. */
const shown = (bag: Annotations) => Object.fromEntries([Ticket, Site, Quiet, Annotation.Taint, Annotation.Provenance, Annotation.Deadline].flatMap((key: AnnotationKey<unknown>) => Option.match(bag.get(key), { onNone: () => [], onSome: (value) => [[key.id, value instanceof Set ? [...value] : value]] })))

/** Not made by `Annotations`, which code without types can do. */
// @ts-expect-error its `get` knows no types
const forged: Annotations = { get: () => Option.some("x"), keys: ["acme/ticket"] }
it("BEH-BR-289: a bag never changes, combines as its keys say and keeps to the key objects it was given", () => {
  const first = one(Ticket, "T-1"), both = Annotations.add(first, Ticket, "T-2")
  expect([shown(first), shown(both)]).toEqual([{ "acme/ticket": "T-1" }, { "acme/ticket": "T-1+T-2" }])
  expect(Annotations.add(both, Annotation.Taint, new Set(["web"])).keys).toEqual(["acme/ticket", "bridger:taint"])
  expect(Annotations.add(one(Annotation.Taint, new Set(["web"])), Ticket, "x").keys).toEqual(["acme/ticket", "bridger:taint"])
  expect([Object.isFrozen(both), Object.isFrozen(both.keys), Object.isFrozen(Ticket), Object.isFrozen(Ticket.flows)]).toEqual([true, true, true, true])
  expect(Annotations.filter(both, "gate").keys).toEqual(["acme/ticket"])
  expect(Annotations.filter(both, "events")).toBe(Annotations.empty)
  const twin = text("acme/ticket")
  expect(both.get(twin)).toEqual(Option.none())
  expect(() => Annotations.add(both, twin, "x")).toThrow(including({ _tag: "DuplicateAnnotationKey", id: "acme/ticket" }))
  expect(() => one(text("bridger:taint"), "x")).toThrow(including({ _tag: "DuplicateAnnotationKey", id: "bridger:taint" }))
  expect([Annotations.add(forged, Site, "s").keys, Annotations.filter(forged, "gate"), Annotations.encode(forged)]).toEqual([["acme/site"], Annotations.empty, { entries: [], omitted: [] }])
})

it("BEH-BR-290: the four keys of the host", () => {
  const { Deadline, Provenance, Taint, Via } = Annotation
  expect([Deadline, Taint, Provenance, Via].map(({ flows, id, monotonic }) => [id, monotonic, [...flows]])).toEqual([
    ["bridger:deadline", true, ["events", "gate", "policy", "callLog"]], ["bridger:taint", true, ["events", "gate", "policy", "callLog", "audit", "wire"]],
    ["bridger:provenance", true, ["events", "gate", "policy", "callLog", "audit", "wire"]], ["bridger:via", true, ["gate", "policy", "callLog", "audit"]]])
  expect([Deadline.combine({ at: 1 }, { at: 2 }), Deadline.combine({ at: 2 }, { at: 1 }), Deadline.combine({ at: 1 }, { at: NaN })]).toEqual([{ at: 1 }, { at: 1 }, { at: 1 }])
  expect([...Taint.combine(new Set(["a", "b"]), new Set(["b", "c"]))]).toEqual(["a", "b", "c"])
  const from = (n: number) => ({ source: "s", ref: `${n}` })
  expect(Provenance.combine([from(1), { source: "s" }], [from(1), from(2), { source: "s" }, { source: "t" }])).toEqual([from(1), { source: "s" }, from(2), { source: "t" }])
  const many = Provenance.combine([from(0)], Array.from({ length: 40 }, (_, n) => from(n)))
  expect([many.length, many[31]]).toEqual([32, from(31)])
  const by = (n: number, version?: string) => ({ id: `p${n}`, realm: "default", ...(version !== undefined && { version }) })
  expect(Via.combine([by(1, "1")], [by(1, "2"), by(2), { id: "p1", realm: "other" }])).toEqual([by(1, "1"), by(2), { id: "p1", realm: "other" }])
  expect(Via.combine([], Array.from({ length: 9 }, (_, n) => by(n)))).toHaveLength(8)
})

it.effect("BEH-BR-289: a fiber carries what is added around it; what can only be combined is never replaced, not even by a twin", () => Effect.gen(function* () {
  const now = Effect.map(Annotation.current, shown)
  expect(yield* now).toEqual({})
  yield* Effect.gen(function* () {
    expect(yield* now).toEqual({ "acme/ticket": "T-1", "bridger:taint": ["web"] })
    expect(yield* Annotation.get(Ticket)).toEqual(Option.some("T-1"))
    expect(yield* now.pipe(Annotation.replace(Ticket, Option.some("T-2")), taint("mail"))).toEqual({ "acme/ticket": "T-2", "bridger:taint": ["web", "mail"] })
    expect(yield* now.pipe(Annotation.replace(Ticket, Option.none()))).toEqual({ "bridger:taint": ["web"] })
    // @ts-expect-error The compiler refuses a key that it knows to be only ever combined.
    expect(failureOf(yield* Effect.exit(now.pipe(Annotation.replace(Annotation.Taint, Option.none()))))).toMatchObject({ _tag: "MonotonicAnnotation", id: "bridger:taint" })
    const died = yield* Effect.exit(now.pipe(Annotation.replace(text("bridger:taint"), Option.none())))
    expect(Exit.isFailure(died) && Cause.hasDies(died.cause)).toBe(true)
    expect(failureOf(died)).toMatchObject({ _tag: "DuplicateAnnotationKey" })
  }).pipe(Annotation.add(Ticket, "T-1"), taint("web"))
  const { layer, lines } = logged()
  expect(yield* now.pipe(Effect.provideService(CurrentAnnotations, forged), Effect.provide(layer))).toEqual({})
  expect(lines).toEqual(["Error Bridger: CurrentAnnotations holds something that Annotations did not make; it counts as empty"])
}))

it.effect("BEH-BR-292: a change has the labels of its fiber and its context; a context replaces, but does not clear what adds up", () => Effect.gen(function* () {
  const sink = audit(), approval = gate(), { host } = yield* approval.guarded(sink.wired(installed([service("a", A, [])])))
  const { layer, lines } = logged()
  yield* next(sink.records)
  yield* next(approval.asked)
  const around = <X, E>(call: Effect.Effect<X, E>) => call.pipe(Annotation.add(Ticket, "T-1"), Annotation.add(Site, "s1"), Annotation.add(Quiet, "q"), taint("web"))
  const asked = (call: Effect.Effect<unknown, unknown>) => Effect.andThen(call, Effect.map(next(approval.asked), (seen) => seen.map((r) => shown(r.annotations))))
  expect(yield* asked(around(host.plugin("a").restart()))).toEqual([{ "acme/ticket": "T-1", "acme/site": "s1", "bridger:taint": ["web"] }])
  // Stating an actor launders nothing.
  expect(yield* asked(around(host.plugin("a").restart(labelled(Annotations.empty))))).toEqual([{ "acme/ticket": "T-1", "acme/site": "s1", "bridger:taint": ["web"] }])
  expect(yield* asked(around(host.plugin("a").restart(labelled(Annotations.add(Annotations.add(one(Ticket, "T-2"), Site, "s2"), Annotation.Taint, new Set(["mail"]))))))).toEqual([{ "acme/ticket": "T-2", "acme/site": "s1+s2", "bridger:taint": ["web", "mail"] }])
  expect(yield* asked(host.plugin("a").restart(labelled(forged)).pipe(Effect.provide(layer)))).toEqual([{}])
  expect(lines).toEqual(["Error Bridger: a context holds something that Annotations did not make; it counts as empty"])
  yield* next(sink.records)
  const before = yield* host.snapshot
  expect(failureOf(yield* Effect.exit(around(host.plugin("a").restart(labelled(one(text("acme/ticket"), "T-3"))))))).toMatchObject({ _tag: "DuplicateAnnotationKey" })
  expect([yield* next(sink.records), yield* next(approval.asked)]).toEqual([[], []])
  expect(yield* host.snapshot).toBe(before)
}))

it.effect("BEH-BR-292: the gate runs with the labels it is shown", () => Effect.gen(function* () {
  const seen: Array<unknown> = [], { guarded } = gate(({ annotations }) => Effect.map(Annotation.current, (mine) => { seen.push([mine === annotations, shown(mine)]) }))
  yield* guarded(installed([service("a", A, [])]))
  expect(seen.splice(0)).toEqual([[true, {}]])
  const { host } = yield* guarded(installed([]))
  yield* host.install(service("a", A, [])).pipe(Annotation.add(Quiet, "q"), Annotation.add(Site, "s"))
  expect(seen).toEqual([[true, { "acme/site": "s" }]])
}))

it.effect("BEH-BR-293: every record of a call has the same labels, those for the trail alone, by id; what follows from it has none", () => Effect.gen(function* () {
  let allow = true
  const sink = audit(), { guarded } = gate(() => allow ? Effect.void : Effect.fail(new GateRefused({ reason: "no" })))
  const { host } = yield* guarded(sink.wired(installed([service("a", A, []), service("b", B, [A])])))
  yield* next(sink.records)
  const around = <X, E>(call: Effect.Effect<X, E>) => call.pipe(taint("web"), Annotation.add(Annotation.Provenance, [{ source: "mail", ref: "7" }]), Annotation.add(Annotation.Deadline, { at: 1e6 }), Annotation.add(Ticket, "T-1"), Annotation.add(Site, "s1"))
  const annotations = [{ key: "acme/ticket", value: "T-1" }, { key: "bridger:provenance", value: [{ source: "mail", ref: "7" }] }, { key: "bridger:taint", value: ["web"] }]
  yield* around(host.plugin("a").restart())
  yield* host.awaitIdle()
  const seen = yield* next(sink.records)
  expect(seen.filter((r) => r.phase !== "system").map((r) => [r.phase, r.annotations])).toEqual([["requested", annotations], ["completed", annotations]])
  const system = seen.filter((r) => r.phase === "system")
  expect(system.length).toBeGreaterThan(2)
  for (const r of [...seen.filter((r) => r.phase !== "system"), ...system]) expect("annotationsOmitted" in r || (r.phase === "system" && "annotations" in r)).toBe(false)
  allow = false
  yield* Effect.flip(around(host.plugin("a").restart()))
  expect((yield* next(sink.records)).map((r) => [r.phase, r.annotations])).toEqual([["rejected", annotations]])
  allow = true
  yield* host.plugin("a").restart().pipe(Annotation.add(Site, "s1"))
  const unlabelled = yield* next(sink.records)
  expect(unlabelled.length).toBeGreaterThan(1)
  for (const r of unlabelled) expect("annotations" in r || "annotationsOmitted" in r).toBe(false)
  yield* around(host.shutdown())
  expect((yield* next(sink.records)).filter((r) => r.operation === "shutdown").map((r) => r.annotations)).toEqual([annotations, annotations])
}))

it.effect("BEH-BR-293: a label that cannot or must not be recorded is named and left out", () => Effect.gen(function* () {
  const sink = audit(), { host } = yield* sink.wired(installed([service("a", A, [])]))
  yield* next(sink.records)
  const recorded = (...labels: ReadonlyArray<readonly [AnnotationKey<unknown>, unknown]>) => Effect.gen(function* () {
    yield* host.plugin("a").restart(labelled(labels.reduce((bag, [key, value]) => Annotations.add(bag, key, value), Annotations.empty)))
    const { annotations, annotationsOmitted } = the((yield* next(sink.records))[0])
    return [annotations?.map(({ key }) => key), annotationsOmitted]
  })
  const any = (id: string, schema: Schema.Codec<unknown, unknown> = Schema.Any) => Annotation.key(id, { schema, combine: (_, b) => b, monotonic: false, flows: ["audit"] })
  const loop: { self?: unknown } = {}
  loop.self = loop
  const Secret = Schema.Struct({ in: Schema.RedactedFromValue(Schema.String) }), secret = Redacted.make("hunter2")
  expect(yield* recorded([any("a/number", Schema.Number), "text"], [any("b/loop"), loop], [any("c/none"), undefined], [any("d/throws"), { toJSON: () => { throw new Error("no") } }], [Ticket, "T"],
    [any("e/secret", Secret), { in: secret }], [any("f/list"), [[secret]]], [any("g/map"), new Map([["x", new Set([secret])]])], [any("h/option"), Option.some(secret)]))
    .toEqual([["acme/ticket"], ["a/number", "b/loop", "c/none", "d/throws", "e/secret", "f/list", "g/map", "h/option"]])
  expect(yield* recorded([any("a/date", Schema.Date), new Date(0)], [any("b/set", Schema.ReadonlySet(Schema.Number)), new Set([1])])).toEqual([["a/date", "b/set"], undefined])
  expect(yield* recorded([any("a/part", Schema.Struct({ x: Schema.String })), Object.assign({ x: "1" }, { loop })])).toEqual([["a/part"], undefined])
  // 16 of them, and 4096 bytes: one that is too long keeps no other out.
  const names = Array.from({ length: 18 }, (_, n) => `n/${String(n).padStart(2, "0")}`)
  expect(yield* recorded(...names.map((name) => [text(name), "x"] as const))).toEqual([names.slice(0, 16), names.slice(16)])
  const room = 4096 - JSON.stringify([{ key: "a/long", value: "" }]).length
  expect(yield* recorded([text("a/long"), "x".repeat(room)])).toEqual([["a/long"], undefined])
  expect(yield* recorded([text("a/long"), "x".repeat(room + 1)], [text("b/short"), "x"])).toEqual([["b/short"], ["a/long"]])
  expect(yield* recorded([text("a/long"), "é".repeat(room / 2 + 1)])).toEqual([undefined, ["a/long"]])
  expect(yield* recorded([text("a/long"), "x".repeat(room + 1)], [any("b/number", Schema.Number), "text"])).toEqual([undefined, ["a/long", "b/number"]])
  expect(yield* recorded([text("a/half"), "\uD800"])).toEqual([["a/half"], undefined])
}))

it.effect("BEH-BR-293, 204: a record that the sink can never store loses its labels", () => Effect.gen(function* () {
  const sink = audit((r) => r.annotations ? Effect.fail(new AuditWriteFailed({ message: "no", permanent: true })) : Effect.void), { host } = yield* sink.wired(installed([service("a", A, [])]))
  yield* next(sink.records)
  yield* host.plugin("a").restart(labelled(one(Ticket, "T-1")))
  const stubs = (yield* next(sink.records)).filter((r) => r.error?._tag === "UnrepresentableRecord")
  expect(stubs).toHaveLength(2)
  for (const stub of stubs) expect("annotations" in stub).toBe(false)
}))

it.effect("BEH-BR-187, 292: a plugin's service sees its caller's labels; whatever the host starts of a plugin sees none, nor does the fingerprinter", () => Effect.gen(function* () {
  const seen: Array<string> = [], late = yield* Deferred.make<void>()
  const probe = (where: string) => Effect.gen(function* () { seen.push(`${where}: ${(yield* Annotation.current).keys.join() || "none"}, ${(yield* CurrentActor).id}`) })
  const none = Actor.unattributed.id
  let work: Effect.Effect<void> = Effect.void
  const a: Plugin.Any = Plugin.fromLayer({ id: "a", requires: [], provides: [A], config: Schema.Struct({ n: Schema.Number }) }, () => Layer.effect(A, Effect.gen(function* () {
    const runtime = yield* Plugin.Runtime
    yield* probe("build")
    yield* Effect.addFinalizer(() => probe("close"))
    yield* runtime.checkHealth(probe("check"), { every: "1 second", timeout: "1 second", failureThreshold: 1 })
    yield* runtime.background("start", probe("background"))
    yield* Effect.forkScoped(Effect.andThen(Deferred.await(late), probe("fork")))
    // A service may start work for a call, which outlives it.
    work = Effect.scoped(Effect.andThen(runtime.background("later", probe("later")), settle))
    return "a"
  })))
  const port = { forChange: () => Effect.as(probe("choose"), () => () => Effect.as(probe("fingerprint"), stamp(1))) }
  const { host } = yield* Effect.provideService(closable({ config: () => Effect.succeed({ n: 1 }) }), ConfigFingerprinter, port)
  const around = <X, E, R>(call: Effect.Effect<X, E, R>) => Effect.provideService(call, CurrentActor, ann).pipe(taint("web"))
  yield* around(host.install(a))
  expect(yield* next(seen)).toEqual([`build: none, ${none}`, `background: none, ${none}`])
  yield* Deferred.succeed(late, undefined)
  yield* TestClock.adjust("1 second")
  expect(yield* next(seen)).toEqual([`fork: none, ${none}`, `check: none, ${none}`])
  yield* around(host.plugin("a").reconfigure({ config: { n: 2 } }))
  expect((yield* next(seen)).sort()).toEqual(["background", "build", "choose", "close", "fingerprint", "fork"].map((where) => `${where}: none, ${none}`))
  yield* around(host.use(A, () => Effect.andThen(probe("service"), work)))
  expect((yield* next(seen)).sort()).toEqual([`later: none, ${none}`, "service: bridger:taint, u-1"])
}))

const until = (at: number) => Annotation.add(Annotation.Deadline, { at })
it.effect("BEH-BR-291: a deadline shortens the timeout of a use, and bounds none that has no timeout", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, [])]), ran: Array<string> = []
  const start = yield* Clock.currentTimeMillis
  const use = (name: string, options?: { readonly timeout: Duration.Input }) => host.use(A, () => Effect.andThen(Effect.sync(() => { ran.push(name) }), Effect.sleep("5 seconds")), options)
  const calls = yield* Effect.forEach([
    use("deadline", { timeout: "3 seconds" }).pipe(until(start + 1000)), use("timeout", { timeout: "2 seconds" }).pipe(until(start + 4000)), use("none").pipe(until(start + 1000)), use("odd", { timeout: "2 seconds" }).pipe(until(NaN)),
    use("past", { timeout: "3 seconds" }).pipe(until(start)), host.useAll({ A }, () => Effect.never, { timeout: "3 seconds" }).pipe(until(start + 1000)),
    Effect.scoped(Effect.andThen(host.lease({ A }), Effect.sleep("5 seconds"))).pipe(until(start))
  ], (call) => Effect.forkChild(Effect.exit(call)))
  const over = () => calls.map((call) => { const end = call.pollUnsafe(); return end && Exit.isSuccess(end) ? (Exit.isSuccess(end.value) ? "done" : field(failureOf(end.value), "timeout")) : undefined })
  yield* settle
  // One that is past is not even begun.
  expect([over(), ran]).toEqual([[undefined, undefined, undefined, undefined, 0, undefined, undefined], ["deadline", "timeout", "none", "odd"]])
  yield* pass("1 second")
  expect(over()).toEqual([1000, undefined, undefined, undefined, 0, 1000, undefined])
  yield* pass("1 second")
  expect(over()).toEqual([1000, 2000, undefined, 2000, 0, 1000, undefined])
  yield* pass("3 seconds")
  expect(over()).toEqual([1000, 2000, "done", 2000, 0, 1000, "done"])
  // Nothing is left holding the plugin.
  yield* host.plugin("a").remove()
}))

it.effect.each(["5 seconds", "forever"] as const)("BEH-BR-291: a deadline shortens the wait for the gate (%s), whoever set it; once past, nobody is asked", (gateTimeout) => Effect.gen(function* () {
  let answer: Effect.Effect<void> = Effect.void
  const { asked, guarded } = gate(() => answer), { host } = yield* guarded(installed([service("a", A, [])], { timeouts: { gate: gateTimeout } }))
  yield* next(asked)
  answer = Effect.never
  const now = yield* Clock.currentTimeMillis
  for (const [n, call] of [host.plugin("a").restart().pipe(until(now + 1000)), host.plugin("a").restart(labelled(one(Annotation.Deadline, { at: now + 2000 })))].entries()) {
    const fiber = yield* Effect.forkChild(Effect.exit(call))
    yield* pass("999 millis")
    expect([asked.length, fiber.pollUnsafe()]).toEqual([n + 1, undefined])
    yield* pass("1 millis")
    expect(failureOf(yield* Fiber.join(fiber))).toMatchObject({ _tag: "OperationRejected", refusal: { by: "host", reason: "gate-timeout" } })
  }
  answer = Effect.void
  expect(yield* Effect.flip(host.plugin("a").restart().pipe(until(now)))).toMatchObject({ refusal: { by: "host", reason: "gate-timeout" } })
  expect(asked).toHaveLength(2)
}))

it.effect("BEH-BR-291: a deadline ends neither a drain, nor the wait for the trail, nor the way back of a replace", () => Effect.gen(function* () {
  let wait: Effect.Effect<void> = Effect.void
  const labels = Annotations.add(one(Annotation.Taint, new Set(["web"])), Ticket, "T-1"), { asked, guarded } = gate(), slow = audit(() => wait), { host } = yield* guarded(slow.wired(installed([service("a", A, [])], { timeouts: { drain: "10 seconds" } })))
  yield* next(asked)
  wait = Effect.sleep("2 seconds")
  const now = yield* Clock.currentTimeMillis, held = yield* Deferred.make<void>()
  yield* holding(host, A, held)
  const broken = Plugin.fromLayer({ id: "a", requires: [], provides: [A] }, () => Layer.effect(A, Effect.andThen(Effect.sleep("1 second"), Effect.fail("no luck"))))
  const call = yield* Effect.forkChild(Effect.exit(host.plugin(broken).replace(broken, { configFrom: "source", rollback: service("a", A, []), ...labelled(labels) }).pipe(until(now + 1000))))
  yield* pass("5 seconds")
  expect(call.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(held, undefined)
  yield* pass("1 minute")
  expect(failureOf(yield* Fiber.join(call))).toMatchObject({ _tag: "ReplaceRolledBack", rollback: { state: "restored" } })
  expect(asked.map((r) => [r.undo, shown(r.annotations)["acme/ticket"]])).toEqual([[undefined, "T-1"], [true, "T-1"]])
  expect(slow.records.filter((r) => r.operation === "replace").map((r) => [r.undoes !== undefined, r.annotations?.map(({ key }) => key)])).toEqual([false, true, true, false].map((undoes) => [undoes, ["acme/ticket", "bridger:taint"]]))
}))

it.live("BEH-BR-291: with no time left a callback does not begin, whatever the clock of the machine does", () => Effect.gen(function* () {
  const { host } = yield* installed([service("a", A, [])])
  let ran = false
  expect(yield* Effect.flip(host.use(A, () => Effect.sync(() => { ran = true }), { timeout: "1 second" }).pipe(until(1)))).toMatchObject({ _tag: "LeaseTimeout", timeout: 0 })
  yield* settle
  expect(ran).toBe(false)
}))

it.effect("BEH-BR-292: work done for a caller somewhere else is that caller's, on top of the labels already there", () => Effect.gen(function* () {
  const sink = audit(), { host } = yield* sink.wired(installed([service("a", A, [])]))
  yield* next(sink.records)
  const caller = yield* Effect.provideService(CurrentCorrelation.with("request")(CallerContext.current), CurrentActor, ann).pipe(taint("web"), Annotation.add(Ticket, "T-1"))
  expect(caller).toMatchObject({ actor: ann, correlationId: "request" })
  yield* CallerContext.serve(caller)(host.plugin("a").restart()).pipe(taint("mail"), Annotation.add(Ticket, "T-0"))
  expect((yield* next(sink.records))[0]).toMatchObject({ actor: ann, correlationId: "request", annotations: [{ key: "acme/ticket", value: "T-0+T-1" }, { key: "bridger:taint", value: ["mail", "web"] }] })
  const nobody = yield* CallerContext.current
  expect(nobody).toEqual({ actor: Actor.unattributed, annotations: Annotations.empty })
  expect(yield* CurrentCorrelation.with("mine")(CallerContext.serve(nobody)(CurrentCorrelation.get))).toEqual(Option.some("mine"))
  const { layer, lines } = logged()
  // @ts-expect-error no annotations at all
  expect(yield* CallerContext.serve({ actor: ann, annotations: {} })(Effect.map(Annotation.current, shown)).pipe(taint("mail"), Effect.provide(layer))).toEqual({ "bridger:taint": ["mail"] })
  expect(lines).toHaveLength(1)
}))

it("BEH-BR-296: labels cross to another host as entries, for the keys that both know; the deadline stays", () => {
  const two = Annotations.add(one(Ticket, "T-1"), Annotation.Taint, new Set(["web"]))
  const bag = Annotations.add(Annotations.add(Annotations.add(two, Site, "s"), Annotation.Provenance, [{ source: "mail" }]), Annotation.Deadline, { at: 1 })
  const { entries, omitted } = Annotations.encode(Annotations.filter(bag, "wire"))
  expect(omitted).toEqual([])
  expect(entries.map(({ key }) => key)).toEqual(["acme/ticket", "bridger:provenance", "bridger:taint"])
  const sent = Schema.decodeUnknownSync(Schema.Array(AnnotationEntry))(JSON.parse(JSON.stringify(entries))), got = Annotations.decode(sent, [Annotation.Taint, Annotation.Provenance])
  expect([shown(got.bag), got.rejected]).toEqual([{ "bridger:taint": ["web"], "bridger:provenance": [{ source: "mail" }] }, ["acme/ticket"]])
  const picky = Annotation.key("acme/picky", { schema: Schema.String, combine: () => { throw new Error("no") }, monotonic: false, flows: ["wire"] })
  const odd = Annotations.decode([{ key: "acme/ticket", value: 7 }, { key: "bridger:taint", value: ["x"] }, { key: "acme/picky", value: "1" }, { key: "acme/picky", value: "2" }], [Ticket, text("bridger:taint"), picky])
  expect([odd.bag.keys, odd.bag.get(picky), odd.rejected]).toEqual([["acme/picky"], Option.some("1"), ["acme/ticket", "bridger:taint", "acme/picky"]])
})

it.effect("BEH-BR-293: each record of a list, and of every change that it makes, carries the labels of the call for the list", () => Effect.gen(function* () {
  const sink = audit(), { host } = yield* sink.wired(installed([]))
  yield* host.reconcile("plant", [{ plugin: service("a", A, []) }], labelled(one(Ticket, "T-1")))
  yield* host.reconcile("plant", [{ plugin: service("b", B, []) }], labelled(one(Ticket, "T-2")))
  const told = (yield* next(sink.records)).filter(({ phase }) => phase !== "system"), labels = told.map(({ annotations, operation, phase, target }) => [operation, target?.id, phase, annotations?.[0]?.value])
  expect(labels).toEqual([...["T-1", "T-2"].flatMap((ticket) => [
    ["reconcile", undefined, "requested", ticket],
    ...(ticket === "T-1" ? [["install", "a"]] : [["remove", "a"], ["install", "b"]]).flatMap(([operation, id]) => ["requested", "completed"].map((phase) => [operation, id, phase, ticket])),
    ["reconcile", undefined, "completed", ticket]
  ])])
}))
