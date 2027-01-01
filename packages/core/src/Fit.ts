// Whether what a provider offers will do for whoever asks: the key object first, then the version (references/core BEH-BR-006, 038, 151 and 229).
import type { Context } from "effect"
import { isSameKey, mismatchOf, providedBy, requiredBy, type Mismatch, type Required } from "./Contract.js"

type Key = Context.Key<unknown, unknown>
/** What a key requires of a version, and why the one that is offered will not do. */
export interface Shortfall { readonly required: Required; readonly mismatch: Mismatch }
/** A key that the offered one has to fit. An interception is handed the service too, so its key counts as that of the consumer does. */
export interface Asked { readonly key: Key; readonly by: "consumer" | "interception" }
/**
 * "other key": one of them is another key object of the same id, so that its type may be another (ADR-BR-011). That goes before any
 * version: a package that is bundled twice is a mistake to be told of, where another version is as good as no service to whoever can do without.
 */
export type Fit = { readonly state: "fits" } | { readonly state: "other key" } | { readonly state: "other version"; readonly by: Asked["by"] } & Shortfall

/** By version alone, as before an install, when the key objects do not matter yet. */
export const shortfallOf = (asked: Key, offered: Key): Shortfall | undefined => {
  const required = requiredBy(asked), mismatch = required && mismatchOf(required, providedBy(offered))
  return mismatch && { required, mismatch }
}
/** One answer for all that ask for a service at once; of several versions that do not fit, the first. */
export const fitOf = (asked: ReadonlyArray<Asked>, offered: Key): Fit => {
  if (asked.some(({ key }) => !isSameKey(key, offered))) return { state: "other key" }
  for (const { by, key } of asked) {
    const shortfall = shortfallOf(key, offered)
    if (shortfall) return { state: "other version", by, ...shortfall }
  }
  return { state: "fits" }
}
