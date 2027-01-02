# Plans across a restart

**Verdict: keep, as one function beside `expect`.** Built with CCR-BR-228, with one plan in place of two: see the end. It answers finding 9 of [report 17](../17-example-app-findings.md): an approval of Friday did not survive the deployment of Monday.

## Why it is not enough to ignore the host

A plan names its host and, for each plugin, the revision in which it last changed. Neither means anything in the next run. But the revision is all that shows that a *value* has changed since: a plan tells which fields change, and never a value.

So two approved changes of the same field look alike after a restart. Apply one, restart, and the other would pass too, though it was stale before. A restart must not make a stale plan good.

## The idea

The application has stored the list that is in place. If the plan of that list has nothing to do, the host is as the list says, with every value. The host compares the values itself, and shows none.

So an application plans twice when a change is asked for, and twice again before it applies it: the list in place, and the one that is wanted.

```ts
const agreed = { inPlace: yield* realm.plan(LIST, from), wanted: yield* realm.plan(LIST, to) }   // stored with the request, and so is `from`
// ... a restart ...
const now = { wanted: yield* realm.plan(LIST, to), inPlace: yield* realm.plan(LIST, from) }
const differs = mismatchesAcrossRuns(agreed, now)
if (differs.length === 0) yield* realm.reconcile(LIST, to, { expect: now.wanted })
```

`expect` gets the new plan, so what changes between the comparison and the apply is still found.

## What the model says

`PlanRestart.tla`, by `check.sh`. Values, code and the process change at any moment between the steps.

| A plan of another run is taken | |
| --- | --- |
| never, as today | safe, and a restart that changed nothing costs the approval |
| as if only the host and the revisions differed | applies what nobody agreed to |
| and the application finds its list unchanged | the same: an operator may have given the plugin a value that is in no list |
| and the list had nothing to do, both times | **no error, 32,218 states** |
| the same, without a look at whether both plans are of one revision | applies what nobody agreed to |
| the same, and code without a digest is taken as it is | the same |

## What was built

- `mismatchesAcrossRuns` in `packages/core/src/ReconcilePlan.ts`, 20 lines. `reconcile`, `plan` and the form of a plan are unchanged.
- `packages/core/test/plan-restart.test.ts`: 15 tests, each with two hosts. Each of ten parts of the function was taken away, and a test fails for each.
- The order desk uses it: an approval outlives a restart, and the second of two changes of one field does not.

## What it does not tell

- **The values that are to come.** As with `expect` within one run, whoever stores the plan stores the wanted list beside it.
- **That the application gives the same list in place both times.** It has to store that with the request, and not take the one that it has now.
- **Other code of a plugin that the change leaves alone.** A plan does not tell which code that is.
- **Code that is not a plugin**, such as the application itself and the services in `base`.

It is stale without need when the same plugins are planned before and after their code is loaded (`Plugin.lazy`): a plan then names other fields. This follows from how the fields are found, and was not tried.

A list that was not wholly brought back yet is "not as the list in place says". An application that applies changes before that is done should ask again later, and not drop the approval. The order desk opens its doors last, but for a shop that does not get up it drops the approval.

## Turned down

- **A fixed id for the host.** Then `expect` would take the plan, and compare revisions that are counted afresh. Some would be equal by chance.
- **Fingerprints in the plan.** The host keeps those of the last change only, an application has to wire a port with a key for it, and a plan asks no port.
- **An option of `reconcile`.** It would need the list in place as well, and one plan would have two meanings.

## Built

With CCR-BR-228, and simpler than above:

- `plan(name, to, { from })` looks at both lists in one step, and the plan says whether `from` is in place. So there is one plan to store, and no moment between two. An application whose host changed between its two plans had got an approval that no restart could keep.
- `mismatchesAcrossRuns(agreed, now)` takes two such plans.
- BEH-BR-317, 318 and 320 and INV-BR-043 say so. `formal/PlanRestart.tla` is the model, with a mutant for each guard.
