// An independent review of requests.ts (BEH-CM-057–063): each test states a rule somebody tried to break. Evidences no requirement.
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { DatabaseSync } from "node:sqlite"
import { Cause, Effect, Exit, Fiber, Schema, SchemaGetter, Semaphore } from "effect"
import fc from "fast-check"
import { afterEach, describe, expect, it } from "vitest"
import { Gate, type Gate as GateOf } from "../src/gate.js"
import type { Actor } from "../src/gxp.js"
import { RequestAnswer, makeAuthority, makeOutbox, type AuthorityRecord, type DispatchCall, type DispatchFailure, type OutboxEntry, type OutboxStore, type RequestSpec } from "../src/requests.js"

const { DatabaseSync: Database } = process.getBuiltinModule("node:sqlite")
const run = <A, E>(e: Effect.Effect<A, E>) => Effect.runPromise(e)
const cleanups: Array<() => void> = []
afterEach(() => { for (const f of cleanups.splice(0)) f() })
const file = () => { const d = mkdtempSync(join(tmpdir(), "bridger-req-")); cleanups.push(() => rmSync(d, { recursive: true, force: true })); return join(d, "data.db") }
const open = (path: string) => { const db = new Database(path); cleanups.push(() => { try { db.close() } catch { /* closed by the test */ } }); return db }

const sqliteStore = <R extends { requestId: string; revision: number; actorId?: string }>(db: DatabaseSync) => {
  db.exec("create table if not exists request(seq integer primary key autoincrement, id text unique, rev int, actor text, body text)")
  const one = Semaphore.makeUnsafe(1), body = (r: unknown) => r === undefined ? undefined : JSON.parse((r as { body: string }).body) as R
  return {
    transaction: <A, E>(f: (tx: DatabaseSync) => Effect.Effect<A, E>) => one.withPermits(1)(Effect.uninterruptibleMask((restore) => Effect.gen(function* () {
      db.exec("begin immediate")
      const exit = yield* Effect.exit(restore(f(db)))
      db.exec(Exit.isSuccess(exit) ? "commit" : "rollback")
      return yield* exit
    }))),
    get: (tx: DatabaseSync, id: string) => Effect.sync(() => body(tx.prepare("select body from request where id=?").get(id))),
    save: (tx: DatabaseSync, r: R, expected: number) => Effect.sync(() => (expected === 0
      ? tx.prepare("insert into request(id,rev,actor,body) values(?,?,?,?) on conflict do nothing").run(r.requestId, r.revision, r.actorId ?? "", JSON.stringify(r))
      : tx.prepare("update request set rev=?, body=? where id=? and rev=?").run(r.revision, JSON.stringify(r), r.requestId, expected)).changes === 1),
    list: (tx: DatabaseSync, actor: string) => Effect.sync(() => tx.prepare("select body from request where actor=? order by seq").all(actor).map((x) => body(x)!))
  }
}

const Order = Schema.Struct({ item: Schema.String, boxes: Schema.Int, unit: Schema.Literals(["box", "pallet"]) })
const order: RequestSpec = { command: "order", version: 2, input: Order, upcast: { 1: (v: { item: string; qty: number }) => ({ item: v.item, boxes: v.qty, unit: "box" }) } }
const orderV1: RequestSpec = { command: "order", version: 1, input: Schema.Struct({ item: Schema.String, qty: Schema.Int }) }
const user = (id: string): Actor => ({ id, kind: "user" })
const ada = user("ada"), bob = user("bob")

