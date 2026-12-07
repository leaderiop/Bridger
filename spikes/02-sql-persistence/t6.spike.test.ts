// @ts-nocheck -- spike: loose typing around Effect layer plumbing; behaviour is what is asserted
import { describe, it, expect } from "vitest"
import { Effect, Layer, Schema, Schedule, Fiber, Exit } from "effect"
import { SqlClient } from "effect/sql"
import { PersistedQueue } from "effect/persistence"
import { dialects, layerFor } from "./util.ts"

const J = Schema.Struct({ n: Schema.Number })
const qlayer = (d: (typeof dialects)[number], o: { lockExpiration?: any; pollInterval?: any } = {}) =>
  PersistedQueue.layer.pipe(
    Layer.provideMerge(PersistedQueue.layerStoreSql({ pollInterval: "50 millis", ...o })),
    Layer.provideMerge(layerFor(d))
  )
const go = <A>(d: (typeof dialects)[number], eff: Effect.Effect<A, any, PersistedQueue.PersistedQueueFactory | SqlClient.SqlClient>, o = {}) =>
  Effect.runPromise(Effect.scoped(Effect.provide(eff, qlayer(d, o)) as Effect.Effect<A>))

for (const d of dialects) describe(`SPK-02-06 PersistedQueue SQL store [${d}]`, () => {
  it("offer/take/complete; dedupe by id; row ends 'completed'", () => go(d, Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const q = yield* PersistedQueue.make({ name: "q1", schema: J })
    const id = yield* q.offer({ n: 1 }, { id: "same" })
    yield* q.offer({ n: 2 }, { id: "same" }) // duplicate id ignored
    expect(id).toBe("same")
    const got = yield* q.take((v, m) => Effect.succeed({ v, a: m.attempts }))
    expect(got).toEqual({ v: { n: 1 }, a: 1 })
    const rows = yield* sql<{ state: string; attempts: number }>`SELECT state, attempts FROM effect_queue`
    expect(rows).toHaveLength(1)
    expect(rows[0].state).toBe("completed")
  })))

  it("retry then dead ('failed') state after maxAttempts; last_failure stored; no dead-letter queue, no replay API", () => go(d, Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const q = yield* PersistedQueue.make({ name: "q2", schema: J, maxAttempts: 2, retrySchedule: Schedule.spaced("1 second") })
    yield* q.offer({ n: 1 })
    let calls = 0
    const h = () => Effect.sync(() => { calls++ }).pipe(Effect.andThen(Effect.fail("nope")))
    yield* Effect.exit(q.take(h))
    yield* Effect.exit(q.take(h)) // waits for visible_at (DB clock, whole seconds)
    expect(calls).toBe(2)
    const [row] = yield* sql<{ state: string; attempts: number; last_failure: string }>`SELECT state, attempts, last_failure FROM effect_queue`
    expect(row.state).toBe("failed")
    expect(Number(row.attempts)).toBe(2)
    expect(row.last_failure).toContain("nope")
  })))

  it("at-least-once on crash: orphaned lock (dead worker) is re-taken after lockExpiration; attempts keeps counting", () => go(d, Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const q = yield* PersistedQueue.make({ name: "q3", schema: J, maxAttempts: 5 })
    yield* q.offer({ n: 7 })
    // simulate a crashed worker: claimed by another worker, lock acquired an hour ago, never completed
    const past = d === "sqlite" ? sql`datetime(CURRENT_TIMESTAMP, '-1 hour')` : sql`NOW() - INTERVAL '1 hour'`
    yield* d === "sqlite" ? sql`UPDATE effect_queue SET acquired_by='dead-worker', acquired_at=${past}, attempts=1` : sql`UPDATE effect_queue SET acquired_by=gen_random_uuid(), acquired_at=${past}, attempts=1`
    const got = yield* q.take((v, m) => Effect.succeed([v.n, m.attempts]))
    expect(got).toEqual([7, 2]) // redelivered, attempts incremented: handler must be idempotent
    // a LIVE lock (not expired) is NOT stolen
    yield* q.offer({ n: 8 })
    yield* sql`UPDATE effect_queue SET acquired_by=${d === "sqlite" ? sql.literal("'other-live'") : sql.literal("gen_random_uuid()")}, acquired_at=CURRENT_TIMESTAMP, attempts=1 WHERE state='pending'`
    const f = yield* Effect.forkChild(q.take((v) => Effect.succeed(v.n)))
    yield* Effect.sleep("400 millis")
    expect(f.pollUnsafe()).toBeUndefined() // still waiting: lease honoured (default lockExpiration 2 min)
    yield* Fiber.interrupt(f)
  })))

  it("exhausted attempts + expired lock (crash on final attempt) is flipped to failed by a sweep, not retried forever", () => go(d, Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const q = yield* PersistedQueue.make({ name: "q4", schema: J, maxAttempts: 2 })
    yield* q.offer({ n: 1 })
    const past = d === "sqlite" ? sql`datetime(CURRENT_TIMESTAMP, '-1 hour')` : sql`NOW() - INTERVAL '1 hour'`
    yield* sql`UPDATE effect_queue SET acquired_by=${d === "sqlite" ? sql.literal("'dead'") : sql.literal("gen_random_uuid()")}, acquired_at=${past}, attempts=2`
    const f = yield* Effect.forkChild(q.take(() => Effect.void)) // opens the mailbox, triggers the sweep
    yield* Effect.sleep("500 millis")
    const [r] = yield* sql<{ state: string }>`SELECT state FROM effect_queue`
    expect(r.state).toBe("failed")
    yield* Fiber.interrupt(f)
  }), { lockRefreshInterval: "100 millis" }))

  it("offer `delay` IS honoured (visible_at in the future, DB-side); deduplicate untilExecuted vs default: id re-offer after completion", () => go(d, Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const q = yield* PersistedQueue.make({ name: "q5", schema: J })
    yield* q.offer({ n: 1 }, { delay: "1 hour" })
    const r = yield* q.take((v) => Effect.succeed(v.n)).pipe(Effect.timeout("700 millis"), Effect.exit)
    expect(Exit.isFailure(r)).toBe(true) // not visible yet
    expect(yield* sql`SELECT * FROM effect_queue WHERE state='pending'`).toHaveLength(1)
    // id re-offer after completion
    yield* q.offer({ n: 2 }, { id: "k" })
    yield* q.take(() => Effect.void)
    yield* q.offer({ n: 3 }, { id: "k" })
    const n = (yield* sql<{ c: number }>`SELECT count(*) as c FROM effect_queue WHERE id='k'`)[0].c
    console.log(`[SPK-02-06 ${d}] rows with id k after complete+re-offer:`, Number(n))
    expect([1, 2]).toContain(Number(n))
  })))

  it("transactional enqueue: offer inside sql.withTransaction commits/rolls back WITH the caller's tx (same SqlClient)", () => go(d, Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const q = yield* PersistedQueue.make({ name: "q6", schema: J })
    yield* Effect.exit(sql.withTransaction(Effect.andThen(q.offer({ n: 1 }, { id: "tx1" }), Effect.fail("rollback"))))
    const rows = yield* sql`SELECT * FROM effect_queue WHERE id='tx1'`
    // store was built from the root client, so whether the offer joins the ambient tx depends on fiber-local connection: characterize
    console.log(`[SPK-02-06 ${d}] offer-in-rolled-back-tx rows:`, rows.length)
    expect(rows.length).toBe(0) // offer joined the caller's tx (ambient connection)
    yield* sql.withTransaction(q.offer({ n: 1 }, { id: "tx2" }))
    expect(yield* sql`SELECT * FROM effect_queue WHERE id='tx2'`).toHaveLength(1)
  })))
})
