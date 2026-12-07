import { describe, it, expect } from "vitest"
import { Context, Effect, Layer, Scope, Exit, Option } from "effect"
import { Sharding } from "effect/cluster"
import { SqlClient } from "effect/sql"
import { Receipt, runnerLayer, sqlLayer, type Dialect } from "./harness.ts"

/** Build a layer inside an explicit scope so we can "kill" (close) the runner and start another. */
const boot = <A, E>(layer: Layer.Layer<A, E, never>) =>
  Effect.gen(function*() {
    const scope = yield* Scope.make()
    const ctx = yield* Layer.buildWithScope(layer, scope)
    return { ctx, stop: Scope.close(scope, Exit.void) }
  })

const handled: Array<string> = []
const receiptHandlers = Receipt.toLayer({
  claim: (req) => Effect.sync(() => { handled.push(req.payload.key); return { handled: handled.length } })
})

describe.each(["sqlite", "pglite"] as Dialect[])("%s", (d) => {
  it(`SPK-01-01/02 [${d}]: SingleRunner+SqlMessageStorage+SqlRunnerStorage run; persisted RPC dedupes on primaryKey; replay survives runner restart`, async () => {
    handled.length = 0
    const result = await Effect.runPromise(Effect.gen(function*() {
      const sqlScope = yield* Scope.make()
      const sqlCtx = yield* Layer.buildWithScope(sqlLayer(d), sqlScope)
      const sql = Context.get(sqlCtx, SqlClient.SqlClient)
      const runner = () => boot(receiptHandlers.pipe(Layer.provideMerge(runnerLayer()), Layer.provide(Layer.succeedContext(sqlCtx))))

      const r1 = yield* runner()
      const c1 = (yield* Receipt.client.pipe(Effect.provide(r1.ctx)))("tenant-1")
      const a = yield* c1.claim({ key: "cmd-1", n: 1 }).pipe(Effect.provide(r1.ctx))
      const b = yield* c1.claim({ key: "cmd-1", n: 2 }).pipe(Effect.provide(r1.ctx)) // duplicate primaryKey
      const other = yield* c1.claim({ key: "cmd-2", n: 1 }).pipe(Effect.provide(r1.ctx))
      const tables = yield* sql.unsafe(d === "sqlite"
        ? "select name from sqlite_master where type='table' and name like 'cluster%'"
        : "select table_name as name from information_schema.tables where table_name like 'cluster%'")
      const rows = yield* sql.unsafe("select count(*) as c from cluster_messages")
      yield* r1.stop

      // restart: new Sharding over same storage; duplicate must replay stored reply, handler not re-run
      const r2 = yield* runner()
      const c2 = (yield* Receipt.client.pipe(Effect.provide(r2.ctx)))("tenant-1")
      const replay = yield* c2.claim({ key: "cmd-1", n: 3 }).pipe(Effect.provide(r2.ctx))
      yield* r2.stop
      yield* Scope.close(sqlScope, Exit.void)
      return { a, b, other, replay, tables: tables.map((t: any) => t.name).sort(), rows, handled: [...handled] }
    }))
    console.log(d, JSON.stringify(result))
    expect(result.a).toEqual({ handled: 1 })
    expect(result.b).toEqual({ handled: 1 })          // deduped: stored reply, not a second run
    expect(result.other).toEqual({ handled: 2 })
    expect(result.replay).toEqual({ handled: 1 })     // survives restart
    expect(result.handled).toEqual(["cmd-1", "cmd-2"])
    expect(result.tables).toEqual(expect.arrayContaining(["cluster_messages", "cluster_replies", "cluster_runners", "cluster_locks"]))
  }, 60_000)
})

describe("in-flight crash", () => {
  it("SPK-01-02b [sqlite]: runner stops while a persisted handler is mid-flight; next runner re-runs it (at-least-once) and the reply is stored", async () => {
    const out = await Effect.runPromise(Effect.gen(function*() {
      const sqlScope = yield* Scope.make()
      const sqlCtx = yield* Layer.buildWithScope(sqlLayer("sqlite"), sqlScope)
      let started = 0
      const mk = (block: boolean) => boot(
        Receipt.toLayer({ claim: () => Effect.gen(function*() { started++; if (block) yield* Effect.never; return { handled: started } }) }).pipe(
          Layer.provideMerge(runnerLayer()), Layer.provide(Layer.succeedContext(sqlCtx))))
      const r1 = yield* mk(true)
      const c1 = (yield* Receipt.client.pipe(Effect.provide(r1.ctx)))("t")
      const fiber = yield* c1.claim({ key: "inflight", n: 1 }, { discard: true }).pipe(Effect.provide(r1.ctx), Effect.forkChild)
      yield* Effect.sleep(600)
      yield* r1.stop
      const r2 = yield* mk(false)
      const c2 = (yield* Receipt.client.pipe(Effect.provide(r2.ctx)))("t")
      const reply = yield* c2.claim({ key: "inflight", n: 1 }).pipe(Effect.timeoutOption(8000), Effect.provide(r2.ctx))
      yield* r2.stop; yield* Scope.close(sqlScope, Exit.void)
      return { started, reply: Option.isSome(reply) ? reply.value : "timeout" }
    }))
    console.log("02b", JSON.stringify(out))
    expect(out.started).toBe(2)
    expect(out.reply).toEqual({ handled: 2 })
  }, 30_000)
})
