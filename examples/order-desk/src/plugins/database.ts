import { Plugin } from "@bridger/core"
import { Effect, Schema } from "effect"
import { DatabaseSync } from "node:sqlite"
import { Database } from "../contracts.ts"
import { digestOf } from "../digest.ts"

export const database = Plugin.define({
  id: "desk/database",
  provides: { database: Database },
  config: Schema.Struct({ file: Schema.String }),
  meta: { version: "1.0.0", digest: digestOf(import.meta.url) }
}, Effect.fnUntraced(function* ({ config: { file } }) {
  const { acquire } = yield* Plugin.Runtime
  const db = yield* acquire(`database ${file}`, Effect.sync(() => new DatabaseSync(file)), (db) => Effect.sync(() => { db.close() }))
  return { database: { query: (sql, ...values) => Effect.sync(() => db.prepare(sql).all(...values)) } }
}))
