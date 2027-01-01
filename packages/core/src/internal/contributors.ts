import type { Effect, Scope } from "effect"
import type { RegistryEntry } from "../Arrangement.js"
import type { ContributionUnavailable, LeaseRevoked, LeaseTimeout } from "../Errors.js"
import type { UseOptions } from "../Lease.js"
import type { Owner } from "../Registration.js"
import type { LeftBehind } from "./leftBehind.js"

/** An entry that is to answer for itself, as it is shown to one realm. */
export interface Participant<Entry extends RegistryEntry<unknown> = RegistryEntry<unknown>> {
  readonly entry: Entry
  /** On whose behalf it was added, and answers. None for the application. An entry's `owner` is only a name. */
  readonly actsFor: Owner | undefined
  /** Whether that realm still sees this one, with this value: another may have come under its id. */
  readonly isStill: () => boolean
  readonly leftBehind: LeftBehind
  /** As `use` of the registry, with this one or none. */
  readonly use: <B, E, R>(run: (value: unknown) => Effect.Effect<B, E, R>, options?: UseOptions) => Effect.Effect<B, E | ContributionUnavailable | LeaseRevoked | LeaseTimeout, R>
}
/** What a call of an entry needs of a reader: to hold that one while it runs. */
export interface Holder {
  readonly name: string
  readonly use: <B, E, R>(id: string, run: (value: unknown) => Effect.Effect<B, E, R>, options?: UseOptions) => Effect.Effect<B, E | ContributionUnavailable | LeaseRevoked | LeaseTimeout, R>
  readonly acquire: (id: string) => Effect.Effect<unknown, ContributionUnavailable, Scope.Scope>
}
/** What a registry tells the rest of the package of a reader that it has made, and nobody outside. */
export interface Inside {
  /** The registry itself, whichever reader of it that is. */
  readonly registry: object
  /** The one that the reader shows: that of the call, unless it was made for another. */
  readonly realm: Effect.Effect<string>
  /** Those that are there now, in the order of its view. */
  readonly participants: Effect.Effect<ReadonlyArray<Participant>>
  /** The same reader, as if there were only what that plugin has added: another that takes the id of an entry is not found in its place. */
  readonly ofPlugin: (id: string) => Holder
  /** Of the entry that the reader finds under that id now. */
  readonly leftBehindOf: (id: string) => Effect.Effect<LeftBehind>
}
/** By reader. One that is missing here was made by hand. */
export const readers = new WeakMap<object, Inside>()
/** The names of the registries that this process has made so far, by whomever. A name that is not among them may be misspelt. */
export const madeRegistries = new Set<string>()
