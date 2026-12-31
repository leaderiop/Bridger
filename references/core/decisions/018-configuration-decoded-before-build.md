# ADR-BR-018: Configuration is decoded before build and never observable

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-ADR-018                                              |
> | Revision       | 0.10                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Proposed                                                     |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Architecture Decision Record                                 |
> | Change History | 0.10 (2026-12-31): `config` is the value everywhere, `configFrom` beside it (CCR-BR-171)<br>0.9 (2026-12-30): what `install` is given is checked at the call (CCR-BR-144)<br>0.8 (2026-12-29): why `install` takes a value and `replace` a `NextConfig` (CCR-BR-136)<br>0.7 (2026-12-29): A function source is told the realm, and a realm can have a source of its own (CCR-BR-117)<br>0.6 (2026-12-29): `NextConfig` names the next configuration for `reconfigure` and `replace`; what the source holds is checked before a run is lost; a build's value goes without the volatile fields (CCR-BR-110)<br>0.5 (2026-12-29): `replace` can bring the configuration of the new definition; `reconfigure` names its source (CCR-BR-076)<br>0.4 (2026-12-28): `config-updated` names its plugin by `plugin` (CCR-BR-047)<br>0.3 (2026-11-10): The `config-updated` event carries `pluginId`, as BEH-BR-102 (audit round 3, Low) (CCR-BR-035)<br>0.2 (2026-10-03): Values may leave core only to the consumer's `ConfigFingerprinter` port at step 4a of BEH-BR-188; fingerprints are carried with the paths (ADR-BR-039) (CCR-BR-014)<br>0.1 (2026-10-02): Initial draft (CCR-BR-001) |

---

## Context

Plugins need configuration, some of it secret (credentials, keys), some of it changing while they run (a log level, a rate). Three failures are common in plugin hosts:

- **Late decoding.** A plugin reads and parses its own configuration inside `build`; a bad value is discovered halfway through a build that has already acquired resources, and a `reconfigure` cannot be rejected before the running plugin is stopped.
- **Stale caching.** The host reads configuration once at install; later activations (a restart after a dependency returns) use a value the source no longer holds.
- **Leaking.** Configuration appears in snapshots, events, error messages, logs or audit records, and a secret ends up in a log aggregator or an audit archive ([RSK-BR-008](../gxp/03-risk-assessment.md#rsk-br-008)).

## Decision

- **Schema and source.** A plugin declares `config` as an Effect Schema. The host reads the raw value from `BridgerOptions.config`, a `ConfigSource`: by default the ambient `ConfigProvider`, read with the plugin's schema under the path of the plugin ID (so environment variables, files and `Config.redacted` work unchanged), or a function `({ id, realm }) => Effect<unknown>` for sources such as a database. A realm can have a source of its own, `RealmOptions.config`, which then takes the place of the host's: a provider cannot tell realms apart by itself. Secrets use `Redacted`.
- **Decode before build.** The value is decoded before `build` runs and provided as `Plugin.Config` (`{ value, current, changes }`); `value` goes without the fields listed in `volatile`, which only `current` and `changes` give, so that a build cannot read one once and miss its changes. A decode failure fails the activation with phase `activation` and cause `ConfigInvalid`; nothing is built or published.
- **Checked at the call.** Every operation that brings a value, `install` and a mount included, decodes it first and fails with `ConfigInvalid`; only lazy code that is not loaded has to wait for its build (CCR-BR-144). A plugin for which the source has nothing gets `{}` if its schema takes that.
- **Read at every activation.** The source is read at every activation (first start, restart after a dependency returns, `retry`, `replace`, `reconfigure`), so the source is the single default and never stale.
- **Override.** `reconfigure` and `replace` name the configuration from now on: `config`, an override for that ID that takes precedence over the source, or `configFrom: "source"`, which ends the override. `reconfigure` reads and decodes it first, whichever it is (`ConfigInvalid` leaves the running plugin untouched). `restart` keeps the override; `remove` drops it, and so does `replace`, as a new definition may have a new schema, unless it brings a `config` or says `configFrom: "current"` (CCR-BR-076). `replace` checks a value with the new definition's schema before anything stops, and what the source holds as well while the plugin has a run that the call would cost it; without one the source is read at the next start only. Both may be left out only for a definition known to have no schema. On a `disabled` plugin the override is stored for the next `enable`.
- **Volatile fields.** If the decoded difference is confined to fields listed in `volatile`, `reconfigure` updates the stored value, publishes to `Plugin.Config.changes`, emits `config-updated { plugin, paths }` and changes no state. Any other difference restarts the plugin and its dependents through the `replace` stop/start path.
- **Never observable.** Configuration values never appear in snapshots, events, logs, spans, `inspect` results, error fields, `OperationRequest`s or audit records. Where a change must be described, only the changed *paths* are carried (`config-updated`, `AuditRecord.configChange.paths`; [ADR-BR-033](../decisions/033-no-config-values-in-audit.md)), with, when the consumer wires a `ConfigFingerprinter`, the fingerprints that port returned (`configChange.fingerprints`), which are not values. That port is the one place a value leaves core: at step 4a of BEH-BR-188 core hands it the selected values of a new override, and no other value and nothing else ([22 — Attributable operations](../behaviors/22-attributable-operations.md), [ADR-BR-039](../decisions/039-config-fingerprint-port.md)). `ConfigInvalid.message` names the failing paths and the expected forms and omits the offending values, all of them and not only `Redacted` ones. (SPEC.md says only that `Redacted` values are omitted; a non-redacted value echoed in an error would still make configuration observable, so this ADR takes the stricter reading.)

## Alternatives considered

- **Each plugin reads `Config` itself inside `build`.** Rejected: no central decode before build, and `reconfigure` could not reject a bad value without first stopping the plugin.
- **Read once at install and cache.** Rejected: later activations would use a stale value.
- **`replace`, then `reconfigure`, for a definition that needs another configuration.** Rejected (CCR-BR-076; it was the rule until then): the new definition is first built with a configuration it refuses, with `rollback` the fallback comes back before the right one can be given, and a value that does not decode is found only after the old plugin has stopped.
- **`replace` without a word on the configuration means the source** (until CCR-BR-110). Rejected: a caller that forgot the override put the source's values in its place, and nobody saw it before the new version ran with them.
- **An undecodable `config` of `install` as an activation outcome** (until CCR-BR-144). Rejected: a list that no compiler had checked was reported as installed, and `reconfigure` with the same value was refused.
- **Live mutation for every field.** Rejected: a plugin's non-volatile state (connection pools, compiled rules) would silently disagree with its configuration.
- **Showing configuration in snapshots for admin screens.** Rejected: secrets would leak through the most widely consumed feed.

## Consequences

**Positive**:

- A plugin's `build` only ever sees a decoded, typed value.
- A bad `reconfigure` or `replace` never disturbs a running plugin, whether the value comes from the caller or from the source.
- No observation channel can carry a secret.

**Negative**:

- Admin tools cannot display current configuration through Bridger; they must read the source themselves under their own access control.
- Error messages for decode failures are less specific than a value-echoing message would be.
- Reading the source at every activation costs a read per restart, and a `replace` or `reconfigure` from the source of a running plugin costs two.
- What the source holds may change between the check and the build; the build then fails as any activation does.

**One option, one meaning (CCR-BR-171)**: `config` is the value itself wherever a configuration is given: at `install`, in the entry of a list, and at `replace` and `reconfigure`. A plugin that is installed has nothing yet, so that leaving `config` out can only mean the source. One that is there may have a value of its own, and a call that leaves it out would drop it without a word; so there a second option, `configFrom`, has to say "source" or "current", and the types allow one of the two, never both. This replaces `NextConfig` (CCR-BR-110, CCR-BR-136), a wrapped value that only two of the four places took, under the same name. Still rejected: `config: raw | "source"`, one option that takes a value of any shape or a marker, since "source" may be a value.

**What the earlier choice cost**: a `replace` from the source found out that the source did not fit the new version only after the old one had stopped.

**Trade-off accepted**: less convenient diagnostics and a read per activation, in exchange for configuration that is checked before use, never stale, and never observable.

## References

- Behaviours: [11 — Configuration](../behaviors/11-configuration.md), [05 — Activation](../behaviors/05-activation.md), [23 — Audit sink and record](../behaviors/23-audit-sink-and-record.md)
- Invariants: [INV-BR-013](../invariants.md#inv-br-013-configuration-values-are-never-observable), [INV-BR-028](../invariants.md#inv-br-028-audit-records-carry-no-configuration-values), [INV-BR-003](../invariants.md#inv-br-003-publication-is-atomic)
- Requirements: [URS-BR-007](../urs.md#urs-br-007-configure-plugins-safely-including-secrets-and-live-changes)
- Risks: [RSK-BR-008](../gxp/03-risk-assessment.md#rsk-br-008)
- Decisions: [ADR-BR-002](../decisions/002-plugin-build-is-a-layer.md), [ADR-BR-004](../decisions/004-replace-is-stop-then-start.md), [ADR-BR-008](../decisions/008-error-taxonomy.md), [ADR-BR-033](../decisions/033-no-config-values-in-audit.md), [ADR-BR-039](../decisions/039-config-fingerprint-port.md)
- Source: `docs/SPEC.md` — "Configuration and metadata", "Volatile configuration", "Errors" (`ConfigInvalid`)
