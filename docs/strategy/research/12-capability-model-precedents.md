# 12 — Does the "installable capabilities" (driver) model hold in the market?

Date: 2026-12-06. Labels: **VERIFIED** (primary/official source read, or data pulled by me from an official API), **REPORTED** (secondary source), **OPINION** (analysis). This note complements `03-global-precedents.md` (pharmacy standards, OSGi/OpenDoc, plugin ecosystems), `11-swappability-market.md` and `13-agent-adapters-morocco.md`, and does not repeat them except where a figure is needed.

The model under test: a platform owns versioned **contracts**; a counterparty (or a third party / an AI agent) writes an **implementation**, passes the platform's conformance suite, signs it, publishes it to a registry; the business **installs** it into its local host; it runs out of process with an egress allow-list; data flows **directly** between business and counterparty. A modern counterparty may instead **serve the contract natively**.

Three alternatives it competes with:
- **Driver / capability model** — counterparty-specific code runs *at the consumer's edge*, inside the consumer's host.
- **Wire protocol** — one message standard; every host implements the client once; every counterparty implements the server once (PharmaML, MSV3, FEDICOM, IPP, open banking, MCP remote).
- **Hub** — a central operator writes and runs all the connectors and sits in the data path (Fivetran, Plaid/Yodlee/Tink, Sobrus, PharmaLien, Blink).

---

## TL;DR

1. **The driver model wins where the host is the scarce, aggregated thing and the counterparties are many, heterogeneous and need reach into it.** Windows printers (until recently), Terraform, Kubernetes CSI, ODBC/JDBC, WooCommerce/Magento/Shopify payments. In every win the **host had distribution first**, and the counterparty earned money from being in it.
2. **The driver model loses, sooner or later, to a wire protocol once the counterparties' domain is homogeneous.** Printers moved to IPP Everywhere/Mopria, and Windows now prefers its inbox IPP class driver (from 1 Jul 2026). The decisive case for Bridger is **Spain**: before 2001, *each wholesaler had its own order protocol that each pharmacy had to incorporate into its software*. Pharmacies, wholesalers, colegios and IT firms agreed this "made no sense", and in 2001 replaced it with one protocol, **FEDICOM**. France (PharmaML, 2005) and Germany (MSV3, 2013) went the same way. **No country found runs pharmacy ordering on wholesaler-shipped code installed in pharmacies.**
3. **The hub wins when both sides are fragmented and neither will invest** (bank feeds in accounting software through Yodlee/Plaid/Tink; Fivetran connectors). That describes Morocco today (Sobrus, PharmaLien, Blink).
4. **The hybrids that work (X-Road, Peppol, Beckn/ONDC, dataspaces)** all keep a central trust layer (registry, certificates, certification). Their installed component is **generic** software (security server, access point, connector), not counterparty-specific code. When small firms have to run it themselves, adoption stalls, and the fix is hosted providers (Peppol access points, "connector as a subscription" in dataspaces).
5. **When counterparties implement a contract themselves, they serve it rather than ship code.** My full pull of the official MCP registry (83,603 servers, 2026-12-06) shows **90.8% of company (domain-verified) publishers' servers are remote-only and 4.9% installable-only**. Among individual GitHub publishers, 55.9% are installable packages: the third-party adapter long tail. Stripe, Atlassian, Notion and Linear list remote-only servers (§1.4a).
6. **For Morocco 2027 (OPINION):** "contract + conformance + central trust registry + direct data path" is a better fit than a hub *if* a wholesaler-funded, neutrally-stewarded standard can be launched. **Wholesaler-shipped installable capabilities** are the weakest part of the proposal: there is no precedent in pharma, Spain abolished exactly that pattern, and the counterparties (6 groups hold 84% of the market) have no reason to write code for a host with no installed base. The capability mechanism is valuable as **Bridger's internal adapter technology**: it bridges legacy wholesalers that have no API, and it is the place where an agent-written adapter is useful. It should not be the market structure.

---

## 1. Wins — "the host owns the contract, others ship implementations"

