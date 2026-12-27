import { describe, it, expect } from "vitest"
import { Context, Effect, Layer } from "effect"
import { ClusterCron, MessageRetention } from "effect/cluster"
import { SqlClient } from "effect/sql"
import { boot, Cluster, multiRunnerLayer, sharedSql, Receipt } from "./harness.ts"

const sleep = (ms: number) => Effect.sleep(ms)

describe("MessageRetention", () => {
  it("SPK-01-08a: after retention a completed request+reply is deleted, and a re-send with the same primaryKey RUNS AGAIN (receipt expiry)", async () => {
    const out = await Effect.runPromise(Effect.gen(function*() {
      const sql = yield* sharedSql("sqlite")
      const s = Context.get(sql.ctx, SqlClient.SqlClient)
      let runs = 0
      const layer = Layer.merge(
        Receipt.toLayer({ claim: () => Effect.sync(() => ({ handled: ++runs })) }),
        MessageRetention.make({ entity: Receipt, retention: 1500, interval: 300 })
      ).pipe(Layer.provideMerge(multiRunnerLayer(34431, new Cluster())), Layer.provide(Layer.succeedContext(sql.ctx)))
      const R = yield* boot(layer)
      const c = (yield* Receipt.client.pipe(Effect.provide(R.ctx)))("t")
      const count = () => s`select count(*) as c from cluster_messages`.pipe(Effect.map((r: any) => Number(r[0].c)))
      const first = yield* c.claim({ key: "k", n: 1 }).pipe(Effect.provide(R.ctx))
      const dupWithin = yield* c.claim({ key: "k", n: 1 }).pipe(Effect.provide(R.ctx))
      const rowsBefore = yield* count()
      yield* sleep(2500)
      const rowsAfter = yield* count()
      const dupAfter = yield* c.claim({ key: "k", n: 1 }).pipe(Effect.provide(R.ctx))
      yield* R.stop; yield* sql.close
      return { first, dupWithin, dupAfter, rowsBefore, rowsAfter, runs }
    }))
    console.log("08a", JSON.stringify(out))
    expect(out.dupWithin).toEqual({ handled: 1 })
    expect(out.rowsBefore).toBeGreaterThan(0)
    expect(out.rowsAfter).toBe(0)
    expect(out.dupAfter).toEqual({ handled: 2 }) // handler ran again: dedupe window == retention
    expect(out.runs).toBe(2)
  }, 30_000)

  it("SPK-01-08b: ClusterCron does not expose its entity, so MessageRetention cannot be pointed at it (docs: must not be)", () => {
    expect(Object.keys(ClusterCron).sort()).toEqual(["CronSchedule", "CurrentScheduledTime", "make"]) // no entity export, no pause/resume/status API
  })
})
