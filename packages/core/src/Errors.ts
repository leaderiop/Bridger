// Tagged errors (ADR-BR-008): identifiers and messages only, never a configuration value, a key or a raw cause.
import { Schema } from "effect"

/** The definition breaks a rule of BEH-BR-003; `reason` names the rule. Nothing was registered. */
export class InvalidDefinition extends Schema.TaggedError<InvalidDefinition>()("InvalidDefinition", { id: Schema.String, reason: Schema.String }) {}
