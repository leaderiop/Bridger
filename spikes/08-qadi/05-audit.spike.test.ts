// @ts-nocheck -- throwaway spike; runtime behaviour is the evidence (qadi sources are typed against its own effect copy)
import { describe, it, expect } from "vitest"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as TestClock from "effect/testing/TestClock"
import { createHash } from "node:crypto"
import {
  EvaluationServicesNone, currentSubjectLayer, fromRoles, hasPermission, hasResourceAttribute, allOf, eq, subject, createPermissionGroup, role, decide, enforce,
  evaluationIdSequential, DecisionSink, type AuthSubject, type Policy
} from "./q.ts"
import { AuditDecisionSinkLive, AuditTrailPortTest, AuditTrailPort, decodeAuditEntry, AuditWriteError } from "./q-audit.ts"

const Order = createPermissionGroup("sales.order", ["read"] as const)
const subj: AuthSubject = fromRoles({ id: "alice", roles: [role({ name: "u", permissions: [Order.read] })], attributes: { companyId: "c1" } })
const pol: Policy = allOf([hasPermission(Order.read), hasResourceAttribute("companyId", eq(subject("companyId")))])

// Bridger-side: RFC 8785-ish canonical JSON (sorted keys, no whitespace). Real JCS also fixes number formatting.
const canon = (v: unknown): string =>
  v === null || typeof v !== "object" ? JSON.stringify(v) : Array.isArray(v) ? `[${v.map(canon).join(",")}]`
  : `{${Object.keys(v as any).sort().filter((k) => (v as any)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canon((v as any)[k])}`).join(",")}}`
const sha = (s: string) => createHash("sha256").update(s).digest("hex")

const runAudited = (rows: ReadonlyArray<Record<string, unknown>>, ids = true) => {
  const h = AuditTrailPortTest()
  const eff = Effect.forEach(rows, (r) => decide(pol, { resource: r, action: "read" })).pipe(
    Effect.provide(currentSubjectLayer(subj)),
    Effect.provide(Layer.mergeAll(EvaluationServicesNone, AuditDecisionSinkLive().pipe(Layer.provide(h.layer)), ids ? evaluationIdSequential("e") : Layer.empty))
  )
  return Effect.runPromise(eff as Effect.Effect<any>).then(() => h)
}

describe("SPK-08-05: qadi decisions -> Bridger audit-chain entries", () => {
  it("every decision is written as an AuditEntry whose `record` is plain JSON (encoded wire) carrying subject, policy, trace, outcome", async () => {
    const h = await runAudited([{ id: "1", companyId: "c1", salary: 99 }, { id: "2", companyId: "c2" }])
    const w = h.written()
    expect(w).toHaveLength(2)
    const rec: any = w[0]!.record
    console.log("SPK-08-05 entry keys:", Object.keys(rec), "| record:", JSON.stringify(rec).slice(0, 700))
    // JSON-roundtrippable => hashable
    expect(JSON.parse(JSON.stringify(w[0]))).toEqual(JSON.parse(JSON.stringify(w[0])))
    expect(JSON.stringify(rec)).toContain("alice")
    expect(JSON.stringify(rec)).toContain("sales.order")
    // explanation retention: policy + trace are inside the entry (decision explanation is retained)
    expect(JSON.stringify(rec)).toMatch(/trace/i)
    // the resource payload (incl. salary=99) is NOT guaranteed absent: record what happens
    expect(JSON.stringify(rec)).toContain('"salary":99') // full resource embedded: PII lands in the immutable trail (GDPR erasure vs hash chain)
  })

  it("canonical + hashable: with sequential ids and deterministic clock the canonical bytes (and hash) are reproducible across runs", async () => {
    const rows = [{ id: "1", companyId: "c1" }, { id: "2", companyId: "c2" }]
    const a = (await runAudited(rows)).written().map((e) => canon(e))
    const b = (await runAudited(rows)).written().map((e) => canon(e))
    console.log("SPK-08-05 diff fields run-to-run:", a[0] === b[0] ? "none" : "durationMillis/timestamp differ")
    // strip wall-clock fields (Bridger must define which fields are covered by the hash)
    const strip = (e: any) => { const c = JSON.parse(JSON.stringify(e)); const walk = (o: any): void => { if (o && typeof o === "object") { for (const k of Object.keys(o)) { if (/duration|timestamp|occurredAt|at$/i.test(k)) delete o[k]; else walk(o[k]) } } }; walk(c); return c }
    const ha = (await runAudited(rows)).written().map((e) => sha(canon(strip(e))))
    const hb = (await runAudited(rows)).written().map((e) => sha(canon(strip(e))))
    expect(ha).toEqual(hb)
    expect(new Set(ha).size).toBe(2)
  })

  it("random evaluationIds (default layer) make canonical bytes differ between identical decisions: Bridger must supply the id layer (recordId)", async () => {
    const rows = [{ id: "1", companyId: "c1" }]
    const a = (await runAudited(rows, false)).written()[0]!
    const b = (await runAudited(rows, false)).written()[0]!
    expect(JSON.stringify((a.record as any))).not.toEqual(JSON.stringify((b.record as any)))
  })

  it("no chain, no seq assignment: sequenceNumber is optional and left to the store; qadi audit has verifySequenceIntegrity (gaps) but no hash link", async () => {
    const h = await runAudited([{ id: "1", companyId: "c1" }])
    expect((h.written()[0] as any).sequenceNumber).toBeUndefined()
    const api = await import("./q-audit.ts")
    expect(Object.keys(api).filter((k) => /hash|chain|merkle|anchor|sign(?!ature)/i.test(k))).toEqual([])
    console.log("SPK-08-05 audit exports:", Object.keys(api).join(","))
  })

  it("sink failure never changes the decision (fail-open for the decision, loud via onOutcome); Bridger's 'audit in same transaction' (ERP-ACCESS §7) is therefore NOT provided", async () => {
    const outcomes: unknown[] = []
    const failing = Layer.succeed(AuditTrailPort, { write: (entry) => Effect.fail(new AuditWriteError({ entry, cause: "db down" })) })
    const d: any = await Effect.runPromise(
      decide(pol, { resource: { id: "1", companyId: "c1" }, action: "read" }).pipe(
        Effect.provide(currentSubjectLayer(subj)),
        Effect.provide(Layer.mergeAll(EvaluationServicesNone, AuditDecisionSinkLive({ onOutcome: (o) => outcomes.push(o) }).pipe(Layer.provide(failing))))
      ) as Effect.Effect<any>
    )
    expect(d._tag).toBe("Allow")
    expect(outcomes.length).toBe(1)
    console.log("SPK-08-05 outcome tag:", (outcomes[0] as any)?._tag)
    void enforce; void TestClock; void decodeAuditEntry; void DecisionSink
  })
})
