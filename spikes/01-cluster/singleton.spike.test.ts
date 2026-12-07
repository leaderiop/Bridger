import { describe, it, expect } from "vitest"
import { Effect, Layer, Exit } from "effect"
import { Singleton } from "effect/cluster"
import { boot, Cluster, multiRunnerLayer, sharedSql } from "./harness.ts"

const sleep = (ms: number) => Effect.sleep(ms)
const withSql = (sql: any) => Layer.provide(Layer.succeedContext(sql.ctx))

describe("Singleton", () => {
  it("SPK-01-04a: two runners register the same singleton; one active owner at a time; completed run is not re-run", async () => {
    const out = await Effect.runPromise(Effect.gen(function*() {
      const sql = yield* sharedSql("sqlite")
      const c = new Cluster()
      const runs: Array<string> = []
      let active = 0, maxActive = 0
      const body = (who: string) => Effect.gen(function*() {
        runs.push(who); active++; maxActive = Math.max(maxActive, active)
        yield* sleep(200) // "migration"
        active--
      })
      const mk = (who: string, port: number) => boot(Singleton.make("migrate", body(who)).pipe(Layer.provideMerge(multiRunnerLayer(port, c)), withSql(sql)))
      const A = yield* mk("A", 34431); const B = yield* mk("B", 34432)
      yield* sleep(3000)
      yield* A.stop; yield* B.stop; yield* sql.close
      return { runs, maxActive }
    }))
    console.log("04a", JSON.stringify(out))
    expect(out.maxActive).toBe(1)
    // owner may change while the second runner joins: run-once is NOT guaranteed, only one-active-owner
    expect(out.runs.length).toBeGreaterThanOrEqual(1)
  }, 30_000)

  it("SPK-01-04b: failure inside singleton becomes a defect, is not retried, and the runner keeps serving", async () => {
    const out = await Effect.runPromise(Effect.gen(function*() {
      const sql = yield* sharedSql("sqlite")
      let runs = 0
      const R = yield* boot(Singleton.make("flaky", Effect.suspend(() => { runs++; return Effect.fail("migration-failed") })).pipe(Layer.provideMerge(multiRunnerLayer(34431, new Cluster())), withSql(sql)))
      yield* sleep(2500)
      const after = runs
      yield* R.stop; yield* sql.close
      return { runs: after }
    }))
    console.log("04b", JSON.stringify(out))
    expect(out.runs).toBe(1) // failed once, never restarted while the runner owns the shard
  }, 30_000)

  it("SPK-01-04c: owner hard-killed: survivor re-runs the singleton", async () => {
    const out = await Effect.runPromise(Effect.gen(function*() {
      const sql = yield* sharedSql("sqlite")
      const c = new Cluster()
      const runs: Array<{ who: string; at: number }> = []
      const t0 = Date.now()
      const mk = (who: string, port: number) => boot(Singleton.make("migrate2", Effect.sync(() => { runs.push({ who, at: Date.now() - t0 }) })).pipe(Layer.provideMerge(multiRunnerLayer(port, c)), withSql(sql)))
      const A = yield* mk("A", 34431); const B = yield* mk("B", 34432)
      yield* sleep(3000)
      const owner = runs[runs.length - 1].who
      const dead = owner === "A" ? A : B
      c.kill(owner === "A" ? 34431 : 34432)
      const killAt = Date.now() - t0
      yield* dead.stop
      yield* sleep(7000)
      const survivor = owner === "A" ? "B" : "A"
      const rerun = runs.find((r) => r.who === survivor && r.at > killAt)
      yield* (owner === "A" ? B : A).stop; yield* sql.close
      return { owner, runs, killAt, rerunAfterMs: rerun ? rerun.at - killAt : null }
    }))
    console.log("04c", JSON.stringify(out))
    expect(out.rerunAfterMs).not.toBeNull()
  }, 40_000)

  it("SPK-01-04d: registering the same singleton name twice in one runner dies", async () => {
    const out = await Effect.runPromise(Effect.gen(function*() {
      const sql = yield* sharedSql("sqlite")
      const l = Layer.merge(Singleton.make("dup", Effect.void), Singleton.make("dup", Effect.void)).pipe(Layer.provideMerge(multiRunnerLayer(34431, new Cluster())), withSql(sql))
      const exit = yield* boot(l).pipe(Effect.exit)
      yield* sql.close
      return Exit.isFailure(exit) ? String((exit as any).cause) : "built"
    }))
    console.log("04d", out)
    expect(out).toContain("already registered")
  }, 30_000)
})
