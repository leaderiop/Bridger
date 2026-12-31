# ADR-BR-019: Realms are resolution namespaces, not security boundaries

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-ADR-019                                              |
> | Revision       | 0.14                                                          |
> | Effective Date | — (pending approval)                                         |
> | Status         | Proposed — amended by ADR-BR-043 and ADR-BR-048 |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Architecture Decision Record                                 |
> | Change History | 0.14 (2026-12-31): Interception: `make` names members, `every`, `replace` (CCR-BR-175)<br>0.13 (2026-12-31): amended by ADR-BR-059 (CCR-BR-167)<br>0.12 (2026-12-30): the host of a plugin acts in the realm of the plugin (CCR-BR-140)<br>0.11 (2026-12-29): `interceptions`, `mandatoryInterceptions`, `interceptionCatalog`, `mandatoryInterceptionIds` (CCR-BR-136)<br>0.10 (2026-12-29): Interception: also set by the host (CCR-BR-126)<br>0.9 (2026-12-29): The `consumer` of a `wrap` is a `PluginId` (CCR-BR-107)<br>0.8 (2026-12-29): amendment: `BridgerOptions.shared` (CCR-BR-087)<br>0.7 (2026-12-29): amendment: `RealmHandle` replaces the `realm` options (CCR-BR-086)<br>0.6 (2026-12-29): amendment: a realm refuses by default what it does not isolate (CCR-BR-085)<br>0.5 (2026-12-29): `Interception.make` (CCR-BR-076)<br>0.4 (2026-11-09): Resolution rule: an isolating realm may provide a base key; the host-owned keys cannot be isolated (`InvalidRealm`); amendment recorded (C-02) (CCR-BR-032)<br>0.3 (2026-11-08): Mandatory interceptions also apply to `Host.use`, `useAll` and `lease` and compose outside ordinary ones (CCR-BR-018); an empty realm may be retired (CCR-BR-019)<br>0.2 (2026-10-02): Consistency fixes from independent review (CCR-BR-002)<br>0.1 (2026-10-02): Initial draft (CCR-BR-001) |
---

## Context

One provider per key ([ADR-BR-003](../decisions/003-one-provider-per-key-per-realm.md)) and one instance per ID ([ADR-BR-006](../decisions/006-one-instance-per-id-per-realm.md)) leave no way to run a repository plugin against two databases in one host. Cordis answers with `isolate`, which lets one service name resolve to different providers in different parts of the plugin tree, and `interceptions`, which decorates a service for a subtree.

The same mechanism invites a dangerous reading. A word like "realm" or "isolate" suggests a boundary: that a plugin in tenant A's realm cannot reach tenant B's data. Within one JavaScript process that is not true: plugins share memory, globals, the module graph and every base service. The name also collides with ECMAScript's own "realm" (a separate global environment), which Bridger realms are not.

## Decision

**A realm is a named service-resolution namespace and nothing more.**

