# 06 — Red team: business model and go-to-market for Bridger / Apotheka / DawaERP

Research date: 2026-12-05. Point of view: emerging-markets B2B SaaS investor stress-testing the plan.

Labels:
- **VERIFIED**: read in a primary source this session (regulator report, official filing, the company's own site).
- **REPORTED**: from press, a secondary source or vendor marketing; not independently confirmed.
- **ESTIMATE**: my arithmetic. Assumptions are written next to it. Treat the output as an order of magnitude.
- **OPINION**: my judgement.

Currency assumption used in every ESTIMATE: 1 USD ≈ 10 MAD and 1 EUR ≈ 10.8 MAD (rounded; not checked against a live rate this session).

Main primary source: Conseil de la concurrence, *Avis n° A/6/25 sur l'état de la concurrence dans les marchés de la distribution des médicaments au Maroc* (PDF, published 2026; 146 pages), https://conseil-concurrence.ma/wp-content/uploads/2026/05/Avis-du-Conseil-de-la-concurrence-n%C2%B0-A-6-25-sur-letat-de-la-concurrence-dans-les-marches-de-la-distribution-des-medicaments-au-Maroc-FR.pdf (read 2026-12-05; cited below as "CC A/6/25, p. N"). It is the best data available on the Moroccan pharmacy–wholesaler chain, and several conclusions below depend on it.

Companion files: `03-global-precedents.md` (PharmaML, MSV3, FEDICOM: how other countries standardised ordering) and `04-ai-thesis.md`.

---

## 0. Verdict up front (OPINION)

1. **The plan sells the wrong thing to the wrong first buyer.** Pharmacists will not buy "decentralized interoperability". The pain that is documented and has a number on it is **cash and credit between wholesalers and pharmacies**, not software modularity. Wholesalers give pharmacies about 97 days of credit, 18% of their clients are in arrears, and late pharmacy payments cause about 40% of wholesalers' financial charges (CC A/6/25, pp. 76–77, 113; VERIFIED). That is where the willingness to pay is.
2. **The pharmacy-software and ordering wedges are already taken in Morocco.** Sobrus claims about 50% of officines (REPORTED). Winpharm claims 3,500 officines (REPORTED). Blink Pharma connects about 4,000–4,500 pharmacies to about 40 wholesalers and about 20 labs, free for the pharmacy, and is backed by Azur Innovation Fund (VERIFIED, AfDB, 2023-06-27). Pharmanet sells online ordering to wholesalers and is free for pharmacies (VERIFIED, own site). A "better LGO" or "free ordering app" starts as the 4th or 5th entrant.
3. **The team's real asset is DawaERP, which is live at a wholesaler.** The strongest model is **wholesaler-first**: sell DawaERP plus a pharmacy portal to wholesalers, especially the 24 independents that are being squeezed. The pharmacy side stays free, and Apotheka (the full LGO) is an upsell later. Embedded finance comes as a third layer, with a licensed partner. Bridger the framework is an internal advantage and a neutrality guarantee ("no hub sees your orders"). It is not the product to sell at seed.
4. **Morocco alone is a small software market.** At 100% share, pharmacy SaaS at about 400 MAD/month is about 68M MAD/year (≈ $6.8M) (ESTIMATE, §1.5). A fundable story needs wholesaler and finance revenue plus a credible Maghreb / Francophone Africa path. "The world" is not credible at this stage.
5. **The biggest risk is internal.** The architecture documents (`docs/ERP-APOTHEKA-DECISIONS.md` D1) list a long build order (core → command → durable bus → ERP storage → Apotheka modules → Morocco pack → audit chain → loader, remote, federation…) before a pharmacy product exists. With a very small team, this is a classic "building the platform before the product" failure mode.

---

## 1. Who pays, and why

### 1.1 The market in numbers (Morocco)

| Fact | Value | Label / source |
|---|---|---|
| Officines (2024) | ~14,134; combined turnover 13.52 bn MAD | VERIFIED, CC A/6/25 p. 55 |
| Average turnover per officine | ~950,000 MAD in 2024, down from ~1.1M in 2016 | VERIFIED, CC A/6/25 p. 82 |
| Distribution of turnover | 70% of officines < 1.2M MAD; 20% 1.2–2.5M; 10% > 2.5M | REPORTED, Le Desk 2026-03-17, https://ledesk.ma/2026/03/17/cliniques-privees-le-devoiement-de-la-dispensation-des-medicaments-qui-fragilise-les-officines/ |
| Officines with turnover > 2M MAD | 1,374 (~10%), per DGI data | VERIFIED, CC A/6/25 p. 77 |
| Officines near bankruptcy | ~4,000 (Conseil figure, repeated in press); Challenge says 4,000–5,000 | REPORTED, TelQuel 2026-04-20, https://telquel.ma/instant-t/2026/04/20/capital-des-pharmacies-les-syndicats-montent-au-creneau_1985245/ ; Challenge, https://www.challenge.ma/pharmacie-dofficine-la-fin-dun-modele-economique-317881/ |
| Regulated officine margin | 57% of PFHT (T1, ≤166 MAD) = 33.93% of PPV; 47% (T2) = 29.73% of PPV; flat 300/400 MAD for T3/T4 | VERIFIED, CC A/6/25 pp. 36, 58 (decree 2-13-852) |
| Wholesalers (EPGR) | 66; turnover 16.26 bn MAD (2024), ~90% medicines; 6 groups hold 84.7% (A 24.1%, B 21.7%, C 19.5%, D 8.7%, E 6.2%, F 4.5%); 24 independents hold 15.3% | VERIFIED, CC A/6/25 pp. 55, 66 |
| Wholesaler regulated margin | 11% of PFHT (9.9% of selling price) up to PFHT 588 MAD; 2% (1.66%) above | VERIFIED, CC A/6/25 p. 70 |
| Wholesaler net margin | 1.3% (2016) → 0.9% (2024) of turnover | REPORTED via search summary of CC A/6/25 |
| Delivery frequency | up to 4 rounds/day in big cities, 2 in mid-size, 1 rural | VERIFIED, CC A/6/25 pp. 53, 69 |
| Wholesaler → officine payment delay | 112 days (2022), 104 (2023), ~96–97 (2024 est.) | VERIFIED, CC A/6/25 pp. 76, 113 |
| Officines in arrears | ~18% of wholesaler clients on average | VERIFIED, CC A/6/25 p. 77 |
| Wholesaler debt | bank debt / EBITDA ≈ 9.5; ~40% of financial charges caused by officine late payment | VERIFIED, CC A/6/25 pp. 76, 113 |
| AMO tiers payant at officine | covers only 86 medicines (35 INNs) | VERIFIED, CC A/6/25 p. 64 |
| AMO drug spend (CNOPS + CNSS insured) | ~11.86 bn MAD (2024); 27.8M beneficiaries | VERIFIED, CC A/6/25 p. 50 |
| Conseil's recommendations | strengthen digitalisation of the chain (availability alerts, traceability, serialisation, interconnection); guarantee fund for officines and EPGR; **pre-financing of AMO receivables** (UK PEPS precedent) | VERIFIED, CC A/6/25 pp. 125–126 |

OPINION, the key reading: prices and margins are fixed by decree, so wholesalers cannot compete on price. They compete on **availability, delivery speed, discounts ("remises, ristournes") and credit** (CC A/6/25 p. 71: "une forme de concurrence tarifaire"). Wholesalers act as the pharmacies' bank (CC p. 77: "un rôle comparable à celui d'un établissement bancaire"). Every monetisation option below follows from this.

### 1.2 Pharmacist willingness to pay

Evidence on price points:
- **Sobrus Pharma**: no public price. The site shows a free demo and free trial. It claims "+7,000 pharmacists" and presence in 14 countries (VERIFIED, https://pharma.sobrus.com/, read 2026-12-05). Older press: launched 2012, about 4,000 pharmacists in 2022, more than 5,000 pharmacies and ">50% market share" in Morocco in 2023, "5 bn MAD of business between pharmacists, wholesalers and labs through the platform, only 10% fully digital" (REPORTED, Médias24 2022-07-06 and TelQuel 2023-08-28; both pages refused automated fetch, figures come from search snippets).
- **Winpharm (Sophatel)**: "plus de 3,500 officines équipées" (REPORTED by a competitor blog, Oasis Techno Cloud, 2026-04-10/updated 2026-07, https://oasistechnocloud.com/blog/logiciel-gestion-pharmacie-maroc/).
- The same blog gives **500–2,000 MAD/month** for specialised pharmacy software, and **15,000–50,000 MAD first year then 8,000–30,000 MAD/year** for licence-plus-maintenance products. Its own cloud pack starts at **390 MAD/month** (REPORTED; low reliability, the source sells a competing Odoo pack).
- **Meditect** (Côte d'Ivoire, Francophone sub-Saharan Africa): about **€600/year per pharmacy** on average (REPORTED, Disrupt Africa 2024-07-24, https://disruptafrica.com/2024/07/24/ivory-coast-based-e-health-company-meditect-now-operates-in-8-african-countries/). ESTIMATE: ≈ 6,500 MAD/year ≈ 540 MAD/month.
- **Blink Pharma**: the pharmacy apps are free; a premium management version is paid, price not disclosed (VERIFIED, AfDB 2023-06-27, https://www.afdb.org/fr/success-stories/au-maroc-blink-pharma-accelere-la-numerisation-des-professionnels-de-la-sante-62481).

ESTIMATE, affordability: average officine turnover 950,000 MAD × a blended gross margin of about 28% (below the 29.7–33.9% regulated rate, to allow for T3/T4 flat margins and parapharmacy; assumption) ≈ **266,000 MAD gross profit/year**. Software at 400 MAD/month = 4,800 MAD/year = **1.8% of gross profit**. That is affordable for the top 30% of officines. For the ~4,000 in distress it is a cost they will cut, and the free alternatives (Blink apps, Sobrus trial) set the anchor.

OPINION: pharmacists will pay for software that **saves them money or gets them paid**: lower stock, fewer expired lots, better discounts, faster AMO payment, less time on returns and invoices. They will not pay for architecture. Expect a pharmacy price ceiling of about 300–600 MAD/month for a full LGO, and close to zero for an ordering tool.

### 1.3 Wholesaler willingness to pay

- Wholesalers already pay for ordering tools. Pharmanet's pitch is aimed at wholesalers ("gratuit pour la pharmacie"). It claims "8 in 10" of a wholesaler's customer orders go online and 58% of orders arrive outside 9:00–18:00 (VERIFIED as vendor claims, https://pharmanet.ma/).
- In France and Germany, **wholesalers funded the ordering standard** (PharmaML via the CSRP; MSV3 via PHAGRO with pharmacists and LGO vendors) to cut order-intake cost (see `03-global-precedents.md`, §1).
- Their biggest documented pain is credit: DSO of about 97 days, 18% of clients in arrears, debt/EBITDA 9.5 (CC A/6/25; VERIFIED). Small EPGR "lack the financial and technical resources to invest in suitable digital solutions" (CC A/6/25 p. 125; VERIFIED).

ESTIMATE, value for an average independent wholesaler:
- Revenue: 15.3% × 16.26 bn MAD / 24 independents ≈ **104M MAD/year** (an average; the real spread is wide).
- Receivables at 97 days: 104M × 97/365 ≈ **27.6M MAD**.
- Cutting DSO by 10 days frees 104M × 10/365 ≈ **2.85M MAD**. At 7% cost of bank debt (assumption) that saves ≈ **200,000 MAD/year**.
- Order intake: if online ordering replaces 2–3 phone order-takers at about 6,000–8,000 MAD/month each (assumption), the saving is ≈ **150,000–290,000 MAD/year**.
- Total value ≈ 350,000–490,000 MAD/year. A price at 20–30% of value is **≈ 80,000–140,000 MAD/year (≈ 7–12k MAD/month)** per independent wholesaler. A group subsidiary could pay more, but groups are likely to build in-house or already have tools.
- Constraint: wholesaler net margin is about 0.9% of revenue (≈ 0.94M MAD net on 104M; ESTIMATE). A fee charged as a percentage of order value must be tiny (≤ 0.1%) or it eats a large share of their profit. **Charge wholesalers on value delivered (DSO, labour), not a take rate.**

### 1.4 Labs and manufacturers

- Direct industrial-to-officine sales are only about 6% of manufacturers' sales; the officine channel runs through wholesalers (CC A/6/25 p. 54; VERIFIED).
- Blink's revenue is **commissions paid by labs to run their loyalty programmes, plus transaction fees** (VERIFIED, AfDB 2023). Sobrus's site promotes "achats groupés" (group purchasing) (VERIFIED, own site).
- Meditect and Chefaa sell **data to pharma companies** (REPORTED, search summary of i3 / Africa Health Ventures material).

OPINION: lab money (promotion, sell-out data, loyalty programmes, launch campaigns) is real but comes **after** you have reach. With fewer than 1,000 active pharmacies you are a rounding error next to Blink's 4,000+. Data sales also carry trust risk with pharmacists and wholesalers, and fall under Moroccan personal-data law (CNDP) where patient-level data is involved. Treat it as a year-2+ revenue line, aggregated and opt-in.

### 1.5 Fintech angles

Precedents:
- **Toast**: started as a consumer payments and loyalty app, pivoted to restaurant POS (around 2013), and made payments its engine. FY2024: financial technology solutions $4,053M out of $4,960M total revenue (**82%**); subscriptions $706M. Toast Capital loans are originated by a third-party bank (VERIFIED, Toast 10-K FY2024, https://www.sec.gov/Archives/edgar/data/1650164/000165016425000072/tost-20241231.htm). OPINION: software is the distribution, money is made on the flow, and the balance-sheet risk sits with a licensed partner.
- **Field Intelligence (Shelf Life)**, Nigeria/Kenya: weekly subscription; the company forecasts, procures, delivers and **finances inventory pay-as-you-sell**; 700+ pharmacies (REPORTED, TechCrunch 2021-07-28, https://techcrunch.com/2021/07/28/field-intelligence-targets-11-african-cities-to-expand-its-pharmacy-inventory-management-service/; Series A $3.6M 2020, ImpactAlpha).
- **Remedial Health**, Nigeria: $12M Series A partly to extend its **BNPL** to pharmacies (REPORTED, TechCrunch).
- **mPharma**: revenue from supply-chain margin plus platform; has financed inventory and renovations (REPORTED, Africa Signal).
- **Chari**, Morocco (FMCG, not pharma): commission on transactions plus micro-credit/BNPL to shopkeepers; $100M valuation in 2022; agreed to buy a credit book to lend (REPORTED, TechCrunch 2022-01-20, https://techcrunch.com/2022/01/20/moroccos-chari-valued-at-100m-in-bridge-round-as-it-looks-to-pilot-bnpl-services).

**Red-team point specific to Morocco (OPINION, built on VERIFIED data):** the African pharmacy-BNPL playbook does not transfer as is. Moroccan officines **already get ~97 days of interest-free credit from wholesalers** (CC A/6/25). A pharmacy BNPL product competes with free. The financing need sits on the **wholesaler's balance sheet** (receivables, 9.5× debt/EBITDA) and on **AMO receivables**. The fintech products that fit are:
1. **Receivables financing for wholesalers** on officine invoices. The platform gives a funder (bank or factoring company) real-time data on pharmacy sales, stock rotation and payment history. Bridger earns a servicing or origination fee; the partner carries the credit.
2. **Early-payment discounts**: a funder pays the wholesaler at day 10; the pharmacy repays at day 60–90; the wholesaler gives part of its discount budget. This turns existing "remises conditionnées au respect des délais" (CC p. 77) into a product.
3. **AMO receivables pre-financing** for officines, explicitly recommended by the Conseil (p. 126). It is narrow today (tiers payant covers 86 medicines, CC p. 64) but grows if tiers payant widens after AMO generalisation and the CNSS centralisation under law 54.23 (CC p. 41).

Regulation: Bank Al-Maghrib published a "Guide sur le parcours Fintech" in December 2025, with a maximum of 4 months to process complete files for payment institutions and financing companies. Alya Pay received a BNPL approval in 2024, and the "Taqsit 2.0" programme aims to build a national BNPL framework (REPORTED, Le360, https://fr.le360.ma/economie/fintechs-la-regulation-clarifiee-et-lexecution-desormais-attendue_FJ4REYZ67VGKHKSMND6PPVZ63A/ and https://fr.le360.ma/economie/le-paiement-fractionne-sinstalle-au-maroc_WYP4CASLT5CQ3JB3CBSYDDRJDI/). OPINION: do not seek a licence. Partner with a bank or factoring company and be the data and servicing layer, Toast Capital style.

### 1.6 Three revenue models with rough unit economics (all ESTIMATE)

#### Option A: "Apotheka LGO SaaS" (the pharmacy pays)

Assumptions: price 400 MAD/month (between the 390 MAD Oasis cloud pack and Meditect's ~540 MAD/month); gross margin 75% (hosting, support, data updates) → **300 MAD/month gross profit**. Field rep fully loaded at 18,000 MAD/month (package 10–16k MAD per Jobsquare 2026 for medical reps, https://www.jobsquare.ma/blog/delegue-medical-maroc-2026/ (REPORTED), plus about 4k for car, fuel and phone; assumption). Data migration and training: 2,500 MAD per pharmacy.

| Case | Closes / rep / month | CAC | Monthly churn | Payback | Lifetime GP | LTV/CAC |
|---|---|---|---|---|---|---|
| Base | 3 (switching sale against Sobrus/Winpharm) | 18,000/3 + 2,500 = **8,500 MAD** | 1.5% | 8,500/300 = **28 months** | 300 / 0.015 = 20,000 MAD | **2.4** |
| Good | 5 | 18,000/5 + 2,500 = 6,100 MAD | 1.0% | 20 months | 30,000 MAD | 4.9 |
| Bad | 2 | 11,500 MAD | 2.0% (distressed officines) | 38 months | 15,000 MAD | 1.3 |

Ceiling: 14,134 × 4,800 MAD = **67.8M MAD/year (≈ $6.8M) at 100% share**. A realistic 15% share after 4 years ≈ 2,100 pharmacies ≈ **10M MAD ARR (≈ $1M)**.
OPINION: a decent small business, not a venture outcome alone. The base-case payback (28 months) is too slow to fund with equity.

#### Option B: "Wholesaler-paid network" (the pharmacy is free; wholesalers pay, labs later)

Assumptions: DawaERP plus pharmacy portal sold to wholesalers. Portal only: ~10,000 MAD/month per independent wholesaler (from §1.3: 80–140k MAD/year). Full DawaERP ERP plus portal: unknown, **the team must disclose what its current customer pays**; I assume 25,000 MAD/month as a placeholder. Founder-led sales; sales cycle 3–9 months; implementation 1–3 months.

- CAC: about 3 founder-months of selling plus 1–2 months of implementation per wholesaler. At a loaded 30,000 MAD/month for a senior founder or engineer (assumption) ≈ **120,000–150,000 MAD per wholesaler**.
- Payback (portal only, 10k MAD/month at 80% gross margin = 8k GP): **15–19 months**. With ERP (25k at 70% = 17.5k GP): **7–9 months**.
- Churn: low once the ERP is in (assume < 10%/year), but losing one customer is a big share of revenue.
- Ceiling: 24 independents + some group subsidiaries. Say 15 customers × 25k × 12 = **4.5M MAD/year**, plus labs (20 labs × 2 campaigns × 75,000 MAD = 3M MAD; assumption) ≈ **7.5M MAD (≈ $0.75M)**.
OPINION: lower revenue ceiling than A, but **far better capital efficiency and it compounds**: every wholesaler connected brings its pharmacies onto the network for free, which is what Option A's field force otherwise has to buy.

#### Option C: "Embedded finance rail" (wholesaler and AMO receivables; a partner funds)

Assumptions: wholesaler sales to officines ≈ 95% × 16.26 bn ≈ **15.4 bn MAD/year** (VERIFIED inputs, CC). Year 3: 5 independent wholesalers finance their pharmacy receivables through the rail: 5 × 27.6M MAD outstanding ≈ 138M MAD; turned over 365/97 ≈ 3.8×/year → **≈ 520M MAD financed per year**. Platform fee 0.5% of financed volume (assumption; the funder takes the interest spread) → **≈ 2.6M MAD/year**. Each 1% of national wholesaler→officine flow financed adds about 154M MAD volume ≈ 0.77M MAD fee.
- CAC is near zero on top of Option B (same wholesalers). The cost is risk models, partner integration and compliance.
- The risk is real: an 18% arrears rate means the funder will demand strong data, wholesaler recourse or a guarantee (the Conseil recommends a state-backed guarantee fund; CC p. 126).
OPINION: this is the layer that makes the business fundable (it scales with flow, not with seats) but it is **a year-2–3 product** and needs a funding partner and a regulatory opinion first.

**Recommended model (OPINION): B, then C, with A as an upsell.**
Wholesalers pay first (DawaERP + portal). Pharmacies get the multi-wholesaler portal free. Apotheka LGO is sold to pharmacies already on the portal, at lower CAC because they already trust the product and the switching sale runs through the wholesaler's rep (ESTIMATE: CAC falls to about 3,000–4,000 MAD, giving a payback of 10–13 months). Finance follows once 3+ wholesalers and several hundred pharmacies produce data. A mature Morocco mix of roughly 10M (A) + 7.5M (B) + 3–8M (C) ≈ **20–25M MAD ARR (≈ $2–2.5M)** in 4–5 years is the honest Moroccan ceiling with today's facts (ESTIMATE). Beyond that, growth needs other countries.

---

## 2. The wholesaler incentive problem

### 2.1 Would a wholesaler adopt an open channel that lets pharmacies compare and switch?

- Prices are regulated, so "comparison" is not about price. It is about **availability right now, delivery slot, remises, and credit terms**. Those are exactly what wholesalers compete on (CC pp. 69–71, 77).
- Pharmacies already multi-source. Blink connects pharmacies to 40+ wholesalers (VERIFIED, AfDB 2023). Wholesalers live with that, which suggests a multi-wholesaler pharmacy tool does not on its own trigger a boycott. (Not verified: how many wholesalers a typical officine uses. Ask in interviews.)
- What wholesalers will **refuse**: a third party that (a) ranks them side by side on remises, (b) sees their customer list and volumes, or (c) is owned by or tied to a competitor.

OPINION: a wholesaler adopts the channel if it **lowers its own costs (order intake, collections) and does not leak its data to competitors**. Each wholesaler controls what it shows (availability, its own offers, its own statement of account). The pharmacy's own software compares, not the platform. This is how PharmaML works: the LGO sends orders to several suppliers and no central party ranks them (`03-global-precedents.md`).

### 2.2 Does DawaERP's single customer make Apotheka look captive?

**Yes (OPINION, high confidence).** If DawaERP's customer is one of the 66 wholesalers, every other wholesaler will see "Apotheka" as that competitor's tool for capturing pharmacies, and it will refuse to plug in. If that customer is one of the top-3 groups (19.5–24.1% share each), the fear is stronger. If it is an independent, the fear is weaker but the reach is smaller. Pharmacists will also suspect that the "neutral" tool favours its sponsor's stock.

### 2.3 How to structure neutrality

1. **Two separate offers, possibly two entities:** "DawaERP" (wholesaler software, sold to any wholesaler) and the "pharmacy network" (protocol + portal). No exclusivity for the first wholesaler, ever. Give it a lower price and early influence on the roadmap instead.
2. **Multi-wholesaler from the first pharmacy launch:** do not put the portal in front of pharmacies until **at least 2, ideally 3, unrelated wholesalers** are connected, including one from a top-6 group if possible. Before that, run it as "your wholesaler's portal", openly branded as such.
3. **An open protocol with a conformance suite**, published under a permissive licence, so Sobrus, Winpharm, Blink and wholesalers' in-house tools can implement it. This is the PharmaML / MSV3 / FEDICOM lesson: the connector becomes a commodity and the vendor wins on product. Bridger's signed-manifest model can be the reference implementation, not a requirement.
4. **The architecture as the neutrality proof:** peer-to-peer between the pharmacy server and each wholesaler means **there is no hub that sees cross-wholesaler orders**. This is the one place where the "decentralized" thesis is a real commercial argument: "we cannot see your orders, even if we wanted to." Have it audited.
5. **Governance later, not first:** a steering group with the pharmacists' union(s) or the Ordre, 2+ wholesalers and 1+ LGO vendor once there is traction. A foundation is premature for a team this size. A published spec plus a neutral advisory board is enough for the first 18 months.
6. **Cap table:** no wholesaler holds a strategic stake or board seat in the network entity. That would end neutrality.

---

## 3. Chicken-and-egg: choosing the wedge

### 3.1 How others sequenced (all product-first)

| Company | Sequence | Label / source |
|---|---|---|
| Shopify | Its own snowboard shop (Snowdevil, 2004) → platform launched June 2006 → API + App Store 2009 → payments later | REPORTED, Shopify blog https://www.shopify.com/blog/earliest-businesses ; Wikipedia |
| Odoo | TinyERP (2005) → OpenERP (2008) → Odoo (2014); open-source modules plus a partner network (reportedly 11,000+ partners); revenue €282M in 2023 | REPORTED, Wikipedia https://en.wikipedia.org/wiki/Odoo |
| Toast | Consumer payments app → hit the limits of old POS systems → built its own POS (around 2013) → payments now 82% of revenue | VERIFIED 10-K FY2024; REPORTED MIT News 2019 https://news.mit.edu/2019/toast-restaurants-0310 |
| Sobrus | Pharmacy LGO (2012) → cloud/mobile → wholesaler and lab flows → France, medical practices (Sobrus Med 2020) | REPORTED, Médias24 2022, TelQuel 2023 |
| Blink Pharma | Free pharmacy ordering apps (2020) → 40+ wholesalers, ~20 labs → labs pay loyalty commissions → paid premium LGO → drug database | VERIFIED AfDB 2023; REPORTED FNH |
| Field Intelligence | Public-sector stock software → Shelf Life (inventory subscription + pay-as-you-sell financing) | REPORTED, TechCabal / TechCrunch |
| Meditect | Anti-counterfeit traceability → pharmacy SaaS (~€600/yr) → claims of credit scoring and data | REPORTED, Proparco, Disrupt Africa, LBO France |

OPINION: none of these started as a platform. Each started with **one product that one user needed alone** ("single-player mode"), then opened up. Shopify and Odoo became platforms only after thousands of merchants were on the product. The plugin ecosystem followed the user base; it did not create it.

### 3.2 Candidate wedges

| Wedge | Pain evidence | Competition | Network needed on day 1? | Verdict (OPINION) |
|---|---|---|---|---|
| Better LGO (Apotheka) | Moderate; officines are poor, switching is painful (data migration, staff retraining) | Sobrus (~50% claimed), Winpharm (3,500 claimed), Blink premium, Odoo packs | No | Slow, field-sales heavy, 20–38 month payback. Not first. |
| Free ordering/availability app | Wholesalers want online orders (Pharmanet: 8/10 orders online at its clients) | Blink (4,000–4,500 pharmacies, 40+ wholesalers), Pharmanet | Yes (several wholesalers) | Crowded; only wins if the data is deeper (real-time stock, credit, returns) than catalogue uploads. |
| Tiers payant / AMO claims | Real but narrow: CNSS tiers payant covers 86 medicines; CNSS pays conforming invoices within 30 days end of month (REPORTED via search of https://www.cnss.ma/fr/content/tiers-payant-en-medicament ; page refused fetch) | LGO vendors claim "native" support | No, but needs CNSS integration | Good feature, small wedge today; watch for tiers-payant expansion. |
| Compliance trigger (serialisation, e-prescription) | No binding serialisation mandate or date found in Morocco; AMMPS has a 2025–2028 digital roadmap; the Conseil only recommends serialisation | — | — | Cannot plan around a mandate that does not exist yet. Monitor. |
| **Wholesaler collections and order-intake (DawaERP + its pharmacies' portal)** | Strongest documented pain: 97-day DSO, 18% arrears, 40% of financial charges, 9.5× debt (CC A/6/25) | Pharmanet (ordering), wholesalers' in-house tools | **No**: useful with one wholesaler and its own clients | **Start here.** |

### 3.3 Product-first vs platform-first

- **Platform-first** (sell Bridger as a framework, invite third-party plugins): requires developers, who come only for users; no Moroccan buyer has asked for it; it pushes revenue 2–3 years out. OPINION: reject for now.
- **Product-first**: sell DawaERP + portal (single-player for the wholesaler). Grow to N wholesalers and the pharmacy portal becomes multi-player. Sell Apotheka to engaged pharmacies. Open the plugin system to partners (labs, insurers, SMS, card terminals) once 500+ pharmacies are active. Bridger stays the internal engineering advantage: swap modules fast, ship country packs, keep the "no hub" promise. OPINION: adopt.

---

## 4. Positioning and messaging (plain words, one measurable outcome each)

Never lead with "decentralized interoperability", "hot-swappable plugins" or "signed capabilities" outside the developer and investor audiences.

| Stakeholder | Value proposition | Measurable outcome to promise and track |
|---|---|---|
| Pharmacist owner | "See all your wholesalers in one place: what is in stock now, your orders, your invoices, what you owe and when. Stop losing money on expired stock and missed discounts." | Fewer expired lots (MAD/year written off); discounts captured; time spent on invoices and returns; days of stock held |
| Pharmacist assistant | "One screen to order, check availability and do returns. No more phone calls and WhatsApp to each wholesaler." | Minutes per order; phone calls per day; returns processed per week |
| Wholesaler (owner / finance director) | "Your pharmacies order online 24/7 and see their statement and due dates. You get paid faster and see credit risk earlier. We never see your competitors' data, and they never see yours." | DSO in days (baseline ~97); % of orders online; order-taker hours; overdue receivables |
| Wholesaler (sales) | "Your offers reach your pharmacies at the moment they order." | Uptake of promotions; order frequency per pharmacy |
| Lab / manufacturer | "Run loyalty and launch programmes with pharmacies, measured on real sell-out, without a separate app." | Pharmacies enrolled; sell-out lift during campaigns; cost per active pharmacy |
| Insurer / CNSS / AMO body | "Clean, structured tiers-payant claims from the pharmacy software, with fewer rejections." | Claim rejection rate; days from dispensing to payment |
| Regulator (AMMPS / Conseil) | "Real-time availability and stock-out signals from the chain, as the Conseil recommended." | Coverage of officines and wholesalers reporting; alert lead time |
| Developer / partner | "Build one module once and sell it to every pharmacy and wholesaler on the network. It is signed, sandboxed and paid through one marketplace." | Partner modules live; installs; partner revenue |
| Investor | "The operating system and payment rail for medicine distribution in Morocco, then North and West Africa: wholesalers pay for software, pharmacies come free, and revenue grows with the flow of medicines financed through it." | Wholesalers live; % of their orders through the network; pharmacies active weekly; GMV; financed volume; net revenue retention |

---

## 5. Funding and ecosystem in Morocco

### 5.1 Size of the market for capital

- 2025: **$108.44M across 48 disclosed rounds** (+14.2% y/y). Median pre-seed **$0.53M**, median seed **$1.10M**, pre-Series A $3.28M, Series A $7.5M (6 rounds, $51.41M in total). No Series B (REPORTED, UM6P report via MENA Startup Digest, updated 2026-08-08, https://menastartupdigest.com/um6p-report-morocco-startup-funding-reaches-108-44m-across-48-rounds-in-2025/). 67.92% of funding involved an international investor (REPORTED, StartupReport.ma, https://www.startupreport.ma/). LaunchBase Africa cites $128.4M for 2025 instead (REPORTED, 2026-01-08, https://launchbaseafrica.com/2026/01/08/moroccos-startup-funding-ceiling-is-structural-not-cyclical-egypt-proved-why/).
- ESTIMATE: excluding the 6 Series A rounds, the other 42 rounds averaged ($108.44M − $51.41M) / 42 ≈ **$1.36M**.

### 5.2 Realistic sources

| Source | What it offers | Label / source | Fit (OPINION) |
|---|---|---|---|
| Tamwilcom **Innov Invest Fund** | Grants and interest-free honour loans; >500 startups financed, >MAD 590M mobilised; rated "Highly Satisfactory" by the World Bank | REPORTED, Morocco World News 2026-09, https://www.moroccoworldnews.com/2026/09/338808/world-bank-grants-tamwilcoms-innov-invest-fund-top-highly-satisfactory-rating/ | First non-dilutive money; apply now through a labelled structure |
| **Startup Venture Building** (Digital Morocco 2030) | Reported $75M envelope, 800+ startups over 3 years, seed loans up to $200k; launched Dec 2025 | REPORTED (search summary of several outlets; not read in a primary source) | Good fit for a pre-seed loan |
| **Startup Catalytic Fund** | MAD 347M (~$37M) over 3 years into VC managers (not direct); aims to mobilise ~MAD 2.5bn; 9 managers shortlisted | REPORTED, Tech In Africa 2026-10-01, https://www.techinafrica.com/morocco-launches-startup-fund-to-expand-digital-investment/ | More local seed funds in 2027; track which 9 managers |
| **Azur Innovation Fund** (AfDB-backed) | Invested in Blink Pharma (May 2022) | VERIFIED, AfDB 2023 | **Conflict: backs a direct competitor.** Approach only with a clearly different thesis (wholesaler software and finance) |
| **CDG Invest / 212 Founders** | Incubated Distripha (pharmacy stock SaaS, 2022) | REPORTED, start-up.ma | Possible; check for overlap |
| **UM6P Ventures** | Pre-seed and seed funds; reportedly ~$7M invested since 2021 | REPORTED, NextStars 2025-10-27 | Possible; health and AI interest |
| Maroc Numeric Fund, Outlierz Ventures | Local seed VCs | Not verified this session | Check current fund status before pitching |
| Health non-dilutive: **i3 (Gates Foundation, MSD and others)** | Up to $225K for pharmacy-supply startups; Sobrus got $50K (2022) | REPORTED, Techpoint, Le Desk | Strong fit: apply |
| Digital Africa / Proparco Bridge Fund | Example: €350K loan to Meditect (2023) | REPORTED, Proparco | Fit for Francophone expansion |
| International seed funds active in North/West Africa | e.g. P1 Ventures, Global Founders Capital, Khwarizmi (all in Chari) | REPORTED, TechCrunch 2022 | Need traction first |

ESTIMATE of a realistic first raise: **pre-seed $300–600k** (grant + honour loan + a small angel/VC round), sized to reach the month-12 gates below. Seed **$1–1.5M** only after 3+ paying wholesalers and visible pharmacy usage.

### 5.3 What an investor needs to see

1. **A second and third wholesaler, signed and paying** (or LOIs with price and start date). This proves it is not a one-customer services shop and answers the captivity question.
2. **Usage by pharmacies, not sign-ups**: weekly active officines; % of a connected wholesaler's orders through the portal.
3. **One measured economic outcome**: e.g. DSO down X days, or order-intake headcount reassigned, at the first wholesaler.
4. **The DawaERP contract**: price, term, renewal, and whether the team owns the IP.
5. **A clear answer to "why not Blink/Sobrus?"** backed by interview data.
6. **Focus**: one product being sold, not a framework plus three products.
7. **Team**: a commercial co-founder with pharma distribution relationships. With only engineers, a Moroccan investor will read this as a services company.

---

## 6. International path after Morocco

| Market | Structure | Facts (label) | Fit (OPINION) |
|---|---|---|---|
| Côte d'Ivoire | Same French-inherited model: officines + a few wholesalers; regulated | ~1,250 private officines (end 2023); 4 wholesalers (Ubipharm, Copharmed, DPCI, Tedis) import >90% (REPORTED, economie-ivoirienne.ci, https://www.economie-ivoirienne.ci/en/activites-sectorielles/private-health.html) | Good structure; small (≈ 9% of Morocco's pharmacy count); Meditect claims 30% share (REPORTED, LBO France) |
| Senegal | Same | ~1,500–1,688 officines; 4 private wholesalers (Laborex, Ubipharm, Duopharm, Sodipharm) at 20–30% each (REPORTED, SenePlus and others, undated) | Same: small, concentrated, Meditect present |
| Wider Francophone West/Central Africa | Pan-African wholesaler groups (Eurapharma/Laborex-Copharmed, Ubipharm), often run from France | REPORTED (GTAI; Ubipharm site) | **Sell to the group HQ once, deploy in many countries.** DawaERP for wholesalers fits better than the LGO here |
| Tunisia | Pharmacie Centrale holds the import monopoly; ~50 wholesalers supply ~90% of officines; CNAM tiers-payant crisis (private pharmacies suspended tiers payant from 2026-11-01; real payment delays up to 180 days in Oct 2025) | REPORTED, Wikipedia / PCT; BusinessNews.com.tn 2026-07-31 and 2026-10-29 | Pain for claims and finance is acute, but payer risk is high |
| Algeria | ~12,938 private officines (REPORTED, Radio Algérie / Algerie360); state announced a digital platform for officine management (REPORTED, WeAreTech) | Large but hard: FX controls, data localisation, state platform competition | Later, with a local partner |
| Mauritania | Small | — | Opportunistic only |
| Gulf / Saudi | Chains dominate (Nahdi: 1,000+ pharmacies, vertically integrated, cited in CC A/6/25 p. 95) | VERIFIED as cited by CC | Different model; chains build in-house |
| France / EU | Ordering standards exist (PharmaML, MSV3); mature LGO vendors; certification regimes | See `03-global-precedents.md` | The protocol niche is filled; Sobrus is trying France already |

Why "the world" is far (OPINION):
- Each country has its own drug database, price list, insurers and claim formats, controlled-drug registers, tax and e-invoicing rules, and language. A "Morocco pack" does not port; each pack is months of domain work plus a local partner.
- The pharmacy count outside Morocco in the Francophone sweet spot is small per country (1,200–1,700). Reaching the 14,000 of Morocco takes 8–10 such markets.
- Europe and the US have standards and entrenched vendors. The interoperability gap that justifies Bridger is mostly a **developing-market** problem.
- If "the world" means licensing the Bridger framework to other vertical ERP builders, that is a **developer-tools business** with a different buyer, sales motion and investor. Do not pitch both at seed.

Suggested order: Morocco → one Francophone West African market via a pan-African wholesaler group already using DawaERP (Côte d'Ivoire or Senegal) → Tunisia if the CNAM situation stabilises → the rest.

---

## 7. Top 10 risks (likelihood × impact, 1–5 each)

| # | Risk | L | I | Score | Mitigation | Kill criterion |
|---|---|---|---|---|---|---|
| 1 | **Building the framework instead of the product.** A very small team, ~2 months of spec, long build order before Apotheka (repo D1) | 5 | 5 | 25 | Freeze framework scope to what DawaERP + portal needs; framework work ≤ 20% of engineering time until 3 paying wholesalers | No pharmacy using a portal in production by **month 4** → stop framework work entirely |
| 2 | **Captivity: no second wholesaler signs** because Apotheka is seen as the first customer's tool | 4 | 5 | 20 | Separate DawaERP and network brands; no exclusivity; open spec; "no hub" design; approach independents first | No second wholesaler LOI by **month 6** → become a pure wholesaler-ERP company and drop the network pitch |
| 3 | **Incumbents already cover the need** (Sobrus ~50%, Blink 4,000+ pharmacies / 40+ wholesalers, Pharmanet) or copy quickly | 4 | 4 | 16 | Differentiate on deep ERP integration (real-time stock, credit, returns, statements) that catalogue-upload tools lack; interoperate with them via the open spec rather than replace them | Fewer than 50% of 40 interviewed pharmacists name an unmet need the portal solves vs. Blink/Sobrus |
| 4 | **Low pharmacist willingness to pay**; ~4,000 officines in distress | 4 | 4 | 16 | Keep the pharmacy side free; charge wholesalers; sell the LGO only to engaged, healthier pharmacies | Fewer than 7 of 10 LGO design partners pay ≥ 250 MAD/month after the free period |
| 5 | **Customer concentration**: DawaERP depends on one wholesaler | 3 | 5 | 15 | Multi-year contract; clarify IP ownership; sign customers 2–3 | The current customer does not renew, or claims IP ownership |
| 6 | **Security or health-data incident** (plugins, connectors, personal data under CNDP law 09-08) | 2 | 5 | 10 | Follow repo decisions D2 and D12 (separate process for money/health connectors; keys stay on site); external pentest before 100 pharmacies; minimise the patient data held | Any breach of patient or wholesaler data before a security review is in place → stop rollout |
| 7 | **CAC too high** (field sales, data migration, onboarding) | 3 | 4 | 12 | Sell through the wholesaler's own sales reps and delivery drivers; self-serve portal onboarding | LGO payback > 30 months after 50 customers |
| 8 | **Fintech layer fails**: no funding partner, credit losses (18% arrears), regulatory issue | 3 | 4 | 12 | Partner model only (bank or factoring company carries risk); pilot with one wholesaler and recourse | No funding partner term sheet by **month 18**; losses above partner tolerance in the pilot |
| 9 | **Regulatory change**: Conseil proposes hybrid margin plus fixed fee per unit; capital opening for officines (chains); AMO centralisation | 3 | 3 | 9 | Model scenarios; chains could be good customers (multi-site); stay close to the unions | — (monitor; it is a scenario driver, not a kill) |
| 10 | **Small capital market and investor conflicts** ($108M total in 2025; Azur backs Blink) | 3 | 3 | 9 | Raise non-dilutive first; size the round to the gates; target international health funds and i3 | Pre-seed not closed by **month 9** → slow down to the cash flow from wholesalers |

Other risks noted (OPINION): offline and low-IT environments in pharmacies make P2P/local-first harder to operate than a cloud SaaS; founder burnout; key-person risk on the only engineers who know the stack.

---

## 8. 12-month milestone plan with gates

Starting point: DawaERP live at one wholesaler; framework prototype; no pharmacy product live.

| Month | Work | Gate (measurable; if missed, act on the kill criteria in §7) |
|---|---|---|
| 0–2 | **Discovery**: 40 pharmacist interviews (≥ 25 owners, ≥ 10 assistants; Casablanca-Settat and Rabat-Salé-Kénitra hold ~45% of officines, CC A/6/25 p. 80) and 12 wholesaler interviews (≥ 8 independents, ≥ 2 group subsidiaries). Measure: wholesalers per pharmacy, ordering channels, time on returns and invoices, credit terms, use of Blink/Sobrus/Pharmanet. Baseline DSO, % online orders and order-taker headcount at the DawaERP customer. Apply to Innov Invest and i3. | ≥ 25/40 pharmacists rank a portal pain (availability, statements, returns) in their top 3; ≥ 2 wholesalers besides the current one agree to a pilot in writing |
| 2–4 | **Single-player portal** on top of DawaERP for the current wholesaler's pharmacies: real-time availability, ordering, invoices, statement and due dates, returns. Launch with 20 pharmacies. Framework work capped. | ≥ 60% of the 20 pharmacies active weekly; ≥ 30% of their orders to that wholesaler go through the portal |
| 4–6 | **Second wholesaler** connected (DawaERP or a connector to its system). Publish open protocol spec v0.1 with a conformance test. Scale to 100 pharmacies. | 2 unrelated wholesalers live; 100 weekly active pharmacies; first measured outcome at wholesaler 1 (e.g. DSO −5 days or 1 order-taker reassigned); second wholesaler paying or with a signed price |
| 6–9 | **Apotheka LGO pilot** with 10 design-partner pharmacies chosen among the most active portal users (free 60 days, then paid). Third wholesaler signed. Raise pre-seed on these numbers. Talk to 2 banks/factoring companies about receivables financing. | 7/10 design partners pay ≥ 250 MAD/month; 3 wholesalers signed; 300 pharmacies on the portal; pre-seed closed or committed |
| 9–12 | Scale: 50 paying LGO pharmacies, 500 portal pharmacies, 3–5 wholesalers. First lab campaign through the portal or a financing-partner LOI. Decide: seed raise vs. grow on cash flow. Choose the first international target through a wholesaler group conversation. | **MRR ≥ 60,000 MAD** (ESTIMATE: 50 × 400 = 20k from pharmacies + 4 wholesalers × 10k = 40k); pharmacy logo churn < 2%/month; ≥ 1 lab or finance LOI |

What success at month 12 looks like (ESTIMATE): about $6k MRR, 3–5 wholesalers, 500 pharmacies weekly active, one measured economic outcome. That is enough for a Moroccan seed round of about $1M. It is not enough for a "global platform" pitch, and the deck should not claim one.

---

## 9. Open questions the team must answer (they change the model)

1. Which wholesaler runs DawaERP (group or independent; market share)? What does it pay? Who owns the IP?
2. How many wholesalers does a typical officine use, and through which channels (phone, WhatsApp, Blink, wholesaler app)? Not found in public sources.
3. Is Sobrus's core LGO really free (with paid add-ons) or paid? Get a real quote. Pricing is not published.
4. What share of Blink's 4,000+ pharmacies order through it every week? Its traction figures are from 2023.
5. Will CNSS widen pharmacy tiers payant beyond 86 medicines, and on what timeline?
6. Does the first wholesaler's contract allow DawaERP to be sold to its competitors?

## Sources not reachable this session

Médias24 (2022-07-06) and TelQuel (2023-08-28) on Sobrus returned HTTP 403; the CNSS tiers-payant page failed TLS verification. Their figures above come from search-engine summaries and are marked REPORTED.
