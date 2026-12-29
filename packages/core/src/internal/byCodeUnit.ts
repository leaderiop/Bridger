/** Sorts text the same way everywhere, whatever the language of the machine. */
export const byCodeUnit = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0