- `defineRealm(id, { isolate, interceptions })` creates a realm; `DuplicateRealm` if it exists. The `"default"` realm always exists. Installing into an undefined realm fails with `UnknownRealm`. Realms live as long as the host unless retired while empty ([ADR-BR-048](../decisions/048-realm-families-and-retirement.md)); their plugins are removed individually.
- **Resolution rule.** A plugin installed in realm *R* resolves each required or optional key as follows: if the key is in *R*'s `isolate` list, only providers installed in *R* count; otherwise providers in the default realm count. Isolated keys never leak out of *R*. Base services belong to the default realm: a realm that isolates a key the base also provides gets its own provider slot for it, which a plugin installed in the realm may fill, and the base service is invisible there. The host-owned keys `Bridger.Host` and `Bridger.Events` cannot be isolated (`InvalidRealm`), so that every realm resolves the one host and the one bus.
- **Per-realm uniqueness.** Plugin IDs are unique per realm, and so are provider slots for isolated keys; dependency-cycle and `DuplicateProvider` checks run per resolution scope. The same definition can therefore be installed in two realms that isolate its provided keys.
- **Addressing.** Plugin-addressed operations take a `PluginRef` (`string` for the default realm, or `{ id, realm }`); `use`, `useAll` and `lease` take a `realm` option (replaced by `RealmHandle`, amendment of CCR-BR-086 below). Snapshots record each plugin's `realm`; `HostSnapshot.realms` lists each realm's isolated keys and available service IDs.
- **Interception.** An `Interception<S>` (`Interception.make(key, changes)`, `every` or `replace`; CCR-BR-175), set by the host for all its plugins (`BridgerOptions.interceptions`, CCR-BR-126), by `InstallOptions.interceptions`, by the realm, or inherited from a parent plugin, makes the consumer receive `wrap(service, { id, realm })` when its provider is captured. It is applied once per activation and cannot see other consumers. Leases stay on the provider, not on the wrapper.
- **Not a security boundary.** A realm changes resolution only. It does not isolate memory, globals, modules or base services, and it is not an access-control mechanism; an interception wrapper that leaks the underlying object is the author's responsibility. Process or browser sandboxing of untrusted code is a core exclusion ([ADR-BR-027](../decisions/027-core-exclusions.md)).
- **Publication of non-isolated keys (settled).** SPEC.md does not state where a non-isolated key provided by a plugin installed in a non-default realm is published. Read together with "a definition that must run twice is installed into two realms that isolate its keys" (API decisions row 4), the consistent reading is adopted: a key that is not isolated in realm *R*, provided by a plugin installed in *R*, is published in the default realm's provider slot, and is subject to `DuplicateProvider` there. [17 — Realms and interception](../behaviors/17-realms-and-interception.md) specifies it.

## Alternatives considered

