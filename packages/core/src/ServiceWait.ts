// How a call waits for services that are not there now (references/core BEH-BR-081). `Lease` takes them; this says whether and how long it is worth asking for them again.
import { Clock, Effect, Option, Stream, type Duration } from "effect"
import { Annotation, withinDeadline } from "./Annotations.js"
import { ServiceUnavailable } from "./Errors.js"
import { isUnsettled } from "./Observation.js"
import type * as Plugin from "./Plugin.js"
import { isDefined, type Realm } from "./Realm.js"
import { callerIn, type Caller } from "./Reentrancy.js"
import { absentProvider, isClosing, resolve, type Registry } from "./Resolver.js"
import type { Revisions } from "./Revisions.js"

/** What is to come of a service, or of several that are taken at once. "there" also when only the next try can say what is wrong. */
type Prospect = "there" | "coming" | "nobody brings it"
/** What a call takes, all at once, and how long it waits for that. */
export interface Wanted<E, R> {
  /** Looked up at each try. */
  readonly realm: Effect.Effect<Realm, E, R>
  readonly keys: Plugin.Keys
  /** None: it asks once. */
  readonly waitFor: Duration.Input | undefined
}
/**
 * Makes `call`, and makes it again once all that it wants has come. It gives up when the time is over, and at once when nobody brings one of them by itself; then it asks a last
 * time, and that is the answer. `call` tells when it has its services: what its work fails with later is its answer too.
 */
export type ServiceWait = <A, E, R, G, S>(wanted: Wanted<G, S>, call: (granted: () => void) => Effect.Effect<A, E, R>) => Effect.Effect<A, E | G, R | S>

const prospectOf = (registry: Registry, realm: Realm, caller: Caller) => (serviceId: string): Prospect => {
  if (resolve(registry, realm, serviceId)) return "there"
  const provider = absentProvider(registry, realm, serviceId)
  // One of another id may be on its way in, as in the middle of a list.
  if (!provider) return "coming"
  return isUnsettled(registry)(provider) && !caller.holdsUp("rest")(provider) ? "coming" : "nobody brings it"
}
/** Of all of them: one that nobody brings is enough, whatever becomes of the others. */
const prospectOfAll = (registry: Registry, realm: Realm, keys: Plugin.Keys, caller: Caller): Prospect => {
  // The next try says that the host closes, or that the realm has gone.
  if (isClosing(registry) || !isDefined(registry, realm)) return "there"
  const all = new Set(keys.map(({ key }) => prospectOf(registry, realm, caller)(key)))
  if (all.has("nobody brings it")) return "nobody brings it"
  return all.has("coming") ? "coming" : "there"
}
/** Whether the call failed for want of a service that may still come. Another version of it is there, and stays. */
const isMissing = (error: unknown): boolean => error instanceof ServiceUnavailable && error.provider?.state !== "other-version"

export const makeServiceWait = ({ changes, lending, registry }: {
  readonly registry: Registry
  readonly changes: Revisions["changes"]
  /** Runs a wait without the place of the build that the calling fiber is part of, if it is. */
  readonly lending: <A, E>(wait: Effect.Effect<A, E>) => Effect.Effect<A, E>
}): ServiceWait => <A, E, R, G, S>({ keys, realm, waitFor }: Wanted<G, S>, call: (granted: () => void) => Effect.Effect<A, E, R>) => {
  const once = call(() => {})
  if (waitFor === undefined) return once
  return Effect.gen(function* () {
    const here = yield* realm, caller = yield* callerIn(registry), limit = yield* withinDeadline(yield* Annotation.current, waitFor), start = yield* Clock.currentTimeMillis
    /** `changes` begins with what is so now, so nothing is missed between a try and the wait. It ends with the host. */
    const decided = lending(changes.pipe(Stream.map(() => prospectOfAll(registry, here, keys, caller)), Stream.filter((x) => x !== "coming"), Stream.runHead))
    /** All tries share one time. */
    const haveCome = Effect.flatMap(Clock.currentTimeMillis, (now) => {
      const left = limit === "past" ? 0 : start + limit - now
      return left <= 0 ? Effect.succeed(false) : Effect.map(Effect.timeoutOption(decided, left), (end) => Option.getOrUndefined(Option.flatten(end)) === "there")
    })
    const tried: Effect.Effect<A, E, R> = Effect.suspend(() => {
      let isGranted = false
      return Effect.catch(call(() => { isGranted = true }), (error) => isGranted || !isMissing(error) ? Effect.fail(error) : Effect.flatMap(haveCome, (areThere) => areThere ? tried : once))
    })
    return yield* tried
  })
}
