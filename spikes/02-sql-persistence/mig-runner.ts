// Child process used by t4: runs the Migrator against a shared sqlite file and prints one JSON line.
import { Effect, Exit, Layer } from "effect"
import { SqlClient, Migrator } from "effect/sql"
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient"
import * as SqliteMigrator from "@effect/sql-sqlite-node/SqliteMigrator"
const [file, mode] = process.argv.slice(2)
const loader = Migrator.fromRecord({
  "1_slow": Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    yield* sql`CREATE TABLE a (id integer primary key)`
    yield* sql`INSERT INTO a DEFAULT VALUES`
    yield* Effect.sleep("300 millis") // hold the write lock
  })
})
const prog = SqliteMigrator.run({ loader, table: "bridger_migrations" }).pipe(
  mode === "immediate" ? Effect.provideService(SqlClient.BeginTransaction, "BEGIN IMMEDIATE") : (e) => e,
  Effect.exit,
  Effect.map((e) => Exit.isSuccess(e) ? { ok: e.value.length } : { fail: JSON.stringify(e.cause).match(/"_tag":"(\w+Error)"/g)?.join(",") })
)
Effect.runPromise(Effect.provide(prog, SqliteClient.layer({ filename: file, busyTimeout: 5000 }))).then((r) => console.log("RESULT " + JSON.stringify(r)))
