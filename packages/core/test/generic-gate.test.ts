// A gate for any request, the draft that it may answer with, and the host's own gate as one of them (references/core behaviour 32: BEH-BR-313 to 316, 321).
import { expect } from "@effect/vitest"
import { Clock, Duration, Effect, Fiber, Option, Schema } from "effect"
import { Annotation, Annotations, type Bridger, CurrentActor, CurrentAnnotations, Draft, Gate, type GateContext, type GateDecision, GateRefused, OperationGate, type OperationRequest } from "../src/index.js"
import { TestHost } from "../src/testing/TestHost.js"
import { A, B, ann, audit, by, closable, digested, errorOf, fork, id, next, pass, service, settle, states, the } from "./support.js"
import { it } from "./watched.js"

interface Pay { readonly amount: number }
const ALLOW = { _tag: "Allow" } as const, refuse = (reason: string) => ({ _tag: "Refuse", reason }) as const
const draft = (draftId: string, more: Partial<Draft<Pay>> = {}): Draft<Pay> => ({ draftId, requests: [{ amount: 1 }], expected: [], ...more })
const defer = (draftId: string, more?: Partial<Draft<Pay>>) => ({ _tag: "Defer", draft: draft(draftId, more) }) as const
const options = { name: "payments", timeout: "1 second" } as const
const Ticket = Annotation.key("test/ticket", { schema: Schema.String, flows: ["gate"], combine: (_, last) => last, monotonic: false }), Trace = Annotation.key("test/trace", { schema: Schema.String, flows: ["audit"], combine: (_, last) => last, monotonic: false })
const scripted = TestHost.scriptedGateOf<Pay>

it.effect("BEH-BR-313, 314: each call asks once, and the answer is that of the gate, with its draft as it is", () => Effect.gen(function* () {
  const answers: ReadonlyArray<GateDecision<Pay>> = [ALLOW, refuse("too much"), defer("d-1", { expected: [{ key: "account", version: "7" }] })]
  const { gate, requests } = yield* scripted((_, i) => the(answers[i])), request = { amount: 5 }
  for (const answer of answers) expect(yield* Gate.run(gate, request, options)).toBe(answer)
  expect(yield* requests).toEqual([request, request, request])
}))

it.effect("BEH-BR-313: the gate sees who asks and the labels that are for it, and no service of the caller", () => Effect.gen(function* () {
  const seen: Array<unknown> = []
  const gate: Gate<Pay> = { decide: (_, { annotations }) => Effect.gen(function* () {
    seen.push(annotations.get(Ticket), annotations.get(Trace), (yield* CurrentAnnotations).get(Trace), yield* Effect.serviceOption(A), yield* CurrentActor)
    return ALLOW
  }) }
  yield* Gate.run(gate, { amount: 1 }, options).pipe(Annotation.add(Ticket, "T-1"), Annotation.add(Trace, "x"), Effect.provideService(A, "a"), Effect.provideService(CurrentActor, ann))
  expect(seen).toEqual([Option.some("T-1"), Option.none(), Option.none(), Option.none(), ann])
}))

it.effect("BEH-BR-314, 316: whatever is no answer refuses", () => Effect.gen(function* () {
  const wrong: ReadonlyArray<unknown> = [undefined, { _tag: "Maybe" }, { _tag: "toString" }, { _tag: "Refuse" }, { _tag: "Defer" }, defer(""), defer("d", { requests: [] }), defer("d", { expected: [{ key: "k", version: "1" }, { key: "k", version: "2" }] })]
  // @ts-expect-error a gate that was written without the compiler
  for (const answer of wrong) expect(yield* Gate.run({ decide: () => Effect.succeed(answer) }, { amount: 1 }, options)).toEqual(refuse("gate-defect"))
  const broken: ReadonlyArray<() => Effect.Effect<never>> = [() => Effect.die("bug"), () => Effect.interrupt, () => { throw new Error("bug") }]
  for (const decide of broken) expect(yield* Gate.run({ decide }, { amount: 1 }, options)).toEqual(refuse("gate-defect"))
}))

