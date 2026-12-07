// @ts-nocheck -- throwaway spike; runtime behaviour is the evidence (qadi sources are typed against its own effect copy)
import { describe, it, expect } from "vitest"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient"
import { SqlClient } from "effect/sql"
import {
  EvaluationServicesNone, currentSubjectLayer, fromRoles, hasPermission, hasResourceAttribute, hasRole, allOf, anyOf, not, eq, subject, subjectId, inArray,
  createPermissionGroup, role, toPredicate, evaluatePredicate, hasRelationship, hasCustom, hasActed, decide, project, isAllowed, type Policy, type Predicate, PolicyNotTranslatable
} from "./q.ts"
import { compileSql } from "./q-sql.ts"

const Order = createPermissionGroup("sales.order", ["read"] as const)
const subj = fromRoles({ id: "alice", roles: [role({ name: "sales.user", permissions: [Order.read] })], attributes: { tenantId: "t1", companyId: "c1" } })
const rows = [
  { id: "1", tenantId: "t1", companyId: "c1", createdBy: "alice", status: "open", amount: 10, salary: 5 },
  { id: "2", tenantId: "t1", companyId: "c1", createdBy: "bob", status: "open", amount: 20, salary: 6 },
  { id: "3", tenantId: "t1", companyId: "c2", createdBy: "alice", status: "done", amount: 30, salary: 7 },
  { id: "4", tenantId: "t2", companyId: "c1", createdBy: "alice", status: null, amount: 40, salary: 8 }
]
const ownerOrOpen: Policy = allOf([
  hasPermission(Order.read),
  hasResourceAttribute("companyId", eq(subject("companyId"))),
  anyOf([hasResourceAttribute("createdBy", eq(subjectId())), hasResourceAttribute("status", inArray(["open"]))]),
  not(hasResourceAttribute("status", eq({ _tag: "LiteralRef", value: "archived" } as any)))
])

const withSubject = <A, E>(e: Effect.Effect<A, E, any>) =>
  Effect.runPromise(Effect.provide(Effect.provide(e, currentSubjectLayer(subj)), EvaluationServicesNone) as Effect.Effect<A, E>)

const sqliteTest = <A, E>(f: (sql: SqlClient.SqlClient) => Effect.Effect<A, E, any>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`CREATE TABLE orders (id text primary key, tenantId text, companyId text, createdBy text, status text, amount integer, salary integer)`
      for (const r of rows) yield* sql`INSERT INTO orders ${sql.insert(r)}`
      return yield* f(sql)
    }).pipe(Effect.provide(SqliteClient.layer({ filename: ":memory:" })), Effect.scoped) as Effect.Effect<A, any>
  )

