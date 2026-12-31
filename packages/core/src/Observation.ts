// What snapshots, `inspect` and handles tell of the plugins (references/core behaviours 04, 13 and 14). Reads the registry; changes nothing.
import { HashSet } from "effect"
import { providedBy, requiredBy } from "./Contract.js"
import type { NotActive } from "./Errors.js"
import { present } from "./internal/present.js"
import { triggersOf } from "./internal/manifest.js"
import { originOf } from "./Configuration.js"
import * as Plugin from "./Plugin.js"
import { codeOf, holdersOf, incoming, isOver, isParked, isBuilding, nameOf, pendingIn, pendingOf, runOf, turnedOffBy, type Provider, type Registration, type Stopping, type Unnumbered } from "./Registration.js"
import { childrenOf, fateOf, find, holderOf, inactiveOf, isRequiredBy, missing, relyingOn, resolve, successorOf, stopEndsAfter, type Registry } from "./Resolver.js"
import { keyOf } from "./Realm.js"
import type { InactivePlugin, PluginId, PluginInspection, PluginSnapshot, ProviderId, StopNext, StopReason } from "./Snapshot.js"
import { interceptionsOf, serviceIdsOf } from "./Wrapping.js"

const declared = ({ requires, optional = [], provides }: Plugin.Declared) =>
  ({ requires: requires.map((k) => k.key), optional: optional.map((k) => k.key), provides: provides.map((k) => k.key) })
