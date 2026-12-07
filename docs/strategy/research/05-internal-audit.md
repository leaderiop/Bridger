# Bridger / Apotheka: technical due-diligence audit of the repository

Reviewer: independent technical advisor (read-only review). Date: 2026-12-05.
Repository: `/Users/mohammadalmechkor/Projects/Perso/Bridger`, branch `spec/effect-ui`, head `7f7b5c8`.
Method: read the core and companion spec indexes, the ERP and Apotheka documents, the prototype results, the spikes and the root HTML pages. Ran git statistics and line counts. Ran the host-core test suite and type-check. No file in the repository was changed.

Note on sources: anything about Moroccan law, the market or Effect's ecosystem that does not come from the repository is my general knowledge and is marked *(unverified)*.

---

## 0. Verdict in one paragraph

Bridger today is a large, careful and unusually honest **specification** of a plugin runtime for Effect v4, plus a **throwaway prototype** of that runtime with good tests. No product code exists, and the repository says so itself (`implementation: absent`, every document Draft, every decision Proposed). Apotheka, the product, exists only as a **static clickable mock-up** (3,639 lines of browser JS, seed data, no backend, no persistence) and a 67-line decisions note. DawaERP is not mentioned anywhere. No document records a pharmacist interview, a pilot or any customer validation. On "decentralized, no middleman": the design does not claim that. It is explicitly **authority-based, hub-and-spoke**, with Apotheka as the signer and countersigner of partner plugins. Engineering quality is high. Product progress is close to zero. The main risk is not the technology. It is that months of effort have gone into the platform instead of the product.

---

## 1. What actually exists

### 1.1 Numbers

| Item | Measure |
|---|---|
| Repository age | First commit 2026-10-02; 64 days |
| Commits | 230 total; **210 carry `Co-Authored-By: Claude`** (91%) |
| Commit pace | 189 of the 230 commits on a single day (2026-11-22); other active days 2–8 commits |
| Lines inserted (all history) | ~202,000 inserted, ~22,000 deleted |
| Authors | One human (three git identities: `leaderiop`, `Mohammad Almechkor`, `Mohammad AL Mechkor`) |
| Spec markdown (`references/` + `docs/`) | **126,204 lines in 477 files** (references 110,775; docs 15,429) |
| Spec HTML (audits, reports) | ~648 KB more in `docs/*.html` (10 audit reports and fix plans, GxP companion, SpecForge report) |
| Normative statements | 3,693 `REQUIREMENT:` blocks; 1,039 behaviours (BEH) and 172 invariants (INV) across 15 spec trees |
| Change-control ids | 197 distinct CCR ids; 177 distinct ADR ids |
| Product code (`packages/`) | **0 lines.** No product package exists |
| Prototype `host-core` | **11,983 lines src (88 files) + 15,139 lines tests (153 files)** |
| Prototype `effect-v4-api` | 204 lines (23 checks against Effect 4.0.0) |
| Readiness spikes | ~18,900 lines; 70 files, 394 tests (per FINDINGS.md, run 2026-11-14) |
| Apotheka UI mock | 3,639 lines (React 18 from CDN + htm, in-memory state, seed data) |
| Root HTML pages | 4 illustrative pages (50–126 KB each) |
| Ratio spec : prototype src | ~10.5 : 1 (126k md : 12k src). Spec : product code is infinite: there is no product code |

### 1.2 Test run (done for this audit)

`cd prototypes/host-core && npx vitest run`: **142 test files, 996 tests, all passing, 33 s.** `tsc --noEmit`: clean (exit 0). Effect pinned at `4.1.5`. Effect UI comes from a pkg.pr.new snapshot URL (`@effect/ui@9a74c82`). The suite includes fast-check property tests (`test/pbt/`), a model-based confluence test, generated spec↔code correspondence checks and doc-snippet type-checking.

### 1.3 Spec coverage by the prototype (generated table `references/core/appendices/correspondence.md`)

| | Tested | Prototyped only | Specified only |
|---|---|---|---|
| All 15 trees (1,211 BEH + INV rows) | 231 (19%) | 178 (15%) | **802 (66%)** |
| Core `BEH-BR` (327) | 142 (43%) | 102 (31%) | 83 (25%) |
| MCP (26 BEH) / agent (36) / command (37) / sequence (20) / event-store (40) / durable-bus (56) | 0 / 1 / 1 / 1 / 2 / 3 named | | |

