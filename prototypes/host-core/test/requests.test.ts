// Requests that wait for the authority (BEH-CM-057–063, INV-CM-009), over real SQLite files on both sides and a network that loses, repeats and reorders.
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { DatabaseSync } from "node:sqlite"
import { Effect, Exit, Fiber, Schema, Semaphore } from "effect"
import { afterEach, describe, expect, it } from "vitest"
import { Gate, type Gate as GateOf } from "../src/gate.js"
import type { Actor } from "../src/gxp.js"
import { makeAuthority, makeOutbox, type AuthorityRecord, type DispatchCall, type DispatchFailure, type OutboxEntry, type OutboxStore, type RequestAnswer, type RequestSpec } from "../src/requests.js"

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
const box = (boxes: number, item = "tile") => ({ item, boxes, unit: "box" as const })
const desk = (send: (e: any) => Effect.Effect<unknown, unknown>, path = file(), prefix = "r") => {
  const db = open(path), store: OutboxStore<DatabaseSync> = sqliteStore<OutboxEntry>(db); let n = 0
  return { db, path, store, ...makeOutbox({ generation: () => Effect.succeed("g1"), store, send, newId: () => `${prefix}${++n}`, now: () => 7, timeout: 200 }) }
}
const states = (l: ReadonlyArray<OutboxEntry>) => l.map((e) => e.state)

describe("the authority decides a request once (BEH-CM-059, 060)", () => {
  it("a repeated request is answered from the record, and the handler ran once", async () => {
    const o = office(), first = await run(o.receive(envelope("a", 10), ada))
    expect(first).toEqual({ _tag: "Accepted", output: { number: 1 } })
    expect(await run(o.receive(envelope("a", 10), ada))).toEqual(first); expect(o.knobs.handled).toBe(1); expect(o.orders()).toHaveLength(1)
  })
  it("a refusal undoes what the handler wrote, is recorded, and stays the answer when the rule would now accept", async () => {
    const o = office(); o.knobs.limit = 100; await run(o.receive(envelope("a", 45), ada))
    const no = await run(o.receive(envelope("b", 10), ada))
    expect(no).toEqual({ _tag: "Refused", reason: "TooMany", detail: { _tag: "TooMany", left: 5 } }); expect(o.orders().map((x) => x.id)).toEqual(["a"])
    o.db.exec("delete from orders"); expect(await run(o.receive(envelope("b", 10), ada))).toEqual(no)
    expect((await run(o.receive(envelope("c", 10), ada)))).toEqual({ _tag: "Accepted", output: { number: 1 } })       // no number was spent on the refusal
  })
  it("the identifier of another author, or of another content, answers nothing about the first", async () => {
    const o = office(); await run(o.receive(envelope("a", 10), ada))
    expect(await run(o.receive(envelope("a", 10), bob))).toEqual({ _tag: "Later", reason: "id-in-use" })
    for (const other of [envelope("a", 11), envelope("a", 10, { after: ["z"] }), envelope("a", 10, { input: { item: "tile", boxes: 10, unit: "box", description: "x" } })]) expect(await run(o.receive(other, ada))).toEqual({ _tag: "Later", reason: "id-in-use" })
    expect(o.orders()).toHaveLength(1)
  })
  it("a failure that is not a decision records nothing, and the same request passes later", async () => {
    const o = office()
    const problems: Array<[Effect.Effect<void, DispatchFailure>, string]> = [
      [Effect.die(new Error("disk")), "failed"], [Effect.fail({ _tag: "CommandTimeout" }), "CommandTimeout"], [Effect.fail({ _tag: "CommandRefused", reason: "gate-timeout" }), "gate-timeout"],
      [Effect.fail({ _tag: "HandlerError", error: { _tag: "Locked" }, retryable: true }), "Locked"], [Effect.fail({ _tag: "Unheard" } as never), "Unheard"]]
    for (const [f, reason] of problems) {
      o.knobs.after = () => f
      expect(await run(o.receive(envelope("a", 10), ada))).toEqual({ _tag: "Later", reason }); expect(o.orders()).toEqual([]); expect(await o.record("a")).toBeUndefined()
    }
    o.knobs.after = () => Effect.void; expect(await run(o.receive(envelope("a", 10), ada))).toMatchObject({ _tag: "Accepted" })
    expect(await run(o.receive({ requestId: "x", hello: 1 }, ada))).toEqual({ _tag: "Later", reason: "malformed" })
  })
  it("a record that cannot be written takes the order back with it", async () => {
    const o = office(), broken = o.make({ store: { ...o.store, save: () => Effect.die(new Error("full")) } })
    expect(await run(broken.receive(envelope("a", 10), ada))).toEqual({ _tag: "Later", reason: "failed" }); expect(o.orders()).toEqual([])
    const no = o.make({ store: { ...o.store, save: () => Effect.die(new Error("full")) }, dispatch: () => Effect.fail({ _tag: "CommandVetoed", reason: "closed" }) })
    expect(await run(no.receive(envelope("a", 10), ada))).toEqual({ _tag: "Later", reason: "failed" })                  // a refusal is told only once it is recorded
  })
  it("two copies decided at the same moment end with one order: the second to write is undone and reads the first", async () => {
    const o = office(); let blind = 1
    await run(o.receive(envelope("a", 10), ada))
    // The unique order id would hide the race: the second copy writes under another key and must be undone all the same.
    const twice = o.make({ store: { ...o.store, get: (tx, id) => blind-- > 0 ? Effect.succeed(undefined) : o.store.get(tx, id) }, dispatch: (c) => o.dispatch({ ...c, requestId: "copy" }) })
    expect(await run(twice.receive(envelope("a", 10), ada))).toEqual({ _tag: "Accepted", output: { number: 1 } }); expect(o.orders().map((x) => x.id)).toEqual(["a"])
  })
  it("interruption leaves neither an order nor a record", async () => {
    const o = office(); o.knobs.after = () => Effect.never
    await run(Effect.gen(function* () { const f = yield* Effect.forkChild(o.receive(envelope("a", 10), ada)); while (o.knobs.handled === 0) yield* Effect.sleep(1); yield* Fiber.interrupt(f) }))
    expect(o.orders()).toEqual([]); expect(await o.record("a")).toBeUndefined()
  })
})

