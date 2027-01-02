// Tagged errors (ADR-BR-008): identifiers and messages only, never a configuration value, a key or a raw cause.
// `message` is for people and its text may change; programs read `_tag` and the fields.
import { Predicate, Schema, Struct } from "effect"
import { Blocker, Causes, DEFAULT, Failure, Holder, InactivePlugin, Leased, ListOperation, Mutation, Operation, PluginId, StopLeft } from "./Snapshot.js"

export { Leased }

const Plugin = PluginId.fields
const Service = { serviceId: Schema.String }
/** A plugin in a message. */
const named = ({ id, realm }: PluginId) => realm === DEFAULT ? `plugin ${id}` : `plugin ${id} of realm ${realm}`
const dependentName = (dependent: PluginId | { readonly registry: string }) => "registry" in dependent ? `registry ${dependent.registry}` : named(dependent)
const providerName = (provider: PluginId | "base" | "application") => typeof provider === "string" ? `the ${provider}` : named(provider)
const doing = (kind: "listen" | "emit" | "contribute") => {
  switch (kind) {
    case "listen": return "listen to"
    case "emit": return "emit"
    case "contribute": return "contribute"
  }
}
const howItIs = (x: Exclude<InactivePlugin, { readonly state: "waiting" }> | Extract<Blocker["provider"], { readonly state: "waiting" }>) => x.state === "failed" ? `failed: ${x.failure.message}` : `is ${x.state}`
const blockedBy = ({ provider, serviceId }: Blocker) => `${serviceId}, ${provider ? `whose provider ${named(provider)} ${howItIs(provider)}` : "which nobody provides"}`
const whyWaiting = ({ waitsFor }: { readonly waitsFor: ReadonlyArray<Blocker> }) => waitsFor.length === 0 ? "is waiting" : `waits for ${waitsFor.map(blockedBy).join("; and for ")}`
/** Why a plugin does not run, after its name. */
export const whyInactive = (x: InactivePlugin): string => {
  return x.state === "waiting" ? whyWaiting(x) : howItIs(x)
}
/** Why a plugin that was to come up has not. */
export const whyDown = (x: ReplaceRolledBack["failure"]): string => {
  if ("phase" in x) return x.message
  switch (x.state) {
    case "waiting": return `it ${whyWaiting(x)}`
    case "active": return whyBroken(x.broke)
  }
}
const whatWentWrong = (x: ReplaceRolledBack["failure"]): string => {
  if ("phase" in x) return "failed"
  switch (x.state) {
    case "waiting": return "did not start"
    case "active": return "broke others"
  }
}
/** Of plugins that ran before a change of another. */
export const whyBroken = (all: ReadonlyArray<InactivePlugin>): string => all.map((x) => `${named(x)}, which ran before, ${whyInactive(x)}`).join("; ")
/** What kept a plugin from stopping in time. */
const heldUpBy = (leases: number) => {
  if (leases === 0) return "was still starting or stopping"
  return leases === 1 ? "still had 1 lease" : `still had ${leases} leases`
}
const holderName = ({ by, leases, of }: Holder) => {
  const times = leases === 1 ? "" : `, ${leases} times`
  switch (of.kind) {
    case "listener": return `its listener to ${of.id}, which still runs${times}`
    case "plugin": return `the health check of plugin ${of.id}${times}`
    case "service": case "contribution": case "generation": return `${by ? named(by) : "the application"}, which uses ${of.id}${times}`
  }
}
/** Who has to let go, for a message or the log. */
export const heldBy = (holders: ReadonlyArray<Holder>): string => holders.length === 0 ? "" : ` (${holders.map(holderName).join("; ")})`
const leftAs = (stop: StopLeft) => {
  switch (stop.state) {
    case "undone": return "goes on as before"
    case "parked": return `is parked (${stop.because})`
  }
}

/** Nobody is named for the change, where the host requires it, or the actor has a blank or a reserved id. Nothing changed. */
export class Unattributed extends Schema.TaggedError<Unattributed>()("Unattributed", { operation: Mutation }) {
  override get message() { return `${this.operation}: nobody is named for it, or the id of the actor is blank or reserved` }
}
/** The host requires a `reason` for this operation. Nothing changed. */
export class ReasonRequired extends Schema.TaggedError<ReasonRequired>()("ReasonRequired", { operation: Mutation }) {
  override get message() { return `${this.operation}: a reason is required` }
}
/**
 * The audit sink did not take the record of this request in time, or earlier records may be missing and nobody has
 * acknowledged that yet (`HostSnapshot.audit`). Nothing changed. Only with an audit sink.
 */
export class AuditUnavailable extends Schema.TaggedError<AuditUnavailable>()("AuditUnavailable", { operation: Mutation, message: Schema.String }) {}
/**
 * Who refused, and why. The gate gives its reason in its own words. The host refuses when the gate gave no usable answer:
 * "gate-timeout"; "gate-defect" (it failed, see the log); "caller-interrupted" (nobody waited for it any more). And for
 * "definition-changed": what was approved for one definition of the plugin met another. "config-changed": what was approved for
 * one configuration of the plugin met another, so it would change other fields than the gate was told of.
 */
