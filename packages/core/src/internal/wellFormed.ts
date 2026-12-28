/** Half of a surrogate pair cannot be stored as UTF-8. */
export const wellFormed = (text: string) => text.replace(/[\uD800-\uDFFF]/gu, "\uFFFD")
/** A copy that nobody can change, with every string fit for UTF-8. */
export const frozen = <A>(value: A): A => (typeof value === "string" ? wellFormed(value)
  : Array.isArray(value) ? Object.freeze(value.map(frozen))
  : typeof value === "object" && value !== null ? Object.freeze(Object.fromEntries(Object.entries(value).map(([name, x]) => [name, frozen(x)])))
  : value) as A
