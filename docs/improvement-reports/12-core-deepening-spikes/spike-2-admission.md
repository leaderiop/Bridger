# Spike 2: one way in for a plugin

**Verdict: KEEP for `install` and `mount`. `Reconcile.ts` stays as it is.**

Against the rule: both ways share one ordered admission (`enter`), their differences are two named entrances with no flag, and it is tested without a host. The interface does not have one option per difference. It is wider than one would like: `Mount` has 11 fields. The module does not save lines; it adds them. What it buys is one order of reasons, one registration literal for what really comes in, and the end of a bug that both copies had, each in its own form.

## Interface (`packages/core/src/Installing.ts`)

```ts
interface Installation<E> { def; config: Own; disabled; realm: Effect<Realm, E>; interceptions; policy: Policy; scope: string | undefined }
interface Mount { def; config: Own; disabled; owner: Owner; realm: string; interceptions: Interceptions | undefined; policy: InstallPolicy; cause: Origin; mounted: Origin; comes: (w, r) => void }
interface Installing {
  check:   <E>(coming: Installation<E>) => Effect<Found, HostClosed | E | RealmRetiring | DefinitionError | ConfigInvalid | ConfigFingerprintUnavailable>
  install: <E>(coming: Installation<E>) => Effect<Registration, HostClosed | E | RealmRetiring | DefinitionError | ConfigInvalid>
  mount:   (coming: Mount) => Effect<Registration, ChildInstallError>
}
```

Order inside: look (closing, place, `checkInstall`), read the configuration without the lock; then with the lock: look again, `allowed`, misfit, commit.
The name is not "admission": the code uses that word for leases and generations (`AdmissionClosed`).

## What the differences became

| Difference | Where it is now |
| --- | --- |
| Id prefix, parent over, own realm while it retires | `place` of a mount. It also yields the prefixed definition, so nobody can copy one before `checkDefinition` has passed it |
| `forbids`, refusal list -> `ChildNotAllowed`, record, event | `allowed` of a mount; nothing for an install, where `firstStatus` gives `disabled` |
| Inherited policy and interceptions, parent record | set by `mount` |
| `system-start` note, `child = r` for the finalizer | `comes`, a callback of `Children.ts` in the same change |
| `finds` / aftermath | still in `Host.ts`, right after the install |

## Left out of it: `Reconcile.ts`

- The rehearsal puts stand-ins into an imagined registry, also for `replace` and `enable` (`checkAgain`). They have no link, no interceptions and a made-up status. Sharing the literal would share `discardedFailures: 0`.
- `refusedStarts` and `refusedSuccessors` ask about `replace`, `enable`, `retry` and `reconfigure` too, and before other steps are done. `configurations.fits` and `refusalOf` already are the shared helpers. This was judged by reading, not built.

## Numbers

| | before | after |
| --- | --- | --- |
| Host.ts | 668 lines, 57 040 bytes | 654, 55 818 |
| Children.ts | 166, 12 134 | 111, 7 126 |
| Installing.ts | - | 170, 11 014 |
| these three | 834 lines, 69 174 bytes | 935, 73 958 (+101 lines, +4 784 bytes) |

`git diff --stat` (new files not counted): 8 files, 57 insertions, 111 deletions. New: `Installing.ts`, `installing.test.ts` (187), `WayIn.tla` (92), `way-in.cfg`.

## Bug in main: a configuration that nobody checked gets in

- `installs` skips `fits` when `checkInstall` refuses at that moment, then waits for the lock. If the plugin in the way has gone by then, the new one is registered unread.
- `mount` skips it when the realm is not there yet, with the same result while the realm is being opened.
- BEH-BR-099 wants `ConfigInvalid`; the caller got an installed plugin, whose build then has to find the misfit.

Reproduced on unmodified main, both ways, with a real host and fibers that give way after each step (`MaxOpsBeforeYield` 1). With the usual setting the window is only the wait for the lock, so it is rare. Fix: what is refused at the first look is refused for good. The two tests at the end of `installing.test.ts` fail when main's rule is put back.

## Behaviour changes

1. The bug above.
2. When something changes while the configuration is read, an `install` with a misfit now tells the first reason in the order of BEH-BR-018 (such as `DuplicatePlugin`), where it told `ConfigInvalid`. A mount did that already.
3. The configuration of a child that is refused anyway is no longer decoded.
4. A call that brings a configuration takes the lock once more for its first look; so does `check` before an approval, which now also tells `HostClosed`.

## Models

- `RealmRetire.tla`: only its header changed. `Look` and `Enter` still say what the code does. `retire` 1 995 432 states generated, 308 555 distinct; `retire-closing` 100 916 / 19 923; its 11 mutants all break as `check.sh` expects.
- `WayIn.tla`, new, as the bug is one of order between steps: 6 454 / 3 328 states, every action taken. Mutants: `goes-on-unread` (main) breaks `OnlyFitting`, `one-look-in` breaks `OnlyWhenOpen`, `config-first` breaks `ToldIsTrue`. Added to `check.sh` and `formal/README.md`.

## Checks

| Check | Result |
| --- | --- |
| `npx vitest run --maxWorkers=3` | 104 files, 2674 tests pass (main: 103, 2662) |
| `tsc -b` and `tsc -p tsconfig.test.json` | pass |
| `npx tstyche` | 114 tests, 564 assertions pass |
| `lint` | exit 0; warnings only, none in the changed files |
| `circular` | no circular dependency |
| `spec:verify` | 0 failures |

No assertion of an existing test changed. `child-removal.test.ts` builds `makeInstalling` and hands it to `makeChildren`; `wired.ts` and `world.ts` also return `realms`.
An existing test (`lazy.test.ts`, BEH-BR-244) caught a mistake of the first version, which copied a child before it was checked.

## Not verified

- `formal/check.sh` as a whole: only `bash -n`; its models and mutants for these two were run one by one.
- Coverage thresholds, and the cost of the second look.
- `traceability.md` and the "Source" lines of `invariants.md` do not name `Installing.ts` yet; that needs a CCR.
