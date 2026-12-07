import { describe, it, expect } from "vitest"
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"
const dir = dirname(fileURLToPath(import.meta.url))
const main = join(dir, "fixtures/main.mjs")

const run = (mode: string, signal?: NodeJS.Signals) =>
  new Promise<{ code: number | null; sig: NodeJS.Signals | null; out: string }>((resolve) => {
    const c = spawn(process.execPath, [main, mode], { cwd: dir })
    let out = ""
    c.stdout.on("data", (d) => {
      out += d
      if (signal && out.includes("READY") && !(c as any).sent) { (c as any).sent = true; c.kill(signal) }
    })
    c.on("close", (code, sig) => resolve({ code, sig, out }))
  })

describe("SPK-05-01 NodeRuntime.runMain signals", () => {
  it("SPK-05-01a: SIGTERM runs finalizers and exits 143? (characterize)", async () => {
    const r = await run("never", "SIGTERM")
    expect(r.out).toContain("FINALIZER_RAN")
    console.log("SIGTERM exit", r.code, r.sig)
    expect(r.code).toBe(130) // documented nowhere: runMain maps both SIGINT and SIGTERM to interrupt => 130
  })
  it("SPK-05-01b: SIGINT runs finalizers, exit 130", async () => {
    const r = await run("never", "SIGINT")
    expect(r.out).toContain("FINALIZER_RAN")
    expect(r.code).toBe(130)
  })
  it("SPK-05-01c: async finalizer completes before exit", async () => {
    const r = await run("slow-finalizer", "SIGTERM")
    expect(r.out).toContain("SLOW_FINALIZER_DONE")
  })
  it("SPK-05-01d: failure exits 1, success exits 0 (no signal)", async () => {
    expect((await run("fail")).code).toBe(1)
    expect((await run("ok")).code).toBe(0)
  })
  it("SPK-05-01e: second signal does not hard-kill: listeners removed only after fiber ends (characterize via slow finalizer + two SIGTERM)", async () => {
    const c = spawn(process.execPath, [main, "slow-finalizer"], { cwd: dir })
    let out = ""
    const done = new Promise<number | null>((res) => c.on("close", (code) => res(code)))
    c.stdout.on("data", (d) => { out += d; if (out.includes("READY") && !(c as any).s) { (c as any).s = 1; c.kill("SIGTERM"); setTimeout(() => c.kill("SIGTERM"), 50) } })
    const code = await done
    // second SIGTERM is absorbed (handler still installed): slow finalizer still completes
    expect(out).toContain("SLOW_FINALIZER_DONE")
    expect(code).toBe(130)
  })
})
