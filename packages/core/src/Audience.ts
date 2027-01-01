// Who takes part before somebody asks (references/core behaviours 16, 19 and 27): which plugins hear an event or add to a registry, which of them have to be woken or waited for first, and whose rule is missing. How a plugin is woken is in `Lazy`, how a wait ends in `Settling`.
import { Effect, Option } from "effect"
import { CurrentCorrelation } from "./Attribution.js"
import type { HostClosed, RuleMissing, UnknownRealm } from "./Errors.js"
import type { WakeOptions, WakeReport } from "./HostLink.js"
import { only } from "./internal/only.js"
import { isSameTrigger, type LazyTrigger } from "./internal/manifest.js"
import { isComingBack, wantedIn } from "./Observation.js"
import { isLazy } from "./Plugin.js"
import { hears, standing, type Realm } from "./Realm.js"
import { callerIn } from "./Reentrancy.js"
import { isIdling, nameOf, type Registration } from "./Registration.js"
import { inactiveOf, isInstalled, type Registry } from "./Resolver.js"
import type { Settling } from "./Settling.js"
import { DEFAULT, type PluginId } from "./Snapshot.js"
import { identified } from "./Telemetry.js"

// ---- what a plugin says of itself
/** Whether its definition says that it listens to the event. That of a lazy plugin is its manifest, which its code has to agree with (BEH-BR-246). */
export const listensTo = ({ def: { listens = [], manifest } }: Registration, eventId: string): boolean => listens.some(({ id }) => id === eventId) || (manifest?.listens ?? []).includes(eventId)
/** Whether any dispatch of the event starts it, also an `emit`, which waits for nobody. */
const isStartedBy = ({ def: { manifest } }: Registration, eventId: string): boolean => (manifest?.activation ?? []).some((x) => isSameTrigger(x, { _tag: "OnEvent", eventId }))
/** Whether whoever asks for the event by name, or waits for its listeners, means it too while it sleeps. */
export const isMeantBy = (r: Registration, eventId: string): boolean => isStartedBy(r, eventId) || listensTo(r, eventId)
/** What its manifest says that it adds to the registry, or this entry of it. */
export const declaredTo = ({ def: { manifest } }: Registration, registry: string, id?: string) => (manifest?.contributions ?? []).filter((x) => x.registry === registry && (id === undefined || x.id === id))

// ---- who is on its way
/** Whether only a trigger brings it up. */
const isAsleep = (r: Registration): boolean => r.status.state === "dormant" || isIdling(r)
/** Whether it is asleep, or on its way up from there. */
const isComingUp = (r: Registration): boolean => {
  switch (r.status.state) {
    case "dormant": return true
    case "waiting": case "starting": return isLazy(r.def)
    case "stopping": return isIdling(r)
    case "active": case "failed": case "disabled": return false
  }
}
const all = ({ plugins }: Registry) => Array.from(plugins.values())
/** Those that an `emit` starts, of the plugins that hear what concerns `realm`, or every realm when that is undefined. */
export const startedByEmit = (registry: Registry, eventId: string, realm: string | undefined): ReadonlyArray<Registration> =>
  all(registry).filter((r) => hears(r.realm.id, realm) && isStartedBy(r, eventId))
/** Those that do not listen now, and will: they sleep and say that they do, or come back and say so or have listened before. A dispatch that waits for its listeners waits for them. */
export const listenersToCome = (registry: Registry, eventId: string, realm: string | undefined): ReadonlyArray<Registration> => {
  const isBack = isComingBack(registry)
  return all(registry).filter((r) => hears(r.realm.id, realm)
    && ((isMeantBy(r, eventId) && isComingUp(r)) || ((listensTo(r, eventId) || r.asked?.has(eventId) === true) && isBack(r))))
}
/** The lazy plugins that do not run yet and declare something for that registry, or this entry of it, for whoever asks it in that realm. One that only restarts is not waited for (BEH-BR-168). */
export const contributorsToCome = (registry: Registry, name: string, realm: string, id?: string): ReadonlyArray<Registration> =>
  all(registry).filter((r) => hears(r.realm.id, realm) && declaredTo(r, name, id).length > 0 && isComingUp(r))

// ---- whose rule is missing
/** Why nobody hears the rule of a plugin. A closing host forgets each plugin that has stopped. */
const whyMissing = (registry: Registry, r: Registration): RuleMissing["plugins"][number] =>
  isInstalled(registry, r) ? inactiveOf(registry, r) ?? { ...nameOf(r), state: "active" } : { ...nameOf(r), state: "uninstalled" }