/** The authority's side: 50 boxes needed per item; above 20 a person approves. Orders are numbered without gaps. */
const office = (path = file()) => {
  const db = open(path); db.exec("create table if not exists orders(number int unique, id text unique, item text, boxes int, author text)")
  const store = sqliteStore<AuthorityRecord>(db), approvals = new Set<string>(), specs = new Map<string, RequestSpec>([["order", order]])
  const knobs = { drafts: 0, handled: 0, after: (_: DispatchCall<DatabaseSync>): Effect.Effect<void, DispatchFailure> => Effect.void, limit: 20 }
  const gate: GateOf<DispatchCall<DatabaseSync>> = { decide: (c) => Effect.sync(() => {
    if (c.actor.id === "intruder") return { _tag: "Refuse", reason: "not-allowed" }
    if ((c.input as typeof Order.Type).boxes <= knobs.limit || (c.approval && approvals.has(c.approval.approvalId))) return { _tag: "Allow" }
    return { _tag: "Defer", draft: { draftId: `d${++knobs.drafts}`, requests: [c], expected: [] } }
  }) }
  const dispatch = (c: DispatchCall<DatabaseSync>): Effect.Effect<unknown, DispatchFailure> => Effect.gen(function* () {
    const d = yield* Gate.run(gate, c, { name: "office", timeout: 1000 })
    if (d._tag === "Refuse") return yield* Effect.fail({ _tag: "CommandRefused", reason: d.reason } as const)
    if (d._tag === "Defer") return yield* Effect.fail({ _tag: "CommandDeferred", draftId: d.draft.draftId } as const)
    knobs.handled++
    const { item, boxes } = c.input as typeof Order.Type
    const number = (c.tx.prepare("select coalesce(max(number),0)+1 n from orders").get() as { n: number }).n
    c.tx.prepare("insert into orders values(?,?,?,?,?)").run(number, c.requestId, item, boxes, c.actor.id)          // written first, on purpose: a refusal must undo it
    const total = (c.tx.prepare("select sum(boxes) s from orders where item=?").get(item) as { s: number }).s
    if (total > 50) return yield* Effect.fail({ _tag: "HandlerError", error: { _tag: "TooMany", left: 50 - total + boxes } as { _tag: string }, retryable: false } as const)
    yield* knobs.after(c)
    return { number }
  })
  const make = (over: Partial<Parameters<typeof makeAuthority<DatabaseSync>>[0]> = {}) => makeAuthority<DatabaseSync>({ store, spec: (c) => specs.get(c), dispatch, now: () => 1000, generation: () => Effect.succeed({ id: "g1", restoring: false }), ...over })
  const orders = () => db.prepare("select number, id, item, boxes, author from orders order by number").all() as Array<{ number: number; id: string; item: string; boxes: number; author: string }>
  const record = (id: string) => run(store.transaction((tx) => store.get(tx, id)))
  return { db, store, approvals, specs, knobs, dispatch, make, orders, record, ...make() }
}
const envelope = (requestId: string, boxes: number, more: object = {}) => ({ requestId, command: "order", version: 2, input: { item: "tile", boxes, unit: "box" }, after: [], madeAt: 1, generation: "g1", ...more })
/** The record keeps the envelope, without what belongs to one exchange. */
const kept = ({ generation: _, ...e }: any) => e
const box = (boxes: number, item = "tile") => ({ item, boxes, unit: "box" as const })
const desk = (send: (e: any) => Effect.Effect<unknown, unknown>, path = file(), prefix = "r") => {
  const db = open(path), store: OutboxStore<DatabaseSync> = sqliteStore<OutboxEntry>(db); let n = 0
  return { db, path, store, ...makeOutbox({ generation: () => Effect.succeed("g1"), store, send, newId: () => `${prefix}${++n}`, now: () => 7, timeout: 200 }) }
}
const states = (l: ReadonlyArray<OutboxEntry>) => l.map((e) => e.state)
const ok = (e: any): RequestAnswer => ({ _tag: "Accepted", output: e.requestId })
const jsonSpec = (over: Partial<RequestSpec> = {}): RequestSpec => ({ command: "j", version: 1, input: Schema.Json as any, ...over })
const jenv = (requestId: string, input: unknown, more: object = {}) => ({ requestId, command: "j", version: 1, input, after: [], madeAt: 1, generation: "g1", ...more })
const wire = (x: unknown) => JSON.parse(JSON.stringify(x))
/** authority for one spec and one dispatcher that also writes an order row */
const simple = (spec: RequestSpec, end: (c: DispatchCall<DatabaseSync>) => Effect.Effect<unknown, any>) => {
  const o = office(); let runs = 0
  const a = o.make({ spec: () => spec, dispatch: (c) => Effect.suspend(() => { runs++; c.tx.prepare("insert into orders values(?,?,?,?,?)").run(null, c.requestId + "#" + runs, "x", 1, c.actor.id); return end(c) }) })
  return { o, ...a, runs: () => runs }
}

