# Spike 4: which plugins an event starts, by their manifest

On main at 5f2535ee. Patch: [spike-4-hears.patch](spike-4-hears.patch), `packages/core` and one guide.

## Verdict: DROP the module, ADOPT the fix

`Audience.ts` already has the questions. What was left: one check in `LateWarnings.ts` that did not ask them, one list in `internal/manifest.ts` that left out `listens`, and one sentence in `internal/definition.ts`. There is no new file, export, option or type.

| Clause of the rule | Result |
|---|---|
| Each place that reads `activation` or `listens` asks one named question | Yes for what starts or is passed over. `AccessPolicy` keeps its own list (see the table). |
| Warning and refusal say only what is true | Yes, now. Both were false on main. |
| DROP if only one or two lines are left to correct | Applies: three places, 9 added lines of code, the rest comments. |

## Each place that reads `activation` or `listens`

| Place | What it asks | On main | Now |
|---|---|---|---|
| `Audience.isStartedBy` | does an `emit` start it | `activation`; right (245) | same |
| `Audience.listensTo` | does it say that it listens | `listens`; right (142) | same |
| `Audience.isMeantBy` | is it meant while it sleeps | either; right (245) | same |
| `Lazy.isNamedBy` (`wake`), `listenersToCome` | the same | ask `isMeantBy` | same |
| `LateWarnings.undeclaredBy` | is it passed over while it sleeps | read `activation` only: **wrong** | asks `isMeantBy`, and `declaredTo` for contributions |
| `internal/manifest.triggersOf` | all that starts it | left out `listens`: **wrong** | has it, last |
| `definition.lazyProblem` | can anything start it | asks `triggersOf`, so **wrong** too | right through `triggersOf`; the text names `listens` |
| `Observation` (`triggers` of a dormant snapshot) | the same | asks `triggersOf`, so **wrong** too | right through `triggersOf` |
| `AccessPolicy.declaredBy` | the list of events that it declares | both; right (268) | same. It gives a list and answers no yes or no, and is the only one that needs it |
| `definition.disagreementOf`, `manifestOf`, `consentDiff` | is the field the same; write it; has it changed | another question; right | same |

## Bugs, each seen to fail on main

1. **A false warning.** A lazy plugin with `listens: [event]` and no `OnEvent` is woken by `parallel` and answers, and is then warned: "the manifest of plugin lazy lacks an OnEvent for test/sum in activation: while the plugin sleeps it is passed over there".
   Test, `holding.test.ts`: "BEH-BR-246: the code of a lazy plugin hears an event that its manifest names in `listens`". On main: `expected [ Array(1) ] to deeply equal []`.
2. **A false refusal.** A manifest with only `listens` is what `Manifest.of` gives for a plugin that is nothing but a rule. It was refused: "manifest: nothing can start it, as it has no provides, contributions or activation".
   Tests, `lazy.test.ts`: "BEH-BR-244, 245: a manifest with nothing but `listens` is enough to start it", "BEH-BR-245: an `emit` passes over one that has the event only in `listens`, and `wake` starts it", "BEH-BR-246: of a manifest with nothing but `listens` the code has to have the same". On main all three: `InvalidDefinition`.
3. **A dormant snapshot left out a trigger** (found here). BEH-BR-244: `triggers` lists "every trigger that can wake the plugin". `wake` with an event of `listens` wakes it, and the event was not listed.
   Test, `lazy.test.ts`: "BEH-BR-244: shows each of its triggers once, those of `listens` last". On main: the second `OnEvent` is missing.

## Decisions

