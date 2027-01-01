# Spike 3: one module for who takes part

On main at 5ef5f732. Patch: [spike-3-audience.patch](spike-3-audience.patch), `packages/` only. New module: `packages/core/src/Audience.ts`.

## Verdict: KEEP

| Clause of the rule | Result |
|---|---|
| `Host.ts` loses the policy whole | Yes. `broughtUp`, `listenersUp`, `whyUnheard`, `unheard`, `silent` and the filter in `awaitContributors` are gone. What is left is wiring. |
| `makeBus` takes fewer callbacks | 6 to 3. Gone: `isRealm`, `unheard`, `silent`. Left: `dispatched`, `listenersUp`, `tell`. It now gets `registry`, which is data and not a callback. |
| The rules are tested on plain registrations | Yes: 13 tests in `audience.test.ts`, with no host. |
| DROP if the module only forwards | It does not. It owns the predicates, the wait with its rounds, and who is missing. |

The cost: source lines grow by 59 net. The gain is four forms of one question side by side, and two bugs that only showed once the wait was in one place.

## Each form of "listens"

| Form on main | Used for | Why it differs | Verdict |
|---|---|---|---|
| `isWokenByEvent` (`activation`) | `emit` | BEH-BR-245: an `emit` must not wake by `listens` | required |
| `isNamedBy`, event (`activation` or `listens` of the manifest; the very realm) | `wake` | 245: `wake` means the realm of the call, a dispatch also reaches "default" | realm: required. The rest is the same question as the next row |
| `listenersToCome` (`activation` or `listensTo`; lazy and not up yet) | a dispatch that waits | 141, 245 | same question, now one function `isMeantBy` |
| `listensTo` (loaded code, else the definition) | `on` of a rule, `owesRule` | 142: a rule has to be in `listens`; `activation` alone is not enough | required. Reading the loaded code is redundant: a lazy plugin is only published when its `listens` are those of its manifest (246). Now only the definition is read |
| `asked` (an earlier run listened) and `isComingBack` | a dispatch that waits | 142: waits for one that has listened before. Such a plugin is not missed | required |
| `owesRule` (and not turned off, not going) | `check` | 142 | required, but see decision 1 |
| `requiredFrom` (by id) | `check` | 142: also for one that is not installed or says nothing | required |
| `isComingUp` for a registry, without "restarts" | `awaitContributors` | 168 speaks only of plugins that sleep | required by the letter, see decision 3 |

`broughtUp` also served `awaitContributors`. It belongs in the same module: "start who sleeps, wait for who is on the way, then ask" is one thing, for listeners and for contributors. Each caller only says who that is and by which trigger. Waking stays in `Lazy`, waiting in `Settling`.

## `admits` and `isThere`

The difference can be seen only while a plugin that has called `reportFailure` still builds. Once it is active, the signal and the stop come in one change.

The spec wants the difference. BEH-BR-140: no listener is called once its plugin "stops or has reported itself broken". BEH-BR-162: all that a registry reads of a plugin is "whether [it] has begun to stop", and 164 says the same. BEH-BR-168 says nothing about it. So the code stays. `isThere` now has a comment that says so, and a test pins both halves: "BEH-BR-140, 162: of a plugin that reports itself broken while it builds ...". It passes on main too. The spec gives no reason for the difference.

## Bugs

All tests are in `packages/core/test/audience-wait.test.ts`. Seven were seen to fail on the source of main and pass with the change.

1. **A dispatch waits only for those that were on their way when it began** (BEH-BR-141, 142). While it waits for A, B restarts. A `parallel` then returns without the answer of B, and nobody is told. A `check` fails with `RuleMissing` although B is on its way.
   Tests: "also one that restarts only after the wait has begun: check", and ": parallel".
2. **The same when B falls asleep during the wait**, because of its `idle`. Also when the dispatch itself had woken B. A dormant plugin stays down, so a `check` fails with "plugin b is dormant".
   Tests: "also one that falls asleep during it", four cases.
3. **`ContributionRegistry.open(reader, "two")` starts the plugin with the trigger of its first entry, "one"**. The event `plugin-triggered` names an entry that nobody asked for. The audit record takes the same trigger; no test looked at the record.
   Test: "BEH-BR-168, 248: `open` starts a plugin by the contribution that it asks for".

**Seen, and not fixed: a closing host lets a `check` pass without its rule.** A caller holds the bus, `shutdown` begins, and the caller then asks a `check` whose rule plugin has failed, or ran until then. Both were tried with the patch and both pass. On main the failed one was tried and passes too. The plugins are unregistered, and `isToStay` is false for all once the host closes. See decision 1. The patch holds no test for it.

## The interface

