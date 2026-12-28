import { Predicate } from "effect"
import { expect, it } from "vitest"
import { copied } from "../src/internal/copied.js"

const at = (x: unknown, ...path: ReadonlyArray<string | number>): unknown => path.reduce((inner: unknown, name) => Reflect.get(Object(inner), name), x)

it("copies plain data in depth, and shares what has a class", () => {
  class Own { x = 1 }
  const own = new Own(), date = new Date(0), loop: { self?: unknown } = {}, sparse = [1]
  sparse[2] = 3
  loop.self = loop
  const bare = { b: 1 }
  Reflect.setPrototypeOf(bare, null)
  const value = { list: [{ a: 1 }, own], date, none: undefined, bare, loop, sparse, ["__proto__"]: { polluted: true } }
  const copy = copied(value)
  expect(copy).toEqual(value)
  expect(at(copy, "list")).not.toBe(value.list)
  expect(at(copy, "list", 0)).not.toBe(value.list[0])
  expect(at(copy, "list", 1)).toBe(own)
  expect(at(copy, "date")).toBe(date)
  expect(at(copy, "bare")).not.toBe(value.bare)
  expect(Object.getPrototypeOf(at(copy, "bare"))).toBe(null)
  expect(at(copy, "loop", "self")).toBe(at(copy, "loop"))
  expect(at(copy, "loop")).not.toBe(loop)
  expect([at(copy, "sparse", "length"), Predicate.hasProperty(at(copy, "sparse"), 1)]).toEqual([3, false])
  expect(at(copy, "polluted")).toBe(at(value, "polluted"))
  expect(copied("x")).toBe("x")
})
