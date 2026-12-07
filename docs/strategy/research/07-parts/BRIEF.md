# Brief: ERP extensibility fact sheet (one platform per agent)

Today is 2026-12-06. You are a precise enterprise-software researcher. Goal: a sourced fact sheet on how ONE platform handles extensions, so it can be compared fairly with a new plugin framework. Use current versions as of late 2026.

Rules:
- Every answer needs at least one source URL. Prefer official docs (Odoo docs, SAP Help / SAP Community blogs by SAP employees / SAP notes, Microsoft Learn, Salesforce developer docs/help, Frappe docs/GitHub).
- Label each answer: VERIFIED (you fetched and read an official doc that states it), REPORTED (secondary source: forum, partner blog, news, analyst), UNKNOWN (not found). Never guess. If you only know it from memory and could not confirm in a fetched page, label UNKNOWN or REPORTED with the best source you found and say so.
- Use WebSearch (mode "extended" only when standard fails) and WebFetch. Fetch the page before labelling VERIFIED.
- Keep each answer 1-3 sentences, factual, with numbers and dates where available.

Dimensions (answer every one):
- D1 Unit of extension and declaration: what is an extension (module/app/package), the manifest, how dependencies are declared; can it declare services it PROVIDES and REQUIRES with versions?
- D2 Install / uninstall / upgrade at runtime: server restart, downtime, maintenance window, or none? Who can do it (admin UI, partner, vendor)?
- D3 Removal safety: what happens to dependent extensions, to in-flight operations, and to the extension's data on uninstall?
- D4 Isolation & permissions: same process with full DB/ORM access, or sandboxed? Is there a declared permission/capability model limiting what extension CODE can touch?
- D5 Extension-point model: how an extension changes behaviour; can it modify base code?
- D6 Upgrade safety across base versions: how often extensions break on a major upgrade; official statements/policies.
- D7 Verification before reaching customers: signing, marketplace review, automated validation, required test coverage.
- D8 Failure containment: can one faulty extension take down or corrupt others / the whole instance?
- D9 Audit of extension lifecycle: is install/uninstall/upgrade recorded with actor and time?
- D10 Cross-organization: can a third party (e.g. a supplier) ship an extension that runs inside a customer's instance; do instances of two DIFFERENT companies exchange data peer-to-peer natively? Decentralized or hub-based?
- D11 Offline / on-premise: can it run on-premise or on a local machine without internet?
- D12 Ecosystem size: number of apps/extensions and developers/partners, WITH the date of the figure.
- D13 Cost and skill to build an extension: language(s), typical partner day rates or certification needs if found; whether typed contracts/strong tooling make AI generation easier.

Plus:
- RIGID/FLEXIBLE: one paragraph "where it is genuinely rigid" and "where it is genuinely flexible" in 2026, with sources.
- AI: documented AI features for building extensions (with source and label).

Output: write a markdown file at the path given in your task, with this exact shape:

```
# <Platform>
## D1
**Answer:** ... 
**Label:** VERIFIED|REPORTED|UNKNOWN
**Sources:** <url>, <url>
## D2
...
## RIGID/FLEXIBLE
...
## AI
...
```

Then hand back a short report (under 250 words): the 5 most important facts, and which dimensions are UNKNOWN or only REPORTED.
