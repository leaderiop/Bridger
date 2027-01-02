// Whether a wait for a plugin would be a wait for whoever makes it, and so for ever (references/core BEH-BR-088, 121 and 126; ADR-BR-016). Whoever is about to wait says for what; which plugins count, and by which way they are in it, is decided here alone.
import { Effect, HashSet } from "effect"
import { holdsHere } from "./CodeContext.js"
import { reachable } from "./internal/ordered.js"
import { present } from "./internal/present.js"
import { stillHeld, type Hold } from "./Lease.js"
import { isUnsettled } from "./Observation.js"
import { canReturn, codeOf, isCleaning, isOver, nameOf, stopOf, type Registration } from "./Registration.js"
import { childrenOf, dependentsIn, fateOf, isRequiredBy, type Registry } from "./Resolver.js"

/** What a call is about to wait for, of one plugin. */
export type Wait =
  /** Until it has stopped, or what it does already has ended: that is what an operation on it waits for. */
  | "stop"
  /** Until it has gone, as a child that is removed before its parent stops, or with that. */
  | "removal"
  /** Until it does not change by itself any more: until it is up, or cannot be. */
  | "rest"
/** Whoever calls, with what it keeps from stopping. */
export interface Caller {
  /** Whether that wait would end only after the caller has let go of something. True only of what is so now: to be asked in the step that decides, and again after each change during a wait. */
  readonly holdsUp: (wait: Wait) => (r: Registration) => boolean
}

export const callerHolding = (registry: Registry, holds: ReadonlyArray<Hold>): Caller => ({
  holdsUp: (wait) => (r) => {
    // Asked each time: a lease can end while its holder's work goes on.
    const held = stillHeld(holds)
    if (HashSet.isEmpty(held)) return false
    const isHeld = (x: Registration) => HashSet.has(held, nameOf(x)), dependents = dependentsIn(registry), running = (x: Registration) => dependents(x).map(({ d }) => d)
    /** A child whose cleanup runs again has no run, and yet its parent waits for it before it closes. */
    const cleaning = (x: Registration) => childrenOf(registry, x).filter(({ status }) => isCleaning(status))
    /** Whether one of `held` has to be let go before `x` can close. That another call has one of these drain does not count: what closes takes its dependents along (BEH-BR-079). */
    const closes = (x: Registration): boolean => isHeld(x) || Array.from(reachable(x, (y) => [...running(y), ...cleaning(y)])).some(isHeld)
    /** The same before all that goes with `x` has drained. What of that closes already has to be through with it, and what builds may have to: its build can fail. */
    const drains = (x: Registration): boolean => isHeld(x) || Array.from(reachable(x, (y) => y.status.state === "active" || canReturn(y.status) ? running(y) : [...running(y), ...cleaning(y)])).some(isHeld)
    /** The same before the stop of `x` cannot be undone any more, if it drains for a call: until all has drained that stops for that. */
    const isFinalAfter = (x: Registration): boolean => {
      const stop = stopOf(x)
      return stop?.phase === "draining" && drains(stop.drive.target)
    }
    const stops = (x: Registration): boolean => closes(x) || isFinalAfter(x)
    // Many ways can lead to one provider; it is asked once.
    const asked = new Set<Registration>()
    const comesUp = (x: Registration): boolean => {
      if (asked.has(x)) return false
      asked.add(x)
      switch (x.status.state) {
        case "waiting": return (x.parent !== undefined && isOver(x.parent) && comesUp(x.parent.registration)) || Array.from(registry.plugins.values()).some((provider) => isRequiredBy(provider, x) && comesUp(provider))
        case "starting": switch (x.status.phase) {
          case "queued": case "building": case "importing": return isHeld(x)
          // Its children stop first.
          case "clearing": return closes(x)
        }
        case "stopping": return stops(x)
        // Only a group waits for more once it is active.
        case "active": return codeOf(x)?.group !== undefined && childrenOf(registry, x).some(comesUp)
        // None comes up by itself, whoever is done.
        case "dormant": case "failed": case "disabled": return false
      }
    }
    switch (wait) {
      case "stop": return stops(r)
      case "removal": {
        const fate = fateOf(registry, r)
        switch (fate.kind) {
          case "stays": case "removed": case "parent-ends": case "host-closes": return closes(r)
          // It goes only once the stop of its parent is final. A parked one is not before somebody takes it up.
          case "parent-stops": { const { registration: parent } = present(r.parent, "the parent that stops"); return closes(r) || drains(parent) || isFinalAfter(parent) }
        }
      }
      // One that stays where it is ends the wait at once.
      case "rest": return isUnsettled(registry)(r) && comesUp(r)
    }
  }
})
/** The caller that this fiber is. To be read before a fork that the caller does not wait for, or that starts without what it holds. */
export const callerIn = (registry: Registry): Effect.Effect<Caller> => Effect.map(holdsHere, (holds) => callerHolding(registry, holds))
/** For work that nobody waits for who holds anything. */
export const nobodyIn = (registry: Registry): Caller => callerHolding(registry, [])
