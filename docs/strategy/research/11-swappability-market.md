# 11 — Is "swappability" the scarce thing? A market test

Research date: 2026-12-06. Stance: skeptical analyst.

**Claim under test:** "In the age of AI, anybody can build anything. The scarce thing becomes SWAPPABILITY of modules: being able to replace one module or extension with another safely."

**Labels**
- **VERIFIED**: I read the primary document, dataset, filing or official text.
- **REPORTED**: press, a vendor survey, or a secondary summary I could not check against the primary source.
- **OPINION**: a named person's or firm's argument, or my own inference (marked "analyst").

**Not repeated here** (see earlier reports): AI productivity and quality data, buyer-value surveys (Capterra, Panorama), ERP extensibility facts, ONDC/Peppol/open-banking history, Sobrus/Sophatel/Blink facts. Sources: `04-ai-thesis.md`, `03-global-precedents.md`, `07-erp-extensibility.md`, `02-competition.md`, `01-morocco-market.md`.

**Sourcing caveat:** many figures below come from search summaries. Items marked VERIFIED were fetched and read. Check any REPORTED number before it goes into a deck.

---

## 0. Verdict up front

**The claim is mostly wrong as stated, partly right after reframing.**

- **Wrong as stated.** Buyers say they fear lock-in. They pay for fewer vendors, suites and all-in-ones. Suite vendors (Odoo, Toast) are growing fastest in exactly the SME segment Bridger targets. Swappability is a *property* buyers like in the abstract, not a product they buy. Where it became a product (Docker, MACH, unified APIs), value mostly flowed to whoever *operated or governed* the network, not to whoever made things swappable.
- **AI cuts both ways.** It makes the *code* side of switching cheap: migrations that used to take years now take weeks. That commoditises "swappable by design" architecture. Incumbents respond by locking up *data access* instead (Slack API terms 2025, SAP API policy 2026, "tollgating"). Lock-in is moving from code to data rights and to who holds the certified pipe.
- **Partly right after reframing.** What is scarce is **trusted, authorised, certified interchange**: the right to connect, a conformance badge a regulator or counterparty accepts, liability for the result, and the work of keeping connections running. Regulators create that scarcity (CNSS FSE homologation, DGI e-invoicing platforms, France's Ségur referencing, Peppol accreditation, the EU Data Act).
- **Monetisation is the hard part.** Standards bodies are cost centres funded by incumbents or the state. The money goes to (a) the software vendor that conforms first and best, (b) accredited intermediaries such as access points, and (c) whoever owns distribution. A startup that both *owns the standard* and *competes on the product* will not get competitors to adopt its standard.

---

## 1. Who actually pays for swappability today?

### 1a. Suite vs best-of-breed, consolidation

| Evidence | Finding | Label | Direction |
|---|---|---|---|
| BCG, "Suite or Best of Breed: Seven Questions…" (5 Aug 2025). >300 C-level leaders at >$1B firms in EU/NA, plus 600 IT buyers | **63%** want to consolidate vendors in the coming years. Best-of-breed users cite complex integration (66%), data inconsistency (55%) and vendor management (51%). **39%** of best-of-breed users spend >20% of IT budget on integration, vs 29% of suite users. Orgs averaged >1,000 apps, only 29% integrated. **51%** of those facing changing conditions value being able to replace tools. Sector split: manufacturers 65% suite, BFSI ~75% best-of-breed. https://www.bcg.com/publications/2025/seven-questions-smarter-applications-strategy | VERIFIED (fetched; consultancy survey) | AGAINST overall. FOR a minority (the 51%, BFSI) |
| Futurum, "Enterprise Software Spending Lags Behind Stated Platform Consolidation Goals" (19–20 Oct 2026) | Among consolidators (n=478, 2H 2026): **47.3%** replaced point tools with suites/platforms, **44.7%** with *new point solutions*, **7.9%** with AI-native or vibe-coded apps. Platform suites' share of adoption citations is flat: 48.4% (Oct 2024), 49.3% (Oct 2025), 48.6% (Oct 2026). Long-tail "Replacing" rose from 8.5% to 10.4%. https://futurumgroup.com/?p=96927 | VERIFIED (fetched) | MIXED. People talk consolidation, budgets don't move, and replacement churn is rising, which is evidence that swapping happens |
| Zylo 2026 SaaS Management Index (29 Jan 2026; $75B spend, 40M licences) | App counts "largely flat" YoY. Large enterprises add **21 apps/month**. AI-native app spend **+108%** overall. Business units control 81% of SaaS spend. https://zylo.com/news/2026-saas-management-index | VERIFIED (press release) | FOR (high churn means tools *are* being swapped) |
| BetterCloud 2026 State of SaaS (15 Jul 2026; n=525) | After two years of consolidation, apps per org are **up 11% YoY**. Mid-market up 41% (116 → 164). | VERIFIED (fetched) | FOR (sprawl is back) |
| Gartner via secondary: 75% of orgs pursuing vendor consolidation (2022, up from 29% in 2020) | Dated | REPORTED | AGAINST |

**Read (analyst):** large enterprises *do* swap tools constantly: 21 new apps a month, and long-tail replacement rising. That churn is managed by procurement, iPaaS and SaaS-management tools. Nobody pays a premium for an architecture that makes swapping "safe". They pay for integration and governance tools (section 4) and for suites that make swapping unnecessary.

### 1b. Composable / MACH backlash

| Evidence | Finding | Label |
|---|---|---|
| VTEX pauses MACH Alliance support (Mar 2025) | Co-CEO Mariano Gomide de Faria called MACH "dogmatic". He said fully composable architectures falter because standardising and auditing security across many vendors is hard, and spoke of "hidden costs, operational nightmares". https://retailtechinnovationhub.com/home/2025/3/26/vtex-ceo-mariano-gomide-de-faria-slams-dogmatic-mach-alliance-as-his-company-pulls-support | REPORTED (trade press quoting LinkedIn post) |
| commercetools layoffs (Feb 2025) | ~10% workforce cut. Shopify named as a main competitor moving up-market. Peak valuation had been $1.9B. https://techcrunch.com/2025/02/26/commercetools-a-pioneer-in-headless-commerce-lays-off-dozens-of-staff ; https://www.digitalcommerce360.com/2025/02/27/commercetools-layoffs-restructurings/ | REPORTED |
| MACH Alliance 2026 report | 92% "implemented or actively adopting" composable, 71% wide/full. Self-reported by the alliance's own survey. https://register.machalliance.org/hubfs/2026%20Enterprise%20technology%20report%20(Annual%20research)/MACH%20Alliance%20Enterprise%20Technology%20Report.pdf | REPORTED (interested party) |
| Gartner on composable ERP | Has promoted "composable ERP" since ~2020. In Dec 2026, "ERX" (see 04). A Feb 2026 Gartner release says most CFOs are early in cloud-ERP adoption, held back by data quality, integration complexity and skills. Rimini Street-linked survey: 36% think traditional ERP will become obsolete in favour of composable, yet **97%** say their current ERP mostly meets requirements. https://www.theregister.com/2026/01/19/erp_survey_rimini_street/ | OPINION / REPORTED |

**Read:** composability is real at the enterprise *architecture* level. As a *buyer-facing value proposition*, it hit a wall of integration and security-audit cost. VTEX named precisely the problem Bridger wants to solve: auditing many vendors. That supports the "verification" half of the thesis and undermines the "swappability is what buyers want" half.

### 1c. SMEs prefer all-in-one

| Evidence | Finding | Label |
|---|---|---|
| **Odoo** (Brussels Times, 24 Sep 2026) | €10B valuation (CEO statement, not a priced round). 2026 turnover **+48%** YoY. Revenue €620M (2025). **28M users** (~20% paying). First price rise in 4 years, ~20%. https://www.brusselstimes.com/2332306/odoo-announces-e10-billion-valuation-and-a-partial-price-increase | VERIFIED (fetched; company statements) |
| **Toast** Q3 2026 (reported 3 Nov 2026) | ~189,000 locations (+21%). ARR $2.5B (+24%). An all-in-one restaurant POS + payments + payroll suite. https://seekingalpha.com/pr/20711782 ; https://quartr.com/events/toast-inc-tost-q3-2026_oj3mmsc7 | REPORTED (via release mirrors) |
| LSA/Localogy Modern Commerce Monitor (2019) | **79%** of SMBs prefer one provider for most or all core functions. Only **7%** had actually consolidated. https://www.localogy.com/?p=28568 | REPORTED (old) |
| vcita 2025/2026 SMB reports | 79% use ≥2 tools, and 90% of those would prefer one. A "Great Consolidation". https://intandem.vcita.com/content-hub/the-2026-small-business-digital-adoption-report | REPORTED (vendor) |

**Read:** in SMEs the winning bundle is "one vendor, one bill, it works". Odoo is modular *inside* one vendor's walled garden, with its own app store. That is the closest real-world analogue to what Bridger builds, and Odoo sells it as *breadth and price*, not swappability.

### 1d. Share citing lock-in as a concern

| Evidence | Finding | Label |
|---|---|---|
| Parallels 2026 State of Cloud Computing (17 Feb 2026; n=540 US/UK/DE IT pros, Nov 2025) | **94%** "concerned about vendor lock-in", nearly half "very concerned". Data sovereignty 84%. The scope is DaaS/VDI. No ranking against cost or security. https://www.parallels.com/newsroom/news/press-releases/20260217-cloud-survey/ | VERIFIED (fetched; vendor survey) |
| SUSE global survey (~600 tech leaders) | **50%** call lock-in a critical or major issue. https://www.luxembourgreport.com/article/900439486-new-global-research-shows-ai-fueling-hybrid-and-private-cloud-adoption-while-u-s-concerns-around-vendor-lock-in-and-digital-sovereignty-heat-up | REPORTED |
| I found **no** 2025–26 survey ranking lock-in as the *top* purchase criterion, enterprise or SME. | — | Gap |

**Read:** "concern" runs at 50–94%. Behaviour (1a–1c) says buyers trade lock-in for convenience. Lock-in concern makes a good *objection-handler* and a poor *wedge*.

---

## 2. Switching costs: weaker or stronger with AI?

### 2a. FOR "AI makes switching cheap"

| Evidence | Finding | Label |
|---|---|---|
| Amazon Q / Java upgrades (Jassy, Aug 2024) | Java 17 upgrade time fell from ~50 developer-days to hours. "4,500 developer-years" saved, ~$260M annualised gains. "Tens of thousands" of apps; 30,000 per secondary reports. https://aws.amazon.com/blogs/devops/amazon-q-developer-just-reached-a-260-million-dollar-milestone ; https://the-decoder.com/amazons-ai-assistant-saves-4500-years-of-development-time-ceo-andy-jassy-says/ | REPORTED (CEO self-promotion) |
| Google, "How is Google using AI for internal code migrations?" (arXiv 2501.06972, Jan 2025) and "Migrating Code At Scale With LLMs At Google" (arXiv 2504.09691) | ~**50%** migration time cut, even after human review. 80% of CL modifications AI-authored. Second paper: 39 migrations by 3 devs over 12 months, **74.45%** of code changes LLM-generated. Experience reports, not controlled studies. https://arxiv.org/abs/2501.06972 ; https://arxiv.org/abs/2504.09691 | VERIFIED (abstracts) / REPORTED (secondary figures) |
| Airbnb Enzyme→RTL (Mar 2025) | ~3,500 test files in **6 weeks** vs 1.5 engineer-years estimated. 75% done in 4 hours, 97% after retries, last 3% by hand. https://airbnb.tech/?p=366 | VERIFIED (company eng blog via secondary) |
| Pragmatic Engineer, "We need to talk about migrations with AI" (27 Aug 2026) | Asana removed Enzyme in ~1.5 eng-weeks for ~$12K in model costs, vs a "$6M / 5 years" estimate that the author calls inflated. Uber JUnit4→5: 600k tests in 4 months with 2 engineers. Bun Zig→Rust: 530k LOC in 2 weeks, $165K API cost. Caveat: planning, verification loops and human oversight were still required. https://blog.pragmaticengineer.com/the-pulse-we-need-to-talk-about-migrations-with-ai/ | REPORTED (fetched; secondary on case studies) |
| a16z Growth, "Good News: AI Will Eat Application Software" (2 Mar 2026) | "**Switching costs are perhaps the one moat that really is going to change.**" AI reduces migration friction. Also: "code is never where the value has lived". https://a16z.com/good-news-ai-will-eat-application-software/ | OPINION (fetched) |
| Gartner (1 Jul 2026) | Up to **$234B** of enterprise app spend "at risk" from "agentic arbitrage" by 2030, ~20% of enterprise SaaS spend. AI-native firms could become the orchestration layer. https://www.gartner.com/en/newsroom/press-releases/2026-07-01-gartner-says-us-dollars-234-billion-in-enterprise-application-software-spend-is-at-risk-from-agentic-artificial-intelligence | OPINION (forecast) |
| CEO Dinner Insights (20 Feb 2026) | Contract terms reportedly shrinking from 5-year to 1-year deals, so contractual lock-in is weakening. https://ceodinner.substack.com/p/was-the-saas-mageddon-a-mirage | REPORTED (roundtable) |

**Implication (analyst):** if AI moves a codebase between frameworks in weeks, it can also move a pharmacy's stock and sales history between two schemas in days. **"Swappable by design" is exactly what AI commoditises.** An AI agent can write the adapter after the fact. Designed-in swappability saves you the cost of a migration that is itself getting cheap fast.

### 2b. AGAINST: lock-in persists or is moving elsewhere

| Evidence | Finding | Label |
|---|---|---|
| Salesforce Slack API terms (29 May 2025) | Bans bulk export, persistent copies and indexes of Slack data, and restricts LLM use. Glean told customers it would "hamper your ability to use your data with your chosen enterprise AI platform." https://www.hunton.com/privacy-and-cybersecurity-law-blog/salesforce-locks-down-slack-data-time-to-review-your-slack-api-terms | REPORTED (law-firm analysis) |
| SAP API Policy (2026) | Third-party AI agents and bulk extraction are routed through SAP-endorsed paths, and ODP-RFC pipelines are reportedly blocked from June 2026. Gartner (Jul 2026 abstract): the policy "increases lock-in and can lead to unbudgeted costs". Forrester: "SAP Is Attempting To Become The Gatekeeper Of Enterprise AI". https://www.gartner.com/en/documents/8129929 ; https://www.forrester.com/blogs/sap-is-attempting-to-become-the-gatekeeper-of-enterprise-ai-cios-should-push-back/ ; https://www.theregister.com/2026/04/29/new_sap_api_policy_provokes/ | OPINION (analysts) / REPORTED |
| Deloitte, "SaaS tollgating" (17 Jun 2026) | Vendors add "tollgating" fees and metering on access to data enterprises treated as their own. What is new is *enforcement*. Risk of "a perpetual markup on their own AI programs". One firm calls its old contract's data-access terms "worth its weight in platinum". https://www.deloitte.com/us/en/insights/topics/technology-management/saas-tollgating-enterprise-ai-architecture.html | OPINION (fetched) |
| ServiceNow "Action Fabric" (Knowledge 2026) | External agents must pass through a ServiceNow integration layer. https://www.pymnts.com/artificial-intelligence-2/2026/servicenow-sap-and-workday-make-ai-agents-pay-to-play/ | REPORTED |
| CEO Dinner Insights (Feb 2026) | "Systems of record are not defended by their code." Lock-in is organisational: retraining, process, risk, politics, and the "implementer's dilemma". AI cuts the technical share, not the organisational share. | OPINION (fetched) |
| French officine software (LGO) | Switching LGO is "pas si fréquent". New owners usually keep the contract (Le Quotidien du Pharmacien, 2015). Groupements (UDGPO, Ospharm) campaigned for pharmacists' ownership of their database (2017). https://www.lequotidiendupharmacien.fr/gestion-de-lofficine/agencement-equipement/cest-facile-de-changer-dediteur | REPORTED (old) |
| Morocco: CRPOS complaint (2026) | Pharmacies "lose access to their own data if the contract ends". Data reportedly sold to labs and held abroad. See `02-competition.md` §5. | VERIFIED as reported (prior report) |

**Read:** AI lowers the *engineering* cost of switching. Incumbents answer by raising the *permission* cost: who is allowed to read the data, through which certified pipe, at what toll. **Lock-in is migrating from code to data-access rights, certification and the operating relationship.** Architecture cannot solve that. Law, contracts and regulators can, which leads to section 3.

---

## 3. Regulation that mandates swappability

| Regime | What it mandates | Status (Dec 2026) | Label |
|---|---|---|---|
| **EU Data Act**, Ch. VI (switching between data-processing services) | Switching rights and a 2-month termination notice, applicable from **12 Sep 2025**. Switching charges capped at cost until **12 Jan 2027**, then banned, including egress fees (Art. 29). Early-termination penalties are a separate grey zone. https://www.bundesnetzagentur.de/SharedDocs/A_Z_Glossar_DataAct_ENG/S/switching-charge.html ; https://www.dlapiper.com/en-lu/insights/publications/2025/07/understanding-switching-termination-rights-under-the-data-act | In force | VERIFIED (regulator glossary) / REPORTED (law firms) |
| **EU DMA interoperability** (Apple) | 19 Mar 2025 specification decisions: 9 iOS connectivity features, free, documented, plus a request process with a ≥3-release deprecation notice. https://digital-markets-act.ec.europa.eu/developer-portal/interoperability/apple-specification-proceedings-interoperability-connected-devices-and-request-based-process_en | In force. 2026 compliance outcome not checked | VERIFIED |
| **PSD3 / PSR** (EU) | Provisional agreement **27 Nov 2025**. Bans obstacles to open-banking access, plus fraud and IBAN-name checks. FIDA (financial data access) still in trilogue. https://www.europarl.europa.eu/news/en/press-room/20251121IPR31540/payment-services-deal-more-protection-from-online-fraud-and-hidden-fees | Final adoption not confirmed | VERIFIED (EP press) |
| **US Cures Act info-blocking / FHIR APIs** | Penalties up to $1M per violation for developers (from Sep 2023). HHS enforcement push announced 3 Sep 2025. Feb 2026 ASTP/ONC non-conformity notices to certified developers. ~1,600 complaints by Feb 2026. **No named penalty found.** Certification uses the Inferno (g)(10) FHIR test kit. https://hklaw.com/en/insights/publications/2026/02/the-wait-is-over-information-blocking-enforcement-is-officially-here ; https://inferno.healthit.gov/ | Enforcement ramping | REPORTED / VERIFIED (Inferno) |
| **France, Ségur du numérique (officine)** | **The state pays LGO vendors per pharmacy to ship a conformant, ANS-referenced version.** Vague 2 (arrêté in JO, 3 Nov 2026): ceiling **€765–1,071 HT per officine** by turnover band. 40% paid in advance, 60% on validation. Conformance is defined by REM-PHA-LGO-Va2 (SESAM-Vitale billing, DP compatibility, e-prescription, DMP feed, secure messaging interop). Work runs to 14 Feb 2029. Vague 1: 8 LGOs referenced, 95% of officines eligible (21 Feb 2023). https://esante.gouv.fr/sites/default/files/media/document/AF-PHA-LGO-Va2.pdf (§5.3) ; https://esante.gouv.fr/segur-numerique-sante/vague-2/dispositif-lgo-couloir-officine ; https://www.lequotidiendupharmacien.fr/gestion-de-lofficine/e-sante/vague-2-du-segur-numerique-pour-lofficine-creation-dun-programme-de-financement-dedie | Running | **VERIFIED** (PDF read) |
| **Open banking cost** (CFI, "Who Pays for What?", Mar 2026) | UK OBIE cost £30M (2017), £38M (2018), £47M (2019), £32M (2020), mostly paid by large banks. Brazil: FEBRABAN members spent ~R$2bn in 3 years, and banks covered 80–90% of shared costs. Australia CDR: industry ~A$1.5bn (2018–23). UAE Nebras: ~$8M in year one. If data is free, net data providers treat it as "a compliance exercise" and API quality suffers. Premium APIs are the main monetisation path. https://www.centerforfinancialinclusion.org/wp-content/uploads/2026/03/Who-Pays-for-What-Pricing-and-Monetization-Options-in-Open-Finance.pdf | — | VERIFIED (PDF read) |
| India ONDC | See `03-global-precedents.md`: retail fell after subsidies were cut. | — | (prior) |

### Morocco

| Item | Finding | Label |
|---|---|---|
| **Law 09-08** | Rights: information, access, rectification/erasure, objection. **No data-portability right** is listed. No pending replacement bill found. The CNDP president (2025) spoke of "aménager", not replace. https://chambers.com/practice-guides/guides/data-protection-privacy-2026/morocco/law-and-practice | REPORTED (law-firm guide) |
| **CNSS feuille de soins électronique (FSE)** | Testing, audits and **homologation** since Dec 2025. Any professional using their own software for FSE needs it **homologated by CNSS**. Pharmacy flow: scan the patient's QR code, prescription appears in the existing LGO, dispensing data goes to CNSS. Kénitra pilot end of Mar 2026, generalisation "by summer 2026" (Le Matin, 25 Mar 2026). May 2026: "one last technical step" before deployment. Another source: graduated over 2 years. **Current (Dec 2026) status not confirmed.** https://lematin.ma/societe/cnss-comment-fonctionne-la-nouvelle-feuille-de-soins-electronique/336558 ; https://www.212assurances.com/2026/05/20/feuille-de-soins-electronique-la-cnss-accelere-sa-transformation-digitale-et-promet-des-remboursements-plus-rapides/ ; https://lematin.ma/nation/amo-la-feuille-de-soins-electronique-pour-mars-2026/329430 | VERIFIED (fetched) / REPORTED |
| Law 54.23 (BO 7478, 29 Jan 2026) | Amends AMO law 65.00 to cover dematerialised care sheets. https://sanistas.com/dme-maroc-dossier-medical-electronique-2026/ | REPORTED |
| **DGI e-invoicing** | Clearance model, UBL format. A hybrid of the public platform and partner dematerialisation platforms (PPF/PDP) is reported. The **decree was still unpublished** as of Aug 2026. Vendors are approaching DGI to position themselves. https://fr.hespress.com/493956-facturation-electronique-les-entreprises-marocaines-face-a-un-nouveau-tournant-fiscal.html ; https://medias24.com/2026/04/17/dgi-electronic-invoicing-rollout-in-preparation-details-from-younes-idrissi-kaitouni/ | REPORTED |
| **ADD / GISRE** | Government interoperability platform: ~76 bodies, >95M transactions in 2024. Cadre général d'interopérabilité v6.0 (2024). **Government-to-government only**, nothing for private B2B. https://telquel.ma/sponsors/gisre-quand-les-administrations-se-parlent-le-citoyen-respire_1926575 | REPORTED |
| CRPOS homologation request (Mar 2026) | The profession asked the ministry, AMMPS and CNSS for homologation of officine software. No regulatory response found (`02-competition.md`). | VERIFIED as reported (prior) |

**Read:** where regulation creates swappability demand, it does so by (1) granting a **right** (Data Act, info-blocking), (2) defining a **conformance spec**, and (3) **paying or forcing incumbents** to meet it (Ségur, OBIE). In Morocco the only live levers are **CNSS homologation** and the coming **DGI e-invoicing platform accreditation**. Both are about *conformance to the state's interface*, not swappability between private modules. There is no Moroccan portability right to ride.

---

## 4. Integration as a market

| Evidence | Finding | Label |
|---|---|---|
| Gartner iPaaS (via Informatica/Boomi citing Gartner) | $5.9B (2022) → $7.8B (2023, +30.7%) → **>$9B (2024)**. Forecast >$17B by 2028. Third-party 2025 estimates range from $4.5B to $17.5B, so they are unreliable. https://www.informatica.com/about-us/news/news-releases/2025/05/20250522-informatica-named-a-leader-in-the-2025-gartner-magic-quadrant-for-ipaas.html | REPORTED (Gartner via vendor) |
| Workato FY26 (27 Feb 2026) | ARR **+35%** YoY (accelerating), net new ARR +50%, >700 customers above $100K ARR. Rebranded around "orchestration for the agentic era". https://www.businesswire.com/news/home/20260227618624/en/Workato-Reports-Record-Momentum-Defining-the-Future-of-Orchestration-for-the-Agentic-Era | REPORTED (company PR; page returned 403) |
| Zapier | Revenue undisclosed. Estimates ~$250M–$400M. "Several hundred million ARR", ~800 staff. https://sacra.com/c/zapier/ | REPORTED (estimates) |
| **Codat** (unified accounting API) | Repositioned to advisory intelligence for **commercial banks** (BMO, May 2026). Public Accounting API reference reportedly withdrawn 16 Sep 2026 ("relevant only to existing clients"). https://ffnews.com/newsarticle/fintech/codat-launches-advisory-intelligence-platform-bringing-real-time-data-ai-solutions-to-commercial-banks/ ; https://unified.to/blog/codat_vs_unified_which_should_you_use_for_accounting_integrations_in_2026 | REPORTED (withdrawal claim is a competitor's blog) |
| Merge (unified API) | Last confirmed round: $55M Series B, Oct 2022. Now positions as "integration infrastructure for software and agents", with Agent Handler (MCP gateway with auth, DLP, audit logs; Oct 2025). A $252M figure on an aggregator is **unconfirmed**. https://www.merge.dev/blog/announcing-merges-55-million-series-b ; https://merge.dev/agent-handler | VERIFIED (company pages) / unconfirmed |
| MCP | Donated to the Agentic AI Foundation (Linux Foundation), Dec 2025. ~97M monthly SDK downloads (Mar 2026). Official registry ~9,652 servers (May 2026 pull). Stacklok 2026: 41% of surveyed software orgs in production with MCP. Registry checks namespace only (see 04). https://en.wikipedia.org/wiki/Model_Context_Protocol ; https://ooty.io/blog/state-of-mcp-ecosystem-2026 | REPORTED |
| Leonis, "MCPs: Value Creation, Capture, and Destruction" (24 Jun 2025) | "once the connection layer is standardized, value doesn't live there." Value goes upstream to model providers and downstream to **vertical servers that embed compliance and risk logic**. Generic connector startups get undercut. https://leonisnewsletter.substack.com/p/mcps-value-creation-capture-and-destructionlesso | OPINION (fetched) |
| ATO (Australia) guidance on Peppol access points | Connectivity is a core service and **"switching costs are relatively minimal"**. Differentiation sits in translation, validation and automation that need business knowledge. https://www.ato.gov.au/businesses-and-organisations/einvoicing/einvoicing-for-businesses/getting-started-with-einvoicing-for-medium-and-large-businesses/select-a-peppol-access-point-for-einvoicing | REPORTED (search summary of regulator page) |
| Precedents on who captures a swappability standard | **Docker** made containers the portable unit, then sold its enterprise business to Mirantis (Nov 2019) as Kubernetes and managed cloud services captured the value. https://techcrunch.com/2019/11/13/mirantis-acquires-docker-enterprise/ . **HashiCorp** (multi-cloud portability via Terraform) sold to IBM for **$6.4B** (closed 27 Feb 2025) after relicensing Terraform to BSL (2023), which spawned the OpenTofu fork. https://newsroom.ibm.com/2025-02-27-ibm-completes-acquisition-of-hashicorp,-creates-comprehensive,-end-to-end-hybrid-cloud-platform | VERIFIED / REPORTED |

**Does AI shrink or grow integration?** Both. Spend on *orchestration, governance and secured agent access* is growing (Workato acceleration, Merge's MCP gateway, SAP/ServiceNow gateways). *Generic connector code* is commoditising (MCP, Codat's retreat, Leonis). **Value sits in operating, securing, certifying and taking liability for connections, and in the authorised access itself, not in the connector code.** HashiCorp shows a portability tool *can* be worth billions, but only with enterprise governance, operations and eventually a closed licence. That means portability *for* customers, sold by a vendor that captured the control plane.

---

## 5. If "anybody can build anything", what is scarce?

### Evidence

| Source | What it says is scarce | Label |
|---|---|---|
| a16z Growth (2 Mar 2026) | Network effects (ecosystem and data), brand in business-critical categories, cornered resources (proprietary data), process power (embedded workflow), counter-positioning. Switching costs are the moat that changes most. "the world is still short software." | OPINION |
| Crunchbase/Mighty Capital, 7 Powers on **576** AI B2B companies with ≥$50M rounds since 2025 (11 Sep 2026) | Cornered resources most common (44%) at the lowest multiple (2.6x EV per $ raised). **Switching costs "most crowded" (37%), ~4x.** Counter-positioning 5% prevalence, **5.3x** (highest). Network economies 5%, 4.2x. https://news.crunchbase.com/ai/moats-that-actually-work-moatti-mighty-capital/ | REPORTED (fetched; the article's own figures partly conflict) |
| Benedict Evans (2026 talks, via summaries) | Models become commodity infrastructure. Value moves to apps, workflow, proprietary data/context and GTM. **Distribution is the ultimate moat as software gets easier to build**, which favours incumbents. https://andybudd.com/archives/2026/06/what-designers-should-take-from-benedict-evans-latest-ai-deck | REPORTED (secondary) |
| Sequoia, Julien Bek, "Services: The New Software" (Mar 2026) | Sell the work (autopilot), not the tool. ~$6 of services per $1 of software. Liability sits with the AI company, so moats run deeper. https://sequoiacap.com/article/services-the-new-software | OPINION (via summaries) |
| Stratechery, "Salesforce AI Force, Agents as UI, The Race to Headless" (2026) | The UI is disappearing as a moat for everyone. https://stratechery.com/2026/salesforce-ai-force-agents-as-ui-the-race-to-headless/ | OPINION (paywalled, via snippet) |
| Satya Nadella, BG2 podcast (Dec 2024) | Business apps are "CRUD databases with business logic". Logic moves to agents, and the notion of business apps may "collapse". Exact wording varies across transcripts. https://www.windowscentral.com/microsoft/hey-why-do-i-need-excel-microsoft-ceo-satya-nadella-foresees-a-disruptive-agentic-ai-era-that-could-aggressively-collapse-saas-apps | REPORTED |
| CEO Dinner (Feb 2026) | Distribution and trust are scarcer than feature quality. Plus data ownership, governance, permissions, compliance and the installed base. | OPINION |
| BMO Commercial (2026) | Proprietary governed data with permissions and lineage, and deep workflow entrenchment. Code-based moats weaken. https://commercial.bmo.com/en/ca/insights/the-art-of-evaluating-software-companies-in-the-age-of-ai/ | OPINION |
| Gartner (Jul 2026) | Buyers will "deemphasize buying more new tools or dashboards". They want outcomes. | OPINION |

### Ranking for a vertical B2B startup in an emerging market (analyst; strongest evidence first)

1. **Distribution and trust with the end buyer.** Evans, CEO Dinner, a16z (brand), plus 04's Capterra data (implementation disruption drives regret). In Morocco: Sobrus claims 7,000+ pharmacies and Sophatel 4,000+. Everyone agrees on this one.
2. **Regulated access and certification.** Being homologated, accredited or referenced by CNSS, DGI or a professional body. Scarce *by decree*. Evidence: Ségur pays only referenced vendors, Peppol APs need accreditation, CNSS FSE requires homologation, and SAP and ServiceNow show that *controlling the certified pipe* is where incumbents now defend.
3. **Proprietary operating data and the system of record.** a16z, BMO, Insight, the Crunchbase prevalence data. In Morocco, labs already pay for pharmacy sell-out data (`02`), which is exactly why the profession is angry.
4. **Process power and workflow embedding.** a16z, BMO. Daily counter workflow, tiers-payant, stock.
5. **Network effects.** Rare (5%) but valued highly. A two-sided pharmacy↔wholesaler network would count, *if* it reaches density.
6. **Counter-positioning.** Rare and the most valuable multiple. *Relevant:* "your data is yours, we don't sell it to labs, you can leave with it" is a counter-position that the data-monetising incumbents cannot copy without hurting their revenue (analyst).
7. **Switching costs / lock-in.** Crowded, and the moat a16z expects AI to erode most.
8. **Swappability as such.** No source in this sweep names it as a scarce asset. Where it appears, it is a *buyer right* (Data Act), a *standard* (MCP, Peppol, MSV3) or a *feature of a suite* (Odoo apps). The value goes to the operator or governor.

---

## 6. The Moroccan pharmacy case

Context (prior reports): 14,134 officines, ~a third reportedly in distress. 66 wholesalers, six groups >84% (names anonymised). Wholesaler net margin 0.9% (2024). Officines pay wholesalers in ~97 days (2024). UGP alone handles 20,000 orders/day and 20,000 phone calls/day. No open pharmacy↔wholesaler standard; vendor networks instead (Sobrus Supply, PharmaLien, Blink). CRPOS alleged 3 vendors resold data from ~5,000 pharmacies (Apr 2026) and asked for homologation (Mar 2026).

| Stakeholder | Values "swappability"? | Would pay for it? | What they pay for instead | Label |
|---|---|---|---|---|
| **Pharmacist** | Yes, in a narrow form: *"I own my data and can leave with it"* is a live grievance (CRPOS: data lost on contract end, data resold). Swapping modules: no evidence of demand. | Unlikely as a line item. Price-anchored low (one vendor at 2,000 MAD/yr, `02`). Financially stressed. | A counter that never stops. CNSS/FSE compliance kept current. Multi-wholesaler ordering. Price. Support. Data not sold. | REPORTED + analyst |
| **Wholesaler** (66; 6 groups >84%) | Not of the pharmacy's software. They value **reach**: one integration that reaches pharmacies on *any* LGO (N×M → N+M). Big groups may *prefer* lock-in via their own portals (UGP, Soremed). | Possibly, per order or per connected pharmacy, *if* it cuts phone volume and DSO. A 0.9% net margin caps the price. | Order capture without calls. Fewer errors and returns. Collections and credit-risk visibility (97 days DSO, 18% unpaid per FNH). Catalogue/promo reach. | VERIFIED (CC A/6/25 via 01) + analyst |
| **Lab** | No. | — | Sell-out data, promotion, loyalty (Blink, Sobrus Labs). Now constrained by the CRPOS backlash. | REPORTED |
| **CNSS / regulators** (CNSS, DGI, AMMPS, CNDP, Conseil de la concurrence) | They want **conformance to their interface** (FSE homologation, e-invoicing UBL clearance) and supply-chain visibility. That is not module swappability. | No. They mandate, and at most fund (France's Ségur is the precedent; no Moroccan equivalent found). | Fraud control, traceability, faster reimbursement, data protection. | VERIFIED / REPORTED |
| **Developer / partner** | They value a **stable contract** and a conformance suite that tells them "you will work everywhere". | Only once distribution exists. Shopify paid ~$1.3B to partners in 2025, but only because Shopify has the merchants. https://www.shopify.com/news/a-world-with-more-builders | Access to 14k pharmacies, payments rails, the right to connect. | REPORTED |

### Is "trusted, verified interchangeability of connectors between pharmacies and wholesalers (a standard plus conformance)" a better framing?

**Yes, as a framing. No, as a business model by itself.**

- **Why better:** it names the real pain (N×M bespoke links, phone orders, delivery notes needing OCR, no standard, `02`). It names the scarce thing the evidence supports (certified, trusted interchange). And it matches how every working precedent looks: PharmaML, MSV3, Peppol, open banking and Ségur all had a spec, a conformance suite and a governing or mandating body (`03`, plus this report's §3).
- **Why not enough:**
  1. **Standards are cost centres.** OBIE ran £30–47M/yr paid by big banks. Brazil spent R$2bn. MSV3 and PharmaML are trade-association standards, and France *pays incumbents* €765–1,071 per pharmacy to conform. Nobody earned a venture return *from the standard*.
  2. **Owner–competitor conflict.** If Bridger owns the standard *and* sells a pharmacy LGO, Sobrus and Sophatel, who already run their own networks, have every reason not to adopt it. A credible standard needs neutral governance (e.g. the Ordre, an association of wholesalers, or CNSS), and that neutrality removes the capture.
  3. **Incumbents already sell the network.** Sobrus Supply and PharmaLien already connect pharmacies to wholesalers. "Interchangeability" competes with *their* closed network, and wholesalers integrate where the pharmacies are.
  4. **AI makes the adapter cheap.** If a wholesaler's ERP and three LGOs can be bridged by AI-generated adapters in days, the moat is not the adapter. It is the *authorisation to connect*, the *conformance badge pharmacies trust*, and *running it reliably*.

---

## 7. Conclusions

### Verdict
**"Swappability is the scarce thing": mostly wrong.**
- *Wrong* on buyers: SMEs buy suites (Odoo +48%, Toast +21% locations). Enterprises talk consolidation, and lock-in "concern" does not turn into payment.
- *Wrong* on AI direction: AI makes swapping *code* cheaper, so designed-in swappability is the thing being commoditised.
- *Partly right* on one point: as AI makes building trivial, **trust in what gets plugged in, and the right to plug in, become scarce**. Incumbents are now defending exactly that (Slack, SAP, ServiceNow tollgates), and regulators are creating it (CNSS homologation, Ségur referencing, Data Act).

### Most defensible reframing
> **"When anyone can build a module, the scarce thing is the *licence to connect*: verified conformance, authorised data access and operated reliability, recognised by the regulator and the counterparties. Swappability is what that licence buys the customer; it is not what we sell."**

For Morocco, concretely: *"Certified pharmacy software whose data the pharmacist owns, which passes the CNSS/DGI conformance suite before every release, and which connects to any wholesaler through one audited contract."* Swappability shows up as a **customer right** ("leave with your data at any time", "change wholesaler without changing software"). That is a counter-position against data-reselling incumbents, not a product line.

### How a startup monetises it (ranked by evidence, blunt)
1. **Sell the pharmacy product (SaaS) and use conformance as the trust edge.** This is where the money is (Toast, Odoo, Sobrus). The plugin framework is an internal cost advantage. Speed of keeping up with CNSS/DGI changes is the visible benefit.
2. **Get accredited at the state's choke points.** CNSS FSE homologation, and DGI e-invoicing partner platform (PDP) status if that role is confirmed in the decree. That is the Moroccan equivalent of a Peppol access point: connectivity is a commodity, but accreditation plus validation and automation services earn (ATO guidance). *Unconfirmed* that Morocco will open a PDP accreditation path. The decree is unpublished.
3. **Charge wholesalers for reach, not pharmacies for swappability.** A per-order or per-connected-pharmacy fee for "one certified connector to pharmacies on any LGO". The ceiling is set by their 0.9% margin and the cost of phone handling. *No data found* on Moroccan wholesaler willingness to pay. This needs interviews with the wholesaler already running DawaERP.
4. **Certification fees from third-party developers or connector authors.** Real, but small and late. Salesforce charges $999 per initial security review (current docs) and waives it for free apps. It only matters once there is distribution.
5. **Do not** try to monetise a standard you also compete under. If a pharmacy↔wholesaler standard is the goal, donate it to a neutral body (Ordre, an association of wholesalers, CNSS) and win as its best implementer and operator. That is the MSV3/PharmaML/Peppol pattern, and the reverse of the Docker mistake.

### What would change this verdict
- CNSS or the ministry acts on CRPOS's homologation request with a published **conformance spec for officine software**. Regulation would then create the scarcity, and an early conformant, verification-native vendor would have a real edge.
- A **data-portability right** in a 09-08 revision, which would turn "leave with your data" from a promise into a requirement incumbents must meet.
- Evidence that wholesalers will pay per connected pharmacy. That is the only stakeholder whose economics clearly benefit from interchangeability.

---

## Gaps and caveats
- No Gartner/Forrester 2025–26 primary data on suite vs best-of-breed share; BCG and Futurum used instead.
- CNSS FSE deployment status as of Dec 2026 not confirmed. Whether the pharmacy-side LGO itself needs homologation, versus only prescriber software, is not explicit in the sources read.
- DGI e-invoicing: the PDP accreditation role is reported, not confirmed by a published decree.
- Toast figures come via release mirrors. Merge's 2026 funding is unconfirmed. Codat's API withdrawal comes from a competitor's blog.
- Crunchbase/Mighty 7 Powers figures are internally inconsistent (44% vs "most crowded 37%").
- Nadella quote wording varies across transcripts. The podcast date is reported as Dec 2024.
- No Moroccan data on pharmacist or wholesaler willingness to pay for connectivity. Interviews are required.
