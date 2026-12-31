import { present } from "./present.js"

/** All that `next` leads to from there, however far. */
export const reachable = <X>(from: X, next: (x: X) => ReadonlyArray<X>): ReadonlySet<X> => {
  const found = new Set(next(from))
  // Grows as it goes.
  for (const x of found) for (const y of next(x)) found.add(y)
  return found
}
/** Which of them go before each. Those on a cycle do not wait for each other. */
export const waitsAmong = <X>(items: ReadonlyArray<X>, before: (x: X) => ReadonlyArray<X>): ReadonlyMap<X, ReadonlyArray<X>> => new Map(items.map((x) => [x, before(x).filter((y) => !reachable(y, before).has(x))]))
/** Each after those that go before it, which are brought forward for that, and otherwise as they were. */
export const ordered = <X>(items: ReadonlyArray<X>, before: (x: X) => ReadonlyArray<X>): ReadonlyArray<X> => {
  const waitsFor = waitsAmong(items, before), result = new Set<X>()
  const place = (x: X) => {
    for (const y of present(waitsFor.get(x), "an item to order")) if (!result.has(y)) place(y)
    result.add(x)
  }
  for (const x of items) place(x)
  return [...result]
}
