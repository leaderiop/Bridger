# 02 — Competitive landscape: Apotheka (officine software) and DawaERP (wholesaler ERP + pharmacy↔wholesaler connectors), Morocco

Research date: 2026-12-05. Labels:
- **VERIFIED**: I read the claim on the cited page myself today (a company's claim about itself is still only a claim; it is marked "company claim" when that matters).
- **REPORTED**: from a search-engine summary, a secondary source, or a page I could not open in full (403 or paywall).
- **UNVERIFIED**: a single low-quality source (vendor blog, SEO comparison page) or my own inference.

No customer count or funding figure below is invented. Where nothing was found, it says "not found".

---

## 0. Headline findings (decision-relevant)

1. **Sobrus already sells the DawaERP thesis.** *Sobrus Supply* (formerly "Sobrus SNS") is a platform for wholesalers and labs. Wholesalers use it to "Pilotez vos opérations et vos livraisons, recevez les commandes des pharmacies sans ressaisie", with sales, purchasing, stock, warehouses, deliveries and invoicing. It is "connectée nativement au réseau de plus de 7000 pharmacies Sobrus Pharma". The Play listing was updated on 2 Dec 2026 and shows only "50+" downloads, so it is new or small. **VERIFIED** (Play listing, https://play.google.com/store/apps/details?id=com.sobrus.sns.prod&hl=fr&gl=MA ; https://sobrus.com/solutions/sobrus-sns).
2. **The second incumbent is Sophatel, not "Logipharm".** It sells Winpharm (desktop, local database), WinPlus Pharma (cloud) and **PharmaLien**, a lab–wholesaler–pharmacy ordering network. Sophatel claims 4,000+ pharmacies equipped and 25+ partner distributors. For PharmaLien it claims 10,000+ pharmacies listed, 4,000+ connected daily, 600,000+ orders a year and **15 wholesalers using it**. **VERIFIED** as company claims (https://www.sophatel.com/index.html ; https://www.sophatel.com/pharmalien.html). The earlier Wasfa market page does not mention Sophatel as a vendor at all.
3. **Blink Pharma** (founded 2019/2020, AfDB-backed Azur Innovation Fund, about $1.23M total per PitchBook) has run a B2B ordering and lab-loyalty layer since 2020. Pharmacists order "chez leur grossiste habituel" through Blink, and a lab's product is suggested when an equivalent is ordered. **VERIFIED** (http://blinkpharmacie.ma/blinkcommande/laboratoire.html). In 2023 it claimed about 4,000 pharmacies, 40+ wholesalers and about 20 labs (AfDB release via AllAfrica, VERIFIED as claim). By June 2026 it was repositioning as an AI dispensing-analysis layer ("Blink Premium") that works independently of the pharmacy software (FNH, VERIFIED).
4. **The regulator and the profession are turning hostile to "free" data-monetising software.** In March 2026 the Ordre's southern council (CRPOS) asked the Health Minister for an approval (homologation) regime for officine software, calling it a channel of "influence commerciale" for outside actors. In April 2026 it alleged that software from **three unnamed companies** collected data from about **5,000 pharmacies** without their knowledge and sold it to labs. One unnamed vendor charged 2,000 MAD/year and stored the data "dans un cloud à l'étranger". **VERIFIED** (Le360, Consonews). No vendor is named publicly, so do **not** attribute this to Sobrus or anyone else.
5. **No open pharmacy↔wholesaler standard was found in Morocco.** I found nothing like France's PharmaML. Each wholesaler runs its own portal or app (Soremed, Sophadim, Sophasais), or connects through a vendor network (Sobrus Supply, PharmaLien, Blink). The phone is still large: UGP (12 companies, 6,000 pharmacy clients) reports **20,000 orders/day and 20,000 phone calls/day**. **VERIFIED** (https://ugppartenariats.com/). Sophatel sells an OCR app because "chaque fournisseur ayant un modèle de BL différent", which means paper delivery notes are still common. **VERIFIED** (Play: io.ionic.ocrgrossiste).
6. **Across Africa, B2B pharma ordering marketplaces that held inventory and gave credit mostly died or pivoted. Software or asset-light networks survived.** Medsaf (Nigeria) shut down in March 2024. Grinta (Egypt, 14,000 pharmacies in 2022) exited B2B distribution in 2025. mPharma cut about 150 staff in 2023 and its founder stepped down as CEO in September 2025. The survivors are Aumet (12,000+ pharmacies, $12M Series A in May 2026) and Remedial Health (5,000+ customers). Details in §3.

---

## 1. Pharmacy software vendors active in Morocco

### 1.1 Sobrus (Sobrus Pharma, plus Supply, Labs, MED, Borne, Workspace, MySobrus)
- **Company**: founded 2011 by Omar Sefiani and Yahia Zehraoui (La Vie Éco, 21 Oct 2024, https://www.lavieeco.com/?p=375691, VERIFIED). HQ Harhoura (Temara) per the Play developer address (VERIFIED). French subsidiary since 2023 (Telquel 2023, REPORTED, page 403). Seven board members added and a 2025–2027 strategic plan adopted 10 Mar 2025 (Maroc Hebdo, https://www.maroc-hebdo.com/article/pour-renforcer-la-presence-de-sobrus-a-linternational-omar-sefiani-elargit-le-conseil-dadministration-de-la-start-up, VERIFIED). Team "+55" (pharma.sobrus.com/connaitre-sobrus-pharma.php, VERIFIED; the page footer says 2023, so it may be stale).
- **Customers**: "+7000 pharmaciens utilisent Sobrus Pharma" across 14 countries (https://pharma.sobrus.com/ , VERIFIED company claim). La Vie Éco 2024: 7,000+ pharmacies, 60% on mobile (VERIFIED as claim). Maroc Hebdo 2025: "près d'une pharmacie sur deux" in Morocco (VERIFIED as claim). Telquel 2023: ">50% market share, 5,000+ pharmacies" (REPORTED). **Inconsistency**: the Play and App Store listings still say "+3500 pharmacies… dans 12 pays" (VERIFIED, https://play.google.com/store/apps/details?id=com.sobrus_pharma). The Moroccan vs foreign split is **not published**.
- **Funding**: only a ~$50k non-equity i3 grant (Sept 2022) appears in databases (startuplist.africa via search, REPORTED; La Vie Éco confirms i3 selection, VERIFIED). No equity round found. Start-up.ma's 50–100 M MAD valuation estimate is unsourced (REPORTED, low).
- **Pricing**: **not public**. No MAD figure found anywhere.
- **Deployment**: "100% Cloud" (VERIFIED). **Offline**: no public claim. One Play review (Apr 2025, 45 "helpful" votes) complains the "version web détaillée" was replaced by a "plus restrictive" mobile app. Another (Sept 2026) says "ne marche pas sur Android problème connexion" (VERIFIED, Play reviews). Play app: 3.5★, 80 reviews, 10k+ downloads, updated 11 Nov 2026 (VERIFIED).
- **Wholesaler connectivity**: "commande en ligne multi-fournisseurs et marketplace d'achat" (https://sobrus.com/solutions, VERIFIED). "Interconnectée avec 20 répartiteurs, grossistes et 30 laboratoires" (La Vie Éco 2024, VERIFIED company claim). A Facebook promo says "passez vos commandes auprès de vos grossistes en 2 clics" (REPORTED, search snippet). **Sobrus Supply** is the wholesaler- and lab-side product (see §0.1, VERIFIED). The wholesalers connected are not named.
- **Insurance / tiers payant**: no public feature page. Partnership with CNSS to digitise feuilles de soins, aiming at 24h reimbursement (Maroc Hebdo 2025, VERIFIED as reported). The Oasis vendor blog says Sobrus has tiers payant (UNVERIFIED).
- **Payments**: Attijari Payment partnership to embed card payment, 6 Feb 2026 (Le360, VERIFIED).
- **Other**: 140,000+ product database (VERIFIED claim). Group-level figures: "+32.000 professionnels de santé", "+627.000 patients", "+40.000.000 requêtes par mois" (https://sobrus.com/, VERIFIED claims).

### 1.2 Sophatel (Winpharm, WinPlus Pharma, PharmaLien, MobiPharm, WinPlus Doc, Sarphix, WinPack)
- "Depuis plus de 35 ans". "4 000+ pharmacies équipées", "25+ distributeurs partenaires". Data "hébergées au Maroc", CNDP/09-08 compliance claimed (https://www.sophatel.com/index.html, VERIFIED claims).
- **Winpharm**: installed locally with a local database (so it should run offline, but no explicit claim). "Passez vos commandes directement auprès de nos fournisseurs partenaires" (https://www.sophatel.com/winpharm.html, VERIFIED). **WinPlus Pharma**: "100% Cloud", adds an AI assistant (VERIFIED). Play app has only 10+ downloads (VERIFIED).
- **PharmaLien** (see §2.3): Sophatel's network product (VERIFIED).
- **Sarphix**: "solution… de distribution" covering logistics, stock and sales, i.e. software for distributors/wholesalers (https://www.sophatel.com/logiciels.html, VERIFIED, few details). **WinPack**: offers and orders for suppliers, reps and outlets (VERIFIED). **WinPlus Doc**: OCR of paper delivery notes (VERIFIED).
- **Pricing**: not public. **Tiers payant**: not on its site. The Oasis blog claims tiers payant and a narcotics register (UNVERIFIED). WinPlus Med (for doctors) claims "intégration CNSS complète" (VERIFIED).
- Funding: not found (private, long-established).

### 1.3 Logipharm (Logilan Maroc)
- Named in vendor and SEO comparisons (Oasis Techno Cloud, https://oasistechnocloud.com/blog/logiciel-gestion-pharmacie-maroc/ ; https://pharmacies-docteurs.ma/les-meilleurs-logiciels-de-pharmacie-au-maroc-comparatif-complet-des-solutions-lgo-2026/) and in a Jobsquare blog (per the Wasfa lead). Described as desktop and "historique". **No vendor website, customer count or price found. UNVERIFIED.**

### 1.4 Odoo-based integrators
- **Oasis Techno Cloud** (PharmaGestION.ma): Odoo pharmacy packs at 12,900 / 18,900 / 24,900 MAD one-off, cloud from 390 MAD/month. Estimates a first-year Odoo budget of 70–135k MAD for one pharmacy. Admits tiers payant needs a custom module (VERIFIED as vendor claims; heavy bias, since it is the author's own product).
- Claims "50+" Odoo integrators in Morocco (UNVERIFIED).

### 1.5 Others named only in SEO or vendor blogs (all UNVERIFIED)
- Assura Pharma Manager, PlexySuite, Gosmus (Oasis blog). Distripha, Exipal (pharmacies-docteurs.ma). Kolonell (custom builder) gives a price band of 300–1,500 MAD/month plus 5,000–20,000 setup, without naming vendors (https://kolonell.com/fr/blog/meilleur-logiciel-gestion-pharmacie-officine-casablanca-2026). pharmacies-docteurs.ma gives 15,000–50,000 MAD setup and 8,000–30,000 MAD/year maintenance (UNVERIFIED).
- **A hard price point**: one of the three vendors in the CRPOS data allegation charged **2,000 MAD/year** (Le360/L'Economiste, VERIFIED as reported). This suggests some vendors underprice software and earn on data.

### 1.6 French LGO vendors (LGPI/Pharmagest, Winpharma, Smart Rx/Cegedim, LEO)
- **No evidence of any Moroccan presence** (searched; nothing found). Their certifications (SESAM-Vitale, Ségur) do not transfer. The Wasfa lead's statement agrees (VERIFIED: nothing found).

### 1.7 Algerian and Tunisian vendors
- Algeria has a crowded local market built around CNAS **Chifa** integration: Xpertsoft (XpertPharm), Inabex (PharmaX Connect), Cirtasoft (Pharmacium / Cirta Officine), PharmaPro (Tkawen), Profficine. CNAS itself distributes CHIFA_OFFICINE (vendor sites via search, REPORTED).
- Cirta's page lists "Algérie – Tunisie – Maroc – France" compatibility (https://www.cirtait.com/logiciels/officine, REPORTED). **No evidence of real Moroccan customers.** No Tunisian vendor active in Morocco was found.
- **Lesson**: in Algeria, insurer integration (Chifa) is the table stake. The Moroccan analogue would be CNSS e-feuille de soins (FSE) integration.

---

## 2. Wholesaler side (grossistes-répartiteurs)

### 2.1 Market structure
- 66 wholesalers, 56 manufacturers, 14,134 officines. Wholesale distribution is "très concentré", with a Médias24 headline saying six groups hold 84% (Conseil de la concurrence opinion A/6/25, Mar 2026, via Médias24/LeBrief/Hibapress, REPORTED). **The names and shares of the six groups were not found** (the PDF is blocked to automated fetch).
- Wholesalers supply about 95% of officines. Regulated margin is 11% of PFHT in tiers 1–2 and 2% in tiers 3–4. Logistics costs rose 36% (2020–24). Only 22% of EPGR earned ≥1% profitability in 2023. Pharmacies often pay after more than 100 days. Average unpaid rate is 18%. Nearly 40% of wholesalers' financial charges come from late pharmacy payments (FNH, https://fnh.ma/article/actualite-economique/distribution-pharmacie-conseil-concurrence-maroc, VERIFIED).
- The Council recommends a guarantee fund to finance **digitalisation**, logistics, stock and cash flow, and calls digitalisation of the chain a priority (FNH, VERIFIED).

### 2.2 Named wholesalers and their ordering tools
| Wholesaler | Ordering channels found | Source / label |
|---|---|---|
| UGP (UGP Partenariats) | Claims "Premier grossiste répartiteur au Maroc", a network of 12 companies, 6,000 pharmacy clients, 30+ cities, **20,000 orders/day and 20,000 phone calls/day**. No digital ordering platform mentioned | https://ugppartenariats.com/ VERIFIED (claims) |
| Soremed (Agadir; Casablanca, Fès) | "Espace client" portal and installable app: catalogue, promotions, packs, live delivery notifications, documents | https://soremed.ma/ VERIFIED. 1,200 clients and 10,000+ SKUs per a directory (REPORTED) |
| Sophadim (Casablanca) | Online ordering on its site | https://www.sophadim.ma/ REPORTED (search summary) |
| Sophasais (Fès) | "Espace client privé" for orders. **The site appears compromised** (gambling-spam title) | https://www.sophasais.ma/ REPORTED |
| GPM, Sophadet (Tanger), Sophacentre (Rabat), others | On the DMP official list. Tools not found | http://dmp.sante.gov.ma/etablissement-pharma-gross-rep REPORTED |

Wholesaler ERP vendors seen: **Sobrus Supply** (VERIFIED), **Sophatel Sarphix** (VERIFIED, thin), **Ordavia**, a Moroccan wholesaler software vendor with lot/AMM recall tracing, 2–8 °C cold chain, PPM price checks, multi-round delivery and a "portail B2B" for urgent pharmacy orders, page updated 8 Aug 2026, no named clients (https://www.ordavia.com/logiciel-grossiste-pharmaceutique-maroc, VERIFIED). Which ERP each large wholesaler runs internally (SAP, Sage, in-house, etc.): **not found**.

### 2.3 Networks that connect many pharmacies to many wholesalers
- **Sobrus Supply**: see §0.1. Wholesaler features: orders "sans ressaisie", operations, deliveries, invoicing. Lab features: promotion, loyalty, campaign measurement (VERIFIED).
- **PharmaLien (Sophatel)**: wholesalers show catalogue, availability and stock-outs, receive and track orders, run offers, handle **réclamations**. Labs run campaigns, packs and a brand "Store". Instant messaging. Hosted in Morocco. Claims 10,000+ pharmacies listed, 4,000+ daily, 600,000+ orders/yr, 15 wholesalers (https://www.sophatel.com/pharmalien.html, VERIFIED claims). Invoices, returns and recalls are **not** described. The iOS app has too few ratings to display (https://apps.apple.com/be/app/pharmalien/id6748696463, VERIFIED).
- **Blink Commande / Blink Premium (Blink Pharma)**: ordering through the pharmacist's usual wholesaler, with discounts and loyalty points per box computed by Blink and lab products suggested as equivalents. Named lab partners: Kaline, KPH, Oral, Ultrasun, Sothema (VERIFIED). Play: 4.0★, 33 reviews, 5k+ downloads, updated 19 Jul 2026. Recent reviews mention registration failures ("mobile already taken") and "basique" (VERIFIED). Revenue in 2023: lab loyalty-programme commissions plus transaction fees (AllAfrica/AfDB, VERIFIED).

### 2.4 Is there a pharmacy↔wholesaler electronic ordering standard or network?
- **No public standard found** (searched PharmaML, EDI). The three networks above are proprietary. Each claims a large overlapping pharmacy base (Sobrus 7,000, PharmaLien 4,000 daily, Blink about 4,000 in 2023, UGP 6,000 clients), and none of them can be audited. **UNVERIFIED**: the share of orders placed electronically. The Wasfa lead's statement "share of orders sent electronically: not found" stands.
- WhatsApp ordering: **no source found** quantifying it.

---

## 3. B2B pharma marketplaces and ordering apps: Morocco and Africa

| Company (country) | Model | Funding (sourced) | Status and what happened | Label / source |
|---|---|---|---|---|
| **Blink Pharma** (MA) | Ordering via the usual wholesaler, lab loyalty, news/CME app; now an AI dispensing layer | Azur Innovation Fund (AfDB-backed), May 2022, amount undisclosed. PitchBook total about $1.23M | Alive. Won Supernova at GITEX Future Health Africa 2026. Pivoting from "logiciel de gestion" toward "aide à la décision" | VERIFIED (AllAfrica 2023; FNH 15 Jun 2026); PitchBook REPORTED |
| **Sobrus Supply** (MA) | Wholesaler + lab SaaS on the Sobrus pharmacy base | none disclosed | Live, recent | VERIFIED |
| **PharmaLien** (MA) | Network by the incumbent software vendor | n/a | Live | VERIFIED |
| **Medsaf** (NG) | Procurement platform for hospitals and pharmacies | >$7M | **Shut down March 2024**: failed Series A and sale, unpaid hospital receivables, supplier credit, lost government contract, naira collapse | VERIFIED (https://thecondia.com/medsaf-shutdown-drug-supply/) |
| **Grinta** (EG) | B2B pharma e-commerce, fulfilment, inventory finance; 14,000 registered pharmacies (2022) | $8M seed 2022 ($9.5M total); undisclosed 2025 round | **Exited B2B retail pharma distribution in Egypt (2025)** to focus on patient care (clinics; Tanzania pharmacy chain) | Seed VERIFIED-by-multiple (Wamda etc.); exit REPORTED (AllAfrica 21 Mar 2025, 403) |
| **mPharma** (GH, multi) | Inventory management, then pharmacy franchise ("Mutti") and distribution | ~$88–95M total (databases disagree) | About 150 layoffs Sept 2023 (FX). Founder Rockson stepped down as CEO, COO Kwesi Arhin CEO from 1 Sep 2025. Restructured toward partnerships | CEO change VERIFIED-by-multiple (Technext, LaunchBase); totals REPORTED |
| **Remedial Health** (NG) | Pharmacy procurement app plus inventory credit | $1M pre-seed, $4.4M seed (2022), $12M Series A incl. $4M debt (2023) | Active. 5,000+ pharmacies and hospitals (per Condia 2025) | REPORTED (TechCabal/TechCrunch via search) |
| **Shelf Life / Field Intelligence** (NG, KE) | Pharmacy inventory subscription | $3.6M equity 2020 | Operating per a 2025 article (700+ pharmacies, 11 cities). No shutdown found | REPORTED |
| **DrugStoc** (NG) | Distribution platform, cold chain | YC-backed, amount not checked | Active (Pharma West Africa 2026 sponsor) | REPORTED |
| **Lifestores / OGApharmacy** (NG) | Pharmacy network platform | not checked | Claims >10% of Nigerian pharmacies | REPORTED (Condia) |
| **Aumet** (JO/KSA, EG, OM) | Procurement marketplace plus pharmacy OS (Pulse, Chain, Enterprise) | Pre-A 2021 (six figures); **$12M Series A May 2026** (Emkan Capital lead) | Growing: 12,000+ pharmacies, 1,000+ suppliers, >$1B cumulative GMV (claims). Acquired Platform One (Egypt) 2021 | REPORTED (multiple outlets) |
| **Ibnsina Pharma × 3elagi** (EG) | Egypt's #2 distributor bought 75% of a pharmacy marketplace | n/a | Distributor absorbs platform | REPORTED (Menabytes) |
| **Yodawy** (EG) | Pharmacy benefits / insurer e-pharmacy | $7.5M B (2021), $16M B (2023), $10M Ezdehar stake (2024) | Active; B2B2C, not wholesaler ordering | REPORTED |
| **Chefaa** (EG) | Patient-centric pharmacy benefits | $5.25M (late 2023) | Active; B2C/B2B2C | REPORTED |
| **Vezeeta** (EG) | Doctors plus online pharmacy (B2C) | not checked | Still runs a pharmacy service | REPORTED |
| **MYDAWA** (KE) | Bricks-and-clicks e-pharmacy | ~$9.6M round 2025 (one source) | Active, B2C | REPORTED |
| **Maisha Meds** (KE) | Software for small pharmacies (non-profit) | $5.25M USAID DIV grant 2023 | Active | REPORTED |

**What the trajectories teach (my synthesis, UNVERIFIED as a general rule):**
- Players that **took inventory or extended credit** (Medsaf, Grinta's distribution arm, mPharma's distribution) were hit by receivables, FX and thin distribution margins. In Morocco wholesalers already finance pharmacies for more than 100 days with an 18% unpaid rate (FNH), so a startup taking that role would face the same trap.
- Asset-light **software that sits in the workflow** (Aumet's pharmacy OS plus procurement, Remedial's ordering app) or **incumbent distributors absorbing the channel** (Ibnsina–3elagi) are what survived.
- Lab-funded models (Blink's lab loyalty commissions; Sobrus Labs/Supply marketing) are the common Moroccan monetisation. That is exactly what the profession is now attacking (CRPOS, §5).

---

## 4. Laboratories' direct-to-pharmacy channels and promotional platforms (Morocco)
- About 80% of products go lab → wholesaler → pharmacy (older IMIST paper, https://revues.imist.ma/index.php/EGSM/article/download/6623/4002, REPORTED). Labs acknowledge direct sales to clinics, associations and some specialists, and pharmacist buying groups buying direct (La Vie Éco, older, REPORTED).
- Digital lab channels found:
  - **Sobrus Labs / Sobrus Supply**: "Promouvez vos produits, animez votre réseau et mesurez la performance" (VERIFIED).
  - **PharmaLien**: lab campaigns, packs, brand stores (VERIFIED).
  - **Blink**: lab loyalty programmes and equivalent-product suggestions at ordering (VERIFIED).
  - **Sophatel WinPack**: offers and orders for suppliers and reps (VERIFIED).
- Data products sold to labs: IQVIA Dataview tracked monthly pharmacy sales 2016–18 (Médias24 2020, REPORTED). Le Desk (Apr 2026) reportedly mentions OpenHealth's "Myinsights.health" Morocco panel with 4,500+ points of sale at J+1 since 2020 (REPORTED via search summary; **not confirmed** on OpenHealth's site).
- "Selective distribution" of expensive tiers-payant drugs to a few "dépositaire" pharmacies: a CRPOS motion/petition of 4 Dec 2026, 1,315 signatories, asks the Conseil de la concurrence and the ministry for an inquiry (Le Desk / Médias24, REPORTED, 403).

---

## 5. Who "owns" the pharmacy↔wholesaler relationship data, and who wants it closed
- **Officine software vendors** hold the richest data: dispensing, stock and purchase history from thousands of pharmacies. Sobrus and Sophatel each also run the ordering network that wholesalers plug into. That gives them a two-sided position, so they have an incentive to keep connectors proprietary: wholesalers integrate once with "the 7,000-pharmacy network", and pharmacies stay because ordering is built in. This incentive is my inference (UNVERIFIED). The products themselves are VERIFIED.
- **Labs and data brokers** pay for sell-out data, per the April 2026 allegation that data was "vendues à des laboratoires" to evaluate reps and reward pharmacies (Le360, VERIFIED as reported).
- **Large wholesalers** (UGP with 6,000 clients, Soremed) run their own portals and phone centres. Their customer and pricing data is their competitive asset, and they have reasons not to let a cross-wholesaler price-comparison layer form (inference, UNVERIFIED).
- **The profession (CRPOS)** wants data control back with the pharmacist and software homologation (VERIFIED, Le Desk/Le360). **The Conseil de la concurrence** wants supply-chain visibility and interconnected systems (FNH, VERIFIED). Both are tailwinds for a "your data stays yours, hosted in Morocco, no lab monetisation" product, and for direct point-to-point connectors instead of a platform in the middle.

---

## 6. Gaps: what pharmacists complain about
- **Data monetisation and loss of control**: about 5,000 pharmacies allegedly affected. "Pharmacies lose access to their own data if the contract ends". Data held in a foreign cloud (Le360, Consonews, VERIFIED as reported).
- **Software as a commercial-influence channel**: features that question compliance with dispensing rules (CRPOS, March 2026, REPORTED via search; article 403). Specific features were not identified.
- **Sobrus app reviews**: forced move from the full web UI to a "plus restrictive" mobile app (Apr 2025, 45 helpful votes). Android login failures (Sept 2026). Rating 3.5★ (VERIFIED, Play).
- **Blink reviews**: sign-up blocked, "basique" (VERIFIED, Play).
- **Paper delivery notes** with a different format per wholesaler, needing OCR (Sophatel WinPlusDoc, VERIFIED).
- **Phone-heavy ordering** (UGP: 20k calls/day, VERIFIED).
- **LGO must support the FSE / shared patient record and cut repetitive tasks** (13th Journée des Doukkala, June 2025, pharmacie.ma, VERIFIED).
- Facebook-group complaint summaries: **none found in the press**.

---

## 7. Comparison table

| Vendor / product | Side | Deployment | Offline | Price | Customers (claimed) | Wholesaler connectivity | Tiers payant / insurer | Funding | Label |
|---|---|---|---|---|---|---|---|---|---|
| Sobrus Pharma | Pharmacy | Cloud + mobile | Not claimed | Not public | 7,000+ (14 countries); app store says 3,500/12 | Multi-supplier ordering, marketplace; 20 wholesalers + 30 labs (2024 claim) | CNSS FSE project (2025); feature not documented | ~$50k i3 grant only | VERIFIED claims |
| Sobrus Supply | Wholesaler + lab | Cloud + mobile | n/a | Not public | Wholesaler count not published; "native" to the 7,000 pharmacies | Orders "sans ressaisie", deliveries, invoicing | n/a | — | VERIFIED |
| Sophatel Winpharm | Pharmacy | Desktop, local DB | Likely (local DB), not claimed | Not public | 4,000+ (Sophatel total) | Orders to "fournisseurs partenaires"; 25+ distributors | Not on site (blog claims yes) | Not found | VERIFIED / UNVERIFIED |
| Sophatel WinPlus Pharma | Pharmacy | Cloud | Not claimed | Not public | Included above | Online ordering | Not on site | — | VERIFIED |
| PharmaLien (Sophatel) | Network | App/web | — | Not public | 10k listed, 4k daily, 600k orders/yr, 15 wholesalers | Catalogue, availability, orders, réclamations | — | — | VERIFIED claims |
| Sophatel Sarphix | Wholesaler | ? | ? | ? | ? | Distribution/logistics | — | — | VERIFIED (thin) |
| Blink Pharma | Network/lab loyalty | Mobile | — | Lab-paid | ~4,000 pharm., 40+ wholesalers, ~20 labs (2023) | Orders via the usual wholesaler | — | Azur IF 2022; ~$1.23M total | VERIFIED / REPORTED |
| Logipharm (Logilan) | Pharmacy | Desktop | ? | "accessible" | ? | ? | blog: yes | ? | UNVERIFIED |
| Oasis / Odoo packs | Pharmacy | Cloud/VPS | ? | 12.9–24.9k MAD; cloud 390 MAD/mo | ? | No | Custom module | ? | VERIFIED (vendor) |
| Ordavia | Wholesaler | ? | ? | Not public; 30-day trial | No named clients | B2B portal for urgent orders; recall lot tracing | — | ? | VERIFIED (vendor) |
| Wholesaler own portals (Soremed, Sophadim, Sophasais) | Wholesaler | Web/PWA | — | Free to pharmacies | Soremed ~1,200 clients (dir.) | Single wholesaler only | — | — | VERIFIED / REPORTED |
| French LGOs | — | — | — | — | No Moroccan presence found | — | — | — | VERIFIED (absence) |

---

## 8. Verification of the Wasfa lead pages (market.html, risks.html)
| Lead claim | Verdict |
|---|---|
| Sobrus 7,000+ pharmacies, 20 wholesalers, 30 labs, founded 2011 | **Confirmed as company claims** (La Vie Éco 2024; pharma.sobrus.com). Note the 3,500/12-country store text |
| Sobrus French subsidiary 2023 | REPORTED (Telquel, 403) |
| Attijari Payment card payments 2026 | **Confirmed** (Le360, 6 Feb 2026) |
| Sobrus ~$50k i3 grant, no equity round | **Consistent**: nothing else found |
| "Tiers payant… not found in Sobrus public material" | **Still true.** CNSS FSE partnership found (Maroc Hebdo 2025) |
| Logipharm, Pharmasoft "most used" (single blog) | Logipharm appears in more blogs but is still UNVERIFIED. Pharmasoft not found |
| PharmaLien "publisher not checked" | **Resolved**: Sophatel SA (App Store + sophatel.com) |
| "Blink Pharma… not found as Moroccan officine software" | **Misleading**: Blink exists and is a direct competitor on ordering and lab loyalty (not an LGO) |
| No Sophatel / Winpharm mention | **Major omission**: Sophatel claims 4,000+ pharmacies |
| No Sobrus Supply mention | **Major omission** for DawaERP |
| Price band 300–1,500 MAD/month (Kolonell) | Confirmed as Kolonell's claim, still low confidence. Add the 2,000 MAD/year data point (Le360) |
| 66 EPGR, six groups >84%, 97-day DSO | 66 and 84% REPORTED. FNH says ">100 days" and "18% unpaid" |
| "Share of orders sent by EDI: not found" | Still not found. UGP 20k calls/day is a strong signal of phone dominance |

---

## 9. Unknowns (worth asking in discovery)
1. Names and market shares of the six wholesaler groups holding 84% (needs the Conseil de la concurrence PDF A/6/25, read manually).
2. Which wholesalers are on Sobrus Supply, PharmaLien and Blink, and on what commercial terms (who pays: wholesaler, lab or pharmacy?).
3. Whether the wholesaler already running DawaERP is connected to Sobrus or PharmaLien today, and what share of its orders arrive by phone, portal or network.
4. Sobrus and Sophatel pricing in MAD, contract lock-in, and data-export terms.
5. The Moroccan vs foreign split of Sobrus's 7,000.
6. The identity of the three vendors in the CRPOS data allegation, and any CNDP or legal follow-up.
7. Whether the CRPOS homologation request produced any ministry, AMMPS or CNSS action.
8. Status of the CNSS e-feuille de soins (FSE) and which software vendors are certified or integrated.
9. Electronic invoice, return and recall flows between wholesalers and pharmacies: does any network carry them? (None found publicly. PharmaLien lists only réclamations.)
10. WhatsApp ordering share; any survey of pharmacist software satisfaction (none found).
11. Logipharm/Logilan existence and size; Sarphix customers; internal ERPs of UGP and Soremed.
12. Blink Pharma's current pharmacy count and revenue; whether OpenHealth (Myinsights.health) really runs a Moroccan panel and which software feeds it.

## Sources not openable (403/paywall), used only via search summaries
ledesk.ma (all), medias24.com (2026 items), telquel.ma (2023), allafrica.com (Grinta 2025), conseil-concurrence.ma PDF.
