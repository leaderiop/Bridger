// Who has called what, as the application keeps it (BEH-BR-276, 277, 279 and 280).
import { expect } from "@effect/vitest"
import { Context, Deferred, Effect, Exit, Fiber, Layer, Option, Schema, Stream } from "effect"
import { Annotation, Bridger, Broker, CallLog, CallLogUnavailable, CapabilityDenied, CapabilityPolicy, Contract, ContributionRegistry, CurrentActor, CurrentCall, CurrentCorrelation, InvalidCallEntry, Plugin, PrincipalRef, type CallEntry, type CallInfo, type CallLogShape, type Grant, type OfferedCallEntry } from "../src/index.js"
import { TestHost } from "../src/testing/TestHost.js"
import { Empty, Price, PriceKey, priced, Stock, stock, stocked, taker, type StockShape } from "./calls.js"
import { ann, closable, failureOf, fork, logged, pass, settle, the, untyped } from "./support.js"
import { it, plants } from "./watched.js"

const recording = (log: Partial<CallLogShape> = {}, { members, ...options }: Bridger.BridgerOptions & { readonly members?: Grant["members"] } = {}) => Effect.gen(function* () {
  const entries: Array<CallEntry> = []
  const wired = Effect.provideService(closable(options), CallLog, { select: () => true, record: (entry) => Effect.sync(() => { entries.push(entry) }), ...log })
  const made = yield* members ? Effect.provideService(wired, CapabilityPolicy, { resolve: ({ serviceId }) => Effect.succeed({ serviceId, members }) }) : wired
  return { ...made, entries, counts: Effect.map(made.host.audit.controls, ({ callLog }) => callLog) }
})
const withStock = (log?: Partial<CallLogShape>, options?: Bridger.BridgerOptions & { readonly members?: Grant["members"] }, real?: StockShape) => Effect.tap(recording(log, options), ({ host }) => Effect.andThen(host.install(stocked(real)), host.awaitIdle()))
const about = { kind: "call", consumer: { kind: "application", realm: "default" }, serviceId: "test/Stock", provider: { kind: "plugin", id: "stock", realm: "default", version: "1.2.0", digest: "sha-1" }, origin: "core" }

it.effect("BEH-BR-276: one entry for each call, with who, what and how it went, and nothing of what was said", () => Effect.gen(function* () {
  const inside = (item: string) => item === "empty" ? Effect.fail(new Empty({ secret: "s3cret" })) : item === "bug" ? Effect.die(new Error("s3cret")) : item === "slow" ? Effect.never : Effect.as(Effect.sleep("20 millis"), item)
  const { entries, host } = yield* withStock({}, {}, stock(inside)), Site = Annotation.key("acme/site", { schema: Schema.String, combine: (_, b) => b, monotonic: false, flows: ["callLog"] }), Quiet = Annotation.key("acme/quiet", { ...Site, flows: ["gate"] })
  yield* Effect.forkChild(host.use(Stock, (service) => Effect.gen(function* () {
    yield* service.get("s3cret")
    yield* Effect.exit(service.get("empty"))
    yield* Effect.exit(service.get("bug"))
    yield* Effect.timeoutOption(service.get("slow"), "1 second")
    service.has("s3cret")
    try { service.has("") } catch {}
    // No method: whoever wants to see it read has to make it one.
    yield* service.total
  })).pipe(Effect.provideService(CurrentActor, ann), CurrentCorrelation.with("req-1"), Annotation.add(Site, "north"), Annotation.add(Quiet, "s3cret")))
  yield* pass("20 millis")
  yield* pass("1 second")
  const common = { ...about, callId: "", actor: ann, correlationId: "req-1", annotations: [{ key: "acme/site", value: "north" }] }
  const at = (ms: number) => new Date(ms).toISOString()
  expect(entries.map((entry) => ({ ...entry, callId: "" }))).toEqual([
    { ...common, member: "get", outcome: "success", startedAt: at(0), durationMs: 20 },
    { ...common, member: "get", outcome: "failure", errorTag: "Empty", startedAt: at(20), durationMs: 0 },
    { ...common, member: "get", outcome: "defect", startedAt: at(20), durationMs: 0 },
    { ...common, member: "get", outcome: "interrupted", startedAt: at(20), durationMs: 1000 },
    { ...common, member: "has", outcome: "success", startedAt: at(1020), durationMs: 0 },
    { ...common, member: "has", outcome: "defect", startedAt: at(1020), durationMs: 0 }
  ])
  expect(new Set(entries.map(({ callId }) => callId)).size).toBe(6)
  expect(JSON.stringify(entries)).not.toContain("s3cret")
}))

