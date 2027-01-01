# Spike 1: the registry says who each entry acts for

**Verdict: KEEP.** The plugin is kept with the contribution, which outlives each copy of its entry. The WeakMap by entry object is gone, and every reader is made in one place.

## Two bugs in main, both fixed
1. **A rule runs as the application.** In a realm with an arrangement for the registry, an implementation asked by `Proposals.collect` had no plugin: `CurrentPlugin` was empty and an `AccessPolicy` was asked for the application. `decide` goes through the same code.
2. **`within` forgets the realm.** `ContributionRegistry.open(registry.forRealm("gamma").within("^1.0"), id, run)` looked for sleeping plugins in the realm of the call, not in gamma: `ContributionUnavailable`. `listing` reads the realm in the same way.
`test/arranged-participants.test.ts` has both; both fail on main.

## What changed
Package-internal only. A reader is known by `Inside`: its registry, its realm, and its `participants`, each with `entry`, `actsFor`, `isStill`, `use`. `Proposals` no longer looks an entry up again by id, value and version. No public type changed.

## Kept apart on purpose
Who is absent, and what a closing host means: `Extensible` and `Broker` go on with what is there, `Proposals` cannot decide then.

## TLA+
None: the defect is about which object carries what, in one step, and not about an order of steps. Tests settle it.

## Checks
2,664 tests (main 2,662); tsc, tstyche 114, oxlint, madge, Effect diagnostics: clean. +81 -53 lines or so in `src`.
Not done: `references/core`.
