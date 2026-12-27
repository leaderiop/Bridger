// Dependencies on actions kept elsewhere (BEH-CM-063) and an authority restored from a backup (BEH-CM-064; INV-CM-010), over real SQLite files.
import { copyFileSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { DatabaseSync } from "node:sqlite"
import { Effect, Exit, Schema, Semaphore } from "effect"
import { afterEach, describe, expect, it } from "vitest"
import type { Actor } from "../src/gxp.js"
import { makeAuthority, makeOutbox, type AuthorityRecord, type DispatchCall, type DispatchFailure, type Generation, type OutboxEntry, type OutboxStore, type RequestSpec } from "../src/requests.js"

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
const user = (id: string): Actor => ({ id, kind: "user" })
const ada = user("ada"), bob = user("bob")


/** Orders are numbered; above `limit` a person approves. After a restore new numbers start in a new hundred, and a restored order keeps the one it had. */
const office = (path = file()) => {
  const db = open(path); db.exec("create table if not exists orders(number int unique, id text unique, boxes int); create table if not exists generation(id text, restoring int, base int); create table if not exists site(id text primary key, state text); insert into generation select 'g1',0,0 where not exists (select 1 from generation)")
  const store = sqliteStore<AuthorityRecord>(db), seen: Array<DispatchCall<DatabaseSync>> = [], knobs = { limit: 1000, drafts: 0 }
  const generation = (tx: DatabaseSync) => Effect.sync((): Generation => { const g = tx.prepare("select * from generation").get() as { id: string; restoring: number }; return { id: g.id, restoring: g.restoring === 1 } })
  const dispatch = (c: DispatchCall<DatabaseSync>): Effect.Effect<unknown, DispatchFailure> => Effect.gen(function* () {
    seen.push(c); const { boxes } = c.input as typeof Order.Type
    if (boxes > knobs.limit && !c.approval) return yield* Effect.fail({ _tag: "CommandDeferred", draftId: `d${++knobs.drafts}` } as const)
    if (boxes === 13) return yield* Effect.fail({ _tag: "CommandRefused", reason: "unlucky" } as const)
    const { base } = c.tx.prepare("select base from generation").get() as { base: number }
    const number = (c.restored as { number: number } | undefined)?.number ?? (c.tx.prepare("select max(coalesce(max(number),0),?)+1 n from orders").get(base) as { n: number }).n
    c.tx.prepare("insert into orders values(?,?,?)").run(number, c.requestId, boxes); return { number }
  })
  const prior = (tx: DatabaseSync, id: string) => Effect.sync(() => (tx.prepare("select state from site where id=?").get(id) as { state: "done" | "refused" | "waiting" } | undefined)?.state)
  const authority = makeAuthority<DatabaseSync>({ store, spec: () => order, dispatch, now: () => 1000, generation, prior })
  return { path, db, seen, knobs, ...authority, hello: () => Effect.suspend(() => Effect.map(generation(db), (g) => g.id)), orders: () => db.prepare("select number, id from orders order by number").all().map((x) => ({ ...x })) as Array<{ number: number; id: string }>,
    held: () => db.prepare("select body from request").all().map((x) => JSON.parse((x as { body: string }).body) as AuthorityRecord).filter((r) => r.answer._tag === "Held"), record: (id: string) => run(store.transaction((tx) => store.get(tx, id))),
    backup: () => { const to = file(); db.exec("pragma wal_checkpoint"); copyFileSync(path, to); return to } }
}
/** What an operator does: a copy of the backup, a new generation, and nothing new decided until `done`. */
const restore = (backup: string, id: string, base = 0) => { const path = file(); copyFileSync(backup, path); const o = office(path); o.db.prepare("update generation set id=?, restoring=1, base=?").run(id, base); return { ...o, done: () => o.db.exec("update generation set restoring=0") } }
type Office = ReturnType<typeof office>
const desk = (at: () => Office, over: { send?: (e: any) => Effect.Effect<unknown, unknown>; actor?: Actor; prefix?: string; prior?: (id: string) => boolean } = {}) => {
  const db = open(file()), store = sqliteStore<OutboxEntry>(db), actor = over.actor ?? ada, sent: Array<any> = []; let n = 0
  const box = makeOutbox<any>({ store, newId: () => `${over.prefix ?? "r"}${++n}`, now: () => 7, timeout: 500, generation: () => at().hello(), ...(over.prior ? { prior: (_tx: unknown, id: string) => Effect.succeed(over.prior!(id)) } : {}),
    send: over.send ?? ((e) => { sent.push(e); return at().receive(JSON.parse(JSON.stringify(e)), actor) }) })
  return { sent, order: (boxes: number, after: ReadonlyArray<string> = []) => run(box.submit(order, { item: "tile", boxes, unit: "box" }, { actorId: actor.id, after })), flush: () => run(box.flush(actor.id)), entries: () => run(box.entries(actor.id)), outbox: box, store }
}
const brief = (l: ReadonlyArray<OutboxEntry>) => l.map((e) => `${e.requestId} ${e.state}${e.lastProblem ? ` ${e.lastProblem}` : ""}`)

describe("a request that depends on an action kept elsewhere (BEH-CM-063)", () => {
  it("waits while the action is unknown or waiting, is refused once it is refused, and goes once it is done", async () => {
    const o = office(), d = desk(() => o, { prior: (id) => id.startsWith("site") }); await d.order(5, ["site-1"])
    await d.flush(); expect(brief(await d.entries())).toEqual(["r1 waiting after-waiting"])
    o.db.exec("insert into site values('site-1','waiting')"); await d.flush(); expect(brief(await d.entries())).toEqual(["r1 waiting after-waiting"]); expect(o.seen).toEqual([])
    o.db.exec("update site set state='done'"); await d.flush(); expect(brief(await d.entries())).toEqual(["r1 accepted"])
    o.db.exec("insert into site values('site-2','refused')"); await d.order(5, ["site-3", "site-2"]); await d.flush()
    expect((await d.entries())[1]).toMatchObject({ state: "refused", answer: { reason: "after-refused", detail: { requestId: "site-2" } } }); expect(o.orders()).toHaveLength(1)
  })
  it("submit accepts only what the application knows as an earlier action of this author", async () => {
    const o = office(), d = desk(() => o, { prior: (id) => id === "site-1" }), none = desk(() => o)
    await expect(d.order(5, ["site-9"])).rejects.toThrow("not an earlier request"); await expect(none.order(5, ["site-1"])).rejects.toThrow("not an earlier request"); await d.order(5, ["site-1"]); expect(await d.entries()).toHaveLength(1)
  })
  it("a request of another author is not looked for elsewhere", async () => {
    const o = office(), d = desk(() => o), b = desk(() => o, { actor: bob, prefix: "b", prior: () => true }); await d.order(5); await d.flush(); o.db.exec("insert into site values('r1','done')")
    await b.order(5, ["r1"]); await b.flush(); expect(brief(await b.entries())).toEqual(["b1 waiting after-waiting"])
  })
  it("a lookup that fails decides nothing", async () => {
    const o = office(), d = desk(() => o, { prior: () => true }); await d.order(5, ["site-1"]); o.db.exec("alter table site rename to gone"); await d.flush(); expect(brief(await d.entries())).toEqual(["r1 waiting failed"])
    o.db.exec("alter table gone rename to site; insert into site values('site-1','done')"); await d.flush(); expect(brief(await d.entries())).toEqual(["r1 accepted"])
  })
})

describe("an authority restored from a backup (BEH-CM-064; INV-CM-010)", () => {
  /** r1 before the backup; r2 accepted and r3 refused after it; r4 waiting. Then the restore. */
  const lost = async () => {
    let at: Office = office(); const d = desk(() => at); await d.order(5); await d.flush(); const backup = at.backup()
    await d.order(6); await d.order(13); await d.flush(); const before = at; await d.order(7)
    const after = restore(backup, "g2", 100); at = after; d.sent.length = 0; return { d, before, after, swap: (o: Office) => { at = o }, backup }
  }
  it("a lost acceptance is held for a person, a lost refusal stands, and nothing new is decided meanwhile", async () => {
    const { d, after } = await lost(); await d.flush()
    expect(brief(await d.entries())).toEqual(["r1 accepted", "r2 held", "r3 refused", "r4 waiting restoring"]); expect(after.seen).toEqual([]); expect(after.orders()).toEqual([{ number: 1, id: "r1" }])
    expect((await d.entries())[1]).toMatchObject({ answer: { _tag: "Held", draftId: "r2", restored: true }, decided: { _tag: "Accepted", output: { number: 2 } }, generation: "g1" })
    expect((await after.record("r2"))!.envelope).toEqual((await d.entries())[1]!.envelope); expect((await d.entries())[2]!.answer).toEqual({ _tag: "Refused", reason: "unlucky" })
  })
  it("only a person has it decided again; the handler is given what it had given, and the number is kept", async () => {
    const { d, after } = await lost(); await d.flush()
    for (const by of [undefined, { id: "job", kind: "system" } as unknown as Actor, user(" ")]) expect(await run(after.reconsider("r2", undefined, by))).toEqual({ _tag: "Later", reason: "needs-a-person" })
    expect(after.seen).toEqual([]); expect(await run(after.reconsider("r2", undefined, bob))).toEqual({ _tag: "Accepted", output: { number: 2 } }); expect(after.seen[0]).toMatchObject({ actor: ada, restored: { number: 2 } })
    expect(await after.record("r2")).toMatchObject({ restoredBy: "bob", restored: { _tag: "Accepted" }, actor: ada }); after.done(); await d.flush()
    expect(brief(await d.entries())).toEqual(["r1 accepted", "r2 accepted", "r3 refused", "r4 accepted"]); expect(after.orders()).toEqual([{ number: 1, id: "r1" }, { number: 2, id: "r2" }, { number: 101, id: "r4" }]); expect(after.seen[1]!.restored).toBeUndefined()
  })
  it("a person may refuse it, and the author reads why", async () => {
    const { d, after } = await lost(); await d.flush(); await run(after.refuse("r2", "cancelled with the supplier", bob)); await d.flush()
    expect((await d.entries())[1]).toMatchObject({ state: "refused", answer: { reason: "cancelled with the supplier" }, decided: { _tag: "Refused" }, generation: "g2" }); expect(await after.record("r2")).toMatchObject({ refusedBy: "bob" })
  })
  it("above the limit it still needs its approval, and keeps what it had given until then", async () => {
    const { d, after } = await lost(); after.knobs.limit = 3; await d.flush(); expect(await run(after.reconsider("r2", { draftId: "r9", approvalId: "a" }, bob))).toEqual({ _tag: "Later", reason: "another-draft" })
    expect(await run(after.reconsider("r2", undefined, bob))).toEqual({ _tag: "Held", draftId: "d1" }); expect(await run(after.reconsider("r2", { draftId: "d1", approvalId: "a1" }))).toEqual({ _tag: "Accepted", output: { number: 2 } }); expect(await after.record("r2")).toMatchObject({ restoredBy: "bob", approvalId: "a1" })
  })
  it("a backup made while the request was held learns the decision taken since: accepted goes to a person, refused stands", async () => {
    for (const yes of [true, false]) {
      let at: Office = office(); at.knobs.limit = 3; const d = desk(() => at); await d.order(5); await d.flush(); const backup = at.backup()
      await run(yes ? at.reconsider("r1", { draftId: "d1", approvalId: "a" }) : at.refuse("r1", "no", bob)); await d.flush(); const after = restore(backup, "g2", 100); at = after; await d.flush()
      expect((await d.entries())[0]).toMatchObject(yes ? { state: "held", answer: { restored: true } } : { state: "refused", answer: { reason: "no" } }); const revision = (await after.record("r1"))!.revision; await d.flush(); expect((await after.record("r1"))!.revision).toBe(revision)
      if (yes) { after.knobs.limit = 100; expect(await run(after.reconsider("r1", undefined, bob))).toEqual({ _tag: "Accepted", output: { number: 1 } }) }
    }
  })
  it("a backup older than a cancellation keeps its order, with the cancellation beside it for a person", async () => {
    let at: Office = office(); const d = desk(() => at), empty = at.backup(); await d.order(5); await d.flush(); const full = at.backup()
    const second = restore(empty, "g2"); at = second; await d.flush(); await run(second.refuse("r1", "cancelled", bob)); await d.flush(); const third = restore(full, "g3"); at = third; await d.flush()
    expect((await d.entries())[0]).toMatchObject({ state: "accepted", generation: "g3" }); expect(await third.record("r1")).toMatchObject({ answer: { _tag: "Accepted" }, restored: { _tag: "Refused", reason: "cancelled" } }); expect(third.orders()).toHaveLength(1)
  })
  it("no rule refuses what was accepted once: it stays held until a person refuses it", async () => {
    let at: Office = office(); const d = desk(() => at), empty = at.backup(); await d.order(5); await d.order(6, ["r1"]); await d.flush(); const after = restore(empty, "g2"); at = after; await d.flush()
    await run(after.refuse("r1", "cancelled", bob)); expect(await run(after.reconsider("r2", undefined, bob))).toEqual({ _tag: "Later", reason: "after-refused" }); expect(after.held().map((r) => r.requestId)).toEqual(["r2"])
    await run(after.refuse("r2", "cancelled too", bob)); await d.flush(); expect(brief(await d.entries())).toEqual(["r1 refused", "r2 refused"])
  })
  it("a request held in the backup is not decided before its author was heard: they may know it was accepted", async () => {
    let at: Office = office(); at.knobs.limit = 3; const d = desk(() => at); await d.order(5); await d.flush(); const backup = at.backup(); await run(at.reconsider("r1", { draftId: "d1", approvalId: "a" })); await d.flush()
    const after = restore(backup, "g2", 100); at = after; expect(await run(after.reconsider("r1", { draftId: "d1", approvalId: "a" }))).toEqual({ _tag: "Later", reason: "restoring" }); expect(await run(after.refuse("r1", "no", bob))).toEqual({ _tag: "Later", reason: "restoring" })
    await d.flush(); expect(after.held()[0]!.restored).toEqual({ _tag: "Accepted", output: { number: 1 } })
  })
  it("a decision the backup still holds is only read again, once", async () => {
    const { d, after } = await lost(); await d.flush(); await d.flush(); expect(d.sent.filter((e) => e.requestId === "r1")).toHaveLength(1); expect(after.held()).toHaveLength(1); expect((await d.entries())[0]).toMatchObject({ generation: "g2" })
  })
  it("a sender that has nothing waiting still brings back what was lost", async () => {
    let at = office(); const d = desk(() => at), empty = at.backup(); await d.order(5); await d.flush(); at = restore(empty, "g2"); await d.flush(); expect(at.held().map((r) => r.requestId)).toEqual(["r1"])
  })
  it("a second restore loses nothing either, held or decided again", async () => {
    const { d, after, swap, backup } = await lost(); await d.flush(); const third = restore(backup, "g3", 200); swap(third); await d.flush(); expect(third.held()[0]).toMatchObject({ requestId: "r2", restored: { output: { number: 2 } } })
    await run(third.reconsider("r2", undefined, bob)); await d.flush(); const fourth = restore(backup, "g4", 300); swap(fourth); await d.flush(); expect(fourth.held()[0]).toMatchObject({ requestId: "r2", restored: { output: { number: 2 } } }); expect(after.orders()).toHaveLength(1)
  })
  it("a message meant for another generation decides nothing, whether its request is known or not", async () => {
    const { after, d } = await lost(); const e = (await d.entries())[0]!.envelope
    for (const id of ["r1", "new"]) expect(await run(after.receive({ ...e, requestId: id, generation: "g1" }, ada))).toEqual({ _tag: "Later", reason: "generation-changed" }); expect(await after.record("new")).toBeUndefined()
    expect(await run(after.receive(e, ada))).toEqual({ _tag: "Later", reason: "malformed" })
  })
  it("a restore between the question and the message is noticed at the next exchange", async () => {
    let at: Office = office(); const empty = at.backup(); let once = true
    const d = desk(() => at, { send: (e) => Effect.suspend(() => { if (once) { once = false; at = restore(empty, "g2") } return at.receive(JSON.parse(JSON.stringify(e)), ada) }) }); await d.order(5); await d.flush(); expect(brief(await d.entries())).toEqual(["r1 waiting generation-changed"]); expect(at.orders()).toEqual([])
    at.db.exec("update generation set restoring=0"); await d.flush(); expect(brief(await d.entries())).toEqual(["r1 accepted"])
  })
  it("a sender heard only after the restore was ended is still held, and keeps its number", async () => {
    const { d, after } = await lost(), late = desk(() => after, { actor: bob, prefix: "b" }); after.done(); await late.order(8); await late.flush(); await d.flush()
    expect(brief(await d.entries())).toEqual(["r1 accepted", "r2 held", "r3 refused", "r4 accepted"]); await run(after.reconsider("r2", undefined, bob)); expect(after.orders()).toEqual([{ number: 1, id: "r1" }, { number: 2, id: "r2" }, { number: 101, id: "b1" }, { number: 102, id: "r4" }])
  })
  it("an invented acceptance gives nothing: a person sees it first; one author cannot claim another's request", async () => {
    const o = office(), claim = { requestId: "x", command: "order", version: 2, input: { item: "tile", boxes: 5, unit: "box" }, after: [], madeAt: 1, generation: "g1", decided: { _tag: "Accepted", output: { number: 1 } } }
    expect(await run(o.receive(claim, ada))).toEqual({ _tag: "Held", draftId: "x", restored: true }); expect(o.orders()).toEqual([]); expect(await run(o.receive(claim, bob))).toEqual({ _tag: "Later", reason: "id-in-use" })
    expect(await run(o.receive({ ...claim, requestId: "y", decided: { _tag: "Held", draftId: "d" } }, ada))).toEqual({ _tag: "Later", reason: "malformed" })
  })
  it("what depends on a lost acceptance waits for it", async () => {
    let at = office(); const d = desk(() => at), empty = at.backup(); await d.order(5); await d.flush(); const after = restore(empty, "g2"); after.done(); at = after; await d.order(6, ["r1"]); await d.flush(); expect(brief(await d.entries())).toEqual(["r1 held", "r2 waiting after-waiting"])
    await run(after.reconsider("r1", undefined, bob)); await d.flush(); expect(brief(await d.entries())).toEqual(["r1 accepted", "r2 accepted"])
  })
  it("a withdrawal waits while the authority is being restored; one it had recorded stands; an order it had accepted cannot be withdrawn", async () => {
    let at: Office = office(); at.knobs.limit = 5; const d = desk(() => at); await d.order(6); await d.flush(); const backup = at.backup(), take = (id: string) => run(d.outbox.withdraw(id, "ada")); await d.order(4); await d.order(9); await take("r3"); await d.flush(); expect(brief(await d.entries())).toEqual(["r1 held", "r2 accepted", "r3 refused"])
    const after = restore(backup, "g2", 100); after.knobs.limit = 5; at = after; await d.order(3); await take("r4"); await take("r1"); await d.flush(); expect(brief(await d.entries())).toEqual(["r1 held restoring", "r2 held", "r3 refused", "r4 waiting restoring"]); expect(await take("r2")).toBe(false)
    const e = (await d.entries())[1]!; expect(await run(after.receive({ ...e.envelope, generation: "g2", withdraw: true }, ada))).toMatchObject({ _tag: "Held", restored: true })
    expect(await run(after.receive({ ...e.envelope, requestId: "x", generation: "g2", withdraw: true, decided: e.decided }, ada))).toMatchObject({ _tag: "Held", restored: true })
    after.done(); await d.flush(); expect(brief(await d.entries())).toEqual(["r1 refused", "r2 held", "r3 refused", "r4 refused"]); expect(after.orders()).toEqual([])
  })
  it("with no generation there is no network: nothing is sent and nothing changes", async () => {
    for (const hello of [Effect.fail("offline"), Effect.die("x"), Effect.never, Effect.succeed("")]) { const o = office(), d = desk(() => ({ ...o, hello: () => hello }) as Office); await d.order(5); await d.flush(); expect(d.sent).toEqual([]); expect(await d.entries()).toMatchObject([{ state: "waiting", attempts: 0 }]) }
  })
  it("an answer of the old generation that comes after the new one decided is ignored", async () => {
    let at: Office = office(), hold: ((v: unknown) => void) | undefined; const d = desk(() => at); await d.order(5); await d.flush(); const one = (await d.entries())[0]!, empty = office().backup()
    // a second program on the same store, slow: it read the entry under g1's successor and answers last
    const g2 = restore(empty, "g2"); at = g2
    const slow = makeOutbox({ store: d.store, newId: () => "z", now: () => 1, timeout: 5000, generation: () => Effect.succeed("g9"), send: () => Effect.promise(() => new Promise((r) => { hold = r })) }), running = run(slow.flush("ada"))
    while (!hold) await new Promise((r) => setTimeout(r, 1))
    await d.flush(); await run(g2.reconsider("r1", undefined, bob)); await d.flush(); const settled = (await d.entries())[0]!; expect(settled).toMatchObject({ state: "accepted", generation: "g2" }); hold({ _tag: "Refused", reason: "stale" }); await running
    expect((await d.entries())[0]).toEqual(settled); expect(one.generation).toBe("g1")
  })
})

describe("restores at random (INV-CM-010)", () => {
  it.each(Array.from({ length: 12 }, (_, i) => i + 1))("seed %i: nobody loses an accepted order, no number is given twice, and no lost order returns by itself", async (seed) => {
    let x = seed * 7919; const rnd = () => ((x = (x * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
    let at: Office = office(), g = 1; at.knobs.limit = 9; const told = new Map<string, number>(), refusedBy = new Set<string>(), everGiven = new Map<number, string>(); let backup = at.backup(), restores = 0, brought = 0
    const people = [ada, bob, user("cyd")], desks = people.map((actor, i) => desk(() => at, { actor, prefix: "abc"[i]!, send: (e) => Effect.gen(function* () { if (rnd() < 0.25) return yield* Effect.fail("lost"); const a = yield* at.receive(JSON.parse(JSON.stringify(e)), actor); if (rnd() < 0.25) return yield* Effect.fail("answer lost"); return a }) }))
    const look = async () => { for (const d of desks) for (const e of await d.entries()) if (e.decided?._tag === "Accepted") { const n = (e.decided.output as { number: number }).number; if (told.has(e.requestId)) expect(n).toBe(told.get(e.requestId)); told.set(e.requestId, n) }
      for (const o of at.orders()) { if (everGiven.has(o.number)) expect(everGiven.get(o.number)).toBe(o.id); everGiven.set(o.number, o.id) } }
    const person = async () => { for (const r of at.held()) { const a = r.answer as { draftId: string; restored?: true }
      if (a.restored) { brought++; if (rnd() < 0.2) { refusedBy.add(r.requestId); await run(at.refuse(r.requestId, "checked: cancelled", bob)) } else { const a = await run(at.reconsider(r.requestId, undefined, bob)); if (a._tag === "Later" && a.reason === "after-refused") { refusedBy.add(r.requestId); await run(at.refuse(r.requestId, "what it needed was refused", bob)) } } } else await run(at.reconsider(r.requestId, { draftId: a.draftId, approvalId: "ok" })) } }
    // What the operator waits for: every computer has been heard by this generation.
    const reopen = async () => { const all = (await Promise.all(desks.map((d) => d.entries()))).flat(); const known = await Promise.all(all.filter((e) => e.decided && e.generation !== `g${g}`).map((e) => at.record(e.requestId))); if (known.every((r) => r?.restored)) at.db.exec("update generation set restoring=0") }
    for (let step = 0; step < 120; step++) { const k = rnd(), d = desks[Math.floor(rnd() * 3)]!
      if (k < 0.4) { const mine = await d.entries(); await d.order(1 + Math.floor(rnd() * 14), mine.length && rnd() < 0.3 ? [mine[Math.floor(rnd() * mine.length)]!.requestId] : []) }
      else if (k < 0.75) await d.flush()
      else if (k < 0.8) { const open = (await d.entries()).filter((e) => e.state === "waiting" || e.state === "held"), e = open[Math.floor(rnd() * open.length)]; if (e) await run(d.outbox.withdraw(e.requestId, e.actorId)) }
      else if (k < 0.88) await person()
      else if (k < 0.94) backup = at.backup()
      else if (k < 0.97) { const old = at; at = restore(backup, `g${++g}`, g * 1000); at.knobs.limit = 9; restores++; old.db.close() }
      else await reopen()
      await look() }
    for (let i = 0; i < 60; i++) { for (const d of desks) await d.flush(); await reopen(); await person(); await look() }
    const orders = new Map(at.orders().map((o) => [o.id, o.number])), all = (await Promise.all(desks.map((d) => d.entries()))).flat()
    expect(all.filter((e) => e.state !== "accepted" && e.state !== "refused").map((e) => [e.requestId, e.state, e.lastProblem])).toEqual([])
    for (const e of all) { expect(orders.has(e.requestId)).toBe(e.state === "accepted"); if (e.state === "accepted") expect((e.answer as any).output.number).toBe(orders.get(e.requestId)) }
    expect(orders.size).toBe(all.filter((e) => e.state === "accepted").length)
    for (const [id, n] of told) expect(orders.get(id) ?? (refusedBy.has(id) ? n : undefined)).toBe(n)
    console.log(`seed ${seed}: ${all.length} requests, ${orders.size} orders, ${restores} restores, ${brought} brought back`)
  }, 60_000)
})
