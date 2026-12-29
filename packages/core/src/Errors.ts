// Tagged errors (ADR-BR-008): identifiers and messages only, never a configuration value, a key or a raw cause.
import { Schema } from "effect"
import { Causes, Failure, HostSnapshot, Mutation, Operation, PluginId } from "./Snapshot.js"

const Plugin = PluginId.fields
const Service = { serviceId: Schema.String }

/** Nobody is named for the change, where the host requires it, or the actor has a blank or a reserved id. Nothing changed. */
export class Unattributed extends Schema.TaggedError<Unattributed>()("Unattributed", { operation: Mutation }) {}
/** The host requires a `reason` for this operation. Nothing changed. */
export class ReasonRequired extends Schema.TaggedError<ReasonRequired>()("ReasonRequired", { operation: Mutation }) {}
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
export class OperationRejected extends Schema.TaggedError<OperationRejected>()("OperationRejected", { operation: Mutation, target: Schema.optionalKey(PluginId), refusal: Refused }) {}
/** Of every call that changes something, except that neither a missing record nor a gate keeps a host from closing. */
export type Refusal = Unattributed | ReasonRequired | AuditUnavailable | OperationRejected

/** The configuration fingerprinter gave no usable answer; `message` says why, without its own words. Nothing changed. */
export class ConfigFingerprintUnavailable extends Schema.TaggedError<ConfigFingerprintUnavailable>()("ConfigFingerprintUnavailable", { operation: Mutation, message: Schema.String }) {}

/** The definition breaks a rule of BEH-BR-003, or its manifest is none or says something else ("manifest: …"), or provides a service that its realm refuses ("non-isolated-provide-in-realm: <service>"), or means one of the "default" realm that `BridgerOptions.shared` does not list ("not-shared: <service>"); `reason` names the rule. Nothing was registered. */
export class InvalidDefinition extends Schema.TaggedError<InvalidDefinition>()("InvalidDefinition", { id: Schema.String, reason: Schema.String }) {}
/** The manifest asks for another version of the host's own package, `engine`: that is at `actual`. Nothing was registered. */
export class IncompatibleEngine extends Schema.TaggedError<IncompatibleEngine>()("IncompatibleEngine", { id: Schema.String, engine: Schema.String, range: Schema.String, actual: Schema.String }) {}
/** The id is taken, whatever the state of the plugin that has it. */
export class DuplicatePlugin extends Schema.TaggedError<DuplicatePlugin>()("DuplicatePlugin", Plugin) {}
/** Another plugin, active or not, or the application ("base") provides the service. */
export class DuplicateProvider extends Schema.TaggedError<DuplicateProvider>()("DuplicateProvider", {
  serviceId: Schema.String, provider: Schema.Union([PluginId, Schema.Literal("base")])
}) {}
/** The plugins along the cycle, beginning with the one being installed. */
export class DependencyCycle extends Schema.TaggedError<DependencyCycle>()("DependencyCycle", { path: Schema.Array(PluginId) }) {}
/**
 * The version that `provider` declares is not in the range that `dependent` requires, or lacks a method that its copy of the
 * contract has, or has one with another schema. Without `provided` it declares no version. Nothing was changed or added.
 */
