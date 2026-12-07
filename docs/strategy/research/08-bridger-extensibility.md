# 08. What Bridger actually offers for extensibility, dimension by dimension

Reviewer: independent technical reviewer (read-only). Date: 2026-12-06.
Repository: `/Users/mohammadalmechkor/Projects/Perso/Bridger`, branch `spec/effect-ui`, head `7f7b5c8`. No repository file was changed.

Purpose: test the founders' claim that "traditional ERPs (SAP, Odoo, Sage…) are rigid compared to Bridger" against what the repository specifies and what it has built. Facts about the ERPs are another agent's job. Where this report compares with them, the statement is general knowledge and is marked *(unverified here)*.

## 0. How to read the STATUS labels

| Label | Meaning |
|---|---|
| **SPECIFIED ONLY** | Normative text (BEH/INV/ADR) or an ERP design proposal exists. No code names it. |
| **PROTOTYPED** | Code in the throwaway prototype `prototypes/host-core` (or the `spikes/`) exercises it, and test files are named. The project says itself that the prototype "is not the implementation and evidences no requirement" (`prototypes/host-core/RESULTS.md`, CCR-BR-004). |
| **IMPLEMENTED** | Product code. **None exists for any dimension.** There is no `packages/` directory, and `references/core/roadmap.md` says: "No product package, no product test and no example exists. Every decision is Proposed." |

### What I verified myself

- `cd prototypes/host-core && npx vitest run` on 2026-12-06: **142 test files, 996 tests, all passing, 35 s.** This matches the previous audit (`docs/strategy/research/05-internal-audit.md` §1.2).
- `src/` is 11,983 lines. `src/host.ts` is 3,400 lines, although `RESULTS.md` still says "about 1,700".
- Generated coverage table `references/core/appendices/correspondence.md`. Out of the defined behaviours, the prototype names: core BEH-BR 244 of 327, federation BEH-FD 26 of 42, kit BEH-KT 24 of 45, loader BEH-LD 20 of 71, remote BEH-RM 19 of 64, audit-chain BEH-AC 14 of 40, entitlement BEH-EN 7 of 32, keyring BEH-KR 5 of 24, durable-bus BEH-DB 3 of 56, event-store BEH-ES 2 of 40, sequence BEH-SQ 1 of 20, command BEH-CM 1 of 37, agent BEH-AG 1 of 36, MCP BEH-MC 0 of 26, gxp BEH-GX 17 of 179.
  - Caveat on that table: it counts behaviour IDs named in code. Many core tests cite acceptance-check numbers instead ("check 9", "check 27"), so some rows marked "Specified" are in fact exercised. It does not work the other way: a row marked "Tested" is not proof that the rule holds.
- I grepped `src/` and `test/` for event upcasters and data or schema migrations and found **none**.
- I checked the previous audit's main structural claims against the sources: hub-and-spoke federation (ADR-FD-002), Apotheka countersigning (ERP-APOTHEKA-DECISIONS D9), the hub (D12), the archived Effect UI snapshot, and no product code. All hold.

### The design's own honesty rules

Core states plainly what it does not do (overview "Core exclusions", ADR-BR-027): no fetching, verifying or sandboxing of plugin code; no database, tenant or migration interface; no compensation of external effects; no isolation. Realms and interceptions "are not isolation boundaries", and principals, grants and access policy are "policy among trusted code, not enforcement against hostile code". Every companion README begins with `implementation: absent` and an honest-claims section. The ERP documents (`docs/ERP-*.md`) all carry the banner "example application, not normative", and the ERP index says Implementation: **None**.

---

## D1. Unit of extension and how it is declared

**What Bridger specifies.**
- **Core plugin.** The unit is a plugin: an inert, declarative record (`Plugin.define`) with an `id`, `requires` and `provides` tuples of service keys, and a `build` that is an ordinary Effect `Layer`. The compiler checks the Layer against the declared keys (BEH-BR-001–008; ADR-BR-002).
- **Versioned contracts.** A service key can be a versioned contract (`Contract.make`): the major is part of the `ServiceId`, ranges sit in `requires`, and per-method Schema descriptions are reduced to digests (BEH-BR-225–234; ADR-BR-040; INV-BR-031).
- **Manifest.** A manifest (`PluginManifest`) holds the resolution fields plus publisher, capability and egress declarations, and can be read without running any code (BEH-BR-241–249; ADR-BR-041; INV-BR-032, INV-BR-034). `engines["@bridger/core"]` is checked, and a mismatch fails with `IncompatibleEngine`.
- **One provider per key per realm** (INV-BR-001; ADR-BR-003). Alternatives side by side go through a `ContributionRegistry` plus a `Selector` (BEH-BR-307).
- **ERP layer.** The unit is a **module**: `Module.define` with `dependsOn` semver ranges, models, extensions, migrations, UI, commands and access. One Bridger plugin is created per dependency closure, with id `erp.module/<id>@<closureDigest12>` (ERP-RUNTIME §2–3; Apotheka D7).

**Citations:** `references/core/behaviors/01-plugin-definition.md`, `26-versioned-contracts.md`, `27-manifest-and-lazy-activation.md`; `docs/ERP-RUNTIME.md` §2–4; `docs/ERP-MODELS.md` §2; `docs/ERP-DISTRIBUTION.md` §3.

