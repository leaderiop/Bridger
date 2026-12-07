# Odoo

Scope: Odoo 18.0 (Oct 2024) and 19.0 (Sep 2025), Community and Enterprise, on Odoo Online, Odoo.sh and on-premise. Odoo 20.0 came out in September 2026 (standard_extended_support doc), so 19.0 is no longer the newest major version. "Docs" means the official Odoo 19.0 documentation. It was read from the source of the official docs repo (github.com/odoo/documentation, branch 19.0), which produces the odoo.com/documentation pages. All sources were fetched 2026-12-06.

## D1
**Answer:** The unit of extension is a **module**: a Python package (Python models, XML data and views, OWL/JS assets) declared by a `__manifest__.py` dict. It has fields such as `name`, `version` ("should follow semantic versioning"), `depends` (a flat `list(str)` of module names, installed and loaded before the module), `external_dependencies` (`python`/`bin` keys; the module won't install if they are missing), `auto_install`, `data`, `assets`, `license` (default LGPL-3) and `pre_init/post_init/uninstall` hooks. `depends` takes names only, with no version ranges. There is no field for services a module PROVIDES or REQUIRES, with or without versions.
**Label:** VERIFIED
**Sources:** https://www.odoo.com/documentation/19.0/developer/reference/backend/module.html

## D2
**Answer:** **On-premise:** an admin installs, upgrades or uninstalls from the Apps menu ("Update Apps List" in developer mode when a module isn't listed), or with `-i`/`-u` on the CLI. A newly added Python module has to be on `addons_path` and needs a server restart before it can be imported. The docs don't state the restart; forum answers do (REPORTED). **Odoo.sh:** each push to production "updates the production server with the revised code and restarts" it. Bumping the manifest version triggers a module update, and "the instance will be held temporarily unavailable for maintenance". **Odoo Online (SaaS):** "incompatible with custom modules or modules from the Odoo Apps Store". Only data-only modules with no Python run there. Online customization goes through Studio (exportable as a `studio_customization` module).
**Label:** VERIFIED (restart for new Python code on-prem: REPORTED)
**Sources:** https://www.odoo.com/documentation/19.0/applications/general/apps_modules.html, https://www.odoo.com/documentation/19.0/developer/reference/cli.html, https://www.odoo.com/documentation/19.0/administration/odoo_sh/getting_started/branches.html, https://www.odoo.com/documentation/19.0/administration/odoo_online.html, https://apps.odoo.com/apps/faq, https://www.odoo.com/documentation/19.0/applications/studio/models_modules_apps.html, https://www.odoo.com/forum/help-1/custom-module-not-populating-in-apps-list-177168

## D3
**Answer:** "Uninstalling apps also deletes their database records". Because of dependencies, "uninstalling one app may uninstall multiple apps and modules". The Uninstall dialog lists "Apps to Uninstall" (plus "Show All" dependencies) and "Documents to Delete" before you confirm. Odoo advises testing on a duplicated database first. A module can run custom cleanup through `uninstall_hook`. No documentation was found on in-flight operations (requests, crons) during uninstall: UNKNOWN.
**Label:** VERIFIED (in-flight handling: UNKNOWN)
**Sources:** https://www.odoo.com/documentation/19.0/applications/general/apps_modules.html, https://www.odoo.com/documentation/19.0/developer/reference/backend/module.html

## D4
**Answer:** There is no sandbox. All modules load into the same Odoo server process and registry, with the full ORM and the database cursor (`env.cr.execute`). Access rights and record rules are "linked to specific users through groups", not to module code. Any code can call `sudo()`, which "simply bypasses access rights checks", or skip the ORM with raw SQL. The docs warn against both, but nothing stops either. The manifest has no capability or permission model.
**Label:** VERIFIED
**Sources:** https://www.odoo.com/documentation/19.0/developer/reference/backend/security.html, https://github.com/odoo/odoo/blob/19.0/odoo/orm/models.py (`sudo` docstring), https://www.odoo.com/documentation/19.0/developer/reference/backend/orm.html

## D5
**Answer:** The docs describe three model mechanisms:
- Classical inheritance: `_inherit` with a new `_name`.
- In-place extension: `_inherit` without `_name`, "replacing the previous version". It can override any method and call `super()`.
- Delegation: `_inherits`.

Views are extended with inherited views (`inherit_id`, xpath/position, `mode` extension/primary). Data records can be overridden by XML ID, and frontend OWL components can be patched. In practice a module can change almost any base behaviour, and Python monkey-patching of core functions is possible because modules share the process (monkey-patching: REPORTED, not documented as a feature).
**Label:** VERIFIED (monkey-patching: REPORTED)
**Sources:** https://www.odoo.com/documentation/19.0/developer/reference/backend/orm.html#inheritance-and-extension, https://www.odoo.com/documentation/19.0/developer/reference/user_interface/view_records.html

## D6
**Answer:** There is one major version a year (16.0 Oct 2022, 17.0 Nov 2023, 18.0 Oct 2024, 19.0 Sep 2025, 20.0 Sep 2026). Each gets 3 years of standard support. Extended support is paid, on Odoo.sh and on-prem only. SaaS minor versions ship every 2–3 months. Odoo Online forces a major upgrade every two years, and Odoo.sh after support plus 2 years. On-prem can stay indefinitely. Official stance: "If your database contains custom modules, it cannot be upgraded until a version of your custom modules is available for the target version". "If a change introduced by a new version breaks a customization, it is the responsibility of the maintainer of your custom module". The upgrade SLA covers standard apps and Studio customizations, not third-party or in-house modules without a maintenance contract. The process ("Upgrade a customized database") makes the module installable on an empty and then the upgraded DB, with migration scripts.
**Label:** VERIFIED
**Sources:** https://www.odoo.com/documentation/19.0/administration/standard_extended_support.html, https://www.odoo.com/documentation/19.0/administration/upgrade.html, https://www.odoo.com/documentation/19.0/developer/howtos/upgrade_custom_db.html

## D7
**Answer:** There is no signing and no mandatory code review. The Apps FAQ: "We do not currently review every module published, but we do take action when users report abusive behavior". The only automated gate found is the repository scan of `__manifest__.py`: "any error will unpublish all the modules from your repository". The Vendor Guidelines ban malicious behaviour (downloading or launching other executables, obfuscated code, stealing data) and require accurate metadata. No test-coverage requirement was found. Odoo takes 30% commission on app sales.
**Label:** VERIFIED
**Sources:** https://apps.odoo.com/apps/faq, https://apps.odoo.com/apps/vendor-guidelines

## D8
**Answer:** Modules share one process, one registry and one database, so a faulty module can break the whole instance or corrupt other modules' data. With raw SQL or `sudo()` there is no isolation boundary (see D4). Odoo.sh notes that changes can "prevent the server from restarting or [make] the module update fail". In that case the platform auto-reverts to the last good revision and rolls back the database. That protects deploys, but it is not runtime isolation. On-prem has no equivalent automatic rollback; this rests on the Odoo.sh doc only.
**Label:** VERIFIED (Odoo.sh revert); shared-process blast radius inferred from D4 docs
**Sources:** https://www.odoo.com/documentation/19.0/administration/odoo_sh/getting_started/branches.html, https://www.odoo.com/documentation/19.0/developer/reference/backend/security.html

## D9
**Answer:** There is no documented audit trail for the module lifecycle. In 19.0 the source only writes server log lines: `'User #%d triggered module installation'` and `'User #%d triggered module uninstallation'` (`ir_module.py`), with the timestamp in the log. These go to the log file, not a queryable DB audit record, and no equivalent line was seen for upgrade. `ir.module.module` rows carry the standard ORM `write_uid`/`write_date` of the last change only. On Odoo.sh the branch History tab shows "commit messages and their authors" and platform events (installation, update).
**Label:** REPORTED (from source code, not docs); no documented audit feature
**Sources:** https://github.com/odoo/odoo/blob/19.0/odoo/addons/base/models/ir_module.py, https://www.odoo.com/documentation/19.0/administration/odoo_sh/getting_started/branches.html

## D10
**Answer:**
- **Third-party code in a customer instance:** yes, but only on Odoo.sh or on-prem (not Online). The customer or its partner installs it, usually from the Apps store or a git repo.
- **Cross-company data exchange:** native inter-company transactions work only "within the same database" (multi-company). There is no native peer-to-peer exchange between two separate Odoo databases.
- **Cross-org documents:** these go over Peppol, where "Odoo acts as both an access point and an SMP". That is a hub/network model run by Odoo (registration free, also in Community).

**Label:** VERIFIED
**Sources:** https://www.odoo.com/documentation/19.0/applications/general/companies/multi_company.html, https://www.odoo.com/documentation/19.0/applications/finance/accounting/customer_invoices/electronic_invoicing.html, https://www.odoo.com/documentation/19.0/administration/odoo_online.html

## D11
**Answer:** Community (LGPL-3) can be self-hosted, with no subscription registration step documented. Enterprise on-prem is registered with a subscription code and needs outbound access to `services.odoo.com` (port 80, or 443 with `publisher_warranty_url`). The docs say "These ports must be kept open even after registering a database, as the update notification runs once a week". An Enterprise database can therefore run on-prem but is not designed to stay offline. The docs describe a registration error and a 30-day expiry countdown for user-count mismatches; what happens after long offline periods is not stated (UNKNOWN). Community fully offline: not explicitly documented, but no licence check exists.
**Label:** VERIFIED (Enterprise needs connectivity); Community offline: REPORTED/inferred
**Sources:** https://www.odoo.com/documentation/19.0/administration/on_premise.html, https://www.odoo.com/documentation/19.0/developer/reference/backend/module.html

## D12
**Answer:** The apps.odoo.com browse counter on 2026-12-06 read "70668 Apps found" for 19.0, "62742" for 18.0 and "45432" for 20.0. These are module listings, many duplicated across versions. Odoo's About Us page (undated, fetched 2026-12-06) claims "28,000,000 users", "21,000+ partners", "8,000+ employees", 50 main apps and "50,000+" community apps. An older snippet of the same page said 15M users / 16,000+ partners, so the figures change over time.
**Label:** VERIFIED (as displayed by Odoo; self-reported marketing figures)
**Sources:** https://apps.odoo.com/apps/modules/browse?series=19.0, https://apps.odoo.com/apps/modules/browse?series=18.0, https://apps.odoo.com/apps/modules/browse?series=20.0, https://www.odoo.com/page/about-us

## D13
**Answer:** Extensions are written in Python (ORM models), XML (views, data, security CSVs), and OWL/JavaScript for the web client. The tooling is weakly typed: Python with string-keyed `env['model.name']`, string field names in XML, and xpath patches. That gives an AI generator few machine-checked contracts. Mistakes appear at install or run time, not at compile time. Odoo sells a **functional** certification: Odoo 19 has 120 questions, 70% to pass, priced at 360 CAD / 220 CAD discounted on the page, and 18.0 was US$250. No official developer certification price was found. Developer rates come only from vendor blogs: roughly $70–200/h in Western Europe and $20–50/h offshore.
**Label:** VERIFIED (languages, certification); rates: REPORTED
**Sources:** https://www.odoo.com/documentation/19.0/developer/reference/backend/orm.html, https://www.odoo.com/slides/odoo-19-functional-certification-502, https://odoo.com/slides/odoo-18-functional-certification-442, https://ecosire.com/blog/odoo-implementation-cost-breakdown-2026, https://www.inwizards.com/blog/?p=2521

## RIGID/FLEXIBLE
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

## AI
- **Odoo 19 built-in AI (official docs):**
  - The AI app with agents (topics, tools, sources). Building or customizing agents needs the AI app.
  - "Ask AI" (Ctrl+K). The standard agent "cannot make changes to the database".
  - AI fields added through Studio, whose values are generated from a prompt.
  - AI server actions, where the AI "manager" picks a tool, a server action marked "Use in AI". Tools "must enforce business rules explicitly in Python code" and run "unconditionally" when called.
  - An AI webpage generator.

  These features automate business workflows at runtime. No official feature generates or validates modules or extension code (VERIFIED for the features listed; absence of module generation: VERIFIED as far as the 19.0 AI doc tree goes).
- **Third-party Apps store modules:** some claim to generate models, views or apps from prompts (e.g. `ovibecoder`, `odoo_remote_mcp`). These are vendor claims and were not verified (REPORTED).

**Sources:** https://www.odoo.com/documentation/19.0/applications/productivity/ai.html, https://www.odoo.com/documentation/19.0/applications/productivity/ai/agents.html, https://www.odoo.com/documentation/19.0/applications/productivity/ai/fields.html, https://www.odoo.com/documentation/19.0/applications/productivity/ai/server-actions.html, https://apps.odoo.com/apps/modules/19.0/ovibecoder
