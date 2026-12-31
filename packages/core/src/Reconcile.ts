// Making the plugins of a realm match a list (references/core behaviour 18): what has to be done, in which order, and doing it. Reads the registrations; changes them only by the operations it is given.
import { Cause, Deferred, type Duration, Effect, Equal, Exit, Option, Result, SubscriptionRef } from "effect"
import type { Origin } from "./Attribution.js"
import { heldHere } from "./CodeContext.js"
import { ownOf } from "./Configuration.js"
import { ENTRY, idOf, type DesiredPlugin } from "./Desired.js"
import { ActivationFailed, ApplyRolledBack, ChangedSinceApply, Conflict, InvalidDefinition, ListNotApplied, NotActive, NotOwned, OperationRejected, PartialApply, PolicyMismatch, RemovalHeldBack, UnknownRealm, HostClosed, type AuditUnavailable, type ConfigInvalid, type DefinitionError, type OperationError, type RealmRetiring, type ReasonRequired, type ReplaceRolledBack, type Superseded, type Unattributed, WouldDeadlock } from "./Errors.js"
import { STOP, type InstallOptions, type StopOptions } from "./Handle.js"
import { HostLink } from "./HostLink.js"
import { Plugins } from "./Installed.js"
import { byCodeUnit } from "./internal/byCodeUnit.js"
import { copied } from "./internal/copied.js"
import { checkDefinition } from "./internal/definition.js"
import { only } from "./internal/only.js"
import { ordered, reachable, waitsAmong } from "./internal/ordered.js"
import { notOneOf, unknownName, type Names } from "./internal/options.js"
import { present } from "./internal/present.js"
import { isLeaving, verdictOn, type Asked } from "./Legality.js"
import { brokenAmong, inactiveAmong, inactiveIn, isAsListed, isUnsettled, runningWith, standingOf, withThoseAfter, type Named } from "./Observation.js"
import type { Operations } from "./Operations.js"
import { done, finding, type Ask, type ListCall, type Oversight } from "./Oversight.js"
import * as Plugin from "./Plugin.js"
import { policyWithin, UNBOUND, type Policy } from "./Policy.js"
import { keyOf, type Realm } from "./Realm.js"
import { configOf, isSameConfig, nameOf, OFF, pendingOf, turnedOffBy, type Own, type Registration } from "./Registration.js"
import { checkAgain, checkInstall, childrenOf, closesAfter, familyOf, find, inactiveOf, isClosing, isInstalled, isRequiredBy, missing, type Defined, type Registry, admitting } from "./Resolver.js"
import type { Revisions } from "./Revisions.js"
import type { Settling } from "./Settling.js"
import type { PluginId } from "./Snapshot.js"
import { identified } from "./Telemetry.js"

/**
 * What a call does about a plugin that is not as the list wants it.
 * "fail": it makes all the other changes, waits until the listed plugins run, and fails with `ListNotApplied` when a change was not possible, or a plugin has failed or
 * waits for a service that nobody is about to bring; also one that the list does not name, but that ran just before a change of the list and that this has broken. The error says all of that, and what was changed. A plugin that the list no longer names stays (`RemovalHeldBack`)
 * when the one that was to provide its service instead is known to be refused: else the call would only take something away. "report" does the same.
 * "report": the same changes, but it does not wait and does not fail: `rejected` of the report says what was not possible, and nothing tells of a build that then fails.
 * "undo": all of the list or nothing. It waits as "fail" does, and when a change is not possible, or a listed plugin does not run,
 * every change is taken back, the last one first, what has failed meanwhile because of it is started again, and the call fails:
 * `ApplyRolledBack`, or `PartialApply` when that did not work for all. Each step back is an ordinary change, with its own approval and records,
 * and leaves alone what another call has changed meanwhile. It is no transaction: others see the steps, plugins start afresh, and
 * what they did outside the program stays done.
 */
export type OnListFailure = "fail" | "report" | "undo"
/** `drain` and `onDrainTimeout` are for each plugin that the list stops, whatever for, with all that has to stop with it. What the list has done before one runs out of time stays done. */
export interface ReconcileOptions<Mode extends OnListFailure = OnListFailure> extends StopOptions {
  /** Default: "fail". */
  readonly onFailure?: Mode
  /** How long to wait until the listed plugins run. One that is still on its way then counts as one that does not. Default: until none of them changes by itself any more. */
  readonly timeout?: Mode extends "report" ? never : Duration.Input
  /** Removes the plugins that the last list of this name has installed and this one does not name. Default: true. */
  readonly prune?: boolean
  /** Also starts the listed plugins that have failed and are as the list wants them, as `retry` does. Default: false, so that a list applied again and again does not repeat a build that fails. */
  readonly retryFailed?: boolean
  /**
   * When each plugin is as the list wants it, and runs. "record": the call is on record like any other, which tells who applied the list, and when. "skip": it ends with its report and
   * asks nobody: for a list that is applied on each request, such as that of a tenant. As soon as there is anything to do or to wait for, both are the same. Default: "record".
   */
  readonly onUnchanged?: "record" | "skip"
}
/** By what it does about a failure: one that does not wait takes no `timeout`. */
export const RECONCILE = {
  report: { ...STOP, onFailure: true, prune: true, retryFailed: true, onUnchanged: true },
  waiting: { ...STOP, onFailure: true, prune: true, retryFailed: true, onUnchanged: true, timeout: true }
} satisfies { readonly waiting: Names<ReconcileOptions>; readonly report: Names<Omit<ReconcileOptions, "timeout">> }
/** What the call as a whole fails with; what goes wrong with one plugin is in the report. */
export type ReconcileError = Unattributed | ReasonRequired | AuditUnavailable | RealmRetiring | HostClosed
/** What a call with "undo" fails with besides. */
export type ApplyError = ApplyRolledBack | PartialApply
type AnyFailure = ReconcileError | WouldDeadlock | ApplyError | ListNotApplied
/**
 * What a call can fail with, by its `onFailure`. `WouldDeadlock`, before anything has changed: another list has its turn, and waits for a plugin that the caller holds, or whose
 * build or finalizer it is. With "undo" also when the list itself would have to stop such a plugin; else that change is `rejected` with it.
 */