**STATUS:**
- Core definition, contracts and manifest: **PROTOTYPED**, in `lifecycle.test.ts`, `p7-contracts.test.ts` (check 59: range grammar), `r1-schema-digest.test.ts`, `dx-manifest.test.ts` and `p7-lazy.test.ts`.
- Kit `definePlugin` facade: PROTOTYPED slice (`src/kit.ts`, `dx-kit.test.ts`).
- ERP `Module.define`: **SPECIFIED ONLY.**

**Honest caveat.**
- Core checks only two consequences of the "add-only within a major" rules: method names and the major in the `ServiceId`. Schema diffs are left to the kit (BEH-BR-230).
- Core cannot detect a dependent that calls methods above the lowest version of its range (BEH-BR-230).
- A changed service shape needs a new `ServiceId` (BEH-BR-007).
- Runtime-created service keys for loaded modules are an open item ("to be settled in the loader prototype", ERP-RUNTIME §12 item 3).
- The ERP manifest fields (models, migrations, UI artifacts) still have to be re-expressed over core 27 and the loader (ERP-DISTRIBUTION §12, "open items remain").

---

## D2. Install, uninstall and upgrade (replace) at runtime without a restart; who may do it; the operation gate

**What Bridger specifies.**

The host operations, all available while the host runs, are `install`, `remove`, `replace`, `retry`, `reconfigure`, `restart`, `disable`, `enable`, `reconcile`, `plan` and `wake`:
- install: BEH-BR-017–024
- remove: BEH-BR-041–048
- replace and reactivation: BEH-BR-049–062
- reconcile: core 18
- plan and atomic apply: core 32; ADR-BR-051; INV-BR-048

Operations on one plugin are linearized. A total state × operation table defines every outcome (ADR-BR-012, ADR-BR-013; BEH-BR-065–080; INV-BR-009–011).

**Who may act:**
- Attribution can be required. A missing actor fails with `Unattributed`, and a missing reason with `ReasonRequired` (core 22; ADR-BR-029; INV-BR-025).
- An optional `OperationGate` port can refuse any operator mutation except `shutdown`. It is consulted after validation and before any record. A gate that fails or hangs counts as a refusal, and the gate cannot be bypassed through the host it guards (BEH-BR-217–224).
- System transitions are audited, not gated (BEH-BR-223).
- An audit-degraded latch blocks operator mutations (INV-BR-029).
- A `RefusalList` stops refused digests from starting (BEH-BR-267; INV-BR-050).
- Plugin code that mutates the host is recorded as `onBehalfOf` (BEH-BR-259), and mounting children needs `allowChildren` (BEH-BR-263).

**ERP layer.** A durable Module Manager (`ensure`, `upgrade`, `disable`, `status`, `recover`) keeps a phase journal and recovers from crashes (ERP-DISTRIBUTION §7). Artifacts need approval by an administrator holding `bridger.artifact:approve`, optionally two approvers (§4). Upgrades are staged per tenant: a new closure activation runs beside the old one and the old one is reclaimed by reference count (ERP-RUNTIME §7).

**STATUS:**
- Core lifecycle, legality, reconcile and gate: **PROTOTYPED**, in `lifecycle.test.ts`, `leases.test.ts`, `inflight.test.ts`, `ordering.test.ts`, `p7-lifecycle.test.ts`, `p7-reconcile.test.ts`, `reconcile.test.ts`, `confluence-*.test.ts`, `p7-confluence.test.ts`, `p7-gate.test.ts`, `gxp.test.ts` and `transitions-ledger.test.ts`. All 56 settled cells of the legality table are tested live.
- ERP Module Manager: **SPECIFIED ONLY.**

**Honest caveat.**
- **`replace` is stop-then-start** (ADR-BR-004; BEH-BR-049). Dependents stop and the service is unavailable until the new build is active. Core has no blue-green swap. The `Generation` helper (core 20) and the ERP's side-by-side closure activations are the way to avoid that gap, and both are on paper or in the prototype only.
- State handoff on replace is **in memory only**: "handoff is not persistence" (core 34; BEH-BR-352).
- **Code is never unloaded.** Node cannot unload an ES module, so replaced and revoked code stays resident until the process restarts (BEH-BR-048; BEH-LD-042; ERP-DISTRIBUTION §5, which proposes `maxResidentVersions`). The prototype's `sec-restart-required.test.ts` tests a `restartGate` that refuses installs until a restart. "Without restart" therefore holds per operation, not forever.
- Loading **new code** at runtime needs the unimplemented loader companion. Core only installs definitions already imported.
- "Hot module replacement policy" is **Deferred** (roadmap).

---

## D3. Removal safety

**What Bridger specifies.** "Guarded withdrawal" is the core idea:
- A provider being removed is hidden from new consumers at once (BEH-BR-042).
- Its dependents stop first (BEH-BR-043; INV-BR-005; ADR-BR-038). Their finalizers can still use the provider, whose scope stays open (the "spatial guarantee", BEH-BR-044).
- The provider closes only after its **leases** drain:
  - one scoped-lease primitive (ADR-BR-015; BEH-BR-081–088);
  - drain is bounded (INV-BR-017);
  - `DrainTimeout` parks the operation for an operator to resume or abort (BEH-BR-045, BEH-BR-074);
  - `force` revokes leases with `LeaseRevoked`, and the revocation is audited (BEH-BR-086);
  - a re-entrant wait fails fast with `WouldDeadlock` (BEH-BR-088; INV-BR-016);
  - with no caller waiting, the host revokes at the limit (BEH-BR-095).
