// @ts-nocheck -- throwaway spike; runtime behaviour is the evidence (qadi sources are typed against its own effect copy)
import { describe, it, expect } from "vitest"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Ref from "effect/Ref"
import { readFileSync, readdirSync } from "node:fs"
import {
  EvaluationServicesNone, currentSubjectLayer, makeSubject, hasAttribute, hasAction, allOf, anyOf, inArray, gte, decide, enforce, isAllowed,
  portsLayer, AttributeResolver, QADI, type Policy
} from "./q.ts"

const sub = makeSubject({ id: "plugin:acme.crm", roles: ["plugin"] })
const withResolver = (table: () => Record<string, unknown>) =>
  Layer.succeed(AttributeResolver, { name: "live", resolve: (_s, a) => Effect.sync(() => table()[a]) })

const decideWith = (p: Policy, table: () => Record<string, unknown>, action: string) =>
  Effect.runPromise(
    decide(p, { action }).pipe(
      Effect.provide(currentSubjectLayer(sub)),
      Effect.provide(Layer.merge(EvaluationServicesNone, portsLayer({ AttributeResolver: withResolver(table) }) ))
    ) as Effect.Effect<any>
  )

// Entitlement states full | grace | read-only | none (references/entitlement 01) as a resolved ATTRIBUTE of the plugin subject
const mayInstall: Policy = hasAttribute("entitlement", inArray(["full", "grace"]))
const mayDo: Policy = anyOf([hasAttribute("entitlement", inArray(["full", "grace"])), allOf([hasAttribute("entitlement", inArray(["read-only"])), hasAction("read")])])

describe("SPK-08-06: entitlement (quotas/budgets/licences) vs authorization", () => {
  it("the *state* part maps: entitlement tier as a live attribute gates install/write and allows read-only reads", async () => {
    let ent = "full"
    const t = () => ({ entitlement: ent })
    expect(isAllowed(await decideWith(mayInstall, t, "install"))).toBe(true)
    ent = "read-only"
    expect(isAllowed(await decideWith(mayDo, t, "write"))).toBe(false)
    expect(isAllowed(await decideWith(mayDo, t, "read"))).toBe(true)
    ent = "none"
    expect(isAllowed(await decideWith(mayDo, t, "read"))).toBe(false)
    // lapse is picked up on the NEXT decision (resolver is read per evaluation) -- but only if no DecisionCache is layered
  })

  it("quotas/budgets do NOT map: decide never spends, so a 'remaining >= 1' policy allows forever (no reserve/commit/release)", async () => {
    const remaining = await Effect.runPromise(Ref.make(1))
    const t = () => ({ remaining: Effect.runSync(Ref.get(remaining)) })
    const p = hasAttribute("remaining", gte(1))
    const a = await decideWith(p, t, "call")
    const b = await decideWith(p, t, "call")
    expect(isAllowed(a) && isAllowed(b)).toBe(true) // both pass: qadi is a pure reader (INV-QD-008); the meter is Bridger's
    // and the check-then-act race is Bridger's too: two concurrent decisions both see remaining=1
    const both = await Promise.all([decideWith(p, t, "call"), decideWith(p, t, "call")])
    expect(both.every(isAllowed)).toBe(true)
  })

  it("no in-flight revocation: enforce gates the START only; a lapse mid-run does not interrupt the guarded effect", async () => {
    let ent = "full"
    let finished = false
    const work = Effect.sleep(30).pipe(Effect.tap(() => Effect.sync(() => { finished = true })))
    const p = Effect.runPromise(
      work.pipe(enforce(mayInstall), Effect.provide(currentSubjectLayer(sub)),
        Effect.provide(Layer.merge(EvaluationServicesNone, portsLayer({ AttributeResolver: withResolver(() => ({ entitlement: ent })) })))) as Effect.Effect<void>
    )
    ent = "none"
    await p
    expect(finished).toBe(true)
  })

  it("scope boundary evidence: qadi spec lists UCON/metering as the 'deepest mismatch' and has no quota/budget/licence API", () => {
    const ucon = readFileSync(`${QADI}/spec/models/32-ucon.md`, "utf8")
    expect(ucon).toMatch(/Breaking/)
    expect(ucon).toMatch(/second execution\s+model/)
    const exports = readFileSync(`${QADI}/packages/core/src/index.ts`, "utf8") + readdirSync(`${QADI}/packages/core/src`).join(" ")
    expect(exports).not.toMatch(/Budget|Quota|Licen[cs]e|Entitle|Meter/i)
    const roadmap = readFileSync(`${QADI}/spec/roadmap.md`, "utf8")
    expect(roadmap).toMatch(/Policy storage or administration UI/)
  })
})
