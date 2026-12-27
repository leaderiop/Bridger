// Tagged errors of the host core (references/core ADR-BR-008). Identifiers and messages only.
import { Schema } from "effect"

export class DuplicatePlugin extends Schema.TaggedError<DuplicatePlugin>()("DuplicatePlugin", { id: Schema.String }) {}
export class DuplicateProvider extends Schema.TaggedError<DuplicateProvider>()("DuplicateProvider", { serviceId: Schema.String, providerId: Schema.String }) {}
// BEH-BR-020: `path` lists `{ id, realm }` records, beginning with the plugin being installed.
export class DependencyCycle extends Schema.TaggedError<DependencyCycle>()("DependencyCycle", { path: Schema.Array(Schema.Struct({ id: Schema.String, realm: Schema.String })) }) {}
export class InvalidDefinition extends Schema.TaggedError<InvalidDefinition>()("InvalidDefinition", { id: Schema.String, reason: Schema.String }) {}
export class UnknownRealm extends Schema.TaggedError<UnknownRealm>()("UnknownRealm", { id: Schema.String }) {}
export class DuplicateRealm extends Schema.TaggedError<DuplicateRealm>()("DuplicateRealm", { id: Schema.String }) {}
export type InstallError = DuplicatePlugin | DuplicateProvider | DependencyCycle | InvalidDefinition | UnknownRealm | IncompatibleContract | IncompatibleEngine

export class ReplaceError extends Schema.TaggedError<ReplaceError>()("ReplaceError", { id: Schema.String, cause: Schema.String }) {}
/** `replace` with `onFailure: { rollback }`: the new activation failed; `rollback` says whether the previous definition is running again (report 01 R4). */
export class ReplaceRolledBack extends Schema.TaggedError<ReplaceRolledBack>()("ReplaceRolledBack", { id: Schema.String, phase: Schema.String, message: Schema.String, rollback: Schema.Literals(["restored", "failed"]), rollbackMessage: Schema.optional(Schema.String) }) {}
export class UnknownPlugin extends Schema.TaggedError<UnknownPlugin>()("UnknownPlugin", { id: Schema.String }) {}
export class Conflict extends Schema.TaggedError<Conflict>()("Conflict", { id: Schema.String, pending: Schema.String }) {}
export class HostClosed extends Schema.TaggedError<HostClosed>()("HostClosed", {}) {}
/** One failed finalizer of a closed scope (BEH-BR-046): the message, and the label of the resource when it was acquired through `Runtime.acquire` (BEH-BR-119). */
export const CleanupCause = Schema.Struct({ message: Schema.String, label: Schema.optional(Schema.String) })
export type CleanupCause = typeof CleanupCause.Type
/** `message` is the first of `causes` (kept for older readers); `causes` lists every failure of the close, last-acquired first. */
export class CleanupError extends Schema.TaggedError<CleanupError>()("CleanupError", { id: Schema.String, realm: Schema.String, message: Schema.String, causes: Schema.optional(Schema.Array(CleanupCause)) }) {}
/** `id`: the plugin whose leases did not drain; `target`: the plugin the call named, when different (BEH-BR-085). */
export class DrainTimeout extends Schema.TaggedError<DrainTimeout>()("DrainTimeout", { id: Schema.String, leases: Schema.Number, target: Schema.optional(Schema.String) }) {}
export class WouldDeadlock extends Schema.TaggedError<WouldDeadlock>()("WouldDeadlock", { id: Schema.String }) {}
/** `awaitSettled` did not settle within its timeout (report 01 R6); `ids` names the plugins still unsettled. */
export class SettleTimeout extends Schema.TaggedError<SettleTimeout>()("SettleTimeout", { ids: Schema.Array(Schema.String) }) {}
export class ServiceUnavailable extends Schema.TaggedError<ServiceUnavailable>()("ServiceUnavailable", { serviceId: Schema.String }) {}
export class LeaseRevoked extends Schema.TaggedError<LeaseRevoked>()("LeaseRevoked", { serviceId: Schema.String }) {}
export class LeaseTimeout extends Schema.TaggedError<LeaseTimeout>()("LeaseTimeout", { serviceId: Schema.String }) {}
export class ActivationFailed extends Schema.TaggedError<ActivationFailed>()("ActivationFailed", { id: Schema.String, phase: Schema.String, message: Schema.String }) {}
export class PluginRemoved extends Schema.TaggedError<PluginRemoved>()("PluginRemoved", { id: Schema.String }) {}
export class Superseded extends Schema.TaggedError<Superseded>()("Superseded", { id: Schema.String }) {}
/** Decode failure of a plugin's configuration; the message never quotes a value (BEH-BR-103). */
export class ConfigInvalid extends Schema.TaggedError<ConfigInvalid>()("ConfigInvalid", { id: Schema.String, message: Schema.String }) {}
export class DuplicateContribution extends Schema.TaggedError<DuplicateContribution>()("DuplicateContribution", { id: Schema.String }) {}
export class ContributionUnavailable extends Schema.TaggedError<ContributionUnavailable>()("ContributionUnavailable", { id: Schema.String }) {}
export class AdmissionClosed extends Schema.TaggedError<AdmissionClosed>()("AdmissionClosed", { name: Schema.String }) {}