The project itself warns that "Tested" here means a prototype test names the id. It is not evidence (CCR-BR-004).

### 1.4 Maturity per component (TRL-like, 1–9)

| Component | What exists | TRL |
|---|---|---|
| `@bridger/core` host (lifecycle, leases, legality, realms, reconcile, generation, test host) | Detailed spec (34 behaviour files) and a prototype `host.ts` of 3,400 lines with most of the ~1k tests | **4**: validated in the lab as a prototype; not a package; never run in a real application |
| Core GxP hooks (actor, AuditSink, gate, sequence) | Spec and prototype tests | 3–4 |
| `audit-chain`, `loader`, `federation`, `remote`, `kit`, `gxp`, `keyring`, `entitlement` | Spec trees (2.5k–16k lines each) and "minimal" prototype slices (100–470 lines each) | 2–3 |
| `command`, `durable-bus`, `event-store`, `sequence`, `mcp`, `agent` | Spec trees; prototype names 0–3 behaviours each | 2 |
| `@bridger/effect-ui` adapter | Prototype, 20 tests on Effect UI's TestHost | 3, on a dependency whose repository was **archived 2026-12-01** and is not on npm |
| ERP layer (records, storage, access, identity, distribution, operations, browser) | ~5k lines of design proposals, marked "not normative", "not type-checked" | 1–2 |
| Effect ecosystem readiness (cluster, SQL, HTTP, MCP, crypto) | 394 characterization tests; 9 must-fix items found | Evidence about the platform, not a Bridger component |
| **Apotheka domain** (stock, sales, dispensing, registers, pricing, recalls, claims, fiscal) | 8-row module-boundary table (proposal); static UI mock | **1–2**: concept and visual mock only |
| **DawaERP integration** | Not in repo. Appears only as a mock plugin card (`wh.dawa`, "Wholesaler API v1") | **0–1** in this repo |
| Customer validation | None recorded | n/a |

---

## 2. Does the architecture match the pitch?

### 2.1 What the pitch claims

"Decentralized software interoperability through installable capabilities… software that can communicate without a middleman, by building extensions… swappability and verification of modules."

### 2.2 What the design actually specifies

**Swappability and verification: strong and real (in the spec).** This is the best-matched part of the pitch.
- Core: install, remove and replace at runtime with guarded withdrawal; versioned contracts with ranges (`Contract.make`, BEH-BR-225+); `ContributionRegistry` plus `Selector` to choose among providers. The spec's own example is a `wholesalers` registry with `placeOrder`, which is exactly the Apotheka use case.
- Loader: content digest over manifest + SBOM + files, verify-before-evaluate, N-of-M signature policy with no permissive default, signed revocation sets, a kill switch.
- Audit chain: hash chain with external anchors, detection only (stated honestly).
- Agent and MCP: taint and provenance on tool calls, plan-first reconcile. All spec only.

**Decentralization: not what the design does.** The specs are explicit and consistent:
- **ADR-FD-002, "The authority is the only source of desired state."** Each host follows exactly one authority, which signs its manifest (which plugins, which peers, which exports and imports). Peer gossip and site consensus were considered and **rejected**. The model is server-authoritative with offline tolerance.
- **Durable bus:** "each node writes intent-level events to an outbox… and **an authority orders and re-checks them**."
- **Sequence:** "verification by an authority."
- **Fenced exports:** "Fences MUST be issued by the authority only."
- **Loader:** trust roots come from the application's configuration. Someone has to operate signing keys and revocation feeds.
- **Apotheka D9:** "partner needs the partner key **plus an Apotheka countersignature**." Apotheka is the gatekeeper for every third-party extension, which is an app-store model.
- **Apotheka D12:** "the **hub** never receives personal fields in clear." A hub exists. The federation overview describes the target topology as "a cloud service, an optional hub per site, a fleet of point-of-sale terminals."
- The UI mock has a **Marketplace**, "Installer pour moi", tiers "first/partner", and "Voir le périmètre certifié". This is a curated store.
- **Cross-organization peering is not specified.** Federation assumes the hosts share one deployment and one authority. Nothing specifies how a wholesaler's host (DawaERP) and a pharmacy's host, run by different organizations with different authorities, trust each other. The pitch's central scenario has no spec.

