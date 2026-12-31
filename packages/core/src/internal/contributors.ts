import type { Effect } from "effect"
import type { RegistryEntry } from "../Arrangement.js"
import type { ContributionUnavailable, LeaseRevoked, LeaseTimeout } from "../Errors.js"
import type { UseOptions } from "../Lease.js"
import type { Owner } from "../Registration.js"

/** An entry that is to answer for itself, as it is shown to one realm. */
export interface Participant<Entry extends RegistryEntry<unknown> = RegistryEntry<unknown>> {
  readonly entry: Entry
  /** On whose behalf it was added, and answers. None for the application. An entry's `owner` is only a name. */
  readonly actsFor: Owner | undefined
  /** Whether that realm still sees this one, with this value: another may have come under its id. */
  readonly isStill: () => boolean
  /** As `use` of the registry, with this one or none. */
  readonly use: <B, E, R>(run: (value: unknown) => Effect.Effect<B, E, R>, options?: UseOptions) => Effect.Effect<B, E | ContributionUnavailable | LeaseRevoked | LeaseTimeout, R>
}
/** What a registry tells the rest of the package of a reader that it has made, and nobody outside. */
export interface Inside {
  /** The registry itself, whichever reader of it that is. */
  readonly registry: object
  /** The one that the reader shows: that of the call, unless it was made for another. */
  readonly realm: Effect.Effect<string>
  /** Those that are there now, in the order of its view. */
  readonly participants: Effect.Effect<ReadonlyArray<Participant>>
}
/** By reader. One that is missing here was made by hand. */
export const readers = new WeakMap<object, Inside>()
/** The names of the registries that this process has made so far, by whomever. A name that is not among them may be misspelt. */
export const madeRegistries = new Set<string>()
