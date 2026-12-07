// @ts-nocheck -- throwaway spike; runtime behaviour is the evidence (qadi sources are typed against its own effect copy)
import { describe, it, expect } from "vitest"
import * as Effect from "effect/Effect"
import * as Ref from "effect/Ref"
import * as Layer from "effect/Layer"
import {
  EvaluationServicesNone, currentSubjectLayer, fromRoles, hasPermission, hasResourceAttribute, hasAttribute, allOf, anyOf,
  permission, role, decide, eq, subject, subjectId, createPermissionGroup, project, toPredicate, makeSubject,
  decisionCacheLayer, InvalidPermissionSegment, resolveRoleGraph, CircularRoleInheritance, isAllowed, type AuthSubject, type Policy, type Role
} from "./q.ts"

const run = <A, E>(subj: AuthSubject, e: Effect.Effect<A, E, any>) =>
  Effect.runPromise(Effect.provide(Effect.provide(e, currentSubjectLayer(subj)), EvaluationServicesNone) as Effect.Effect<A, E>)

// ERP-ACCESS §2: permissions per module/plugin, "resource.model" + action
const Order = createPermissionGroup("sales.order", ["read", "write"] as const)
const Todo = createPermissionGroup("todo.task", ["read", "write"] as const)
const salesUser = role({ name: "sales.user", permissions: [Order.read, Order.write] })
const salesViewer = role({ name: "sales.viewer", permissions: [Order.read] })
const salesAdmin = role({ name: "sales.admin", inherits: [salesUser] })

// Bridger-side tenant/company scope + owner rule, expressed as a qadi policy (ERP-ACCESS says scope is NOT a qadi
// policy; here we test whether it *could* be, and what the cost is)
const scoped = (p: Policy): Policy =>
  allOf([hasResourceAttribute("companyId", eq(subject("companyId"))), hasResourceAttribute("tenantId", eq(subject("tenantId"))), p])
const ownerRead: Policy = scoped(allOf([hasPermission(Order.read), hasResourceAttribute("createdBy", eq(subjectId()))]))

const alice = (company: string) => fromRoles({ id: `alice@${company}`, roles: [salesUser], attributes: { tenantId: "t1", companyId: company } })

