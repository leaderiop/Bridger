# 03 — Global precedents for "decentralized interoperability via installable capabilities"

Research date: 2026-12-05. Scope: what Bridger can learn from pharmacy interop standards, open commerce networks, business-software plugin ecosystems, composable/decentralized software (failures and successes), local-first sync, and plugin supply-chain security.

Labels:
- **VERIFIED**: confirmed from a primary source (official site, regulator, the vendor's own post) or several independent reputable outlets.
- **REPORTED**: from one secondary outlet, trade press, or vendor marketing; plausible but not independently confirmed.
- **OPINION**: analysis or commentary, mine or a cited author's.

The thesis under test: *a framework to build decentralized software that communicates directly, without a middleman, by installing signed, verified, hot-swappable plugins that declare the services they require and provide; hosts federate peer-to-peer via signed manifests. First product: a Moroccan pharmacy system; a wholesaler ERP ships connector extensions to pharmacies.*

---

## 1. Pharmacy ↔ wholesaler interoperability elsewhere

### France — PharmaML
- **VERIFIED**: PharmaML (Pharma-ML) is an XML/SOAP ordering standard between pharmacies (officines and hospital pharmacies) and wholesaler-distributors (répartiteurs). It replaced the older "170/171" modem protocol. Created 2003–2004 and reached pharmacies around 2005. Sources: Le Moniteur des Pharmacies n°2579, 23/04/2005 (https://www.lemoniteurdespharmacies.fr/revues/le-moniteur-des-pharmacies/article/n-2579/transmission-des-commandes-la-norme-pharma-ml-arrive-en-officine.html); Poitiers pharmacy thesis 2014 (http://nuxeo.edel.univ-poitiers.fr/nuxeo/site/esupversions/638717d0-d202-4dc0-acdb-d613454d559e).
- **REPORTED (thesis + trade press)**: the **wholesalers decided on it and paid for it**, through their trade body the CSRP (Chambre syndicale de la répartition pharmaceutique), "to improve their customer service." The CSRP keeps the standard coherent, controls access to the specifications, and **certifies LGO (pharmacy software) products**. Le Moniteur published the list of certified software in April 2006 (https://www.lemoniteurdespharmacies.fr/revues/le-moniteur-des-pharmacies/article/n-2624/pharma-ml-les-logiciels-certifies.html).
- **VERIFIED (official site)**: the standard is "admise et reconnue" by every representative body in the chain (CNOP, CSRP, FSPF, LEEM, LOG SANTÉ, SNITEM, UNPF, USPO). It is "ouverte à tous": any supplier can be reached from the pharmacist's own software. The services it covers are ordering, order response, product availability, and delivery note / traceability (https://www.pharma-ml.fr/index.php/qu-est-ce-que-la-norme-pharma-ml). Since 2006 it has also been used for direct orders to laboratories (REPORTED).
- **VERIFIED (LGO vendor help page)**: inside an LGO, each supplier's PharmaML endpoint is set per supplier. The supplier URL comes from a **central referential** and cannot be edited locally (https://intercom.help/smart-rx/fr/articles/14284924-comment-modifier-les-parametres-pharma-ml-d-un-fournisseur). In other words, a "decentralized" standard still runs on a central directory of endpoints.
- **OPINION**: PharmaML is the closest precedent to Bridger's wholesaler-connector idea, and it shows what made it work: (1) the paying party was the wholesalers' consortium, the side that benefits from cheap order intake; (2) one spec, certified into **every** LGO, so the pharmacist never installs anything; (3) a neutral registry of endpoints; (4) recognition by the pharmacists' unions and the Ordre. Integration lives in the LGO. Wholesalers do not ship code into pharmacies.

### Germany — MSV3
- **REPORTED (trade press, multiple outlets)**: MSV3 (Message Service Version 3) is an internet ordering standard jointly developed around 2013–2014 by **PHAGRO** (wholesalers' association), **DAV** (pharmacists' association) and **ADAS** (pharmacy-software vendors' association), with the partners covering development costs. It replaced ISDN/modem ordering and fax. Functions: availability check, ordering, order status, delivery notices, returns, documents. Sources: apotheke adhoc (https://www.apotheke-adhoc.de/rubriken/detail/apo-business/msv3-dafue-und-fax-waren-gestern/); Pharmazeutische Zeitung 2014 (https://www.pharmazeutische-zeitung.de/ausgabe-462014/immer-mehr-apotheker-stellen-um/); MSV3 Normen 1.0 (https://www.gebrauchs.info/assets/data/MSV3_Normen_1.0.pdf).
- **REPORTED (PHAGRO-sponsored)**: more than 80% of pharmacies use it. Rollout was slow at first (PZ 2014). Manufacturers now offer MSV3 endpoints too, e.g. an MSD flyer from 2025 (https://www.msd.de/wp-content/uploads/sites/33/2025/09/MSV3-Flyer_KundenVersion.pdf), and so do generic ERP connectors (weclapp↔MSV3, https://www.pressetext.com/news/walspro-verbindet-weclapp-mit-dem-apotheken-bestellstandard-msv3.html).
- **OPINION**: same pattern as France: a **tripartite association** (wholesalers + pharmacists + software vendors) owns one open protocol, and every vendor implements it. Once it was standardized, the "connector" became a commodity.

### Spain — FEDICOM
- **REPORTED**: FEDICOM is the standard pharmacy-to-distributor order protocol in Spain, in place since about 2000. Before it, each wholesaler had its own protocol and pharmacy software had to integrate each one separately. A version 2 followed. The sector announced a new protocol for 2019 covering orders, catalogues, credit notes, returns and reverse logistics (El Farmacéutico, https://www.elfarmaceutico.es/uploads/s1/18/98/ef559-profesion-protocolo-distribucion.pdf). I could not confirm whether the 2019 successor shipped.
- **OPINION**: the "before" state in Spain (N wholesalers × M software vendors, each with a bespoke protocol) is **exactly the problem Bridger's wholesaler-ships-a-connector model would recreate**, and the Spanish market chose to escape it with a shared protocol.

### Belgium
- **REPORTED**: the APB (Association Pharmaceutique Belge) manages the CNK product code and lists "protocole de commande" (computerised ordering by the pharmacist), wholesaler↔producer telecom and EDI among its services (https://cnk.apb.be/). APB, OPHACO and the Flemish cooperatives created FarmaFlux asbl as a shared registry (https://ehealth.fgov.be/ehealthplatform/file/cc73d96153bbd5448a56f19d925d05b1379c7f21/dcd6b8508790118eab398e0f338db57b2d7eea5b/17-022-f046-farmaflux.pdf). I did not find the ordering message specification itself.
- **OPINION**: Belgium again shows the **pharmacists' association owning the product code and registry**.

### UK
- **VERIFIED/REPORTED**: product identity runs on the **PIP code** (an industry standard for 30+ years, licensed jointly by the NPA and C+D Data) and the NHS **dm+d** dictionary (mandatory for systems that share patient medicine information). Wholesalers using PIP codes need licences (https://www.citeline.com/en/products-services/clinical/chemist-and-druggist-data/c-and-d-data---subscription; https://cpe.org.uk/dmd). I found no public, vendor-neutral UK ordering protocol. Ordering appears to go through wholesaler-specific systems built into the PMR (pharmacy software).
- **OPINION**: the UK is the counter-example: a market dominated by large wholesalers (AAH, Alliance, Phoenix) with proprietary ordering links. It works, but it entrenches the big players. That is the "middleman" outcome Bridger says it opposes.

### US — X12 EDI and DSCSA
- **VERIFIED (McKesson)**: pharmacy↔wholesaler integration uses X12 EDI: 850 PO, 855 acknowledgment, 856 ASN, 810 invoice, 832 price file (https://mckesson.com/pharmaceutical-distribution/data-integration).
- **VERIFIED (AmerisourceBergen/Cencora spec Oct 2023; FDA pilot docs)**: DSCSA serialization uses the 856 plus **GS1 EPCIS** over AS2. Wholesalers have had to exchange serialized data since 27 Aug 2025 (REPORTED). Most large wholesalers require EPCIS from manufacturers (TraceLink, REPORTED). Sources: https://amerisourcebergen.com/-/media/assets/amerisourcebergen/manufacturer/ssc-spec-002-serialized-data-exchange-v64-final-updated__oct-2023.pdf ; https://fda.gov/media/168277/download.
- **OPINION**: US EDI is old, ugly and universal. It succeeded through **buyer-power mandates** (big wholesalers and chains require it) plus **regulatory mandates** (DSCSA). Value-added networks (VANs) and AS2 hubs are the "middlemen" everyone tolerates.

### GS1 and EU FMD serialization
- **REPORTED (EMVO presentation, Dec 2025)**: the European Medicines Verification System spans about 124k pharmacies, 6.8k healthcare institutions and 4.2k wholesalers (https://rm.coe.int/emvo-and-emvs-update/48802ba1b6). Its architecture is **hub-and-spoke**: one EU hub (EMVO) plus national systems (NMVOs). Early on, about 40% of manufacturers and 25% of other actors had not connected, and false alerts ran around 3% of scans (older RAPS/EMVO figures: https://www.raps.org/resource/40-of-manufacturers-fail-to-connect-to-eu-medicin.html).
- **VERIFIED (general knowledge, GS1)**: GS1 GTIN + 2D DataMatrix (product code, serial, batch, expiry) is the global pharma identification layer, and EPCIS is the event-sharing layer.
- **OPINION**: FMD succeeded only because it was **legally mandated** (Delegated Regulation 2016/161), with a stakeholder-governed central hub. It is strong evidence that safety-critical pharma data networks end up with a **governed central registry**, not pure peer-to-peer.

### What made pharmacy standards succeed (synthesis, OPINION)
| Factor | France | Germany | Spain | US | EU FMD |
|---|---|---|---|---|---|
| Owner | Wholesaler consortium (CSRP) | PHAGRO + DAV + ADAS | Sector body | X12 / HDA + big buyers | EMVO stakeholders |
| Driver | Wholesaler cost / service | Tripartite consensus | End N×M chaos | Buyer power + DSCSA law | EU regulation |
| Vendor-neutral | Yes, certified in all LGOs | Yes | Yes | Yes | Yes |
| Central registry | Yes (endpoint referential) | Yes (per-wholesaler endpoints) | — | VANs / AS2 | Yes (hub) |
| Code shipped into pharmacy by wholesaler | **No** | **No** | **No** | **No** | **No** |

The pattern: **a protocol, not a plugin.** Every successful case standardized *messages* and certified *every* pharmacy software vendor to implement them once. None of them let each wholesaler ship executable code into pharmacy systems.

---

## 2. Decentralized commerce protocols

### Beckn protocol and ONDC (India)
- **VERIFIED**: ONDC (a non-profit Section 8 company backed by India's DPIIT) runs on the open Beckn protocol. Beckn defines buyer apps (BAP), seller apps (BPP), gateways and a **Registry** that holds participants' public keys and endpoints. The Registry is the network's authoritative trust directory (https://github.com/GoogleCloudPlatform/dpi-accelerator-beckn-onix ; https://beckn-registry.readthedocs.io/en/latest/usage/overview.html). Nov 2025: Beckn Labs + Google Cloud released "Beckn Onix", saying network setup previously took 4–5 months (https://www.googlecloudpresscorner.com/2025-11-03-Beckn-Labs-and-Google-Cloud-Partner-to-Accelerate-the-Adoption-of-Open-Networks-Worldwide-with-Beckn-Onix).
- **VERIFIED (Business Standard, 27 Mar 2025)**: retail orders **peaked at 6.5M in Oct 2024 and fell to 4.6M by Feb 2025** after the monthly incentive cap was cut from ₹3 crore (July 2024) to about ₹30 lakh (https://www.business-standard.com/companies/news/ondc-retail-decline-incentive-cuts-service-fee-growth-mobility-logistics-125032700419_1.html). Growth that remained came from mobility (ride-hailing, transit tickets) and logistics.
- **VERIFIED (Business Standard, May 2025)**: retail's share of transactions fell from 47% to 29%; discounts "vanished almost overnight"; survey says more than half of users find the UI clunky (https://www.business-standard.com/companies/news/ondc-ecommerce-failure-struggles-india-125050501101_1.html). LocalCircles: 54% found ONDC cumbersome; PhonePe's Pincode exited ONDC; Paytm removed the ONDC icon (https://www.localcircles.com/a/press/page/ondc-consumer-experience).
- **REPORTED (weak sourcing)**: 2026 blogs cite 350M–500M cumulative transactions. Cumulative counts hide the retail decline, so treat with caution.
- **REPORTED**: outside India, Beckn interest (Amsterdam/Zurich mobility, Gambia) is mostly pilots. I found no large non-Indian production network.
- **OPINION, lessons**:
  1. "No middleman" in the protocol still needed a **state-backed governance company, a registry, gateways, certification, dispute resolution, and ~₹ crores per month in subsidies**. Remove the subsidy and retail volume falls.
  2. Open protocols win where the incumbent is fragmented or absent (autos, transit). They struggle where an integrated incumbent gives a better UX (Amazon/Flipkart/quick-commerce).
  3. Interop does not create demand. It lowers the cost of serving demand that already exists.

### Peppol (e-invoicing)
- **VERIFIED**: OpenPeppol AISBL (Brussels non-profit) owns specs and governance. National **Peppol Authorities** (20 as of Nov 2025; France's DGFiP joined 8 Jul 2025, https://peppol.org/openpeppol-welcomes-the-peppol-authority-for-france/) accredit **Access Points** in a "four-corner" model with an SML/SMP directory.
- **REPORTED**: participant identifiers grew from about 5.0M to 6.16M in 30 days to 12 Aug 2026, and to about 7.1M by early Sep 2026, driven by **France's Sep 2026 B2B e-invoicing mandate** (France about +1.4M in one period) (https://www.vatupdate.com/2026/08/20/peppol-network-exceeds-six-million-participants-as-e-invoicing-mandates-accelerate-adoption/ ; https://sharedserviceslink.com/news/peppol-network-passes-7-million-participants).
- **OPINION, lessons**: Peppol is the best evidence for "federated, signed, any-to-any". It is also strong evidence that such a network needs (a) a **governance body**, (b) a **directory**, (c) **accredited intermediaries**, and (d) **government mandates** to reach scale. Peppol took about 15 years (2008 EU pilot onward) and grew fastest when governments forced it.

### Open banking
- **REPORTED**: UK open banking came from a **CMA order** (2016–17) forcing the 9 largest banks to adopt common APIs, with a central implementation entity (OBIE, now Open Banking Ltd) running standards and a **central directory** of accredited TPPs. The FCA authorizes participants. Brazil: a central bank mandate with detailed technical standards; 42M consents and 1.5B weekly API calls in 2024, but still behind Pix (SUERF / BIS summaries: https://suerf.org/wp-content/uploads/2024/11/SUERF-Policy-Brief-1039_Brener-and-DePascalis-.pdf ; https://www.bis.org/publ/bppdf/bispap168.pdf). The UK Data (Use and Access) Act 2025 extends the model into cross-sector "Smart Data" with a recommended central governance body (https://www.drcf.org.uk/siteassets/drcf/pdf-files/drcf-insights-smart-data-frameworks2.pdf).
- **OPINION**: every functioning open data-exchange network (open banking, Peppol, ONDC, FMD) ended up with **a trust directory + accreditation + a mandating authority**. "No middleman" in practice means "no *commercial* middleman taking a cut of each transaction". It never means "no governance body". Bridger should say exactly that.

---

## 3. Plugin / extension ecosystems for business software

| Platform | Core product launched | Marketplace launched | Time to scale | Data |
|---|---|---|---|---|
| Salesforce AppExchange | CRM 1999–2000 | 2006 | **11 years to 5M installs (2017)** | VERIFIED: Salesforce blog (https://www.salesforce.com/blog/appexchange-10-million-installs/). REPORTED: about 6,233 listed apps and 3,668 developers, Dec 2025 (https://dev.to/mykhailoradchenko/state-of-appexchange-salesforce-apps-market-2026-4ki2); Salesforce cites 91% of customers using at least one app |
| Atlassian Marketplace | Jira 2002, Confluence 2004 | 2012 | **almost 8 years to first $1B lifetime sales**; $4B by Jan 2024; $7B later; 1,800+ vendors; 5,700+ apps | VERIFIED: Atlassian blogs (https://www.atlassian.com/blog/developer/a-milestone-moment-1b-in-lifetime-sales ; https://www.atlassian.com/blog/teamwork/atlassian-marketplace-7-billion) |
| Shopify App Store | Store 2006 | 2009 | Paid **>$1.3B to app developers in 2025**; Shopify claims partners earn $6.86 per $1 Shopify earns | VERIFIED Shopify (https://www.shopify.com/news/a-world-with-more-builders); the ratio is Shopify's own math (OPINION: not audited) |
| Odoo Apps | OpenERP 2005 | ~2014 | REPORTED: about 28k–57k third-party modules (counts conflict); OCA hosts 20k+ OSS modules; Odoo revenue about $650–712M (2025) | REPORTED: https://apps.odoo.com/apps/modules/statistics ; https://cloudpepper.io/blog/odoo-statistics-2026/ |
| Frappe / ERPNext | ERPNext 2008 | Frappe Cloud marketplace ~2020 | REPORTED: about 318 listed apps; ERPNext about 440k installs, most third-party apps in the hundreds to low thousands; marketplace moved to a GitHub PR registry with 119 apps | https://cloud.frappe.io/marketplace ; https://discuss.frappe.io/t/the-new-marketplace/164661 |
| SAP BTP / Dynamics AppSource | Decades-old ERP | 2010s | Partner-led, SI-driven; not app-store economics | OPINION |

Observations:
- **VERIFIED pattern**: in every case the **killer product came first, by 4–10 years**, and the marketplace came after there was an installed base worth selling to. No business-software platform got a third-party developer base before it had paying users of a first-party product.
- **OPINION**: platform revenue share is meaningful only at scale. Atlassian Marketplace sales (a few hundred million dollars a year in recent years) against FY25 revenue of $5.2B; Shopify's $1.3B developer payouts against about $10B+ revenue. In vertical ERP (Frappe), third-party apps are a long tail of small installs. **Vertical, small markets rarely sustain an independent developer economy**; extensions are mostly written by the vendor, integrators and a few connector partners.
- **OPINION**: Odoo's large module count is about **customization by integrators**, not "decentralized interop". Its apps run inside one monolithic database and server. The lesson is that hot-installable modules are valued by integrators. They do not replace protocols between companies.

---

## 4. Composable / decentralized software visions: failures vs successes

### Failed or stalled
- **OpenDoc (Apple/IBM, 1992–1997)** — VERIFIED cancelled March 1997 by Jobs ("focusing is about saying no"). Wikipedia: https://en.wikipedia.org/wiki/OpenDoc. OPINION/REPORTED causes: no killer app; users think in apps, not components; heavy memory/complexity; it arrived as the web made documents-as-pages win; developers had no business model for selling "parts".
- **CORBA (1991–~2005)** — OPINION (widely held; Michi Henning, "The Rise and Fall of CORBA", ACM Queue 2006, https://queue.acm.org/detail.cfm?id=1142044): design by committee, huge spec, poor interop between ORBs, firewalls hated it, then SOAP/REST and HTTP won through simplicity.
- **OSGi in enterprise apps** — REPORTED/OPINION: strong vendor backing, low developer adoption; complexity, poor tooling, version-isolation headaches; "no clearly articulated identity" (Knoernschild 2010, https://nofluffjuststuff.com/blog/kirk_knoernschild/2010/04/osgi_complexity_is_not_the_problem ; ThoughtWorks Radar, https://www.thoughtworks.com/en-ca/radar/platforms/osgi). Note: OSGi *succeeded inside products* (Eclipse IDE, some app servers, embedded/automotive), where one vendor controls the platform. It failed as a cross-company composition model. **This is the closest technical ancestor of "hot-swappable plugins that declare services required/provided".** OSGi literally has declarative services with provide/require capabilities and dynamic bundle install/uninstall.
- **Semantic Web (2001→)** — OPINION: ontologies/RDF needed everyone to agree on meaning upfront, with no incentive to publish. What survived is narrow, incentive-aligned schemas (schema.org, because Google rewarded it) and JSON-LD.
- **Sandstorm.io (2014–2017)** — VERIFIED (Varda, 6 Feb 2017): "run out of money and have been unable to raise more"; the paid hosting "never had enough users to make money" (https://blog.sandstorm.io/2017-02-06-sandstorm-returning-to-community-roots). REPORTED (HN): too few ported apps; customers never knew it existed. Excellent capability-based security, no market pull.
- **Solid (Berners-Lee, 2016→) / Inrupt** — REPORTED: Inrupt raised $30M (Dec 2021); stewardship of the Solid project moved to the Open Data Institute (Oct 2024); adoption hard to measure; critics see "hobby or enterprise, nothing between" (https://en.wikipedia.org/wiki/Solid_(web_decentralization_project) ; https://blog.ldodds.com/2024/03/12/baffled-by-solid/). OPINION: technically elegant, but solves a problem (user data sovereignty) that buyers don't pay for. Apps must be rewritten against pods.
- **Urbit** — REPORTED (CoinDesk, Aug 2024): "by all accounts struggling", restructuring, foundation kept about 50% of staff (https://hotfix.coindesk.com/tech/2024/08/21/wartime-ceo-urbits-founder-returns-in-shakeup-at-moonshot-software-project). OPINION: new everything (OS, language, identity) is too high a switching cost.
- **Holochain/Holo** — REPORTED: repeated org resets (e.g. 20 of 58 staff left in 2020, https://medium.com/h-o-l-o/org-reset-for-strategic-focus-dcb9c1f88f95); no mainstream apps. OPINION: an agent-centric P2P framework with no killer app.
- **"Composable commerce / MACH / composable ERP"** — REPORTED: VTEX quit the MACH Alliance in March 2025, citing hidden costs and fragmentation; IDC calls it "complexity fatigue"; the market is shifting to "pragmatic composability" (https://www.cmswire.com/digital-experience/is-mach-still-the-blueprint-for-modern-digital-architecture ; https://www.marketresearch.com/IDC-v2477/Digital-Commerce-Strategy-Executive-VTEX-40957834). OPINION: composability moved integration cost onto the customer. SMBs, including pharmacies, will not pay that cost.

### Successes
- **VS Code extensions (2015→)** — OPINION/REPORTED: succeeded because the editor was already great and free; one vendor (Microsoft) runs a central marketplace; a simple JSON manifest declares activation events and contribution points; extension host process isolation; the Language Server Protocol made language support a protocol, not a plugin per editor. Security caveat: extensions run with full user rights (see §6).
- **Kubernetes operators / CRDs** — OPINION: succeeded because Kubernetes itself won first. CRDs give a declarative "I provide this resource type" contract. Governance by CNCF.
- **WordPress plugins (2004→)** — VERIFIED (general): about 60k free plugins on wordpress.org. Succeeded because blogging was the killer app, PHP hosting was everywhere, and the directory is centrally curated. It is also the biggest source of web vulnerabilities (most WordPress CVEs are in plugins).
- **Figma plugins (2019)** — OPINION: launched 3 years after the product had a passionate user base; sandboxed (a QuickJS-style realm in-browser with a constrained API); a central review queue.
- **MCP (Model Context Protocol, Nov 2024→)** — VERIFIED: Anthropic donated MCP to the Linux Foundation's Agentic AI Foundation in Dec 2025, and maintainers keep technical control (https://blog.modelcontextprotocol.io/posts/2025-12-09-mcp-joins-agentic-ai-foundation/). REPORTED: about 97M monthly SDK downloads by Mar 2026; 10k+ public servers (https://s5labs.io/resources/insights/mcp-97-million-installs-agentic-ai-foundation/ ; https://en.wikipedia.org/wiki/Model_Context_Protocol). OPINION on why it won: (1) it rode an exploding demand (LLM agents needing tools); (2) a tiny spec (JSON-RPC, three primitives: tools, resources, prompts); (3) implement once, works in every client (N+M instead of N×M); (4) competitors (OpenAI, Google, Microsoft) adopted it in 2025, making it neutral; (5) an official **registry** appeared anyway. MCP is "services declared and consumed" done as a **wire protocol**, not as installed code inside the host. It is also a cautionary tale: malicious servers appeared within a year (postmark-mcp, Sep 2025, §6).
- **WASM Component Model / WASI** — VERIFIED: WASI 0.2 (Jan 2024) introduced WIT interface types; **WASI 0.3.0 released 11 Jun 2026** with native async (stream/future), Wasmtime 46 has it on by default (https://wasi.dev/releases/wasi-p3 ; https://bytecodealliance.org/articles/WASI-0.3). OPINION: this is the most credible standard for "a sandboxed component that imports/exports typed interfaces". It is the technical substrate Bridger's "plugin declares services it requires and provides" would ideally sit on. Adoption is still mostly infra and edge (Fastly, Fermyon/Spin, Shopify Functions, Envoy). It is not yet mainstream for business apps.

### What separates successes from failures (OPINION, supported by the above)
1. **Host first.** Every success attached extensibility to a product people already used daily (editor, CMS, cluster, design tool, chat agent). Every failure was a platform looking for its first app.
2. **A thin protocol beats a thick framework.** LSP, MCP, HTTP and EDI messages won. CORBA, OpenDoc and OSGi-across-companies lost.
3. **Central curation plus open publishing.** All successful ecosystems have a registry/marketplace with identity, review and takedown. "Fully decentralized distribution" has no clear success story at scale.
4. **A neutral steward** once the protocol matters to competitors (MCP→LF, Kubernetes→CNCF, Peppol→OpenPeppol, PharmaML→CSRP-certified and recognized by all unions).
5. **The economic actor who benefits pays for it** (wholesalers for PharmaML, governments for Peppol/ONDC, Microsoft for VS Code).

---

## 5. Local-first software — relevance for Moroccan pharmacies

- **VERIFIED**: Ink & Switch "Local-first software: you own your data, in spite of the cloud" (Kleppmann, Wiggins, van Hardenberg, McGranaghan; April 2019; Onward! 2019) set out seven ideals: fast, multi-device, offline, collaboration, longevity, privacy, user control (https://www.inkandswitch.com/local-first/). Kleppmann later (Local-First Conf 2024) said the seven ideals aren't a good *definition* and are better seen as a gradient (REPORTED).
- **VERIFIED**: ElectricSQL **rebuilt from scratch in July 2024** ("Electric Next"). It dropped the original bidirectional, CRDT-based SQLite↔Postgres sync and now does **read-path sync only**; writes go through your own API (https://electric-sql.com/blog/2024/07/17/electric-next ; https://electric-sql.com/docs/guides/writes). OPINION: even a well-funded team found general-purpose multi-writer sync with conflict resolution too hard to make reliable for business data. The industry is converging on "server-authoritative writes + local cache/optimistic UI" (Linear's sync engine, Replicache/Zero, PowerSync).
- **REPORTED**: Linear's custom sync engine (local IndexedDB store, server as ordering authority) is the canonical commercial local-first success. It is a *centralized* server with local replicas, not P2P.
- **OPINION, relevance**:
  - Pharmacies with unreliable connectivity need **offline sales, dispensing and stock decrement**. That argues for a local database in the pharmacy (which Moroccan LGOs already have; most are desktop/on-prem). Local-first is *table stakes*, not a differentiator.
  - Pharmacy↔wholesaler flows (orders, confirmations, delivery notes, invoices, price lists) are **messages between two authorities**, not shared documents. They need **store-and-forward queues with idempotency and signed receipts** (EDI/AS2/Peppol-style), not CRDTs. Using CRDTs for stock or money is a known trap: merging two concurrent stock decrements is easy, but merging "order accepted" vs "order cancelled" is a business-rule question, not a data-structure one.
  - P2P federation does help the "internet dropped for 2 hours" case if each side queues outgoing signed messages. A plain outbox pattern does that too.

---

## 6. Plugin supply-chain security, 2023–2026

### Incidents
| When | Ecosystem | What | How it got in | Would signing have stopped it? |
|---|---|---|---|---|
| Jun 2024 | WordPress.org | 5+ plugins backdoored (Social Warfare etc., ~35k sites); rogue admin accounts | **Credential reuse** on committer accounts | **No**: legitimate publisher account. VERIFIED Wordfence (https://www.wordfence.com/blog/2024/06/developer-accounts-compromised-due-to-credential-reuse-in-wordpress-org-supply-chain-attack/) |
| Dec 2024 | Chrome Web Store | Cyberhaven + ~35 extensions, ~2.6M users; malicious update auto-pushed | **OAuth phishing** of the developer ("your listing will be removed") | **No**: the store signed the attacker's update. VERIFIED Cyberhaven (https://cyberhaven.com/blog/cyberhavens-chrome-extension-security-incident-and-what-were-doing-about-it); REPORTED campaign size |
| Sep 2025 | npm | **Shai-Hulud** worm: 500+ packages incl. CrowdStrike's; steals tokens, republishes the victim's other packages | MFA-reset phishing, then self-propagation with stolen tokens | **No**. VERIFIED CISA (https://www.cisa.gov/news-events/alerts/2025/09/23/widespread-supply-chain-compromise-impacting-npm-ecosystem) |
| Sep 2025 | npm / MCP | **postmark-mcp**: 15 clean versions, then v1.0.16 BCCs every email to the attacker | Impersonation + trust-building ("rug pull") | **No**: the author's own signature would be valid. VERIFIED (https://www.theregister.com/2025/09/29/postmark_mcp_server_code_hijacked/ ; https://snyk.io/blog/malicious-mcp-server-on-npm-postmark-mcp-harvests-emails) |
| Oct 2025→Mar 2026 | OpenVSX / VS Code Marketplace | **GlassWorm**: invisible-Unicode malware, credential theft, auto-update spread; later waves about 433 components | Stolen publisher tokens; auto-update | **No**. VERIFIED Koi/PANW/Truesec (https://www.paloaltonetworks.com/blog/security-operations/glassworm-first-self-propagating-worm-using-invisible-code-hits-openvsx-marketplace/); REPORTED wave size (CSA note) |
| May 2026 | npm + PyPI | **Mini Shai-Hulud** (TeamPCP): 170+ packages, 400+ versions **with valid SLSA L3 provenance from Sigstore**, published via the projects' legitimate trusted-publisher CI | Malware running *inside* the authorized CI workflow | **No**: provenance certified the worm. REPORTED CSA (https://labs.cloudsecurityalliance.org/research/csa-research-note-mini-shai-hulud-supply-chain-sigstore-2026/) |

Responses: npm trusted publishing (OIDC, no long-lived tokens) launched 31 Jul 2025; classic tokens revoked 9 Dec 2025; 7-day granular tokens; 2FA for publishing (https://github.blog/security/supply-chain-security/our-plan-for-a-more-secure-npm-supply-chain/), VERIFIED.

### What each control actually prevents (OPINION, grounded in the incidents)
- **Code signing / signed manifests**: prevent tampering in transit and mirror substitution, and give non-repudiation (you know *which key* signed it). They **do not** prevent a compromised or malicious publisher, which is the cause of **every** incident above. Signing moves the question to "who controls the key and how is it revoked?"
- **Sigstore / SLSA provenance**: prove *where and how* an artifact was built (repo, workflow, commit). Useful to detect "published from a laptop instead of CI". **Does not** prove the source is benign (Mini Shai-Hulud, May 2026).
- **Capability permissions / sandboxing** (WASM components, Deno permissions, Figma sandbox, browser extension host permissions): the **only control that limits blast radius** once a malicious update ships. A connector that can only call `orders.submit` and reach `wholesaler-x.ma:443` cannot exfiltrate the patient database. This is where Bridger's "declare required services" idea has real security value, **if** declarations are enforced by an actual sandbox rather than by convention inside one JS process.
- **Update controls**: staged rollouts, cool-down/quarantine windows (don't auto-install a version younger than N days), pinning, human approval for permission increases (Chrome's model). These would have blunted Cyberhaven, GlassWorm and Shai-Hulud.
- **Registry-side identity**: phishing-resistant MFA (passkeys/FIDO2) for publishers, account recovery hardening, takedown/kill switch with revocation pushed to hosts.
- **Hot-swap is a liability as well as a feature**: auto-update was the propagation vector for Cyberhaven and GlassWorm. A pharmacy system handling prescriptions and patient data (Morocco's law 09-08 on personal data, CNDP) needs **controlled, auditable updates and rollback**, not silent hot-swap.

---

## Conclusions

### (a) Five strongest lessons for a startup positioning "decentralized interoperability via installable capabilities" in a vertical market

1. **Sell the product, not the platform.** Salesforce, Atlassian, Shopify, VS Code, WordPress and Figma each had a product people loved **4–10 years** before the ecosystem mattered (AppExchange: 11 years to 5M installs; Atlassian: about 8 years to $1B). Sandstorm, OpenDoc, Solid, Urbit and Holochain led with the architecture and died or stalled. For Bridger, the pharmacy system must win on its own (dispensing, stock, CNSS/AMO claims, offline), with Bridger invisible. (OPINION, strongly supported.)
2. **Standardize messages; don't let counterparties ship code into your customer.** France (PharmaML), Germany (MSV3), Spain (FEDICOM) and the US (X12/EPCIS) all solved pharmacy↔wholesaler interop with a **vendor-neutral protocol implemented once by each software vendor**, usually paid for by the wholesalers. "Each wholesaler ships its connector extension into pharmacies" recreates Spain's pre-2000 N×M problem and adds a code-execution trust problem. Better: publish an open, Moroccan "PharmaML-like" message spec (orders, availability, ASN/delivery note, invoice, returns; GS1 GTIN/DataMatrix identifiers). Make the *connector* a thin adapter that maps the wholesaler's ERP to the spec, ideally running on the **wholesaler's** side. (OPINION, strongly supported.)
3. **"No middleman" will still need a registry, accreditation and a neutral steward.** ONDC, Peppol, open banking, EU FMD and even PharmaML (central endpoint referential, CSRP certification) all converged there. Plan for a Bridger registry of identities, keys, endpoints and revocation, and position it to be handed to a neutral body (e.g. a CNOP/FNSPM + wholesaler association + vendor foundation) once competitors are asked to adopt it. Be honest in positioning: "no rent-seeking middleman", not "no center". (OPINION, strongly supported.)
4. **The party who saves money must pay, and adoption needs a forcing function.** PharmaML was funded by wholesalers. Peppol jumped on mandates. ONDC retail collapsed when subsidies stopped. In Morocco, the forcing function could be (a) a big wholesaler requiring the protocol for order intake, (b) the regulator: traceability (DMP/AMMPS), e-invoicing by the DGI, or medicine shortages reporting. Find which one before building the framework further. (OPINION.)
5. **Security value comes from enforced capabilities and controlled updates, not from signatures.** Every major 2024–2026 plugin incident (WordPress, Chrome, npm Shai-Hulud, GlassWorm, postmark-mcp, Mini Shai-Hulud) involved **validly signed or legitimately published** code. Signing is necessary but not sufficient. What matters: a real sandbox (WASM components or OS-process isolation with egress allow-lists), least-privilege service declarations enforced at runtime, staged/quarantined updates, permission-increase prompts, a kill switch, and phishing-resistant publisher identity. Default to *no hot-swap in production without an admin approval and rollback*. (OPINION, strongly supported by incidents.)

### (b) Where the thesis is genuinely differentiated
- **Bringing a modern, sandboxed, capability-declared extension model to an underserved vertical in an emerging market.** No Moroccan (or, as far as I found, Maghreb) equivalent of PharmaML/MSV3 exists; pharmacy↔wholesaler ordering there is, by most accounts, phone, WhatsApp, fax or proprietary wholesaler portals (to be confirmed by the Morocco-specific research). Being the company that *defines and gives away* the protocol, while selling the best LGO, is a real wedge.
- **Enforced least-privilege connectors.** Most ERPs' module systems (Odoo, Frappe, WordPress) give plugins full database and network access. A host that **mechanically enforces** "this wholesaler connector may only read the order outbox and talk to one endpoint", with typed service contracts checked at install time, is a genuine improvement that pharmacies and regulators (patient-data law 09-08) can understand. This holds only if enforcement is real (process/WASM isolation), not a TypeScript type check inside one process.
- **Typed, versioned service contracts between independent organizations' software** (essentially the WASM Component Model/WIT idea applied to B2B), with signed manifests acting as the trading-partner agreement. This is a cleaner developer experience than X12 or SOAP PharmaML. It is differentiated in *developer experience*, not in kind.
- **Offline-tolerant, signed store-and-forward between pharmacy and wholesaler**, designed in from the start, fits the connectivity reality better than cloud-only marketplaces.

### (c) Where it is just a reinvention (blunt)
- **"Plugins that declare the services they require and provide, hot-swappable"**: this is **OSGi Declarative Services (1999–2010s)**, Eclipse's plugin model, VS Code contribution points, Kubernetes CRDs/operators, and the **WASM Component Model's WIT imports/exports**. OSGi in particular did exactly this and failed outside single-vendor products because of complexity and version hell. Nothing in the description is new as architecture.
- **"Hosts federate peer-to-peer via signed manifests"**: this is **Peppol's four-corner model with SMP/SML**, Beckn's signed BAP/BPP messages plus registry, AS2 with certificates, ActivityPub-style federation, and OpenID Federation trust chains. Each of them found it needed a registry and a governing body.
- **"No middleman"**: ONDC is the cautionary tale. It was the most ambitious, best-funded "no middleman" commerce network ever built, and its retail volume fell about 30% within four months of subsidy cuts. The real middlemen (wholesalers, VANs, LGO vendors) exist because they absorb risk, credit, logistics and support. Software does not remove those functions.
- **"Signed, verified plugins"**: table stakes in every app store since about 2008. As shown in §6, it does not stop the attacks that actually happen.
- **"Decentralized software" as the headline**: Sandstorm, Solid, Urbit, Holochain and OpenDoc show that buyers do not pay for decentralization as such. A pharmacist buys "orders reach my wholesaler reliably and stock updates itself". A wholesaler buys "fewer phone orders, faster cash". If the pitch to them contains the words "decentralized framework", it is the wrong pitch.
- **Bottom line (OPINION)**: the defensible business is **the best Moroccan pharmacy system plus an open ordering protocol that the wholesalers adopt**, built on a clean capability-sandboxed extension host. The framework is an implementation advantage and possibly a later product. Make it a thin layer on the WASM Component Model or similar rather than a bespoke framework. It is not the thesis to lead with.

---

## Gaps and caveats
- I did not fetch the MSV3 spec, the Belgian APB ordering protocol, or a UK wholesaler spec. UK and Belgium conclusions rest on indirect evidence.
- ONDC 2026 figures come from weakly sourced blogs. The 2025 retail decline is solid (Business Standard).
- Marketplace revenue shares are estimates; Atlassian and Shopify don't break out marketplace revenue against company revenue directly.
- Holochain and Urbit current status is thinly sourced (2020/2024 items).
- Morocco-specific facts (wholesaler count, current ordering practice, regulator plans) are out of scope here and should be confirmed by the Morocco research stream.