const Refused = Schema.Union([
  Schema.Struct({ by: Schema.Literal("gate"), reason: Schema.String }),
  /** "refused-digest: " and what the list says. */
  Schema.Struct({ by: Schema.Literal("refusal-list"), reason: Schema.String }),
  Schema.Struct({ by: Schema.Literal("host"), reason: Schema.Literals(["gate-timeout", "gate-defect", "caller-interrupted", "definition-changed", "config-changed"]) })
])
export type Refused = typeof Refused.Type
/** The operation was not approved. Nothing changed. */
export class OperationRejected extends Schema.TaggedError<OperationRejected>()("OperationRejected", { operation: Mutation, target: Schema.optionalKey(PluginId), refusal: Refused }) {
  override get message() { return `${this.operation}${this.target ? ` of ${named(this.target)}` : ""}: refused by the ${this.refusal.by}: ${this.refusal.reason}` }
}
/** Of every call that changes something, except that neither a missing record nor a gate keeps a host from closing. */
export type Refusal = Unattributed | ReasonRequired | AuditUnavailable | OperationRejected

/** The configuration fingerprinter gave no usable answer; `message` says why, without its own words. Nothing changed. */
export class ConfigFingerprintUnavailable extends Schema.TaggedError<ConfigFingerprintUnavailable>()("ConfigFingerprintUnavailable", { operation: Mutation, message: Schema.String }) {}

/** The plan that the call was to keep to (`expect`) is not what it would do now. `mismatches` has all that differs; What is about one plugin has its `id` and `realm`; what is about the call has neither. Nothing was changed: make a new plan, and have that agreed to. */
export class PlanStale extends Schema.TaggedError<PlanStale>()("PlanStale", {
  mismatches: Schema.Array(Schema.Union([Schema.Struct({ id: Schema.String, realm: Schema.String, reason: Schema.String }), Schema.Struct({ reason: Schema.String })]))
}) {
  override get message() { return `the plan is stale: ${this.mismatches.map((x) => "id" in x ? `${named(x)}: ${x.reason}` : x.reason).join("; ")}` }
}

