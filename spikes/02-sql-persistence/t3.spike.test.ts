import { describe, it, expect } from "vitest"
import { Effect, Exit, Data } from "effect"
import * as Reactivity from "effect/reactivity/Reactivity"
import { SqlClient } from "effect/sql"
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { dialects, run } from "./util.ts"

class WrongExpectedVersion extends Data.TaggedError("WrongExpectedVersion")<{ stream: string; expected: number; actual: number }> {}

const store = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  yield* sql`CREATE TABLE IF NOT EXISTS events (stream text not null, version integer not null, type text not null, primary key (stream, version))`
  yield* sql`CREATE TABLE IF NOT EXISTS outbox (id integer primary key ${sql.onDialectOrElse({ pg: () => sql.literal("generated always as identity"), orElse: () => sql.literal("autoincrement") })}, stream text not null, version integer not null, type text not null)`
  // expectedVersion = number of events already in stream (0 = no-stream)
  const append = (stream: string, expected: number, types: ReadonlyArray<string>) => sql.withTransaction(Effect.gen(function*() {
    const [r] = yield* sql<{ v: number | null }>`SELECT max(version) as v FROM events WHERE stream = ${stream}`
    const actual = Number(r.v ?? 0)
    if (actual !== expected) return yield* new WrongExpectedVersion({ stream, expected, actual })
    for (let i = 0; i < types.length; i++) {
      yield* sql`INSERT INTO events (stream, version, type) VALUES (${stream}, ${actual + i + 1}, ${types[i]})`
      yield* sql`INSERT INTO outbox (stream, version, type) VALUES (${stream}, ${actual + i + 1}, ${types[i]})`
    }
    return actual + types.length
  }))
  const version = (stream: string) => sql<{ v: number | null }>`SELECT max(version) as v FROM events WHERE stream = ${stream}`.pipe(Effect.map(([r]) => Number(r.v ?? 0)))
  return { sql, append, version }
})

