// Orders by what goes before what, on plain numbers (references/core behaviours 05 and 18).
import { expect, it } from "vitest"
import { ordered, orderedWithLast, reachable, waitsAmong } from "../src/internal/ordered.js"

it("each waits for those before it but the ones on a cycle with it, whatever leads where", () => {
  let seed = 11, onCycle = 0
  const below = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n }
  for (let round = 0; round < 400; round++) {
    // The last two are not among the items, and yet lead on.
    const all = Array.from({ length: 9 }, (_, i) => i), edges = all.map(() => all.filter(() => below(5) === 0)), before = (x: number) => edges[x] ?? [], items = all.slice(0, 7)
    const expected = items.map((x) => [x, before(x).filter((y) => !reachable(y, before).has(x))] as const)
    expect([...waitsAmong(items, before)]).toEqual(expected)
    onCycle += expected.filter(([x, waits]) => waits.length < before(x).length).length
  }
  expect(onCycle).toBeGreaterThan(200)
})

it("looks at each item of a chain as often in a long one as in a short one", () => {
  const asked = (length: number) => {
    let times = 0
    const items = Array.from({ length }, (_, i) => length - 1 - i)
    expect(ordered(items, (x) => { times++; return x > 0 ? [x - 1] : [] })).toEqual(items.toReversed())
    return times / length
  }
  expect(asked(500)).toBe(asked(5))
})

it("puts those that are to come last there, unless another waits for one", () => {
  const last = (x: number) => x >= 10, none = () => []
  expect(orderedWithLast([10, 1, 11, 2], none, last)).toEqual([1, 2, 10, 11])
  // 2 waits for 10, and 10 for 3.
  expect(orderedWithLast([10, 1, 11, 2, 3], (x) => x === 2 ? [10] : x === 10 ? [3] : [], last)).toEqual([3, 1, 10, 2, 11])
  // On a cycle none waits for another.
  expect(orderedWithLast([10, 1], (x) => [x === 1 ? 10 : 1], last)).toEqual([1, 10])
  expect(orderedWithLast([3, 1, 2], (x) => x === 3 ? [2] : [], last)).toEqual(ordered([3, 1, 2], (x) => x === 3 ? [2] : []))
})
