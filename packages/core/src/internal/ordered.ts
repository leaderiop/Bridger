import { present } from "./present.js"

/** All that `next` leads to from there, however far. */
export const reachable = <X>(from: X, next: (x: X) => ReadonlyArray<X>): ReadonlySet<X> => {
  const found = new Set(next(from))
  // Grows as it goes.
  for (const x of found) for (const y of next(x)) found.add(y)
  return found
}
/** By item, and by all that `next` leads to from there, the one that stands for its cycle: the same for two that lead to each other, and itself for one on none. Looks at each once (Tarjan). */
const cyclesAmong = <X>(items: ReadonlyArray<X>, next: (x: X) => ReadonlyArray<X>): ReadonlyMap<X, X> => {
  const cycles = new Map<X, X>(), found = new Map<X, number>(), open: Array<X> = []
  /** The first found of those without a cycle yet that it leads back to. */
  const visit = (x: X): number => {
    const own = found.size
    let first = own
    found.set(x, own)
    open.push(x)
    for (const y of next(x)) if (!cycles.has(y)) first = Math.min(first, found.get(y) ?? visit(y))
    if (first === own) for (const y of open.splice(open.lastIndexOf(x))) cycles.set(y, x)
    return first
  }
  for (const x of items) if (!found.has(x)) visit(x)
  return cycles
}
/** Which of them go before each. Those on a cycle do not wait for each other. */
export const waitsAmong = <X>(items: ReadonlyArray<X>, before: (x: X) => ReadonlyArray<X>): ReadonlyMap<X, ReadonlyArray<X>> => {
  // To tell what goes before one may take a look at all of them.
  const all = new Map(items.map((x) => [x, before(x)])), cycles = cyclesAmong(items, (x) => all.get(x) ?? before(x))
  return new Map(Array.from(all, ([x, those]) => [x, those.filter((y) => cycles.get(y) !== cycles.get(x))]))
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
/** The same, and where that leaves it open those that `isLast` names come after all others. */
export const orderedWithLast = <X>(items: ReadonlyArray<X>, before: (x: X) => ReadonlyArray<X>, isLast: (x: X) => boolean): ReadonlyArray<X> => {
  const inOrder = ordered(items, before)
  if (!inOrder.some(isLast)) return inOrder
  const waitsFor = waitsAmong(items, before), of = (x: X) => present(waitsFor.get(x), "an item to order")
  const held = new Map(items.map((x) => [x, [...reachable(x, of)].filter(isLast)])), result = new Set<X>()
  // None waits for itself, so each round places one at least.
  while (result.size < items.length) {
    const isFree = (x: X) => !result.has(x) && present(held.get(x), "an item to order").every((y) => result.has(y))
    const free = inOrder.filter(isFree), first = free.filter((x) => !isLast(x))
    for (const x of first.length > 0 ? first : free.slice(0, 1)) result.add(x)
  }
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
