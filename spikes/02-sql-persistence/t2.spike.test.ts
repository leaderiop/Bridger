// @ts-nocheck -- spike: loose typing around Effect layer plumbing; behaviour is what is asserted
import { describe, it, expect } from "vitest"
import { Effect, Exit, Schema, Layer } from "effect"
import { SqlClient } from "effect/sql"
import { Persistence, PersistedCache, Persistable } from "effect/persistence"
import { dialects, run, layerFor } from "./util.ts"

// ---- receipt store on plain SqlClient (portable SQL: ON CONFLICT works on sqlite and pg) ----
type Claim =
  | { _tag: "Claimed"; takeover: boolean }
  | { _tag: "Completed"; outcome: string }
  | { _tag: "InFlight" }
  | { _tag: "Voided" }

const makeReceipts = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  yield* sql`CREATE TABLE receipts (
    partition text not null, command text not null, key text not null,
    state text not null, outcome text, expires_at bigint not null,
    primary key (partition, command, key))`
  const claim = (p: string, c: string, k: string, ttlMs: number, now: number) => sql.withTransaction(Effect.gen(function*() {
    const ins = yield* sql`INSERT INTO receipts (partition, command, key, state, expires_at)
      VALUES (${p}, ${c}, ${k}, 'claimed', ${now + ttlMs}) ON CONFLICT DO NOTHING RETURNING key`
    if (ins.length > 0) return { _tag: "Claimed", takeover: false } as Claim
    // takeover only a claim whose lease expired
    const up = yield* sql`UPDATE receipts SET expires_at = ${now + ttlMs}
      WHERE partition=${p} AND command=${c} AND key=${k} AND state='claimed' AND expires_at < ${now} RETURNING key`
    if (up.length > 0) return { _tag: "Claimed", takeover: true } as Claim
    const [row] = yield* sql<{ state: string; outcome: string | null }>`SELECT state, outcome FROM receipts WHERE partition=${p} AND command=${c} AND key=${k}`
    if (row.state === "completed") return { _tag: "Completed", outcome: row.outcome! } as Claim
    if (row.state === "voided") return { _tag: "Voided" } as Claim
    return { _tag: "InFlight" } as Claim
  }))
  const complete = (p: string, c: string, k: string, outcome: string) =>
    sql`UPDATE receipts SET state='completed', outcome=${outcome} WHERE partition=${p} AND command=${c} AND key=${k} AND state='claimed'`
  const voidIt = (p: string, c: string, k: string) =>
    sql`UPDATE receipts SET state='voided', outcome=NULL WHERE partition=${p} AND command=${c} AND key=${k}`
  return { sql, claim, complete, voidIt }
})

