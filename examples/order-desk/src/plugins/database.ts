import { Plugin } from "@bridger/core"
import { Effect, Schema } from "effect"
import { Database } from "../contracts.ts"
import { digestOf } from "../digest.ts"
import { openSqlite } from "../sqlite.ts"

export const database = Plugin.define({
  id: "desk/database",
  provides: { database: Database },
  config: Schema.Struct({ file: Schema.String }),
  meta: { version: "1.0.0", digest: await digestOf(import.meta.url) }
}, Effect.fnUntraced(function* ({ config: { file } }) {
  const sql = yield* openSqlite(file)
  return { database: { query: (statement, ...values) => Effect.orDie(sql.unsafe<Readonly<Record<string, unknown>>>(statement, values)) } }
}))