it.effect("BEH-BR-276: the consumer is the plugin that got the service, and each run of an effect is a call", () => Effect.gen(function* () {
  const got: Array<StockShape> = [], { entries, host } = yield* withStock()
  yield* host.install(taker(got))
  yield* host.awaitIdle()
  const call = the(got[0]).get("x")
  yield* settle
  expect(entries).toEqual([])
  yield* Effect.andThen(call, call)
  yield* settle
  expect(entries).toMatchObject([1, 2].map(() => ({ consumer: { kind: "plugin", principal: { id: "taker", realm: "default" } }, outcome: "success" })))
}))

it.effect("BEH-BR-276: `select` is asked once for each service that is handed over, and one that throws has said no", () => Effect.gen(function* () {
  const asked: Array<unknown> = [], { layer, lines } = logged()
  const { entries, host } = yield* withStock({ select: (capture) => { asked.push(capture); if (asked.length === 2) throw new Error("oops"); return asked.length > 2 } })
  const twice = host.use(Stock, (service) => Effect.andThen(service.get("x"), service.get("x")))
  for (let i = 0; i < 3; i++) yield* Effect.provide(twice, layer)
  yield* settle
  expect(asked).toEqual([1, 2, 3].map(() => ({ consumer: about.consumer, serviceId: "test/Stock", provider: about.provider, route: "use" })))
  expect(entries).toHaveLength(2)
  expect(lines).toEqual(["Warn Bridger: `select` of the call log failed, so calls of test/Stock are not recorded,Error: oops"])
}))

it.effect("BEH-BR-275, 276: a denied call has its entry, and what is called is what is recorded", () => Effect.gen(function* () {
  const { entries, host } = yield* withStock({}, { members: ["get"] })
  yield* host.install(priced)
  yield* host.awaitIdle()
  yield* host.use(Stock, (service) => Effect.sync(() => { expect(() => service.has("x")).toThrow(CapabilityDenied) }))
  yield* settle
  expect(entries).toMatchObject([{ member: "has", outcome: "denied" }])
  // `Price` has no member `get`.
  yield* Effect.exit(host.use(PriceKey, () => Effect.void))
  yield* settle
  expect(entries[1]).toMatchObject({ kind: "refusal", refusal: { stage: "resolve", reason: "malformed grant" }, serviceId: "test/Price@1", outcome: "refused", durationMs: 0, origin: "core" })
  expect(entries[1]).not.toHaveProperty("member")
}))

it.effect("BEH-BR-280: a service that is refused has an entry if it would have been selected, whatever `onFailure` says", () => Effect.gen(function* () {
  const entries: Array<CallEntry> = []
  let isSelected = true
  const { layer } = yield* TestHost.scriptedCapabilityPolicy(() => "hang")
  const { host } = yield* closable().pipe(Effect.provideService(CallLog, { select: () => isSelected, onFailure: "refuse", record: (entry) => Effect.andThen(Effect.sync(() => { entries.push(entry) }), Effect.never) }), Effect.provide(layer))
  yield* host.install(stocked())
  yield* host.awaitIdle()
  const call = yield* fork(host.use(Stock, () => Effect.void))
  yield* pass("5 seconds")
  expect(failureOf(yield* Fiber.join(call))).toMatchObject({ _tag: "ResolutionRefused" })
  expect(entries).toMatchObject([{ kind: "refusal", refusal: { reason: "policy-timeout" }, durationMs: 5000 }])
  isSelected = false
  yield* fork(host.use(Stock, () => Effect.void))
  yield* pass("5 seconds")
  expect(entries).toHaveLength(1)
}))

