# Runtime Invariants

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-FD-INV                                               |
> | Revision       | 0.11                                                          |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification                                     |
> | Change History | 0.11 (2026-12-29): the schemas fit (CCR-FD-017)<br>0.10 (2026-11-22): every invariant carries a Check block (improvement report 07, R8)<br>0.9 (2026-11-22): compatibility includes per-method schema digests (core BEH-BR-228 clause 3b; improvement report 02, R1)<br>0.8 (2026-11-11): Specification audit of 2026-11-11 (SPEC-AUDIT-09) — INV-FD-002: a stored copy refused at a re-apply still disables its `requiresFresh` entries while stale, and no boot bundle replaces it while a re-bootstrap marker is stored (H2, F1) (CCR-FD-012)<br>0.7 (2026-11-11): Specification audit of 2026-11-11 (SPEC-AUDIT-08) — INV-FD-002: a stored copy that fails re-verification at a re-apply is not reconciled, and a restarted host past `maxAge` starts none of its entries needing a new acceptance until a fresh set arrives (H2, F1); INV-FD-010: kill entries act by `disable` when the last applied manifest fails re-verification (F1) (CCR-FD-011)<br>0.6 (2026-11-11): Specification audit of 2026-11-11 (SPEC-AUDIT-07) — INV-FD-002: a stored manifest is accepted again under `reverify` with the acceptance time stored with it (L3), verified also by check 33 (PL16); INV-FD-003: verified also by check 48 (H2); INV-FD-011: the explicit opt-out is `outbox: "none"` (F4) (CCR-FD-010)<br>0.5 (2026-11-11): Specification audit of 2026-11-11 (SPEC-AUDIT-05) — INV-FD-006: a peer export's version satisfies `"^" + V` (F4); INV-FD-011: once an install began, no retry, step-2 failure or restart resumes links before completion (H6, F2); INV-FD-012: an import's offered labels are its peer's `ManifestPeer.residency` (H5) (CCR-FD-008)<br>0.4 (2026-11-08): Round-2 agent review (R4 F1, F3, F5, F9, F10) — INV-FD-003 covers pending kills and every apply path; INV-FD-010 conditional on a wired revocation source and the topology, guard holds stated; INV-FD-011 covers the guarded install and resumption (CCR-FD-003)<br>Earlier revisions: [CHANGES.md](CHANGES.md#bridger-fd-inv) |

---

Properties of `@bridger/federation` that hold for every execution, in the
shape of the core [invariants](../core/invariants.md). Nothing below is
implemented; every **Source** and **Verification** is *(Planned)*, and no
invariant may be cited as evidence until a test that checks it has run
([ADR-BR-035](../core/decisions/035-evidence-from-executed-tests.md)).

## INV-FD-001: Applied manifest revisions never decrease

For one (authority, host), the revision a host applies is never lower than a
revision it has verified before, across restarts.

**Source**: `packages/federation/src/Manifest.ts` *(Planned)* — revision
comparison against the `ManifestStore` highest, written before apply; boot
applies the stored highest.

**Implication**: an old signed manifest cannot be replayed, and a crash cannot
bring back a plugin a kill entry removed.

**Verification** *(Planned)*: checks 4 and 5 of BEH-FD-034; a property test
over generated sequences of issue, deliver, crash and boot.