describe("a request held for a person (BEH-CM-061)", () => {
  it("waits, survives a restart, then runs whole with the approval; a second decision reads the first", async () => {
    const path = file(), before = office(path); expect(await run(before.receive(envelope("a", 30), ada))).toEqual({ _tag: "Held", draftId: "d1" })
    expect(await run(before.receive(envelope("a", 30), ada))).toEqual({ _tag: "Held", draftId: "d1" }); expect(before.knobs.drafts).toBe(1); before.db.close()
    const o = office(path); o.approvals.add("ok-1")
    expect(await run(o.reconsider("a", { draftId: "d1", approvalId: "ok-1" }))).toEqual({ _tag: "Accepted", output: { number: 1 } })
    expect(o.orders()[0]!.author).toBe("ada"); expect(await o.record("a")).toMatchObject({ approvalId: "ok-1", revision: 2 })
    expect(await run(o.refuse("a", "too late", bob))).toEqual({ _tag: "Accepted", output: { number: 1 } }); expect(await run(o.reconsider("a", { draftId: "d1", approvalId: "ok-1" }))).toEqual({ _tag: "Accepted", output: { number: 1 } })
    expect(o.orders()).toHaveLength(1); expect(await run(o.receive(envelope("a", 30), ada))).toEqual({ _tag: "Accepted", output: { number: 1 } })
  })
  it("an approval does not overrule the business rule: the state may have changed since", async () => {
    const o = office(); await run(o.receive(envelope("a", 30), ada)); await run(o.receive(envelope("b", 30), bob)); o.approvals.add("k")
    expect(await run(o.reconsider("a", { draftId: "d1", approvalId: "k" }))).toMatchObject({ _tag: "Accepted" })
    expect(await run(o.reconsider("b", { draftId: "d2", approvalId: "k" }))).toMatchObject({ _tag: "Refused", reason: "TooMany" }); expect(o.orders()).toHaveLength(1)
  })
  it("a refusal names its person and its reason; an approval of another draft decides nothing; a fresh draft replaces the old one", async () => {
    const o = office(); await run(o.receive(envelope("a", 30), ada)); o.approvals.add("k")
    expect(await run(o.reconsider("a", { draftId: "d9", approvalId: "k" }))).toEqual({ _tag: "Later", reason: "another-draft" })
    expect(await run(o.reconsider("a"))).toEqual({ _tag: "Held", draftId: "d2" }); expect(await run(o.reconsider("a", { draftId: "d1", approvalId: "k" }))).toEqual({ _tag: "Later", reason: "another-draft" })
    for (const [why, by] of [[" ", bob], ["no", user(" ")], ["no", { id: "bridger:system", kind: "system" } as Actor]] as const) expect(Exit.isFailure(await run(Effect.exit(o.refuse("a", why, by))))).toBe(true)
    expect(await run(o.refuse("a", "wrong site", bob))).toEqual({ _tag: "Refused", reason: "wrong site" }); expect(await o.record("a")).toMatchObject({ refusedBy: "bob" })
    expect(await run(o.reconsider("nope"))).toEqual({ _tag: "Later", reason: "unknown-request" })
  })
  it("two people deciding at the same moment: the later write loses and reads the earlier decision", async () => {
    const o = office(); await run(o.receive(envelope("a", 30), ada)); const old = (await o.record("a"))!
    await run(o.refuse("a", "no", bob)); let stale = 1; o.approvals.add("k")
    const late = o.make({ store: { ...o.store, get: (tx, id) => stale-- > 0 ? Effect.succeed(old) : o.store.get(tx, id) } })
    expect(await run(late.reconsider("a", { draftId: "d1", approvalId: "k" }))).toEqual({ _tag: "Refused", reason: "no" }); expect(o.orders()).toEqual([])
  })
})