describe("D: candidates at the sender", () => {
  it("D1 a send that ends interrupted on its own is no answer: flush goes on and notes it", async () => {
    const sent: string[] = [], d = desk((e) => Effect.suspend(() => { sent.push(e.requestId); return e.requestId === "r1" ? Effect.interrupt : Effect.succeed(ok(e)) }))
    for (let i = 0; i < 3; i++) await run(d.submit(order, box(1), { actorId: "ada" }))
    const x = await run(Effect.exit(d.flush("ada")))
    expect({ ok: Exit.isSuccess(x), sent, states: states(await run(d.entries("ada"))), p: (await run(d.entries("ada")))[0]!.lastProblem }).toEqual({ ok: true, sent: ["r1", "r2", "r3"], states: ["waiting", "accepted", "accepted"], p: "no-answer" })
  })
  it("D2 a send that throws is no answer: flush goes on and notes it", async () => {
    const d = desk((e) => { if (e.requestId === "r1") throw new Error("boom"); return Effect.succeed(ok(e)) })
    for (let i = 0; i < 3; i++) await run(d.submit(order, box(1), { actorId: "ada" }))
    const x = await run(Effect.exit(d.flush("ada")))
    expect({ ok: Exit.isSuccess(x), states: states(await run(d.entries("ada"))) }).toEqual({ ok: true, states: ["waiting", "accepted", "accepted"] })
  })
  it("D3 an optional field given as undefined is a valid input and submits", async () => {
    const s: RequestSpec = { command: "n", version: 1, input: Schema.Struct({ item: Schema.String, note: Schema.optional(Schema.String) }) }
    const d = desk(() => Effect.fail("off")), x = await run(Effect.exit(d.submit(s, { item: "a", note: undefined }, { actorId: "ada" })))
    expect(Exit.isSuccess(x), String((x as any).cause)).toBe(true)
  })
  it("D3b an input that cannot be JSON is a failure of submit, not a defect", async () => {
    const s: RequestSpec = { command: "n", version: 1, input: Schema.Struct({ n: Schema.Number }) }
    const d = desk(() => Effect.fail("off")), x = await run(Effect.exit(d.submit(s, { n: NaN }, { actorId: "ada" })))
    expect(Exit.isFailure(x) && Cause.hasFails(x.cause), String((x as any).cause)).toBe(true)
  })
  it("D4 an entry decided meanwhile through a second outbox is not sent again", async () => {
    const sent: string[] = [], d = desk((e) => Effect.gen(function* () { sent.push("A" + e.requestId); if (e.requestId === "r1") yield* Effect.promise(() => run(B.flush("ada"))); return ok(e) }))
    const B = makeOutbox({ generation: () => Effect.succeed("g1"), store: d.store, newId: () => "z", now: () => 1, timeout: 500, send: (e) => Effect.sync(() => { sent.push("B" + e.requestId); return ok(e) }) })
    for (let i = 0; i < 2; i++) await run(d.submit(order, box(1), { actorId: "ada" }))
    await run(d.flush("ada")); expect(sent).toEqual(["Ar1", "Br1", "Br2"])
  })
  it("D5 101 earlier requests can be named, or the limit is a typed failure", async () => {
    const d = desk(() => Effect.fail("off")), ids: string[] = []; for (let i = 0; i < 101; i++) ids.push(await run(d.submit(order, box(1), { actorId: "ada" })))
    const x = await run(Effect.exit(d.submit(order, box(1), { actorId: "ada", after: ids }))); expect(Exit.isSuccess(x) || Cause.hasFails(x.cause), String((x as any).cause)).toBe(true)
  })
})

