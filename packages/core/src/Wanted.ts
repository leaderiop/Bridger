// What a call wants of the plugins that it names, and whether that has come about (references/core behaviours 05, 08, 18 and 32). A call says what is good enough for it; whom it waits for and who falls short both follow from that, and are told of one revision. `Settling` says how a wait ends, `Aftermath` what the call has broken besides.
import { Effect, type Duration } from "effect"
import { makeAftermaths, type Aftermath, type Told } from "./Aftermath.js"
import type { HostClosed, NotActive } from "./Errors.js"
import { withMembers } from "./Observation.js"
import { callerIn } from "./Reentrancy.js"
import type { Named } from "./Reference.js"
import { codeOf, turnedOffBy, type Registration } from "./Registration.js"
import { childrenOf, inactiveOf, relyingInTurn, type Registry } from "./Resolver.js"
import type { Rest, Settling } from "./Settling.js"
import type { InactivePlugin } from "./Snapshot.js"

/** What is good enough for a plugin, once it is settled. */
export type Enough =
  /** It runs, and of a group all members but those that somebody turned off. */
  | "runs"
  /** It and its members run, or stay off or asleep as they were asked to. */
  | "in place"
  /** The same, or it waits for what may come after it. */
  | "in place or waits"
export interface Wanted {
  readonly named: ReadonlyArray<Named>
  readonly enough: Enough
  /**
   * What needs one of them to run, unless somebody turned that off or it sleeps.
   * "judged": the same is wanted of it. "awaited": whoever goes on finds it as it will stay, however that is. "left alone": the call does not look at it.
   */
  readonly dependents: "judged" | "awaited" | "left alone"
}

/** Whether whoever waits for it to come up can expect that: not of one that somebody turned off, or that sleeps until it is needed. */
const isAwaited = ({ status }: Registration): boolean => {
  switch (status.state) {
    case "waiting": case "starting": case "active": case "stopping": case "failed": return true
    case "disabled": return status.by !== "operator"
    case "dormant": return false
  }
}
const isInPlace = ({ status }: Registration): boolean => {
  switch (status.state) {
    case "active": case "dormant": return true
    case "disabled": return status.by === "operator"
    case "waiting": case "starting": case "stopping": case "failed": return false
  }
}
/** The plugin itself, or the members of a group that do not run. */
const notRunning = (registry: Registry, r: Registration): ReadonlyArray<InactivePlugin> => {
  const own = inactiveOf(registry, r)
  if (own) return [own]
  return codeOf(r)?.group ? childrenOf(registry, r).filter(({ status }) => turnedOffBy(status) !== "operator").flatMap((member) => notRunning(registry, member)) : []
}
const shortIn = (registry: Registry, enough: Enough, r: Registration): ReadonlyArray<InactivePlugin> => {
  /** Each member counts for itself. */
  const unless = (isFine: (x: Registration) => boolean) => withMembers(registry, r).flatMap((x) => isFine(x) ? [] : inactiveOf(registry, x) ?? [])
  switch (enough) {
    case "runs": return notRunning(registry, r)
    case "in place": return unless(isInPlace)
    case "in place or waits": return unless((x) => x.status.state === "waiting" || isInPlace(x))
  }
}
/** For each of the named in turn: it, and what needs it. What several lead to comes with the first of them. */
const withDependents = (registry: Registry): (r: Registration) => ReadonlyArray<Registration> => {
  const relyingOn = relyingInTurn(registry)
  // One that is named counts also when nobody would wait for it as a dependent.
  return (r) => [r, ...relyingOn(r).filter((x) => x !== r && isAwaited(x))]
}
/** Those that the call waits for. All that `shortOf` judges is among them. */
export const awaitedOf = (registry: Registry, { dependents, named }: Wanted): ReadonlyArray<Registration> => {
  const waitedFor = (): (r: Registration) => ReadonlyArray<Registration> => {
    switch (dependents) {
      case "left alone": return (r) => [r]
      // Those that stopped with it come back after it.
      case "awaited": case "judged": return withDependents(registry)
    }
  }
  // Several of the named may lead to one.
  const all = new Set(named.flatMap(({ find }) => find() ?? []).flatMap(waitedFor()))
  return [...new Set([...all].flatMap((x) => withMembers(registry, x)))]
}
/** Those that are not as they are wanted now, each once, and why. Of any that still move a wait has to end first. */
export const shortOf = (registry: Registry, { dependents, enough, named }: Wanted): NotActive["plugins"] => {
  const judgedWith = (): (r: Registration) => ReadonlyArray<Registration> => {
    switch (dependents) {
      case "judged": return withDependents(registry)
      case "awaited": case "left alone": return (r) => [r]
    }
  }
  const judged = judgedWith()
  const all = named.flatMap(({ find, id }): NotActive["plugins"] => { const r = find(); return r ? judged(r).flatMap((x) => shortIn(registry, enough, x)) : [{ ...id, state: "uninstalled" }] })
  // Several of the named may lead to one, and a group to its members.
  return all.filter((x, i) => all.findIndex(({ id, realm }) => id === x.id && realm === x.realm) === i)
}

/** The changes of one call, and what has become of what it wanted. */
export interface Wants extends Pick<Aftermath, "of" | "ran" | "broken"> {
  /** Waits until neither those that count for `wanted` nor what ran before the changes move any more, or can before the caller has ended. Also tells what the changes have broken. */
  readonly met: (wanted: Wanted, timeout?: Duration.Input) => Effect.Effect<Rest<Told>, HostClosed>
}
export interface Wanting {
  /** For a call that changes nothing: tells who falls short. It ends at once when one that is judged waits for the caller, and does not wait for any other that does. */
  readonly met: (wanted: Wanted, timeout?: Duration.Input) => Effect.Effect<Rest<NotActive["plugins"]>, HostClosed>
  /** For one call that makes changes. */
  readonly ofCall: () => Wants
}
export const makeWanting = ({ registry, settling }: { readonly registry: Registry; readonly settling: Pick<Settling, "rest"> }): Wanting => {
  const aftermathOfCall = makeAftermaths({ registry, settling })
  return {
    met: (wanted, timeout) => Effect.flatMap(callerIn(registry), (caller) => settling.rest(() => {
      const judged = new Set(awaitedOf(registry, wanted.dependents === "judged" ? wanted : { ...wanted, dependents: "left alone" }))
      return awaitedOf(registry, wanted).filter((r) => judged.has(r) || !caller.holdsUp("rest")(r))
    }, Effect.sync(() => shortOf(registry, wanted)), { timeout })),
    ofCall: () => {
      const { broken, of, ran, rest } = aftermathOfCall()
      return { broken, of, ran, met: (wanted, timeout) => rest(() => awaitedOf(registry, wanted), () => shortOf(registry, wanted), timeout) }
    }
  }
}