const providerIds = (registry: Registry, { def, realm }: Registration, captured?: ReadonlyMap<string, Provider>): ReadonlyArray<ProviderId> => {
  const owners = new Map<Provider["owner"] | Registration, ProviderId>()
  for (const { key } of def.requires) {
    // All are there: a build that waits for its place goes back to `waiting` when one leaves.
    const { owner } = present(captured ? captured.get(key) : resolve(registry, realm, key), `the provider of ${key}`)
    if (owner === "base") owners.set(owner, owner)
    else owners.set(owner.registration, { ...nameOf(owner.registration), activation: owner.running.number })
  }
  return [...owners.values()]
}
/** Derived, so that a stop always says what it is for now, whoever has taken it over meanwhile (BEH-BR-027). */
export const reasonOf = (registry: Registry, r: Registration, stopping: Unnumbered): StopReason => {
  const { course, drive } = stopping
  const fate = fateOf(registry, r)
  if (fate.kind === "host-closes") return "shutdown"
  if (fate.kind === "removed" && fate.drive === drive) return "remove"
  switch (course.kind) {
    case "asked": return pendingIn(r, stopping)?.request.operation ?? "dependency-loss"
    case "broken": return "runtime-failure"
    case "idle": return "idle"
    case "refused": return "refused-digest"
  }
}
const nextOf = (registry: Registry, r: Registration, { course, drive, system }: Stopping): StopNext => {
  const fate = fateOf(registry, r)
  switch (fate.kind) {
    case "host-closes": case "parent-stops": case "parent-ends": return "gone"
    // The removal may still wait for a stop that somebody else began, which goes on for that one.
    case "removed": if (fate.drive === drive || (r.parent !== undefined && isOver(r.parent))) return "gone"; break
    case "stays": break
  }
  switch (course.kind) {
    case "broken": return "failed"
    case "idle": return "dormant"
    case "refused": return "disabled"
    case "asked": break
  }
  const pending = system ? undefined : pendingOf(r)?.request.operation
  if (pending === "remove") return "gone"
  if (pending === "disable") return "disabled"
  const brought = incoming(r)?.def
  // Its code comes only once something needs it.
  if (brought && Plugin.isLazy(brought)) return "dormant"
  return missing(registry, r.realm, brought ?? r.def).length > 0 ? "waiting" : "starting"
}
/** Of the plugins that are active, which most are, and which nothing but these changes. A snapshot is made with every change of any plugin. */
const shownActive = new WeakMap<Registration, { readonly def: Plugin.Declared; readonly status: Registration["status"]; readonly health: string; readonly snapshot: PluginSnapshot }>()
export const snapshotOf = (registry: Registry, r: Registration, staleFailureLimit: number): PluginSnapshot => {
  const { def, status } = r
  if (status.state !== "active") return freshSnapshotOf(registry, r, staleFailureLimit)
  const { health } = status.running, known = shownActive.get(r)
  if (known && known.def === def && known.status === status && known.health === health) return known.snapshot
  const snapshot = freshSnapshotOf(registry, r, staleFailureLimit)
  shownActive.set(r, { def, status, health, snapshot })
  return snapshot
}
const freshSnapshotOf = (registry: Registry, r: Registration, staleFailureLimit: number): PluginSnapshot => {
  const { def, status, discardedFailures } = r
  const { version, digest, description } = def.meta ?? {}
  const common = { ...nameOf(r), ...(r.parent && { parentId: nameOf(r.parent.registration) }), ...(r.scope !== undefined && { scope: r.scope }), allowChildren: r.policy.allowChildren, mandatoryServiceIds: serviceIdsOf(r.policy.mandatoryInterceptions), ...declared(def), ...(Plugin.isLazy(def) && { lazy: { loaded: codeOf(r) !== undefined } }), ...(def.meta && { meta: { ...(version !== undefined && { version }), ...(digest !== undefined && { digest }), ...(description !== undefined && { description }) } }) }
  switch (status.state) {
    case "dormant": return { ...common, state: "dormant", triggers: def.manifest ? triggersOf(def.manifest) : [] }
    case "waiting": return { ...common, state: "waiting", missingServiceIds: missing(registry, r.realm, def), ...(discardedFailures >= staleFailureLimit && { flapping: { discardedFailures } }) }
    case "starting": return { ...common, state: "starting", activation: status.activation, providerIds: providerIds(registry, r, runOf(r)?.providers), phase: isBuilding(status) && !codeOf(r) ? "loading" : status.phase }
    case "active": return { ...common, state: "active", activation: status.running.number, providerIds: providerIds(registry, r, status.running.providers), health: status.running.health }
    case "stopping": return { ...common, state: "stopping", reason: reasonOf(registry, r, status), next: nextOf(registry, r, status), parked: status.phase === "parked" }
    case "failed": return { ...common, state: "failed", failure: status.failure, missingServiceIds: missing(registry, r.realm, def) }
    case "disabled": return { ...common, state: "disabled", ...(status.by === "refusal-list" && { reason: "refused-digest" }) }
  }
}
/** What the code says of its contracts, once it is there: a manifest knows no more than their versions and methods. */
const contractsOf = (r: Registration, captured: ReadonlyMap<string, Provider> | undefined, def: Plugin.Declared = codeOf(r) ?? r.def): PluginInspection["contracts"] => ({
  requires: def.requires.flatMap((key) => {
    const required = requiredBy(key), provider = captured?.get(key.key)?.key, bound = provider && providedBy(provider)?.version
    return required ? [{ serviceId: key.key, range: required.range, ...(bound !== undefined && { bound }) }] : []
  }),
  provides: def.provides.flatMap((key) => providedBy(key) ?? [])
})
/** One plugin's own view, as `PluginHandle.inspect` gives it. */
export const inspectionOf = (registry: Registry, r: Registration, revision: number, staleFailureLimit: number): PluginInspection => {
  const { status } = r, pending = pendingOf(r), running = runOf(r), used = new Set([...r.def.requires, ...r.def.optional ?? []].map(({ key }) => key))
  return { ...snapshotOf(registry, r, staleFailureLimit), revision, contracts: contractsOf(r, running?.providers), leases: running?.leases.size ?? 0, holders: running ? holdersOf(running, running.leases) : [],
    parked: isParked(status), background: running?.background.map(({ name, policy, restarts, state }) => ({ name, policy, restarts, running: state === "running" })) ?? [],
    configFrom: originOf(r), interceptions: interceptionsOf(registry, r).flatMap(({ interception: { id, key: { key } }, source }) => used.has(key) ? [{ key, source, ...(id !== undefined && { id }) }] : []),
    children: childrenOf(registry, r).map(nameOf), whenAvailable: running?.reactive.map((x) => ({ ...x })) ?? [],
    registries: [...running?.registries ?? []].sort(), listeners: Array.from(running?.listeners ?? [], ({ dropped, id, key, priority }) => ({ event: key.id, id, priority, dropped })), contributions: Array.from(running?.contributions ?? [], ({ id, policed, registry }) => ({ registry, id, policed })), ...(r.def.manifest && { manifest: r.def.manifest }), ...(pending && { pending: { operation: pending.request.operation, correlationId: pending.origin.correlationId } }), ...(r.lastBuildMs !== undefined && { lastBuildMs: r.lastBuildMs }) }
}
/** The members of a group that have to be active for it to be up: all but those that somebody turned off. */
const neededMembers = (registry: Registry, r: Registration) => codeOf(r)?.group ? childrenOf(registry, r).filter(({ status }) => turnedOffBy(status) !== "operator") : []
/** Why it is not up: the plugin itself, or the members of a group that are not. Nothing when it is. */
export const inactiveIn = (registry: Registry, r: Registration): ReadonlyArray<InactivePlugin> => {
  const own = inactiveOf(registry, r)
  return own ? [own] : neededMembers(registry, r).flatMap((member) => inactiveIn(registry, member))
}
/** Whether a plugin that a list names has come to where the list wants it, once it is settled: it runs, or stays off or asleep as it was asked to. */
export const isAsListed = ({ status }: Registration): boolean => {
  switch (status.state) {
    case "active": case "dormant": return true
    case "disabled": return status.by === "operator"
    case "waiting": case "starting": case "stopping": case "failed": return false
  }
}
/** Whether a plugin that a call has brought in is where that can bring it, once it is settled: as `isAsListed`, or it waits for what may come after it. */
export const isIn = (r: Registration): boolean => r.status.state === "waiting" || isAsListed(r)
/** Whether whoever waits for it to come up can expect that: not of one that somebody turned off, or that sleeps until it is needed. */
export const isAwaited = ({ status }: Registration): boolean => {
  switch (status.state) {
    case "waiting": case "starting": case "active": case "stopping": case "failed": return true
    case "disabled": return status.by !== "operator"
    case "dormant": return false
  }
}
/** With the members of a group: it is up only when they are. */
export const withMembers = (registry: Registry, r: Registration): ReadonlyArray<Registration> =>
  codeOf(r)?.group ? [r, ...childrenOf(registry, r).flatMap((member) => withMembers(registry, member))] : [r]
