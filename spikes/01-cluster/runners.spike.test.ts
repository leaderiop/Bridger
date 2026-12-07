import { describe, it, expect } from "vitest"
import { Context, Effect, Layer, Schema, Exit } from "effect"
import { ClusterSchema, Entity, Singleton } from "effect/cluster"
import { Rpc } from "effect/rpc"
import { boot, Cluster, multiRunnerLayer, sharedSql } from "./harness.ts"

const Who = Entity.make("Who", [
  Rpc.make("ping", { payload: { key: Schema.String }, success: Schema.String, primaryKey: ({ key }) => key })
    .annotate(ClusterSchema.Persisted, true)
])
const whoLayer = (name: string, log: Array<string>) =>
  Who.toLayer({ ping: (r) => Effect.sync(() => { log.push(`${name}:${r.payload.key}`); return name }) })

const sleep = (ms: number) => Effect.sleep(ms)
const until = <A>(f: () => A | undefined, ms = 15_000) => Effect.gen(function*() {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) { const v = f(); if (v !== undefined) return { v, ms: Date.now() - t0 }; yield* sleep(50) }
  return undefined
})

describe("two runners over shared SQLite", () => {
  it("SPK-01-07: shards split across two runners; hard-killed runner's shards move to the survivor; time to takeover", async () => {
    const out = await Effect.runPromise(Effect.gen(function*() {
      const sql = yield* sharedSql("sqlite")
      const cluster = new Cluster()
      const log: Array<string> = []
      const A = yield* boot(whoLayer("A", log).pipe(Layer.provideMerge(multiRunnerLayer(34431, cluster)), Layer.provide(Layer.succeedContext(sql.ctx))))
      const B = yield* boot(whoLayer("B", log).pipe(Layer.provideMerge(multiRunnerLayer(34432, cluster)), Layer.provide(Layer.succeedContext(sql.ctx))))
      yield* sleep(2500) // let assignments settle
      const clientB = (yield* Who.client.pipe(Effect.provide(B.ctx)))
      const owners = new Map<string, string>()
      for (let i = 0; i < 12; i++) owners.set(`e${i}`, yield* clientB(`e${i}`).ping({ key: `k1-${i}` }).pipe(Effect.provide(B.ctx)))
      const before = { A: [...owners.values()].filter((x) => x === "A").length, B: [...owners.values()].filter((x) => x === "B").length }

      // SIGKILL runner A: no unregister, no lock release, health probe says dead
      cluster.kill(34431)
      const t0 = Date.now()
      yield* A.stop
      // entities previously owned by A: re-send with new primaryKeys; they can only complete once B owns the shards
      const aEntities = [...owners].filter(([, o]) => o === "A").map(([e]) => e)
      let takeoverMs: number | undefined
      const after: Array<string> = []
      for (const e of aEntities) {
        const r = yield* clientB(e).ping({ key: `k2-${e}` }).pipe(Effect.timeoutOption(20_000), Effect.provide(B.ctx))
        if (r._tag === "Some") { after.push(r.value); takeoverMs = Date.now() - t0 }
      }
      yield* B.stop
      yield* sql.close
      return { before, killedEntities: aEntities.length, after, takeoverMs, log }
    }), { })
    console.log("07", JSON.stringify(out))
    expect(out.before.A).toBeGreaterThan(0)
    expect(out.before.B).toBeGreaterThan(0)
    expect(out.after.every((x) => x === "B")).toBe(true)
    expect(out.after.length).toBe(out.killedEntities)
  }, 90_000)
})
