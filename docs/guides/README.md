# Bridger guides

Status: **every page runs but one: the partner SDK guide describes the prototype.**

- [Bridger in 5 minutes](./bridger-in-5-minutes.md), the
  [plugin author guide](./plugin-author-guide.md),
  [lazy plugins](./lazy-plugins.md) and the [cookbook](./cookbook/README.md) are
  about `packages/core`.
  Their blocks are marked `ts product`.
  [`scripts/guides.test.ts`](../../scripts/guides.test.ts) compiles them, runs
  them and compares what they print, as part of `pnpm test`.
- The [partner SDK guide](./partner-sdk-guide.md) is about the prototype in
  `prototypes/host-core`. Its blocks are marked `type-checked: yes`, and
  `bash references/kit/scripts/doc-typecheck.sh` compiles them against it.
- [Planned](./planned.md) lists what the specification has and the packages do
  not yet.

[`examples/order-desk`](../../examples/order-desk/README.md) is a whole application on
`packages/core` that runs: two shops in one process, which operators change while they are open.

The `docs/ERP-*` files are the design of one example application built on Bridger, not
library documentation.

## Start here

| Guide | For | Time |
| ----- | --- | ---- |
| [Bridger in 5 minutes](./bridger-in-5-minutes.md) | everyone | 5 minutes |
| [Plugin author guide](./plugin-author-guide.md) | people writing in-process plugins with Effect | 25 minutes |
| [Hosting plugins](./hosting-guide.md) | people who build an application out of plugins | 20 minutes |
| [Lazy plugins](./lazy-plugins.md) | people whose application has big or rarely used plugins | 10 minutes |
| [Planned](./planned.md) | anyone who misses something | 2 minutes |
| [Partner SDK guide](./partner-sdk-guide.md) | partners implementing a contract, without Effect | 15 minutes |
| [Cookbook](./cookbook/README.md) | seven tasks, each a whole program | 5 minutes each |
| [Error catalog](./error-catalog.md) | anyone holding an error tag | lookup |
| [Partner publishing guide](../../references/kit/appendices/b-partner-publishing.md) | partners and publishers: pack, publish, countersign and what a host checks | 15 minutes |

## Persona map

| Persona | You are | Read | Then the specification |
| ------- | ------- | ---- | ---------------------- |
| **App author** | You assemble a product from plugins: build a host, install plugins, wire realms and configuration | [5 minutes](./bridger-in-5-minutes.md), [hosting plugins](./hosting-guide.md) | core [overview](../../references/core/overview.md), behaviours 02–13, 18 (reconcile) |
| **Plugin author** | You write first-party plugins that run in the host's process | [plugin author guide](./plugin-author-guide.md) | core [01 — Plugin definition](../../references/core/behaviors/01-plugin-definition.md), 09, 14–20; kit [02 — Test harness](../../references/kit/behaviors/02-plugin-test.md) |
| **Partner** | You implement a published contract for someone else's product; your code runs behind a transport, never in the host's runtime | [partner SDK guide](./partner-sdk-guide.md) | kit [05 — Promise SDK](../../references/kit/behaviors/05-promise-sdk.md), [03 — Conformance](../../references/kit/behaviors/03-conformance-kits.md); [remote companion](../../references/remote/invariants.md); partner UI: [EFFECT-UI-PLUGINS.md §3.7](../EFFECT-UI-PLUGINS.md) |
| **Operator** | You run hosts: watch state, find why a plugin waits, roll out changes | [inspecting a host](./hosting-guide.md#inspecting-a-host), [replacing a plugin](./hosting-guide.md#replacing-a-plugin-with-a-way-back), [error catalog](./error-catalog.md) | kit [06 — Devtools](../../references/kit/behaviors/06-devtools-inspector.md); core 13 (observability), 18 (reconcile) |
| **Regulated user** | You must show who changed the system, when, why, with what approval | [attribution and audit](./hosting-guide.md#attribution-and-audit) | core [README — honest-claims rule](../../references/core/README.md#the-honest-claims-rule), behaviours 22–25, [GxP documents](../../references/core/gxp/01-regulatory-scope.md) |

## Three rules that shape everything

1. **The host knows nothing about your domain.** It installs, starts, stops
   and replaces plugins, and leases services to callers. Domain behaviour is
   in plugins.
2. **Third-party code is never evaluated in the host's runtime.** First-party
   plugins run in-process; partner code runs behind a transport and is
   reached through a proxy plugin. Where it runs — another process, a
   service, an isolate, or a worker thread of the host's own process — and
   what confines it are the deployment's choice; Bridger confines nothing. A realm is a naming scope, not a security boundary.
3. **Nothing here claims more than was tested.** Bridger supports a regulated
   user's controls with attribution, an audit port and an approval gate; it
   does not make a system compliant, and these guides never say otherwise.

Change log: 2026-11-08, round 2 — partner persona links the sandboxed partner UI section of REACT-UI-PLUGINS.md; partner publishing guide (kit appendix B) linked (CCR-BR-027).

Change log: 2026-11-09, independent review — rule 2 and the partner persona: partner code is never evaluated in the host's runtime, and where it runs is the deployment's choice, a worker thread of the host's process included (CCR-KT-004).

Change log: 2026-12-01, UI layer moved to Effect UI (ADR-KT-006) — partner persona links the sandboxed partner UI section of EFFECT-UI-PLUGINS.md.

Change log: 2026-12-29 — the two starting pages are about the packages, and [planned](./planned.md) is new. [Lazy plugins](./lazy-plugins.md) is new.

Change log: 2026-12-30 — the [cookbook](./cookbook/README.md) is about the packages; the plugin author guide has a section on [versions of a service](./plugin-author-guide.md#versions-of-a-service), and no longer says to list in `requires` what only a method uses. It also has sections on [replacing a plugin with a way back](./hosting-guide.md#replacing-a-plugin-with-a-way-back) and on [the kinds of event](./plugin-author-guide.md#which-kind-of-event), and [5 minutes](./bridger-in-5-minutes.md) says what to install and how to run it.
