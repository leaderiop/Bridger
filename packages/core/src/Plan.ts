// What a list needs (references/core behaviour 18; 32, BEH-BR-322, 323): which changes, in which order, what stands in the way of the others, and what takes each back. Reads the registrations and asks who can refuse an entry; changes nothing.
import { Context, Effect, Equal, Option, Schema } from "effect"
import { ownOf } from "./Configuration.js"
import { ENTRY, idOf, type DesiredPlugin } from "./Desired.js"
import { Conflict, InvalidDefinition, NotOwned, OperationRejected, PolicyMismatch, RemovalHeldBack, type ConfigInvalid, type DefinitionError } from "./Errors.js"
import type { StopOptions } from "./Handle.js"
import { HostLink } from "./HostLink.js"
import { Plugins } from "./Installed.js"
import { byCodeUnit } from "./internal/byCodeUnit.js"
import { checkDefinition } from "./internal/definition.js"
import { orderedWithLast, reachable } from "./internal/ordered.js"
import { notOneOf, unknownName } from "./internal/options.js"
import { present } from "./internal/present.js"
import { isLeaving, verdictOn } from "./Legality.js"
import * as Plugin from "./Plugin.js"
import { policyWithin, UNBOUND, type Policy } from "./Policy.js"
import { keyOf, scopeOf, type Realm } from "./Realm.js"
import { namedIn } from "./Reference.js"
import { configOf, holdsIrreversible, isSameConfig, nameOf, OFF, pendingOf, turnedOffBy, type Own, type Registration } from "./Registration.js"
import { checkAgain, checkInstall, childrenOf, familyOf, isRequiredBy, needsIn, type Registry } from "./Resolver.js"
import type { PluginId } from "./Snapshot.js"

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
export const OnListFailure = Schema.Literals(["fail", "report", "undo"])
export type OnListFailure = typeof OnListFailure.Type
/** What of the options of a list decides about its changes, for `reconcile` and for the plan of it. */
export interface ListOptions extends Pick<StopOptions, "drain" | "onDrainTimeout"> {
  /** Default: "fail". */
  readonly onFailure?: OnListFailure
  /** Removes the plugins that the last list of this name has installed and this one does not name. Default: true. */
  readonly prune?: boolean
  /** Also starts the listed plugins that have failed and are as the list wants them, as `retry` does. Default: false, so that a list applied again and again does not repeat a build that fails. */
  readonly retryFailed?: boolean
  /**
   * When the cleanup of a plugin fails that the list removes, by `prune` or to take back an `install`: forgets it all the same, with the leak in the log and on record as "leak-acknowledged", so that its name is free. The plugin is still
   * `rejected` with the `CleanupError`. For a list that empties a realm with nobody there to look at what is left. Default: false, and the plugin stays as failed until somebody removes it.
   */
  readonly pruneAcknowledgeLeaks?: boolean
  /** Each `replace` and `reconfigure` of the list, and each that takes one back, is given this: no plugin hands its state on. Default: false. */
  readonly cold?: boolean
}
/** What holds of a list for which nothing else is said. */
export const LIST = { onFailure: "fail", prune: true, retryFailed: false, pruneAcknowledgeLeaks: false, cold: false } as const

/** One thing to do with one plugin. */
export type Action =
  | { readonly do: "install"; readonly def: Plugin.Installable; readonly config: Own; readonly disabled: boolean; readonly policy: Policy }
  | { readonly do: "replace"; readonly def: Plugin.Installable; readonly config: Own }
  /** Without a value the plugin gives up the one it has. */
  | { readonly do: "reconfigure"; readonly config: Own }
  | { readonly do: "disable" | "enable" | "remove" | "retry" }
