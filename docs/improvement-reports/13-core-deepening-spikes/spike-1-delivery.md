# Spike 1: one verdict on a provider and a key

**Verdict: KEEP.** `Fit.ts` (29 lines) answers whether a provider will do: `fits`, `other key` or `other version`. `keysFor` is gone from `Delivery` and from `Recipient`.

| Clause of the rule | Result |
|---|---|
| `keysFor` leaves the interface of `Delivery` | Yes. `fitOf(keys, from)` is in its place. |
| Each caller gets one verdict that it only translates | Yes. Two places ask: `Lifecycle.build` and `find` in `Lease`. `admit`, `available`, `misfit`, `isThere` and `leaving` all go on what `find` says. No option, one verdict type. |
| Fit is tested without a host | Yes, 3 tests: key rules, order, and what wraps for a plugin, a caller and a realm. |
| DROP: an option per check, or a verdict per caller | No. |

The suspicion in the candidate was wrong: an optional service under another key object *must* be said to be there (BEH-BR-130). The bug is the reverse: in some cases it was said to be absent.

## Table, on unchanged source

Each row was run with a throwaway test against main. "^" is a contract, "copy" a second key object of the same id.

| # | Provider | Asked with | Wrapped by | `requires` | `Host.use` | `isThere` | `Optional.use` | `whenAvailable` | Finding |
|---|---|---|---|---|---|---|---|---|---|
| 1 | plain | same | - | active | ok | true | ok | runs | agree |
| 2 | copy | plain | - | KeyMismatch | KeyMismatch | true | KeyMismatch | fails | agree; required by BEH-BR-130, 131, 134 |
| 3 | plain | ^, same object | - | IncompatibleContract | ServiceUnavailable | false | None | waits | agree; 26 |
| 4 | copy | ^ | - | IncompatibleContract | KeyMismatch | **false** | KeyMismatch | **waits** | **bug** (BEH-BR-229: BEH-BR-038 applies unchanged) |
| 5 | ^ of copy | plain | - | KeyMismatch | KeyMismatch | true | KeyMismatch | fails | agree |
| 6 | 2.1 | ^2.3 | - | IncompatibleContract | ServiceUnavailable | false | None | waits | agree |
| 7 | 2.1 | plain | ^2.3 | InterceptionFailed | ServiceUnavailable | false | None | waits | required by BEH-BR-152 |
| 8 | 2.1 | ^2.1 | copy | KeyMismatch | KeyMismatch | true | KeyMismatch | fails | agree |
| 9 | 2.1 | ^2.3 | copy | IncompatibleContract | KeyMismatch | **false** | KeyMismatch | **waits** | disagree; the spec contradicts itself, see decision 1 |
| 10 | 2.1 | plain | ^2.3 and copy | KeyMismatch | KeyMismatch | **false** | KeyMismatch | **waits** | disagree; the spec contradicts itself, see decision 1 |
| 11 | copy | copy | ^2.1 | KeyMismatch | KeyMismatch | **false** | KeyMismatch | **waits** | **bug** (BEH-BR-229, 152) |
| 12 | plain | plain | ^2.1 | InterceptionFailed | ServiceUnavailable | false | None | waits | agree |

Other differences:

| Difference | Finding |
|---|---|
| `requires` of a contract says IncompatibleContract (rows 3, 4, 6, 9), a call does not | Required. The pair is refused at the install, by version alone (BEH-BR-228). That check does not look at key objects, so `Resolver` keeps its own `misfit`, now on the same `shortfallOf`. |
| `misfit` and then `accepts` in `Lifecycle`: who is to blame | Required: IncompatibleContract for the plugin's own key, InterceptionFailed for a wrap. Seen with a lazy provider whose manifest has no schemas. With a wrap of another version as well: IncompatibleContract. With a wrap under a copy: KeyMismatch. Same after. The second check of the own key could never fail: unreachable. |
| `available` and `misfit` in `Lease` check each key, `admit` all keys of one service together | The cause of the bugs: version was asked before the object. `useAll` with several keys of one service gives the same before and after. |
| `misfit` in `Lease` leaves out the realm | **Bug**, small: the warning does not name the realm of the call when `whenAvailable` finds out first. |
| `misfit` does not ask whether the host closes | Harmless: it only chooses a warning, once per service. |
| With a policy that refuses, a service under a copy: `isThere` is false, `use` fails with KeyMismatch | Same before and after. BEH-BR-274 has `isThere` ask the policy; `use` stops before it. Left as it is. |

## Bugs

Seen to fail on the source of main (only the tracked source files put back, `Fit.ts` left in place), and to pass with the patch. All in `test/fit.test.ts`.

