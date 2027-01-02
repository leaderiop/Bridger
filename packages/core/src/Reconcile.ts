// Making the plugins of a realm match a list (references/core behaviour 18): carrying out what `Plan.ts` says that it needs, and taking it back. Changes the registrations only by the operations it is given.
import { Cause, Deferred, type Duration, Effect, Exit, Option, Result, SubscriptionRef } from "effect"
import { downAmong, type Aftermath } from "./Aftermath.js"
import type { Origin } from "./Attribution.js"
import { asGiven, idOf, type DesiredPlugin } from "./Desired.js"
import { ActivationFailed, ApplyRolledBack, ChangedSinceApply, ListNotApplied, NotActive, PartialApply, PlanStale, UnknownRealm, HostClosed, type AuditUnavailable, type NotOwned, type OperationError, type PolicyMismatch, type RealmRetiring, type ReasonRequired, type RemovalHeldBack, type ReplaceRolledBack, type Superseded, type Unattributed, WouldDeadlock } from "./Errors.js"
import { STOP, type InstallOptions, type StopOptions } from "./Handle.js"
import { only } from "./internal/only.js"
import { reachable, waitsAmong } from "./internal/ordered.js"
import type { Names } from "./internal/options.js"
import { present } from "./internal/present.js"
import type { Asked } from "./Legality.js"
import { standingOf } from "./Observation.js"
import type { Operations } from "./Operations.js"
import { done, type Ask, type ListCall, type Oversight } from "./Oversight.js"
import { isPartOf, isStop, LIST, operationsOf, planAhead, planOf, refusedStart, undoOf, type Action, type Checks, type Domain, type ListOptions, type OnListFailure, type Plan, type Refused, type Step, type Undo } from "./Plan.js"
import type * as Plugin from "./Plugin.js"
import { mismatchesOf, type Planning, type ReconcilePlan } from "./ReconcilePlan.js"
import { admitting, isOpen, keyOf, type Realm } from "./Realm.js"
import { callerIn } from "./Reentrancy.js"
import { namedIn, namedLike, type Named } from "./Reference.js"
import { nameOf, type Own, type Registration, type Removing, type WayBack } from "./Registration.js"
import { isClosing, needsIn, type Registry } from "./Resolver.js"
import type { Revisions } from "./Revisions.js"
import type { Awaited, Settling } from "./Settling.js"
import type { PluginId } from "./Snapshot.js"
import { makeWanting, shortOf, type Enough, type Wanted } from "./Wanted.js"
import { identified } from "./Telemetry.js"

/** `drain` and `onDrainTimeout` are for each plugin that the list stops, whatever for, with all that has to stop with it. What the list has done before one runs out of time stays done. */
export interface ReconcileOptions<Mode extends OnListFailure = OnListFailure, Expect extends ReconcilePlan | undefined = ReconcilePlan | undefined> extends ListOptions, StopOptions {
  /** Default: "fail". */
  readonly onFailure?: Mode
  /**
   * What `plan` has said, and somebody has agreed to: the call does that or nothing. When it would do anything else by now, it fails with `PlanStale`. The same list and options are still to be given, as a plan has no
   * configuration and no code. It does not see a value that changed in a field which the plan names, nor other code of a definition without a `meta.digest`.
   * It is no approval: a gate is asked about each change as ever.
   */
  readonly expect?: Expect
  /** How long to wait until the listed plugins run. With "undo" the call also waits before it does what cannot be taken back, each time no longer than this. One that is still on its way then counts as one that does not. Default: until none of them changes by itself any more. */
  readonly timeout?: Mode extends "report" ? never : Duration.Input
  /**
   * When each plugin is as the list wants it, and runs. "record": the call is on record like any other, which tells who applied the list, and when. "skip": it ends with its report and
   * asks nobody: for a list that is applied on each request, such as that of a tenant. As soon as there is anything to do or to wait for, both are the same. Default: "record".
   */
  readonly onUnchanged?: "record" | "skip"
}
/** By what it does about a failure: one that does not wait takes no `timeout`. */
export const RECONCILE = {
  report: { ...STOP, expect: true, onFailure: true, prune: true, retryFailed: true, pruneAcknowledgeLeaks: true, cold: true, onUnchanged: true },
  waiting: { ...STOP, expect: true, onFailure: true, prune: true, retryFailed: true, pruneAcknowledgeLeaks: true, cold: true, onUnchanged: true, timeout: true }
} satisfies { readonly waiting: Names<ReconcileOptions>; readonly report: Names<Omit<ReconcileOptions, "timeout">> }
/** What the call as a whole fails with; what goes wrong with one plugin is in the report. */
export type ReconcileError = Unattributed | ReasonRequired | AuditUnavailable | RealmRetiring | HostClosed
/** What a call with "undo" fails with besides. */
export type ApplyError = ApplyRolledBack | PartialApply
type AnyFailure = ReconcileError | WouldDeadlock | ApplyError | ListNotApplied | PlanStale
/**
 * What a call can fail with, by its `onFailure`. `WouldDeadlock`, before anything has changed: another list has its turn, and waits for a plugin that the caller holds, or whose
 * build or finalizer it is. `PlanStale` only with `expect`. With "undo" also when the list itself would have to stop such a plugin; else that change is `rejected` with it.
 */
