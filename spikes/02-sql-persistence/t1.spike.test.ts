import { describe, it, expect } from "vitest"
import { Effect, Exit, Fiber, Deferred } from "effect"
import { SqlClient } from "effect/sql"
import { dialects, run } from "./util.ts"

for (const d of dialects) describe(`SPK-02-01 withTransaction [${d}]`, () => {
  const setup = Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    yield* sql`CREATE TABLE t (id integer primary key, v text)`
    return sql
  })
  const count = (sql: SqlClient.SqlClient) => sql<{ n: number }>`SELECT count(*) as n FROM t`.pipe(Effect.map((r) => Number(r[0].n)))

  it("commit, rollback on failure, rollback on interruption", () => run(d, Effect.gen(function*() {
    const sql = yield* setup
    yield* sql.withTransaction(sql`INSERT INTO t VALUES (1, 'a')`)
    expect(yield* count(sql)).toBe(1)
    const ex = yield* Effect.exit(sql.withTransaction(Effect.andThen(sql`INSERT INTO t VALUES (2, 'b')`, Effect.fail("boom"))))
    expect(Exit.isFailure(ex)).toBe(true)
    expect(yield* count(sql)).toBe(1)
    // defect rolls back too
    yield* Effect.exit(sql.withTransaction(Effect.andThen(sql`INSERT INTO t VALUES (3, 'c')`, Effect.die("x"))))
    expect(yield* count(sql)).toBe(1)
    // interruption: insert, then hang, interrupt
    const started = yield* Deferred.make<void>()
    const f = yield* Effect.forkChild(sql.withTransaction(Effect.andThen(sql`INSERT INTO t VALUES (4, 'd')`, Effect.andThen(Deferred.succeed(started, undefined), Effect.never))))
    yield* Deferred.await(started)
    yield* Fiber.interrupt(f)
    expect(yield* count(sql)).toBe(1)
    // connection still usable after interruption
    yield* sql.withTransaction(sql`INSERT INTO t VALUES (5, 'e')`)
    expect(yield* count(sql)).toBe(2)
  })))

  it("nested withTransaction uses savepoints: inner failure rolls back only inner when caught", () => run(d, Effect.gen(function*() {
    const sql = yield* setup
    yield* sql.withTransaction(Effect.gen(function*() {
      yield* sql`INSERT INTO t VALUES (1, 'outer')`
      yield* Effect.exit(sql.withTransaction(Effect.andThen(sql`INSERT INTO t VALUES (2, 'inner')`, Effect.fail("x"))))
      yield* sql.withTransaction(sql`INSERT INTO t VALUES (3, 'inner-ok')`)
    }))
    const rows = yield* sql<{ id: number }>`SELECT id FROM t ORDER BY id`
    expect(rows.map((r) => Number(r.id))).toEqual([1, 3])
    // outer failure rolls back committed inner savepoint too
    yield* Effect.exit(sql.withTransaction(Effect.andThen(sql.withTransaction(sql`INSERT INTO t VALUES (9, 'z')`), Effect.fail("late"))))
    expect(yield* count(sql)).toBe(2)
  })))

  it("concurrent fibers serialize: each transaction is isolated on its own connection slot, no interleaving", () => run(d, Effect.gen(function*() {
    const sql = yield* setup
    yield* sql`CREATE TABLE c (n integer)`
    yield* sql`INSERT INTO c VALUES (0)`
    // read-modify-write with a yield between: lost update would show if txns interleaved
    const inc = sql.withTransaction(Effect.gen(function*() {
      const [r] = yield* sql<{ n: number }>`SELECT n FROM c`
      yield* Effect.sleep("2 millis")
      yield* sql`UPDATE c SET n = ${Number(r.n) + 1}`
    }))
    yield* Effect.all(Array.from({ length: 10 }, () => inc), { concurrency: 10 })
    const [r] = yield* sql<{ n: number }>`SELECT n FROM c`
    expect(Number(r.n)).toBe(10) // single connection + transaction mutex => serialized
  })))
})