for (const d of dialects) describe(`SPK-02-03 event store [${d}]`, () => {
  it("expectedVersion: wrong version refused; concurrent writers with retry give contiguous per-stream versions", () => run(d, Effect.gen(function*() {
    const s = yield* store
    expect(yield* s.append("A", 0, ["e1", "e2"])).toBe(2)
    const bad = yield* Effect.exit(s.append("A", 0, ["x"]))
    expect(Exit.isFailure(bad)).toBe(true)
    expect(yield* s.version("A")).toBe(2)
    // 20 writers: read version, then append (Bridger: "retries the whole transaction on WrongExpectedVersion")
    let conflicts = 0
    const writer = (i: number) => Effect.gen(function*() {
      const v = yield* s.version("A")
      yield* Effect.sleep("1 millis")
      return yield* s.append("A", v, ["w" + i])
    }).pipe(Effect.tapError(() => Effect.sync(() => { conflicts++ })), Effect.retry({ while: (e) => e._tag === "WrongExpectedVersion" }))
    yield* Effect.all(Array.from({ length: 20 }, (_, i) => writer(i)), { concurrency: 20 })
    const rows = yield* s.sql<{ version: number }>`SELECT version FROM events WHERE stream='A' ORDER BY version`
    expect(rows.map((r) => Number(r.version))).toEqual(Array.from({ length: 22 }, (_, i) => i + 1)) // contiguous, no gaps/dupes
    expect(conflicts).toBeGreaterThan(0) // OCC conflicts really happened
  })))

  it("PK (stream,version) is the backstop: a blind duplicate insert is rejected by the DB", () => run(d, Effect.gen(function*() {
    const s = yield* store
    yield* s.append("B", 0, ["e1"])
    const ex = yield* Effect.exit(s.sql`INSERT INTO events (stream, version, type) VALUES ('B', 1, 'dup')`)
    expect(Exit.isFailure(ex)).toBe(true)
    if (Exit.isFailure(ex)) expect(JSON.stringify(ex.cause)).toMatch(/UniqueViolation|ConstraintError/)
  })))

  it("outbox is written in the same transaction (rollback leaves none); relay reads in order by cursor; receiver inbox watermark acks only after commit and dedupes", () => run(d, Effect.gen(function*() {
    const s = yield* store
    const { sql } = s
    // rollback: no event, no outbox
    yield* Effect.exit(sql.withTransaction(Effect.andThen(s.append("C", 0, ["e1"]), Effect.fail("later"))))
    expect(yield* sql`SELECT * FROM outbox`).toHaveLength(0)
    yield* s.append("C", 0, ["e1", "e2", "e3"])
    yield* s.append("D", 0, ["d1"])
    yield* s.append("C", 3, ["e4"])
    // relay: read after cursor, in outbox id order
    const relay = (cursor: number) => sql<{ id: number; stream: string; version: number }>`SELECT id, stream, version FROM outbox WHERE id > ${cursor} ORDER BY id LIMIT 10`
    const batch = yield* relay(0)
    expect(batch.map((r) => `${r.stream}${r.version}`)).toEqual(["C1", "C2", "C3", "D1", "C4"])
    // receiver: inbox watermark per (stream)
    yield* sql`CREATE TABLE inbox (stream text primary key, last integer not null)`
    yield* sql`CREATE TABLE applied (stream text, version integer)`
    const receive = (stream: string, version: number) => sql.withTransaction(Effect.gen(function*() {
      const [w] = yield* sql<{ last: number }>`SELECT last FROM inbox WHERE stream=${stream}`
      const last = w ? Number(w.last) : 0
      if (version <= last) return "duplicate" as const
      if (version !== last + 1) return "gap" as const
      yield* sql`INSERT INTO applied VALUES (${stream}, ${version})`
      yield* sql`INSERT INTO inbox (stream, last) VALUES (${stream}, ${version}) ON CONFLICT (stream) DO UPDATE SET last = excluded.last`
      return "applied" as const
    }))
    const outcomes: string[] = []
    for (const r of batch) outcomes.push(yield* receive(r.stream, Number(r.version)))
    expect(outcomes).toEqual(Array(5).fill("applied"))
    // at-least-once redelivery (ack lost): duplicates skipped, a gap is detected not applied
    expect(yield* receive("C", 2)).toBe("duplicate")
    expect(yield* receive("C", 9)).toBe("gap")
    expect(yield* sql`SELECT * FROM applied`).toHaveLength(5)
    // ack only after commit: a failing apply leaves watermark unmoved so redelivery re-applies
    const failing = yield* Effect.exit(sql.withTransaction(Effect.andThen(receive("D", 2), Effect.fail("crash before ack"))))
    expect(Exit.isFailure(failing)).toBe(true)
    expect(yield* receive("D", 2)).toBe("applied")
  })))
})

describe("SPK-02-03 real multi-connection OCC on sqlite file (two SqliteClient instances)", () => {
  it("two connections racing on the same expectedVersion: loser gets BUSY or WrongExpectedVersion, never a gap or duplicate", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "spk-")), "es.db")
    const mk = () => SqliteClient.make({ filename: file, busyTimeout: 5000 })
    const result = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const c1 = yield* mk()
      const c2 = yield* mk()
      const s1 = yield* store.pipe(Effect.provideService(SqlClient.SqlClient, c1))
      const s2 = yield* store.pipe(Effect.provideService(SqlClient.SqlClient, c2))
      const attempt = (s: typeof s1, i: number) => s.append("X", 0, ["e" + i]).pipe(Effect.exit)
      const exits = yield* Effect.all([attempt(s1, 1), attempt(s2, 2), attempt(s1, 3), attempt(s2, 4)], { concurrency: 4 })
      const ok = exits.filter(Exit.isSuccess).length
      const rows = yield* c1<{ version: number }>`SELECT version FROM events WHERE stream='X'`
      return { ok, versions: rows.map((r) => Number(r.version)), failures: exits.filter(Exit.isFailure).map((e) => JSON.stringify(e.cause).slice(0, 120)) }
    }).pipe(Effect.provide(Reactivity.layer))) as Effect.Effect<any>)
    expect(result.ok).toBe(1)
    expect(result.versions).toEqual([1])
    console.log("[SPK-02-03 sqlite 2-conn failures]", result.failures)
  })
})
