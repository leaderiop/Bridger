# Definitions of Done

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-PROC-02                                              |
> | Revision       | 0.20                                                          |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft                                                        |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Process Specification                                        |
> | Change History | 0.20 (2026-12-29): Rows 8, 10 and 12 name TypeScript files (CCR-BR-074)<br>0.19 (2026-12-29): Row 4 runs a TypeScript file (CCR-BR-073)<br>0.18 (2026-12-28): Row 3 includes the diagnostics of the Effect language service (CCR-BR-065)<br>0.17 (2026-12-28): What a pass of `pnpm check` speaks for (CCR-BR-050)<br>0.16 (2026-12-28): What a pass of `pnpm check` speaks for (CCR-BR-049)<br>0.15 (2026-12-28): What a pass of `pnpm check` speaks for (CCR-BR-048)<br>0.14 (2026-12-28): What a pass of `pnpm check` speaks for (CCR-BR-047)<br>0.13 (2026-12-27): What a pass of `pnpm check` speaks for (CCR-BR-046)<br>0.12 (2026-12-27): `pnpm check` runs through Turborepo; row 6 runnable (CCR-BR-045)<br>0.11 (2026-12-27): Rows 1 to 5 and 7 of the merge gate are runnable (CCR-BR-044)<br>0.10 (2026-11-22): gate D6 also runs the invariant, history and risk-row checks (improvement report 07, R6)<br>0.9 (2026-11-22): documentation gate D6, `verify-spec.sh`, and the per-change checklist items 6 and 7 (improvement report 07, R2, R3, R5)<br>0.8 (2026-11-22): documentation gate D5, `verify-cli.sh` (improvement report 05, R10)<br>0.7 (2026-11-22): documentation gate D4, `verify-errors.sh` (improvement report 05, R3)<br>0.6 (2026-11-22): documentation gate D3, `doc-typecheck.sh` (improvement report 05, R2)<br>0.5 (2026-11-22): documentation gate D2, `verify-events.sh` (improvement report 04, R2)<br>0.4 (2026-11-10): Merge gate: the pack-and-install row moves to row 8, before the acceptance scenarios (now row 9) that import the packed package, rows 9–12 renumbered (Low); row 13 runs the acceptance scenarios against packed mutants (C16) (CCR-BR-035)<br>0.3 (2026-11-10): Merge gate row 8 runs the acceptance scenarios against the packed package (C25) (CCR-BR-034)<br>0.2 (2026-10-03): What `implementation: partial` changes, as the script implements it (consistency pass) (CCR-BR-013)<br>0.1 (2026-10-02): Initial draft (CCR-BR-001)                 |

_Previous: [Requirement Identifier Scheme](./requirement-id-scheme.md)_

---

Bridger has two gates: the one that can run today, over the specification
alone, and the one that will run when code exists. Both are listed so that the
second is not invented later under pressure, and so that nobody mistakes a
passing documentation gate for evidence about the library.

## Documentation gate (runnable now)

| # | Command | Gate |
| - | ------- | ---- |
| D1 | `bash references/core/scripts/verify-traceability.sh --strict` | The specification is internally consistent (all fourteen checks of the [identifier scheme](./requirement-id-scheme.md) §5) |
| D2 | `bash references/core/scripts/verify-events.sh` | Every event declares one dispatch mode, call sites use it, and the [event catalog](../appendices/event-catalog.md) equals what the sources declare |
| D3 | `bash references/kit/scripts/doc-typecheck.sh` | Every guide snippet marked `type-checked: yes` compiles against the prototype, and every snippet carries a marker ([BEH-KT-028](../../kit/behaviors/04-cli.md)) |
| D4 | `bash references/kit/scripts/verify-errors.sh` | Every declared error tag has a catalog row, every row a guide entry and the reverse, and `errors.catalog.ts` equals what the table generates ([BEH-KT-051](../../kit/behaviors/07-error-catalog.md)) |
| D5 | `bash references/kit/scripts/verify-cli.sh` | Every `bridger` command a document names is a kit command or a declared extension, and no extension shadows a kit command ([BEH-KT-025](../../kit/behaviors/04-cli.md)) |

