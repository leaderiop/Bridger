// What a list would change, as data for whoever has to agree to it (references/core behaviour 32, BEH-BR-317, 318, 327). Reads the registrations and the configurations; changes nothing, asks no gate and tells nobody.
import { Duration, Effect, Equal, Schema } from "effect"
import type { AttributionPolicy } from "./Attribution.js"
import { versionOf } from "./AuditWriter.js"
import type { Configurations, Found } from "./Configuration.js"
import { asGiven, type DesiredPlugin } from "./Desired.js"
import { HostClosed, OperationRejected, type PlanStale, type RealmRetiring, type UnknownRealm } from "./Errors.js"
import { STOP } from "./Handle.js"
import type { HostLink } from "./HostLink.js"
import { limitOf } from "./internal/duration.js"
import { only } from "./internal/only.js"
import type { Names } from "./internal/options.js"
import { present } from "./internal/present.js"
import type { Given } from "./Legality.js"
import { ConsentDiff, consentDiff } from "./Manifest.js"
import { Reversibility } from "./OperationGate.js"
import type { Operations } from "./Operations.js"
import { isStop, LIST, OnListFailure, operationsOf, planAhead, planOf, refusedStart, type Action, type Checks, type ListOptions, type Objection, type Plan, type Refused, type Step } from "./Plan.js"
import { admitting, keyOf, type Realm } from "./Realm.js"
import { namedIn } from "./Reference.js"
import { nameOf, type Registration } from "./Registration.js"
import { refusedDigest } from "./RefusalList.js"
import { dependentsIn, goingWith, isClosing, type Registry } from "./Resolver.js"
import type { Revisions } from "./Revisions.js"
import { ListOperation, Mutation, PluginId } from "./Snapshot.js"

const Version = { version: Schema.optionalKey(Schema.String), digest: Schema.optionalKey(Schema.String) }

/** What a list would do with one plugin. */
export const PlannedEntry = Schema.Struct({
  target: PluginId,
  /** In the order in which they would be made. */
  actions: Schema.Array(ListOperation),
  /** What the plan was made against. `registeredAt` is the revision in which the definition of the plugin, its own configuration, or whether an operator has turned it off last changed. */
  expected: Schema.Union([
    Schema.Struct({ installed: Schema.Literal(false) }),
    Schema.Struct({ installed: Schema.Literal(true), registeredAt: Schema.Natural, ...Version })
  ]),
  /** Of an `install` and a `replace`: what the new definition says of itself. Only a `digest` tells which code that is. */
  incoming: Schema.optionalKey(Schema.Struct(Version)),
  /** The fields of the configuration that would change, and never a value. Of a plugin whose code is not loaded, those at the top of what the list gives. */
  configChange: Schema.optionalKey(Schema.Struct({ paths: Schema.Array(Schema.String) })),
  /** The plugins that would stop with it, as things are now; most of them start again. */
  stops: Schema.optionalKey(Schema.Array(PluginId)),
  /** What the new definition asks for that the one in place does not, when both have a manifest; of an `install`, all that it asks for. */
  consentDiff: Schema.optionalKey(ConsentDiff),
  /** Of an `install`: with what the plugin would be installed. */
  policy: Schema.optionalKey(Schema.Struct({ mandatoryInterceptionIds: Schema.Array(Schema.String), allowChildren: Schema.Boolean })),
  /** Of a plan with "undo": what would take all of it back, in that order. */
  undo: Schema.optionalKey(Schema.Array(ListOperation)),
  /** "irreversible" when it would remove, disable or replace a plugin that holds something which no later start brings back. */
  reversibility: Reversibility
})
export type PlannedEntry = typeof PlannedEntry.Type

/**
 * What `reconcile` would do with the same list and options, as of one revision of the host. It is plain data: `Schema.toCodecJson(ReconcilePlan)` stores it and reads it back. It holds
 * no value of a configuration. It is no approval: a gate is still asked about each change.
 */
