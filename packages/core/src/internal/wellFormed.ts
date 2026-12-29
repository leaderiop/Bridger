/** Half of a surrogate pair cannot be stored as UTF-8. */
export const wellFormed = (text: string) => text.replace(/[\uD800-\uDFFF]/gu, "\uFFFD")
const cleaned = (value: unknown): unknown => typeof value === "string" ? wellFormed(value)
  : Array.isArray(value) ? Object.freeze(value.map(cleaned))
  : typeof value === "object" && value !== null ? frozen(value)
  : value
/** A copy that nobody can change, with every string fit for UTF-8. */
export const frozen = <A extends object>(value: A): A => {
  const copy = { ...value }
  for (const [name, x] of Object.entries(copy)) Reflect.set(copy, name, cleaned(x))
  Object.freeze(copy)
  return copy
}
/** The same, which says so when a text had to be changed. */
export const storable = <A extends object>(raw: A): A & { readonly sanitized?: true } => {
  const copy = frozen(raw)
  return JSON.stringify(copy) === JSON.stringify(raw) ? copy : Object.freeze({ ...copy, sanitized: true as const })
}