export type ReconcileFailure<Mode extends OnListFailure, Expect extends ReconcilePlan | undefined = undefined> = ReconcileError | WouldDeadlock | (Mode extends "undo" ? ApplyError : Mode extends "fail" ? ListNotApplied : never) | (Expect extends ReconcilePlan ? PlanStale : never)
export type EntryError = Exclude<OperationError, ReconcileError | ReplaceRolledBack | UnknownRealm> | Superseded | PolicyMismatch | NotOwned | RemovalHeldBack
/** Every plugin is in the list of each change that was made to it, in `rejected`, or in `unchanged`. All that tells what was changed, not what runs: `installed` also has a plugin whose build then fails. */
export interface ReconcileReport {
  readonly installed: ReadonlyArray<PluginId>
  readonly replaced: ReadonlyArray<PluginId>
  readonly reconfigured: ReadonlyArray<PluginId>
  readonly enabled: ReadonlyArray<PluginId>
  readonly disabled: ReadonlyArray<PluginId>
  readonly removed: ReadonlyArray<PluginId>
  /** Only with `retryFailed`. */
  readonly retried: ReadonlyArray<PluginId>
  readonly unchanged: ReadonlyArray<PluginId>
  /** The first thing that went wrong with it; nothing more was done to it then. Changes made before that stay, and are listed. */
  readonly rejected: ReadonlyArray<PluginId & { readonly reason: EntryError }>
  /**
   * All that the list wants to run, whatever was changed: each plugin that it names and that is neither `disabled` nor lazy, a rejected one
   * too, which may run as it was before.
   */
  readonly expectedActive: ReadonlyArray<PluginId>
}

/** Runs `run` for all at the same time, but for those that need one of the others: each goes once all that need it have ended, however that went. */
const usersFirst = <X, A, E>(items: ReadonlyArray<X>, usersOf: (x: X) => ReadonlyArray<X>, run: (x: X) => Effect.Effect<A, E>): Effect.Effect<Array<A>, E> => Effect.suspend(() => {
  const waitsFor = waitsAmong(items, usersOf), ended = new Map(items.map((x) => [x, Deferred.makeUnsafe<void>()])), endOf = (x: X) => present(ended.get(x), "an item to run")
  // No two wait for each other, so each of these ends.
  return Effect.forEach(items, (x) => Effect.andThen(Effect.forEach(present(waitsFor.get(x), "an item to run"), (y) => Deferred.await(endOf(y)), { discard: true }), Effect.ensuring(run(x), Deferred.succeed(endOf(x), undefined))), { concurrency: "unbounded" })
})
/** The same for plugins as they are now. */
export const dependentsFirst = <A, E>(registry: Registry, plugins: ReadonlyArray<Registration>, run: (r: Registration) => Effect.Effect<A, E>): Effect.Effect<Array<A>, E> => {
  const needs = needsIn(registry), uses = new Map(plugins.map((r) => [r, reachable(r, needs)]))
  return usersFirst(plugins, (r) => plugins.filter((x) => x !== r && present(uses.get(x), "a plugin that goes").has(r)), run)
}