describe("versions and order (BEH-CM-062, 063)", () => {
  it("an old version is converted and its record keeps what was sent; too old is refused; newer waits; a broken converter waits until fixed", async () => {
    const o = office(), v1 = (id: string) => ({ requestId: id, command: "order", version: 1, input: { item: "tile", qty: 5 }, after: [], madeAt: 1, generation: "g1" })
    o.specs.set("order", { ...order, upcast: { 1: () => { throw new Error("bug") } } }); expect(await run(o.receive(v1("a"), ada))).toEqual({ _tag: "Later", reason: "converter-failed" })
    o.specs.set("order", { ...order, upcast: { 1: () => ({ wrong: 1 }) } }); expect(await run(o.receive(v1("a"), ada))).toEqual({ _tag: "Later", reason: "converter-failed" })
    o.specs.set("order", order); expect(await run(o.receive(v1("a"), ada))).toMatchObject({ _tag: "Accepted" }); expect(o.orders()[0]!.boxes).toBe(5); expect((await o.record("a"))!.envelope).toMatchObject({ version: 1, input: { qty: 5 } })
    o.specs.set("order", { ...order, minVersion: 2 }); expect(await run(o.receive(v1("b"), ada))).toEqual({ _tag: "Refused", reason: "version-too-old", detail: { version: 1, oldest: 2 } })
    expect(await run(o.receive(v1("a"), ada))).toMatchObject({ _tag: "Accepted" })                                            // the record answers before the version is looked at
    expect(await run(o.receive(envelope("c", 1, { version: 3 }), ada))).toEqual({ _tag: "Later", reason: "newer-version" })
    expect(await run(o.receive(envelope("d", 1, { input: { item: 4 } }), ada))).toEqual({ _tag: "Refused", reason: "input-invalid" })
    o.specs.delete("order"); expect(await run(o.receive(envelope("e", 1), ada))).toEqual({ _tag: "Later", reason: "unknown-command" })
  })
  it("a request that depends on another waits for it, and falls with it", async () => {
    const o = office(), b = envelope("b", 1, { after: ["a"] })
    expect(await run(o.receive(b, ada))).toEqual({ _tag: "Later", reason: "after-waiting" }); await run(o.receive(envelope("a", 30), ada))
    expect(await run(o.receive(b, ada))).toEqual({ _tag: "Later", reason: "after-waiting" })                                   // held is not accepted
    expect(await run(o.receive(envelope("c", 1, { after: ["a"] }), bob))).toEqual({ _tag: "Later", reason: "after-waiting" }); await run(o.refuse("a", "no", bob))
    expect(await run(o.receive(envelope("c", 1, { after: ["a"] }), bob))).toEqual({ _tag: "Later", reason: "after-waiting" })  // and tells a stranger nothing
    expect(await run(o.receive(b, ada))).toEqual({ _tag: "Refused", reason: "after-refused", detail: { requestId: "a" } })
    await run(o.receive(envelope("d", 1), ada)); expect(await run(o.receive(envelope("e", 1, { after: ["d"] }), ada))).toMatchObject({ _tag: "Accepted" })
  })
})

