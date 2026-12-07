// @ts-nocheck spike: loosely typed Effect environments, runtime behaviour is what is asserted
import { describe, it, expect } from "vitest"
import { Effect, Layer, Option, Schema, Exit } from "effect"
import { ClusterWorkflowEngine } from "effect/cluster"
import { Activity, DurableClock, DurableDeferred, Workflow } from "effect/workflow"
import { boot, Cluster, multiRunnerLayer, sharedSql } from "./harness.ts"

const sleep = (ms: number) => Effect.sleep(ms)
const cfg = { availableShardGroups: ["default", "workflow"], assignedShardGroups: ["default", "workflow"] }

const mkWorkflow = (tag: string) => Workflow.make(tag, { payload: { id: Schema.String }, success: Schema.String, idempotencyKey: ({ id }) => id })
const Gate = DurableDeferred.make("gate", { success: Schema.String })

describe("Workflow on ClusterWorkflowEngine (SQLite storage)", () => {
  it("SPK-01-06a: Activity memoized across restart; DurableClock survives downtime; DurableDeferred resumes; body replays", async () => {
    const out = await Effect.runPromise(Effect.gen(function*() {
      const WF = mkWorkflow("Wf")
      const sql = yield* sharedSql("sqlite")
      const c = { body: 0, step1: 0, step2: 0, inner: 0 }
      const step1 = Activity.make({ name: "step1", success: Schema.Number, execute: Effect.sync(() => ++c.step1) })
      const step2 = Activity.make({ name: "step2", success: Schema.Number, execute: Effect.sync(() => ++c.step2) })
      const handler = WF.toLayer((payload, _executionId) => Effect.gen(function*() {
        c.body++
        const a = yield* step1
        yield* DurableClock.sleep({ name: "nap", duration: "3 seconds", inMemoryThreshold: 0 })
        const g = yield* DurableDeferred.await(Gate)
        const b = yield* step2
        return `${payload.id}:${a}:${b}:${g}`
      }))
      const mk = () => boot(handler.pipe(Layer.provideMerge(ClusterWorkflowEngine.layer), Layer.provideMerge(multiRunnerLayer(34431, new Cluster(), cfg)), Layer.provide(Layer.succeedContext(sql.ctx))))
      const poll = (ctx: any, id: string, tag: string, ms = 12_000) => Effect.gen(function*() {
        const t0 = Date.now()
        while (Date.now() - t0 < ms) {
          const r = yield* WF.poll(id).pipe(Effect.provide(ctx))
          if (Option.isSome(r) && r.value._tag === tag) return r.value
          yield* sleep(100)
        }
        return null
      })
      const r1 = yield* mk()
      const executionId = yield* WF.execute({ id: "w1" }, { discard: true }).pipe(Effect.provide(r1.ctx))
      const s1 = yield* poll(r1.ctx, executionId, "Suspended")
      const afterFirst = { ...c }
      yield* r1.stop
      yield* sleep(3500) // downtime longer than the 3s durable clock
      const r2 = yield* mk()
      // wake clock fires, workflow reaches the gate and suspends again
      yield* sleep(1500)
      yield* DurableDeferred.succeed(Gate, { token: DurableDeferred.tokenFromExecutionId(Gate, { workflow: WF, executionId }), value: "go" }).pipe(Effect.provide(r2.ctx))
      const done = yield* poll(r2.ctx, executionId, "Complete")
      // re-execute with same idempotency key after completion: returns stored result, no re-run
      const again = yield* WF.execute({ id: "w1" }).pipe(Effect.provide(r2.ctx))
      const final = { ...c }
      yield* r2.stop; yield* sql.close
      return { suspendedFirst: !!s1, afterFirst, done: done && (done as any).exit, again, final }
    }))
    console.log("06a", JSON.stringify(out))
    expect(out.suspendedFirst).toBe(true)
    expect(out.final.step1).toBe(1) // memoized across restart and replays
    expect(out.final.step2).toBe(1)
    expect(out.final.body).toBeGreaterThanOrEqual(3) // body replays after every suspension/restart
    expect(out.again).toBe("w1:1:1:go")
  }, 60_000)

  it("SPK-01-06b: an Activity that suspends (durable clock inside it) re-runs its body on replay", async () => {
    const out = await Effect.runPromise(Effect.gen(function*() {
      const WF = mkWorkflow("WfInner")
      const sql = yield* sharedSql("sqlite")
      let body = 0
      const act = Activity.make({ name: "act", success: Schema.Number, execute: Effect.gen(function*() {
        const n = ++body
        yield* DurableClock.sleep({ name: "inner", duration: "1 second", inMemoryThreshold: 0 })
        return n
      }) })
      const handler = WF.toLayer(() => act.pipe(Effect.map((n) => `n=${n}`)))
      const R = yield* boot(handler.pipe(Layer.provideMerge(ClusterWorkflowEngine.layer), Layer.provideMerge(multiRunnerLayer(34431, new Cluster(), cfg)), Layer.provide(Layer.succeedContext(sql.ctx))))
      const res = yield* WF.execute({ id: "i1" }).pipe(Effect.timeoutOption(10_000), Effect.provide(R.ctx))
      yield* R.stop; yield* sql.close
      return { res: Option.isSome(res) ? res.value : "timeout", body }
    }))
    console.log("06b", JSON.stringify(out))
    expect(out.body).toBeGreaterThanOrEqual(2)
  }, 30_000)

  it("SPK-01-06c: no version pinning in the engine; a versioned tag (Wf@1 vs Wf@2) lets in-flight runs finish on their old body", async () => {
    const out = await Effect.runPromise(Effect.gen(function*() {
      const V1 = mkWorkflow("Order@1"); const V2 = mkWorkflow("Order@2")
      const sql = yield* sharedSql("sqlite")
      const g1 = DurableDeferred.make("g", { success: Schema.String })
      const l1 = V1.toLayer(() => DurableDeferred.await(g1).pipe(Effect.map((x) => `v1:${x}`)))
      const l2 = V2.toLayer(() => DurableDeferred.await(g1).pipe(Effect.map((x) => `v2:${x}`)))
      const mk = (ls: Layer.Layer<never, never, any>) => boot(ls.pipe(Layer.provideMerge(ClusterWorkflowEngine.layer), Layer.provideMerge(multiRunnerLayer(34431, new Cluster(), cfg)), Layer.provide(Layer.succeedContext(sql.ctx))))
      const r1 = yield* mk(l1)
      const id1 = yield* V1.execute({ id: "o1" }, { discard: true }).pipe(Effect.provide(r1.ctx))
      yield* sleep(800)
      yield* r1.stop
      const r2 = yield* mk(Layer.merge(l1, l2)) // "deploy v2" while v1 run in flight
      const id2 = yield* V2.execute({ id: "o2" }, { discard: true }).pipe(Effect.provide(r2.ctx))
      yield* sleep(500)
      yield* DurableDeferred.succeed(g1, { token: DurableDeferred.tokenFromExecutionId(g1, { workflow: V1, executionId: id1 }), value: "x" }).pipe(Effect.provide(r2.ctx))
      yield* DurableDeferred.succeed(g1, { token: DurableDeferred.tokenFromExecutionId(g1, { workflow: V2, executionId: id2 }), value: "y" }).pipe(Effect.provide(r2.ctx))
      yield* sleep(1500)
      const p1 = yield* V1.poll(id1).pipe(Effect.provide(r2.ctx)); const p2 = yield* V2.poll(id2).pipe(Effect.provide(r2.ctx))
      yield* r2.stop; yield* sql.close
      const f = (p: any) => (Option.isSome(p) ? (p.value._tag === "Complete" ? Exit.isSuccess(p.value.exit) ? p.value.exit.value : "failed" : p.value._tag) : "none")
      return { v1: f(p1), v2: f(p2) }
    }))
    console.log("06c", JSON.stringify(out))
    expect(out).toEqual({ v1: "v1:x", v2: "v2:y" })
  }, 30_000)
})
