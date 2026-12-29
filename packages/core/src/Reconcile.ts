// Making the plugins of a host match a list (references/core behaviour 18): what has to be done, in which order, and doing it. Reads the registrations; changes them only by the operations it is given.
import { Cause, Effect, Exit, Option, Semaphore, type Duration } from "effect"
import type { OperationOptions } from "./Attribution.js"
import { ownOf } from "./Configuration.js"
import { targetOf, type DesiredPlugin } from "./Desired.js"
import { Conflict, DuplicatePlugin, InvalidDefinition, PolicyMismatch, UnknownRealm, HostClosed, type AuditUnavailable, type InstallError, type OperationError, type ReasonRequired, type ReplaceError, type ReplaceRolledBack, type Superseded, type Unattributed } from "./Errors.js"
import type { InstallOptions, RemoveOptions } from "./Handle.js"
import { HostLink } from "./HostLink.js"
import { byCodeUnit } from "./internal/byCodeUnit.js"
import { copied } from "./internal/copied.js"
import { checkDefinition } from "./internal/definition.js"
import { only } from "./internal/only.js"
import { present } from "./internal/present.js"
import { isLeaving, type Asked } from "./Legality.js"
import { done, type Ask, type ListCall, type Oversight } from "./Oversight.js"
import type * as Plugin from "./Plugin.js"
import { policyWithin, UNBOUND, type Policy } from "./Policy.js"
import { keyOf, type Realm } from "./Realm.js"
import { configOf, isSameConfig, nameOf, OFF, pendingOf, turnedOffBy, type Own, type Registration } from "./Registration.js"
import { checkAgain, checkInstall, childrenOf, find, isClosing, isRequiredBy, type Defined, type Registry } from "./Resolver.js"
import type { Revisions } from "./Revisions.js"
import type { PluginId } from "./Snapshot.js"

export interface ReconcileOptions {
  /** Whose plugins these are. A list changes and removes only those that its own scope has installed. Default: "default". */
  readonly scope?: string
  /** Removes the plugins of the scope that the list does not name. Default: true. */
  readonly prune?: boolean
  /** `drain` and `force` of those removals, as for `remove`. */
  readonly pruneDrain?: Duration.Input | "forever"
  readonly pruneForce?: boolean
}
/** What the call as a whole fails with; what goes wrong with one plugin is in the report. */
export type ReconcileError = Unattributed | ReasonRequired | AuditUnavailable | HostClosed
export type EntryError = Exclude<OperationError, ReconcileError | ReplaceError | ReplaceRolledBack> | Superseded | PolicyMismatch
/** Every plugin is in the list of each change that was made to it, in `rejected`, or in `unchanged`. Whether one that was started also runs is its state, not part of this. */
export interface ReconcileReport {
  readonly installed: ReadonlyArray<PluginId>
  readonly replaced: ReadonlyArray<PluginId>
  readonly reconfigured: ReadonlyArray<PluginId>
  readonly enabled: ReadonlyArray<PluginId>
  readonly disabled: ReadonlyArray<PluginId>
  readonly removed: ReadonlyArray<PluginId>
  readonly unchanged: ReadonlyArray<PluginId>
  /** The first thing that went wrong with it; nothing more was done to it then. Changes made before that stay, and are listed. */
  readonly rejected: ReadonlyArray<PluginId & { readonly reason: EntryError }>
}

type Action =
  | { readonly do: "install"; readonly def: Plugin.Installable; readonly config: unknown; readonly disabled: boolean; readonly policy: Policy }
  | { readonly do: "replace"; readonly def: Plugin.Installable; readonly config: Own }
  /** Without a value the plugin gives up the one it has. */
  | { readonly do: "reconfigure"; readonly config: Own }
  | { readonly do: "disable" | "enable" | "remove" }
/** All that one plugin needs, in this order. */
interface Step {
  readonly target: PluginId
  readonly realm: Realm
  readonly actions: ReadonlyArray<Action>
  /** What is there afterwards. */
  readonly leaves: "nothing" | { readonly def: Plugin.Installable; readonly disabled: boolean; readonly policy: Policy }
}
interface Diff {
  readonly steps: ReadonlyArray<Step>
  readonly unchanged: ReadonlyArray<PluginId>
  readonly rejected: ReadonlyArray<PluginId & { readonly reason: EntryError }>
}