describe("the sender's queue (BEH-CM-058)", () => {
  it("is on disk when submit returns, joins the caller's transaction, and refuses an input the contract refuses", async () => {
    const d = desk(() => Effect.fail("offline")), id = await run(d.submit(order, box(3), { actorId: "ada" }))
    const other = sqliteStore<OutboxEntry>(open(d.path)); expect(await run(other.transaction((tx) => other.list(tx, "ada")))).toMatchObject([{ requestId: id, state: "waiting", envelope: { version: 2, input: { boxes: 3 } } }])
    await run(Effect.exit(d.store.transaction((tx) => d.submit(order, box(4), { actorId: "ada", tx }).pipe(Effect.andThen(Effect.fail("the screen's own write failed"))))))
    expect(Exit.isFailure(await run(Effect.exit(d.submit(order, { item: 1 }, { actorId: "ada" }))))).toBe(true)
    for (const after of [["ghost"], [id]]) expect(Exit.isFailure(await run(Effect.exit(d.submit(order, box(1), { actorId: "bob", after }))))).toBe(true)
    expect(await run(d.entries("ada"))).toHaveLength(1); expect(await run(d.entries("bob"))).toEqual([])
  })
  it("sends only the author's own requests, and learns of a decision taken later", async () => {
    const o = office(), sent: string[] = [], d = desk((e) => Effect.suspend(() => { sent.push(e.requestId); return o.receive(e, ada) }))
    const a = await run(d.submit(order, box(30), { actorId: "ada" })); await run(d.submit(order, box(1), { actorId: "bob" }))
    await run(d.flush("ada")); expect(sent).toEqual([a]); expect(await run(d.entries("ada"))).toMatchObject([{ state: "held" }])
    await run(o.refuse(a, "wrong site", bob)); await run(d.flush("ada")); expect(await run(d.entries("ada"))).toMatchObject([{ state: "refused", answer: { reason: "wrong site" } }])
    await run(d.flush("ada")); expect(sent).toHaveLength(2)                                                                     // decided: never sent again, never removed
  })
  it("one request that breaks the exchange does not stop the next; three silences end the round", async () => {
    let tries = 0; const o = office(), d = desk((e) => Effect.suspend((): Effect.Effect<unknown, unknown> => { tries++; return e.requestId === "r1" ? Effect.fail("too big") : e.requestId === "r2" ? Effect.succeed({ nonsense: 1 }) : o.receive(e, ada) }))
    for (let i = 0; i < 3; i++) await run(d.submit(order, box(1), { actorId: "ada" }))
    await run(d.flush("ada")); expect(states(await run(d.entries("ada")))).toEqual(["waiting", "waiting", "accepted"]); expect((await run(d.entries("ada")))[0]).toMatchObject({ lastProblem: "no-answer", attempts: 1 })
    const off = desk(() => Effect.suspend(() => { tries++; return Effect.never })); for (let i = 0; i < 6; i++) await run(off.submit(order, box(1), { actorId: "ada" }))
    tries = 0; await run(off.flush("ada")); expect(tries).toBe(3); expect(states(await run(off.entries("ada")))).toEqual(Array(6).fill("waiting"))
  })
  it("a late answer never reopens a decided request, and a problem is shown until it passes", async () => {
    const answers: RequestAnswer[] = [{ _tag: "Later", reason: "newer-version" }, { _tag: "Held", draftId: "d" }]; const d = desk(() => Effect.sync(() => answers.shift()))
    const id = await run(d.submit(order, box(1), { actorId: "ada" })); await run(d.flush("ada")); expect(await run(d.entries("ada"))).toMatchObject([{ state: "waiting", lastProblem: "newer-version" }])
    let release!: () => void; const gateOpen = new Promise<void>((r) => { release = r })
    const slow = makeOutbox({ generation: () => Effect.succeed("g1"), store: d.store, newId: () => "z", now: () => 1, timeout: 5000, send: () => Effect.promise(() => gateOpen).pipe(Effect.as({ _tag: "Held", draftId: "d" })) }), other = makeOutbox({ generation: () => Effect.succeed("g1"), store: d.store, newId: () => "z", now: () => 1, timeout: 5000, send: () => Effect.succeed({ _tag: "Accepted", output: 1 }) })
    const p = run(slow.flush("ada")); await new Promise((r) => setTimeout(r, 20)); await run(other.flush("ada")); release(); await p
    const [e] = await run(d.entries("ada")); expect(e).toMatchObject({ requestId: id, state: "accepted" }); expect(e).not.toHaveProperty("lastProblem")
  })
})

