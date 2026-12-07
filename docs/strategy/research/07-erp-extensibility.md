# 07 — ERP extensibility: sourced fact matrix (Odoo, SAP S/4HANA Cloud + BTP, Business Central, Salesforce, Frappe/ERPNext)

Researched 2026-12-06. Versions in scope: Odoo 18.0/19.0 (20.0 shipped Sept 2026), SAP S/4HANA Cloud Public Edition + BTP under the 2025 clean-core A–D model, Business Central v29 (2026 wave 2, AL runtime 18), Salesforce 2GP managed/unlocked packages + AgentExchange (formerly AppExchange), Frappe/ERPNext v15/v16.

**Labels.** VERIFIED = an official page was fetched and read and states the fact. REPORTED = a secondary source, or an official page seen only as a search excerpt. UNKNOWN = not found. Mixed cells give the label per claim.

**Fetch limits that lower some labels.** developer.salesforce.com returned 403 to every fetch, so Salesforce facts rest on Trailhead, salesforce.com and Architect pages. sap.com, help.sap.com and community.sap.com returned 403 or empty pages, so SAP facts rest on news.sap.com, pages.community.sap.com, learning.sap.com, SAP KBAs, SAP GitHub and the CAP/MTA docs. Several official SAP and Salesforce facts are therefore labelled REPORTED even though the underlying source is official. Odoo docs were read from the official docs source repo (github.com/odoo/documentation, branch 19.0). Frappe facts were partly read from the v16 source code.

**How to read this.** Section 1 is the compact matrix: one table per dimension, with one row per platform and the primary source in the row. Section 2 gives cross-platform observations relevant to a new plugin framework. Section 3 holds the rigid/flexible paragraphs, and section 4 the AI features. Appendices A–E carry the full per-platform sheets with every source URL. Those sheets are the detailed record behind each row.

---

## 1. Matrix

### D1 — Unit of extension, manifest, dependencies, provides/requires with versions

| Platform | Answer | Label | Primary source |
|---|---|---|---|
| Odoo | The unit is a **module**, declared by `__manifest__.py`. `depends` is a flat list of module names with no version ranges; `external_dependencies` covers pip packages and binaries. A module cannot declare services it provides or requires. | VERIFIED | https://www.odoo.com/documentation/19.0/developer/reference/backend/module.html |
| SAP | There are three units. Key-user objects travel in a **software collection**. ABAP Cloud code lives in **software components and packages**, moved by transports or gCTS. BTP apps are **MTAs** (`mta.yaml`) whose modules declare `provides`/`requires`, matched by name; no semver ranges were found. ABAP has no provides/requires manifest: dependency on SAP is implicit, through released objects. | VERIFIED (MTA version ranges: UNKNOWN) | https://sap.github.io/cloud-mta-build-tool/configuration/ ; https://pages.community.sap.com/topics/abap/abap-cloud-faq |
| Business Central | The unit is an **AL app (.app)**, declared by `app.json`. `dependencies` entries are `{id,name,publisher,version}`, where the version is a **minimum**. A dependency names an app; there is no "provides" field and no service-level contract. AL interfaces and events are code-level contracts compiled against symbols. | VERIFIED | https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-json-files |
| Salesforce | The unit is a **2GP managed or unlocked package**, declared in `sfdx-project.json`. Dependencies are whole package versions, with the keywords NEXT, LATEST and RELEASED. There are no service or interface declarations. | VERIFIED | https://trailhead.salesforce.com/content/learn/modules/second-generation-managed-packages/prepare-to-build-a-secondgeneration-managed-package |
| Frappe | The unit is an **app** (Python package plus `hooks.py`). `required_apps` names apps without versions. `pyproject.toml` `[tool.bench.frappe-dependencies]` declares only the framework range, which Frappe Cloud checks. There is no provides/requires concept. | VERIFIED | https://docs.frappe.io/framework/user/en/python-api/hooks ; https://docs.frappe.io/cloud/custom-apps/app-versioning/versioning |

### D2 — Install / uninstall / upgrade at runtime; restart/downtime; who

| Platform | Answer | Label | Primary source |
|---|---|---|---|
| Odoo | **On-prem:** an admin installs from the Apps menu or with `-i`/`-u`. New Python code on `addons_path` needs a server restart. **Odoo.sh:** every push restarts the server, and a module update makes the instance "temporarily unavailable". **Odoo Online:** "incompatible with custom modules or modules from the Odoo Apps Store"; only Studio and data-only modules run there. | VERIFIED (on-prem restart: REPORTED, forum) | https://www.odoo.com/documentation/19.0/administration/odoo_online.html ; https://www.odoo.com/documentation/19.0/administration/odoo_sh/getting_started/branches.html |
| SAP | Public Edition extensions move dev → test → prod as transports or software collections, handled by the customer or partner admin; no restart is described. SAP applies base upgrades twice a year (Feb/Aug) plus fortnightly hotfixes, in maintenance windows of about 24 h with transport locks. BTP apps deploy with `cf deploy` on the customer's own schedule. | VERIFIED (path); REPORTED (windows, locks) | https://learning.sap.com/courses/exploring-core-sap-cloud-implementation-tasks/using-developer-in-app-extensibility-in-sap-s-4hana-cloud-public-edition_a4defe1d-330c-49ed-98a9-511d380cfd87 |
| Business Central | Apps are installed, updated and uninstalled per environment at runtime with **no restart**, through the Admin Center, its API or the Extension Management page. Users may be asked to sign out and in again, so scheduling in an update window is recommended. Internal admins, delegated partner admins and holders of the EXTEND. MGT. - ADMIN permission set can do it. | VERIFIED | https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/administration/tenant-admin-center-manage-apps |
| Salesforce | A subscriber admin installs through the installer with **no downtime**. The ISV can **push upgrades** to subscriber orgs, a permission granted on request. Downgrades are not possible. The platform upgrades itself 3 times a year with about 5 minutes of maintenance. | VERIFIED | https://trailhead.salesforce.com/content/learn/modules/appexchange_app_updates/appexchange_app_updates_distribute |
| Frappe | Self-hosted: `bench get-app`, then `install-app`, then `migrate`, then **restart** of the gunicorn and RQ workers. Writes stop in maintenance mode; v16 allows reads during it. Frappe Cloud builds a new image and moves the site, with "some downtime". Shared benches update 21:00–05:00, usually in under a minute. | VERIFIED (Cloud window figures: REPORTED) | https://docs.frappe.io/framework/user/en/bench/bench-commands ; https://docs.frappe.io/cloud/in-place-updates |

### D3 — Removal safety (dependents, in-flight work, data)

| Platform | Answer | Label | Primary source |
|---|---|---|---|
| Odoo | Uninstall "also deletes their database records" and **cascades to dependent modules**. A dialog lists both before you confirm. In-flight requests and cron jobs: UNKNOWN. | VERIFIED / in-flight UNKNOWN | https://www.odoo.com/documentation/19.0/applications/general/apps_modules.html |
| SAP | Key-user objects **can't be deleted while usages exist**, and deletion can get stuck on hidden dependencies (see SCFD_LOG). The fate of stored data, in-flight work and partner add-on uninstall: UNKNOWN. | VERIFIED (usage block) / UNKNOWN | https://userapps.support.sap.com/sap/support/knowledge/en/3710368 |
| Business Central | Uninstall **cascades to dependents**, listed in a dialog. Data is **kept by default**. "Delete Extension Data" also deletes the dependents' data, can't be undone, and leaves point-in-time restore as the only recovery. Install, uninstall and upgrade run in one transaction that rolls back on error. Other users' running sessions: UNKNOWN. | VERIFIED / sessions UNKNOWN | https://learn.microsoft.com/en-us/dynamics365/business-central/ui-extensions-install-uninstall |
| Salesforce | Uninstall is **blocked while other components reference** the package. It deletes the package's components and data, with an optional export file kept for about 48 h. In-flight transactions: UNKNOWN. | REPORTED (official pages seen as excerpts) | https://developer.salesforce.com/docs/platform/appexchange-install-guide/guide/appexchange-install-postinstall.html |
| Frappe | `uninstall-app` **refuses while another app requires it** (unless `--force`), takes a backup, then **drops the app's DocTypes and tables**. Nothing drains queued jobs first. | VERIFIED (v16 source) | https://github.com/frappe/frappe/blob/version-16/frappe/installer.py |

### D4 — Isolation & permission/capability model for extension code

| Platform | Answer | Label | Primary source |
|---|---|---|---|
| Odoo | There is **no sandbox**. All modules share one process, registry and database. Access rights bind users, not code. `sudo()` "simply bypasses access rights checks", and raw SQL is available. There is no capability model. | VERIFIED | https://www.odoo.com/documentation/19.0/developer/reference/backend/security.html |
| SAP | ABAP Cloud code runs **in the same ABAP system** as SAP's code ("not an instance of SAP BTP ABAP Environment"). It is limited by a platform-wide **released-API allow-list**, enforced by the syntax check and ATC. There is no per-extension capability manifest. BTP side-by-side apps run in separate runtimes and call S/4 remotely. | VERIFIED (BTP communication arrangements: REPORTED) | https://pages.community.sap.com/topics/abap/abap-cloud-faq |
| Business Central | Extensions run in the **shared service tier and database**. Access follows the signed-in user's permissions intersected with license entitlements. Code can raise its own access with InherentPermissions, for its own objects only. The only per-app grant is **Allow HttpClient Requests**. There is no capability manifest. | VERIFIED ("unrestricted beyond user perms" is inference) | https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-inherent-permissions |
| Salesforce | The platform is multitenant with per-transaction **governor limits** (e.g. 100 SOQL / 150 DML). By default, Apex "has access to all objects and fields", and user mode is opt-in. The namespace isolates names. **Lightning Web Security** sandboxes JS per namespace. There is no package capability manifest. | VERIFIED | https://trailhead.salesforce.com/content/learn/modules/apex_basics_dotnet/execution_context |
| Frappe | Apps run **in-process with full `frappe.db`/SQL**. Roles govern users and API calls, not app code. Only UI-created Server Scripts are sandboxed (RestrictedPython), and they are off by default since v15. | VERIFIED | https://docs.frappe.io/framework/user/en/desk/scripting/server-script |

### D5 — Extension-point model; can base code be modified?

| Platform | Answer | Label | Primary source |
|---|---|---|---|
| Odoo | Behaviour changes through `_inherit` in-place extension (override any method plus `super()`), `_inherits`, xpath view inheritance, XML-ID overrides and OWL patching. Python monkey-patching is possible. In effect, a module can change nearly any base behaviour. | VERIFIED (monkey-patch: REPORTED) | https://www.odoo.com/documentation/19.0/developer/reference/backend/orm.html |
| SAP | Behaviour changes only through **released** BAdIs, objects and extension points, custom fields and logic, and remote APIs and events. The clean-core levels are: A (released only), B (classic APIs), C (internal objects), D (modifications). Base code cannot be modified on Public Edition, where ABAP Cloud has been mandatory since 2208. | VERIFIED | https://news.sap.com/2025/08/extend-sap-s4hana-cloud-right-way-clean-clear/ |
| Business Central | Extensions are additive: **events** (business, integration, isolated, external) plus table, page and permission set extensions and interfaces. Base code cannot be edited online; only Embed ISVs can ship a modified Base App, and on-prem can customize the base. | VERIFIED | https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-events-in-al |
| Salesforce | Extensions are metadata: objects and fields, Apex triggers, Flows, LWC, Platform Events, custom metadata. A package **cannot change platform code**. | VERIFIED (type list: REPORTED) | https://trailhead.salesforce.com/content/learn/modules/sf_releases/sf_releases_start |
| Frappe | Behaviour changes through `doc_events`, `override_whitelisted_methods`, `override_doctype_class` (full replacement, which warns when two apps override the same class), `extend_doctype_class` (v16 mixins), and fixtures with Custom Fields and Property Setters. Monkey-patching is common. | VERIFIED (monkey-patch common: REPORTED) | https://docs.frappe.io/framework/user/en/python-api/hooks |

### D6 — Upgrade safety across base versions

| Platform | Answer | Label | Primary source |
|---|---|---|---|
| Odoo | One major version ships a year: 18.0 in Oct 2024, 19.0 in Sep 2025, 20.0 in Sep 2026. Each gets 3 years of support. A DB with custom modules "cannot be upgraded until a version of your custom modules is available for the target version", and porting is "the responsibility of the maintainer". There is **effectively a port every major**. | VERIFIED | https://www.odoo.com/documentation/19.0/administration/upgrade.html ; https://www.odoo.com/documentation/19.0/administration/standard_extended_support.html |
| SAP | Level-A extensions use interfaces "backed by formal stability contracts", so they are upgrade-stable by design. The Cloudification Repository lists released APIs and their successors. There are 2 majors a year plus fortnightly hotfixes. No breakage rate is published. | VERIFIED (cadence: REPORTED) | https://news.sap.com/2025/08/extend-sap-s4hana-cloud-right-way-clean-clear/ ; https://github.com/SAP/abap-atc-cr-cv-s4hc |
| Business Central | There are 2 majors a year (April and October). Breaking changes are announced **at least 1 year ahead**, and obsoleted code stays for at least 12 months. Microsoft auto-checks production PTEs before each major. Extensions that block an update "might be uninstalled automatically", and incompatible Marketplace apps can be delisted. Breakage rate: UNKNOWN. | VERIFIED / rate UNKNOWN | https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-deprecation-timeline |
| Salesforce | Each Apex class is **pinned to an API version**, and managed-package versioning keeps backward compatibility. Old API versions retire with at least 1 year's notice: 21–30 retired in Summer '25, and 31–40 retire in Summer '28. | REPORTED (official pages seen as excerpts) | https://developer.salesforce.com/docs/atlas.en-us.api_rest.meta/api_rest/api_rest_eol.htm |
| Frappe | Majors break apps. The v16 migration wiki has 33 change sections, 32 of which can affect apps. v14 reached EOL on 31 Jan 2026; v15 and v16 are planned to end in 2027 and 2029. | VERIFIED | https://github.com/frappe/frappe/wiki/Migrating-to-version-16 ; https://frappe.io/support-versions |

### D7 — Verification before reaching customers

