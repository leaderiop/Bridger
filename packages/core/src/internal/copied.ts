/** A copy of plain data that later changes to the original do not reach. Anything with a class of its own is shared. */
export const copied = <A>(value: A, seen = new Map<unknown, unknown>()): A => {
  if (typeof value !== "object" || value === null) return value
  const prototype = Object.getPrototypeOf(value) as unknown, isList = Array.isArray(value)
  if (!isList && prototype !== Object.prototype && prototype !== null) return value
  if (seen.has(value)) return seen.get(value) as A
  const copy = isList ? [] : Object.create(prototype as object | null) as object
  seen.set(value, copy)
  for (const name of Reflect.ownKeys(value)) if (Object.prototype.propertyIsEnumerable.call(value, name)) Object.defineProperty(copy, name, { value: copied((value as Record<PropertyKey, unknown>)[name], seen), configurable: true, enumerable: true, writable: true })
  if (isList) (copy as Array<unknown>).length = value.length
  return copy as A
}