/** The definition breaks a rule of BEH-BR-003, or its manifest is none or says something else ("manifest: …"), or provides a service that its realm refuses ("non-isolated-provide-in-realm: <service>: …"), or means one of the "default" realm that `BridgerOptions.shared` does not list ("not-shared: <service>: …"); `reason` names the rule. Nothing was registered. */
export class InvalidDefinition extends Schema.TaggedError<InvalidDefinition>()("InvalidDefinition", { id: Schema.String, reason: Schema.String }) {
  override get message() { return `the definition of plugin ${this.id} is refused: ${this.reason}` }
}
/** The manifest asks for another version of the host's own package, `engine`: that is at `actual`. Nothing was registered. */
export class IncompatibleEngine extends Schema.TaggedError<IncompatibleEngine>()("IncompatibleEngine", { id: Schema.String, engine: Schema.String, range: Schema.String, actual: Schema.String }) {
  override get message() { return `plugin ${this.id} is for ${this.engine} ${this.range}, and this is ${this.actual}` }
}
/** The id is taken, whatever the state of the plugin that has it. `failure`: that of the plugin, if it is `failed`. An `install` that fails with `NotActive` leaves the plugin installed, so to try again is for `retry` of its handle. */
export class DuplicatePlugin extends Schema.TaggedError<DuplicatePlugin>()("DuplicatePlugin", { ...Plugin, failure: Schema.optionalKey(Failure) }) {
  override get message() { return `${named(this)} is already installed${this.failure === undefined ? "" : `, and failed: ${this.failure.message}. To try again, call \`retry\` of its handle`}` }
}
/** Another plugin, active or not, or the application ("base") provides the service. */
export class DuplicateProvider extends Schema.TaggedError<DuplicateProvider>()("DuplicateProvider", {
  serviceId: Schema.String, provider: Schema.Union([PluginId, Schema.Literal("base")])
}) {
  override get message() { return `${this.serviceId} is already provided by ${this.provider === "base" ? "the base of the host" : `${named(this.provider)}: remove that first, or name the one that you want in a list for \`reconcile\`, which exchanges them`}` }
}
/** The plugins along the cycle, beginning with the one being installed. */
export class DependencyCycle extends Schema.TaggedError<DependencyCycle>()("DependencyCycle", { path: Schema.Array(PluginId) }) {
  override get message() { return `these need each other: ${[...this.path, ...this.path.slice(0, 1)].map(named).join(" -> ")}` }
}
/**
 * The version that `provider` declares is not in the range that `dependent` requires, or lacks a method that its copy of the
 * contract has, or has one whose schemas do not fit: the later version did more than add to them. Without `provided` it declares no version. Nothing was changed or added.
 */
export class IncompatibleContract extends Schema.TaggedError<IncompatibleContract>()("IncompatibleContract", {
  serviceId: Schema.String,
  dependent: Schema.Union([PluginId, Schema.Struct({ registry: Schema.String })]),
  provider: Schema.Union([PluginId, Schema.Literals(["base", "application"])]),
  required: Schema.String, provided: Schema.optionalKey(Schema.String),
  /** Of an extension point that takes only what was built with a version in that range, which that of the dependent is not. */
  accepts: Schema.optionalKey(Schema.String),
  missingMethods: Schema.Array(Schema.String), mismatchedMethods: Schema.Array(Schema.String)
}) {
  override get message() {
    const wrong = [...this.missingMethods.map((name) => `without ${name}`), ...this.mismatchedMethods.map((name) => `with another ${name}`), ...(this.accepts === undefined ? [] : [`which takes only what was built for ${this.accepts}`])]
    const provided = [this.provided ?? "it without a version", ...wrong].join(", ")
    // A registry says what it takes, and has no such list.
    const hint = this.missingMethods.length > 0 && !("registry" in this.dependent) ? ": list in `sometimes` of its range what it can do without" : ""
    return `${dependentName(this.dependent)} requires ${this.serviceId} ${this.required}, but ${providerName(this.provider)} provides ${provided}${hint}`
  }
}
/**
 * Two plugins list the event in `listens` or `emits`, each with schemas, and those of `version`, which `id` was built with, do not fit those of `otherVersion`, which `other` was built with:
 * it is of another major, or the later version did more than add optional fields. Nothing was changed or added.
 */
export class IncompatibleEvent extends Schema.TaggedError<IncompatibleEvent>()("IncompatibleEvent", { ...Plugin, event: Schema.String, version: Schema.String, other: PluginId, otherVersion: Schema.String }) {
  override get message() { return `${named(this)} was built with version ${this.version} of event ${this.event}, whose schemas do not fit those of version ${this.otherVersion}, with which ${named(this.other)} was built` }
}
/** The plugin `parentId` may not mount the plugin that would have been `childId`; `reason` says who says so. Nothing was registered. */
export class ChildNotAllowed extends Schema.TaggedError<ChildNotAllowed>()("ChildNotAllowed", { parentId: PluginId, childId: PluginId, reason: Schema.String }) {
  override get message() { return `${named(this.parentId)} may not mount ${named(this.childId)}: ${this.reason}` }
}
/** The list wants something else for a plugin than it was installed with, in what nothing can change while it is installed. Nothing was done to it: remove it first. */
export class PolicyMismatch extends Schema.TaggedError<PolicyMismatch>()("PolicyMismatch", { ...Plugin, fields: Schema.Array(Schema.Literals(["mandatoryInterceptionIds", "allowChildren"])) }) {
  override get message() { return `${named(this)} was installed with another ${this.fields.join(" and ")}: remove it first` }
}
/** No plugin of that name is installed. */
export class UnknownPlugin extends Schema.TaggedError<UnknownPlugin>()("UnknownPlugin", Plugin) {
  override get message() { return `${named(this)} is not installed` }
}
/** No realm of that name is defined. */
export class UnknownRealm extends Schema.TaggedError<UnknownRealm>()("UnknownRealm", { id: Schema.String }) {
  override get message() { return `realm ${this.id} is not defined` }
}
/** `retire` has begun to take the realm apart, so nothing new comes in: not by `install` or `reconcile`, and `open` does not give it again. Call `retire` until it is gone, then its name is free. */
export class RealmRetiring extends Schema.TaggedError<RealmRetiring>()("RealmRetiring", { id: Schema.String }) {
  override get message() { return `realm ${this.id} is being retired: nothing new comes in, and once \`retire\` has succeeded its name is free` }
}
/** A realm of that name is there, and has other options: `differs` names those. It stays as it is. A function is the same only if it is the same object. */
export class RealmMismatch extends Schema.TaggedError<RealmMismatch>()("RealmMismatch", { id: Schema.String, differs: Schema.Array(Schema.String).check(Schema.isMinLength(1)) }) {
  override get message() {
    const isMade = this.differs.some((name) => name !== "isolate" && name !== "provideNonIsolated")
    return `realm ${this.id} is there already, with another ${this.differs.join(", ")}: \`realms.get\` gives it as it is${isMade ? ". A function, a provider or an interception is the same only if it is the same object, so make it once and keep it" : ""}`
  }
}
/** The id is no name, or the realm would isolate a service of the host itself: `reason` says which. Nothing was defined. */
export class InvalidRealm extends Schema.TaggedError<InvalidRealm>()("InvalidRealm", { id: Schema.String, reason: Schema.String }) {
  override get message() { return `realm ${this.id} is refused: ${this.reason}` }
}
/** Why a definition is not taken: it is wrong in itself, or does not fit what is installed. A plugin that it was to replace runs on, unchanged. */
export type DefinitionError = InvalidDefinition | IncompatibleEngine | DuplicatePlugin | DuplicateProvider | DependencyCycle | IncompatibleContract | IncompatibleEvent
/** The new definition failed to start, or waits for what nobody brings, or a plugin that ran before cannot run with it, and the one to fall back to was put in its place. "failed": that did not work either, or one that ran before still does not, and `message` says why. */
export class ReplaceRolledBack extends Schema.TaggedError<ReplaceRolledBack>()("ReplaceRolledBack", {
  ...Plugin,
  /** How the new build failed, or for what the plugin waits: a service that nobody is about to bring. "active": it did start, and `broke` are the plugins that ran before and could not run with it. */
  failure: Schema.Union([
    Failure, Schema.Struct({ state: Schema.Literal("waiting"), waitsFor: Schema.Array(Blocker) }), Schema.Struct({ state: Schema.Literal("active"), broke: Schema.Array(InactivePlugin).check(Schema.isMinLength(1)) })
  ]),
  rollback: Schema.Union([Schema.Struct({ state: Schema.Literal("restored") }), Schema.Struct({ state: Schema.Literal("failed"), message: Schema.String })])
}) {
  override get message() { return `${named(this)} ${whatWentWrong(this.failure)} ${this.rollback.state === "restored" ? "and was rolled back" : `and could not be rolled back (${this.rollback.message})`}: ${whyDown(this.failure)}` }
}
/** The configuration does not fit the plugin's schema, or could not be read. `reason` names paths and what they expect, never a value. */
export class ConfigInvalid extends Schema.TaggedError<ConfigInvalid>()("ConfigInvalid", { ...Plugin, reason: Schema.String }) {
  override get message() { return `the configuration of ${named(this)} is refused: ${this.reason}` }
}
/**
 * Not possible now, and nothing changed. `pending` is what stands in the way: the operation in flight, "disabled",
 * "cleanup-failure" (only `retryCleanup` and `remove` are left) or "dependency-loss" (a stop that belongs to a provider's
 * removal, which left it unfinished). For `abort` also "not-parked" (there is no unfinished stop) and "provider-stopping"
 * (it would run without its provider); for `retryCleanup` also "not-cleanup-failed". Of `Plugin.Runtime.mount`, about the parent: why it stops, or
 * "activation-over" (that run of it has failed or ended).
 * `reason` is "cold-mismatch" when the call would share the operation in flight but for its `cold`, which is not the same.
 */