// ---- BEH-BR-279
it.effect("BEH-BR-279: under \"drop\" nobody waits for the log, and what it misses is counted and logged", () => Effect.gen(function* () {
  let attempts = 0
  const { counts, host } = yield* withStock({ queue: 2, record: () => ++attempts === 2 ? Effect.die(new Error("full disk")) : Effect.never })
  const { layer, lines } = logged()
  expect(yield* host.use(Stock, (service) => Effect.andThen(Effect.forEach(["a", "b"], service.get), Effect.sync(() => service.has("c")))).pipe(Effect.provide(layer))).toBe(true)
  expect(yield* counts).toEqual({ failed: 0, dropped: 1, refused: 0, onFailure: "drop", queue: 2 })
  expect(lines).toEqual(["Warn Bridger: the call log has no entry for a call of test/Stock.has: 2 others wait for it"])
  yield* pass("1 second")
  expect(yield* counts).toMatchObject({ failed: 2, dropped: 1, refused: 0 })
}))

it.effect("BEH-BR-279: under \"refuse\" a result waits for its entry, and is not given without one", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<void>()
  const { counts, host } = yield* withStock({ onFailure: "refuse", record: ({ member }) => member === "adjust" ? Effect.never : Effect.andThen(Deferred.await(gate), () => { throw new Error("no") }) })
  const call = yield* fork(host.use(Stock, (service) => service.get("x"))), slow = yield* fork(host.use(Stock, (service) => service.adjust("x")))
  expect([call, slow].map((x) => x.pollUnsafe())).toEqual([undefined, undefined])
  yield* Deferred.succeed(gate, undefined)
  yield* settle
  expect(failureOf(yield* Fiber.join(call))).toEqual(new CallLogUnavailable({ serviceId: "test/Stock", member: "get", why: "record-failed" }))
  yield* pass("1 second")
  expect(failureOf(yield* Fiber.join(slow))).toEqual(new CallLogUnavailable({ serviceId: "test/Stock", member: "adjust", why: "record-timeout" }))
  expect(yield* counts).toMatchObject({ failed: 2, dropped: 0, refused: 2 })
}))

it.effect("BEH-BR-279: under \"refuse\" a full queue refuses a call before it begins, and takes the next one when there is room", () => Effect.gen(function* () {
  const ran: Array<string> = [], gate = yield* Deferred.make<void>()
  const { counts, entries, host } = yield* withStock({ onFailure: "refuse", queue: 1, record: (entry) => Effect.andThen(Deferred.await(gate), Effect.sync(() => { entries.push(entry) })) }, {}, stock((item) => Effect.sync(() => { ran.push(item); return item })))
  const first = yield* fork(host.use(Stock, (service) => service.get("a"))), full = (member: string) => new CallLogUnavailable({ serviceId: "test/Stock", member, why: "queue-full" })
  expect(failureOf(yield* Effect.exit(host.use(Stock, (service) => service.get("b"))))).toEqual(full("get"))
  expect(failureOf(yield* Effect.exit(host.use(Stock, (service) => Effect.sync(() => service.has("b")))))).toEqual(full("has"))
  expect([ran, (yield* counts).refused]).toEqual([["a"], 2])
  yield* Deferred.succeed(gate, undefined)
  expect(yield* Fiber.join(first)).toEqual(Exit.succeed("north:a"))
  // Neither the call of a method that returns no effect, nor an effect that never runs, keeps its room.
  yield* host.use(Stock, (service) => Effect.gen(function* () {
    service.get("never run")
    expect(service.has("c")).toBe(true)
    yield* settle
    try { service.has("") } catch {}
    yield* settle
    yield* service.get("d")
  }))
  expect(entries.map(({ member, outcome }) => [member, outcome])).toEqual([["get", "success"], ["has", "success"], ["has", "defect"], ["get", "success"]])
}))

it.effect("BEH-BR-279: a method that is known to give an effect is refused when that runs, and a denied one is denied whatever room there is", () => Effect.gen(function* () {
  const { host } = yield* recording({ onFailure: "refuse", queue: 1, record: () => Effect.never }, { members: ["of"], base: Bridger.base({ provides: [Price], build: Layer.succeed(PriceKey, { of: () => Effect.succeed(1), watch: () => Stream.empty }) }) })
  yield* fork(host.use(Price, (price) => price.of("a")))
  yield* host.use(Price, (price) => Effect.gen(function* () {
    const later = price.of("b")
    expect(failureOf(yield* Effect.exit(later))).toMatchObject({ why: "queue-full" })
    expect(failureOf(yield* Effect.exit(Stream.runDrain(price.watch("b"))))).toBeInstanceOf(CapabilityDenied)
  }))
}))