- Registry contributions are held and drained the same way (BEH-BR-166–167), and `Generation` publishes and drains atomically (core 20).
- **Data:** core has no data. Removal releases tracked resources only. It "does not reclaim imported code and does not compensate emissions already made" (BEH-BR-048, BEH-BR-161); irreversible effects are marked (BEH-BR-119).

**ERP layer: disabling a module does not delete its data.**
- `disable` publishes a tenant generation without the module, drains the old one with a bound, and "Data, migrations, receipts and audit remain" (ERP-DISTRIBUTION §7).
- Extension tables and their rows are kept on disable (ERP-MODELS §1, §5, §6).
- Deleting data is a separate **contract plan**: preconditions are checked, two approvals are needed, the column or table is soft-retired by rename for 30 days, then hard-dropped (ERP-STORAGE §7a).
- Running workflows are suspended after `workflowDisableGrace` (ERP-RUNTIME §7a rule 5).
- Disabling a module that others depend on fails with `DependentsActive` unless a cascade is requested.

**STATUS:**
- Core withdrawal and leases: **PROTOTYPED**, in `lifecycle.test.ts` (check 1), `leases.test.ts` (checks 2, 3, 12, 18), `ordering.test.ts`, `inflight.test.ts`, `p2.test.ts` (BEH-BR-095), `registry.test.ts`, `r3-cleanup-bounds.test.ts`, `generation.test.ts`, `sec-lease-holders.test.ts` and `children.test.ts`.
- ERP data retention and contract plans: **SPECIFIED ONLY.**

**Honest caveat.**
- This is the hardest part of the spec, and its audit rounds kept finding high-severity issues in it. CCR-BR-036 to CCR-BR-041 (audit rounds 4–9) are almost all about who owns a child's stop, `unmount` deadlocks, take-overs and parked intents.
- Parked operations add operator burden: someone must resume or abort them.
- The ERP retention and destructive-delete design is good, but no DDL planner, storage adapter or Module Manager exists.

---

## D4. Isolation and permissions

**What Bridger specifies.**
- **Default: in process, no isolation.** A realm "is not a security boundary" (BEH-BR-150; ADR-BR-019). Unwired policy changes nothing, and "nothing claims isolation" (BEH-BR-266, BEH-BR-278).
- **Policy seams (core 28–29).** They decide which services and members a plugin receives:
  - a host-minted plugin principal (BEH-BR-257; INV-BR-035);
  - mandatory interceptions that no child or operation can remove, and that also cover `Host.use` (BEH-BR-260–262; INV-BR-036);
  - `AccessPolicy` for the bus, registries and children, including `declaredOnly`, which compares access with the manifest (BEH-BR-264, BEH-BR-268, BEH-BR-269);
  - `CapabilityPolicy` grants that narrow a service to named members and never widen it, can be re-resolved live, and come with a fail-closed `CallLog` (BEH-BR-273–282; INV-BR-038).
- **Out of process: the `@bridger/remote` companion.** A remote plugin is a local proxy (ADR-RM-001). Guests reach only granted contracts under per-call capability tokens (ADR-RM-005; BEH-RM-041–048; INV-RM-007). "Egress is just another granted contract" (`Egress.Http`). Per-principal call, CPU and egress budgets (BEH-RM-066) and residency labels (BEH-RM-068–069; INV-RM-011) are also specified. But "isolation comes from the host process or isolate, never from Bridger" (ADR-RM-006; BEH-RM-053), and an adapter's isolation claims are only negative-conformance evidence (ADR-RM-011; BEH-RM-073).
- **Loader rule.** Only code carrying an accepted signed "first-party" statement is evaluated in process. All other code runs as a remote guest (ADR-LD-005, ADR-LD-008; INV-LD-009).
- **Apotheka D2.** A guest that handles money, personal data or health data runs in a separate OS process or container, never in `@bridger/worker`, which runs in the host's own process.
- **Browser.** Partner UI runs in a sandboxed iframe without `allow-same-origin`, behind a proxy plugin (`SandboxedSlot`, EFFECT-UI-PLUGINS §3.7). "Isolation comes from the browser's iframe sandbox, never from Bridger."

**STATUS:**
- Core policy ports: **PROTOTYPED**, in `p7-capability.test.ts` (check 72), `p7-principal.test.ts` (check 109), `p7-ccr29-policy.test.ts`, `sec-provider-allowlist.test.ts`, `sec-via.test.ts` and `sec-declared-access.test.ts`.
- Remote proxy, tokens and the worker adapter: **PROTOTYPED slice**, in `remoteproxy.test.ts`, `tokens.test.ts`, `sec-token-cap.test.ts`, `callback-wire.test.ts`, `sec-remote-bounds.test.ts` and `sec-isolation.test.ts`. The last only probes whether a worker can `require` `net`, `fs` and similar modules.
- OS-process, container, workerd, Workers for Platforms and Wasm adapters: **SPECIFIED ONLY.** None is built.
- Partner iframe (`SandboxedSlot`): **SPECIFIED ONLY.** The boundary test covers first-party slots.