1. **An optional service under another key object is taken for absent when a version does not fit either.** `isThere` is false and `whenAvailable` waits for ever, with a warning about a version, while `use` fails with KeyMismatch. This hides a package that is bundled twice, which BEH-BR-131 says must not happen. Tests `isThere, use: ...` and `whenAvailable: ...`, for rows 4 and 11. Rows 9 and 10 have the same two tests, but there the spec allows both readings.
2. **The warning about another version does not name the realm.** Test "what is told of an optional service of another version names the realm, whoever finds out first".

Ten tests fail on main: eight for rows 4, 9, 10 and 11, one for the realm, and the test of `Recipient.fitOf`, which main does not have. The last is no bug.

## Interface

```ts
// Fit.ts, needs Contract.ts only
type Fit = { state: "fits" } | { state: "other key" } | { state: "other version"; by: "consumer" | "interception"; required; mismatch }
fitOf(asked: ReadonlyArray<{ key; by }>, offered: Key): Fit
shortfallOf(asked: Key, offered: Key): { required; mismatch } | undefined   // version alone, for installs

// Recipient, and through it Delivery
fitOf: (keys: Keys, from: Provider) => Fit   // `keys` all ask for the one service
```

Gone: `keysFor`, `isUnderOtherKey`, `accepts`, `resolveKey`, and the `?? ""` in `versionsOf`. `misfit` of `Resolver` is private. No public type changes.

## Measurements

| | Main | Spike |
|---|---|---|
| Tests | 2,718 | 2,731, all pass |
| `packages/core/src` | | +121 -63 (`Fit.ts` 29 of them) |
| `Lease.ts` | 308 | 337 |
| New test file | | 108 lines |

The source grows by 58 lines: explicit states in place of boolean chains. No existing test was changed.

Clean: `typecheck`, `tstyche` (114), `lint` (0 errors; its warnings are not in lines of this change), `circular`, `spec:verify`.

`check-formal-drift.ts` compares commits, and nothing is committed, so its 0 failures say nothing. Its `driftOf`, run on the working tree, names two: **`StopProtocol` (`Lease.ts: admit`)** and **`WaitFor` (`Lease.ts: makeLeases`)**. An adoption fails that check without a model change or a `formal-exempt` line for each. I think an exemption is right: when a lease is granted and the step in which it is taken are the same. Not verified with TLC.

## Mutants

23 by hand, one at a time. "New" is `fit.test.ts`, "old" 16 existing test files (419 tests). Each is caught by at least one. They ran before the last edit of the tests, which changed the keys of one of the four host cases (row 11); the source is the same.

- By the new tests alone (4): version before key object; the last version named in place of the first; realm not told; no warning about a version.
- By the old tests alone (6): a wrap counted as the consumer; only the first of several keys; a closing host gives; the build goes on under another key; blame swapped; the build goes on with another version.
- By both (13): only the consumer's key object; only the wraps' key objects; only the first version; contracts by object; plain key against the contract itself; no version satisfies a range; mandatory, ordinary, or a caller's wraps left out; wraps of every service; other key is absent; a use under another key granted; `leaving` ignored.

## Decisions for the maintainer

1. **Rows 9 and 10**: one key has another version, and a wrap has another key object. For the wrap, BEH-BR-131 and 152 say KeyMismatch. For the version, BEH-BR-229 (own key) and 152 (wrap) say that the service is absent. The spike keeps what `use` does today (KeyMismatch) and makes the others agree. The other choice is that another version goes first when the two are of different keys: then `use` changes.
2. **A plugin that idled can now fail.** In rows 4, 9, 10 and 11, `whenAvailable` follows `onFailure`, by default "fail-plugin". The spec asks for it (BEH-BR-134), but it will be seen: note it in `CHANGES.md`.

## Risks

- `deliver` still trusts that its caller has asked `fitOf`; a comment says so, the types do not. Having `fits` carry `deliver` was considered and not built: `isThere` also needs the policy for a service under another key, so that verdict would have to carry functions too.
- `keys` of `fitOf` must all be of one service. `find` filters them; nothing checks it.

## Spec files to touch

- `behaviors/15`: BEH-BR-130, 131 (the key object goes before the version); Source
- `behaviors/17` BEH-BR-152 and `behaviors/26` BEH-BR-229: the same order, and decision 1
- `behaviors/05`, `09`: Source (`Fit.ts`)
- `decisions/011`: the order; `invariants.md` INV-BR-015: Source
- `traceability.md`, `CHANGES.md`, `README.md` (CCR register)
- `formal/StopProtocol.tla`, `formal/WaitFor.tla`: only if not exempted

## Not checked

`formal/check.sh` and TLC (told not to). Coverage thresholds. Speed: `available` now groups keys by service at each change; not measured. Whether any plugin outside the repository relies on the idle `whenAvailable`.