/** Whether the plugin stops for it. A `reconfigure` may, or change it live: the operation tells. */
export const isStop = (action: Action): boolean => {
  switch (action.do) {
    case "replace": case "disable": case "remove": return true
    case "install": case "reconfigure": case "enable": case "retry": return false
  }
}
/** All that one plugin needs, in this order. */
export interface Step {
  readonly target: PluginId
  readonly actions: ReadonlyArray<Action>
  /** What takes all of that back, in this order. */
  readonly undo: ReadonlyArray<Action>
  /** It stops a plugin that holds something which no later start brings back. */
  readonly isIrreversible: boolean
  /** What is there afterwards. */
  readonly leaves: "nothing" | { readonly def: Plugin.Installable; readonly disabled: boolean; readonly policy: Policy }
}
const REMOVE: Action = { do: "remove" }
/** What is known to be wrong with an entry, or to keep a removal from being made, before anything is done. */
export type Objection = DefinitionError | ConfigInvalid | OperationRejected | PolicyMismatch | NotOwned | Conflict | RemovalHeldBack
export interface Plan {
  /** In the order in which they are to be taken. */
  readonly steps: ReadonlyArray<Step>
  /** Of a step that stops something: those of the others that do, and whose plugin needs this one. */
  readonly usersOf: (step: Step) => ReadonlyArray<Step>
  /** Those of the steps that bring what a plugin provides which another of them removes. */
  readonly successors: ReadonlyArray<Step>
  /** Those that it replaces only because nothing tells that they are the same. */
  readonly unidentified: ReadonlyArray<PluginId>
  readonly unchanged: ReadonlyArray<PluginId>
  readonly rejected: ReadonlyArray<PluginId & { readonly reason: Objection }>
  readonly expectedActive: ReadonlyArray<PluginId>
}

/** What the list may do, and so needs a reason for. */
export const operationsOf = ({ steps }: Pick<Plan, "steps">, onFailure: OnListFailure): ReadonlyArray<Action["do"]> => {
  const forward = steps.flatMap(({ actions }) => actions)
  switch (onFailure) {
    case "fail": case "report": return forward.map((x) => x.do)
    case "undo": return [...forward, ...steps.flatMap(({ undo }) => undo)].map((x) => x.do)
  }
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

/** What a list speaks for: what it has installed under its name, the `scope`, in one realm, whatever the other realms call theirs. */
export interface Domain { readonly realm: Realm; readonly scope: string }
export const isPartOf = ({ realm, scope }: Domain) => (r: Registration): boolean => r.realm === realm && r.scope === scope

const ownerOf = ({ parent, scope }: Registration): NotOwned["owner"] =>
  parent ? { by: "plugin", id: parent.registration.def.id } : scope === undefined ? { by: "install" } : { by: "list", scope }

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
    // It holds what it held: one that the refusal list keeps off stays off, and has no service.
    if (actions.every((x) => x.do === "reconfigure")) return undefined
    const name = keyOf(target), r = plugins.get(name)
    if (leaves !== "nothing") {
      const { def, disabled } = leaves, isNew = actions.some((x) => x.do === "replace" || x.do === "enable" || x.do === "retry")
      const error = r === undefined ? checkInstall(then, { realm }, def, disabled) : isNew ? checkAgain(then, { realm }, def, disabled) : undefined
      if (error) return error
    }
    if (r && actions.some((x) => x.do !== "reconfigure" && x.do !== "enable")) withoutChildren(r)
    if (leaves === "nothing") plugins.delete(name)
    else plugins.set(name, { def: leaves.def, realm, interceptions: { source: "install", list: [] }, policy: leaves.policy, link: HostLink.none, discardedFailures: 0, registeredAt: 0, status: leaves.disabled ? OFF : { state: "waiting" } })
    return undefined
  }
}

/** The places that a plugin of this definition fills: each service that it provides, for the realms that share it. Also asked of one that was refused for what it has in place of that. */
const placesOf = ({ provides }: Plugin.Installable, realm: Realm): ReadonlyArray<string> => (Array.isArray(provides) ? provides : []).filter(Context.isKey).map(({ key }) => keyOf({ id: key, realm: scopeOf(realm, key) }))
/** The same of a plugin that is to come, with the members that a group is going to mount. What other code mounts nobody knows before. */
const placesToFill = ({ realms }: Pick<Registry, "realms">, def: Plugin.Installable, realm: Realm): ReadonlyArray<string> => [...placesOf(def, realm), ...(membersOf(def) ?? []).flatMap(({ disabled = false, plugin, realm: elsewhere }) => {
  const where = elsewhere === undefined ? realm : realms.get(elsewhere)
  return disabled || !where ? [] : placesToFill({ realms }, plugin, where)
})]

