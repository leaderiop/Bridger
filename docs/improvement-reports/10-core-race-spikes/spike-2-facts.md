# Spike 2: pass each fact across a seam once

**Verdict: land all three pairs.** Each passes the kill rule. The gain is small and local: three facts fewer to keep equal, for three source lines fewer. Pair 1 changes one thing that a caller could count (see Risks), and pair 3 works only in the opposite direction to the one the card proposed.

Base: dba884c. Patch: `2-facts.patch`.

## Question

Can each of these become one input, so that the two cannot disagree?

1. `nextRecordId` and `isRecorded`, given to `Builds`
2. `isClosing` and `closeBegun`, given to `Oversight`
3. `configChange` and `config.change`, both in `Found`

## What was built

**1. `isRecorded` is gone, and nothing replaces it.** It only decided whether a plugin that becomes "degraded" gets a correlation id for its record. Without a sink, `w.record` already drops the record. `Builds` now takes the same path with and without a sink, as it already does for a build and for a runtime failure.

**2. `Oversight` gets `registry: Pick<Registry, "life">`** and asks `isClosing` and `untilClosing`, like eight other modules. Those two functions now accept anything with a `life`. In the host, `makeOversight` moved below the registry, so two late-binding closures are gone.

**3. `Found.config` is gone; `configChange` stays.** `Found.config` was always the caller's own value plus `configChange`. `ownAsFound(own, found)` now puts the two together in one place, for `install` and for `asFound`. Before, `ofInstall` and `prepare` each wrote that out.

## Are the two fields of pair 3 always equal?

Yes.

- **From reading:** both come from one variable in `ofInstall` and in `prepare`, and both are absent in every other case.
- **Measured:** a temporary probe in `Oversight` compared them by identity for every overseen call of the core suite. There were 5,713 calls and no difference.

| Case | Calls | Both are |
|---|---|---|
| `install` with a value | 11 | the same change |
| `install` without one | 1,221 | absent |
| `reconfigure` with a value | 166 | the same change |
| `reconfigure` that clears an override | 8 | the same change |
| `reconfigure` with nothing to tell | 50 | absent |
| `replace` with a value | 6 | the same change |
| everything else | 4,251 | absent |

## Measured

| | Pair 1 | Pair 2 | Pair 3 | Together |
|---|---|---|---|---|
| Source lines added / removed | 3 / 5 | 11 / 12 | 8 / 8 | 22 / 25 |
| Test setup lines added / removed | 1 / 1 | 5 / 3 | 0 / 0 | 6 / 4 |
| Facts a caller no longer has to know | 1 | 1 | 1 | 3 |
| New callbacks | 0 | 0 (2 closures fewer) | 0 | 0 |
| New exported functions | 0 | 0 | 1 (`ownAsFound`) | 1 |
| New imports between modules | 0 | `Oversight` to `Resolver` | 0 | 1 |

No existing assertion and no public type changed. `madge` finds no cycle.

**Judged, not measured:** `ownAsFound` is not the "wrapper" that the kill rule forbids. It replaces two object literals that said the same thing. A stricter reader could drop pair 3 for it.

### Mutations of the patch

All 1,509 core tests ran for each. No test was added and only setups changed, so the old suite has the same assertions.

| Broken rule | Failing tests | Caught by, for example |
|---|---|---|
| 1: "degraded" is not recorded | 1 | `audit`: BEH-BR-190, 199 |
| 1: a record id is used up without a sink | 1 | `attribution`: BEH-BR-187 |
| 1: a runtime failure has no record id | 3 | `audit`, `builds`, `removal` |
| 2: the gate does not hear of the close | 2 | `gate`: BEH-BR-108 |
| 2: a call is let in while the host closes | 2 | `attribution`, `gate`: BEH-BR-188 |
| 2: no second look after the check | 2 | `audit`, `reconcile`: BEH-BR-108 |
| 2: a `reconcile` goes on while the host closes | 1 | `oversight`: BEH-BR-108 |
| 3: nothing of the change is kept | 10 | `config-change`, `fingerprint`, `audit` |
| 3: the override does not keep it | 7 | `fingerprint`: BEH-BR-197 |
| 3: the request does not carry it | 7 (1 not real, see below) | `config-change`: BEH-BR-188 |
| 3: `install` does not keep it | 1 | `fingerprint`: a clear after an install |
| 3: records and gate are told nothing | 20 | `gate`, `audit`, `fingerprint` |