- **Realms as a security boundary.** Rejected: it cannot be delivered inside one process; claiming it would be a false control ([RSK-BR-013](../gxp/03-risk-assessment.md#rsk-br-013)).
- **Hierarchical realms with inheritance chains.** Rejected for the first release: a flat set of named realms with fallback to the default covers the per-database and per-tenant cases, and a chain makes resolution harder to predict.
- **An instance key on `install`.** Rejected in [ADR-BR-006](../decisions/006-one-instance-per-id-per-realm.md).
- **A host per database or tenant.** Rejected as the default: duplicated activations and base services.

## Consequences

**Positive**:

- The same definition can run once per database or tenant, with stable identities.
- Per-consumer decoration (annotated loggers, rate limits, tracing) needs no change to the provider.

**Negative**:

- The name invites a security reading; every document and adapter must state that a realm is not a boundary.
- Resolution now depends on the realm's `isolate` list, so a misconfigured list silently resolves to the default realm's provider.

**Trade-off accepted**: a resolution feature that must be explained carefully, in exchange for multi-instance plugins without instance keys and without pretending to isolate anything.

**Amendments (2026-11-08)**:

- Mandatory interceptions ([ADR-BR-043](../decisions/043-plugin-principal-and-mandatory-policy.md)) also apply to `Host.use`, `useAll` and `lease`, and compose outside ordinary interceptions.
- Realm families and ephemeral realms are realms; an empty realm can be retired, which decides nothing about plugins ([ADR-BR-048](../decisions/048-realm-families-and-retirement.md)).

**Amendments (2026-11-09, CCR-BR-032)**:

- The rule that a plugin may not provide a base key applies only where the key resolves in the default realm's scope; a realm that isolates a base key may hold its own provider of it ([02 — Host construction](../behaviors/02-host-construction.md), BEH-BR-012), as the resolution rule above already implied. The host and its event bus cannot be isolated: `defineRealm` refuses such a realm with `InvalidRealm` ([17 — Realms and interception](../behaviors/17-realms-and-interception.md), BEH-BR-145), so a realm can never hold a second host or bus.

**Amendments (2026-12-29, CCR-BR-085)**:

- `provideNonIsolated` is `"refuse"` unless the realm says `"allow"`: a plugin that provides a key its realm does not isolate cannot be installed there. A key forgotten in `isolate` used to be published to every realm without a word. The publication rule above holds for a realm that says `"allow"`, and for the default realm ([17 — Realms and interception](../behaviors/17-realms-and-interception.md), BEH-BR-146).

**Amendments (2026-12-29, CCR-BR-086)**:

- **Addressing.** A realm is something one calls, not something each call names: `defineRealm` and `Host.realms.get(id)` give a `RealmHandle` with the operations on plugins and the leases, and `install`, `replace`, `use`, `useAll` and `lease` lose their `realm` option. A forgotten option acted on the default realm without a word. Whether an application has tenants is its own choice, so both kinds are served: one realm is `host.use(…)` as before, and code for one tenant is given that tenant's handle. The operations of `Host` stay those of the default realm.
- Rejected: **no implied default**, `host.default.use(…)`. Nothing could then be meant for a tenant and reach the default realm, but every application without tenants would name a realm at each call for a mistake that it cannot make. Rejected too: **refusing at run time** a call without a realm once others are defined; defining a realm would break calls elsewhere that were right.
- What remains: code that holds the host can still call it where it meant a tenant, and an entry of a `reconcile` without `realm` means "default". An application with tenants hands out handles, not the host, and keeps what belongs to a tenant out of the default realm.

**Amendments (2026-12-29, CCR-BR-087)**:

- **What tenants share.** `BridgerOptions.shared` lists the services that plugins may provide in the default realm; a plugin that provides or requires any other there is refused. It closes what CCR-BR-086 left open for an application that has tenants and code that holds the host; an application that does not use it is as before. Rejected: a switch that refuses every plugin there, since a shared service could then be no plugin (`shared: []` is that switch for whoever wants it); a second type of host without `install` and `use`, since plugins get the host by one key with one type; a warning in the log, since the plugin would still be in the wrong place.

**Amendments (2026-12-30, CCR-BR-140)**:

- **The host follows the plugin.** `Bridger.Host` is one service, but what a plugin of realm *R* gets acts in *R*, as every other service that it gets is that of *R*. This closes what CCR-BR-086 left open for plugins: they hold the host, not a handle, and an unnamed call reached the default realm. A definition now does the same in an application with tenants and in one without.
- Rejected: **a handle beside the host**, on `Plugin.Runtime`; the host would still be there, and still be wrong for a tenant. Rejected too: **refusing a call without a realm** from a plugin of another realm than the default; one definition could then not be used in both kinds of application. And **going by the plugin that calls**: a shared service would act in the realm of each caller, which its author did not write.

**Amendments (2026-12-31, CCR-BR-167)**:

- `host.realms.open` defines a realm or gives the one that is there with the same options, and `host.realms.get` was `Host.realm` ([ADR-BR-059](./059-one-place-per-operation.md)).

## References

- Behaviours: [17 — Realms and interception](../behaviors/17-realms-and-interception.md), [03 — Installation](../behaviors/03-installation.md), [09 — Leases](../behaviors/09-leases.md)
- Invariants: [INV-BR-020](../invariants.md#inv-br-020-a-realm-changes-resolution-only), [INV-BR-001](../invariants.md#inv-br-001-one-provider-per-service-key-per-realm), [INV-BR-002](../invariants.md#inv-br-002-the-dependency-graph-is-acyclic-per-resolution-scope)
- Requirements: [URS-BR-011](../urs.md#urs-br-011-run-the-same-plugin-once-per-tenant-or-database)
- Risks: [RSK-BR-013](../gxp/03-risk-assessment.md#rsk-br-013)
- Decisions: [ADR-BR-003](../decisions/003-one-provider-per-key-per-realm.md), [ADR-BR-006](../decisions/006-one-instance-per-id-per-realm.md), [ADR-BR-010](../decisions/010-cordis-parity.md), [ADR-BR-027](../decisions/027-core-exclusions.md), [ADR-BR-043](../decisions/043-plugin-principal-and-mandatory-policy.md), [ADR-BR-048](../decisions/048-realm-families-and-retirement.md)
- Source: `docs/SPEC.md` — "Realms and interception", "Core exclusions", "API decisions" rows 1 and 4
