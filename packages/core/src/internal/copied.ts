/** An object with fields and no class of its own. */
export const isRecord = (value: unknown): value is Record<PropertyKey, unknown> => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value) as unknown
  return prototype === Object.prototype || prototype === null
}
/** A copy of plain data that later changes to the original do not reach. Anything with a class of its own is shared. */
export const copied = <A>(value: A, seen = new Map<unknown, unknown>()): A => {
  if (typeof value !== "object" || value === null) return value
  const isList = Array.isArray(value)
  if (!isList && !isRecord(value)) return value
  if (seen.has(value)) return seen.get(value) as A
  const copy = isList ? [] : Object.create(Object.getPrototypeOf(value) as object | null) as object
  seen.set(value, copy)
  for (const name of Reflect.ownKeys(value)) if (Object.prototype.propertyIsEnumerable.call(value, name)) Object.defineProperty(copy, name, { value: copied((value as Record<PropertyKey, unknown>)[name], seen), configurable: true, enumerable: true, writable: true })
  if (isList) (copy as Array<unknown>).length = value.length
  return copy as A
}