export class Conflict extends Schema.TaggedError<Conflict>()("Conflict", {
  ...Plugin, pending: Schema.Literals([...Operation.literals, "disabled", "cleanup-failure", "dependency-loss", "runtime-failure", "not-parked", "provider-stopping", "not-cleanup-failed", "activation-over"]),
  reason: Schema.optionalKey(Schema.Literal("cold-mismatch"))
}) {
  override get message() { return `not possible for ${named(this)} now: ${inTheWay(this.pending)}${this.reason ? ", and only one of the two is to be `cold`" : ""} (${[this.pending, ...this.reason ? [this.reason] : []].join(", ")})` }
}
const inTheWay = (pending: Conflict["pending"]): string => {
  switch (pending) {
    case "disabled": return "it is disabled, so call `enable` first"
    case "cleanup-failure": return "its cleanup has failed, so call `retryCleanup` or `remove`"
    case "not-cleanup-failed": return "its cleanup has not failed"
    case "not-parked": return "none of its stops is parked"
    case "dependency-loss": return "it stops with a provider that is on its way out"
    case "provider-stopping": return "its provider stops, so end that first"
    case "runtime-failure": return "it has broken, and stops"
    case "activation-over": return "that run of it is over"
    default: return `a call of \`${pending}\` is not done yet`
  }
}
/** A later, stronger operation took this one over: what this call asked for will not happen. */
export class Superseded extends Schema.TaggedError<Superseded>()("Superseded", Plugin) {
  override get message() { return `a later operation on ${named(this)} took this one over` }
}

/** Closing the plugin failed: it stays installed as `failed`, and something may have leaked. `message` is the first cause. */
export class CleanupError extends Schema.TaggedError<CleanupError>()("CleanupError", { ...Plugin, message: Schema.String, causes: Causes }) {}
/**
 * The plugin named by `id` still had `leases` when the limit passed, or was still building or closing for another call (0 leases). `holders` says who has them.
 * The call has closed nothing, and what it asked for did not happen. `target` is the plugin the call named, when it is another one. `stop` says whether that
 * one goes on or is parked.
 */
export class DrainTimeout extends Schema.TaggedError<DrainTimeout>()("DrainTimeout", { ...Plugin, leases: Schema.Natural, holders: Schema.Array(Holder), target: Schema.optionalKey(PluginId), stop: StopLeft }) {
  override get message(): string { return `${named(this)} ${heldUpBy(this.leases)}${heldBy(this.holders)} when the time was up: ${named(this.target ?? this)} ${leftAs(this.stop)}` }
}
/** What an active provider has, where the key asks for something else. `required` is a range. */
export const OtherVersion = Schema.Struct({ state: Schema.Literal("other-version"), of: Schema.Union([PluginId, Schema.Literal("base")]), required: Schema.String, provided: Schema.optionalKey(Schema.String) })
export type OtherVersion = typeof OtherVersion.Type
/**
 * No active plugin provides the service now. `provider`: the plugin that would, and why it was not active at that moment. Absent when none
 * is installed that provides it to the realm of the caller, whatever other realms have. With "other-version" it
 * is active, or a base service, but not in a version that the key accepts.
 */
export class ServiceUnavailable extends Schema.TaggedError<ServiceUnavailable>()("ServiceUnavailable", {
  ...Service, provider: Schema.optionalKey(Schema.Union([InactivePlugin, OtherVersion])),
  /** That of the call, unless it is "default". */
  realm: Schema.optionalKey(Schema.String)
}) {
  override get message() {
    const { provider, realm, serviceId } = this
    const missing = `${serviceId} is not available${realm === undefined || realm === "default" ? "" : ` in realm ${realm}`}`
    if (!provider) return `${missing}: nobody provides it`
    if (provider.state === "other-version") return `${serviceId} ${provider.required} is not available${realm === undefined || realm === "default" ? "" : ` in realm ${realm}`}: ${providerName(provider.of)} provides ${provider.provided ?? "it without a version"}`
    return `${missing}: ${named(provider)}, which provides it, ${whyInactive(provider)}${isOnItsWay(provider) ? ": give the call `waitFor`, or call `requireActive` first" : ""}`
  }
}
/** Nobody has to do anything but wait. */
const isOnItsWay = (x: InactivePlugin): boolean => x.state === "starting" || (x.state === "waiting" && x.waitsFor.length > 0 && x.waitsFor.every(({ provider }) => provider?.state === "starting"))
/**
 * The service is there, but its provider declares it under another key object of the same id: usually a package that is
 * bundled twice, whose copies may differ in type. The other key is that of the caller, or of an interception that the plugin has for the service.
 */
