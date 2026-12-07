// @ts-nocheck -- spike: loose typing around Effect layer plumbing; behaviour is what is asserted
import { describe, it, expect } from "vitest"
import { Effect, Exit, Fiber, Queue, Context, Layer } from "effect"
import { SqlClient } from "effect/sql"
import * as Statement from "effect/sql/Statement"
import * as PgliteClient from "@effect/sql-pglite/PgliteClient"
import * as PgClient from "@effect/sql-pg/PgClient"
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient"
import { dialects, run } from "./util.ts"

describe("SPK-02-08 dialect matrix", () => {
  it("sqlite-node and pglite usable in-process (driver names); real @effect/sql-pg imports but needs a server; d1 package not installed", async () => {
    const drivers: string[] = []
    for (const d of dialects) await run(d, Effect.gen(function*() { drivers.push((yield* SqlClient.SqlClient).driver) }) as any)
    console.log("[SPK-02-08] drivers", drivers)
    expect(drivers).toHaveLength(2)
    expect(typeof PgClient.layer).toBe("function")
    // pg without a server: connection attempt must fail fast with a typed SqlError (we use a closed port)
    const ex = await Effect.runPromiseExit(Effect.scoped(Effect.gen(function*() {
      const c = yield* PgClient.make({ host: "127.0.0.1", port: 1, connectTimeout: "1 second" } as any)
      return yield* c`SELECT 1`
    }) as Effect.Effect<any, any, never>).pipe(Effect.provide(Layer.empty)) as any)
    expect(Exit.isFailure(ex as any)).toBe(true)
    // d1
    const d1 = await import("@effect/sql-d1").then(() => "installed", () => "not-installed")
    expect(d1).toBe("not-installed")
  })

  it("PGlite LISTEN/NOTIFY works (desired-state push): listener receives payload; notify inside tx is delivered at commit only", async () => {
    const got = await Effect.runPromise(Effect.provide(Effect.scoped(Effect.gen(function*() {
      const c = yield* PgliteClient.PgliteClient
      const q = yield* c.listen("desired_state")
      yield* c.notify("desired_state", "v1")
      const first = yield* Queue.take(q).pipe(Effect.timeout("2 seconds"))
      // rolled back tx: NOTIFY (pg_notify via SQL) never delivered; committed one is
      yield* Effect.exit(c.withTransaction(Effect.andThen(c`SELECT pg_notify('desired_state', 'rolled-back')`, Effect.fail("x"))))
      yield* c.withTransaction(c`SELECT pg_notify('desired_state', 'v2')`)
      const second = yield* Queue.take(q).pipe(Effect.timeout("2 seconds"))
      return [first, second]
    })), PgliteClient.layer({})) as Effect.Effect<any>)
    console.log("[SPK-02-08] notifications", JSON.stringify(got))
    expect(got[0].payload ?? got[0]).toBe("v1")
    expect(got[1].payload ?? got[1]).toBe("v2")
  })

  it("SqlClient has no LISTEN on sqlite (single-process only; poll the outbox / use reactive keys)", async () => {
    await run("sqlite", Effect.gen(function*() {
      const c: any = yield* SqlClient.SqlClient
      expect(c.listen).toBeUndefined()
    }))
  })
})

for (const d of dialects) describe(`SPK-02-08 transaction hooks [${d}]`, () => {
  it("afterCommit runs after commit only (use for relay nudge / bus ack); never on rollback", () => run(d, Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const log: string[] = []
    yield* Effect.exit(sql.withTransaction(Effect.andThen(sql.afterCommit(Effect.sync(() => { log.push("rolledback-hook") })), Effect.fail("x"))))
    yield* sql.withTransaction(sql.afterCommit(Effect.sync(() => { log.push("committed-hook") })))
    expect(log).toEqual(["committed-hook"])
  })))
})

describe("SPK-02-09 multi-tenant hooks", () => {
  it("Statement.CurrentTransformer sees every statement + the fiber (tenant could be read from fiber context); no built-in tenant filter, schema-per-tenant or RLS helper", () => run("sqlite", Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const seen: string[] = []
    const tr: Statement.Transformer = (self) => Effect.sync(() => { seen.push(self.compile()[0]); return self })
    yield* Effect.provideService(Effect.andThen(sql`CREATE TABLE t (id integer)`, sql`SELECT * FROM t`), Statement.CurrentTransformer, tr)
    expect(seen).toEqual(["CREATE TABLE t (id integer)", "SELECT * FROM t"])
    // can rewrite: wrap into a tenant-scoped select
    const rewrite: Statement.Transformer = (self, s) => Effect.succeed(s`SELECT * FROM (${s.literal(self.compile()[0])}) WHERE 1 = 1` as any)
    const out = yield* Effect.provideService(sql`SELECT 1 as one`, Statement.CurrentTransformer, rewrite)
    expect(Number((out as any)[0].one)).toBe(1)
  })))

  it("schema-per-tenant on pglite: SET search_path inside a transaction isolates identical table names (manual, per-tx)", () => run("pglite", Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    yield* sql`CREATE SCHEMA t1`; yield* sql`CREATE SCHEMA t2`
    yield* sql`CREATE TABLE t1.items (n int)`; yield* sql`CREATE TABLE t2.items (n int)`
    const inTenant = <A, E, R>(t: string, e: Effect.Effect<A, E, R>) => sql.withTransaction(Effect.andThen(sql`SELECT set_config('search_path', ${t}, true)`, e))
    yield* inTenant("t1", sql`INSERT INTO items VALUES (1)`)
    yield* inTenant("t2", sql`INSERT INTO items VALUES (2)`)
    expect((yield* inTenant("t1", sql<{ n: number }>`SELECT n FROM items`)).map((r) => r.n)).toEqual([1])
    expect((yield* inTenant("t2", sql<{ n: number }>`SELECT n FROM items`)).map((r) => r.n)).toEqual([2])
  })))
})
