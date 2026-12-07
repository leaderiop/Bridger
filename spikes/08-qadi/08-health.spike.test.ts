// @ts-nocheck -- throwaway spike; runtime behaviour is the evidence (qadi sources are typed against its own effect copy)
import { describe, it, expect } from "vitest"
import { execFileSync } from "node:child_process"
import { readFileSync, existsSync } from "node:fs"
import { QADI } from "./q.ts"

describe("SPK-08-08: qadi own suite health and roadmap gaps", () => {
  it("qadi's 65 core test files / 2170 tests pass against the spikes' effect@4.1.4 (alias config, qadi untouched)", () => {
    const out = execFileSync("npx", ["vitest", "run", "--config", "08-qadi/qadi-core-on-4.1.4.config.ts"], {
      cwd: new URL("..", import.meta.url).pathname, encoding: "utf8", timeout: 120_000, env: { ...process.env, CI: "1" }
    })
    expect(out).toMatch(/Tests\s+2170 passed \(2170\)/)
  }, 150_000)

  it("roadmap/spec gaps relevant to Bridger are recorded by qadi itself", () => {
    const road = readFileSync(`${QADI}/spec/roadmap.md`, "utf8")
    expect(road).toMatch(/Policy storage or administration UI/)   // no policy/role store => Bridger builds registry
    expect(road).toMatch(/\| Authentication \|/)                  // awthaq's job
    expect(road).toMatch(/GxP \/ 21 CFR Part 11/)                // e-signature/Part 11 compliance out of scope
    expect(existsSync(`${QADI}/spec/models/32-ucon.md`)).toBe(true) // metering/quota/in-flight revocation = "deepest mismatch"
    const wk = readFileSync(`${QADI}/pnpm-workspace.yaml`, "utf8")
    expect(wk).toMatch(/effect: latest/)                         // dev catalog floats; only `^4.0.0` peer is a promise
    expect(wk).toMatch(/\^4\.0\.0/)
  })
})