/** What is there of these plugins, each with its members. */
export const standingOf = (registry: Registry, ids: ReadonlyArray<PluginId>): ReadonlyArray<Registration> => ids.flatMap((id) => { const r = find(registry, id); return r ? withMembers(registry, r) : [] })
/** What a call names, by its name or by its installation. */
export interface Named { readonly id: PluginId; readonly find: () => Registration | undefined }
/** Those that stopped with it come back after it: also a caller that does not ask for them finds them as they will stay. */
export const withThoseAfter = (registry: Registry, named: ReadonlyArray<Named>): ReadonlyArray<Registration> =>
  named.flatMap(({ find }) => { const r = find(); return r ? [r, ...relyingOn(registry, r).filter(isAwaited)].flatMap((x) => withMembers(registry, x)) : [] })
/** Why these are not all up. `dependents`: what needs them has to be as well. */
export const inactiveAmong = (registry: Registry, named: ReadonlyArray<Named>, dependents: boolean): NotActive["plugins"] => {
  const all = named.flatMap(({ find, id }): NotActive["plugins"] => { const r = find(); return r ? [r, ...dependents ? relyingOn(registry, r).filter(isAwaited) : []].flatMap((x) => inactiveIn(registry, x)) : [{ ...id, state: "uninstalled" }] })
  // Several of the named may lead to one, and a group to its members.
  return all.filter((x, i) => all.findIndex(({ id, realm }) => id === x.id && realm === x.realm) === i)
}
/**
 * Whether `r` still comes to another state without anybody asking for it: it builds or stops, or waits for services that are all
 * on their way. That ends, as a build and a stop have their limits, and no plugins wait for each other in a circle.
 * To be asked again after each change.
 */