**Central parts that remain:** (1) a manifest authority per host, (2) Apotheka as signer, countersigner and revocation issuer, (3) a marketplace or catalog of signed manifests, (4) a site or cloud hub that relays revocations and orders events, (5) the pharmacy server, which allocates numbers centrally (D4).

**Honest reframing for investors:** "A verifiable, swappable extension platform with Apotheka as the curator, and pharmacies that keep working offline." That is a defensible product (Shopify-app-store or Odoo-apps for pharmacies). It is not "no middleman." In this design Apotheka **is** the middleman, though a thin and auditable one. The pitch should change, or the cross-organization trust model has to be designed. Given the stage, change the pitch.

### 2.3 Internal inconsistencies

- The ERP documents (row-as-truth, server CRUD, PostgreSQL, Alchemy cloud, multiple replicas) say they are "not the domain layer for local-first systems." The event-store, durable-bus and sequence companions specify local-first. The UI mock shows offline sales numbered per terminal ("Hors ligne : la vente est un fait définitif"). Apotheka D4 then reverses that to central numbering, "revisit… when Apotheka moves to local-first." Two architectures coexist, and neither is committed for v1.
- The UI framework changed three times in about four weeks: React (D8, 2026-11-11), then FoldKit (the root HTML pages), then Effect UI (ADR-KT-006, 2026-12-01). The React and FoldKit adapters were deleted.
- The prototype README says `host.ts` is "about 1,700 lines". It is 3,400.

---

## 3. Fit to the Moroccan pharmacy use case

| Need | Status in repo | Assessment |
|---|---|---|
| **Offline operation** | Strongly specified at platform level (federation offline boot and cap, outbox, offline facts, per-origin series). For Apotheka: a local pharmacy server, with terminals as browsers on the LAN (implied by D4). ERP browser offline queue is "in tab memory only" | The concept is right (a local server makes internet outages harmless). The platform machinery is far more than a 1–3 terminal shop needs. Power cuts, UPS and backup to cloud are not addressed |
| **Low-cost hardware** | Not addressed. ERP-OPERATIONS targets long-lived Node processes, PostgreSQL, a reverse proxy, Alchemy provisioning and replicas | Gap. A typical officine has 1–3 low-end Windows PCs *(unverified)*. Node + PostgreSQL + browser is feasible on a mini-PC, but nobody has designed or tested it |
| **Ease of install and support** | Not addressed. The spec covers signed module installs, journals and crash recovery. Nothing covers an installer, auto-update, remote support or a hardware bundle | Gap, and it decides adoption in this market |
| **Ordonnancier and registers** | D10: `registers` module (append-only `prescription-entry`, `narcotic-entry`, chained by audit-chain); `dispensing` veto (Liste I/II, Tableau B). The mock shows Ordonnancier, Stupéfiants (carnet à souches), Registre de garde, temperature logs | Good instincts. The audit-chain spec fits append-only registers well. **The rules are unverified**: "come from the UI prototype's catalogue, not from a legal source… must be confirmed by a pharmacist" |
| **Insurance (AMO/CNSS/CNOPS, tiers payant, ALD, FSE)** | The mock covers it richly (142 "AMO", 85 "FSE", 35 "CNSS" mentions; reimbursement base vs PPV, rejection relaunch). D10 `claims` module is a "connector guest with granted egress only to the insurer". `bridger-one-plugin.html` shows a `ma.cnss-fse` plugin | Domain awareness is clear. No integration design, no insurer API research, no claim-format spec. Electronic claims depend on what CNSS/CNOPS actually expose *(unverified)* |
| **Wholesaler ordering** | The mock has `wh.dawa`, `wh.atlas`, `wh.sud` connectors to a "Wholesaler API v1", plus a no-API fallback (PDF/e-mail order, BL by CSV or OCR), BL reception and smart-buy. The core spec has the `wholesalers` registry example | This is the clearest expression of the thesis. **No "Wholesaler API v1" contract is written anywhere.** DawaERP's side is not in the repo. The no-API fallback is a smart, realistic touch |
| **Migration from incumbents** | Mock: Sobrus and Winpharm import with shadow mode, Sage 100 Maroc export | Strong commercial instinct (shadow mode lowers switching risk). No importer exists |
| **Moroccan regulation** | Zero references in the specs to Moroccan law (Loi 17-04, Loi 09-08/CNDP, DGI e-invoicing) *(unverified that these are the relevant texts)*. The mock shows ICE/IF/RC and a CNDP number | Gap. GxP effort targets US and EU manufacturing rules instead (§4.4) |

