# Spike 5: who must take part, and is missing

On main at 5f2535ee. Patch: [spike-5-required.patch](spike-5-required.patch), `packages/` only. Table made with [spike-5-probe.test.ts](spike-5-probe.test.ts) (not part of the patch).

## Verdict: DROP the shared module, KEEP the fix in `Extensible.ts`

| Clause of the rule | Result |
|---|---|
| A table first, each case run on main | Below |
| KEEP a module if it gives one verdict that each caller only translates | No. What is common is `names.filter((x) => !there.has(x))`, one line. |
| DROP if it needs an option per caller | It would: see "Why no module". |
| A call never succeeds without one that is required | Broken on main in `Extensible`, and only there. Fixed, within the limits in "Decisions". |

## The table

"before its turn": it was there when the call began, and somebody in front of it was still at work. The same result for an `Effect` method, a `Stream` method and a member that is an `Effect`, unless it says otherwise.

| How it is absent | `Extensible`, `required` by id: main | with the patch | `Proposals`, by id, `requiredFrom`, declared veto | `check`, `requiredFrom` |
|---|---|---|---|---|
| never there | defect | same | "absent" | `RuleMissing` |
| asleep | started, counts | same | started (code, existing tests) | started (existing tests) |
| asleep, does not load | defect | same | "absent" (declared veto run) | not run here |
| failed | defect | same | not run here | `RuleMissing` (existing tests) |
| on its way, not lazy | defect, no wait | same | not run here | waited for (BEH-BR-142, existing tests) |
| removed or disabled before its turn | **succeeds without it** | defect | "withdrawn" | defect: removed during the dispatch |
| replaced by one that fails, before its turn | **succeeds without it** | defect | not run here | not run here |
| replaced, still building at its turn | **succeeds without it** | defect | not run here | not run here |
| restarted or replaced, back at its turn | counts, as it is now | same | "withdrawn" | defect |
| fell asleep again (`idle`) before its turn | **succeeds without it** | started again, counts; else defect | not run here | not run here |
| gone between two runs of `next` | **second run without it** | defect | no such case | no such case |
| removed while it runs, ends in time | held, counts | same | not run here | not run here |
| removed while it runs, drain time over | `LeaseRevoked`, a defect; a stream is interrupted | same | "withdrawn" | not run here |
| only there for another realm | defect | same | existing tests | existing tests |
| hidden by the application's `arrange` | defect | same | not run here | no such case |
| its id taken by another plugin | **counts** | same: see "Ids" | `required` counts it, `requiredFrom` and a veto do not (existing tests) | by plugin id |
| a synchronous member | runs, asks nobody | same | no such case | no such case |

`Proposals` and the bus do not have the hole. Both end badly for *anybody* who leaves midway, required or not. `Extensible` alone passes over those that leave, so only there it matters who was required.

## Bugs, each with a test that fails on main

In `packages/core/test/extensible.test.ts`, "BEH-BR-168: an extension that is required". Seven of its nine tests fail on main.

1. **A call succeeds without a required extension that goes before its turn.**
   - "is missed when it goes before its turn ...: of / list / total": `expected [ false, undefined ] to match object [ true, ... ]`, so no defect.
   - "also each time that one in front of it runs `next`, and of a service that the application opens": `expected undefined to match object`.
   - "is missed while its plugin builds again ...": the same.
2. **The same when it falls asleep again during the call.** A lazy tax with an `idle` shorter than what runs in front of it was left out of every such call. "is started again when it has fallen asleep ...": value 100 in place of 120.
3. **The log blames the wrong one.** When an extension of another service makes the call, the missing tax was told as its failure: `extension priced of test/Bills failed in bill: ... needs the extension tax`. "is nobody's mistake when it is not there ...".

The two that pass on main pin what must stay: an optional one is still passed over, and a required one has no turn in a member that it does not change.

## What the owner's work has done by then

- At the beginning: nothing has run. But the owner's method *function* is called once before, to see what it returns. Its `Effect` does not run. That is documented; a method that works outside its `Effect` has done so before the defect.
- At the turn: what stands in front has run up to its `next`, and is not undone. The owner has not run.
- Except when one in front runs `next` twice: the owner can have run the first time.

## The interface

No public type or option changes. Inside `opened`:

```ts
/** The turn of one that was there when the call began: gone and optional, go on behind it; gone and required, start it again if it sleeps, else miss it. */
turnOf(entry, member, use, behind)
lacking(member, ids)   // the one defect, for the beginning and for the turn
```

Effects and streams both go through `turnOf`; each had its own `onFailure` before. Its wait is that of the beginning of a call, `contributorsUp`, and it asks once more only.

## Why no module

| | Named by | Asked when | One that leaves midway | Answer |
|---|---|---|---|---|
| `Extensible` | id of the entry | beginning, and its turn | optional: passed over | defect |
| `Proposals` | id, plugin, or id with owner | once; then each answer | a failure for all | `absent`, with the plugin if known |
| `check` | plugin, or `listens` | once; then each listener | a defect for all | `RuleMissing` with the state of the plugin |

A shared function would need "by what", "when" and "with which reason" from each caller. `missingFrom` needs the registry of the host; the other two work without a host.

## Decisions

1. BEH-BR-168 contradicts itself: one that is withdrawn before its turn "MUST be passed over", and a call MUST end with a defect while a required one is not there. The second wins for those in `required`: to name one is to say that no call goes without it.
2. Asked at the beginning for all, whatever they extend, and at the turn for those that extend the member. One that is not part of the call may leave during it.
3. One that is back at its turn counts as it is now, also if it no longer changes that member. A new call would do the same.
4. One that fell asleep is started again. Else a short `idle` would make each long call a defect. One that restarts is not waited for, as at the beginning.
5. A missing one is told to the caller only, and laid to nobody.
6. A synchronous member is no "call" in BEH-BR-168: it cannot be extended, nor wait.
7. An extension in front may answer without `next`, or catch the defect. Both stay possible: it is trusted code.

## Ids: should `Extensible` get `requiredFrom`?

**Recommended: yes, as a change of its own.** Run on main and on the patch: the tax plugin is removed, another plugin adds an entry "tax", and the call succeeds with 100 in place of 21. Whoever may add to the registry can so switch off the tax unseen. `Proposals` and `check` can already ask by plugin. Suggested: `requiredFrom?: ReadonlyArray<string>`, plugin ids, as in `AskOptions`, asked at both points with the `owner` of the entry. To settle then: whether each entry of that plugin is required or any one. At the turn the entry that is used must be of that plugin, so the check has to be made on the entry that is held, not on a look before. Until then an `AccessPolicy` can say who may add.

## Specification changes needed

- `references/core/behaviors/19-contribution-registry.md`, BEH-BR-168:
  - "An extension that is withdrawn after the call began and before the call reached it MUST be passed over" → add ", unless `required` names it (below)".
  - The CCR-BR-160 requirement, new text: "When an extension that `required` of `Extensible.make` or `opening` names is not there for the realm of a call as the call begins, or at its turn in a member that it extended then, the call MUST end with a defect that names it, before the work behind it runs. At its turn one whose plugin sleeps again MUST be started and awaited first. One that has been replaced counts as it is now. That defect MUST NOT be laid to anybody." The sentence on `Broker` stays.
  - A note: what extensions in front have done by then is not undone; a synchronous member asks for nobody.
- `references/core/decisions/056-extensible-services.md`, Consequences: a call that has begun can end with a defect when a required extension goes.
- `references/core/CHANGES.md` and the change request row.
- `docs/guides/plugin-author-guide.md`: its text was wrong on main and is true now. Nothing to change.

`formal/MemberCall.tla` stands for `memberCalls` and `nobodys`, which are untouched. Its comment at `CallGone`, "A contribution would be passed over", needs ", unless it is required: then it dies as a listener does". The action could be allowed for required points too. No model covers `required`.

## Counts and checks

- `packages/core/src`: +19 -11, one file. Tests: 2,827 before, 2,836 after, all pass. No existing test changed.
- `typecheck`, `types`, `lint`, `circular` and the whole of vitest are clean on the final state.
- Seven mutants, all caught: not asked at the turn; all missed once one is required; not started again; laid to whoever calls; not asked at the beginning; one that is taken back counts as gone; and main's source itself. The second passed unseen at first, and got a test.

## Not checked

The cost of a call (one more wrapper for each extension; not measured), `formal/check.sh`, the drift script, `spec:verify`, coverage. The cells "not run here" of the table. A required extension that holds up its own start, by waiting for the caller, at its turn: by the code of `Audience` it is passed over there, and so missed.