**Honest caveat.**
- Every permission mechanism is attribution and policy **among trusted code**. A hostile in-process plugin can defeat any in-process check (BEH-LD-041).
- Real containment depends on adapters and deployment work that do not exist. The readiness spikes list "No sandbox" as must-fix item 4 (`spikes/FINDINGS.md`).
- Network egress control outside the granted-contract model belongs to "the application" (remote overview, responsibility table).
- The approach is honest and well layered, but today it offers no isolation at all.

---

## D5. Extension-point model

**What Bridger specifies.**
- **Services by key**, resolved through `requires` and `provides`.
- **`ContributionRegistry`**: scoped, revisioned, leased contributions, which can be checked against a contract range (core 19, BEH-BR-161–168, BEH-BR-233; INV-BR-049). `Selector` picks one implementation per call (BEH-BR-307).
- **Hook points**: admission, enrich → veto → advise phases, per-hook timeouts and a per-dispatch deadline, breakers per contribution and per plugin, and decision records. Vetoes declared by plugins not yet loaded are woken or decided, never skipped (core 31, BEH-BR-297–312; ADR-BR-046, ADR-BR-050; INV-BR-040–042, INV-BR-046).
- **Typed event bus** with no veto over host operations (core 16, BEH-BR-137–144).
- **Per-consumer interceptions**, set by the application or a realm (BEH-BR-151–152).
- **Children and groups** (core 14) and **optional and reactive dependencies** (`whenAvailable`, core 15).
- **Generic gate with drafts** (core 32).
- **UI**: plugins fill slots and **open their own slots** for others. Props are Schemas, single-winner slots are resolved in the adapter, and teardown uses a hold Layer with a `Closed` handshake (EFFECT-UI-PLUGINS §1–§5; Apotheka D8 lists the first four slots).

**Can a plugin change another plugin's code or models?** Not its code: there is no monkey-patching and no override by load order. A plugin can extend another only through a point the owner opened, or through interceptions the application sets. For **models**, the ERP specifies `Model.extend`:
- Each contributor gets its own extension table, never columns on the base table.
- The API nests fields as `extensions["planning.task"].priority`.
- Constraints are AND-composed, so an extension cannot weaken base authorization or invariants.
- Ownership and field conflicts are rejected.
- Row and revision are shared, and absent values come from an explicit `backfill` (ERP-MODELS §1–§6; ERP-SCHEMA-DESIGN §5).
- Showing a new field in an existing form needs a separate UI view extension.

**STATUS:**
- Registries, hooks, bus, realms, children and optional dependencies: **PROTOTYPED**, in `registry.test.ts`, `r3-broker.test.ts`, `p7-hooks.test.ts`, `p7-ccr29-hooks.test.ts`, `bus.test.ts`, `r4-bus-bounds.test.ts`, `realms.test.ts`, `children.test.ts` and `optional.test.ts`.
- Effect UI slots and teardown: **PROTOTYPED**, in `effect-ui.test.ts` (6 tests) and `effect-ui-boundary.test.ts` (12 tests), on an Effect UI snapshot whose repository was archived on 2026-12-01 and which is not on npm.
- ERP model extension and the UI catalog: **SPECIFIED ONLY.**

**Honest caveat.**
- No ORM exists, and ERP-SCHEMA-DESIGN §6 says Effect Schema "is not an extensible ORM".
- Installing an extension at runtime cannot change compiled TypeScript types; dynamic UI falls back to a metadata renderer (ERP-MODELS §3).
- The "only where the owner opened a point" model is safer but less flexible than the "override any method" inheritance some ERPs allow *(unverified here)*.
- The row-policy compiler for extension fields has three open points (ERP-ACCESS §5). Apotheka D15 forbids row rules until they pass a differential suite.

---

## D6. Safe upgrades across versions

**What Bridger specifies.**
- **Contracts.** Add-only evolution within a major (BEH-BR-230). Compatibility is checked when a pair registers (BEH-BR-228–229). Codecs ignore unknown fields (BEH-BR-231). `consentDiff` shows what an upgrade asks for (BEH-BR-243). The kit's `check` classifies schema diffs and finds a second copy of Effect (BEH-KT-028).
- **Version skew.** One N/N−1 model across every version axis: protocol, wire, contract, event, upcaster chain and formats, with a writers-last rollout for offline fleets (ADR-FD-006; BEH-FD-019–020, BEH-FD-046–047; INV-FD-006).
- **Events.** Upcasters on read, unknown versions parked rather than dropped, and readers deployed before writers (durable-bus BEH-DB-025–032; event-store BEH-ES-006, BEH-ES-027).
- **In-memory state** moves by handoff on replace (core 34).
- **Data migrations:** core has none (ADR-BR-027). The ERP layer specifies:
  - `Migration.createModel` and `Migration.extendModel`;
  - an expand-only DDL planner with a step journal, checksums, resume and drift detection (ERP-STORAGE §7);
  - destructive changes only through a contract plan (§7a);
  - seeds with update policies, `onEnable` hooks and resumable data migrations (ERP-RECORDS §6);
  - `schema.compatible` windows; a contract compatibility check that blocks an upgrade with `DependentContractBroken`; runtime rollback to an older artifact, while "schema is never rolled back by the manager" (ERP-DISTRIBUTION §7, §9).

**STATUS:**
- Contracts, schema digests, the skew handshake and handoff: **PROTOTYPED**, in `p7-contracts.test.ts`, `r1-schema-digest.test.ts`, `contract-check.test.ts`, `handshake.test.ts` and `p7-handoff.test.ts` (3 tests).
- Upcasters: **SPECIFIED ONLY.** No upcaster code exists in the prototype, and BEH-DB-025–030 are not named.
- ERP migrations, planner, seeds and contract plans: **SPECIFIED ONLY.** No prototype of any of it.