**What a pharmacist would see today:** a polished French-language clickable demo in a browser. It has a sidebar built from "installed plugins", a counter sale with generic substitution, interaction and duplicate-DCI warnings, a recalled-lot block, a tiers-payant split, ordonnancier and narcotics registers, wholesaler orders and BL, inventory, a cold-chain screen, a parapharmacy variant, guided tours and a plugin marketplace. Nothing is saved; a page reload resets everything. No server, database, printer, barcode scanner, cash drawer or receipt-printer integration exists. As a **sales and discovery prop** it is genuinely good. As a product it does not exist.

---

## 4. Technology risk

### 4.1 Effect v4 dependency
- The repository tracks Effect moving from 4.0.0 (early Oct 2026) to 4.1.5 (Dec 2026). It is a new major. The spikes grade much of the ecosystem PARTIAL or GAP: cluster 7 partial; SQL 3 gaps and 3 blocked; crypto, RPC and EventLog 7 gaps.
- The spikes list **9 must-fix items**: a secret leak via `Redacted` JSON encoding, receipt fencing, poison messages, no sandbox, unsafe archive paths, a second Effect copy causing a silent 500 in awthaq, unbounded defaults, revocation latency, and an audit trail that is not tamper-evident.
- **Effect UI**, the chosen UI layer, is not on npm. Its repository was archived on 2026-12-01 pending a move into the Effect monorepo. The prototype depends on a snapshot URL. Adopting it the day its repository was archived is a red flag for decision discipline.
- Sibling libraries `@qadi/*` (0.8–0.12) and `@awthaq/*` (private, unpublished, v0.1.0, on an Effect RC) are early. D13 needs work in both repositories before ERP step 4.
- **Hiring:** Effect-TS is a niche paradigm (typed effects, layers, fibers) *(unverified market data)*. The pool of Effect developers in Morocco is likely tiny, while plain TypeScript and React developers are plentiful. The kit spec admits the learning curve (55 type casts in 3,453 test lines) and plans a Promise SDK and facade to hide Effect from partners. Both are spec only.

### 4.2 Complexity budget
15 spec trees, 1,039 behaviours, 172 invariants, 3,693 requirements and 177 ADRs, for a product whose first customer is a 1–3 terminal shop. Core alone has a 7-state plugin lifecycle, an 8-operation legality table, parked intents, leases with drain and force, realm families, handoff and generations. These are hard problems that matter for a multi-tenant cloud ERP with hot plugin swapping. Most of it is unnecessary for Apotheka v1, where extensions can be installed at deploy time with a restart.

### 4.3 Single maintainer and AI-generated volume
One human and 91% Claude-co-authored commits. "Reviews" and "audits" are agent-run ("8 parallel read-only reviews"). The spec states the gap itself: "Reviewed by: — (no independent reviewer yet)", "Approved by: — (single maintainer)". The roadmap lists "an independent reviewer" as blocking the first release. Volume is cheap with agents, but understanding is not. The open question is whether the founder can personally hold 126k lines of spec in his head. Bus factor is 1.

### 4.4 Spec-to-code ratio and audit convergence
- Spec : prototype is ~10:1, and spec : product is infinite.
- **8 audit reports in 3 days (2026-11-09 to 11-11).** Finding totals per round: 98, 85, 71, 89, 73, 64, 64, 56. High-severity counts: 11, 9, 4, 10, 10, 5, 4, **6**. Audit 09 says "every high sits in a round-8 decision": each fix opens new holes. The spec is **not converging**. That is the expected behaviour of prose specs for concurrent systems, which only code and tests can settle.