/** A change that a call with "undo" has made, with what it takes to take it back. */
interface Applied { readonly target: PluginId; readonly action: Action; /** Nothing when there is nothing to take back. */ readonly undo: Undo | undefined; /** Its own record. */ readonly made: Origin }

/** What it needs of the host. Each operation has its own approval and records, by `ask`. */
export interface Hosting extends Checks {
  readonly registry: Registry
  readonly between: Revisions["between"]
  readonly byList: Oversight["byList"]
  /** Installs it as one of the plugins of that domain. */
  readonly install: (ask: Ask, domain: Domain, def: Plugin.Installable, config: Own, options: Omit<InstallOptions, "config">) => Effect.Effect<unknown, OperationError>
  /** `find` is asked again until the operation is decided. */
  readonly operate: (ask: Ask, request: Asked, find: () => Registration | undefined, target: PluginId, options?: StopOptions) => Effect.Effect<unknown, OperationError>
  readonly revive: Operations["revive"]
  readonly endWayBack: Operations["endWayBack"]
  readonly settling: Settling
  readonly planning: Planning
  readonly tell: (event: { readonly type: "reconcile-partial"; readonly realm: string; readonly scope: string; readonly correlationId: string; readonly notUndone: ReadonlyArray<PluginId & { readonly action: Action["do"] }> }) => Effect.Effect<void>
}
const LISTS = { install: "installed", replace: "replaced", reconfigure: "reconfigured", enable: "enabled", disable: "disabled", remove: "removed", retry: "retried" } as const satisfies Record<Action["do"], keyof ReconcileReport>

const reportOf = ({ expectedActive, rejected, unchanged }: Plan): { readonly [K in keyof ReconcileReport]: Array<ReconcileReport[K][number]> } =>
  ({ installed: [], replaced: [], reconfigured: [], enabled: [], disabled: [], removed: [], retried: [], unchanged: [...unchanged], rejected: [...rejected], expectedActive: [...expectedActive] })
/** It concerns the whole list, and no plugin of it. */
export const isOfList = (reason: { readonly _tag: string }): reason is ReconcileError | UnknownRealm => {
  switch (reason._tag) {
    case "HostClosed": case "AuditUnavailable": case "Unattributed": case "ReasonRequired": case "UnknownRealm": case "RealmRetiring": return true
    default: return false
  }
}
/** Any other error is a fault of the host, not an answer that the caller could expect. */
export const failingFor = <Mode extends OnListFailure, Expect extends ReconcilePlan | undefined>({ expect, onFailure: mode }: ReconcileOptions<Mode, Expect> = {}) => (error: AnyFailure): Effect.Effect<never, ReconcileFailure<Mode, Expect>> => isFailureOf(mode, expect, error) ? Effect.fail(error) : Effect.die(error)
const isFailureOf = <Mode extends OnListFailure, Expect extends ReconcilePlan | undefined>(mode: Mode | undefined, expect: Expect | undefined, error: AnyFailure): error is ReconcileFailure<Mode, Expect> => {
  if (isOfList(error) || error._tag === "WouldDeadlock") return true
  return error._tag === "PlanStale" ? expect !== undefined : mode !== "report"
}
/** The error of an operation, if it has one; whatever else ended it ends the caller too. */
export const wrongWith = (operation: Effect.Effect<unknown, OperationError>) => Effect.gen(function* () {
  const exit = yield* Effect.exit(operation)
  if (Exit.isSuccess(exit)) return undefined
  const error = Exit.findErrorOption(exit)
  if (Option.isNone(error)) return yield* Effect.failCause(Cause.fromReasons<never>(exit.cause.reasons.filter((x) => !Cause.isFailReason(x))))
  const { value: reason } = error
  // Only a `replace` with something to fall back to, which a list never asks for.
  if (reason._tag === "ReplaceRolledBack") return yield* Effect.die(reason)
  return reason
})
/** `late`: those that nobody waits for any longer, though they are still on their way. */
const whyNotUp = (x: NotActive["plugins"][number], late: ReadonlyArray<PluginId> = []): PluginId & { readonly reason: ActivationFailed | NotActive } =>
  ({ id: x.id, realm: x.realm, reason: x.state === "failed" ? new ActivationFailed(x) : new NotActive({ plugins: [x], waited: late.some(({ id, realm }) => id === x.id && realm === x.realm) ? "timeout" : "settled" }) })
