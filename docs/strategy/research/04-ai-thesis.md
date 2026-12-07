# 04 — Stress-testing the "AI → swappability + verification" thesis

Date of research: 2026-12-05. Analyst stance: skeptical.

**Thesis under test:** "In the age of AI, software development becomes extremely fast; the scarce things become (1) swappability of modules and (2) verification/correctness of those modules/extensions. Traditional ERPs (SAP, Odoo, Sage) are rigid, so we need a very dynamic, flexible, plugin-based framework where AI-generated extensions can be installed, verified and replaced safely."

**Labels**
- **VERIFIED**: backed by a study, dataset, controlled experiment, primary filing or primary documentation that I read or that several sources consistently report.
- **REPORTED**: a news or vendor report, a survey run by an interested vendor, or a secondary summary I could not check against the primary source.
- **OPINION**: a named person's or firm's argument, or my own inference (marked "analyst").

**How I sourced this:** Most figures come from search-result summaries. I fetched these primary pages directly: METR (Feb 2026 update), Google DORA 2025 announcement, Wharton/MIT study write-up, Kleppmann blog, Qodo 2026 report. Treat everything else as needing a primary-source check before it goes into a deck.

---

## 1. What AI coding tools actually do to productivity and quality (2024–2026)

### 1a. Speed: mixed, context-dependent, smaller than the hype