### 4.5 GxP and compliance framing
- `references/gxp` (80 files, 16k lines) and the core GxP documents map to **21 CFR Part 11, EU GMP Annex 11, GAMP 5, ICH Q9 and ALCOA+**. These govern pharmaceutical **manufacturing and quality** systems, and in the US FDA-regulated records. They do not govern Moroccan retail pharmacies *(unverified for Morocco specifically, but I am confident in the general point)*. They might matter later for a wholesaler (GDP) or a manufacturer customer.
- The framing is honest ("no compliance claim", D11), and its useful ideas (attribution, append-only registers, audit trails, gated changes) are relevant to registers. But at this stage the 16k lines are over-engineering. The compliance work Apotheka actually needs is Moroccan: pharmacy registers, data protection (CNDP), fiscal invoices and receipts, insurer claim formats *(unverified list)*. None of it is researched in the repo.

---

## 5. Process observations

**Where the effort goes.** Apotheka-specific material is roughly 3.7k lines: the UI mock plus a 67-line decisions note. That is about 2% of the ~172k lines of spec, prototype and spikes. The other ~98% is generic platform. The latest commits (2026-12-01) are about UI-adapter plumbing (`exactOptionalPropertyTypes`, Effect UI boundary). The day before that, 189 commits closed "Report 06/07" findings: CI, invariant check blocks, verifier scripts.

**Signs of over-specification:**
- 9 audit rounds, 197 CCRs, 177 ADRs and 7 improvement reports, each with its own Python verifier.
- Document control tables (Document ID, Revision 0.36, Effective Date, Reviewed by) on every file, for a team of one.
- A SpecForge migration assessment (355 lines) about the spec tooling itself.
- Companions for AI agents, MCP, entitlement budgets, crypto-shredding and Workers-for-Platforms transports, none needed for a pharmacy POS.
- Root HTML pages for "developer mode with Claude Code, Codex, OpenCode, Pi, DeepSeek harnesses". They are honestly labelled illustrative, but they show attention drifting toward AI-platform narratives.

**Customer validation:** none recorded. A search for interview, pilot, entretien and "pharmacist confirmed" finds nothing. Apotheka documents repeat that the rules "must be confirmed by a pharmacist." DawaERP (the claimed distribution channel and only revenue-bearing asset) is absent from the repository.

**Genuine strengths (fair credit):**
- **Intellectual honesty is exceptional.** `implementation: absent`, an honest-claims rule, "the name is intent, not a claim", "no isolation", "detection only", and every HTML page carries an "Honest claim" box. Investors rarely see this, and it lowers diligence risk.
- **Test discipline:** 996 green tests in 33 s, clean type-check, property-based and model-based tests, mutation checks, generated traceability, a drift check between spec and prototype, CI.
- **Design quality:** guarded withdrawal, leases, a total legality table, sticky failure, versioned contracts and signed or revocable modules are well reasoned and match the "swappable and verifiable modules" thesis.
- **Spikes are characterization, not wishful thinking.** Negative findings were kept: "never delete a failing finding to get green."
- **Domain and market instinct** shows in the mock: AMO and tiers payant, ALD, Liste I/II/B, pharmacie de garde, PPV/PPH, generic substitution, Sobrus and Winpharm migration in shadow mode, a no-API wholesaler fallback, Sage export, CNDP and ICE on the organisation. The founder knows the market. That knowledge now needs to go into code and pharmacist conversations.

---

## 6. Recommended minimal path to a sellable Apotheka v1 (~6 months)