**Honest caveat.** Managing data-schema upgrades, which is the hard part of ERP upgrades, exists only as prose in a non-normative example application. The prototype has no database at all. Correct versioning of service contracts is well designed but covers only in-memory calls and wire messages.

---

## D7. Verification before install

**What Bridger specifies (loader companion).**
- A digest over the manifest, the SBOM and every file (ADR-LD-002; BEH-LD-001–008).
- Verify before evaluate, and evaluate exactly the verified bytes (ADR-LD-001; INV-LD-001–002).
- An **N-of-M** threshold over distinct signers, composable by role, with **no default policy** (ADR-LD-003; BEH-LD-017–024; INV-LD-006).
- Trust roots come from the application (BEH-LD-023).
- Signed, monotonic revocation sets covering digests and signers (BEH-LD-025–028, BEH-LD-052).
- A **kill switch** that removes revoked plugins through `Host.remove` and reports what is outside its scope (BEH-LD-029–032; INV-LD-005).
- Revocations feed core's `RefusalList` (BEH-LD-056).
- Federation keeps the kill path separate from desired state (ADR-FD-009; BEH-FD-042; INV-FD-010).

**Kit.** `Conformance.verify` suites are generated from contracts and run cumulatively within a major (ADR-KT-003; BEH-KT-017–024; INV-KT-005). A partner package carries its conformance run (BEH-KT-036), and `countersign` adds a second signer (BEH-KT-032).

**ERP and Apotheka.** Approval, a CycloneDX SBOM and a vulnerability audit gate (ERP-DISTRIBUTION §4, §9). Apotheka D9: a partner package needs the partner's key plus an Apotheka countersignature.

**Mutation testing** is a quality gate on Bridger's own code: Stryker ≥ 80% on `packages/core` (`references/core/process/definitions-of-done.md` row 13; NFR-BR-008). The prototype ran 14 mutations and caught 14 (RESULTS.md P7). It is **not** a check applied to plugins before install.

**STATUS:** **PROTOTYPED slices**:
- `release.test.ts`: pack, publish, double signing, countersign, a revoked signer, Rekor transparency-log entries;
- `sync.test.ts`: "has no default signature policy";
- `authority.test.ts`, `sec-kill-switch.test.ts`, `sec-restart-required.test.ts`, `sec-packages.test.ts`, `sec-digest-closure.test.ts`, `sec-evaluator*.test.ts`;
- `conformance.test.ts` (BEH-KT-017/018/020).

Only 20 of the 71 loader behaviours are named in code.

**Honest caveat.**
- "Verification is provenance, not containment" (BEH-LD-041). A signed malicious plugin runs with process rights unless it is a remote guest in a real sandbox.
- Key custody, the signing service, revocation feeds and the reviewers behind N-of-M are operational work nobody has designed.
- A conformance pass is "never presented as more than it is" (BEH-KT-022).

---

## D8. Failure containment

**What Bridger specifies.**
- **Failure is sticky**: a failed plugin stays failed until someone acts (ADR-BR-005; INV-BR-007; BEH-BR-096).
- Three signals (supervised background fibers, `reportFailure`, health checks) lead to one runtime-failure transition, and dependents are stopped first (ADR-BR-017; BEH-BR-089–095).
- A failing child does not fail its parent (BEH-BR-123).
- Hook-level failures never change plugin state (INV-BR-042), and breakers apply per contribution and per plugin (BEH-BR-304, BEH-BR-310).
- **Remote:** a partition withdraws the session child without failing dependents (INV-RM-005; ADR-RM-002). Every call has a timeout (INV-RM-003). Unknown outcomes are reported and never retried (ADR-RM-008).
- **Restart policy:** retry happens only on request (BEH-BR-056). "Automatic retry of failed plugins" is **explicitly not planned** (roadmap).
- **ERP:** a module that fails at runtime is removed, with its dependents, from affected tenant generations, and the other modules keep serving (ERP-RUNTIME §7, §7a).

**STATUS:**
- Core: **PROTOTYPED**, in `p2.test.ts` (check 5, BEH-BR-090/091/092/095/096), `lifecycle.test.ts` (check 10), `children.test.ts`, `p7-hooks.test.ts` and `remoteproxy.test.ts` (partition, hold mode).
- ERP coordinator: **SPECIFIED ONLY.**

**Honest caveat.**
- In process, a plugin can still take the whole process down: a synchronous infinite loop, memory exhaustion, `process.exit`, a native crash. Effect fibers are cooperative, and there are no CPU or memory limits in process.
- Containment of that kind needs out-of-process guests (D4), which are not built.
- Sticky failure with no auto-restart is a deliberate choice for auditability. It also means lower unattended availability unless an operator or automation acts.

---

## D9. Audit

