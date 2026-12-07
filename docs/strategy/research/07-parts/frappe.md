# Frappe Framework / ERPNext (v15, v16; self-hosted bench and Frappe Cloud)

## D1
**Answer:** The unit of extension is an "app": a Python package (created by `bench new-app`) with a `hooks.py` that wires it into the framework. Dependencies come from two places. `required_apps` in hooks.py names other apps by name, `org/repo` or git URL with an optional `@branch`, and installs them first, but it carries no version constraint. `pyproject.toml` is now mandatory on Frappe Cloud and declares the supported framework range under `[tool.bench.frappe-dependencies]` (for example `frappe = ">=16.0.0-dev,<17.0.0"`). Frappe Cloud checks that range when you add, install or update an app. There is no concept of an app declaring services it provides or requires, and app-to-app versions can only be pinned through ordinary pip `[project] dependencies`.
**Label:** VERIFIED
**Sources:** https://docs.frappe.io/framework/user/en/python-api/hooks, https://docs.frappe.io/cloud/custom-apps/app-versioning/versioning, https://github.com/frappe/frappe/blob/version-16/frappe/installer.py (`install_app`, `parse_required_app_name`), https://github.com/frappe/erpnext/blob/develop/pyproject.toml

## D2
**Answer:** On a self-hosted bench the flow is `bench get-app` (clones the repo and pip-installs it into the bench venv), then `bench --site X install-app` (syncs DocTypes, fixtures and jobs, then runs the `after_install` hooks). Upgrades go through `bench update`, which does "backup, pull, setup requirements, build, run patches and restart bench". The restart is needed because the gunicorn and worker processes must reload the Python code. Writes stop while a site is in `maintenance_mode`. In v16 reads continue by default (`allow_reads_during_maintenance`, which gives read-only mode). On Frappe Cloud, adding or updating an app builds a new image, creates a new bench from it and moves the site over. The docs warn of "some downtime". Shared benches update only between 21:00 and 05:00 in the site's timezone, take a backup first, and are "usually less than one minute" of downtime. Install, uninstall and upgrade are done by the site's System Manager or the bench operator, through the CLI or the Frappe Cloud dashboard.
**Label:** VERIFIED (the bench, zero-downtime and in-place-update docs plus the app.py source); the 21:00–05:00 window and "under one minute" figure are REPORTED (seen only in a search summary of the Frappe Cloud doc, which I did not fetch)
**Sources:** https://docs.frappe.io/framework/user/en/bench/bench-commands, https://docs.frappe.io/framework/user/en/zero*_downtime_migrations, https://docs.frappe.io/cloud/in-place-updates, https://docs.frappe.io/cloud/keep-your-erpnext-site-up-to-date, https://github.com/frappe/frappe/blob/version-16/frappe/app.py

## D3
**Answer:** `bench --site X uninstall-app <app>` refuses to run if another installed app lists it in `required_apps` ("App X is a dependency of Y. Uninstall Y first."), unless `--force` is passed. It asks for confirmation ("All doctypes (including custom) and modules belonging to this app will be deleted"), takes a database backup unless `--no-backup` is given, and offers `--dry-run` to list the DocTypes it would delete. It then runs the `before_uninstall` hooks and drops the app's modules, DocTypes and their tables, so the data is deleted. Nothing in the command drains in-flight operations such as queued background jobs or open requests; it simply deletes.
**Label:** VERIFIED (read from source)
**Sources:** https://github.com/frappe/frappe/blob/version-16/frappe/installer.py (`remove_app`), https://github.com/frappe/frappe/blob/version-16/frappe/commands/site.py (`uninstall-app` options)

## D4
**Answer:** App code is imported and called directly inside the same Python processes (gunicorn and the RQ workers) as the framework and every other app. Hooks are resolved with `frappe.get_attr(...)()`. App code has full ORM and raw SQL access through `frappe.db`. Roles and permissions govern users and API calls; they do not limit app code, and there is no declared capability model for apps. The only sandbox is for UI-created Server Scripts, which run under RestrictedPython with a whitelisted API. Since v15 Server Scripts are disabled by default (`server_script_enabled`), and Frappe Cloud allows them only on private benches.
**Label:** VERIFIED (Server Script sandbox from the docs; in-process execution from source); "no capability model for app code" is VERIFIED only in that the hooks reference and source show none
**Sources:** https://docs.frappe.io/framework/user/en/desk/scripting/server-script, https://github.com/frappe/frappe/blob/version-16/frappe/installer.py, https://docs.frappe.io/framework/user/en/python-api/hooks

