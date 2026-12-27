// @ts-nocheck -- throwaway spike; runtime behaviour is the evidence (qadi sources are typed against its own effect copy)
import { describe, it, expect } from "vitest"
import * as Effect from "effect/Effect"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
const version = JSON.parse(readFileSync(createRequire(import.meta.url).resolve("effect/package.json"), "utf8")).version as string
import {
  QADI, EvaluationServicesNone, allOf, currentSubjectLayer, enforceProjected, fromRoles, hasPermission, hasRole,
  permission, role, decide, evaluate, AccessDenied
} from "./q.ts"

const readDoc = permission("doc", "read")
const editor = role({ name: "editor", permissions: [readDoc] })
const canReadTitle = allOf([hasRole("editor"), hasPermission(readDoc, { fields: ["id", "title"] })])

describe("SPK-08-01: qadi runs on effect@4.2.1", () => {
  it("workspace effect is 4.2.1; qadi's own dev copy is a different install (dual-copy hazard)", () => {
    expect(version).toBe("4.2.1")
    const req = createRequire(`${QADI}/packages/core/package.json`)
    const qadiEffect = JSON.parse(readFileSync(req.resolve("effect/package.json"), "utf8"))
    const pins = JSON.parse(readFileSync(`${QADI}/packages/core/package.json`, "utf8"))
    // qadi declares effect only as a peer (catalog:peer = ^4.2.0); its dev/test copy is the 'latest' catalog.
    expect(pins.peerDependencies.effect).toBe("catalog:peer")
    expect(pins.dependencies).toBeUndefined()
    expect(qadiEffect.version).toBe(JSON.parse(readFileSync(`${QADI}/effect-versions.json`, "utf8")).newest)
    expect(qadiEffect.version).not.toBe(version)
  })

  it("README quickstart works unchanged: enforceProjected drops ungranted fields", async () => {
    const out = await Effect.runPromise(
      Effect.succeed({ id: "d1", title: "T", internalNotes: "secret" }).pipe(
        enforceProjected(canReadTitle),
        Effect.provide(currentSubjectLayer(fromRoles({ id: "u1", roles: [editor] }))),
        Effect.provide(EvaluationServicesNone)
      )
    )
    expect(out).toEqual({ id: "d1", title: "T" })
  })

  it("deny is a value for decide, a typed AccessDenied for enforce", async () => {
    const run = <A, E>(e: Effect.Effect<A, E, any>) =>
      Effect.runPromise(Effect.provide(Effect.provide(e, currentSubjectLayer(fromRoles({ id: "u2", roles: [] }))), EvaluationServicesNone) as Effect.Effect<A, E>)
    const d = await run(decide(canReadTitle))
    expect(d._tag).toBe("Deny")
    const { enforce } = await import("./q.ts")
    const exit = await Effect.runPromiseExit(
      Effect.provide(Effect.provide(Effect.succeed(1).pipe(enforce(canReadTitle)), currentSubjectLayer(fromRoles({ id: "u2", roles: [] }))), EvaluationServicesNone) as Effect.Effect<number, any>
    )
    expect(exit._tag).toBe("Failure")
    expect(JSON.stringify(exit)).toContain("AccessDenied")
    expect(AccessDenied).toBeDefined()
    void evaluate
  })
})