describe("D: candidates at the authority", () => {
  it("D10 a dependency already refused refuses, whatever the order of `after`", async () => {
    const o = office(); await run(o.receive(envelope("held", 30), ada)); await run(o.receive(envelope("no", 30), ada)); await run(o.refuse("no", "x", bob))
    expect(await run(o.receive(envelope("p", 1, { after: ["no", "held"] }), ada))).toMatchObject({ _tag: "Refused", reason: "after-refused" })
    expect(await run(o.receive(envelope("q", 1, { after: ["held", "no"] }), ada))).toMatchObject({ _tag: "Refused", reason: "after-refused" })
  })
  it("D11 a typed error of the handler refuses, also when it carries a bigint", async () => {
    const s = simple(jsonSpec(), () => Effect.fail({ _tag: "HandlerError", error: { _tag: "OverBudget", cents: 12n }, retryable: false }))
    expect(await run(s.receive(jenv("a", 1), ada))).toMatchObject({ _tag: "Refused", reason: "OverBudget" })
  })
  it("D12 a success whose output is not JSON: Accepted, and the first answer equals the recorded one", async () => {
    for (const out of [undefined, { a: undefined, b: 1 }, { at: new Date(0) }, { n: NaN }, new Map([[1, 2]]), 5n, { n: 5n }]) {
      const s = simple(jsonSpec(), () => Effect.succeed(out)), first = await run(s.receive(jenv("a", 1), ada)), second = await run(s.receive(jenv("a", 1), ada))
      const legal = Exit.isSuccess(await run(Effect.exit(Schema.decodeUnknownEffect(RequestAnswer)(first))))
      expect.soft({ first, legal }, String(out)).toEqual({ first: second, legal: true })
    }
  })
  it("D13 a dispatcher that ends interrupted on its own is Later", async () => {
    const s = simple(jsonSpec(), () => Effect.interrupt), x = await run(Effect.exit(s.receive(jenv("a", 1), ada)))
    expect(x).toEqual(Exit.succeed({ _tag: "Later", reason: "failed" }))
  })
  it("D14 only a person refuses: a service is not one", async () => {
    const o = office(); await run(o.receive(envelope("a", 30), ada)); const x = await run(Effect.exit(o.refuse("a", "nightly cleanup", { id: "cron", kind: "service" })))
    expect(Exit.isFailure(x), JSON.stringify((await o.record("a"))!)).toBe(true)
  })
  it("D15 a handler that changes its input does not change the record; the duplicate is answered", async () => {
    const s = simple(jsonSpec(), (c) => Effect.sync(() => { (c.input as any).lines.sort(); (c.input as any).total = 3; return 1 })), e = jenv("a", { lines: ["b", "a"] })
    const sent = wire(e), first = await run(s.receive(wire(e), ada)); expect(first).toEqual({ _tag: "Accepted", output: 1 })
    expect.soft((await s.o.record("a"))!.envelope).toEqual(kept(sent)); expect(await run(s.receive(wire(e), ada))).toEqual(first)
  })
  it("D16 a converter that changes its input does not change the record", async () => {
    const s = simple(jsonSpec({ version: 2, upcast: { 1: (v: any) => { v.unit = "box"; return v } } }), () => Effect.succeed(1)), e = jenv("a", { q: 1 })
    const first = await run(s.receive(wire(e), ada)); expect.soft((await s.o.record("a"))!.envelope).toEqual(kept(e)); expect(await run(s.receive(wire(e), ada))).toEqual(first)
  })
  it("D17 a defect of the authority's own decoder is not a refusal", async () => {
    const bad = Schema.String.pipe(Schema.decodeTo(Schema.String, { decode: SchemaGetter.transform(() => { throw new Error("lookup table missing") }), encode: SchemaGetter.transform((s: string) => s) } as any))
    const s = simple(jsonSpec({ input: bad as any }), () => Effect.succeed(1)); expect(await run(s.receive(jenv("a", "x"), ada))).toMatchObject({ _tag: "Later" })
  })
  it("D18 interrupting while the input is decoded records no refusal", async () => {
    let started = false
    const slow = Schema.String.pipe(Schema.decodeTo(Schema.String, { decode: SchemaGetter.transformEffect(() => Effect.suspend(() => { started = true; return Effect.never })), encode: SchemaGetter.transform((s: string) => s) } as any))
    const s = simple(jsonSpec({ input: slow as any }), () => Effect.succeed(1))
    await run(Effect.gen(function* () { const f = yield* Effect.forkChild(s.receive(jenv("a", "x"), ada)); while (!started) yield* Effect.sleep(1); yield* Fiber.interrupt(f) }))
    expect(await s.o.record("a")).toBeUndefined()
  })
  it("D19 an approval that decided nothing is not on the record", async () => {
    const o = office(); await run(o.receive(envelope("a", 30), ada)); await run(o.reconsider("a", { draftId: "d1", approvalId: "unknown-to-gate" }))
    const r = await o.record("a"); expect(r).toMatchObject({ answer: { _tag: "Held", draftId: "d2" } }); expect(r).not.toHaveProperty("approvalId")
  })
  it("D20 JSON edges: a duplicate after storage is the same request, a different one is not", async () => {
    const texts = ['-0', '"\\ud800"', '"\\u0000é\\u2028"', '{"b":1,"a":2}', '{"__proto__":{"x":1},"constructor":2}', '1e308', '1e999', '0.1', '9007199254740993', '{"2":1,"1":2}', '[]', '{}', 'null', '['.repeat(500) + ']'.repeat(500)]
    for (const t of texts) {
      const s = simple(jsonSpec(), () => Effect.succeed(1)), first = await run(s.receive(jenv("a", JSON.parse(t)), ada))
      const again = await run(s.receive(jenv("a", JSON.parse(t)), ada))
      if (first._tag === "Later") continue
      expect.soft(again, t.slice(0, 40)).toEqual(first); expect.soft(s.o.orders().length).toBe(first._tag === "Accepted" ? 1 : 0)
      expect.soft(await run(s.receive(jenv("a", { __other: 1 }), ada)), t.slice(0, 40)).toMatchObject({ _tag: "Later" })
    }
    const s = simple(jsonSpec(), () => Effect.succeed(1)); await run(s.receive(jenv("a", JSON.parse('{"__proto__":{"x":1}}')), ada))
    expect(await run(s.receive(jenv("a", {}), ada))).toEqual({ _tag: "Later", reason: "id-in-use" })
  })
  it("D21 hostile envelopes always get an answer and leave nothing", async () => {
    const o = office(), deep: any = {}; let p = deep; for (let i = 0; i < 1e5; i++) p = p.a = {}
    const cyc: any = {}; cyc.a = cyc
    for (const over of [{ requestId: "" }, { requestId: "x".repeat(1e6) }, { after: Array(5000).fill("a") }, { after: ["a"] }, { version: -1 }, { version: 0 }, { version: 1.5 }, { version: 1e300 }, { version: NaN }, { version: -1e15 }, { command: "constructor" }, { command: "__proto__" }, { input: deep }, { input: cyc }, { input: undefined }, { input: 1n }, { madeAt: "x" }, { requestId: { toString: () => { throw 1 } } }]) {
      const a = await run(o.receive(envelope("a", 1, over), ada)); expect.soft(["Later", "Refused"]).toContain(a._tag)
    }
    for (const x of [null, undefined, 1, "s", [], new Proxy({}, { get() { throw 1 }, has() { throw 2 }, ownKeys() { throw 3 } })]) expect((await run(o.receive(x, ada)))._tag).toBe("Later")
    expect(o.orders()).toEqual([])
  })
  it("D22 a missing converter waits", async () => {
    const s = simple(jsonSpec({ version: 4, upcast: { 1: (v: any) => v, 3: (v: any) => v } }), () => Effect.succeed(1)); expect(await run(s.receive(jenv("a", 1), ada))).toEqual({ _tag: "Later", reason: "converter-failed" }); expect(s.runs()).toBe(0)
  })
  it("D23 odd failures of the dispatcher", async () => {
    for (const f of [null, undefined, 5, "x", new Error("e"), {}, { _tag: "CommandDeferred" }, { _tag: "CommandRefused" }, { _tag: 7 }, { _tag: "HandlerError", error: "text", retryable: false }, { _tag: "HandlerError" }, { _tag: "HandlerError", error: new Error("e"), retryable: false }]) {
      const s = simple(jsonSpec(), () => Effect.fail(f)), a = await run(s.receive(jenv("a", 1), ada)), legal = Exit.isSuccess(await run(Effect.exit(Schema.decodeUnknownEffect(RequestAnswer)(wire(a)))))
      console.log("D23", f, a, legal, "recorded", JSON.stringify((await s.o.record("a"))?.answer)); expect(s.o.orders()).toEqual([])
    }
  })
})