/** What a list, or a call with "undo" that takes it back, makes of a plugin. */
interface Shape { readonly def: Plugin.Installable; readonly override: Own["override"]; readonly isOff: boolean; readonly policy: Policy }
const shapeOf = ({ def, override, policy, status }: Registration): Shape => ({ def, override, policy, isOff: turnedOffBy(status) === "operator" })
const hasShape = (r: Registration, x: Shape) => r.def === x.def && isSameConfig(r.override, x.override) && shapeOf(r).isOff === x.isOff
/** What the action makes of a plugin that was so, and what gives it that shape again; nothing of one that is not there. A `retry` leaves the shape alone. */
const turned = (action: Action, before: Shape | undefined): { readonly back: Action | undefined; readonly left: Shape | undefined } => {
  if (action.do === "install") return { back: { do: "remove" }, left: { def: action.def, override: action.config.override, isOff: action.disabled, policy: action.policy } }
  const was = present(before, "an installed plugin"), { def, isOff, override, policy } = was, config: Own = { override }
  switch (action.do) {
    case "remove": return { back: { do: "install", def, config, disabled: isOff, policy }, left: undefined }
    case "replace": return { back: { do: "replace", def, config }, left: { ...was, def: action.def, override: action.config.override } }
    case "reconfigure": return { back: { do: "reconfigure", config }, left: { ...was, override: action.config.override } }
    case "enable": return { back: { do: "disable" }, left: { ...was, isOff: false } }
    case "disable": return { back: { do: "enable" }, left: { ...was, isOff: true } }
    case "retry": return { back: undefined, left: was }
  }
}
export interface Undo {
  readonly back: Action
  /** Whether the plugin is still as the action left it: else another call has changed it since, and that is not to be undone. */
  readonly isDue: (r: Registration) => boolean
}
/** What takes the action back, asked right before it is done to `r`, or to nothing. */
export const undoOf = (action: Action, r: Registration | undefined): Undo | undefined => {
  const { back, left } = turned(action, r && shapeOf(r))
  return back && { back, isDue: (now) => left !== undefined && hasShape(now, left) }
}
/** What takes all of them back, the last one first. No step gives a plugin two definitions or configurations, so each goes back to what there is now. */
const undosOf = (actions: ReadonlyArray<Action>, r: Registration | undefined): ReadonlyArray<Action> => actions.flatMap((action) => undoOf(action, r)?.back ?? []).reverse()

/** Whether these actions stop a plugin that holds something which no later start brings back. */
const isForGood = (actions: ReadonlyArray<Action>, r: Registration | undefined) => r !== undefined && actions.some(isStop) && holdsIrreversible(r)

