# 10 — Updates at the Next Start

> **Document Control**
>
> | Property       | Value                                                        |
> | -------------- | ------------------------------------------------------------ |
> | Document ID    | BRIDGER-LD-BEH-10 |
> | Revision       | 0.1                                                          |
> | Effective Date | — (pending approval)                                         |
> | Status         | Draft |
> | Author         | Bridger Engineering                                          |
> | Reviewed by    | — (no independent reviewer yet; see PROC-03 §5)              |
> | Approved by    | — (pending; single maintainer, see PROC-03 §5)               |
> | Classification | Functional Specification |
> | Change History | 0.1 (2026-12-27): Initial draft (CCR-LD-013) |

---

Files 01 to 09 bring plugins into a host that runs. This file changes a whole
application between two runs, on a computer where nobody operates it. It works
before the host exists, so it is a small library for the application's
**launcher**, not a plugin. This file owns BEH-LD-073–080 and uses
BEH-LD-073–078; 079 and 080 are reserved.

Planned source: `packages/loader/src/Updates.ts` *(Planned)*, entry point
`@bridger/loader/updates`.

## BEH-LD-073: A release is one signed package that starts the whole application

> **See:** [ADR-LD-009](../decisions/009-a-release-changes-between-two-starts.md), [ADR-LD-006](../decisions/006-one-verification-step-for-every-signed-statement.md)

```ts
// illustrative — not type-checked
interface ReleaseManifest { readonly id: string; readonly version: string; readonly entry: string }   // id: the application
declare const Updates: {
  readonly open: (options: {
    readonly root: string; readonly data: string        // the updater's folder; the application's data, neither inside the other
    readonly application: string
    readonly policy: SignaturePolicy                    // for the statement type "release"; no default
    readonly trial: (release: { dir: string; entry: string }, dataCopy: string) => Effect<void, unknown>
    readonly maxStarts?: number                         // default 2
  }) => Effect<UpdatesShape, StartRefused, Scope>
  readonly startApart: (options: { timeout: Duration.Input; command?: string }) => UpdatesOptions["trial"]
}
interface UpdatesShape {
  readonly start: Effect<Running, StartRefused>                             // BEH-LD-075
  readonly confirm: Effect<void>                                            // BEH-LD-076
  readonly fail: (problem: string) => Effect<void>                          // BEH-LD-076
  readonly prepare: (request: Prepare) => Effect<Release, UpdateRefused>    // BEH-LD-074
  readonly approve: (digest: string) => Effect<boolean>
  readonly withdraw: (digest: string) => Effect<boolean>
}
```

```
REQUIREMENT: A release MUST be a package (01, BEH-LD-001) whose digest is the
             subject of a statement of type "release", with the
             application's id and the release's version. It MUST be judged by
             `SignaturePolicy.verify` (07, BEH-LD-050) under a rule of its
             own; a signature made for another type MUST NOT count.
```

The host and every plugin inside a release are started by the launcher, as an
operating system starts a program. They do not pass through `Loader`, and
INV-LD-009 is not concerned. The "release" rule therefore decides what runs
with the application's full rights, and belongs to its publisher alone.

## BEH-LD-074: A release is prepared beside the running one, and tried on a copy