/** Without a digest, equal versions prove nothing: that may be another build of it. */
const isSame = (a: Plugin.Installable, b: Plugin.Installable) => a === b
  || (a.meta?.version !== undefined && a.meta.digest !== undefined && a.meta.version === b.meta?.version && a.meta.digest === b.meta.digest)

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
const misnamed = ({ catalog }: Registry, { mandatoryInterceptions: ids = [] }: DesiredPlugin, { id }: PluginId) => {
  const wrong = ids.find((x, i) => !catalog.has(x) || ids.indexOf(x) !== i)
  return wrong === undefined ? undefined : new InvalidDefinition({ id, reason: catalog.has(wrong) ? `mandatoryInterceptions names ${wrong} twice` : `mandatoryInterceptions names ${wrong}, which the host does not know` })
}
/** What the plugin has for as long as it is installed, and the entry wants otherwise. */
const mismatched = ({ policy }: Registration, { allowChildren = true, mandatoryInterceptions: ids = [] }: DesiredPlugin, target: PluginId) => {
  const has = policy.mandatory.map(({ id }) => id), fields: PolicyMismatch["fields"] = [
    ...(has.length !== ids.length || ids.some((id, i) => id !== has[i]) ? ["mandatoryInterceptions" as const] : []), ...(policy.allowChildren !== allowChildren ? ["allowChildren" as const] : [])
  ]
  return fields.length > 0 ? new PolicyMismatch({ ...target, fields }) : undefined
}

/** By what the definitions declare: the ones that provide what `x` requires, as it means it in its realm. */
const providersAmong = <X extends Defined>(all: ReadonlyArray<X>) => (x: Defined): ReadonlyArray<X> => all.filter((provider) => isRequiredBy(provider, x))
/** All that `next` leads to from there, however far. */
const reachable = <X>(from: X, next: (x: X) => ReadonlyArray<X>): ReadonlySet<X> => {
  const found = new Set(next(from))
  // Grows as it goes.
  for (const x of found) for (const y of next(x)) found.add(y)
  return found
}
/** Each after those that go before it, and otherwise as they were. Those on a cycle do not wait for each other. */
const ordered = <X>(items: ReadonlyArray<X>, before: (x: X) => ReadonlyArray<X>): ReadonlyArray<X> => {
  const waitsFor = new Map(items.map((x) => [x, before(x).filter((y) => !reachable(y, before).has(x))])), left = new Set(items), result: Array<X> = []
  while (left.size > 0) for (const x of left) if (!present(waitsFor.get(x), "an item to order").some((y) => left.has(y))) {
    left.delete(x)
    result.push(x)
    // One that comes earlier in the list may have waited for this one.
    break
  }
  return result
}

/** Goes through the steps without taking them: says what each would be refused for once those before it are done. */
const rehearsal = (registry: Registry) => {
  const plugins = new Map(registry.plugins), then: Registry = { ...registry, plugins }
  /** Children go with the run that mounted them. */
  const withoutChildren = (parent: Registration) => {
    for (const child of childrenOf(then, parent)) {
      plugins.delete(keyOf(nameOf(child)))
      withoutChildren(child)
    }
  }
  return ({ actions, leaves, realm, target }: Step): InstallError | undefined => {
    const name = keyOf(target), r = plugins.get(name)
    if (leaves !== "nothing") {
      const { def, disabled } = leaves, isNew = actions.some((x) => x.do === "replace" || x.do === "enable")
      const error = r === undefined ? checkInstall(then, { realm }, def, disabled) : isNew ? checkAgain(then, { realm }, def, disabled) : undefined
      if (error) return error
    }
    if (r && actions.some((x) => x.do !== "reconfigure" && x.do !== "enable")) withoutChildren(r)
    if (leaves === "nothing") plugins.delete(name)
    else plugins.set(name, { def: leaves.def, realm, intercept: { source: "install", list: [] }, policy: leaves.policy, link: HostLink.none, discardedFailures: 0, status: leaves.disabled ? OFF : { state: "waiting" } })
    return undefined
  }
}