export const ReconcilePlan = Schema.Struct({
  hostId: Schema.String,
  /** That of the snapshot which shows what the plan was made against. */
  revision: Schema.Natural,
  realm: Schema.String,
  /** The name of the list. */
  scope: Schema.String,
  prune: Schema.Boolean,
  retryFailed: Schema.Boolean,
  pruneAcknowledgeLeaks: Schema.Boolean,
  cold: Schema.Boolean,
  onFailure: OnListFailure,
  /** In milliseconds; that of the host when the options say nothing. */
  drain: Schema.Union([Schema.Finite, Schema.Literal("forever")]),
  onDrainTimeout: Schema.Literals(["abort", "park", "revoke"]),
  /** In the order in which they would be taken. */
  entries: Schema.Array(PlannedEntry),
  unchanged: Schema.Array(PluginId),
  /** What is known to be wrong before anything is done. What a gate says, or a build comes to, shows only then. */
  rejected: Schema.Array(Schema.Struct({
    ...PluginId.fields,
    reason: Schema.Struct({
      _tag: Schema.Literals([
        "InvalidDefinition", "IncompatibleEngine", "DuplicatePlugin", "DuplicateProvider", "DependencyCycle", "IncompatibleContract", "IncompatibleEvent",
        "ConfigInvalid", "OperationRejected", "PolicyMismatch", "NotOwned", "Conflict", "RemovalHeldBack"
      ]),
      message: Schema.String
    })
  })),
  /** The operations for which the host wants a `reason` and that the call would make: with any of them it fails without one. */
  reasonRequiredFor: Schema.Array(Mutation),
  /** Of a plan with `from`: whether the host was as that list says, with every value. `expect` does not compare it. */
  from: Schema.optionalKey(Schema.Literals(["in place", "not in place"]))
})
export type ReconcilePlan = typeof ReconcilePlan.Type

export interface PlanningOptions extends ListOptions {
  /** The list that is in place, as the application knows it. The plan then says whether it is, which `mismatchesAcrossRuns` needs for a plan that is to be applied after a restart. */
  readonly from?: ReadonlyArray<DesiredPlugin> | undefined
}
const { drain, onDrainTimeout } = STOP
export const PLAN: Names<PlanningOptions> = { from: true, drain, onDrainTimeout, onFailure: true, prune: true, retryFailed: true, pruneAcknowledgeLeaks: true, cold: true }

const reasonOf = (reason: Objection): ReconcilePlan["rejected"][number]["reason"] =>
  ({ _tag: reason._tag, message: reason._tag === "OperationRejected" ? refusedDigest(reason.refusal.reason) : reason.message })
