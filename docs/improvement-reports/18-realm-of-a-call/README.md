# 18 The realm of a call, names for types, and a schema for `Actor`

2 January 2027, on main at 4eb92127. [Rules](rules.md), fixed before anything was built. Built with CCR-BR-223.

| Spike | Verdict |
|---|---|
| 1 realm | **KEEP variant B**: the handle of a realm says what a call is about, whoever acts |
| 2 names | **KEEP**: more paths in `exports` |
| 3 actor | **KEEP**: `Actor` is a schema too, as `PrincipalRef` is |

## 1 Realm

`CalledIn` holds the realm whose handle was used last. Each change of who acts (a build, a listener, `start`, `asSelf`) leaves it out. `callingRealm` is that realm, or else the one of the plugin. `Lease.ts` no longer sets it; `Reference.ts` does, in one place.

The table runs 19 calls with 10 questions each: [main](table-main.md), [A](table-a.md), [B](table-b.md). `→` is "calls".

| Clause | A: each `use` sets it | B: that of a handle does |
|---|---|---|
| 1. `acme.use` gives the same whoever calls | yes | yes |
| 2. A shared service still learns the realm after it used its own host | **no**: "default" for a plugin of globex, which main answers rightly | yes |
| 3. Nothing that outlives the call takes it along | yes | yes: `start`, `emit`, awaited listeners and `asSelf` are as on main |
| 4. Who acts, and the policies, stay | yes | yes: only `callingRealm` reads it |
| 5. One function, no state that can disagree | yes | yes |
| 6. No `asSelf` in the example, no core test changed | not run | yes: 19 of 19, and all 2986 tests of the core as they are |

C (a required registry is always read for its plugin's realm) was not built: it leaves `CurrentRealm`, and so a `Broker`, as they are, which fails clause 1.

Control: the example without `asSelf` on the core of main fails three tests.

**What behaves otherwise with B**

- A plugin that calls `acme.use(…)`: `CurrentRealm`, registries, `Broker` and `Proposals` answer for acme. So do `host.wake` and `host.awaitContributors` without a `realm` inside of it. That is the point.
- `acme.use(→ host.use(Shared))` by the application is about acme, and was about "default". The host names no realm.
- A service that the application took with `acme.lease` and that uses its own host: that inner call is about "default", and was about acme. All else of a lease was about "default" before.

**What it does not solve:** `lease`. There is no callback that could carry the realm, so a service from `acme.lease(…)` still answers for whoever calls it. To be decided: say it in the guide (recommended), or set it in the form of the service that is handed out, which costs a wrapper for each leased service.

Work that a method forks itself (`Effect.forkDetach`) keeps the realm of the call, as it keeps everything else of the fiber, and as it did for the application.

## 2 Names

Report 17 says "a plugin that requires an extension point". It is more: of 15 kinds of definition, 12 fail, also a plugin that requires or provides a **contract**, a registry, and a list of keys.

| Remedy | Kinds that still fail |
|---|---|
| none | 12 |
| flat `export type` of the types from the index | 4 (contracts and proposals) |
| paths for `Contract`, `ContributionRegistry`, `Extensible`, `Proposals` | **0** |
| the same paths with types and no code | compiles, but an import that somebody writes by hand then fails when it runs |

The rule says: no second way to import what the guides teach. A path is one, strictly. It is the same module (checked: the same functions), nobody has to write it, and no remedy without one worked. The guides go on with `@bridger/core`.

With it the example compiles with `declaration: true`.

## 3 Actor

One definition of the fields, in `Attribution.ts`; `AuditRecord` uses it. What `narrow` gives goes to JSON and back, and a wrong `kind` is refused. The type of the members must not have a name that is not exported, or it brings back the error of spike 2; the first attempt did.

## Found on the way

Vitest keeps what it has compiled in `node_modules/.vitest-cache`. It notices a core that is built again (checked with a fault in it), but not a linked package folder that is exchanged for another. Only such an experiment is concerned, and not `pnpm check`.

## Built

**Names:** four paths were not enough. A file that only lists plugins of other files needs `Plugin` too, and others need `Broker`, `Generation`, `Manifest` and `Realm`; the probe of this spike imported `Plugin` itself and could not show it. So each module that the index exports as a namespace has a path, and a test keeps it so. The kinds are compiled in `examples/order-desk/test/exported`: inside `packages/core` the compiler never reports the error.

**`lease`:** it stays as it is, and the guide says so.

At the time of the spike this was the list: a change record for `CurrentRealm` (core 17, CCR-BR-160) and its test for each row of the table that changes; one for the exports with a test that compiles the 15 kinds; one for `Actor`. Then the example without `asSelf`, and with declarations.
