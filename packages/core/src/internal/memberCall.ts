// One call of a member of a contribution, for a service that stands in front of a registry (references/core BEH-BR-168; ADR-BR-056).
import { Effect, Exit, Stream, type Cause, type Duration, type Result, type Scope } from "effect"
import type { RegistryEntry, RegistryReader } from "../ContributionRegistry.js"
import type { ContributionUnavailable, LeaseRevoked } from "../Errors.js"
import { messagesOf } from "../Lifecycle.js"
import { identified } from "../Telemetry.js"
import { mostLeftBehind } from "../HostLink.js"
import { asWorkOf, streamAsWorkOf, type PassedOn } from "./blame.js"
import { readers } from "./contributors.js"
import type { AnyStream, Work } from "./members.js"
import { nested, nestedStream } from "./nested.js"
import { ownTime, type Away } from "./ownTime.js"
import { present } from "./present.js"

export const effectFrom = (made: unknown, who: string): Work => {
  if (!Effect.isEffect(made)) throw new Error(`${who} returned no Effect`)
  return made
}
export const streamFrom = (made: unknown, who: string): AnyStream => {
  if (!Stream.isStream(made)) throw new Error(`${who} returned no Stream`)
  return made
}

type Entry = Pick<RegistryEntry<unknown>, "id" | "owner">
/** Calls the member. What it runs that is not of the contribution goes through `passedOn`. */
type Make<A> = (value: A, passedOn: PassedOn) => unknown
/** The same of one that may have a limit: what is not its own time goes through `away`. */
type MakeWithin<A> = (value: A, passedOn: PassedOn, away: Away) => unknown
/** The caller gets a defect of it as if it were one of whoever called it, or none at all: the log says whose it is. */
export const logFailedIn = ({ owner }: Entry, contribution: string, member: string) => (own: Cause.Cause<never>): Effect.Effect<void> => {
  const log = Effect.logWarning(`Bridger: ${contribution}${owner ? `, from plugin ${owner.id},` : ""} failed in ${member}: ${messagesOf(Exit.failCause(own)).join("; ")}`, own)
  return owner ? identified(owner)(log) : log
}
export interface MemberCalls<A> {
  /**
   * Holds the contribution until the member has ended, and gives how that was. An error is one of the registry: it is not there, or had to go before the end.
   * With `limit`, which needs a reader that the registry has made, one that takes longer for itself is a defect of it, and so is one of which too many calls are left behind.
   */
  readonly effect: (entry: Entry, member: string, make: MakeWithin<A>, limit?: Duration.Duration) => Effect.Effect<Result.Result<unknown, unknown>, ContributionUnavailable | LeaseRevoked, unknown>
  /** Holds it until the scope closes, for `Stream.unwrap`. When it has to go before, the fiber that reads is interrupted. */
  readonly stream: (entry: Entry, member: string, make: Make<A>) => Effect.Effect<AnyStream, ContributionUnavailable, Scope.Scope>
}
/** How the service speaks of itself, of a contribution in the log, and of one that calls itself without an end. */
interface Words { readonly service: string; readonly contribution: (id: string) => string; readonly endless: (id: string, member: string) => string }

export const memberCalls = <A>(registry: Pick<RegistryReader<A>, "name" | "use" | "acquire">, { contribution, endless, service }: Words): MemberCalls<A> => {
  const failedIn = (entry: Entry, member: string) => logFailedIn(entry, contribution(entry.id), member)
  const guardOf = (id: string, member: string) => [`${registry.name} ${id}`, () => `${service}: ${endless(id, member)}`] as const
  const who = (id: string, member: string) => `${service}: ${member} of ${id}`
  return {
    // What the member answers comes as a value, a failure too: any error beside that is one of the registry.
    effect: (entry, member, make, limit) => {
      const call = (away: Away) => Effect.catchTag(registry.use(entry.id, (value) => Effect.result(asWorkOf(failedIn(entry, member))((passedOn) =>
        nested(...guardOf(entry.id, member))(Effect.suspend(() => effectFrom(make(value, passedOn, away), who(entry.id, member))))))), "LeaseTimeout", Effect.die) // it was given no time limit
      // Around the use, so that one that is left behind still holds its plugin.
      return limit ? Effect.flatMap(Effect.all([present(readers.get(registry), "the registry of a reader").leftBehindOf(entry.id), mostLeftBehind]), ([leftBehind, most]) =>
        ownTime({ limit, leftBehind, most, unanswered: (why) => asWorkOf(failedIn(entry, member))(() => Effect.die(new Error(`it ${why}`))) }, call)) : call((other) => other)
    },
    stream: (entry, member, make) => Effect.map(registry.acquire(entry.id), (value) => streamAsWorkOf(failedIn(entry, member))((passedOn) =>
      nestedStream(...guardOf(entry.id, member))(Stream.suspend(() => streamFrom(make(value, passedOn), who(entry.id, member))))))
  }
}
