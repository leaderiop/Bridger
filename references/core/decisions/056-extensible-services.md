# ADR-BR-056: The owner of a service opens it to extension

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-ADR-056                                              |
> | Revision       | 0.11                                                         |
> | Effective Date | — (pending approval)                                         |
> | Status         | Proposed                                                     |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Architecture Decision Record                                 |
> | Change History | 0.11 (2027-01-01): calls left behind are limited (CCR-BR-211)<br>0.10 (2027-01-01): `stepTimeout` also holds for one that ignores its interruption (CCR-BR-208)<br>0.9 (2027-01-01): `requiredFrom` names a plugin and not an id (CCR-BR-207)<br>0.8 (2027-01-01): A call that has begun can miss a required extension (CCR-BR-205)<br>0.7 (2026-12-30): an extension can be required, and is compared before anything stops (CCR-BR-160)<br>0.6 (2026-12-30): the owner can call its service as it is extended (CCR-BR-159)<br>0.5 (2026-12-30): the extension point has a key of its own; a limit for an extension (CCR-BR-158)<br>0.4 (2026-12-30): the application may open a service (CCR-BR-156)<br>0.3 (2026-12-30): a revoked extension is a defect (CCR-BR-155)<br>0.2 (2026-12-30): an owner with a contract has the version of an extension checked (CCR-BR-143)<br>0.1 (2026-12-29): Initial draft (CCR-BR-137) |

---

## Context

A module often has to change what the service of another module does: a discount changes a price, a tax rule adds to an invoice. Interceptions do not serve this ([ADR-BR-019](./019-realms-are-resolution-namespaces.md)): the host, the realm, the installation or the parent gives them, so the application has to pass on what a plugin brings, and what goes through `Host.use` is not reached. A `Broker` chooses one implementation for a call and cannot chain them. Yet if any plugin could wrap any service, one could change what others do without the owner or the application knowing.

## Decision

- The owner of a service decides. `Extensible.make(key, service)` gives the service to provide, and a `ContributionRegistry` of extensions for it. The owner provides that registry under `Extensible.pointOf(key)`, which follows from the key of the service, so that an extension works in every application (CCR-BR-158); a service whose owner does not is not open.
- An extension is a function for each member that it changes. It gets the member as it was, `next`, and the arguments, and has the types of the member.
- The extensions of a call are found when the call begins. So they come and go without a restart of any consumer, and they apply to every caller, `Host.use` included.
- With a contract in place of the key, whoever extends the service says for which contract, and the members that it changes must have the same schemas there (CCR-BR-143).
- It is a helper over the registry, as the `Broker` is. Uniqueness, order, realms, leases, `AccessPolicy` and `inspect` are those of the registry, and the host knows nothing of it.

## Alternatives considered

- **`extends` in a plugin definition, which the host resolves.** Rejected: it is a second way to add to an extension point, with its own rules for order, realms and stops. The key of the registry in `requires` says the same, and the plugin waits for the owner as for any provider.
- **Any plugin may give interceptions for the whole host.** Rejected: neither the owner nor the application would have agreed.
- **The application opens the service of another module.** Not needed: the application has `interceptions`, which wrap without the owner's consent and are its own to give.
- **Wrap once, when a consumer captures the service, as interceptions do.** Rejected: a consumer would keep the function of an extension that has stopped, or would have to restart whenever one comes or goes.
- **Accept an extension for a later minor version, as for a consumer.** Rejected: an extension that does not know a new field drops it when it makes the arguments of `next` anew, and one that knows it finds it missing. A service without a contract has nothing to compare, as everywhere.
- **A `waterfall` event before or after the work.** It stays right for one step that the owner names. It needs an event for each method, which the owner has to dispatch.

## Consequences

**Positive**:

- A module is extended by another without a line in the application, and its owner sees in its own definition that it is open.
- What a consumer relies on is kept: an extension cannot answer with another type or another error.

**Negative**:

- Each call of such a service looks for extensions, and holds the plugin of each one that it goes through.
- An extension is trusted code: it can answer anything of the right type, or never call `next`. The owner opens all members that do work, not some.
- A call that has begun dies when a required extension goes before its turn. What the extensions in front of it have done by then is not undone. An id of `required` says nothing of who has added it, so another plugin can take the place of one that has gone (CCR-BR-205); `requiredFrom` names the plugin, and is asked again as its extension is held (CCR-BR-207).
- A call dies with `LeaseRevoked` when an extension has to go in the middle of it. It failed with it before, which the type of the service did not say (CCR-BR-155).

**Trade-off accepted**: a service that nobody opened stays closed to other plugins, so an author has to think of it, or the application has to step in with an interception.
- The application can open a service whose owner has not, with `Extensible.opening`. A plugin cannot open that of another (CCR-BR-156).
- An extension that hangs holds up every caller of the service. `stepTimeout` limits what each may take for itself; there is no default, as only the owner knows what is long (CCR-BR-158). One that ignores its interruption is left behind a second later, and holds its plugin until it ends (CCR-BR-208); once too many are, the next call fails at once (CCR-BR-211).
- An extension of one method does not show in another that calls it, unless the owner calls it through what `make` hands over. An application that opens the service of somebody else cannot change that (CCR-BR-159).
- An owner that is replaced by one with other schemas for a member that somebody extends is refused, although its own consumers would fit. Whoever extends names the members in the key, so that no other one counts (CCR-BR-160).

## References

- Behaviours: [19 — Contribution registry](../behaviors/19-contribution-registry.md) (BEH-BR-168), [17 — Realms and interception](../behaviors/17-realms-and-interception.md) (BEH-BR-151)
- Requirements: [URS-BR-014](../urs.md#urs-br-014-contribute-to-a-shared-extension-point-safely)
- Decisions: [ADR-BR-003](./003-one-provider-per-key-per-realm.md), [ADR-BR-019](./019-realms-are-resolution-namespaces.md), [ADR-BR-024](./024-shared-state-helpers.md)
