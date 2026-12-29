import { Effect } from "effect"

/** Every name of `T`, and no other: the compiler refuses a list that a change of `T` has left behind. */
export type Names<T> = { readonly [K in keyof T]-?: true }

/** What `given` has beside the names that somebody reads, usually one that is misspelt. The types let it pass in a value that was made elsewhere. */
export const unknownName = (known: Readonly<Record<string, true>>, given: object = {}): string | undefined =>
  Object.entries(given).find(([name, value]) => value !== undefined && !Object.hasOwn(known, name))?.[0]
export const notOneOf = (known: Readonly<Record<string, true>>, name: string) => `${JSON.stringify(name)} is none of ${Object.keys(known).sort().join(", ")}`

/** Throws, as it is a mistake in the program: an option that is passed over is a wish that nobody hears of. */
export const checkNames = (what: string, known: Readonly<Record<string, true>>, given: object | undefined): void => {
  const name = unknownName(known, given)
  if (name !== undefined) throw new Error(`${what}: the option ${notOneOf(known, name)}`)
}
/** The same for a call: it dies, and nothing has happened. */
export const withNames = (what: string, known: Readonly<Record<string, true>>, given: object | undefined) => <A, E, R>(call: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.andThen(Effect.sync(() => { checkNames(what, known, given) }), call)
