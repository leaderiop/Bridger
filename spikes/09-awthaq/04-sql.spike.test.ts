// @ts-nocheck -- awthaq's .d.ts resolve their own effect@4.1.2 types: type-level dual copy (see RESULT.md SPK-09-02)
// SPK-09-06: @awthaq/sql over SQLite and PGlite; migrations; one SqlClient shared with business writes.
import "./effect-copies.ts"
import { describe, expect, it } from "vitest"
import * as Effect from "effect/Effect"
import * as SqlClient from "effect/sql/SqlClient"
import { Migrations, Users } from "../../../awthaq/packages/core/lib/index.js"
import { TestAuth } from "../../../awthaq/packages/test/lib/index.js"
import { makeSqlApp, pgliteClient, sqliteClient, PASSWORD } from "./sql-harness.ts"

const tables = (sql: SqlClient.SqlClient, dialect: "sqlite" | "pg") =>
  dialect === "sqlite"
    ? sql.unsafe(`select name from sqlite_master where type='table'`).pipe(Effect.map((r: any) => r.map((x: any) => x.name as string)))
    : sql.unsafe(`select table_name as name from information_schema.tables where table_schema='public'`).pipe(Effect.map((r: any) => r.map((x: any) => x.name as string)))

for (const [name, dialect, client] of [["SQLite", "sqlite", sqliteClient], ["PGlite", "pg", pgliteClient]] as const) {
  describe(`awthaq over ${name}`, () => {
    it(`SPK-09-06 (${name}): migrations apply on build, sign-up lands in awthaq tables, atomic with a business write`, async () => {
      const layer = makeSqlApp(client() as any)
      await TestAuth.withApp(layer, { baseUrl: "http://localhost:3002" }, async (app: any) => {
        const names: string[] = await app.run(Effect.gen(function* () { return yield* tables(yield* SqlClient.SqlClient, dialect) }))
        expect(names.some((n) => n.includes("organization_org"))).toBe(true)
        expect(names.length).toBeGreaterThan(8)
        const ada = await app.agent()
        const r = await ada.request("POST", "/password/sign-up", { json: { email: "ada@example.com", password: PASSWORD } })
        expect(r.status).toBe(200)
        // Bridger business table in the SAME database/client
        await app.run(Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          yield* sql.unsafe(`create table bridger_biz (id text primary key, who text)`)
        }))
        // Atomic: an awthaq write (Users.create) + a business write in ONE SqlClient transaction.
        const attempt = (fail: boolean, email: string, id: string) => Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          yield* sql.withTransaction(Effect.gen(function* () {
            const users: any = yield* Users.Users
            yield* users.create({ identity: { _tag: "Email", email }, name: "n" })
            yield* sql.unsafe(`insert into bridger_biz values ('${id}','x')`)
            if (fail) return yield* Effect.fail("boom" as const)
          }))
        })
        const bad: any = await app.run(Effect.exit(attempt(true, "rollback@example.com", "1")))
        expect(bad._tag).toBe("Failure")
        expect(JSON.stringify(bad.cause)).toContain("boom") // failed for the injected reason, not a validation error
        const good: any = await app.run(Effect.exit(attempt(false, "commit@example.com", "2")))
        expect(good._tag).toBe("Success")
        const found = (email: string) => app.run(Users.Users.use((u: any) => u.findByEmail(email)))
        expect((await found("rollback@example.com"))._tag).toBe("None") // awthaq row rolled back with the business row
        expect((await found("commit@example.com"))._tag).toBe("Some")
        const rows: any[] = await app.run(Effect.gen(function* () { return yield* (yield* SqlClient.SqlClient).unsafe(`select id from bridger_biz`) }))
        expect(rows.map((x) => x.id)).toEqual(["2"])
        // Second migrator pass over an already-migrated database (the sql-pg regclass hazard awthaq's TestSql documents)
        const st: any = await app.run(Migrations.status([]))
        expect(st.ledgers.length).toBe(2)
      })
    })
  })
}
