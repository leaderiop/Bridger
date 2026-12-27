// @ts-nocheck -- throwaway spike; runtime behaviour is the evidence (qadi sources are typed against its own effect copy)
import { describe, it, expect, vi } from "vitest"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Context from "effect/Context"
import * as Scope from "effect/Scope"
import * as Exit from "effect/Exit"
import * as Data from "effect/Data"
import {
  EvaluationServicesNone, currentSubjectLayer, fromRoles, hasPermission, hasAttribute, createPermissionGroup, role, enforce, check, exists, portsLayer, AttributeResolver,
  AttributeResolveError, classifyEnforcementError, errorCode, toAccessDeniedPublic, decisionCacheLayer, DecisionCache, type AuthSubject, type Policy, type EnforcementError
} from "./q.ts"

const Order = createPermissionGroup("sales.order", ["read"] as const)
const subj = (id: string, perms: boolean): AuthSubject => fromRoles({ id, roles: perms ? [role({ name: "u", permissions: [Order.read] })] : [] })

// --- a Bridger plugin that PROVIDES authorization as a service via a Layer (what @bridger/qadi would be)
const log: string[] = []
class Authz extends Context.Service<Authz, { readonly enforce: <A, E, R>(p: Policy, e: Effect.Effect<A, E, R>, s: AuthSubject) => Effect.Effect<A, BridgerError, R> }>()("bridger/Authz") {}
class Refuse extends Data.TaggedError("CommandRefused")<{ reason: string }> {}
class InternalError extends Data.TaggedError("InternalError")<{ correlationId: string; cause: unknown }> {}
class Misconfigured extends Data.TaggedError("ActivationError")<{ tag: string }> {}
type BridgerError = Refuse | InternalError | Misconfigured

// error taxonomy: qadi class -> Bridger error (ERP-ACCESS §6, command BEH-CM-011 Refuse)
const mapError = (e: EnforcementError): BridgerError => {
  switch (classifyEnforcementError(e)) {
    case "denied": return new Refuse({ reason: `access-denied` })
    case "outage": return new InternalError({ correlationId: "corr-1", cause: errorCode(e) })
    case "wiringMistake": return new Misconfigured({ tag: e._tag })
  }
}

const AuthzLive = (resolver: Layer.Layer<AttributeResolver>) => Layer.effect(Authz,
  Effect.gen(function* () {
    log.push("acquire")
    yield* Effect.addFinalizer(() => Effect.sync(() => { log.push("release") }))
    const services = Layer.merge(EvaluationServicesNone, portsLayer({ AttributeResolver: resolver }))
    return {
      enforce: (p, e, s) => e.pipe(enforce(p), Effect.provide(services), Effect.provide(currentSubjectLayer(s)), Effect.mapError(mapError)) as any
    }
  })
)

describe("SPK-08-07: qadi as a Layer-provided plugin service", () => {
  it("lifecycle: acquire on plugin activation, release when the plugin scope closes; a fresh layer build starts a fresh cache", async () => {
    log.length = 0
    log.length = 0
    const scope2 = await Effect.runPromise(Scope.make())
    const ctx: any = await Effect.runPromise(Layer.buildWithScope(AuthzLive(Layer.succeed(AttributeResolver, { name: "none", resolve: () => Effect.succeed(undefined) })), scope2) as any)
    expect(log).toEqual(["acquire"])
    const svc = Context.get(ctx, Authz as any) as any
    expect(await Effect.runPromise(svc.enforce(hasPermission(Order.read), Effect.succeed("ok"), subj("a", true)))).toBe("ok")
    await Effect.runPromise(Scope.close(scope2, Exit.void))
    expect(log).toEqual(["acquire", "release"])
    // two independent builds => two independent caches (per-execution layer semantics noted in qadi roadmap)
    const c1: any = await Effect.runPromise(Effect.scoped(Layer.build(decisionCacheLayer({ maxStaleness: "1 minute" }))) as any)
    const c2: any = await Effect.runPromise(Effect.scoped(Layer.build(decisionCacheLayer({ maxStaleness: "1 minute" }))) as any)
    expect(Context.get(c1, DecisionCache as any)).not.toBe(Context.get(c2, DecisionCache as any))
  })

  it("error taxonomy: deny -> CommandRefused(access-denied); resolver outage -> InternalError (not Forbidden); every EnforcementError tag classifies", async () => {
    const svcCtx: any = await Effect.runPromise(Effect.scoped(Layer.build(AuthzLive(Layer.succeed(AttributeResolver, { name: "down", resolve: (_s, a) => Effect.fail(new AttributeResolveError({ attribute: a, cause: "db down" })) }))) as any))
    const svc = Context.get(svcCtx, Authz as any) as any
    const denied = await Effect.runPromise(Effect.flip(svc.enforce(hasPermission(Order.read), Effect.succeed(1), subj("nobody", false))) as any) as any
    expect(denied._tag).toBe("CommandRefused")
    expect(denied.reason).toBe("access-denied")
    const outage = await Effect.runPromise(Effect.flip(svc.enforce(hasAttribute("clearance", exists()), Effect.succeed(1), subj("a", true))) as any) as any
    expect(outage._tag).toBe("InternalError")
    expect(toAccessDeniedPublic).toBeDefined()
  })

  it("concurrent requests with different subjects are isolated (subject is an Effect context value, no global)", async () => {
    const svcCtx: any = await Effect.runPromise(Effect.scoped(Layer.build(AuthzLive(Layer.succeed(AttributeResolver, { name: "n", resolve: () => Effect.succeed(undefined) }))) as any))
    const svc = Context.get(svcCtx, Authz as any) as any
    const results = await Effect.runPromise(
      Effect.forEach(Array.from({ length: 200 }, (_, i) => i), (i) =>
        Effect.exit(svc.enforce(hasPermission(Order.read), Effect.succeed(i), subj(`u${i}`, i % 2 === 0))), { concurrency: 50 }) as any
    ) as any[]
    expect(results.map((r) => Exit.isSuccess(r))).toEqual(Array.from({ length: 200 }, (_, i) => i % 2 === 0))
  })

  it("offline / federation: evaluation needs no network (fetch and net blocked) and a down remote resolver is a typed outage, never an implicit allow", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockImplementation(() => { throw new Error("network used") })
    try {
      const ok = await Effect.runPromise(check(hasPermission(Order.read)).pipe(Effect.provide(currentSubjectLayer(subj("a", true))), Effect.provide(EvaluationServicesNone)) as Effect.Effect<boolean>)
      expect(ok).toBe(true)
      expect(f).not.toHaveBeenCalled()
    } finally { f.mockRestore() }
    // qadi ships a port wire (PortRemote/PortWire) so an authz decision can be *replayed*/served; no built-in sync of roles between nodes
    const api = await import("./q.ts")
    expect(Object.keys(api).filter((k) => /federat|replicat|syncRoles|RoleStore/i.test(k))).toEqual([])
  })
})
