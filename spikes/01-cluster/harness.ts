import { Effect, Exit, Layer, Schema, Scope } from "effect"
import { ClusterSchema, Entity, SingleRunner } from "effect/cluster"
import { Rpc } from "effect/rpc"
import { SqlClient } from "effect/sql"
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient"
import * as PgliteClient from "@effect/sql-pglite/PgliteClient"
import * as NodeCrypto from "@effect/platform-node-shared/NodeCrypto"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

export type Dialect = "sqlite" | "pglite"

/** A fresh db. For restart tests build the SqlClient layer ONCE (memoized via Layer.build) and reuse it. */
export const sqlLayer = (d: Dialect): Layer.Layer<SqlClient.SqlClient, any> =>
  d === "sqlite"
    ? SqliteClient.layer({ filename: join(mkdtempSync(join(tmpdir(), "spk01-")), "c.db") })
    : (PgliteClient.layer() as any)

/** Fast-polling config so real-clock tests finish quickly. */
export const fastConfig = {
  shardsPerGroup: 16,
  entityMessagePollInterval: 100,
  entityReplyPollInterval: 100,
  refreshAssignmentsInterval: 200,
  shardLockRefreshInterval: 500,
  shardLockExpiration: 2000,
  entityTerminationTimeout: 0,
  sendRetryInterval: 100
} as const

/** One "runner process": Sharding + Runners(noop) + SqlMessageStorage + SqlRunnerStorage. Needs SqlClient. */
export const runnerLayer = (config: Record<string, unknown> = {}) =>
  SingleRunner.layer({ shardingConfig: { ...fastConfig, ...config } as any, runnerStorage: "sql" }).pipe(
    Layer.provide(NodeCrypto.layerDigest)
  )

export const Receipt = Entity.make("Receipt", [
  Rpc.make("claim", {
    payload: { key: Schema.String, n: Schema.Number },
    success: Schema.Struct({ handled: Schema.Number }),
    primaryKey: ({ key }) => key
  }).annotate(ClusterSchema.Persisted, true)
])

import { MessageStorage, RunnerAddress, RunnerHealth, Runners, RunnerStorage, Sharding, ShardingConfig, SqlMessageStorage, SqlRunnerStorage } from "effect/cluster"
import { Option } from "effect"

/** Crash simulation: a controllable set of "dead" addresses. After `kill(addr)` the dead runner's storage writes become no-ops
 *  (so closing its scope does NOT unregister or release locks, like a SIGKILL) and health probes report it dead. */
export class Cluster {
  dead = new Set<string>()
  kill(port: number) { this.dead.add(`localhost:${port}`) }
}

/** Hand-assembled runner (what SingleRunner does) with a distinct address, shared SQL, and optional crash simulation. */
export const multiRunnerLayer = (port: number, cluster: Cluster, config: Record<string, unknown> = {}) => {
  const me = `localhost:${port}`
  const guard = <A>(real: Effect.Effect<A, any>, fallback: A) => Effect.suspend(() => (cluster.dead.has(me) ? Effect.succeed(fallback) : real))
  const storage = Layer.effect(RunnerStorage.RunnerStorage)(Effect.gen(function*() {
    const s = yield* RunnerStorage.RunnerStorage
    return {
      ...s,
      unregister: (a: any) => guard(s.unregister(a), undefined as void),
      release: (a: any, id: any) => guard(s.release(a, id), undefined as void),
      releaseAll: (a: any) => guard(s.releaseAll(a), undefined as void)
    }
  })).pipe(Layer.provide(Layer.orDie(SqlRunnerStorage.layer)))
  const health = Layer.succeed(RunnerHealth.RunnerHealth)(RunnerHealth.RunnerHealth.of({
    isAlive: (a: any) => Effect.succeed(!cluster.dead.has(`${a.host}:${a.port}`))
  }))
  return Sharding.layer.pipe(
    Layer.provideMerge(Runners.layerNoop),
    Layer.provideMerge(SqlMessageStorage.layer),
    Layer.provide([storage, health]),
    Layer.provide(ShardingConfig.layer({
      ...fastConfig, runnerHealthCheckInterval: 300, runnerAddress: Option.some(RunnerAddress.make("localhost", port)), ...config
    } as any)),
    Layer.provide(NodeCrypto.layerDigest)
  )
}

/** Build `layer` in its own scope; `stop` closes it (graceful shutdown path). */
export const boot = <A, E>(layer: Layer.Layer<A, E, never>) =>
  Effect.gen(function*() {
    const scope = yield* Scope.make()
    const ctx = yield* Layer.buildWithScope(layer, scope)
    return { ctx, stop: Scope.close(scope, Exit.void) }
  })
export const sharedSql = Effect.fnUntraced(function*(d: Dialect) {
  const scope = yield* Scope.make()
  const ctx = yield* Layer.buildWithScope(sqlLayer(d), scope)
  return { ctx, close: Scope.close(scope, Exit.void) }
})
