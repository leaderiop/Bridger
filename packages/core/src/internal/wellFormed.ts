/** Half of a surrogate pair cannot be stored as UTF-8. */
export const wellFormed = (text: string) => text.replace(/[\uD800-\uDFFF]/gu, "\uFFFD")
