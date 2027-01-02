# Round 18: rules, fixed before anything is built (on main at 4eb92127)

Three findings of [report 17](../17-example-app-findings.md): 1 (the realm of a call), 2 (TS2742) and 3 (a schema for `Actor`).

## 1 realm

First a table on main: who calls (application, plugin of "default", plugin of a realm) x by what (handle, own host, a required service, `lease`) x what runs there (a service of the realm, a shared service that calls on) x what starts from it (`asSelf`, awaited listener, `emit`, `start`).

Variants:
- **A** every `use` sets the realm, that of a handle and that of the host.
- **B** only the `use` of a handle does, for a plugin. The host of a plugin leaves the realm as it is.
- **C** a registry that a plugin requires is always read for the realm of that plugin.

KEEP one if
1. `acme.use(…)` gives the same realm whoever calls;
2. a shared service called by a plugin of acme still learns "acme", also after it has used its own host;
3. work that outlives the call, or that a plugin does for itself, does not take the realm along;
4. `CurrentPlugin`, the access policy, the capability policy, and whose an entry of a registry is stay as they are;
5. one function answers the question, with no state that can disagree;
6. the example needs no `asSelf`, and no test of the core has to change but one that fixes the old answer.

DROP if none does. Then say it in the guide, and no warning that a correct program would get.

## 2 names

First: which exported definitions fail with TS2742, by kind. KEEP the smallest change after which none does, if it does not make a second way to import what the guides teach.

## 3 actor

KEEP if `Actor` stays usable as a type and with its four members, decodes what a record has, and there is one definition of its fields and not two.