export type ReconcileFailure<Mode extends OnListFailure> = ReconcileError | WouldDeadlock | (Mode extends "undo" ? ApplyError : Mode extends "fail" ? ListNotApplied : never)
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

type Action =
  | { readonly do: "install"; readonly def: Plugin.Installable; readonly config: Own; readonly disabled: boolean; readonly policy: Policy }
  | { readonly do: "replace"; readonly def: Plugin.Installable; readonly config: Own }
  /** Without a value the plugin gives up the one it has. */
  | { readonly do: "reconfigure"; readonly config: Own }
  | { readonly do: "disable" | "enable" | "remove" | "retry" }
/** Whether the plugin stops for it. A `reconfigure` may, or change it live: the operation tells. */
const isStop = (action: Action): boolean => {
  switch (action.do) {
    case "replace": case "disable": case "remove": return true
    case "install": case "reconfigure": case "enable": case "retry": return false
  }
}
/** All that one plugin needs, in this order. */
interface Step {
  readonly target: PluginId
  readonly actions: ReadonlyArray<Action>
  /** What is there afterwards. */
  readonly leaves: "nothing" | { readonly def: Plugin.Installable; readonly disabled: boolean; readonly policy: Policy }
}
interface Diff {
  readonly steps: ReadonlyArray<Step>
  /** Of a step that stops something: those of the others that do, and whose plugin needs this one. */
  readonly usersOf: (step: Step) => ReadonlyArray<Step>
  readonly unchanged: ReadonlyArray<PluginId>
  readonly rejected: ReadonlyArray<PluginId & { readonly reason: EntryError }>
  readonly expectedActive: ReadonlyArray<PluginId>
}

/** Without a digest, equal versions prove nothing: that may be another build of it. */
const isSame = (a: Plugin.Installable, b: Plugin.Installable): boolean => {
  if (a === b) return true
  const hasSameMeta = a.meta?.version === b.meta?.version && a.meta?.digest === b.meta?.digest
  if (membersOf(a) || membersOf(b)) return hasSameMeta && isSameGroup(membersOf(a), membersOf(b))
  return hasSameMeta && a.meta?.version !== undefined && a.meta.digest !== undefined
}
/** Whether it counts as another one only because nothing tells that it is the same. */
const isUnidentified = (a: Plugin.Installable, b: Plugin.Installable) => a.meta?.version === b.meta?.version && a.meta?.digest === b.meta?.digest && (a.meta?.version === undefined || a.meta.digest === undefined)
const membersOf = (def: Plugin.Installable) => Plugin.isLazy(def) ? undefined : def.group
/** A group has no code of its own, but settings for its members, which no version of it would tell of. */
const isSameGroup = (a: ReadonlyArray<Plugin.Member> | undefined, b: ReadonlyArray<Plugin.Member> | undefined): boolean =>
  a !== undefined && a.length === b?.length && a.every(({ plugin, ...options }, i) => {
    const { plugin: other, ...others } = present(b[i], "a member of a group")
    return isSame(plugin, other) && Equal.equals(options, others)
  })

/** What gives the plugin the definition and the configuration of the entry. What an operation in flight will still make of it counts as well as what it has now. */
const changeFor = (r: Registration, { config, plugin }: DesiredPlugin): Action | undefined => {
  const { def, override } = r, pending = pendingOf(r), listed = ownOf(config)
  // One in flight refuses a `reconfigure`, and may wait for good: only another `replace` completes it or puts it right.
  // So also while a stop of the host's own delays it, when `incoming` does not count it: that asks what is reserved, this what is still to come.
  if (!isSame(def, plugin) || pending?.request.operation === "replace") return { do: "replace", def: plugin, config: listed }
  const coming = pending && configOf(pending.request)
  const isKept = isSameConfig(override, listed.override) && (!coming || isSameConfig(coming.override, listed.override))
  return isKept ? undefined : { do: "reconfigure", config: listed }
}
const actionsFor = (r: Registration, entry: DesiredPlugin): ReadonlyArray<Action> => {
  const change = changeFor(r, entry), changes = change ? [change] : [], isOff = turnedOffBy(r.status) === "operator"
  // Off first and on last, so that nothing is built that would stop again at once.
  if (entry.disabled) return isOff ? changes : [{ do: "disable" }, ...changes]
  return isOff || pendingOf(r)?.request.operation === "disable" ? [...changes, { do: "enable" }] : changes
}

/** Its list of interceptions names one that there is not, or one twice. */
const misnamed = ({ catalog }: Registry, { mandatoryInterceptionIds: ids = [] }: DesiredPlugin, { id }: PluginId) => {
  const wrong = ids.find((x, i) => !catalog.has(x) || ids.indexOf(x) !== i)
  return wrong === undefined ? undefined : new InvalidDefinition({ id, reason: catalog.has(wrong) ? `mandatoryInterceptionIds names ${wrong} twice` : `mandatoryInterceptionIds names ${wrong}, which the host does not know` })
}
/** What the plugin has for as long as it is installed, and the entry wants otherwise. */
const mismatched = ({ policy }: Registration, { allowChildren = true, mandatoryInterceptionIds: ids = [] }: DesiredPlugin, target: PluginId) => {
  const has = policy.mandatoryInterceptions.map(({ id }) => id), fields: PolicyMismatch["fields"] = [
    ...(has.length !== ids.length || ids.some((id, i) => id !== has[i]) ? ["mandatoryInterceptionIds" as const] : []), ...(policy.allowChildren !== allowChildren ? ["allowChildren" as const] : [])
  ]
  return fields.length > 0 ? new PolicyMismatch({ ...target, fields }) : undefined
}