**Related**: [BEH-FD-004](behaviors/01-host-manifest.md#beh-fd-004-revisions-are-monotonic-and-a-reused-revision-is-refused), [BEH-FD-008](behaviors/01-host-manifest.md#beh-fd-008-a-manifest-is-applied-through-one-attributed-reconcile), [BEH-FD-010](behaviors/02-sync-offline-and-rebootstrap.md#beh-fd-010-boot-applies-the-highest-verified-manifest-else-the-boot-bundle), [ADR-FD-003](decisions/003-monotonic-manifest-revisions.md).

**Check**:

```yaml
predicate: none
scope: The cited federation.ts keeps the highest verified revision per (authority, host), reports a lower revision as stale and a reused revision with different content as equivocation, and seeds the floor after a restart.
evidence:
  - prototypes/host-core/src/federation.ts
status: Prototyped
unchecked: Implemented but not asserted by any test in the cited evidence, there is no property test over issue, deliver, crash and boot sequences, and the write-before-apply ordering and the boot apply of the stored highest are not shown.
```
## INV-FD-002: No unverified manifest is applied

Every manifest that reaches `reconcile` was accepted by the wired
`SignaturePolicy` as received bytes, in this process — a stored copy under
`reverify`, with the acceptance time stored with it, held revocations still
applied — and names this host and authority. A stored copy that fails
re-verification at a re-apply is not reconciled (while the host is stale,
the entries it marked `requiresFresh` are disabled directly, and with a
re-bootstrap marker stored no boot bundle replaces it); a restarted host past the
loader's `maxAge` applies its re-verified copy, but starts none of its
entries that needs a new acceptance until a fresh revocation set arrives
([BEH-FD-002](behaviors/01-host-manifest.md#beh-fd-002-the-signed-bytes-are-verified-before-they-are-decoded)).

**Source**: `packages/federation/src/Manifest.ts` *(Planned)* — verify, then
decode, then bind; the decoded type is produced only by the verifying path.

**Implication**: neither a forged manifest nor a locally edited stored copy
changes what the host runs.

**Verification** *(Planned)*: checks 1–3 and 33 of BEH-FD-034; a type-level test
that `Manifest.toDesired` accepts only the verified type.

**Related**: [BEH-FD-001](behaviors/01-host-manifest.md#beh-fd-001-a-host-manifest-is-data-with-a-fixed-schema), [BEH-FD-002](behaviors/01-host-manifest.md#beh-fd-002-the-signed-bytes-are-verified-before-they-are-decoded), [BEH-FD-003](behaviors/01-host-manifest.md#beh-fd-003-a-manifest-is-for-one-host-from-one-authority), [ADR-FD-004](decisions/004-signatures-delegated-to-loader.md).

**Check**:

```yaml
predicate: none
scope: Planned only, so no prototype code or test checks it that every applied manifest was verified as received bytes and names this host and authority.
evidence: none
status: Planned
unchecked: The whole claim, including reverify of stored copies, the stale and re-bootstrap cases and the no-new-acceptance restart case, has no prototype check.
```
## INV-FD-003: A killed plugin is never in a desired list

No desired list handed to `reconcile` contains an entry matching a kill entry
of the applied manifest, a pending kill of a newer verified manifest not yet
applied in full, or a digest revoked by the newest released revocation set,
whatever the local patches and whichever apply — full, kill-only, freshness
re-apply, retry or boot — builds it.

**Source**: `packages/federation/src/Manifest.ts` *(Planned)* — kill filter
applied after the overlay, not overridable.

**Implication**: the kill switch cannot be undone locally. This is a property
of the desired list, not of the running host: a killed plugin whose removal
was refused for a transient reason keeps running until a later sync removes
it, and is reported `kill-pending` in `Federation.Status` until it is no
longer installed ([BEH-FD-008](behaviors/01-host-manifest.md#beh-fd-008-a-manifest-is-applied-through-one-attributed-reconcile)).

**Verification** *(Planned)*: checks 8, 9, 28, 34, 40 and 48 of BEH-FD-034; a
property test over generated manifests and patches.

**Related**: [BEH-FD-007](behaviors/01-host-manifest.md#beh-fd-007-a-kill-entry-removes-matching-plugins-at-the-next-apply), [BEH-FD-027](behaviors/04-exports-and-imports.md#beh-fd-027-killed-digests-are-neither-imported-nor-exported).

**Check**:

```yaml
predicate: none
scope: Planned only, so no prototype code or test checks it that no desired list contains a killed or revoked entry.
evidence: none
status: Planned
unchecked: The whole claim has no prototype check, across full, kill-only, freshness, retry and boot applies, local patches and pending kills, and kill-pending reporting for a refused removal.
```
## INV-FD-004: A host always has a defined desired state

At every moment, the federation scope's desired state is the highest verified
manifest, else the boot bundle, else empty — never a partially decoded or
unverified document.

**Source**: `packages/federation/src/Federation.ts` *(Planned)* — boot order
and re-bootstrap keep the applied manifest in force on every failure.

**Implication**: outages of the authority, the store or the snapshot service
leave the host running a known state.

**Verification** *(Planned)*: checks 2, 12 and 16 of BEH-FD-034.

**Related**: [BEH-FD-010](behaviors/02-sync-offline-and-rebootstrap.md#beh-fd-010-boot-applies-the-highest-verified-manifest-else-the-boot-bundle), [BEH-FD-014](behaviors/02-sync-offline-and-rebootstrap.md#beh-fd-014-a-host-too-far-behind-re-bootstraps-from-a-snapshot-outbox-first), [ADR-FD-007](decisions/007-offline-cap-and-rebootstrap.md).

**Check**:

```yaml
predicate: none
scope: Planned only, so no prototype code or test checks it that the desired state is always the highest verified manifest, else the boot bundle, else empty.
evidence: none
status: Planned
unchecked: The whole claim has no prototype check, including behaviour during authority, store or snapshot-service outages and never exposing a partially decoded document.
```
## INV-FD-005: A peer's imports resolve only in the realm named for them

An import proxy for key K at major M from peer P is installed only in the
realm its manifest entry names, by default the peer realm
`peer:P:K@M`, which isolates exactly that key and is never redefined.

**Source**: `packages/federation/src/Import.ts` *(Planned)* — the projection
sets the realm; core decides resolution.

**Implication**: two peers exporting one contract never contend for one
provider slot. This is resolution only, not isolation
([BEH-BR-150](../core/behaviors/17-realms-and-interception.md)).

**Verification** *(Planned)*: checks 21 and 27 of BEH-FD-034.

**Related**: [BEH-FD-022](behaviors/03-links-and-skew-handshake.md#beh-fd-022-each-import-has-its-own-peer-realm), [BEH-FD-026](behaviors/04-exports-and-imports.md#beh-fd-026-an-import-is-a-remote-proxy-plugin-installed-by-reconcile), [ADR-FD-005](decisions/005-peer-realms-and-remote-proxies.md).

**Check**:

```yaml
predicate: none
scope: Planned only, so no prototype code or test checks it that peer imports resolve only in their named realm.
evidence: none
status: Planned
unchecked: The whole claim has no prototype check, neither the default peer realm naming nor two peers exporting one contract without contending for a provider slot.
```
## INV-FD-006: A link uses only versions both ends support

No remote session starts on a link's import endpoints before the offer
exchange has agreed a protocol version inside both ends' windows, both ends
reach the same agreement from the same two offers, and an import's proxy
serves only the major its manifest entry names, from a peer export whose
version satisfies `"^" + V`, V the import's version (core
`Contract.satisfies`: for major ≥ 1, the same major and v ≥ V; for major 0,
the same minor and v ≥ V), and whose methods named on both sides have
schemas that fit (core BEH-BR-228 clause 3b).

**Source**: `packages/federation/src/Handshake.ts` *(Planned)* — a pure
agreement function over both offers and both windows; an import's endpoint
transport opens only for accepted imports.

**Implication**: untested version pairs never run; outside the window the
failure is a typed `IncompatiblePeer` or `IncompatibleContract` (a version outside the
range, or `mismatchedMethods`).

**Verification** *(Planned)*: checks 18, 19, 24 and 31 of BEH-FD-034; a
property test of agreement symmetry over generated offers and windows.

**Related**: [BEH-FD-018](behaviors/03-links-and-skew-handshake.md#beh-fd-018-the-handshake-offer), [BEH-FD-019](behaviors/03-links-and-skew-handshake.md#beh-fd-019-the-federation-protocol-version-highest-common-inside-the-window), [BEH-FD-020](behaviors/03-links-and-skew-handshake.md#beh-fd-020-each-import-names-one-major-and-the-offer-accepts-or-refuses-it), [ADR-FD-006](decisions/006-n-minus-one-skew-window.md).

**Check**:

```yaml
predicate: none
scope: Planned only, so no prototype code or test checks it that a link starts only on an agreed version inside both windows and that import proxies match major, version and schema digests.
evidence: none
status: Planned
unchecked: The whole claim has no prototype check, including agreement symmetry, the Contract.satisfies rule and the typed IncompatiblePeer and IncompatibleContract failures.
```
## INV-FD-007: Stale epochs and stale fences are refused at the boundary

A reply or offer carrying a previous session's epoch, or a fence token lower
than the highest the importer has seen for that (key, scope), is never
delivered to a consumer.

**Source**: remote companion epoch check
([INV-RM-004](../remote/invariants.md#inv-rm-004-a-stale-epoch-is-refused-at-the-boundary));
`packages/federation/src/Fence.ts` *(Planned)* — highest-token table kept in
the `ManifestStore`; offers checked against it, and the endpoints of a
superseded fence closed before a higher token is recorded.

**Implication**: a deposed owner's answers do not reach an importer once
that importer knows of the deposition (split-brain on exports). It does not
stop the deposed owner from acting for importers that do not know yet;
single-writer effects check the fence where they land (application).

**Verification** *(Planned)*: checks 20 and 23 of BEH-FD-034.

**Related**: [BEH-FD-021](behaviors/03-links-and-skew-handshake.md#beh-fd-021-a-partition-makes-imports-wait-a-new-session-gets-a-new-epoch), [BEH-FD-028](behaviors/04-exports-and-imports.md#beh-fd-028-a-single-owner-export-carries-a-fence), [BEH-FD-029](behaviors/04-exports-and-imports.md#beh-fd-029-importers-refuse-stale-fences-and-stop-on-equal-ones), [BEH-FD-031](behaviors/04-exports-and-imports.md#beh-fd-031-an-export-withdrawn-or-moved-is-refused-at-once), [ADR-FD-008](decisions/008-fenced-single-owner-exports.md).

**Check**:

```yaml
predicate: none
scope: Planned only, so no prototype code or test checks it that stale epochs and stale fence tokens are refused at the boundary.
evidence: none
status: Planned
unchecked: The whole claim has no prototype check for epochs or fences, and by design it does not stop a deposed owner acting for importers that do not yet know of the deposition.
```
## INV-FD-008: No host transition waits on the network

No build, finalizer or host transition of any plugin waits for the authority,
a peer, the signature policy's network dependencies, or a link.

**Source**: `packages/federation/src/Federation.ts` *(Planned)* — build reads
the store only; sync, apply and links run in `Plugin.Runtime.background`
fibers. Restates
[INV-RM-002](../remote/invariants.md#inv-rm-002-no-lifecycle-step-waits-on-a-peer)
per federated host.

**Implication**: a dead WAN never holds a host in `starting` or `stopping`.

**Verification** *(Planned)*: check 12 of BEH-FD-034 with the authority and
every peer partitioned.

**Related**: [BEH-FD-008](behaviors/01-host-manifest.md#beh-fd-008-a-manifest-is-applied-through-one-attributed-reconcile), [BEH-FD-009](behaviors/02-sync-offline-and-rebootstrap.md#beh-fd-009-the-federation-plugin-and-a-build-that-never-waits-on-the-network), [BEH-FD-017](behaviors/03-links-and-skew-handshake.md#beh-fd-017-the-manifest-names-the-links), [BEH-FD-024](behaviors/03-links-and-skew-handshake.md#beh-fd-024-applying-a-manifest-changes-links-in-a-fixed-order), [ADR-FD-001](decisions/001-federation-is-a-companion-over-reconcile.md).

**Check**:

```yaml
predicate: none
scope: Planned only, so no prototype code or test checks it that no host transition waits on the authority, a peer or a link.
evidence: none
status: Planned
unchecked: The whole claim has no prototype check, a partitioned authority and peers are never run against build, finalizer and transition timing, so this timing property is unverified.
```
## INV-FD-009: Staleness and the offline cap are never silent

Every transition to `stale`, `offline-capped` or `clock-skew`, and every
refused or equivocating manifest, is visible in `Federation.Status` and its
event stream.

**Source**: `packages/federation/src/Freshness.ts` *(Planned)*.

**Implication**: an operator can tell a host running on old instructions from
one that is current.

**Verification** *(Planned)*: checks 14, 15 and 17 of BEH-FD-034.

**Related**: [BEH-FD-012](behaviors/02-sync-offline-and-rebootstrap.md#beh-fd-012-freshness-and-plugins-that-require-a-fresh-manifest), [BEH-FD-013](behaviors/02-sync-offline-and-rebootstrap.md#beh-fd-013-the-offline-cap), [BEH-FD-015](behaviors/02-sync-offline-and-rebootstrap.md#beh-fd-015-federationstatus-reports-what-the-host-follows), [BEH-FD-016](behaviors/02-sync-offline-and-rebootstrap.md#beh-fd-016-time-comes-from-clock-and-a-clock-that-went-backwards-is-stale).

**Check**:

```yaml
predicate: none
scope: Planned only, so no prototype code or test checks it that staleness, the offline cap, clock skew and refused or equivocating manifests are visible in Federation.Status and its events.
evidence: none
status: Planned
unchecked: The whole claim has no prototype check of Status or event visibility for stale, offline-capped and clock-skew transitions.
```
## INV-FD-010: A kill never waits on a manifest apply, the offline cap or a re-bootstrap

Given a wired `RevocationSource` with a trust root (not the loader's
constant source), a revocation list with a greater revision that the source
accepts — from the application's feed or from a `kill` frame on any link,
in any state that has links — leads to a `disable` of every owned plugin it
revokes without waiting for a sync, a manifest or a re-bootstrap, unless the
blast-radius guard holds the revision, which is then reported `kill-held`;
the kill entries of a newer verified manifest are applied by a kill-only
apply while a re-bootstrap is pending, and stay applied until a full apply
of that revision; when the last applied manifest fails re-verification at a
re-apply, they act by a `disable` of each owned plugin they match
([BEH-FD-048](behaviors/06-kill-path-placement-and-skew.md#beh-fd-048-pending-kills-the-last-applied-manifest-and-the-re-bootstrap-marker-are-kept-in-the-store)).

**Source**: `packages/federation/src/Revocation.ts` *(Planned)*.

**Implication**: contradiction X10 of the recheck of 2026-11-08 is closed: a
host past its offline cap, or stuck before a snapshot, still loses a revoked
plugin, provided a list reaches it — through its `RevocationSource` feed, or
over a link of the applied manifest's topology. An `unprovisioned` host has
no links. A gate refusal or drain timeout still delays it, reported as
`kill-pending`.

**Verification** *(Planned)*: checks 32–35, 40 and 41 of BEH-FD-034.

**Related**: [BEH-FD-041](behaviors/06-kill-path-placement-and-skew.md#beh-fd-041-revocation-lists-travel-on-their-own-channel-and-are-verified-as-signed-statements), [BEH-FD-042](behaviors/06-kill-path-placement-and-skew.md#beh-fd-042-a-revocation-list-is-applied-at-once-before-re-bootstrap-and-before-any-manifest), [BEH-FD-043](behaviors/06-kill-path-placement-and-skew.md#beh-fd-043-revocation-lists-are-relayed-on-links), [ADR-FD-009](decisions/009-revocation-travels-apart-from-desired-state.md).

**Check**:

```yaml
predicate: none
scope: Planned only, so no prototype code or test checks it that a verified revocation disables owned plugins without waiting for a sync, a manifest, the offline cap or a re-bootstrap.
evidence: none
status: Planned
unchecked: The whole claim has no prototype check, including the blast-radius kill-held case, kill-only apply during a pending re-bootstrap and the re-verification failure path.
```
## INV-FD-011: A re-bootstrap never replaces state while local facts are neither pushed nor kept

No `Rebootstrap.fetch` or `install` runs unless `RebootstrapOutbox.settle`
succeeded in the same re-bootstrap, or the application wired
`outbox: "none"` explicitly; `install` runs only through the
settlement's guarded `install`, and once an install has begun
(the marker's `installAttempted`), no retry, step-2 failure or restart of
that re-bootstrap resumes links before it completes: it resumes from the
persisted marker with links suspended, and only the `delivery-only` links of
the delivery imports open, for step 1.

**Source**: `packages/federation/src/Sync.ts` *(Planned)*.

**Implication**: facts recorded offline survive a re-bootstrap; a host that
cannot push or keep them stays on its last state, reported
`rebootstrap-blocked`.

**Verification** *(Planned)*: checks 16, 36, 42, 43 and 47 of BEH-FD-034.

**Related**: [BEH-FD-014](behaviors/02-sync-offline-and-rebootstrap.md#beh-fd-014-a-host-too-far-behind-re-bootstraps-from-a-snapshot-outbox-first), [BEH-FD-044](behaviors/06-kill-path-placement-and-skew.md#beh-fd-044-re-bootstrap-pushes-or-keeps-the-outbox-before-it-touches-the-snapshot), [ADR-FD-007](decisions/007-offline-cap-and-rebootstrap.md).

**Check**:

```yaml
predicate: none
scope: Planned only, so no prototype code or test checks it that a re-bootstrap never replaces state until local facts are settled by the outbox or explicitly waived.
evidence: none
status: Planned
unchecked: The whole claim has no prototype check, including the settle-then-install ordering, resume from the persisted marker with links suspended and the rebootstrap-blocked report.
```
## INV-FD-012: No import or export runs over a route that does not offer its residency label

An import or export with a `residency` label is opened or served only over a
route whose offered labels the `PlacementPolicy` accepts for it; an import's
offered labels are its peer's `ManifestPeer.residency`, known before any link
is dialled.

**Source**: `packages/federation/src/Placement.ts` *(Planned)*.

**Implication**: a comparison of the authority's and operator's strings, not
evidence of where a peer runs ([RSK-RM-014](../remote/risks.md#rsk-rm-014)).

**Verification** *(Planned)*: check 37 of BEH-FD-034.

**Related**: [BEH-FD-045](behaviors/06-kill-path-placement-and-skew.md#beh-fd-045-imports-and-exports-are-refused-on-a-route-that-does-not-offer-their-residency-label), [ADR-RM-010](../remote/decisions/010-placement-labels-compared-at-the-boundary.md).

**Check**:

```yaml
predicate: none
scope: Planned only, so no prototype code or test checks it that imports and exports run only over routes offering their residency label.
evidence: none
status: Planned
unchecked: The whole claim has no prototype check, and by design it compares labels as strings and says nothing about where a peer actually runs.
```
