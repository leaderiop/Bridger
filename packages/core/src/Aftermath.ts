// What the changes that a call makes have broken: what ran with a plugin when a change of it was decided, and what has become of that once it is at rest (references/core BEH-BR-049, 068, 157, 322). Reads the registry; changes nothing.
import { Effect, type Duration } from "effect"
import type { HostClosed, NotActive } from "./Errors.js"
import { isComingBack, isUnsettled, withMembers } from "./Observation.js"
import { finding, type Ask } from "./Oversight.js"
import { keyOf } from "./Realm.js"
import { nameOf, type Registration } from "./Registration.js"
import { familyOf, inactiveOf, missing, relyingOn, successorOf, type Registry } from "./Resolver.js"
import type { Rest, Settling } from "./Settling.js"
import type { InactivePlugin, Mutation } from "./Snapshot.js"

/** What a change of one plugin can break, as it was when that was decided. */
export interface Change {
  /** What needs the plugin and ran, or was about to again. One that can do without looks the service up at each use, so it goes on. */
  readonly ran: ReadonlyArray<Registration>
  /** What is gone or off after it, as it was asked for: the plugin with its children, which are no longer there to be found then. */
  readonly takesAway: ReadonlyArray<Registration>
}
/** Those that ran and do not run now, though nobody has turned them off or taken away what they need. */
export interface Broken {
  readonly forGood: ReadonlyArray<Registration>
  /** Still on their way. After a wait these are the ones that can come up only after the caller, or for which the time was too short. */
  readonly moving: ReadonlyArray<Registration>
}
/** One that does not run, and why, as of the moment in which somebody looked. */
export interface Down { readonly r: Registration; readonly why: InactivePlugin }
/** Of what a call says of the plugins that are not up: `own` are those that it asked for, `others` those that it has broken besides. */
export interface Told { readonly own: NotActive["plugins"]; readonly others: NotActive["plugins"] }
/** The aftermath of one call, of however many changes. */
export interface Aftermath {
  /** Remembers what each change that is made with this `ask` can break, as it is when that is decided. */
  readonly of: (ask: Ask) => Ask
  /** What ran before any of them. */
  readonly ran: () => ReadonlyArray<Registration>
  readonly broken: () => Broken
  /** Waits until neither `these` nor what ran before changes by itself any more, or can before the caller has ended. Tells of that same moment which of its `own` are not where the call wants them, and what else is broken. */
  readonly rest: (these: () => ReadonlyArray<Registration>, own: () => NotActive["plugins"], timeout?: Duration.Input) => Effect.Effect<Rest<Told>, HostClosed>
}

/** To be asked when the change is decided, right before it; of an `install` right after it, as nothing needs the plugin before. */
export const changeOf = (registry: Registry, r: Registration, operation: Mutation): Change => {
  const isBack = isComingBack(registry)
  return {
    ran: relyingOn(registry, r).filter((x) => x !== r && (x.status.state === "active" || isBack(x))),
    takesAway: operation === "remove" || operation === "disable" ? familyOf(registry, r) : []
  }
}
/** Whether it should run and does not. Not of one that was turned off, by an operator or the refusal list: no change of another plugin brings that back. */
const isDown = ({ status }: Registration): boolean => {
  switch (status.state) {
    case "waiting": case "starting": case "stopping": case "failed": return true
    case "active": case "dormant": case "disabled": return false
  }
}
export const brokenBy = (registry: Registry, changes: ReadonlyArray<Change>): Broken => {
  // One that is gone is none of them.
  const down = new Set(changes.flatMap(({ ran }) => ran).flatMap((x) => successorOf(registry, x) ?? []).filter(isDown)), off = new Set(changes.flatMap(({ takesAway }) => takesAway).map((r) => keyOf(nameOf(r))))
  const hasLost = (r: Registration) => r.status.state === "waiting" && missing(registry, r.realm, r.def).some((id) => { const from = r.ranWith?.get(id); return from !== undefined && off.has(keyOf(from)) })
  // Each one that is found may be what another has lost.
  for (let found = [...down].filter(hasLost); found.length > 0; found = [...down].filter(hasLost)) for (const r of found) { down.delete(r); off.add(keyOf(nameOf(r))) }
  const isMoving = isUnsettled(registry)
  return { forGood: [...down].filter((r) => !isMoving(r)), moving: [...down].filter(isMoving) }
}
export const downAmong = (registry: Registry, all: ReadonlyArray<Registration>): ReadonlyArray<Down> => all.flatMap((r) => { const why = inactiveOf(registry, r); return why ? [{ r, why }] : [] })
export const makeAftermaths = ({ registry, settling }: { readonly registry: Registry; readonly settling: Pick<Settling, "rest"> }) => (): Aftermath => {
  /** By the call that makes it: one that has to wait, and is decided again, counts as it is then. */
  const changes = new Map<object, Change>(), ran = () => [...new Set(Array.from(changes.values()).flatMap(({ ran }) => ran))], broken = () => brokenBy(registry, [...changes.values()])
  return {
    of: (ask) => (operation, subject, change) => finding(ask, (r) => { changes.set(change, changeOf(registry, r, operation)) })(operation, subject, change),
    ran, broken,
    rest: (these, own, timeout) => settling.rest(() => [...these(), ...ran().flatMap((x) => successorOf(registry, x) ?? []).flatMap((x) => withMembers(registry, x))], Effect.sync((): Told => {
      const mine = own(), named = new Set(mine.map(keyOf)), { forGood, moving } = broken()
      return { own: mine, others: [...forGood, ...moving].flatMap((r) => inactiveOf(registry, r) ?? []).filter((x) => !named.has(keyOf(x))) }
    }), { onStuck: "pass over", timeout })
  }
}