/** By what the definitions declare: the ones that provide what `x` requires, as it means it in its realm. */
const providersAmong = <X extends Defined>(all: ReadonlyArray<X>) => (x: Defined): ReadonlyArray<X> => all.filter((provider) => isRequiredBy(provider, x))
/** Runs `run` for all at the same time, but for those that need one of the others: each goes once all that need it have ended, however that went. */
const usersFirst = <X, A, E>(items: ReadonlyArray<X>, usersOf: (x: X) => ReadonlyArray<X>, run: (x: X) => Effect.Effect<A, E>): Effect.Effect<Array<A>, E> => Effect.suspend(() => {
  const waitsFor = waitsAmong(items, usersOf), ended = new Map(items.map((x) => [x, Deferred.makeUnsafe<void>()])), endOf = (x: X) => present(ended.get(x), "an item to run")
  // No two wait for each other, so each of these ends.
  return Effect.forEach(items, (x) => Effect.andThen(Effect.forEach(present(waitsFor.get(x), "an item to run"), (y) => Deferred.await(endOf(y)), { discard: true }), Effect.ensuring(run(x), Deferred.succeed(endOf(x), undefined))), { concurrency: "unbounded" })
})
/** The same for plugins as they are now. */
export const dependentsFirst = <A, E>(registry: Registry, plugins: ReadonlyArray<Registration>, run: (r: Registration) => Effect.Effect<A, E>): Effect.Effect<Array<A>, E> => {
  const providers = providersAmong([...registry.plugins.values()]), uses = new Map(plugins.map((r) => [r, reachable(r, providers)]))
  return usersFirst(plugins, (r) => plugins.filter((x) => x !== r && present(uses.get(x), "a plugin that goes").has(r)), run)
}

/** Goes through the steps without taking them: says what each would be refused for once those before it are done. */
const rehearsal = (registry: Registry, realm: Realm) => {
  const plugins = Plugins.of(registry.plugins.values()), then: Registry = { ...registry, plugins }
  /** Children go with the run that mounted them. */
  const withoutChildren = (parent: Registration) => {
    for (const child of childrenOf(then, parent)) {
      plugins.delete(keyOf(nameOf(child)))
      withoutChildren(child)
    }
  }
  return ({ actions, leaves, target }: Step): DefinitionError | undefined => {
    const name = keyOf(target), r = plugins.get(name)
    if (leaves !== "nothing") {
      const { def, disabled } = leaves, isNew = actions.some((x) => x.do === "replace" || x.do === "enable" || x.do === "retry")
      const error = r === undefined ? checkInstall(then, { realm }, def, disabled) : isNew ? checkAgain(then, { realm }, def, disabled) : undefined
      if (error) return error
    }
    if (r && actions.some((x) => x.do !== "reconfigure" && x.do !== "enable")) withoutChildren(r)
    if (leaves === "nothing") plugins.delete(name)
    else plugins.set(name, { def: leaves.def, realm, interceptions: { source: "install", list: [] }, policy: leaves.policy, link: HostLink.none, discardedFailures: 0, status: leaves.disabled ? OFF : { state: "waiting" } })
    return undefined
  }
}

/** A step for an entry of the list. */
type Change = Step & { readonly leaves: Exclude<Step["leaves"], "nothing"> }

/** What a list speaks for: what it has installed under its name, the `scope`, in one realm, whatever the other realms call theirs. */
interface Domain { readonly realm: Realm; readonly scope: string }
const isPartOf = ({ realm, scope }: Domain) => (r: Registration): boolean => r.realm === realm && r.scope === scope

const ownerOf = ({ parent, scope }: Registration): NotOwned["owner"] =>
  parent ? { by: "plugin", id: parent.registration.def.id } : scope === undefined ? { by: "install" } : { by: "list", scope }

