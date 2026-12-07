import { describe, it, expect } from "vitest"
import { Effect } from "effect"
import { Sharding, ClusterCron, SqlMessageStorage } from "effect/cluster"
import { WorkflowEngine } from "effect/workflow"
import { PersistedQueue } from "effect/persistence"
import { SqlClient } from "effect/sql"
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient"

describe("SPK-00 harness", () => {
  it("runs Effect, and the cluster, workflow, persistence, sql and sqlite modules import", async () => {
    expect(await Effect.runPromise(Effect.succeed(1))).toBe(1)
    for (const m of [Sharding, ClusterCron, SqlMessageStorage, WorkflowEngine, PersistedQueue, SqlClient, SqliteClient]) expect(m).toBeDefined()
  })
})