it.effect("BEH-BR-275, 276: a service of the application runs its methods on itself, and its values stay what they are", () => Effect.gen(function* () {
  class Sites extends Context.Service<Sites, ReadonlyArray<() => string>>()("test/Sites") {}
  const sites = [() => "north"], base = Bridger.base({ provides: [Stock, Sites], build: Layer.merge(Layer.succeed(Stock, stock(() => Effect.fail(untyped<Empty>({ _tag: 1 })))), Layer.succeed(Sites, sites)) })
  const { entries, host } = yield* recording({}, { base })
  expect(yield* host.use(Sites, (given) => Effect.succeed(given === sites))).toBe(true)
  yield* Effect.exit(host.use(Stock, (service) => service.get("x")))
  yield* settle
  expect(entries).toMatchObject([{ provider: { kind: "base" }, outcome: "failure" }])
  expect(entries[0]).not.toHaveProperty("errorTag")
  const narrow = yield* recording({}, { base: Bridger.base({ provides: [Stock], build: Layer.succeed(Stock, stock()) }), members: ["get"] })
  expect(yield* narrow.host.use(Stock, (service) => service.get("x"))).toBe("north:x")
}))

it.effect("BEH-BR-279: under \"refuse\" a denied call stays denied, and an interruption ends only the wait", () => Effect.gen(function* () {
  const gate = yield* Deferred.make<void>()
  const { counts, entries, host } = yield* withStock({ onFailure: "refuse", queue: 1, record: (entry) => Effect.andThen(Deferred.await(gate), Effect.sync(() => { entries.push(entry) })) }, { members: ["get"] })
  const call = yield* Effect.forkChild(host.use(Stock, (service) => service.get("a")))
  yield* settle
  yield* host.use(Stock, (service) => Effect.sync(() => { expect(() => service.has("x")).toThrow(CapabilityDenied) }))
  expect(yield* counts).toMatchObject({ dropped: 1, refused: 0 })
  call.interruptUnsafe()
  yield* settle
  expect(call.pollUnsafe()).toBeDefined()
  yield* Deferred.succeed(gate, undefined)
  yield* settle
  expect(entries).toMatchObject([{ member: "get", outcome: "success" }])
}))

it.effect("BEH-BR-279: `select` can decide for its calls in place of `onFailure`", () => Effect.gen(function* () {
  for (const [onFailure, own, ends] of [["drop", "refuse", false], ["refuse", "drop", true]] as const) {
    const { host } = yield* withStock({ onFailure, select: () => own, record: () => Effect.never })
    const call = yield* fork(host.use(Stock, (service) => service.get("a")))
    expect(call.pollUnsafe() !== undefined).toBe(ends)
  }
}))

it.effect("BEH-BR-279: a closing host gives the log its time from the last entry, then drops the rest", () => Effect.gen(function* () {
  const got: Array<StockShape> = [], { close, entries, host } = yield* withStock({ record: (entry) => Effect.andThen(Effect.sleep("400 millis"), Effect.sync(() => { entries.push(entry) })) }, { timeouts: { callLog: "1 second" } })
  yield* host.install(taker(got))
  yield* host.awaitIdle()
  const { layer, lines } = logged(), stock = the(got[0])
  for (let i = 0; i < 4; i++) yield* stock.get("x")
  const closing = yield* Effect.forkChild(Effect.provide(close, layer))
  yield* pass("900 millis")
  expect([entries.length, closing.pollUnsafe()]).toEqual([2, undefined])
  yield* pass("100 millis")
  expect([entries.length, closing.pollUnsafe() !== undefined]).toEqual([2, true])
  expect((yield* host.audit.controls).callLog).toMatchObject({ dropped: 2, failed: 0 })
  expect(lines.filter((line) => line.includes("the host has closed"))).toHaveLength(2)
  // What is called later has ended.
  expect(() => stock.get("x")).toThrow("test/Stock was called after plugin stock, which provided it, had stopped")
}))

it.effect("BEH-BR-279: a close that comes later gives no more time, and a call after it does not begin", () => Effect.gen(function* () {
  const got: Array<StockShape> = [], ran: Array<string> = []
  const { close, host } = yield* withStock({ record: () => Effect.never, select: () => ran.length === 0 && got.length === 0 ? "refuse" : "drop" }, {}, stock((item) => Effect.sync(() => { ran.push(item); return item })))
  yield* host.install(taker(got))
  yield* host.awaitIdle()
  const service = the(got[0])
  yield* Effect.forEach(["a", "b"], (item) => fork(service.get(item)))
  yield* pass("500 millis")
  const closing = yield* Effect.forkChild(close)
  yield* pass("500 millis")
  expect(closing.pollUnsafe()).toBeDefined()
  yield* Effect.exit(Effect.suspend(() => service.get("c")))
  expect(ran).toEqual(["a", "b"])
}))

