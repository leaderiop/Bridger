import { describe, it, expect } from "vitest"
import { Cron, Effect, Layer } from "effect"
import { ClusterCron } from "effect/cluster"
import { boot, multiRunnerLayer, Cluster, sharedSql } from "./harness.ts"

const everySecond = Cron.parseUnsafe("* * * * * *")
const sleep = (ms: number) => Effect.sleep(ms)

/** run phase1 (up), downtime (runner closed gracefully), phase2 (new runner, same storage). Returns execution offsets (s). */
const scenario = (opts: { calculateNextRunFromPrevious?: boolean; skipIfOlderThan?: any }) =>
  Effect.runPromise(Effect.gen(function*() {
    const sql = yield* sharedSql("sqlite")
    const t0 = Date.now()
    const runs: Array<number> = []
    const slots: Array<number> = [] // scheduled slot (epoch seconds mod 1000) seen by execute via CurrentScheduledTime
    const mk = () => boot(
      ClusterCron.make({ name: "job", cron: everySecond, execute: Effect.gen(function*() { const slot = yield* ClusterCron.CurrentScheduledTime; runs.push((Date.now() - t0) / 1000); slots.push(Math.round((slot as any).epochMilliseconds / 1000) % 1000) }), ...opts }).pipe(
        Layer.provideMerge(multiRunnerLayer(34431, new Cluster())), Layer.provide(Layer.succeedContext(sql.ctx))))
    const alignHalf = Effect.suspend(() => sleep(((1500 - (Date.now() % 1000)) % 1000) || 1000))
    yield* alignHalf // boot at wall-clock phase .5s, so regular ticks (phase ~0) never fall in the catch-up window
    const r1 = yield* mk(); yield* sleep(3000); yield* r1.stop
    const phase1End = (Date.now() - t0) / 1000
    yield* sleep(3000)
    yield* alignHalf // downtime ~4s
    const restart = (Date.now() - t0) / 1000
    const r2 = yield* mk(); yield* sleep(3500); yield* r2.stop
    yield* sql.close
    return { runs, slots, phase1End, restart }
  }))

describe("ClusterCron (every second, 4s downtime)", () => {
  it("SPK-01-05a: default options: runs, and after downtime resumes (observe catch-up)", async () => {
    const r = await scenario({})
    console.log("05a", JSON.stringify(r))
    // missed slots during the 4s downtime collapse into ONE late run, executed right at restart
    expect(r.runs.filter((t) => t >= r.restart && t < r.restart + 0.45).length).toBe(1)
    const p1 = r.runs.filter((t) => t < r.phase1End)
    const p2 = r.runs.filter((t) => t >= r.restart)
    expect(p1.length).toBeGreaterThanOrEqual(2)
    expect(p2.length).toBeGreaterThanOrEqual(2)
  }, 30_000)
  it("SPK-01-05b: calculateNextRunFromPrevious=true: replay of every missed slot?", async () => {
    const r = await scenario({ calculateNextRunFromPrevious: true })
    console.log("05b", JSON.stringify(r))
    // every missed slot replays in a burst at restart ("all")
    expect(r.runs.filter((t) => t >= r.restart && t < r.restart + 0.45).length).toBeGreaterThanOrEqual(3)
    // execute can read each missed slot's scheduled time, in order, one per missed second
    const burst = r.slots.slice(r.runs.filter((t) => t < r.restart).length, r.runs.filter((t) => t < r.restart + 0.45).length)
    expect(burst.every((x, i) => i === 0 || x === burst[i - 1] + 1)).toBe(true)
  }, 30_000)
  it("SPK-01-05c: calculateNextRunFromPrevious=true + skipIfOlderThan=1s: stale slots skipped?", async () => {
    const r = await scenario({ calculateNextRunFromPrevious: true, skipIfOlderThan: "1 second" })
    console.log("05c", JSON.stringify(r))
    // only the slot within 1s of now still executes ("latest within window")
    expect(r.runs.filter((t) => t >= r.restart && t < r.restart + 0.45).length).toBe(1)
  }, 30_000)
  it("SPK-01-05d: skipIfOlderThan=250ms: all stale slots skipped ('skip'), schedule resumes on next tick", async () => {
    const r = await scenario({ calculateNextRunFromPrevious: true, skipIfOlderThan: 250 })
    console.log("05d", JSON.stringify(r))
    expect(r.runs.filter((t) => t >= r.restart && t < r.restart + 0.45).length).toBe(0)
    expect(r.runs.filter((t) => t >= r.restart + 0.45).length).toBeGreaterThanOrEqual(2)
  }, 30_000)
})