/** Whether the step brings a plugin that provides what `r`, of the same realm, does: the two cannot both be there. */
const takesPlaceOf = (r: Registration, { leaves }: Step): boolean => leaves !== "nothing" && !leaves.disabled && r.def.provides.some(({ key }) => leaves.def.provides.some((x) => x.key === key))
interface HowToDiffer { readonly prune: boolean; readonly retryFailed: boolean; /** By id, what is known to be wrong with an entry beside what the registrations tell. */ readonly refused: ReadonlyMap<string, EntryError> }
/** A function of what it is given alone, so that the same list and registrations always give the same steps. */
const diff = (registry: Registry, desired: ReadonlyArray<DesiredPlugin>, domain: Domain, { prune, refused, retryFailed }: HowToDiffer): Diff => {
  const { realm } = domain, isOwn = isPartOf(domain)
  const listed = new Map<string, number>(), rejected: Array<Diff["rejected"][number]> = [], unchanged: Array<PluginId> = [], entries: Array<Change> = [], refusedEntries: Array<Step> = []
  for (const entry of desired) listed.set(idOf(entry), (listed.get(idOf(entry)) ?? 0) + 1)
  const refusalOf = (entry: DesiredPlugin, target: PluginId, r: Registration | undefined): EntryError | undefined => {
    // The types rule it out, but a list may come from a file: taken for one of this realm, it would run for the wrong tenant.
    if (entry.realm !== undefined) return new InvalidDefinition({ id: target.id, reason: "a list is that of one realm, and its entries name none: give each realm its own, by `reconcile` of its handle" })
    // `disable` for `disabled` would start it.
    const unknown = unknownName({ ...ENTRY, realm: true }, entry)
    if (unknown !== undefined) return new InvalidDefinition({ id: target.id, reason: `in its entry ${notOneOf(ENTRY, unknown)}` })
    if ((listed.get(target.id) ?? 0) > 1) return new InvalidDefinition({ id: target.id, reason: "the list names it more than once" })
    if (r && !isOwn(r)) return new NotOwned({ ...target, list: domain.scope, owner: ownerOf(r) })
    return checkDefinition(entry.plugin) ?? misnamed(registry, entry, target) ?? (r && mismatched(r, entry, target)) ?? (r && isLeaving(registry, r) ? new Conflict({ ...target, pending: "remove" }) : undefined)
  }
  /** One that failed to close is not for a list to start: somebody has to see to what it left. */
  const withRetry = (r: Registration, actions: ReadonlyArray<Action>): ReadonlyArray<Action> =>
    retryFailed && actions.length === 0 && verdictOn(registry, r, { operation: "retry" }).kind === "starts" ? [{ do: "retry" }] : actions
  for (const entry of desired) {
    const target = { id: idOf(entry), realm: realm.id }, r = find(registry, target), reason = refusalOf(entry, target, r) ?? refused.get(target.id), { config, disabled = false, plugin: def } = entry
    if (reason) {
      rejected.push({ ...target, reason })
      refusedEntries.push({ target, actions: [], leaves: { def, disabled, policy: UNBOUND } })
      continue
    }
    const policy = policyWithin(UNBOUND, { ...entry, mandatoryInterceptions: (entry.mandatoryInterceptionIds ?? []).map((id) => present(registry.catalog.get(id), `the interception ${id}`)) })
    const actions: ReadonlyArray<Action> = r ? withRetry(r, actionsFor(r, entry)) : [{ do: "install", def, config: ownOf(config), disabled, policy }]
    if (actions.length === 0) unchanged.push(target)
    else entries.push({ target, actions, leaves: { def, disabled, policy } })
  }

  // First what stops, dependents before their providers: that makes room for what comes.
  const all = [...registry.plugins.values()], providers = providersAmong(all)
  const pruned = prune ? all.filter((r) => isOwn(r) && !listed.has(r.def.id)).map((r): Step => ({ target: nameOf(r), actions: [{ do: "remove" }], leaves: "nothing" })) : []
  pruned.sort(({ target: a }, { target: b }) => byCodeUnit(a.id, b.id))
  const stopsFirst = ({ actions }: Step) => actions[0]?.do === "disable", stops = [...pruned, ...entries.filter(stopsFirst)]
  const installed = ({ target }: Step) => present(registry.plugins.get(keyOf(target)), `the plugin ${target.id}`)
  const uses = new Map(stops.map((step) => [step, reachable(installed(step), providers)]))
  const inUseBy = new Map(stops.map((step) => [step, stops.filter((x) => x !== step && present(uses.get(x), "a step that stops").has(installed(step)))]))
  // Then what changes, providers before their dependents, as the list describes them.
  const changes = entries.filter((step) => !stopsFirst(step)).map((step) => ({ step, realm, def: step.leaves.def })), providersOf = providersAmong(changes)

  const inOrder = [...ordered(stops, (step) => present(inUseBy.get(step), "a step that stops")), ...ordered(changes, providersOf).map(({ step }) => step)]
  /** The removals that would only take something away: of a plugin in whose place a refused one was to come, and of what that plugin needs. */
  const pointless = (steps: ReadonlyArray<Step>, refused: ReadonlyArray<Step>): ReadonlyMap<Step, EntryError> => {
    const removes = steps.filter(({ leaves }) => leaves === "nothing")
    const stay = new Map(removes.flatMap((step): Array<[Step, EntryError]> => {
      const instead = refused.find((x) => takesPlaceOf(installed(step), x))
      return instead ? [[step, new RemovalHeldBack({ ...step.target, because: { is: "refused", plugin: instead.target } })]] : []
    }))
    for (const user of stay.keys()) for (const step of removes)
      if (!stay.has(step) && present(uses.get(user), "a step that stops").has(installed(step))) stay.set(step, new RemovalHeldBack({ ...step.target, because: { is: "still there", plugin: user.target } }))
    return stay
  }
  /** What stays may be in the way of another entry, whose own removal is then pointless too. Each round takes a step away, so the last one comes. */
  const possible = (steps: ReadonlyArray<Step>, before: ReadonlyArray<Step>): ReadonlyArray<Step> => {
    const refuses = rehearsal(registry, realm), wrong = new Map(steps.flatMap((step): Array<[Step, EntryError]> => { const reason = refuses(step); return reason ? [[step, reason]] : [] }))
    const refused = [...before, ...wrong.keys()], left = steps.filter((step) => !wrong.has(step)), stay = pointless(left, refused)
    for (const [{ target }, reason] of [...wrong, ...stay]) rejected.push({ ...target, reason })
    return stay.size === 0 ? left : possible(left.filter((step) => !stay.has(step)), refused)
  }
  const steps = possible(inOrder, refusedEntries)
  const wanted = new Set(desired.filter(({ disabled = false, plugin }) => !disabled && !Plugin.isLazy(plugin)).map(idOf))
  return { steps, usersOf: (step) => present(inUseBy.get(step), "a step that stops"), unchanged, rejected, expectedActive: Array.from(wanted, (id) => ({ id, realm: realm.id })) }
}