**What Bridger specifies.**
- **Attribution.** Actor, reason and correlation on every lifecycle mutation (core 22; ADR-BR-029; BEH-BR-185 onward).
- **AuditSink port.** One `requested` and one terminal record per mutating call (INV-BR-022), a contiguous `auditSeq` per host (INV-BR-023; ADR-BR-037), an audit-failure latch (ADR-BR-031; INV-BR-029), and no configuration values in records (ADR-BR-033; INV-BR-028).
- `verifyAuditSequence` checks gaps and duplicates, explicitly "not tamper evidence".
- `onBehalfOf` and `via` on records (BEH-BR-259, BEH-BR-282), a call log (BEH-BR-276–280) and hook decision records (BEH-BR-305).
- **The gate as the e-signature seam** (BEH-BR-224), completed by the gxp companion.
- **audit-chain companion:**
  - a `HashChainSink` wrapping the AuditSink (BEH-AC-001–008);
  - Merkle-root anchors published off the write path (BEH-AC-009–016);
  - a pure `verifyChain` and inclusion proofs (BEH-AC-017–024);
  - a generic `ChainSink<R>` (BEH-AC-025–032);
  - offline verification bundles (BEH-AC-033–040).

  It is "detection only", and the package "ships no production anchor" (BEH-AC-023).
- **ERP.** Business audit records carry the qualified changed fields, the command identity and the registry generation (ERP-MODELS §4; ERP-STORAGE §11).

**STATUS:**
- Core GxP hooks: **PROTOTYPED** (phase P3), in `gxp.test.ts`, `ccr14.test.ts`, `sec-audit-message.test.ts` and `sec-audit-permanent.test.ts`.
- audit-chain: **PROTOTYPED slice**, in `audit-chain.test.ts`, `verify-chain.test.ts` (tamper, break, anchor and inclusion-proof cases) and `sec-chain-gate.test.ts`, `sec-chain-recordid.test.ts`, `sec-chain-sink.test.ts`; 14 of 40 BEH-AC named.
- gxp: 17 of 179 named.

**Honest caveat.**
- Core audit covers changes to the **plugin set**, not business data.
- Core "does not authenticate, store, retain or protect audit records" (ADR-BR-027).
- The readiness spikes found that today's sibling audit tables are rewritable (must-fix item 9).
- This is one of the most mature and distinctive parts of the design, still only a prototype.

---

## D10. Across organizations

**Can a wholesaler's extension run in a pharmacy host?** Yes, in the design.
- The partner writes plain `async` code against a generated Promise SDK (ADR-KT-004; BEH-KT-033–040).
- It is signed by the partner and countersigned by Apotheka (D9), verified by the loader, and run as a remote guest outside the host's runtime (ADR-LD-005).
- It runs in a separate OS process or container because it handles money or data (D2).
- It reaches only the contracts it is granted, with egress as a granted contract (ADR-RM-005).
- The core spec's own example is a `wholesalers` `ContributionRegistry` with `placeOrder` and a per-branch `Selector` (core 26 example, around line 800; core 31 example, around line 1032). The UI mock lists wholesaler connector cards (`prototypes/apotheka-ui-PROTOTYPE/`).
- **But no "Wholesaler API v1" contract is written anywhere** (confirmed: "wholesaler" appears in the specs only in those two code examples and the risk assessment).

**How do two hosts of different organizations connect?** Through `@bridger/federation` links (exports and imports as remote proxies, each peer in its own realm; BEH-FD-017–030; ADR-FD-005). But:
- **ADR-FD-002: "Each host follows exactly one authority."** Topology, peers, exports and imports are part of the manifest that authority signs. Gossip and site consensus were rejected.
- A peer is only `{ id, address, protocol, residency }` (`ManifestPeer`, federation behaviour 01).
- "The package MUST NOT authenticate a peer": authentication is the transport's (BEH-FD-023, federation behaviour 03; ADR-FD-005). A peer's reported digests are "claims", and "the peer's own authority kills the digest on the peer" (federation behaviour 04).
- Identity claims cross only when `disclose` is listed (BEH-FD-026; INV-RM-012).
- The durable bus has "an authority" order and re-check events. The sequence companion verifies series "at the authority".
- The federation overview's target topology is "a cloud service, a shop hub, a fleet of terminals", and Apotheka D12 names "the hub".

**Is trust between independent organizations (pharmacy and wholesaler) specified?** **No.** Nothing specifies:
- how two independent authorities recognize each other;
- how keys and trust roots are exchanged or rotated across the boundary;
- who governs a shared contract's versions;
- how a revocation by one organization reaches the other;
- data-processing or residency agreements;
- dispute and audit evidence exchange between organizations.

Technically, two authorities could each list the other's host as a peer, with mutual TLS supplied by the application, but this is not designed. The model is hub and spoke with Apotheka as curator. The previous audit's reading (§2.2) is correct.

**STATUS:**
- Single-authority federation: **PROTOTYPED slice**, in `federation.test.ts`, `links.test.ts`, `handshake.test.ts`, `authority.test.ts` (HMAC-signed manifests over TCP and TLS, per-host tokens), `fedplugin.test.ts`, `testfederation.test.ts` and `federation-durable.test.ts`.
- Partner guest via the Promise SDK: PROTOTYPED slice (`sdk.test.ts`, `guest-session.test.ts`, `typed-client.test.ts`).
- Cross-organization trust: **NOT SPECIFIED.**

**Honest caveat.** This dimension carries the pitch ("interoperability without a middleman"), and it is the least specified. Bridger as designed is a curated platform with an authority, not a peer network of equals.

---

## D11. Offline and on-premises operation

