import { expect, it } from "vitest"
// @ts-expect-error a plain script, without types
import { violations } from "./check-house-style.mjs"

it("reports ambient time and identifiers, and nothing else", () => {
  for (const bad of ["Date.now()", "new Date()", "performance.now()", "crypto.randomUUID()", "Math.random()"])
    expect(violations("packages/core/src/Host.ts", `ok\nconst x = ${bad}`)).toHaveLength(1)
  expect(violations("packages/core/src/Host.ts", "new Date(at) // not Date.now()")).toEqual([])
  expect(violations("packages/core/src/IdGenerator.ts", "crypto.randomUUID()")).toEqual([])
})
