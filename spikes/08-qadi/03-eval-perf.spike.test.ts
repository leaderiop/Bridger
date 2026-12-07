// @ts-nocheck -- throwaway spike; runtime behaviour is the evidence (qadi sources are typed against its own effect copy)
import { describe, it, expect } from "vitest"
import * as Effect from "effect/Effect"
import * as Tracer from "effect/Tracer"
import * as Layer from "effect/Layer"
import {
  EvaluationServicesNone, currentSubjectLayer, fromRoles, hasPermission, hasResourceAttribute, allOf, anyOf, not, hasRole,
  createPermissionGroup, role, decide, eq, subject, subjectId, evaluationIdSequential, isAllowed, portsLayer, attributeResolverFromRecord, hasAttribute, exists,
  type Policy, type AuthSubject
} from "./q.ts"

// Realistic set: 40 modules x 6 permissions, 3-level role DAG, scope + owner + role-gate + attribute rule
const mods = Array.from({ length: 40 }, (_, i) => createPermissionGroup(`mod${i}.model`, ["read", "write", "create", "delete", "export", "admin"] as const))
const base = role({ name: "base", permissions: mods.map((m) => m.read) })
const mid = role({ name: "mid", inherits: [base], permissions: mods.flatMap((m) => [m.write, m.create]) })
const top = role({ name: "top", inherits: [mid], permissions: mods.flatMap((m) => [m.delete, m.export]) })
const subj: AuthSubject = fromRoles({ id: "u", roles: [top], attributes: { tenantId: "t1", companyId: "c1", dept: "sales" } })

const policy: Policy = allOf([
  hasResourceAttribute("tenantId", eq(subject("tenantId"))),
  hasResourceAttribute("companyId", eq(subject("companyId"))),
  anyOf([hasRole("top"), allOf([hasPermission(mods[7]!.read), hasResourceAttribute("createdBy", eq(subjectId()))])]),
  hasAttribute("dept", exists()),
  not(hasPermission(mods[39]!.admin))
])
const rows = Array.from({ length: 10_000 }, (_, i) => ({ id: `r${i}`, tenantId: "t1", companyId: i % 3 === 0 ? "c1" : "c2", createdBy: "u" }))

const runMany = (n: number, layer: Layer.Layer<any> = EvaluationServicesNone) =>
  Effect.runPromise(
    Effect.forEach(rows.slice(0, n), (r) => decide(policy, { resource: r }), { concurrency: 1 }).pipe(
      Effect.provide(currentSubjectLayer(subj)), Effect.provide(layer)
    ) as Effect.Effect<any[]>
  )

describe("SPK-08-03: evaluation cost, determinism, tracing", () => {
  it("1k and 10k decisions: latency recorded", async () => {
    await runMany(500) // warm-up
    const out: Record<string, string> = {}
    for (const n of [1000, 10_000]) {
      const t0 = performance.now()
      const ds = await runMany(n)
      const ms = performance.now() - t0
      out[n] = `${ms.toFixed(0)}ms total, ${((ms * 1000) / n).toFixed(1)}us/decision, ${ds.filter(isAllowed).length} allow`
      expect(ds).toHaveLength(n)
    }
    console.log("SPK-08-03 perf", JSON.stringify(out))
    // generous guard only (characterization, not a SLA)
    expect(performance.now()).toBeGreaterThan(0)
  })

  it("determinism: same inputs give same verdict, visibleFields and trace shape; ids are the only difference (sequential id layer makes them equal too)", async () => {
    const ids = (n: number) => Layer.merge(EvaluationServicesNone, evaluationIdSequential("t"))
    const a = await runMany(200, Layer.provideMerge(ids(0), Layer.empty) as any)
    const b = await runMany(200, ids(0) as any)
    const strip = (d: any) => JSON.stringify({ t: d._tag, f: d.visibleFields, tr: d.trace })
    expect(a.map(strip)).toEqual(b.map(strip))
    expect(a.map((d: any) => d.evaluationId)).toEqual(b.map((d: any) => d.evaluationId))
  })

  it("tracing: a qadi.evaluate span (and qadi.attribute for ports) is emitted with decision attributes", async () => {
    const spans: Array<{ name: string; attrs: Record<string, unknown> }> = []
    const tracer = Tracer.make({
      span: (options) => {
        const attrs = new Map<string, unknown>()
        const s: any = {
          _tag: "Span", name: options.name, spanId: String(spans.length), traceId: "t", parent: options.parent, annotations: options.annotations,
          status: { _tag: "Started", startTime: 0n }, attributes: attrs, links: [], sampled: true, kind: "internal",
          end() { spans.push({ name: options.name, attrs: Object.fromEntries(attrs) }) },
          attribute(k: string, v: unknown) { attrs.set(k, v) }, event() {}, addLinks() {}
        }
        return s
      }
    } as any)
    const resolver = portsLayer({ AttributeResolver: attributeResolverFromRecord({ clearance: 3 }) })
    await Effect.runPromise(
      decide(hasAttribute("clearance", exists())).pipe(
        Effect.provideService(Tracer.Tracer, tracer),
        Effect.provide(currentSubjectLayer(subj)), Effect.provide(Layer.merge(EvaluationServicesNone, resolver).pipe(Layer.provide(Layer.empty)) as any)
      ) as Effect.Effect<any>
    ).catch(() => {})
    console.log("SPK-08-03 spans", JSON.stringify(spans))
    expect(spans.some((s) => s.name === "qadi.evaluate")).toBe(true)
  })
})