export class KeyMismatch extends Schema.TaggedError<KeyMismatch>()("KeyMismatch", Service) {
  override get message() { return `${this.serviceId}: the provider declares it under another key object of the same id than the one it is used or intercepted with; is a package bundled twice?` }
}
/** A defect: a service was called after its plugin had closed. Whoever called it has kept it for longer than `use` or the scope of `lease` lasts, or than its own plugin runs. */
export class ServiceEnded extends Schema.TaggedError<ServiceEnded>()("ServiceEnded", { ...Service, provider: PluginId }) {
  override get message() { return `${this.serviceId} was called after ${named(this.provider)}, which provided it, had stopped: do not keep a service, but call it inside use, or hold it with lease` }
}
/** The callback was interrupted because what it used had to go: the provider of the service, the contribution, or that value of the generation. What the callback did outside the program is not undone. */
export class LeaseRevoked extends Schema.TaggedError<LeaseRevoked>()("LeaseRevoked", { of: Leased }) {
  override get message() { return `${this.of.kind} ${this.of.id} had to go, so the callback was interrupted` }
}
/** The callback was interrupted after `timeout` milliseconds. `of` is what the call asked for first; absent when that was no service, or all contributions. */
export class LeaseTimeout extends Schema.TaggedError<LeaseTimeout>()("LeaseTimeout", { of: Schema.optionalKey(Leased), timeout: Schema.Finite }) {
  override get message() { return `the callback${this.of === undefined ? "" : ` with ${this.of.kind} ${this.of.id}`} was interrupted after ${this.timeout} ms` }
}
/** A value of the generation `name` still had `leases` when the limit of a drain passed. They keep it; the drain can be called again. */
export class GenerationDrainTimeout extends Schema.TaggedError<GenerationDrainTimeout>()("GenerationDrainTimeout", { name: Schema.String, leases: Schema.Natural }) {
  override get message() { return `generation ${this.name} ${heldUpBy(this.leases)} when the time was up` }
}

/** The registry has a contribution with this id, or had one that is still being removed. Nothing was added. */
export class DuplicateContribution extends Schema.TaggedError<DuplicateContribution>()("DuplicateContribution", {
  id: Schema.String,
  /** The plugin that has the id; absent when the application does. */
  owner: Schema.optionalKey(PluginId)
}) {
  override get message() { return `contribution ${this.id} is there already, or is still being removed: it is of ${this.owner ? named(this.owner) : "the application"}` }
}
/** The generation named `name` takes no callers now: its owner has closed the admission, or it has ended. */
export class AdmissionClosed extends Schema.TaggedError<AdmissionClosed>()("AdmissionClosed", { name: Schema.String }) {
  override get message() { return `generation ${this.name} takes no callers now` }
}
/** The registry has no contribution with this id now. */
export class ContributionUnavailable extends Schema.TaggedError<ContributionUnavailable>()("ContributionUnavailable", {
  id: Schema.String,
  /** Of a `Broker`, whose name `id` is then: the implementation that its `select` chose. */
  chosen: Schema.optionalKey(Schema.String)
}) {
  override get message() { return this.chosen === undefined ? `there is no contribution ${this.id} now` : `there is no implementation ${this.chosen} of ${this.id} now` }
}

/** Why there is no lease. */
export type LeaseError = HostClosed | ServiceUnavailable | KeyMismatch | ResolutionRefused
/** Why a callback did not run, or not to its end. */
export type UseError = LeaseError | LeaseRevoked | LeaseTimeout

export class HostClosed extends Schema.TaggedError<HostClosed>()("HostClosed", {}) {
  override get message() { return "the host is closing or closed" }
}
export class ActivationFailed extends Schema.TaggedError<ActivationFailed>()("ActivationFailed", { ...Plugin, failure: Failure }) {
  override get message() { return `${named(this)} failed: ${this.failure.message}` }
}
const Uninstalled = Schema.Struct({ ...Plugin, state: Schema.Literal("uninstalled") })
const whyAbsent = (x: InactivePlugin | typeof Uninstalled.Type) => x.state === "uninstalled" ? "is not installed" : whyInactive(x)
/** Why a call waited no longer. "settled": none of the plugins changes by itself any more. "timeout": the time was up. "deadlock": one of them waits for what the caller holds, and comes to rest only after the call. */
const Waited = Schema.Literals(["settled", "timeout", "deadlock"])
const WAITED: { readonly [K in typeof Waited.Type]: string } = { settled: "", timeout: ", and the time to wait is up", deadlock: ", and one of them waits for the caller" }
/** Not all of the named plugins are active. After a change of one plugin: that is made, and stays, but the plugin does not run. `plugins`: those that are not, and why; for a group its members. "uninstalled": there is none of that name. */
export class NotActive extends Schema.TaggedError<NotActive>()("NotActive", {
  plugins: Schema.Array(Schema.Union([InactivePlugin, Uninstalled])).check(Schema.isMinLength(1)),
  waited: Waited
}) {
  override get message() { return `${this.plugins.map((x) => `${named(x)} ${whyAbsent(x)}`).join("; ")}${WAITED[this.waited]}` }
}
/**
 * Nobody was asked, and nothing is allowed: these plugins have no rule that hears the dispatch. Each lists the event in its `listens`, or the event names it in `requiredFrom`.
 * "active": the plugin runs, but does not listen. "other-version": it listens for a version of the event that does not fit the one that is dispatched.
 * One that was `dormant` has been woken by the dispatch, and is on its way: a later one may find it. "uninstalled": there is none of that name, or the close of the host has stopped it.
 */
