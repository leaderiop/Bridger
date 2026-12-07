import { describe, it, expect } from "vitest"
import { Effect, Layer, Schema, Fiber } from "effect"
import { ClusterSchema, Entity } from "effect/cluster"
import { Rpc } from "effect/rpc"
import { Context } from "effect"
import { SqlClient } from "effect/sql"
import { boot, Cluster, multiRunnerLayer, sharedSql } from "./harness.ts"

const sleep = (ms: number) => Effect.sleep(ms)
const withSql = (sql: any) => Layer.provide(Layer.succeedContext(sql.ctx))

const Slow = Entity.make("Slow", [
  Rpc.make("volatile", { payload: { n: Schema.Number }, success: Schema.Number }).annotate(ClusterSchema.Persisted, false),
  Rpc.make("persisted", { payload: { key: Schema.String }, success: Schema.String, primaryKey: ({ key }) => key }).annotate(ClusterSchema.Persisted, true)
])
const slowHandlers = (ms: number, opts: any = {}) => Slow.toLayer({
  volatile: (r) => Effect.as(sleep(ms), r.payload.n),
  persisted: (r) => Effect.as(sleep(ms), r.payload.key)
}, opts)

const tag = (e: any) => e?._tag ?? String(e)

describe("failure modes", () => {
  it("SPK-01-09a: MailboxFull is provokable (capacity 1, handler busy, non-persisted) and surfaces as a typed error", async () => {
    const out = await Effect.runPromise(Effect.gen(function*() {
      const sql = yield* sharedSql("sqlite")
      const R = yield* boot(slowHandlers(1500, { mailboxCapacity: 1, concurrency: 1 }).pipe(Layer.provideMerge(multiRunnerLayer(34431, new Cluster())), withSql(sql)))
      const c = (yield* Slow.client.pipe(Effect.provide(R.ctx)))("e1")
      const fibers = []
      for (let i = 0; i < 5; i++) fibers.push(yield* c.volatile({ n: i }).pipe(Effect.exit, Effect.provide(R.ctx), Effect.forkChild))
      yield* sleep(300)
      const exits = yield* Effect.forEach(fibers, Fiber.join)
      yield* R.stop; yield* sql.close
      return exits.map((e: any) => (e._tag === "Success" ? "ok" : tag(e.cause?.reasons?.[0]?.error)))
    }))
    console.log("09a", JSON.stringify(out))
    expect(out).toContain("MailboxFull")
  }, 30_000)

  it("SPK-01-09b: duplicate persisted primaryKey while first is still in flight: AlreadyProcessingMessage or join?", async () => {
    const out = await Effect.runPromise(Effect.gen(function*() {
      const sql = yield* sharedSql("sqlite")
      const R = yield* boot(slowHandlers(1500).pipe(Layer.provideMerge(multiRunnerLayer(34431, new Cluster())), withSql(sql)))
      const c = (yield* Slow.client.pipe(Effect.provide(R.ctx)))("e1")
      const first = yield* c.persisted({ key: "k" }).pipe(Effect.exit, Effect.provide(R.ctx), Effect.forkChild)
      yield* sleep(400)
      const t = Date.now()
      const second = yield* c.persisted({ key: "k" }).pipe(Effect.exit, Effect.provide(R.ctx))
      const secondMs = Date.now() - t
      const firstExit = yield* Fiber.join(first)
      yield* R.stop; yield* sql.close
      const fmt = (e: any) => (e._tag === "Success" ? `ok:${e.value}` : tag(e.cause?.reasons?.[0]?.error))
      return { first: fmt(firstExit), second: fmt(second), secondMs }
    }))
    console.log("09b", JSON.stringify(out))
    // characterization: record whatever happens; the assertion below is that the caller gets a defined outcome and ran the body once
    expect(out.first).toBe("ok:k")
    expect(out.second).toBe("ok:k") // second sender joined and got the same reply; AlreadyProcessingMessage never reached the caller
    expect(out.secondMs).toBeGreaterThan(800) // it waited for the in-flight run
  }, 30_000)

  it("SPK-01-09c: sending non-persisted to an entity whose shard lives on another runner (Runners.layerNoop = no transport)", async () => {
    const out = await Effect.runPromise(Effect.gen(function*() {
      const sql = yield* sharedSql("sqlite")
      const cl = new Cluster()
      const A = yield* boot(slowHandlers(10).pipe(Layer.provideMerge(multiRunnerLayer(34431, cl)), withSql(sql)))
      const B = yield* boot(slowHandlers(10).pipe(Layer.provideMerge(multiRunnerLayer(34432, cl)), withSql(sql)))
      yield* sleep(2500)
      const clientB = yield* Slow.client.pipe(Effect.provide(B.ctx))
      const res: Record<string, string> = {}
      for (let i = 0; i < 10; i++) {
        const r = yield* clientB(`x${i}`).volatile({ n: i }).pipe(Effect.timeoutOption(1500), Effect.exit, Effect.provide(B.ctx))
        res[`x${i}`] = r._tag === "Success" ? (r.value._tag === "Some" ? "ok" : "timeout") : tag((r as any).cause?.reasons?.[0]?.error)
      }
      yield* A.stop; yield* B.stop; yield* sql.close
      return res
    }))
    console.log("09c", JSON.stringify(out))
    const vals = Object.values(out)
    expect(vals).toContain("ok")
    expect(vals).toContain("timeout") // remote-shard sends hang silently: EntityNotAssignedToRunner is retried inside the client, never surfaced
  }, 60_000)

  it("SPK-01-09d: entity type never registered on any runner: what does a persisted send do", async () => {
    const out = await Effect.runPromise(Effect.gen(function*() {
      const sql = yield* sharedSql("sqlite")
      const R = yield* boot(multiRunnerLayer(34431, new Cluster()).pipe(withSql(sql)))
      const c = (yield* Slow.client.pipe(Effect.provide(R.ctx)))("e1")
      const r = yield* c.persisted({ key: "orphan" }).pipe(Effect.timeoutOption(2000), Effect.exit, Effect.provide(R.ctx))
      const s = Context.get(sql.ctx, SqlClient.SqlClient)
      const row = yield* s`select count(*) as c from cluster_messages where processed = ${0}`
      yield* R.stop; yield* sql.close
      return { result: r._tag === "Success" ? (r.value._tag === "Some" ? "ok" : "timeout (message stored, never processed)") : tag((r as any).cause?.reasons?.[0]?.error), pending: Number((row as any)[0].c) }
    }))
    console.log("09d", JSON.stringify(out))
    expect(out.pending).toBe(1)
  }, 30_000)
})