**What Bridger specifies.**
- **Federation:**
  - boot on the highest verified manifest, else the boot bundle (BEH-FD-010);
  - an offline cap (BEH-FD-013; ADR-FD-007; INV-FD-009);
  - re-bootstrap from a snapshot after pushing the outbox first (BEH-FD-014; INV-FD-011);
  - "no host transition waits on the network" (INV-FD-008);
  - kills are applied even when offline or stale (INV-FD-010).
- **Local-first data:**
  - durable-bus transactional outbox and deduplicating inbox (INV-DB-001–006);
  - event-store "facts never rejected" for offline sales (BEH-ES-013, BEH-ES-015, BEH-ES-030);
  - sequence numbering per origin and per incarnation, verified at the authority (BEH-SQ-009–012);
  - keyring field encryption and shredding.
- **ERP layer:** server CRUD with "row as truth". It is explicitly "not the domain layer for local-first systems" (banner on every ERP document). The browser's offline queue lives "in tab memory only" (ERP-BROWSER §10, item 4).
- **Apotheka D4:** central numbering on a pharmacy server with terminals on the LAN, and "revisit with `@bridger/sequence` only when Apotheka moves to local-first".

**STATUS:**
- Federation offline and re-bootstrap: **PROTOTYPED slice**, in `sync.test.ts`, `rebootstrap.test.ts`, `federation.test.ts` (cap) and `federation-durable.test.ts`.
- Event-store, sequence and durable-bus: tiny prototype slices (`sec-eventstore.test.ts`, `sec-sequence.test.ts`, `sec-durablebus.test.ts`, `h3h6-scenarios.test.ts`), with 2 of 40, 1 of 20 and 3 of 56 behaviours named.
- ERP and Apotheka on-site box: **SPECIFIED ONLY**, with no hardware, installer, backup or update design.

**Honest caveat.**
- Two architectures coexist: local-first companions and a server-CRUD ERP. Neither is committed for v1.
- A single on-site server makes internet outages harmless without any federation. Most of the offline machinery is beyond what a one-site pharmacy needs.

---

## D12. Ecosystem

**Facts.**
- **Zero** third-party plugins and **zero** published packages. There is no `packages/`, nothing under `@bridger/*` on npm, and the roadmap says no product package exists.
- The only "plugins" are prototype test fixtures, cards in the static Apotheka UI mock (`prototypes/apotheka-ui-PROTOTYPE/`, which has a marketplace screen) and the illustrative root HTML pages, which are untracked.
- The building block for a marketplace is specified: a catalog of signed manifests that can be listed without loading code (loader BEH-LD-033–040; core BEH-BR-249 "discovery without code"; ADR-BR-041 says "a gate, a marketplace and a reviewer must reach the same answer"). Marketplace rules (review, ranking, pricing) are "the application's" (loader overview; BEH-LD-033 note).

**STATUS:**
- Ecosystem: none.
- Catalog: **SPECIFIED ONLY**, plus prototype `src/catalog.ts`.
- Marketplace service: not specified.

**Honest caveat.** Mainstream ERPs have app stores with thousands of listings *(unverified here; see the other agent)*. Bridger's ecosystem is zero today, and its one partner-facing toolchain (kit, Promise SDK, remote) is unimplemented.

---

## D13. Cost and skill to build a plugin

**What Bridger specifies.**
- **First-party, in-process plugins** are Effect v4 code: `Layer`, `Context.Service`, `Schema`, scopes and fibers.
  - ADR-BR-002 says "Effect is the substrate, not a dependency to hide".
  - The kit's `definePlugin` facade removes the casts the raw API needed. Kit appendix A counts the prototype's test casts and removes all but one under the facade's design.
  - Also specified: `PluginTest` and `it.plugin`, the `bridger` CLI (`create`, `dev`, `test`, `check`, `pack`, `publish`, `countersign`, `verify-chain`, `inspect`), a read-only devtools inspector and an error catalog (BEH-KT-001–056).
- **Partners** never touch Effect. They write `async` handlers over plain data against a **generated Promise SDK**, and they always run out of process (ADR-KT-004; INV-KT-006).
- **Typed contracts are a good fit for AI-assisted authoring:**
  - every boundary is a Schema with digests;
  - the command companion projects commands to JSON Schema;
  - conformance suites are generated from the contract;
  - `kit check` flags breaking changes.

  The MCP and agent companions add tool exposure with taint and provenance.
- **Guides exist:** `docs/guides/plugin-author-guide.md`, `partner-sdk-guide.md` and `bridger-in-5-minutes.md`.
- **ERP modules** add `Module.define`, `Model.extend`, migrations and `Access.*` over qadi.

**STATUS:**
- Kit, SDK and CLI: **PROTOTYPED slices** (`src/kit.ts`, `sdk.ts`, `cli.ts`, `plugin-test.ts`), in `dx-kit.test.ts`, `sdk.test.ts` (golden generated module), `cli.test.ts`, `plugin-test.test.ts`, `typed-client.test.ts`, `dx-doc-typecheck.test.ts` and `dx-error-catalog.test.ts`.
- MCP: 0 of 26 behaviours named. Agent: 1 of 36. Command: 1 of 37.
- ERP authoring API: **SPECIFIED ONLY**, and ERP examples are "not type-checked".

**Honest caveat.**
- Effect is a niche paradigm. A first-party module developer must master Layers, scopes, leases and the lifecycle rules.
- The Promise SDK makes partners easier to bring in, but every partner then needs a remote transport plus a separate process or container (D2). That raises run cost and operational complexity.
- The UI layer depends on an archived, unpublished Effect UI snapshot.
- Three Effect versions and two command APIs had to be reconciled on paper (Apotheka D3, D13).