describe("SPK-08-02: model ERP-ACCESS in qadi", () => {
  it("module permissions + role DAG (inherit) resolve; ':' in a segment is rejected at declaration", () => {
    const s = fromRoles({ id: "a", roles: [salesAdmin] })
    expect(s.permissions.has("sales.order:write")).toBe(true)
    expect(s.roles.has("sales.user" as any)).toBe(true)
    // ':' is rejected by the TYPE (NoColon) only: the runtime builder accepts it (characterization) => Bridger must validate
    // plugin-supplied strings itself (ERP-ACCESS §10 "rejected at declaration" is NOT met by qadi at runtime)
    const bad = createPermissionGroup("bad:res", ["read"] as const)
    expect(bad.read.resource).toBe("bad:res")
    expect(InvalidPermissionSegment).toBeDefined()
  })

  it("record-level: owner rule + company scope evaluated against a loaded row", async () => {
    const mine = { id: "o1", createdBy: "alice@c1", companyId: "c1", tenantId: "t1" }
    const theirs = { id: "o2", createdBy: "bob", companyId: "c1", tenantId: "t1" }
    const otherCo = { id: "o3", createdBy: "alice@c1", companyId: "c2", tenantId: "t1" }
    const d = (row: Record<string, unknown>) => run(alice("c1"), decide(ownerRead, { resource: row }))
    expect(isAllowed(await d(mine))).toBe(true)
    expect(isAllowed(await d(theirs))).toBe(false)
    expect(isAllowed(await d(otherCo))).toBe(false)
  })

  it("same actor in two companies: one subject per (actor, company); DecisionCache key is the whole Question (structural) so no cross-company leak", async () => {
    const row = { id: "o1", createdBy: "alice@c1", companyId: "c1", tenantId: "t1" }
    // naive: same id for both companies
    const naive = (c: string) => fromRoles({ id: "alice", roles: [salesUser], attributes: { tenantId: "t1", companyId: c } })
    const cacheOf = decisionCacheLayer()
    const both = Effect.gen(function* () {
      const a = yield* decide(scoped(hasPermission(Order.read)), { resource: row }).pipe(Effect.provide(currentSubjectLayer(naive("c1"))))
      const b = yield* decide(scoped(hasPermission(Order.read)), { resource: row }).pipe(Effect.provide(currentSubjectLayer(naive("c2"))))
      return [isAllowed(a), isAllowed(b)]
    })
    const noCache = await Effect.runPromise(Effect.provide(both, EvaluationServicesNone))
    expect(noCache).toEqual([true, false])
    const withCache = await Effect.runPromise(Effect.provide(both, Layer.merge(EvaluationServicesNone, cacheOf)))
    // structural key (subject incl. attributes + policy + resource): c1's allow is not served to c2
    expect(withCache).toEqual([true, false])
  })

  it("field-level: hasPermission fields restriction projects a record (ERP-RECORDS shape)", async () => {
    const readAll = hasPermission(Order.read)
    const readPublic = hasPermission(Order.read, { fields: ["id", "number", "lines"] })
    const readStar = hasPermission(Order.read, { fields: ["id", "lines.*"] })
    const row = { id: "o1", number: "SO-1", salary: 1, lines: [{ sku: "a", cost: 3 }], internal: "x" }
    const d = await run(alice("c1"), decide(readPublic, { resource: row }))
    expect(project(d, row)).toEqual({ id: "o1", number: "SO-1", lines: [{ sku: "a", cost: 3 }] })
    const dAll = await run(alice("c1"), decide(readAll, { resource: row }))
    expect(project(dAll, row)).toEqual(row)
    // "lines.*" over an ARRAY of objects drops the lines (one level down means object keys, not elements): fail-closed surprise
    const dStar = await run(alice("c1"), decide(readStar, { resource: row }))
    expect(project(dStar, row)).toEqual({ id: "o1" })
  })

  it("plugin-contributed permissions at runtime: role/permission DAG is immutable values; Bridger owns the mutable registry; stale subjects keep revoked grants", async () => {
    // Bridger-side registry of plugin roles (what activation/deactivation would mutate)
    const registry = await Effect.runPromise(Ref.make<ReadonlyArray<Role>>([]))
    const buildSubject = (id: string) => Ref.get(registry).pipe(Effect.map((roles) => fromRoles({ id, roles })))
    const todoUser = role({ name: "todo.user", permissions: [Todo.read] })
    await Effect.runPromise(Ref.update(registry, (r) => [...r, todoUser])) // plugin activates
    const s1 = await Effect.runPromise(buildSubject("u"))
    expect(isAllowed(await run(s1, decide(hasPermission(Todo.read))))).toBe(true)
    await Effect.runPromise(Ref.set(registry, [])) // plugin deactivates
    // (a) the already-built subject is a frozen snapshot: still allowed => revocation needs a rebuild
    expect(isAllowed(await run(s1, decide(hasPermission(Todo.read))))).toBe(true)
    // (b) rebuilding after deactivation denies
    const s2 = await Effect.runPromise(buildSubject("u"))
    expect(isAllowed(await run(s2, decide(hasPermission(Todo.read))))).toBe(false)
    // (c) there is no qadi role-registry service: `Role` is a plain object, no "register"/"unregister" API
    const api = await import("./q.ts")
    expect(Object.keys(api).filter((k) => /register|unregister|RoleRegistry/i.test(k))).toEqual([])
  })

  it("role DAG: cycles are impossible by construction for by-value roles; resolveRoleGraph handles by-name definitions", async () => {
    const r = await Effect.runPromiseExit(resolveRoleGraph([
      { name: "a", inherits: ["b"] }, { name: "b", inherits: ["a"] }
    ] as any))
    expect(r._tag).toBe("Failure")
    expect(CircularRoleInheritance).toBeDefined()
  })

  it("scope as a policy translates to a predicate (column = value) so Records could AND it, but ERP-ACCESS keeps it in storage", async () => {
    const p = await run(alice("c1"), toPredicate(ownerRead))
    console.log("SPK-08-02 predicate:", JSON.stringify(p))
    expect(JSON.stringify(p)).toContain("companyId")
    expect(JSON.stringify(p)).toContain("createdBy")
    void anyOf; void makeSubject; void hasAttribute
  })
})