| D6 | `bash references/core/scripts/verify-spec.sh [--since <rev>]` | One entry point: D1 to D5, the companion and GxP verifiers, the [correspondence table](../appendices/correspondence.md) (no dangling id, no fall in how many behaviours and invariants the prototype names) and the invariant Check blocks (`verify-invariants.py`: fields present, evidence files exist and name the invariant, status follows the evidence, traceability section 2 matches) and the Change History rule: a Document Control cell longer than 2000 characters keeps its newest revisions and moves the older lines to the tree's `CHANGES.md` (`split-history.py`, which `--check` enforces), and the risk rows: each Controls cell of traceability section 7 is what the risk's entry and the behaviours' own `Risk:` fields say (`verify-risk-rows.py --write` regenerates it). With `--since`, a changed behaviour the prototype names needs a prototype change or a `prototype-exempt: <reason>` line in a commit message. This is the target the CI job `.github/workflows/verify.yml` runs |

A pass means the documents agree with each other. It says nothing about
whether the library — which does not exist yet — would behave as written.

## Merge gate (partly runnable)

`pnpm check` runs the rows marked *Runnable*, in parallel, through Turborepo.
A row whose inputs did not change since it last passed is replayed from the
cache (`turbo.json` lists each row's inputs); a release runs
`pnpm check --force`, which uses no cached result. The other rows wait for
the code they check; each row's command is fixed now so that the gate is
decided before the code that must pass it. `packages/core` implements part of
behaviours 01 to 09, 11 to 13 and 24, and a pass speaks for that part only.

| # | Command | Gate | Status |
| - | ------- | ---- | ------ |
| 1 | `tsc -b tsconfig.json` | Sources compile | Runnable |
| 2 | `tsc -p tsconfig.test.json` | Tests compile | Runnable |
| 3 | `oxlint`; `effect-language-service diagnostics` on `packages/core` | Lint clean; no Effect value that is dropped, and no other misuse of Effect that it warns of | Runnable |
| 4 | `node scripts/check-house-style.ts` | House rules, including no ambient `Date.now()`, `performance.now()` or `crypto.randomUUID()` in core ([INV-BR-024](../invariants.md#inv-br-024-time-and-identifiers-come-only-from-services)) | Runnable |
| 5 | `madge --circular --extensions ts packages/*/src` | No circular imports | Runnable |
| 6 | `tstyche` | Type-level tests (`*.tst.ts`), including undeclared-dependency compile errors and event-key mismatches | Runnable |
| 7 | `vitest run --coverage` | Tests pass; coverage ≥ 95% on `packages/core` ([NFR-BR-003](../urs.md#nfr-br-003-coverage)) | Runnable |
| 8 | `node scripts/check-package-install.ts` | Packed packages install, resolve and run a smoke host | Not yet runnable |
| 9 | `pnpm --filter @bridger/features test` | Acceptance scenarios `REQ-BR-NNN` pass, importing the packed package by name from the clean install of row 8 ([validation plan](../gxp/04-validation-plan.md) §5.2) | Not yet runnable |
| 10 | `node scripts/check-doc-examples.ts` | Every runnable example in `references/` compiles ([NFR-BR-004](../urs.md#nfr-br-004-executable-documentation-examples)) | Not yet runnable |
| 11 | `bash references/core/scripts/verify-traceability.sh --strict` | Gate D1 | Runnable |
| 12 | `node scripts/check-api-surface.ts` | `overview.md` names every export | Not yet runnable |
| 13 | `stryker run` | Mutation score ≥ 80% on `packages/core` ([NFR-BR-008](../urs.md#nfr-br-008-mutation-testing)); the `REQ-BR` acceptance scenarios run against each mutant packed and installed as row 8 packs the release, so their kills are counted ([validation plan](../gxp/04-validation-plan.md) §5.2) | Not yet runnable |

When code exists, `implementation:` in the README moves to `partial`; the
traceability script then stops refusing `Effective` documents and `Accepted`
decisions (check 8). Check 9 already fails any path marked *Planned* that
exists.

## Per-change checklist

A change to this specification is done when:

1. It has a `CCR-BR-NNN` entry in the README document history.
2. Every document it touched has a new revision and a Change History line
   citing the CCR.
3. Its GxP impact assessment is recorded ([change control](./change-control.md) §3),
   and any `RSK-BR` it affects has been re-scored.
4. New identifiers follow the [identifier scheme](./requirement-id-scheme.md)
   and appear in `traceability.md`.
5. Gate D1 passes with `--strict`.
6. Gate D6 passes with `--since` the revision before the change.
7. A CCR that adds a MUST on a shared primitive attaches the callers table and the outcome matrix of
   [change control](./change-control.md) §1.

---

_Next: [Change control](./change-control.md)_