> **Invariant:** [INV-LD-010](../invariants.md#inv-ld-010-an-update-never-costs-a-person-their-work)
> **See:** [ADR-LD-009](../decisions/009-a-release-changes-between-two-starts.md)
> **Risk:** [RSK-BR-017](../../core/gxp/03-risk-assessment.md#rsk-br-017)

```
REQUIREMENT: `prepare` MUST refuse, with `UpdateRefused` and before writing a
             file: a malformed release or one of another application;
             signatures that do not satisfy the rule; a revoked release; a
             version not above the running one, except the running release
             itself, which repairs its files; and a release that failed on
             this computer before.
```

```
REQUIREMENT: The files MUST be written apart, flushed to the disk, read back
             and compared with the digest before the release takes its place.
             A disk that cannot hold the names as signed MUST cause a
             refusal. A link in the place of a file is damage, also of an
             empty one.
```

```
REQUIREMENT: The release MUST then be started by `trial` on a copy of the
             data that the running application supplies. A trial that fails
             or does not end in time MUST condemn the release here and
             record the problem, and so MUST one that changes its own signed
             files. Trouble in making the copy, or in starting the trial at
             all, MUST NOT. `startApart` runs the entry in a process of its
             own, in the copy's folder, with BRIDGER_TRIAL set; it ends the
             process, and those it started, at the time limit and when the
             trial is over.
```

```
REQUIREMENT: A prepared release MUST wait until `approve` names its digest.
             `withdraw` MUST remove it without condemning it; an application
             that receives a revocation of a prepared release MUST call it.
             The first release of an installation needs no approval.
```

```
REQUIREMENT: Documentation MUST state that the copy must be consistent (for
             SQLite, `vacuum into`, not the files of an open database), and
             that a release on trial must send nothing outside: no order, no
             message, no synchronisation.
```

## BEH-LD-075: The switch happens at a start, before anything opens the data

> **Invariant:** [INV-LD-010](../invariants.md#inv-ld-010-an-update-never-costs-a-person-their-work)
> **See:** [ADR-LD-009](../decisions/009-a-release-changes-between-two-starts.md)

```
REQUIREMENT: `open` MUST take a lock that the operating system frees when the
             process ends, however it ends, and fail with `StartRefused`
             "already-running" while another process holds it.
```

```
REQUIREMENT: `start` MUST run once per process, before the data is opened. With
             an approved release whose files are intact, it MUST copy the
             data, flush the copy, and only then record the switch, in one
             durable write. A release found damaged MUST be dropped, not
             condemned. Links are kept as links; sockets and pipes are not
             data. When the data cannot be copied, for lack of room or
             because a file cannot be read, the start MUST answer the
             current release, keep the approved one for the next start and
             give the cause in `postponed`.
```

```
REQUIREMENT: `start` MUST compare the files of the release it answers with
             their digest. When they differ and the release is confirmed, it
             MUST fail with `StartRefused` "damaged" and leave the data as it
             is: it MUST NOT answer an earlier release. Removing old releases
             or old copies MUST NOT prevent a start. When the data folder of
             a confirmed release is not there, the start MUST fail with
             "data-missing" and create nothing. A damaged record of the
             updater's own MUST be "damaged".
```

## BEH-LD-076: Until it confirms, a release can be undone, data included

> **Invariant:** [INV-LD-010](../invariants.md#inv-ld-010-an-update-never-costs-a-person-their-work)
> **See:** [ADR-LD-009](../decisions/009-a-release-changes-between-two-starts.md)

```
REQUIREMENT: While a release is unconfirmed, each start MUST first restore the
             data copied at the switch. After `maxStarts` starts without a
             confirmation, after `fail`, or when its files are damaged, the
             start MUST answer the previous release, name the one undone and
             its problem in `undone`, and condemn it here. `undone` MUST be
             given at every start until the release confirms. With no
             previous release it MUST start the same one again, or an
             approved newer one in its place.
```

```
REQUIREMENT: Before going back, the previous release MUST be compared with its
             digest. When it is damaged, the unconfirmed one MUST be started
             again if it can be, and the start MUST fail with "damaged"
             otherwise, changing nothing; `prepare` MUST accept the previous
             release, to repair it.
```

```
REQUIREMENT: A restore MUST complete its new copy before it moves the data;
             without room for it the start MUST fail with "disk" and leave
             everything as it was. Data replaced by a restore MUST be set
             aside, not erased, until the next switch, the last four copies
             at least. When the saved copy is missing, the start MUST fail
             with "damaged" rather than continue.
```

```
REQUIREMENT: `confirm` MUST end this for good: no later failure, and no later
             `fail`, may bring back an earlier release or earlier data. It
             MUST have no effect after `fail`.
```

```
REQUIREMENT: Documentation MUST state that the application calls `confirm` once
             in each run, when it has opened its data and can work, and before it accepts the
             first work of a person or sends anything, since what is done
             before a confirmation may be undone.
```

## BEH-LD-077: What this does not do

> **See:** [ADR-LD-009](../decisions/009-a-release-changes-between-two-starts.md)

```
REQUIREMENT: Documentation MUST state that the runtime (Node or a native
             shell) and the launcher are replaced by the system's installer;
             that comparing files at a start finds damage, not an attacker
             who can already write to this person's folders; that data kept
             outside `data` is neither copied nor restored, the target of a
             link included; that a switch takes longer with many files, each
             being flushed; and that a trial left in an endless loop outlives
             an application that is killed meanwhile, as does a process that
             left the trial's group on purpose.
```

## BEH-LD-078: Required acceptance check for updates

> **See:** [ADR-BR-035](../../core/decisions/035-evidence-from-executed-tests.md)

```
REQUIREMENT: The loader test suite MUST contain at least one test for the
             following:
             31. Updates, over real files, a real database and releases
                 started in real processes: each refusal of `prepare`; a
                 trial that crashes and one that never ends; approval by
                 digest; two unconfirmed starts then the previous release
                 with its data; `fail`; no return after a confirmation; damage
                 before, during and after confirmation; a second copy of
                 the application; and, for preparing, switching and going
                 back, an interruption at every operation that changes the
                 disk, after which the next start has one whole release and
                 all the work.
```

The check corresponds to REQ-LD-031 in [traceability](../traceability.md) §2.

**Settled here.** (1) One release is one switch: a plugin alone is updated by a
release that differs in that plugin. A connection that runs as a guest (09) may
still be changed without one. (2) Data such as prices needs no release; it is a
data pack (08).

---

_Previous: [09 — Trust Class and Guest Links](./09-trust-class-and-guest-links.md)_ · _Next: [Invariants](../invariants.md)_
