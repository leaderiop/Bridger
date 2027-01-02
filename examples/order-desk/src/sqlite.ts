import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient"
import { Context, Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

/** Open until the scope closes. Each database stays one file: with a WAL there would be two more beside it. */
export const openSqlite = (filename: string) =>
  Effect.map(Layer.build(SqliteClient.layer({ filename, disableWAL: true })), Context.get(SqlClient.SqlClient))