export class RuleMissing extends Schema.TaggedError<RuleMissing>()("RuleMissing", {
  event: Schema.String, plugins: Schema.Array(Schema.Union([
    InactivePlugin, Uninstalled, Schema.Struct({ ...Plugin, state: Schema.Literal("active") }), Schema.Struct({ ...Plugin, state: Schema.Literal("other-version"), listensFor: Schema.String, dispatched: Schema.String })
  ])).check(Schema.isMinLength(1))
}) {
  override get message() { return `event ${this.event} lacks a rule that has to be heard: ${this.plugins.map((x) => `${named(x)} ${whyUnheard(x)}`).join("; ")}` }
}
const whyUnheard = (x: RuleMissing["plugins"][number]): string => {
  switch (x.state) {
    case "active": return "does not listen"
    case "other-version": return `listens for version ${x.listensFor}, which does not fit version ${x.dispatched}`
    case "waiting": case "starting": case "stopping": case "failed": case "disabled": case "dormant": case "uninstalled": return whyAbsent(x)
  }
}
/** `ids`: those that still build, stop or wait for one that does. */
export class SettleTimeout extends Schema.TaggedError<SettleTimeout>()("SettleTimeout", { ids: Schema.Array(PluginId) }) {
  override get message() { return `not settled in time: ${this.ids.map(named).join(", ")}` }
}
/** The caller holds a lease on, or runs a build or finalizer of, a plugin that the call would wait for. Names the plugin the call was refused for. */
export class WouldDeadlock extends Schema.TaggedError<WouldDeadlock>()("WouldDeadlock", Plugin) {
  override get message() { return `this would wait for ${named(this)}, which waits for the caller` }
}
export type RemoveError = Refusal | UnknownPlugin | CleanupError | DrainTimeout | WouldDeadlock | HostClosed
/** Of `restart` and `disable`. */
export type StopError = RemoveError | Conflict | Superseded
/** Of `install`. That of a `RealmHandle` can fail with `UnknownRealm` besides. `RealmRetiring` also of a `Host`: the one that a plugin of a tenant has speaks for that realm. */
export type InstallError = NotActive | Refusal | DefinitionError | ConfigInvalid | ConfigFingerprintUnavailable | RealmRetiring | HostClosed
/** Of a plugin that mounts a child, itself or as a group. */
export type ChildInstallError = DefinitionError | UnknownRealm | RealmRetiring | ConfigInvalid | Conflict | HostClosed | ChildNotAllowed
/** Of any operation. Which of them one can fail with follows from its row in the tables of behaviour 08. */
export type OperationError = StopError | ReplaceRolledBack | ConfigInvalid | ConfigFingerprintUnavailable | UnknownRealm | RealmRetiring | DefinitionError

/** The host did not take a change back: another call has changed the plugin since, or removed it. */
export class ChangedSinceApply extends Schema.TaggedError<ChangedSinceApply>()("ChangedSinceApply", Plugin) {
  override get message() { return `another call has changed ${named(this)} meanwhile` }
}
/** The plugin that the list names was not installed by this list, so it is not for that to change. `list`: its name; `scope`: that of the list which did. */
export class NotOwned extends Schema.TaggedError<NotOwned>()("NotOwned", {
  ...Plugin, list: Schema.String,
  owner: Schema.Union([Schema.Struct({ by: Schema.Literal("install") }), Schema.Struct({ by: Schema.Literal("list"), scope: Schema.String }), Schema.Struct({ by: Schema.Literal("plugin"), id: Schema.String })])
}) {
  override get message() { return `${named(this)} is not for the list ${this.list} to change: ${installedBy(this.owner)}` }
}
const installedBy = (owner: NotOwned["owner"]) => {
  switch (owner.by) {
    case "install": return "a call of `install` brought it, so remove it first, or leave it out of the list"
    case "list": return `the list ${owner.scope} brought it, so change that one, or leave it out of this`
    case "plugin": return `plugin ${owner.id} mounts it`
  }
}
/**
 * The list no longer names the plugin, and yet it was left as it is. `because` "refused": `plugin`, which was to provide a service in its place, cannot come, so that
 * the removal would only have taken the service away. "still there": `plugin` was left for that reason, and needs this one.
 */
export class RemovalHeldBack extends Schema.TaggedError<RemovalHeldBack>()("RemovalHeldBack", { ...Plugin, because: Schema.Struct({ is: Schema.Literals(["refused", "still there"]), plugin: PluginId }) }) {
  override get message() {
    const other = named(this.because.plugin)
    return `${named(this)} was not removed: ${this.because.is === "refused" ? `${other}, which was to take its place, is refused` : `${other} was not either, and needs it`}`
  }
}
/** Why one plugin of a list is not as the list wants it, or not as it was before. */
const EntryReason = Schema.Union([
  Unattributed, ReasonRequired, AuditUnavailable, OperationRejected, HostClosed, UnknownRealm, RealmRetiring, UnknownPlugin, Conflict, Superseded, CleanupError, DrainTimeout, WouldDeadlock, PolicyMismatch, ConfigInvalid, ConfigFingerprintUnavailable,
  InvalidDefinition, IncompatibleEngine, DuplicatePlugin, DuplicateProvider, DependencyCycle, IncompatibleContract, IncompatibleEvent, ActivationFailed, NotActive, NotOwned, RemovalHeldBack, ChangedSinceApply
])
const Applied = Schema.Struct({ ...Plugin, action: ListOperation })
const OfApply = {
  /** What was in the way: all that is wrong with the list, or the first change that was not made, or every plugin that did not start. */
  failed: Schema.Array(Schema.Struct({ ...Plugin, reason: EntryReason })),
  /** The changes that were taken back, in that order. */
  undone: Schema.Array(Applied)
}
const changeName = (x: typeof Applied.Type) => `${x.action} of ${named(x)}`
const whatFailed = (failed: ReadonlyArray<PluginId & { readonly reason: { readonly message: string } }>, undone: ReadonlyArray<typeof Applied.Type>) =>
  `${failed.map((x) => `${named(x)}: ${x.reason.message}`).join("; ")}${undone.length === 0 ? "" : `; undone: ${undone.map(changeName).join(", ")}`}`
