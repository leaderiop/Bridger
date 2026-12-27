// Tagged errors (ADR-BR-008): identifiers and messages only, never a configuration value, a key or a raw cause.
import { Schema } from "effect"
import { FailureFields, HostSnapshot, PluginId } from "./Snapshot.js"

const Plugin = PluginId.fields

/** The definition breaks a rule of BEH-BR-003; `reason` names the rule. Nothing was registered. */
export class InvalidDefinition extends Schema.TaggedError<InvalidDefinition>()("InvalidDefinition", { id: Schema.String, reason: Schema.String }) {}
/** The id is taken, whatever the state of the plugin that has it. */
export class DuplicatePlugin extends Schema.TaggedError<DuplicatePlugin>()("DuplicatePlugin", Plugin) {}
/** Another plugin, active or not, or the application ("base") provides the service. */
export class DuplicateProvider extends Schema.TaggedError<DuplicateProvider>()("DuplicateProvider", {
  serviceId: Schema.String, provider: Schema.Union([PluginId, Schema.Literal("base")])
}) {}
/** The plugins along the cycle, beginning with the one being installed. */
export class DependencyCycle extends Schema.TaggedError<DependencyCycle>()("DependencyCycle", { path: Schema.Array(PluginId) }) {}
/** No plugin of that name is installed. */
export class UnknownPlugin extends Schema.TaggedError<UnknownPlugin>()("UnknownPlugin", Plugin) {}
export type InstallError = InvalidDefinition | DuplicatePlugin | DuplicateProvider | DependencyCycle

export class HostClosed extends Schema.TaggedError<HostClosed>()("HostClosed", {}) {}
export class ActivationFailed extends Schema.TaggedError<ActivationFailed>()("ActivationFailed", { ...Plugin, ...FailureFields }) {}
export class PluginRemoved extends Schema.TaggedError<PluginRemoved>()("PluginRemoved", Plugin) {}
/** `timeout` in milliseconds. */
export class WaitTimeout extends Schema.TaggedError<WaitTimeout>()("WaitTimeout", { ...Plugin, timeout: Schema.Number }) {}
export class IdleTimeout extends Schema.TaggedError<IdleTimeout>()("IdleTimeout", { snapshot: HostSnapshot }) {}
/** The caller runs inside the build or a finalizer of the named plugin, which the wait would wait for. */
export class WouldDeadlock extends Schema.TaggedError<WouldDeadlock>()("WouldDeadlock", Plugin) {}
