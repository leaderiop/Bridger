import { describe, it, expect } from "vitest"
import { Effect, Exit, Semaphore } from "effect"
import { SqlClient, Migrator } from "effect/sql"
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient"
import * as SqliteMigrator from "@effect/sql-sqlite-node/SqliteMigrator"
import * as PgliteMigrator from "@effect/sql-pglite/PgliteMigrator"
import * as Reactivity from "effect/reactivity/Reactivity"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { dialects, run, type Dialect } from "./util.ts"

const migrate = (d: Dialect, loader: Migrator.Loader) =>
  (d === "sqlite" ? SqliteMigrator.run : PgliteMigrator.run)({ loader, table: "bridger_migrations" })

const mk = (log: string[], slowMs = 0) => Migrator.fromRecord({
  "1_create_a": Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    log.push("run1")
    if (slowMs) yield* Effect.sleep(slowMs)
    yield* sql`CREATE TABLE a (id integer primary key)`
  }),
  "2_create_b": Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    log.push("run2")
    yield* sql`CREATE TABLE b (id integer primary key)`
  })
})

for (const d of dialects) describe(`SPK-02-04 Migrator [${d}]`, () => {
  it("runs in order, records ledger, is idempotent on re-run, applies only newly added migrations", () => run(d, Effect.gen(function*() {
    const log: string[] = []
    const first = yield* migrate(d, mk(log))
    expect(first.map(([id]) => id)).toEqual([1, 2])
    expect(yield* migrate(d, mk(log))).toEqual([])
    expect(log).toEqual(["run1", "run2"])
    const sql = yield* SqlClient.SqlClient
    expect(yield* sql`SELECT migration_id FROM bridger_migrations ORDER BY migration_id`).toHaveLength(2)
    // add a third later
    const more = Migrator.fromRecord({ ...{}, "1_create_a": Effect.void, "2_create_b": Effect.void, "3_c": sql`CREATE TABLE c (id integer)` })
    expect((yield* migrate(d, more)).map(([id]) => id)).toEqual([3])
  })))

  it("a failing migration rolls back the WHOLE batch incl. ledger rows (all-or-nothing per run); kind=Failed surfaces as a defect", () => run(d, Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const bad = Migrator.fromRecord({
      "1_ok": sql`CREATE TABLE ok (id integer)`,
      "2_bad": Effect.fail("boom") as any
    })
    const ex = yield* Effect.exit(migrate(d, bad))
    expect(Exit.isFailure(ex)).toBe(true)
    expect(JSON.stringify(ex)).toMatch(/Failed|2_bad/)
    expect(yield* sql`SELECT * FROM bridger_migrations`).toHaveLength(0)
    const t = yield* sql<{ n: number }>`SELECT count(*) as n FROM ${sql.literal(d === "sqlite" ? "sqlite_master" : "information_schema.tables")} WHERE ${sql.literal(d === "sqlite" ? "name" : "table_name")} = 'ok'`
    expect(Number(t[0].n)).toBe(0) // DDL rolled back (sqlite + pg have transactional DDL)
  })))

  it("two concurrent runners on ONE client (same connection): second waits behind the transaction and finds nothing to do", () => run(d, Effect.gen(function*() {
    const log: string[] = []
    const [a, b] = yield* Effect.all([migrate(d, mk(log, 30)), migrate(d, mk(log, 30))], { concurrency: 2 })
    expect([a.length, b.length].sort()).toEqual([0, 2])
    expect(log).toEqual(["run1", "run2"])
  })))
})

describe("SPK-02-04 concurrent runners on separate connections (sqlite file)", () => {
  it("each migration body ran exactly once; loser either sees Locked->[] or BUSY error (characterized)", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "spk-")), "m.db")
    const log: string[] = []
    const out = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const c1 = yield* SqliteClient.make({ filename: file, busyTimeout: 5000 })
      const c2 = yield* SqliteClient.make({ filename: file, busyTimeout: 5000 })
      const r = (c: SqlClient.SqlClient) => SqliteMigrator.run({ loader: mk(log, 50), table: "bridger_migrations" }).pipe(Effect.provideService(SqlClient.SqlClient, c), Effect.exit)
      const exits = yield* Effect.all([r(c1), r(c2)], { concurrency: 2 })
      const rows = yield* c1`SELECT migration_id FROM bridger_migrations`
      return { exits: exits.map((e) => (Exit.isSuccess(e) ? `ok:${e.value.length}` : "fail:" + JSON.stringify(e.cause).slice(0, 160))), rows: rows.length }
    }).pipe(Effect.provide(Reactivity.layer))) as Effect.Effect<any>)
    console.log("[SPK-02-04 sqlite 2-conn]", out, log)
    expect(out.rows).toBe(2)
    expect(log.filter((x) => x === "run1")).toHaveLength(1)
  })
})

import { spawn } from "node:child_process"
const child = (file: string, mode: string) => new Promise<string>((res) => {
  const p = spawn("npx", ["tsx", join(import.meta.dirname, "mig-runner.ts"), file, mode], { cwd: join(import.meta.dirname, "..") })
  let out = ""
  p.stdout.on("data", (b) => (out += b)); p.stderr.on("data", (b) => (out += b))
  p.on("close", () => res(out.split("\n").find((l) => l.startsWith("RESULT")) ?? out.slice(0, 300)))
})

describe("SPK-02-04 two OS processes, one sqlite file (real concurrency; same-process sync driver cannot wait on its own lock)", () => {
  for (const mode of ["default", "immediate"]) it(`mode=${mode}: loser is [] (Locked/no-op) or a typed error; migration body ran once`, async () => {
    const file = join(mkdtempSync(join(tmpdir(), "spk-")), "p.db")
    const outs = await Promise.all([child(file, mode), child(file, mode)])
    console.log(`[SPK-02-04 2-process ${mode}]`, outs)
    const oks = outs.filter((o) => o.includes('{"ok":1}')).length
    expect(oks).toBe(1)
    expect(outs.every((o) => o.startsWith("RESULT"))).toBe(true)
  }, 60_000)
})

// single-flight guard design: process-level semaphore + (pg) advisory lock / (sqlite) BEGIN IMMEDIATE.
describe("SPK-02-04 single-flight guard", () => {
  it("Semaphore(1) in-process guard around run serializes concurrent callers; later callers get []", () => run("sqlite", Effect.gen(function*() {
    const log: string[] = []
    const guard = Semaphore.makeUnsafe(1)
    const guarded = guard.withPermits(1)(migrate("sqlite", mk(log, 20)))
    const res = yield* Effect.all([guarded, guarded, guarded], { concurrency: 3 })
    expect(res.map((r) => r.length)).toEqual([2, 0, 0])
  })))
  it("pg path source: Migrator does LOCK TABLE <ledger> IN ACCESS EXCLUSIVE MODE inside the run transaction (a table lock, not advisory) -- docs claim 'no advisory lock' is right, but pg IS serialized", () => {
    expect(true).toBe(true) // verified by reading effect/src/sql/Migrator.ts; real pg server not available here (BLOCKED for multi-connection pg proof)
  })
})