/** What the operation is given that the action stands for, if it brings a configuration to an installed plugin. */
const requestOf = (action: Action): Extract<Given, { readonly operation: "replace" | "reconfigure" }> | undefined => {
  switch (action.do) {
    case "replace": return { operation: "replace", def: action.def, config: action.config }
    case "reconfigure": return { operation: "reconfigure", config: action.config }
    case "install": case "disable": case "enable": case "remove": case "retry": return undefined
  }
}
type Mismatch = PlanStale["mismatches"][number]
/** All that two plans say otherwise, of what was agreed to. Who else stops, what an undo would do and which operations need a reason all follow from the rest, and `revision` may be another one. */
export const mismatchesOf = (agreed: ReconcilePlan, now: ReconcilePlan): ReadonlyArray<Mismatch> => {
  const ofCall = (["hostId", "realm", "scope", "prune", "retryFailed", "pruneAcknowledgeLeaks", "cold", "onFailure", "drain", "onDrainTimeout"] as const).flatMap((field): ReadonlyArray<Mismatch> =>
    agreed[field] === now[field] ? [] : [{ reason: `${field} was ${JSON.stringify(agreed[field])} and is ${JSON.stringify(now[field])}` }])
  const standings = (plan: ReconcilePlan) => new Map<string, { readonly of: PluginId; readonly as: "to be changed" | "as the list wants it" | "rejected"; readonly entry?: PlannedEntry; readonly why?: unknown }>([
    ...plan.entries.map((entry) => [keyOf(entry.target), { of: entry.target, as: "to be changed", entry }] as const),
    ...plan.unchanged.map((of) => [keyOf(of), { of, as: "as the list wants it" }] as const),
    ...plan.rejected.map(({ reason, ...of }) => [keyOf(of), { of, as: "rejected", why: reason }] as const)
  ])
  const before = standings(agreed), after = standings(now), names = [...new Set([...before.keys(), ...after.keys()])]
  /** Among those that both change. */
  const placesIn = ({ entries }: ReconcilePlan) => new Map(entries.map(({ target }) => keyOf(target)).filter((name) => before.get(name)?.entry && after.get(name)?.entry).map((name, i) => [name, i]))
  const was = placesIn(agreed), is = placesIn(now)
  const ofPlugins = names.flatMap((name): ReadonlyArray<Mismatch> => {
    const a = before.get(name), b = after.get(name), { id, realm } = present(a ?? b, "a plugin of a plan").of, say = (reason: string): Mismatch => ({ id, realm, reason })
    if (!a || !b || a.as !== b.as) return [say(`was ${a?.as ?? "not in the plan"} and is ${b?.as ?? "not in it"}`)]
    if (!Equal.equals(a.why, b.why)) return [say("is rejected for another reason")]
    const { entry: old } = a, { entry } = b
    if (!old || !entry) return []
    const fields = (["actions", "expected", "incoming", "configChange", "consentDiff", "policy", "reversibility"] as const).filter((field) => !Equal.equals(old[field], entry[field]))
    return [...fields.map((field) => say(`\`${field}\` is another one`)), ...was.get(name) !== is.get(name) ? [say("has another place in the order")] : []]
  })
  return [...ofCall, ...ofPlugins]
}

/** What keeps a plan from being compared with one of another run: only when the host is as a list says that the application has, nothing is left that a plan does not show. */
const unlikeFrom = ({ from }: ReconcilePlan, when: "was" | "is"): ReadonlyArray<Mismatch> => {
  switch (from ?? "not asked") {
    case "in place": return []
    case "not in place": return [{ reason: `the host ${when} not as the list \`from\` says` }]
    case "not asked": return [{ reason: `the plan ${when} made without \`from\`` }]
  }
}
/**
 * Whether what somebody agreed to in an earlier run of the application is what would be done now: all that differs. With nothing, give `now` as `expect`. Both plans have to be made with the same list
 * and the same `from`, as the application has stored them with the first. Only its `meta.digest` tells then which code a plugin has, so each one that changes needs it. Two plans of one run are compared as `expect` does.
 */
export const mismatchesAcrossRuns = (agreed: ReconcilePlan, now: ReconcilePlan): ReadonlyArray<Mismatch> => {
  if (agreed.hostId === now.hostId) return mismatchesOf(agreed, now)
  const unknown = now.entries.flatMap(({ expected, incoming, target }): ReadonlyArray<Mismatch> =>
    (expected.installed && expected.digest === undefined) || (incoming && incoming.digest === undefined) ? [{ ...target, reason: "has code without a `meta.digest`, which may be other code by now" }] : [])
  // Each run has an id of its own, and counts its revisions afresh.
  const ofAnyRun = (plan: ReconcilePlan): ReconcilePlan => ({ ...plan, hostId: "", entries: plan.entries.map((entry) => entry.expected.installed ? { ...entry, expected: { ...entry.expected, registeredAt: 0 } } : entry) })
  return [...unlikeFrom(agreed, "was"), ...unlikeFrom(now, "is"), ...unknown, ...mismatchesOf(ofAnyRun(agreed), ofAnyRun(now))]
}

