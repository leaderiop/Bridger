// @ts-nocheck spike: loosely typed Effect environments, runtime behaviour is what is asserted
import { describe, it, expect } from "vitest"
import { Context, Effect, Layer, Scope, Exit, Schema, Option } from "effect"
import { ClusterSchema, Entity } from "effect/cluster"
import { Rpc } from "effect/rpc"
import { SqlClient } from "effect/sql"
import { runnerLayer, sqlLayer, type Dialect } from "./harness.ts"

class Boom extends Schema.TaggedError<Boom>()("Boom", { why: Schema.String }) {}

const Tx = Entity.make("TxEntity", [
  Rpc.make("post", {
    payload: { key: Schema.String, mode: Schema.Literals(["ok", "fail", "die"]) },
    success: Schema.String,
    error: Boom,
    primaryKey: ({ key }) => key
  }).annotate(ClusterSchema.Persisted, true).annotate(ClusterSchema.WithTransaction, true),
  Rpc.make("plain", {
    payload: { key: Schema.String },
    success: Schema.String,
    primaryKey: ({ key }) => key
  }).annotate(ClusterSchema.Persisted, true)
])

const run = <A>(d: Dialect, f: (sql: SqlClient.SqlClient, boot: (attempts: { n: number }) => Effect.Effect<any, any, any>) => Effect.Effect<A, any, any>) =>
  Effect.runPromise(Effect.gen(function*() {
    const sqlScope = yield* Scope.make()
    const sqlCtx = yield* Layer.buildWithScope(sqlLayer(d), sqlScope)
    const sql = Context.get(sqlCtx, SqlClient.SqlClient)
    yield* sql.unsafe("create table biz (k text primary key, v text)")
    const attempts = { n: 0 }
    const handlers = Tx.toLayer(Effect.gen(function*() {
      const s = yield* SqlClient.SqlClient
      return {
        post: (req: any) => Effect.gen(function*() {
          attempts.n++
          yield* s`insert into biz (k, v) values (${req.payload.key}, ${"written"})`
          if (req.payload.mode === "fail") return yield* Effect.fail(new Boom({ why: "nope" }))
          if (req.payload.mode === "die") return yield* Effect.die("kaboom")
          return "done"
        }),
        plain: (req: any) => Effect.gen(function*() {
          yield* s`insert into biz (k, v) values (${req.payload.key}, ${"written"})`
          return yield* Effect.die("kaboom")
        })
      } as any
    }), { defectRetryPolicy: (undefined as any) })
    const layer = handlers.pipe(Layer.provideMerge(runnerLayer()), Layer.provide(Layer.succeedContext(sqlCtx)))
    const rscope = yield* Scope.make()
    const ctx = yield* Layer.buildWithScope(layer, rscope)
    const out = yield* f(sql, () => Effect.void).pipe(Effect.provide(ctx), Effect.provideService(SqlClient.SqlClient, sql))
    yield* Scope.close(rscope, Exit.void)
    yield* Scope.close(sqlScope, Exit.void)
    return { out, attempts }
  }))

const count = (sql: SqlClient.SqlClient, k: string) =>
  sql`select count(*) as c from biz where k = ${k}`.pipe(Effect.map((r: any) => Number(r[0].c)))

describe.each(["sqlite", "pglite"] as Dialect[])("%s", (d) => {
  it(`SPK-01-03a [${d}]: WithTransaction handler: business write + reply commit together; typed failure rolls the business write back`, async () => {
    const { out } = await run(d, (sql) => Effect.gen(function*() {
      const c = (yield* Tx.client)("t1")
      const ok = yield* c.post({ key: "ok", mode: "ok" })
      const failed = yield* c.post({ key: "fail", mode: "fail" }).pipe(Effect.flip)
      // duplicate of the failed key replays the stored failure
      const failedAgain = yield* c.post({ key: "fail", mode: "ok" }).pipe(Effect.flip)
      return { ok, failed: failed._tag, failedAgain: failedAgain._tag, okRows: yield* count(sql, "ok"), failRows: yield* count(sql, "fail") }
    }))
    console.log(d, "03a", JSON.stringify(out))
    expect(out).toEqual({ ok: "done", failed: "Boom", failedAgain: "Boom", okRows: 1, failRows: 0 })
  })

  it(`SPK-01-03b [${d}]: defect inside WithTransaction handler rolls business write back; what does the caller see`, async () => {
    const { out, attempts } = await run(d, (sql) => Effect.gen(function*() {
      const c = (yield* Tx.client)("t2")
      const r = yield* c.post({ key: "die", mode: "die" }).pipe(Effect.timeoutOption(1500), Effect.exit)
      return { exit: Exit.isSuccess(r) ? (Option.isNone(r.value) ? "timeout(no reply, retrying)" : "value") : "failure", rows: yield* count(sql, "die") }
    }))
    console.log(d, "03b", JSON.stringify(out), attempts)
    expect(out.rows).toBe(0)
    expect(attempts.n).toBeGreaterThan(0)
  })

  it(`SPK-01-03c [${d}]: control, NON-transactional persisted handler that dies leaves the business write committed`, async () => {
    const { out } = await run(d, (sql) => Effect.gen(function*() {
      const c = (yield* Tx.client)("t3")
      yield* c.plain({ key: "plain" }).pipe(Effect.timeoutOption(1500), Effect.exit)
      return { rows: yield* count(sql, "plain") }
    }))
    console.log(d, "03c", JSON.stringify(out))
    expect(out.rows).toBeGreaterThanOrEqual(1)
  })

  it(`SPK-01-03d [${d}]: caller-side outer sql.withTransaction: message enqueue joins it (commit and rollback)`, async () => {
    const { out } = await run(d, (sql) => Effect.gen(function*() {
      const c = (yield* Tx.client)("t4")
      yield* c.post({ key: "warm", mode: "ok" }) // wait for runner registration
      // rollback: business write + discard-send, then fail
      yield* sql.withTransaction(Effect.gen(function*() {
        yield* sql`insert into biz (k, v) values ('outer-rb', 'x')`
        yield* c.post({ key: "outer-rb-msg", mode: "ok" }, { discard: true })
        return yield* Effect.fail("abort")
      })).pipe(Effect.ignore)
      const msgsAfterRb = yield* sql`select count(*) as c from cluster_messages where message_id like '%outer-rb-msg'`
      // commit
      yield* sql.withTransaction(Effect.gen(function*() {
        yield* sql`insert into biz (k, v) values ('outer-ok', 'x')`
        yield* c.post({ key: "outer-ok-msg", mode: "ok" }, { discard: true })
      }))
      const msgsAfterOk = yield* sql`select count(*) as c from cluster_messages where message_id like '%outer-ok-msg'`
      yield* Effect.sleep(600) // let the runner poll and process the committed message
      const bizAfter = yield* count(sql, 'outer-ok-msg')
      return { rbBiz: yield* count(sql, "outer-rb"), rbMsg: Number((msgsAfterRb as any)[0].c), okBiz: yield* count(sql, "outer-ok"), okMsg: Number((msgsAfterOk as any)[0].c), handledAfterCommit: bizAfter, rbHandled: yield* count(sql, 'outer-rb-msg') }
    }))
    console.log(d, "03d", JSON.stringify(out))
    expect(out).toEqual({ rbBiz: 0, rbMsg: 0, okBiz: 1, okMsg: 1, handledAfterCommit: 1, rbHandled: 0 })
  })
})