"Not real": a lease test in `removal.test.ts` failed once in that run and passed when that file ran again with the same mutation. The machine was busy with the other spikes.

### Making the old pairs disagree, at dba884c

| Disagreement | Old suite |
|---|---|
| 1: `isRecorded` false with a sink | 1 fails |
| 1: `isRecorded` true without a sink | **all pass** |
| 2: `closeBegun` never comes | 2 fail |
| 2: `isClosing` stays false | 5 fail |
| 3: `prepare` leaves out `config.change` | 6 fail |
| 3: `prepare` leaves out `configChange` | 15 fail |
| 3: `install` leaves out `config.change` | **all pass** |

So the old suite already guarded the pairs where it mattered. The two that pass are no gaps in behaviour: the first only uses up an identifier, and nobody reads `config.change` of an `install`. The patch makes the code simpler; it does not close a hole.

## What the card got wrong

- **Pair 3, "the one in config":** that direction fails the kill rule. `config-change.test.ts:44` asserts `found.configChange`. The other direction also removes more, since the whole `config` field goes.
- **Pair 1, "recording, or not":** no such state is needed. One of the two inputs was unnecessary.
- **"Impossible states cannot be written":** true for pairs 2 and 3, not for `Builds`. `builds.test.ts` still passes a record id beside a `Revisions` without a sink.

## Further pairs, not built

| Where | Pair | Remark |
|---|---|---|
| `makeBuilds`, `makeChildren` | `nextId` and `nextRecordId` | The second is the first, or nothing without a sink |
| `makeBuilds`, `makeStops`, `makeChildren` | `nextRecordId` and `revisions` | Both depend on whether there is a sink. If `Revisions` gave the record id, three parameters would go |
| `makeTransitions` | `plugins` and `registry.plugins` | One map, given twice because only this module may take a plugin out |
| `HostConfig` | `audit`, `gate`, `fingerprinter` and `controls.wired` | Can disagree |
| `HostConfig` | `hostId`, `buildTimeout`, `staleFailureLimit`, `attribution` and the same in `controls` | `controls` is what the host reports, so a difference would be a false report |
| `Own` (no parameter) | `change` and `override.change` | Equal when a value is told, but a clear has only the first, and an override brought back by a rollback only the second. Probably two facts |

`Bridger.ts` builds both sides of the `HostConfig` pairs from the same variables, so they agree today.

## Bugs found

None.

## Risks

- **Pair 1, one more identifier.** Without a sink, each change to "degraded" now draws one id from `IdGenerator`: 0 before, 1 after. With a sink it is 2 both before and after. The id goes nowhere. BEH-BR-210 does not forbid it, and no test pins it. An application that counts ids sees a shift.
- **Pair 1, a generator that never answers** (from reading): without a sink, "degraded" would now wait for it. Builds and runtime failures already do.
- **Pair 2:** `oversight` is now declared below the functions that use it. They run only once the host does, as with `revisions` and `operations`.

## Spec files to touch

A change record (`README.md`, `CHANGES.md`). No spec file names the removed inputs. The files that name `Builds.ts`, `Oversight.ts` or `Configuration.ts` as a source still hold: behaviours 05, 07, 10, 11, 12, 22, 23 and 25, `traceability.md`, `invariants.md`.

## Conflicts with the other spikes

- **3 (installation):** real. Neither `3-install-full.patch` nor `3-install-register.patch` applies on top of this one. They share the import lines of `Host.ts`, and both keep `call.config ?? given`, which has to become `ownAsFound(given, call)`. Small to fix by hand.
- **5 (at rest):** none. `5-rest.patch` and `5-rest-bugfix.patch` apply on top.
- **1 (scheduler) and 4 (waits):** no patch was there to try. Both are likely to touch `Host.ts`, and 1 also the parameters of `makeBuilds`.

## Checks

Full `pnpm check` green on the three pairs together: 6 of 6 tasks, 1,510 tests (1,509 of them in core), 37 type tests, no cycle. Each pair alone also passed the 1,509 core tests.

**Not checked:** `pnpm check` for each pair alone, timing, `prototypes/host-core`, and the two patches of spike 5 beyond whether they apply.