/** What was found out about a step without the lock: what is wrong with it, or what it makes of the configuration. */
type Checked = { readonly is: "refused"; readonly reason: Objection } | { readonly is: "possible"; readonly found: Found }

/** A plan, and the steps that it tells of. */
export interface Planned { readonly plan: ReconcilePlan; readonly found: Plan }
export type Planning = ReturnType<typeof makePlanning>
export const makePlanning = ({ attribution: { requireReason = [] }, between, configurations, drainTimeout, fits, hostId, link, refusal, registry, startedBy }: Checks & {
  readonly hostId: string
  readonly link: HostLink
  readonly registry: Registry
  readonly attribution: AttributionPolicy
  readonly between: Revisions["between"]
  /** Of its own, which know no fingerprinter: a plan is no reason to ask one. */
  readonly configurations: Pick<Configurations, "ofInstall" | "prepare">
  readonly drainTimeout: Duration.Duration
  readonly startedBy: Operations["startedBy"]
}) => (scope: string, given: ReadonlyArray<DesiredPlugin>, { cold = LIST.cold, drain = drainTimeout, from, onDrainTimeout = "abort", onFailure = LIST.onFailure, prune = LIST.prune, pruneAcknowledgeLeaks = LIST.pruneAcknowledgeLeaks, retryFailed = LIST.retryFailed }: PlanningOptions = {}) => {
  const desired = asGiven(given), listFrom = from && asGiven(from)
  return (realm: Realm): Effect.Effect<Planned, HostClosed | UnknownRealm | RealmRetiring> => {
    const thereFor = ({ target }: Step) => namedIn(registry, realm, target.id).find()
    const now = (refused: Refused) => planOf(registry, desired, { realm, scope }, { onFailure, prune, retryFailed, refused })
    /** Whether that list would change nothing, nor leave alone what is not in it. */
    const standingOf = (list: ReadonlyArray<DesiredPlugin>): ReconcilePlan["from"] => {
      const { rejected, steps } = planOf(registry, list, { realm, scope }, { onFailure, prune: true, retryFailed: false })
      return steps.length === 0 && rejected.length === 0 ? "in place" : "not in place"
    }
    /** In one step with what it reads of the host. */
    const reading = <A>(read: (revision: number) => A) => between((revision) => Effect.suspend((): Effect.Effect<A, HostClosed | UnknownRealm | RealmRetiring> =>
      isClosing(registry) ? Effect.fail(new HostClosed()) : Effect.map(admitting(registry, realm), () => read(revision))))
    const expectedOf = (r: Registration | undefined): PlannedEntry["expected"] => r ? { installed: true, registeredAt: r.registeredAt, ...versionOf(r.def) } : { installed: false }
    /** All that what is found out about the steps depends on. */
    const basisOf = ({ steps }: Plan) => steps.map((step) => ({ target: step.target, actions: step.actions.map((x) => x.do), expected: expectedOf(thereFor(step)) }))

    const check = Effect.fnUntraced(function* (step: Step) {
      const possible = (found: Found): Checked => ({ is: "possible", found }), refused = (reason: Objection): Checked => ({ is: "refused", reason })
      const start = refusedStart(step, realm, { refusal }), r = thereFor(step)
      if (start) return refused(start)
      for (const action of step.actions) {
        const request = requestOf(action)
        const asked = action.do === "install" ? configurations.ofInstall({ def: action.def, realm, link }, action.config) : request && r ? configurations.prepare(r, request) : undefined
        // No step brings two configurations.
        if (asked) return yield* asked.pipe(Effect.catchTag("ConfigFingerprintUnavailable", Effect.die), Effect.match({ onFailure: refused, onSuccess: possible }))
      }
      return possible({})
    })
    const described = (plan: Plan, checked: ReadonlyMap<string, Checked>, revision: number): ReconcilePlan => {
      const entries: Array<PlannedEntry> = [], rejected: Array<PluginId & { readonly reason: Objection }> = [...plan.rejected], dependents = dependentsIn(registry), /** What no longer runs once the steps before are done. */ down = new Set<Registration>()
      for (const step of plan.steps) {
        const { actions, leaves, target, undo } = step, r = thereFor(step), known = present(checked.get(target.id), "what was found out about a step")
        if (known.is === "refused") { rejected.push({ ...target, reason: known.reason }); continue }
        // Only a value that the plugin can take over while it runs costs nothing.
        const request = actions.map(requestOf).find((x) => x?.operation === "reconfigure"), restart = request && startedBy(() => r, request)(known.found)
        const reason = r && restart && actions.every((x) => x.do === "reconfigure") ? refusal(r.def, realm) : undefined
        if (reason !== undefined) { rejected.push({ ...target, reason: new OperationRejected({ operation: "reconfigure", target, refusal: { by: "refusal-list", reason } }) }); continue }
        const going = r && (restart || actions.some(isStop)) ? [...goingWith(registry, r, dependents).keys()] : [], stops = going.filter((x) => x !== r && !down.has(x))
        if (leaves === "nothing" || leaves.disabled) for (const x of going) down.add(x)
        const brought = actions.find((x) => x.do === "install" || x.do === "replace"), { configChange } = known.found
        const there = r?.def.manifest, comes = brought?.def.manifest
        entries.push({
          target, actions: actions.map((x) => x.do), expected: expectedOf(r), ...only("incoming", brought && versionOf(brought.def)),
          ...only("configChange", configChange && { paths: configChange.paths }), ...only("stops", stops.length > 0 ? stops.map(nameOf) : undefined),
          ...only("consentDiff", comes && (there || !r) ? consentDiff(there, comes) : undefined),
          ...only("policy", brought?.do === "install" ? { mandatoryInterceptionIds: brought.policy.mandatoryInterceptions.flatMap(({ id }) => id ?? []), allowChildren: brought.policy.allowChildren } : undefined),
          ...only("undo", onFailure === "undo" ? undo.map((x) => x.do) : undefined),
          reversibility: step.isIrreversible ? "irreversible" : "reversible"
        })
      }
      const operations = new Set<Mutation>(["reconcile", ...operationsOf(plan, onFailure)]), limit = limitOf(drain)
      return {
        hostId, revision, realm: realm.id, scope, prune, retryFailed, pruneAcknowledgeLeaks, cold, onFailure, drain: Duration.isFinite(limit) ? Math.max(0, Duration.toMillis(limit)) : "forever", onDrainTimeout,
        entries, unchanged: plan.unchanged, rejected: rejected.map(({ id, realm, reason }) => ({ id, realm, reason: reasonOf(reason) })), reasonRequiredFor: [...new Set(requireReason)].filter((x) => operations.has(x)),
        ...only("from", listFrom && standingOf(listFrom))
      }
    }
    const attempt = Effect.gen(function* () {
      const found = yield* planAhead((refused) => reading(() => { const plan = now(refused); return { ...plan, refused, basis: basisOf(plan) } }), realm, { fits, refusal })
      const checked = new Map(yield* Effect.forEach(found.steps, (step) => Effect.map(check(step), (known) => [step.target.id, known] as const), { concurrency: "unbounded" }))
      // All of it is told of one revision, so what was found out must still be about that.
      return yield* reading((revision) => { const plan = now(found.refused); return Equal.equals(basisOf(plan), found.basis) ? { plan: described(plan, checked, revision), found: plan } : undefined })
    })
    // Again only when somebody has changed one of these plugins meanwhile, so it ends once nobody does.
    const planned: Effect.Effect<Planned, HostClosed | UnknownRealm | RealmRetiring> = Effect.flatMap(attempt, (made) => made ? Effect.succeed(made) : planned)
    return planned
  }
}
