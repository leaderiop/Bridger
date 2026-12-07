// @ts-nocheck -- spike: loose typing around Effect layer plumbing; behaviour is what is asserted
import { describe, it, expect } from "vitest"
import { Effect, Exit, Schema } from "effect"
import { Model } from "effect/schema"
import { SqlClient, SqlModel } from "effect/sql"
import { dialects, run } from "./util.ts"

const ItemId = Schema.Number.pipe(Schema.brand("ItemId"))
class Item extends Model.Class<Item>("Item")({
  id: Model.Field({ select: ItemId, update: ItemId, json: ItemId }), // GeneratedByDb omits id from update => repo.update loses its WHERE id (see SPK-02-05b)
  name: Schema.String,
  secret: Model.Sensitive(Schema.String),
  deleted_at: Schema.NullOr(Schema.String)
}) {}

for (const d of dialects) describe(`SPK-02-05 Model/SqlModel [${d}]`, () => {
  const ddl = (sql: SqlClient.SqlClient) => d === "sqlite"
    ? sql`CREATE TABLE items (id integer primary key autoincrement, name text not null, secret text not null, deleted_at text)`
    : sql`CREATE TABLE items (id serial primary key, name text not null, secret text not null, deleted_at timestamptz)`

  it("variants: insert omits db-generated id, json omits Sensitive; repository insert/update/findById", () => run(d, Effect.gen(function*() {
    expect(Object.keys(Item.insert.fields)).not.toContain("id")
    expect(Object.keys(Item.json.fields)).not.toContain("secret")
    console.log("[SPK-02-05] update keys", Object.keys(Item.update.fields), "insert keys", Object.keys(Item.insert.fields))
    const sql = yield* SqlClient.SqlClient
    yield* ddl(sql)
    const repo = yield* SqlModel.makeRepository(Item, { tableName: "items", spanPrefix: "Item", idColumn: "id" })
    const a = yield* repo.insert(Item.insert.make({ name: "a", secret: "s", deleted_at: null }))
    expect(a.id).toBe(1) // RETURNING * works on sqlite (>=3.35) and pg
    const u = yield* repo.update({ id: a.id, name: "a2", secret: "s", deleted_at: null } as any)
    expect(u.name).toBe("a2")
    expect((yield* repo.findById(a.id)).name).toBe("a2")
    // hard delete
    yield* repo.delete(a.id)
    const miss = yield* Effect.exit(repo.findById(a.id))
    expect(Exit.isFailure(miss)).toBe(true)
  })))

  it("soft delete: delete sets column, findById/update then treat it as missing; row remains; update of a missing row DIES (defect)", () => run(d, Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    yield* ddl(sql)
    const repo = yield* SqlModel.makeRepository(Item, { tableName: "items", spanPrefix: "Item", idColumn: "id", softDeleteColumn: "deleted_at" })
    const a = yield* repo.insert(Item.insert.make({ name: "a", secret: "s", deleted_at: null }))
    yield* repo.delete(a.id)
    expect(yield* sql`SELECT id FROM items`).toHaveLength(1)
    expect(Exit.isFailure(yield* Effect.exit(repo.findById(a.id)))).toBe(true)
    const upd = yield* Effect.exit(repo.update({ id: a.id, name: "zz", secret: "s", deleted_at: null } as any))
    expect(Exit.isFailure(upd)).toBe(true)
    if (Exit.isFailure(upd)) expect(upd.cause.reasons.some((r: any) => r._tag === "Die")).toBe(true) // NoSuchElement -> die, not a typed error
    const [row] = yield* sql<{ deleted_at: unknown }>`SELECT deleted_at FROM items`
    console.log(`[SPK-02-05 ${d}] soft-deleted value`, row.deleted_at, typeof row.deleted_at)
  })))

  it("SPK-02-05b: with GeneratedByDb(id) repository.update cannot work (id absent from the update variant)", () => run(d, Effect.gen(function*() {
    class Bad extends Model.Class<Bad>("Bad")({ id: Model.GeneratedByDb(ItemId), name: Schema.String }) {}
    const sql = yield* SqlClient.SqlClient
    yield* d === "sqlite" ? sql`CREATE TABLE bad (id integer primary key autoincrement, name text)` : sql`CREATE TABLE bad (id serial primary key, name text)`
    const repo = yield* SqlModel.makeRepository(Bad, { tableName: "bad", spanPrefix: "Bad", idColumn: "id" })
    const a = yield* repo.insert(Bad.insert.make({ name: "x" }))
    const ex = yield* Effect.exit(repo.update({ id: a.id, name: "y" } as any))
    expect(Exit.isFailure(ex)).toBe(true)
  })))

  it("gaps: no list/query/count, no tenant scoping, no optimistic-version predicate in update", () => run(d, Effect.gen(function*() {
    const repo = yield* SqlModel.makeRepository(Item, { tableName: "items", spanPrefix: "Item", idColumn: "id" })
    expect(Object.keys(repo).sort()).toEqual(["delete", "findById", "insert", "insertVoid", "update", "updateVoid"])
  })))
})
