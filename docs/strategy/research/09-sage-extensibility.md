# 09 — Sage X3 and Sage 100 (FR/MA) extensibility fact matrix

Researched 2026-12-06. Rubric for every dimension: 2 strong, 1 partial, 0 weak, ? unknown.

Labels:
- **VERIFIED**: I read the official Sage page (online-help.sagex3.com, or an official Sage announcement on communityhub.sage.com).
- **REPORTED**: the source is a forum, a partner or third-party blog, or an official page I saw only as a search-engine excerpt. developer.sage.com and sage.com returned HTTP 403 to the fetcher, so their content is REPORTED (excerpt).
- **UNKNOWN**: I found no source.

Access note: Sage is moving the X3 V12 developer help from online-help.sagex3.com to developer.sage.com/x3/docs/latest/... For example, the folder-validation and quick-upgrade-guide pages now show "This page has moved". I could not fetch those new pages.

---

## Sage X3 (Sage X3 V12; 2026 R1 = 12.0.39)

**D1 Unit of extension and its declaration — score 0**
There is no packaged unit. A customization is a set of dictionary objects (tables, screens, windows, actions, classes, scripts) tagged with an **activity code**.
- Codes starting with X are for verticals: partner add-ons with an ID assigned by Sage. Codes starting with Y or Z are for custom developments. Codes A–V are standard. ([GESACV v12](https://online-help.sagex3.com/erp/12/en-us/Content/FCT/GESACV.htm), VERIFIED)
- A code can depend on another code, but the only dependency types are None, Reverse, Sizing (1–9) and Formula. There are no versions, and there is no way to declare services an extension provides or requires. (same page, VERIFIED)
- Delivery is a patch file `P_nnnn_vvv.dat` carrying dictionary elements. ([PATCH v12](https://online-help.sagex3.com/erp/12/en-us/Content/FCT/PATCH.htm), VERIFIED)
- On the GraphQL side ("X3 Services"), custom packages are declared in GESAPACK and can extend standard packages, which cannot be modified. Sage recommends linking them to an activity code. Version contracts are not documented. ([Sage community blog](https://communityhub.sage.com/sage-global-solutions/sage_x3/b/sage-x3-support-insights-ame/posts/x3-graphql-extensibility), REPORTED; [developer.sage.com packages](https://developer.sage.com/x3/x3-builder/developing-api/graphql-api/packages), REPORTED excerpt)

**D2 Install / uninstall / upgrade at runtime — score 0**
- Patch integration "modifies the dictionary and the folder databases". Sage suggests running it "at night after the backup and before the restarting the live environment". ([PATCH v12](https://online-help.sagex3.com/erp/12/en-us/Content/FCT/PATCH.htm), VERIFIED)
- Changing an activity code requires "a revalidation of the folder". ([GESACV](https://online-help.sagex3.com/erp/12/en-us/Content/FCT/GESACV.htm), VERIFIED)
- Revalidation runs in mono-connection mode. It "is only possible if no user is currently connected, otherwise the revalidation fails". ([folder validation, older help, search excerpt](https://online-help.sagex3.com/erp/11/en-US/V7DEV/administration-reference_folder-validation.html), REPORTED)
- Easy Update can be scheduled, and it may require updating Syracuse and the X3 runtime first. ([Cumulative patching](https://online-help.sagex3.com/erp/12/howtoguides/en-US/technical/cumulativepatching/Content/Cumulative%20patching/Cumulative%20patching.htm), VERIFIED)

**D3 Removal safety — score 0**
- When an activity code is inactive, its screens, tables and fields "can no longer be accessed and are not displayed". The help does not say what happens to the data or to dependents. ([GESACV](https://online-help.sagex3.com/erp/12/en-us/Content/FCT/GESACV.htm), VERIFIED)
- Specific developments that are not protected by an X/Y/Z code are lost: "any revalidation of the folder will lead to them being lost". ([INTRO_DEV](https://online-help.sagex3.com/erp/12/en-us/Content/FCT/INTRO_DEV.htm), VERIFIED)
- Dependencies can be traced by hand with the Activity Code Search utility. ([Sage blog](https://communityhub.sage.com/sage-global-solutions/sage_x3/b/sageerp_x3_product_support_blog/posts/traveling-the-activity-code-dependency-trail-how-to-find-activity-codes-that-depend-on-other-activity-codes), REPORTED)
- I found no documented draining of in-flight work.

**D4 Isolation and permissions — score 0**
- Specific 4GL code runs in the standard process and "conserves the environment of the standard program". ([GESAPE](https://online-help.sagex3.com/erp/12/en-us/Content/FCT/GESAPE.htm), VERIFIED)
- 4GL has `Execsql`, which runs arbitrary SQL against the X3 database; the help's own example is `drop table`. ([4gl_execsql](https://online-help.sagex3.com/erp/12/en-us/Content/V7DEV/4gl_execsql.html), REPORTED excerpt of official help)
- I found no per-extension capability model. The only restriction is the cloud **consistency control** tool. It flags changes to standard or supervisor objects and naming outside the X–Z range, but it is a checker, not a sandbox. ([consistency controls](https://online-help.sagex3.com/erp/11/en-US/V7DEV/administration-reference_supervisor-vertical-consistency-controls.html), VERIFIED)

**D5 Extension-point model — score 2**
- Standard scripts expose **entry points**, marked `GPOINT` in the code. A specific script (TRTSPE) attached to a standard script (TRTSTD) starts with `$ACTION` and branches on `ACTION`. Several implementations per standard script are run in Order sequence, and an implementation can be enabled or disabled through its activity code. ([GESAPE](https://online-help.sagex3.com/erp/12/en-us/Content/FCT/GESAPE.htm), VERIFIED)
- Setting `GPE=1` replaces the standard action. ([search excerpt of GESAPE help](https://online-help.sagex3.com/erp/11/en-US/FCT/GESAPE.htm), REPORTED)
- Developers also get screens, objects, windows, actions and classes in the dictionary, and GraphQL packages through X3 Builder.
- The standard dictionary *can* be modified on-premises. The consistency tool counts this as a fatal error for cloud. (consistency controls, VERIFIED)

**D6 Upgrade safety — score 1**
- Elements tagged with X/Y/Z codes are "non standard and therefore not affected by a standard patch". ([GESACV](https://online-help.sagex3.com/erp/12/en-us/Content/FCT/GESACV.htm), VERIFIED) That is a protection against overwrite, not an API stability contract.
- Upgrades to a new major version use folder-upgrade or migration procedures and may need custom "specific upgrade procedures". ([folder upgrade](https://online-help.sagex3.com/erp/11/en-US/V7DEV/getting-started_upgrade-of-a-folder_v11&v12.html), [specific upgrade procedure](https://online-help.sagex3.com/erp/12/en-us/Content/V7DEV/getting-started_writing-specific-upgrade-procedure_v11&12.html), REPORTED excerpts)
- Sage support's own "Upgrade Survival Guide" lists specific developments, entry points ("user exits") and web services as components that often break. Forum users say an upgrade with unmarked customization "is bound to fail". ([Survival guide](https://communityhub.sage.com/sage-global-solutions/sage_x3/b/sageerp_x3_product_support_blog/posts/sage-x3-upgrade-survival-guide), REPORTED)
- V12 ships two releases a year, each maintained for 24 months. ([Apogea](https://www.apogea.fr/sage-x3-v12-son-histoire-et-ses-nouveautes/), REPORTED)

**D7 Verification before customers — score 1**
- **Sage Marketplace security requirements** (dated 2021-02-23) ask for vulnerability scanning, penetration tests and TLS. ([developer.sage.com/marketplace-security](https://developer.sage.com/marketplace-security), REPORTED excerpt)
- A "Sage Certified Solution" programme for X3 add-ons, testing data integrity, existed in 2014–2016. ([GlobeNewswire 2014](https://www.globenewswire.com/news-release/2014/10/27/1157532/0/en/New-Sage-Certification-Programs-Increase-Revenue-Opportunities-and-Business-Partner-Confidence-for-Sage-ERP-X3-Developers.html), REPORTED) I could not confirm it is still active.
- The consistency control tool gives a self-check for cloud compatibility. (VERIFIED)
- I found no code signing.

**D8 Failure containment — score ?**
- No official statement. Sage support posts describe one Syracuse "nanny" process that manages child processes, and "Fatal error" session losses. ([Sage UK support](https://communityhub.sage.com/sage-global-solutions/sage_x3/b/sage-x3-uk-support-insights/posts/user-sessions-unexpectedly-timeout-or-gives-fatal-error), REPORTED)
- Users report that orphaned sessions hold locks that slow everyone. ([forum](https://communityhub.sage.com/us/sage_x3/f/general-discussion/174596/session-closing-issues-in-sage-x3-v11-patch-17), REPORTED)
- I found nothing on how far a faulty specific script can spread.

**D9 Audit of extension lifecycle — score 1**
- Patch Inquiry (GESAPT) records, for each integration, a number, a date, an operator ("user code who installed the patches") and the maintenance number. ([GESAPT v12](https://online-help.sagex3.com/erp/12/en-us/Content/FCT/GESAPT.htm), VERIFIED)
- Patch integration writes a log file per folder. (PATCH, VERIFIED) Cumulative updates are traced in GESAUPD. (Cumulative patching, VERIFIED)
- I found no audit of in-place script edits or activity-code toggles.

**D10 Cross-organization exchange — score 1 (hub)**
- I found no native peer-to-peer exchange between instances.
- For French e-invoicing, Sage's platform is built on **Sage Network**, which Sage says is immatriculée/certified by the DGFiP. Sage says the platform is integrated free into the latest versions of its products. ([sage.com/fr-fr e-facture](https://www.sage.com/fr-fr/produits/sage-e-facture/), REPORTED excerpt)
- 2026 R1 adds e-invoicing compliance. ([Parthena](https://www.parthena.com/fr/blog/sage-x3-release-1-2026/), REPORTED)
- EDI goes through ISVs such as MAPADOC. (REPORTED)

**D11 On-premise / offline — score 2**
- Sage says X3 supports "private cloud and on-premises". ([sage.com X3](https://sage.com/en-us/products/sage-x3/), REPORTED excerpt)
- On-premises and hosted deployments use a perpetual licence. ([Sage blog](https://www.sage.com/en-us/blog/choosing-right-erp-deployment/), REPORTED)
- Since Nov 2025 Sage has also offered a fully managed next-gen cloud: UK, US and DE first, France next. ([Sage press release](https://www.sage.com/investors/investor-downloads/press-releases/2025/11/sage-launches-next-gen-sage-x3/), REPORTED excerpt)
- Whether an on-premises install needs an online licence check: UNKNOWN.

**D12 Ecosystem — score 1**
- Sage has an office in Casablanca (Tour Crystal 1). ([sage.com/fr-ma contact](https://www.sage.com/fr-ma/a-propos/contact/), REPORTED excerpt)
- At least six Moroccan integrators sell X3 alongside Sage 100: Prodware Maroc, Alias, Thales Informatique, Softpartner, Delta Cloud, Magiscom. ([erpresearch](https://www.erpresearch.com/sage-partners/prodware-maroc), [softpartner.ma](https://softpartner.ma/solutions/sage), REPORTED)
- Sage Marketplace lists X3 ISVs. Counts of X3 partners, add-ons and users: UNKNOWN.
- The IDC/Sage 2025 partner study surveyed 2,009 resellers. That is a sample, not a partner count. (REPORTED)

**D13 Cost and skill — score 1**
- Skills: proprietary 4GL (L4G/Adonix) for specifics; TypeScript for X3 Builder pages and client functions; GraphQL. (developer.sage.com excerpt, REPORTED)
- French freelance 4GL rates seen on Malt are 600–750 €/day. That is a tiny sample. ([Malt](https://www.malt.fr/profile/henribergeret), REPORTED)
- AI: Sage Copilot (June 2025) is for end users. X3 Builder gained "AI-assisted capabilities" for partners in Feb 2026, aimed at configuration, not 4GL. ([Sage PR Feb 2026](https://www.sage.com/en-us/news/press-releases/2026/02/sage-x3-brings-real-time-ai-driven-intelligence-to-help-mid-sized-businesses-act-faster/), REPORTED excerpt)
- Sage Agent Builder and AI Gateway (Apr 2026) build Copilot/Marketplace agents and started on Intacct. ([Sage PR Apr 2026](https://www.sage.com/investors/investor-downloads/press-releases/2026/04/sage-expands-developer-platform-with-new-ai-tools-and-commercial-models/), REPORTED excerpt)
- I found no AI tool that writes 4GL.

---

## Sage 100 France / Maroc (Sage 100 Comptabilité, Gestion commerciale, Entreprise; latest 12.27)

**D1 Unit of extension and its declaration — score 0**
- There is no add-on unit or manifest. An extension is an **external program** (exe, VB/C#/.NET or WinDev) that references the **Objets Métiers** COM/ActiveX library. ([forum](https://communityhub.sage.com/fr/sage-100/f/partenaire-sage-100-la-communaute-des-developpeurs/253135/kit-sdk-complet-sage-100-pour-windev), REPORTED) Alternatively it reads SQL Server directly, or uses third-party REST wrappers.
- Users can also attach "programmes externes", including "script intégré", to documents. ([forum](https://communityhub.sage.com/fr/sage-100/f/partenaire-sage-100-la-communaute-des-developpeurs/271659/programme-externes/652642), REPORTED)
- The only version dependency is the Objets Métiers library version.

**D2 Install / uninstall / upgrade at runtime — score 1 (provisional)**
- The extension runs as a separate Windows process, so nothing is installed into Sage itself. I found no platform add-on lifecycle.
- A Sage version upgrade needs a database conversion through Maintenance > Traitement multi-dossiers. ([forum](https://communityhub.sage.com/fr/sage-100/f/discussion-generale/259273/passage-de-saari-v16-50-vers-sage-100c-v12), REPORTED)
- Whether an upgrade needs a restart or downtime: UNKNOWN.

**D3 Removal safety — score ?**
- No add-on registry exists, so removal is uninstalling an exe. What happens to the data it wrote, or to programs that depend on it, is not documented. (UNKNOWN)

**D4 Isolation and permissions — score 0**
- The external program is a full Windows process with Sage file credentials. It can also reach SQL Server directly.
- Objets Métiers apply business rules, and processes have been transactional by default since 7.20. ([forum](https://communityhub.sage.com/fr/sage-100/f/partenaire-sage-100-la-communaute-des-developpeurs/252390/a-quoi-sert-la-propriete-transactional-d-un-ipmdoctransformer), REPORTED)
- I found no per-extension capability limits.

**D5 Extension-point model — score 0**
- The closed Windows client exposes no in-process hooks that I could find. Extensions are limited to external programs launched from menus or documents, and to Objets Métiers read/write. (REPORTED, see D1)
- The base code cannot be modified.

**D6 Upgrade safety — score 1**
- A Sage answer marked "Verified Answer" on the developer forum says that code compiled against **Objets Métiers v12** stays compatible with later versions ("compatibilité ascendante"). Recompiling is needed only to use new features. ([forum](https://communityhub.sage.com/fr/sage-100/f/partenaire-sage-100-la-communaute-des-developpeurs/253238/retrocompatibilite-objets-metiers-100c-v12), REPORTED)
- Counter-evidence: Sage's own incident notice says SPC 2026.2 shipped without Objets Métiers 12.25 and "peut impacter l'utilisation de développements spécifiques". ([announcement](https://communityhub.sage.com/fr/sage-100/f/annonces/271445/incident-termine---spc---2026-2---objets-metiers-non-a-jour/651662), VERIFIED)
- Partners also report delaying 12.20 until the matching Objets Métiers release shipped. ([forum](https://communityhub.sage.com/fr/sage-100/f/discussion-generale/269097/objets-metiers-v12-20), REPORTED)

**D7 Verification before customers — score 0**
- I found no Sage 100 FR/MA certification of add-ons. Objets Métiers are free to download and the training is paid. ([forum](https://communityhub.sage.com/fr/sage-100/f/partenaire-sage-100-la-communaute-des-developpeurs/236275/tarifs-objets-metiers), REPORTED)
- The general Marketplace security requirements apply only to listed apps. (REPORTED)

**D8 Failure containment — score ?**
- An external process probably cannot crash the client, but no source confirms it. (UNKNOWN)

**D9 Audit of extension lifecycle — score ?**
- I found no extension audit. (UNKNOWN)

**D10 Cross-organization exchange — score 1 (hub)**
- France: the Sage Network–based plateforme agréée, integrated into the latest Sage versions. It is free up to 25 invoices a month until 2026-12-31. Receiving e-invoices became mandatory on 2026-09-01. ([sage.com/fr-fr](https://www.sage.com/fr-fr/dematerialisation/facture-electronique/), REPORTED excerpt)
- Morocco: the Gestion commerciale is "prête pour la facture électronique" (Factur-X). ([sage.com/fr-ma](https://www.sage.com/fr-ma/produits/sage-100/gestion-commerciale/), REPORTED excerpt)
- No peer-to-peer exchange.

**D11 On-premise / offline — score 1**
- Sage 100 is available on-premises (SQL Server Express installed by "Sage Serveur Express"; [install PDF 2023](https://communityhub.sage.com/cfs-file/__key/communityserver-discussions-components-files/739/Sage-100_5F00_Installer-Microsoft-Express-2017.pdf), REPORTED). It is also available as hosted SPC on Azure ([sage.com/fr-ma](https://www.sage.com/fr-ma/produits/sage-100/), REPORTED excerpt).
- It is sold by subscription only, with no perpetual licence ([forum](https://communityhub.sage.com/fr/sage-100/f/partenaire-sage-100-la-communaute-des-developpeurs/260702/conditions-et-offres-de-la-licence-perpetuelle-sage), REPORTED). Licences are verified via sageonline.fr ([incident](https://communityhub.sage.com/fr/sage-100/f/annonces/267543/incident-spc-termine---mise-a-jour-sur-la-verification-des-licences-sur-sageonline-fr), REPORTED).
- Whether it works offline: UNKNOWN.

**D12 Ecosystem — score 1**
- The Sage Maroc product page claims more than 43,000 Sage 100 customers. ([sage.com/fr-ma](https://www.sage.com/fr-ma/logiciels-comptabilite/), REPORTED excerpt, scope unclear)
- One blog says Morocco has more than 30 certified partners. ([Oasis Technocloud](https://oasistechnocloud.com/blog/sage-vs-odoo-maroc/), REPORTED, vendor-biased)
- Many Casablanca, Rabat and Tanger integrators sell it. (REPORTED)
- The developer ecosystem is thin: one FR developer forum and third-party REST wrappers.

**D13 Cost and skill — score 1**
- Mainstream languages: C#/VB.NET against COM, plus WinDev. ([forum](https://communityhub.sage.com/fr/sage-100/f/partenaire-sage-100-la-communaute-des-developpeurs/191297/quel-langage-pour-les-objets-metiers/478798), REPORTED)
- Documentation is sparse; developers report "no clear online documentation" of the object model. (REPORTED)
- I found no AI developer tooling for Sage 100.

---

## (a) Rigid vs flexible in 2026

**Sage X3.**
*Flexible:* X3 gives developers deep access to the code.
- Entry points into standard scripts, with ordering and full replacement (`GPE`).
- A full dictionary: tables, screens, objects, actions and classes.
- Direct SQL.
- GraphQL packages that extend standard ones without modifying them.

Developers can do almost anything on-premises. ([GESAPE](https://online-help.sagex3.com/erp/12/en-us/Content/FCT/GESAPE.htm), [execsql](https://online-help.sagex3.com/erp/12/en-us/Content/V7DEV/4gl_execsql.html))

*Rigid:* the lifecycle is the weak part.
- Deploying a customization means a patch integration and a folder revalidation with all users out.
- Activity codes are name-only flags with no versioned contract.
- There is no sandbox.
- Specifics that are not protected are lost on revalidation. ([INTRO_DEV](https://online-help.sagex3.com/erp/12/en-us/Content/FCT/INTRO_DEV.htm))
- Upgrades remain projects. ([Survival guide](https://communityhub.sage.com/sage-global-solutions/sage_x3/b/sageerp_x3_product_support_blog/posts/sage-x3-upgrade-survival-guide))

Cloud compatibility is enforced only by an after-the-fact checker. ([consistency controls](https://online-help.sagex3.com/erp/11/en-US/V7DEV/administration-reference_supervisor-vertical-consistency-controls.html))

**Sage 100 FR/MA.**
*Flexible:*
- Any .NET or COM-capable language can drive the business objects from outside, with transactional, rule-checked writes.
- Since v12 Sage promises upward compatibility of compiled Objets Métiers code.

*Rigid:*
- There is no in-application extension model, add-on manifest, lifecycle, isolation or certification.
- The extension must live outside the closed Windows client.
- Each Sage release can strand specific developments until the matching Objets Métiers ships, as Sage's own SPC 2026.2 incident shows.

## (b) Sage Intacct (for completeness)

Intacct is multi-tenant cloud only and has two layers:
- **Customization Services**: custom fields, reports, Smart Rules.
- **Platform Services**: custom objects, triggers, pages, applications/packages, workflows.

Sage recommends that partners ship "managed applications". ([Intacct help](https://www.intacct.com/ia/docs/en_GB/help_action/More/Customization_and_Platform_Services/customization-services-vs-platform-services.htm), VERIFIED; [developer.intacct.com](https://developer.intacct.com/platform-services/), REPORTED excerpt)

Intacct was the first product in the AI Gateway (MCP server, read-only) and Agent Builder programme. ([sage.com AI Gateway](https://www.sage.com/en-au/sage-business-cloud/intacct/platform/ai-gateway/), REPORTED excerpt)

## (c) Notable 2025–2026 news

**Sage X3**
- **V11** reached end of maintenance on 2024-04-01. ([X3 Consulting](https://x3consulting.com/end-of-maintenance-for-sage-x3-v11/), REPORTED)
- **V12** ships two releases a year, each maintained 24 months. The current release is 2026 R1 (12.0.39). It adds e-invoicing compliance and extends Copilot. The 2026 R2 plans (agents, AI dashboards) are cloud-first. ([Apogea](https://www.apogea.fr/sage-x3-v12-son-histoire-et-ses-nouveautes/), [Arcanes](https://www.arcanes.info/2026/06/26/nouveautes-sage-x3-2026-r1/), REPORTED)
- **Sage Copilot in X3**: June 2025. ([Sage newsroom](https://www.sage.com/en-gb/company/digital-newsroom/2025/06/04/sage-copilot-comes-to-sage-x3-powering-high-performance-for-manufacturing-and-distribution-worldwide/), REPORTED excerpt)
- **Next-gen X3**, fully managed by Sage: Nov 2025. UK, US and DE first; France, Canada and South Africa next. (REPORTED excerpt)
- **X3 Builder AI assistance**: Feb 2026. (REPORTED excerpt)

**Sage platform**
- **Sage AI Developer Solutions** (Nov 2025), then **Agent Builder and AI Gateway** (Apr 2026), which let partners "design, test and certify" agents for Copilot and Marketplace. (REPORTED excerpt)

**Sage 100**
- **12.27** released on 2026-08-24 (hosted/SPC) and 2026-08-27 (on-premises), with Objets Métiers at 12.25. ([fr-kb compatibility sheet via search](https://fr-kb.sage.com/portal/app/portlets/results/viewdocument.jsp?solutionid=230113100921560), REPORTED)
- The **SPC 2026.2** incident (missing Objets Métiers) was fixed in 2026.2.1. (VERIFIED)

**French e-invoicing**
- Receiving e-invoices has been mandatory since 2026-09-01.
- Sage says its Sage Network–based platform is a registered plateforme agréée. Sage Network holds the "PDP Ready" label from Infocert.
- I did not check the official DGFiP list. (REPORTED)

---

## Final table

| Dim | Sage X3 | Sage 100 (FR/MA) |
|---|---|---|
| D1 Unit & declaration | 0 · activity codes, name-only · VERIFIED | 0 · external exe + COM · REPORTED |
| D2 Install/upgrade live | 0 · revalidation, users out · VERIFIED | 1 · external process, no lifecycle · REPORTED |
| D3 Removal safety | 0 · undocumented data fate · VERIFIED | ? · no registry, undocumented · UNKNOWN |
| D4 Isolation | 0 · same runtime, Execsql · VERIFIED | 0 · full process, SQL reach · REPORTED |
| D5 Extension points | 2 · entry points, replace standard · VERIFIED | 0 · no in-app hooks · REPORTED |
| D6 Upgrade safety | 1 · X/Y/Z protected, upgrades rework · VERIFIED | 1 · OM v12 upward-compatible, lag incidents · VERIFIED |
| D7 Verification | 1 · Marketplace security reqs only · REPORTED | 0 · no certification found · REPORTED |
| D8 Failure containment | ? · undocumented, lock spillover · REPORTED | ? · undocumented · UNKNOWN |
| D9 Lifecycle audit | 1 · patch user+date logged · VERIFIED | ? · none found · UNKNOWN |
| D10 Cross-org | 1 · Sage Network hub · REPORTED | 1 · Sage Network PA hub · REPORTED |
| D11 On-prem/offline | 2 · on-prem perpetual available · REPORTED | 1 · on-prem, subscription licence check · REPORTED |
| D12 Ecosystem | 1 · MA integrators, counts unknown · REPORTED | 1 · large MA base, thin dev · REPORTED |
| D13 Cost & skill | 1 · niche 4GL, 600–750 €/d · REPORTED | 1 · C#/VB COM, sparse docs · REPORTED |