/** What a list, or a call with "undo" that takes it back, makes of a plugin. */
interface Shape { readonly def: Plugin.Installable; readonly override: Own["override"]; readonly isOff: boolean; readonly policy: Policy }
const shapeOf = ({ def, override, policy, status }: Registration): Shape => ({ def, override, policy, isOff: turnedOffBy(status) === "operator" })
const isShape = (r: Registration, x: Shape) => r.def === x.def && isSameConfig(r.override, x.override) && shapeOf(r).isOff === x.isOff
/** What there is once the action is done; nothing of a plugin that is not installed. */
const shapedBy = (before: Shape | undefined, action: Action): Shape | undefined => {
  if (action.do === "install") return { def: action.def, override: action.config.override, isOff: action.disabled, policy: action.policy }
  const x = present(before, "an installed plugin")
  switch (action.do) {
    case "remove": return undefined
    case "replace": return { ...x, def: action.def, override: action.config.override }
    case "reconfigure": return { ...x, override: action.config.override }
    case "enable": return { ...x, isOff: false }
    case "retry": return x
    case "disable": return { ...x, isOff: true }
  }
}
/** What gives the plugin the shape again that it had `before` the action. Nothing for a `retry`, which leaves the shape alone. */
const opposite = (action: Action, before: Shape | undefined): Action | undefined => {
  if (action.do === "install") return { do: "remove" }
  const { def, isOff, override, policy } = present(before, "an installed plugin"), config = { override }
  switch (action.do) {
    case "remove": return { do: "install", def, config, disabled: isOff, policy }
    case "replace": return { do: "replace", def, config }
    case "reconfigure": return { do: "reconfigure", config }
    case "enable": return { do: "disable" }
    case "retry": return undefined
    case "disable": return { do: "enable" }
  }
}
/** A change that a call with "undo" has made, with what it takes to take it back. */
interface Applied { readonly target: PluginId; readonly action: Action; readonly before: Shape | undefined; /** Its own record. */ readonly made: Origin }

/** What it needs of the host. Each operation has its own approval and records, by `ask`. */
export interface Hosting {
  readonly registry: Registry
  readonly between: Revisions["between"]
  readonly byList: Oversight["byList"]
  /** Installs it as one of the plugins of that domain. */
  readonly install: (ask: Ask, domain: Domain, def: Plugin.Installable, config: Own, options: Omit<InstallOptions, "config">) => Effect.Effect<unknown, OperationError>
  /** `find` is asked again until the operation is decided. */
  readonly operate: (ask: Ask, request: Asked, find: () => Registration | undefined, target: PluginId, options?: StopOptions) => Effect.Effect<unknown, OperationError>
  readonly revive: Operations["revive"]
  readonly settling: Settling
  /** Whether the configuration fits a plugin that is not there yet. */
  readonly fits: (def: Plugin.Installable, realm: Realm, config: Own) => Effect.Effect<void, ConfigInvalid>
  /** What the refusal list has against its start. */
  readonly refusal: (def: Plugin.Installable, realm: Realm) => string | undefined
  readonly tell: (event: { readonly type: "reconcile-partial"; readonly realm: string; readonly scope: string; readonly correlationId: string; readonly notUndone: ReadonlyArray<PluginId & { readonly action: Action["do"] }> }) => Effect.Effect<void>
}
const LISTS = { install: "installed", replace: "replaced", reconfigure: "reconfigured", enable: "enabled", disable: "disabled", remove: "removed", retry: "retried" } as const satisfies Record<Action["do"], keyof ReconcileReport>

const reportOf = ({ expectedActive, rejected, unchanged }: Diff): { readonly [K in keyof ReconcileReport]: Array<ReconcileReport[K][number]> } =>
  ({ installed: [], replaced: [], reconfigured: [], enabled: [], disabled: [], removed: [], retried: [], unchanged: [...unchanged], rejected: [...rejected], expectedActive: [...expectedActive] })