### 1.1 Terraform / OpenTofu providers
- **Architecture (VERIFIED):** "Terraform Plugins are written in Go and are executable binaries invoked by Terraform Core over RPC… They are executed as a separate process and communicate with the main Terraform binary over an RPC interface." (https://developer.hashicorp.com/terraform/plugin/how-terraform-works). The plugin protocol "is implemented in Protocol Buffers and gRPC"; v5 for Terraform ≥0.12, v6 for ≥1.0 (https://developer.hashicorp.com/terraform/plugin/terraform-plugin-protocol). Read 2026-12-06.
- **Signing (VERIFIED):** registry providers are GPG-signed; the registry validates the signature at publish and Terraform verifies it at `init`; RSA/DSA keys only (https://developer.hashicorp.com/terraform/registry/providers/publishing). This is single-key signing by the publisher, not N-of-M.
- **Size (VERIFIED, my query of the public registry API `registry.terraform.io/v2/providers`, 2026-12-06):** **7,936** providers in total: **34 official** (HashiCorp), **397 partner** (written by the technology vendor in HashiCorp's partner program) and **7,489 community**. By count, vendor-written providers are **5%** of the registry, and the long tail is community-written.
- **By usage (VERIFIED, same API, sorted by downloads):** the **top 15 providers are all `hashicorp/*` "official"**: aws 8.99 bn downloads, random 3.81 bn, google 3.05 bn, azurerm 2.28 bn, kubernetes 1.90 bn… OPINION/REPORTED: the big cloud providers are co-developed with the clouds' engineers, but they are published and governed by the host owner. **So the providers people actually use were written by the host owner plus the largest counterparties, not by a crowd of counterparties.**
- **History (VERIFIED):** HashiCorp, 29 Mar 2023: "more than 3,000 providers… over 250 partners" (https://www.hashicorp.com/en/blog/hashicorp-terraform-ecosystem-passes-3-000-providers-with-over-250-partners). The registry therefore grew from about 3,000 to about 7,900 providers in 3.7 years.
- **OpenTofu:** the fork reuses the same provider protocol and binaries. Its public index returned 5,000 entries to my query, which looks capped, so I give no count (UNVERIFIED).
- **Why it won (OPINION):** (1) a host with distribution: Terraform became the default IaC tool *before* vendors had to show up; (2) heterogeneous counterparties: every cloud/SaaS API is different and none will converge on a common wire API; (3) the vendor's motive is reach: "be manageable by Terraform" is a sales requirement for an infra product; (4) the code runs on the operator's machine with the operator's credentials, which is what users want (no hub holding cloud keys).

### 1.2 Kubernetes CSI (storage) drivers
- **VERIFIED:** the Kubernetes CSI docs list **about 139 production drivers** (my count of the table, 2026-12-06). Storage vendors ship their own: NetApp Trident, Dell (PowerMax, PowerScale, PowerStore, Unity, VxFlexOS), IBM, HPE, AWS (EBS, EFS, FSx, S3), Azure (Blob, Disk, File), Google (PD, Filestore, GCS). The table is community-maintained and "has not been validated by Kubernetes SIG-Storage" (https://kubernetes-csi.github.io/docs/drivers.html).
- **Why the counterparty writes it (OPINION):** storage must be attached on the node, so **local execution is physically required**. Kubernetes had distribution. Arrays are heterogeneous and proprietary. This is the strongest "counterparty writes the driver" case, and it rests on a condition (code *must* run at the edge) that wholesaler ordering does not meet.

### 1.3 ODBC / JDBC
- **VERIFIED:** database vendors ship drivers to the standard interfaces: Microsoft ODBC Driver 18 for SQL Server (current GA 18.6.2.1; https://learn.microsoft.com/sql/connect/odbc/download-odbc-driver-for-sql-server), Oracle `ojdbc11` via Maven Central (https://www.oracle.com/database/technologies/appdev/jdbc-downloads.html).
- **The reversal inside the win (VERIFIED):** newer databases skip writing drivers and **adopt an existing wire protocol** instead. CockroachDB "is compatible with version 3.0 of the PostgreSQL wire protocol" and works with existing Postgres drivers (https://www.cockroachlabs.com/docs/dev/postgresql-compatibility). OPINION: a driver is a vendor's client for its own wire protocol. When a dominant protocol exists, a newcomer implements the *server* side of it rather than shipping a client into every host. That is exactly the "counterparty serves the contract natively" branch of Bridger's model, and it is the branch the market chooses when it can.

### 1.4 MCP servers
- **Registry size (REPORTED; no official count found):** 35,491 servers from 20,581 publishers on 24 Sep 2026 (Oktopost analysis of the official registry, https://www.oktopost.com/blog/mcp-registry-legacy-servers/); about 52k on 28 Oct 2026 and about 68k listings in Nov 2026 (secondary trackers, see the search results cited in that note). Oktopost: **78.7%** of servers listed ≥90 days published no new version in the last 90 days; differences between verified-domain and personal publishers are "not statistically significant".
- **Remote vs installable (VERIFIED, my own full pull, 2026-12-06):** 83,603 servers, 62.6% remote-only overall and 90.8% remote-only for company publishers (§1.4a). My count is higher than the ~68k reported in Nov 2026; the registry is growing about 6–7k listings a month (Oktopost).
- **Stripe (VERIFIED, https://docs.stripe.com/mcp, read 2026-12-06):** every setup path on the page (Cursor, Claude Code, Codex, VS Code, "Other") points to the hosted server `https://mcp.stripe.com`, with OAuth or "agent API keys". From 11 Jan 2027 Stripe MCP stops accepting full-access secret keys. The page documents no local installable server. Stripe controls revocation (OAuth sessions, admin "Revoke all") and requires human confirmation for some actions (refunds, money movement).
- **Other vendor-published servers (REPORTED, multiple 2026 guides):** Atlassian (hosted `mcp.atlassian.com`), GitHub (hosted `api.githubcopilot.com/mcp/`, plus a local binary for GitHub Enterprise Server). **The large vendors serve the contract themselves as a remote endpoint.** Local, installable servers remain for on-premise and air-gapped cases.
- **OPINION:** MCP is a *wire protocol with a registry*. It contains both of Bridger's branches (installed local server, or natively served endpoint), and companies publishing their own implementation overwhelmingly choose the served endpoint (§1.4a). I have no time series, so this is a cross-section, not a trend. Who writes the servers: the counterparty, when the counterparty has a commercial reason to be reachable by agents (Stripe, GitHub, Atlassian); otherwise a long tail of individuals, most of whom stop updating.

### 1.4a MCP registry pull (my data)
VERIFIED (my full pull of `registry.modelcontextprotocol.io/v0/servers?version=latest`, 2026-12-06; one row per server name, latest version; segmented by cursor and merged; method in `scratchpad/mcpdump.py`, `seg.py`, `mcpstats.py`):
- **83,603 servers from 50,930 publisher namespaces.** The top 20 namespaces hold **19.2%** of listings. Bulk publishers dominate the head, e.g. one `io.github.*` account with 4,383 listings and a gateway (`gateway.pipeworx.io`) behind 2,144. Counts are inflated by bulk and auto-generated listings.
- **Delivery mode, all listings:** remote endpoint only **52,311 (62.6%)**; installable package only (npm/PyPI/OCI…) **24,942 (29.8%)**; both **5,596 (6.7%)**; neither 754.
- **Excluding bulk publishers (namespaces with ≤10 listings; 59,005 servers):** remote only 66.4%, package only 27.6%, both 5.2%.
  - **Domain-verified publishers (companies; 32,804):** remote only **90.8%**, package only **4.9%**, both 4.0%.
  - **GitHub-namespace publishers (individuals/orgs; 26,201):** package only **55.9%**, remote only 35.8%.
- **Named vendors:** `com.stripe/mcp` remote only; `com.atlassian/atlassian-mcp-server` remote only; `com.notion/mcp` remote only; `app.linear/linear` remote only; `io.github.github/github-mcp-server` both; `com.supabase/mcp` both; `com.microsoft/*` (azure, dataverse, copilot-studio) package only, i.e. local tooling.
- **Reading (OPINION):** when a **company** publishes its own contract implementation, it overwhelmingly **serves it** (91%). Installable local packages are mostly written by **individuals wrapping someone else's API**, which is the third-party-adapter pattern, and per Oktopost about 79% of servers go 90+ days without an update. Vendors ship installable code mainly where it must run locally (developer tooling, on-prem such as GitHub Enterprise Server, Microsoft's local tools).

### 1.5 Data connectors (Airbyte, Singer, Fivetran)
- **Fivetran (VERIFIED, vendor pages):** "700+ sources and destinations" (https://www.fivetran.com/connectors). Connector types: Standard (managed by Fivetran), Lite, **Partner-built** ("built and maintained by Fivetran's technology partners") and Connector SDK (customer owns the logic, Fivetran runs it). **Hub model**: Fivetran writes most connectors and runs them in its own cloud.
- **Airbyte (REPORTED):** catalogue 600+ to "700+" (653 shown, Oct 2026, per a third-party glossary that checked the page); Marketplace connectors "not maintained by Airbyte", no SLA; 10,000+ custom connectors built with the no-code builder (Airbyte press release, Jan 2025).
- **OPINION:** in data integration, the *source vendors almost never write the connector*. Salesforce does not write an Airbyte connector, because the integration platform brings it no revenue. The connector is written by the hub or the community, and quality collapses in the long tail. This is the clearest evidence that **counterparties write implementations only when the host brings them customers or transactions.**

### 1.6 Payment modules for e-commerce platforms
- **WooCommerce (VERIFIED, wordpress.org plugin API, 2026-12-06):** "WooCommerce Stripe Payment Gateway" (`woocommerce-gateway-stripe`) **700,000+ active installs, author: WooCommerce**. "WooCommerce PayPal Payments" **700,000+, author: WooCommerce**. On the largest open host, the two dominant payment modules are **published by the host owner**, not by the payment provider (REPORTED: developed in partnership with the PSPs).
- **Magento (VERIFIED):** Adyen publishes `Adyen/adyen-magento2` itself ("Adyen Payment plugin for Magento2"; pushed 2026-11-30; https://github.com/Adyen/adyen-magento2).
- **Shopify (VERIFIED, shopify.dev):** payment providers must build a **payments app** on the Payments Apps API. Apps "must be approved by Shopify", the program is "invitation only", partners sign a **revenue-share agreement**, extensions may use no Shopify API except the Payments Apps API and mandatory webhooks, and Shopify can remove or suspend non-conforming ones (https://shopify.dev/docs/apps/build/payments/requirements). This is the purest form of "the host owns the contract, the counterparty ships the implementation, the host certifies and can revoke", and it works because **Shopify owns the merchants**.
- **Morocco, CMI (VERIFIED, GitHub API, 2026-12-06):** the GitHub organisation `cmi-solutions` (created 2026-06-02; website `https://www.cmi.co.ma`; contact `integration.ecom@cmi.co.ma`; not a GitHub-verified org) publishes `woocommerce_cmi` ("A WooCommerce payment gateway for CMI (Centre Monétique Interbancaire, Morocco)", supports WooCommerce 9.0–11.2.2, HPOS, refunds/void/capture), `prestashop_cmi`, `magento_cmi`, `cmi-node` and `cmi-python`, all updated Nov–Dec 2026. OPINION: this is a real Moroccan precedent of a **counterparty writing installable modules for hosts it does not own**. Note the conditions: CMI earns on every transaction, the hosts (WooCommerce, PrestaShop, Magento) have global distribution, and CMI was *late*: agencies wrote CMI modules for years before CMI's own org appeared in 2026 (REPORTED, see note 13 §B3).
- **Why the PSP writes the module (OPINION):** the PSP is paid per transaction, the merchant chooses the PSP, and the host has the merchants. A wholesaler is in the same position in one respect (paid per order). The difference is that **Apotheka has no merchants yet**.

### 1.7 Shipping carriers on Shopify
- OPINION (not separately verified here): carriers integrate through Shopify's carrier-calculated-shipping API and apps, but Shopify Shipping also aggregates major carriers itself. This is the same pattern: the host with distribution either certifies counterparty apps or becomes the hub.

### 1.8 SMART on FHIR apps in EHRs
- **VERIFIED:** under the Cures Act rule, certified health IT had to deliver the FHIR-based (g)(10) standardized API by **31 Dec 2022**. ONC said "more than 95 percent" of certified developers met it (https://healthit.gov/blog/?p=22806). HTI-1 (effective 11 Mar 2024) adopted SMART App Launch v2.0.0 and requires revocation of an app's access within 1 hour (https://www.healthit.gov/sites/default/files/page/2023-12/HTI-1_Gen-Overview_factsheet_508.pdf).
- **VERIFIED (spec):** SMART apps are **not installed into the EHR**. They are registered with the EHR's authorization server and launched by URL/OAuth, either from inside the EHR (browser or iframe) or standalone. Confidential server-side apps and public browser/native apps are both supported (https://hl7.org/fhir/smart-app-launch/app-launch.html, v2.2.0).
- **REPORTED:** an Epic vendor-services deck cites "2,200+ live apps using open.epic"; a Showroom listing needs ≥1 live Epic connection, and a slide gives the cost as $500 per app per year (https://vendorservices.epic.com/Resources/OEC09). No Connection Hub count found.
- **OPINION:** this is the regulated-health analogue. The **regulator mandated the contract** (FHIR + SMART), the host (EHR) runs the registry and revocation, and the implementations are *served* by app vendors, not installed. It only scaled because of the mandate.

### 1.9 Bank feeds in accounting software
- **VERIFIED (Xero pages):** a direct feed means Xero "has an agreement with your bank". Otherwise aggregators such as Yodlee are used. US direct feeds rose from about 20 to 600+ in 2024 (Xero-built *and* aggregator-supplied). In Jul 2025 Xero said Plaid "will power a substantial portion" of its feeds. In the UK, after Open Banking, Yodlee feeds were withdrawn and replaced by Tink (https://blog.xero.com/us/product-updates/year-of-the-us-bank-feed/ ; https://www.xero.com/my/media-releases/xero-plaid-partnership/ ; https://www.xero.com/uk/open-banking).
- **OPINION:** banks do not write per-host connectors. The hub (aggregator) wins, and the regulator-mandated API moves the hub from scraping to APIs without removing it.

---

## 2. Losses and reversals

### 2.1 Printers: vendor drivers → driverless protocol
- **VERIFIED (Microsoft Learn, updated 2025-07-18):** with Windows 10 21H2, the inbox **Microsoft IPP Class Driver** supports Mopria-compliant printers, "remov[ing] the need for print device manufacturers to provide their own installers, drivers, utilities". Customisation moves to Store-distributed **Print Support Apps**. Timeline:
  - Sep 2023: plan announced.
  - **15 Jan 2026:** no new printer drivers published to Windows Update for Windows 11+/Server 2025+; exceptions case by case (non-Mopria-certifiable printers, ARM64, Windows ≤10 ceiling).
  - **1 Jul 2026:** driver ranking always prefers the inbox IPP class driver.
  - **1 Jul 2027:** no third-party driver updates except security fixes.

  Existing and vendor-packaged drivers can still be installed (https://learn.microsoft.com/en-us/windows-hardware/drivers/print/end-of-servicing-plan-for-third-party-printer-drivers-on-windows).
- **REPORTED:** IPP Everywhere (PWG) was published in 2013 as an open baseline for "driverless" printing; AirPrint (Apple) is the oldest and most widespread driverless scheme (https://pwg.org/ipp/everywhere.html ; Wikipedia IPP).
- **Why the driver lost (OPINION):** (1) printers became a homogeneous device class (raster/PDF in, paper out), so one protocol covers almost all of it; (2) the host owner carried the cost of bad third-party code (crashes, the 2021 PrintNightmare class of print-spooler vulnerabilities), so it pushed vendor code out of the kernel/spooler and into sandboxed apps; (3) hosts multiplied (phones, tablets, Chromebooks, Linux), and no vendor could ship drivers for all of them. **N hosts × M vendors with homogeneous semantics favours a wire protocol.**
- **USB class drivers (OPINION, well known; not re-verified):** the same logic. Keyboards, mass storage, audio and video classes work with OS inbox drivers, and vendor drivers survive only for non-standard devices.

### 2.2 Pharmacy ordering: from per-wholesaler protocols to one wire protocol
- **Spain, FEDICOM (VERIFIED, El Farmacéutico n.º 559, Mar 2018, PDF read):** "Cuando se inició la implantación de la informática en la oficina de farmacia, **cada mayorista tenía su propio protocolo de transmisión de pedidos** de la botica a la distribuidora; protocolo que **la farmacia debía incorporar a sus sistemas informáticos**." With two wholesalers a pharmacy needed two protocols. Changing supplier meant adapting to a new one. Periodic software updates "creaban interferencias entre los distintos protocolos", and the problem worsened if the pharmacy changed IT vendor. Distributors, pharmacies, colegios and IT companies decided "todo esto no tenía ningún sentido". **In 2001 FEDICOM v1** appeared, "utilizado por todos los distribuidores y casas de informática… El éxito fue inmediato". v2 came from about 2012 (electronic narcotics vouchers), and v3 in mid-2018 (traceability, returns), "pilotado por FEDIFAR" (the distributors' federation) (https://www.elfarmaceutico.es/uploads/s1/18/98/ef559-profesion-protocolo-distribucion.pdf). REPORTED: Farmatic v16 ships FEDICOM v3, used by 1,000+ Farmatic pharmacies in 2021 (imfarmacias.es PDF).
  - **This is the direct precedent.** Pre-2001 Spain *was* the counterparty-specific-implementation model: wholesaler-specific protocol code integrated into each pharmacy's system. It was abandoned for a single wire protocol, governed by the wholesalers' federation.
- **France, PharmaML (VERIFIED, pharma-ml.fr):** "permet un échange direct entre le pharmacien d'officine et ses fournisseurs", "intégrée directement aux outils de gestion du pharmacien", recognised by CNOP, CSRP, FSPF, LEEM, LOG SANTÉ, SNITEM, UNPF, USPO (https://www.pharma-ml.fr/index.php/qu-est-ce-que-la-norme-pharma-ml). Launched in pharmacies in 2005 (Le Moniteur n°2579). REPORTED (Mangono, an integrator, 2026): the spec is not public and is obtained from the administering body together with an operator code. The seven main LGOs implement it natively. **A distributor must be registered in each LGO vendor's embedded supplier list, vendor by vendor, which takes weeks** (https://mangono.fr/pharma/connecteurs/pharmaml/). The supplier endpoint comes from a central referential (note 03).
- **Germany, MSV3 (REPORTED, apotheke adhoc, 15 Jan 2016):** about nine pharmacy-software vendors implemented the MSV3 client and charged pharmacies **€0 to €495** to switch (free at ADG, Pharmatechnik, Awinta; €95 Lauer-Fischer; €150 Asys; €495 Optipharm, bundled with an upgrade). Wholesalers issue the credentials (https://www.apotheke-adhoc.de/nachrichten/detail/apothekenpraxis/warenwirtschaft-das-kostet-die-msv3-umstellung-fuer-apotheken/). Developed by PHAGRO, DAV and ADAS (note 03).
- **Why the wire protocol won in pharma (OPINION, strongly supported):**
  1. **The domain is homogeneous.** Catalogue, availability, order, delivery note, invoice and returns mean the same thing for every wholesaler. Heterogeneity is in the backends, and each wholesaler absorbs that *once on its own side*.
  2. **Counterparties are few and organised** (FEDIFAR: 19 companies; PHAGRO; CSRP), so they can agree on and fund one server-side implementation each.
  3. **Hosts are several competing LGO vendors.** Each implements the client once and sells it as a feature.
  4. **The pharmacist must never "install" anything.** Ordering is a built-in LGO feature, configured per supplier.
  5. **Trust is simple.** Credentials and a supplier directory, no third-party code at the edge.
  6. **The payer is the party that saves money**: the wholesalers (order-intake cost).

### 2.3 Open banking: scraping connectors → mandated standard APIs (but the hubs stayed)
- **REPORTED (law-firm notes on the FCA/PSD2 RTS):** from **14 Sep 2019**, screen scraping without TPP identification was no longer allowed, with an FCA adjustment period to **14 Mar 2020**. Banks must offer a dedicated API or a modified customer interface.
- **VERIFIED (Open Banking Ltd):** the CMA's Retail Banking Market Investigation Order 2017 obliged the nine largest banks (CMA9). In **2025: 24 bn API calls (+27%), 16.5 m user connections (Dec 2025, +36%), 351 m payments (+57%)**. More than 2 bn calls in a single month (Jul 2025). By mid-2026, more than 1 bn payments and 100 bn API calls cumulative (https://www.openbanking.org.uk/insights/open-banking-in-2025-now-part-of-the-uks-everyday-financial-life/ ; https://www.openbanking.org.uk/news/open-banking-surpasses-one-billion-payments-and-100-billion-api-calls/).
- **US (REPORTED):** the CFPB §1033 rule, finalised Oct 2024, is enjoined and being rewritten. A revised NPRM was reportedly sent to OIRA on 6 Aug 2026, and none was published as of Nov 2026. JPMorgan reached a deal to **charge Plaid** for data access (Sep 2025, terms undisclosed). Plaid says about 80% of its aggregation is "on or migrating to APIs".
- **OPINION:** the connector model (aggregators maintaining per-bank scrapers) lost to **regulator-mandated, per-bank served APIs**. But the **hubs survived** as regulated TPPs, because N banks × M fintechs still needs an aggregator. The regulator decided the outcome. Banks never shipped code into fintech apps.

### 2.4 OSGi / OpenDoc across companies
- See note 03 §4 (OpenDoc cancelled Mar 1997; OSGi succeeded inside single-vendor products such as Eclipse and failed as cross-company composition). OPINION: the closest technical ancestor of "installable components declaring provided/required services" won **only where one vendor owned the host**.

### 2.5 EDI translators vs Peppol
- OPINION, supported by §3.1: classic EDI forced each trading pair to agree on an implementation guide, and each company bought a translator and VAN (hub) connectivity. Peppol replaced "per-partner mapping" with **one document standard + certified access points + a central address book**. The win came from mandates (Belgium B2B, 1 Jan 2026), not from technical elegance.

---

## 3. Hybrids — contract + registry + (more or less) direct data path

### 3.1 Peppol
- **Architecture:** the four-corner model. Sender → its **access point** → receiver's access point → receiver. Discovery runs through the central SML (DNS) and the receiver's SMP; OpenPeppol and national Peppol Authorities certify service providers. OPINION: the data path is *not* business-to-business direct. It goes through two certified intermediaries chosen by each party, so a **competitive market of hubs** sits under one contract.
- **Size (REPORTED):** 6,158,601 registered participants on 12 Aug 2026, up from 5,009,070 thirty days earlier (Belgian mandate); 7m+ later in 2026; 7.6m+ across 115 countries (B2Brouter, 21 Sep 2026). **689 certified service providers** (AP + SMP) on the OpenPeppol list as of 4 Aug 2026 (secondary). 111 APs serve France, the top five holding 87.3% of participants.
- **Lesson (OPINION):** SMEs do not run their own access point. They use one bundled in their accounting software or bought from a provider. **The "installable" piece ended up as a hosted service.**

### 3.2 X-Road (Estonia)
- **Architecture (REPORTED/known):** each member installs a **Security Server**, which is generic, the same software for all. Messages go member-to-member through the two security servers. **Central services** (member registry, certificates, time-stamping) provide trust. No central database. Software is stewarded by NIIS (Estonia/Finland/Iceland).
- **Size (REPORTED, third-party analysis of public logs at logs.x-tee.ee, Dec 2025 to May 2026):** 3.87 bn requests in 182 days, about 21.3 m per day, **1,083 connected organisations**. Companies dominate by count, a few state registries by traffic (e-health platform about 5.4 m per day) (https://xroad25.nortal.com/x-road-live-ecosystem-en).
- **Lesson (OPINION):** the most successful "decentralised exchange with central trust" network is **mandated and state-funded**, the installed component is **generic**, and the counterparty-specific logic lives on the **service provider's side** (each registry exposes its own service). Members with IT departments run the server, and small actors use hosted ones.

### 3.3 Beckn / ONDC (India)
- **VERIFIED (GitHub):** **Beckn-ONIX** is an open-source, plugin-based adapter each network participant (buyer app BAP, seller app BPP, gateway) deploys, with a **registry** for subscription and lookup of participants and keys. A new plugin-framework version shipped in Aug 2025. ONDC ships its own ONIX distribution (https://github.com/beckn/beckn-onix ; https://ondc.org/onix/).
- **Adoption (REPORTED):** monthly ONDC retail orders peaked at about 6.5 m (Oct 2024), fell to 4.6 m (Feb 2025) and to **3.76 m (Aug 2025)** against 6.1 m a year earlier. ONDC stopped publishing monthly data after Aug 2025. Mobility, not retail, became the majority of transactions (MediaNama and others). Early growth was largely **subsidy-driven**.
- **Lesson (OPINION):** an open protocol plus adapters plus registry, with government backing, still stalls in retail when it fights incumbent hubs (Amazon, Flipkart, quick-commerce) that own consumer distribution, once subsidies stop. The closest large-scale analogue to Bridger's ambition underperformed. It held up where a segment lacked dominant incumbents (mobility, which became the majority of transactions; REPORTED).

### 3.4 Dataspaces (IDSA / Gaia-X / Eclipse Dataspace Components)
- **Architecture:** each participant runs a **connector** (EDC / Tractus-X EDC). Contract negotiation and policy enforcement run connector-to-connector, with the data plane peer-to-peer and central identity and catalogue. This is architecturally the **closest analogue** to Bridger.
- **Adoption (REPORTED, self-reported):** Catena-X "State of the Network 2026" (Sep 2026): active participants grew **from 170 (Dec 2025) to 1,085 (Sep 2026)**, with 1,000+ connected legal entities in 40+ countries (https://catena-x.net/wp-content/uploads/2026/09/Catena-X-State-of-the-Network-2026.pdf).
- **Admitted struggle (VERIFIED, IDSA, 3 Dec 2026):** SMEs "make up most supply chains" and "most of them are still outside data spaces". The **Data Space Accelerator** studies "why companies stall on the way into Catena-X" (300+ firms in survey 1, 120 in survey 2, 66% with fewer than 250 staff). The proposed remedy is for **cloud and managed service providers to run connector infrastructure** so that joining becomes "a subscription" rather than an IT project (https://internationaldataspaces.org/standards-published-adoption-under-way-network-growing-idsas-2026-in-review/). EDC-V (multi-tenant) exists for that reason.
- **Gaia-X (REPORTED/OPINION):** long criticised as bureaucratic and "more PowerPoint than product" (Cloudflight; ITPro; berthub.eu). By 2026 it claims to be in delivery. OPINION (not verified here): Catena-X's growth is driven by the automotive OEMs that founded it pulling their suppliers in. That is an anchor-buyer forcing function, and the report's own phrase is "peer-driven expansion".
- **Lesson (OPINION):** "every participant installs a connector" **does not work for SMEs** unless the connector arrives *inside software they already run*, or a provider hosts it. **This is the one structural point in Bridger's favour:** in Bridger the connector rides inside the pharmacy host, which the pharmacy installs anyway. Dataspaces lack that.

---

## 4. The conditions that decide driver vs wire protocol vs hub

| Condition | Favours **driver/capability** | Favours **wire protocol** | Favours **hub** | Evidence |
|---|---|---|---|---|
| **Hosts vs counterparties** | Few dominant hosts, many counterparties wanting reach (Windows, Terraform, K8s, Shopify) | Several hosts *and* a concentrated, organised counterparty side (FEDIFAR, PHAGRO, CSRP) | Both sides many and fragmented (banks × accounting packages; SaaS × warehouses) | §1.1–1.6, §2.2, §1.9 |
| **Heterogeneity of the domain** | Semantics differ per counterparty (cloud APIs, storage arrays) | Semantics homogeneous, backends differ (printing, ordering, e-invoicing, payments initiation) | Either; the hub absorbs it | §1.1, §1.2, §2.1, §2.2 |
| **Who has distribution** | The host, before the counterparties arrive | Nobody needs it: every host implements the standard as a feature | The hub (it *is* the distribution) | every win in §1 had the host first; note 03 §3 |
| **Who pays / why the counterparty writes code** | Counterparty earns from the host's users (PSPs per transaction, cloud/infra vendors for sales) | The side that saves money funds the standard (wholesalers in FR/DE/ES; regulators) | The users pay the hub (subscription or per call) | §1.5 (source vendors don't write connectors), §1.6, §2.2 |
| **Must code run at the edge?** | Yes, physically (block storage, device I/O, local creds, air-gap) | No; a request/response over the network suffices | No | §1.2, §1.4a (company MCP servers 91% remote) |
| **Security of third-party code at the edge** | Tolerated only with host-owned signing and certification (Shopify approval, Terraform GPG, WHCP) and eventually pushed out (printers) | Not an issue: no foreign code runs at the edge | Concentrated in the hub | §1.1, §1.6, §2.1 |
| **Contract governance** | Host owner (HashiCorp, Microsoft, Shopify, CNCF) | Neutral body of the counterparties plus users (FEDIFAR, CSRP, PHAGRO/DAV/ADAS, OpenPeppol) | The hub operator (proprietary) | §1, §2.2, §3.1 |
| **Regulator role** | Usually none | Often decisive (Cures Act, PSD2/CMA, Peppol mandates); not needed when the counterparties self-organise (FEDICOM, PharmaML) | Regulators tend to *convert* hubs into regulated intermediaries rather than remove them | §1.8, §2.3, §3.1 |
| **SME participants must operate infrastructure?** | Fails unless bundled in an app they run | Fine if the protocol is built into the software they already use | Fine | §3.4, §3.1 |

**Rule of thumb (OPINION):** counterparties write installable code only when (host distribution) × (revenue per user from being there) is greater than the cost of building and maintaining the code, *and* the code genuinely has to run at the edge. When the domain is homogeneous and the counterparties can coordinate, they prefer to implement the server side of a wire protocol once.

---

## 5. Applied to Morocco (pharmacies ↔ wholesalers, CNSS), 2027

Facts used (from notes 01, 02, 13): about 14,134 pharmacies; **66 wholesalers, 6 groups with more than 84% share, largest 24.1%** (Conseil de la concurrence, Avis A/6/25); wholesaler body **GPDP**; no ordering standard or public wholesaler API; channels are portals (Soremed, Sophadim), phone (UGP: 20,000 orders and 20,000 calls per day) and proprietary networks (Sobrus 5–7k pharmacies; PharmaLien 10k listed, 4k connected daily, 15 wholesalers; Blink about 4k), all **UNVERIFIABLE company claims**. The regulator *recommends* "interconnexion systémique" but mandates nothing. CNSS FSE homologates *the editor's software*. CRPOS asked for LGO homologation, citing data monetisation by vendors (Mar 2026).

### 5.1 Which conditions are met

| Condition | Morocco 2027 | Points to |
|---|---|---|
| Hosts vs counterparties | Several LGO hosts (Sobrus, Sophatel/Winpharm, Blink, others); counterparties **concentrated** (6 groups, 84%) | **Wire protocol** (FEDICOM/PharmaML structure) |
| Domain heterogeneity | Ordering semantics homogeneous (proved by three EU standards); backends: a few ERPs (Sobrus Supply, Sophatel Sarphix, Ordavia, in-house) | **Wire protocol**; adapters only for the transition |
| Distribution | Held by **the hubs** (Sobrus, PharmaLien, Blink). Apotheka (Bridger's host) has none | **Hub today**. A driver model is impossible until the host has users |
| Who pays | Wholesalers save on phone order intake (UGP's 20,000 calls/day). Pharmacies are price-sensitive. Hubs monetise data (per CRPOS) | Wholesaler-funded **standard**, if they can be convinced |
| Need for edge execution | Ordering: no. Local stock and data: yes, but that is the *host's* job, not the counterparty's code | **Not** the driver model |
| Edge-code security | Running 66 wholesalers' code in 14k pharmacies adds a liability nobody asked for; law 09-08 liability follows the signer | **Against** the driver model |
| Governance | GPDP exists but has taken no public position on digital ordering; CNOP/CRPOS want homologation | A neutral steward is *available*, which helps a standard |
| Regulator | Conseil de la concurrence recommends interconnection; CNSS homologates software for FSE; DGI e-invoicing not yet specified | A regulator **hook** exists but there is no mandate |

### 5.2 What that predicts (OPINION)

- **"Wholesalers ship signed capabilities into pharmacies"** fails four of the eight conditions and matches the pattern Spain abolished in 2001. Prediction: **wholesalers will not write capabilities for Apotheka.** Even CMI, with per-transaction revenue and global hosts, took years to publish its own modules (2026), and agencies wrote them first. A wholesaler with no revenue per Apotheka user will not.
- **A PharmaML-style wire protocol** fits the structure (concentrated counterparties, homogeneous semantics, several hosts, wholesaler payer). Its weakness in Morocco is that **nobody is convening it**: GPDP is silent, and the incumbents profit from proprietary networks.
- **The hubs (Sobrus/Blink/PharmaLien)** win by default in 2027 because they hold distribution and already connect wholesalers. Their weakness is the one CRPOS named (data monetisation, lock-in) and the competition authority's concern with concentration. This opening is political and regulatory, not technical.

### 5.3 Is "contract + installable adapters + direct data path + central trust registry" better than (a) PharmaML-style or (b) a hub?

- **vs (b) hub:** yes on the merits (data stays with the pharmacy, no rent on every order, aligned with CRPOS's and the Conseil de la concurrence's concerns). Precedent shows hubs are displaced only by a **mandate** (open banking) or an **organised counterparty side** (FEDIFAR, CSRP). Without one of those, the merit does not convert into adoption.
- **vs (a) PharmaML-style:** the Bridger design *is* a PharmaML-style protocol **if** it is reframed as follows:
  1. **The contract is the wire standard.** Wholesalers (or their ERP vendors) **serve `wholesaler.ordering@1` natively**, as Stripe and GitHub do for MCP and as CockroachDB does with Postgres' wire protocol. This should be the *primary* path, not the exception.
  2. **Installable adapters are Bridger's transition tool, not a counterparty market.** Bridger (or an agent under Bridger's conformance suite) writes adapters for wholesalers that have no API: portal automation *with* the wholesaler's consent, and PDF/BL parsing (note 13's `wholesaler.documents@1`). They run inside the host, are signed by Bridger (co-signed by the wholesaler where they write), and are retired when the wholesaler serves the contract natively. This is the Terraform "official provider" pattern: the host owner writes the implementations that matter, and partners join later.
  3. **The registry is a supplier directory plus keys plus certification** (PharmaML's central referential, Peppol's SML/SMP, X-Road's central services). It is not an app store. N-of-M signatures and kill switches are good engineering, but no precedent shows them to be what drives adoption. Certification and revocation by a **trusted body** matters more than the cryptography.
  4. **Any LGO can implement the client, including Sobrus and Sophatel.** Otherwise the protocol is just another proprietary network with better engineering. The biggest possible win is an **incumbent hosting the contract** (as all seven French LGOs host PharmaML).

### 5.4 What must be true for it to win (OPINION, ranked)

1. **At least one top-six wholesaler group (or GPDP) adopts the contract as its own interface** and pays for its server side. This is the PharmaML/FEDICOM/MSV3 condition. Without it, the model is a nicer scraper.
2. **The host has distribution.** Apotheka needs a meaningful installed base (hundreds to low thousands of pharmacies) before any counterparty writes or co-signs anything. Every win in §1 had the host first.
3. **The contract is open and stewarded neutrally** (GPDP + CNOP/FNSPM + an LGO-vendor seat), so incumbents can adopt it without handing Bridger control. The startup's business is the best host and the conformance and registry operation, not ownership of the standard.
4. **A forcing function:** the Conseil de la concurrence's interconnection recommendation turned into a condition; CNSS FSE homologation (CNOPS→CNSS about Feb 2027) as the regulated contract that every LGO must implement anyway; DGI e-invoicing (wholesaler invoices) once specified.
5. **Counterparty incentive spelled out:** fewer phone orders, a channel not owned by a competing pharmacy-software vendor, and order data that is not resold.
6. **For `cnss.fse`:** the payer certifies one implementation (Bridger's, inside Bridger's host). The "anyone can ship an implementation" idea does not apply to a regulated payer, as SMART on FHIR shows: the mandate and registration sit with the regulator and the EHR.

### 5.5 Where the model is genuinely strong (OPINION)
- **Contract + conformance suite + registry + revocation** is the common core of every success studied (Terraform registry signing, Shopify payments approval, Peppol certification, PharmaML certification and central referential, X-Road central services, SMART revocation within 1 h).
- **Supporting both branches (installed adapter, or natively served contract)** matches how MCP and databases actually evolved. It is the right design *if* the served branch is primary.
- **The connector rides inside a host the SME already runs.** This is the precise reason dataspaces stall (§3.4) and Peppol re-centralised into access points, and Bridger's design avoids it.
- **Local data and no hub in the data path** answers a real, documented grievance (CRPOS on data monetisation).
- **Agent-written adapters against a strict conformance suite** fit the transition and long-tail role (note 13), where the market has no other answer except hubs.

### 5.6 Where it is weak (OPINION)
- **No distribution and no convener.** Neither the host (Apotheka) nor the contract (`wholesaler.ordering@1`) has an installed base or an institutional sponsor.
- **It asks counterparties to do work that every precedent shows they only do for a host with users and revenue.** Source vendors don't write Airbyte connectors; banks don't write Xero connectors; wholesalers did not write pharmacy code in Spain after 2001.
- **Edge execution of counterparty code is the very thing hosts are retreating from** (Windows printers, 2026–2027). Counterparties that implement a contract themselves overwhelmingly serve it (MCP: 91% of company publishers are remote-only).
- **The trust machinery is ahead of the trust relationships.** N-of-M signatures do not substitute for a wholesaler's commercial agreement or a regulator's homologation.

---

## Gaps and caveats
- MCP registry counts are snapshots from a paginated API and secondary analyses. No official MCP count was found.
- The Terraform tier split is from the registry API on 2026-12-06. Download counts are lifetime totals.
- No count found for Epic Connection Hub apps, Peppol access points (official list not fetched), or OpenTofu providers.
- Moroccan market-share and network-size figures are company claims (notes 01, 02).
- The CMI GitHub org is linked to cmi.co.ma by its profile (website and email) but is not a GitHub-verified organisation. I did not find a CMI page that links back to it.
- USB class drivers, Shopify carriers and EDI→Peppol are argued from general knowledge, not freshly verified.