| Platform | Answer | Label | Primary source |
|---|---|---|---|
| Odoo | There is **no signing and no mandatory review**: "We do not currently review every module published". The only automatic gate is a manifest scan. There is no test requirement. Odoo takes a 30% commission. | VERIFIED | https://apps.odoo.com/apps/faq |
| SAP | The ABAP Cloud syntax check blocks unreleased objects, and ATC runs clean-core checks. An SAP Store listing is **mandatory** for partner add-ons, while ICC certification is **optional** (about €3k a year). Signing and coverage requirements: UNKNOWN. | VERIFIED (fee: REPORTED) | https://pages.community.sap.com/topics/btp-abap-environment/faq-partners |
| Business Central | Marketplace technical validation is fully automated and requires: a CA **code-signing certificate**, affixes, AppSourceCop with no violations, compiling against every targeted release, and a breaking-change check against the previous version. **No tests or coverage are required.** PTEs bypass this. | VERIFIED | https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-checklist-submission |
| Salesforce | A version needs **≥75% Apex coverage** to be promoted to Released, and every trigger must be covered. The **security review** costs $999 per attempt and requires Code Analyzer reports. After that, an attestation per version and a re-review about once a year. | VERIFIED | https://trailhead.salesforce.com/content/learn/modules/second-generation-managed-packages/discover-the-2gp-package-development-workflow ; https://trailhead.salesforce.com/content/learn/modules/isv_security_review/isv_security_review_submit |
| Frappe | There is no signing. Self-host installs any git repo. A Frappe Cloud Marketplace listing needs an open-source repo, a passing CI workflow and a **manual review**, and each release awaits approval. There is no coverage threshold. | VERIFIED | https://docs.frappe.io/cloud/marketplace/marketplace-guidelines |

### D8 — Failure containment

| Platform | Answer | Label | Primary source |
|---|---|---|---|
| Odoo | Everything shares one process and DB, so a faulty module can break the instance or corrupt other modules' data. Odoo.sh auto-reverts a failed deploy, which protects deploys only and is not runtime isolation. | VERIFIED (Odoo.sh revert); blast radius inferred from D4 docs | https://www.odoo.com/documentation/19.0/administration/odoo_sh/getting_started/branches.html |
| SAP | No official containment statement exists. In-app code shares the ABAP system; containment relies on work-process and transaction rollback plus the released-API restriction (inference). BTP apps fail independently of the ERP. | UNKNOWN (inference only) | https://pages.community.sap.com/topics/abap/abap-cloud-faq |
| Business Central | An error in a normal event subscriber "will cause the entire operation to fail", for example a posting. Isolated events are opt-in by the publisher. A failing extension "can cause scheduled environment updates to fail". | VERIFIED | https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-events-isolated |
| Salesforce | Governor limits contain runaway code and protect other tenants. Within one org, packages share a transaction, so one package's exception rolls back the save, including other packages' work. | VERIFIED (limits); REPORTED (cross-package rollback) | https://trailhead.salesforce.com/content/learn/modules/apex_database/apex_database_intro |
| Frappe | There is **no containment**: shared process, DB and hooks. One failing patch aborts `migrate` for the whole site. Frappe Cloud moves the site back to the old build if an update fails; in-place updates "can take your site down". | VERIFIED (import-error blast radius: inferred) | https://docs.frappe.io/cloud/in-place-updates |

### D9 — Audit of extension lifecycle (actor + time)

| Platform | Answer | Label | Primary source |
|---|---|---|---|
| Odoo | There is **no documented audit trail**. The 19.0 source only writes "User #N triggered module installation/uninstallation" to the server log file, and nothing for upgrade. Odoo.sh History shows commits, authors and platform events. | REPORTED (from source code) | https://github.com/odoo/odoo/blob/19.0/odoo/addons/base/models/ir_module.py |
| SAP | The Extensibility Inventory has a Change History for key-user objects, and gCTS imports have job history. Actor plus time for every install or upgrade: UNKNOWN. | VERIFIED (inventory) / UNKNOWN (actor) | https://userapps.support.sap.com/sap/support/knowledge/en/3792679 |
| Business Central | The Admin Center **Operations log** records app install, uninstall, update and hotfix, kept 180 days, with Purview for longer retention. Lifecycle telemetry goes to App Insights (LC0010, LC0016, …). Times are verified; a per-event actor field was not confirmed. | VERIFIED (events, time) / actor UNKNOWN | https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/administration/telemetry-extension-lifecycle-trace |
| Salesforce | **Setup Audit Trail** records Setup changes with user and date, kept 180 days. That package installs appear in it comes from a third-party source. | REPORTED | https://developer.salesforce.com/docs/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_setupaudittrail.htm |
| Frappe | Self-hosted keeps **current state only** (the Installed Applications DocType), with no history. Frappe Cloud's **Site Activity** records Install App, Uninstall App, Migrate and Update, with owner and timestamp. | VERIFIED (DocType source) | https://github.com/frappe/press/blob/develop/press/press/doctype/site_activity/site_activity.json |

### D10 — Third-party code in a customer instance; native cross-company exchange; hub vs P2P

| Platform | Answer | Label | Primary source |
|---|---|---|---|
| Odoo | Third-party modules: yes on Odoo.sh and on-prem, not on Online. Inter-company works only "within the same database" (multi-company). Cross-org documents go over **Peppol, with Odoo as the access point and SMP**, i.e. a hub/network. There is no native DB-to-DB peer-to-peer. | VERIFIED | https://www.odoo.com/documentation/19.0/applications/general/companies/multi_company.html ; https://www.odoo.com/documentation/19.0/applications/finance/accounting/customer_invoices/electronic_invoicing.html |
| SAP | Partner ABAP add-ons install into the customer's system, or partners offer multitenant SaaS, both sold through SAP Store. B2B exchange is **hub-based**: SAP Business Network plus Document and Reporting Compliance, including Peppol. No instance-to-instance P2P was found. | VERIFIED (P2P absence: UNKNOWN/not found) | https://news.sap.com/2026/02/business-networks-adhering-to-electronic-invoicing-standards/ |
| Business Central | Marketplace apps and PTEs run inside customer tenants. **Intercompany works across tenants and environments**: each side registers an Entra app with API.ReadWrite.All and the partners swap credentials, giving **peer-to-peer over the API with no hub**. It is scoped to related legal entities' IC documents and journals, not a general B2B network. | VERIFIED | https://learn.microsoft.com/en-us/dynamics365/business-central/intercompany-how-setup |
| Salesforce | ISV packages run inside customer orgs. **Salesforce to Salesforce retires in Spring '27** (Architect blog, 2026-11-20). The replacements are hub or central: Experience Cloud, Partner Connect (beta), the Connect cross-org adapter, Data Cloud One / Data 360 sharing, and MuleSoft. No native P2P remains. | VERIFIED | https://salesforce.com/blog/salesforce-to-salesforce-replacement-architecture |
| Frappe | Any git app installs into a customer site. Inter-company invoicing works only "in the same ERPNext site". **Event Streaming** (site-to-site) left core in v15, and its repo has been archived since 2023. Integration is REST or webhooks only. | VERIFIED | https://docs.frappe.io/erpnext/inter-company-invoices ; https://github.com/frappe/event_streaming |

### D11 — Offline / on-premise

| Platform | Answer | Label | Primary source |
|---|---|---|---|
| Odoo | Community (LGPL-3) is self-hostable with no licence check, so offline operation is inferred. Enterprise on-prem needs outbound access to `services.odoo.com` for the **weekly** check, so it is not designed to stay offline. | VERIFIED (Enterprise); Community offline REPORTED/inferred | https://www.odoo.com/documentation/19.0/administration/on_premise.html |
| SAP | Public Edition is SaaS only. On-prem and Private Edition exist, and SAP says "until 2040, there will always be at least one release of SAP S/4HANA in maintenance". Air-gapped operation: UNKNOWN. | VERIFIED (2040) / UNKNOWN (offline) | https://support.sap.com/en/release-upgrade-maintenance/maintenance-information/maintenance-strategy/s4hana-business-suite7.html |
| Business Central | On-prem is "In Support" under the Modern Lifecycle Policy; v29 is supported to 2028-04-06. Online-only features include the MCP server and Admin Center. Fully offline operation: UNKNOWN. | VERIFIED / offline UNKNOWN | https://learn.microsoft.com/en-us/lifecycle/products/dynamics-365-business-central-onpremises-modern-policy |
| Salesforce | There is **no on-prem** option: multitenant cloud only. (Mobile offline features are partial and were not checked.) | REPORTED (no explicit "no on-prem" statement found) | https://trailhead.salesforce.com/content/learn/modules/sf_releases/sf_releases_start |
| Frappe | Fully self-hostable: Framework is MIT, ERPNext GPL-3. No runtime dependency on a Frappe service. | VERIFIED (licences); offline REPORTED/inferred | https://github.com/frappe/erpnext |

### D12 — Ecosystem size (dated)

| Platform | Answer | Label | Primary source |
|---|---|---|---|
| Odoo | apps.odoo.com showed **70,668** listings for 19.0, 62,742 for 18.0 and 45,432 for 20.0 (2026-12-06; listings are duplicated across versions). The About page claims **28M users and 21,000+ partners** (undated, fetched 2026-12-06). | VERIFIED (as displayed; self-reported) | https://apps.odoo.com/apps/modules/browse?series=19.0 ; https://www.odoo.com/page/about-us |
| SAP | SAP Store has **3,000+ solutions** (2026 guide excerpt). SAP has **25K+ partners** (undated). No reliable count of ABAP developers exists. | REPORTED | https://www.sap.com/partners/succeed-on-sap-store-guide.html |
| Business Central | **About 4,000–6,500 BC apps** (partner guide, Aug 2025), or "6,000+" (2026, unsourced); **4,000+ partners** (undated). There is no official Microsoft figure. | REPORTED | https://www.cloudfronts.com/blog/d365-business-central/dealing-with-isv-extension-updates-in-business-central-a-practical-guide/ |
| Salesforce | Salesforce cites **"9,000+ vetted apps"** (partners page, live late 2026). AppExchange merged into **AgentExchange in Apr 2026**, and press reports 10,000+ apps. There were 13M+ installs by Mar 2025. Trailhead counts 151M+ badges and 1.48M certifications (2026). | VERIFIED (9,000+, badges, certs); REPORTED (merger counts) | https://www.salesforce.com/partners/ ; https://www.salesforce.com/news/stories/trailblazers-twentieth-anniversary/ |
| Frappe | Frappe Cloud Marketplace shows **408 apps**. On GitHub, ERPNext has 41.9k stars and about 968 contributors, and Frappe has 11.2k stars and about 1,104 contributors (2026-12-06). The partner count is UNKNOWN. | VERIFIED / partners UNKNOWN | https://cloud.frappe.io/marketplace |

### D13 — Cost & skill; typed contracts and AI generation

| Platform | Answer | Label | Primary source |
|---|---|---|---|
| Odoo | Python, XML and OWL/JS. Contracts are weakly typed (string model and field names, xpath), so errors appear at install or run time. Odoo offers a functional certification (Odoo 19 price shown as 360 CAD). Developer rates are about $70–200/h in Western Europe and $20–50/h offshore (vendor blogs). | VERIFIED (lang, cert); REPORTED (rates) | https://www.odoo.com/slides/odoo-19-functional-certification-502 |
| SAP | ABAP Cloud (RAP/CDS), CAP (Node/Java) and SAP Build low-code. Contracts are **strongly typed and machine-readable**: the released-API list is on GitHub, including an LLM-oriented format, and the syntax check plus ATC enforce it. The UK ABAP contract median was **£650 a day** (6 months to Sep 2025). | VERIFIED (lang, CR repo); REPORTED (rate) | https://github.com/SAP/abap-atc-cr-cv-s4hc ; https://www.itjobswatch.co.uk/contracts/england/abap%20consultant.do |
| Business Central | **AL** is statically typed and proprietary, written in VS Code. Code compiles against dependency symbols and runs through the CodeCop, AppSourceCop and PTECop analyzers. Publishing needs a CA certificate, affixes and an ID range. US contractor rates are about $45–65/h. | VERIFIED (tooling); REPORTED (rates) | https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-checklist-submission |
| Salesforce | **Apex** (typed, Java-like), LWC (JS) and Flow. Publishing needs 75% coverage, a $999 review and annual attestation. Platform Developer certification has release maintenance. Partner rates: UNKNOWN. | VERIFIED (lang, fees); UNKNOWN (rates) | https://trailhead.salesforce.com/content/learn/modules/isv_security_review/isv_security_review_submit |
| Frappe | Python and JS/Vue, with DocTypes as JSON. Hooks are **untyped string paths**, and there is no compiler-checked inter-app contract. Partners are "ERPNext-certified" (undefined). Rates: UNKNOWN. | VERIFIED (lang); UNKNOWN (rates) | https://docs.frappe.io/framework/user/en/python-api/hooks |

---

## 2. Cross-platform observations (for comparison with a new plugin framework)

Each point below is derived from the rows above; it adds no new claim.

1. **No platform lets an extension declare services it *provides* and *requires* with version ranges.** Odoo and Frappe use name-only lists. BC and Salesforce declare package-level minimum or pinned versions. SAP BTP MTAs have `provides`/`requires`, but they match by name with no semver ranges found (D1).
2. **No platform has a declared, admin-reviewed capability manifest for extension code.** The nearest equivalents are coarse:
   - SAP's global released-API allow-list, checked at compile time (D4).
   - BC's per-app outbound-HTTP toggle and InherentPermissions (D4).
   - Salesforce's per-transaction governor limits and per-namespace JS sandbox (Lightning Web Security) (D4).
   - Odoo and Frappe have none.
3. **Runtime isolation is absent or partial everywhere.** All five run extension code in the same process or transaction as the core and other extensions. One faulty extension can fail a shared operation (BC, Salesforce) or the whole instance (Odoo, Frappe) (D8).
4. **Zero-restart install exists only on the vendor-run SaaS platforms** (BC, Salesforce). The Python platforms (Odoo, Frappe) need a process restart for new code (D2).
5. **Removal semantics split three ways** (D3):
   - Cascade to dependents: Odoo, BC.
   - Block while dependents exist: Frappe, Salesforce, SAP key-user.
   - Data deleted on uninstall (Odoo, Frappe, Salesforce) versus kept by default (BC).
6. **Upgrade stability is bought by restriction** (D6):
   - SAP: a released-API contract.
   - Salesforce: per-class API-version pinning.
   - BC: one-year obsoletion notice plus compile checks against future releases.
   - The open platforms (Odoo, Frappe) break custom code every major.
