# Readiness findings

Merged from the nine area `RESULT.md` files. Effect **4.1.4** (npm), qadi 0.12.0, awthaq (unpublished, installed on effect 4.1.2). Run on 2026-11-14.

**Suite:** 70 files, 394 tests, all passing (`npm test`). `tsc --noEmit` reports 19 errors, all in `../../qadi` sources pulled in by the type-check (`toSorted` needs a newer `lib`); none are in the spikes. Several spike files carry `@ts-nocheck` where sibling-repo types bind a second effect copy.

Detailed per-area write-ups, the backlog by owner, risks and decisions are in [`docs/resources/readiness-spikes/`](../docs/resources/readiness-spikes/README.md).

## Re-run on Effect 4.2.1 (2026-12-27)

The workspace is now on **4.2.1**. 4.2.2 was four days old and waits for the two-week rule. The rest of this file is the 2026-11-14 record on 4.1.4; only what follows changed. 394 tests pass. `tsc` reports 25 errors, all in `../../qadi` sources. The host-core copy passes its 340 tests on 4.2.1 with no source change.

| Changed | Now | Spike |
|---|---|---|
| Effect: `Yaml.parse` | Returns a `Result`; 5000-deep nesting is a typed `EncodingError`, no longer a thrown `RangeError`. Merge keys stay on and there are still no limit options | 05-07d |
| Effect: `ClusterCron` | Also exports `CronSchedule` (a job's effective schedule). Still no entity export and no pause or status API | 01-08b |
| qadi: `:` in a permission segment | Refused at runtime with `InvalidPermissionSegment`; the qadi item below is done | 08-02 |
| qadi: `decisionCacheLayer` | `maxStaleness` is required | 08-02, 08-07 |
| qadi: Effect range | Peer is `^4.2.0`, so 4.1.x no longer satisfies it. Its core suite (5688 tests) passes on 4.2.1 | 08-01, 08-08 |

## Recommendation

**Start, in stages.** Nothing found blocks the Bridger core or the ERP layer. Several things must be built before the layers that depend on them, and Cluster should wait for its failure model.

| Stage | Start now | Gate before moving on |
|---|---|---|
| 1. Core | Upgrade the prototype pin to 4.1.4 (340/340 tests pass unchanged). Build the lease module. | Lease module with `WouldDeadlock` and `HeldPlugins` |
| 2. Foundations | Canonical JSON, `Secret`, `Money`, schema version registry, SQL stores, receipt fencing, tenant-aware repository | Conformance vectors; fencing test |
| 3. HTTP and trust | `@bridger/http` registry, audit sink, role and company tables, N-of-M signing | Drain timeout; chain with gapless sequence and anchor |
| 4. Cluster | Scheduler first | Failure model ADR (E37) and a real Postgres run |

The test that most mattered passed: **Cluster's message transaction joins a caller's outer `SqlClient.withTransaction`** (SQLite and PGlite), so a business write and a persisted message commit or roll back together.

## Scorecard

| Area | Tests | Ready | Partial | Gap | Blocked |
|---|---|---|---|---|---|
| 01 Cluster | 29 | 2 | 7 | 0 | 0 |
| 02 SQL and persistence | 65 | 2 | 6 | 3 | 3 |
| 03 Schema and config | 106 | 2 | 8 | 1 | 0 |
| 04 HTTP, MCP, CLI, UI | 34 | 21 | 6 | 4 | 0 |
| 05 Platform and packaging | 44 | 9 | 9 | 4 | 1 (OTel SDK) |
| 06 Crypto, RPC, EventLog | 33 | 13 | 8 | 7 | 0 |
| 07 Core primitives | 24 | 17 | 7 | 2 | 0 |
| 08 qadi | 35 | 4 | 3 | 1 | 0 |
| 09 awthaq | 23 | 6 | 11 | 5 | 0 |

Verdict counts are occurrences of each verdict word in the table rows of each `RESULT.md`, so rows with mixed verdicts count in more than one column and areas differ in how finely they split rows. Read them as a rough shape, not a score.

## Must fix before it can ship

1. **Secret leak.** `Schema.toCodecJson` of a `Redacted` field writes plaintext unless `disallowJsonEncode:true`. Wrap secrets in a Bridger `Secret` that always sets it. (03)
2. **Receipt fencing.** A stale owner can still complete a receipt after takeover. Add an owner column and `WHERE owner = me`. (02)
3. **Poison messages.** A defect in a transactional persisted handler rolls back and retries forever with no reply. Set `defectRetryPolicy` and add a dead-letter policy. (01)
4. **No sandbox.** `ChildProcess` and `new Function` give no isolation. Untrusted plugins need an external runtime. (05)
5. **Archive and path safety.** The Tar and Zip decoders accept hostile entries, and `Path.resolveWithin` is bypassed by symlinks. Write an entry validator with caps and re-check with `realPath`. (05)
6. **Single effect copy.** awthaq (and qadi's `audit` package) load their own effect. With two copies, awthaq returns an empty silent 500. (08, 09)
7. **Unbounded defaults.** Ndjson `maxLineBytes`, 429 retries without `times`, `ChildProcess.kill` without `forceKillAfter`, YAML merge key and limits, Json5 `__proto__`. (04, 05)
8. **Revocation latency.** awthaq JWTs of revoked sessions stay valid for the 900 s ttl, and the verifier hard-fails after `cacheTtl`. (09)
9. **Audit is not tamper-evident.** Deleting the newest row verifies clean. awthaq's own audit table is rewritable by design. qadi's audit entries embed the full resource, PII included. (06, 08, 09)

## Missing pieces (Bridger builds)

| Piece | From |
|---|---|
| Lease module: gate, holder count, idle signal, revoke broadcast, `WouldDeadlock`, `HeldPlugins`, inherited scoped leases | 07 |
| Latest-wins coalescing for snapshot streams (Atom and `SubscriptionRef` deliver every revision) | 04, 07 |
| Per-tenant concurrency cap (`PartitionedSemaphore` is fair but uncapped) | 07 |
| Canonical JSON (RFC 8785); a ~20-line version passed the RFC vectors | 03, 06 |
| `Money` with currency, allocation, string-only constructor | 03 |
| Schema version registry with a typed future-version error | 03 |
| `defineCheck` helper (annotation plus reviver) for catalog checks | 03 |
| Plugin field ownership and collision guard | 03 |
| Receipt claim, complete, void with fencing, in Bridger tables | 01, 02 |
| `bridger_jobs` as its own table: tenant, priority, per-key serialization, replay of failed rows, cancel, lease extension | 02 |
| SQL `RateLimiterStore` and `CircuitBreakerStore`; budget reserve, commit, refund ledger | 02 |
| Tenant predicate and transaction-local setting in the repository layer | 02 |
| Cron job ledger, dynamic registry, `catchUp` (all, latest, skip), `onDstOverlap` per job | 01, 06 |
| Durable bus with per-(origin, stream) sequence and a hybrid logical clock (EventLog is not a substitute) | 06 |
| Keyring store, rotation and shredding bookkeeping; authenticated key distribution | 06 |
| N-of-M signature aggregator | 06 |
| RPC deadline wrapper, version negotiation, idempotency key, one "unknown outcome" error | 06 |
| `@bridger/http`: catch-all registry with drain timeout, per-plugin scope and auth, merged OpenAPI | 04 |
| Resilient HTTP client factory; RFC 9457 error mapper; SSE reconnect helper; tracer layer | 04 |
| `@bridger/mcp` auth, visibility policy, tool removal | 04 |
| Archive entry validator, sorted bundler, `atomicWrite` with startup `.tmp` sweep | 05 |
| qadi: role and permission registry tied to plugin generation; `@bridger/entitlement`; audit adapter; query column mapping; policy distribution for offline nodes | 08 |
| awthaq: company, grants, selected-company and key-to-tenant tables; offline terminal login; JWKS push and revocation feed | 09 |
| Shared SQL rate-limit store for awthaq's per-process limiter | 02, 09 |

## What to improve and fix, by owner

**bridger-spec**
- Receipts: claim, complete and void live in Bridger tables with fencing. Cluster is used only for dedupe and delivery. Document the same-`SqlClient` rule for `WithTransaction`.
- `bridger_jobs` is its own table. Note that "no advisory lock" is accurate but Postgres still serializes migrations through the ledger table lock.
- Host bus: sliding or dropping, never bounded. Specify `WouldDeadlock` and `HeldPlugins` on a Context key.
- Config: `withDefault`, not `orElse`; always `constantCase` for env; ban `BigDecimal.fromNumber` and `scale()` for money; `SchemaBinary` default mode with `fieldId` for durable frames; use `StructWithRest` to keep unknown fields.
- HTTP: `/plugins/<id>` prefix rule, OpenAPI 3.1.0 only, what an empty credential means, MCP auth contract.
- Workflows: versioned tags (`Order@1`). Cron: state which catch-up modes are native.
- Refresh stale facts: `ERP-ACCESS` §9 (qadi pin), `ERP-IDENTITY` (says 2FA, magic link and SAML unavailable; cites the old `effect-auth` path), prototype pin (4.0.0 to 4.1.4).
- Identity: awthaq is one plugin per tuple; keys travel in the signed manifest; entitlement depends on qadi one way only.
- Write the Cluster failure model (E37), including lock expiry and health timings (measured takeover 2.9 s with 2 s expiry; the defaults imply roughly 35–95 s).

**effect-upstream**
- Remove API for `HttpRouter` and `McpServer`; duplicate-route detection at `HttpRouter.add`.
- Cap 429 retries by default; `Redacted` JSON encoding deny-by-default.
- Cron `latest` option; poison-message handling in Cluster.
- Typed missing-row error in `SqlModel`; reserve and refund in the rate limiter; HPKE; a stronger `HashRing` hash.
- Misleading "Missing key" error in `SchemaBinary` on a type mismatch.

**qadi**
- Validate `:` in permission segments at runtime (type-only today); redaction option on the audit sink.
- Column-alias map for `compileSql`, and a way to take a row predicate from a policy that also has fields.
- Document `x.*` on arrays; publish a 4.1.4 test matrix; make `vitest` work inside `packages/core`.
- Use a newer `lib` target (the `toSorted` errors).

**awthaq**
- Boot-time check that fails loudly on a second effect copy; export the host ports.
- Route prefix option; a chainable `SubjectResolver` (a Bridger override and the `Roles` plugin cannot be installed together today).
- Stale-if-error in the lite verifier; jti revoke on session end; monotonic sequence on audit events.

## Settled questions

| Question | Answer |
|---|---|
| Can the host-core prototype move from effect 4.0.0 to 4.1.4? | Yes, no source changes (07) |
| Can Cluster's transaction join Bridger's? | Yes, with the same `SqlClient` (01) |
| Does Cluster run on SQLite? | Yes, and on PGlite. Postgres server and SQL Server not run (01) |
| Can plugins add and remove HTTP routes at runtime? | Not with `HttpRouter`; yes with a catch-all registry (04) |
| Is EventLog a durable bus? | No (06) |
| Does `ScopedRef.set` protect old readers? | No (07) |
| Is `HashRing` stable? | With digest-derived ids, about 10–12% of tenants move on a ninth node; with sequential names it is badly skewed (06) |
| Does qadi run on 4.1.4? | Yes; its core suite passes aliased to 4.1.4 (08) |
| Can awthaq be hosted as a Bridger plugin? | As one plugin per `Auth.make` tuple, via a thin adapter; no per-plugin lease or generation (09) |
| Cron catch-up modes | `all` and `skip` reachable; `latest` must be built (01, 06) |

## Not verified

- Real Postgres: row locking, SKIP LOCKED, concurrent commit ordering, row-level security. PGlite has one connection.
- SQL Server, MySQL and D1 at runtime.
- Real `SocketRunner` or `HttpRunner` transports, `RunnerHealth` ping or K8s, and default-timing failover.
- Cloudflare: out of scope, not a Bridger requirement, so it is not a blocker. It was never tested: `@effect/platform-cloudflare@4.1.4` exists on npm but was not installed, and no workerd was run. Revisit only if Cloudflare becomes a target.
- OpenTelemetry SDK bridge (peers not installed).
- Linux and Windows behaviour (watch and kill results are macOS and POSIX).
- awthaq's own test suite on 4.1.4; `@qadi/http`, `react`, `prisma`, `devtools`; qadi on PostgreSQL pushdown; `McpServer.visibility`.
- EventLog's full server and remote protocol.
- The spec files were only skimmed for the durable-bus mismatch list (06).
- Spikes read the installed npm `effect@4.1.4`, which is newer than the `../effect` checkout (4.0.1); Tar, Zip, Csv, Json5, Xml and crypto modules do not exist in the checkout.