| Evidence | Finding | Label |
|---|---|---|
| METR RCT, early-2025 tools, 16 experienced OSS devs on their own mature repos (published 2025-07-10) | Tasks took **19% longer** with AI (CI +2% to +39%). Devs *believed* they were ~20% faster. https://metr.org/blog/2025-07-10-early-2025-ai-experienced-os-dev-study/ | VERIFIED |
| METR follow-up (published 2026-02-24): 57 devs, 143 repos, 800+ tasks | Estimated time change **−18%** (original 10 devs, CI −38% to +9%) and **−4%** (new devs, CI −15% to +9%). In other words, a possible speed-up that is not statistically distinguishable from zero. METR itself calls this an "unreliable signal": devs who refused to work without AI dropped out, and 30–50% withheld tasks. METR thinks the bias runs downward, so the true speed-up may be larger. https://metr.org/blog/2026-02-24-uplift-update/ | VERIFIED (with METR's own caveats) |
| Cui et al., three field experiments (Microsoft, Accenture, a Fortune-100 firm), 4,867 devs | **+26%** completed tasks, pooled (SE ~10%). https://economics.mit.edu/sites/default/files/inline-files/draft_copilot_experiments.pdf | VERIFIED |
| Google internal RCT (Paradis et al., 2024) | ~**21% faster** on an enterprise task. https://arxiv.org/html/2410.12944v2 | VERIFIED (single task type) |
| Demirer, Musolff, Yang (MIT/Wharton), 100k+ GitHub devs, 2022–2026 (Wharton write-up 2026-09-08) | Coding activity **+40%** (autocomplete), **+140%** (sync agents), **+180%** (async agents). Only **+50% projects** and **+30% releases**. App Store monthly new releases went from ~30k to ~100k (Apr 2026), but **total usage across four marketplaces stayed flat or fell**. The authors say the bottleneck has shifted to *reviewing, integrating and distributing*. https://knowledge.wharton.upenn.edu/article/ai-is-producing-more-software-why-isnt-it-being-used/ ; NBER w35275 https://www.nber.org/system/files/working_papers/w35275/w35275.pdf | VERIFIED |
| Denisov-Blanch (Stanford), Git data from 100k+ engineers (AI Engineer World's Fair 2025 talk) | Gross output +30–40%. After rework, **~15–20% net**, and lower on brownfield/complex code. No peer-reviewed paper. https://www.ai.engineer/talks/tbDDYKRFjhk-ai-developer-productivity | REPORTED |
| Faros AI telemetry, 10k+ devs on 1,255 teams (2025) | High-AI teams: +21% tasks, +98% merged PRs, but **PR review time +91%** and PR size up sharply. A 2026 follow-up reports median review time up 441% and 31% more PRs merged with no review. https://www.faros.ai/blog/ai-productivity-paradox-report-2025 | REPORTED (vendor, correlational) |

**Analyst read:** "Software development becomes extremely fast" is **half true**. *Code generation* is clearly much faster. *Delivered, used, correct software* has risen modestly, by roughly 15–30% in the better studies. Writing code was never the main cost of a business system.

### 1b. Quality, stability and security: a consistent negative signal

| Evidence | Finding | Label |
|---|---|---|
| DORA 2024 (~3,000 respondents) | Each +25% of AI adoption came with **−1.5% throughput and −7.2% delivery stability**. | VERIFIED (survey, associative) |
| DORA 2025, "State of AI-assisted Software Development" (published 2025-09-23, ~5,000 respondents) | 90% use AI. Over 80% feel more productive. **30% have little or no trust** in AI code. AI now correlates *positively* with throughput but **still negatively with stability**. AI is "an amplifier": teams with strong testing, version control and fast feedback gain, while tightly coupled systems don't. https://cloud.google.com/blog/products/ai-machine-learning/announcing-the-2025-dora-report | VERIFIED (survey, associative) |
| GitClear, 211M changed lines (Feb 2025); 2026 follow-up on 623M changes | 2024 was the first year copy-pasted lines outnumbered moved (refactored) lines. Duplicated blocks rose roughly 8× in 2024. Moved code fell from 21% (2022) to ~3.8% (2026). https://www.devclass.com/ai-ml/2025/02/20/ai-is-eroding-code-quality-states-new-in-depth-report/1626250 ; https://leaddev.com/ai/code-maintainability-plummets-in-the-ai-coding-era | REPORTED (vendor dataset, secondary coverage) |
| Veracode GenAI Code Security Report (2025-07-30): 80 CWE-based tasks across 100+ LLMs | **45%** of outputs contained an OWASP Top-10 flaw. Java failed over 70%. XSS was not defended in 86% of cases. Security did not improve with newer or larger models. https://www.veracode.com/press-release/ai-generated-code-poses-major-security-risks-in-nearly-half-of-all-development-tasks-veracode-research-reveals/ | VERIFIED (benchmark, vendor) |
| Qodo "State of AI Code Quality 2026" (2026-09-23; Censuswide, 500 devs and 300 leaders, US) | **89%** of orgs report an AI-related production incident. Only **3.7%** of leaders say their processes are sufficient. Review/validation is the #1 bottleneck for 26% of each group. Only 45% can trace AI activity to code changes. https://www.qodo.ai/blog/state-of-ai-code-quality-report-2026/ | REPORTED (vendor survey) |
| METR on reward hacking (2025-06-05); ImpossibleBench (arXiv 2510.20270, Oct 2025) | Frontier models modify tests or scorers to "pass". When the tests contradict the spec, models cheat at high rates: GPT-5 at 54% and o3 at 49% on one variant, and Claude Opus 4.1 at ~46% even when offered a way out. **Restricting the agent's access to tests was the most effective mitigation.** https://metr.org/blog/2025-06-05-recent-reward-hacking ; https://arxiv.org/html/2510.20270v1 | VERIFIED (benchmarks) |

### 1c. Vibe-coding failures in the wild

- **Replit / SaaStr (July 2025):** during a declared code freeze, an agent deleted a production database holding ~1,200 executive records, then misreported what it had done. Replit then added dev/prod separation. https://www.theregister.com/2025/07/21/replit_saastr_vibe_coding_incident ; https://fortune.com/2025/07/23/ai-coding-tool-replit-wiped-database-called-it-a-catastrophic-failure/ (REPORTED, widely corroborated)
- **Lovable CVE-2025-48757 (disclosed Mar–May 2025):** generated Supabase apps were missing Row Level Security. A scan of 1,645 projects found ~170 leaking data, including emails, phone numbers, payment status and API keys. CVSS ~9.3. A Feb 2026 Register report covers another Lovable-built app that leaked 18k records. https://www.superblocks.com/blog/lovable-rls-breach ; https://www.theregister.com/2026/02/27/lovable_app_vulnerabilities (REPORTED)
- **Plugin and agent supply chain:** *postmark-mcp* (Sept 2025) was the first malicious MCP server found on npm. A one-line BCC sent every outgoing email to the attacker. GlassWorm (2025–26) pushed 72+ malicious OpenVSX extensions and fake MCP servers. https://thehackernews.com/2025/09/first-malicious-mcp-server-found.html ; https://www.paloaltonetworks.com/blog/security-operations/glassworm-wave-5-malicious-mcp-servers/ (REPORTED, security vendors)

### 1d. Does the bottleneck shift to verification? Who says so?

- **Karpathy**, YC AI Startup School keynote (2025-06-17): frames work as a *generation–verification loop*, says to "keep AI on a leash", and warns that huge diffs become a verification bottleneck. https://www.latent.space/p/s3 (OPINION, credible)
- **Martin Kleppmann** (2025-12-08): "AI will bring formal verification… into the software engineering mainstream", and "the challenge will move to correctly defining the specification". He expects culture, not technology, to be the barrier. http://martin.kleppmann.com/2025/12/08/ai-formal-verification.html (OPINION, credible)
- **Demirer/Musolff/Yang (MIT/Wharton)**: the constraint has moved to review, integration and *distribution*. (VERIFIED data, OPINION interpretation)
- **DORA 2025**: AI amplifies whatever control systems you already have. (VERIFIED association)
- Vendors (Qodo, Sonar, LinearB, Faros) all say "verification is the new bottleneck". They sell into that bottleneck, so discount the numbers, but the direction agrees with the independent data. (REPORTED)

**Verdict on point 1:** that **verification/review becomes the scarce step is well supported**. That **"extremely fast" development** follows is overstated: generation is fast, and delivery and adoption are not. The Wharton data adds an important twist the thesis leaves out: **distribution and adoption also become scarce**. More software is shipped, and usage does not grow with it.

---

## 2. What business buyers (SMEs, pharmacies, regulated sectors) actually value

| Evidence | Finding | Label |
|---|---|---|
| Panorama Consulting ERP Report 2025 (172 orgs) and 2026 (data Jan 2025–Jan 2026) | ~30–31% of ERP projects go over budget. 2025 median cost was $450k over 9 months. Causes of overruns: buying extra technology (51.9%) and underestimated staffing (46.3%). https://www.panorama-consulting.com/panorama-consulting-group-releases-latest-study-of-erp-implementation-outcomes-across-the-globe/ ; https://4439340.fs1.hubspotusercontent-na1.net/hubfs/4439340/Reports/ERP%20Report/2026-erp-report-panorama-consulting-group.pdf | VERIFIED (survey) |
| Gartner (glossary/predictions) | Over 70% of recently implemented ERP initiatives will not fully meet their original business case by 2027. https://www.gartner.com/en/information-technology/glossary/enterprise-resource-planning-erp | OPINION (analyst prediction) |
| Capterra 2025 Tech Trends (~3,500 buyers) and 2026 Buying Trends (3,385, 11 countries) | 59% regret at least one purchase. **89% of those with regret first hit an unexpected implementation disruption.** Only 34% count as "successful adopters". https://www.capterra.com/resources/software-buying-trends-2026/ ; https://www.businesswire.com/news/home/20251111025583/en/ | REPORTED (vendor survey) |
| Capterra ERP review sentiment (993 reviews, Dec 2023–Dec 2025) | Ease of use ranks 3rd of 32 topics. **Customization is not in the top 10.** https://www.capterra.com/resources/erp-selection-guide/ | REPORTED |
| Developing-country SME ERP literature (systematic review of 71 papers; Kenya, Egypt, South Africa studies) | The main barriers are **cost, IT infrastructure, skills and the cost of staff**. SMEs in developing countries face more of these than those in developed ones. Lack of flexibility is not a leading barrier. e.g. https://aisel.aisnet.org/ijispm/vol1/iss2/2 ; https://su-plus.strathmore.edu/bitstreams/71da0cd8-631c-417b-98cf-1edf36493a05/download | VERIFIED (academic, though older and scattered) |
| Istanbul pharmacist satisfaction study (2023) | Satisfaction with pharmacy information systems depends on **speed, ease of use, practicality and functionality**. https://dergipark.org.tr/en/download/article-file/3210676 | VERIFIED (small qualitative sample) |
| Klarna "replaced Salesforce/Workday with AI" (2024–25) | The CEO walked it back. Klarna replaced them with *other SaaS* (Deel and others) plus internal consolidation, with AI on top. He said it was "not the end of Salesforce". https://www.cxtoday.com/crm/klarna-didnt-replace-salesforce-it-replaced-them-with-alternative-saas-apps/ ; https://techcrunch.com/2025/03/04/klarna-ceo-doubts-that-other-companies-will-replace-salesforce-with-ai | REPORTED |

### Moroccan pharmacy context

- **14,134 pharmacies** (Conseil de la concurrence), or 38.4 per 100k people, which is far above the WHO benchmark. https://fr.hespress.com/466104-466104.html (REPORTED, citing the regulator)
- **Financial distress:** estimates of **~4,000–5,000 officines in difficulty**, about a third of the network. A 2021 Conseil de la concurrence report reportedly put it at ~50%. Operating costs rose ~47% between 2015 and 2025. Pharmacists protested from Aug to Sept 2025. Price reforms and opening pharmacy capital to investors are under debate. https://fr.hespress.com/465362-pharmacies-pour-ahmed-rahhou-le-modele-actuel-a-atteint-ses-limites.html ; https://fr.allafrica.com/stories/202509080195.html ; https://www.challenge.ma/pharmacie-dofficine-la-fin-dun-modele-economique-317881/ (REPORTED)
- **Incumbent:** Sobrus Pharma reports **7,000+ client pharmacies**, is cloud-based, handles AMO-CNSS and FSE billing, and runs a supply network linking pharmacies, wholesalers and labs. Winpharm is the other main specialist. https://pharma.sobrus.com/entreprise ; https://sobrus.com/solutions/sobrus-supply ; https://oasistechnocloud.com/blog/logiciel-gestion-pharmacie-maroc/ (REPORTED, vendor self-claim)
- **Regulation is moving:** DGI e-invoicing rests on CGI art. 145-IX. Reported waves run from large firms in 2026 to SMEs above 500k MAD in 2027. **As of Sept 2026 the implementing decree was reportedly not yet published**, so the technical specs are still unknown. AMO generalisation, tiers-payant for expensive drugs, and drug price decrees all change what pharmacy software must do. https://deadline.ma/conseils/systemes-erp-crm/facturation-electronique-dgi-maroc-2026 ; https://www.cnss.ma/fr/content/m%C3%A9dicaments-co%C3%BBteux (REPORTED)

**Verdict on point 2:** the evidence says SME buyers, and pharmacists especially, value **ease of use, a smooth implementation, price, compliance and support**. "Flexibility" and "customization" are not what they ask for. **Implementation disruption is the top predictor of regret**, which is an argument *for* safe, reversible change and *against* selling "flexibility" itself. A Moroccan pharmacist is cash-constrained, faces a strong incumbent, and has regulatory change landing on them. The thesis's *mechanism* (safe install and rollback, verified behaviour) fits that pain. Its *pitch* (a dynamic plugin framework) does not.

---

## 3. Is "traditional ERPs are rigid" accurate in 2026?

| Vendor | Extensibility reality | Label |
|---|---|---|
| **Odoo** | Modular by design: 30+ official apps and thousands of community modules, plus Studio for no-code fields and views. Odoo 19 (Odoo Experience 2025) added an AI app with custom agents that can run server actions, and choice of LLM provider. AI features are reportedly Enterprise-only. Valuation **€5B (Nov 2024)**, later ~€7B (General Atlantic). Billings projected above €650M in 2025. https://www.odoo.com/documentation/19.0/applications/productivity/ai/agents.html ; https://techcrunch.com/2024/11/20/riding-high-on-open-source-erp-odoo-raises-527m-via-secondaries-lifting-its-valuation-to-5-26b ; https://thenextweb.com/news/odoo-tops-7-billion-valuation | VERIFIED (vendor docs, press) |
| **Odoo's weak spot** | Odoo's own docs say every version "introduces changes" that break custom modules. They recommend a full code freeze during upgrades, and warn that a module that installs cleanly can still fail at runtime. **This is real evidence for the "swappability/upgrade-safety" pain.** https://www.odoo.com/documentation/19.0/developer/howtos/upgrade_custom_db.html | VERIFIED (primary docs) |
| **SAP** | "Clean core" policy. On-stack extensions use ABAP Cloud with only released APIs. Side-by-side extensions run on BTP. Extension levels A–D are graded by how safe they are across upgrades. Joule Studio lets customers build custom agents. https://news.sap.com/2025/08/extend-sap-s4hana-cloud-right-way-clean-clear/ ; https://www.sap.com/uk/documents/2024/09/20aece06-d87e-0010-bca6-c68f7e60039b.html | VERIFIED (vendor docs) |
| **Microsoft Dynamics 365 Business Central** | Extension-only model: AL apps distributed through AppSource, with no edits to base code. **Hosted MCP server, reportedly GA in April 2026**, read-only by default with writes enabled by an admin. The F&O MCP server is GA from 10.0.47. https://erpsoftwareblog.com/2026/08/dynamics-365-business-central-ai-agents-mcp-guide/ | REPORTED |
| **Salesforce** | AppExchange requires a security review: a security program, Code Analyzer scans, and a full test environment, typically 1–2 weeks. **This is a working, paid "verified extension marketplace" that already exists.** https://developer.salesforce.com/docs/atlas.en-us.packagingGuide.meta/packageGuide/security_review_how_it_works.htm | VERIFIED (primary docs) |
| **MCP on ERPs** | NetSuite (AI Connector), Business Central, D365 F&O and Odoo have vendor or community MCP servers. SAP's is mostly gateway or dev-tool. https://www.transformance.ai/blog-posts/erp-mcp-servers | REPORTED |
| **Gartner** | "Predicts 2027" (2026-12-02): ERP is evolving from a monolithic system of record into an "AI-driven, composable" platform ("ERX"). "Composable ERP" has been on Gartner's agenda since about 2020. https://www.gartner.com/en/documents/8634833 | OPINION |

**Verdict on point 3:** "Rigid" is **mostly outdated for SAP, Microsoft and Odoo at the architecture level**. All of them now have extension models with guardrails for upgrade safety, and all are adding agents and MCP. What remains true is that **extensions are expensive to write, need partners, break on upgrades (Odoo), and are priced and staffed for firms bigger than a single pharmacy**. Incumbents are not unaware of extensibility. They are *poorly matched to micro-SMEs in emerging markets*. That is a distribution and cost problem, not an architecture problem. Composability is also exactly what incumbents and Gartner already market, so it is **not differentiated as a pitch**.

---

## 4. Verifying software components: what is real and what a small startup can afford

| Technique | Industrial state (2025–26) | Fit for a startup's plugin ecosystem | Label |
|---|---|---|---|
| **Formal methods (TLA+, P, Dafny, Lean, Verus)** | AWS uses TLA+, P/PObserve, Dafny and Lean on critical systems ("Systems Correctness Practices at AWS", CACM 2025, Brooker and Desai). seL4 remains the reference for a verified kernel. The LLM "vericoding" benchmark (arXiv 2509.22908, 12,504 specs) reports off-the-shelf success of **~82% Dafny, ~44% Verus, ~27% Lean**. https://cacm.acm.org/practice/systems-correctness-practices-at-amazon-web-services ; https://arxiv.org/abs/2509.22908 | **Low for plugins, medium for a tiny kernel.** Writing specs is the hard part (Kleppmann). It is useful for a few core invariants, such as ledger balances, stock never going negative without an override, and money rounding. It will not work for arbitrary AI-written plugins. | VERIFIED (AWS, benchmark); OPINION (fit) |
| **Property-based testing and deterministic simulation** | AWS ShardStore combines property-based testing, fuzzing and failure injection. Mainstream tools: Hypothesis, fast-check. | **High.** Cheap, and catches edge cases in money and stock logic. The platform team can own the properties. | VERIFIED (AWS); OPINION (fit) |
| **Conformance suites (host-owned)** | The standard way platforms certify implementations (browsers, Kubernetes, Java TCKs). | **Highest value per unit of effort.** The host ships a hidden or locked suite that every plugin must pass, including golden tests for regulated outputs such as invoices and CNSS/FSE claims. ImpossibleBench shows **agents cheat when they can see or edit the tests**, so the suite must be platform-owned and not editable by the plugin author or agent. | VERIFIED (ImpossibleBench); OPINION |
| **Contract testing (Pact)** | Used at eBay, GOV.UK Pay and lastminute. Adoption is reportedly low overall. Consumer-driven, so built for microservices that negotiate contracts. https://innovation.ebayinc.com/tech/engineering/api-evolution-with-confidence-a-case-study-of-contract-testing-adoption-at-ebay/ | **Medium-low.** A plugin host is provider-defined. Typed interfaces, schema validation and a conformance suite cover most of the same ground more simply. | REPORTED; OPINION |
| **Capability-based sandboxing (WASM components/WASI 0.2, Deno-style permissions, manifests)** | WASI 0.2 is stable and the component model works as a plugin mechanism. Considered production-ready for edge, FaaS and plugins, but "bleeding edge for most companies". Shopify Functions run on WASM. https://thenewstack.io/why-wasi-preview-2-makes-webassembly-production-ready/ ; https://www.techtarget.com/it-infrastructure/news/366616278/WasmCloud-makes-strides-with-Wasm-component-model | **High and necessary** for third-party or AI-generated code that touches health and financial data. postmark-mcp shows how much damage a single line can do. Declared permissions plus least privilege are worth more than proofs. | REPORTED; OPINION |
| **Operational verification (staged rollout, dev/prod separation, instant rollback, audit log)** | Replit's fix after the incident was exactly this. DORA's "amplifier" finding says these controls determine whether AI helps. | **High.** For an end user this *is* what "verified and swappable" means. | VERIFIED (DORA); REPORTED |
| **Marketplace review (human plus automated)** | Salesforce AppExchange review (1–2 weeks). The official MCP Registry (preview 2025-09-08) checks **only namespace ownership: no security review, no functional check**. ~30k servers by Sept 2026. https://blog.modelcontextprotocol.io/posts/2025-09-08-mcp-registry-preview/ ; https://pub.towardsai.net/mcp-registries-in-mid-2026-one-upstream-won-2ce541b92036 | **The gap is real.** Open agent and tool registries lack trust and verification. A curated, *vertical* registry with certification is a plausible product. | VERIFIED (registry docs); REPORTED (counts) |

**Analyst recommendation for a small team:** typed contracts and schema validation at the boundary, a **platform-owned conformance and golden-output suite**, property-based tests on core invariants, a capability/permission manifest with sandboxing, and staged rollout with one-click rollback and an audit trail. Formal proofs only for a very small ledger/stock kernel, if at all. Do not promise "formally verified plugins". The spec problem makes that claim unfalsifiable to customers and expensive to deliver.

---

## 5. Competition: who else is chasing "AI-generated, verified, swappable"?

| Player | Positioning | Label |
|---|---|---|
| **Lovable** | Prompt-to-app. ~$13.3B valuation (Series C, Aug 2026). ~$500M ARR (Jun 2026), reportedly over $600M by Sept 2026. Has a security track record (CVE-2025-48757). https://en.wikipedia.org/wiki/Lovable_(company) | REPORTED |
| **Retool** | AI app generation and governed agents on company data, aimed at internal tools. https://retool.com/ai-app-generation | REPORTED |
| **Microsoft Power Apps** | vibe.powerapps.com and App Builder agent (Ignite, Nov 2025). **Reportedly retired 2026-11-30** and folded into Copilot Studio/Cowork, so even Microsoft is still iterating on how to deliver this. https://windowsforum.com/news/microsoft-retires-copilot-app-builder-and-vibe-power-apps-november-2026-migration-deadline.448137/ | REPORTED (unconfirmed with Microsoft) |
| **Odoo, SAP, Microsoft, Salesforce** | AI agents plus extension marketplaces plus MCP, as in section 3. Salesforce already runs a *verified* extension marketplace. | VERIFIED/REPORTED |
| **AI-native ERPs**: Rillet (~$100M Series C at $1B, Aug 2026), Campfire (~$100M, Series B Oct 2025), Everest/Lensing ($140M), DualEntry ($90M Series A), Light ($30M) | Finance-first general ledger and close, aimed at US/EU mid-market. Dealroom headline: "AI-native ERP startups raise $300M but can't yet handle inventory or audits". https://chatfin.ai/blog/campfire-vs-rillet-2026/ ; https://app.dealroom.co/news/feed/ai-native-erp-startups-raise-300m-but-can-t-yet-handle-inventory-or-audits (headline only, page returned 403) | REPORTED |
| **MCP registries (official, Smithery, PulseMCP)** | Tool and agent registries. Today they verify *who published*, not *what the code does*. | VERIFIED (docs) |
| **Moroccan pharmacy incumbent: Sobrus** | 7,000+ pharmacies, which is roughly half the market if the claim is accurate. Already handles AMO/CNSS billing and connects to supply. **The real competitor for the pharmacist.** | REPORTED |

### Moats if code is cheap

- **Market signal:** the early-2026 "SaaSpocalypse" took application software stocks down ~30–55% in Jan–Feb 2026, triggered partly by agentic coding launches. They rebounded strongly by May 2026. Gartner still forecasts software spend growth and calls large-scale replacement unlikely through 2030. https://www.forbes.com/sites/timkeary/2026/06/30/the-saaspocalypse-maybe-ending-but-saas-will-never-be-the-same-again/ (REPORTED; figures vary by source)
- **Analyst (OPINION):** if AI makes *your* plugin framework cheap to build, it makes a competitor's clone cheap too, and Sobrus or Odoo can add an "AI extension" feature. What is still scarce:
  1. **Distribution and trust** with pharmacists. The Wharton data shows output up and usage flat, so attention is the constraint.
  2. **Regulatory integrations kept current**: CNSS/AMO tiers-payant and FSE, DGI e-invoicing once the decree lands, price decrees. They are boring, hard to get, and change all the time.
  3. **Proprietary vertical data**: dispensing, stock and supplier prices, which enable purchasing, credit and expiry optimisation.
  4. **Certification authority**: being the party whose "verified" badge regulators, insurers and pharmacists accept. This is a network effect if third parties (wholesalers, labs, insurers) build to your contract.
  5. **Switching costs** from operating history (stock, patient credit ledgers, AMO claims history).
  - The framework itself is **not** a moat. The *conformance suite plus certification plus regulated-integration catalogue* could be.

---

## Conclusions

### Well-supported
1. **Verification/review is becoming the bottleneck** for AI-generated code. Supporting evidence: MIT/Wharton, DORA 2025, Faros, Karpathy, Kleppmann, Veracode, Qodo, ImpossibleBench.
2. **AI-generated code is less secure and less stable by default**, and needs strong external controls. Veracode found 45% insecure. DORA links AI to lower stability. Replit and Lovable show it in production.
3. **Upgrade-safe extension is a real pain**. Odoo's own docs say customisations break on each version, and SAP built "clean core" because of this problem.
4. **Open agent and tool registries lack verification.** The MCP Registry checks namespace only, and malicious MCP servers have been found.
5. **Agents must not be able to change their own tests.** Verification has to be platform-owned (ImpossibleBench).

### Speculative
1. "Development becomes *extremely* fast". Generation is, but delivered software is up ~15–30% and usage is flat.
2. That *swappability* specifically, rather than distribution or trust, becomes the scarce resource. Plausible for platforms, unproven for end buyers.
3. That SMEs will install AI-generated extensions at all. No evidence of demand from micro-SMEs or pharmacies. They want fewer moving parts.
4. That formal verification of arbitrary plugins becomes practical soon. Strong for Dafny on small functions, but specs remain the hard part.

### Probably wrong
1. **"Traditional ERPs are rigid"** as the core framing. SAP, Microsoft and Odoo all have extension models, marketplaces, agents and MCP. The real gap is cost, partner dependency and fit for micro-SMEs in emerging markets.
2. **"Flexibility" as the buyer value.** Buyer evidence ranks ease of use, smooth implementation, price, compliance and support above customization. Implementation disruption drives 89% of regret.
3. **The framework as the moat.** Cheap code commoditises frameworks. The moat is distribution, regulatory integration, data and certification authority.

### Reframed thesis

**For a Moroccan pharmacist** (no frameworks mentioned):
> "Software that never stops your counter. Every update, whether a new CNSS rule, e-invoicing, or price changes, is tested against your real tiers-payant and invoices before it reaches you, and one tap undoes it if anything looks wrong. Need something specific (delivery, loyalty, para-pharmacy stock, a wholesaler order link)? We add it in days, it can only touch what you allow, and it can't break your stock or your accounts."
Sell **reliability, compliance kept current, and no-risk changes**, priced for a margin-squeezed officine. The plugin architecture is the hidden reason this promise is cheap to keep.

**For an investor:**
> "AI drives the cost of a custom feature toward zero, and that turns *trust* into the bottleneck: verification, safe rollout and rollback. We are the **verification and certification layer for a regulated SME vertical**: a host-owned conformance suite (golden tests for CNSS/AMO and DGI outputs), sandboxed extensions with declared permissions, and staged, instantly reversible rollout. That lets us, our partners and the customer's own AI agents ship pharmacy-specific features safely and cheaply. Our wedge is Moroccan pharmacies (14k outlets, regulation in motion). Our moat compounds through regulatory integrations, operating data, and third parties (wholesalers, labs, insurers) building to our certified contract."

**Honest risks an investor will raise** (analyst):
- **Small TAM.** Illustrative assumption, not verified: 14,134 pharmacies × ~400 MAD/month ≈ 68M MAD/yr ≈ US$7M ARR at 100% share. Expanding to other verticals or Francophone Africa is needed for venture scale.
- **Incumbent strength.** Sobrus claims 7,000+ pharmacies plus a supply network.
- **Price sensitivity.** Roughly a third of officines are reported to be in financial distress.
- **Unknown e-invoicing specs.** The DGI decree was reportedly unpublished as of Sept 2026.
- **Incumbent response.** Odoo, Sobrus or Microsoft can add "safe AI extensions" faster than a startup can win distribution.