## D5
**Answer:** Behaviour changes through hooks in hooks.py:
- `doc_events`: CRUD and lifecycle events on any DocType.
- `override_whitelisted_methods`: replaces a core API method, which must keep the same signature.
- `override_doctype_class`: fully replaces a DocType's controller class. The installer warns when two apps override the same class.
- `extend_doctype_class` (v16+): mixes methods into an existing class, applied in hook order across apps.
- Also scheduler events, `has_permission` and `permission_query_conditions`, and JS hooks (`doctype_js`, `app_include_js`).

Schema changes ship as Custom Fields and Property Setters exported as `fixtures`. Base code cannot be edited in place, but because apps run in the same process, monkey-patching any framework function at import time is possible and common.
**Label:** VERIFIED (the hooks list and v16 `extend_doctype_class`); that monkey-patching is common is REPORTED (community practice, not stated in the docs)
**Sources:** https://docs.frappe.io/framework/user/en/python-api/hooks, https://github.com/frappe/frappe/blob/version-16/frappe/installer.py

## D6
**Answer:** Major versions bring breaking changes, and each one ships an official migration wiki.
- v15 needs Python 3.11 and Node 18. It replaced setup.py with pyproject.toml, dropped several indirect Python dependencies, and moved Event Streaming out into a separate app.
- v16 lists 33 change sections, 32 of which can affect custom apps. Examples: Python 3.14+ and Node 24+; `has_permission` hooks must explicitly return True; default sorting changes from `modified` to `creation`; `frappe.db.commit()` is no longer allowed in document hooks; some methods are POST-only; Blog and Newsletter moved out of core.

Support policy: v14 reached EOL on 31 Jan 2026, v15 is planned to reach EOL at the end of 2027, and v16 at the end of 2029. Upgrades must go one major version at a time.
**Label:** VERIFIED (migration wikis and support page); "one major version at a time" is REPORTED (seen only in a search summary of Frappe material, not fetched)
**Sources:** https://github.com/frappe/frappe/wiki/Migrating-to-version-15, https://github.com/frappe/frappe/wiki/Migrating-to-version-16, https://frappe.io/support-versions

## D7
**Answer:** There is no code signing anywhere. On self-hosted benches, `bench get-app` installs any git repository with no verification. Frappe Cloud Marketplace listing requires:
- the app is open source (MIT or GPL-compatible) and hosted on GitHub, owned by the publisher;
- a passing GitHub Actions (or similar) workflow for tests and linters;
- a manual review in which "the Frappe Cloud team checks the app for security, code quality and these guidelines", with automated checks shown on an "Audit Reports" tab and possibly a demo video.

Each push creates a release that must be submitted for approval ("Awaiting Approval"). The docs don't say how deep the review of later releases is, and they set no test-coverage threshold.
**Label:** VERIFIED
**Sources:** https://docs.frappe.io/cloud/marketplace/publishing-an-app-to-marketplace, https://docs.frappe.io/cloud/marketplace, https://docs.frappe.io/cloud/marketplace/marketplace-guidelines

## D8
**Answer:** There is no containment. All apps share one process, database and set of hooks, and every installed app's hooks are loaded on every request. An app can therefore raise inside another app's `doc_events`, override the same class or method, or corrupt shared tables. `bench migrate` runs every app's patches and syncs in one locked pass. Each step commits, or rolls back on exception, and a failing patch aborts the migration for the whole site. On Frappe Cloud a regular update runs in a new container, and if it fails the site is moved back to the old build. The docs call in-place updates "less safe" because a failure "can take your site down".
**Label:** VERIFIED (migrate atomicity and the in-place-update warning from source and docs); "an import error in one app breaks the whole site" is inferred from the source design, not stated in the docs
**Sources:** https://github.com/frappe/frappe/blob/version-16/frappe/migrate.py, https://docs.frappe.io/cloud/in-place-updates, https://docs.frappe.io/cloud/keep-your-erpnext-site-up-to-date

