/** What the host knows to be there, where the compiler cannot see it. Should it be wrong after all, `what` tells where. */
export const present = <A>(value: A | undefined, what: string): A => {
  if (value === undefined) throw new Error(`Bridger: ${what} is missing`)
  return value
}