export const isUnsettled = (registry: Registry) => {
  // Many ways can lead to one provider; it is asked once.
  const known = new Map<Registration, boolean>()
  const asked = (x: Registration): boolean => {
    switch (x.status.state) {
      case "starting": return true
      case "stopping": return !isParked(x.status)
      // A child also waits for a stop of its parent to be undone. One service that nobody brings is enough for it to stay, whatever becomes of the others.
      case "waiting": return (!x.parent || !isOver(x.parent) || isComing(x.parent.registration)) && missing(registry, x.realm, x.def).every((serviceId) => {
        const provider = holderOf(registry, x.realm, serviceId, keyOf(nameOf(x)))
        return provider !== undefined && isComing(provider)
      })
      // Also while a cleanup runs again: that shows as `failed`, and does not start the plugin.
      // What needs a dormant one starts it in the same change.
      case "dormant": case "active": case "failed": case "disabled": return false
    }
  }
  const isComing = (x: Registration): boolean => {
    const answer = known.get(x) ?? asked(x)
    known.set(x, answer)
    return answer
  }
  return isComing
}
/** Nobody has asked for it to go, or to be off. */
const isToStay = (registry: Registry, r: Registration): boolean => {
  const asked = pendingOf(r)?.request.operation
  return asked !== "remove" && asked !== "disable" && fateOf(registry, r).kind === "stays"
}
/** Whether its definition says that it listens to the event. Of code that is not loaded, its manifest does. */
export const listensTo = (r: Registration, eventId: string): boolean => {
  const { listens = [], manifest } = codeOf(r) ?? r.def
  return listens.some(({ id }) => id === eventId) || (manifest?.listens ?? []).includes(eventId)
}
/** Whether nothing may pass a `check` of the event without the rule of this plugin: it has said that it has one, and nobody has asked for the plugin to go, or to be off. */
export const owesRule = (registry: Registry, r: Registration, eventId: string): boolean => listensTo(r, eventId) && turnedOffBy(r.status) !== "operator" && isToStay(registry, r)
/** Whether it has stopped, or does, only to run again. */
export const isComingBack = (registry: Registry) => (r: Registration): boolean => {
  switch (r.status.state) {
    case "starting": case "waiting": return isUnsettled(registry)(r)
    case "stopping": return isUnsettled(registry)(r) && r.status.course.kind === "asked" && isToStay(registry, r) && r.def.requires.every(({ key }) => {
      const provider = holderOf(registry, r.realm, key, keyOf(nameOf(r)))
      return provider ? isToStay(registry, provider) && (provider.status.state === "active" || isComingBack(registry)(provider)) : resolve(registry, r.realm, key) !== undefined
    })
    case "dormant": case "active": case "failed": case "disabled": return false
  }
}
/** Whether what `r` does now, on its way up, waits for one of `held` to be let go: its build runs that code, its stop waits for it, or a provider or a member of it does (BEH-BR-088). To be asked again after each change; for several plugins at once, until one is. */
export const isHeldUp = (registry: Registry, held: HashSet.HashSet<PluginId>): (r: Registration) => boolean => {
  const isStopHeld = stopEndsAfter(registry, held), asked = new Set<Registration>()
  const isUpHeld = (x: Registration): boolean => {
    // Many ways can lead to one provider; it is asked once.
    if (asked.has(x)) return false
    asked.add(x)
    switch (x.status.state) {
      case "waiting": return (x.parent !== undefined && isOver(x.parent) && isUpHeld(x.parent.registration)) || Array.from(registry.plugins.values()).some((provider) => isRequiredBy(provider, x) && isUpHeld(provider))
      case "starting": return HashSet.has(held, nameOf(x))
      case "stopping": return isStopHeld(x)
      // Only a group waits for more once it is active.
      case "active": return codeOf(x)?.group !== undefined && childrenOf(registry, x).some(isUpHeld)
      // None comes up by itself, whoever is done.
      case "dormant": case "failed": case "disabled": return false
    }
  }
  return isUpHeld
}
/** What needs one of `changed` and runs, or is about to again: what a change of these can break. One that can do without looks the service up at each use, so it goes on. */
export const runningWith = (registry: Registry, changed: ReadonlyArray<Registration>): ReadonlyArray<Registration> =>
  [...new Set(changed.flatMap((r) => relyingOn(registry, r)))].filter((x) => !changed.includes(x) && (x.status.state === "active" || isComingBack(registry)(x)))
/** Which of those that ran `before` a change have not come up again, once they are settled. One that is gone is none of them. Nor is one that was turned off, by an operator or the refusal list: no change of another plugin brings that back. */
export const brokenAmong = (registry: Registry, before: ReadonlyArray<Registration>): ReadonlyArray<Registration> => before.flatMap((x) => successorOf(registry, x) ?? []).filter(({ status }) => {
  switch (status.state) {
    case "waiting": case "starting": case "stopping": case "failed": return true
    case "active": case "dormant": case "disabled": return false
  }
})