// ---- round 2 (behaviours 26–34; prototype P7)
export class IncompatibleContract extends Schema.TaggedError<IncompatibleContract>()("IncompatibleContract", {
  serviceId: Schema.String, dependentId: Schema.String, providerId: Schema.String, required: Schema.String,
  provided: Schema.optional(Schema.String), missingMethods: Schema.Array(Schema.String), mismatchedMethods: Schema.Array(Schema.String)
}) {}
export class IncompatibleEngine extends Schema.TaggedError<IncompatibleEngine>()("IncompatibleEngine", { id: Schema.String, engine: Schema.String, range: Schema.String, actual: Schema.String }) {}
export class LoadFailed extends Schema.TaggedError<LoadFailed>()("LoadFailed", { id: Schema.String, message: Schema.String }) {}
export class ManifestMismatch extends Schema.TaggedError<ManifestMismatch>()("ManifestMismatch", { id: Schema.String, field: Schema.String }) {}
export class PlanStale extends Schema.TaggedError<PlanStale>()("PlanStale", { message: Schema.String }) {}
const ActionRef = Schema.Struct({ id: Schema.String, realm: Schema.String, action: Schema.String })
const Failed = Schema.Struct({ id: Schema.String, realm: Schema.String, action: Schema.String, reason: Schema.Struct({ _tag: Schema.String, message: Schema.String }) })
export class ApplyRolledBack extends Schema.TaggedError<ApplyRolledBack>()("ApplyRolledBack", { failed: Schema.Array(Failed), undone: Schema.Array(ActionRef) }) {}
export class PartialApply extends Schema.TaggedError<PartialApply>()("PartialApply", {
  failed: Schema.Array(Failed), undone: Schema.Array(ActionRef),
  notUndone: Schema.Array(Schema.Struct({ id: Schema.String, realm: Schema.String, action: Schema.String, reason: Schema.Struct({ _tag: Schema.String, message: Schema.String }) }))
}) {}

/** `Proposals.collect` (BEH-BR-236): at least one participant gave no usable proposal; the caller has nothing to write. Names, reasons and tags only, never a message or a value. */
export const ProposalFailure = Schema.Struct({ id: Schema.String, reason: Schema.Literals(["absent", "unsupported", "failed", "defect", "timeout", "withdrawn", "invalid"]), tag: Schema.optional(Schema.String) })
export type ProposalFailure = typeof ProposalFailure.Type
export class ProposalsFailed extends Schema.TaggedError<ProposalsFailed>()("ProposalsFailed", { registry: Schema.String, method: Schema.String, failures: Schema.Array(ProposalFailure) }) {}

/** The outbound broker (remote BEH-RM-075): nothing was sent. */
export class OutboundRefused extends Schema.TaggedError<OutboundRefused>()("OutboundRefused", { reason: Schema.Literals(["origin", "path", "method", "header", "size"]) }) {}
/** The outbound broker: the request may have been received; the caller asks the far end before sending it again. */
export class OutboundUnknown extends Schema.TaggedError<OutboundUnknown>()("OutboundUnknown", {}) {}

/** Updates at the next start (loader BEH-LD-074): the release was not kept, and the running one is untouched. */
export class UpdateRefused extends Schema.TaggedError<UpdateRefused>()("UpdateRefused", { reason: Schema.Literals(["malformed", "signature", "revoked", "not-newer", "failed-before", "trial"]), detail: Schema.String }) {}
/** Updates at the next start (loader BEH-LD-075): the launcher has nothing it may start. */
export class StartRefused extends Schema.TaggedError<StartRefused>()("StartRefused", { reason: Schema.Literals(["already-running", "no-release", "damaged", "data-missing", "disk"]) }) {}

export class RealmInUse extends Schema.TaggedError<RealmInUse>()("RealmInUse", { id: Schema.String, plugins: Schema.Array(Schema.String) }) {}
