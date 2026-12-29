/** An object with fields and no class of its own. */
export const isRecord = (value: unknown): value is Record<PropertyKey, unknown> => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}
/** An empty object with the prototype of `value`. */
export const emptyLike = (value: object): object => {
  const empty = {}
  Reflect.setPrototypeOf(empty, Reflect.getPrototypeOf(value))
  return empty
}
/** `value` without the fields of these names; itself when there are none to leave out. */
export const without = (value: unknown, names: ReadonlyArray<string>): unknown => {
  if (names.length === 0 || typeof value !== "object" || value === null) return value
  const rest = emptyLike(value)
  for (const [name, field] of Object.entries(Object.getOwnPropertyDescriptors(value))) if (!names.includes(name)) Object.defineProperty(rest, name, field)
  return rest
}
/** A copy of plain data that later changes to the original do not reach. Anything with a class of its own is shared. */
export const copied = (value: unknown, seen = new Map<unknown, unknown>()): unknown => {
  const isList = Array.isArray(value)
  if (!isList && !isRecord(value)) return value
  if (seen.has(value)) return seen.get(value)
  // The length alone: a list with gaps keeps them.
  const copy: object = isList ? Object.assign([], { length: value.length }) : emptyLike(value)
  seen.set(value, copy)
  for (const name of Reflect.ownKeys(value)) if (Object.prototype.propertyIsEnumerable.call(value, name)) Object.defineProperty(copy, name, { value: copied(Reflect.get(value, name), seen), configurable: true, enumerable: true, writable: true })
  return copy
}