/** A step for an entry of the list. */
type Change = Step & { readonly leaves: Exclude<Step["leaves"], "nothing"> }
/** By the id of an entry, what is known to be wrong with it beside what the registrations tell. */
export type Refused = ReadonlyMap<string, ConfigInvalid | OperationRejected>
export interface PlanOptions extends Required<Pick<ListOptions, "onFailure" | "prune" | "retryFailed">> { readonly refused?: Refused }
/** A function of what it is given alone, so that the same list and registrations always give the same plan. */
export const planOf = (registry: Registry, desired: ReadonlyArray<DesiredPlugin>, domain: Domain, { onFailure, prune, refused = new Map(), retryFailed }: PlanOptions): Plan => {
  const { realm } = domain, isOwn = isPartOf(domain)
  const listed = new Map<string, number>(), rejected: Array<Plan["rejected"][number]> = [], unchanged: Array<PluginId> = [], blind = new Set<PluginId>(), entries: Array<Change> = [], refusedEntries: Array<Step> = []
  for (const entry of desired) listed.set(idOf(entry), (listed.get(idOf(entry)) ?? 0) + 1)
  const objectionTo = (entry: DesiredPlugin, target: PluginId, r: Registration | undefined): Objection | undefined => {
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
    const target = { id: idOf(entry), realm: realm.id }, r = namedIn(registry, realm, target.id).find(), reason = objectionTo(entry, target, r) ?? refused.get(target.id), { config, disabled = false, plugin: def } = entry
    if (reason) {
      rejected.push({ ...target, reason })
      refusedEntries.push({ target, actions: [], undo: [], isIrreversible: false, leaves: { def, disabled, policy: UNBOUND } })
      continue
    }
    const policy = policyWithin(UNBOUND, { ...entry, mandatoryInterceptions: (entry.mandatoryInterceptionIds ?? []).map((id) => present(registry.catalog.get(id), `the interception ${id}`)) })
    const actions: ReadonlyArray<Action> = r ? withRetry(r, actionsFor(r, entry)) : [{ do: "install", def, config: ownOf(config), disabled, policy }]
    if (r && actions.some((x) => x.do === "replace" && isUnidentified(r.def, x.def))) blind.add(target)
    if (actions.length === 0) unchanged.push(target)
    else entries.push({ target, actions, undo: undosOf(actions, r), isIrreversible: isForGood(actions, r), leaves: { def, disabled, policy } })
  }

  // First what stops, dependents before their providers: that makes room for what comes.
  const all = [...registry.plugins.values()], needs = needsIn(registry)
  const removes = prune ? all.filter((r) => isOwn(r) && !listed.has(r.def.id)).map((r): Step => ({ target: nameOf(r), actions: [REMOVE], undo: undosOf([REMOVE], r), isIrreversible: isForGood([REMOVE], r), leaves: "nothing" })) : []
  removes.sort(({ target: a }, { target: b }) => byCodeUnit(a.id, b.id))
  const stopsFirst = ({ actions }: Step) => actions[0]?.do === "disable", stops = [...removes, ...entries.filter(stopsFirst)]
  const installed = ({ target }: Step) => present(registry.plugins.get(keyOf(target)), `the plugin ${target.id}`)
  const uses = new Map(stops.map((step) => [step, reachable(installed(step), needs)]))
  const inUseBy = new Map(stops.map((step) => [step, stops.filter((x) => x !== step && present(uses.get(x), "a step that stops").has(installed(step)))]))
  // Then what changes, providers before their dependents, as the list describes them.
  const changes = entries.filter((step) => !stopsFirst(step)).map((step) => ({ step, realm, def: step.leaves.def }))
  const stopping = orderedWithLast(stops, (step) => present(inUseBy.get(step), "a step that stops"), (x) => x.isIrreversible)
  const changing = orderedWithLast(changes, (x) => changes.filter((provider) => isRequiredBy(provider, x)), ({ step }) => step.isIrreversible).map(({ step }) => step)

  const parents = new Set(all.flatMap(({ parent }) => parent?.registration ?? []))
  /** What a removal leaves empty: the places of the plugin, and of the children that go with it. */
  const left = new Map(removes.map((step) => { const r = installed(step); return [step, new Set((parents.has(r) ? familyOf(registry, r) : [r]).flatMap((x) => placesOf(x.def, x.realm)))] }))
  const fills = ({ leaves }: Step): ReadonlyArray<string> => leaves === "nothing" || leaves.disabled ? [] : placesToFill(registry, leaves.def, realm)
  /** Those of the removals that would only take something away once these entries are refused: of a plugin in whose place one was to come, and of what a plugin that stays needs. */
  const pointless = (going: ReadonlyArray<Step>, without: ReadonlyArray<Step>): ReadonlyMap<Step, RemovalHeldBack> => {
    const missed = without.map((step) => ({ step, places: fills(step) }))
    const stay = new Map(going.flatMap((step): Array<[Step, RemovalHeldBack]> => {
      const instead = missed.find(({ places }) => places.some((place) => present(left.get(step), "a removal").has(place)))
      return instead ? [[step, new RemovalHeldBack({ ...step.target, because: { is: "refused", plugin: instead.step.target } })]] : []
    }))
    // Its children stay with it, and need what they need.
    for (const user of stay.keys()) {
      const needed = reachable(installed(user), (r) => parents.has(r) ? [...needs(r), ...childrenOf(registry, r)] : needs(r))
      for (const step of going) if (!stay.has(step) && needed.has(installed(step))) stay.set(step, new RemovalHeldBack({ ...step.target, because: { is: "still there", plugin: user.target } }))
    }
    return stay
  }
  /**
   * What stays may be in the way of an entry, whose own removals are then pointless too; and an entry that was refused for another may come once that one does not.
   * So all entries are looked at again without the removals that are not to be, until no other has to stay.
   */
  const possible = (inOrder: ReadonlyArray<Step>, heldBack: ReadonlyMap<Step, RemovalHeldBack> = new Map()): { readonly steps: ReadonlyArray<Step>; readonly refused: Plan["rejected"] } => {
    const refuses = rehearsal(registry, realm), steps = inOrder.filter((step) => !heldBack.has(step)), going = removes.filter((step) => !heldBack.has(step))
    const wrong = new Map(steps.flatMap((step): Array<[Step, DefinitionError]> => { const reason = refuses(step); return reason ? [[step, reason]] : [] }))
    // First for those that are refused whatever else happens.
    const certain = pointless(going, refusedEntries), stay = certain.size > 0 ? certain : pointless(going, [...wrong.keys()])
    if (stay.size > 0) return possible(inOrder, new Map([...heldBack, ...stay]))
    return { steps: steps.filter((step) => !wrong.has(step)), refused: [...wrong, ...heldBack].map(([{ target }, reason]) => ({ ...target, reason })) }
  }
  /** Those that stop something for good and can wait until all else has shown that it works: none that makes room for a change, or that has to close before another step touches what it uses. */
  const deferrable = (): ReadonlySet<Step> => {
    const filled = new Set(changing.flatMap(fills)), touched = new Set(changing.filter(({ actions }) => actions.some((x) => x.do === "replace" || x.do === "reconfigure")).map(installed))
    const canWait = stopping.filter((step) => {
      const r = installed(step), makesRoom = (parents.has(r) ? familyOf(registry, r) : [r]).flatMap((x) => placesOf(x.def, x.realm)).some((place) => filled.has(place))
      return step.isIrreversible && !makesRoom && [...present(uses.get(step), "a step that stops")].every((x) => !touched.has(x))
    })
    const first = new Set(stopping.filter((step) => !canWait.includes(step)).map(installed))
    return new Set(canWait.filter((step) => [...present(uses.get(step), "a step that stops")].every((x) => !first.has(x))))
  }
  const chosen = () => {
    const plain = () => possible([...stopping, ...changing])
    switch (onFailure) {
      case "fail": case "report": return plain()
      case "undo": {
        const last = deferrable()
        if (last.size === 0) return plain()
        // What is still there may be in the way after all, as with a cycle that it is a part of: then it goes first.
        const deferred = possible([...stopping.filter((step) => !last.has(step)), ...changing, ...last])
        return deferred.refused.length === 0 ? deferred : plain()
      }
    }
  }
  const { refused: refusedSteps, steps } = chosen(), emptied = new Set(steps.flatMap((step) => [...left.get(step) ?? []]))
  rejected.push(...refusedSteps)
  const wanted = new Set(desired.filter(({ disabled = false, plugin }) => !disabled && !Plugin.isLazy(plugin)).map(idOf))
  return {
    steps, usersOf: (step) => present(inUseBy.get(step), "a step that stops"), successors: emptied.size === 0 ? [] : steps.filter((step) => fills(step).some((place) => emptied.has(place))),
    unidentified: steps.flatMap(({ target }) => blind.has(target) ? [target] : []), unchanged, rejected, expectedActive: Array.from(wanted, (id) => ({ id, realm: realm.id }))
  }
}