describe("D: second round", () => {
  it("D24 an input too deep to be compared later is never accepted, nor queued", async () => {
    const s = simple(jsonSpec(), () => Effect.succeed(1)), e = () => jenv("a", JSON.parse('['.repeat(2000) + ']'.repeat(2000)))
    expect(await run(s.receive(e(), ada))).toEqual({ _tag: "Later", reason: "malformed" }); expect(s.runs()).toBe(0)
    expect(Exit.isFailure(await run(Effect.exit(desk(() => Effect.void).submit(jsonSpec(), e().input, { actorId: "ada" }))))).toBe(true)
  })
  it("D25 a held request whose converter changes its input is not converted twice", async () => {
    let approved = false; const got: any[] = []
    const s = simple(jsonSpec({ version: 2, upcast: { 1: (v: any) => { v.qty *= 12; return v } } }), (c) => Effect.suspend(() => { got.push(wire(c.input)); return c.approval ? Effect.succeed(1) : Effect.fail({ _tag: "CommandDeferred", draftId: "d" }) }))
    await run(s.receive(jenv("a", { qty: 5 }), ada)); await run(s.reconsider("a", { draftId: "d", approvalId: "k" })); expect(got).toEqual([{ qty: 60 }, { qty: 60 }])
  })
  it("D26 realistic D15: the sender is alone with the authority, the handler sorts lines, the order exists and the author never learns", async () => {
    const s = simple(jsonSpec({ input: Schema.Struct({ lines: Schema.Json }) as any }), (c) => Effect.sync(() => { (c.input as any).lines.sort(); return 1 })); let lose = true
    const d = desk((e) => s.receive(e, ada).pipe(Effect.flatMap((a) => lose ? Effect.fail("answer lost") : Effect.succeed(a))))
    await run(d.submit(jsonSpec(), { lines: ["b", "a"] }, { actorId: "ada" })); await run(d.flush("ada")); lose = false; for (let i = 0; i < 5; i++) await run(d.flush("ada"))
    expect(s.o.orders()).toHaveLength(1); expect(await run(d.entries("ada"))).toMatchObject([{ state: "accepted" }])
  })
  it("D27 three outputs with an undefined field, authority called directly: they end the round for the entries behind", async () => {
    const s = simple(jsonSpec(), () => Effect.succeed({ number: 1, note: undefined })), d = desk((e) => s.receive(e, ada)); for (let i = 0; i < 6; i++) await run(d.submit(jsonSpec(), i, { actorId: "ada" }))
    await run(d.flush("ada")); expect((await run(d.entries("ada"))).map((e) => [e.state, e.lastProblem])).toEqual(Array(6).fill(["accepted", undefined]))
  })
  it("D28 a success whose output cannot be recorded is undone, and says why", async () => {
    const s = simple(jsonSpec(), () => Effect.succeed({ cents: 5n })), d = desk((e) => s.receive(e, ada)); await run(d.submit(jsonSpec(), 1, { actorId: "ada" })); for (let i = 0; i < 20; i++) await run(d.flush("ada"))
    expect(await run(d.entries("ada"))).toMatchObject([{ state: "waiting", lastProblem: "output-invalid" }])
  })
  it("D29 a clock that gives no number does not leave a request malformed for ever", async () => {
    const o = office(), d0 = desk(() => Effect.fail("x")), d = makeOutbox({ generation: () => Effect.succeed("g1"), store: d0.store, newId: () => "r1", now: () => NaN, timeout: 200, send: (e) => o.receive(wire(e), ada) })
    const x = await run(Effect.exit(d.submit(order, box(1), { actorId: "ada" }))); await run(d.flush("ada")); expect(Exit.isFailure(x) || (await run(d.entries("ada")))[0]!.state === "accepted", JSON.stringify(await run(d.entries("ada")))).toBe(true)
  })
  it("D30 the exchange's own fiber is interrupted (a connection that closes): the round goes on", async () => {
    const d = desk((e) => Effect.gen(function* () { if (e.requestId !== "r1") return ok(e); const f = yield* Effect.forkDetach(Effect.never); yield* Fiber.interrupt(f); return yield* Fiber.join(f) }))
    for (let i = 0; i < 2; i++) await run(d.submit(order, box(1), { actorId: "ada" })); await run(Effect.exit(d.flush("ada")))
    expect(await run(d.entries("ada"))).toMatchObject([{ state: "waiting", lastProblem: "no-answer" }, { state: "accepted" }])
  })
  it("D31 cancelling a real flush stops it", async () => {
    const d = desk(() => Effect.never); await run(d.submit(order, box(1), { actorId: "ada" }))
    await run(Effect.gen(function* () { const f = yield* Effect.forkChild(d.flush("ada")); yield* Effect.sleep(5); yield* Fiber.interrupt(f) })); expect(await run(d.entries("ada"))).toMatchObject([{ state: "waiting", attempts: 0 }]); await run(d.flush("ada"))
  })
  it("D32 50,000 entries, most of them decided", async () => {
    // In memory: this measures scale, not durability, and 5,000 sends committed to a busy disk time out.
    const d = desk((e) => Effect.succeed(ok(e)), ":memory:"), N = 50_000, ins = d.db.prepare("insert into request(id,rev,actor,body) values(?,?,?,?)"); d.db.exec("begin")
    for (let i = 0; i < N; i++) { const id = "e" + i, w = i >= N - 5000; ins.run(id, 1, "ada", JSON.stringify({ requestId: id, revision: 1, actorId: "ada", envelope: envelope(id, 1), state: w ? "waiting" : "refused", attempts: 0, ...(w ? {} : { generation: "g1" }) })) } d.db.exec("commit")
    let t = performance.now(); await run(d.flush("ada")); const a = performance.now() - t; t = performance.now(); await run(d.flush("ada")); console.log("D32 5000 sends ms", a | 0, "idle flush ms", (performance.now() - t) | 0)
    expect((await run(d.entries("ada"))).filter((e) => e.state === "waiting")).toHaveLength(0)
  }, 40_000)
})

