// @ts-nocheck -- awthaq's .d.ts resolve their own effect@4.1.2 types: type-level dual copy (see RESULT.md SPK-09-02)
// SPK-09-13 .. 17: identity -> principal -> qadi subject -> decision, end to end; Bridger replacing the SubjectResolver slot.
import "./effect-copies.ts"
import { describe, expect, it } from "vitest"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"
import * as HttpApi from "effect/http-api/HttpApi"
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder"
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint"
import * as HttpApiGroup from "effect/http-api/HttpApiGroup"
import * as NodeCrypto from "@effect/platform-node/NodeCrypto"
import { Api } from "../../../awthaq/packages/api/lib/index.js"
import { Auth, Slots, Users } from "../../../awthaq/packages/core/lib/index.js"
import { Password } from "../../../awthaq/packages/password/lib/index.js"
import { Roles } from "../../../awthaq/packages/roles/lib/index.js"
import { ClientAddress } from "../../../awthaq/packages/ports/lib/index.js"
import { AuthorizedSubject, SubjectResolver } from "../../../awthaq/packages/qadi/lib/index.js"
import { AuthHttp } from "../../../awthaq/packages/server/lib/index.js"
import { TestAuth } from "../../../awthaq/packages/test/lib/index.js"
// the published @qadi/core awthaq itself consumes (0.12.0), loaded from awthaq's pnpm store
import * as Q from "../../../awthaq/node_modules/.pnpm/@qadi+core@0.12.0_effect@4.1.2/node_modules/@qadi/core/lib/index.js"
import { csrfConfig, makeMemApp } from "./mem-harness.ts"
import { PASSWORD } from "./sql-harness.ts"

const todoRead = Q.permission("todo", "read")
const accountant = Q.role({ name: "todo.accountant", permissions: [todoRead] })

describe("awthaq -> qadi", () => {
  it("SPK-09-13: the default SubjectResolver is identity-only for users (no roles) and maps API-key/service scopes 1:1 to permissions", () => {
    const user = SubjectResolver.resolveIdentityOnly(new Api.UserPrincipal({ sessionId: "s1", ref: new Api.PrincipalRef({ type: "user", id: "u1" }), amr: ["pwd"], actingAs: new Api.PrincipalRef({ type: "user", id: "target" }) } as any))
    expect(user.id).toBe("user:u1")
    expect([...user.roles]).toEqual([])
    expect([...user.permissions]).toEqual([])
    expect(user.attributes).toMatchObject({ actingAs: { id: "target" }, amr: ["pwd"], aal: expect.anything() }) // impersonation visible to policies
    const key = SubjectResolver.resolveIdentityOnly(new Api.ApiKeyPrincipal({ ref: new Api.PrincipalRef({ type: "apikey", id: "k1" }), scopes: ["todo:read", "garbage"] } as any))
    expect([...key.permissions]).toEqual(["todo:read"]) // non resource:action scopes dropped, fail closed
    expect(Object.keys(key.attributes)).not.toContain("tenantId") // key has no tenant/company binding in awthaq
  })

  // A Bridger group behind awthaq's pair (AuthorizedSubject + Authentication + RequestContext).
  const grants = new Map<string, { roles: Array<typeof accountant>; tenantId: string; companyId: string }>()
  const Resolver = { id: "bridger.identity" }
  const bridgerResolver = {
    resolve: (p: any) => Effect.sync(() => {
      if (p._tag !== "User") return SubjectResolver.resolveIdentityOnly(p)
      const g = grants.get(p.ref.id)
      return Q.fromRoles({ id: `user:${p.ref.id}`, roles: g?.roles ?? [], attributes: { ...SubjectResolver.principalAttributes(p), tenantId: g?.tenantId, companyId: g?.companyId } })
    }),
  }
  const canRead = Q.hasPermission(todoRead)
  const group = AuthorizedSubject.withAuthorizedSubject(
    HttpApiGroup.make("erp").add(HttpApiEndpoint.get("todos", "/erp/todos", { success: Schema.Struct({ allowed: Schema.Boolean, company: Schema.optional(Schema.String) }) })),
  )
  const api = HttpApi.make("auth").add(group as any) as any
  const handlers = HttpApiBuilder.group(api, "erp" as any, (h: any) =>
    h.handle("todos", () => Effect.gen(function* () {
      const subject = yield* Q.CurrentSubject
      const allowed = yield* Q.check(canRead)
      return { allowed, company: subject.attributes["companyId"] as string | undefined }
    }).pipe(Effect.provide(Q.EvaluationServicesNone), Effect.orDie)),
  ) as any
  const erpLayer = (extra: Layer.Layer<any, any, any>) => HttpApiBuilder.layer(api).pipe(
    Layer.provide(handlers), Layer.provide(AuthorizedSubject.AuthorizedSubjectLive), Layer.provide(AuthHttp.middlewareFor(api, { csrf: csrfConfig as any })),
    Layer.provide(Layer.mergeAll(ClientAddress.layerDirect, NodeCrypto.layer)),
  ).pipe(Layer.provideMerge(extra)) as Layer.Layer<any, any>
  const base = (services: Layer.Layer<any, any, any>, plugins: any[] = [Password.Password]) => makeMemApp(Auth.make(plugins as any), services)

  it("SPK-09-14: end to end over HTTP: default resolver denies; a Bridger resolver (grants -> fromRoles + tenant/company attributes) allows and exposes the selected company", async () => {
    const override = Slots.override(Resolver, SubjectResolver.SubjectResolver as any, Effect.succeed(bridgerResolver))
    // Bridger owns the slot: its resolver is provided beneath BOTH the awthaq host layer and the erp group's AuthorizedSubject
    const mk = (withOverride: boolean) => erpLayer(Layer.empty).pipe(Layer.provideMerge(base(withOverride ? override : Layer.empty))) as Layer.Layer<any, any>
    for (const [withOverride, expectAllowed] of [[false, false], [true, true]] as const) {
      grants.clear()
      await TestAuth.withApp(mk(withOverride), { baseUrl: "http://localhost:3001" }, async (app: any) => {
        const ada = await app.agent()
        await ada.request("POST", "/password/sign-up", { json: { email: "ada@example.com", password: PASSWORD } })
        // grant the role to the signed-up user (id from the cookie's session -> user)
        const users: any = await app.run(Users.Users.use((u: any) => u.findByEmail("ada@example.com")))
        grants.set(users.value.id, { roles: [accountant], tenantId: "t1", companyId: "c1" })
        const r = await ada.request("GET", "/erp/todos")
        expect(r.status).toBe(200)
        const body = await r.json()
        expect(body.allowed).toBe(expectAllowed)
        if (withOverride) expect(body.company).toBe("c1")
      })
    }
  })

  it("SPK-09-15: the SubjectResolver slot is exclusive: Bridger's override plus the awthaq Roles plugin fails at build with SlotConflict", async () => {
    const override = Slots.override(Resolver, SubjectResolver.SubjectResolver as any, Effect.succeed(bridgerResolver))
    const layer = base(override, [Password.Password, Roles.Roles])
    await expect(TestAuth.withApp(layer, { baseUrl: "http://localhost:3001" }, (app: any) => app.run(Effect.void))).rejects.toThrow(/is overridden by both "bridger.identity" and "roles"/)
  })
})
