# Appendix C — UI Adapter Scenarios

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-KT-APP-C                                             |
> | Revision       | 0.3                                                          |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Informative appendix (companion)                             |
> | Change History | 0.3 (2026-12-01): one adapter, `@bridger/effect-ui` (ADR-KT-006); the React and FoldKit adapters are removed; A1 reads `Initial` for the Effect UI query (CCR-KT-013)<br>0.2 (2026-11-22): the FoldKit adapter seam runs the scenarios; the React adapter is tested with its hooks on a DOM<br>0.1 (2026-11-22): Initial draft — the ten framework-neutral scenarios of the two UI adapters (improvement report 05 R9, DX-08) |

---

**Informative.** [`docs/EFFECT-UI-API.md`](../../../docs/EFFECT-UI-API.md)
specifies the client behaviours of the UI adapter. This appendix names them as
scenarios, so that the adapter, and any later one, runs one list and a
divergence fails a test instead of surviving in a document. It adds no
requirement of core or the kit; the adapter is outside this specification.
Until 2026-12-01 two adapters ran the list, `@bridger/react` and
`@bridger/foldkit`; [ADR-KT-006](../decisions/006-ui-adapters-target-effect-ui.md)
replaced both with `@bridger/effect-ui`.

The list is executable: `prototypes/host-core/test/adapter-conformance.ts`
exports `scenarios`, and an adapter's test supplies `make`, a function from a
host to its client (the interface of `prototypes/host-core/src/adapter.ts`:
`snapshot`, `changes`, `pluginState`, `isAvailable`, `use`, `dispose`). The
prototype's framework-neutral client (`test/adapter-conformance.test.ts`) and
the Effect UI adapter (`src/effect-ui.ts`, assembled from its exports in
`test/effect-ui.test.ts`: the `HostSnapshots` query, `client.use` and the selectors)
pass all ten. Removing the client's disposal check, or its subscription to the
host, fails scenarios A9, A2, A3, A6, A7 and A8; closing the `HostSnapshots`
stream after its first element fails A2, A3, A8 and the component test.

| Id | Scenario | What it requires |
| -- | -------- | ---------------- |
| A1 | No snapshot before the first one; an empty snapshot is a snapshot | `Option.none()` (the query's `Initial`) until the host's first snapshot arrives, then `Some`, even with zero plugins (EFFECT-UI-API §2; core 04, BEH-BR-028). |
| A2 | `pluginState` is a lifecycle state, or `uninstalled` | Pure selector over the latest snapshot (EFFECT-UI-API §5). |
| A3 | `isAvailable` is true only while an active provider exists | False while the provider is missing, waiting or removed (EFFECT-UI-API §4). |
| A4 | Availability is a hint | A call after the provider was removed fails typed (`ServiceUnavailable`, `LeaseRevoked`, `LeaseTimeout`), never as a crash (EFFECT-UI-API §4, "does not reserve"). |
| A5 | A call runs under the client and returns the service's result | Through `host.use`, so the provider is not closed under it (EFFECT-UI-API §3; core 09, BEH-BR-085). |
| A6 | Revisions only increase | No snapshot with a lower revision follows a higher one (EFFECT-UI-API "Snapshot and lifecycle contracts"). |
| A7 | After a burst of changes the cache holds the host's latest snapshot | Intermediate snapshots may be coalesced; the latest is the state (EFFECT-UI-API "Snapshot and lifecycle contracts"). |
| A8 | Hot install and removal reach existing subscribers | No recreation of the client; the query re-renders its watchers (EFFECT-UI-API §6). |
| A9 | `dispose` is idempotent and refuses later calls | A second `dispose` does nothing; a call after it fails; the host is not closed (EFFECT-UI-API §1, a borrowed host). |
| A10 | One subscription to the host per client | However many components watch `HostSnapshots`, `Host.changes` is consumed once (EFFECT-UI-API, `HostSnapshots`). |

Behaviours that are not shared stay in the adapter's document: the query, the
Commands and widget mounting. Two behaviours are tested outside the list, in
`test/effect-ui.test.ts`: `layer` fails with `ActivationFailed` when an initial
plugin fails its build (a missing dependency leaves it `waiting`, not failed),
and a real component mounted on Effect UI's `TestHost` follows install and
removal and reaches a plugin through a Command. Registering lazy definitions
`dormant` without running their code is not tested through the adapter.