it.effect("BEH-BR-279: whoever waits for the log as the host closes is told", () => Effect.gen(function* () {
  const got: Array<StockShape> = [], { close, host } = yield* withStock({ onFailure: "refuse", record: () => Effect.uninterruptible(Effect.never) }, { timeouts: { callLog: "1 second" } })
  yield* host.install(taker(got))
  yield* host.awaitIdle()
  yield* fork(the(got[0]).get("first"))
  const call = yield* fork(the(got[0]).get("x"))
  yield* Effect.forkChild(close)
  yield* plants("fibers")
  yield* pass("1 second")
  const closing = { _tag: "CallLogUnavailable", why: "host-closing" }
  expect(failureOf(yield* Fiber.join(call))).toMatchObject(closing)
  expect(failureOf(yield* Effect.exit(Effect.suspend(() => the(got[0]).get("x"))))).toMatchObject(closing)
}))

it.effect("BEH-BR-279: a log that is set up wrong is a defect of the application", () => Effect.gen(function* () {
  for (const [log, message] of [[{ queue: 0 }, "CallLog.queue"], [{ queue: 1.5 }, "CallLog.queue"], [untyped<Partial<CallLogShape>>({ onFailure: "ignore" }), "CallLog.onFailure"]] as const) expect(String(failureOf(yield* Effect.exit(recording(log))))).toContain(message)
  expect(String(failureOf(yield* Effect.exit(recording({}, { timeouts: { callLog: 0 } }))))).toContain("BridgerOptions.timeouts.callLog")
  expect((yield* (yield* recording()).host.audit.controls)).toMatchObject({ wired: { callLog: true, capabilityPolicy: false }, callLog: { onFailure: "drop", queue: 1024 } })
}))

// ---- BEH-BR-277
it.effect("BEH-BR-277: a method can learn whose call it answers, and under which grant", () => Effect.gen(function* () {
  const seen: Array<Option.Option<CallInfo>> = [], real = stock((item) => Effect.tap(Effect.as(CurrentCall.get, item), () => Effect.map(CurrentCall.get, (call) => { seen.push(call) })))
  const { entries, host } = yield* withStock({}, { members: ["get"] }, real)
  yield* host.use(Stock, (service) => Effect.andThen(service.get("x"), Effect.map(CurrentCall.get, (call) => { seen.push(call) })))
  yield* settle
  expect(seen).toMatchObject([Option.some({ callId: the(entries[0]).callId, consumer: about.consumer, serviceId: "test/Stock", member: "get", grant: ["get"] }), Option.none()])
  const plain = yield* closable()
  yield* plain.host.install(stocked(real))
  yield* plain.host.awaitIdle()
  seen.length = 0
  yield* plain.host.use(Stock, (service) => service.get("x"))
  expect(seen).toEqual([Option.none()])
}))

it.effect("BEH-BR-277: a call that somebody else made up is found out", () => Effect.gen(function* () {
  const byName = Context.Reference<unknown>("@bridger/core/CurrentCall", { defaultValue: () => Option.none() })
  for (const claim of [{ callId: "c-1" }, Option.some({ callId: "c-1" }), "c-1", null]) expect(failureOf(yield* Effect.exit(Effect.provideService(CurrentCall.get, byName, claim)))).toMatchObject({ _tag: "PrincipalForged" })
}))

it.effect("BEH-BR-168, 276: an entry names the implementation that a broker has chosen", () => Effect.gen(function* () {
  interface Shape { readonly pay: (sum: number) => Effect.Effect<string> }
  class Pay extends Context.Service<Pay, Shape>()("test/Pay@1") {}
  const contract = Contract.make(Pay, { version: "1.0.0", methods: { pay: { payload: Schema.Finite, success: Schema.String } } })
  const broker = yield* Broker.make(ContributionRegistry.pointOf(contract), { unavailable: Effect.die })
  yield* broker.registry.add("card", { pay: () => Effect.succeed("card") }, { implements: contract })
  const { entries, host } = yield* recording({}, { base: Bridger.base({ provides: [Pay], build: Layer.succeed(Pay, broker.service) }) })
  expect(yield* host.use(Pay, (pay) => pay.pay(1))).toBe("card")
  yield* settle
  expect(entries).toMatchObject([{ member: "pay", contribution: "card" }])
  // The call that is recorded is that of `Stock`, which chose nobody.
  const other = yield* recording({}, { base: Bridger.base({ provides: [Stock], build: Layer.succeed(Stock, stock(() => broker.service.pay(1).pipe(Effect.orDie))) }) })
  yield* other.host.use(Stock, (service) => service.get("x"))
  yield* settle
  expect(other.entries[0]).not.toHaveProperty("contribution")
}))