const Plugins = Schema.Array(PluginId)
/** What a list has changed, by what was done: the lists of a `ReconcileReport`. */
const CHANGED = { installed: Plugins, replaced: Plugins, reconfigured: Plugins, enabled: Plugins, disabled: Plugins, removed: Plugins, retried: Plugins }
/**
 * A list was not applied as a whole. `report` is what the call would have given: it has all that was changed, which stays, and in `rejected` what could not be.
 * `inactive`: the listed plugins that do not run, and why, as in `NotActive`; one that was rejected may run all the same, as it was before.
 */
export class ListNotApplied extends Schema.TaggedError<ListNotApplied>()("ListNotApplied", {
  list: Schema.String, realm: Schema.String,
  report: Schema.Struct({ ...CHANGED, unchanged: Plugins, rejected: Schema.Array(Schema.Struct({ ...Plugin, reason: EntryReason })), expectedActive: Plugins }),
  inactive: Schema.Array(Schema.Union([InactivePlugin, Uninstalled])),
  waited: Waited
}) {
  override get message() {
    const wrong = [...this.report.rejected.map((x) => `${named(x)}: ${x.reason.message}`), ...this.inactive.map((x) => `${named(x)} ${whyAbsent(x)}`)]
    const changed = Struct.keys(CHANGED).filter((name) => this.report[name].length > 0).map((name) => `${name} ${this.report[name].map(named).join(", ")}`)
    return `the list ${this.list}${this.realm === DEFAULT ? "" : ` of realm ${this.realm}`} was not applied as a whole: ${wrong.join("; ")}${WAITED[this.waited]}${changed.length === 0 ? "" : `; what was changed stays: ${changed.join("; ")}`}`
  }
}
/** The realm stays, closed to anything new, as these plugins are still in it: call `retire` again. Open as before if the caller itself is in the way (`WouldDeadlock`). Each with why it could not be removed, or without a reason if a plugin of another realm mounts it. Of "default", which every host keeps, it names none. */
export class RealmInUse extends Schema.TaggedError<RealmInUse>()("RealmInUse", { id: Schema.String, plugins: Schema.Array(Schema.Struct({ id: Schema.String, reason: Schema.optionalKey(EntryReason) })) }) {
  override get message() { return this.id === DEFAULT ? `realm ${this.id} cannot be retired: every host has it` : `realm ${this.id} is still in use: ${this.plugins.map(({ id, reason }) => `plugin ${id}${reason ? `: ${reason.message}` : ""}`).join("; ")}` }
}
/** Why there is no realm with its plugins running. "rejected": one did not get in, or the refusal list keeps it off. "not-ready": its plugins do not run yet, as the time is up, or one waits for a service that nobody is about to bring. */
const Unavailable = Schema.Union([
  Schema.Struct({ reason: Schema.Literals(["invalid-key", "closed"]) }),
  Schema.Struct({ reason: Schema.Literal("options-changed"), error: RealmMismatch }),
  Schema.Struct({ reason: Schema.Literal("rejected"), error: Schema.Union([InvalidRealm, RealmRetiring, UnknownRealm, ListNotApplied, NotActive, WouldDeadlock, Unattributed, ReasonRequired, AuditUnavailable, OperationRejected]) }),
  Schema.Struct({ reason: Schema.Literals(["failed", "not-ready"]), error: Schema.Union([NotActive, WouldDeadlock]) })
])
const whyUnavailable = (why: typeof Unavailable.Type): string => {
  switch (why.reason) {
    case "invalid-key": return "the key is empty, has surrounding whitespace or a \"/\", or begins with \"bridger:\""
    case "closed": return "the family is closed"
    case "options-changed": case "rejected": case "failed": case "not-ready": return why.error.message
  }
}
/** The plugins of that key are not there to be used. `family` is "ephemeral" for a realm of `Realm.ephemeral`, and `key` its segment. */
export class FamilyMemberUnavailable extends Schema.TaggedError<FamilyMemberUnavailable>()("FamilyMemberUnavailable", { family: Schema.String, key: Schema.String, why: Unavailable }) {
  override get message() { return `${this.family}/${this.key} is not available (${this.why.reason}): ${whyUnavailable(this.why)}` }
}
/** The member was not taken out as a whole. `RealmInUse`: its own plugins are gone, and the realm stays for those that somebody else has installed there. */
export class FamilyEvictionError extends Schema.TaggedError<FamilyEvictionError>()("FamilyEvictionError", {
  family: Schema.String, key: Schema.String, error: Schema.Union([ListNotApplied, RealmInUse, RealmRetiring, WouldDeadlock, HostClosed, Unattributed, ReasonRequired, AuditUnavailable, OperationRejected])
}) {
  override get message() { return `${this.family}/${this.key} is not taken out: ${this.error.message}` }
}
/** A `reconcile` with `onFailure: "undo"` did not get all that the list wants, and every plugin is again what it was before. Those that had stopped have started afresh by now, or cannot. */
export class ApplyRolledBack extends Schema.TaggedError<ApplyRolledBack>()("ApplyRolledBack", OfApply) {
  override get message() { return `the list was not applied: ${whatFailed(this.failed, this.undone)}` }
}
/** As `ApplyRolledBack`, but what `notUndone` names is still changed, and nobody will take it back by itself. */
export class PartialApply extends Schema.TaggedError<PartialApply>()("PartialApply", { ...OfApply, notUndone: Schema.Array(Schema.Struct({ ...Applied.fields, reason: EntryReason })) }) {
  override get message() { return `the list was applied in part: ${whatFailed(this.failed, this.undone)}; not undone: ${this.notUndone.map((x) => `${changeName(x)} (${x.reason.message})`).join("; ")}` }
}

