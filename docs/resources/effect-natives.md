# Which parts of Effect the core uses, and which it does not

Decided on 2026-12-28 for Effect 4.2.1 (CCR-BR-065). Each candidate was built into a copy of `packages/core` at `0d54dda`, type-checked, and run
against its 604 tests, unless it says otherwise. Sizes are minified and gzipped, for a bundle of the whole core (76.6 KB). Times are from one laptop.
Look at this page again with a new minor version of Effect.

## Adopted

| Feature | For | Evidence |
| --- | --- | --- |
| `Clock.monotonicTimeNanos`, `Effect.timed` | Durations and limits | With the wall clock set back an hour, a shutdown limited to 1 s was still open after 4 s, and a build took -3 599 977 ms |
| `Effect.tapCauseIf` on steps that nobody joins | A defect there is logged; a step that others wait for is also rescued (BEH-BR-107) | An `IdGenerator` that died left a plugin stopping for ever, with an empty log |
| `Supervisor`, `Scheduler/*` in `closedContext` | Settings of the runtime reach a plugin's code (BEH-BR-036) | `references.test.ts` fails when Effect exports a Reference that is not decided on |
| `FiberDiagnostics`, in tests only | `test/watched.ts`: a host that closes leaves no fiber and no unseen defect | Found none in the core. Tests that plant one say so with `plants` |
| `it.effect.prop`, `Arbitrary` | Random histories against `formal/model.ts` | Finds a planted fault in `missing` after 31 runs, shrunk. Give a history a least length: 64 % of what `Schema.Array` made installed nothing |
| `Schema.Natural`, `Schema.Finite` | Counts and milliseconds | `Schema.Number` takes `NaN`, -1 and 1.5. `timeout` is `Finite`: a limit of 1.5 ms is allowed |
| `Duration.infinity` | "forever" inside the core; the option keeps the word | Removes the branches, not lines |
| `@effect/language-service` | `pnpm lint` | 2 s. Without `--lspconfig '{}'` it checks no file and passes |
| `Effect.fnUntraced` | New functions around `Effect.gen` | 129 ns a call against 601 ns. `host.use` takes 20 µs, so existing code is not rewritten for it |

## Not adopted

| Feature | Why |
| --- | --- |
| `Latch` for `Deferred<void>` | It wakes its waiters a turn of the scheduler later, which changed `auditLastSeq` of a `CloseReport`; and it can be closed again, where a signal of the host is given once |
| `ErrorReporter` | A `Logger` of the application already gets the whole cause. A cause can hold what a plugin put there, so where it goes is the application's to decide |
| `Schema.toTaggedUnion`, `Match` | The house rule is a `switch` over every state. `Match` takes 9.9 ns against 1.0 ns |
| `DateTime`, `String.toWellFormed` | Same results. `DateTime` adds 4.7 KB for one timestamp |
| `Graph` | Adds 14.4 KB for one search of 15 lines |
| `TxRef` | 1280 ns against 78 ns, and a transaction that is tried again repeats its side effects |
| `SecureRandom.uuidV7` for identifiers | At most 74 random bits; BEH-BR-210 asks for 122 |
| `ScopedRef`, `RcRef`, `RcMap`, `LayerMap`, `Semaphore` for leases | They release under a user, or wait without a limit (`readiness-spikes/07-core-primitives.md`) |
| `FiberSet`, `FiberMap` for steps of the host | They interrupt their fibers when they close; a step has to finish |
| A sliding buffer on `Host.changes` | BEH-BR-030 asks for `SubscriptionRef.changes`. An adapter that draws can add `Stream.buffer({ capacity: 1, strategy: "sliding" })`: 2 snapshots where a slow reader got 201 |
| `Schedule` for the retries of the audit writer | Not tried. The loop also changes the record on the way, so a schedule would replace only the delay |
| `@effect/tsgo` | Needs TypeScript 7 |

## Companions

What each companion can take from Effect is in [readiness-spikes](./readiness-spikes/README.md), re-run on 4.2.1
(`spikes/FINDINGS.md`). In short: no `EventLog` as the durable bus, no `PersistedCache` for receipts, no `RateLimiter` for budgets, and Cluster only
after its failure model.