/** A step for an entry of the list. */
type Change = Step & { readonly leaves: Exclude<Step["leaves"], "nothing"> }

/** A function of the list and the registrations alone, so that the same two always give the same steps. */
const diff = (registry: Registry, desired: ReadonlyArray<DesiredPlugin>, scope: string, prune: boolean): Diff => {
  const listed = new Map<string, number>(), rejected: Array<Diff["rejected"][number]> = [], unchanged: Array<PluginId> = [], entries: Array<Change> = []
  for (const entry of desired) listed.set(keyOf(targetOf(entry)), (listed.get(keyOf(targetOf(entry))) ?? 0) + 1)
  const refusalOf = (entry: DesiredPlugin, target: PluginId, r: Registration | undefined): EntryError | undefined => {
    if ((listed.get(keyOf(target)) ?? 0) > 1) return new InvalidDefinition({ id: target.id, reason: "the list names it more than once" })
    if (!registry.realms.has(target.realm)) return new UnknownRealm({ id: target.realm })
    if (r && r.scope !== scope) return new DuplicatePlugin(target)
    return checkDefinition(entry.plugin) ?? misnamed(registry, entry, target) ?? (r && mismatched(r, entry, target)) ?? (r && isLeaving(registry, r) ? new Conflict({ ...target, pending: "remove" }) : undefined)
  }
  for (const entry of desired) {
    const target = targetOf(entry), r = registry.plugins.get(keyOf(target)), reason = refusalOf(entry, target, r), { config, disabled = false, plugin: def } = entry
    if (reason) { rejected.push({ ...target, reason }); continue }
    const policy = policyWithin(UNBOUND, { ...entry, mandatory: (entry.mandatoryInterceptions ?? []).map((id) => present(registry.catalog.get(id), `the interception ${id}`)) })
    const actions: ReadonlyArray<Action> = r ? actionsFor(r, entry) : [{ do: "install", def, config, disabled, policy }]
    if (actions.length === 0) unchanged.push(target)
    else entries.push({ target, realm: present(registry.realms.get(target.realm), `the realm ${target.realm}`), actions, leaves: { def, disabled, policy } })
  }

  // First what stops, dependents before their providers: that makes room for what comes.
  const all = [...registry.plugins.values()], providers = providersAmong(all)
  const pruned = prune ? all.filter((r) => r.scope === scope && !listed.has(keyOf(nameOf(r)))).map((r): Step => ({ target: nameOf(r), realm: r.realm, actions: [{ do: "remove" }], leaves: "nothing" })) : []
  pruned.sort(({ target: a }, { target: b }) => byCodeUnit(a.realm, b.realm) || byCodeUnit(a.id, b.id))
  const stopsFirst = ({ actions }: Step) => actions[0]?.do === "disable", stops = [...pruned, ...entries.filter(stopsFirst)]
  const installed = ({ target }: Step) => present(registry.plugins.get(keyOf(target)), `the plugin ${target.id}`)
  const uses = new Map(stops.map((step) => [step, reachable(installed(step), providers)]))
  const inUseBy = new Map(stops.map((step) => [step, stops.filter((x) => x !== step && present(uses.get(x), "a step that stops").has(installed(step)))]))
  // Then what changes, providers before their dependents, as the list describes them.
  const changes = entries.filter((step) => !stopsFirst(step)).map((step) => ({ step, realm: step.realm, def: step.leaves.def })), providersOf = providersAmong(changes)

  const refuses = rehearsal(registry)
  const steps = [...ordered(stops, (step) => present(inUseBy.get(step), "a step that stops")), ...ordered(changes, providersOf).map(({ step }) => step)].filter((step) => {
    const reason = refuses(step)
    if (reason) rejected.push({ ...step.target, reason })
    return !reason
  })
  return { steps, unchanged, rejected }
}

/** What it needs of the host. Each operation has its own approval and records, by `ask`. */
export interface Hosting {
  readonly registry: Registry
  readonly between: Revisions["between"]
  readonly byList: Oversight["byList"]
  /** Installs it as one of the plugins of `scope`. */
  readonly install: (ask: Ask, target: PluginId, def: Plugin.Installable, options: InstallOptions, scope: string) => Effect.Effect<unknown, OperationError>
  /** `find` is asked again until the operation is decided. */
  readonly operate: (ask: Ask, request: Asked, find: () => Registration | undefined, target: PluginId, options?: RemoveOptions) => Effect.Effect<unknown, OperationError>
}
const LISTS = { install: "installed", replace: "replaced", reconfigure: "reconfigured", enable: "enabled", disable: "disabled", remove: "removed" } as const satisfies Record<Action["do"], keyof ReconcileReport>

