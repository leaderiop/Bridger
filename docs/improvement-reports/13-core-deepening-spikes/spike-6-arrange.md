# Spike 6: who arranges an entry, and in which order

**Verdict: KEEP PART.** Adopt three fixes of `declared`, the repaired doc comment and the tests: `spike-6-arrange-part.patch`. Do not adopt the module.

| Clause of rule 6 | Result |
|---|---|
| Levels, order and filter each written once | Yes, in `levelsOf` of `Arrangement.ts` |
| No option for when they run | Yes, but each of the three callers still says which levels it wants: maker and host, realm, host and realm. So that knowledge has only moved |
| Source lines do not grow | No: +50 −49, so one more, and 92 more words (6,554 to 6,646) |

The last clause fails by one line, and that could be had by squeezing. I did not, as the comparison with the part says the same: the part shows the same three bugs fixed, also for +1 line, with 43 more words, in one file and without new generics. Nobody has asked for a fourth level.

## The three folds compared

| | Added (`shownAs`) | Read (`arrangedBy`) | Declared (`shownDeclared`) | So |
|---|---|---|---|---|
| Levels | maker, host | realm | host, realm | required: a maker has no `declared` |
| Order | maker, host | after those | host, realm | the same |
| Filter by name | yes | yes | yes | the same |
| Hidden by one | final | final | final | the same |
| `before` and `after` left out | gone for the next | gone for the next | **come back** | bug 1 |
| Priority not finite | defect | defect | **accepted** | bug 2 |
| It throws | error says whose and where | the same | **bare error** | bug 3 |
| Asked | once for each value | once for each value, cached | at each new list | the spec says "once" of entries that are there |

`LateWarnings` only asks whether a registry of that name was ever made. It needs no order and no fold, and shares nothing with the three.

## Bugs in main
All in `test/arrangements.test.ts`. Each was seen to fail on the source of main, and passes with either patch.

1. **A `before` that one arrangement leaves out comes back for the next.** The host's `declared` gives only a priority, the realm's passes on what it gets, and the entry has the `before` of its manifest again. So the realm lists it in another place than the host, and it moves when its plugin wakes. Two arrangements of the host for one registry take the same path. Test: "a `before` that the host leaves out does not come back…".
2. **`declared` may give `NaN` as a priority.** The order of the list is then undefined, which BEH-BR-163 and 165 exclude for entries. Test: "a `declared` that gives a priority that is no finite number…".
3. **A `declared` that throws ends the list with its bare error**, without registry, entry or arrangement. BEH-BR-163 wants the arrangement named. Test: "a `declared` that throws is a defect that says where".

2 and 3 are read from the text on `arrange`; the spec does not say it of `declared` in so many words.

The comment "What there is for the realm that `from` says" stood above another one. They are one now.

## Tried, and no bug in the folds
Tests "as found" in the full patch; they pass on main too.

- **Code that no host runs** sees `forRealm("acme")` without the arrangement of acme, so also what acme hides. Nothing in the doc of `forRealm` says so; that of `listing` does. BEH-BR-163 says "whoever asks for that realm".
- **What the application adds** is arranged by the host only if the host runs the code or the link is provided. The realm arranges it always. The spec speaks of "what plugins add".
- **A circle** that the `arrange` of a realm makes has no warning. BEH-BR-165 says "one warning MUST name them".
- **The cache** cannot be stale: the arrangements of a host and of a realm are fixed, and a changed value is a new entry. A stream that is open while its realm is retired and opened again keeps the old arrangement.
- **A realm without an arrangement** gets the same entry objects.

## The part
`answerOf` checks what any arrangement says: it catches, names and wants a finite priority. `arrangedOnce` and `shownDeclared` both use it. An error of `declared` says "the `declared` of an arrangement", not whose: the list does not know that. No public type changes.

## The full spike
`Arrangement.ts` gives `levelsOf(name, { registry, host, realm })`, `makeArranged(fits)`, which gives `(levels, entry) => Option<Entry>` with the cache inside, and `arrangedDeclared(levels, one)`. Its errors do say whose a `declared` is. `ContributionRegistry.ts` loses 31 lines, `Arrangement.ts` gains 32. Five tests need neither a registry nor a host.

## Measurements
| | Main | Part | Full |
|---|---|---|---|
| `src` | | +15 −14 | +50 −49 |
| Tests | 2,718 | 2,723 (5 new) | 2,732 (14 new) |

Full, final state: typecheck, tstyche (114), lint, circular clean; 2,732 pass. Part, final state: typecheck and lint clean, 2,723 pass; tstyche and circular were clean on the same source.

## Mutants
Part: 9 of 9 caught. Before the last two tests, 6 of these survived the nine registry test files, so the tests of main do not hold these rules: the maker before the host, the host before the realm in a list, the filter by name (in a list, and for a realm), that hidden is final in a list, and that a realm is asked once. This is worth adopting for itself.

Full: 12 of 13 caught. The one left calls the realm "the host" in an error: no test throws from the `arrange` of a realm.

## Risks
A `declared` that gives `NaN` or throws was wrong before; `NaN` now ends the list with a defect, where it was shown somewhere. Whoever relied on a dropped `before` coming back sees the entry move.

## Spec files to touch for the part
`behaviors/19-contribution-registry.md` (BEH-BR-163: `declared` is checked and named as `arrange` is, and what it leaves out is gone for the next), `traceability.md`, `CHANGES.md`, and `roadmap.md` for the CCR. ADR-BR-052 does not change.

## Not checked
`formal/check.sh`, `spec:verify`, coverage, speed.