describe("weeks apart, then together", () => {
  // Three computers, one on the old version; the network loses requests, loses answers, repeats and reorders.
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) it(`every request ends once, on both sides, with the same answer (seed ${seed})`, async () => {
    let s = seed; const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648, o = office(); let loss = 0.3, submitted = 0
    const pcs = ["pc1", "pc2", "old"].map((name) => ({ name, spec: name === "old" ? orderV1 : order, ...desk((e) => Effect.gen(function* () {
      if (rnd() < loss) return yield* Effect.fail("request lost")
      const a = yield* o.receive(e, user(name)); if (rnd() < 0.2) yield* o.receive(e, user(name))
      if (rnd() < loss) return yield* Effect.fail("answer lost")
      return a
    }), file(), `${name}-`) }))
    for (let round = 0; round < 10; round++) {
      if (round === 6) loss = 0
      for (const p of pcs) {
        if (round < 6) for (let k = 0; k < 3; k++) {
          const boxes = 1 + Math.floor(rnd() * 28), item = `i${Math.floor(rnd() * 3)}`, mine = await run(p.entries(p.name)), after = mine.length && rnd() < 0.3 ? [mine[Math.floor(rnd() * mine.length)]!.requestId] : []
          await run(p.submit(p.spec, p.spec === orderV1 ? { item, qty: boxes } : box(boxes, item), { actorId: p.name, after })); submitted++
        }
        await run(p.flush(p.name))
      }
      for (const r of o.db.prepare("select id, body from request").all() as Array<{ id: string; body: string }>) {
        const { answer } = JSON.parse(r.body) as AuthorityRecord; if (answer._tag !== "Held") continue
        o.approvals.add(r.id); await run(rnd() < 0.7 ? o.reconsider(r.id, { draftId: answer.draftId, approvalId: r.id }) : o.refuse(r.id, "no", bob))
      }
    }
    for (let k = 0; k < 40; k++) for (const p of pcs) await run(p.flush(p.name))
    for (const r of o.db.prepare("select id, body from request").all() as Array<{ id: string; body: string }>) { const { answer } = JSON.parse(r.body) as AuthorityRecord; if (answer._tag === "Held") await run(o.refuse(r.id, "no", bob)) }
    for (let k = 0; k < 40; k++) for (const p of pcs) await run(p.flush(p.name))
    const all = (await Promise.all(pcs.map((p) => run(p.entries(p.name))))).flat(), orders = o.orders()
    expect(all).toHaveLength(submitted); expect(all.filter((e) => e.state !== "accepted" && e.state !== "refused")).toEqual([])
    for (const e of all) expect((await o.record(e.requestId))!.answer).toEqual(e.answer)
    expect(orders.map((x) => x.id).sort()).toEqual(all.filter((e) => e.state === "accepted").map((e) => e.requestId).sort())
    expect(orders.map((x) => x.number)).toEqual(orders.map((_, i) => i + 1))
    for (const { t } of o.db.prepare("select sum(boxes) t from orders group by item").all() as Array<{ t: number }>) expect(t).toBeLessThanOrEqual(50)
  }, 20_000)
})