// ---- BEH-BR-280
const offer = (own: Partial<OfferedCallEntry> = {}): OfferedCallEntry => untyped({ kind: "crossing", crossing: { direction: "outbound", link: "l-1", epoch: "e-1", disclosed: ["actor"] }, companion: "@acme/remote", serviceId: "test/Stock", member: "get", outcome: "success", ...own })

it.effect("BEH-BR-280: a companion adds an entry, which is completed from the fiber", () => Effect.gen(function* () {
  const { entries, host } = yield* recording()
  yield* host.install(Plugin.fromLayer({ id: "remote", requires: [Bridger.Host], provides: [], build: Layer.effectDiscard(Effect.flatMap(Bridger.Host, (mine) => mine.audit.offerCallEntry(offer()))) }))
  yield* host.awaitIdle()
  yield* settle
  expect(entries.splice(0)).toMatchObject([{ kind: "crossing", consumer: { kind: "plugin", principal: { id: "remote" } } }, { kind: "call", member: "audit.offerCallEntry" }])
  yield* host.audit.offerCallEntry(offer()).pipe(Effect.provideService(CurrentActor, ann), CurrentCorrelation.with("req-1"))
  const remote = { kind: "remote", principal: "p1;x", host: "h-2" } as const
  yield* host.audit.offerCallEntry(offer({ callId: "c-1", consumer: remote, startedAt: "2026-01-01T00:00:00.000Z", durationMs: 5, outcome: "failure", errorTag: "Empty" }))
  yield* host.audit.offerCallEntry(untyped({ kind: "dispatch", dispatch: { command: "close-books", replayed: true }, companion: "@acme/commands", serviceId: "books", outcome: "success", args: "s3cret" }))
  yield* host.audit.offerCallEntry(untyped({ kind: "revocation", revocation: { link: "l-1", epoch: "e-1", reason: "lost" }, companion: "@acme/remote", serviceId: "books", outcome: "refused" }))
  yield* settle
  const { callId, ...first } = the(entries[0])
  expect(callId).not.toBe("")
  expect(first).toEqual({ kind: "crossing", crossing: { direction: "outbound", link: "l-1", epoch: "e-1", disclosed: ["actor"] }, serviceId: "test/Stock", member: "get", outcome: "success", consumer: { kind: "application", realm: "default" }, actor: ann, correlationId: "req-1", startedAt: "1970-01-01T00:00:00.000Z", durationMs: 0, origin: { companion: "@acme/remote" } })
  expect(entries[1]).toMatchObject({ callId: "c-1", consumer: remote, startedAt: "2026-01-01T00:00:00.000Z", durationMs: 5, errorTag: "Empty" })
  expect(entries[2]).toMatchObject({ kind: "dispatch", dispatch: { command: "close-books", replayed: true } })
  expect(entries[3]).toMatchObject({ kind: "revocation", revocation: { reason: "lost" } })
  expect(JSON.stringify(entries)).not.toContain("s3cret")
}))

it.effect("BEH-BR-280: an entry that is not what its kind asks for is refused, and not recorded", () => Effect.gen(function* () {
  const { entries, host } = yield* recording(), dispatch = (own: object): Partial<OfferedCallEntry> => untyped({ kind: "dispatch", crossing: undefined, dispatch: { command: "c" }, ...own })
  for (const [own, message] of [
    [{ companion: "" }, "companion"], [untyped({ kind: "call" }), "kind"], [untyped({ crossing: undefined }), "crossing"], [untyped({ refusal: { stage: "boundary", reason: "r" } }), "no other"],
    [untyped({ kind: "refusal" }), "refusal"], [untyped({ crossing: { direction: "inbound", link: "l", disclosed: ["a", "a"] } }), "disclosed"], [untyped({ crossing: { direction: "inbound", link: "l", disclosed: [""] } }), "disclosed"],
    [dispatch({ dispatch: { command: "" } }), "command"], [dispatch({ outcome: "refused" }), "refusal"], [dispatch({ outcome: "denied" }), "refusal"]
  ] satisfies ReadonlyArray<readonly [Partial<OfferedCallEntry>, string]>) {
    const error = yield* Effect.flip(host.audit.offerCallEntry(offer(own)))
    expect(error).toBeInstanceOf(InvalidCallEntry)
    expect(error.message).toContain(message)
  }
  yield* settle
  expect(entries).toEqual([])
}))