---

## 13. Overall assessment

### Where Bridger's design is genuinely more dynamic or safer than mainstream ERP extension models

These are comparisons of the design, not the product. ERP facts are general knowledge *(unverified here)*.

1. **Guarded withdrawal with leases (D3).** Bridger specifies:
   - dependents stopped first;
   - providers usable from dependents' finalizers;
   - bounded lease drain with explicit, audited force;
   - parked intents on timeout;
   - fail-fast `WouldDeadlock`;
   - a total state × operation table.

   This precise contract for removing code under live calls is rare. Mainstream ERP module systems typically install or uninstall under a server or registry reload, or behind maintenance windows, rather than with per-call drain semantics *(unverified here)*. This is Bridger's most original asset, and it is prototyped with live tests of all 56 settled cells of the table.
2. **Verify before evaluate, N-of-M with no permissive default, signed monotonic revocation, a kill switch (D7).** This is stronger supply-chain hygiene than typical ERP add-on stores, which rely on store review plus publisher certificates *(unverified here)*. The SBOM is part of the digest, and transparency-log entries are verifiable in the prototype.
3. **Tamper-evident audit of the extension lifecycle (D9).** Every install, removal or replacement is attributed, gated and sequenced, and can be hash-chained with external anchors. ERPs usually audit business data. Auditing who changed the installed code, and when, is less common at this granularity *(unverified here)*.
4. **Explicit failure semantics (D8).** Sticky failure, one failure transition, hook breakers, and partition handling that withdraws a provider instead of failing its dependents. All of it is clearly specified and prototyped.
5. **Contract-checked extension points and the "owner opens the slot" rule (D5),** in both server and UI. Data-model extension through separate tables per contributor, with restrictions that compose and never replace, avoids the classic failure where one add-on's override breaks another.
6. **Disable never deletes data (D3, ERP).** This is safer than ERPs whose uninstall drops the module's tables *(unverified here; Odoo is commonly cited)*. Deletion is a separate two-approval plan with a 30-day soft retire.

### Where it is roughly equal (as designed)

- **Per-tenant staged upgrades and runtime install** (ERP-RUNTIME §7). Mature SaaS ERPs with extension frameworks also install and upgrade extensions per tenant without a platform restart *(unverified here; for example Dynamics 365 Business Central's extensions, or SAP's activation of ABAP code in a running system)*. "No restart" is not by itself a differentiator against them, only against on-premises products that need a service restart or upgrade window.
- **Declared dependencies with semver ranges, permission tokens, approval workflows, SBOM and vulnerability gates.** Standard practice for curated stores.
- **Model extension by a second module** (`Model.extend`) matches what ERPs already allow (inheritance or table extensions). Bridger's version is safer by construction but not more capable.

### Where it is weaker

- **Data-schema upgrades.** ERPs ship migration frameworks proven on millions of databases *(unverified here)*. Bridger has no migration code, no DDL planner prototype, no upcasters in code, and the ERP layer is "not normative".
- **Isolation.** Today none. Every safety mechanism is policy among trusted code until out-of-process adapters and container deployment exist. The project itself lists "No sandbox" as a must-fix.
- **Hot replacement.** It is stop-then-start with downtime for dependents, and old code is never unloaded, so a restart is eventually required.
- **Ecosystem and tooling.** Zero plugins, zero published packages, no marketplace service, and a niche language paradigm (Effect) for first-party authors. The UI depends on an archived snapshot.
- **Cross-organization interoperability.** Not specified. The design is single-authority hub and spoke, so the "no middleman" claim is not supported.
- **Operational maturity.** No installer, on-site box, backup, update channel, key custody or signing service has been designed.

### The gap between design and shipped reality

| Layer | What exists |
|---|---|
| Core host (lifecycle, leases, legality, failure, policy seams, contracts, hooks, registries, audit hooks) | Detailed Draft spec plus a throwaway prototype: 996 passing tests, mutation-checked. TRL about 4. No package. |
| Companions (loader, remote, federation, audit-chain, kit, entitlement, keyring) | Draft specs plus "minimal" prototype slices of 100–470 lines each. TRL 2–3. |
| Companions (durable-bus, event-store, sequence, command, MCP, agent, gxp) | Draft specs; 0–3 behaviours named in code each, except gxp (17 of 179). TRL about 2. |
| ERP layer (modules, model extension, migrations, Module Manager, row access, UI catalog) | About 5k lines of proposals marked "not normative" and "not type-checked". TRL 1–2. |
| Product, plugins, ecosystem | None. |

**Bottom line.** On removal safety, verification, attribution and failure semantics, Bridger's *design* is more rigorous than common ERP extension models. That is a fair basis for the claim that it is "less rigid" in **how safely** extensions can be swapped at runtime. The design does not support a claim that it is more **capable** or more **open** than SAP, Odoo or Sage today:
- data migrations, isolation, cross-organization trust and the ecosystem are unbuilt or unspecified;
- nothing ships.

The honest version of the claim: *"Bridger is designed so that extensions can be installed, replaced and removed while the system runs, with guarantees about in-flight work, signed provenance and an audited trail. No mainstream ERP specifies that so precisely. It is a prototype, not a product."*