for (const d of dialects) describe(`SPK-02-02 command receipts [${d}]`, () => {
  it("claim + business write + complete in ONE transaction: failure undoes claim AND write", () => run(d, Effect.gen(function*() {
    const r = yield* makeReceipts
    const { sql } = r
    yield* sql`CREATE TABLE biz (id integer primary key)`
    const dispatch = (k: string, fail: boolean) => sql.withTransaction(Effect.gen(function*() {
      const c = yield* r.claim("p", "post", k, 1000, 0)
      if (c._tag !== "Claimed") return c
      yield* sql`INSERT INTO biz VALUES (${Number(k)})`
      if (fail) return yield* Effect.fail("handler failed")
      yield* r.complete("p", "post", k, "ok:" + k)
      return c
    }))
    expect(Exit.isFailure(yield* Effect.exit(dispatch("1", true)))).toBe(true)
    expect(yield* sql`SELECT * FROM biz`).toHaveLength(0)
    expect(yield* sql`SELECT * FROM receipts`).toHaveLength(0) // claim rolled back too: a retry re-runs cleanly
    expect(yield* dispatch("1", false)).toMatchObject({ _tag: "Claimed" })
    // duplicate id returns stored outcome, handler NOT re-run (no second biz row)
    expect(yield* dispatch("1", false)).toEqual({ _tag: "Completed", outcome: "ok:1" })
    expect(yield* sql`SELECT * FROM biz`).toHaveLength(1)
  })))

  it("claim expiry takeover (in-flight blocks; expired lease is taken over; completed is never taken over); void", () => run(d, Effect.gen(function*() {
    const r = yield* makeReceipts
    expect(yield* r.claim("p", "c", "k", 100, 0)).toMatchObject({ _tag: "Claimed", takeover: false })
    expect(yield* r.claim("p", "c", "k", 100, 50)).toEqual({ _tag: "InFlight" })
    expect(yield* r.claim("p", "c", "k", 100, 500)).toEqual({ _tag: "Claimed", takeover: true })
    yield* r.complete("p", "c", "k", "done")
    expect(yield* r.claim("p", "c", "k", 100, 10_000)).toEqual({ _tag: "Completed", outcome: "done" })
    // partition scoping
    expect(yield* r.claim("p2", "c", "k", 100, 0)).toMatchObject({ _tag: "Claimed" })
    // void
    yield* r.voidIt("p2", "c", "k")
    expect(yield* r.claim("p2", "c", "k", 100, 10_000)).toEqual({ _tag: "Voided" })
  })))

  it("a slow original owner can still complete after takeover (no fencing token): documents the double-run window", () => run(d, Effect.gen(function*() {
    const r = yield* makeReceipts
    yield* r.claim("p", "c", "k", 100, 0)
    yield* r.claim("p", "c", "k", 100, 500) // takeover by B
    yield* r.complete("p", "c", "k", "from-A-the-stale-owner") // A (stale) completes: UPDATE has no owner predicate
    expect(yield* r.claim("p", "c", "k", 100, 600)).toEqual({ _tag: "Completed", outcome: "from-A-the-stale-owner" })
    // fix: add owner/attempt column to the claim and `WHERE owner = ${me}` in complete (bridger-code)
  })))
})

// ---- PersistedCache: what it gives and what it lacks ----
class Place extends Persistable.Class<{ payload: { key: string } }>()("Place", {
  primaryKey: (p) => p.key, success: Schema.String, error: Schema.String
}) {}

for (const d of dialects) describe(`SPK-02-02b PersistedCache as receipt store [${d}]`, () => {
  it("stores Exit by key (replays success AND failure) but has no claim/takeover/tx/void: two replicas both run the handler", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      let runs = 0
      const lookup = (k: Place) => Effect.sync(() => { runs++ }).pipe(Effect.andThen(Effect.sleep("20 millis")), Effect.as("ok:" + k.key))
      const opts = { storeId: "cmd", timeToLive: () => "1 hour" as const, inMemoryCapacity: 0 }
      // two "replicas" = two caches over the same SQL store
      const a = yield* PersistedCache.make(lookup, opts)
      const b = yield* PersistedCache.make(lookup, opts)
      const [x, y] = yield* Effect.all([a.get(new Place({ key: "1" })), b.get(new Place({ key: "1" }))], { concurrency: 2 })
      expect([x, y]).toEqual(["ok:1", "ok:1"])
      expect(runs).toBe(2) // GAP: no cross-replica single-flight/claim: handler executed twice
      // sequential repeat: replayed from store, handler not re-run
      const before = runs
      yield* a.invalidate(new Place({ key: "9" }))
      yield* b.get(new Place({ key: "1" }))
      expect(runs).toBe(before)
      // failure Exit is cached too (TTL applies to failures unless timeToLive says otherwise)
      let f = 0
      const failing = yield* PersistedCache.make((k: Place) => Effect.sync(() => { f++ }).pipe(Effect.andThen(Effect.fail("nope"))), { ...opts, storeId: "cmd-fail" })
      yield* Effect.exit(failing.get(new Place({ key: "2" })))
      yield* Effect.exit(failing.get(new Place({ key: "2" })))
      expect(f).toBe(1)
    })).pipe(Effect.provide(Persistence.layerSql), Effect.provide(layerFor(d))) as Effect.Effect<void>))
})