### 6.1 Principles
1. **Freeze the Bridger platform spec now.** No more audit rounds or new companions. Keep `references/` as the design reference and change it only when product code forces a change.
2. **Build Apotheka directly, as a modular monolith.** Use static extensions loaded at start-up and a restart to install one. Hot install, federation, remote guests and signed third-party loading come later, if ever.
3. **Validate before building:** 15–20 pharmacist interviews in month 1, and 3 design-partner pharmacies (ideally DawaERP's customers) signed by month 2.
4. **Make "interop through extensions" concrete with exactly one contract: the Wholesaler API.** DawaERP is the first implementation. The no-API fallback (PDF, e-mail, CSV) is the second, and a second wholesaler comes when one exists.

### 6.2 Stack
- **Runtime:** TypeScript on Node 22. Keep Effect v4 (core `effect` only, at an exact pin) **if** the founder stays the main developer. Otherwise use plain TypeScript at the edges, so hires can contribute. Do not adopt Effect Cluster, Effect UI, awthaq or qadi row policies in v1.
- **UI:** a mainstream, published framework (React; the mock is already React + htm and can be ported). Do not depend on the archived Effect UI snapshot.
- **Data:** a single on-premises "pharmacy box" (mini-PC or the existing back-office PC) running Node + SQLite or PostgreSQL. Terminals are browsers on the LAN, plus an optional packaged desktop shell for single-PC shops. Add nightly encrypted off-site backup and a remote-support agent. Internet outages are harmless by design, so no federation is needed.
- **Numbering:** central gapless series on the pharmacy server (D4 as decided).

### 6.3 What to reuse from the repo
| Reuse | How |
|---|---|
| Core host prototype (plugin definition, install and remove order, leases, contract ranges, ContributionRegistry and Selector) | Lift a **small subset** (definition, start-up ordering, registry with contract versions) into `packages/core-lite`, with the existing tests that cover it. Skip realms, reconcile, generations, parked intents and handoff |
| `audit-chain` slice and core AuditSink | Back the append-only ordonnancier and narcotics registers, so each entry is attributable and hash-chained. This is a real selling point for inspections |
| `sequence` concept | Gapless receipt and closure numbers |
| Loader digest and signature (Ed25519, single signer) | Sign only first-party release bundles and updates. Defer N-of-M and partner countersigning |
| UI mock | The UX blueprint and demo for interviews; port its screens one by one |
| Spikes | Use the must-fix list as a checklist (secret encoding, archive safety, one Effect copy) |

### 6.4 v1 scope (sellable)
1. Product database for Morocco (medicines with PPV, PPH, DCI, lists, reimbursement base), updatable from an official or partner source.
2. Stock with lots, expiry and quarantine; reception of the wholesaler BL; inventory.
3. Counter sale and cash: receipts with ICE/IF, payment methods, customer credit ("carnet"), day closure (Z), receipt printer, barcode scanner, cash drawer.
4. Dispensing checks: prescription required for Liste I/II, Tableau B to the register, recalled lots blocked, generic substitution log.
5. Registers: ordonnancier and stupéfiants, append-only and printable in the official layout (confirm the layout with pharmacists and the Order).
6. Tiers payant v1: compute the insured and insurer shares and print the care sheets. Electronic CNSS/CNOPS submission only if an accessible API exists *(verify)*.
7. **Wholesaler extension:** DawaERP connector (order, availability and price, electronic BL, credit status) through a written `Wholesaler API v1` contract. Generic fallback via PDF or e-mail and CSV import.
8. Migration: Sobrus and Winpharm import with shadow mode, plus accounting export (Sage).
9. Users and roles with PIN switching on the terminal (D14), and a basic audit log.

### 6.5 Freeze or defer
Federation, remote and guests, durable-bus, event-store (local-first), keyring, entitlement and budgets, MCP, agent, kit CLI and Promise SDK, the gxp companion and the GxP documents, N-of-M signing, marketplace and partner countersigning, multi-site chains and the HQ plugin, parapharmacy e-commerce, Effect Cluster, multi-dialect storage, hot plugin swapping, and further spec audit rounds.

### 6.6 Milestones
| Month | Outcome |
|---|---|
| 1 | Interviews (15–20 pharmacists); legal checklist of registers, receipts and CNDP with a pharmacist or lawyer; Wholesaler API v1 written with the DawaERP team; hire 1 TypeScript dev |
| 2 | Catalog, stock, sale and receipt working end to end on the pharmacy box; DawaERP order and BL working against a staging DawaERP |
| 3 | Registers, dispensing checks, day closure, printing and hardware; installer and backup |
| 4 | Shadow-mode pilots in 3 pharmacies, beside their current software; Sobrus or Winpharm import |
| 5 | Tiers payant v1; fix pilot findings; support runbook and remote support |
| 6 | First paid conversions; price and support model; decide whether a second extension (a second wholesaler or an insurer) justifies reopening the platform work |

**Investor take-away:** fund the product, not the platform. Make the milestones conditional on pilots and paid pharmacies, not on spec completeness. The founder's rigor is an asset if it moves into working software that a pharmacist touches every day.
