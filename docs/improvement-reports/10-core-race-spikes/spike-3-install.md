# Spike 3: a module for installation

**Verdict: land a part.** Drop the module: `mount` can only use it with a callback, which the kill rule forbids. Land two small things (`3-install.patch`): `register` moves next to `unregister` in `Transitions`, and three tests pin rules that no test covered.

Base: dba884c. Patches: `3-install.patch` (recommended), `3-install-full.patch` (the module, working), `3-install-newcomer.patch` (only the construction).

## Question

Can one module admit a plugin inside a change, so that `Host.installs` and `Children.mount` keep only what differs?

**It works, but not without a callback.** The two paths check in this order:

| Step | `installs` | `mount` |
|---|---|---|
| 1 | the host is open | the host is open |
| 2 | | the parent's run is not over |
| 3 | the realm exists | the realm exists |
| 4 | | the definition is valid as given, before its name gets the prefix |
| 5 | `checkInstall` | `checkInstall`, with the parent |
| 6 | first status, registration | the same |
| 7 | | the record `system-start` |
| 8 | put in, event, what follows | the same |

What belongs to `mount` alone (2 and 4) lies between shared steps. So the module must call back between 1 and 5, or take over the rules of children.

## What was built

1. **The module**, `Installation.ts`: `admit(place, def, given)` and `register(w, r)`. `place` is an Effect that the module runs after step 1. `installs` passes its realm lookup. `mount` passes steps 2 to 4, which makes `place` a callback.
2. **Only the construction**, `newcomer(...)`: hides one field, `discardedFailures: 0`.
3. **`register` in `Transitions`** (recommended). It was one shared function already, in `Host`, passed to `Children`. `Transitions` already has the plugins map and `follows`, and already takes plugins out. `Children` now gets `handleOf` in place of `register`.

## Measured

| | Base | 1. Module | 2. Construction | 3. `register` (recommended) |
|---|---|---|---|---|
| Source lines added / removed | | 64 / 30 | 9 / 6 | 20 / 19 |
| `Host.ts` lines | 416 | 409 | 416 | 410 |
| `Children.ts` lines | 107 | 111 | 107 | 107 |
| Callback in `mount` | | **yes** | no | no |
| Parameters + members of the new module | | 3 + 2, for 5 rules | | no new module |
| Parameters of `makeChildren` | 8 | 9 | 8 | 8 |
| Source files that write the host's plugins map | 2 | 2 | 2 | 1 |
| Existing assertions changed | | 0 | 0 | 0 |
| Tests | 1,510 | 1,510 | 1,510 | 1,513 |
| `pnpm check` | green | green | not run; types and tests green | green on the second run |

- **Kill rule:** the module fails on the callback, and on size (5 parameters and members for 5 rules). The construction saves no line.
- **Public types:** `Host.d.ts`, `index.d.ts`, `Handle.d.ts` and `Plugin.d.ts` are identical to the base for 1 and 3. They were not compared for 2.
- **First full check of 3:** red, with one timeout in `removal.test.ts` (BEH-BR-086) while the other spikes ran. That test passed by itself, and so did the second full check.
- **What 3 is worth:** it saves no lines. It gives the map one writer, and `child-removal.test.ts` now uses the real registration.

### Other users

- **`Reconcile`'s rehearsal** cannot use the module. It has no writer, no events and no builds, and chooses between `checkInstall` and `checkAgain`. Only the construction fits.
- **`child-removal.test.ts`** uses the real `register` in 3. Its setup clears the news of the mount from the log.
- **`builds.test.ts`** stays as it is. With the real `register`, two assertions on the log would change (tried).

## Mutations

25 rules broken once each. The old suite catches 16; with the three new tests it is 21.

| Broken | Old suite | Now |
|---|---|---|
| install: no closing check inside the change | **no** | new test in `shutdown.test.ts` |
| mount: realm before the parent's run | **no** | new order test in `child-removal.test.ts` |
| mount: realm before closing | **no** | the same |
| mount: definition before the realm | **no** | the same |
| mount: `checkInstall` without the parent | **no** | new cycle test in `child-removal.test.ts` |
| install: realm before closing | no | no: `check` has already found the realm, and realms never go |
| install and mount: first status before the checks (2) | no | no: a refusal would only leave a gap in the activation numbers |
| register: `follows` before the event | no | no: the same result, as `follows` tells nothing at once |
| install: checks not repeated; override of the caller; scope lost; `disabled` ignored | yes | yes |
| mount: no closing check; parent before closing; no parent check; no check of the definition as given; no `checkInstall`; `disabled` ignored; override lost; nothing inherited; record after registration | yes | yes |
| register: no event; nothing follows; not put in | yes | yes |

- Only one test each catches "override of the caller", "parent before closing", "nothing inherited" and "nothing follows".
- "Mount: first status before the checks" also failed one test, by a 20-second timeout under load. It is counted as not caught.

## Where the card was wrong

- It drew five identical steps. Steps 2, 4 and 7 are missing from it, and 2 and 4 are what stops the module.
- "Written out in both": the last step was shared already (`register`), and so were the checks (`checkInstall`) and the first status (`firstStatus`). What is left twice is the closing check, the realm lookup and one literal.
- "Contracts and lazy plugins land once": they do so today. Behaviours 26 and 27 give `install`, `replace` and `enable` the same checks, and those belong in `Resolver`. A lazy plugin's first state belongs in `firstStatus`. A module for installation alone would miss `replace` and `enable`.
- "Admission tested without a host": `mount` can be tested so today. The order test needed no new seam.

## Bugs found

None. Five rules had no test, see above. The closing check in `installs` matters when a host closes while an install waits for its identifier.

## Risks

- `Transitions` grows from 7 to 8 members.
- The new cycle test sets `fallback` on a registration by hand. The case it stands for (a `replace` with a rollback whose new definition mounts a child) was not run through a host.

## Spec files to touch

- `traceability.md`: `Transitions.ts` for behaviour 03. `invariants.md` names `install` for its checks, which stay in `Host.ts`.
- A change record in `README.md` and `CHANGES.md`. No BEH or INV text changes.

## Conflicts with the other four

Checked with `git apply --check` on top of this patch, for the patches that were there when this was written.

- **1 (scheduler):** does not apply. It touches the imports of `Children.ts` and `Host.ts`, and the setup of `child-removal.test.ts`. To be merged by hand.
- **2 (facts passed twice):** does not apply, because of the imports of `Host.ts`.
- **4 (waits that could never end):** had no patch yet. It may touch `Children.ts` and the end of `Host.ts`.
- **5 (names for state questions):** applies.

## Not checked

- No timing comparison.
- No mutations on the module or on `newcomer`. The three new tests do pass on the module.
- `prototypes/host-core` was not looked at.