/** `Host.reconcile`, but for the place of a build that calls it. */
export const makeReconcile = ({ between, byList, install, operate, registry }: Hosting) => {
  /** One list at a time: two would each act on what the other is changing. */
  const turn = Semaphore.makeUnsafe(1)
  /** The operation that a caller would use for it. */
  const perform = (ask: Ask, target: PluginId, action: Action, scope: string, pruning: RemoveOptions): Effect.Effect<unknown, OperationError> => {
    // By now somebody else may have installed another one under that name, which is not the list's to change.
    const own = () => { const r = find(registry, target); return r?.scope === scope ? r : undefined }
    switch (action.do) {
      case "install": return install(ask, target, action.def, { config: action.config, disabled: action.disabled, ...action.policy }, scope)
      case "replace": return operate(ask, { operation: "replace", def: action.def, config: action.config }, own, target)
      case "reconfigure": return operate(ask, { operation: "reconfigure", config: action.config }, own, target)
      case "disable": case "enable": return operate(ask, { operation: action.do }, own, target)
      case "remove": return operate(ask, { operation: "remove" }, own, target, pruning)
    }
  }
  const carryOut = ({ ask, mayGoOn }: ListCall, { rejected, steps, unchanged }: Diff, scope: string, pruning: RemoveOptions) => Effect.gen(function* () {
    const report: { readonly [K in keyof ReconcileReport]: Array<ReconcileReport[K][number]> } = { installed: [], replaced: [], reconfigured: [], enabled: [], disabled: [], removed: [], unchanged: [...unchanged], rejected: [...rejected] }
    for (const { actions, target } of steps) for (const action of actions) {
      yield* mayGoOn
      const exit = yield* Effect.exit(perform(ask, target, action, scope, pruning))
      if (Exit.isSuccess(exit)) { report[LISTS[action.do]].push(target); continue }
      const error = Exit.findErrorOption(exit)
      if (Option.isNone(error)) return yield* Effect.failCause(Cause.fromReasons<never>(exit.cause.reasons.filter((x) => !Cause.isFailReason(x))))
      const { value: reason } = error
      switch (reason._tag) {
        // They concern the whole list.
        case "HostClosed": case "AuditUnavailable": case "Unattributed": case "ReasonRequired": return yield* reason
        // Only a `replace` with something to fall back to, which a list never asks for.
        case "ReplaceRolledBack": return yield* Effect.die(reason)
        default: report.rejected.push({ ...target, reason: reason._tag === "ReplaceError" ? reason.cause : reason })
      }
      break
    }
    yield* mayGoOn
    return report
  })
  return (given: ReadonlyArray<DesiredPlugin>, { prune = true, pruneDrain, pruneForce, scope = "default", ...options }: ReconcileOptions & OperationOptions = {}): Effect.Effect<ReconcileReport, ReconcileError> => {
    const desired = given.map((entry) => ({ ...entry, config: copied(entry.config) })), pruning: RemoveOptions = { ...only("drain", pruneDrain), ...only("force", pruneForce) }
    const now = () => diff(registry, desired, scope, prune), operations = ({ steps }: Diff) => steps.flatMap(({ actions }) => actions.map((x) => x.do))
    return byList<ReconcileReport, ReconcileError>(options, () => operations(now()), (list) => Effect.acquireUseRelease(list.waits(Semaphore.take(turn, 1)), () => Effect.gen(function* () {
      if (isClosing(registry)) return yield* new HostClosed()
      const found = yield* between(() => Effect.sync(now))
      yield* list.reasonFor(operations(found))
      return done(yield* carryOut(list, found, scope, pruning))
    }), () => Semaphore.release(turn, 1))).pipe(Effect.catchTag("OperationRejected", Effect.die)) // no gate is asked about the list itself
  }
}