/** The change did not come about, and yet the plugin is not as it was: its stop is parked, or it has failed to close. Somebody has to deal with that. */
const isHalfDone = (reason: ApplyRolledBack["failed"][number]["reason"]) => reason._tag === "CleanupError" || (reason._tag === "DrainTimeout" && reason.stop.state === "parked")
/** How a list stops a plugin, what it does about the leak of one that it removes, and whether one that it starts anew may have its state. */
interface StopLimits extends Pick<StopOptions, "drain" | "onDrainTimeout">, Pick<Removing, "onLeak"> { readonly cold: boolean }
/** The lists of a realm, one after another. */
interface Turns {
  /** Done once the last of them has ended. */
  last: Effect.Effect<void>
  /** What the one whose turn it is waits for now. */
  readonly awaited: SubscriptionRef.SubscriptionRef<ReadonlyArray<Awaited>>
}
/** `reconcile` of a realm, but for the place of a build that calls it. */
export const makeReconcile = ({ between, byList, endWayBack, fits, install, operate, planning, refusal, registry, revive, settling, tell }: Hosting) => {
  const wanting = makeWanting({ registry, settling })
  const thereIn = (realm: Realm) => ({ id }: PluginId) => namedIn(registry, realm, id).find()
  /** What a list asks for that is not to be taken back. */
  const toRun = (realm: Realm, { expectedActive }: Pick<ReconcileReport, "expectedActive">): Wanted => ({ named: expectedActive.map(({ id }) => namedIn(registry, realm, id)), enough: "runs", dependents: "awaited" })
  /** What a list asks for that is taken back otherwise: also of those that it does not ask to run. */
  const toStand = (realm: Realm, listed: ReadonlyArray<PluginId>): Wanted => ({ named: listed.map(({ id }) => namedIn(registry, realm, id)), enough: "in place", dependents: "left alone" })
  /** One list of a realm at a time: two would each act on what the other is changing. Other realms do not wait for a call, or an approval, that holds this one up. */
  const turns = new WeakMap<Realm, Turns>()
  const turnsOf = (realm: Realm) => Effect.suspend(() => {
    const there = turns.get(realm)
    if (there) return Effect.succeed(there)
    return Effect.map(SubscriptionRef.make<ReadonlyArray<Awaited>>([]), (awaited) => {
      const made: Turns = { last: Effect.void, awaited }
      // Another list may have made it meanwhile.
      const now = turns.get(realm) ?? made
      turns.set(realm, now)
      return now
    })
  })
  /** Runs the list once those before it have ended, unless the one whose turn it is waits for the caller: then neither would ever go on. */
  const inTurn = <A, E>(realm: Realm, { ended, waits }: ListCall, list: Effect.Effect<A, E>): Effect.Effect<A, E | WouldDeadlock> => Effect.flatMap(turnsOf(realm), (turn) => Effect.suspend(() => {
    let before = turn.last
    // Also those before it: one that gives up its wait lets nobody pass them.
    turn.last = Effect.suspend(() => Effect.andThen(before, ended))
    return Effect.flatMap(waits(Effect.raceFirst(before, settling.stuckOn(SubscriptionRef.changes(turn.awaited)))), () => {
      before = Effect.void // else each would keep all that ever were
      return list
    })
  }))
  /** While the list whose turn it is waits for these, for whoever waits for the list. */
  const awaiting = (realm: Realm, wait: Awaited["wait"], plugins: ReadonlyArray<Named>) => <A, E>(during: Effect.Effect<A, E>): Effect.Effect<A, E> => Effect.flatMap(turnsOf(realm), ({ awaited }) => {
    const these = plugins.map((plugin): Awaited => ({ plugin, wait }))
    return Effect.acquireUseRelease(SubscriptionRef.update(awaited, (all) => [...all, ...these]), () => during, () => SubscriptionRef.update(awaited, (all) => all.filter((x) => !these.includes(x))))
  })
  /** The operation that a caller would use for it. */
  const perform = (ask: Ask, target: PluginId, action: Action, domain: Domain, { cold, onLeak, ...limits }: StopLimits, { isMeant = () => true, wayBack }: { readonly isMeant?: (r: Registration) => boolean; readonly wayBack?: WayBack | undefined } = {}): Effect.Effect<unknown, OperationError> => {
    const named = namedIn(registry, domain.realm, target.id)
    // By now somebody else may have installed another one under that name, which is not the list's to change.
    const own = () => { const r = named.find(); return r && isPartOf(domain)(r) && isMeant(r) ? r : undefined }
    switch (action.do) {
      case "install": return install(ask, domain, action.def, action.config, { disabled: action.disabled, ...action.policy })
      case "replace": return awaiting(domain.realm, "stop", [named])(operate(ask, { operation: "replace", def: action.def, config: action.config, ...only("wayBack", wayBack), ...(cold && { cold }) }, own, target, limits))
      case "reconfigure": return awaiting(domain.realm, "stop", [named])(operate(ask, { operation: "reconfigure", config: action.config, ...(cold && { cold }) }, own, target, limits))
      case "disable": return awaiting(domain.realm, "stop", [named])(operate(ask, { operation: "disable" }, own, target, limits))
      case "remove": return awaiting(domain.realm, "stop", [named])(operate(ask, { operation: "remove", onLeak }, own, target, limits))
      // A list asks for these only of a plugin that is off or has failed for good: they wait for nothing.
      case "enable": case "retry": return operate(ask, { operation: action.do }, own, target)
    }
  }
  const carryOut = Effect.fnUntraced(function* ({ ask, mayGoOn }: ListCall, found: Plan, domain: Domain, limits: StopLimits, { of }: Pick<Aftermath, "of">) {
    const report = reportOf(found), noted = of(ask)
    /** What was done of one step, and what stopped it. */
    const take = Effect.fnUntraced(function* (step: Step) {
      const { actions, target } = step
      const made: Array<Action["do"]> = []
      for (const action of actions) {
        yield* mayGoOn
        const reason = yield* wrongWith(perform(noted, target, action, domain, limits))
        if (reason && isOfList(reason)) return yield* reason
        if (reason) return { target, made, reason }
        made.push(action.do)
      }
      return { target, made }
    })
    const removes = found.steps.filter(({ leaves }) => leaves === "nothing"), others = found.steps.filter(({ leaves }) => leaves !== "nothing")
    // Nothing but what it uses itself has to wait for a plugin that is slow to go.
    const taken = [...yield* usersFirst(removes, (step) => found.usersOf(step).filter((x) => removes.includes(x)), take), ...yield* Effect.forEach(others, take)]
    for (const { made, reason, target } of taken) {
      for (const x of made) report[LISTS[x]].push(target)
      if (reason) report.rejected.push({ ...target, reason })
    }
    yield* mayGoOn
    for (const { reason, ...plugin } of report.rejected) yield* identified(plugin)(Effect.logWarning(`Bridger: a list of realm ${plugin.realm} is not applied to plugin ${plugin.id}: ${reason.message}`))
    return report
  })
  /** Takes back what was made, the last one first. */
  const takeBack = Effect.fnUntraced(function* ({ mayGoOn, undoing }: ListCall, applied: ReadonlyArray<Applied>, domain: Domain, limits: StopLimits) {
    const undone: Array<ApplyRolledBack["undone"][number]> = [], notUndone: Array<PartialApply["notUndone"][number]> = []
    for (const { action, made, target, undo } of applied.toReversed()) {
      if (!undo) continue
      const reason = yield* Effect.matchEffect(mayGoOn, { onFailure: Effect.succeed, onSuccess: () => wrongWith(perform(undoing(made), target, undo.back, domain, limits, { isMeant: undo.isDue })) })
      const change = { ...target, action: action.do }
      if (!reason) undone.push(change)
      else notUndone.push({ ...change, reason: reason._tag === "UnknownPlugin" ? new ChangedSinceApply(target) : reason })
    }
    return { undone, notUndone }
  })
  /** The first plugin that the list would stop, and that cannot close before the caller lets go of what it holds: nothing is begun then. */
  const heldAgainst = ({ steps }: Plan, realm: Realm) => Effect.flatMap(callerIn(registry), (caller) => between(() => Effect.sync(() => steps.find(({ actions, target }) => {
    const r = thereIn(realm)(target)
    return r !== undefined && actions.some(isStop) && caller.holdsUp("stop")(r)
  })?.target)))
  /** All of it, or as it was before (BEH-BR-322 to 326). */
  const applyWhole = Effect.fnUntraced(function* (list: ListCall, found: Plan, domain: Domain, limits: StopLimits, watched: ReadonlyArray<PluginId>, timeout: Duration.Input | undefined) {
    const wrong = [...found.rejected, ...found.steps.flatMap((step) => { const reason = refusedStart(step, domain.realm, { refusal }); return reason ? [{ ...step.target, reason }] : [] })]
    if (wrong.length > 0) return yield* new ApplyRolledBack({ failed: wrong, undone: [] })
    const stuck = yield* heldAgainst(found, domain.realm)
    if (stuck) return yield* new WouldDeadlock(stuck)
    const wants = wanting.ofCall(), ranBefore = yield* between(() => Effect.sync(() => [...registry.plugins.values()].filter(({ status }) => status.state === "active")))
    const applied: Array<Applied> = []
    const giveUp = Effect.fnUntraced(function* (failed: ApplyRolledBack["failed"], halfDone: PartialApply["notUndone"] = []) {
      const { notUndone, undone } = yield* takeBack(list, applied, domain, limits), left = [...halfDone, ...notUndone]
      // Whoever goes on after the failure finds what ran before running again. A closing host brings nobody back.
      const back = [...applied.map(({ target }) => namedIn(registry, domain.realm, target.id)), ...[...ranBefore, ...wants.ran()].map((r) => namedLike(registry, r))]
      const last = applied.at(-1), asLeft = new Set(left.map(keyOf))
      /** Also those that failed only while it was taken back: with one half of it still new. What a step has left behind stays as it is. */
      const failedOnes = () => downAmong(registry, wants.broken().forGood.filter((r) => r.status.state === "failed" && !asLeft.has(keyOf(nameOf(r)))))
      const look = awaiting(domain.realm, "rest", back)(Effect.map(settling.rest(() => standingOf(registry, back), Effect.sync(failedOnes), { onStuck: "pass over" }), ({ told }) => told))
      /** One whose cleanup runs again is started only after that. */
      const retrying = (ask: Ask) => (r: Registration): Ask => (operation, subject, change) => awaiting(domain.realm, "stop", [namedLike(registry, r)])(ask(operation, subject, change))
      const still = yield* Effect.catchTag(last ? revive(retrying(list.undoing(last.made)), look) : look, "HostClosed", () => Effect.sync(failedOnes))
      // Of a list that has changed nothing none of these is the fault.
      if (last) left.push(...still.map(({ why }) => ({ ...whyNotUp(why), action: "retry" as const })))
      if (left.length === 0) return yield* new ApplyRolledBack({ failed, undone })
      const error = new PartialApply({ failed, undone, notUndone: left }), { correlationId } = list.origin
      yield* Effect.logError(`Bridger: reconcile ${correlationId} of the list ${domain.scope} in realm ${domain.realm.id}: ${error.message}`)
      yield* tell({ type: "reconcile-partial", realm: domain.realm.id, scope: domain.scope, correlationId, notUndone: left.map(({ action, id, realm }) => ({ id, realm, action })) })
      return yield* error
    })
    /** Waits until all is at rest but what these steps are still to change, and takes all back when something does not stand. */
    const proven = Effect.fnUntraced(function* (later: ReadonlyArray<Step>) {
      const open = new Set(later.map(({ target }) => keyOf(target))), isDone = (x: PluginId) => !open.has(keyOf(x)), names = watched.filter(isDone)
      // A plugin may wait for what a later step brings.
      const mayWait = later.some(({ leaves }) => leaves !== "nothing" && !leaves.disabled), enough: Enough = mayWait ? "in place or waits" : "in place"
      const stand: Wanted = { ...toStand(domain.realm, names), enough }, rest = awaiting(domain.realm, "rest", [...stand.named, ...wants.ran().map((r) => namedLike(registry, r))])(wants.met(stand, timeout)), last = applied.at(-1)
      const end = yield* Effect.result(Effect.tap(rest, ({ waited }) => waited === "deadlock" ? Effect.void : list.mayGoOn))
      if (Result.isFailure(end)) return yield* last ? giveUp([{ ...last.target, reason: end.failure }]) : end.failure
      // One that somebody has removed meanwhile is no failure of the list here (BEH-BR-322). With "fail" it is.
      const rested = end.success
      const down = [...rested.told.own.filter((x) => x.state !== "uninstalled"), ...rested.told.others.filter((x) => isDone(x) && !(mayWait && x.state === "waiting"))]
      switch (rested.waited) {
        case "deadlock": {
          const { stuck } = rested, reason = new WouldDeadlock(stuck)
          // What has failed has not failed for that.
          return yield* last ? giveUp([...down.filter((x) => x.state === "failed").map((x) => whyNotUp(x)), { ...stuck, reason }]) : reason
        }
        case "settled": case "timeout": if (down.length > 0) return yield* giveUp(down.map((x) => whyNotUp(x, rested.waited === "timeout" ? rested.moving : [])))
      }
    })
    for (const [at, step] of found.steps.entries()) for (const [i, action] of step.actions.entries()) {
      const { target } = step
      if (i === 0 && step.isIrreversible) yield* proven(found.steps.slice(at))
      let change: Applied | undefined
      const before = action.do === "replace" ? thereIn(domain.realm)(target) : undefined, wayBack: WayBack | undefined = before && { by: "undo", def: before.def }
      // Until the list stands as a whole, or is taken back.
      if (before && wayBack) yield* Effect.addFinalizer(() => endWayBack(before, wayBack))
      // Read when it is approved: that may take long, and others go on meanwhile.
      const ask: Ask = (operation, subject, run) => list.ask(operation, subject, (call) => Effect.suspend(() => {
        change = { target, action, undo: undoOf(action, thereIn(domain.realm)(target)), made: call.origin }
        return run(call)
      }))
      const reason = yield* Effect.matchEffect(list.mayGoOn, { onFailure: Effect.succeed, onSuccess: () => wrongWith(perform(wants.of(ask), target, action, domain, limits, { wayBack })) })
      if (!reason) { applied.push(present(change, "the change that was made")); continue }
      return yield* giveUp([{ ...target, reason }], isHalfDone(reason) ? [{ ...target, action: action.do, reason }] : [])
    }
    yield* proven([])
    const report = reportOf(found)
    for (const { action, target } of applied) report[LISTS[action.do]].push(target)
    return report
  }, Effect.scoped)
  return (scope: string, given: ReadonlyArray<DesiredPlugin>, { cold = LIST.cold, drain, expect, onDrainTimeout, onFailure = LIST.onFailure, onUnchanged = "record", prune = LIST.prune, pruneAcknowledgeLeaks = LIST.pruneAcknowledgeLeaks, retryFailed = LIST.retryFailed, timeout, ...options }: ReconcileOptions = {}) => {
    const desired = asGiven(given), waits: StopOptions = { ...only("drain", drain), ...only("onDrainTimeout", onDrainTimeout) }, limits: StopLimits = { ...waits, cold, onLeak: pruneAcknowledgeLeaks ? "acknowledge" : "keep" }
    return (realm: Realm): Effect.Effect<ReconcileReport, UnknownRealm | AnyFailure> => {
      const domain = { realm, scope }, now = (refused?: Refused) => planOf(registry, desired, domain, { onFailure, prune, retryFailed, ...only("refused", refused) })
      /** What the list needs now, if that is what `expect` says. Asked before anything is on record, and again once the list has its turn. */
      const agreed = expect && Effect.flatMap(planning(scope, desired, { ...waits, cold, onFailure, prune, pruneAcknowledgeLeaks, retryFailed })(realm), ({ found, plan }) => {
        const mismatches = mismatchesOf(expect, plan)
        return mismatches.length === 0 ? Effect.succeed(found) : Effect.fail(new PlanStale({ mismatches }))
      })
      const applied = <A extends object>(apply: (list: ListCall, found: Plan) => Effect.Effect<A, ReconcileError | UnknownRealm | WouldDeadlock | ApplyError>) => byList<A, ReconcileError | UnknownRealm | WouldDeadlock | ApplyError | PlanStale>(options, { realm: realm.id, scope }, () => operationsOf(now(), onFailure), (list) => inTurn(realm, list, Effect.gen(function* () {
        if (isClosing(registry)) return yield* new HostClosed()
        // In one step with the realm: the wait for its turn may have been long, and another realm of that name has plugins of its own.
        const found = yield* agreed ?? planAhead((refused) => between(() => Effect.map(admitting(registry, realm), () => now(refused))), realm, { fits, refusal })
        yield* list.reasonFor(operationsOf(found, onFailure))
        for (const target of found.unidentified) yield* identified(target)(Effect.logWarning(`Bridger: a list replaces plugin ${target.id}, as nothing tells whether it is the same: give it a meta.version and a meta.digest`))
        return done(yield* apply(list, found))
      })), agreed).pipe(Effect.catchTag("OperationRejected", Effect.die)) // no gate is asked about the list itself
      const listed = desired.map((entry): PluginId => ({ id: idOf(entry), realm: realm.id }))
      const wantedOf = (found: Plan): Wanted => {
        switch (onFailure) {
          case "fail": case "report": return toRun(realm, found)
          case "undo": return toStand(realm, listed)
        }
      }
      /** The report on a list that leaves nothing to do or to wait for. */
      const inPlace = between(() => Effect.sync((): ReconcileReport | undefined => {
        const found = now(), isUp = shortOf(registry, wantedOf(found)).length === 0
        return !isClosing(registry) && isOpen(realm) && found.steps.length === 0 && found.rejected.length === 0 && isUp ? reportOf(found) : undefined
      }))
      const unlessInPlace = <E>(call: Effect.Effect<ReconcileReport, E>): Effect.Effect<ReconcileReport, E | UnknownRealm | RealmRetiring | HostClosed | PlanStale> => {
        switch (onUnchanged) {
          case "record": return call
          case "skip": return Effect.flatMap(Effect.andThen(agreed ?? Effect.void, inPlace), (report) => report ? Effect.succeed(report) : call)
        }
      }
      const carriedOut = applied((list, found) => {
        const wants = wanting.ofCall()
        return Effect.map(carryOut(list, found, domain, limits, wants), (report) => ({ wants, report }))
      })
      switch (onFailure) {
        case "report": return unlessInPlace(Effect.map(carriedOut, ({ report }) => report))
        case "fail": return unlessInPlace(Effect.flatMap(carriedOut, ({ report, wants }) => Effect.gen(function* () {
          const { told, waited } = yield* wants.met(toRun(realm, report), timeout), down = [...told.own, ...told.others]
          return report.rejected.length + down.length === 0 ? report : yield* new ListNotApplied({ list: scope, realm: realm.id, report, inactive: down, waited })
        })))
        case "undo": return unlessInPlace(applied((list, found) => applyWhole(list, found, domain, limits, listed, timeout)))
      }
    }
  }
}