describe("a request its author takes back (BEH-CM-065)", () => {
  const both = () => { const o = office(), sent: Array<any> = []; let online = true; const d = desk((e) => { sent.push(e); return online ? o.receive(JSON.parse(JSON.stringify(e)), ada) : Effect.fail("offline") }); return { o, d, sent, net: (on: boolean) => { online = on } } }
  const all = async (d: ReturnType<typeof desk>) => (await run(d.entries("ada"))).map((e) => [e.state, (e.answer as any)?.reason ?? null])
  it("never seen by the authority: refused as withdrawn, nothing dispatched, and a late copy finds it", async () => {
    const { o, d, sent, net } = both(); net(false); const id = await run(d.submit(order, box(5), { actorId: "ada" })); await run(d.flush("ada")); const copy = sent[0]
    expect(await run(d.withdraw(id, "ada"))).toBe(true); expect(await all(d)).toEqual([["waiting", null]]); net(true); await run(d.flush("ada")); expect(await all(d)).toEqual([["refused", "withdrawn"]])
    expect(await run(o.receive(copy, ada))).toEqual({ _tag: "Refused", reason: "withdrawn" }); expect(o.knobs.handled).toBe(0); expect((await o.record(id))!.envelope).toEqual((await run(d.entries("ada")))[0]!.envelope)
  })
  it("already accepted, its answer lost: too late, and the author reads that it was accepted", async () => {
    const o = office(); let lose = true; const d = desk((e) => Effect.flatMap(o.receive(e, ada), (a) => lose ? Effect.fail("lost") : Effect.succeed(a))), id = await run(d.submit(order, box(5), { actorId: "ada" })); await run(d.flush("ada"))
    expect(await run(d.withdraw(id, "ada"))).toBe(true); lose = false; await run(d.flush("ada")); expect(await all(d)).toEqual([["accepted", null]]); expect(o.orders()).toHaveLength(1); expect(await run(d.withdraw(id, "ada"))).toBe(false)
  })
  it("held for approval: withdrawn, and the approval that comes later changes nothing", async () => {
    const { o, d } = both(), id = await run(d.submit(order, box(30), { actorId: "ada" })); await run(d.flush("ada")); expect(await all(d)).toEqual([["held", null]]); const draftId = ((await o.record(id))!.answer as any).draftId; o.approvals.add("ok")
    await run(d.withdraw(id, "ada")); await run(d.flush("ada")); expect(await run(o.reconsider(id, { draftId, approvalId: "ok" }))).toEqual({ _tag: "Refused", reason: "withdrawn" }); expect(o.orders()).toEqual([]); expect(await all(d)).toEqual([["refused", "withdrawn"]])
  })
  it("approved first: the withdrawal comes too late; at the same moment, one of the two counts and both sides read it", async () => {
    for (let i = 0; i < 6; i++) {
      const { o, d } = both(), id = await run(d.submit(order, box(30), { actorId: "ada" })); await run(d.flush("ada")); const draftId = ((await o.record(id))!.answer as any).draftId; o.approvals.add("ok"); await run(d.withdraw(id, "ada"))
      const approve = o.reconsider(id, { draftId, approvalId: "ok" }), take = d.flush("ada")
      const [said] = i === 0 ? [await run(approve), await run(take)] : await run(Effect.all(i % 2 ? [approve, take] : [approve.pipe(Effect.delay(1)), take], { concurrency: 2 })) as [RequestAnswer, void]
      await run(d.flush("ada")); expect((await run(d.entries("ada")))[0]!.answer).toEqual(said); expect(o.orders()).toHaveLength(said._tag === "Accepted" ? 1 : 0); if (i === 0) expect(said._tag).toBe("Accepted")
    }
  })
  it("only its author can take it back, here and at the authority", async () => {
    const { o, d, sent } = both(), id = await run(d.submit(order, box(30), { actorId: "ada" })); await run(d.flush("ada")); await expect(run(d.withdraw(id, "bob"))).rejects.toThrow("not a request of this author"); await expect(run(d.withdraw("none", "ada"))).rejects.toThrow("not a request of this author")
    expect(await run(o.receive({ ...sent[0], withdraw: true }, bob))).toEqual({ _tag: "Later", reason: "id-in-use" }); expect((await o.record(id))!.answer._tag).toBe("Held")
  })
  it("what depends on it is refused; a command the authority cannot read can still be withdrawn", async () => {
    const { o, d } = both(); o.specs.delete("order"); const a = await run(d.submit(order, box(5), { actorId: "ada" })); await run(d.submit(order, box(6), { actorId: "ada", after: [a] })); await run(d.flush("ada")); await run(d.withdraw(a, "ada")); await run(d.flush("ada")); expect(await all(d)).toEqual([["refused", "withdrawn"], ["waiting", null]])
    o.specs.set("order", order); await run(d.flush("ada")); expect(await all(d)).toEqual([["refused", "withdrawn"], ["refused", "after-refused"]])
  })
  it("a withdrawal made while the request is on its way is not forgotten, and survives a restart", async () => {
    const o = office(); let first = true; const path = file(); let d: ReturnType<typeof desk>; d = desk((e) => first ? (first = false, Effect.as(Effect.orDie(d.withdraw(e.requestId, "ada")), { _tag: "Later", reason: "busy" })) : o.receive(e, ada), path)
    await run(d.submit(order, box(5), { actorId: "ada" })); await run(d.flush("ada")); expect((await run(d.entries("ada")))[0]).toMatchObject({ withdrawing: true, state: "waiting", lastProblem: "busy" })
    const again = desk((e) => o.receive(e, ada), path); await run(again.flush("ada")); expect(await all(again)).toEqual([["refused", "withdrawn"]]); expect(o.orders()).toEqual([])
  })
  it("a store that refuses the first write is asked again", async () => {
    const { d } = both(), id = await run(d.submit(order, box(5), { actorId: "ada" })); let refuse = 1
    const w = makeOutbox({ store: { ...d.store, save: (tx, r, n) => refuse-- > 0 ? Effect.succeed(false) : d.store.save(tx, r, n) }, generation: () => Effect.succeed("g1"), send: () => Effect.fail("x"), newId: () => "z", now: () => 1, timeout: 100 }); expect(await run(w.withdraw(id, "ada"))).toBe(true); expect((await run(d.entries("ada")))[0]!.withdrawing).toBe(true)
  })
})