// ---- model: any order, concurrent, a fault before or after any store call, an interruption at any step
type Row = { v: AuthorityRecord }
type MTx = { recs: Map<string, AuthorityRecord>; effects: string[]; live: boolean }
const world = (rnd: () => number, faults: number, serial: boolean) => {
  const recs = new Map<string, AuthorityRecord>(), effects: string[] = [], history = new Map<string, RequestAnswer[]>(), one = Semaphore.makeUnsafe(1); let bad: string[] = [], on = true
  const jitter = Effect.suspend(() => rnd() < 0.5 ? Effect.yieldNow : Effect.void), fault = Effect.suspend(() => on && rnd() < faults ? Effect.die(new Error("40001")) : Effect.void)
  const body = <A, E>(f: (tx: MTx) => Effect.Effect<A, E>) => Effect.uninterruptibleMask((restore) => Effect.gen(function* () {
    yield* fault; const tx: MTx = { recs: new Map(), effects: [], live: true }, x = yield* Effect.exit(restore(f(tx).pipe(Effect.tap(() => jitter)))); tx.live = false
    if (Exit.isFailure(x)) return yield* x
    yield* fault
    for (const [id, r] of tx.recs) if ((recs.get(id)?.revision ?? 0) !== r.revision - 1) return yield* Effect.die(new Error("40001 serialization"))      // first committer wins
    for (const [id, r] of tx.recs) { const old = recs.get(id); if (old && old.answer._tag !== "Held") bad.push("final record changed " + id); recs.set(id, wire(r)); history.set(id, [...history.get(id) ?? [], wire(r.answer)]) }
    effects.push(...tx.effects); yield* fault                                                                                                          // committed, but reported as failed
    return yield* x
  }))
  const store = { transaction: <A, E>(f: (tx: MTx) => Effect.Effect<A, E>) => serial ? one.withPermits(1)(body(f)) : body(f),
    get: (tx: MTx, id: string) => Effect.gen(function* () { yield* jitter; yield* fault; if (!tx.live) bad.push("used after end"); const r = tx.recs.get(id) ?? recs.get(id); return r && wire(r) as AuthorityRecord }),
    save: (tx: MTx, r: AuthorityRecord, exp: number) => Effect.gen(function* () { yield* jitter; yield* fault; if ((recs.get(r.requestId)?.revision ?? 0) !== exp) return false; tx.recs.set(r.requestId, wire(r)); return true }) }
  let drafts = 0
  const dispatch = (c: DispatchCall<MTx>): Effect.Effect<unknown, DispatchFailure> => Effect.gen(function* () {
    yield* jitter; c.tx.effects.push(c.requestId); yield* jitter; const k = rnd()
    if (!c.approval && k < 0.3) return yield* Effect.fail({ _tag: "CommandDeferred", draftId: `d${++drafts}` } as const)
    if (k < 0.45) return yield* Effect.fail({ _tag: "CommandVetoed", reason: "v" + k } as const)
    if (k < 0.55) return yield* Effect.fail({ _tag: "CommandTimeout" } as const)
    if (k < 0.6) return yield* Effect.die("bug")
    return { n: k }
  })
  const authority = makeAuthority<MTx>({ generation: () => Effect.succeed({ id: "g1", restoring: false }), store, dispatch, now: () => 1, spec: () => jsonSpec() })
  const told = (id: string, a: RequestAnswer) => { if (a._tag !== "Later" && !(history.get(id) ?? []).some((h) => JSON.stringify(h) === JSON.stringify(a))) bad.push(`told unrecorded ${id} ${JSON.stringify(a)}`) }
  const check = () => { for (const id of new Set(effects)) if (effects.filter((x) => x === id).length > 1) bad.push("double " + id); for (const [id, r] of recs) if ((r.answer._tag === "Accepted") !== effects.includes(id)) bad.push("effect/record " + id); return bad }
  return { recs, history, ...authority, told, check, calm: () => { on = false } }
}
describe("M: model", () => {
  for (const serial of [true, false]) it(`authority and outbox, faults, races and interruptions (${serial ? "serial" : "optimistic"} store)`, async () => {
    await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 2 ** 31 - 1 }), fc.array(fc.array(fc.record({ op: fc.constantFrom("receive", "receive", "reconsider", "fresh", "refuse", "flush"), id: fc.integer({ min: 0, max: 3 }), cut: fc.option(fc.integer({ min: 0, max: 25 })) }), { minLength: 1, maxLength: 5 }), { minLength: 1, maxLength: 8 }), async (seed, rounds) => {
      let s = seed; const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647, w = world(rnd, 0.05, serial), ids = ["r1", "r2", "r3", "r4"]
      const box: Map<string, OutboxEntry> = new Map(), bad: string[] = []
      const ob: OutboxStore<null> = { transaction: (f) => f(null), get: (_, id) => Effect.sync(() => box.get(id)), list: () => Effect.sync(() => [...box.values()]), save: (_, r, e) => Effect.sync(() => { const old = box.get(r.requestId); if ((old?.revision ?? 0) !== e) return false; if (old && (old.state === "accepted" || old.state === "refused")) bad.push("outbox final changed"); box.set(r.requestId, wire(r)); return true }) }
      let n = 0, loss = 0.3; const out = [0, 1].map(() => makeOutbox({ generation: () => Effect.succeed("g1"), store: ob, newId: () => `r${++n}`, now: () => 1, timeout: 1000, send: (e) => Effect.gen(function* () { if (rnd() < loss) return yield* Effect.fail("lost"); const a = yield* w.receive(wire(e), ada); w.told(e.requestId, a); if (rnd() < loss) return yield* Effect.fail("lost"); return wire(a) }) }))
      for (let i = 0; i < 4; i++) await run(out[0]!.submit(jsonSpec(), i, { actorId: "ada", after: i === 3 ? ["r2"] : [] }))
      for (const round of rounds) await run(Effect.forEach(round, (c) => Effect.gen(function* () {
        const id = ids[c.id]!, rec = w.recs.get(id), draft = rec?.answer._tag === "Held" ? rec.answer.draftId : "none"
        const op: Effect.Effect<any> = c.op === "flush" ? out[c.id % 2]!.flush("ada") : (c.op === "receive" ? w.receive(wire(box.get(id)!.envelope), ada) : c.op === "reconsider" ? w.reconsider(id, { draftId: draft, approvalId: "k" }) : c.op === "fresh" ? w.reconsider(id) : w.refuse(id, "no", bob)).pipe(Effect.tap((a) => Effect.sync(() => w.told(id, a))))
        const f = yield* Effect.forkChild(op); if (c.cut !== null) { for (let i = 0; i < c.cut; i++) yield* Effect.yieldNow; yield* Fiber.interrupt(f) } const x = yield* Fiber.await(f)
        if (c.cut === null && Exit.isFailure(x)) bad.push(`${c.op} did not answer`)
      }), { concurrency: "unbounded" }))
      w.calm(); loss = 0
      for (let i = 0; i < 60; i++) { await run(out[0]!.flush("ada")); for (const id of ids) if (w.recs.get(id)?.answer._tag === "Held") await run(w.refuse(id, "end", bob)) }
      for (const e of box.values()) if (e.state !== "accepted" && e.state !== "refused" || JSON.stringify(e.answer) !== JSON.stringify(w.recs.get(e.requestId)?.answer)) bad.push(`stuck or different ${JSON.stringify(e)}`)
      expect([...w.check(), ...bad]).toEqual([])
    }), { numRuns: 400 })
  }, 50_000)
})
describe("D: third round", () => {
  it("D33 as D15 with a plain Struct and Array contract, current version", async () => {
    const s = simple(jsonSpec({ input: Schema.Struct({ lines: Schema.Array(Schema.String), qty: Schema.Int }) as any }), (c) => Effect.sync(() => { (c.input as any).lines.sort(); (c.input as any).qty++; return 1 })), e = jenv("a", { lines: ["b", "a"], qty: 1 })
    const first = await run(s.receive(wire(e), ada)); expect.soft((await s.o.record("a"))!.envelope).toEqual(kept(e)); expect(await run(s.receive(wire(e), ada))).toEqual(first)
  })
  it("D34 a hold recorded after a change of the input is dispatched with what was sent", async () => {
    const got: any[] = [], s = simple(jsonSpec({ input: Schema.Struct({ qty: Schema.Int }) as any }), (c) => Effect.suspend((): Effect.Effect<unknown, any> => { got.push(wire(c.input)); (c.input as any).qty *= 12; return c.approval ? Effect.succeed(1) : Effect.fail({ _tag: "CommandDeferred", draftId: "d" }) }))
    await run(s.receive(jenv("a", { qty: 5 }), ada)); await run(s.reconsider("a", { draftId: "d", approvalId: "k" })); expect(got).toEqual([{ qty: 5 }, { qty: 5 }])
  })
})
