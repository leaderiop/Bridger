# ADR-RM-012: A guest process starts with nothing, and the host makes its requests

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-RM-ADR-012                                           |
> | Revision       | 0.1                                                          |
> | Effective Date | — (pending approval)                                         |
> | Status         | Proposed                                                     |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Architecture Decision Record                                 |
> | Change History | 0.1 (2026-12-27): Initial draft (CCR-RM-013) |

---

## Context

The first adapter, `@bridger/worker`, shares the host's process: its guest
reaches the network and the files. The others need a cloud provider or a VM.
An application installed on a customer's computer has neither, and still wants
to run a partner's connector without giving it the application's database and
passwords.

Node can start a process with files, network, child processes, threads and
native code refused. Its documentation calls this a seat belt for trusted
code and gives no guarantee against malicious code. Trying it (Node 26.13,
macOS) showed what that means here: the locked process could still open and
write any SQLite file, send a signal to its host — enough to kill it — and
change its host's priority.

A connector without a network is also useless on its own: its whole purpose is
a request to somebody's API, with a password.

## Decision

- **`@bridger/process`**, an adapter that runs one guest per Node process,
  started with the permission model on and no permission granted, no
  environment, no SQLite module, and signals and priorities removed before the
  guest's code is evaluated. The code arrives over the channel, from bytes
  (BEH-RM-074).
- **The host kills the process** when the session ends, whatever the guest is
  doing.
- **A place for a real boundary.** `launcher` lets the operator put a
  container or an operating-system sandbox around the command. Code nobody
  vouches for needs one.
- **The host makes the guest's requests.** A broker, granted like any other
  contract, sends requests to listed origins, methods and paths, and adds the
  credentials itself (BEH-RM-075).
- As ADR-RM-006 states, none of this is isolation provided by Bridger.

## Alternatives considered

- **Give the process `--allow-net`.** Rejected: Node's flag is all or nothing,
  so the guest could send anything anywhere, and it would need the password.
- **A filtering HTTP proxy.** Rejected: the guest still needs a socket, and an
  encrypted request hides its path from the proxy.
- **WebAssembly.** Kept for later (`@bridger/wasm`): a stronger boundary, but
  partners write JavaScript.
- **Only an operating-system sandbox.** Rejected as the only layer: each
  system has its own, and the Node lock works the same on all of them.

## Consequences

**Positive**:

- A connector's mistake or crash does not touch the host, its files or its
  passwords, and a runaway one is ended.
- What a connector may reach is a list the application can show and review.
- It runs without any server.

**Negative**:

- A few tens of milliseconds and one process per guest.
- A guest can still read the machine's user name, and hold memory outside the
  V8 heap without limit.
- The guest can put what it was given into a request to an allowed origin. The
  list bounds where data goes, not what is in it.
- The list of closed routes was measured on one Node version and must be
  measured again on each one the application ships.

**Trade-off accepted**: a layer that stops mistakes and ordinary abuse on every
machine, stated as such, rather than a claim of isolation.

## References

- Behaviours: [09](../behaviors/09-placement-budgets-and-adapters.md) (BEH-RM-074, BEH-RM-075), [07](../behaviors/07-transports-and-adapters.md) (BEH-RM-052, BEH-RM-053)
- Risks: [RSK-RM-004](../risks.md#rsk-rm-004), [RSK-RM-005](../risks.md#rsk-rm-005), [RSK-RM-006](../risks.md#rsk-rm-006)
- Decisions: [ADR-RM-006](./006-isolation-comes-from-the-host.md), [ADR-RM-008](./008-unknown-outcomes-are-surfaced-never-retried.md), [ADR-RM-011](./011-isolation-claims-are-conformance-evidence.md)
- Node.js: [Permissions](https://nodejs.org/docs/latest-v26.x/api/permissions.html)
