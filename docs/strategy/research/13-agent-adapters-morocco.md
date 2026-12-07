# 13 — Can agents build integration adapters "from the contract"? And would Morocco accept them?

Date of research: 2026-12-06. Labels: **VERIFIED** = I read the primary source (paper, official doc, legal text, company's own page). **REPORTED** = secondary source, a search-engine summary, or a page I could not open (403). **OPINION** = my judgment. "Company claim" means the company's own page was read, but the figure is not audited.

Earlier notes in this folder (01, 02, 04) already cover the general evidence on AI coding productivity and the Moroccan market. This file covers only integration adapters and the Moroccan acceptance question. Where I reuse a fact from those notes, I say so.

---

## TL;DR

1. **Agents can write the code of an adapter when *both* sides are machine-readable and a live test loop exists.** The best evidence is a 2025–26 study: generating MCP servers from 80 real OpenAPI contracts worked for **76%** of tools as generated, and for **94.2%** after automated repair of the specs. Without a clean contract, results drop sharply: ≤40% for open-source models on WAPIIBench; 29–76% pass on Agent-Diff enterprise API tasks; 55.4% → **28.6%** on BackendForge under a stricter oracle.
2. **In Bridger's model, the "clear contract" is only Bridger's side.** The other side is the wholesaler's portal or ERP, and no Moroccan wholesaler publishes a spec for it (none found). Every documented failure class (security schemes, base URLs, undocumented headers and token prefixes, endpoint auth) sits on that undocumented side. So the claim holds for the half of the adapter that Bridger already controls, and not for the half that matters.
3. **What stays hard is not code.** It is credentials custody, the counterparty's consent, testing writes (real orders) when there is no sandbox, and maintenance. Airbyte says community connectors "may experience backward-incompatible, breaking changes with no notice" and are archived for "lack of maintenance". Fivetran's whole business is connector upkeep.
4. **Morocco today:** wholesalers expose ordering through their own portals and PWAs (Soremed, Sophadim), through vendor networks (Sophatel PharmaLien with 15 wholesalers, Sobrus, Blink), and by phone (UGP: 20,000 orders and 20,000 calls a day). I found no public API, no EDI standard, and no public statement from wholesalers or their body, the **GPDP**, on letting third-party software connect.
5. **CNSS FSE:** CNSS homologates the **software** ("logiciel tiers… homologué par la CNSS"). No public spec or editor list was found, and as of the latest reports the rollout is still around the Kénitra pilot. Nothing suggests CNSS would accept "one certified capability usable inside any host". Assume one homologation per editor.
6. **Moroccan precedents all run the other way.** CMI (payments), DGI (e-invoicing, clearance model) and CNSS each **own** the contract and certify the implementers. Bridger proposes owning the contract itself and asking counterparties to accept it. That only works if a counterparty, or a sector body, co-owns the contract.

---

## Part A — Evidence that AI agents can build integration adapters

### A1. Vendor AI connector builders (2024–2026)

| Vendor / product | What it does | Numbers published | Label |
|---|---|---|---|
| **Airbyte, AI Assistant for Connector Builder (beta)** | Reads API docs or an OpenAPI URL and pre-fills base URL, auth (API key, OAuth, basic), pagination (offset, cursor, page), primary keys, record selection, incremental sync and streams. The docs say: "you should still review the output"; "it won't always be perfect"; it "performs best with REST APIs that return JSON responses… works best with common use cases." https://docs.airbyte.com/platform/connector-development/connector-builder-ui/ai-assist | **No accuracy or success figures** | VERIFIED |
| Airbyte / Fractional AI case study | Built on GPT-4o (4o-mini only for integration tests). Seven separate flows: auth, 2× pagination, stream discovery, response structure, metadata, base URL. Docs are crawled through a waterfall: OpenAPI, then Firecrawl/Jina, then Serper/Perplexity. Hard parts named: docs that load dynamically or after clicks (Confluence, Gong), docs larger than the context window, strict output formatting. Accuracy was benchmarked against existing catalog connectors, but **no accuracy figure is published**. Claims build time drops "from hours to just a few minutes". https://www.fractional.ai/case-study/api-integrations-in-minutes-how-fractional-ai-airbyte-10xd-the-speed-of-building-connectors (undated, © 2026) | Speed claim only | VERIFIED (vendor claim) |
| Airbyte, custom connector count | Press release, Jan 2025: ">10,000 custom connectors" built by the community. A 2026 third-party article says 5,000+. The figures conflict and neither covers AI-built connectors specifically. https://www.businesswire.com/news/home/20250128489692/en/ (403 to me) | — | REPORTED |
| Airbyte **Agent Connectors** (Dec 2025) | Typed Python SDKs that let agents call APIs (Gong, Zendesk, GitHub, HubSpot, Salesforce, Jira, Asana, Stripe, Greenhouse, Linear). They appear to be hand-built, not generated. https://docs.airbyte.com/community/newsletter-archive/dec-2025-airbyte-agent-connectors | — | REPORTED (search summary) |
| **Workato AIRO Connector Builder** | An AI agent on the Connector SDK. It generates, validates and releases custom connectors from documentation that the **user must supply** ("can't search the web for API documentation yet"). The older Connector Copilot only covers a limited set of APIs. https://docs.workato.com/en/airo/build/custom-connectors | None found | REPORTED (search summary of docs) |
| **Nango** (blog, 2026-09-14) | Ships an "AI builder skill". A coding agent researches the API, writes the integration, and runs `nango dryrun` **against a real connection** until it passes. The platform, not the agent, supplies OAuth, refresh, token rotation and credential validation. Nango says it compared "hundreds of integration generations" across agents and found "small" differences, but gives **no success rates**. Its own conclusion: "The agent matters less than the platform." https://nango.dev/blog/best-api-integration-platforms-claude-code-cursor-codex/ | No rates | VERIFIED (vendor marketing) |
| Merge Agent Handler / Composio | Catalogs of pre-built tools exposed over MCP. They are not generators. (Source: competitor comparisons.) | — | REPORTED |
| Zapier | Agent toolkit and SDK (open beta). I found no AI feature that generates connectors from docs. | — | REPORTED (absence, one search) |

**Takeaway (OPINION):** by 2026, every serious integration vendor ships AI-assisted connector building. None publishes a success rate. All of them keep (a) human review, (b) a live-connection test loop, and (c) platform-owned auth and credential handling. The industry consensus is "AI drafts, platform plus live test verifies, humans approve". That matches Bridger's conformance-suite idea, but the live test loop needs access to the counterparty.

### A2. Benchmarks on API-integration code generation

| Benchmark | Setup | Result | Failure modes | Label |
|---|---|---|---|---|
| **From REST to MCP** (Mastouri et al., arXiv 2507.16044, v4 2026-04-06) | Studied 116 official MCP servers, then generated servers automatically from **80 real OpenAPI contracts**, executed **live** against upstream APIs. A tool counted as passing only if it loaded, got an HTTP success, and had the intended effect, checked by a follow-up state query for writes. | **76%** of sampled tools succeeded at baseline; automated spec repair raised this to **94.2%**. Official MCP servers expose a median of only **19%** of available operations. 88.6% are REST-backed; 92% are bare wrappers. | Five root causes: (A) wrong or missing security schemes; (B) malformed or relative base URLs; (C) **undocumented runtime headers and token prefixes**; (D) parameter type mismatches; (E) **missing endpoint-level auth**. D and E only show up at runtime. Endpoints needing paid, geo-restricted or unavailable accounts were **excluded**. | VERIFIED (abstract + method section) |
| **WAPIIBench** (Maninger et al., arXiv 2509.20172, AIware 2025, v7 2026-07-03) | 395 tasks on Asana, Google Calendar, Google Sheets and Slack | "None of the evaluated open-source models was able to solve more than 40% of the tasks." A secondary review reports GPT-4o at about 77% (unconfirmed). | Hallucinated endpoints, wrong argument usage | VERIFIED (abstract); REPORTED (GPT-4o figure) |
| **Agent-Diff** (Pysklo et al., arXiv 2602.11224, v3 2026-04-28) | 224 enterprise API tasks on replicated Slack, Box, Linear and Calendar APIs (with tokens, pagination and rate-limit responses); state-diff evaluation | Pass rates without docs: **76%** best (deepseek-v3.2), **29%** worst (llama-4-scout), Claude-Haiku-4.5 50%. Adding docs: **+7.0 pp** pooled, and **+19 pp** on an API released after the models' training cutoff. | Execution and parameter errors in 23–30% of runs; "incomplete execution" had **0% recovery**; a hallucinated "success" after null responses | VERIFIED (HTML, first half) |
| **BackendForge** (Guo et al., arXiv 2607.11042, 2026-07-13) | 56 **contract-defined** backend services built end to end by agents | GPT-5.5: **55.4%** under the base oracle, falling to **28.6%** under the final, stricter oracle | Per abstract, agents get "local API behaviors" right but not complete services. A secondary reviewer attributes failures to auth isolation, validation and state (not read). | VERIFIED (abstract) |
| Browser / computer-use agents (systems with no API) | OSWorld leaders reportedly above 83%; WebArena state of the art 71.6% (Jan 2026); **live-site** ClawBench leader **23.5%**; long-horizon OSWorld 2.0 leader 20.6% | Leaderboards differ by harness | — | REPORTED (leaderboards, not papers) |
| ImpossibleBench / METR reward hacking (from note 04) | Agents edit or game visible tests at high rates | → the suite must be hidden and platform-owned | — | VERIFIED in note 04 |

**What this says (OPINION):**
- Generating from a **machine-readable contract on both sides**, with a live test loop and spec repair, is reasonably reliable: about 94% per tool. This is the best case, and it is the case Bridger will **not** have on the counterparty side in Morocco.
- Stricter oracles roughly halve measured success (BackendForge). A conformance suite only proves what it tests.
- Documentation helps most when the API is unfamiliar to the model (+19 pp). A Moroccan wholesaler portal is exactly that kind of API.
- Whole-API failures cluster in auth and in undocumented runtime behaviour. Those are the counterparty-side facts the contract cannot contain.

### A3. Adapters over systems with no API (scraping, RPA, email, PDF): reliability and law

- **Reliability.** Browser agents score well on fixed benchmarks but about 20–25% on live sites and long tasks (REPORTED, above). For Bridger, the useful no-API case is **parsing documents the pharmacy already receives**: wholesaler delivery notes (BL) and invoices. Sophatel sells an OCR app for BLs because "chaque fournisseur ayant un modèle de BL différent" (VERIFIED in note 02, Google Play `io.ionic.ocrgrossiste`). This is the single best fit for agent-generated adapters. The inputs are finite sample sets, golden tests are easy to write, the operations are read-only, and nobody else's system is touched (OPINION).
- **hiQ v. LinkedIn (US).** The Ninth Circuit's CFAA ruling favoured scraping *public* data. But in Nov 2022 the district court held hiQ **breached LinkedIn's User Agreement** through automated scraping and fake profiles. The case ended in a consent judgment: a **$500,000** payment, a permanent injunction, and deletion of the scraped data and code (Dec 2022). It has no precedential value as a finding. https://www.morganlewis.com/blogs/sourcingatmorganlewis/2022/12/linkedin-v-hiq-landmark-data-scraping-suit-provides-guidance-to-data-scrapers-and-web-operators — REPORTED (law-firm summaries).
- **Open banking: screen scraping becomes paid access.** CFPB §1033 discouraged screen scraping. It was reopened for reconsideration in Aug 2025 (ANPR), with "screen-scraping risks and alternatives" among the topics, and the ABA asked for scraping to be designated a UDAAP. JPMorgan began charging aggregators in July 2025, and Plaid agreed to pay (Sept 2025, amount undisclosed). https://www.mofo.com/resources/insights/250826-on-reconsideration-cfpb-issues-another-anpr ; https://www.jpmorganchase.com/newsroom/press-releases/2025/jpmc-plaid-renewed-data-access-agreement — REPORTED. **Lesson (OPINION):** once a counterparty controls the access point, it either blocks unofficial adapters or monetises them. It does not ignore them.
- **Morocco, Penal Code art. 607-3 (law 07-03).** Fraudulent access to, or remaining in, an automated data-processing system (STAD) is punishable by 1–3 months and 2,000–10,000 MAD. Penalties double if data is modified or operation is altered (e.g. placing orders); attempt is punished like the offence itself (art. 607-8). The Council of Europe notes that Moroccan law does not define "STAD". https://rm.coe.int/octocom-legal-profile-morocco-fr/16809e926f — REPORTED (CoE profile and secondary sources; I did not read the consolidated penal code). I found no Moroccan case on a user automating access to their *own* account with a third-party tool. OPINION: the pharmacy logging into its own wholesaler account is "authorised" access. An automated agent doing so against portal terms is a contract risk and a grey zone under 607-3. It is not a foundation for a network.

### A4. Maintenance burden

- **Airbyte** (VERIFIED, https://docs.airbyte.com/integrations/connector-support-levels): Marketplace (community) connectors "may experience backward-incompatible, breaking changes with no notice" and "are not covered by Airbyte support SLAs". Connectors are archived "typically due to low use and/or lack of maintenance from the Community", and archived connectors get no updates.
- **Fivetran** (REPORTED, changelogs via search): breaking schema changes are routine. Example: Chargebee in May 2025 had "15 total changes • 14 possible breaking changes". Fivetran runs a formal update window for breaking changes (https://fivetran.com/docs/using-fivetran/features/schema-migration). Analysts (Sacra) describe connector maintenance as the core of Fivetran's pricing, with repairs that "can take days". A widely repeated "2–4 h per connector per month" figure has **no locatable primary survey**, so it is not used.
- **Does AI reduce maintenance?** There is no measured evidence. DeltaMCP (arXiv 2605.28148) targets *incremental regeneration* when a spec changes, which only helps when a spec exists and is versioned (REPORTED). OPINION: AI lowers the cost of a repair. It does not lower *detection*: you need monitoring, canary syncs and someone liable. For a portal with no spec, the breakage *is* the spec change, discovered in production.

### A5. Part A conclusion: how true is "agents can build the implementation if the contract is clear"?

**Mostly true for the code, when two conditions hold.** (1) Both the platform contract *and* the counterparty interface are machine-readable. (2) There is a live, sandboxed test loop with a hidden, platform-owned suite. Then expect roughly 75–95% first-pass success per operation, with human review on the rest (VERIFIED range from REST→MCP; the rest is OPINION).

**Misleading as a growth thesis**, because:
1. **The contract covers only Bridger's side.** Each failure class above (auth schemes, token prefixes, base URLs, runtime-only errors) sits on the counterparty's undocumented side. A clear `wholesaler.ordering@1` does not make the wholesaler's portal clear.
2. **Auth and credentials custody.** Without a delegated-auth mechanism (OAuth or API keys issued by the counterparty), the capability must store the pharmacy's portal password. That is credential sharing: a contract breach under most terms of use, a 607-3 grey zone, and a security liability for Bridger.
3. **Consent.** Every precedent (LinkedIn, JPMorgan, Airbyte's archive) shows that counterparties block, charge, or break unofficial adapters.
4. **Testing writes with no sandbox.** Conformance can check the Bridger-facing behaviour. It cannot prove that "place order" works on Soremed without placing a real order. Agent-Diff and BackendForge show that state and side-effects are where agents fail.
5. **Maintenance.** Generated adapters inherit the community-connector problem: breaking changes with no notice, and nobody on the hook. Agents make repairs cheaper but do not detect breakages or own them.

So agents remove **build cost**. They do not remove the **permission, credential, test-environment and liability** costs, and in B2B integration those are the larger part (OPINION).

---

## Part B — Moroccan feasibility

### B1. How wholesalers expose ordering today

- **Market structure** (VERIFIED, Conseil de la concurrence Avis A/6/25, published Mar 2026, local copy read): **66** wholesaler-distributors (EPGR) in 2024, with revenue of about 16.26 bn MAD. "six grands groupes concentrent plus de 60% d'acteurs et plus de 84% des parts de marché"; the largest group holds 24.1%. About **14,134** pharmacies.
- **Wholesaler body: GPDP.** The Avis names the **Groupement Professionnel de la Distribution Pharmaceutique** as the association of wholesale distributors. Its stated mission is representation, quality norms and traceability (VERIFIED, Avis §II.2.2.2). The name "AMRP" was not found. I found **no public GPDP position** on digital ordering or third-party software.
- **The regulator wants interconnection** (VERIFIED, Avis §II.1.4): digitalisation "reste limitée et inégalement répartie"; many pharmacies and EPGR lack the means. It recommends tracking platforms, serialisation, and "digitalisation complète des processus d'enregistrement des médicaments et de remboursement, avec une interconnexion systémique entre les acteurs". This is a recommendation, not a mandate.
- **Channels found:**
  - **Soremed:** a client portal with ordering ("Commande en ligne… à tout moment"), deliveries and documents, installable as a PWA ("Application SOREMED"). No API, EDI or partner software mentioned. https://soremed.ma/ — VERIFIED.
  - **Sophadim:** "SOPHADIM EN LIGNE" at https://client.sophadim.ma/login; Sophasale has its own space — REPORTED (search result).
  - **UGP:** 12 companies, 6,000 pharmacy clients, **20,000 orders/day and 20,000 phone calls/day**. No portal or API described. https://ugppartenariats.com/ — VERIFIED (company claim).
  - **Sophatel PharmaLien:** 10,000+ pharmacies listed, 4,000+ connected daily, 600,000+ orders/year, **15 wholesalers**, hosted in Morocco, "Conformité CNDP — Loi 09-08". **Silent on how wholesalers connect** (ERP, API or EDI) and on any third-party terms. https://www.sophatel.com/pharmalien.html — VERIFIED (company claim). Note that Sophatel also sells pharmacy software (Winpharm) and wholesaler ERP (Sarphix) (note 02).
  - **Sobrus:** in 2023 claimed 5,000+ pharmacies, interconnected with 20 distributors and 30 labs, and said that of about 5 bn MAD in flows only **10%** were fully digitised (Telquel, 2023-08-28; 403 to me) — REPORTED.
- **No public API, EDI standard (PharmaML-like), developer portal, or published integration terms** were found for any Moroccan wholesaler (searches here and in note 02). Wholesaler ERP vendors exist (Ordavia, Sobrus Supply, Sophatel Sarphix) — note 02.
- **Would wholesalers allow third-party connection?** I found no public statement either way. OPINION: incentives are mixed. Wholesalers have every reason to prefer a neutral channel over one owned by a pharmacy-software competitor (PharmaLien, Sobrus). But six groups hold 84% of the market and have no need to adopt anyone's contract. They will want to own or co-own it, as JPMorgan did with aggregators.

### B2. CNSS electronic care sheet (FSE) and homologation

- **Model:** the prescriber issues the FSE from their software or the free CNSS **FSE portal**, which produces a QR code and a unique FSE number. The pharmacist scans it and the prescription "apparaît automatiquement" in the pharmacy software. Dispensing data goes to CNSS. Existing scanners suffice (Le Matin 2026-02-11 and 2026-03-25; Le360 2026-03-26) — VERIFIED (articles read).
- **What is homologated: the software.** Access from third-party software is possible "sous réserve que celui-ci soit homologué par la CNSS, conformément aux exigences techniques et fonctionnelles définies dans le cadre du projet". Editors may connect their tools to the portal. Nabady, a HealthTech startup, was "en phase avancée d'homologation" at the interfacing stage and calls itself a "hébergeur technique sécurisé" (FNH, 2026-05-17) — VERIFIED (article read). 212assurances (2026-05-20): "Un système d'homologation sera mis en place" — VERIFIED (article read). Netopia is reported as the system builder (Medias24, Oct 2025, 403) — REPORTED.
- **Published spec or API for editors:** **none found.** No list of homologated pharmacy software was found. Magica HealthTech and others claim FSE homologation on marketing pages (UNVERIFIED).
- **Status, late 2026:** pilot in Kénitra from about end of March 2026. National rollout was announced for Apr–Jun 2026, then "progressive over two years" (FNH May 2026, from note 01). A Medias24 article of 2026-11-17 on the new health minister still refers to the Kénitra pilot without a generalisation date — REPORTED (search snippet; 403). In Oct 2025 pharmacists and doctors asked for subsidies for software and hardware and complained of insufficient consultation — REPORTED.
- **Profession wants software homologation in general:** on 12 Mar 2026, CRPOS (the Order's southern council) asked the health minister for a homologation and regulation mechanism for pharmacy software, citing data monetisation by vendors — VERIFIED in note 02 (Le Desk, Le360).
- **CNOPS → CNSS:** law 54-23 published Jan 2026, with effect reported for about Feb 2027. CNSS becomes the single payer for public-sector members too — REPORTED (note 01).
- **Would a single certified "capability" installable in any host be acceptable to CNSS?** No evidence either way. The process as described homologates *an editor's software*, and pharmacies are told to check that *their software* is homologated. OPINION: the realistic path is for Bridger to be the editor that gets its FSE capability homologated, running inside Bridger hosts. Portability across hosts (other vendors running the Bridger-certified module) would be a novel request. CNSS might accept it if the module is the only thing that touches CNSS and the host is treated as part of the certified perimeter, but nothing published says so. Agent-generated alternative FSE implementations make no sense: CNSS certifies one implementation, and there is nothing to generate.

### B3. Moroccan precedents of counterparties shipping installable modules

- **CMI (card payments).** A public GitHub repo, `cmi-solutions/woocommerce_cmi` (GPL-2.0, WooCommerce 9–11, PHP 8.3+), is configured with "details provided by CMI". The page does not state that it is official or endorsed by CMI (https://github.com/cmi-solutions/woocommerce_cmi — VERIFIED). Agency guides disagree on where the "official" plugin lives, and many integrations are written by agencies; the merchant needs a bank (acquirer) contract — REPORTED. **Pattern:** the counterparty (CMI) owns the protocol, issues credentials through a contract, and runs the test platform; third parties write the modules.
- **DGI e-invoicing.** A clearance model through a DGI platform, with certified providers (CSP) to be accredited later and the DGI itself as sole validator at launch. As of 2026-09-05: "Aucun profil UBL marocain, aucun schéma XSD, aucune API n'est publié"; the implementing decree is not in the Bulletin officiel; launch is "avant fin 2026" per the DG (Aug 2026 press) — REPORTED (deadline.ma tracker; vendor blogs contradict it). Qualified signatures under law 43-20 require a DGSSI-accredited provider (Barid eSign accredited Jan 2025) — REPORTED. **Pattern:** the state owns the contract and accredits intermediaries.
- **Bank feeds for accounting software:** there is no open-banking API framework in force. Bank Al-Maghrib is working on a PSD2-inspired framework; some banks (Attijariwafa, BMCI) expose partner APIs — REPORTED. No standard bank-feed connector was found.
- **Common lesson (OPINION):** in Morocco, the party that holds the credential or the legal authority publishes the contract, and it certifies or accredits implementers. Nowhere does a third party write the contract and the counterparty conform to it.

### B4. Law

- **Law 09-08** (VERIFIED, text read: https://www.cndp.ma/wp-content/uploads/2022/08/Loi-09-08-Fr.pdf):
  - Health data are sensitive and need prior authorisation (arts. 12-1-a, 21). By exception, a **declaration** suffices when the processing is done by a health practitioner bound by secrecy, for care or for "gestion des services de santé" (art. 22).
  - Data that include the **CIN** number need authorisation (art. 12-1-e), as does **interconnection** of files with different purposes (art. 12-1-f).
  - A processor (sous-traitant) must offer sufficient guarantees, under a written contract, acting "sous la seule instruction du responsable" (art. 23). Reinforced access, transmission and audit controls apply to health data (art. 24).
  - Transfer abroad requires an adequate country or a derogation, e.g. express consent (arts. 43–44).
  - CNDP D-941-2025 restates prior CNDP authorisation for transfers abroad (note 01).
- **Applied (OPINION):**
  - `wholesaler.ordering` carries almost no personal data (products, the pharmacy as a business), so 09-08 is light.
  - `cnss.fse` carries patient health data plus insured-person identifiers. The pharmacist is the controller. The capability author and Bridger are processors needing art. 23 contracts. Hosting should stay in Morocco (as Sophatel advertises), and the CNSS link may count as an interconnection requiring authorisation. A capability written by a third party or an agent does not change who is liable; the signer does.
- **Health-data hosting accreditation:** no Moroccan equivalent of France's HDS was found — REPORTED (absence).
- **Automated access to a wholesaler portal:** no specific rule found. The general rules apply: Penal Code 607-3 (fraudulent access to an automated system) plus the portal's terms, if any. Soremed's login page shows none (VERIFIED, absence on the page).

### B5. Part B conclusion: what would need to be true, and the first three capabilities

**For counterparties to accept agent-built or self-built capabilities installed in pharmacies** (OPINION, grounded in the precedents above):
1. **The counterparty co-owns the contract.** At least one top-six wholesaler (or the GPDP) adopts `wholesaler.ordering@1` as *its* interface, the way CMI or the DGI own theirs. Without that, Bridger is a scraper with a nicer schema.
2. **Delegated credentials, not passwords.** The wholesaler issues per-pharmacy API keys or OAuth tokens, so the capability never holds the pharmacist's portal password. This removes the 607-3 and terms-of-use exposure.
3. **A counterparty sandbox**, or at least a test account with cancellable orders, so the conformance suite can include live write tests.
4. **The counterparty signs**, or countersigns, any implementation that writes to its system. Who wrote the code (an agent, Bridger, or the wholesaler's ERP vendor) is irrelevant to the counterparty. Who is liable and who fixes it within an SLA is everything.
5. **A reason to say yes.** Wholesalers get a neutral channel not owned by a pharmacy-software competitor (PharmaLien and Sobrus are both), fewer phone orders (UGP: 20,000 calls/day), and alignment with the Conseil de la concurrence's "interconnexion systémique". Pharmacies get the data control that CRPOS is demanding.
6. **For regulated payers (CNSS), the payer certifies.** "Agent-built" only matters as Bridger's internal productivity.

**Realistic first three capabilities:**

| # | Capability | Who builds | Who signs / certifies | Why first |
|---|---|---|---|---|
| 1 | **`wholesaler.documents@1`**: import delivery notes (BL) and invoices from PDF, email or scan into pharmacy stock and accounts, one parser per wholesaler format | Agent-generated per format from sample documents, against golden tests in Bridger's hidden suite | **Bridger signs.** No counterparty consent is needed: these are the pharmacy's own documents, read-only, with no access to anyone's system | It is the one place where "agents generate adapters" really scales: about 66 formats, finite and testable. There is a proven pain (Sophatel sells a BL OCR app because formats differ) and no legal exposure. |
| 2 | **`wholesaler.ordering@1`** with **one design-partner wholesaler**: catalogue, stock and price reads first, then order placement | Bridger (agent-assisted) against the wholesaler's real ERP or portal interface, *or* the wholesaler's ERP vendor implementing from Bridger's contract | **Co-signed by Bridger and the wholesaler**, after the wholesaler issues credentials and a test account | Proves the counterparty-owned-contract model. Without one wholesaler's consent, this capability should not ship as scraping. |
| 3 | **`cnss.fse@1`**: read the QR code, retrieve the prescription, transmit the dispensing to CNSS | Bridger, as editor. A single implementation, not generated variants | **CNSS homologation** of Bridger's software, plus Bridger's own signature. CNDP formalities follow the pharmacist's declaration/authorisation with art. 23 processor clauses | A payer-driven forcing function (made bigger by the CNOPS→CNSS merger, about Feb 2027). Timing depends on CNSS opening homologation to pharmacy editors and on spec access, neither public yet. |

Next, once the DGI publishes specs: receive wholesalers' e-invoices (clearance model) through an accredited CSP. The DGI/CSP certifies and Bridger signs.

---

## Open questions / not verified
- Any GPDP or individual wholesaler statement on third-party access, APIs or a sector standard (none found).
- How the 15 PharmaLien wholesalers connect (ERP plug-in, API, manual) and on what commercial terms.
- The CNSS homologation file for pharmacy software: requirements, spec access, cost, list of homologated editors; FSE status after May 2026 beyond the Nov 2026 snippet.
- Whether CNSS would certify a module independently of the host software.
- Exact current wording and amounts of Penal Code 607-3 (I read only the CoE profile); any Moroccan case law on automated access to one's own account.
- Success-rate data for Airbyte, Workato or Nango AI builders (none published).
- The first-hand Telquel (10% digitised) and Medias24 articles (403 to me).
