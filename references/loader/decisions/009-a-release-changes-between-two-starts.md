# ADR-LD-009: On a person's computer, a release changes between two starts

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-LD-ADR-009 |
> | Revision       | 0.1                                                          |
> | Effective Date | — (pending approval)                                         |
> | Status         | Proposed |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Architecture Decision Record |
> | Change History | 0.1 (2026-12-27): Initial draft (CCR-LD-013) |

---

## Context

Core can replace a plugin while the host runs
([core 07](../../core/behaviors/07-replacement-and-reactivation.md)). That
serves a server, where stopping is costly and an operator is watching. On a
person's computer it is the wrong tool: the application is closed every day,
nobody watches, evaluated code stays in memory (BEH-LD-042), and a release
usually changes the host, several plugins and the database together.

What matters there is different. A release that does not work must not leave a
person without their application, and returning to the old one must not lose
work. An old release cannot be trusted with data a newer one changed.

## Decision

- **One release is one signed package**: host, plugins and code to change the
  data, switched together (BEH-LD-073).
- **It is prepared beside the running one** and first started apart, on a copy
  of the data (BEH-LD-074).
- **It takes effect at a start**, before anything opens the data, after the
  data was copied (BEH-LD-075).
- **It must confirm itself before a person works in it.** Until then the next
  starts may undo it, data included. After that nothing goes back by itself
  (BEH-LD-076).
- **The updater never erases data.** What a failed release left is set aside.

## Alternatives considered

- **Live replacement everywhere.** Rejected for the reasons above; it stays the
  way for a connection on a server.
- **Going back at any time.** Rejected: the old release would open data it does
  not know, or work done since would be lost.
- **Going back at the first failed start.** Rejected: a power cut would condemn
  a good release. Two starts are allowed by default.
- **Leaving it to an installer.** Kept for the runtime and the updater itself.
  Installers replace files; they know nothing of the application's data or of
  whether it works.

## Consequences

**Positive**:

- A failed update costs a person one or two restarts, not their work.
- The database change is tried on that person's own data before it counts.
- It works without a server: a release may come from a file.

**Negative**:

- Room for two releases and several whole copies of the data: current, saved,
  one more while going back, and one set aside per failed start, four at most.
- A few milliseconds per file at a switch: a thousand files took three seconds.
- Each start reads the whole release to compare it with its digest.
- The updater and the runtime are not updated this way.
- A fault found after confirmation needs a corrected release.

**Trade-off accepted**: an update waits for the next start, in exchange for a
way back that loses nothing.

## References

- Behaviours: [10](../behaviors/10-updates-at-the-next-start.md)
- Invariant: [INV-LD-010](../invariants.md#inv-ld-010-an-update-never-costs-a-person-their-work)
- Decisions: [ADR-LD-001](./001-verify-before-evaluate.md), [ADR-LD-005](./005-in-process-loading-is-for-first-party-code.md), [ADR-LD-006](./006-one-verification-step-for-every-signed-statement.md)