export class IncompatibleContract extends Schema.TaggedError<IncompatibleContract>()("IncompatibleContract", {
  serviceId: Schema.String,
  dependent: Schema.Union([PluginId, Schema.Struct({ registry: Schema.String })]),
  provider: Schema.Union([PluginId, Schema.Literals(["base", "application"])]),
  required: Schema.String, provided: Schema.optionalKey(Schema.String),
  missingMethods: Schema.Array(Schema.String), mismatchedMethods: Schema.Array(Schema.String)
}) {}
/** The plugin `parentId` may not mount the plugin that would have been `childId`; `reason` says who says so. Nothing was registered. */
export class ChildNotAllowed extends Schema.TaggedError<ChildNotAllowed>()("ChildNotAllowed", { parentId: PluginId, childId: PluginId, reason: Schema.String }) {}
/** The list wants something else for a plugin than it was installed with, in what nothing can change while it is installed. Nothing was done to it: remove it first. */
export class PolicyMismatch extends Schema.TaggedError<PolicyMismatch>()("PolicyMismatch", { ...Plugin, fields: Schema.Array(Schema.Literals(["mandatoryInterceptions", "allowChildren"])) }) {}
/** No plugin of that name is installed. */
export class UnknownPlugin extends Schema.TaggedError<UnknownPlugin>()("UnknownPlugin", Plugin) {}
/** No realm of that name is defined. */
export class UnknownRealm extends Schema.TaggedError<UnknownRealm>()("UnknownRealm", { id: Schema.String }) {}
/** The name is taken; "default" always is. The realm that has it stays as it is. */
export class DuplicateRealm extends Schema.TaggedError<DuplicateRealm>()("DuplicateRealm", { id: Schema.String }) {}
/** The realm would isolate a service of the host itself, which `reason` names. Nothing was defined. */
export class InvalidRealm extends Schema.TaggedError<InvalidRealm>()("InvalidRealm", { id: Schema.String, reason: Schema.String }) {}
export type InstallError = UnknownRealm | InvalidDefinition | IncompatibleEngine | DuplicatePlugin | DuplicateProvider | DependencyCycle | IncompatibleContract
/** The new definition was refused, for the reason `install` would give. The plugin runs on, unchanged. */
export class ReplaceError extends Schema.TaggedError<ReplaceError>()("ReplaceError", {
  ...Plugin, cause: Schema.Union([InvalidDefinition, IncompatibleEngine, DuplicatePlugin, DuplicateProvider, DependencyCycle, IncompatibleContract])
}) {}
/** The new definition failed, and the one to fall back to was put in its place. "failed": that did not work either, and `message` says why. */
export class ReplaceRolledBack extends Schema.TaggedError<ReplaceRolledBack>()("ReplaceRolledBack", {
  ...Plugin, failure: Failure,
  rollback: Schema.Union([Schema.Struct({ state: Schema.Literal("restored") }), Schema.Struct({ state: Schema.Literal("failed"), message: Schema.String })])
}) {
  override get message() { return this.failure.message }
}
/** The configuration does not fit the plugin's schema, or could not be read. `message` names paths and what they expect, never a value. */
export class ConfigInvalid extends Schema.TaggedError<ConfigInvalid>()("ConfigInvalid", { ...Plugin, message: Schema.String }) {}
/**
 * Not possible now, and nothing changed. `pending` is what stands in the way: the operation in flight, "disabled",
 * "cleanup-failure" (only `retryCleanup` and `remove` are left) or "dependency-loss" (a stop that belongs to a provider's
 * removal, which left it unfinished). For `abort` also "not-parked" (there is no unfinished stop) and "provider-stopping"
 * (it would run without its provider), and "child-removed" (the stop has already removed a child, which only a new start
 * brings back); for `retryCleanup` also "not-cleanup-failed". Of `Plugin.Runtime.install`, about the parent: why it stops, or
 * "activation-over" (that run of it has failed or ended).
 */
export class Conflict extends Schema.TaggedError<Conflict>()("Conflict", {
  ...Plugin, pending: Schema.Literals([...Operation.literals, "disabled", "cleanup-failure", "dependency-loss", "runtime-failure", "not-parked", "provider-stopping", "child-removed", "not-cleanup-failed", "activation-over"])
}) {}
/** A later, stronger operation took this one over: what this call asked for will not happen. */
export class Superseded extends Schema.TaggedError<Superseded>()("Superseded", Plugin) {}

/** Closing the plugin failed: it stays installed as `failed`, and something may have leaked. `message` is the first cause. */
export class CleanupError extends Schema.TaggedError<CleanupError>()("CleanupError", { ...Plugin, message: Schema.String, causes: Causes }) {}
/**
 * The plugin named by `id` still had `leases` when the limit passed, or was still building (0 leases). Nothing closed under
 * them: what had not stopped stays "stopping", out of reach of new callers, until the call is repeated. `target` is the
 * plugin the call named, when it is another one. Without a `realm`, `id` names a `Generation`, whose value is still held.
 */
export class DrainTimeout extends Schema.TaggedError<DrainTimeout>()("DrainTimeout", { id: Schema.String, realm: Schema.optionalKey(Schema.String), leases: Schema.Natural, target: Schema.optionalKey(PluginId) }) {}
/** No active plugin provides the service now. */
export class ServiceUnavailable extends Schema.TaggedError<ServiceUnavailable>()("ServiceUnavailable", Service) {}
/** What a lease was on: a service by `serviceId`, or a contribution to a registry or a `Generation` by `id`. Never both. */
const Leased = { serviceId: Schema.optionalKey(Schema.String), id: Schema.optionalKey(Schema.String) }
/** The callback was interrupted because what it used had to go: the provider of the service, the contribution, or that value of the generation. What the callback did outside the program is not undone. */
export class LeaseRevoked extends Schema.TaggedError<LeaseRevoked>()("LeaseRevoked", Leased) {}
/** The callback was interrupted after `timeout` milliseconds. It names nothing when the call had asked for no service, or for all contributions. */
export class LeaseTimeout extends Schema.TaggedError<LeaseTimeout>()("LeaseTimeout", { ...Leased, timeout: Schema.Finite }) {}