it.effect("BEH-BR-314: one that takes too long is stopped and refuses, at the caller's deadline when that is earlier", () => Effect.gen(function* () {
  const stopped: Array<number> = [], gate: Gate<Pay> = { decide: () => Effect.onInterrupt(Effect.never, () => Effect.map(Clock.currentTimeMillis, (at) => { stopped.push(at) })) }
  const late = yield* fork(Gate.run(gate, { amount: 1 }, options)), at = yield* Clock.currentTimeMillis
  const sooner = yield* fork(Gate.run(gate, { amount: 1 }, options).pipe(Annotation.add(Annotation.Deadline, { at: at + 200 })))
  const patient = yield* fork(Gate.run(gate, { amount: 1 }, { ...options, timeout: "forever" }))
  yield* pass("200 millis")
  expect(yield* Effect.flatten(Fiber.join(sooner))).toEqual(refuse("gate-timeout"))
  yield* pass("800 millis")
  expect(yield* Effect.flatten(Fiber.join(late))).toEqual(refuse("gate-timeout"))
  yield* pass("1 day")
  expect([stopped, patient.pollUnsafe()]).toEqual([[at + 200, at + 1000], undefined])
  // Whoever leaves takes the question along, and gets no answer.
  yield* Fiber.interrupt(patient)
  yield* settle
  expect(stopped).toEqual([at + 200, at + 1000, at + 1000 + Duration.toMillis("1 day")])
  expect(yield* Effect.exit(Gate.run(gate, { amount: 1 }, { ...options, timeout: 0 }))).toMatchObject({ _tag: "Failure" })
}))

it.effect("BEH-BR-321: of several all have to allow, the first refusal ends it, and a later refusal goes before a draft", () => Effect.gen(function* () {
  const asked: Array<string> = []
  const piece = (name: string, answer: GateDecision<Pay> | "die" | "hang") => Effect.map(scripted(() => { asked.push(name); return answer }), ({ gate }) => ({ name, gate, timeout: "1 second" as const }))
  const all = (answers: Readonly<Record<string, GateDecision<Pay> | "die" | "hang">>) => Effect.gen(function* () {
    asked.length = 0
    const pieces = yield* Effect.forEach(Object.entries(answers), ([name, answer]) => piece(name, answer)), call = yield* fork(Gate.run(Gate.all(pieces), { amount: 1 }, { name: "all", timeout: "1 minute" }))
    yield* pass("1 second")
    return [yield* Effect.flatten(Fiber.join(call)), asked.join("")]
  })
  expect(yield* all({ a: ALLOW, b: ALLOW })).toEqual([ALLOW, "ab"])
  expect(yield* all({ a: ALLOW, b: refuse("no"), c: ALLOW })).toEqual([refuse("b: no"), "ab"])
  expect(yield* all({ a: defer("1"), b: defer("2"), c: ALLOW })).toEqual([defer("1"), "abc"])
  expect(yield* all({ a: defer("1"), b: refuse("no") })).toEqual([refuse("b: no"), "ab"])
  expect(yield* all({ a: "die", b: ALLOW })).toEqual([refuse("a: gate-defect"), "a"])
  expect(yield* all({ a: defer("1"), b: "hang", c: ALLOW })).toEqual([refuse("b: gate-timeout"), "ab"])
  expect(() => Gate.all([])).toThrow("the list is empty")
  const { gate } = yield* scripted(() => ALLOW)
  expect(() => Gate.all([{ name: "a", gate, timeout: -1 }])).toThrow("Gate.all: a: timeout must be a positive")
}))

it.effect("BEH-BR-316: a check reads each version once, and names all that do not hold any more", () => Effect.gen(function* () {
  const read: Array<string> = [], now: Readonly<Record<string, string>> = { same: "1", other: "2" }
  const check = (expected: Draft<Pay>["expected"]) => Draft.check(draft("d", { expected }), (key) => Effect.sync(() => { read.push(key); return Option.fromUndefinedOr(now[key]) }))
  expect(yield* check([{ key: "same", version: "1" }])).toEqual({ _tag: "Fresh" })
  expect(yield* check([{ key: "gone", version: "1" }, { key: "same", version: "1" }, { key: "other", version: "1" }])).toEqual({ _tag: "Stale", mismatches: [{ key: "gone", expected: "1", actual: Option.none() }, { key: "other", expected: "1", actual: Option.some("2") }] })
  expect(read).toEqual(["same", "gone", "same", "other"])
  expect(yield* check([])).toEqual({ _tag: "Fresh" })
}))

