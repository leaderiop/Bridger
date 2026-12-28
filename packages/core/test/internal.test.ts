import { Cause, Effect, Exit } from "effect"
import { expect, it } from "vitest"
import { Conflict, HostClosed } from "../src/index.js"
import { failingAs } from "../src/internal/operationErrors.js"
import { present } from "../src/internal/present.js"
import { frozen } from "../src/internal/wellFormed.js"

it("what an invariant promises is handed over, or said to be missing", () => {
  expect(present(0, "a number")).toBe(0)
  expect(() => present(undefined, "the parent")).toThrow("Bridger: the parent is missing")
})

it("a frozen copy is clean and cannot change at any depth, whatever untyped code has put in it", () => {
  const value = { text: "a\uD800", list: [{ text: "\uDC00" }], absent: undefined, count: 1 }, copy = frozen(value)
  expect(copy).toEqual({ text: "a\uFFFD", list: [{ text: "\uFFFD" }], absent: undefined, count: 1 })
  expect([copy, copy.list, copy.list[0]].every(Object.isFrozen)).toBe(true)
  expect(value.text).toBe("a\uD800")
})

it("BEH-BR-071: an operation fails with the errors of its row, and any other is a defect", () => {
  const closed = new HostClosed(), conflict = new Conflict({ id: "a", realm: "default", pending: "remove" })
  expect(Effect.runSyncExit(failingAs("remove")(Effect.fail(closed)))).toEqual(Exit.fail(closed))
  expect(Effect.runSyncExit(failingAs("retry")(Effect.fail(conflict)))).toEqual(Exit.fail(conflict))
  expect(Effect.runSyncExit(failingAs("remove")(Effect.fail(conflict)))).toEqual(Exit.failCause(Cause.die(conflict)))
})