/** Who can tell what is wrong with an entry, beside the registrations. */
export interface Checks {
  /** Whether the configuration fits a plugin that is not there yet. */
  readonly fits: (def: Plugin.Installable, realm: Realm, config: Own) => Effect.Effect<void, ConfigInvalid>
  /** What the refusal list has against its start. */
  readonly refusal: (def: Plugin.Installable, realm: Realm) => string | undefined
}
/** What the refusal list has against one of the steps, as far as that can be told: whether a `reconfigure` restarts the plugin, only the operation knows. */
export const refusedStart = ({ actions, leaves, target }: Step, realm: Realm, { refusal }: Pick<Checks, "refusal">): OperationRejected | undefined => {
  const start = leaves !== "nothing" && !leaves.disabled ? actions.find((x) => x.do !== "reconfigure") : undefined, reason = start && leaves !== "nothing" ? refusal(leaves.def, realm) : undefined
  return start && reason !== undefined ? new OperationRejected({ operation: start.do, target, refusal: { by: "refusal-list", reason } }) : undefined
}
const objectionOf = Effect.fnUntraced(function* (step: Step, realm: Realm, checks: Checks) {
  const refused = refusedStart(step, realm, checks), { actions, leaves } = step
  if (refused) return refused
  for (const action of actions) if (leaves !== "nothing" && "config" in action) {
    const wrong = yield* Effect.option(Effect.flip(checks.fits(leaves.def, realm, action.config)))
    if (Option.isSome(wrong)) return wrong.value
  }
  return undefined
})
/**
 * The plan that `look` gives once it is known what is wrong with each entry that is to take the place of a plugin which goes: asked before that one does.
 * What a gate says, or the build comes to, nobody knows until then. An entry that is refused may let another come, which is asked about then.
 */
export const planAhead = Effect.fnUntraced(function* <P extends Plan, E>(look: (refused: Refused) => Effect.Effect<P, E>, realm: Realm, checks: Checks) {
  const asked = new Set<string>(), refused = new Map<string, ConfigInvalid | OperationRejected>()
  // Each round but the last refuses an entry more, so the last one comes.
  while (true) {
    const plan = yield* look(refused), known = refused.size
    for (const step of plan.successors) if (!asked.has(step.target.id)) {
      asked.add(step.target.id)
      const reason = yield* objectionOf(step, realm, checks)
      if (reason) refused.set(step.target.id, reason)
    }
    if (refused.size === known) return plan
  }
})