## D9
**Answer:**
- **Self-hosted:** the site keeps only the current state. That is the `installed_apps` global plus the "Installed Applications" single DocType, a table of app_name, app_version, git_branch and setup flags. It does not enable change tracking, so it keeps no history of who installed or uninstalled an app, or when.
- **Frappe Cloud:** the "Site Activity" DocType records actions including "Install App", "Uninstall App", "Migrate" and "Update", along with the team and agent job. As a standard Frappe document it carries the owner and creation timestamp, which give the actor and the time.
**Label:** VERIFIED (read from the DocType JSON source)
**Sources:** https://github.com/frappe/frappe/blob/version-16/frappe/core/doctype/installed_application/installed_application.json, https://github.com/frappe/frappe/blob/version-16/frappe/installer.py (`add_to_installed_apps`), https://github.com/frappe/press/blob/develop/press/press/doctype/site_activity/site_activity.json

## D10
**Answer:** Yes for third-party code: any app from any git repo can be installed into a customer's site on a self-hosted bench, and on Frappe Cloud through the Marketplace or a private bench. Cross-company data exchange does not happen between instances. ERPNext inter-company invoicing ("Represents Company") works only between Companies "in the same ERPNext site". The old Event Streaming module for site-to-site sync was moved out of core in v15 (PR #17910), and the `frappe/event_streaming` repo has been archived since 2023. There is no native peer-to-peer link between the instances of two companies; integration goes through REST or webhooks.
**Label:** VERIFIED
**Sources:** https://docs.frappe.io/erpnext/inter-company-invoices, https://github.com/frappe/frappe/wiki/Migrating-to-version-15, https://github.com/frappe/event_streaming (archived)

## D11
**Answer:** Yes. It is fully self-hostable on-premise or on a local machine. Frappe Framework is MIT-licensed and ERPNext is GPL-3.0. Once the apps are fetched and built, nothing requires internet access or a Frappe service at runtime.
**Label:** VERIFIED for the licences (GitHub API). "Runs offline" is REPORTED: it follows from the self-hosted bench architecture, and no doc states it explicitly.
**Sources:** https://github.com/frappe/frappe, https://github.com/frappe/erpnext, https://docs.frappe.io/framework/user/en/bench/bench-commands

## D12
**Answer:** As of 2026-12-06:
- **Frappe Cloud Marketplace:** "Showing 408 apps".
- **GitHub:** frappe/frappe has 11,211 stars, 5,597 forks and about 1,104 contributors (anonymous included). frappe/erpnext has 41,901 stars, 13,730 forks and about 968 contributors.
- **Partners:** the partner page claims partners in "30+ countries" but gives no count.
**Label:** VERIFIED (marketplace page and GitHub API, fetched 2026-12-06); the partner count is UNKNOWN
**Sources:** https://cloud.frappe.io/marketplace, https://github.com/frappe/frappe, https://github.com/frappe/erpnext, https://frappe.io/partners

## D13
**Answer:** Apps are written in Python on the server and JavaScript in the client: classic Desk JS, and Vue through Frappe UI for newer apps. DocTypes are defined as JSON. There are no typed contracts between apps. Hooks are untyped string paths to functions, and DocType controllers are only partly typed (v15+ autogenerates type annotations for fields). That gives AI a uniform, well-documented structure, but no compiler-checked interface. The partner page says partners are "ERPNext-certified" without defining the certification. I found no published day rates.
**Label:** VERIFIED for the languages and the partner wording. The DocType type annotations are REPORTED (from memory, not fetched). Rates are UNKNOWN.
**Sources:** https://docs.frappe.io/framework/user/en/python-api/hooks, https://frappe.io/partners

## RIGID/FLEXIBLE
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

## AI
**Answer:** Frappe v16 ships a built-in MCP server at `/api/v2/mcp` (configured under System Settings > AI Agents) along with `frappectl`. Its 13 tools cover discovering DocTypes and methods, document CRUD, and calling whitelisted methods. It acts as the logged-in user with normal permission checks. "No tool creates or changes DocTypes", so it is for data and operations, not for building apps. I found no official AI feature for generating apps or extensions. AI app builders exist only as third-party community MCP servers or apps, such as frappe-dev-mcp-server and ERPSmith.
**Label:** VERIFIED for the official MCP server. The community tools are REPORTED. An official AI app builder is UNKNOWN (none found).
**Sources:** https://docs.frappe.io/framework/guides-integration/mcp, https://github.com/sajmustafake/frappe-dev-mcp-server, https://discuss.frappe.io/t/erpsmith-an-ai-dev-copilot-for-erpnext-free-mit-frappe-v15-and-v16/165256