/** The registry has a contribution with this id, or had one that is still being removed. Nothing was added. */
export class DuplicateContribution extends Schema.TaggedError<DuplicateContribution>()("DuplicateContribution", { id: Schema.String }) {}
/** The generation named `name` takes no callers now: its owner has closed the admission, or it has ended. */
export class AdmissionClosed extends Schema.TaggedError<AdmissionClosed>()("AdmissionClosed", { name: Schema.String }) {}
/** The registry has no contribution with this id now. */
export class ContributionUnavailable extends Schema.TaggedError<ContributionUnavailable>()("ContributionUnavailable", { id: Schema.String }) {}

export class HostClosed extends Schema.TaggedError<HostClosed>()("HostClosed", {}) {}
export class ActivationFailed extends Schema.TaggedError<ActivationFailed>()("ActivationFailed", { ...Plugin, failure: Failure }) {
  override get message() { return this.failure.message }
}
export class PluginRemoved extends Schema.TaggedError<PluginRemoved>()("PluginRemoved", Plugin) {}
/** `timeout` in milliseconds. */
export class WaitTimeout extends Schema.TaggedError<WaitTimeout>()("WaitTimeout", { ...Plugin, timeout: Schema.Finite }) {}
export class IdleTimeout extends Schema.TaggedError<IdleTimeout>()("IdleTimeout", { snapshot: HostSnapshot }) {}
/** The caller holds a lease on, or runs a build or finalizer of, a plugin that the call would wait for. Names the plugin the call was refused for. */
export class WouldDeadlock extends Schema.TaggedError<WouldDeadlock>()("WouldDeadlock", Plugin) {}
export type RemoveError = Refusal | UnknownPlugin | CleanupError | DrainTimeout | WouldDeadlock | HostClosed
/** Of `restart` and `disable`. */
export type StopError = RemoveError | Conflict | Superseded
/** Of any operation. Which of them one can fail with follows from its row in the tables of behaviour 08. */
export type OperationError = StopError | ReplaceError | ReplaceRolledBack | ConfigInvalid | ConfigFingerprintUnavailable | InstallError

/** The code does not run for a plugin. */
export class NoPluginPrincipal extends Schema.TaggedError<NoPluginPrincipal>()("NoPluginPrincipal", {}) {}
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
  override get message() { return `${this.subject}: ${this.reason}` }
}
/** What a companion fails with that asked `AccessPolicy.ask` and was denied. */
export class AccessRefused extends Schema.TaggedError<AccessRefused>()("AccessRefused", { kind: Schema.Literals(["listen", "emit"]), subject: Schema.String, reason: Schema.String }) {
  override get message() { return `${this.subject}: ${this.reason}` }
}

/**
 * Why there is no proposal of `id`: it is not in the registry; it lacks the method; it failed; it threw or was no Effect; it took too
 * long; it was withdrawn while it was asked; its answer does not fit the schema. `tag` is the `_tag` of what it failed with.
 */
export const ProposalFailure = Schema.Struct({
  id: Schema.String, reason: Schema.Literals(["absent", "unsupported", "failed", "defect", "timeout", "withdrawn", "invalid"]), tag: Schema.optionalKey(Schema.String)
})
export type ProposalFailure = typeof ProposalFailure.Type
/** Not everybody has answered, so there is no proposal at all. */
export class ProposalsFailed extends Schema.TaggedError<ProposalsFailed>()("ProposalsFailed", { registry: Schema.String, method: Schema.String, failures: Schema.Array(ProposalFailure) }) {}

/** A defect: two annotation keys with one id met, or the id begins with "bridger:" and the key is not the host's. */
export class DuplicateAnnotationKey extends Schema.TaggedError<DuplicateAnnotationKey>()("DuplicateAnnotationKey", { id: Schema.String }) {}
/** A defect: a value of this annotation key can only be combined, never replaced or removed. */
export class MonotonicAnnotation extends Schema.TaggedError<MonotonicAnnotation>()("MonotonicAnnotation", { id: Schema.String }) {}
