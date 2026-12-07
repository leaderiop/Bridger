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

