# Spike 4: the wait for a service has a module of its own

**Verdict: KEEP.** `ServiceWait.ts` (71 lines) owns when a call asks again and when it gives up. `Host.ts` loses the whole policy (668 -> 642 lines). It needs three things handed in: the registry, `changes`, and the lending of a build's place.

## Bug found in main, and fixed
`useAll` and `lease` with `waitFor` judged only the first missing service. With one on its way and another that nobody brings, the call sat out the wait, though it could never succeed. BEH-BR-081: "MUST fail at once when the plugin that provides it has failed". `wait-for.test.ts` has the case; it fails on main.
The error still names the first missing service by id, which may be the one on its way. That is unchanged, and worth a decision.

## Interface
    waitingFor({ realm, keys, waitFor }, (granted) => call)

It now takes `keys`, which is what lets it judge all of them. `granted` stays: the work's own `ServiceUnavailable` looks the same as that of the call.

## TLA+: `formal/WaitFor.tla` (new)
1,404 distinct states, two services. BeginsOnce, NoIdleAsk (no busy loop), NotTooSoon, SaysWhatIsSo, HopelessEnds, TakesWhatIsThere, EndsInTime: no error.
Seven mutants, each found by TLC: first-missed (what main does), only-news, begins-again, blind-to-holds, old-answer, asks-anyhow, new-time.
EndsInTime needs strong fairness of time: with weak fairness TLC lets services come and go for ever while the clock stands still, which no real timer does.

## Checks
2,669 tests (main 2,662), of which 6 direct ones without a host; tsc, tstyche 114, oxlint, house style, madge, Effect diagnostics: clean.
Not done: `formal/README.md`, `references/core` (source lists of BEH-BR-081).