1. **A manifest with only `listens` is accepted.** BEH-BR-244 refuses one "from which no trigger follows". Since CCR-BR-172 one does.
2. **An `emit` still does not start it.** CCR-BR-172 says so. `wake` does, and any dispatch that waits. After that it hears each `emit`, as any plugin does.
3. **It is accepted also when all its events are `emit` events.** A manifest has ids and no modes, so the host cannot tell at the install. Only `wake` starts such a plugin, as for one with only `contributions` to an ordinary registry. The cost is in Risks.
4. **The checks of the load (BEH-BR-246) hold unchanged.** `listens` of the code must be that of the manifest, else the plugin is `failed` in phase "load". A `check` then fails with `RuleMissing` and does not pass.
5. **The warning stays for an event in neither list.** That is possible for `ask`, `parallel` and `waterfall`. For `check`, `on` already refuses a rule whose definition does not list it. New text: "lacks event test/sum in activation or listens". An `emit` event is still never warned of.
6. **`triggers` shows an event of `listens` as `OnEvent`, last.** It means what `Host.wake` takes. The comment now says that, as "any of `triggers` starts it" would be untrue for an `emit`. A new kind of trigger would change a public type for no gain.

## Tests changed

Only these two existing tests fail with the patch (the old files were run against the new source):
- `holding.test.ts` "the code of a lazy plugin takes part in more than its manifest says": pinned CCR-BR-160. It is now three cases: nowhere (warned, and a `parallel` did pass it over), in `listens`, in `activation`.
- `lazy.test.ts` "a manifest that names nothing to start the plugin by is refused": only the end of the text, "contributions, activation or listens".

`late-warnings.test.ts`: one test made stricter (the manifest has another entry of the same registry).

## Specification changes needed (not made)

`references/core/behaviors/27-manifest-and-lazy-activation.md`, with a change-history row, a CCR row in `references/core/README.md` and `CHANGES.md`:
- **BEH-BR-244, `triggers`**: "..., then the `activation` entries, then one `OnEvent` per `listens` entry, without duplicates, in that order."
- **BEH-BR-244, CCR-BR-156**: "as one without `provides`, `contributions`, `activation` and `listens`".
- **BEH-BR-245, table, row `OnEvent`**: "(declared) | an `emit` of an event whose id appears in the plugin's `activation`, or any other dispatch of one whose id appears in `activation` or `listens`, when a listener ... ; or `wake` names one of either, in the call's realm".
- **BEH-BR-246, CCR-BR-160**: "MUST name in one warning each event of a dispatch that waits which it listens to and which its manifest has neither as an `OnEvent` in `activation` nor in `listens`, and each contribution ...".
- `references/core/decisions/042-lazy-activation.md`, line 29: "`OnEvent` (declared; any dispatch of that event, and one that waits also for an event of `listens`)".

`behaviors/16` and `28` already say the newer rule. `references/kit` does not repeat the old one. Guide: `docs/guides/lazy-plugins.md` did, in "Say in the manifest what the code takes part in"; corrected in the patch, with the row on `host.wake`.

`formal/LateWarning.tla` names functions of `LateWarnings.ts`, but none that changed. No other model names changed code.

## Gate and counts

| | Result |
|---|---|
| typecheck, types (114), lint, circular, `spec:verify` | pass |
| vitest | 2,833 of 2,833 pass; +6 to main |
| source | +17 -15, over 5 files; 8 of the 17 added lines are comments |
| tests | +46 -8 |

**Mutants**, 8 by hand: warn always; never; by `listens` only; also for `emit`; by registry without the id; `triggersOf` without `listens`; `emit` wakes by `listens`; `isMeantBy` without `listens`. All are caught. Two passed unseen at first (`emit`, registry without the id); the tests were made stricter and both run again.

## Risks

- An author who writes only `listens` for an event sent with `emit`, and forgets `activation`, was refused when nothing else started the plugin. Now that plugin sleeps and nobody tells. With a service in `provides` this is so on main already. The guide and the comment on `activation` now say it. A warning would need the mode of each event in the manifest, or a message at each such `emit`; neither was built.
- Tools that compare `triggers` of a snapshot see more entries than before.
- Who searches logs for "lacks an OnEvent for" has to change the text.

## Not checked

`formal/check.sh`, coverage, and the drift script (it compares commits; the names were compared by hand).