7. **Cross-company exchange is hub-based or absent** (D10):
   - Salesforce is retiring its only native org-to-org feature (S2S, Spring '27).
   - SAP and Odoo route through networks (Business Network, Peppol access points).
   - Frappe dropped Event Streaming.
   - BC Intercompany is the only native peer-to-peer, instance-to-instance link found, and it is limited to related legal entities.
8. **Verification strength is inversely related to openness** (D7):
   - Salesforce: coverage gate plus paid security review.
   - BC: signing plus automated breaking-change validation.
   - SAP: compile-time allow-list plus mandatory Store listing.
   - Frappe: manual review on Cloud only.
   - Odoo: no review.
9. **Typed, machine-checkable contracts exist where AI tooling is strongest** (D13, section 4). BC (AL compile tools over MCP), SAP (released-API repo in an LLM format) and Salesforce (DX MCP server plus Apex types) ship official AI build tooling. Odoo and Frappe ship AI for runtime data and operations, not for building extensions.

---

## 3. Where each platform is genuinely rigid / genuinely flexible (2026)

**Odoo.**
- *Rigid:*
  - Odoo Online runs no custom Python at all ([Odoo Online docs](https://www.odoo.com/documentation/19.0/administration/odoo_online.html)).
  - Every yearly major forces custom modules to be ported, and Odoo disclaims responsibility for that ([upgrade docs](https://www.odoo.com/documentation/19.0/administration/upgrade.html)).
  - Dependencies are name-only, with no isolation: `sudo()` and raw SQL are available to any module ([security docs](https://www.odoo.com/documentation/19.0/developer/reference/backend/security.html)).
  - Uninstall deletes data and cascades to dependents.
  - Odoo.sh deploys restart the server.
  - Inter-company exchange is single-database only.
- *Flexible:*
  - `_inherit` in-place extension and xpath view inheritance can reshape almost any model, method or view without forking ([ORM docs](https://www.odoo.com/documentation/19.0/developer/reference/backend/orm.html)).
  - Studio gives no-code customization covered by Odoo's upgrade SLA.
  - Community is LGPL and self-hostable.
  - The listing count is very large (~70k for 19.0).

**SAP S/4HANA Cloud Public + BTP.**
- *Rigid:*
  - On Public Edition, base code cannot be modified, and only SAP-released objects may be used ([SAP News, Aug 2025](https://news.sap.com/2025/08/extend-sap-s4hana-cloud-right-way-clean-clear/); [ABAP Cloud FAQ](https://pages.community.sap.com/topics/abap/abap-cloud-faq)). If no released API exists, you wait for SAP or go side-by-side.
  - SAP dictates the upgrade calendar: two majors a year plus fortnightly hotfixes, with transport locks.
  - There is no per-extension sandbox, and no ABAP-side provides/requires manifest.
  - Removal semantics are undocumented.
- *Flexible:*
  - Three tiers (key-user, ABAP Cloud, BTP side-by-side) cover citizen developers through pro-code.
  - Level-A extensions carry formal stability contracts.
  - BTP MTAs declare `provides`/`requires` ([MTA config](https://sap.github.io/cloud-mta-build-tool/configuration/)).
  - Private Edition and on-prem still allow levels B–D under ATC governance.
  - Partners can ship either installable add-ons or multitenant SaaS through SAP Store.

**Business Central.**
- *Rigid:*
  - Online customers take two majors a year on Microsoft's calendar, and lagging extensions can be auto-uninstalled or delisted ([app-maintain](https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/app-maintain)).
  - Base code cannot be edited online.
  - Schemas are effectively add-only in production.
  - There is no runtime sandbox: one throwing subscriber fails the host transaction ([isolated events](https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-events-isolated)).
  - Dependencies are app-level minimum versions only.
  - Marketplace overhead (certificate, affixes, ID ranges, AppSourceCop) burdens small publishers.
- *Flexible:*
  - A rich typed event and extension-object surface.
  - Install, update and uninstall with no restart, and data kept on uninstall by default.
  - Compile checks against every targeted release, plus Microsoft's proactive compatibility checks on customer PTEs.
  - Both Marketplace apps and private PTEs are supported.
  - Native cross-tenant peer-to-peer Intercompany ([intercompany setup](https://learn.microsoft.com/en-us/dynamics365/business-central/intercompany-how-setup)).
  - The same model runs on-prem.

**Salesforce.**
- *Rigid:*
  - Cloud-only and multitenant: every org runs the same version, upgraded three times a year, and packages can never modify platform code ([Trailhead releases](https://trailhead.salesforce.com/content/learn/modules/sf_releases/sf_releases_start)).
  - Dependencies are whole package versions only, and managed packages cannot be downgraded.
  - Hard governor limits apply to all code.
  - There is no least-privilege capability model: Apex sees all objects and fields unless the developer opts into user mode.
  - Native org-to-org exchange (S2S) retires in Spring '27 in favour of hub-style replacements ([Architect blog](https://salesforce.com/blog/salesforce-to-salesforce-replacement-architecture)).
- *Flexible:*
  - Zero-downtime install, with ISV push upgrades to any set of orgs.
  - Per-class API-version pinning keeps old behaviour stable.
  - A rich metadata model, and subscriber customizations survive upgrades.
  - Real per-namespace JS isolation through Lightning Web Security.
  - The largest vetted marketplace, with a mandatory security review and coverage gate.

**Frappe/ERPNext.**
- *Rigid:*
  - No isolation, with full DB access for every app ([Server Script docs](https://docs.frappe.io/framework/user/en/desk/scripting/server-script)).
  - Name-only `required_apps`.
  - Uninstall drops tables.
  - Every major breaks apps across dozens of points ([v16 migration wiki](https://github.com/frappe/frappe/wiki/Migrating-to-version-16)).
  - App changes need a rebuild and restart.
  - Cross-company exchange is single-site only, and Event Streaming was archived.
- *Flexible:*
  - Almost anything can be overridden: `doc_events`, class and method overrides, v16 `extend_doctype_class` mixins, fixtures, monkey-patching ([hooks reference](https://docs.frappe.io/framework/user/en/python-api/hooks)).
  - Fully open source (MIT/GPL) and self-hostable.
  - Apps install from any git repo.
  - Low ceremony: no signing and no mandatory review off Frappe Cloud.

---

## 4. Documented AI features for building extensions

| Platform | Feature | What it does | Label | Source |
|---|---|---|---|---|
| Odoo | Odoo 19 AI app: agents, Ask AI, AI fields (Studio), AI server actions, webpage generator | Runtime business automation. **No official feature generates or validates modules.** The module generators on apps.odoo.com are third-party claims. | VERIFIED (features); REPORTED (3rd-party) | https://www.odoo.com/documentation/19.0/applications/productivity/ai.html |
| SAP | Joule for developers, ABAP AI capabilities (ADT/VS Code) | Code completion, explanation, ABAP Unit test generation, classic-to-cloud conversion; agentic mode with a built-in ABAP MCP server | REPORTED (sap.com excerpts) | https://www.sap.com/products/artificial-intelligence/joule-for-developers.html |
| SAP | SAP-ABAP-1 foundation model | Explains ABAP code; IDE integration announced as upcoming | REPORTED | https://www.sap.com/uk/products/artificial-intelligence/sap-abap.html |
| SAP | Joule in SAP Build; Cloudification Repository in LLM-oriented (TOON) format | Code assistance across ABAP, Java, JS and low-code; released-API list packaged for LLMs | VERIFIED | https://news.sap.com/2025/08/extend-sap-s4hana-cloud-right-way-clean-clear/ ; https://github.com/SAP/abap-atc-cr-cv-s4hc |
| Business Central | AL agent tools + **AL MCP Server** (`altool launchmcpserver`), AL LSP server | Copilot or any MCP agent can build, compile, publish, search symbols, get diagnostics and allocate object IDs, chaining build, then fix, then rebuild | VERIFIED | https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/al-agent-tools/al-agent-tools-overview |
| Business Central | BC MCP server (online); AI development toolkit (preview) | Data and API tools running under the user's permissions; building agents in AL with an AI Test Tool | VERIFIED | https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/ai/mcp-overview |
| Salesforce | **Agentforce Vibes** (Oct 2025) + Salesforce DX MCP Server | An agentic IDE that plans, writes Apex and LWC and generates tests, grounded in org schema and metadata through MCP | VERIFIED (product page, Trailhead) | https://www.salesforce.com/agentforce/developers/vibe-coding/ ; https://trailhead.salesforce.com/content/learn/modules/einstein-for-developers/supercharge-your-development-with-mcp-integration |
| Salesforce | Agentforce for Developers Apex test generation; Hosted MCP Servers GA (2026-04-29) | Test generation; hosted MCP access | REPORTED | https://developer.salesforce.com/blogs/2026/04/salesforce-hosted-mcp-servers-are-now-generally-available |
| Frappe | v16 built-in MCP server at `/api/v2/mcp` | 13 tools for data and operations under the user's permissions. **It cannot create or change DocTypes**, so it is not an app builder. No official AI app builder was found. | VERIFIED (spot-checked 2026-12-06) | https://docs.frappe.io/framework/guides-integration/mcp |

---

## Appendices — full per-platform sheets (all sources)


### Appendix A — Odoo

Scope: Odoo 18.0 (Oct 2024) and 19.0 (Sep 2025), Community and Enterprise, on Odoo Online, Odoo.sh and on-premise. Odoo 20.0 came out in September 2026 (standard_extended_support doc), so 19.0 is no longer the newest major version. "Docs" means the official Odoo 19.0 documentation. It was read from the source of the official docs repo (github.com/odoo/documentation, branch 19.0), which produces the odoo.com/documentation pages. All sources were fetched 2026-12-06.

#### D1
**Answer:** The unit of extension is a **module**: a Python package (Python models, XML data and views, OWL/JS assets) declared by a `__manifest__.py` dict. It has fields such as `name`, `version` ("should follow semantic versioning"), `depends` (a flat `list(str)` of module names, installed and loaded before the module), `external_dependencies` (`python`/`bin` keys; the module won't install if they are missing), `auto_install`, `data`, `assets`, `license` (default LGPL-3) and `pre_init/post_init/uninstall` hooks. `depends` takes names only, with no version ranges. There is no field for services a module PROVIDES or REQUIRES, with or without versions.
**Label:** VERIFIED
**Sources:** https://www.odoo.com/documentation/19.0/developer/reference/backend/module.html

#### D2
**Answer:** **On-premise:** an admin installs, upgrades or uninstalls from the Apps menu ("Update Apps List" in developer mode when a module isn't listed), or with `-i`/`-u` on the CLI. A newly added Python module has to be on `addons_path` and needs a server restart before it can be imported. The docs don't state the restart; forum answers do (REPORTED). **Odoo.sh:** each push to production "updates the production server with the revised code and restarts" it. Bumping the manifest version triggers a module update, and "the instance will be held temporarily unavailable for maintenance". **Odoo Online (SaaS):** "incompatible with custom modules or modules from the Odoo Apps Store". Only data-only modules with no Python run there. Online customization goes through Studio (exportable as a `studio_customization` module).
**Label:** VERIFIED (restart for new Python code on-prem: REPORTED)
**Sources:** https://www.odoo.com/documentation/19.0/applications/general/apps_modules.html, https://www.odoo.com/documentation/19.0/developer/reference/cli.html, https://www.odoo.com/documentation/19.0/administration/odoo_sh/getting_started/branches.html, https://www.odoo.com/documentation/19.0/administration/odoo_online.html, https://apps.odoo.com/apps/faq, https://www.odoo.com/documentation/19.0/applications/studio/models_modules_apps.html, https://www.odoo.com/forum/help-1/custom-module-not-populating-in-apps-list-177168

#### D3
**Answer:** "Uninstalling apps also deletes their database records". Because of dependencies, "uninstalling one app may uninstall multiple apps and modules". The Uninstall dialog lists "Apps to Uninstall" (plus "Show All" dependencies) and "Documents to Delete" before you confirm. Odoo advises testing on a duplicated database first. A module can run custom cleanup through `uninstall_hook`. No documentation was found on in-flight operations (requests, crons) during uninstall: UNKNOWN.
**Label:** VERIFIED (in-flight handling: UNKNOWN)
**Sources:** https://www.odoo.com/documentation/19.0/applications/general/apps_modules.html, https://www.odoo.com/documentation/19.0/developer/reference/backend/module.html

#### D4
**Answer:** There is no sandbox. All modules load into the same Odoo server process and registry, with the full ORM and the database cursor (`env.cr.execute`). Access rights and record rules are "linked to specific users through groups", not to module code. Any code can call `sudo()`, which "simply bypasses access rights checks", or skip the ORM with raw SQL. The docs warn against both, but nothing stops either. The manifest has no capability or permission model.
**Label:** VERIFIED
**Sources:** https://www.odoo.com/documentation/19.0/developer/reference/backend/security.html, https://github.com/odoo/odoo/blob/19.0/odoo/orm/models.py (`sudo` docstring), https://www.odoo.com/documentation/19.0/developer/reference/backend/orm.html

#### D5
**Answer:** The docs describe three model mechanisms:
- Classical inheritance: `_inherit` with a new `_name`.
- In-place extension: `_inherit` without `_name`, "replacing the previous version". It can override any method and call `super()`.
- Delegation: `_inherits`.

Views are extended with inherited views (`inherit_id`, xpath/position, `mode` extension/primary). Data records can be overridden by XML ID, and frontend OWL components can be patched. In practice a module can change almost any base behaviour, and Python monkey-patching of core functions is possible because modules share the process (monkey-patching: REPORTED, not documented as a feature).
**Label:** VERIFIED (monkey-patching: REPORTED)
**Sources:** https://www.odoo.com/documentation/19.0/developer/reference/backend/orm.html#inheritance-and-extension, https://www.odoo.com/documentation/19.0/developer/reference/user_interface/view_records.html

#### D6
**Answer:** There is one major version a year (16.0 Oct 2022, 17.0 Nov 2023, 18.0 Oct 2024, 19.0 Sep 2025, 20.0 Sep 2026). Each gets 3 years of standard support. Extended support is paid, on Odoo.sh and on-prem only. SaaS minor versions ship every 2–3 months. Odoo Online forces a major upgrade every two years, and Odoo.sh after support plus 2 years. On-prem can stay indefinitely. Official stance: "If your database contains custom modules, it cannot be upgraded until a version of your custom modules is available for the target version". "If a change introduced by a new version breaks a customization, it is the responsibility of the maintainer of your custom module". The upgrade SLA covers standard apps and Studio customizations, not third-party or in-house modules without a maintenance contract. The process ("Upgrade a customized database") makes the module installable on an empty and then the upgraded DB, with migration scripts.
**Label:** VERIFIED
**Sources:** https://www.odoo.com/documentation/19.0/administration/standard_extended_support.html, https://www.odoo.com/documentation/19.0/administration/upgrade.html, https://www.odoo.com/documentation/19.0/developer/howtos/upgrade_custom_db.html

#### D7
**Answer:** There is no signing and no mandatory code review. The Apps FAQ: "We do not currently review every module published, but we do take action when users report abusive behavior". The only automated gate found is the repository scan of `__manifest__.py`: "any error will unpublish all the modules from your repository". The Vendor Guidelines ban malicious behaviour (downloading or launching other executables, obfuscated code, stealing data) and require accurate metadata. No test-coverage requirement was found. Odoo takes 30% commission on app sales.
**Label:** VERIFIED
**Sources:** https://apps.odoo.com/apps/faq, https://apps.odoo.com/apps/vendor-guidelines

#### D8
**Answer:** Modules share one process, one registry and one database, so a faulty module can break the whole instance or corrupt other modules' data. With raw SQL or `sudo()` there is no isolation boundary (see D4). Odoo.sh notes that changes can "prevent the server from restarting or [make] the module update fail". In that case the platform auto-reverts to the last good revision and rolls back the database. That protects deploys, but it is not runtime isolation. On-prem has no equivalent automatic rollback; this rests on the Odoo.sh doc only.
**Label:** VERIFIED (Odoo.sh revert); shared-process blast radius inferred from D4 docs
**Sources:** https://www.odoo.com/documentation/19.0/administration/odoo_sh/getting_started/branches.html, https://www.odoo.com/documentation/19.0/developer/reference/backend/security.html

#### D9
**Answer:** There is no documented audit trail for the module lifecycle. In 19.0 the source only writes server log lines: `'User #%d triggered module installation'` and `'User #%d triggered module uninstallation'` (`ir_module.py`), with the timestamp in the log. These go to the log file, not a queryable DB audit record, and no equivalent line was seen for upgrade. `ir.module.module` rows carry the standard ORM `write_uid`/`write_date` of the last change only. On Odoo.sh the branch History tab shows "commit messages and their authors" and platform events (installation, update).
**Label:** REPORTED (from source code, not docs); no documented audit feature
**Sources:** https://github.com/odoo/odoo/blob/19.0/odoo/addons/base/models/ir_module.py, https://www.odoo.com/documentation/19.0/administration/odoo_sh/getting_started/branches.html

#### D10
**Answer:**
- **Third-party code in a customer instance:** yes, but only on Odoo.sh or on-prem (not Online). The customer or its partner installs it, usually from the Apps store or a git repo.
- **Cross-company data exchange:** native inter-company transactions work only "within the same database" (multi-company). There is no native peer-to-peer exchange between two separate Odoo databases.
- **Cross-org documents:** these go over Peppol, where "Odoo acts as both an access point and an SMP". That is a hub/network model run by Odoo (registration free, also in Community).

**Label:** VERIFIED
**Sources:** https://www.odoo.com/documentation/19.0/applications/general/companies/multi_company.html, https://www.odoo.com/documentation/19.0/applications/finance/accounting/customer_invoices/electronic_invoicing.html, https://www.odoo.com/documentation/19.0/administration/odoo_online.html

#### D11
**Answer:** Community (LGPL-3) can be self-hosted, with no subscription registration step documented. Enterprise on-prem is registered with a subscription code and needs outbound access to `services.odoo.com` (port 80, or 443 with `publisher_warranty_url`). The docs say "These ports must be kept open even after registering a database, as the update notification runs once a week". An Enterprise database can therefore run on-prem but is not designed to stay offline. The docs describe a registration error and a 30-day expiry countdown for user-count mismatches; what happens after long offline periods is not stated (UNKNOWN). Community fully offline: not explicitly documented, but no licence check exists.
**Label:** VERIFIED (Enterprise needs connectivity); Community offline: REPORTED/inferred
**Sources:** https://www.odoo.com/documentation/19.0/administration/on_premise.html, https://www.odoo.com/documentation/19.0/developer/reference/backend/module.html

#### D12
**Answer:** The apps.odoo.com browse counter on 2026-12-06 read "70668 Apps found" for 19.0, "62742" for 18.0 and "45432" for 20.0. These are module listings, many duplicated across versions. Odoo's About Us page (undated, fetched 2026-12-06) claims "28,000,000 users", "21,000+ partners", "8,000+ employees", 50 main apps and "50,000+" community apps. An older snippet of the same page said 15M users / 16,000+ partners, so the figures change over time.
**Label:** VERIFIED (as displayed by Odoo; self-reported marketing figures)
**Sources:** https://apps.odoo.com/apps/modules/browse?series=19.0, https://apps.odoo.com/apps/modules/browse?series=18.0, https://apps.odoo.com/apps/modules/browse?series=20.0, https://www.odoo.com/page/about-us

#### D13
**Answer:** Extensions are written in Python (ORM models), XML (views, data, security CSVs), and OWL/JavaScript for the web client. The tooling is weakly typed: Python with string-keyed `env['model.name']`, string field names in XML, and xpath patches. That gives an AI generator few machine-checked contracts. Mistakes appear at install or run time, not at compile time. Odoo sells a **functional** certification: Odoo 19 has 120 questions, 70% to pass, priced at 360 CAD / 220 CAD discounted on the page, and 18.0 was US$250. No official developer certification price was found. Developer rates come only from vendor blogs: roughly $70–200/h in Western Europe and $20–50/h offshore.
**Label:** VERIFIED (languages, certification); rates: REPORTED
**Sources:** https://www.odoo.com/documentation/19.0/developer/reference/backend/orm.html, https://www.odoo.com/slides/odoo-19-functional-certification-502, https://odoo.com/slides/odoo-18-functional-certification-442, https://ecosire.com/blog/odoo-implementation-cost-breakdown-2026, https://www.inwizards.com/blog/?p=2521

#### RIGID/FLEXIBLE
**Genuinely rigid (2026):**
- **SaaS:** Odoo Online runs no custom Python at all; only Studio and data modules.
- **Versioning:** every major version (yearly) forces custom modules to be ported. Odoo accepts no responsibility for that unless the work is under a maintenance contract.
- **Dependencies:** they are flat name lists with no version ranges or provided/required service contracts.
- **Isolation:** none. Access control applies to users, not code, so any module can `sudo()` or run SQL.
- **Uninstall:** it is destructive, deleting the module's data and cascading to dependents.
- **Deploy:** on Odoo.sh a deploy restarts the server and can take the instance briefly offline for updates.
- **Cross-organization:** limited to one database (multi-company) or to Odoo's Peppol access point.

**Genuinely flexible:**
- `_inherit` in-place extension and xpath view inheritance let a module change nearly any model, method or view of the base without forking.
- `auto_install` link modules compose features.
- Studio gives no-code models, fields, views and automations, upgraded under Odoo's SLA.
- Community is LGPL and fully self-hostable.
- The ecosystem is large: about 70k listings for 19.0 and 21k+ partners as claimed.

Sources: as in D2–D12.

#### AI
- **Odoo 19 built-in AI (official docs):**
  - The AI app with agents (topics, tools, sources). Building or customizing agents needs the AI app.
  - "Ask AI" (Ctrl+K). The standard agent "cannot make changes to the database".
  - AI fields added through Studio, whose values are generated from a prompt.
  - AI server actions, where the AI "manager" picks a tool, a server action marked "Use in AI". Tools "must enforce business rules explicitly in Python code" and run "unconditionally" when called.
  - An AI webpage generator.

  These features automate business workflows at runtime. No official feature generates or validates modules or extension code (VERIFIED for the features listed; absence of module generation: VERIFIED as far as the 19.0 AI doc tree goes).
- **Third-party Apps store modules:** some claim to generate models, views or apps from prompts (e.g. `ovibecoder`, `odoo_remote_mcp`). These are vendor claims and were not verified (REPORTED).

**Sources:** https://www.odoo.com/documentation/19.0/applications/productivity/ai.html, https://www.odoo.com/documentation/19.0/applications/productivity/ai/agents.html, https://www.odoo.com/documentation/19.0/applications/productivity/ai/fields.html, https://www.odoo.com/documentation/19.0/applications/productivity/ai/server-actions.html, https://apps.odoo.com/apps/modules/19.0/ovibecoder

### Appendix A — SAP S/4HANA Cloud Public Edition (SAP Cloud ERP Public) + SAP BTP, clean core model

Scope note: the focus is Public Edition plus BTP. Private Edition and on-premise are noted where they differ. Fetch access: sap.com, help.sap.com (JavaScript-only) and community.sap.com returned 403 or empty pages. Facts that rest on those pages come from search-result excerpts of official SAP pages and are labelled REPORTED, even when the source is SAP's own. VERIFIED means the cited page was fetched and read.

#### D1
**Answer:** Three units, one per extensibility model. (a) Key-user (in-app) extensions such as custom fields, logic and CDS views are objects that move between tenants in a **software collection**; the Extensibility Inventory app shows which collection carried each object. (b) Developer extensions (ABAP Cloud, "embedded Steampunk") live in **software components and ABAP packages** whose objects must all have the language version "ABAP for Cloud Development". (c) Side-by-side BTP apps (CAP, Node.js/Java) are **multitarget applications** described in `mta.yaml` (`_schema-version`, `ID`, `version`, `modules`, `resources`). Each module can declare `provides` (for example a named API with a `url` property) and `requires` (by name), and build-order `requires` reject cycles. MTA `requires`/`provides` match by name and carry properties; I found no semver range constraints. The ABAP software component has no declared provides/requires manifest: dependency is implicit, through use of SAP-released objects.
**Label:** VERIFIED (ABAP language version, MTA provides/requires, software collection); UNKNOWN (version-range constraints in MTA)
**Sources:** https://pages.community.sap.com/topics/abap/abap-cloud-faq, https://sap.github.io/cloud-mta-build-tool/configuration/, https://userapps.support.sap.com/sap/support/knowledge/en/3792679, https://cap.cloud.sap/docs/guides/deploy/to-cf

#### D2
**Answer:** Public Edition: developer extensions are released with the ADT Transport Organizer in the development tenant, imported into test with the Import Collection app, then moved to production. Key-user extensions travel in software collections. The customer or partner admin does this; no restart is described. Partner ABAP extensions are installed by pulling a Git repository with the gCTS / "Manage Software Components" app, which runs a background import job; this comes from one vendor's guide. On BTP ABAP environment, purchased partner add-ons are installed by the customer through the Landscape Portal. SAP upgrades the base itself. SAP's FAQ (excerpt) describes a major upgrade window of about 24 hours, hotfix collections every two weeks applied in weekend maintenance windows, and deployments locked before an upgrade; one SAP post says 12 hours before, another says 30. Side-by-side BTP apps deploy with `cf deploy` of the `.mtar` archive, on the customer's own schedule.
**Label:** VERIFIED (transport path, Landscape Portal, cf deploy); REPORTED (upgrade windows and locks, gCTS partner install)
**Sources:** https://learning.sap.com/courses/exploring-core-sap-cloud-implementation-tasks/using-developer-in-app-extensibility-in-sap-s-4hana-cloud-public-edition_a4defe1d-330c-49ed-98a9-511d380cfd87, https://pages.community.sap.com/topics/btp-abap-environment/faq-partners, https://community.sap.com/t5/enterprise-resource-planning-blog-posts-by-sap/faq-on-upgrading-sap-s-4hana-cloud-public-edition/ba-p/13657921, https://payhawk.com/help/es/installing-the-payhawk-abap-extension-via-gcts, https://cap.cloud.sap/docs/guides/deploy/to-cf

#### D3
**Answer:** Key-user objects are guarded by usage checks. The Custom Fields and Logic app refuses deletion while usages exist ("cannot be removed from the business context due to the following existing usage(s)"). Deletion can also fail on hidden dependencies (BRF+, generated objects) and be stuck in "Deleting", with details in SCFD_LOG. I found no official statement on what happens to stored field data or to in-flight transactions when an extension is removed, and no documented uninstall for partner add-ons in Public Edition. For BTP, MTA undeploy and service deletion were not verified.
**Label:** VERIFIED (deletion blocked by usages, KBA preview); UNKNOWN (data fate, in-flight work, add-on uninstall)
**Sources:** https://userapps.support.sap.com/sap/support/knowledge/en/3710368, https://pages.community.sap.com/topics/btp-abap-environment/faq-partners

#### D4
**Answer:** Developer extensions run **in the same ABAP system** as SAP's code. Embedded Steampunk "is not an instance of SAP BTP ABAP Environment". They are limited by language: ABAP Cloud may use only released SAP objects, public APIs and extension points, and the syntax check enforces this. There is no per-extension capability manifest. The limit is a platform-wide allow-list of released APIs plus normal business-user authorizations, and SAP notes that custom database tables "lack default security settings". Side-by-side BTP apps run in separate runtimes and call S/4HANA remotely through communication scenarios and arrangements with OAuth or basic-auth users. That last point is from my knowledge; I could not fetch a doc for it.
**Label:** VERIFIED (same system, released-only restriction, custom table security); REPORTED/UNKNOWN (BTP communication arrangements, not fetched)
**Sources:** https://pages.community.sap.com/topics/abap/abap-cloud-faq, https://news.sap.com/2025/08/extend-sap-s4hana-cloud-right-way-clean-clear/, https://learning.sap.com/courses/exploring-core-sap-cloud-implementation-tasks/using-developer-in-app-extensibility-in-sap-s-4hana-cloud-public-edition_a4defe1d-330c-49ed-98a9-511d380cfd87

#### D5
**Answer:** Behaviour changes only through **released extension points**: released BAdIs, released objects and predefined extension points (developer), custom fields and logic (key user), and remote APIs and events (side-by-side). The 2025 clean core model has four levels. **A**: only released, stable interfaces "backed by formal stability contracts", either ABAP Cloud on-stack or BTP side-by-side. **B**: classic APIs. **C**: SAP internal objects. **D**: modifications, write access to SAP tables, implicit enhancements; "not considered clean". In Public Edition, ABAP Cloud is mandatory for new customers since release 2208, so base code cannot be modified there. RAP business object extension and business events (via SAP Event Mesh / Advanced Event Mesh) exist, but I did not fetch a doc for them.
**Label:** VERIFIED (levels A to D, released BAdIs, ABAP Cloud mandatory since 2208); REPORTED (RAP extension, events)
**Sources:** https://news.sap.com/2025/08/extend-sap-s4hana-cloud-right-way-clean-clear/, https://pages.community.sap.com/topics/abap/abap-cloud-faq, https://learning.sap.com/courses/exploring-core-sap-cloud-implementation-tasks/using-developer-in-app-extensibility-in-sap-s-4hana-cloud-public-edition_a4defe1d-330c-49ed-98a9-511d380cfd87

#### D6
**Answer:** SAP's position is that level A extensions use interfaces "backed by formal stability contracts" and keep the core "upgrade-stable". ABAP Cloud says "testing efforts are dramatically reduced", but testing is still needed on Private Edition and on-premise. SAP publishes no breakage rate. The Cloudification Repository lists released APIs and, for non-released objects, their successors, so ATC can flag use of non-released objects. Public Edition gets two major releases a year, in February and August (2502, 2508, 2602, ...), plus hotfix collections every two weeks, all applied by SAP. Customers get six weeks' notice before the test-system upgrade. The cadence is from SAP FAQ excerpts; the blog itself was not fetchable.
**Label:** VERIFIED (stability-contract statement, Cloudification Repository); REPORTED (twice-yearly cadence, HFC frequency, notice period)
**Sources:** https://news.sap.com/2025/08/extend-sap-s4hana-cloud-right-way-clean-clear/, https://pages.community.sap.com/topics/abap/abap-cloud-faq, https://github.com/SAP/abap-atc-cr-cv-s4hc, https://community.sap.com/t5/enterprise-resource-planning-blog-posts-by-sap/faq-on-upgrading-sap-s-4hana-cloud-public-edition/ba-p/13657921

#### D7
**Answer:** Checks happen at two points. (1) While coding: the ABAP Cloud syntax check blocks unreleased objects, and the ABAP Test Cockpit runs clean core checks. SAP ships the variant `ABAP_CLOUD_DEVELOPMENT_DEFAULT` for Public Edition and tells customers to schedule ATC clean core checks regularly. (2) In the marketplace: selling through SAP Store is **mandatory** for partner add-ons and multitenant SaaS on the ABAP environment, but SAP ICC certification is "optional". ICC offers integration certifications such as BTP-EXT-S/4PUB (reported fee €3,000 a year, valid one year), and SAP is phasing out classic ABAP add-on certification in favour of clean-core options. I found no documented code signing and no required test coverage.
**Label:** VERIFIED (syntax enforcement, ATC recommendation, Store mandatory, certification optional); REPORTED (ATC default variant, ICC fee, classic certification phase-out); UNKNOWN (signing, coverage requirements)
**Sources:** https://pages.community.sap.com/topics/abap/abap-cloud-faq, https://pages.community.sap.com/topics/btp-abap-environment/faq-partners, https://community.sap.com/t5/enterprise-resource-planning-blogs-by-sap/usage-of-abap-test-cockpit-in-the-sap-s-4hana-cloud-public-edition/bc-p/13562570, https://www.sap.com/australia/documents/2023/10/a2615dd4-917e-0010-bca6-c68f7e60039b.html, https://www.sap.com/uk/partners/partner-program/certify-my-solution

#### D8
**Answer:** SAP publishes no failure-containment guarantee for in-app extensions. ABAP Cloud code runs in the same ABAP system and database as the core and other extensions (D4), so containment rests on ABAP's runtime (per-request work processes, transactional rollback) and on the released-API restriction against writing to SAP tables, not on per-extension sandboxing. That is my inference, not a statement SAP makes. Side-by-side BTP apps fail independently of the ERP because they run in separate runtimes.
**Label:** UNKNOWN (no official statement; inference only)
**Sources:** https://pages.community.sap.com/topics/abap/abap-cloud-faq, https://news.sap.com/2025/08/extend-sap-s4hana-cloud-right-way-clean-clear/

#### D9
**Answer:** Key-user objects have a Change History tab in the Extensibility Inventory app that shows the software collection that carried them, and SAP KBA 3555390 covers the software-collection change log. gCTS imports run as background jobs with a Jobs/History view, and transports are ABAP transport requests. I could not confirm from a fetched page that every install, uninstall or upgrade records the user and the timestamp.
**Label:** VERIFIED (Extensibility Inventory change history); REPORTED (gCTS history); UNKNOWN (actor and time recorded)
**Sources:** https://userapps.support.sap.com/sap/support/knowledge/en/3792679, https://payhawk.com/help/es/installing-the-payhawk-abap-extension-via-gcts

#### D10
**Answer:** Third parties can ship code that runs **inside** a customer's system as an ABAP add-on: a separate customer instance is required, installed through the Landscape Portal on BTP ABAP environment or by a gCTS pull on Public Edition. They can also offer multitenant SaaS on their own system, both sold through SAP Store. Exchange between companies is **hub-based**: SAP Business Network "connects businesses directly with trading partners and tax authorities", and SAP Document and Reporting Compliance (cloud edition) handles e-invoices, including inbound ones from outside the network via e-mail or **Peppol** (Peppol is itself a four-corner network of access points). I found no native peer-to-peer link between two companies' S/4HANA instances.
**Label:** VERIFIED (add-on vs SaaS, Business Network + DRC/Peppol); REPORTED (Public Edition gCTS add-on install); UNKNOWN (no P2P found)
**Sources:** https://pages.community.sap.com/topics/btp-abap-environment/faq-partners, https://news.sap.com/2026/02/business-networks-adhering-to-electronic-invoicing-standards/, https://payhawk.com/help/es/installing-the-payhawk-abap-extension-via-gcts

#### D11
**Answer:** Public Edition is SaaS only. S/4HANA on-premise (and Private Edition) exist, and SAP commits that "until 2040, there will always be at least one release of SAP S/4HANA in maintenance". Business Suite 7 / ECC mainstream maintenance ends in 2027, with optional extended maintenance to 2030. A 2031–2033 "SAP ERP, private edition, transition option" for RISE customers is reported but was not confirmed on an SAP page. On-premise runs in the customer's data centre; I found no official statement on air-gapped or offline operation.
**Label:** VERIFIED (2040 commitment, 2027/2030 dates); REPORTED (2033 option, Public Edition SaaS-only); UNKNOWN (offline)
**Sources:** https://support.sap.com/en/release-upgrade-maintenance/maintenance-information/maintenance-strategy/s4hana-business-suite7.html, https://www.forrester.com/blogs/sap-offers-on-prem-erp-customers-additional-3-year-support-till-2033-with-conditions

#### D12
**Answer:** SAP Store: "more than 3,000 solutions" (SAP partner guide, 2026 excerpt). Regional store pages cite 2,900 to "nearly 4,000". SAP partners: "more than 25K partners in about 140 countries" (SAP Learning page, undated excerpt). An SAP fact sheet cites more than 3,500 sell partners serving the midmarket and 420 partners on AI Foundation (undated). SAP.iO: more than 125 AI startup solutions on SAP Store. I found no reliable count of ABAP developers worldwide; the only figure is an unverified 2001 TechEd claim of about 1 million, repeated in a 2005 forum post.
**Label:** REPORTED (all figures from search excerpts; sap.com pages returned 403)
**Sources:** https://www.sap.com/partners/succeed-on-sap-store-guide.html, https://learning.sap.com/courses/introducing-sap-s-core-business-processes-sap-for-industries-and-the-sap-partner-network/introducing-the-sap-partner-network-1, https://www.sap.com/finland/store.html, https://answers.sap.com/t5/application-development-discussions/number-of-abap-developers/m-p/889681/highlight/true

#### D13
**Answer:** Languages: ABAP Cloud (RAP, CDS) in Eclipse ADT or VS Code for on-stack work; CAP on Node.js or Java for side-by-side; SAP Build for low-code. Partners selling add-ons need an SAP Store listing and an SAP PE Build contract; certification is optional (ICC BTP-EXT-S/4PUB reported at €3,000 a year). Rate proxy: the UK median advertised ABAP Consultant contract rate was £650 a day over the six months to 10 Sep 2025 (job-ad data). The contracts are strongly typed and machine-readable: released APIs are listed in a public GitHub repository, which also ships a token-reduced LLM format; CDS and RAP are typed; and the syntax check plus ATC reject unreleased calls. These help AI-generated code get checked mechanically.
**Label:** VERIFIED (languages, PE Build contract, certification optional, Cloudification Repository LLM format); REPORTED (day rate, ICC fee)
**Sources:** https://pages.community.sap.com/topics/btp-abap-environment/faq-partners, https://github.com/SAP/abap-atc-cr-cv-s4hc, https://www.itjobswatch.co.uk/contracts/england/abap%20consultant.do, https://cap.cloud.sap/docs/guides/deploy/to-cf

#### RIGID/FLEXIBLE
**Where it is genuinely rigid (2026):** On Public Edition, base code cannot be modified at all. ABAP Cloud has been mandatory there for new customers since 2208, and you may touch only what SAP has released (a public allow-list, enforced by the syntax check and ATC). If no released API exists, Public Edition customers have to wait for SAP or go side-by-side; custom wrappers of unreleased APIs are a Private Edition / on-premise option (level B/C). SAP sets the upgrade timing: two majors a year plus fortnightly hotfixes, with transports locked around them. Extensions run in the shared ABAP stack with no per-extension capability manifest or sandbox, and there is no in-ABAP provides/requires dependency model with versions. Removal is guarded by usage checks but has no documented data or rollback semantics.
**Where it is genuinely flexible:** Three tiers (key-user no-code, ABAP Cloud on-stack, BTP side-by-side) cover the range from citizen developer to full pro-code. The released-API contract makes extensions largely upgrade-safe without customer regression work at the level SAP describes. BTP MTAs do declare `provides`/`requires` between modules and resources. Private Edition and on-premise allow levels B to D (classic APIs, internal objects, even modifications) with ATC governance, so the model bends for legacy. Partners can ship either installable add-ons or multitenant SaaS through SAP Store.
Sources: https://news.sap.com/2025/08/extend-sap-s4hana-cloud-right-way-clean-clear/, https://pages.community.sap.com/topics/abap/abap-cloud-faq, https://sap.github.io/cloud-mta-build-tool/configuration/, https://developers.sap.com/tutorials/abap-s4hanacloud-purchasereq-understand-scenario.html

#### AI
- **Joule for developers, ABAP AI capabilities:** integrated into ADT for Eclipse and VS Code. It does code completion, explains ABAP and CDS, generates ABAP Unit tests, and converts classic ABAP to cloud-compliant code. It now runs "agentically", with the existing ABAP AI skills driven by an autonomous orchestrator and a **built-in ABAP MCP server**. Free access promotion until 30 Sep 2026; some regions require AI Units. **REPORTED** (official sap.com product pages seen only as search excerpts; fetch returned 403). https://www.sap.com/products/artificial-intelligence/joule-for-developers.html, https://www.sap.com/uk/products/technology-platform/btp-abap-environment-joule-for-developers-abap-ai-capabilities.html
- **SAP-ABAP-1:** SAP's first fully managed foundation model built for ABAP, sold through the generative AI hub in SAP AI Foundation. The first release explains code (classes, methods, custom code); IDE integration was listed as forthcoming. **REPORTED** (sap.com product page excerpts). https://www.sap.com/uk/products/artificial-intelligence/sap-abap.html
- **Joule in SAP Build:** SAP describes Joule as helping developers write "clean, context-aware code" across ABAP, Java, JavaScript and low-code, and SAP Build as covering pro-code, low-code and generative AI (Aug 2025). **VERIFIED**. https://news.sap.com/2025/08/extend-sap-s4hana-cloud-right-way-clean-clear/
- **AI-ready contract data:** the Cloudification Repository ships its released-API list in an LLM-oriented TOON format (about 3.66M down to 2.99M tokens). **VERIFIED**. https://github.com/SAP/abap-atc-cr-cv-s4hc
- **Agents for ABAP / Sapphire 2026 announcements:** seen only in a LinkedIn post, not confirmed. **UNKNOWN**.

### Appendix A — Microsoft Dynamics 365 Business Central (AL extensions v2, online + on-premises, Marketplace/AppSource)

Researched 2026-12-06 against Microsoft Learn pages updated through 2026-12. Current versions: 2026 release wave 2 = v29 / AL runtime 18.0.

#### D1
**Answer:** The unit is an AL *app/extension* (.app package). Its manifest is `app.json`, with these properties: `id` (GUID that binds the extension's table names at runtime), `name`, `publisher`, `version`, `dependencies` (each `{id, name, publisher, version}`), `platform`, `application`, `idRanges`, `target`, `resourceExposurePolicy`, `internalsVisibleTo` and `propagateDependencies`. The docs say: "The version specified defines the minimum version for the dependency. At runtime … the latest version of the dependency satisfying the specified name, publisher and, minimum version is returned". The fields require *apps*, not services: the manifest has no "provides" field and no service- or interface-level requires/provides with versions. AL interfaces and events are code-level contracts, checked at compile time against downloaded symbols. `internalsVisibleTo` "isn't designed as a security boundary".
**Label:** VERIFIED (the manifest table was fetched and read in full. That AL interfaces are language-level comes from memory and was not checked on a fetched page.)
**Sources:** https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-json-files

#### D2
**Answer:** Apps are installed, updated and uninstalled per environment at runtime, with no server restart. The tools are the Admin Center **Manage Apps** page, the Admin Center API, or the in-product **Extension Management** page. That page's PTE upload is deprecated and will be removed in 2027 release wave 1. During an app update "users can continue working … but … they might receive a message asking them to sign out and sign in again", so Microsoft recommends updating outside working hours or choosing "Schedule update in the next update window". Per-tenant extensions (PTEs) can be scheduled to install immediately, in the next update window, or with the next minor/major update. Who can do it: internal admins and partner delegated admins (an Entra role with Admin Center access), or in-product users with the **EXTEND. MGT. - ADMIN** permission set or the D365 Extension MGT group. New Marketplace (global) apps can only be installed from Marketplace. On-premises uses the PowerShell cmdlets `Publish-NAVApp`, `Sync-NAVApp` and `Start-NAVAppDataUpgrade`.
**Label:** VERIFIED
**Sources:** https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/administration/tenant-admin-center-manage-apps, https://learn.microsoft.com/en-us/dynamics365/business-central/ui-extensions-install-uninstall, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-extension-types-and-scope, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-upgrading-extensions


#### D3
**Answer:** Removal cascades to dependent apps, and their data goes with it only if Delete Extension Data is chosen.

**Dependents.** You can't uninstall an app without also uninstalling its dependents. A dialog lists them, and confirming removes them all (cascade, not block).

**Data.** Data is kept by default and comes back on reinstall. The **Delete Extension Data** toggle deletes the app's data *and* the data of all its dependents, and "can't be undone". The only recovery is a point-in-time restore of the environment, within the 28-day window. Leftover data can be purged later from **Delete Orphaned Extension Data**.

**Schema changes.** The default Synchronize mode never allows breaking schema changes. ForceSync or Recreate can lose data and are "only meant for testing and development". Admins can still pick Force sync for a PTE, but global apps can't be force-synced.

**In-flight operations.** Install, uninstall and upgrade each run in one transaction that is rolled back on error. Side effects such as HTTP calls are not rolled back. I found no documentation of what happens to other users' running sessions at the moment of an uninstall.
**Label:** VERIFIED, except the effect on other users' running sessions during an uninstall, which is UNKNOWN.
**Sources:** https://learn.microsoft.com/en-us/dynamics365/business-central/ui-extensions-install-uninstall, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/administration/tenant-admin-center-manage-apps, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-retaining-data-after-publishing, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-events-isolated, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-upgrading-extensions

#### D4
**Answer:** Extensions are AL code running in the shared Business Central service tier and database, with no per-extension sandbox or process.

**How access is decided.** Data access is governed by the *signed-in user's* effective permissions: online, the intersection of license entitlements and the user's assigned permission sets. Extension code can raise its own access with `InherentPermissions` and `InherentEntitlements`, but only "for objects within the same extension". After that, "security administrators can no longer control the permission".

**Per-extension controls that do exist:**
- **Outbound HTTP.** "Blocked by default and must be approved for each extension" with the **Allow HttpClient Requests** setting. The environments page documents this under sandbox environments, and community sources say it applies only to sandboxes.
- **Anti-SSRF.** Online always blocks calls to internal IP addresses.
- **`target: Cloud`.** Bars .NET interop and OnPrem-scoped system tables.
- **`resourceExposurePolicy`.** Controls debugging, source download and source-in-symbols, to protect the publisher's IP.

I found no declared, admin-reviewed capability manifest limiting which base tables an extension's code may touch.
**Label:** VERIFIED. That extension code is unrestricted beyond the user's permissions is my inference from the permission model, not a statement I found in the docs.
**Sources:** https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-entitlements-and-permissionsets-overview, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-inherent-permissions, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-httpclient, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/administration/tenant-admin-center-environments, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-json-files

#### D5
**Answer:** Extensions change behaviour additively. They subscribe to events (BusinessEvent, IntegrationEvent, InternalEvent, global and trigger events, plus ExternalBusinessEvent in preview) and add table extensions, page extensions, permission set extensions and new objects. Events let partners "hook into the core application functionality without having to do traditional code modifications". Online, base code can't be edited. The one exception is Embed ISVs, who can publish a *code-customized Base Application*. On-premises you can also customize the base application and point `application` at it.
**Label:** VERIFIED
**Sources:** https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-events-in-al, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-extension-types-and-scope, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-json-files

#### D6
**Answer:** Release rhythm and deprecation:
- Two major releases a year, "typically the first workday of every April and October". Each is followed by a 5-month update period, a 1-month grace period, then an enforced update period.
- Microsoft "communicates upcoming breaking changes at least one year in advance".
- Obsoleted code stays at least 12 months, which is at least two versions: a tag of 18.0 means removal at the earliest in v21.

What Microsoft does when an extension doesn't keep up:
- During the roughly 1-month preview it automatically checks production PTEs for technical compatibility and emails the notification recipients.
- During the enforced period, extensions blocking the update "might be uninstalled automatically" (data kept). A blocker of a critical security update can be uninstalled within 14 days.
- Marketplace apps not compatible with the latest release can be delisted 30 days after it ships.

No official figure for how often extensions break on a major upgrade was found.
**Label:** VERIFIED (policy); UNKNOWN (breakage rate)
**Sources:** https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/app-maintain, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-deprecation-timeline, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-customization-update-lifecycle

#### D7
**Answer:** Marketplace technical validation is fully automated, and the submission is rejected for any of these:
- missing manifest properties
- no registered affixes for the publisher
- an unsigned or invalid signature (CA-issued code-signing certificate required)
- unresolved dependencies
- a compile failure against every targeted release
- any AppSourceCop violation or breaking change against the previous version

Submissions are compiled against all releases from the minimum `application` version up to the current one, and against the next major 30 days before it ships. Validation "doesn't run your app's functional tests". Automated tests with the AL Test Toolkit are "strongly recommended", but no test package or coverage is required. PTEs skip Marketplace validation and get only upload-time validations plus the preview-period compatibility checks.
**Label:** VERIFIED
**Sources:** https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-checklist-submission, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/administration/tenant-admin-center-manage-apps

#### D8
**Answer:** There is no process isolation. In a normal (non-isolated) event, an error in any extension's subscriber "will cause the entire operation to fail", including the base-app transaction such as a posting. Isolated events are opt-in per publisher and roll back database changes only. Install and upgrade code runs in a single transaction and rolls back on failure, and an incompatible or failing extension "can cause scheduled environment updates to fail" for the whole environment. Corruption is limited to data the running user is allowed to write, because there is no per-extension data boundary.
**Label:** VERIFIED
**Sources:** https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-events-isolated, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-upgrading-extensions, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-customization-update-lifecycle

#### D9
**Answer:** The Admin Center **Operations** log records "Environment app install / uninstall / update / hotfix" from the admin center, the API and the Extension Management page, keeps them 180 days, and points to Purview audit events for longer retention. Extension lifecycle telemetry in Application Insights emits success and failure signals for compile, publish, sync, install, update, uninstall and unpublish, with reasons for failures (for example LC0010 installed, LC0011 install failed, LC0016 uninstalled). Timestamps are recorded. The fetched pages don't explicitly confirm a per-event actor/user field: the log is described as operations "internal administrators and delegated administrators" make.
**Label:** VERIFIED (events and time); actor field UNKNOWN in what I fetched
**Sources:** https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/administration/tenant-admin-center-environments, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/administration/telemetry-extension-lifecycle-trace

#### D10
**Answer:** Third parties can run code inside a customer's instance in two ways:
- **Marketplace apps.** ISVs publish global apps that run inside customers' environments.
- **PTEs.** Any partner can supply a PTE that the customer's admin uploads.

Native data exchange between companies is **Intercompany**, which works "if one or more partners' Business Central is in another tenant or environment". Each partner registers a multitenant Entra app with API.ReadWrite.All, then the partners swap connection URL, company ID, client ID, client secret and token endpoint. Exchange is peer-to-peer between partner companies, with no hub. Accounts and dimensions are aligned with a shared intercompany chart of accounts, optionally taken from a designated "synchronization partner". Its scope is intercompany sales/purchase documents and journals between related legal entities, not a general B2B network between unrelated firms.
**Label:** VERIFIED
**Sources:** https://learn.microsoft.com/en-us/dynamics365/business-central/intercompany-how-setup, https://learn.microsoft.com/en-us/dynamics365/business-central/intercompany-manage, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-extension-types-and-scope

#### D11
**Answer:** Yes. Business Central on-premises remains "In Support" under the Modern Lifecycle Policy, and v29 (2026 wave 2) is supported until 2028-04-06. Customers control updates but must stay current to stay supported. Entitlements apply only online. Some online-only features exist, such as the MCP server and Admin Center. I found no explicit statement about running fully without internet.
**Label:** VERIFIED (support dates); UNKNOWN (fully offline operation)
**Sources:** https://learn.microsoft.com/en-us/lifecycle/products/dynamics-365-business-central-onpremises-modern-policy, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/terms/lifecycle-policy-on-premises

#### D12
**Answer:** No official Microsoft count was found:
- A partner guide puts third-party Business Central apps on AppSource at about 4,000 to 6,500 (August 2025).
- A 2026 guide claims "over 6,000", without a source.
- An undated post cites "over 4,000" partner organizations worldwide.
- A secondary source says AppSource had over 4,000 Dynamics 365 apps by mid-2025, for all of Dynamics 365, not Business Central alone.
**Label:** REPORTED
**Sources:** https://www.cloudfronts.com/blog/d365-business-central/dealing-with-isv-extension-updates-in-business-central-a-practical-guide/, https://topdynamicspartners.com/learn/business-central/extensions-appsource, https://opsmatters.com/posts/growth-microsoft-dynamics-365-business-central, https://hackernoon.com/microsoft-appsource-key-figures-for-2025-and-future-outlook

#### D13
**Answer:** Extensions are written in **AL**, a proprietary, statically typed language, in Visual Studio Code with the AL Language extension, which the Marketplace checklist requires. Strong tooling helps here:
- symbol download and compile against dependencies
- the CodeCop, UICop, AppSourceCop and PTECop analyzers
- breaking-change detection against previous versions
- AL-Go for GitHub and BcContainerHelper for CI
- an AL LSP server

These make compiler-checked AI generation practical (see AI). Marketplace publishing also needs a CA code-signing certificate, registered affixes and an assigned object ID range. Rates: no partner rate cards were found. US contractor postings show about $45–65/h and freelance sites $20–60/h (2026).
**Label:** VERIFIED (language, tooling, requirements); REPORTED (rates)
**Sources:** https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-checklist-submission, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/al-agent-tools/al-agent-tools-overview, https://www.dice.com/job-detail/b0d982c5-5036-4e44-8228-279bfff255cf, https://flexiple.com/businesscentral

#### RIGID/FLEXIBLE
**Genuinely rigid**
- **Upgrade cadence.** Online customers must take two major upgrades a year on Microsoft's calendar. An extension that falls behind can be automatically uninstalled or delisted.
- **No base-code edits online.** Only Embed ISVs can ship a modified Base App.
- **Additive schema.** Table schemas are effectively add-only in production; breaking changes need ForceSync, which risks data loss.
- **No per-extension isolation.** There is no runtime sandbox or capability model. One throwing subscriber fails the whole host transaction, and the outbound-HTTP toggle is the only per-app permission an admin grants.
- **Coarse dependencies.** Only app-level minimum versions, with no "provides"/"requires" service contracts.
- **Marketplace overhead.** A CA certificate, affixes, ID ranges and AppSourceCop compliance raise the cost for small publishers.

**Genuinely flexible**
- **Rich, typed extension surface.** Events, table and page extensions, interfaces and permission set extensions all compile against downloaded symbols.
- **No-downtime lifecycle.** Install, update and uninstall need no restart, can be scheduled, and keep data on uninstall by default.
- **Automated checking.** Compile-time checks against every targeted release, plus Microsoft's proactive compatibility checks on customers' production PTEs.
- **Third-party distribution.** Both Marketplace apps and private PTEs are supported.
- **Cross-tenant Intercompany.** Peer-to-peer over the API.
- **Same model on-premises.** Supported through 2028 for v29.

Sources: https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/app-maintain, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-events-isolated, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-extension-types-and-scope, https://learn.microsoft.com/en-us/dynamics365/business-central/intercompany-how-setup

#### AI
- **AL agent tools.** For AL Language extension 17.0 and later. GitHub Copilot in Agent mode and any MCP agent can call `al_build`, `al_compile`, `al_publish`, `al_downloadsymbols`, `al_symbolsearch`, `al_getdiagnostics`, `al_getnextobjectid` and the debug tools. Copilot "can chain tools automatically", for example build, then diagnostics, fixes, rebuild and publish. The same tools run headless through the **AL MCP Server** (`altool launchmcpserver`, STDIO/HTTP, .NET 8; examples include Claude Desktop and CI agents). The **AL LSP Server** (`altool launchlspserver`) gives semantic navigation across projects. **VERIFIED** — https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/al-agent-tools/al-agent-tools-overview
- **Business Central MCP server.** Online only, at `https://mcp.businesscentral.dynamics.com`. It is read-only by default; admins enable API tools for create, modify, delete and actions, plus Data Query Tools (preview). It runs under the signed-in user's identity and permissions. It works with VS Code/GitHub Copilot, Copilot Studio, Claude and ChatGPT, and Microsoft plans to charge for the MCP tools. **VERIFIED** — https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/ai/mcp-overview
- **AI development toolkit (preview).** Used to design and code agents in AL (register an agent, Tasks AL API, export a UI-built agent to code), with an AI Test Tool for evaluation datasets and agent tests. Microsoft publishes community "vibe-coding" AL guideline rules. **VERIFIED** — https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/ai/ai-development-toolkit-landing-page

### Appendix A — Salesforce Platform (2GP managed and unlocked packages, AgentExchange / formerly AppExchange)

> Method note: developer.salesforce.com returned HTTP 403 to every WebFetch on 2026-12-06, and help.salesforce.com renders no text. Facts taken only from search-result excerpts of those official pages are labelled REPORTED, not VERIFIED. VERIFIED facts come from fetched Trailhead, salesforce.com and Salesforce Architect pages.

#### D1
**Answer:** The unit is a package: a second-generation managed package (2GP, namespaced, for ISVs) or an unlocked package (often without a namespace, for internal teams). Packages are declared in `sfdx-project.json`, which sets the namespace, API version, package aliases and, per package directory, explicit `dependencies` (package plus version, with the keywords NEXT, LATEST and RELEASED; LATEST/RELEASED only when both packages share a Dev Hub). Version numbers are semantic-like (major.minor.patch.build). Dependencies are package-to-package only. I found no way to declare provided or required services or interfaces. The callable surface across namespaces is `global` Apex, which I know from memory and did not confirm on a fetched page.
**Label:** VERIFIED (manifest, dependencies, keywords); UNKNOWN/not confirmed (global Apex as API surface; absence of service-level provides/requires is my reading of the docs)
**Sources:** https://trailhead.salesforce.com/content/learn/modules/second-generation-managed-packages/prepare-to-build-a-secondgeneration-managed-package, https://trailhead.salesforce.com/content/learn/modules/unlocked-packages-for-customers/build-your-first-unlocked-package, https://developer.salesforce.com/docs/platform/pkg2-dev/guide/sfdx-dev-dev2gp-get-ready-promote.html

#### D2
**Answer:** A subscriber admin installs or upgrades a package in a production or sandbox org through an installer (choosing Admins Only, All Users or Specific Profiles), with no server restart. The ISV can push major, minor or patch upgrades to one or all subscriber orgs with no action from the customer. Push upgrades need special permission granted through a Partner Community support case, and Salesforce "strongly recommends" scheduling them off-peak. With 2GP the ISV can instead mark a "recommended version" that subscribers choose to upgrade to. Downgrades are not supported. Salesforce upgrades the platform itself three times a year (Spring about February, Summer about June, Winter about October). Trailhead describes these as automatic, "with just five minutes of scheduled maintenance time".
**Label:** VERIFIED
**Sources:** https://trailhead.salesforce.com/content/learn/modules/second-generation-managed-packages/explore-subscriber-experience-of-packages, https://trailhead.salesforce.com/content/learn/modules/appexchange_app_updates/appexchange_app_updates_distribute, https://trailhead.salesforce.com/content/learn/modules/sf_releases/sf_releases_start

#### D3
**Answer:** Salesforce blocks the uninstall when other components still reference the package's components. For example, a package component on a standard object that another component references, or custom fields used by Einstein Prediction Builder or Case Classification, must have those references removed first. Uninstalling deletes the package's components and their data. The admin can save an export file of the package's custom app data (documents and formula values excluded), which Salesforce keeps on the server for about two days (≈48 h) and then deletes. I found nothing documenting how in-flight transactions behave during an uninstall.
**Label:** REPORTED (official install-guide and packaging-guide text seen only as search excerpts; page fetch blocked)
**Sources:** https://developer.salesforce.com/docs/platform/appexchange-install-guide/guide/appexchange-install-postinstall.html, https://developer.salesforce.com/docs/atlas.en-us.264.0.pkg1_dev.meta/pkg1_dev/packaging_uninstall.htm, https://developer.salesforce.com/docs/atlas.en-us.252.0.pkg2_dev.meta/pkg2_dev/sfdx_dev_dev2gp_installed_pkgs_uninstall.htm

#### D4
**Answer:** All tenants share one multitenant platform. Apex "guards closely against runaway code by enforcing limits" so that code cannot "monopoliz[e] shared resources", for example 100 synchronous SOQL queries and 150 DML statements per transaction. Package code runs in the customer's org and database. By default "Apex code has access to all objects and fields. Object permissions, field-level security, and sharing rules aren't applied for the current user." Developers opt in to enforcement with `with sharing`, `WITH USER_MODE` and `insert as user`. Per the versioned-behavior notes, from API 67.0 classes without a sharing declaration run in the current user's context. The ISV ships permission sets, which the admin assigns after install. A package has no capability manifest that limits what its code can touch. Isolation comes from the namespace (name prefixes, plus protected or obfuscated components) and not from a sandbox. On the client side, Lightning Web Security (the default for new orgs, replacing Lightning Locker since Spring '22) isolates JavaScript from each namespace in its own sandbox.
**Label:** VERIFIED (limits, default data access, sharing keywords, LWS); REPORTED (API 67.0 sharing change, from a search excerpt of official docs)
**Sources:** https://trailhead.salesforce.com/content/learn/modules/apex_database/apex_database_intro, https://trailhead.salesforce.com/content/learn/modules/apex_basics_dotnet/execution_context, https://trailhead.salesforce.com/content/learn/modules/secure-clientside-development/build-secure-apps-with-lightning-web-components, https://developer.salesforce.com/docs/atlas.en-us.apexcode.meta/apexcode/versioned_behavior_changes.htm

#### D5
**Answer:** Packages extend the platform through metadata: custom objects and fields, Apex classes and triggers, Flows, Lightning Web Components, Platform Events, custom metadata types, and permission sets. Every customer runs the same multitenant, metadata-driven version, so a package cannot change Salesforce's own code. It can only add metadata and hook into documented points such as triggers and flows. Inside a package, "many components can only be edited by you, the developer", while subscriber customizations such as page-layout edits persist across package upgrades.
**Label:** VERIFIED (same version for all tenants; subscriber/developer edit rules); REPORTED (the list of extension metadata types, from memory and Trailhead topic titles)
**Sources:** https://trailhead.salesforce.com/content/learn/modules/sf_releases/sf_releases_start, https://trailhead.salesforce.com/content/learn/modules/second-generation-managed-packages/explore-subscriber-experience-of-packages, https://trailhead.salesforce.com/content/learn/modules/apex_triggers/apex_triggers_intro

#### D6
**Answer:** Every Apex class and trigger is stored with the version settings of the API version it was saved with, including the version of each managed package it references. Code therefore stays "bound to versions with specific, known behavior" while the platform changes three times a year, and managed-package versioning keeps "backwards compatibility for existing subscribers". Old API versions are eventually retired. Versions 7.0 to 20.0 were retired in Summer '22 and 21.0 to 30.0 in Summer '25, after which calls fail with REST 410 GONE. Versions 31.0 to 40.0 are deprecated from Summer '27 and retire in Summer '28. Salesforce gives at least one year's notice. I found no official figure for how often packages break on a release.
**Label:** REPORTED (official Apex and API End-of-Life pages seen as search excerpts; fetch blocked)
**Sources:** https://developer.salesforce.com/docs/atlas.en-us.264.0.apexcode.meta/apexcode/apex_classes_version_settings_intro.htm, https://developer.salesforce.com/docs/atlas.en-us.apexcode.meta/api/apex_manpkgs_package_versions.htm, https://developer.salesforce.com/docs/atlas.en-us.api_rest.meta/api_rest/api_rest_eol.htm

#### D7
**Answer:** A 2GP managed package version cannot be promoted to Released unless it was built with `--code-coverage` and reaches at least 75% Apex coverage. Every trigger must have some coverage, and promotion cannot be reversed. To list a paid solution, the ISV must pass the AgentExchange (formerly AppExchange) security review. It costs $999 per attempt, free solutions are exempt, and managed packages must include Salesforce Code Analyzer scan reports. The review tests against the OWASP Top 10, and failing to enforce CRUD/FLS is the most common reason for failure. New versions need only an attestation in the Partner Console. Solutions are typically re-reviewed about once a year, and Product Security can ask for a review at any time.
**Label:** VERIFIED (security review, fee, Code Analyzer, attestation; 75% rule confirmed on Trailhead: "the Apex code must meet a minimum 75% code coverage requirement, and every Apex Trigger in a package needs test coverage")
**Sources:** https://trailhead.salesforce.com/content/learn/modules/isv_security_review/isv_security_review_submit, https://trailhead.salesforce.com/content/learn/modules/isv_security_review/isv_security_review_intro, https://developer.salesforce.com/docs/platform/pkg2-dev/guide/sfdx-dev-dev2gp-code-coverage.html, https://trailhead.salesforce.com/content/learn/modules/second-generation-managed-packages/discover-the-2gp-package-development-workflow

#### D8
**Answer:** Governor limits stop runaway code within its transaction and protect other tenants ("guards closely against runaway code… prevent code from monopolizing shared resources"). Inside one org, though, all packages' triggers and flows on the same record run in the same transaction. An unhandled exception or a limit breach in one package's code therefore rolls back the whole transaction, including other packages' work and the user's save. I did not confirm that cross-package effect on a fetched page.
**Label:** VERIFIED (limit containment); REPORTED (shared-transaction rollback across packages, from memory, not confirmed on a fetched page)
**Sources:** https://trailhead.salesforce.com/content/learn/modules/apex_database/apex_database_intro, https://trailhead.salesforce.com/content/learn/modules/apex_basics_dotnet/execution_context

#### D9
**Answer:** Setup Audit Trail records Setup changes with the user and the date, and keeps them "for at least the last 180 days". The UI shows the 20 most recent changes, and the full 180 days can be downloaded. Package installs and uninstalls appear in it, according to a third-party help center.
**Label:** REPORTED (180 days from an official SetupAuditTrail object excerpt; install/uninstall tracking from a third-party source only)
**Sources:** https://developer.salesforce.com/docs/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_setupaudittrail.htm, https://apto.help.buildout.com/en/articles/7920089-view-setup-audit-trail

#### D10
**Answer:** Yes: third-party (ISV) packages install and run inside the customer's org. The native org-to-org feature, Salesforce to Salesforce (S2S), is being retired: it can no longer be enabled in new orgs from Spring '26, and it is fully retired in Spring '27. Salesforce's recommended replacements are all hub-based or centrally licensed. They include Experience Cloud (partners work inside your org), Partner Connect (Beta, a synced copy), the Salesforce Connect cross-org adapter (external objects, add-on license, counts against API limits), Data Cloud One (one home org with companion orgs), Data 360-to-Data 360 data sharing (read-only data lake objects, uses credits in both orgs), and MuleSoft. I found no native peer-to-peer exchange between orgs of two different companies.
**Label:** VERIFIED (Architect blog dated 2026-11-20); REPORTED (Spring '26 new-org block, from third-party posts)
**Sources:** https://salesforce.com/blog/salesforce-to-salesforce-replacement-architecture, https://clonepartner.com/blog/salesforce-to-salesforce-retirement-spring-2027-migration-guide/, https://trailhead.salesforce.com/content/learn/modules/second-generation-managed-packages/explore-subscriber-experience-of-packages

#### D11
**Answer:** No on-premise or local deployment option. The platform is delivered only as a multitenant cloud service, with all customers on the same version and upgraded automatically. A Salesforce on-premise product is absent from every source. Mobile offline support (for example, Briefcase) is partial and was not verified here.
**Label:** REPORTED (follows from the multitenant, auto-upgrade description; I found no explicit "no on-prem" statement)
**Sources:** https://trailhead.salesforce.com/content/learn/modules/sf_releases/sf_releases_start, https://trailhead.salesforce.com/content/learn/modules/apex_database/apex_database_intro

#### D12
**Answer:** The salesforce.com partners page (undated, live in late 2026) cites "over 9,000 vetted apps". In April 2026, AppExchange and the Slack Marketplace merged into AgentExchange. Press reports from then cite more than 10,000 Salesforce and partner apps, more than 2,600 Slack apps and agents, and 186,000 reviews, and one critique counts 13,600+ listings. Installs passed 13 million by March 2025. Salesforce's 2026 Trailblazer 20th-anniversary story cites a community of "millions", 151M+ Trailhead badges, 1.48M certifications earned and 700+ community groups. Diginomica (September 2026) cites 23M Trailblazers.
**Label:** VERIFIED (9,000+ apps; 151M badges, 1.48M certifications); REPORTED (AgentExchange merger counts, installs, 23M)
**Sources:** https://www.salesforce.com/partners/, https://www.salesforce.com/news/stories/trailblazers-twentieth-anniversary/, https://ppc.land/agentexchange/, https://diginomica.com/node/31119

#### D13
**Answer:** Developers write Apex (a typed, Java-like language) on the server, Lightning Web Components (JavaScript/HTML) in the UI, and declarative Flow. The CLI (`sf`) and `sfdx-project.json` drive the 2GP build. Shipping a managed package requires 75% test coverage, the security review ($999), and annual re-attestation. Salesforce runs a Platform Developer certification with a release-by-release maintenance module (for example Winter '26). Partner day rates: none found in official sources. Apex's static types and the org schema exposed through the DX MCP server give AI tools structured context.
**Label:** VERIFIED (languages and fees via the D7 and D4 pages); REPORTED (certification); UNKNOWN (partner day rates)
**Sources:** https://trailhead.salesforce.com/content/learn/modules/platform-developer-certification-maintenance-winter-26/maintain-your-platform-developer-certification-for-winter-26, https://trailhead.salesforce.com/content/learn/modules/isv_security_review/isv_security_review_submit, https://trailhead.salesforce.com/content/learn/modules/second-generation-managed-packages/prepare-to-build-a-secondgeneration-managed-package

#### RIGID/FLEXIBLE
**Genuinely rigid:** Salesforce is cloud-only and multitenant: every tenant runs the same version, upgraded three times a year on Salesforce's schedule, and a package can never modify platform code (https://trailhead.salesforce.com/content/learn/modules/sf_releases/sf_releases_start). Package dependencies are whole package versions, with no service or interface contracts. Managed 2GP cannot be downgraded, and a patch cannot add metadata (https://trailhead.salesforce.com/content/learn/modules/second-generation-managed-packages/explore-subscriber-experience-of-packages). Hard per-transaction governor limits apply to every package's code. Packages cannot declare a least-privilege capability model, because Apex runs with full object and field access unless the developer opts into user mode. Cross-company exchange is retreating from peer-to-peer: S2S retires in Spring '27 in favour of hub-style Experience Cloud, Data 360 sharing, Connect or MuleSoft (https://salesforce.com/blog/salesforce-to-salesforce-replacement-architecture).

**Genuinely flexible:** Install and upgrade happen without downtime, through the admin installer or ISV push upgrades to any set of orgs (https://trailhead.salesforce.com/content/learn/modules/appexchange_app_updates/appexchange_app_updates_distribute). Per-class API-version pinning keeps old code's behavior stable across releases. The metadata model is rich (objects, triggers, Flows, LWC, events, custom metadata, permission sets), and subscriber customizations survive package upgrades. Front-end code gets real namespace isolation through Lightning Web Security (https://trailhead.salesforce.com/content/learn/modules/secure-clientside-development/build-secure-apps-with-lightning-web-components). There is a large, vetted marketplace with a mandatory security review and a test-coverage gate.

#### AI
- **Agentforce Vibes** (announced on the Salesforce Developers blog on 2025-10-01): "enterprise vibe coding" in a web IDE or a VS Code extension, also running in Cursor and Windsurf. A dev agent plans, writes code and generates test cases, using a model of your choice. MCP tools come from the Salesforce DX MCP Server. **VERIFIED** (product page): https://www.salesforce.com/agentforce/developers/vibe-coding/ ; blog (REPORTED, fetch blocked): https://developer.salesforce.com/blogs/2025/10/unleash-your-innovation-with-agentforce-vibes-vibe-coding-for-the-enterprise
- **Salesforce DX MCP Server**: a local MCP server that queries org schema and metadata, reads existing Apex, triggers and LWC, and understands permission sets and profiles to ground generated Apex. **VERIFIED** (Trailhead): https://trailhead.salesforce.com/content/learn/modules/einstein-for-developers/supercharge-your-development-with-mcp-integration. It entered Developer Preview in May 2025, and some tools (for example run_apex_test) are listed as GA in the 264.0 docs. **REPORTED**: https://developer.salesforce.com/docs/platform/sfdx-dev/guide/sfdx-dev-mcp.html
- **Agentforce for Developers, Apex test case generation** (formerly Einstein for Developers): generates Apex unit tests and is enabled by default. A known issue is that it does not generate test data. **REPORTED**: https://developer.salesforce.com/docs/platform/einstein-for-devs/guide/einstein-apextestcasegen.html
- **Salesforce Hosted MCP Servers** went GA on 2026-04-29, and the Developer Edition now includes the Agentforce Vibes IDE, which generates Apex, LWC, triggers and test classes. **REPORTED**: https://developer.salesforce.com/blogs/2026/04/salesforce-hosted-mcp-servers-are-now-generally-available, https://developer.salesforce.com/blogs/2026/04/new-developer-edition-agentforce-vibes-claude-mcp
- **Code Analyzer**, required for the security review, is also an MCP toolset. **REPORTED** (blog excerpt).

### Appendix A — Frappe Framework / ERPNext (v15, v16; self-hosted bench and Frappe Cloud)

#### D1
**Answer:** The unit of extension is an "app": a Python package (created by `bench new-app`) with a `hooks.py` that wires it into the framework. Dependencies come from two places. `required_apps` in hooks.py names other apps by name, `org/repo` or git URL with an optional `@branch`, and installs them first, but it carries no version constraint. `pyproject.toml` is now mandatory on Frappe Cloud and declares the supported framework range under `[tool.bench.frappe-dependencies]` (for example `frappe = ">=16.0.0-dev,<17.0.0"`). Frappe Cloud checks that range when you add, install or update an app. There is no concept of an app declaring services it provides or requires, and app-to-app versions can only be pinned through ordinary pip `[project] dependencies`.
**Label:** VERIFIED
**Sources:** https://docs.frappe.io/framework/user/en/python-api/hooks, https://docs.frappe.io/cloud/custom-apps/app-versioning/versioning, https://github.com/frappe/frappe/blob/version-16/frappe/installer.py (`install_app`, `parse_required_app_name`), https://github.com/frappe/erpnext/blob/develop/pyproject.toml

#### D2
**Answer:** On a self-hosted bench the flow is `bench get-app` (clones the repo and pip-installs it into the bench venv), then `bench --site X install-app` (syncs DocTypes, fixtures and jobs, then runs the `after_install` hooks). Upgrades go through `bench update`, which does "backup, pull, setup requirements, build, run patches and restart bench". The restart is needed because the gunicorn and worker processes must reload the Python code. Writes stop while a site is in `maintenance_mode`. In v16 reads continue by default (`allow_reads_during_maintenance`, which gives read-only mode). On Frappe Cloud, adding or updating an app builds a new image, creates a new bench from it and moves the site over. The docs warn of "some downtime". Shared benches update only between 21:00 and 05:00 in the site's timezone, take a backup first, and are "usually less than one minute" of downtime. Install, uninstall and upgrade are done by the site's System Manager or the bench operator, through the CLI or the Frappe Cloud dashboard.
**Label:** VERIFIED (the bench, zero-downtime and in-place-update docs plus the app.py source); the 21:00–05:00 window and "under one minute" figure are REPORTED (seen only in a search summary of the Frappe Cloud doc, which I did not fetch)
**Sources:** https://docs.frappe.io/framework/user/en/bench/bench-commands, https://docs.frappe.io/framework/user/en/zero*_downtime_migrations, https://docs.frappe.io/cloud/in-place-updates, https://docs.frappe.io/cloud/keep-your-erpnext-site-up-to-date, https://github.com/frappe/frappe/blob/version-16/frappe/app.py

#### D3
**Answer:** `bench --site X uninstall-app <app>` refuses to run if another installed app lists it in `required_apps` ("App X is a dependency of Y. Uninstall Y first."), unless `--force` is passed. It asks for confirmation ("All doctypes (including custom) and modules belonging to this app will be deleted"), takes a database backup unless `--no-backup` is given, and offers `--dry-run` to list the DocTypes it would delete. It then runs the `before_uninstall` hooks and drops the app's modules, DocTypes and their tables, so the data is deleted. Nothing in the command drains in-flight operations such as queued background jobs or open requests; it simply deletes.
**Label:** VERIFIED (read from source)
**Sources:** https://github.com/frappe/frappe/blob/version-16/frappe/installer.py (`remove_app`), https://github.com/frappe/frappe/blob/version-16/frappe/commands/site.py (`uninstall-app` options)

#### D4
**Answer:** App code is imported and called directly inside the same Python processes (gunicorn and the RQ workers) as the framework and every other app. Hooks are resolved with `frappe.get_attr(...)()`. App code has full ORM and raw SQL access through `frappe.db`. Roles and permissions govern users and API calls; they do not limit app code, and there is no declared capability model for apps. The only sandbox is for UI-created Server Scripts, which run under RestrictedPython with a whitelisted API. Since v15 Server Scripts are disabled by default (`server_script_enabled`), and Frappe Cloud allows them only on private benches.
**Label:** VERIFIED (Server Script sandbox from the docs; in-process execution from source); "no capability model for app code" is VERIFIED only in that the hooks reference and source show none
**Sources:** https://docs.frappe.io/framework/user/en/desk/scripting/server-script, https://github.com/frappe/frappe/blob/version-16/frappe/installer.py, https://docs.frappe.io/framework/user/en/python-api/hooks

#### D5
**Answer:** Behaviour changes through hooks in hooks.py:
- `doc_events`: CRUD and lifecycle events on any DocType.
- `override_whitelisted_methods`: replaces a core API method, which must keep the same signature.
- `override_doctype_class`: fully replaces a DocType's controller class. The installer warns when two apps override the same class.
- `extend_doctype_class` (v16+): mixes methods into an existing class, applied in hook order across apps.
- Also scheduler events, `has_permission` and `permission_query_conditions`, and JS hooks (`doctype_js`, `app_include_js`).

Schema changes ship as Custom Fields and Property Setters exported as `fixtures`. Base code cannot be edited in place, but because apps run in the same process, monkey-patching any framework function at import time is possible and common.
**Label:** VERIFIED (the hooks list and v16 `extend_doctype_class`); that monkey-patching is common is REPORTED (community practice, not stated in the docs)
**Sources:** https://docs.frappe.io/framework/user/en/python-api/hooks, https://github.com/frappe/frappe/blob/version-16/frappe/installer.py

#### D6
**Answer:** Major versions bring breaking changes, and each one ships an official migration wiki.
- v15 needs Python 3.11 and Node 18. It replaced setup.py with pyproject.toml, dropped several indirect Python dependencies, and moved Event Streaming out into a separate app.
- v16 lists 33 change sections, 32 of which can affect custom apps. Examples: Python 3.14+ and Node 24+; `has_permission` hooks must explicitly return True; default sorting changes from `modified` to `creation`; `frappe.db.commit()` is no longer allowed in document hooks; some methods are POST-only; Blog and Newsletter moved out of core.

Support policy: v14 reached EOL on 31 Jan 2026, v15 is planned to reach EOL at the end of 2027, and v16 at the end of 2029. Upgrades must go one major version at a time.
**Label:** VERIFIED (migration wikis and support page); "one major version at a time" is REPORTED (seen only in a search summary of Frappe material, not fetched)
**Sources:** https://github.com/frappe/frappe/wiki/Migrating-to-version-15, https://github.com/frappe/frappe/wiki/Migrating-to-version-16, https://frappe.io/support-versions

#### D7
**Answer:** There is no code signing anywhere. On self-hosted benches, `bench get-app` installs any git repository with no verification. Frappe Cloud Marketplace listing requires:
- the app is open source (MIT or GPL-compatible) and hosted on GitHub, owned by the publisher;
- a passing GitHub Actions (or similar) workflow for tests and linters;
- a manual review in which "the Frappe Cloud team checks the app for security, code quality and these guidelines", with automated checks shown on an "Audit Reports" tab and possibly a demo video.

Each push creates a release that must be submitted for approval ("Awaiting Approval"). The docs don't say how deep the review of later releases is, and they set no test-coverage threshold.
**Label:** VERIFIED
**Sources:** https://docs.frappe.io/cloud/marketplace/publishing-an-app-to-marketplace, https://docs.frappe.io/cloud/marketplace, https://docs.frappe.io/cloud/marketplace/marketplace-guidelines

#### D8
**Answer:** There is no containment. All apps share one process, database and set of hooks, and every installed app's hooks are loaded on every request. An app can therefore raise inside another app's `doc_events`, override the same class or method, or corrupt shared tables. `bench migrate` runs every app's patches and syncs in one locked pass. Each step commits, or rolls back on exception, and a failing patch aborts the migration for the whole site. On Frappe Cloud a regular update runs in a new container, and if it fails the site is moved back to the old build. The docs call in-place updates "less safe" because a failure "can take your site down".
**Label:** VERIFIED (migrate atomicity and the in-place-update warning from source and docs); "an import error in one app breaks the whole site" is inferred from the source design, not stated in the docs
**Sources:** https://github.com/frappe/frappe/blob/version-16/frappe/migrate.py, https://docs.frappe.io/cloud/in-place-updates, https://docs.frappe.io/cloud/keep-your-erpnext-site-up-to-date

#### D9
**Answer:**
- **Self-hosted:** the site keeps only the current state. That is the `installed_apps` global plus the "Installed Applications" single DocType, a table of app_name, app_version, git_branch and setup flags. It does not enable change tracking, so it keeps no history of who installed or uninstalled an app, or when.
- **Frappe Cloud:** the "Site Activity" DocType records actions including "Install App", "Uninstall App", "Migrate" and "Update", along with the team and agent job. As a standard Frappe document it carries the owner and creation timestamp, which give the actor and the time.
**Label:** VERIFIED (read from the DocType JSON source)
**Sources:** https://github.com/frappe/frappe/blob/version-16/frappe/core/doctype/installed_application/installed_application.json, https://github.com/frappe/frappe/blob/version-16/frappe/installer.py (`add_to_installed_apps`), https://github.com/frappe/press/blob/develop/press/press/doctype/site_activity/site_activity.json

#### D10
**Answer:** Yes for third-party code: any app from any git repo can be installed into a customer's site on a self-hosted bench, and on Frappe Cloud through the Marketplace or a private bench. Cross-company data exchange does not happen between instances. ERPNext inter-company invoicing ("Represents Company") works only between Companies "in the same ERPNext site". The old Event Streaming module for site-to-site sync was moved out of core in v15 (PR #17910), and the `frappe/event_streaming` repo has been archived since 2023. There is no native peer-to-peer link between the instances of two companies; integration goes through REST or webhooks.
**Label:** VERIFIED
**Sources:** https://docs.frappe.io/erpnext/inter-company-invoices, https://github.com/frappe/frappe/wiki/Migrating-to-version-15, https://github.com/frappe/event_streaming (archived)

#### D11
**Answer:** Yes. It is fully self-hostable on-premise or on a local machine. Frappe Framework is MIT-licensed and ERPNext is GPL-3.0. Once the apps are fetched and built, nothing requires internet access or a Frappe service at runtime.
**Label:** VERIFIED for the licences (GitHub API). "Runs offline" is REPORTED: it follows from the self-hosted bench architecture, and no doc states it explicitly.
**Sources:** https://github.com/frappe/frappe, https://github.com/frappe/erpnext, https://docs.frappe.io/framework/user/en/bench/bench-commands

#### D12
**Answer:** As of 2026-12-06:
- **Frappe Cloud Marketplace:** "Showing 408 apps".
- **GitHub:** frappe/frappe has 11,211 stars, 5,597 forks and about 1,104 contributors (anonymous included). frappe/erpnext has 41,901 stars, 13,730 forks and about 968 contributors.
- **Partners:** the partner page claims partners in "30+ countries" but gives no count.
**Label:** VERIFIED (marketplace page and GitHub API, fetched 2026-12-06); the partner count is UNKNOWN
**Sources:** https://cloud.frappe.io/marketplace, https://github.com/frappe/frappe, https://github.com/frappe/erpnext, https://frappe.io/partners

#### D13
**Answer:** Apps are written in Python on the server and JavaScript in the client: classic Desk JS, and Vue through Frappe UI for newer apps. DocTypes are defined as JSON. There are no typed contracts between apps. Hooks are untyped string paths to functions, and DocType controllers are only partly typed (v15+ autogenerates type annotations for fields). That gives AI a uniform, well-documented structure, but no compiler-checked interface. The partner page says partners are "ERPNext-certified" without defining the certification. I found no published day rates.
**Label:** VERIFIED for the languages and the partner wording. The DocType type annotations are REPORTED (from memory, not fetched). Rates are UNKNOWN.
**Sources:** https://docs.frappe.io/framework/user/en/python-api/hooks, https://frappe.io/partners

#### RIGID/FLEXIBLE
**Genuinely rigid:**
- No isolation. Every app runs in-process with full database access, and only UI Server Scripts are sandboxed.
- Dependencies are declared by name only (`required_apps`), with framework compatibility as a single range in pyproject.toml. Apps cannot declare services they provide or require, or versions of each other.
- Uninstalling drops the app's tables, with only a backup as the safety net.
- Major versions (one a year: v15, v16) break custom apps across dozens of documented points, and each line is supported for about 2–3 years.
- Any app change needs a rebuild and restart (Frappe Cloud: a new image and a site move), with brief downtime or read-only mode.
- Data exchange between companies is single-site only. Event Streaming was dropped from core and its repo archived.

**Genuinely flexible:**
- Almost anything can be overridden: doc_events, method and class overrides, v16 `extend_doctype_class` for apps that coexist cooperatively, plus Custom Fields and Property Setters, fixtures, and runtime monkey-patching.
- Everything is MIT/GPL open source and fully self-hostable.
- Apps install from any git repo.
- A large ecosystem: 408 marketplace apps, and about 42k GitHub stars for ERPNext.

Sources: https://docs.frappe.io/framework/user/en/python-api/hooks, https://github.com/frappe/frappe/wiki/Migrating-to-version-16, https://frappe.io/support-versions, https://docs.frappe.io/cloud/in-place-updates

#### AI
**Answer:** Frappe v16 ships a built-in MCP server at `/api/v2/mcp` (configured under System Settings > AI Agents) along with `frappectl`. Its 13 tools cover discovering DocTypes and methods, document CRUD, and calling whitelisted methods. It acts as the logged-in user with normal permission checks. "No tool creates or changes DocTypes", so it is for data and operations, not for building apps. I found no official AI feature for generating apps or extensions. AI app builders exist only as third-party community MCP servers or apps, such as frappe-dev-mcp-server and ERPSmith.
**Label:** VERIFIED for the official MCP server. The community tools are REPORTED. An official AI app builder is UNKNOWN (none found).
**Sources:** https://docs.frappe.io/framework/guides-integration/mcp, https://github.com/sajmustafake/frappe-dev-mcp-server, https://discuss.frappe.io/t/erpsmith-an-ai-dev-copilot-for-erpnext-free-mit-frappe-v15-and-v16/165256
