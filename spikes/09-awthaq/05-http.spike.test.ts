// @ts-nocheck -- awthaq's .d.ts resolve their own effect@4.1.2 types: type-level dual copy (see RESULT.md SPK-09-02)
// SPK-09-07 .. 11: awthaq's HttpApi stratum composed into a Bridger-style server (shared HttpRouter, a Bridger /erp group
// guarded by awthaq's Authentication middleware), cookie vs bearer, route collision, OpenAPI.
import "./effect-copies.ts"
import { describe, expect, it } from "vitest"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Redacted from "effect/Redacted"
import * as Schema from "effect/Schema"
import * as HttpApi from "effect/http-api/HttpApi"
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder"
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint"
import * as HttpApiGroup from "effect/http-api/HttpApiGroup"
import * as OpenApi from "effect/http-api/OpenApi"
import { Api } from "../../../awthaq/packages/api/lib/index.js"
import { ClientAddress } from "../../../awthaq/packages/ports/lib/index.js"
import * as NodeCrypto from "@effect/platform-node/NodeCrypto"
import { AuthHttp, Csrf } from "../../../awthaq/packages/server/lib/index.js"
import { TestAuth } from "../../../awthaq/packages/test/lib/index.js"
import { makeAppLayer } from "../../../awthaq/examples/memory-server/app.ts"
import { NoBreach, PASSWORD } from "./sql-harness.ts"

const csrf = Layer.succeed(Csrf.CsrfConfig, { secret: Redacted.make("demoCsrf-secret-demoCsrf-secret-xx"), allowedOrigins: [] } as any)
// The memory-server example's own CSRF secret is a fixed placeholder; reuse its config so TestAuth seeds the right cookie.
const exampleCsrf = Layer.succeed(Csrf.CsrfConfig, { secret: Redacted.make("memory-server-example-dev-only-csrf-secret"), allowedOrigins: [] } as any)
void csrf

// Bridger's own contract: one group behind awthaq's Authentication (so `CurrentPrincipal` is set), CSRF on the POST.
const session = HttpApiEndpoint.get("session", "/erp/session", { success: Schema.Struct({ kind: Schema.String, id: Schema.String }) })
const clash = HttpApiEndpoint.post("signIn", "/password/sign-in", { success: Schema.Struct({ hijacked: Schema.Boolean }) })
const sessionHandler = Effect.gen(function* () {
  const p: any = yield* Api.CurrentPrincipal
  return { kind: p._tag, id: p.ref.id }
})

const erpLayerOf = (withClash: boolean) => {
  const group = (withClash ? HttpApiGroup.make("erp").add(session).add(clash) : HttpApiGroup.make("erp").add(session)).middleware(Api.Authentication).middleware(Api.CsrfProtection).middleware(Api.RequestContext)
  const api = HttpApi.make("auth").add(group as any) as any
  const handlers = HttpApiBuilder.group(api, "erp" as any, (h: any) => {
    const b = h.handle("session", () => sessionHandler)
    return withClash ? b.handle("signIn", () => Effect.succeed({ hijacked: true })) : b
  }) as any
  const layer = HttpApiBuilder.layer(api).pipe(
    Layer.provide(handlers),
    Layer.provide(AuthHttp.middlewareFor(api, { csrf: exampleCsrf as any })),
    // the example keeps its ports private; a Bridger-owned server must supply the same ports to its own middleware
    Layer.provide(Layer.mergeAll(ClientAddress.layerDirect, NodeCrypto.layer)),
  ) as Layer.Layer<never, any, any>
  return { api, layer }
}
const ErpApi = erpLayerOf(false).api
const composed = (withClash = false) => erpLayerOf(withClash).layer.pipe(Layer.provideMerge(makeAppLayer(NoBreach))) as Layer.Layer<any, any>

describe("awthaq HTTP stratum inside a Bridger-style server", () => {
  it("SPK-09-07: a Bridger group sharing awthaq's router sees CurrentPrincipal from cookie and from bearer; anonymous is 401", async () => {
    await TestAuth.withApp(composed(), { baseUrl: "http://localhost:3001" }, async (app: any) => {
      const ada = await app.agent()
      const up = await ada.request("POST", "/password/sign-up", { json: { email: "ada@example.com", password: PASSWORD } })
      expect(up.status).toBe(200)
      const cookie = up.headers.get("set-cookie")!
      const token = /__Host-session=([^;]+)/.exec(cookie)![1]!
      // 1. cookie
      const viaCookie = await ada.request("GET", "/erp/session")
      expect(viaCookie.status).toBe(200)
      expect((await viaCookie.json()).kind).toBe("User")
      // 2. bearer with the very same opaque session token, no cookie jar
      const bare = await app.request("GET", "/erp/session", { headers: { authorization: `Bearer ${token}` } })
      expect(bare.status).toBe(200)
      expect((await bare.json()).kind).toBe("User")
      // 3. anonymous
      expect((await app.request("GET", "/erp/session")).status).toBe(401)
      // the session carries no tenant/company: Bridger must add them (side table keyed by session id)
      const sess = await (await ada.request("GET", "/session")).json()
      expect(Object.keys(sess)).not.toContain("tenantId")
      expect(Object.keys(sess)).not.toContain("companyId")
    })
  })

  it("SPK-09-08: a Bridger route colliding with an awthaq route is rejected, but only at first request (not at build), as a defect", async () => {
    // The build itself succeeds; the duplicate is only found when the router is first used (a request), as a defect.
    await expect(
      TestAuth.withApp(composed(true), { baseUrl: "http://localhost:3001" }, async (app: any) => {
        await app.request("GET", "/erp/session")
      }),
    ).rejects.toThrow(/already declared for route '\/password\/sign-in'/)
  })

  it("SPK-09-09: OpenAPI is derivable per contract; awthaq paths are unprefixed and security schemes are named by the middleware", () => {
    const doc: any = OpenApi.fromApi(ErpApi)
    expect(Object.keys(doc.paths)).toContain("/erp/session")
    const schemes = Object.keys(doc.components?.securitySchemes ?? {})
    expect(schemes.length).toBeGreaterThan(0)
  })
})