/** The code does not run for a plugin. */
export class NoPluginPrincipal extends Schema.TaggedError<NoPluginPrincipal>()("NoPluginPrincipal", {}) {
  override get message() { return "this code runs for no plugin" }
}
/** A defect: the code claims to run for the plugin `id`, and no host has said so. */
export class PrincipalForged extends Schema.TaggedError<PrincipalForged>()("PrincipalForged", { id: Schema.String }) {
  override get message() { return `code claims to run for plugin ${this.id}, which no host has said` }
}
/** A defect: the code still acts for a run of the plugin `id` that is over. */
export class PrincipalRetired extends Schema.TaggedError<PrincipalRetired>()("PrincipalRetired", { id: Schema.String }) {
  override get message() { return `code acts for a run of plugin ${this.id} that is over` }
}
/** A defect: the caller may not do this. `subject` is the event, or "<registry>/<id>" for what it wanted to add; `principal` the plugin that it runs for. */
export class AccessDenied extends Schema.TaggedError<AccessDenied>()("AccessDenied", { kind: Schema.Literals(["listen", "emit", "contribute"]), subject: Schema.String, principal: Schema.optionalKey(Schema.String), reason: Schema.String }) {
  override get message() { return `${this.principal === undefined ? "the application" : `plugin ${this.principal}`} may not ${doing(this.kind)} ${this.subject}: ${this.reason}` }
}
const Refusal = { serviceId: Schema.String, /** "plugin:<id>@<realm>" or "application@<realm>". */ consumer: Schema.String }
/** Whoever asked does not get the service. What was to run with it did not. From a policy, only `reason` counts: the host fills in the rest. */
export class ResolutionRefused extends Schema.TaggedError<ResolutionRefused>()("ResolutionRefused", { ...Refusal, reason: Schema.String }) {
  override get message() { return `resolution refused: ${this.serviceId} for ${this.consumer}: ${this.reason}` }
}
/** A defect: the consumer called a member that was not granted to it. */
export class CapabilityDenied extends Schema.TaggedError<CapabilityDenied>()("CapabilityDenied", { ...Refusal, member: Schema.String }) {
  override get message() { return `${this.serviceId}.${this.member} is not granted to ${this.consumer}` }
}
/** What a companion fails with that asked `AccessPolicy.ask` and was denied. */
export class AccessRefused extends Schema.TaggedError<AccessRefused>()("AccessRefused", { kind: Schema.Literals(["listen", "emit"]), subject: Schema.String, reason: Schema.String }) {
  override get message() { return `may not ${doing(this.kind)} ${this.subject}: ${this.reason}` }
}

/**
 * Why there is no proposal of `id`: it is not in the registry; it lacks the method; it failed; it threw or was no Effect; it took too
 * long; it was withdrawn while it was asked; its answer does not fit the schema. `tag` is the `_tag` of what it failed with. `plugin`: whose
 * proposal is absent, when it has to be of that one: another plugin may have an entry of that id.
 */
export const ProposalFailure = Schema.Struct({
  id: Schema.String, plugin: Schema.optionalKey(PluginId), reason: Schema.Literals(["absent", "unsupported", "failed", "defect", "timeout", "withdrawn", "invalid"]), tag: Schema.optionalKey(Schema.String)
})
export type ProposalFailure = typeof ProposalFailure.Type
/** Not everybody has answered, so there is no proposal at all. */
export class ProposalsFailed extends Schema.TaggedError<ProposalsFailed>()("ProposalsFailed", { registry: Schema.String, method: Schema.String, failures: Schema.Array(ProposalFailure) }) {
  override get message() { return `registry ${this.registry}, ${this.method}: no proposal of ${this.failures.map(({ id, plugin, reason, tag }) => `${id}${plugin ? ` of ${named(plugin)}` : ""} (${[reason, tag].filter((x) => x !== undefined).join(" ")})`).join(", ")}` }
}

/** A defect: two annotation keys with one id met, or the id begins with "bridger:" and the key is not the host's. */
export class DuplicateAnnotationKey extends Schema.TaggedError<DuplicateAnnotationKey>()("DuplicateAnnotationKey", { id: Schema.String }) {
  override get message() { return `annotation ${this.id}: another key has this id, or it is reserved for the host` }
}
/** A defect: a value of this annotation key can only be combined, never replaced or removed. */
export class MonotonicAnnotation extends Schema.TaggedError<MonotonicAnnotation>()("MonotonicAnnotation", { id: Schema.String }) {
  override get message() { return `annotation ${this.id} can only be combined, never replaced or removed` }
}

const isTaggedAs = (tags: ReadonlySet<string>, error: unknown): boolean => Predicate.hasProperty(error, "_tag") && typeof error._tag === "string" && tags.has(error._tag)
const REFUSALS: Record<Refusal["_tag"], true> = { Unattributed: true, ReasonRequired: true, AuditUnavailable: true, OperationRejected: true }
const DEFINITIONS: Record<DefinitionError["_tag"], true> = { InvalidDefinition: true, IncompatibleEngine: true, DuplicatePlugin: true, DuplicateProvider: true, DependencyCycle: true, IncompatibleContract: true, IncompatibleEvent: true }
const refusals = new Set(Object.keys(REFUSALS)), definitions = new Set(Object.keys(DEFINITIONS))
/** Whether the call was not allowed, or nobody could be asked or told of it: `Effect.catchIf(isRefusal, …)`. */
export const isRefusal = (error: unknown): error is Refusal => isTaggedAs(refusals, error)
/** Whether a definition was not taken: `Effect.catchIf(isDefinitionError, …)`. */
export const isDefinitionError = (error: unknown): error is DefinitionError => isTaggedAs(definitions, error)
