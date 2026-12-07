# Microsoft Dynamics 365 Business Central (AL extensions v2, online + on-premises, Marketplace/AppSource)

Researched 2026-12-06 against Microsoft Learn pages updated through 2026-12. Current versions: 2026 release wave 2 = v29 / AL runtime 18.0.

## D1
**Answer:** The unit is an AL *app/extension* (.app package). Its manifest is `app.json`, with these properties: `id` (GUID that binds the extension's table names at runtime), `name`, `publisher`, `version`, `dependencies` (each `{id, name, publisher, version}`), `platform`, `application`, `idRanges`, `target`, `resourceExposurePolicy`, `internalsVisibleTo` and `propagateDependencies`. The docs say: "The version specified defines the minimum version for the dependency. At runtime … the latest version of the dependency satisfying the specified name, publisher and, minimum version is returned". The fields require *apps*, not services: the manifest has no "provides" field and no service- or interface-level requires/provides with versions. AL interfaces and events are code-level contracts, checked at compile time against downloaded symbols. `internalsVisibleTo` "isn't designed as a security boundary".
**Label:** VERIFIED (the manifest table was fetched and read in full. That AL interfaces are language-level comes from memory and was not checked on a fetched page.)
**Sources:** https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-json-files

## D2
**Answer:** Apps are installed, updated and uninstalled per environment at runtime, with no server restart. The tools are the Admin Center **Manage Apps** page, the Admin Center API, or the in-product **Extension Management** page. That page's PTE upload is deprecated and will be removed in 2027 release wave 1. During an app update "users can continue working … but … they might receive a message asking them to sign out and sign in again", so Microsoft recommends updating outside working hours or choosing "Schedule update in the next update window". Per-tenant extensions (PTEs) can be scheduled to install immediately, in the next update window, or with the next minor/major update. Who can do it: internal admins and partner delegated admins (an Entra role with Admin Center access), or in-product users with the **EXTEND. MGT. - ADMIN** permission set or the D365 Extension MGT group. New Marketplace (global) apps can only be installed from Marketplace. On-premises uses the PowerShell cmdlets `Publish-NAVApp`, `Sync-NAVApp` and `Start-NAVAppDataUpgrade`.
**Label:** VERIFIED
**Sources:** https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/administration/tenant-admin-center-manage-apps, https://learn.microsoft.com/en-us/dynamics365/business-central/ui-extensions-install-uninstall, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-extension-types-and-scope, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-upgrading-extensions


## D3
**Answer:** Removal cascades to dependent apps, and their data goes with it only if Delete Extension Data is chosen.

**Dependents.** You can't uninstall an app without also uninstalling its dependents. A dialog lists them, and confirming removes them all (cascade, not block).

**Data.** Data is kept by default and comes back on reinstall. The **Delete Extension Data** toggle deletes the app's data *and* the data of all its dependents, and "can't be undone". The only recovery is a point-in-time restore of the environment, within the 28-day window. Leftover data can be purged later from **Delete Orphaned Extension Data**.

**Schema changes.** The default Synchronize mode never allows breaking schema changes. ForceSync or Recreate can lose data and are "only meant for testing and development". Admins can still pick Force sync for a PTE, but global apps can't be force-synced.

**In-flight operations.** Install, uninstall and upgrade each run in one transaction that is rolled back on error. Side effects such as HTTP calls are not rolled back. I found no documentation of what happens to other users' running sessions at the moment of an uninstall.
**Label:** VERIFIED, except the effect on other users' running sessions during an uninstall, which is UNKNOWN.
**Sources:** https://learn.microsoft.com/en-us/dynamics365/business-central/ui-extensions-install-uninstall, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/administration/tenant-admin-center-manage-apps, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-retaining-data-after-publishing, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-events-isolated, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-upgrading-extensions

## D4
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

## D5
**Answer:** Extensions change behaviour additively. They subscribe to events (BusinessEvent, IntegrationEvent, InternalEvent, global and trigger events, plus ExternalBusinessEvent in preview) and add table extensions, page extensions, permission set extensions and new objects. Events let partners "hook into the core application functionality without having to do traditional code modifications". Online, base code can't be edited. The one exception is Embed ISVs, who can publish a *code-customized Base Application*. On-premises you can also customize the base application and point `application` at it.
**Label:** VERIFIED
**Sources:** https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-events-in-al, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-extension-types-and-scope, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-json-files

## D6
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

## D7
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

## D8
**Answer:** There is no process isolation. In a normal (non-isolated) event, an error in any extension's subscriber "will cause the entire operation to fail", including the base-app transaction such as a posting. Isolated events are opt-in per publisher and roll back database changes only. Install and upgrade code runs in a single transaction and rolls back on failure, and an incompatible or failing extension "can cause scheduled environment updates to fail" for the whole environment. Corruption is limited to data the running user is allowed to write, because there is no per-extension data boundary.
**Label:** VERIFIED
**Sources:** https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-events-isolated, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-upgrading-extensions, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-customization-update-lifecycle

## D9
**Answer:** The Admin Center **Operations** log records "Environment app install / uninstall / update / hotfix" from the admin center, the API and the Extension Management page, keeps them 180 days, and points to Purview audit events for longer retention. Extension lifecycle telemetry in Application Insights emits success and failure signals for compile, publish, sync, install, update, uninstall and unpublish, with reasons for failures (for example LC0010 installed, LC0011 install failed, LC0016 uninstalled). Timestamps are recorded. The fetched pages don't explicitly confirm a per-event actor/user field: the log is described as operations "internal administrators and delegated administrators" make.
**Label:** VERIFIED (events and time); actor field UNKNOWN in what I fetched
**Sources:** https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/administration/tenant-admin-center-environments, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/administration/telemetry-extension-lifecycle-trace

## D10
**Answer:** Third parties can run code inside a customer's instance in two ways:
- **Marketplace apps.** ISVs publish global apps that run inside customers' environments.
- **PTEs.** Any partner can supply a PTE that the customer's admin uploads.

Native data exchange between companies is **Intercompany**, which works "if one or more partners' Business Central is in another tenant or environment". Each partner registers a multitenant Entra app with API.ReadWrite.All, then the partners swap connection URL, company ID, client ID, client secret and token endpoint. Exchange is peer-to-peer between partner companies, with no hub. Accounts and dimensions are aligned with a shared intercompany chart of accounts, optionally taken from a designated "synchronization partner". Its scope is intercompany sales/purchase documents and journals between related legal entities, not a general B2B network between unrelated firms.
**Label:** VERIFIED
**Sources:** https://learn.microsoft.com/en-us/dynamics365/business-central/intercompany-how-setup, https://learn.microsoft.com/en-us/dynamics365/business-central/intercompany-manage, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-extension-types-and-scope

## D11
**Answer:** Yes. Business Central on-premises remains "In Support" under the Modern Lifecycle Policy, and v29 (2026 wave 2) is supported until 2028-04-06. Customers control updates but must stay current to stay supported. Entitlements apply only online. Some online-only features exist, such as the MCP server and Admin Center. I found no explicit statement about running fully without internet.
**Label:** VERIFIED (support dates); UNKNOWN (fully offline operation)
**Sources:** https://learn.microsoft.com/en-us/lifecycle/products/dynamics-365-business-central-onpremises-modern-policy, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/terms/lifecycle-policy-on-premises

## D12
**Answer:** No official Microsoft count was found:
- A partner guide puts third-party Business Central apps on AppSource at about 4,000 to 6,500 (August 2025).
- A 2026 guide claims "over 6,000", without a source.
- An undated post cites "over 4,000" partner organizations worldwide.
- A secondary source says AppSource had over 4,000 Dynamics 365 apps by mid-2025, for all of Dynamics 365, not Business Central alone.
**Label:** REPORTED
**Sources:** https://www.cloudfronts.com/blog/d365-business-central/dealing-with-isv-extension-updates-in-business-central-a-practical-guide/, https://topdynamicspartners.com/learn/business-central/extensions-appsource, https://opsmatters.com/posts/growth-microsoft-dynamics-365-business-central, https://hackernoon.com/microsoft-appsource-key-figures-for-2025-and-future-outlook

## D13
**Answer:** Extensions are written in **AL**, a proprietary, statically typed language, in Visual Studio Code with the AL Language extension, which the Marketplace checklist requires. Strong tooling helps here:
- symbol download and compile against dependencies
- the CodeCop, UICop, AppSourceCop and PTECop analyzers
- breaking-change detection against previous versions
- AL-Go for GitHub and BcContainerHelper for CI
- an AL LSP server

These make compiler-checked AI generation practical (see AI). Marketplace publishing also needs a CA code-signing certificate, registered affixes and an assigned object ID range. Rates: no partner rate cards were found. US contractor postings show about $45–65/h and freelance sites $20–60/h (2026).
**Label:** VERIFIED (language, tooling, requirements); REPORTED (rates)
**Sources:** https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-checklist-submission, https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/al-agent-tools/al-agent-tools-overview, https://www.dice.com/job-detail/b0d982c5-5036-4e44-8228-279bfff255cf, https://flexiple.com/businesscentral

## RIGID/FLEXIBLE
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

## AI
- **AL agent tools.** For AL Language extension 17.0 and later. GitHub Copilot in Agent mode and any MCP agent can call `al_build`, `al_compile`, `al_publish`, `al_downloadsymbols`, `al_symbolsearch`, `al_getdiagnostics`, `al_getnextobjectid` and the debug tools. Copilot "can chain tools automatically", for example build, then diagnostics, fixes, rebuild and publish. The same tools run headless through the **AL MCP Server** (`altool launchmcpserver`, STDIO/HTTP, .NET 8; examples include Claude Desktop and CI agents). The **AL LSP Server** (`altool launchlspserver`) gives semantic navigation across projects. **VERIFIED** — https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/al-agent-tools/al-agent-tools-overview
- **Business Central MCP server.** Online only, at `https://mcp.businesscentral.dynamics.com`. It is read-only by default; admins enable API tools for create, modify, delete and actions, plus Data Query Tools (preview). It runs under the signed-in user's identity and permissions. It works with VS Code/GitHub Copilot, Copilot Studio, Claude and ChatGPT, and Microsoft plans to charge for the MCP tools. **VERIFIED** — https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/ai/mcp-overview
- **AI development toolkit (preview).** Used to design and code agents in AL (register an agent, Tasks AL API, export a UI-built agent to code), with an AI Test Tool for evaluation datasets and agent tests. Microsoft publishes community "vibe-coding" AL guideline rules. **VERIFIED** — https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/ai/ai-development-toolkit-landing-page
