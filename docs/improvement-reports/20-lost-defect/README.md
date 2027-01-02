# Round 20: the defect that nobody hears of

On `bd54264d`, 2027-01-02. The rules were fixed first: [rules.md](./rules.md). Built with CCR-BR-227.

**Verdict: KEEP.** When a call is interrupted and breaks as it cleans up, main loses the defect in 32 of 34 cases, and no case is left with the fix. Report 16 had found two of them.

## What was lost

Measured on a host, each at once and after the second that a caller waits at most:

| The call | its time is up | its caller leaves |
| --- | --- | --- |
| listener of `parallel`, `check`, `waterfall` | lost | lost, also without a limit |
| extension, and an implementation behind a `Broker` | lost | lost, also without a limit |
| participant of `collect` and `decide` | lost | lost |
| `use` of a service | the caller gets it | lost, against BEH-BR-084 |

So a plugin could fail to give back a connection, and neither the log nor an event said so.

## Why

1. `blame.ts` tells by `tapCause`. Effect does not run that in a fiber that is interrupted, and runs `onError`.
2. `Lease.ts` and `ownTime.ts` interrupt the fiber that does the work when whoever waits for it is interrupted, and looked no more at how it ended.

## The fix

- Whose work it is tells of it, in the fiber of the work and with `onError`. So it does not matter whether anybody still waits.
- Who leaves gets the defects that the work has ended with by then, as if it had run in their own fiber.
- `Proposals` uses `ownTime` as the others do. That is spike 1 of report 16. A participant that breaks after the deadline is now "timeout", as BEH-BR-236 says, and no longer "defect".

There is no new option, and no call waits longer.

## Checked

[LostDefect.tla](./LostDefect.tla) has a call in a call, each with or without a limit, interrupted at any moment, with a cleanup that breaks or never ends. `bash check.sh <tla2tools.jar>`:

| Variant | Result |
| --- | --- |
| as built | no error, 611 states |
| main | `Heard` is violated |
| only the telling is changed | `Heard` is violated: the defect of a `use` inside a listener is lost |
| whoever gives a call up tells of how it ends | `Once` is violated: what an extension in it was told of comes twice |

`packages/core/test/lost-defect.test.ts` has 34 cases, a stream among them, calls in calls, and what is behind `next`. Eleven parts of the fix were taken away one at a time, and each fails a test. The first form of the tests missed five of them. Every test of before passes unedited.

The model leaves out code behind `next`. A test found a loss there that the model could not show: the third place, `ownTime.ts`, comes from that.

## What changes for users

- New warnings in the log, and `listener-failed` events, for plugins whose cleanup breaks. It did before, silently.
- An interrupted `use` can end with a defect beside the interruption, as an Effect that runs in the same fiber does.
- `parallel` tells of a defect as it happens, and no longer when all listeners have ended.

## Left open

- Code of the caller that runs behind `next`, and breaks more than a second after the caller has left: nobody is there to get it. It is the caller's own code, and no plugin is to blame.

## Built

With CCR-BR-227: BEH-BR-084, 142, 168 and 236 say who hears of a defect of a call that was interrupted. `formal/LostDefect.tla` is the model here with what is behind `next`, which this one leaves out, and with a mutant for each place that lost a defect or told of it twice.