```ts
// questions, of a registry
listensTo(r, eventId); isMeantBy(r, eventId); declaredTo(r, registry, id?)
startedByEmit(registry, eventId, realm)
listenersToCome(registry, eventId, realm); contributorsToCome(registry, name, realm, id?)
missingFrom(registry, { id, requiredFrom }, realm, hearing): RuleMissing["plugins"]
// the wait
makeAudience({ registry, settling, wake }): { listenersUp(eventId, realm), contributorsUp(name, realm, id?) }
```

The wait goes in rounds: wake who sleeps, rest until none of `toCome()` moves, and again if one has fallen asleep meanwhile. `toCome` is asked again after each change. A plugin is woken at most twice for one dispatch. Else two plugins with a very short `idle` could take turns for ever.

In `Host.ts` the registry is now made before the bus, and its `base` is a getter, as the base contains the bus.

No public type changes.

## Measurements

| | Main | Spike |
|---|---|---|
| `packages/core/src` | | +148 -89 |
| `Host.ts` | 619 | 599 |
| `EventBus.ts` | 536 | 532 |
| `Lazy.ts` | 212 | 194 |
| `Audience.ts` | | 105 |
| Callbacks of `makeBus` | 6 | 3 |
| Tests | 2,718 | 2,739 |

No existing test was changed. Typecheck, tstyche (114), lint, circular and vitest are clean on the final state.

Speed with 400 plugins, 20 of them with a rule, three runs each: 2,000 checks took 1.7 to 2.4 s on main and 1.8 to 2.8 s here; 20 restarts with a check each took 51 to 113 ms and 95 to 134 ms. Five other spikes ran on the machine, so this only rules out a large loss. To be measured again on a quiet machine before a merge.

Drift: `check-formal-drift.ts` compares commits and there are none, so its own `driftOf` was run on the working tree for all 13 models: no drift. `isComingBack` and `isUnsettled`, which `Aftermath.tla` names, are untouched.

## Mutants

28 by hand, all in `Audience.ts`. 27 are caught by the final tests, 26 of these by `audience.test.ts` alone.

- Predicates and realms: emit by `listens`; emit in any realm; a sleeper by `listens`, or by `activation`, not woken; `listens` of the definition, or of the manifest, ignored; earlier listeners ignored; idling not coming up; idling not asleep; an eager contributor counts; the entry ignored; the realm ignored by a dispatch, or by a `check`.
- Missing: one turned off owes; one being removed owes; one that hears is missing; `requiredFrom` not compared with who hears; an id twice.
- The wait: no second round; woken only once; no bound; correlation lost; always the first entry; no warning; a warning for all; `UnknownRealm` escapes.
- "Wait only for those at the start" is caught only by the host tests (2 fail).
- Not caught: "ignore the loaded code". It changes nothing, as 246 makes both lists equal, so that code was removed.

Four of these passed unseen at first (idling not asleep, eager contributor, entry ignored, a warning for all). Tests were added for them and the mutants run again. The others ran before the last small edits and were not all repeated.

## Risks

- A dispatch can now wait longer, as it also waits for those that stop meanwhile. Rule plugins that are restarted again and again by somebody can hold it up for as long as that goes on. Each single wait is bounded by the limits of builds and stops.
- A plugin in the set that somebody removes during the wait is no longer waited for. BEH-BR-142 asks for that.
- Between the end of the wait and the taking of the list another plugin can still begin to stop. That is as on main.
- No model covers the new wait.

## Spec files that an adoption touches

- `references/core/behaviors/16-event-bus.md`: Source; BEH-BR-141 and 142: who is on the way is asked again until the list is taken, and a plugin is woken at most twice. The old sentence "`check` does not wait for one that is on its way" (CCR-BR-129) contradicts CCR-BR-160 and should go.
- `references/core/behaviors/27-manifest-and-lazy-activation.md`: Source; BEH-BR-250: the trigger is the entry that was asked for.
- `references/core/behaviors/19-contribution-registry.md`: BEH-BR-162 or 164: a sentence on one that reports itself broken.
- `references/core/decisions/020-typed-event-bus.md`: an amendment for the wait.
- `references/core/traceability.md`, `CHANGES.md`, `README.md` (the CCR row), and the line on `Lazy.ts` in `invariants.md` if it is to name the new module.

## Decisions for the maintainer

1. A `check` while the host closes: refuse, or let pass as today? I would refuse. It needs the bus to know of rules whose plugin is already unregistered, so it is a change of its own.
2. Is the longer wait right, in place of a quick `RuleMissing`? The spec reads that way, and for `parallel`, `ask` and `waterfall` there is no error that tells of the missing answer.
3. Should a registry wait for a contributor that restarts, as a dispatch does for a listener? Today it does not, and 168 speaks only of sleep. Left as it is.
4. Should what a broken plugin has added go out of sight at once too? That would change 162. Left as it is.

## Not checked

`formal/check.sh` (told not to), coverage, `spec:verify`, and the audit record of bug 3.
