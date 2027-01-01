import { present } from "./present.js"

/** All that `next` leads to from there, however far. */
export const reachable = <X>(from: X, next: (x: X) => ReadonlyArray<X>): ReadonlySet<X> => {
  const found = new Set(next(from))
  // Grows as it goes.
  for (const x of found) for (const y of next(x)) found.add(y)
  return found
}
/** Which of them go before each. Those on a cycle do not wait for each other. */
export const waitsAmong = <X>(items: ReadonlyArray<X>, before: (x: X) => ReadonlyArray<X>): ReadonlyMap<X, ReadonlyArray<X>> => {
  const all = new Map<X, ReadonlySet<X>>()
  const allBefore = (x: X) => {
    const known = all.get(x) ?? reachable(x, before)
    all.set(x, known)
    return known
  }
  return new Map(items.map((x) => [x, before(x).filter((y) => !allBefore(y).has(x))]))
}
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
/**
 * In their order, but for those that ask for another place: one that does moves next to what it names, and never moves one that asks for nothing,
 * unless what is asked cannot be had otherwise.
 */
export const placed = <X>(items: ReadonlyArray<X>, asks: (x: X) => boolean, before: (x: X) => ReadonlyArray<X>): ReadonlyArray<X> => {
  const waitsFor = new Map(waitsAmong(items, before)), of = (x: X) => present(waitsFor.get(x), "an item to place")
  const resting = items.filter((x) => !asks(x))
  // Each that rests stays behind the nearest one before it that need not come after it.
  resting.forEach((x, i) => {
    const previous = resting.slice(0, i).findLast((y) => !reachable(y, of).has(x))
    if (previous !== undefined) waitsFor.set(x, [previous, ...of(x)])
  })
  return ordered(items, of)
}
