# 07-core-primitives: RESULT

Run: `npx vitest run 07-core-primitives` from `spikes/` (24 tests, 7 files, all passing; `tsc` clean for this area).
Effect 4.1.4 for the spikes; the host-core copy has its own `node_modules`.

## Version gap: host-core 4.0.0 to 4.1.4 (SPK-07-00)

`host-core-4.1/` is a copy of `../prototypes/host-core` with `effect` set to `4.1.4` (installed version verified 4.1.4).
Result: **zero breaks.** `npm run check` (tsc) is clean with no source change. `npm test`: 32 files, 340 tests, all pass (same as the 4.0.0 baseline in RESULTS.md). No type or runtime change was needed in `src/` or `test/`.
Only addition: `host-core-4.1/vitest.config.ts` (`include: test/**/*.test.ts`), because vitest otherwise walks up to the spikes root config (`*.spike.test.ts`) and finds no tests. That is a workspace artefact, not an Effect break.
Answer: the prototype can be upgraded to 4.1.4 as is. (The 340 tests cover leases, drain, `LeaseRevoked`, fresh memo map per activation, caller interruption order.)

## Verdicts

| ID | Question (Bridger need, spec ref) | Verdict | Evidence | Missing piece | Fix or improve (owner) |
|---|---|---|---|---|---|
| SPK-07-00 | Can host-core move from effect 4.0.0 to 4.1.4? | READY | host-core-4.1: tsc clean, 340/340 tests | none | Bump the pin in the real package (bridger-code) |
| SPK-07-01 | `ScopedRef.set` vs a reader on the old value (lease drain) | GAP | refs.spike: order is acquire A, acquire B, release A, then reader still "using" A: make-before-break, but the old scope is released without waiting for readers | A reader-count gate before releasing the old generation (this is the lease) | Do not use ScopedRef as a lease; wrap the value in the lease primitive (bridger-code) |
| SPK-07-02 | `RcRef` borrowers never revoked (BEH-BR-12 style) | PARTIAL | `invalidate` waits for borrower scopes (refcount drain, no timeout); closing the owner scope releases the resource under live borrowers | Bounded drain, revoke signal | Refcount = drain without budget; add timeout and force via lease (bridger-code) |
| SPK-07-03 | `RcMap` / `LayerMap` borrowers | PARTIAL | same as RcRef; `LayerMap` owner close releases layers under a borrower holding the context; no interruption of borrowers anywhere | same | Per-plugin lease around any borrowed service (bridger-code) |
| SPK-07-04 | Drain: close admission, wait for holders | READY (custom) | lease.spike: late `use` fails `LeaseClosed`; drain completes after holder | ~35 lines custom (`lease.ts`): gate flag, holder counter, idle Deferred | Product `Lease` module (bridger-code) |
| SPK-07-05 | `DrainTimeout`, then `force` fails holders with `LeaseRevoked`, finalizers first | READY (custom) | TestClock: timeout at exactly 10s, holders untouched, force makes the holder fail `LeaseRevoked`, child finalizer runs before force returns | revoke broadcast (Deferred + `raceFirst`) is custom | same |
| SPK-07-06 | `LeaseTimeout` per call; interrupted holder: child finalizers before lease release | READY | TestClock; log order `child-finalizer` then `lease-released` | none beyond lease.ts | none |
| SPK-07-07 | Semaphore/Latch alone suffice? | GAP | No: they give neither budgeted drain nor typed revoke | all of lease.ts; also `WouldDeadlock`/`HeldPlugins`/inherited scoped leases (INV-BR-016) not built here | Spec those on a FiberRef/Context key (bridger-spec, bridger-code) |
| SPK-07-08 | Scope finalizer order | READY | sequential LIFO; parallel concurrent | none | none |
| SPK-07-09 | `Scope.fork` ordering, independent close | READY | child closes at its LIFO position in the parent; closing a child alone leaves the parent | none | none |
| SPK-07-10 | PubSub bounded/dropping/sliding | PARTIAL | bounded suspends publisher; dropping drops newest (`publish` false); sliding drops oldest | choice per stream | Host bus: sliding or dropping, never bounded (bridger-spec) |
| SPK-07-11 | Slow subscriber isolation | PARTIAL | bounded: one slow subscriber stalls the publisher and the fast one; sliding isolates | none | same |
| SPK-07-12 | `SubscriptionRef.changes`: initial value, every update? | READY | replay 1: current value first, then every update to a slow consumer (unbounded, not latest-wins); late subscriber sees latest only | latest-wins coalescing for snapshots is not built in | Add `Stream.buffer({capacity:1,strategy:"sliding"})` where coalescing is wanted (bridger-code) |
| SPK-07-13 | Queue strategies, `Stream.fromQueue` | READY | bounded suspends, dropping false, sliding evicts oldest, end closes stream | none | none |
| SPK-07-14 | Layer memoization, `Layer.fresh`, `provideMerge` | READY | shared layer built once; fresh builds twice; `provideMerge` keeps provider | none | none |
| SPK-07-15 | Fresh memo map per activation | READY | each `buildWithScope` gets its own memo map; a shared `makeMemoMap` shares and releases on last scope | none | Never share a MemoMap across activations (bridger-code) |
| SPK-07-16 | ManagedRuntime failure caching, disposal | PARTIAL | failed build cached: acquire runs once, all runs fail; `dispose` releases; runs after dispose die with defect "ManagedRuntime disposed" (not typed) | retry needs a new runtime | Plugin retry = new runtime or scope; map the defect (bridger-code) |
| SPK-07-17 | Layer in an independently closable Scope (activation/deactivation) | READY | closing A leaves B up | none | none |
| SPK-07-18 | FiberSet ownership on plugin removal | READY | scope close interrupts all fibers and awaits their finalizers; a fiber failure surfaces on `join` | none | none |
| SPK-07-19 | FiberHandle replace | READY | old fiber interrupted silently, finalizer runs; `onlyIfMissing` keeps old; scope close interrupts current | none | none |
| SPK-07-20 | Stream backpressure, buffer, rechunk | READY | pull-based; `buffer` runs ahead ~capacity; rechunk(3) gives 3,3,1 | none | none |
| SPK-07-21 | RequestResolver batching | READY | concurrent requests become one batch; sequential not cached | no cross-call cache by default | use `asCache` |
| SPK-07-22 | Resolver cache expiry | PARTIAL | `asCache` without `timeToLive` never expires (365 days on TestClock); ttl expires | explicit ttl policy | Always set `timeToLive` (bridger-code) |
| SPK-07-23 | Semaphore fairness | READY | FIFO order, concurrency 1 | none | none |
| SPK-07-24 | Per-tenant concurrency | PARTIAL | `PartitionedSemaphore` serves quiet tenant before a noisy queue drains, but permits are shared: no per-tenant cap or quota | per-tenant cap | Combine with a per-tenant Semaphore (bridger-code) |
| SPK-07-25 | TestClock-driven timeouts | READY | DrainTimeout and LeaseTimeout deterministic via `TestClock.layer()` + `adjust` (SPK-07-05/06) | none | none |

## Findings worth keeping

- `lease.ts` first failed ordering by a bug of mine (one-shot idle Deferred never re-armed), not an Effect issue; `Effect.raceFirst` does await the interrupted loser's finalizers (verified).
- Not covered: reentrancy deadlock detection (`WouldDeadlock`, `HeldPlugins`), scoped leases inherited by forked fibers, per-key multi-lease `useAll`; the host-core prototype already implements these and passes on 4.1.4.
