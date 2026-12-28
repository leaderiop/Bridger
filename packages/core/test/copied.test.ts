import { expect, it } from "vitest"
import { copied } from "../src/internal/copied.js"

it("copies plain data in depth, and shares what has a class", () => {
  class Own { x = 1 }
  const own = new Own(), date = new Date(0), loop: { self?: unknown } = {}, sparse = [1]
  sparse[2] = 3
  loop.self = loop
  const value = { list: [{ a: 1 }, own], date, none: undefined, bare: Object.assign(Object.create(null) as object, { b: 1 }), loop, sparse, ["__proto__"]: { polluted: true } }
  const copy = copied(value)
  expect(copy).toEqual(value)
  expect(copy.list).not.toBe(value.list)
  expect(copy.list[0]).not.toBe(value.list[0])
  expect(copy.list[1]).toBe(own)
  expect(copy.date).toBe(date)
  expect(copy.bare).not.toBe(value.bare)
  expect(Object.getPrototypeOf(copy.bare)).toBe(null)
  expect(copy.loop.self).toBe(copy.loop)
  expect(copy.loop).not.toBe(loop)
  expect([copy.sparse.length, 1 in copy.sparse]).toEqual([3, false])
  expect((copy as { polluted?: unknown }).polluted).toBe((value as { polluted?: unknown }).polluted)
  expect(copied("x")).toBe("x")
})