/** A host with this gate, and what it has recorded. */
const guarded = (port: OperationGate["Service"]) => Effect.gen(function* () {
  const sink = audit(), { host } = yield* sink.wired(Effect.provideService(closable(), OperationGate, port))
  return { host, records: sink.records }
})
it.effect("BEH-BR-315: the host behaves and records the same with a port and with the gate that it is made into and back", () => Effect.gen(function* () {
  const port: OperationGate["Service"] = { authorize: ({ operation, target }) => operation === "remove" ? Effect.fail(new GateRefused({ reason: "keep it" })) : target?.id === "b" ? Effect.die("bug") : Effect.void }
  const run = (given: OperationGate["Service"]) => Effect.gen(function* () {
    const { host, records } = yield* guarded(given), ended: Array<unknown> = []
    const calls: ReadonlyArray<(host: Bridger.Host) => Effect.Effect<unknown, unknown>> = [(h) => h.install(digested("1"), by("1")), (h) => h.install(service("b", B, [A]), by("2")), (h) => h.plugin("a").restart(by("3")), (h) => h.plugin("a").remove(by("4"))]
    for (const call of calls) ended.push(yield* Effect.match(call(host), { onFailure: (error) => error, onSuccess: () => "done" }))
    // What differs from one host to the next.
    const made = (yield* next(records)).map(({ causationId: _, hostId: _host, recordId: _id, ...rest }) => rest)
    return { ended, made, states: states(yield* host.snapshot) }
  })
  const plain = yield* run(port), adapted = yield* run(OperationGate.fromGate(OperationGate.asGate(port)))
  expect(adapted).toEqual(plain)
  expect(plain.ended).toMatchObject(["done", { _tag: "OperationRejected", refusal: { by: "host", reason: "gate-defect" } }, "done", { _tag: "OperationRejected", refusal: { by: "gate", reason: "keep it" } }])
  expect(yield* Gate.run(OperationGate.asGate({ authorize: () => Effect.fail(new GateRefused({ reason: "no" })) }), request, options)).toEqual(refuse("no"))
}))
const request: OperationRequest = { operation: "restart", target: id("a"), actor: ann, correlationId: "1", annotations: Annotations.empty }

it.effect("BEH-BR-315: what is deferred is refused for now: it changes nothing, leaves one record, and is asked about again when it is called again", () => Effect.gen(function* () {
  const approved = new Set<string>(), seen: Array<GateContext> = []
  const approval: Gate<OperationRequest> = { decide: (request, context) => Effect.sync(() => {
    seen.push(context)
    return approved.has(request.correlationId) ? ALLOW : { _tag: "Defer", draft: { draftId: `draft of ${request.correlationId}`, requests: [request], expected: [] } }
  }) }
  const { host, records } = yield* guarded(OperationGate.fromGate(Gate.all([{ name: "approval", gate: approval, timeout: "1 second" }]), { deferReason: ({ draftId }) => draftId }))
  const install = host.install(service("a", A, []), by("CC-7")).pipe(Annotation.add(Ticket, "T-1"))
  expect(yield* errorOf(install)).toMatchObject({ _tag: "OperationRejected", refusal: { by: "gate", reason: "draft of CC-7" } })
  expect((yield* next(records)).map((r) => [r.phase, r.error?.message])).toEqual([["rejected", "draft of CC-7"]])
  expect(states(yield* host.snapshot)).toEqual({})
  approved.add("CC-7")
  yield* install
  expect(seen.map(({ annotations }) => annotations.get(Ticket))).toEqual([Option.some("T-1"), Option.some("T-1")])
  // Nothing of a draft gets into the trail unless somebody says so.
  const silent = yield* guarded(OperationGate.fromGate(approval))
  expect(yield* errorOf(silent.host.install(service("a", A, []), by("CC-8")))).toMatchObject({ refusal: { by: "gate", reason: "deferred" } })
}))