/**
 * The plugins without which a `check` must not pass and which are not among those that hear it, each once, and why: those that say they have a rule
 * and that are wanted, also once the close has stopped them. `requiredFrom`: also these, by their ids.
 */
export const missingFrom = (registry: Registry, { id: eventId, requiredFrom = [] }: { readonly id: string; readonly requiredFrom?: ReadonlyArray<string> | undefined }, realm: string | undefined, hearing: ReadonlySet<Registration>): RuleMissing["plugins"] => {
  const wanted = wantedIn(registry), concerned = [...new Set([...all(registry), ...wanted])].filter((r) => hears(r.realm.id, realm)), heard = new Set(Array.from(hearing, ({ def }) => def.id))
  const owing = concerned.filter((r) => !hearing.has(r) && listensTo(r, eventId) && wanted.has(r))
  const required = [...new Set(requiredFrom)].filter((id) => !heard.has(id)).flatMap((id): ReadonlyArray<Registration | PluginId> => {
    const there = concerned.filter(({ def }) => def.id === id)
    return there.length > 0 ? there : [{ id, realm: realm ?? DEFAULT }]
  })
  return Array.from(new Set([...owing, ...required]), (x): RuleMissing["plugins"][number] => "status" in x ? whyMissing(registry, x) : { ...x, state: "uninstalled" })
}

/** Starts who sleeps, and waits until all who take part are there or cannot be. A closing host starts nobody. */
export interface Audience {
  /** Before a dispatch takes the list of its listeners. One that comes up only after the caller is passed over, with a warning. */
  readonly listenersUp: (eventId: string, realm: string | undefined) => Effect.Effect<void>
  /** Before somebody asks the registry, or this entry of it, in that realm. */
  readonly contributorsUp: (name: string, realm: string, id?: string) => Effect.Effect<void, HostClosed>
}
/** Applies the trigger in this very realm, if that is still there: another one may have its name by now. */
export type WakeIn = (trigger: LazyTrigger, into: Effect.Effect<Realm, UnknownRealm>, options?: WakeOptions) => Effect.Effect<WakeReport, HostClosed | UnknownRealm>
export const makeAudience = ({ registry, settling, wake }: { readonly registry: Registry; readonly settling: Pick<Settling, "restOfFree">; /** That of `Lazy`. */ readonly wake: WakeIn }): Audience => {
  /** `toCome` is asked again after each change: others can stop, or fall asleep, while this waits for the first. */
  const broughtUp = (toCome: () => ReadonlyArray<Registration>, triggerOf: (r: Registration) => LazyTrigger | undefined): Effect.Effect<void, HostClosed> => Effect.flatMap(CurrentCorrelation.get, (correlationId) => {
    const wakes = new Map<Registration, number>()
    // Once more, as it can fall asleep again while others start. Those that always do before the others are there would go round for ever.
    const isToWake = (r: Registration) => isAsleep(r) && (wakes.get(r) ?? 0) < 2
    const woken = (r: Registration) => {
      wakes.set(r, (wakes.get(r) ?? 0) + 1)
      const trigger = triggerOf(r)
      return trigger ? Effect.catchTag(wake(trigger, standing(registry, r.realm), { context: only("correlationId", Option.getOrUndefined(correlationId)) }), "UnknownRealm", () => Effect.void) : Effect.void
    }
    const round: Effect.Effect<void, HostClosed> = Effect.suspend(() => {
      const now = toCome()
      if (now.length === 0) return Effect.void
      return Effect.andThen(Effect.forEach(now.filter(isToWake), woken, { discard: true }), Effect.andThen(settling.restOfFree(toCome), Effect.suspend(() => toCome().some(isToWake) ? round : Effect.void)))
    })
    return round
  })
  return {
    listenersUp: (eventId, realm) => {
      const toCome = () => listenersToCome(registry, eventId, realm)
      const passedOver = Effect.flatMap(callerIn(registry), (caller) => Effect.forEach(toCome().filter(caller.holdsUp("rest")), (r) =>
        Effect.logWarning(`Bridger: plugin ${r.def.id} does not hear this dispatch of ${eventId}: it can start only once the caller has ended`).pipe(identified(nameOf(r))), { discard: true }))
      return broughtUp(toCome, () => ({ _tag: "OnEvent", eventId })).pipe(Effect.andThen(passedOver), Effect.catchTag("HostClosed", () => Effect.void))
    },
    contributorsUp: (name, realm, id) => broughtUp(() => contributorsToCome(registry, name, realm, id), (r) => {
      const [entry] = declaredTo(r, name, id)
      return entry && { _tag: "OnContribution", registry: name, id: entry.id }
    })
  }
}