describe("SPK-08-04: field-level filtering and SQL pushdown (SQLite)", () => {
  it("policy -> Predicate -> parameterized SQLite WHERE; DB result equals in-memory reference interpreter (differential)", async () => {
    const pred = await withSubject(toPredicate(ownerOrOpen))
    const frag = await Effect.runPromise(compileSql(pred, { dialect: "sqlite" }))
    console.log("SPK-08-04 sql:", frag.text, JSON.stringify(frag.params))
    // Bridger ANDs tenant scope itself (ERP-ACCESS §1): here it is in the policy so we see both
    const ids = await sqliteTest((sql) => sql.unsafe(`SELECT id FROM orders WHERE ${frag.text} ORDER BY id`, frag.params as any).pipe(Effect.map((r: any) => r.map((x: any) => x.id))))
    const mem = rows.filter((r) => evaluatePredicate(pred, r as any)).map((r) => r.id)
    expect(ids).toEqual(mem)
    expect(ids).toEqual(["1", "2", "4"]) // row 4 is tenant t2: this spike policy scopes company only
    // and equals per-row `decide` (the evaluator itself)
    const perRow = await Promise.all(rows.map((r) => withSubject(decide(ownerOrOpen, { resource: r }))))
    expect(rows.filter((_, i) => isAllowed(perRow[i]!)).map((r) => r.id)).toEqual(ids)
  })

  it("NULL semantics: status != 'archived' on a NULL status row (4) agrees with reference (NOT-NULL declaration optional)", async () => {
    const p = await withSubject(toPredicate(not(hasResourceAttribute("status", eq({ _tag: "LiteralRef", value: "archived" } as any)))))
    const frag = await Effect.runPromise(compileSql(p, { dialect: "sqlite" }))
    const ids = await sqliteTest((sql) => sql.unsafe(`SELECT id FROM orders WHERE ${frag.text} ORDER BY id`, frag.params as any).pipe(Effect.map((r: any) => r.map((x: any) => x.id))))
    expect(ids).toEqual(rows.filter((r) => evaluatePredicate(p, r as any)).map((r) => r.id))
  })

  it("a policy that is subject-side false folds to False => 'do not run the query'", async () => {
    const p = await withSubject(toPredicate(hasRole("nobody")))
    expect(p._tag).toBe("False")
  })

  it("unsupported: field-restricting policy, relationships, custom predicates, history are refused (fail closed, PolicyNotTranslatable)", async () => {
    const refused = (pol: Policy) => Effect.runPromise(Effect.provide(Effect.provide(Effect.flip(toPredicate(pol)), currentSubjectLayer(subj)), EvaluationServicesNone) as Effect.Effect<any>)
    const e1 = await refused(hasPermission(Order.read, { fields: ["id"] }))
    const e2 = await refused(hasRelationship("manager"))
    const e3 = await refused(hasActed("approved"))
    const e4 = await refused(hasCustom("x" as any, {} as any))
    for (const e of [e1, e2, e3, e4]) expect(e._tag).toBe("PolicyNotTranslatable")
    console.log("SPK-08-04 refusal reasons:", [e1, e2, e3, e4].map((e) => e.reason ?? e.message))
    expect(PolicyNotTranslatable).toBeDefined()
  })

  it("injection/identifier safety: hostile column names or values are refused or bound, never interpolated", async () => {
    const bad: Predicate = { _tag: "Compare", column: "id; DROP TABLE orders", op: "Eq", value: "x" }
    const r = await Effect.runPromise(Effect.flip(compileSql(bad, { dialect: "sqlite" })))
    expect(r._tag).toBe("PredicateNotRenderable")
    const ok: Predicate = { _tag: "Compare", column: "id", op: "Eq", value: "1' OR '1'='1" }
    const f = await Effect.runPromise(compileSql(ok, { dialect: "sqlite" }))
    expect(f.text).not.toContain("OR '1'")
    expect(f.params).toContain("1' OR '1'='1")
  })

  it("column mapping is the caller's: predicate columns are the resource attribute names verbatim (extension-table paths like 'planning.task.priority' have no mapping)", async () => {
    const p = await withSubject(toPredicate(hasResourceAttribute("planning.task.priority", eq({ _tag: "LiteralRef", value: 1 } as any))))
    const r = await Effect.runPromise(Effect.result(compileSql(p, { dialect: "sqlite" })))
    console.log("SPK-08-04 dotted column ->", JSON.stringify(r))
    expect(JSON.stringify(p)).toContain("planning.task.priority")
  })

  it("field-level on a list: row filter + per-row decide/project hides columns; filtering on a hidden column is NOT checked by qadi", async () => {
    const readPublic: Policy = hasPermission(Order.read, { fields: ["id", "status", "amount"] })
    const d = await withSubject(decide(readPublic, { resource: rows[0]! }))
    const projected = rows.map((r) => project(d, r))
    expect(projected[0]).toEqual({ id: "1", status: "open", amount: 10 })
    // ERP-ACCESS wants InvalidQuery{field-not-allowed} for filter/sort over `salary`; qadi exposes visibleFields only:
    const vis = (d as any).visibleFields
    console.log("SPK-08-04 visibleFields:", JSON.stringify(vis, (_k, v) => (v instanceof Set ? [...v] : v)))
    expect(vis).toBeDefined()
  })
})
