# ADR-BR-059: Each operation has one place, and a list that is not applied fails

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-ADR-059                                              |
> | Revision       | 0.4                                                          |
> | Effective Date | — (pending approval)                                         |
> | Status         | Proposed — amends ADR-BR-019, ADR-BR-023, ADR-BR-044 and ADR-BR-048 |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Architecture Decision Record                                 |
> | Change History | 0.4 (2026-12-31): `install` waits too, and tells (CCR-BR-171)<br>0.3 (2026-12-31): The single calls are as strict as the list (CCR-BR-170)<br>0.2 (2026-12-30): one error for a list that is not applied (CCR-BR-168)<br>0.1 (2026-12-31): Initial draft (CCR-BR-167)                 |

---

## Context

The host had 28 members in one list. Ten of them were also members of a handle, so there were two ways to restart a plugin, and three once a realm had a handle too. What only an auditor needs stood beside what every application calls.

The safe way to apply a list was not the short one. `reconcile(list)` succeeded when an entry was refused and when a plugin then failed; whoever wanted to know had to pass its report on to `requireApplied`, and nothing said so when the call was left out. A list without a `scope` was that of "default": two parts of a program that each applied one removed each other's plugins. Two warnings guessed at that.

A tenant took a retry around `defineRealm` for each request that might be the first, and two calls to leave. A grant could name `restart` of the host, which is every plugin's, but nothing inside of a value.

## Decision

- **What is done with one plugin is on its handle.** `host.plugin(ref)` gives one by id, without a lookup and without an error; `install` gives one for its installation. The host and a realm have no copies of these operations.
- **What belongs together has a name:** `host.realms.open` and `get`, `host.audit.acknowledge`, `offerCallEntry` and `controls`.
- **A list has a name, the first argument of `reconcile`,** in place of the option `scope` and its default. The two warnings are gone.
- **A list that is not applied fails.** `onFailure` says what a call does about an entry or a plugin that is not as the list wants it: "fail", the default, "undo", which was `atomic: true`, or "report", which was the only way before. `requireApplied` is gone. The one error of "fail", `ListNotApplied`, has the whole report and every plugin that does not run (CCR-BR-168).
- **`realms.open` gives the realm that is there when the options are the same,** and else fails with `RealmMismatch`, which names those that differ.
- **`retire` of a realm's handle removes its plugins, and then the realm.** `removeAll` and `RemoveAllFailed` are gone; `RealmInUse` says what is still there, and why.
- **A grant can name a part of a member,** as in "plugin.restart" or "audit.controls".

The names of the operations in approvals, records, the policy of attribution and the event feed stay as they were: `remove`, `defineRealm`, `retireRealm`, `acknowledgeAuditDegraded`. So does the field `scope` of a record and of a snapshot entry; it holds the name of the list.

## Alternatives considered

- **Keep the operations on the host as well.** Rejected: two ways to do one thing are two to learn, to grant and to test, and they had already differed over which installation they mean.
- **`host.plugin(id)` fails when there is no such plugin.** Rejected: the answer could be wrong by the time of the call, which has to say it in any case.
- **A child handle with `replace`.** Rejected: whether a parent may mount a plugin is asked at `install`, of that definition; `replace` would go around the answer.
- **`open` compares functions by what they do.** Not possible. The same object counts, and the error names the option.
- **`retire` refuses a realm with plugins, as before.** Rejected: every caller had to write the removal first, and could not close the gap between the two.

## Consequences

**Positive**:

- The short call is the safe one: a deployment that did not happen fails.
- A plugin can be allowed to restart others and not to remove them.

**Negative**:

- A program that applies lists over and over, and shows what is wrong, has to say "report".
- `reconcile` waits for builds, so a first call that must not wait has to say so too.
- Options of a realm that are functions have to be kept outside of the code that opens it.
- `retire` removes what others have installed in the realm. A realm family must not do that: it retires an empty realm alone ([33 — Realm Families](../behaviors/33-realm-families.md), BEH-BR-335).

**Trade-off accepted**: every application changes its calls once, before a first release, in exchange for one place to look for each operation.

**Amendments (2026-12-31, CCR-BR-170)**:

- That the short call is the safe one now holds for the calls about one plugin as well: `replace`, `restart`, `reconfigure`, `enable` and `retry` fail when the plugin does not run afterwards, and take the same `onFailure: "report"` as a list ([08 — Operation legality](../behaviors/08-operation-legality.md), BEH-BR-068). `install` followed with CCR-BR-171.

**Amendments (2026-12-31, CCR-BR-171)**:

- `install` waits and fails with `NotActive` as the others do. The order of installation still does not matter: for `install` and `enable` a plugin that waits for a service is no failure. **Tried first:** that a missing provider fails the call, as for `restart`. It broke three of the six situations that were tried, among them two plugins installed in the wrong order. **Measured:** of 300 random sets of plugins, installed in random order and one by one or at once, some plugin did not run yet after the last call in all 300 before, and in none now.
- A program that installs a plugin under a test clock, and whose build sleeps, has to say "report" or move the clock meanwhile.
- That `install` succeeded does not say that the plugin runs. The handle, `requireActive` and a list do.

## References

- Behaviours: [02 — Host construction](../behaviors/02-host-construction.md) (BEH-BR-013), [17 — Realms and interception](../behaviors/17-realms-and-interception.md) (BEH-BR-145, BEH-BR-147), [18 — Reconciliation and confluence](../behaviors/18-reconciliation-and-confluence.md) (BEH-BR-153, BEH-BR-157), [29 — Capability grants and call log](../behaviors/29-capability-grants-and-call-log.md) (BEH-BR-275), [33 — Realm families](../behaviors/33-realm-families.md) (BEH-BR-335)
- Requirements: [URS-BR-011](../urs.md#urs-br-011-run-the-same-plugin-once-per-tenant-or-database), [URS-BR-016](../urs.md#urs-br-016-drive-the-plugin-set-from-a-declarative-list), [URS-BR-034](../urs.md#urs-br-034-narrow-and-log-what-each-plugin-can-call)
- Decisions: [ADR-BR-019](./019-realms-are-resolution-namespaces.md), [ADR-BR-023](./023-desired-state-reconcile.md), [ADR-BR-044](./044-capability-policy-and-call-log-ports.md), [ADR-BR-048](./048-realm-families-and-retirement.md), [ADR-BR-051](./051-atomic-bundle-apply.md)
