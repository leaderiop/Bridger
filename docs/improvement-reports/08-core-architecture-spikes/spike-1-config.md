# Spike 1: one module for a plugin's configuration

## On main after PR #75

**New verdict: only a small part. Do not build the `Configuration` module any more.** Fix the bug below first; it matters more than the refactoring.

### How much PR #75 already took
| Gain of the first version | On main now |
|---|---|
| The volatile rule as one tested decision | **Taken.** `verdictOnConfig` / `AfterReconfigure`, with direct tests in `ending.test.ts`. It is better than my `inPlace`: each result has a name |
| The host no longer compares fields for it | **Taken** |
| Reading and decoding away from the host | It already was, in Lifecycle. Moving it only relocates code, and moving `verdictOnConfig` with it would force an edit to an existing test's import |
| What records say of a change | **Still scattered** over Host and Lifecycle |
| One refusal | **Still written twice** in Host |

I did not port the full module: this table is the evidence, plus the smaller change that I did build.

### What was built instead: `1-config.v2.patch`, on the stack of 2, 3, 5 and the bug fix
- `ConfigFingerprinter.ts`, which already had `describeChange`, now holds all that records say of a change: `changesBetween` (moved from Lifecycle), `fieldsOf` (install's raw path) and `takenBack` (what a dropped operation reverts to).
- Host has one `misfit` for the refusal of a call.

| | Stack | With v2 |
|---|---|---|
| Host.ts lines | 1,351 | 1,343 |
| Lifecycle.ts lines | 238 | 230 |
| ConfigFingerprinter.ts lines | 68 | 87 |
| Source lines | | +33, -30 |
| Test lines | | +24 (3 tests) |

Full gate: all tasks pass, 1,450 tests (1,447 + 3) and 37 type tests. The first run failed lint on one line, since fixed. Three rules were broken one at a time, and each was caught. No existing test changed.

Is it worth it? Marginally: it adds locality and direct tests for one record rule, and little else. Take it along with the bug fix, which touches the same lines. By itself it is optional.

### The suspected bug is real
`1-config-bug.test.ts` has three tests; **all three fail on untouched main (15dcda7)**. Call "slow" waits at the gate while call "fast" stores another configuration. Nothing in the test depends on timing: the gate opens only once "fast" has ended.

| Case | What really changes | What the gate was asked and the record says |
|---|---|---|
| "slow" sets x=0 y=5; "fast" had set x=1 | x and y | y only, so the change of x is neither approved nor recorded |
| "slow" clears the override | x and y, the fields of the override that is cleared | y, from the override that is already gone |
| "slow" clears when there was no override yet | x | no `configChange` at all |

**What the spec says.** BEH-BR-197: `paths` MUST list the fields whose decoded value differs "from the configuration in effect", and a clear MUST name the paths recorded with the stored override. BEH-BR-219: the gate's `configChange` MUST equal that of the records. All of them are written before the change is made, so when the configuration moves meanwhile, no record can satisfy both rules. The spec covers a *definition* that changes meanwhile (BEH-BR-188, 218: refuse with "definition-changed"), but I found no rule for a changed *configuration*. So the effect is a wrong audit trail, and its cause is a gap in the spec too.

**Likely fix (not built; needs a decision):** treat it like the definition. Under the lock, when the override is not the one that the change was described against, refuse the call. It changes nothing, and the caller asks again. This adds a reason or an error text, so it needs an ADR-level choice and a change to the spec. Correcting only the final record would hide that the gate approved something else. When fixed, decide what the three tests should expect: they now expect the correct paths, but with a refusal they would expect the error.

**Not tested:** a wait at the audit sink instead of the gate. From reading the code, it opens the same window.

### Conflicts
v2 applies on the stack. It should meet spike 4 in `endOf`, which moves there. The spec's `Source:` lines need no change for `verdictOnConfig`; `references/core/behaviors/11-configuration.md` may name `ConfigFingerprinter.ts` for the record paths.

---

# The first version, on the old main (34eae9a)

Kept for the record. Its verdict, "do in part", is replaced by the one above.

**Verdict: do in part.** The reading, checking, volatile rule and record text hold up as one module, and they became directly testable. The comparison in Legality and Reconcile, the turn, and the way a call shapes its raw value should stay where they are. The gain is locality and tests. It does not make the host much smaller: Host.ts loses 20 lines.

## What was built (measured)

`packages/core/src/Configuration.ts`, 118 lines. Patch: `1-config.patch`.

| Caller asks | When | Answer |
|---|---|---|
| `read(r)` | in the build | the decoded value, or why not |
| `tryOut(r, def, own)` | before the record, and again under the lock | `Tried`: the definition, the result, and the override it takes the place of |
| `described(r, own, fitting, operation)` | before the record | `own` with the paths and fingerprints for the gate and the records |
| `describedRaw(target, raw)` | `install` | the same for a value that is not decoded |
| `inPlace(r, active, own, fitting)` | under the lock | the change without a restart, or nothing when it needs one |
| `takenBack(dropped, stays)` | a parked operation is dropped | what the record says |

`fits` narrows a `Tried`. The type lets only one that fits reach `described` and `inPlace`. `ConfigSource` moved here; the public export is the same.

The host keeps the lock, the turn (`asking.turn`, `configuring`), the events and the order of steps. The two decode moments are two calls of `tryOut`.

### Interfaces rejected
- **A file of the existing pure functions** (`tryConfig`, `changedFields`, `changesBetween`, ...). Smaller diff, but shallow: the host would still unwrap exits, choose between the two comparisons and assemble the record text.
- **One "proposal" object that lives from the check to the decision** and reads again by itself when the definition changed. Fewer calls, but it hides a wait that happens between two lock periods. That wait is what `tried` and the turn exist for. Sketched only, not built.

### What belongs inside, by evidence
| Question | Answer | Why |
|---|---|---|
| install's raw path | inside | its field rule and `form: "raw"` were the host's only other use of `describeChange` |
| `describeChange` | stays in `ConfigFingerprinter.ts`, now with one caller | it guards a port, and says nothing about plugins |
| Reconcile's comparison | outside | it is already `isSameConfig` plus `configOf`, and is about the operation in flight |
| Legality "if equal" | outside | one call of `isSameConfig` |
| `Override`, `Own` | stay in `Registration.ts` | the registration and the requests hold them. Moving them makes a cycle: Configuration needs `CodeContext`, which imports Registration, and `madge` counts type-only imports (checked with a two-file example) |

## Numbers (measured)

| | Before | After |
|---|---|---|
| Host.ts lines | 1,405 | 1,385 |
| Lifecycle.ts lines | 210 | 158 |
| Configuration.ts lines | 0 | 118 |
| Source files that implement reading, the two field comparisons, the volatile rule and record text | 3 (Host, Lifecycle, ConfigFingerprinter) | 2 (Configuration, ConfigFingerprinter) |
| Configuration helpers the host imports or calls | 6: `tryConfig`, `changedFields`, `changesBetween`, `describeChange`, `runConfigOf`, `isSameConfig` | 6: `tryOut`, `described`, `describedRaw`, `inPlace`, `takenBack`, `fits` (plus the constructor) |
| Rules the host must know | which comparison to use where; what counts when nothing runs; what a cleared override is recorded as; how the volatile rule works; which fingerprints survive | none of these |
| Places that write `config-rejected` | 3 | 2 (the failed build keeps its own) |
| Source lines | | +155, -108 |
| Test lines | | +109 (10 tests); no existing test changed |

## Checks (measured)
- Full `pnpm check`: all 6 tasks pass. 1,388 tests (1,378 + 10) and 37 type tests. Coverage is unchanged at 99.52 % statements and 97.84 % branches.
- The first full run failed lint on one line of the new test; that was fixed and the whole check run again.
- Nine rules were broken one at a time, and the new tests caught each: volatile, "is it the same", override before source, texts of refusals, cleared override, comparison with the run, read limit, fingerprints of a dropped change, override from before the read. One test was too weak at first and was strengthened.

## Surprises, and what the original card got wrong
- **"The host sheds its configuration helpers" was too strong.** `ownConfig`, `configure`, `toTry`, `asFound`, `tried` and `reconfigured` stay, as they are about the call and the lock.
- **"One module answers every question" is not reachable** under the cycle check, and Legality and Reconcile gain nothing from it.
- **The whole refusal does not fit in the module.** The error is made inside, but its event needs the host's writer. The host now has one `rejected` helper.
- **The number of helpers did not drop.** The host still uses six. What dropped is what it must know to use them.
- **All 1,378 existing tests missed a slip of mine.** The old code took the override before the read waited; my first version took it after. I found it by reading the diff. `Tried.instead` now carries it, with a test.

## Existing bugs
None demonstrated. One suspicion, from reading only and **not reproduced**: `checked` describes a change before the gate, without holding the turn. If another call stores a different override while the gate is waiting, the recorded paths may describe a change from an older value. The definition is compared again under the lock; the override is not. Worth a test. The spike keeps this behaviour.

## Risks and spec work for the real change
- Record texts are the sensitive part: the order of "take the override, then wait" matters.
- `Source:` lines to change: `references/core/behaviors/11-configuration.md:27`, `references/core/traceability.md:54`, `references/core/invariants.md:610`. Also the document revisions, `references/core/CHANGES.md`, and the companion's re-pin in `references/gxp`. ADR-BR-018, 033 and 039 need no change.
- New behaviour tests need their traceability entries if the BEH ids in their names count. `spec:verify` passed without any.

## Conflicts with the other candidates (expected from the code, not merged)
- **3 (steps):** both edit the head of Lifecycle.ts and the `build(...)` call at Host.ts:429. Small.
- **4 (stops):** `endOf` moves with stopping; it is now one line that calls `takenBack`. Small.
- **6 (flight):** nearby lines in `resume`, no shared logic.
- **2 (latch), 5 (reconcile):** none, except that 5 also calls `ownConfig`.

## Recommended next steps
1. Take the patch as it is, with the spec lines above.
2. Test the suspicion about the override that changes while the gate waits.
3. Then consider removing `Found.configChange`: in Host.ts it always equals `Found.config.change`. That is two fields for one fact, against CLAUDE.md. Not done here.
