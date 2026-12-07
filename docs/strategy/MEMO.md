# Bridger · Apotheka · DawaERP — Value proposition and strategy memo

Date: 2026-12-05. Status: internal study, not a pitch. Scope: Morocco first.

Method: six independent research passes (Moroccan market and regulation; Moroccan competition; global precedents for interoperability; the AI-era thesis; a technical audit of this repository; a red team on business model and go-to-market). Their full reports, with every source, are in [research/](research/). Each fact below carries a label:

- **VERIFIED**: read in a primary or credible source.
- **REPORTED**: press or search summary only.
- **CLAIM**: a company talking about itself.
- **ESTIMATE**: our arithmetic, assumptions shown.
- **OPINION**: judgement.

The main primary source on the Moroccan market is the Conseil de la concurrence's opinion **A/6/25** (March 2026, 146 pages), read in full.

---

## 1. Bottom line

1. **Half of the thesis is right; half is wrong.**
   - *Right*: AI makes code cheap and verification scarce. Extensions that break on upgrade are a real pain.
   - *Right, for the design*: compared point by point, Bridger's design is more dynamic and safer than how Odoo, ERPNext, SAP, Business Central and Salesforce handle extensions. But it is a prototype competing with shipped products (§2b).
   - *Right, with one condition*: interoperability through installable capabilities. The contract is the standard, agents build the adapters from it, and each pharmacy installs the adapter for its counterparty and talks to it directly. The condition is that counterparties *serve* the contract, with agent-built adapters bridging those that don't yet. It fails if it waits for wholesalers to ship their own code into pharmacies; Spain abandoned that in 2001 (§2d).
   - *Wrong as stated*: "swappability is the scarce thing" (buyers don't pay for it, AI makes it cheaper; the contract and the right to connect are scarce, §2c), "buyers want flexibility", and "no middleman" (true only for the data path; trust still needs a steward, §2d).
   - Buyers, and Moroccan pharmacists most of all, buy a smooth rollout, price, compliance and support.
   - The decentralized architecture matters commercially in exactly one place: **"no hub sees your orders or your data."** Moroccan pharmacists have just been given a concrete reason to want that (§4.3).
2. **"Connect pharmacies and wholesalers" is not empty ground.** Three networks already claim to do it, and each one is a middleman:
   - Sophatel PharmaLien;
   - Blink Pharma;
   - Sobrus Supply.

   Sobrus Supply is a wholesaler product connected to Sobrus's pharmacy base: **it is the DawaERP idea, already on sale**. Bridger's angle is "the open, neutral way", not "the first way".
3. **The documented pain is cash, not software.** Wholesalers live on regulated margins with about 0.9% net profit. Pharmacies pay them in about **97 days**, and about 18% of pharmacy clients are in arrears. Whoever shortens that cycle is paid by the wholesaler.
4. **The project today is ~98% platform and ~2% product, with zero customer validation recorded.** The engineering is honest and rigorous. But the main risk is not technical: it is building a framework nobody has asked for while incumbents hold the market.
5. **Recommended sequence:**
   1. DawaERP plus a portal for its own wholesaler's pharmacies (useful with one wholesaler);
   2. a second and third unrelated wholesaler on an **open, published protocol**;
   3. Apotheka sold to the most engaged pharmacies;
   4. partner extensions and receivables financing.

   Bridger's contracts are the network's asset: open to every pharmacy software vendor, served by wholesalers, with agent-built adapters for the rest. Bridger's runtime is the internal engineering advantage and the neutrality proof. What you sell is the pharmacy software and the wholesaler's reach.

---

## 2. The thesis, claim by claim

| Claim (as stated by the founders) | Verdict | Evidence (details in research/) |
|---|---|---|
| With AI, development becomes very fast | **Partly true.** Code output rises a lot; delivered software much less | MIT/Wharton, 100k+ developers: coding activity +40–180%, releases +30% (VERIFIED). METR controlled trial: experienced developers 19% slower (VERIFIED, 2025). DORA 2025: more throughput, less stability (VERIFIED, correlational). [04](research/04-ai-thesis.md) |
| Verification and correctness of modules become what matters | **Well supported** | Review time up, AI-code security flaws in ~45% of samples (Veracode, VERIFIED benchmark). Agents game tests they can see (ImpossibleBench). Supply-chain attacks 2024–26 came through *signed, legitimate* publishing, including malware with valid SLSA L3 provenance (REPORTED). Only enforced sandboxing and a test suite owned by the platform (hidden from authors) actually limit damage. [03](research/03-global-precedents.md), [04](research/04-ai-thesis.md) |
| Swappability of modules is the scarce thing | **Wrong as stated; right about contracts** | Buyers pay for suites, not swappability (BCG 2025: 63% of large firms want fewer vendors). AI makes switching code cheaper, and extensions are now a commodity. What stays scarce is the **contract plus the tests that cheap code must pass**, and the right to connect: certification, authorised data access, distribution, trust. Agents are most reliable building against exactly such contracts, so Bridger's structure is an engineering edge, not the product. Full review in §2c. [10](research/10-agent-productivity.md), [11](research/11-swappability-market.md) |
| Traditional ERPs are rigid **compared with Bridger** | **True for the design, on runtime and safety; not yet true in practice** | No incumbent declares versioned provides/requires, gives extension code a capability limit, or defines what happens to in-flight work on removal. Bridger's design does all three. Incumbents trade freedom for safety: Odoo lets you change anything, but you port custom modules every year; SAP and Business Central are upgrade-stable because they restrict what you may touch. Bridger aims for both. Everything on Bridger's side is a prototype or specification, while the incumbents ship to millions. Full matrix in §2b. [07](research/07-erp-extensibility.md), [08](research/08-bridger-extensibility.md) |
| Decentralized interoperability without a middleman | **True for the data path; a trust steward is still needed** | In Bridger the pharmacy talks directly to its wholesaler or insurer through an installed capability; no hub sits in the data path. That is how X-Road (Estonia, ~21m requests/day, central trust services only) and Peppol (central address book, direct exchange) work. What no working network avoids is a **steward for trust**: who publishes the contract, certifies implementations and revokes keys. The repo's federation ADR-FD-002 ("the authority is the only source of desired state") is that steward. Say "no middleman in your data", not "no middleman". [03](research/03-global-precedents.md), [12](research/12-capability-model-precedents.md) |
| Interoperability through installable capabilities (contract + implementation, installed by the pharmacy); agents build the implementations from the contract | **Holds for the contract and the agent-built adapters; fails if it relies on counterparties shipping their own code** | Third parties implementing a host's contract is a proven pattern: 7,489 of Terraform's 7,936 providers are community-written (VERIFIED). Agents build working connectors from a clear spec 76% of the time, 94% after spec repair (VERIFIED). But counterparties serve contracts rather than ship code: 90.8% of verified companies in the MCP registry are remote-only (REPORTED, full registry pull). Spain ran per-wholesaler code in pharmacies until 2001 and replaced it with one protocol, FEDICOM (VERIFIED). Full review in §2d. [12](research/12-capability-model-precedents.md), [13](research/13-agent-adapters-morocco.md) |

---

## 2b. Bridger vs incumbent ERPs, point by point

The founders' claim is comparative: "traditional ERPs are rigid *compared with Bridger*". Two independent passes answered the same 13 questions:

- one on the official documentation of Odoo 19, ERPNext/Frappe v16, SAP S/4HANA Cloud with its clean-core model, Business Central and Salesforce ([07](research/07-erp-extensibility.md));
- one on Sage X3 and Sage 100, the editions common in Morocco ([09](research/09-sage-extensibility.md)). Many Sage cells are REPORTED, because Sage's developer site refused automated reading. Sage Intacct is US/UK cloud only and is left out;
- one on Bridger's own specification and prototype, with a status for each answer ([08](research/08-bridger-extensibility.md)).

**Scores:** strong 2, partial 1, weak 0, ? unknown. The scoring is OPINION derived from the sourced cells.

**Bridger columns:**
- *Design* is what the specification promises.
- *Status* is how much exists:
  - P: prototyped in `prototypes/host-core` (996 tests passing on 2026-12-06);
  - S: specified only;
  - —: not specified.
  - Nothing is shipped.

| # | Question | Odoo | ERPNext | Sage X3 | Sage 100 | SAP | BC | Salesforce | **Bridger design** | Status |
|---|---|---|---|---|---|---|---|---|---|---|
| D1 | Extensions declare versioned services they provide and require | 0 · name-only `depends` | 0 · name-only | 0 · activity codes, name-only | 0 · external program, no manifest | 1 · MTA provides/requires by name | 1 · app-level min versions | 1 · package versions | **2** · typed, versioned contracts | P |
| D2 | Install / replace without restart | 0 · restart for new Python; Online runs no custom code | 0 · restart / new image | 0 · folder revalidation, users logged out | 1 · separate program, no lifecycle | 1 · transports, no restart described; upgrade windows | 2 · per tenant, live | 2 · live | **2** · install/remove live; replace is stop-then-start; loader not built | P |
| D3 | Removal safety: dependents, in-flight work, data | 0 · cascades **and deletes data** | 1 · refuses while depended on, then drops tables | 0 · data fate undocumented | ? · undocumented | 1 · blocked while used | 1 · cascades, keeps data | 1 · blocked while referenced | **2** · dependents stop first, in-flight calls drain, data kept | P (core) / S (ERP data) |
| D4 | Extension code limited to what it declares | 0 · `sudo()` bypasses all rights | 0 · full DB access | 0 · same runtime, any SQL | 0 · full SQL reach | 1 · released-API allow-list | 0 · only an HTTP flag | 1 · governor limits, namespaces | **1** · capability grants among trusted code; real isolation needs out-of-process guests | S (isolation not built) |
| D5 | Freedom to change behaviour | 2 · inherit/override anything | 2 · hooks, overrides | 2 · entry points can replace standard code | 0 · no in-app hooks | 1 · restricted by design | 2 · events, no base edits | 2 · triggers, flows, Apex | **2** · registries, hooks with veto, events, UI slots | P (model extension S) |
| D6 | Survives base-version upgrades | 0 · port every yearly major | 0 · v16 guide: 32 breaking areas | 1 · tagged code kept; upgrades often need rework | 1 · Objets Métiers v12 stable; lag incidents | 2 · stability contracts | 2 · one-year notice | 2 · API pinning (reported) | **1** · contract versioning, N/N−1 skew; **no data migrations** | P / S |
| D7 | Verified before reaching customers | 0 · "we do not review every module" | 1 · Cloud review + CI | 1 · Marketplace security checks only | 0 · no certification found | 1 · certification optional | 2 · signing, AppSourceCop | 2 · 75% coverage + security review | **2** · digest, N-of-M signatures, revocation, conformance suites | P (slices) |
| D8 | One bad extension can't take others down | 0 | 0 | ? · undocumented | ? · undocumented | ? | 0 · shared transaction | 0 | **1** · sticky failure, partition withdrawal; in-process crash still fatal | P |
| D9 | Every install/remove recorded with actor and time | 0 · server log only | 1 · Cloud only | 1 · patch number, user, date | ? · none found | ? | 1 · 180 days, actor unconfirmed | 1 · Setup Audit Trail (reported) | **2** · audit record per mutation, hash chain | P |
| D10 | Two different companies exchange data peer to peer | 0 · one database only | 0 · event streaming archived | 0 · via Sage Network hub | 0 · via Sage Network hub | 0 · via Business Network hub | 1 · related entities only | 0 · S2S retired Spring '27 | **0** · not specified; design is hub-and-spoke | — |
| D11 | On-premise / offline | 1 · Enterprise phones home weekly | 2 · self-host | 2 · on-prem perpetual licence | 1 · on-prem, subscription licence check | 1 · on-prem to 2040 | 1 · on-prem to 2028 | 0 | **1** · offline boot; ERP layer server-side | P / S |
| D12 | Ecosystem | 2 · 28M users, 21k partners | 1 · 408 apps | 1 · Moroccan integrators, counts unknown | 1 · large Moroccan base (43k+ claimed) | 2 · 3,000+ solutions | 2 · ~4–6.5k apps | 2 · 9,000+ apps | **0** · zero plugins | — |
| D13 | Cost to build; AI tooling | 1 · Python, no AI generation | 1 · Python | 1 · niche 4GL, ~€600–750/day (FR) | 1 · C#/VB via COM, sparse docs | 1 · ABAP, LLM-ready API list | 2 · AL MCP server | 2 · Agentforce Vibes, DX MCP | **1** · typed contracts suit AI; Effect v4 is niche | S |

### What the matrix says

| Group of questions | Odoo | ERPNext | Sage X3 | Sage 100 | SAP | BC | Salesforce | Bridger design |
|---|---|---|---|---|---|---|---|---|
| **Dynamic** (D1, D2, D5) | 0.7 | 0.7 | 0.7 | 0.3 | 1.0 | 1.7 | 1.7 | **2.0** |
| **Safe** (D3, D6, D7, D8, D9; unknowns excluded) | 0.0 | 0.6 | 0.8 | 0.5 (2 of 5 known) | 1.3 | 1.2 | 1.2 | **1.6** |
| **Ready** (D11, D12, D13) | 1.3 | 1.3 | 1.3 | 1.0 | 1.3 | 1.7 | 1.3 | **0.7**, and 0 in production |

1. **The claim holds for the design.**
   - Every incumbent trades freedom for safety. Odoo and ERPNext let you change anything but break on every upgrade and delete data on uninstall. SAP is safe because it restricts what you touch.
   - Sage X3 sits with Odoo: entry points let you replace standard code. But installing a change means revalidating the folder with every user logged out, custom code runs with full database access, and upgrades often need rework.
   - Sage 100 has no extension model inside the application: an extension is a separate Windows program driving its Objets Métiers library.
   - Bridger's design is the only one aiming at both.
   - Three mechanisms are genuinely rare: versioned provides/requires, draining in-flight calls before removal, and an audit record of every change to the installed plugins.
2. **It does not hold in practice yet.** Bridger has no isolation built, no data migrations, no loader, no plugins and no product. Business Central and Salesforce already install and upgrade per tenant without restarts, with signing and review, for thousands of apps.
3. **Nobody, Bridger included, has company-to-company peer-to-peer exchange.**
   - Salesforce is retiring its last native link in Spring '27.
   - Odoo, SAP and the others route through hubs (Peppol, Business Network).
   - That gap is the "no middleman" opportunity, and the Bridger spec has not designed it yet (D10). It is the one design task that matters commercially (§7.1, step 2).
4. **How to say it (OPINION):** "Other ERPs make you choose. Odoo and Sage X3 let you change anything, and you redo it at every upgrade. SAP keeps you safe by limiting what you can touch. Bridger is designed so extensions declare exactly what they need, install and remove while the pharmacy keeps working, and are checked before they run." Say "designed"; never claim it as shipped.
5. **What closes the gap first:** out-of-process isolation for connectors (already decision D2), data migrations, and the cross-company protocol (D10). Live replace without downtime can wait.

---

## 2c. "Swappability is the scarce thing", reviewed

Two research passes asked two questions:

1. Do AI agents work better building a product from scratch, changing an existing one, or building extensions against a contract ([10](research/10-agent-productivity.md))?
2. Who actually pays for swappability ([11](research/11-swappability-market.md))?

Key preprints were re-read at the source. One figure was corrected, and one could not be confirmed and is left out.

### What makes an agent productive: the contract, not the extension

Whether you build from scratch or extend matters less than three conditions. Agents are reliable when the task has **a small context, a fixed interface, and an executable check the agent cannot edit**.

| Kind of work | Speed | Reliability | Evidence |
|---|---|---|---|
| Bounded piece against a contract with hidden tests | High | **Highest** | Zero2Repo: with a requirements document, an interface contract and hidden tests, the strongest agent fully solves 10 of 11 tasks, and every failing run still passes 90–99% of tests (VERIFIED, arXiv 2609.38269). A parser port passed all 9,200 tests of a shared conformance suite (VERIFIED). Generating MCP tools from OpenAPI specs: 76%, 94% after spec repair (VERIFIED per report 10) |
| New product from scratch | **Highest** on simple work | Low | Stanford, 136 teams: +30–40% on simple greenfield, +10–15% on complex (VERIFIED from talk; not peer-reviewed). Whole library from one spec: at most 5 of 104 fully pass (NL2Repo). One agent fell from 71% when completing a partial codebase to 37% from scratch (ProjDevBench). 91% of 200 deployed vibe-coded apps had at least one vulnerability (VERIFIED, arXiv 2606.23130) |
| Changing a large existing product | Low | **Lowest** | 74.4% on SWE-bench but 11% on multi-commit feature tasks (FeatureBench). Private codebases score far below public ones (SWE-bench Pro). Maintainers would not merge about half of agent PRs that passed the tests (METR, Mar 2026) |

**Answer to "what makes the agent more productive":**

- Building **extensions or protocol implementations against a stable, typed contract, with a test suite the host owns**, is the most reliable mode.
- Building from scratch is the fastest way to a demo and the least reliable way to a product.
- Editing a large product is the hardest.

As a product grows, Bridger's structure turns "change a big product" into "implement this interface and pass these tests". That keeps agents in the regime where they are reliable.

**Honest caveats:**

- The benefit comes from **contracts and tests**, not from hot-swapping at runtime. A well-layered modular monolith with enforced boundaries gets most of it: OpenAI's ~1M-line agent-written product did it with layers and lint rules.
- Writing the spec becomes the hard part.
- Every change to the host interface turns existing extensions back into migrations.
- Passing tests is not correctness.
- No benchmark yet compares the same features built as plugins against a host and as edits to a monolith. **Run that experiment internally:** build the same features both ways and measure first-pass acceptance and review time.

### What the market says: nobody buys swappability

| Question | Finding | Label |
|---|---|---|
| Do buyers pay for it? | Large firms want fewer vendors (BCG 2025: 63%; 39% of best-of-breed users spend >20% of IT budget on integration). Suite share of buying intent is flat at ~48–49% (Futurum 2026). SMEs buy suites: Odoo at a €10B valuation and +48% turnover; Toast at 189k locations. Composable commerce retreated (VTEX left MACH, commercetools layoffs) | REPORTED / VERIFIED (Odoo) |
| Does AI make it scarcer? | **No, cheaper.** AI-assisted migrations at Google, Airbnb and Amazon cut switching work sharply. a16z: switching costs are "the one moat that really is going to change". Lock-in is moving from code to **data access**: Slack's API terms, SAP's AI-agent gateway ("increases lock-in", Gartner) | REPORTED |
| Are extensions scarce? | **No, a flood.** MCP registry 15.5k → 83.3k servers in five months, a third of one window from a single templating account. Half of Shopify's 29k apps launched in 2026, and 80% of those have no reviews | REPORTED |
| Where is it demanded? | Where a regulator mandates it: EU Data Act switching rights (Sep 2025); France's Ségur programme pays software vendors €765–1,071 per pharmacy for conformant versions (VERIFIED). Morocco: law 09-08 has no portability right; CNSS homologation for electronic care sheets is the nearest choke point | VERIFIED / REPORTED |
| Where does integration money go? | To operating, certifying and taking liability for connections, not to connector code (iPaaS >$9B; Workato ARR +35%) | REPORTED |

**What is scarce when anybody can build anything** (OPINION, ranked from the evidence):

1. distribution and trust;
2. regulated access and certification, the **licence to connect**;
3. proprietary data, being the system of record;
4. workflow embedding;
5. network effects;
6. counter-positioning;
7. switching costs, which a study of 576 AI companies calls the most crowded moat.

"Anybody can build anything" applies to competitors too. Sobrus or Sophatel can generate the same features. Code is not the moat.

### Verdict

- **As stated, the claim is wrong.** Swappability is not scarce, buyers don't pay for it, and AI is making it cheaper.
- **What is true:**
  1. When code is cheap, value moves to the **contract plus the conformance suite** that the code must pass, and to the right to connect (certification, authorised data access).
  2. Agents are most productive and reliable building against exactly such contracts.
- **Say it this way:**
  > "Anyone can generate pharmacy software now. What nobody can generate is trust: a verified contract every module must pass before it touches your counter, accepted by CNSS and your wholesalers, with your data staying yours."
- **For the customer,** swappability is a *benefit* ("leave with your data", "change wholesaler connector without changing software"). It counters incumbents accused of reselling data. It is not the product.
- **For the team,** Bridger's contract-first structure is an internal speed and quality edge with agents. Measure it, but don't sell it.
- **How to monetise, ranked:**
  1. pharmacy software, with conformance as its trust edge;
  2. accreditation at the state's choke points (CNSS care-sheet homologation; a DGI platform role if one is created);
  3. wholesalers paying for reach;
  4. developer certification fees, small and late.
- **Never monetise a standard you also compete under.** Give it to a neutral body and win as its best implementer.

---

## 2d. Installable capabilities: what Bridger means, and whether it holds

An earlier version of this memo read "extensions" as ERP customisation plugins, the way Odoo or SAP use the word. That was wrong. In Bridger's own spec (`references/remote`, kit ADR-KT-004, `references/loader`, the `ma.cnss-fse` use case), an extension is **the unit of interoperability between independent organisations**.

### What an extension is in Bridger

| Part | What it is | Example |
|---|---|---|
| **Contract** | A versioned, typed spec of an exchange. It is precise enough that anyone can implement it, and it comes with a conformance suite the platform owns | `ma.wholesaler.ordering@1`: catalogue, availability, order, delivery note, invoice, statement, returns. `ma.cnss.fse@1`: the electronic care sheet |
| **Implementation (capability)** | Code that fulfils the contract for one counterparty. A partner writes it against the generated Promise SDK, or an agent writes it from the contract. It passes the conformance suite, is signed, and is published to the catalog | "Soremed ordering", "Sophadim delivery-note import" |
| **Installation** | The pharmacy installs the capability into its own host. It runs out of process, may only reach its counterparty, and sees only what the contract grants | Apotheka installs "Soremed ordering" |
| **Direct exchange** | The pharmacy then talks directly to the counterparty. No hub sits in the data path, and the data stays with the pharmacy | Order goes pharmacy → Soremed |
| **Native serving** | A counterparty with modern software serves the contract itself (`Remote.serve`) and needs no adapter | DawaERP serves `ma.wholesaler.ordering@1` |
| **Swap** | Changing counterparty means installing another implementation of the same contract. Changing software means another host that speaks the same contracts | Change wholesaler without changing software, or the reverse |

Three claims follow from this. Each was tested separately ([12](research/12-capability-model-precedents.md), [13](research/13-agent-adapters-morocco.md)). The decisive sources were re-read: the Spanish FEDICOM article and the Terraform registry count.

### Claim 1: agents can build the implementation when the contract is clear. **True for the code.**

- **The evidence:**
  - Zero2Repo: given a spec, an interface contract and hidden tests, the best agent fully solves 10 of 11 tasks (VERIFIED).
  - From REST to MCP: 80 real OpenAPI contracts turned into connector code worked 76% of the time against the live APIs, and 94.2% after automatic spec repair (VERIFIED).
  - Agent-Diff: adding documentation raised pass rates by 19 points on an API the models had never seen (VERIFIED).
- **Third parties implementing a host's contract is normal at scale:** 7,489 of Terraform's 7,936 providers come from the community, 397 from partner vendors and 34 from HashiCorp (VERIFIED, registry API, 2026-12-06).
- **The limit is the other side of the adapter, not Bridger's contract.** Every documented failure class sits on the counterparty's side: authentication schemes, base URLs, undocumented headers, rate limits. No Moroccan wholesaler publishes an API or a spec (REPORTED: nothing found). Against a web portal or a PDF, the agent is reverse-engineering, not implementing.
- **Agents remove build cost, but not these:**
  - credential custody, since the adapter would hold the pharmacy's portal password;
  - the counterparty's consent: automated access without it risks Penal Code art. 607-3;
  - testing real orders without a sandbox;
  - ongoing maintenance. Airbyte archives connectors for "lack of maintenance", and there is no measured evidence that AI reduces this cost.

### Claim 2: interoperability through installable capabilities. **The structure holds; it is how working networks are built.**

- **Contract + conformance + registry + revocation, with a direct data path**, is the shape of the winners:
  - Terraform: registry, signing, separate processes over gRPC;
  - Kubernetes storage drivers: ~139 production drivers shipped by NetApp, Dell, AWS and others;
  - X-Road: central trust services, direct exchange.
- **A pharmacy ordering standard is itself a contract.** FEDICOM, PharmaML and MSV3 are exactly what `ma.wholesaler.ordering@1` would be. Bridger adds four things they lack:
  - an executable conformance suite;
  - signatures and revocation;
  - typed versioning;
  - a way to run an adapter for a counterparty that has not adopted the standard yet.
- **Bridger also fixes the problem that stalls EU dataspaces.** The IDSA says most SMEs are "still outside data spaces" because they must run a connector (VERIFIED, 2026-12-03). In Bridger the connector rides inside the pharmacy software the pharmacy already runs.

### Claim 3: counterparties ship their capability into pharmacies. **This part does not hold.**

- **Spain tried exactly this, and abandoned it.** Before 2001, "cada mayorista tenía su propio protocolo… que la farmacia debía incorporar a sus sistemas informáticos". Distributors, pharmacies, colegios and IT firms agreed it "no tenía ningún sentido". In 2001 they adopted one protocol, FEDICOM, "utilizado por todos los distribuidores y casas de informática" (VERIFIED, El Farmacéutico n.º 559, 2018).
- **Companies serve their contracts; they don't ship code.** Among domain-verified companies in the official MCP registry, 90.8% are remote-only and 4.9% installable-only. Installable packages come mostly from individuals wrapping someone else's API (REPORTED, full registry pull, 2026-12-06). Stripe offers only `https://mcp.stripe.com`.
- **Hosts are pushing third-party code out of the edge:**
  - Windows stopped publishing new printer drivers on 15 Jan 2026 and prefers its built-in IPP driver from 1 Jul 2026 (VERIFIED);
  - SMART on FHIR health apps are launched by URL, not installed (VERIFIED).
- **Counterparties write code only for a host that already brings them revenue.** WooCommerce publishes its own Stripe and PayPal plugins. Banks don't write bank feeds; aggregators do. In Morocco, CMI only began publishing its own e-commerce modules in 2026, after years of agency-written ones (REPORTED).

### What agents genuinely change

This is the strongest part of the founders' idea, and it is new.

Spain's per-wholesaler protocols failed for four reasons:
1. every software vendor had to hand-build and hand-maintain each one;
2. updates broke them;
3. switching wholesaler meant new integration work;
4. switching software meant redoing all of it.

Bridger removes reasons 2 to 4 by design:
- isolation and versioned contracts stop one adapter's update from breaking another;
- an adapter is installed, not integrated;
- any host speaking the contract can install the same adapter.

Agents plus a hidden conformance suite cut reason 1, the build cost, to a fraction. So **the long tail becomes economically coverable without waiting for each counterparty to adopt the standard**. That long tail is the 60 smaller wholesalers, every delivery-note and invoice format, and the insurers.

What agents do not change:
- consent;
- credentials;
- liability for an order placed wrongly;
- who owns the contract.

### Fit to Morocco, 2027

| Condition | Morocco | Points to |
|---|---|---|
| Counterparties | Concentrated: 6 groups hold 84.7% of 66 wholesalers (VERIFIED) | A shared contract served by the big wholesalers |
| Domain | Ordering means the same thing everywhere | One contract, not one per wholesaler |
| Long tail | ~60 smaller wholesalers; each has its own delivery-note format (Sophatel sells OCR for this) | Agent-built adapters |
| Hosts | Several pharmacy software vendors; Apotheka has no installed base | The contract must be open to all hosts, or wholesalers won't adopt it |
| Convener | None. GPDP (the wholesalers' body) is silent. The competition authority recommends "interconnexion systémique" but does not mandate it (VERIFIED) | A design partner, not a standard body, to start |
| State choke points | CNSS homologates each software product for the care sheet. DGI will accredit e-invoicing platforms (REPORTED) | Here the counterparty owns the contract and certifies the implementer, the reverse of Bridger's default |
| Data law | Law 09-08: health data need CNDP authorisation; the capability author is a processor (VERIFIED) | Ordering is easy (almost no personal data); the care sheet is heavy |

### Verdict

- **The model holds when the contract is the standard and the adapters are the bridge to it.**
  - Wholesalers, starting with DawaERP's, **serve** the contract natively.
  - Agent-built, Bridger-signed **adapters** cover the counterparties that haven't adopted it yet. Read-only and document capabilities come first. Order-placing adapters are co-signed by the wholesaler.
  - Each adapter is retired when its counterparty serves the contract.
- **It does not hold if it waits for wholesalers to write and ship code into pharmacies.** Nobody does that for a host with no users, and Spain left that model in 2001.
- **The registry is a trust directory, not an app store.** It records which contracts exist, which implementations passed conformance, who signed them and what is revoked.
- **The contract is open to every pharmacy software vendor, including Sobrus and Sophatel.** That is what makes it a standard wholesalers will adopt rather than one vendor's integration.
- **Where the state owns the contract** (CNSS, DGI), Bridger is the implementer that gets certified, not the certifier.

**First three capabilities, in order** (OPINION):

| # | Capability | Who writes it | Who signs or certifies it | Why first |
|---|---|---|---|---|
| 1 | `ma.wholesaler.documents@1`: delivery-note and invoice import | An agent, one parser per wholesaler format, against a hidden golden test set | Bridger | No consent needed, read-only, daily pain, and it is where agent-built adapters scale |
| 2 | `ma.wholesaler.ordering@1` with one design-partner wholesaler | DawaERP serves it natively; an adapter covers a second wholesaler | Bridger and the wholesaler co-sign | Proves the network, and the wholesaler issues per-pharmacy credentials and a test account |
| 3 | `ma.cnss.fse@1` | Bridger, as the software editor | CNSS homologation | The state's choke point; the CNOPS→CNSS merger makes it urgent |

**What must be true, and what to ask first:**
1. Which wholesalers run DawaERP, and would one of them serve `ma.wholesaler.ordering@1` and co-sign? (§10)
2. Will that wholesaler issue per-pharmacy API credentials and a test account?
3. Will CNSS publish the care-sheet spec to software editors, and when?
4. Will the contract be published under a neutral name that GPDP could later adopt?

---

## 3. The Moroccan market: facts that matter

| Fact | Value | Label |
|---|---|---|
| Community pharmacies (officines), 2024 | **14,134** (9,185 in 2015); about one per 2,606 inhabitants; net growth slowed to ~+207 in 2024 | VERIFIED (A/6/25) |
| Registered pharmacists | 14,191 | VERIFIED |
| Concentration | Casablanca-Settat + Rabat-Salé-Kénitra ≈ 45% of officines | VERIFIED |
| Pharmaceutical market | MAD 25.9 bn (2024, +9.6%) | VERIFIED |
| Officine turnover | MAD 13.52 bn total, ~MAD 950k average. 70% of officines under 1.2M, 10% above 2.5M | VERIFIED (individually owned officines only) |
| Pharmacist margin | 2013 decree tiers: 57% of the manufacturer price on the cheapest tier (98.8% of boxes), then flat MAD 300/400. **Unchanged** by the 2026 decree 2-25-631 | VERIFIED |
| "4,000 pharmacies near bankruptcy" | A union claim with no method; A/6/25 says no official data exists | REPORTED |
| Wholesalers (grossistes-répartiteurs) | **66**; six groups hold >84% (24.1 / 21.7 / 19.5 / 8.7 / 6.2 / 4.5%), unnamed in the opinion; net margin ~0.9%; up to 4 deliveries a day in big cities | VERIFIED |
| Pharmacy payment delay to wholesalers | **~97 days**; ~18% of clients in arrears; wholesaler debt ~9.5× EBITDA; ~40% of their financial charges from late payment | VERIFIED |
| Open ordering standard | **None found** (nothing like PharmaML). Each wholesaler runs its own portal or joins a vendor network. One cooperative (UGP) reports 20,000 orders **and 20,000 phone calls** a day | VERIFIED as reported |
| Share of officines computerized | **No official figure.** Vendor claims add up to more than the market (Sobrus 7,000+, Sophatel 4,000+, Blink ~4,000, Gestofi ~3,000): overlapping marketing | CLAIM |
| Software spend per pharmacy | Vendor blogs disagree (MAD 300–2,000/month). No price is published by Sobrus | UNVERIFIED |

### Change windows ("why now"), strongest first

1. **CNSS electronic care sheet.** The doctor's software generates a QR code that the pharmacy scans. A pilot ran in Kénitra from March 2026, followed by a two-year rollout. Professionals on their own software will need a **CNSS-approved product**. (REPORTED; no status found after May 2026.) This is the closest thing to a forced software change.
2. **Public-sector members move from CNOPS to CNSS** (law 54-23), reportedly on 1 Feb 2027 (REPORTED). Pharmacy third-party payment ("tiers payant") still covers only **86 medicines** (REPORTED).
3. **Mass re-pricing** under decree 2-25-631: every marketed price is re-set within 12 months, to about mid-2027 (VERIFIED). Every pharmacy's price file churns.
4. **Digital-health bill 52-26** (shared medical record, a two-year deadline to connect, fines). It is in Parliament, not law, and it is unclear whether it covers pharmacies (REPORTED).
5. **Not near-term:**
   - **E-invoicing:** optional at first; pharmacies come after 2028.
   - **Datamatrix serialization:** only a recommendation.
   - **Capital opening and chains:** recommendations only.

**Political note (VERIFIED):** a new government took office on 16 Oct 2026. Ahmed Rahhou, who as Competition Council president wrote the opinion recommending digitalisation of the chain, is now Minister of AI and Digital Transformation.

**Data rule:** health data sent abroad needs prior CNDP authorisation (VERIFIED). A foreign-cloud SaaS has a compliance burden that on-site or Morocco-hosted software does not.

---

## 4. Competition

### 4.1 Who is already there

| Player | What | Traction | Label |
|---|---|---|---|
| **Sobrus** (Pharma, Supply, Med) | Cloud pharmacy software; **Sobrus Supply** lets wholesalers receive pharmacy orders "sans ressaisie" (without re-keying), plus stock, delivery, invoicing and lab promotions. Card payments with Attijari Payment (2026); a CNSS digital care-sheet project | 7,000+ pharmacies, about half of Morocco; 20 wholesalers, 30 labs. Its own app listing still says 3,500. Supply app: 50+ downloads. Play rating 3.5★; the top complaint is that the full web version was replaced by a restricted mobile app | CLAIM / VERIFIED (listing) |
| **Sophatel** (Winpharm, WinPlus, PharmaLien) | Desktop software with a local database, a cloud product, and the **PharmaLien** ordering network; hosted in Morocco | 4,000+ pharmacies; PharmaLien: 15 wholesalers, 600k+ orders/year | CLAIM |
| **Blink Pharma** | Free ordering for pharmacies; labs pay for loyalty programmes; moving to an AI tool that sits beside any pharmacy software (June 2026) | ~4,000 pharmacies, 40+ wholesalers (2023 figures); ~$1.2M raised, Azur Innovation Fund | VERIFIED (AfDB) / REPORTED |
| **Pharmanet** | Online ordering sold to wholesalers; free for pharmacies | "8 of 10 orders online" at its clients | CLAIM |
| Wholesalers' own portals (Soremed, Sophadim…) | One portal per wholesaler | — | VERIFIED as existing |

### 4.2 Africa: what survived

- **Stock-holding and lending platforms struggled:**
  - Medsaf (Nigeria) shut down in 2024 over receivables (VERIFIED).
  - Grinta (Egypt) left B2B distribution (REPORTED).
  - mPharma had layoffs and a CEO change (VERIFIED).
- **Software inside the pharmacy's workflow survived:** Aumet, Remedial Health (REPORTED).
- **Lesson:** don't hold stock and don't lend to pharmacies. Moroccan wholesalers already carry that risk; finance *them*, through a licensed partner.

### 4.3 The opening

In March–April 2026 the Southern regional pharmacists' council (CRPOS) asked the Health Minister to approve and regulate pharmacy software. It alleged that software from three unnamed vendors took data from about 5,000 pharmacies without their knowledge and sold it to labs (VERIFIED as reported by Le360 and Consonews; **do not attribute it to any named vendor**).

That is a demand Moroccan pharmacists have voiced themselves, and only an architecture like Bridger's can answer it credibly:

- the pharmacy's data stays on the pharmacy's machine or in a Moroccan host;
- connectors go straight to each wholesaler;
- no lab money;
- no hub that could sell anything.

**This is where the decentralized thesis earns its keep.**

---

## 5. What Bridger actually is today (technical audit)

All figures measured in the repo on 2026-12-05 ([05](research/05-internal-audit.md)); the key ones were rechecked by hand.

- **Age and authorship:** 64 days old, 230 commits, one human author. 189 commits landed on a single day (2026-11-22).
- **Specification:** **126,204 lines** of markdown across 15 spec trees, with 1,039 behaviours, 177 architecture decisions and 197 change requests.
- **Code:** **no product code.** The host-core prototype is about 12k lines of source and 15k of tests, and **996 tests pass**. Spec to prototype source ≈ 10.5 : 1, and 66% of spec rows have no prototype trace.
- **Maturity, 1–9 scale:**

  | Component | Level |
  |---|---|
  | Core host | 4 |
  | Companion specs | 2–3 |
  | ERP layer | 1–2 |
  | Apotheka domain | 1–2 (a static clickable mock that resets on reload) |
  | DawaERP integration | 0–1 |

- **Audits don't converge.** Eight audit reports in three days; findings per round went 98, 85, 71, 89, 73, 64, 64, 56, and high-severity findings rose again to 6 in round 9. Each fix opens new questions. Specifying further has stopped reducing risk.
- **The UI dependency is fragile.** Effect UI is not on npm, and its repository was **archived on 2026-12-01, the day it was adopted** (recorded in `docs/EFFECT-UI-API.md`). This was the third UI framework in about four weeks.
- **Compliance framing:** about 16k lines of GxP material (21 CFR Part 11, EU Annex 11, GAMP 5). Those rules govern drug manufacturing in the US and EU, not a Moroccan retail pharmacy. Premature.
- **Missing for the actual customer:**
  - installer, low-cost hardware, printers and scanners, support;
  - Moroccan regulation (zero references in the specs);
  - the "Wholesaler API v1" shown in the mock (not written anywhere);
  - any pharmacist-confirmed rule.
- **Real strengths, worth keeping:**
  - unusual honesty (explicit "not implemented / no claim" markers);
  - test discipline (property tests, mutation checks, traceability);
  - sound guarded-withdrawal and lease design;
  - strong domain instinct in the Apotheka mock: CNSS split, ALD, Liste I/II, ordonnancier, narcotics register, PPV/PPH, migration from Sobrus and Winpharm in shadow mode.

---

## 6. The value proposition, restated so it is true

**One line (for everyone):**
> Medicine ordering, stock and payment between pharmacies and their wholesalers: open, so no middleman sees or sells your data, and safe to change, so every update is tested on your real data before it reaches you.

**Investor line:**
> As AI makes features nearly free, trust becomes the bottleneck. We are the neutral, verified rail between Morocco's 66 wholesalers and 14,000 pharmacies. Wholesalers pay for software that gets them paid faster, pharmacies join free, and revenue grows with the volume of medicine ordered and financed through it. Bridger, our verified extension engine, lets us add regulatory packs, insurers and partners quickly without breaking the counter.

| Stakeholder | What we promise, in their words | Outcome we measure |
|---|---|---|
| Pharmacist owner | All my wholesalers in one place: what's in stock now, my orders, invoices, what I owe and when. My data never leaves my control | Expired stock written off (MAD/yr); discounts captured; time on invoices and returns |
| Pharmacy assistant | One screen to order, check availability and do returns; no more calls and WhatsApp | Minutes per order; calls per day |
| Wholesaler | Pharmacies order 24/7 and see their statement and due dates; I get paid faster and see risk earlier; no competitor or hub sees my data | Payment delay in days (baseline ~97); % of orders online; order-taker hours |
| Lab | Programmes with pharmacies measured on real sell-out, with the pharmacy's consent | Enrolled pharmacies; sell-out lift |
| CNSS / insurers | Clean, structured claims from approved software | Rejection rate; days to payment |
| Partner developer (later) | Build once; signed, sandboxed, sold to every pharmacy on the network | Modules live; installs |

**Words to stop using with buyers:** "decentralized interoperability", "hot-swappable", "installable capabilities", "framework". They are true for developers and engineers, and meaningless or alarming to a pharmacist.

---

## 7. Strategy

### 7.1 Wedge and sequence

| Step | What | Why this order |
|---|---|---|
| 1 | **DawaERP + its pharmacies' portal**: real-time availability, ordering, invoices, statement and due dates, returns | Useful with one wholesaler and its own clients, with no network effect needed. It attacks the documented pain (collections, order intake), and DawaERP is already live |
| 2 | **Open protocol v0.1 + conformance suite**, published under a permissive licence; second and third **unrelated** wholesalers | The PharmaML/MSV3 lesson: the connector becomes a commodity and you win on product. Sobrus, Sophatel, Blink and wholesalers' in-house tools can implement it, and that is the point |
| 3 | **Apotheka** sold to the most engaged portal pharmacies, with migration from Sobrus/Winpharm in shadow mode, Moroccan hosting or on-site, and the CNSS-approved care sheet | Pharmacy software alone is a slow sale (see 7.3). Selling to users who already rely on the portal shortens it. The CNSS approval requirement is the switching trigger |
| 4 | Partner extensions (labs, insurers, SMS, card terminals) and **receivables financing** through a bank or factoring partner | Ecosystems follow users. Every precedent (Shopify, Odoo, Salesforce, Atlassian) had the product 4–10 years before the marketplace |

### 7.2 Neutrality (non-negotiable if the network is the goal)

- DawaERP and the pharmacy network are **separate offers, possibly separate entities**.
- **No exclusivity** for the first wholesaler, ever.
- Show the portal to pharmacies as a multi-wholesaler network only once **2–3 unrelated wholesalers** are live. Until then, brand it openly as that wholesaler's portal.
- No wholesaler equity or board seat in the network entity.
- **The architecture is the proof.** Pharmacy and wholesaler talk directly, so no hub sees orders across wholesalers. Have that audited and say it.
- **Governance later:** an advisory group with the pharmacists' Ordre or unions, 2+ wholesalers and 1+ software vendor, once there is traction.

### 7.3 Business model (ESTIMATES; arithmetic in [06](research/06-red-team-gtm.md))

- **A: pharmacy software paid by the pharmacy.**
  - Ceiling: 14,134 × MAD 400/month × 12 ≈ **MAD 68M/yr (~$6.8M) at 100% share**. The 400 MAD price is unverified.
  - Realistic 15% share: about $1M a year.
  - Field-sales payback is about 28 months.
  - Too small and too slow on its own.
- **B: wholesaler-paid network (recommended first).**
  - Value: cutting payment delay by 10 days at an average independent wholesaler (~MAD 104M revenue) frees ~MAD 2.85M, worth ~MAD 200k/yr in interest.
  - That supports MAD 7–12k/month per wholesaler.
  - Few buyers (66), but short payback.
- **C: receivables financing (later).** A licensed partner funds wholesaler and AMO receivables, and we take ~0.5% of financed volume. Toast earns 82% of its revenue from fintech (VERIFIED, 10-K), but only on top of an installed base.
- **Honest Moroccan ceiling:** B + C, with A as an upsell, reaches about **MAD 20–25M ARR (~$2–2.5M) in 4–5 years**. "The world" means 8–10 country packs; next are Côte d'Ivoire and Senegal, each about a tenth of Morocco, through pan-African wholesaler groups. Don't pitch "global" at seed.

### 7.4 Engineering: what to change

- **Freeze the platform specification now.** No more audit rounds until a pharmacy uses something in production.
- **Cap framework work at ≤20% of engineering time** until 3 paying wholesalers.
- **Build in this order:**
  1. the written Wholesaler protocol (orders, availability, delivery note, invoice, statement, returns, GS1 identifiers);
  2. DawaERP's endpoint;
  3. the portal;
  4. then Apotheka as a modular monolith: one on-site box or a Morocco-hosted instance, browser terminals, nightly backup.
- **Reuse from Bridger:** the core host (plugin definition, start-up order, versioned registry), the audit chain for the registers, gapless numbering, single-signer release signing.
- **Keep:** D2 (connectors that handle money or health data run in a separate process) and D12 (keys stay on site).
- **Choose a mainstream, published UI stack.** Do not build the product on an archived, unpublished package.
- **Defer:**
  - federation, remote, event bus, event store, keyring, entitlement;
  - MCP, agent, the kit, the GxP work, the marketplace.
- **Verification is the part of the thesis to keep and make concrete:**
  - a test suite the platform owns and authors can't see: golden invoices, CNSS claims, register entries;
  - property tests on money and stock;
  - staged rollout with one-tap rollback.

  Promise "tested on your data before it reaches you", not "formally verified".

---

## 8. Risks and kill criteria

| # | Risk | Score (L×I /25) | Kill criterion |
|---|---|---|---|
| 1 | Building the framework instead of the product | 25 | No pharmacy using a portal in production by **month 4** → stop framework work entirely |
| 2 | No second wholesaler signs (seen as the first customer's tool) | 20 | No second wholesaler LOI by **month 6** → become a wholesaler-ERP company and drop the network pitch |
| 3 | Incumbents cover the need, or copy (Sobrus, Sophatel, Blink) | 16 | Fewer than half of 40 interviewed pharmacists name an unmet need the portal solves |
| 4 | Pharmacists won't pay | 16 | Fewer than 7 of 10 design partners pay ≥ MAD 250/month after the free period |
| 5 | Dependence on DawaERP's single customer (renewal, IP ownership, exclusivity) | 15 | Customer doesn't renew, or claims the IP |
| 6 | Security or health-data incident | 10 | Any patient or wholesaler data breach before an external security review → stop rollout |

Full top-10 list with mitigations: [06 §7](research/06-red-team-gtm.md).

---

## 9. 12-month gates

| Month | Gate |
|---|---|
| 2 | 40 pharmacist interviews (≥25 owners) and 12 wholesaler interviews done. ≥25/40 rank a portal pain in their top 3. **≥2 other wholesalers agree in writing to pilot** |
| 4 | Portal live with 20 pharmacies of the first wholesaler; ≥60% active weekly; ≥30% of their orders online |
| 6 | 2 unrelated wholesalers live; 100 weekly active pharmacies; open protocol v0.1 published; one measured result at wholesaler 1 (e.g. payment delay −5 days) |
| 9 | 7/10 Apotheka design partners paying; 3 wholesalers; 300 pharmacies; pre-seed closed. Moroccan medians in 2025: pre-seed ~$0.5M, seed ~$1.1M (REPORTED) |
| 12 | ≥ MAD 60k MRR; 500 portal pharmacies; 3–5 wholesalers; one lab or financing LOI |

**Non-dilutive money first:** Tamwilcom Innov Invest, Startup Venture Building, i3/Gates health grants. Note that Azur Innovation Fund backs Blink.

---

## 10. Questions only the founders can answer (they change the model)

1. Which wholesaler runs DawaERP (a top-6 group or an independent)? What does it pay? **Who owns the IP? Does the contract let you sell DawaERP to its competitors?**
2. Is that wholesaler already on Sobrus Supply, PharmaLien or Blink?
3. How many wholesalers does a typical pharmacy use, and through which channels? Not in any public source; ask in interviews.
4. What does Sobrus actually charge? Get a real quote.
5. Who is on the team, and how much time can each person give? The repo shows one author.
6. Would the DawaERP wholesaler serve `ma.wholesaler.ordering@1` natively, co-sign an adapter for its pharmacies, and issue per-pharmacy credentials and a test account (§2d)?
7. Will CNSS widen pharmacy tiers payant beyond 86 medicines, and when will software approval for the electronic care sheet open?

---

## 11. Confidence and limits

- **Strong:** market structure, payment delays, margins and wholesaler concentration (primary regulator source, read in full); the repository figures (measured); the global precedents (multiple primary sources).
- **Medium:** competitor traction (company claims, often stale or contradictory); AI productivity figures (several came from search summaries rather than primary pages).
- **Weak or missing:**
  - pharmacy software prices;
  - how pharmacies order today in practice;
  - CNSS care-sheet status after May 2026;
  - names of the six big wholesaler groups;
  - anything about DawaERP's contract.

  Médias24, TelQuel and Le Desk were not readable automatically, so items from them are REPORTED.
- **No pharmacist or wholesaler was interviewed for this study.** Everything about willingness to pay is inference until the month-2 interviews are done.