it.effect("BEH-BR-280: an offer follows its own `onFailure`, else that of the log, and does nothing without one", () => Effect.gen(function* () {
  const { counts, host } = yield* recording({ onFailure: "refuse", queue: 1, record: () => Effect.never })
  const waiting = yield* fork(host.audit.offerCallEntry(offer()))
  expect(waiting.pollUnsafe()).toBeUndefined()
  expect(yield* Effect.flip(host.audit.offerCallEntry(offer()))).toEqual(new CallLogUnavailable({ serviceId: "test/Stock", member: "get", why: "queue-full" }))
  yield* host.audit.offerCallEntry(offer(), { onFailure: "drop" })
  expect(yield* counts).toMatchObject({ dropped: 1, refused: 1 })
  yield* pass("1 second")
  expect(failureOf(yield* Fiber.join(waiting))).toEqual(new CallLogUnavailable({ serviceId: "test/Stock", member: "get", why: "record-timeout" }))
  const plain = yield* closable()
  yield* plain.host.audit.offerCallEntry(offer({ companion: "" }))
}))

it.effect("BEH-BR-196, 276: a text that no store can take is replaced, and the entry says so", () => Effect.gen(function* () {
  const { entries, host } = yield* recording()
  yield* host.audit.offerCallEntry(offer({ member: "a\uD800" }))
  yield* host.audit.offerCallEntry(offer())
  yield* settle
  expect(entries).toMatchObject([{ member: "a\uFFFD", sanitized: true }, { member: "get" }])
  expect(entries[1]).not.toHaveProperty("sanitized")
}))

// Half a character cannot be sent.
const text = Schema.NonEmptyString.check(Schema.isPattern(/^\P{Surrogate}*$/u))
it.effect.prop("BEH-BR-280: a principal is one text to another host, and nothing else is one", { id: text, realm: text, version: text, revision: Schema.Natural }, ({ id, realm, revision, version }) => Effect.sync(() => {
  for (const ref of [{ id, realm, revision }, { id, realm, version, revision }, { id, realm, version, digest: "a;b/c:d%", revision }]) {
    expect(PrincipalRef.decode(PrincipalRef.encode(ref))).toEqual(Option.some(ref))
  }
}))
it("BEH-BR-280: only what `encode` gives is decoded", () => {
  expect(PrincipalRef.encode({ id: "a/b", realm: "r;1", revision: 3 })).toBe("p1;a%2Fb;r%3B1;;;3")
  for (const text of ["", "p1", "p1;a;r;;;", "p1;a;r;;;-1", "p1;a;r;;;1.5", "p1;a;r;;;01", "p1;a;r;;;x", "p1;;r;;;1", "p1;a;;;;1", "p2;a;r;;;1", "p1;a;r;;;1;", "p1;a/b;r;;;1", "p1;%;r;;;1", " p1;a;r;;;1"]) expect(PrincipalRef.decode(text)).toEqual(Option.none())
})

it.effect("the fixtures: a memory of calls, which fails when told to", () => Effect.gen(function* () {
  const { entries, layer } = yield* TestHost.memoryCallLog({ behave: (attempt) => attempt === 1 ? "die" : attempt === 2 ? "hang" : "store", queue: 7 })
  const { host } = yield* Effect.provide(closable(), layer)
  yield* host.install(stocked())
  yield* host.awaitIdle()
  yield* host.use(Stock, (service) => Effect.forEach(["a", "b", "c"], service.get))
  yield* pass("1 second")
  expect((yield* entries).map(({ member }) => member)).toEqual(["get"])
  expect((yield* host.audit.controls).callLog).toMatchObject({ failed: 2, queue: 7 })
}))
