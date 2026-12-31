# ADR-BR-033: Audit records carry configuration paths, never values

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-ADR-033                                              |
> | Revision       | 0.7                                                          |
> | Effective Date | — (pending approval)                                         |
> | Status         | Proposed                                                     |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Architecture Decision Record                                 |
> | Change History | 0.7 (2026-12-31): `configFrom` in place of `NextConfig` (CCR-BR-171)<br>0.6 (2026-12-29): `configFrom` "unknown" (CCR-BR-114)<br>0.5 (2026-12-29): A dropped override names every path recorded for it (CCR-BR-110); `configFrom` (CCR-BR-114)<br>0.4 (2026-11-08): Annotations: core never derives one from configuration and omits values containing a `Redacted` (CCR-BR-018)<br>0.3 (2026-10-03): Fingerprints come only from the consumer's `ConfigFingerprinter` port (ADR-BR-039); core computes no fingerprint or hash; `configChange.fingerprints?` (CCR-BR-014)<br>0.2 (2026-10-02): Consistency fixes from independent review (CCR-BR-002)<br>0.1 (2026-10-02): Initial draft (CCR-BR-001) |
---

## Context

Two rules collide here.

[ADR-BR-018](../decisions/018-configuration-decoded-before-build.md) and [INV-BR-013](../invariants.md#inv-br-013-configuration-values-are-never-observable) say configuration values are never observable: not in snapshots, events, logs or errors. Configuration carries secrets (connection strings, API keys, signing material), and SPEC.md's decode errors already omit `Redacted` values.

An audit trail, by contrast, is conventionally expected to show what changed: Part 11 §11.10(e) asks that record changes not obscure previously recorded information, and ALCOA+ asks for complete records. A reviewer reading "plugin `billing` reconfigured" wants to know what the configuration became.

Writing values into the trail would breach the first rule in the one place where a breach is hardest to repair. An audit trail is retained for years, replicated and archived, and by design is not edited; a secret written into it cannot be purged without tampering with the trail. The sink is also outside the core's trust boundary: the core cannot know who reads the consumer's store.

## Decision

- **Paths, not values.** An `AuditRecord` that concerns configuration carries `configChange: { paths: readonly string[]; fingerprints?: readonly { path, fingerprint }[] }`; `fingerprints` is present only when the consumer wires a `ConfigFingerprinter` (below). For `reconfigure` and `replace` with a value, which is decoded at the call, the paths are those whose decoded values differ between the old and new configuration. For `install` with an override, which is not decoded at the call (a value that does not decode becomes an activation failure), the paths are the top-level keys of the raw override, never its values. A `reconfigure` or `replace` with `configFrom: "source"`, which drops the override, records every path recorded for an override since the source last counted, as all of them go back (CCR-BR-110), and nothing of what the source has ([23 — Audit sink and record](../behaviors/23-audit-sink-and-record.md), BEH-BR-197). It never carries a value, old or new, plain or `Redacted`. The same `configChange` shape, and the same rule, applies to `OperationRequest` ([ADR-BR-032](../decisions/032-operation-gate.md)).
- **Where it comes from.** Every record of a `replace` and a `reconfigure` carries `configFrom: { before, after }`, each "caller", "source", "none", or "unknown" for a lazy plugin whose code is not loaded, and so does the `OperationRequest` (CCR-BR-114). It is a fact about the change and discloses no value. Paths alone do not show it: a `replace` that keeps what an operator had set and one that drops it are different decisions for an approver.
- **What is recorded instead.** `before` and `after` carry `state`, `version`, `digest` and `revision`; with the paths, they say that configuration changed, where, and which definition and revision it applied to.
- **The value history belongs to the configuration source.** The `ConfigSource` (a database, a configuration service, a managed file) is the system of record for configuration values. A regulated user who needs value history keeps it there, under that system's own access control and audit trail, and correlates by time, actor and `correlationId`.
- **Fingerprints come from a consumer port.** Recording a fingerprint of a changed value (for example a keyed hash, so that two values can be compared without being revealed) needs key management and a decision about which fields are low-entropy, neither of which the core can make. The core computes no fingerprint or hash. Fingerprints come only from the consumer's optional `ConfigFingerprinter` port: at step 4a of BEH-BR-188 core asks it which of the changed paths to fingerprint, hands it the values of those paths only, and carries its answers as `configChange.fingerprints` ([ADR-BR-039](../decisions/039-config-fingerprint-port.md)). An implementation may come from the consumer or from the `@bridger/gxp` companion ([ADR-BR-034](../decisions/034-gxp-companion-scope.md)). A fingerprint is not a configuration value, and core claims no property for it beyond carrying it unchanged.
- **Path disclosure is accepted.** A path such as `database.password` reveals that a secret changed, not its value. That is the information a reviewer needs.

## Alternatives considered

- **Record values with `Redacted` fields omitted.** Rejected: the core cannot know which non-`Redacted` fields are sensitive, and an author who forgets `Redacted` once leaks a secret into a permanent record.
- **Record values when the consumer opts in.** Rejected: one option away from an irreversible leak, in exactly the store that cannot be cleaned afterwards.
- **Plain hashes of values in core.** Rejected: an unsalted hash of a low-entropy value (a port number, a short password, an enum) is reversible by enumeration. A keyed hash needs a key the core has no way to manage.
- **No configuration information at all.** Rejected: a reviewer could not tell a configuration change from a restart, and the operation's scope would be invisible.

## Consequences

**Positive**:

- No configuration value, and so no secret, can reach the trail through the core.
- The trail still shows that configuration changed, where, by whom, why and against which definition.

**Negative**:

- The trail alone cannot answer "what was the value at time T"; that needs the configuration source's own history, which the regulated user must keep and correlate.
- This is a deliberate departure from a value-bearing audit trail; the regulated user's assessment must accept that the configuration source, not the Bridger trail, holds the values ([../gxp/02-compliance-matrix.md](../gxp/02-compliance-matrix.md)).
- Core keeps with an override every path recorded for it. When it kept those of the last call alone, a dropped override was named in part, and after a call that repeated the same settings, which names no path, not at all: the trail then said that a configuration had gone and not what had changed (CCR-BR-110).
- The paths of `reconfigure` and `replace` are computed from decoded values, so a change the schema normalises away (for example whitespace a transform removes) is not reported. `install` paths are coarser: only the top-level keys the override sets, because nothing is decoded at the call.

**Trade-off accepted**: an incomplete trail for configuration values, completed by the configuration source, rather than a complete trail that can permanently leak a secret.

**Amendments (2026-11-08)**:

- Annotations: core never derives one from configuration and omits values containing a `Redacted` ([ADR-BR-045](../decisions/045-operation-context-annotations.md)).

## References

- Behaviours: [23 — Audit sink and record](../behaviors/23-audit-sink-and-record.md), [11 — Configuration](../behaviors/11-configuration.md), [25 — Operation gate](../behaviors/25-operation-gate.md)
- Invariants: [INV-BR-013](../invariants.md#inv-br-013-configuration-values-are-never-observable), [INV-BR-028](../invariants.md#inv-br-028-audit-records-carry-no-configuration-values)
- Requirements: [URS-BR-007](../urs.md#urs-br-007-configure-plugins-safely-including-secrets-and-live-changes), [URS-BR-021](../urs.md#urs-br-021-know-who-changed-the-plugin-set-when-and-why)
- Risks: [RSK-BR-008](../gxp/03-risk-assessment.md#rsk-br-008)
- Decisions: [ADR-BR-018](../decisions/018-configuration-decoded-before-build.md), [ADR-BR-030](../decisions/030-audit-sink-port.md), [ADR-BR-032](../decisions/032-operation-gate.md), [ADR-BR-034](../decisions/034-gxp-companion-scope.md), [ADR-BR-039](../decisions/039-config-fingerprint-port.md), [ADR-BR-045](../decisions/045-operation-context-annotations.md)
- Source: `docs/SPEC.md` — "Configuration and metadata", "Volatile configuration"
- External: 21 CFR Part 11 §11.10(e); PIC/S PI 041 (ALCOA+, complete); EU GMP Annex 11 (2011) §9, §12.
