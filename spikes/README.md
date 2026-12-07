# Bridger readiness spikes

Throwaway code that answers one question: **is Effect v4.1.4, plus qadi and awthaq, ready to build the Bridger ecosystem on, and what is missing?** Nothing here is product code or evidences a requirement.

Run everything: `npm install && npm test` (Node 22+). Type-check: `npm run check`. One area: `npx vitest run 01-cluster`.

## Layout

| Dir | Area |
|---|---|
| `00-harness` | Smoke test that the workspace runs |
| `01-cluster` | Cluster: entities, Singleton, ClusterCron, workflows, SQL storage, runner failure |
| `02-sql-persistence` | SqlClient transactions, Migrator, Model/SqlModel, PersistedQueue/Cache, RateLimiter, CircuitBreaker |
| `03-schema-config` | Schema, JSON Schema, SchemaRepresentation, SchemaBinary, Config, Redacted, DateTime, BigDecimal, Graph |
| `04-http-mcp-cli` | HttpApi, runtime routes, security, OpenAPI, HttpClient, SSE, MCP, CLI, Atom |
| `05-platform-packaging` | NodeRuntime, ChildProcess, FileSystem, Path, Tar/Zip, Ndjson/Csv/Yaml, OpenTelemetry |
| `06-crypto-rpc-eventlog` | Crypto, jose, Rpc/Socket/Worker, EventLog, HashRing, SemVerRange, Cron, TextDiff |
| `07-core-primitives` | ScopedRef, leases, PubSub, Stream, Layer, Scope; host-core prototype on 4.1.4 |
| `08-qadi` | qadi authorization against Bridger access and entitlement needs |
| `09-awthaq` | awthaq authentication against Bridger identity and plugin needs |
| `FINDINGS.md` | Merged verdicts, missing pieces, what to improve and what to fix |

## Conventions

- **Test files** are `*.spike.test.ts`. Test names start with an ID: `SPK-<area>-<nn>: <question>`.
- **Characterization, not wishful thinking.** A spike asserts what actually happens. If a Bridger need cannot be met, the test asserts the negative behaviour and the verdict is GAP. Never delete a failing finding to get green.
- **Each area has a `RESULT.md`** with one row per spike:

| ID | Question (Bridger need, spec ref) | Verdict | Evidence | Missing piece | Fix or improve (owner) |
|---|---|---|---|---|---|

- **Verdicts:** `READY` works as needed; `PARTIAL` works with a caveat that is written down; `GAP` Effect or the library does not do it and Bridger must build it; `BLOCKED` could not be tested here, say why and what is needed.
- **Owner** is one of: `bridger-spec`, `bridger-code`, `effect-upstream`, `qadi`, `awthaq`.
- **Bridger needs** come from `../references/<package>/` (spec), `../docs/ERP-*.md`, `../docs/knowledge/EFFECT-V4.md`, `../prototypes/*/RESULTS.md` and the notes in `../docs/resources/effect-cluster/`.
- **Read-only** on `../../qadi`, `../../awthaq` and `../../effect`. Spikes import from them, never edit them.