/** It concerns the whole list, and no plugin of it. */
export const isOfList = (reason: { readonly _tag: string }): reason is ReconcileError | UnknownRealm => {
  switch (reason._tag) {
    case "HostClosed": case "AuditUnavailable": case "Unattributed": case "ReasonRequired": case "UnknownRealm": case "RealmRetiring": return true
    default: return false
  }
}
/** Any other error is a fault of the host, not an answer that the caller could expect. */
export const failingFor = <Mode extends OnListFailure>(mode: Mode | undefined) => (error: AnyFailure): Effect.Effect<never, ReconcileFailure<Mode>> => isFailureOf(mode, error) ? Effect.fail(error) : Effect.die(error)
const isFailureOf = <Mode extends OnListFailure>(mode: Mode | undefined, error: AnyFailure): error is ReconcileFailure<Mode> => isOfList(error) || error._tag === "WouldDeadlock" || mode !== "report"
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
/** `isLimited`: nobody waits for it any longer, though it may still be on its way. */
const whyNotIn = (registry: Registry, isLimited: boolean) => (r: Registration): ActivationFailed | NotActive => {
  const x = present(inactiveOf(registry, r), "a plugin that is not active")
  return x.state === "failed" ? new ActivationFailed(x) : new NotActive({ plugins: [x], waited: isLimited && isUnsettled(registry)(r) ? "timeout" : "settled" })
}
/** The change did not come about, and yet the plugin is not as it was: its stop is parked, or it has failed to close. Somebody has to deal with that. */
const isHalfDone = (reason: ApplyRolledBack["failed"][number]["reason"]) => reason._tag === "CleanupError" || (reason._tag === "DrainTimeout" && reason.stop.state === "parked")
/** The lists of a realm, one after another. */
interface Turns {
  /** Done once the last of them has ended. */
  last: Effect.Effect<void>
  /** The plugins that the one whose turn it is waits for now. */
  readonly awaited: SubscriptionRef.SubscriptionRef<ReadonlyArray<PluginId>>
}
/** `reconcile` of a realm, but for the place of a build that calls it. */
export const makeReconcile = ({ between, byList, fits, install, operate, refusal, registry, revive, settling, tell }: Hosting) => {
  /** One list of a realm at a time: two would each act on what the other is changing. Other realms do not wait for a call, or an approval, that holds this one up. */
  const turns = new WeakMap<Realm, Turns>()
  const turnsOf = (realm: Realm) => Effect.suspend(() => {
    const there = turns.get(realm)
    if (there) return Effect.succeed(there)
    return Effect.map(SubscriptionRef.make<ReadonlyArray<PluginId>>([]), (awaited) => {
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
  const awaiting = (realm: Realm, ids: ReadonlyArray<PluginId>) => <A, E>(wait: Effect.Effect<A, E>): Effect.Effect<A, E> => Effect.flatMap(turnsOf(realm), ({ awaited }) => Effect.acquireUseRelease(
    SubscriptionRef.update(awaited, (all) => [...all, ...ids]), () => wait, () => SubscriptionRef.update(awaited, (all) => all.filter((x) => !ids.includes(x)))))
  /** The operation that a caller would use for it. */
  const perform = (ask: Ask, target: PluginId, action: Action, domain: Domain, limits: StopOptions, isMeant: (r: Registration) => boolean = () => true): Effect.Effect<unknown, OperationError> => {
    // By now somebody else may have installed another one under that name, which is not the list's to change.
    const own = () => { const r = find(registry, target); return r && isPartOf(domain)(r) && isMeant(r) ? r : undefined }
    switch (action.do) {
      case "install": return install(ask, domain, action.def, action.config, { disabled: action.disabled, ...action.policy })
      case "replace": return awaiting(domain.realm, [target])(operate(ask, { operation: "replace", def: action.def, config: action.config }, own, target, limits))
      case "reconfigure": return awaiting(domain.realm, [target])(operate(ask, { operation: "reconfigure", config: action.config }, own, target, limits))
      case "disable": case "remove": return awaiting(domain.realm, [target])(operate(ask, { operation: action.do }, own, target, limits))
      case "enable": case "retry": return operate(ask, { operation: action.do }, own, target)
    }
  }
  const carryOut = Effect.fnUntraced(function* ({ ask, mayGoOn }: ListCall, found: Diff, domain: Domain, limits: StopOptions, { asking }: ReturnType<typeof affectedBy>) {
    const report = reportOf(found)
    /** What was done of one step, and what stopped it. */
    const take = Effect.fnUntraced(function* (step: Step) {
      const { actions, target } = step
      const made: Array<Action["do"]> = []
      for (const action of actions) {
        yield* mayGoOn
        const reason = yield* wrongWith(perform(asking(ask, step), target, action, domain, limits))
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
  const takeBack = Effect.fnUntraced(function* ({ mayGoOn, undoing }: ListCall, applied: ReadonlyArray<Applied>, domain: Domain, limits: StopOptions) {
    const undone: Array<ApplyRolledBack["undone"][number]> = [], notUndone: Array<PartialApply["notUndone"][number]> = []
    for (const { action, before, made, target } of applied.toReversed()) {
      const back = opposite(action, before)
      if (!back) continue
      const left = shapedBy(before, action), isAsLeft = (r: Registration) => left !== undefined && isShape(r, left)
      const reason = yield* Effect.matchEffect(mayGoOn, { onFailure: Effect.succeed, onSuccess: () => wrongWith(perform(undoing(made), target, back, domain, limits, isAsLeft)) })
      const change = { ...target, action: action.do }
      if (!reason) undone.push(change)
      else notUndone.push({ ...change, reason: reason._tag === "UnknownPlugin" ? new ChangedSinceApply(target) : reason })
    }
    return { undone, notUndone }
  })
  /** What the list gives up for before it changes anything, as far as that can be told. */
  const refusedStarts = ({ steps }: Diff, realm: Realm) => steps.flatMap(({ actions, leaves, target }): ReadonlyArray<PluginId & { readonly reason: OperationRejected }> => {
    const start = leaves !== "nothing" && !leaves.disabled ? actions.find((x) => x.do !== "reconfigure") : undefined, reason = start && leaves !== "nothing" ? refusal(leaves.def, realm) : undefined
    return start && reason !== undefined ? [{ ...target, reason: new OperationRejected({ operation: start.do, target, refusal: { by: "refusal-list", reason } }) }] : []
  })
  /** What is wrong with an entry that is to take the place of a plugin which goes: asked before that one does. What a gate says, or the build comes to, nobody knows until then. */
  const refusedSuccessors = Effect.fnUntraced(function* (found: Diff, realm: Realm) {
    const going = found.steps.filter(({ leaves }) => leaves === "nothing").flatMap(({ target }) => find(registry, target) ?? [])
    const successors = found.steps.filter((step) => going.some((r) => takesPlaceOf(r, step)))
    const refused = new Map<string, EntryError>(refusedStarts({ ...found, steps: successors }, realm).map(({ id, reason }) => [id, reason]))
    for (const { actions, leaves, target } of successors) for (const action of actions) if (leaves !== "nothing" && "config" in action && !refused.has(target.id)) {
      const wrong = yield* Effect.flip(fits(leaves.def, realm, action.config)).pipe(Effect.option)
      if (Option.isSome(wrong)) refused.set(target.id, wrong.value)
    }
    return refused
  })
  /** The first plugin that the list would stop, and that cannot close before the caller lets go of what it holds: nothing is begun then. */
  const heldAgainst = ({ steps }: Diff) => Effect.flatMap(heldHere, (held) => between(() => Effect.sync(() => {
    const isHeld = closesAfter(registry, held)
    return steps.find(({ actions, target }) => {
      const r = find(registry, target)
      return r !== undefined && actions.some(isStop) && isHeld(r)
    })?.target
  })))
  /**
   * What runs and stops with what the list changes, as it is just before each change that is made through `asking`; and without what the list names itself, `others`. `broken` tells, once they are settled, which of the others
   * no longer run. One that has lost what the list has taken away on purpose is as it has to be, and so is what needs that one.
   */
  const affectedBy = ({ steps }: Diff, listed: ReadonlyArray<PluginId>) => {
    const isOneOf = (ids: ReadonlyArray<PluginId>) => { const keys = new Set(ids.map(keyOf)); return (r: Registration) => keys.has(keyOf(nameOf(r))) }
    const isChanged = isOneOf(steps.map(({ target }) => target)), isListed = isOneOf(listed)
    const changes: Array<{ ran: ReadonlyArray<Registration>; takesAway: ReadonlyArray<Registration> }> = []
    const asking = (ask: Ask, { leaves }: Step) => {
      const change: typeof changes[number] = { ran: [], takesAway: [] }
      changes.push(change)
      return finding(ask, (r) => {
        change.ran = runningWith(registry, [r]).filter((x) => !isChanged(x))
        // Once it is carried out the children are gone.
        change.takesAway = leaves === "nothing" || leaves.disabled ? familyOf(registry, r) : []
      })
    }
    const all = () => [...new Set(changes.flatMap(({ ran }) => ran))], others = () => all().filter((r) => !isListed(r))
    const broken = () => {
      const off = new Set(changes.flatMap(({ takesAway }) => takesAway.map((r) => keyOf(nameOf(r))))), left = new Set(brokenAmong(registry, others()))
      const hasLost = (r: Registration) => r.status.state === "waiting" && missing(registry, r.realm, r.def).some((id) => { const from = r.ranWith?.get(id); return from !== undefined && off.has(keyOf(from)) })
      // Each one that is found may be what another has lost.
      for (let found = [...left].filter(hasLost); found.length > 0; found = [...left].filter(hasLost)) for (const r of found) { left.delete(r); off.add(keyOf(nameOf(r))) }
      return [...left]
    }
    return { all, asking, others, broken }
  }
  /** All of it, or as it was before (BEH-BR-322 to 326). */
  const applyWhole = Effect.fnUntraced(function* (list: ListCall, found: Diff, domain: Domain, limits: StopOptions, watched: ReadonlyArray<PluginId>, timeout: Duration.Input | undefined) {
    const wrong = [...found.rejected, ...refusedStarts(found, domain.realm)]
    if (wrong.length > 0) return yield* new ApplyRolledBack({ failed: wrong, undone: [] })
    const stuck = yield* heldAgainst(found)
    if (stuck) return yield* new WouldDeadlock(stuck)
    const affected = affectedBy(found, watched), ranBefore = yield* between(() => Effect.sync(() => [...registry.plugins.values()].filter(({ status }) => status.state === "active")))
    const applied: Array<Applied> = []
    const giveUp = Effect.fnUntraced(function* (failed: ApplyRolledBack["failed"], halfDone: PartialApply["notUndone"] = []) {
      const hasFailed = ({ status }: Registration) => status.state === "failed", failedOnes = brokenAmong(registry, affected.all()).filter(hasFailed)
      const { notUndone, undone } = yield* takeBack(list, applied, domain, limits), left = [...halfDone, ...notUndone]
      // Whoever goes on after the failure finds what ran before running again. A closing host brings nobody back.
      const back = [...applied.map(({ target }) => target), ...[...ranBefore, ...affected.all()].map(nameOf)]
      const rest = Effect.ignore(awaiting(domain.realm, back)(settling.restOfFree(() => standingOf(registry, back)))), last = applied.at(-1)
      yield* rest
      if (last && failedOnes.length > 0) {
        yield* Effect.andThen(revive(list.undoing(last.made), failedOnes), rest)
        left.push(...failedOnes.filter((r) => isInstalled(registry, r) && hasFailed(r)).map((r) => ({ ...nameOf(r), action: "retry" as const, reason: whyNotIn(registry, false)(r) })))
      }
      if (left.length === 0) return yield* new ApplyRolledBack({ failed, undone })
      const error = new PartialApply({ failed, undone, notUndone: left }), { correlationId } = list.origin
      yield* Effect.logError(`Bridger: reconcile ${correlationId} of the list ${domain.scope} in realm ${domain.realm.id}: ${error.message}`)
      yield* tell({ type: "reconcile-partial", realm: domain.realm.id, scope: domain.scope, correlationId, notUndone: left.map(({ action, id, realm }) => ({ id, realm, action })) })
      return yield* error
    })
    for (const step of found.steps) for (const action of step.actions) {
      const { target } = step
      let change: Applied | undefined
      // Read when it is approved: that may take long, and others go on meanwhile.
      const ask: Ask = (operation, subject, run) => list.ask(operation, subject, (call) => Effect.suspend(() => {
        const r = find(registry, target)
        change = { target, action, before: r && shapeOf(r), made: call.origin }
        return run(call)
      }))
      const reason = yield* Effect.matchEffect(list.mayGoOn, { onFailure: Effect.succeed, onSuccess: () => wrongWith(perform(affected.asking(ask, step), target, action, domain, limits)) })
      if (!reason) { applied.push(present(change, "the change that was made")); continue }
      return yield* giveUp([{ ...target, reason }], isHalfDone(reason) ? [{ ...target, action: action.do, reason }] : [])
    }
    const awaited = [...watched, ...affected.others().map(nameOf)]
    const down = Effect.sync(() => [...new Set([...standingOf(registry, watched).filter((r) => !isAsListed(r)), ...affected.broken()])].map((r) => ({ ...nameOf(r), reason: whyNotIn(registry, timeout !== undefined)(r) })))
    const rest = awaiting(domain.realm, awaited)(settling.rest(() => standingOf(registry, awaited), down, { onStuck: "pass over", timeout })), last = applied.at(-1)
    const end = yield* Effect.result(Effect.tap(rest, ({ waited }) => waited === "deadlock" ? Effect.void : list.mayGoOn))
    if (Result.isFailure(end)) return yield* last ? giveUp([{ ...last.target, reason: end.failure }]) : end.failure
    switch (end.success.waited) {
      case "deadlock": {
        const { stuck, told } = end.success, reason = new WouldDeadlock(stuck)
        // What has failed has not failed for that.
        return yield* last ? giveUp([...told.filter((x) => x.reason._tag === "ActivationFailed"), { ...stuck, reason }]) : reason
      }
      case "settled": case "timeout": if (end.success.told.length > 0) return yield* giveUp(end.success.told)
    }
    const report = reportOf(found)
    for (const { action, target } of applied) report[LISTS[action.do]].push(target)
    return report
  })
  return (scope: string, given: ReadonlyArray<DesiredPlugin>, { drain, onDrainTimeout, onFailure = "fail", onUnchanged = "record", prune = true, retryFailed = false, timeout, ...options }: ReconcileOptions = {}) => {
    const desired = given.map((entry) => ({ ...entry, config: copied(entry.config) })), limits: StopOptions = { ...only("drain", drain), ...only("onDrainTimeout", onDrainTimeout) }
    const operations = ({ steps }: Diff) => steps.flatMap(({ actions }) => actions.map((x) => x.do))
    return (realm: Realm): Effect.Effect<ReconcileReport, UnknownRealm | AnyFailure> => {
      const domain = { realm, scope }, now = (refused: HowToDiffer["refused"] = new Map()) => diff(registry, desired, domain, { prune, retryFailed, refused })
      const applied = <A extends object>(apply: (list: ListCall, found: Diff) => Effect.Effect<A, ReconcileError | UnknownRealm | WouldDeadlock | ApplyError>) => byList<A, ReconcileError | UnknownRealm | WouldDeadlock | ApplyError>(options, { realm: realm.id, scope }, () => operations(now()), (list) => inTurn(realm, list, Effect.gen(function* () {
        if (isClosing(registry)) return yield* new HostClosed()
        yield* admitting(registry, realm) // the wait for its turn may have been long
        const first = yield* between(() => Effect.sync(() => now())), refused = yield* refusedSuccessors(first, realm)
        const found = refused.size === 0 ? first : yield* between(() => Effect.sync(() => now(refused)))
        yield* list.reasonFor(operations(found))
        for (const { actions, target } of found.steps) for (const action of actions) {
          const r = find(registry, target)
          if (r && action.do === "replace" && isUnidentified(r.def, action.def)) yield* identified(target)(Effect.logWarning(`Bridger: a list replaces plugin ${target.id}, as nothing tells whether it is the same: give it a meta.version and a meta.digest`))
        }
        return done(yield* apply(list, found))
      }))).pipe(Effect.catchTag("OperationRejected", Effect.die)) // no gate is asked about the list itself
      /** The report on a list that leaves nothing to do or to wait for. */
      const inPlace = between(() => Effect.sync((): ReconcileReport | undefined => {
        const found = now(), isUp = found.expectedActive.every((id) => { const r = find(registry, id); return r !== undefined && inactiveIn(registry, r).length === 0 })
        return !isClosing(registry) && realm.state === "open" && found.steps.length === 0 && found.rejected.length === 0 && isUp ? reportOf(found) : undefined
      }))
      const unlessInPlace = <E>(call: Effect.Effect<ReconcileReport, E>): Effect.Effect<ReconcileReport, E> => {
        switch (onUnchanged) {
          case "record": return call
          case "skip": return Effect.flatMap(inPlace, (report) => report ? Effect.succeed(report) : call)
        }
      }
      const carriedOut = applied((list, found) => {
        const affected = affectedBy(found, desired.map((entry) => ({ id: idOf(entry), realm: realm.id })))
        return Effect.map(carryOut(list, found, domain, limits, affected), (report) => ({ affected, report }))
      })
      switch (onFailure) {
        case "report": return unlessInPlace(Effect.map(carriedOut, ({ report }) => report))
        case "fail": return unlessInPlace(Effect.flatMap(carriedOut, ({ affected, report }) => Effect.gen(function* () {
          const named = [...report.expectedActive, ...affected.others().map(nameOf)].map((id): Named => ({ id, find: () => find(registry, id) }))
          const { told: inactive, waited } = yield* settling.rest(() => withThoseAfter(registry, named), Effect.sync(() => inactiveAmong(registry, named, false)), { onStuck: "pass over", timeout }), others = new Set(affected.others().map((r) => keyOf(nameOf(r))))
          const broken = yield* between(() => Effect.sync(() => affected.broken().flatMap((r) => inactiveOf(registry, r) ?? [])))
          const down = [...inactive.filter((x) => !others.has(keyOf(x))), ...broken]
          return report.rejected.length + down.length === 0 ? report : yield* new ListNotApplied({ list: scope, realm: realm.id, report, inactive: down, waited })
        })))
        case "undo": return unlessInPlace(applied((list, found) => applyWhole(list, found, domain, limits, desired.map((entry) => ({ id: idOf(entry), realm: realm.id })), timeout)))
      }
    }
  }
}
